import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { groundPlateColor, hexToLinear, illuminated, luminance, shadeRatio, surfaceLight } from '../src/techniques/exposure.js';
import { srgbToOklab } from '../src/color/oklab.js';
import { DEFAULT_SUN_TIME, solarPosition, sunDirection } from '../src/geo/sun.js';
import { THEME } from '../src/theme.js';

const UP = [0, 1, 0];
const SUN = sunDirection(solarPosition(DEFAULT_SUN_TIME));
const LIGHTS = {
  sunColor: hexToLinear(THEME.scene.lights.sun),
  skyColor: hexToLinear(THEME.scene.lights.sky),
  bounceColor: hexToLinear(THEME.scene.lights.ground),
  sunIntensity: THEME.lights.sunIntensity,
  skyIntensity: THEME.lights.hemisphereIntensity,
};
const WHITE_LIGHTS = { sunColor: [1, 1, 1], skyColor: [1, 1, 1], bounceColor: [0, 0, 0], sunIntensity: 2, skyIntensity: 1 };
const GROUND = hexToLinear(THEME.scene.map.ground);
const FACE = hexToLinear(THEME.scene.buildings.face);
const near = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} (기대 ${expected} ± ${tolerance})`);
const byteRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lightnessOf = (hex) => srgbToOklab(byteRgb(hex))[0];

describe('surfaceLight (three의 Lambert와 같은 식: 해·하늘·바닥 반사 조도 / π)', () => {
  test('위를 보는 면은 해의 sin(고도)와 하늘빛 전부를, 아래를 보는 면은 바닥 반사만 받는다', () => {
    const sun = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0];
    near(surfaceLight(WHITE_LIGHTS, sun, UP)[0], (2 * 0.5 + 1) / Math.PI, 1e-12, '윗면');
    near(surfaceLight(WHITE_LIGHTS, sun, [0, -1, 0])[0], 0, 1e-12, '아랫면');
  });

  test('벽은 하늘빛의 절반과 바닥 반사의 절반을 받고, 해를 등지면 해를 받지 않는다', () => {
    const lights = { ...WHITE_LIGHTS, bounceColor: [0.5, 0.5, 0.5] };
    near(surfaceLight(lights, [1, 0, 0], [-1, 0, 0])[1], (0.5 + 0.25) / Math.PI, 1e-12, '등진 벽');
    near(surfaceLight(lights, [1, 0, 0], [1, 0, 0])[1], (2 + 0.75) / Math.PI, 1e-12, '해 정면 벽');
  });

  test('그늘에서는 해를 빼고 하늘과 반사만 남는다', () => {
    near(surfaceLight(WHITE_LIGHTS, UP, UP, { sunlit: false })[0], 1 / Math.PI, 1e-12, '그늘진 윗면');
  });
});

describe('바닥 조도판 (볕 받는 바닥은 그대로, 그늘은 하늘빛 비율만큼)', () => {
  test('조도판 색에 볕의 조도를 곱하면 채널마다 1이다', () => {
    const plate = groundPlateColor(LIGHTS, SUN);
    surfaceLight(LIGHTS, SUN, UP).forEach((light, i) => near(plate[i] * light, 1, 1e-3, `${i}번 채널`));
  });

  test('그늘 비율은 0과 1 사이이고, 하늘빛이라 푸른 쪽이 더 많이 남는다', () => {
    const [red, green, blue] = shadeRatio(LIGHTS, SUN);
    assert.ok(red > 0.3 && blue < 0.8, `${red}, ${blue}`);
    assert.ok(red < green && green < blue);
  });
});

describe('기본 시각의 노출 위계', () => {
  const roof = luminance(illuminated(FACE, surfaceLight(LIGHTS, SUN, UP)));
  const ground = luminance(GROUND);

  test('볕 받는 지붕이 볕 받는 바닥보다 밝다', () => {
    assert.ok(roof > ground * 1.05, `지붕 ${roof}, 바닥 ${ground}`);
  });

  test('볕 받는 지붕은 하얗게 날아가지 않는다', () => {
    for (const channel of illuminated(FACE, surfaceLight(LIGHTS, SUN, UP))) assert.ok(channel < 1);
  });

  test('그늘진 지붕은 볕 받는 바닥보다 어둡고, 그늘진 바닥보다는 밝다', () => {
    const shadedRoof = luminance(illuminated(FACE, surfaceLight(LIGHTS, SUN, UP, { sunlit: false })));
    const shadedGround = luminance(illuminated(GROUND, shadeRatio(LIGHTS, SUN)));
    assert.ok(shadedRoof < ground && shadedRoof > shadedGround, `${shadedGround} < ${shadedRoof} < ${ground}`);
  });

  test('건물 반사율은 0.95, 바닥 반사율은 0.80 안팎이다', () => {
    near(luminance(FACE), 0.95, 0.01, '건물');
    near(luminance(GROUND), 0.8, 0.02, '바닥');
  });

  test('해는 따뜻하고 하늘은 차갑다', () => {
    assert.ok(LIGHTS.sunColor[0] > LIGHTS.sunColor[2]);
    assert.ok(LIGHTS.skyColor[0] < LIGHTS.skyColor[2]);
  });
});

describe('바닥 위의 선과 면 (음각 홈)', () => {
  const ratio = (hex) => lightnessOf(hex) / lightnessOf(THEME.scene.map.ground);

  test('도로는 바닥보다 4~8% 어둡고, 큰 길일수록 깊다', () => {
    const { major, mid, minor } = THEME.scene.map.road;
    for (const [tier, hex] of Object.entries({ major, mid, minor })) {
      const depth = 1 - ratio(hex);
      assert.ok(depth >= 0.039 && depth <= 0.081, `${tier}: ${depth}`);
    }
    assert.ok(ratio(major) < ratio(mid) && ratio(mid) < ratio(minor));
  });

  test('물은 바닥보다 조금 어둡고 차갑다', () => {
    const depth = 1 - ratio(THEME.scene.map.water);
    assert.ok(depth > 0.03 && depth < 0.1, String(depth));
    const [, , groundWarmth] = srgbToOklab(byteRgb(THEME.scene.map.ground));
    const [, , waterWarmth] = srgbToOklab(byteRgb(THEME.scene.map.water));
    assert.ok(waterWarmth < 0 && groundWarmth > 0);
  });
});
