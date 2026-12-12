import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { chunkBuildings, chunkBlockId, DEFAULT_CHUNK_M } from '../scripts/lib/building-chunks.mjs';
import { toLocal } from '../src/geo/project.js';

const ORIGIN = { lon: 126.70, lat: 37.40 };
const square = (lon, lat, d = 0.0001) => [[lon, lat], [lon, lat + d], [lon + d, lat + d], [lon + d, lat], [lon, lat]];
const building = (id, lon, lat) => ({ id, ring: square(lon, lat) });
const anchorOf = (b) => {
  const pts = b.ring.map((p) => toLocal(p, ORIGIN));
  const xs = pts.map(([x]) => x);
  const zs = pts.map(([, z]) => z);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
};

describe('chunkBuildings (건물을 격자 조각으로)', () => {
  const buildings = [
    building('a', 126.7001, 37.4001),
    building('b', 126.7300, 37.4001),
    building('c', 126.7002, 37.4002),
    building('d', 126.7001, 37.4300),
    building('e', 126.6800, 37.3900),
  ];

  test('모든 건물을 정확히 한 번씩 담는다', () => {
    const chunks = chunkBuildings(buildings, { origin: ORIGIN, size_m: 1000 });
    const ids = chunks.flatMap((c) => c.buildings.map((b) => b.id)).sort();
    assert.deepEqual(ids, ['a', 'b', 'c', 'd', 'e']);
  });

  test('건물은 바깥 링 bbox 중심이 든 칸(col, row)에 간다', () => {
    for (const c of chunkBuildings(buildings, { origin: ORIGIN, size_m: 1000 })) {
      for (const b of c.buildings) {
        const [x, z] = anchorOf(b);
        assert.deepEqual([c.col, c.row], [Math.floor(x / 1000), Math.floor(z / 1000)], b.id);
      }
    }
  });

  test('빈 칸은 만들지 않고, 같은 칸 안에서는 원래 순서를 지킨다', () => {
    const chunks = chunkBuildings(buildings, { origin: ORIGIN, size_m: 1000 });
    assert.equal(chunks.length, 4);
    assert.deepEqual(chunks.find((c) => c.buildings.length === 2).buildings.map((b) => b.id), ['a', 'c']);
  });

  test('초점에서 가까운 칸부터 놓는다 (가까운 곳부터 쌓이게)', () => {
    const focus = toLocal([126.7301, 37.4001], ORIGIN);
    const chunks = chunkBuildings(buildings, { origin: ORIGIN, size_m: 1000, focus });
    assert.deepEqual(chunks[0].buildings.map((b) => b.id), ['b']);
    const centerDistance = (c) => Math.hypot((c.col + 0.5) * 1000 - focus[0], (c.row + 0.5) * 1000 - focus[1]);
    for (let i = 1; i < chunks.length; i++) assert.ok(centerDistance(chunks[i - 1]) <= centerDistance(chunks[i]));
  });

  test('조각이 커지면 칸 수가 줄고 건물 수는 그대로다', () => {
    const small = chunkBuildings(buildings, { origin: ORIGIN, size_m: 500 });
    const big = chunkBuildings(buildings, { origin: ORIGIN, size_m: 10_000 });
    assert.ok(big.length < small.length);
    assert.equal(big.reduce((s, c) => s + c.buildings.length, 0), 5);
  });

  test('조각 크기는 양수여야 한다', () => {
    assert.throws(() => chunkBuildings(buildings, { origin: ORIGIN, size_m: 0 }), /조각 크기/);
  });
});

describe('chunkBlockId', () => {
  test('HTML 블록 id는 data-buildings-<순번>이다', () => {
    assert.equal(chunkBlockId(0), 'data-buildings-0');
    assert.equal(chunkBlockId(12), 'data-buildings-12');
  });

  test('기본 조각 크기는 1 km다 (M3에서 후보 비교 후 정한다)', () => {
    assert.equal(DEFAULT_CHUNK_M, 1000);
  });
});
