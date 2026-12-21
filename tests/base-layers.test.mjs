import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { FLAT_ORDER } from '../src/layers/flat-order.js';
import { THEME } from '../src/theme.js';
import { setOrigin, toLocal } from '../src/geo/project.js';

const { createBaseLayers } = await import('../src/layers/base.js');

const square = (w, s, e, n) => [[w, s], [e, s], [e, n], [w, n], [w, s]];
function base() {
  setOrigin({ lon: 126.66, lat: 37.485 });
  return createBaseLayers({
    window: { bbox: [126.6, 37.4, 126.8, 37.6] },
    boundary: { geometry: { type: 'Polygon', coordinates: [square(126.62, 37.42, 126.78, 37.58)] } },
    water: { features: [{ type: 'Polygon', coordinates: [square(126.65, 37.45, 126.66, 37.46)] }, { type: 'LineString', kind: 'river', coordinates: [[126.7, 37.5], [126.71, 37.51]] }] },
    roads: { roads: [{ highway: 'primary', nodes: [0, 1] }, { highway: 'residential', nodes: [1, 2] }] },
    nodes: { nodes: [[126.65, 37.48], [126.66, 37.485], [126.67, 37.49]] },
  });
}
const meshesOf = (object) => {
  const out = [];
  object.traverse((o) => { if (o.material) out.push(o); });
  return out;
};

describe('createBaseLayers (종이 바닥)', () => {
  test('경계 밖을 덮는 사각형이 없다: 밖은 페이지 바탕이 그대로 보인다', () => {
    const { group } = base();
    const flats = meshesOf(group).filter((m) => m.geometry.constructor.name === 'PlaneGeometry');
    assert.equal(flats.length, 0);
    assert.equal('outside' in FLAT_ORDER, false);
    assert.equal('outside' in THEME.scene.map, false);
  });

  test('바닥과 페이지 바탕은 같은 종이색이라 이어진다', () => {
    assert.equal(THEME.css.finish, THEME.scene.map.ground);
  });

  test('그림자를 받을 범위는 여전히 창 전체다', () => {
    const { extent } = base();
    const [x0, z0] = toLocal([126.6, 37.6]);
    const [x1, z1] = toLocal([126.8, 37.4]);
    assert.deepEqual(extent, { x0, z0, x1, z1 });
  });

  test('땅 → 물 → 도로 → 경계 순서로 겹친다', () => {
    const orders = meshesOf(base().group).map((m) => [m.material.color, m.renderOrder]);
    const orderOf = (color) => orders.find(([c]) => c === color)?.[1];
    const { ground, water, waterLine, road, boundary } = THEME.scene.map;
    const sequence = [ground, water, waterLine, road.minor, road.major, boundary].map(orderOf);
    assert.ok(sequence.every((order) => order !== undefined), String(sequence));
    assert.deepEqual(sequence, [...sequence].sort((a, b) => a - b));
  });
});
