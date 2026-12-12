import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { mkdtemp, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { removeRoadWaterOutputs, assembleRings, buildBoundary, buildAoiBoundary, computeWindow, buildRoads, buildWater, clipLineToBbox, clipRingToBbox, clipLineToArea, clipRingToArea, parseOverpass, mergeOverpass } from '../scripts/process/osm.mjs';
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

  test('타일 경계에 걸친 way가 두 타일에 함께 와도 합친 도로는 한 번에 받은 것과 같다', () => {
    const ways = fixture.roads.elements.filter((e) => e.type === 'way');
    const nodes = fixture.roads.elements.filter((e) => e.type === 'node');
    const half = Math.ceil(ways.length / 2);
    const tileA = { ...fixture.roads, elements: [...ways.slice(0, half + 1), ...nodes] };
    const tileB = { ...fixture.roads, elements: [...ways.slice(half - 1), ...nodes] };
    const byId = (rs) => rs.map((r) => JSON.stringify(r)).sort();
    const whole = buildRoads(fixture.roads, WINDOW);
    const merged = buildRoads(mergeOverpass([tileA, tileB]), WINDOW);
    assert.deepEqual(byId(merged.roads), byId(whole.roads));
    assert.equal(merged.stats.rawWays, whole.stats.rawWays);
    assert.deepEqual(merged.nodes, whole.nodes);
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

  test('computeWindow: 버퍼 0이면 창이 AOI bbox 그 자체다 (소수 6자리 바깥쪽 올림)', () => {
    const b = buildBoundary(fixture.boundary, '남동구');
    const w = computeWindow(b.geometry, 0);
    assert.deepEqual(w.bbox, [126.70, 37.42, 126.76, 37.47]);
    assert.equal(w.buffer_m, 0);
  });

  test('computeWindow: AOI bbox + 2 km', () => {
    const b = buildBoundary(fixture.boundary, '남동구');
    const w = computeWindow(b.geometry, 2000);
    assert.deepEqual(w.aoiBbox, [126.70, 37.42, 126.76, 37.47]);
    assert.equal(w.buffer_m, 2000);
    assert.ok(w.bbox[0] < 126.70 - 0.02 && w.bbox[3] > 37.47 + 0.017);
  });
});

const relation = (id, name, ring, role = 'outer') => ({
  type: 'relation', id, tags: { boundary: 'administrative', admin_level: '6', name, 'name:en': `${name}-en` },
  members: [{ type: 'way', ref: id * 10, role, geometry: ring.map(([lon, lat]) => ({ lon, lat })) }],
});
const sq = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const THREE_DISTRICTS = {
  elements: [
    relation(1, '가구', sq(0, 0, 1, 1)),
    relation(2, '나구', sq(1, 0, 2, 1)),
    relation(3, '섬구', sq(5, 5, 6, 6)),
  ],
};

describe('buildAoiBoundary (여러 구 경계 → 한 경계 파일)', () => {
  const aoi = { include: [{ name: '가구', adminLevel: 6 }, { name: '나구', adminLevel: 6 }], exclude: [{ name: '섬구', adminLevel: 6 }] };

  test('포함 구들의 폴리곤을 MultiPolygon 하나로 모으고 구 목록을 남긴다', () => {
    const b = buildAoiBoundary(THREE_DISTRICTS, aoi, '테스트 내륙');
    assert.equal(b.name, '테스트 내륙');
    assert.equal(b.geometry.type, 'MultiPolygon');
    assert.equal(b.geometry.coordinates.length, 2);
    assert.deepEqual(b.districts, [
      { name: '가구', nameEn: '가구-en', osmId: 1, adminLevel: 6 },
      { name: '나구', nameEn: '나구-en', osmId: 2, adminLevel: 6 },
    ]);
  });

  test('제외 경계는 이름·id·도형을 함께 남긴다 (정제의 AOI 판정이 읽는다)', () => {
    const b = buildAoiBoundary(THREE_DISTRICTS, aoi, '테스트 내륙');
    assert.equal(b.exclude.length, 1);
    assert.equal(b.exclude[0].name, '섬구');
    assert.equal(b.exclude[0].osmId, 3);
    assert.equal(b.exclude[0].geometry.type, 'Polygon');
  });

  test('포함 경계 하나, 제외 없음이면 V1 buildBoundary 결과 그대로다 (남동구 재생성 유지)', () => {
    const one = { include: [{ name: '남동구', adminLevel: 6 }], exclude: [] };
    assert.deepEqual(buildAoiBoundary(fixture.boundary, one, '아무 제목'), buildBoundary(fixture.boundary, '남동구'));
  });

  test('응답에 없는 구가 있으면 그 이름으로 실패한다', () => {
    const missing = { include: [{ name: '가구', adminLevel: 6 }, { name: '없는구', adminLevel: 6 }], exclude: [] };
    assert.throws(() => buildAoiBoundary(THREE_DISTRICTS, missing, 't'), /없는구/);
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

describe('AOI 판정 함수로 자르기 (clipTo aoi)', () => {
  const inWindow = ([lon, lat]) => lon >= WINDOW[0] && lon <= WINDOW[2] && lat >= WINDOW[1] && lat <= WINDOW[3];
  const westOf = (lon0) => ([lon]) => lon < lon0;

  test('buildRoads: 창과 같은 판정 함수를 주면 bbox를 줄 때와 결과가 같다', () => {
    const byBbox = buildRoads(fixture.roads, WINDOW);
    const byArea = buildRoads(fixture.roads, inWindow);
    assert.deepEqual(byArea.roads, byBbox.roads);
    assert.deepEqual(byArea.nodes, byBbox.nodes);
  });

  test('buildRoads: 경계를 넘는 way는 마지막 안쪽 노드에서 끊기고 모든 노드가 안이다', () => {
    const inside = westOf(126.73);
    const { roads, nodes } = buildRoads(fixture.roads, inside);
    for (const r of roads) for (const id of r.nodes) assert.ok(inside(nodes[id]), `${r.id} 노드 ${id}`);
    assert.ok(roads.length > 0);
  });

  test('buildRoads: 버린 노드 수(밖 노드)를 사유별로 센다', () => {
    const all = buildRoads(fixture.roads, () => true).stats;
    const half = buildRoads(fixture.roads, westOf(126.73)).stats;
    assert.equal(all.dropped.outsideNodes, 0);
    assert.ok(half.dropped.outsideNodes > 0);
  });

  test('clipLineToArea: 밖 꼭짓점을 빼고 안쪽 연속 구간(2점 이상)만 남긴다', () => {
    const line = [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]];
    const inside = ([x]) => x !== 2 && x !== 5;
    assert.deepEqual(clipLineToArea(line, inside), [[[0, 0], [1, 0]], [[3, 0], [4, 0]]]);
  });

  test('clipRingToArea: 안 꼭짓점만 남겨 다시 닫고, 3개 미만이면 null', () => {
    const ring = [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]];
    assert.equal(clipRingToArea(ring, ([x]) => x < 3), null);
    assert.deepEqual(clipRingToArea(ring, ([x, y]) => !(x === 4 && y === 4)), [[0, 0], [4, 0], [0, 4], [0, 0]]);
    assert.deepEqual(clipRingToArea(ring, () => true), ring);
  });

  test('buildWater: 판정 함수를 주면 모든 좌표가 안이고, 꼭짓점을 잃은 면 수를 센다', () => {
    const inside = westOf(126.73);
    const { features, stats } = buildWater(fixture.water, inside);
    for (const f of features) {
      const coords = f.type === 'LineString' ? f.coordinates : f.coordinates.flat();
      for (const p of coords) assert.ok(inside(p), `${f.id} ${p}`);
    }
    assert.equal(typeof stats.trimmedPolygons, 'number');
  });
});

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

import { boundaryQuery, focusBbox, recordFetchedAt, parseCollectArgs, queryTiles, keepCollectedParts, fetchWithSplit, hasSplitCache, mirrorsFor, MIRRORS, describePart, readSavedSource, retryAdvice } from '../scripts/collect-osm.mjs';
import { loadRegion } from '../scripts/lib/region.mjs';

describe('collect-osm: 지역 설정으로 만든 쿼리', () => {
  test('namdong 경계 쿼리는 V1 원본 쿼리와 글자 하나까지 같다 (원본 캐시 해시 유지)', async () => {
    const v1 = readFileSync(join(ROOT, 'maps', 'raw', 'osm', 'boundary-7f7ace4da8.overpassql'), 'utf8');
    assert.equal(`${boundaryQuery(await loadRegion('namdong'))}\n`, v1);
  });

  test('incheon 경계 쿼리는 포함·제외 구를 모두 한 번에 받는다', async () => {
    const q = boundaryQuery(await loadRegion('incheon'));
    for (const name of ['부평구', '계양구', '미추홀구', '남동구', '연수구', '제물포구', '서해구', '검단구', '영종구']) {
      assert.match(q, new RegExp(`\\["name"="${name}"\\]`), name);
    }
    assert.doesNotMatch(q, /강화군|옹진군/);
    assert.match(q, /out geom;$/);
  });

  test('namdong 집중구역 bbox는 V1 window.json의 focus.bbox와 같다', async () => {
    const region = await loadRegion('namdong');
    const win = JSON.parse(readFileSync(join(ROOT, 'maps', 'processed', 'namdong', 'window.json'), 'utf8'));
    assert.deepEqual(focusBbox(region), win.focus.bbox);
  });
});

describe('queryTiles (큰 데이터 창을 나눠 질의)', () => {
  test('osmTiles가 없으면 이름 없는 타일 하나(창 그대로, V1 쿼리·캐시 유지)', () => {
    assert.deepEqual(queryTiles([0, 0, 1, 1], undefined), [{ name: '', bbox: [0, 0, 1, 1] }]);
  });

  test('rows×cols로 나누고 이웃 타일과 경계를 같은 값으로 공유한다', () => {
    const tiles = queryTiles([126.5, 37.3, 126.8, 37.6], { rows: 3, cols: 3 });
    assert.equal(tiles.length, 9);
    assert.deepEqual(tiles.map((t) => t.name), ['r1c1', 'r1c2', 'r1c3', 'r2c1', 'r2c2', 'r2c3', 'r3c1', 'r3c2', 'r3c3']);
    const byName = Object.fromEntries(tiles.map((t) => [t.name, t.bbox]));
    assert.equal(byName.r1c1[2], byName.r1c2[0]);
    assert.equal(byName.r1c1[1], byName.r2c1[3]);
    assert.deepEqual([byName.r3c1[0], byName.r3c1[1], byName.r1c3[2], byName.r1c3[3]], [126.5, 37.3, 126.8, 37.6]);
  });
});

describe('keepCollectedParts (--only boundary로 다시 받을 때)', () => {
  const previous = {
    fetchedAt: 'T0', rawFiles: ['b.json', 'r.json', 'w.json'], counts: { roads: {} }, processedAt: 'P',
    queries: { boundary: { file: 'b.json' }, roads: [{ tile: 'r1c1', file: 'r.json' }], water: [{ part: 'water-lines', file: 'w.json' }] },
  };

  test('경계 원본이 같으면 이미 받은 도로·수계 기록과 정제 건수를 지우지 않는다', () => {
    const record = keepCollectedParts(previous, { fetchedAt: 'T0', rawFiles: ['b.json'], queries: { boundary: { file: 'b.json' } } });
    assert.deepEqual(record.queries.roads, previous.queries.roads);
    assert.deepEqual(record.queries.water, previous.queries.water);
    assert.deepEqual(record.rawFiles, ['b.json', 'r.json', 'w.json']);
    assert.deepEqual(record.counts, previous.counts);
  });

  test('경계 원본이 바뀌었으면 옛 도로·수계 기록을 버린다 (창이 달라졌을 수 있다)', () => {
    const fresh = { fetchedAt: 'T1', rawFiles: ['b2.json'], queries: { boundary: { file: 'b2.json' } } };
    assert.deepEqual(keepCollectedParts(previous, fresh), fresh);
  });

  test('이전 기록이 없으면 그대로', () => {
    const fresh = { rawFiles: ['b.json'], queries: { boundary: { file: 'b.json' } } };
    assert.deepEqual(keepCollectedParts(undefined, fresh), fresh);
  });
});

describe('parseCollectArgs', () => {
  test('기본은 경계·도로·수계 모두, VPN 아님', () => {
    assert.deepEqual(parseCollectArgs([]), { onlyBoundary: false, viaVpn: false });
  });

  test('--only boundary면 경계만 받는다', () => {
    assert.deepEqual(parseCollectArgs(['--only', 'boundary', '--via-vpn']), { onlyBoundary: true, viaVpn: true });
  });

  test('모르는 --only 값이나 인자는 실패한다', () => {
    assert.throws(() => parseCollectArgs(['--only', 'roads']), /--only/);
    assert.throws(() => parseCollectArgs(['--fast']), /--fast/);
  });
});

describe('recordFetchedAt (지역 수집 기록의 수집 시각)', () => {
  test('모든 조각을 캐시에서 읽었으면 이전 기록의 수집 시각을 그대로 둔다', () => {
    assert.equal(recordFetchedAt([{ cached: true }, { cached: true }], { fetchedAt: 'T0' }, 'NOW'), 'T0');
  });

  test('한 조각이라도 새로 받았으면 지금 시각이다', () => {
    assert.equal(recordFetchedAt([{ cached: true }, { cached: false }], { fetchedAt: 'T0' }, 'NOW'), 'NOW');
  });

  test('이전 기록이 없으면 지금 시각이다', () => {
    assert.equal(recordFetchedAt([{ cached: true }], undefined, 'NOW'), 'NOW');
  });
});

import { osmRecordFor } from '../scripts/process/osm.mjs';

describe('osmRecordFor (manifest에서 이 지역의 OSM 수집 기록을 꺼낸다)', () => {
  const entry = { id: 'osm', source: 'OSM', regions: { namdong: { queries: { boundary: { file: 'a' } }, fetchedAt: 'T' } } };

  test('그 지역 기록에 공유 필드를 얹어 돌려준다', () => {
    const r = osmRecordFor(entry, { id: 'namdong' });
    assert.equal(r.source, 'OSM');
    assert.equal(r.queries.boundary.file, 'a');
  });

  test('그 지역 기록이 없으면 수집 명령과 함께 멈춘다 (다른 지역 원본으로 정제·빌드하지 않게)', () => {
    assert.throws(() => osmRecordFor(entry, { id: 'incheon' }), /collect-osm\.mjs --region incheon/);
  });

  test('osm 항목 자체가 없어도 멈춘다', () => {
    assert.throws(() => osmRecordFor(undefined, { id: 'namdong' }), /collect-osm/);
  });

  test('저장소 manifest에 남동구 OSM 기록이 있다', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'maps', 'manifest.json'), 'utf8'));
    assert.ok(osmRecordFor(manifest.sources.find((s) => s.id === 'osm'), { id: 'namdong' }).queries.roads);
  });
});

describe('removeRoadWaterOutputs (경계만 다시 정제할 때 이전 경계로 자른 결과를 남기지 않는다)', () => {
  test('roads·nodes·water 결과만 지우고 경계와 다른 파일은 둔다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'osm-stale-'));
    for (const name of ['boundary.json', 'roads.json', 'nodes.json', 'water.json', 'hydrants.json']) await writeFile(join(dir, name), '{}');
    const removed = await removeRoadWaterOutputs(dir);
    assert.deepEqual((await readdir(dir)).sort(), ['boundary.json', 'hydrants.json']);
    assert.deepEqual(removed, ['roads.json', 'nodes.json', 'water.json']);
  });

  test('지울 파일이 없으면 아무것도 하지 않는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'osm-stale-'));
    assert.deepEqual(await removeRoadWaterOutputs(dir), []);
  });
});

describe('fetchWithSplit (미러가 모두 실패한 타일은 2×2로 쪼개 다시 받는다)', () => {
  const mirrorsFailed = () => Object.assign(new Error('모든 서버에서 실패했습니다'), { attempts: [] });

  test('성공하면 그 타일 하나다', async () => {
    const parts = await fetchWithSplit({ name: 'r2c1', bbox: [0, 0, 2, 2] }, async (t) => t.name);
    assert.deepEqual(parts, [{ tile: { name: 'r2c1', bbox: [0, 0, 2, 2] }, result: 'r2c1' }]);
  });

  test('실패하면 2×2로 쪼개고, 이름은 원래 타일 뒤에 붙여 기존 캐시 이름과 겹치지 않는다', async () => {
    const fetchTile = async (t) => { if (t.name === 'r2c1') throw mirrorsFailed(); return t.name; };
    const parts = await fetchWithSplit({ name: 'r2c1', bbox: [0, 0, 2, 2] }, fetchTile);
    assert.deepEqual(parts.map((p) => p.tile.name), ['r2c1-r1c1', 'r2c1-r1c2', 'r2c1-r2c1', 'r2c1-r2c2']);
    assert.deepEqual(parts.map((p) => p.tile.bbox), [[0, 1, 1, 2], [1, 1, 2, 2], [0, 0, 1, 1], [1, 0, 2, 1]]);
  });

  test('쪼갠 조각도 실패하면 한 번 더 쪼개고, 그 아래에서도 실패하면 오류를 그대로 던진다', async () => {
    const failing = new Set(['r2c1', 'r2c1-r1c1']);
    const fetchTile = async (t) => { if (failing.has(t.name)) throw mirrorsFailed(); return t.name; };
    const parts = await fetchWithSplit({ name: 'r2c1', bbox: [0, 0, 2, 2] }, fetchTile);
    assert.equal(parts.length, 7);
    assert.ok(parts.some((p) => p.tile.name === 'r2c1-r1c1-r2c2'));
    await assert.rejects(fetchWithSplit({ name: 'x', bbox: [0, 0, 1, 1] }, async () => { throw mirrorsFailed(); }), /모든 서버에서 실패/);
  });

  test('미러 실패가 아닌 오류는 쪼개지 않고 바로 던진다', async () => {
    let calls = 0;
    const fetchTile = async () => { calls++; throw new Error('JSON 파싱 실패'); };
    await assert.rejects(fetchWithSplit({ name: 'r1c1', bbox: [0, 0, 1, 1] }, fetchTile), /JSON 파싱 실패/);
    assert.equal(calls, 1);
  });

  test('이미 쪼개 받은 타일이면 큰 타일을 다시 시도하지 않고 바로 쪼갠다', async () => {
    const asked = [];
    const fetchTile = async (t) => { asked.push(t.name); return t.name; };
    const splitBefore = new Set(['r2c1']);
    const parts = await fetchWithSplit({ name: 'r2c1', bbox: [0, 0, 2, 2] }, fetchTile, { splitFirst: (t) => splitBefore.has(t.name) });
    assert.deepEqual(asked, ['r2c1-r1c1', 'r2c1-r1c2', 'r2c1-r2c1', 'r2c1-r2c2']);
    assert.equal(parts.length, 4);
  });

  test('쪼갤 깊이가 남지 않았으면 splitFirst여도 그 타일을 받는다', async () => {
    const parts = await fetchWithSplit({ name: 'r1c1', bbox: [0, 0, 1, 1] }, async (t) => t.name, { maxDepth: 0, splitFirst: () => true });
    assert.deepEqual(parts.map((p) => p.tile.name), ['r1c1']);
  });

  test('이름 없는 타일(타일링 없음)을 쪼개면 조각 이름만 쓴다', async () => {
    const fetchTile = async (t) => { if (t.name === '') throw mirrorsFailed(); return t.name; };
    const parts = await fetchWithSplit({ name: '', bbox: [0, 0, 2, 2] }, fetchTile);
    assert.deepEqual(parts.map((p) => p.tile.name), ['r1c1', 'r1c2', 'r2c1', 'r2c2']);
  });
});

describe('hasSplitCache (전에 쪼갠 적이 있는가)', () => {
  const raw = ['roads-r2c1-758cc7511e.overpassql', 'roads-r2c1-r1c1-2413d95aed.json', 'roads-r3c1-r1c1-aa.overpassql', 'roads-r1c1-28bc86b013.json', 'roads-r1c1-28bc86b013.overpassql'];

  test('받은 조각 원본(.json)이 있으면 참이다', () => {
    assert.equal(hasSplitCache(raw, 'roads-r2c1'), true);
  });

  test('조각 쿼리 파일만 있어도 참이다 (조각 쿼리는 큰 타일이 실패해 쪼갤 때만 생긴다)', () => {
    assert.equal(hasSplitCache(raw, 'roads-r3c1'), true);
  });

  test('타일 자신의 원본·쿼리 파일만 있으면 거짓이다', () => {
    assert.equal(hasSplitCache(raw, 'roads-r1c1'), false);
  });
});

describe('mirrorsFor (네트워크에 따른 Overpass 서버 목록)', () => {
  test('직접 연결이면 이 IP를 차단한 overpass-api.de를 빼고 미러만 쓴다', () => {
    assert.deepEqual(mirrorsFor({ viaVpn: false }), MIRRORS);
    assert.ok(!mirrorsFor({ viaVpn: false }).some((u) => u.includes('overpass-api.de')));
  });

  test('VPN이면 overpass-api.de를 맨 앞에 두고 미러를 뒤에 잇는다', () => {
    assert.deepEqual(mirrorsFor({ viaVpn: true }), ['https://overpass-api.de/api/interpreter', ...MIRRORS]);
  });
});

describe('describePart (조각마다 어디서·언제 받았는지)', () => {
  const base = { file: 'maps/raw/osm/roads-r1c1-aa.json', hash: 'aa', osmBase: '2026-12-12T15:40:35Z', elements: 3 };
  const now = { network: 'VPN', fetchedAt: '2026-12-13T06:00:00+09:00' };

  test('이번에 받은 조각은 받은 서버와 이번 네트워크·시각이다', () => {
    const d = describePart({ ...base, cached: false, server: 'https://overpass-api.de/api/interpreter' }, undefined, now);
    assert.deepEqual(d, { ...base, server: 'https://overpass-api.de/api/interpreter', network: 'VPN', fetchedAt: '2026-12-13T06:00:00+09:00' });
  });

  test('캐시 조각은 이전 manifest 기록을 잇는다', () => {
    const prev = { server: 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', network: '직접 연결 (VPN 없음)', fetchedAt: '2026-12-13T00:50:09+09:00' };
    assert.deepEqual(describePart({ ...base, cached: true, server: null }, prev, now), { ...base, ...prev });
  });

  test('실패로 끝난 실행에서 받아 manifest에 없던 조각은 옆에 남긴 출처 파일을 쓴다', () => {
    const saved = { server: 'https://overpass.private.coffee/api/interpreter', network: '직접 연결 (VPN 없음)', fetchedAt: '2026-12-13T02:31:00+09:00' };
    assert.deepEqual(describePart({ ...base, cached: true, server: null, saved }, undefined, now), { ...base, ...saved });
  });

  test('이전 manifest 기록이 비어 있으면(null) 출처 파일을 쓴다', () => {
    const emptyPrev = { server: null, network: null, fetchedAt: null };
    const saved = { server: 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', network: '직접 연결 (VPN 없음)', fetchedAt: '2026-12-13T01:00:00+09:00' };
    assert.deepEqual(describePart({ ...base, cached: true, server: null, saved }, emptyPrev, now), { ...base, ...saved });
  });

  test('어디에도 기록이 없으면 null로 둔다', () => {
    assert.deepEqual(describePart({ ...base, cached: true, server: null }, undefined, now), { ...base, server: null, network: null, fetchedAt: null });
  });
});

describe('readSavedSource (원본 옆 출처 파일 읽기)', () => {
  test('있으면 읽고, 없거나 잘린 파일이면 undefined로 둔다(수집을 멈추지 않는다)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'osm-source-'));
    const ok = join(dir, 'a.source.json');
    const broken = join(dir, 'b.source.json');
    await writeFile(ok, '{"server":"https://overpass-api.de/api/interpreter","network":"VPN","fetchedAt":"2026-12-13T06:00:00+09:00"}');
    await writeFile(broken, '{"server":"https://overpass');
    assert.equal((await readSavedSource(ok)).network, 'VPN');
    assert.equal(await readSavedSource(broken), undefined);
    assert.equal(await readSavedSource(join(dir, 'none.source.json')), undefined);
  });
});

describe('retryAdvice (모든 서버가 실패했을 때 다시 실행 안내)', () => {
  test('지역을 적어 기본 지역이 아닌 수집도 같은 지역으로 다시 실행하게 한다', () => {
    assert.match(retryAdvice('namdong'), /node scripts\/collect-osm\.mjs --region namdong --via-vpn/);
  });
});
