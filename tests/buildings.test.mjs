import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildBuilding, fillHeight, tmFilterBbox, checkShpSet, createBuildingsWriter, addressDistrict, correctedHeightLines, approvalYear } from '../scripts/process/buildings.mjs';
import { aoiFromBoundary } from '../src/geo/aoi.js';
import { openDbf } from '../scripts/lib/dbf.mjs';
import { ROOT } from '../scripts/lib/common.mjs';
import { wgs84ToEpsg5186, epsg5186ToWgs84 } from '../src/geo/tm.js';

const [X, Y] = wgs84ToEpsg5186([126.7050, 37.4500]);
const square = (x = X, y = Y, s = 10) => [[x, y], [x, y + s], [x + s, y + s], [x + s, y], [x, y]];
const WINDOW = [126.64, 37.36, 126.81, 37.50];
const VALUES = {
  A1: '2820010300101230000000000001', A2: '2820010300101230001', A4: '인천광역시 남동구 구월동', A5: '123-1', A6: '1',
  A9: '제2종근린생활시설', A12: 98.5, A13: '1985-07-02', A16: 12.3, A22: '20261206', A23: '28200', A24: '남동타워', A25: '101동', A26: 4,
};
const rec = (rings = [square()], index = 7) => ({ index, rings });
const build = (values = {}, rings) => buildBuilding(rec(rings), { ...VALUES, ...values }, { window: WINDOW });

describe('buildBuilding', () => {
  test('데이터 계약 필드를 SPEC 속성 매핑대로 채운다', () => {
    const { building } = build();
    assert.equal(building.id, VALUES.A1);
    assert.equal(building.use, '제2종근린생활시설');
    assert.equal(building.height_m, 12.3);
    assert.equal(building.heightSource, 'height');
    assert.equal(building.floors, 4);
    assert.equal(building.address, '인천광역시 남동구 구월동 123-1');
    assert.equal(building.name, '남동타워 101동');
    assert.equal(building.area_m2, 98.5);
    assert.equal(building.pnu, VALUES.A2);
    assert.equal(building.srcIndex, 7);
  });

  test('사용승인일자(A13)는 연도만 남기고, 쓸 수 없으면 year를 두지 않고 사유를 준다', () => {
    const known = build();
    assert.equal(known.building.year, 1985);
    assert.equal(known.yearStatus, 'known');
    const unknown = build({ A13: '0984-03-17' });
    assert.equal('year' in unknown.building, false);
    assert.equal(unknown.yearStatus, 'outOfRange');
  });

  test('안팎 판정은 결과에 쓰는 반올림한 좌표로 한다', () => {
    const isRounded7 = (v) => Math.round(v * 1e7) / 1e7 === v;
    const onlyRoundedPoints = ([lon, lat]) => isRounded7(lon) && isRounded7(lat);
    const r = buildBuilding(rec(), VALUES, { window: onlyRoundedPoints });
    assert.equal(r.reason, undefined);
  });

  test('외곽선을 WGS84 [lon, lat]로 바꾸고 원본 꼭짓점 순서를 지킨다', () => {
    const { building } = build();
    assert.equal(building.ring.length, 5);
    const [lon, lat] = building.ring[0];
    assert.ok(Math.abs(lon - 126.7050) < 1e-7 && Math.abs(lat - 37.4500) < 1e-7);
    const back = wgs84ToEpsg5186(building.ring[2]);
    assert.ok(Math.hypot(back[0] - (X + 10), back[1] - (Y + 10)) < 0.02);
  });

  test('산 지번(A6=2)은 주소에 "산"을 붙이고, 법정동명이 없으면 주소를 두지 않는다', () => {
    assert.equal(build({ A6: '2' }).building.address, '인천광역시 남동구 구월동 산 123-1');
    assert.equal('address' in build({ A4: '' }).building, false);
  });

  test('건물명은 있는 것만 잇고, 둘 다 없으면 name을 두지 않는다', () => {
    assert.equal(build({ A25: '' }).building.name, '남동타워');
    assert.equal(build({ A24: '' }).building.name, '101동');
    assert.equal('name' in build({ A24: '', A25: '' }).building, false);
  });

  test('건물동명이 건물명과 같거나 건물명을 품으면 한 번만 쓴다', () => {
    assert.equal(build({ A24: '리더스타워 A동', A25: '리더스타워 A동' }).building.name, '리더스타워 A동');
    assert.equal(build({ A24: '리더스타워', A25: '리더스타워 B동' }).building.name, '리더스타워 B동');
    assert.equal(build({ A24: '남동타워 101동', A25: '101동' }).building.name, '남동타워 101동');
  });

  test('건축물면적이 0이나 없으면 외곽선 면적(m²)으로 계산한다', () => {
    const { building, areaFromShape } = build({ A12: 0 });
    assert.ok(Math.abs(building.area_m2 - 100) < 0.5, String(building.area_m2));
    assert.equal(areaFromShape, true);
  });

  test('구멍은 holes, 떨어진 부분은 parts로 남긴다', () => {
    const hole = [[X + 3, Y + 3], [X + 6, Y + 3], [X + 6, Y + 6], [X + 3, Y + 6], [X + 3, Y + 3]];
    const withHole = build({}, [square(), hole]).building;
    assert.equal(withHole.holes.length, 1);
    const twoParts = build({}, [square(X, Y, 4), square(X + 30, Y, 10)]).building;
    assert.equal(twoParts.ring.length, 5);
    assert.ok(Math.abs(wgs84ToEpsg5186(twoParts.ring[0])[0] - (X + 30)) < 0.02);
    assert.equal(twoParts.parts.length, 1);
  });

  test('데이터 창 밖, 창 경계에 걸친 건물, 삭제 레코드는 사유와 함께 버린다', () => {
    const [ex, ey] = wgs84ToEpsg5186([126.80995, 37.45]);
    assert.equal(buildBuilding(rec([square(ex, ey, 20)]), VALUES, { window: WINDOW }).reason, 'straddlesWindow');
    const [fx, fy] = wgs84ToEpsg5186([126.90, 37.45]);
    assert.equal(buildBuilding(rec([square(fx, fy)]), VALUES, { window: WINDOW }).reason, 'outOfWindow');
    assert.equal(buildBuilding(rec(), VALUES, { window: WINDOW, deleted: true }).reason, 'deleted');
  });

  test('창 대신 AOI 판정 함수를 받으면 꼭짓점이 모두 안일 때만 남기고, 일부만 안이면 경계에 걸침으로 버린다', () => {
    const westOfMiddle = ([lon]) => lon < 126.70505;
    assert.ok(buildBuilding(rec(), VALUES, { window: () => true }).building);
    assert.equal(buildBuilding(rec(), VALUES, { window: () => false }).reason, 'outOfWindow');
    assert.equal(buildBuilding(rec(), VALUES, { window: westOfMiddle }).reason, 'straddlesWindow');
  });

  test('외곽선 면적이 1 m² 미만인 찌꺼기 도형은 degenerate로 버린다', () => {
    const sliver = [[X, Y], [X + 0.2, Y + 0.05], [X + 0.3, Y], [X, Y]].reverse();
    assert.equal(build({ A12: 0 }, [sliver]).reason, 'degenerate');
  });
});

describe('createBuildingsWriter (결과를 모아 두지 않고 흘려 쓴다)', () => {
  const legacyFormat = (meta, buildings) => `{"meta":${JSON.stringify(meta)},"buildings":[\n${buildings.map((b) => JSON.stringify(b)).join(',\n')}\n]}\n`;

  test('V1이 한 번에 쓰던 것과 바이트 단위로 같은 파일을 만든다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'buildings-writer-'));
    const buildings = [{ id: 'a', ring: [[1, 2]] }, { id: 'b', name: '한글' }, { id: 'c' }];
    const writer = await createBuildingsWriter(join(dir, 'out.json'));
    for (const b of buildings) await writer.add(b);
    await writer.finish({ count: 3, source: 'buildings' });
    assert.equal(await readFile(join(dir, 'out.json'), 'utf8'), legacyFormat({ count: 3, source: 'buildings' }, buildings));
  });

  test('건물이 없어도 같은 형식이고 임시 파일을 남기지 않는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'buildings-writer-'));
    const writer = await createBuildingsWriter(join(dir, 'out.json'));
    await writer.finish({ count: 0 });
    assert.equal(await readFile(join(dir, 'out.json'), 'utf8'), legacyFormat({ count: 0 }, []));
    assert.equal(existsSync(join(dir, 'out.json.body')), false);
  });

  test('쓴 바이트 수를 돌려준다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'buildings-writer-'));
    const writer = await createBuildingsWriter(join(dir, 'out.json'));
    await writer.add({ id: 'x' });
    const bytes = await writer.finish({ count: 1 });
    assert.equal(bytes, Buffer.byteLength(legacyFormat({ count: 1 }, [{ id: 'x' }])));
  });

  test('abort하면 임시 파일을 지우고 이전 결과 파일을 건드리지 않는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'buildings-writer-'));
    const outPath = join(dir, 'out.json');
    await writeFile(outPath, 'previous');
    const writer = await createBuildingsWriter(outPath);
    await writer.add({ id: 'x' });
    await writer.abort();
    assert.deepEqual(await readdir(dir), ['out.json']);
    assert.equal(await readFile(outPath, 'utf8'), 'previous');
  });

  test('finish가 실패해도 임시 파일을 남기지 않고 이전 결과를 지킨다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'buildings-writer-'));
    const outPath = join(dir, 'out.json');
    await writeFile(outPath, 'previous');
    const writer = await createBuildingsWriter(outPath);
    await writer.add({ id: 'x' });
    await assert.rejects(writer.finish({ count: 1n }), TypeError);
    assert.deepEqual(await readdir(dir), ['out.json']);
    assert.equal(await readFile(outPath, 'utf8'), 'previous');
  });

  test('finish 전까지는 이전 결과 파일을 그대로 두고 마지막에 한 번에 바꾼다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'buildings-writer-'));
    const outPath = join(dir, 'out.json');
    await writeFile(outPath, 'previous');
    const writer = await createBuildingsWriter(outPath);
    await writer.add({ id: 'x' });
    assert.equal(await readFile(outPath, 'utf8'), 'previous');
    await writer.finish({ count: 1 });
    assert.deepEqual(await readdir(dir), ['out.json']);
    assert.equal(await readFile(outPath, 'utf8'), legacyFormat({ count: 1 }, [{ id: 'x' }]));
  });
});

describe('addressDistrict (주소의 시군구 이름)', () => {
  test('법정동 주소의 두 번째 낱말이다', () => {
    assert.equal(addressDistrict('인천광역시 제물포구 송림동 12-3'), '제물포구');
  });

  test('주소가 없거나 시군구가 없으면 (없음)', () => {
    assert.equal(addressDistrict(undefined), '(없음)');
    assert.equal(addressDistrict('인천광역시'), '(없음)');
  });
});

describe('approvalYear (사용승인일자 → 연도)', () => {
  const at = (text) => approvalYear(text, '20261206');

  test('YYYY-MM-DD면 연도를 준다', () => {
    assert.deepEqual(at('1985-07-02'), { year: 1985, status: 'known' });
    assert.deepEqual(at('1881-11-07'), { year: 1881, status: 'known' });
    assert.deepEqual(at('2026-12-06'), { year: 2026, status: 'known' });
  });

  test('빈 값, 형식이 다른 값, 달력에 없는 날은 모름이다', () => {
    for (const text of ['', undefined]) assert.deepEqual(at(text), { status: 'empty' });
    for (const text of ['1985', '19850702', '1985-7-2', '1985/07/02']) assert.deepEqual(at(text), { status: 'badFormat' }, text);
    for (const text of ['1985-02-30', '1985-13-01', '1985-00-10', '1985-01-00']) assert.deepEqual(at(text), { status: 'badDate' }, text);
  });

  test('1800년까지와 데이터 기준일 뒤는 모름이다', () => {
    for (const text of ['0084-10-26', '1086-08-25', '1800-01-01', '3975-01-01', '2026-12-07']) assert.deepEqual(at(text), { status: 'outOfRange' }, text);
    assert.equal(at('1801-01-01').year, 1801);
  });
});

describe('fillHeight', () => {
  test('A16 > 0이면 그대로, 아니면 층수 × 3 m, 그것도 없으면 3 m', () => {
    assert.deepEqual(fillHeight(30.65, 4), { height_m: 30.65, heightSource: 'height' });
    assert.deepEqual(fillHeight(0, 4), { height_m: 12, heightSource: 'floors' });
    assert.deepEqual(fillHeight(null, 0), { height_m: 3, heightSource: 'default' });
    assert.deepEqual(fillHeight(null, null), { height_m: 3, heightSource: 'default' });
  });

  test('층당 30 m를 넘는 높이는 층수 × 3 m로 바꾸고 원값을 남긴다', () => {
    assert.deepEqual(fillHeight(317.455, 1), { height_m: 3, heightSource: 'corrected', rawHeight_m: 317.455 });
    assert.deepEqual(fillHeight(69.55, 2), { height_m: 6, heightSource: 'corrected', rawHeight_m: 69.55 });
  });

  test('층당 정확히 30 m이거나 층수를 모르면 높이를 믿고 그대로 둔다', () => {
    assert.deepEqual(fillHeight(30, 1), { height_m: 30, heightSource: 'height' });
    assert.deepEqual(fillHeight(317.455, 0), { height_m: 317.455, heightSource: 'height' });
    assert.deepEqual(fillHeight(317.455, null), { height_m: 317.455, heightSource: 'height' });
  });
});

describe('correctedHeightLines (고친 높이 목록, 사람이 확인할 기록)', () => {
  const corrected = (over) => ({ height_m: 3, heightSource: 'corrected', rawHeight_m: 40, floors: 1, use: '공장', address: '인천광역시 남동구 논현동 429-11', area_m2: 69, ...over });

  test('층당 높이가 큰 순서로 주소, 용도, 층수, 원값, 바뀐 값을 한 줄씩 적는다', () => {
    const lines = correctedHeightLines([corrected(), corrected({ rawHeight_m: 317.455, name: 'C 동' }), corrected({ rawHeight_m: 70, floors: 2, height_m: 6 })]);
    assert.deepEqual(lines, [
      '인천광역시 남동구 논현동 429-11 C 동 (공장, 69 m²): 지상 1층, 317.455 m → 3 m',
      '인천광역시 남동구 논현동 429-11 (공장, 69 m²): 지상 1층, 40 m → 3 m',
      '인천광역시 남동구 논현동 429-11 (공장, 69 m²): 지상 2층, 70 m → 6 m',
    ]);
  });

  test('주소나 용도가 없으면 없다고 적는다', () => {
    assert.deepEqual(correctedHeightLines([corrected({ address: undefined, use: undefined })]), ['주소 없음 (용도 없음, 69 m²): 지상 1층, 40 m → 3 m']);
  });
});

describe('tmFilterBbox', () => {
  test('WGS84 창의 네 모서리를 모두 품는 EPSG:5186 bbox를 만든다', () => {
    const b = tmFilterBbox(WINDOW, 0);
    for (const corner of [[WINDOW[0], WINDOW[1]], [WINDOW[0], WINDOW[3]], [WINDOW[2], WINDOW[1]], [WINDOW[2], WINDOW[3]]]) {
      const [x, y] = wgs84ToEpsg5186(corner);
      assert.ok(x >= b[0] - 1e-6 && x <= b[2] + 1e-6 && y >= b[1] - 1e-6 && y <= b[3] + 1e-6);
    }
    const [lon] = epsg5186ToWgs84([b[0], (b[1] + b[3]) / 2]);
    assert.ok(lon <= WINDOW[0] + 1e-6);
  });
});

describe('checkShpSet', () => {
  test('.shp .shx .dbf .prj 가운데 없는 파일을 알려 준다', () => {
    const fixtures = join(ROOT, 'tests', 'fixtures');
    assert.deepEqual(checkShpSet(fixtures, 'mini').missing, ['mini.prj']);
    assert.deepEqual(checkShpSet(fixtures, 'AL_D010_28_20261209').missing, ['AL_D010_28_20261209.shp', 'AL_D010_28_20261209.shx', 'AL_D010_28_20261209.dbf']);
  });
});

const DBF = join(ROOT, 'maps', 'raw', 'manual', 'vworld-buildings', 'AL_D010_28_20261209.dbf');

const INCHEON = join(ROOT, 'maps', 'processed', 'incheon');
describe('processed/incheon/buildings.json (인천 내륙)', { skip: !existsSync(join(INCHEON, 'buildings.json')) && '정제 결과 없음' }, () => {
  const data = JSON.parse(readFileSync(join(INCHEON, 'buildings.json'), 'utf8'));
  const boundary = JSON.parse(readFileSync(join(INCHEON, 'boundary.json'), 'utf8'));

  test('모든 꼭짓점이 AOI 안이다', () => {
    const inside = aoiFromBoundary(boundary).contains;
    for (const b of data.buildings) {
      for (const ring of [b.ring, ...(b.holes ?? []), ...(b.parts ?? []).flat()]) {
        for (const p of ring) assert.ok(inside(p), `${b.id} ${p}`);
      }
    }
  });

  test('영종구·강화군·옹진군 주소의 건물은 0건이고, 포함한 8개 구는 모두 있다', () => {
    const byDistrict = {};
    for (const b of data.buildings) byDistrict[addressDistrict(b.address)] = (byDistrict[addressDistrict(b.address)] ?? 0) + 1;
    for (const excluded of ['영종구', '강화군', '옹진군']) assert.equal(byDistrict[excluded], undefined, excluded);
    for (const d of boundary.districts) assert.ok(byDistrict[d.name] > 0, d.name);
  });

  test('id가 유일하고 manifest 인천 기록의 건수·주소 구별 건수와 같다', () => {
    assert.equal(new Set(data.buildings.map((b) => b.id)).size, data.buildings.length);
    const entry = JSON.parse(readFileSync(join(ROOT, 'maps', 'manifest.json'), 'utf8')).sources.find((s) => s.id === 'buildings').regions.incheon;
    assert.equal(entry.counts.kept, data.buildings.length);
    assert.equal(data.meta.count, data.buildings.length);
    assert.equal(Object.values(entry.counts.byAddressDistrict).reduce((a, n) => a + n, 0), data.buildings.length);
  });

  test('모든 건물의 height_m이 0보다 크고 heightSource가 정해진 값이며 필수 필드가 있다', () => {
    for (const b of data.buildings) {
      assert.ok(b.height_m > 0, b.id);
      assert.ok(['height', 'floors', 'default', 'corrected'].includes(b.heightSource), b.id);
      assert.ok(b.ring.length >= 4 && b.area_m2 > 0 && typeof b.pnu === 'string', b.id);
    }
  });

  test('층당 30 m를 넘는 표시 높이는 남지 않고, 고친 건물만 원값을 갖는다', () => {
    for (const b of data.buildings) {
      if (b.floors > 0) assert.ok(b.height_m / b.floors <= 30, b.id);
      assert.equal('rawHeight_m' in b, b.heightSource === 'corrected', b.id);
      if (b.rawHeight_m) assert.ok(b.rawHeight_m / b.floors > 30 && b.height_m === b.floors * 3, b.id);
    }
    const nonhyeon = data.buildings.find((b) => b.address === '인천광역시 남동구 논현동 429-11' && b.rawHeight_m === 317.455);
    assert.equal(nonhyeon.height_m, 3);
  });

  test('사용승인연도가 있는 건물이 140,745동 이상이고 모두 1801년부터 기준연도까지다', () => {
    const referenceYear = Number(data.meta.referenceDate.slice(0, 4));
    const years = data.buildings.filter((b) => 'year' in b).map((b) => b.year);
    assert.ok(years.length >= 140745, String(years.length));
    for (const year of years) assert.ok(Number.isInteger(year) && year > 1800 && year <= referenceYear, String(year));
  });

  test('manifest 인천 기록에 연도를 아는 건수와 모르는 사유별 건수가 있고 합이 전체와 같다', () => {
    const { approvalYear: byStatus } = JSON.parse(readFileSync(join(ROOT, 'maps', 'manifest.json'), 'utf8')).sources.find((s) => s.id === 'buildings').regions.incheon.counts;
    assert.equal(byStatus.known, data.buildings.filter((b) => b.year).length);
    assert.equal(Object.values(byStatus).reduce((a, n) => a + n, 0), data.buildings.length);
    assert.ok(byStatus.empty > 0 && byStatus.outOfRange > 0);
  });

  test('manifest 인천 기록의 heightSource 분포가 정제 결과와 같고 시군구가 여럿이다', () => {
    const entry = JSON.parse(readFileSync(join(ROOT, 'maps', 'manifest.json'), 'utf8')).sources.find((s) => s.id === 'buildings').regions.incheon;
    const dist = {};
    for (const b of data.buildings) dist[b.heightSource] = (dist[b.heightSource] ?? 0) + 1;
    assert.deepEqual(entry.counts.heightSource, dist);
    assert.ok(Object.keys(entry.counts.bySigungu).length > 1);
  });

  test('샘플 5개 건물의 속성이 원본 DBF와 일치한다', { skip: !existsSync(DBF) && '원본 DBF 없음' }, async () => {
    const step = Math.floor(data.buildings.length / 5);
    const dbf = await openDbf(DBF);
    try {
      for (let k = 0; k < 5; k++) {
        const b = data.buildings[k * step];
        const { values: v } = await dbf.read(b.srcIndex, ['A1', 'A2', 'A4', 'A5', 'A9', 'A13', 'A16', 'A26']);
        assert.equal(b.id, v.A1);
        assert.equal(b.pnu, v.A2);
        assert.equal(b.use ?? '', v.A9);
        if (v.A4) assert.ok(b.address.startsWith(v.A4) && b.address.endsWith(v.A5), b.address);
        if (v.A16 > 0) assert.equal(b.rawHeight_m ?? b.height_m, v.A16);
        if (v.A26 > 0) assert.equal(b.floors, v.A26);
        if (b.year) assert.ok(v.A13.startsWith(`${b.year}-`), v.A13);
      }
    } finally {
      await dbf.close();
    }
  });
});
