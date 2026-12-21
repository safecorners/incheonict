import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { srgbToOklab } from '../src/color/oklab.js';
import { setOrigin, toLocal } from '../src/geo/project.js';
import { THEME } from '../src/theme.js';

const { createSchoolzoneLayer } = await import('../src/layers/schoolzones.js');
const { SELECTION_LAYER } = await import('../src/render/view-layers.js');
const { MinEquation, CustomBlending } = await import('three');

const NOTICE = '위치 기준 300 m 예시 원 · 실제 지정 경계 자료 없음';
const ZONES = [
  { id: 'a', facility: '구월초등학교', kind: '초등학교', radius_m: 300, coord: [126.7065, 37.449] },
  { id: 'b', facility: '구월유치원', kind: '유치원', radius_m: 300, coord: [126.7085, 37.45] },
];
const chroma = (hex) => {
  const [, a, b] = srgbToOklab([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
  return Math.hypot(a, b);
};

function setup() {
  setOrigin({ lon: 126.66, lat: 37.485 });
  const layer = createSchoolzoneLayer({ zones: ZONES });
  const meshes = [];
  layer.object3d.traverse((o) => { if (o.material) meshes.push(o); });
  const hitsUnder = () => {
    const hits = [];
    for (const mesh of meshes) mesh.raycast({}, hits);
    return hits;
  };
  return { layer, meshes, hitsUnder };
}

describe('createSchoolzoneLayer (어린이보호구역 표지)', () => {
  test('클릭을 받는 것은 표지 면뿐이고, 표지 크기는 시설 마커 반지름을 따른다 (300 m 원이 아니다)', () => {
    const { layer, hitsUnder } = setup();
    layer.setMarkerScale({ shared: 2, hydrant: 2 });
    const hits = hitsUnder();
    assert.ok(hits.length > 0);
    for (const { object } of hits) {
      assert.ok(object.isInstancedMesh);
      for (const { scale } of object.instanceMatrix.matrices) assert.ok(scale[0] < 10, `표지 반지름 ${scale[0]} m`);
    }
  });

  test('표지를 고르면 시설 위치와 고지가 담긴 카드가 나온다', () => {
    const { layer, hitsUnder } = setup();
    const picked = layer.pick(hitsUnder()[0]);
    assert.equal(picked.title, '구월초등학교');
    assert.deepEqual(picked.at, toLocal(ZONES[0].coord));
    assert.ok(picked.rows.some(([, value]) => value === NOTICE));
  });

  test('카드의 고지는 자료가 적은 시설에도 늘 있다', () => {
    const { layer, hitsUnder } = setup();
    const card = layer.pick({ ...hitsUnder()[0], instanceId: 1 });
    assert.ok(card.rows.some(([, value]) => value === NOTICE));
  });

  test('다른 층의 메시는 고르지 않는다', () => {
    assert.equal(setup().layer.pick({ object: {}, instanceId: 0 }), null);
  });

  test('쉴 때 보이는 표지는 종이색이다 (유채색은 소방서 핀뿐)', () => {
    const { meshes } = setup();
    for (const mesh of meshes.filter((m) => m.visible)) assert.ok(chroma(mesh.material.color) < 0.03, mesh.material.color);
    assert.ok(chroma(THEME.scene.facilities.station) > 0.1);
  });
});

describe('볕 웅덩이 (300 m 예시 원)', () => {
  const poolsOf = (meshes) => meshes.filter((m) => m.name.startsWith('schoolzone-pool'));
  const shownPools = (meshes) => poolsOf(meshes).filter((m) => m.visible);

  test('쉴 때는 보이지 않고, 클릭도 받지 않는다', () => {
    const { meshes } = setup();
    assert.ok(poolsOf(meshes).length > 0);
    assert.equal(shownPools(meshes).length, 0);
    const hits = [];
    for (const pool of poolsOf(meshes)) pool.raycast({}, hits);
    assert.deepEqual(hits, []);
  });

  test('겹친 원은 한 겹과 같은 색이다: 바탕과 웅덩이 중 어두운 쪽을 고르는 합성이다', () => {
    for (const { material } of poolsOf(setup().meshes)) {
      assert.equal(material.blending, CustomBlending);
      assert.equal(material.blendEquation, MinEquation);
      assert.equal(material.depthWrite, false);
    }
  });

  test('웅덩이는 바닥을 어둡게 하지 않고 따뜻하게만 한다', () => {
    const [ground, pool] = [THEME.scene.map.ground, THEME.scene.schoolzonePool].map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
    assert.ok(pool[0] >= ground[0], '빨강은 바닥 그대로 남는다');
    assert.ok(pool[2] < ground[2] - 20, '파랑만 줄어든다');
    const lightness = (rgb) => srgbToOklab(rgb.map((c, i) => Math.min(c, ground[i])))[0];
    assert.ok(lightness(pool) > srgbToOklab(ground)[0] * 0.93);
  });

  test('표지를 고르면 그 시설의 원 하나만 300 m로 보이고, 풀면 사라진다', () => {
    const { layer, meshes, hitsUnder } = setup();
    const card = layer.pick({ ...hitsUnder()[0], instanceId: 1 });
    layer.showSelection(card);
    const [pool, ...rest] = shownPools(meshes);
    assert.equal(rest.length, 0);
    const [x, z] = toLocal(ZONES[1].coord);
    assert.deepEqual([pool.position.x, pool.position.z], [x, z]);
    assert.deepEqual([pool.scale.x, pool.scale.z], [300, 300]);
    layer.showSelection(null);
    assert.equal(shownPools(meshes).length, 0);
  });

  test('고른 원 하나는 선택 층에 있고, «어린이» 보기의 원 전부는 지도의 일부라 기본 층에 있다', () => {
    const { layer } = setup();
    const [all, one] = layer.object3d.children.slice(-2);
    assert.deepEqual([all.isInstancedMesh, all.layers.mask], [true, 1]);
    assert.deepEqual([one.isInstancedMesh, one.layers.mask], [undefined, 1 << SELECTION_LAYER]);
  });

  test('다른 층의 카드를 고르면 웅덩이는 사라진다', () => {
    const { layer, meshes, hitsUnder } = setup();
    layer.showSelection(layer.pick(hitsUnder()[0]));
    layer.showSelection({ kind: '건물', at: [0, 0] });
    assert.equal(shownPools(meshes).length, 0);
  });

  test('«어린이» 보기에서는 모든 시설의 원과 노란 표지가 보이고, «모형»으로 돌아오면 숨는다', () => {
    const { layer, meshes } = setup();
    layer.setMode('children');
    const shown = shownPools(meshes);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].count, ZONES.length);
    assert.deepEqual(shown[0].instanceMatrix.matrices.map((m) => m.scale[0]), [300, 300]);
    const head = meshes.find((m) => m.name === 'schoolzone-signs' && m.material.color === THEME.scene.facilities.schoolzone);
    assert.ok(head, '표지가 노란색이 된다');
    layer.setMode('model');
    assert.equal(shownPools(meshes).length, 0);
    assert.ok(!meshes.some((m) => m.visible && m.material.color === THEME.scene.facilities.schoolzone));
  });

  test('«소방» 보기에서는 웅덩이가 나오지 않는다', () => {
    const { layer, meshes } = setup();
    layer.setMode('fire');
    assert.equal(shownPools(meshes).length, 0);
  });
});
