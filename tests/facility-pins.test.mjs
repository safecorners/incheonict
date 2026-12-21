import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { srgbToOklab } from '../src/color/oklab.js';
import { setOrigin } from '../src/geo/project.js';
import { THEME } from '../src/theme.js';
import { QUIET_HYDRANT_DISTANCE_M, STATION_SIZE_FACTOR } from '../src/layers/facility-data.js';

const { createHydrantLayer } = await import('../src/layers/hydrants.js');
const { createStationLayer } = await import('../src/layers/stations.js');

const HYDRANTS = { hydrants: [{ id: '1:a', type: '소화전', coord: [126.7065, 37.449] }, { id: '1:b', type: '급수탑', coord: [126.707, 37.4492] }] };
const STATIONS = { stations: [{ name: '남동소방서', kind: '소방서', coord: [126.7164, 37.4489] }, { name: '구월119안전센터', kind: '안전센터', coord: [126.705, 37.45] }] };
const chroma = (hex) => {
  const [, a, b] = srgbToOklab([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
  return Math.hypot(a, b);
};
function meshesOf(layer) {
  const out = [];
  layer.object3d.traverse((o) => { if (o.material) out.push(o); });
  return out;
}
const isShown = (object) => object.visible && (!object.parent || isShown(object.parent));
const shownColors = (layer) => meshesOf(layer).filter(isShown).map((m) => m.material.color);
function hitsOf(layer) {
  const hits = [];
  for (const mesh of meshesOf(layer)) mesh.raycast({}, hits);
  return hits;
}
const setup = (create, data) => {
  setOrigin({ lon: 126.66, lat: 37.485 });
  return create(data);
};

describe('소화전 핀 (쉴 때는 1.2 km 안에서만, 흰색)', () => {
  test('모형 보기에서 1.2 km까지 보이고 그보다 멀면 숨는다', () => {
    assert.equal(QUIET_HYDRANT_DISTANCE_M, 1200);
    const layer = setup(createHydrantLayer, HYDRANTS);
    layer.setViewDistance(1200);
    assert.ok(shownColors(layer).length > 0);
    layer.setViewDistance(1201);
    assert.deepEqual(shownColors(layer), []);
  });

  test('거리 때문에 숨은 소화전은 클릭되지 않는다', () => {
    const layer = setup(createHydrantLayer, HYDRANTS);
    layer.setViewDistance(900);
    assert.ok(hitsOf(layer).length > 0);
    layer.setViewDistance(5000);
    assert.deepEqual(hitsOf(layer), []);
  });

  test('거리 때문에 숨어도 레이어를 켠 상태는 그대로다 (체크박스가 바뀌지 않는다)', () => {
    const layer = setup(createHydrantLayer, HYDRANTS);
    layer.setViewDistance(5000);
    assert.equal(layer.object3d.visible, true);
  });

  test('보이고 숨는 것이 바뀐 때만 참을 돌려준다', () => {
    const layer = setup(createHydrantLayer, HYDRANTS);
    layer.setViewDistance(5000);
    assert.equal(layer.setViewDistance(6000), false);
    assert.equal(layer.setViewDistance(1000), true);
    assert.equal(layer.setViewDistance(900), false);
  });

  test('모형 보기의 핀은 종이색이고, «소방» 보기에서는 머리가 파랗고 멀리서도 보인다', () => {
    const layer = setup(createHydrantLayer, HYDRANTS);
    layer.setViewDistance(800);
    for (const color of shownColors(layer)) assert.ok(chroma(color) < 0.03, color);
    layer.setMode('fire');
    layer.setViewDistance(50000);
    assert.ok(shownColors(layer).includes(THEME.scene.facilities.hydrant));
    layer.setMode('model');
    assert.deepEqual(shownColors(layer), []);
  });

  test('핀을 고르면 그 소화전의 카드가 나온다', () => {
    const layer = setup(createHydrantLayer, HYDRANTS);
    layer.setViewDistance(800);
    assert.equal(layer.pick({ ...hitsOf(layer)[0], instanceId: 1 }).title, '급수탑');
  });
});

describe('소방서 핀 (쉬는 화면의 유일한 유채색)', () => {
  test('어느 보기에서나 머리가 빨갛다', () => {
    const layer = setup(createStationLayer, STATIONS);
    for (const mode of ['model', 'fire', 'children']) {
      layer.setMode?.(mode);
      assert.equal(shownColors(layer).filter((c) => c === THEME.scene.facilities.station).length, 2);
    }
  });

  test('핀은 전(공유 반지름의 2.6배)보다 작다', () => {
    assert.ok(STATION_SIZE_FACTOR < 2.6 && STATION_SIZE_FACTOR >= 1.5);
  });

  test('소방서와 안전센터는 머리 모양이 다르고 카드가 맞다', () => {
    const layer = setup(createStationLayer, STATIONS);
    const heads = meshesOf(layer).filter((m) => m.material.color === THEME.scene.facilities.station);
    assert.notEqual(heads[0].geometry.constructor, heads[1].geometry.constructor);
    assert.deepEqual(heads.map((object) => layer.pick({ object, instanceId: 0 }).title), ['남동소방서', '구월119안전센터']);
  });
});

describe('핀 그림자', () => {
  test('그림자를 켜면 핀도 그림자를 드리운다 (흰 바닥 위 흰 핀이 보이게)', () => {
    for (const layer of [setup(createHydrantLayer, HYDRANTS), setup(createStationLayer, STATIONS)]) {
      layer.setShadows(true);
      assert.ok(meshesOf(layer).every((m) => m.castShadow));
      layer.setShadows(false);
      assert.ok(meshesOf(layer).every((m) => !m.castShadow));
    }
  });

  test('핀 크기가 바뀐 때만 참을 돌려준다', () => {
    const layer = setup(createStationLayer, STATIONS);
    assert.equal(layer.setMarkerScale({ shared: 3 }), true);
    assert.equal(layer.setMarkerScale({ shared: 3 }), false);
  });
});
