import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { assembleRings, buildBoundary, computeWindow, buildRoads, buildWater, clipLineToBbox, clipRingToBbox, parseOverpass, mergeOverpass } from '../scripts/process/osm.mjs';
import { pointInGeometry } from '../src/geo/polygon.js';
import { ROOT } from '../scripts/lib/common.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/overpass-small.json', import.meta.url), 'utf8'));
const WINDOW = [126.69, 37.41, 126.77, 37.48];
const NAMDONG_OFFICE = [126.7320, 37.4463];

const isClosed = (ring) => ring.length >= 4 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1];

describe('parseOverpass', () => {
  test('정상 JSON은 그대로 돌려준다', () => {
    assert.equal(parseOverpass(JSON.stringify(fixture.roads)).elements.length, 14);
  });

  test('HTTP 200이어도 HTML 오류 페이지면 던진다', () => {
    assert.throws(() => parseOverpass('<?xml version="1.0"?><html><p>runtime error: open64</p></html>'), /JSON/);
  });

  test('remark에 runtime error가 있으면 던진다', () => {
    assert.throws(() => parseOverpass('{"elements":[],"remark":"runtime error: Query timed out"}'), /runtime error/);
  });
});

describe('mergeOverpass', () => {
  test('여러 조각 응답을 합치고 같은 (type, id)는 한 번만 남긴다', () => {
    const a = { osm3s: { timestamp_osm_base: '2026-12-12T02:00:00Z' }, elements: [{ type: 'way', id: 1 }, { type: 'node', id: 1 }] };
    const b = { osm3s: { timestamp_osm_base: '2026-12-12T03:00:00Z' }, elements: [{ type: 'way', id: 1 }, { type: 'way', id: 2 }] };
    const m = mergeOverpass([a, b]);
    assert.deepEqual(m.elements.map((e) => `${e.type}${e.id}`), ['way1', 'node1', 'way2']);
    assert.equal(m.osm3s.timestamp_osm_base, '2026-12-12T02:00:00Z', '가장 이른 기준 시각');
  });
});

describe('경계', () => {
  test('조각난 외곽 way를 방향을 맞춰 닫힌 링 하나로 잇는다', () => {
    const rel = fixture.boundary.elements[0];
    const { outer, inner, open } = assembleRings(rel.members);
    assert.equal(outer.length, 1);
    assert.equal(inner.length, 1);
    assert.equal(open.length, 0);
    assert.ok(isClosed(outer[0]));
    assert.equal(outer[0].length, 5);
  });

  test('buildBoundary: 구멍을 가진 Polygon, 이름 보존, 남동구청 포함', () => {
    const b = buildBoundary(fixture.boundary, '남동구');
    assert.equal(b.name, '남동구');
    assert.equal(b.geometry.type, 'Polygon');
    assert.equal(b.geometry.coordinates.length, 2);
    assert.ok(b.geometry.coordinates.every(isClosed));
    assert.ok(pointInGeometry(NAMDONG_OFFICE, b.geometry));
    assert.equal(pointInGeometry([126.725, 37.445], b.geometry), false, '구멍 안');
  });

  test('buildBoundary: 경계 이름을 주지 않으면 실패한다 (지역 설정에서 받는다)', () => {
    assert.throws(() => buildBoundary(fixture.boundary), /경계 이름/);
  });

  test('computeWindow: AOI bbox + 2 km', () => {
    const b = buildBoundary(fixture.boundary, '남동구');
    const w = computeWindow(b.geometry, 2000);
    assert.deepEqual(w.aoiBbox, [126.70, 37.42, 126.76, 37.47]);
    assert.equal(w.buffer_m, 2000);
    assert.ok(w.bbox[0] < 126.70 - 0.02 && w.bbox[3] > 37.47 + 0.017);
  });
});

describe('도로', () => {
  const { roads, nodes, stats } = buildRoads(fixture.roads, WINDOW);
  const byId = Object.fromEntries(roads.map((r) => [r.id, r]));

  test('모든 노드 id가 nodes에 있고, 모든 노드가 창 안이다', () => {
    for (const r of roads) for (const n of r.nodes) assert.ok(nodes[n], `노드 ${n} 없음`);
    for (const [lon, lat] of Object.values(nodes)) assert.ok(lon >= WINDOW[0] && lon <= WINDOW[2] && lat >= WINDOW[1] && lat <= WINDOW[3]);
  });

  test('쓰지 않는 노드는 nodes에 넣지 않는다', () => {
    assert.equal(nodes[4], undefined);
    assert.equal(nodes[7], undefined);
  });

  test('name과 oneway를 보존한다', () => {
    assert.equal(byId['100'].name, '남동대로');
    assert.equal(byId['100'].oneway, true);
    assert.equal(byId['100'].highway, 'primary');
    assert.equal(byId['100'].lanes, 6);
  });

  test('oneway=-1은 노드 순서를 뒤집고 true로 둔다', () => {
    assert.deepEqual(byId['102'].nodes, [5, 2]);
    assert.equal(byId['102'].oneway, true);
  });

  test('motorway와 roundabout은 태그가 없어도 일방, oneway=no는 양방', () => {
    assert.equal(byId['103'].oneway, true);
    assert.equal(byId['104'].oneway, true);
    assert.equal(byId['105-1'].oneway, false);
  });

  test('창 밖으로 나갔다 들어오는 way는 조각으로 나누고 osmId를 남긴다', () => {
    assert.deepEqual(byId['105-1'].nodes, [2, 1]);
    assert.deepEqual(byId['105-2'].nodes, [6, 3]);
    assert.equal(byId['105-2'].osmId, 105);
    assert.equal(byId['105-2'].name, '끊기는길');
  });

  test('창 안 노드가 2개 미만인 way는 버리고 사유를 센다', () => {
    assert.equal(byId['101'], undefined);
    assert.equal(byId['106'], undefined);
    assert.equal(stats.dropped.outOfWindow, 2);
    assert.equal(stats.split, 1);
    assert.equal(stats.reversed, 1);
  });
});

describe('수계', () => {
  const { features, stats } = buildWater(fixture.water, WINDOW);
  const byOsm = (id) => features.filter((f) => f.osmId === id);

  test('종류를 coast / lake / river로 나눈다', () => {
    assert.equal(byOsm(200)[0].kind, 'coast');
    assert.equal(byOsm(201)[0].kind, 'lake');
    assert.equal(byOsm(202)[0].kind, 'river');
    assert.equal(byOsm(203)[0].kind, 'river');
  });

  test('선은 창 경계에서 정확히 잘린다', () => {
    const coast = byOsm(200)[0];
    assert.equal(coast.type, 'LineString');
    assert.deepEqual(coast.coordinates[0], [126.69, 37.42]);
  });

  test('면은 창으로 클리핑되고 닫혀 있다', () => {
    const river = byOsm(203)[0];
    assert.equal(river.type, 'Polygon');
    assert.ok(isClosed(river.coordinates[0]));
    assert.ok(river.coordinates[0].every(([lon]) => lon <= 126.77 + 1e-12));
  });

  test('창 밖 수계는 버리고 센다', () => {
    assert.equal(byOsm(204).length, 0);
    assert.equal(stats.dropped.outOfWindow, 1);
  });

  test('이름을 보존한다', () => {
    assert.equal(byOsm(201)[0].name, '남동유수지');
  });
});

describe('클리핑 함수', () => {
  test('clipLineToBbox: 나갔다 들어오면 두 조각', () => {
    const parts = clipLineToBbox([[0, 0], [2, 0], [2, 2], [0, 2]], [-1, -1, 1, 3]);
    assert.deepEqual(parts, [[[0, 0], [1, 0]], [[1, 2], [0, 2]]]);
  });

  test('clipRingToBbox: 상자에 걸친 사각형', () => {
    const ring = clipRingToBbox([[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]], [2, -1, 6, 6]);
    assert.ok(isClosed(ring));
    for (const [x] of ring) assert.ok(x >= 2 && x <= 4);
  });
});

// 실데이터 검증: 수집·정제를 실행한 뒤에만 돈다.
const processed = (name) => join(ROOT, 'maps', 'processed', 'namdong', name);
const haveProcessed = existsSync(processed('boundary.json')) && existsSync(processed('roads.json'));

describe('실데이터 (maps/processed/namdong)', { skip: !haveProcessed && '정제 결과 없음' }, () => {
  test('경계가 닫혀 있고 남동구청을 포함한다', () => {
    const b = JSON.parse(readFileSync(processed('boundary.json'), 'utf8'));
    const polys = b.geometry.type === 'Polygon' ? [b.geometry.coordinates] : b.geometry.coordinates;
    for (const poly of polys) for (const ring of poly) assert.ok(isClosed(ring));
    assert.ok(pointInGeometry(NAMDONG_OFFICE, b.geometry));
    assert.equal(b.name, '남동구');
  });

  test('roads의 모든 노드 id가 nodes에 있고, oneway·name이 있다', () => {
    const { roads } = JSON.parse(readFileSync(processed('roads.json'), 'utf8'));
    const { nodes } = JSON.parse(readFileSync(processed('nodes.json'), 'utf8'));
    assert.ok(roads.length > 1000);
    for (const r of roads) {
      assert.equal(typeof r.oneway, 'boolean');
      for (const n of r.nodes) assert.ok(nodes[n], `way ${r.id}의 노드 ${n} 없음`);
    }
    assert.ok(roads.some((r) => r.name === '남동대로'));
  });

  test('수계와 창이 있다', () => {
    const w = JSON.parse(readFileSync(processed('water.json'), 'utf8'));
    assert.ok(w.features.length > 0);
    assert.ok(existsSync(processed('window.json')));
  });
});

import { boundaryQuery, focusBbox } from '../scripts/collect-osm.mjs';
import { loadRegion } from '../scripts/lib/region.mjs';

describe('collect-osm: 지역 설정으로 만든 쿼리', () => {
  test('namdong 경계 쿼리는 V1 원본 쿼리와 글자 하나까지 같다 (원본 캐시 해시 유지)', async () => {
    const v1 = readFileSync(join(ROOT, 'maps', 'raw', 'osm', 'boundary-7f7ace4da8.overpassql'), 'utf8');
    assert.equal(`${boundaryQuery(await loadRegion('namdong'))}\n`, v1);
  });

  test('namdong 집중구역 bbox는 V1 window.json의 focus.bbox와 같다', async () => {
    const region = await loadRegion('namdong');
    const win = JSON.parse(readFileSync(join(ROOT, 'maps', 'processed', 'namdong', 'window.json'), 'utf8'));
    assert.deepEqual(focusBbox(region), win.focus.bbox);
  });
});

import { checkOsmRegion } from '../scripts/process/osm.mjs';

describe('checkOsmRegion (manifest의 OSM 수집 기록이 이 지역 것인지)', () => {
  test('같은 지역이면 통과한다', () => {
    assert.doesNotThrow(() => checkOsmRegion({ id: 'osm', region: 'namdong' }, { id: 'namdong' }));
  });

  test('다른 지역의 기록이면 멈춘다 (다른 지역 원본으로 정제·빌드하지 않게)', () => {
    assert.throws(() => checkOsmRegion({ id: 'osm', region: 'incheon' }, { id: 'namdong' }), /incheon.*namdong|namdong.*incheon/);
  });

  test('지역이 적히지 않은 기록이면 멈춘다', () => {
    assert.throws(() => checkOsmRegion({ id: 'osm' }, { id: 'namdong' }), /지역/);
  });

  test('저장소 manifest의 OSM 기록은 남동구 것이다', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'maps', 'manifest.json'), 'utf8'));
    assert.doesNotThrow(() => checkOsmRegion(manifest.sources.find((s) => s.id === 'osm'), { id: 'namdong' }));
  });
});
