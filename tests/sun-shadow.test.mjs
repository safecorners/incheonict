import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { fitSunShadow, SHADOW_MAP_SIZE } from '../src/techniques/shadow.js';

const { createSunShadow } = await import('../src/render/sun-shadow.js');
const { DirectionalLight, MeshLambertMaterial, MultiplyBlending } = await import('three');

function setup() {
  const renderer = { shadowMap: { enabled: false, autoUpdate: true, needsUpdate: false } };
  const sun = new DirectionalLight();
  const casterCalls = [];
  const casters = { setShadows: (on) => casterCalls.push(on) };
  const plateColorFor = ([, sineOfElevation]) => [1 / sineOfElevation, 1, 0.5];
  const shadow = createSunShadow({ renderer, sun, casters, ground: { center: [100, -200], width_m: 30000, depth_m: 20000 }, plateColorFor });
  return { renderer, sun, casterCalls, shadow };
}
const SUN = [0.56, 0.54, 0.63];
const view = (over = {}) => ({ target: [500, 0, -800], viewDistance_m: 6000, fov_deg: 35, aspect: 1.6, sunPosition: SUN, ...over });

describe('createSunShadow (해 그림자 켜고 끄기)', () => {
  test('처음에는 꺼져 있다: 해가 그림자를 드리우지 않고 그림자 받는 판도 숨는다', () => {
    const { renderer, sun, shadow } = setup();
    assert.equal(renderer.shadowMap.enabled, true);
    assert.equal(sun.shadow.mapSize.x, SHADOW_MAP_SIZE);
    assert.equal(sun.castShadow, false);
    assert.equal(shadow.object3d.visible, false);
    assert.equal(shadow.object3d.receiveShadow, true);
  });

  test('받는 판은 바닥에 조도를 곱하는 조도판이다: 투명한 곱하기 합성이고 깊이를 쓰지 않는다', () => {
    const { material } = setup().shadow.object3d;
    assert.equal(material.constructor, MeshLambertMaterial);
    assert.equal(material.blending, MultiplyBlending);
    assert.deepEqual([material.premultipliedAlpha, material.transparent, material.depthWrite], [true, true, false]);
  });

  test('해 방향을 맞출 때 조도판 색도 그 해의 볕에 맞춘다', () => {
    const { shadow } = setup();
    shadow.setEnabled(true);
    shadow.update(view({ sunPosition: [0, 1, 0] }));
    const { r, g, b } = shadow.object3d.material.color;
    assert.deepEqual([r, g, b], [1, 1, 0.5]);
    shadow.update(view({ sunPosition: [Math.sqrt(0.75), 0.5, 0] }));
    assert.ok(Math.abs(shadow.object3d.material.color.r - 2) < 1e-9);
  });

  test('켜고 끄면 해·받는 판·건물이 함께 바뀐다', () => {
    const { sun, casterCalls, shadow } = setup();
    shadow.setEnabled(true);
    assert.deepEqual([sun.castShadow, shadow.object3d.visible], [true, true]);
    shadow.setEnabled(false);
    assert.deepEqual([sun.castShadow, shadow.object3d.visible], [false, false]);
    assert.deepEqual(casterCalls, [true, false]);
  });

  test('켜져 있을 때만 그림자 카메라를 맞추고, 맞춤이 같으면 다시 맞추지 않는다', () => {
    const { sun, shadow } = setup();
    const camera = sun.shadow.camera;
    assert.equal(shadow.update(view()), false);
    shadow.setEnabled(true);
    assert.equal(shadow.update(view()), true);
    assert.equal(shadow.update(view({ viewDistance_m: 6100 })), false);
    assert.equal(camera.projectionUpdates, 1);
    const fit = fitSunShadow(view());
    assert.deepEqual([camera.left, camera.right, camera.top, camera.bottom, camera.near, camera.far], [-fit.halfSize_m, fit.halfSize_m, fit.halfSize_m, -fit.halfSize_m, fit.near, fit.far]);
    assert.equal(sun.shadow.normalBias, fit.normalBias_m);
  });

  test('그림자 세기를 바꿔도 그림자 카메라를 다시 맞추지 않는다', () => {
    const { sun, shadow } = setup();
    shadow.setEnabled(true);
    shadow.update(view());
    shadow.setStrength(0.4);
    assert.equal(sun.shadow.intensity, 0.4);
    assert.equal(shadow.update(view()), false);
  });

  test('다시 켜면 그림자 카메라를 새로 맞춘다 (끈 동안 시점이 바뀌었을 수 있다)', () => {
    const { sun, shadow } = setup();
    shadow.setEnabled(true);
    shadow.update(view());
    shadow.setEnabled(false);
    shadow.setEnabled(true);
    assert.equal(shadow.update(view()), true);
    assert.equal(sun.shadow.camera.projectionUpdates, 2);
  });

  test('시점이 그대로여도 해 방향이 바뀌면 다시 맞춘다', () => {
    const { sun, shadow } = setup();
    shadow.setEnabled(true);
    shadow.update(view());
    assert.equal(shadow.update(view({ sunPosition: [-0.5, 0.6, 0.62] })), true);
    assert.ok(sun.position.x < sun.target.position.x, '서쪽 해로 옮겨 간다');
    assert.equal(shadow.update(view({ sunPosition: [-0.5, 0.6, 0.62] })), false);
  });

  test('그림자를 꺼도 해 방향은 따라간다 (해 다이얼로 시각을 바꿀 수 있다)', () => {
    const { renderer, sun, shadow } = setup();
    shadow.setEnabled(false);
    shadow.update(view({ sunPosition: [-0.5, 0.6, 0.62] }));
    assert.ok(sun.position.x < sun.target.position.x);
    assert.equal(renderer.shadowMap.needsUpdate, false);
  });

  test('해를 옮겨 맞춰도 빛 방향은 받은 해 방향 그대로다', () => {
    const { sun, shadow } = setup();
    shadow.setEnabled(true);
    shadow.update(view({ target: [9000, 0, 4000] }));
    const d = [sun.position.x - sun.target.position.x, sun.position.y - sun.target.position.y, sun.position.z - sun.target.position.z];
    d.forEach((v, i) => assert.ok(Math.abs(v / Math.hypot(...d) - SUN[i] / Math.hypot(...SUN)) < 1e-9));
    assert.ok(sun.target.matrixWorldUpdates > 0);
  });
});

describe('그림자 지도 조건부 갱신 (바뀌었을 때만 다시 그린다)', () => {
  const draw = (renderer) => {
    const drawn = renderer.shadowMap.needsUpdate;
    renderer.shadowMap.needsUpdate = false;
    return drawn;
  };

  test('three의 매 프레임 자동 갱신을 끈다', () => {
    assert.equal(setup().renderer.shadowMap.autoUpdate, false);
  });

  test('켠 뒤 첫 프레임에 한 번 그리고, 시점이 그대로면 다시 그리지 않는다', () => {
    const { renderer, shadow } = setup();
    shadow.setEnabled(true);
    const drawn = [];
    for (let frame = 0; frame < 5; frame++) {
      shadow.update(view());
      drawn.push(draw(renderer));
    }
    assert.deepEqual(drawn, [true, false, false, false, false]);
  });

  test('맞춤이나 해 방향이 바뀌면 그 프레임에 한 번 그린다', () => {
    const { renderer, shadow } = setup();
    shadow.setEnabled(true);
    const drawnAt = (over) => {
      shadow.update(view(over));
      return draw(renderer);
    };
    assert.deepEqual([drawnAt(), drawnAt({ viewDistance_m: 1000 }), drawnAt({ viewDistance_m: 1000 }), drawnAt({ viewDistance_m: 1000, sunPosition: [1, 1, 0] })], [true, true, false, true]);
  });

  test('시점이 같아도 건물이 바뀌었다고 알리면 다음 프레임에 한 번 그린다', () => {
    const { renderer, shadow } = setup();
    shadow.setEnabled(true);
    shadow.update(view());
    draw(renderer);
    shadow.invalidate();
    shadow.update(view());
    assert.equal(draw(renderer), true);
    shadow.update(view());
    assert.equal(draw(renderer), false);
  });

  test('지금 맞춤에 찍히는 상자인지 알려 준다. 아직 맞추지 않았으면 찍히는 것으로 본다', () => {
    const { shadow } = setup();
    const farBox = [90000, 0, 90000, 90100, 30, 90100];
    assert.equal(shadow.reaches(farBox), true);
    shadow.setEnabled(true);
    shadow.update(view());
    assert.equal(shadow.reaches(farBox), false);
    assert.equal(shadow.reaches([450, 0, -850, 550, 30, -750]), true);
  });

  test('꺼져 있으면 알려도 그리지 않는다', () => {
    const { renderer, shadow } = setup();
    shadow.invalidate();
    shadow.update(view());
    assert.equal(draw(renderer), false);
  });

  test('세기만 바뀌면(점등) 다시 그리지 않는다', () => {
    const { renderer, shadow } = setup();
    shadow.setEnabled(true);
    shadow.update(view());
    draw(renderer);
    shadow.setStrength(0.5);
    shadow.update(view());
    assert.equal(draw(renderer), false);
  });
});
