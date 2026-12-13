import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT } from '../scripts/lib/common.mjs';
import { aoiFromBoundary } from '../src/geo/aoi.js';

const DIR = join(ROOT, 'maps', 'processed', 'incheon');
const read = (name) => JSON.parse(readFileSync(join(DIR, name), 'utf8'));
const have = (...names) => names.every((n) => existsSync(join(DIR, n)));
const regionRecord = (id) => JSON.parse(readFileSync(join(ROOT, 'maps', 'manifest.json'), 'utf8')).sources.find((s) => s.id === id).regions.incheon;
const EXCLUDED_PLACE = /영종구|강화군|옹진군|시흥시/;

describe('인천 내륙 시설 (maps/processed/incheon)', { skip: !have('boundary.json', 'hydrants.json', 'schoolzones.json', 'stations.json') && '정제 결과 없음' }, () => {
  const inside = () => aoiFromBoundary(read('boundary.json')).contains;
  const hasStationFields = (s) => s.name && ['소방서', '안전센터'].includes(s.kind) && s.parent
    && ['centers', 'stations'].includes(s.coordSource) && (s.vehicles === null || typeof s.vehicles === 'object');
  const sources = [
    ['hydrants.json', 'hydrants', 'hydrants', (h) => h.type],
    ['schoolzones.json', 'zones', 'schoolzones', (z) => z.facility && z.radius_m > 0],
    ['stations.json', 'stations', 'stations', hasStationFields],
  ];

  for (const [file, key, id, hasFields] of sources) {
    test(`${id}: meta.source가 ${id}이고 모든 항목에 필수 필드가 있다`, () => {
      const data = read(file);
      assert.equal(data.meta.source, id);
      for (const x of data[key]) assert.ok(x.id && hasFields(x), x.id);
    });

    test(`${id}: 건수 > 0, 모든 좌표가 AOI 안, id 유일, manifest 인천 기록과 건수가 같다`, () => {
      const data = read(file);
      const items = data[key];
      const isInside = inside();
      assert.ok(items.length > 0);
      assert.equal(data.meta.count, items.length);
      assert.equal(new Set(items.map((x) => x.id)).size, items.length);
      for (const x of items) assert.ok(isInside(x.coord), `${x.id} ${x.coord}`);
      assert.equal(regionRecord(id).counts.inWindow, items.length);
    });

    test(`${id}: 영종·강화·옹진·시흥 주소의 시설이 0건이다`, () => {
      const offending = read(file)[key].filter((x) => EXCLUDED_PLACE.test(x.address ?? ''));
      assert.deepEqual(offending.map((x) => `${x.id} ${x.address}`), []);
    });
  }

  test('stations: manifest 인천 기록에 좌표 뒤바뀜과 좌표 출처 건수가 있다', () => {
    const { counts } = regionRecord('stations');
    assert.ok(counts.swappedCoord);
    assert.ok(counts.coordSource);
  });

  test('stations: 남동소방서와 산하 4개 센터가 있고 차량 정보는 null이다', () => {
    const byName = Object.fromEntries(read('stations.json').stations.map((s) => [s.name, s]));
    assert.ok(byName['남동소방서']);
    for (const n of ['간석', '만수', '구월', '담방']) {
      const s = byName[`${n}119안전센터`];
      assert.ok(s, n);
      assert.equal(s.parent, '남동소방서');
      assert.equal(s.vehicles, null);
    }
  });

  test('stations: 영종소방서·공항소방서·강화소방서는 빠진다', () => {
    const names = read('stations.json').stations.map((s) => s.name);
    for (const n of ['영종소방서', '공항소방서', '강화소방서']) assert.ok(!names.includes(n), n);
  });
});

describe('인천 내륙 도로·수계 (maps/processed/incheon)', { skip: !have('boundary.json', 'roads.json', 'nodes.json', 'water.json') && '정제 결과 없음' }, () => {
  test('모든 도로 노드가 AOI 안이고 roads의 노드 id가 모두 nodes에 있다', () => {
    const isInside = aoiFromBoundary(read('boundary.json')).contains;
    const { roads } = read('roads.json');
    const { nodes } = read('nodes.json');
    assert.ok(roads.length > 0);
    for (const r of roads) for (const n of r.nodes) assert.ok(nodes[n], `${r.id} 노드 ${n} 없음`);
    for (const [id, p] of Object.entries(nodes)) assert.ok(isInside(p), `노드 ${id} ${p}`);
  });

  test('모든 수계 좌표가 AOI 안이다', () => {
    const isInside = aoiFromBoundary(read('boundary.json')).contains;
    const { features } = read('water.json');
    assert.ok(features.length > 0);
    for (const f of features) {
      const points = f.type === 'LineString' ? f.coordinates : f.coordinates.flat();
      for (const p of points) assert.ok(isInside(p), `${f.id} ${p}`);
    }
  });

  test('manifest 인천 기록에 버린 way·노드 수가 사유별로 있다', () => {
    const { counts } = regionRecord('osm');
    assert.equal(typeof counts.roads.dropped.outOfWindow, 'number');
    assert.equal(typeof counts.roads.dropped.outsideNodes, 'number');
    assert.equal(typeof counts.water.dropped.outOfWindow, 'number');
    assert.equal(typeof counts.water.trimmedPolygons, 'number');
  });
});
