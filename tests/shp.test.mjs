import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { readShpRecords, groupRings, parsePrj } from '../scripts/lib/shp.mjs';
import { openDbf, parseDbfHeader } from '../scripts/lib/dbf.mjs';
import { ROOT } from '../scripts/lib/common.mjs';
import { EPSG5186 } from '../src/geo/tm.js';

const FIX = join(ROOT, 'tests', 'fixtures');
const REAL = join(ROOT, 'maps', 'raw', 'manual', 'vworld-buildings', 'AL_D010_28_20261209');

async function collect(iter) {
  const out = [];
  for await (const r of iter) out.push(r);
  return out;
}

describe('readShpRecords (.shp Polygon 스트리밍)', () => {
  test('레코드마다 번호, bbox, 링을 읽는다', async () => {
    const recs = await collect(readShpRecords(join(FIX, 'mini.shp')));
    assert.equal(recs.length, 3);
    assert.deepEqual(recs.map((r) => r.index), [0, 1, 2]);
    assert.deepEqual(recs[0].bbox, [180000, 543000, 180010, 543010]);
    assert.deepEqual(recs[0].rings, [[[180000, 543000], [180000, 543010], [180010, 543010], [180010, 543000], [180000, 543000]]]);
  });

  test('여러 링(바깥 + 구멍)을 부분 경계대로 나눈다', async () => {
    const [, hole] = await collect(readShpRecords(join(FIX, 'mini.shp')));
    assert.equal(hole.rings.length, 2);
    assert.deepEqual(hole.rings[1][0], [180105, 543105]);
    assert.equal(hole.rings[1].length, 5);
  });

  test('작은 청크로 읽어도 레코드 경계를 넘어 정확히 이어 붙인다', async () => {
    const small = await collect(readShpRecords(join(FIX, 'mini.shp'), { chunkBytes: 37 }));
    const big = await collect(readShpRecords(join(FIX, 'mini.shp')));
    assert.deepEqual(small, big);
  });

  test('filterBbox와 겹치지 않는 레코드는 건너뛰되 번호는 원본 순서를 유지한다', async () => {
    const recs = await collect(readShpRecords(join(FIX, 'mini.shp'), { filterBbox: [180090, 543090, 180200, 543200] }));
    assert.deepEqual(recs.map((r) => r.index), [1]);
  });
});

describe('groupRings', () => {
  test('시계 방향 링은 바깥, 반시계 방향 링은 그 안의 구멍이 된다', async () => {
    const [, hole] = await collect(readShpRecords(join(FIX, 'mini.shp')));
    const polys = groupRings(hole.rings);
    assert.equal(polys.length, 1);
    assert.equal(polys[0].length, 2);
    assert.deepEqual(polys[0][1][0], [180105, 543105]);
  });

  test('떨어진 바깥 링 두 개는 폴리곤 두 개가 된다', async () => {
    const [, , parts] = await collect(readShpRecords(join(FIX, 'mini.shp')));
    const polys = groupRings(parts.rings);
    assert.equal(polys.length, 2);
    assert.ok(polys.every((p) => p.length === 1));
  });
});

describe('DBF (dBASE III, CP949)', () => {
  test('헤더의 필드 정의(이름, 형식, 길이, 소수 자리)를 읽는다', () => {
    const h = parseDbfHeader(readFileSync(join(FIX, 'mini.dbf')));
    assert.equal(h.count, 3);
    assert.deepEqual(h.fields.map((f) => f.name), ['A1', 'A4', 'A5', 'A9', 'A12', 'A16', 'A22', 'A24', 'A25', 'A26']);
    assert.deepEqual(h.fields.find((f) => f.name === 'A12'), { name: 'A12', type: 'N', len: 18, dec: 15, offset: 1 + 28 + 40 + 10 + 30 });
  });

  test('한글 속성을 CP949로 디코딩하고 숫자 필드를 수로 바꾼다', async () => {
    const dbf = await openDbf(join(FIX, 'mini.dbf'));
    try {
      const r = await dbf.read(0);
      assert.equal(r.deleted, false);
      assert.equal(r.values.A1, 'B0001');
      assert.equal(r.values.A4, '인천광역시 남동구 구월동');
      assert.equal(r.values.A9, '제2종근린생활시설');
      assert.equal(r.values.A24, '남동타워');
      assert.equal(r.values.A25, '101동');
      assert.equal(r.values.A12, 120.5);
      assert.equal(r.values.A16, 12.3);
      assert.equal(r.values.A26, 4);
      assert.equal(r.values.A22, '20261206');
    } finally {
      await dbf.close();
    }
  });

  test('NUL로 채운 빈 문자열은 빈 값, 빈 숫자와 넘침(*****)은 null이다', async () => {
    const dbf = await openDbf(join(FIX, 'mini.dbf'));
    try {
      const r = await dbf.read(1);
      assert.equal(r.values.A24, '');
      assert.equal(r.values.A25, '');
      assert.equal(r.values.A16, null);
      assert.equal(r.values.A26, null);
    } finally {
      await dbf.close();
    }
  });

  test('삭제 표시(*)를 알려 주고, 필요한 필드만 골라 읽을 수 있다', async () => {
    const dbf = await openDbf(join(FIX, 'mini.dbf'));
    try {
      const r = await dbf.read(2, ['A1', 'A26']);
      assert.equal(r.deleted, true);
      assert.deepEqual(r.values, { A1: 'B0003', A26: 1 });
      await assert.rejects(dbf.read(3), /범위/);
    } finally {
      await dbf.close();
    }
  });
});

describe('parsePrj', () => {
  test('실제 AL_D010_28_20261209.prj에서 EPSG:5186 TM 파라미터를 뽑는다', () => {
    const p = parsePrj(readFileSync(join(FIX, 'AL_D010_28_20261209.prj'), 'utf8'));
    assert.equal(p.projection, 'Transverse_Mercator');
    assert.equal(p.epsg, 5186);
    for (const k of ['a', 'invF', 'lat0', 'lon0', 'k0', 'fe', 'fn']) assert.equal(p[k], EPSG5186[k], k);
  });

  test('TM이 아닌 투영은 거부한다', () => {
    assert.throws(() => parsePrj('GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]]]'), /Transverse_Mercator/);
  });
});

describe('실제 인천 SHP', { skip: !existsSync(`${REAL}.shp`) && '원본 SHP 없음 (gitignore, 사람이 받는 파일)' }, () => {
  test('앞 1,000건을 읽을 때 메모리 증가가 100 MB 미만이다', async () => {
    globalThis.gc?.();
    const before = process.memoryUsage().rss;
    let n = 0;
    let peak = before;
    const dbf = await openDbf(`${REAL}.dbf`);
    try {
      for await (const rec of readShpRecords(`${REAL}.shp`)) {
        const row = await dbf.read(rec.index, ['A1', 'A9', 'A16', 'A26']);
        assert.equal(typeof row.values.A1, 'string');
        if (++n % 100 === 0) peak = Math.max(peak, process.memoryUsage().rss);
        if (n === 1000) break;
      }
    } finally {
      await dbf.close();
    }
    const grown_MB = (peak - before) / 1024 / 1024;
    assert.equal(n, 1000);
    assert.ok(grown_MB < 100, `메모리 증가 ${grown_MB.toFixed(1)} MB`);
    console.log(`# 실제 SHP 앞 1,000건: rss 증가 ${grown_MB.toFixed(1)} MB`);
  });
});
