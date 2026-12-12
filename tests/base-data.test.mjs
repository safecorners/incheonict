import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { roadTier, roadSegments, ringToShapePoints, wireSegments } from '../src/layers/base-data.js';
import { toLocal, setOrigin } from '../src/geo/project.js';

// 남동구 지역 설정(regions/namdong.json)의 원점. 투영 원점은 코드에 두지 않고 data-window에서 받는다.
const ORIGIN = { lon: 126.7317, lat: 37.447 };
setOrigin(ORIGIN);

describe('roadTier', () => {
  test('간선·보조간선·기타로 나눈다 (_link 포함)', () => {
    assert.equal(roadTier('motorway'), 'major');
    assert.equal(roadTier('primary_link'), 'major');
    assert.equal(roadTier('trunk'), 'major');
    assert.equal(roadTier('secondary'), 'mid');
    assert.equal(roadTier('tertiary_link'), 'mid');
    assert.equal(roadTier('residential'), 'minor');
    assert.equal(roadTier('service'), 'minor');
  });
});

describe('roadSegments', () => {
  const nodes = { 1: [ORIGIN.lon, ORIGIN.lat], 2: [ORIGIN.lon + 0.001, ORIGIN.lat], 3: [ORIGIN.lon + 0.001, ORIGIN.lat + 0.001] };
  const roads = [
    { id: '1', highway: 'primary', nodes: [1, 2, 3] },
    { id: '2', highway: 'residential', nodes: [3, 1] },
  ];

  test('way마다 (노드 수 - 1)개의 선분을 등급별 배열에 x,y,z 쌍으로 담는다', () => {
    const seg = roadSegments(roads, nodes);
    assert.equal(seg.major.length, 2 * 2 * 3);
    assert.equal(seg.minor.length, 1 * 2 * 3);
    assert.equal(seg.mid.length, 0);
    assert.ok(seg.major instanceof Float32Array);
  });

  test('좌표는 로컬 m (y = 0, 북쪽 = -z)', () => {
    const seg = roadSegments(roads, nodes);
    const [x2, z2] = toLocal(nodes[2]);
    assert.deepEqual([...seg.major.slice(0, 6)].map((v) => Math.round(v * 100) / 100 + 0), [0, 0, 0, Math.round(x2 * 100) / 100, 0, 0]);
    assert.ok(seg.major[11] < 0, '북쪽 점은 z < 0');
  });

  test('way 수를 등급별로 센다', () => {
    assert.deepEqual(roadSegments(roads, nodes).counts, { major: 1, mid: 0, minor: 1 });
  });
});

describe('ringToShapePoints', () => {
  test('닫는 점을 빼고 (x, 북쪽 m) 평면 좌표로 바꾼다', () => {
    const ring = [[ORIGIN.lon, ORIGIN.lat], [ORIGIN.lon + 0.01, ORIGIN.lat], [ORIGIN.lon, ORIGIN.lat + 0.01], [ORIGIN.lon, ORIGIN.lat]];
    const pts = ringToShapePoints(ring);
    assert.equal(pts.length, 3);
    assert.ok(pts[2][1] > 1000, 'Shape의 y는 북쪽 양수');
  });
});

describe('wireSegments (1단계 와이어: 구 경계 + 해안선)', () => {
  const sq = (d) => [[ORIGIN.lon, ORIGIN.lat], [ORIGIN.lon + d, ORIGIN.lat], [ORIGIN.lon + d, ORIGIN.lat + d], [ORIGIN.lon, ORIGIN.lat]];
  const boundary = { geometry: { type: 'MultiPolygon', coordinates: [[sq(0.01)], [sq(0.002)]] } };
  const water = {
    features: [
      { type: 'LineString', kind: 'coast', coordinates: [[ORIGIN.lon, ORIGIN.lat], [ORIGIN.lon, ORIGIN.lat + 0.01], [ORIGIN.lon, ORIGIN.lat + 0.02]] },
      { type: 'LineString', kind: 'river', coordinates: [[ORIGIN.lon, ORIGIN.lat], [ORIGIN.lon + 0.01, ORIGIN.lat]] },
      { type: 'Polygon', kind: 'lake', coordinates: [sq(0.001)] },
    ],
  };

  test('경계 링 선분과 해안선 선분만 담는다 (하천·호수는 2단계 이후)', () => {
    const w = wireSegments(boundary, water);
    assert.ok(w.positions instanceof Float32Array);
    assert.deepEqual(w.counts, { boundary: 6, coast: 2 });
    assert.equal(w.positions.length, (6 + 2) * 6);
  });

  test('모든 점이 지면(y = 0)에 있다', () => {
    const { positions } = wireSegments(boundary, water);
    for (let i = 1; i < positions.length; i += 3) assert.equal(positions[i], 0);
  });
});
