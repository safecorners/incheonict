import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { UNKNOWN_YEAR_PLATE_M, heightShare, standsUpTo } from '../src/layers/growth.js';
import { GROWTH_FUNCTIONS } from '../src/layers/surface-glsl.js';
import { YEAR_BASE } from '../src/layers/surface-code.js';
import { createBuildingPicker } from '../src/layers/building-mesh.js';
import { scalarFunctions } from './fixtures/glsl.mjs';

const { standing, roofHeight } = scalarFunctions(GROWTH_FUNCTIONS);

describe('heightShare (셰이더가 세운 높이를 집기와 강조도 그대로 따른다)', () => {
  test('자라는 중이 아니면 모두 원래 높이다', () => {
    for (const year of [0, 1985, 2026]) assert.equal(heightShare(null, year, 30), 1);
  });

  test('모든 해와 자라는 정도에서 셰이더가 그리는 옥상 높이와 같다', () => {
    for (const year of [0, 1881, 1984, 1985, 1986, 2026]) {
      for (const growth of [standsUpTo(1985), { year: 1987.25, span_years: 6 }, { year: 1800, span_years: 6 }]) {
        for (const height_m of [0.3, 3, 120]) {
          const code = year && year - YEAR_BASE;
          const drawn = roofHeight(height_m, code, standing(code, growth.year - YEAR_BASE, growth.span_years), UNKNOWN_YEAR_PLATE_M);
          assert.ok(Math.abs(height_m * heightShare(growth, year, height_m) - drawn) < 1e-9, `${year} ${JSON.stringify(growth)} ${height_m}`);
        }
      }
    }
  });

  test('연도를 모르는 건물은 정한 높이까지만 올라가고, 그보다 낮은 건물은 원래 높이다', () => {
    const rising = { year: 2030, span_years: 6, unknown_m: 5 };
    assert.equal(20 * heightShare(rising, 0, 20), 5);
    assert.equal(heightShare(rising, 0, 3), 1);
  });

  test('«1985년까지»는 1985년 건물을 다 세우고 1986년 건물은 하나도 세우지 않는다', () => {
    assert.equal(heightShare(standsUpTo(1985), 1985, 10), 1);
    assert.equal(heightShare(standsUpTo(1985), 1986, 10), 0);
  });
});

describe('createBuildingPicker: 자란 높이로 집는다', () => {
  const box = {
    count: 1,
    bounds: new Float32Array([0, 0, 10, 10]),
    heights: new Float32Array([20]),
    positions: new Float32Array([0, 20, 0, 0, 20, 10, 10, 20, 10, 10, 20, 0, 0, 0, 0, 0, 20, 0, 0, 20, 10]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3, 4, 6, 5]),
    triStart: new Uint32Array([0, 3]),
  };
  const picker = createBuildingPicker(box);
  const down = (share) => picker.raycast([5, 100, 5], [0, -1, 0], Infinity, () => share);
  const fromWest = (y, share) => picker.raycast([-5, y, 2], [1, 0, 0], Infinity, () => share);

  test('다 선 건물은 예전과 같은 자리에서 맞는다', () => {
    assert.equal(picker.raycast([5, 100, 5], [0, -1, 0]).distance, 80);
    assert.deepEqual(down(1).point, [5, 20, 5]);
  });

  test('반만 선 건물은 반 높이의 옥상에서 맞고, 그 위로 지나는 광선은 맞지 않는다', () => {
    assert.equal(down(0.5).distance, 90);
    assert.deepEqual(down(0.5).point, [5, 10, 5]);
    assert.equal(fromWest(6, 0.5).distance, 5);
    assert.equal(fromWest(11, 0.5), null);
  });

  test('아직 서지 않은 건물은 집히지 않는다', () => {
    assert.equal(down(0), null);
  });
});
