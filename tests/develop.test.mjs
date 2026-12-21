import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEVELOP_FADE_MS, FIRST_SHOWN_SAMPLES, LOWEST_SKY_ELEVATION_DEG, MOVING, SAMPLE_COUNT, STILL_BEFORE_DEVELOP_MS, WALL_FILL_PER_SKY,
  SKY_LIGHT_PER_HEMISPHERE, advanceDevelop, dayPoint, pixelPoint, sampleWeight, skyPoint, skySample, subpixelOffset, sunPoint, sunSample,
} from '../src/techniques/develop.js';
import { hexToLinear, luminance, surfaceLight } from '../src/techniques/exposure.js';
import { DEFAULT_SUN_TIME, solarPosition, sunDirection } from '../src/geo/sun.js';
import { THEME } from '../src/theme.js';

const SAMPLES = Array.from({ length: SAMPLE_COUNT }, (_, i) => i);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const mean = (values) => values.reduce((s, v) => s + v, 0) / values.length;
const DEG = Math.PI / 180;

describe('표본열 (R2 준난수열)', () => {
  const emptyCells = (points) => 64 - new Set(points.map(([x, y]) => Math.floor(x * 8) * 8 + Math.floor(y * 8))).size;
  const RANDOM_EMPTY_CELLS = 64 * (1 - 1 / 64) ** 64;

  for (const [name, pointOf] of [['픽셀', pixelPoint], ['해', sunPoint], ['하늘', skyPoint]]) {
    test(`${name} 표본 64개는 [0, 1) 안에 있고, 8×8 칸의 빈 칸이 무작위(약 23칸)의 절반쯤이다`, () => {
      const points = SAMPLES.map(pointOf);
      for (const p of points) for (const v of p) assert.ok(v >= 0 && v < 1);
      assert.ok(emptyCells(points) <= RANDOM_EMPTY_CELLS * 0.6, String(emptyCells(points)));
    });
  }

  test('세 표본열은 서로 상관이 거의 없다 (픽셀 위치에 따라 그림자가 한쪽으로 쏠리지 않는다)', () => {
    const correlation = (a, b) => {
      const [ma, mb] = [mean(a), mean(b)];
      const spread = (v, m) => Math.sqrt(mean(v.map((x) => (x - m) ** 2)));
      return mean(a.map((v, i) => (v - ma) * (b[i] - mb))) / (spread(a, ma) * spread(b, mb));
    };
    const axes = [pixelPoint, sunPoint, skyPoint].map((pointOf) => [0, 1].map((axis) => SAMPLES.map((i) => pointOf(i)[axis])));
    for (const [first, second] of [[0, 1], [0, 2], [1, 2]]) {
      for (const a of axes[first]) for (const b of axes[second]) assert.ok(Math.abs(correlation(a, b)) < 0.3);
    }
  });
});

describe('dayPoint (하루 노출: 표본마다 다른 시각)', () => {
  const cellsOf = (count) => new Set(SAMPLES.slice(0, count).map((i) => Math.floor(dayPoint(i) * count)));

  test('64장이 하루를 64칸으로 나눠 칸마다 정확히 하나씩, 칸의 한가운데에 든다', () => {
    assert.equal(cellsOf(64).size, 64);
    for (const i of SAMPLES) assert.ok(Math.abs((dayPoint(i) * 64) % 1 - 0.5) < 1e-9);
  });

  test('화면에 처음 내는 8장도 08~16시의 한 시간에 하나씩이라, 쌓는 도중에도 한쪽 시각으로 쏠리지 않는다', () => {
    for (const count of [8, 16, 32]) assert.equal(cellsOf(count).size, count);
  });

  test('시각은 픽셀 위치와도, 하늘 방향과도 상관이 거의 없다', () => {
    const centered = (values) => values.map((v) => v - mean(values));
    const day = centered(SAMPLES.map(dayPoint));
    for (const pointOf of [pixelPoint, skyPoint]) {
      for (const axis of [0, 1]) {
        const other = centered(SAMPLES.map((i) => pointOf(i)[axis]));
        const correlation = mean(day.map((v, i) => v * other[i])) / Math.sqrt(mean(day.map((v) => v * v)) * mean(other.map((v) => v * v)));
        assert.ok(Math.abs(correlation) < 0.3, String(correlation));
      }
    }
  });
});

describe('subpixelOffset (카메라를 한 픽셀 안에서 흔든다)', () => {
  test('반 픽셀을 넘지 않고, 평균은 픽셀 한가운데다', () => {
    const offsets = SAMPLES.map(subpixelOffset);
    for (const offset of offsets) for (const v of offset) assert.ok(v >= -0.5 && v < 0.5);
    for (const axis of [0, 1]) assert.ok(Math.abs(mean(offsets.map((o) => o[axis]))) < 0.02);
  });
});

describe('sunSample (해 원반 안의 한 점)', () => {
  const toSun = sunDirection(solarPosition(DEFAULT_SUN_TIME));
  const samples = SAMPLES.map((i) => sunSample(i, toSun, 0.5));

  test('단위 벡터이고, 해 중심에서 원반 반지름을 넘지 않는다', () => {
    for (const s of samples) {
      assert.ok(Math.abs(Math.hypot(...s) - 1) < 1e-12);
      assert.ok(Math.acos(Math.min(1, dot(s, toSun))) / DEG <= 0.5 + 1e-6);
    }
  });

  test('원반을 고르게 덮는다: 평균은 해 중심이고, 절반은 면적의 절반(반지름 0.71배) 안에 든다', () => {
    const center = [0, 1, 2].map((axis) => mean(samples.map((s) => s[axis])));
    assert.ok(Math.acos(Math.min(1, dot(center, toSun) / Math.hypot(...center))) / DEG < 0.05);
    const inner = samples.filter((s) => Math.acos(Math.min(1, dot(s, toSun))) / DEG <= 0.5 * Math.SQRT1_2).length;
    assert.ok(Math.abs(inner - 32) <= 3);
  });
});

describe('skySample (하늘의 한 방향)', () => {
  const samples = SAMPLES.map(skySample);

  test('단위 벡터이고 고도가 15°보다 낮지 않다 (더 낮으면 그림자가 끝없이 길어진다)', () => {
    assert.equal(LOWEST_SKY_ELEVATION_DEG, 15);
    for (const s of samples) {
      assert.ok(Math.abs(Math.hypot(...s) - 1) < 1e-12);
      assert.ok(Math.asin(s[1]) / DEG >= 15 - 1e-9);
    }
  });

  test('모든 방위에서 온다: 8방위 각각에 8장 안팎', () => {
    const octants = Array(8).fill(0);
    for (const [x, , z] of samples) octants[Math.floor(((Math.atan2(x, -z) / DEG + 360) % 360) / 45)]++;
    assert.ok(Math.min(...octants) >= 6 && Math.max(...octants) <= 10, octants.join(' '));
  });
});

describe('현상의 빛은 가려지지 않은 면에서 모형의 빛과 같다', () => {
  const lights = {
    sunColor: hexToLinear(THEME.scene.lights.sun),
    skyColor: hexToLinear(THEME.scene.lights.sky),
    bounceColor: hexToLinear(THEME.scene.lights.ground),
    sunIntensity: THEME.lights.sunIntensity,
    skyIntensity: THEME.lights.hemisphereIntensity,
  };
  const toSun = sunDirection(solarPosition(DEFAULT_SUN_TIME));
  const fill = lights.bounceColor.map((c, i) => c + WALL_FILL_PER_SKY * lights.skyColor[i]);
  const developed = (normal, { sun = lights.sunIntensity } = {}) => [0, 1, 2].map((i) => mean(SAMPLES.map((k) => {
    const sunlight = sun * lights.sunColor[i] * Math.max(0, dot(normal, sunSample(k, toSun, THEME.develop.sunRadius_deg)));
    const skylight = lights.skyIntensity * SKY_LIGHT_PER_HEMISPHERE * lights.skyColor[i] * Math.max(0, dot(normal, skySample(k)));
    const filled = lights.skyIntensity * fill[i] * (0.5 - 0.5 * normal[1]);
    return (sunlight + skylight + filled) / Math.PI;
  })));
  const walls = Array.from({ length: 16 }, (_, i) => [Math.sin(i * 22.5 * DEG), 0, -Math.cos(i * 22.5 * DEG)]);

  test('하늘빛만 보면 수평면과 16방위 벽 모두 반구광과 1% 안에서 같다', () => {
    for (const normal of [[0, 1, 0], ...walls]) {
      const model = luminance(surfaceLight(lights, toSun, normal, { sunlit: false }));
      assert.ok(Math.abs(luminance(developed(normal, { sun: 0 })) / model - 1) < 0.01, normal.join(' '));
    }
  });

  test('해까지 더해도 휘도 차가 2% 안이다 (모형에서 완성으로 넘어갈 때 밝기가 튀지 않는다)', () => {
    for (const normal of [[0, 1, 0], ...walls]) {
      const model = luminance(surfaceLight(lights, toSun, normal));
      assert.ok(Math.abs(luminance(developed(normal)) / model - 1) < 0.02, normal.join(' '));
    }
  });
});

describe('sampleWeight (누적 가중치 1 / (index + 1))', () => {
  test('차례로 섞은 결과가 언제나 지금까지 표본의 평균이다', () => {
    const values = SAMPLES.map((i) => (i * 37) % 11);
    let accumulated = 999;
    values.forEach((value, i) => {
      const w = sampleWeight(i);
      accumulated = accumulated * (1 - w) + value * w;
      assert.ok(Math.abs(accumulated - mean(values.slice(0, i + 1))) < 1e-9);
    });
  });
});

describe('advanceDevelop (moving → 150 ms 정지 → developing 1..64 → settled)', () => {
  const FRAME_MS = 1000 / 60;
  const still = (now_ms) => ({ now_ms, moving: false, available: true });
  const run = (state, from_ms, frames, step_ms = FRAME_MS) => {
    const states = [];
    for (let i = 0; i < frames; i++) {
      state = advanceDevelop(state, still(from_ms + i * step_ms));
      states.push(state);
    }
    return states;
  };
  const settle = () => run(MOVING, 0, 200).at(-1);

  test('정한 수: 정지 150 ms, 64장, 8장부터 보이고 250 ms 동안 넘어간다', () => {
    assert.deepEqual([STILL_BEFORE_DEVELOP_MS, SAMPLE_COUNT, FIRST_SHOWN_SAMPLES, DEVELOP_FADE_MS], [150, 64, 8, 250]);
  });

  test('멈춘 지 150 ms가 되기 전에는 moving이고, 마지막 움직임부터 센다', () => {
    let state = advanceDevelop(MOVING, { now_ms: 1000, moving: true, available: true });
    state = advanceDevelop(state, still(1149));
    assert.equal(state.phase, 'moving');
    state = advanceDevelop(state, { now_ms: 1149, moving: true, available: true });
    assert.equal(advanceDevelop(state, still(1250)).phase, 'moving');
    assert.equal(advanceDevelop(state, still(1299)).phase, 'developing');
  });

  test('현상의 첫 프레임은 표본 없이 모형 화면을 간직할 차례고, 다음 프레임부터 한 장씩 쌓는다', () => {
    const states = run(MOVING, 0, 200).filter((s) => s.phase === 'developing');
    assert.deepEqual([states[0].samples, states[0].sample], [0, null]);
    assert.deepEqual(states.slice(1, 4).map((s) => [s.samples, s.sample]), [[1, 0], [2, 1], [3, 2]]);
    assert.deepEqual(states.map((s) => s.sample).filter((s) => s !== null), SAMPLES);
  });

  test('8장 전에는 화면에 내지 않고(fade 0), 그 뒤 250 ms 동안 0에서 1로 넘어간다', () => {
    const states = run(MOVING, 0, 200);
    assert.ok(states.filter((s) => s.samples < FIRST_SHOWN_SAMPLES).every((s) => s.fade === 0));
    const fades = states.filter((s) => s.phase === 'developing' && s.samples >= FIRST_SHOWN_SAMPLES).map((s) => s.fade);
    assert.ok(fades.every((f, i) => i === 0 || f >= fades[i - 1]));
    assert.equal(fades[0], 0);
    assert.ok(fades[1] > 0);
    assert.equal(fades[Math.ceil(DEVELOP_FADE_MS / FRAME_MS)], 1);
  });

  test('60 Hz에서 멈춘 뒤 현상은 1.2초 안에 끝나고, 완성되면 그릴 표본이 없다', () => {
    const states = run(MOVING, 0, 200);
    const developing = states.filter((s) => s.phase === 'developing').length;
    assert.ok(developing * FRAME_MS <= 1200, String(developing * FRAME_MS));
    assert.deepEqual([states.at(-1).phase, states.at(-1).samples, states.at(-1).sample, states.at(-1).fade], ['settled', 64, null, 1]);
  });

  test('64장이 먼저 차도 교차 전환이 끝나야 완성이다', () => {
    const states = run(MOVING, 0, 400, 2);
    const full = states.findIndex((s) => s.samples === SAMPLE_COUNT);
    assert.ok(states[full].fade < 1);
    assert.deepEqual([states[full + 1].phase, states[full + 1].sample], ['developing', null]);
    const last = states.findLast((s) => s.phase === 'developing');
    assert.equal(last.fade, 1);
    assert.equal(states.at(-1).phase, 'settled');
  });

  test('움직이거나 현상할 수 없으면 어느 상태에서든 곧바로 moving이다', () => {
    const states = [...run(MOVING, 0, 40), settle()];
    for (const state of states) {
      for (const over of [{ moving: true }, { available: false }]) {
        const next = advanceDevelop(state, { ...still(5000), ...over });
        assert.deepEqual([next.phase, next.samples, next.sample, next.fade], ['moving', 0, null, 0]);
      }
    }
  });

  test('완성은 입력이 없으면 그대로다', () => {
    const settled = settle();
    assert.equal(advanceDevelop(settled, still(99999)), settled);
  });
});
