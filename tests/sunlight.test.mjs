import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_SUN_MINUTES, SUN_DAY, solarPosition, sunDirection, sunDirectionAt } from '../src/geo/sun.js';
import { groundPlateColor, hexToLinear, illuminated, luminance, shadeRatio, surfaceLight } from '../src/techniques/exposure.js';
import { THEME } from '../src/theme.js';

const { createSunlight } = await import('../src/render/sunlight.js');
const { DirectionalLight, HemisphereLight, Color } = await import('three');

const UP = [0, 1, 0];
const LIGHTS = {
  sunColor: hexToLinear(THEME.scene.lights.sun),
  skyColor: hexToLinear(THEME.scene.lights.sky),
  bounceColor: hexToLinear(THEME.scene.lights.ground),
  sunIntensity: THEME.lights.sunIntensity,
  skyIntensity: THEME.lights.hemisphereIntensity,
};
const EVERY_TEN_MINUTES = Array.from({ length: (SUN_DAY.to_min - SUN_DAY.from_min) / 10 + 1 }, (_, i) => SUN_DAY.from_min + 10 * i);
const near = (actual, expected, tolerance, what = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} (기대 ${expected} ± ${tolerance})`);

function setup() {
  const sun = new DirectionalLight(new Color(), 1);
  const hemisphere = new HemisphereLight(new Color(), new Color(), 1);
  return { sun, hemisphere, sunlight: createSunlight({ sun, hemisphere, lights: LIGHTS }) };
}

describe('하루의 해 (10월 20일 08~16시)', () => {
  test('시간대는 08:00~16:00이고 처음 시각은 10:00이다', () => {
    assert.deepEqual(SUN_DAY, { from_min: 480, to_min: 960 });
    assert.equal(DEFAULT_SUN_MINUTES, 600);
  });

  test('분으로 준 시각의 해 방향은 달력 시각으로 구한 방향과 같다', () => {
    assert.deepEqual(sunDirectionAt(13 * 60 + 40), sunDirection(solarPosition({ month: 10, day: 20, hour: 13, minute: 40 })));
  });

  test('시간대 내내 해가 지평선 위 10° 넘게 떠 있고, 오전에는 동쪽, 오후에는 서쪽에 있다', () => {
    for (const minutes of EVERY_TEN_MINUTES) assert.ok(sunDirectionAt(minutes)[1] > Math.sin((10 * Math.PI) / 180), String(minutes));
    assert.ok(sunDirectionAt(480)[0] > 0 && sunDirectionAt(960)[0] < 0);
  });
});

describe('createSunlight (시각에 맞춘 해와 하늘의 세기)', () => {
  test('처음에는 테마의 세기 그대로다 (단계 3 화면과 같은 빛)', () => {
    const { sun, hemisphere, sunlight } = setup();
    assert.equal(sunlight.minutes(), DEFAULT_SUN_MINUTES);
    near(sun.intensity, THEME.lights.sunIntensity, 1e-9);
    near(hemisphere.intensity, THEME.lights.hemisphereIntensity, 1e-9);
    assert.deepEqual(sunlight.now().direction, sunDirectionAt(DEFAULT_SUN_MINUTES));
  });

  test('시각을 바꾸면 해와 하늘의 세기가 함께 바뀐다', () => {
    const { sun, hemisphere, sunlight } = setup();
    sunlight.setMinutes(480);
    assert.equal(sunlight.minutes(), 480);
    assert.ok(sun.intensity < THEME.lights.sunIntensity && hemisphere.intensity > THEME.lights.hemisphereIntensity);
    assert.deepEqual(sunlight.now().direction, sunDirectionAt(480));
  });

  test('볕 받는 수평면의 밝기는 하루 내내 같아, 지붕이 바닥보다 밝은 위계가 어느 시각에나 지켜진다', () => {
    const { sunlight } = setup();
    const sunlit = (minutes) => {
      const { lights, direction } = sunlight.at(minutes);
      return luminance(surfaceLight(lights, direction, UP));
    };
    for (const minutes of EVERY_TEN_MINUTES) near(sunlit(minutes), sunlit(DEFAULT_SUN_MINUTES), 1e-9, `${minutes}분`);
  });

  test('해는 낮을수록 약하고, 기본 시각보다 높이 떠도 더 세지지 않는다', () => {
    const { sunlight } = setup();
    const strength = (minutes) => sunlight.at(minutes).lights.sunIntensity;
    assert.ok(strength(480) < strength(540) && strength(540) < strength(600));
    near(strength(720), THEME.lights.sunIntensity, 1e-9);
  });

  test('어느 시각에나 그늘이 남고, 해를 마주한 벽은 기본 시각보다 12 % 넘게 밝아지지 않는다', () => {
    const { sunlight } = setup();
    const facingWall = ({ lights, direction: [x, y, z] }) => {
      const across = Math.hypot(x, z);
      return luminance(surfaceLight(lights, [x, y, z], [x / across, 0, z / across]));
    };
    const usual = facingWall(sunlight.at(DEFAULT_SUN_MINUTES));
    for (const minutes of EVERY_TEN_MINUTES) {
      const moment = sunlight.at(minutes);
      assert.ok(luminance(shadeRatio(moment.lights, moment.direction)) < 0.9, `${minutes}분 그늘`);
      assert.ok(facingWall(moment) < 1.12 * usual, `${minutes}분 벽`);
    }
  });

  test('하루 노출이 아니면 모든 표본이 고른 시각의 빛이다', () => {
    const { sunlight } = setup();
    sunlight.setMinutes(840);
    for (const i of [0, 7, 63]) assert.equal(sunlight.sampleMoment(i), sunlight.now());
  });

  test('하루 노출을 켜면 표본 64장이 08~16시 전체에 고르게 퍼진다', () => {
    const { sunlight } = setup();
    sunlight.setWholeDay(true);
    const azimuths = Array.from({ length: 64 }, (_, i) => sunlight.sampleMoment(i).direction).map(([x, , z]) => (Math.atan2(x, -z) * 180) / Math.PI).map((deg) => (deg + 360) % 360).sort((a, b) => a - b);
    const azimuthAt = (minutes) => solarPosition({ month: 10, day: 20, hour: Math.floor(minutes / 60), minute: minutes % 60 }).azimuth_deg;
    assert.ok(Math.abs(azimuths[0] - azimuthAt(SUN_DAY.from_min)) < 2 && Math.abs(azimuths.at(-1) - azimuthAt(SUN_DAY.to_min)) < 2);
    azimuths.slice(1).forEach((deg, i) => assert.ok(deg - azimuths[i] < 3, `${azimuths[i]}° 다음 ${deg}°`));
    sunlight.setWholeDay(false);
    assert.equal(sunlight.sampleMoment(5), sunlight.now());
  });

  test('표본의 빛을 비추면 해·하늘·조도판이 함께 그 시각이 되고, 고른 시각은 그대로 남는다', () => {
    const { sun, hemisphere, sunlight } = setup();
    const morning = sunlight.at(480);
    sunlight.shine(morning);
    assert.deepEqual([sun.intensity, hemisphere.intensity], [morning.lights.sunIntensity, morning.lights.skyIntensity]);
    assert.deepEqual(sunlight.plateColorFor(morning.direction), groundPlateColor(morning.lights, morning.direction));
    assert.equal(sunlight.minutes(), DEFAULT_SUN_MINUTES);
    sunlight.shine(sunlight.now());
    near(sun.intensity, THEME.lights.sunIntensity, 1e-9);
  });

  test('조도판은 지금 비추는 빛에 맞춰, 볕 받는 바닥의 색을 늘 그대로 둔다', () => {
    const { sunlight } = setup();
    for (const minutes of EVERY_TEN_MINUTES) {
      sunlight.setMinutes(minutes);
      const { lights, direction } = sunlight.now();
      assert.deepEqual(sunlight.plateColorFor(direction), groundPlateColor(lights, direction));
      for (const channel of illuminated(sunlight.plateColorFor(direction), surfaceLight(lights, direction, UP))) near(channel, 1, 1e-9, `${minutes}분`);
    }
  });
});
