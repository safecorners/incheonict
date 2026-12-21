import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { fitSunShadow, reachesShadowMap, SHADOW_MAP_SIZE } from '../src/techniques/shadow.js';

const SUN = [-3000, 6000, 2000];
const view = (over = {}) => ({ target: [1000, 0, -2000], viewDistance_m: 6000, fov_deg: 35, aspect: 16 / 9, sunPosition: SUN, ...over });
const visibleHalfWidth = ({ viewDistance_m, fov_deg, aspect }) => viewDistance_m * Math.tan((fov_deg * Math.PI) / 360) * aspect;

describe('fitSunShadow (그림자 카메라를 보이는 땅에 맞춤)', () => {
  test('그림자 상자 반폭은 화면에 보이는 땅의 반폭보다 넓다', () => {
    for (const viewDistance_m of [300, 2000, 6000, 20000]) {
      const fit = fitSunShadow(view({ viewDistance_m }));
      assert.ok(fit.halfSize_m >= visibleHalfWidth(view({ viewDistance_m })), `${viewDistance_m} m`);
    }
  });

  test('가까이 볼수록 상자가 작아져 그림자가 촘촘해진다', () => {
    assert.ok(fitSunShadow(view({ viewDistance_m: 1000 })).halfSize_m < fitSunShadow(view({ viewDistance_m: 8000 })).halfSize_m);
  });

  test('거리를 조금 바꾸거나 제자리에서 돌면 맞춤이 그대로다 (그림자 지도가 떨리지 않는다)', () => {
    const a = fitSunShadow(view({ viewDistance_m: 6000 }));
    assert.deepEqual(fitSunShadow(view({ viewDistance_m: 6150 })), a);
    const onGrid = fitSunShadow(view({ target: a.target }));
    assert.deepEqual(fitSunShadow(view({ target: [a.target[0] + a.snap_m * 0.3, 0, a.target[2] - a.snap_m * 0.3] })), onGrid);
  });

  test('중심을 맞춤 격자보다 멀리 옮기면 상자도 따라간다', () => {
    const a = fitSunShadow(view());
    const moved = [a.target[0] + a.snap_m * 2, 0, a.target[2]];
    const b = fitSunShadow(view({ target: moved }));
    assert.notDeepEqual(b.target, a.target);
    assert.ok(Math.abs(b.target[0] - moved[0]) <= b.snap_m / 2);
  });

  test('빛은 해 방향으로 상자 중심에서 떨어져 있고, 가까운·먼 면이 땅과 건물을 감싼다', () => {
    const fit = fitSunShadow(view());
    const offset = fit.position.map((v, i) => v - fit.target[i]);
    const length = Math.hypot(...offset);
    const sunLength = Math.hypot(...SUN);
    offset.forEach((v, i) => assert.ok(Math.abs(v / length - SUN[i] / sunLength) < 1e-9));
    assert.ok(fit.near > 0);
    assert.ok(fit.near < length - fit.halfSize_m * 1.5);
    assert.ok(fit.far > length + fit.halfSize_m * 1.5);
  });

  test('노멀 바이어스는 그림자 지도 한 칸 크기에 비례한다', () => {
    const near = fitSunShadow(view({ viewDistance_m: 1000 }));
    const far = fitSunShadow(view({ viewDistance_m: 8000 }));
    assert.ok(Math.abs(near.normalBias_m / ((2 * near.halfSize_m) / SHADOW_MAP_SIZE) - far.normalBias_m / ((2 * far.halfSize_m) / SHADOW_MAP_SIZE)) < 1e-9);
  });

  describe('낮은 해의 노멀 바이어스 (1 / max(0.45, sin(고도)))', () => {
    const texels = (elevation_deg) => {
      const h = (elevation_deg * Math.PI) / 180;
      const fit = fitSunShadow(view({ sunPosition: [Math.cos(h), Math.sin(h), 0] }));
      return fit.normalBias_m / ((2 * fit.halfSize_m) / SHADOW_MAP_SIZE);
    };
    const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

    test('머리 위의 해는 한 칸이고, 해가 낮을수록 커진다', () => {
      near(texels(90), 1);
      near(texels(33), 1 / Math.sin((33 * Math.PI) / 180));
      assert.ok(texels(33) > texels(45) && texels(45) > texels(60));
    });

    test('sin(고도)가 0.45보다 작아지면 더 커지지 않는다 (그림자가 건물에서 떨어져 보이지 않게)', () => {
      near(texels(20), 1 / 0.45);
      near(texels(5), 1 / 0.45);
    });
  });

  test('맞춤에 해 방향(단위 벡터)이 들어 있고, 해까지의 거리는 맞춤을 바꾸지 않는다', () => {
    const fit = fitSunShadow(view());
    assert.ok(Math.abs(Math.hypot(...fit.sunDirection) - 1) < 1e-12);
    assert.deepEqual(fitSunShadow(view({ sunPosition: SUN.map((v) => v * 2) })), fit);
  });

  test('작은 그림자 지도를 쓰는 빛은 텍셀이 커진 만큼 normalBias도 커진다', () => {
    const [full, half] = [undefined, SHADOW_MAP_SIZE / 2].map((mapSize) => fitSunShadow(view({ mapSize })));
    assert.equal(half.normalBias_m, 2 * full.normalBias_m);
    assert.equal(half.halfSize_m, full.halfSize_m);
  });
});

describe('reachesShadowMap (이 상자가 지금 그림자 지도에 찍히는지)', () => {
  const fit = fitSunShadow(view({ target: [0, 0, 0], viewDistance_m: 900 }));
  const boxAt = (x, z, height_m = 30) => [x - 50, 0, z - 50, x + 50, height_m, z + 50];

  test('보이는 땅의 상자는 찍히고, 그림자 상자에서 먼 상자는 찍히지 않는다', () => {
    assert.equal(reachesShadowMap(fit, boxAt(0, 0)), true);
    assert.equal(reachesShadowMap(fit, boxAt(4000, 0)), false);
    assert.equal(reachesShadowMap(fit, boxAt(0, -4000)), false);
  });

  test('해 쪽으로 떨어져 있어도 그림자가 상자 안으로 드는 높은 건물은 찍힌다', () => {
    const lowSun = fitSunShadow(view({ target: [0, 0, 0], viewDistance_m: 900, sunPosition: [1, 0.3, 0] }));
    const away_m = lowSun.halfSize_m * 2;
    assert.equal(reachesShadowMap(lowSun, boxAt(away_m, 0)), true);
    assert.equal(reachesShadowMap(lowSun, boxAt(-lowSun.halfSize_m * 6, 0)), false);
  });

  test('경계에 걸친 상자는 찍히는 쪽으로 본다', () => {
    const topDown = fitSunShadow(view({ target: [0, 0, 0], viewDistance_m: 900, sunPosition: [0.001, 1, 0] }));
    assert.equal(reachesShadowMap(topDown, boxAt(0, topDown.halfSize_m + 40)), true);
    assert.equal(reachesShadowMap(topDown, boxAt(0, topDown.halfSize_m + 80)), false);
  });
});
