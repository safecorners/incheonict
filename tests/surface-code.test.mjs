import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { YEAR_BASE, NOISE_LEVELS, writeSurfaceCode, readSurfaceCode, buildingNoise, withRoofBit, countByYear } from '../src/layers/surface-code.js';

const roundTrip = (code) => {
  const bytes = new Uint8Array(6);
  writeSurfaceCode(bytes, 3, code);
  return { bytes: [...bytes], read: readSurfaceCode(bytes, 3) };
};

describe('surfaceCode (정점 3바이트: 난수·옥상, 연도, 층수)', () => {
  test('R은 상위 7비트 난수와 최하위 옥상 비트, G는 연도 − 1800, B는 층수다', () => {
    const { bytes, read } = roundTrip({ noise: 93, isTop: true, year: 1985, floors: 5 });
    assert.deepEqual(bytes, [0, 0, 0, 93 * 2 + 1, 185, 5]);
    assert.deepEqual(read, { noise: 93, isTop: true, year: 1985, floors: 5 });
  });

  test('모든 난수·옥상 값과 연도 1801~2055, 층수 0~255가 왕복한다', () => {
    for (let k = 0; k < 256; k++) {
      const code = { noise: k >> 1, isTop: k % 2 === 1, year: k === 0 ? 0 : YEAR_BASE + k, floors: k };
      assert.deepEqual(roundTrip(code).read, code);
    }
  });

  test('모르는 연도와 층수는 0이고, 255층을 넘으면 255다', () => {
    assert.deepEqual(roundTrip({ noise: 0, isTop: false, year: 0, floors: 0 }).read, { noise: 0, isTop: false, year: 0, floors: 0 });
    assert.equal(roundTrip({ noise: 0, isTop: false, year: 0, floors: 300 }).read.floors, 255);
  });

  test('담을 수 없는 연도(1800 이전, 2056 이후)는 모름이 된다', () => {
    for (const year of [1086, 1800, 2056, 3975]) assert.equal(roundTrip({ noise: 0, isTop: false, year, floors: 1 }).read.year, 0);
  });

  test('withRoofBit은 난수·연도·층수를 두고 옥상 비트만 켠다', () => {
    const bytes = new Uint8Array(3);
    writeSurfaceCode(bytes, 0, { noise: 40, isTop: false, year: 2003, floors: 12 });
    assert.deepEqual(readSurfaceCode(withRoofBit(bytes), 0), { noise: 40, isTop: true, year: 2003, floors: 12 });
  });
});

describe('countByYear (사용승인연도별 건물 수)', () => {
  const surfaceOf = (...years) => {
    const surface = new Uint8Array(3 * years.length);
    years.forEach((year, i) => writeSurfaceCode(surface, 3 * i, { noise: i, isTop: false, year, floors: 1 }));
    return surface;
  };

  test('조각을 넘어 같은 해를 세고, 모르는 연도는 따로 센다', () => {
    const { byYear, unknown } = countByYear([surfaceOf(1985, 0, 2003), surfaceOf(1985, 1985, 0)]);
    assert.deepEqual([...byYear], [[1985, 3], [2003, 1]]);
    assert.equal(unknown, 2);
  });
});

describe('buildingNoise (건물마다 늘 같은 난수)', () => {
  test('같은 자리는 같은 값이고 0~127의 정수다', () => {
    for (const [x, z] of [[0, 0], [-1234.5, 88.1], [30000, -25000.7]]) {
      const noise = buildingNoise(x, z);
      assert.equal(buildingNoise(x, z), noise);
      assert.ok(Number.isInteger(noise) && noise >= 0 && noise < NOISE_LEVELS, String(noise));
    }
  });

  test('10 m 간격 격자에서도 값이 고르게 퍼진다 (평균 63.5 ± 2, 128가지 모두 나옴)', () => {
    const values = [];
    for (let i = 0; i < 100; i++) for (let j = 0; j < 100; j++) values.push(buildingNoise(i * 10, j * 10));
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    assert.ok(Math.abs(mean - 63.5) < 2, String(mean));
    assert.equal(new Set(values).size, NOISE_LEVELS);
  });

  test('나란한 두 건물의 값은 이어지지 않는다 (이웃 상관 0.05 미만)', () => {
    const row = Array.from({ length: 4000 }, (_, i) => buildingNoise(i * 8.3, 120) - 63.5);
    const variance = row.reduce((s, v) => s + v * v, 0) / row.length;
    const neighbour = row.slice(1).reduce((s, v, i) => s + v * row[i], 0) / (row.length - 1);
    assert.ok(Math.abs(neighbour / variance) < 0.05, String(neighbour / variance));
  });
});
