import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { srgbToOklab } from '../src/color/oklab.js';
import { setOrigin, toLocal } from '../src/geo/project.js';
import { THEME } from '../src/theme.js';

const { createSchoolzoneLayer } = await import('../src/layers/schoolzones.js');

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
