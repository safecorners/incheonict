import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { ROOT } from '../scripts/lib/common.mjs';
import { loadRegion, parseRegionArgs, processedDir, outputPath, regionArea, DEFAULT_REGION } from '../scripts/lib/region.mjs';
import { readFileSync, existsSync } from 'node:fs';

describe('지역 설정', () => {
  test('incheon 설정: 강화·옹진·영종을 뺀 8개 구를 포함하고, 영종구를 제외 경계로 두며, 버퍼 없이 AOI로 자른다', async () => {
    const r = await loadRegion('incheon');
    assert.equal(r.id, 'incheon');
    assert.deepEqual(r.aoi.within, { name: '인천광역시', adminLevel: 4 });
    assert.deepEqual(r.aoi.include.map((d) => d.name).sort(), ['검단구', '계양구', '남동구', '미추홀구', '부평구', '서해구', '연수구', '제물포구'].sort());
    assert.ok(r.aoi.include.every((d) => d.adminLevel === 6));
    assert.deepEqual(r.aoi.exclude, [{ name: '영종구', adminLevel: 6 }]);
    assert.equal(r.buffer_m, 0);
    assert.equal(r.clipTo, 'aoi');
    assert.equal(r.output, 'incheon-map.html');
    assert.ok(Number.isFinite(r.origin.lon) && Number.isFinite(r.origin.lat));
  });

  test('없는 지역은 가능한 지역 목록과 함께 실패한다', async () => {
    await assert.rejects(loadRegion('seoul'), /알 수 없는 지역: seoul .*incheon/);
  });

  test('V1 남동구(namdong)는 지웠으므로 알 수 없는 지역으로 멈춘다', async () => {
    await assert.rejects(loadRegion('namdong'), /알 수 없는 지역: namdong \(가능: incheon\)/);
  });

  test('지역 id에 경로 문자가 들어가면 거부한다', async () => {
    await assert.rejects(loadRegion('../package'), /알 수 없는 지역/);
  });

  test('정제 폴더와 출력 경로는 지역 id와 출력 이름으로 정한다', async () => {
    const r = await loadRegion('incheon');
    assert.equal(processedDir(r), join(ROOT, 'maps', 'processed', 'incheon'));
    assert.equal(outputPath(r), join(ROOT, 'dist', 'incheon-map.html'));
  });
});

describe('--region 인자', () => {
  test('--region 값을 떼어 내고 나머지 인자를 남긴다', () => {
    assert.deepEqual(parseRegionArgs(['osm', '--region', 'incheon', 'hydrants']), { region: 'incheon', rest: ['osm', 'hydrants'] });
  });

  test('--region=값 형식도 받는다', () => {
    assert.deepEqual(parseRegionArgs(['--region=incheon']), { region: 'incheon', rest: [] });
  });

  test('없으면 기본 지역', () => {
    assert.deepEqual(parseRegionArgs(['--min-area', '20']), { region: DEFAULT_REGION, rest: ['--min-area', '20'] });
  });

  test('기본 지역은 인천 내륙이다', () => {
    assert.equal(DEFAULT_REGION, 'incheon');
  });

  test('값이 빠지면 실패한다', () => {
    assert.throws(() => parseRegionArgs(['--region']), /--region 뒤에 지역 이름/);
  });
});

describe('regionArea (정제가 자르는 범위)', () => {
  test('clipTo가 없으면 window.json의 bbox(직사각형 창)다', { skip: !existsSync(join(ROOT, 'maps', 'processed', 'incheon', 'window.json')) && '정제 결과 없음' }, async () => {
    const { clipTo, ...r } = await loadRegion('incheon');
    const win = JSON.parse(readFileSync(join(processedDir(r), 'window.json'), 'utf8'));
    assert.deepEqual(await regionArea(r), win.bbox);
  });

  test('clipTo aoi면 boundary.json으로 만든 AOI 판정 함수다', { skip: !existsSync(join(ROOT, 'maps', 'processed', 'incheon', 'boundary.json')) && '정제 결과 없음' }, async () => {
    const inside = await regionArea(await loadRegion('incheon'));
    assert.equal(typeof inside, 'function');
    assert.equal(inside([126.7313, 37.4475]), true);
    assert.equal(inside([126.4407, 37.4602]), false);
  });

  test('incheon 첫 화면 초점은 AOI 안의 건물 분포 중심이다', { skip: !existsSync(join(ROOT, 'maps', 'processed', 'incheon', 'boundary.json')) && '정제 결과 없음' }, async () => {
    const region = await loadRegion('incheon');
    const inside = await regionArea(region);
    assert.equal(region.focus.name, '인천 내륙 건물 분포 중심');
    assert.equal(inside(region.focus.center), true);
  });
});
