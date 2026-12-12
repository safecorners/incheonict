import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { aoParameters, AO_SAMPLES } from '../src/techniques/ao.js';

const LOOK = { radiusPerViewMeter: 0.004, minRadius_m: 3, maxRadius_m: 40, thicknessPerRadius: 2, distanceExponent: 1.5, scale: 1, blendIntensity: 0.9 };

describe('aoParameters (AO 반경을 보는 거리에 맞춤)', () => {
  test('반경은 보는 거리에 비례하고 최소·최대 사이에 든다', () => {
    assert.equal(aoParameters(5000, LOOK).radius, 20);
    assert.equal(aoParameters(100, LOOK).radius, 3);
    assert.equal(aoParameters(1e6, LOOK).radius, 40);
  });

  test('두께는 반경에 비례한다 (가려 주는 건물 두께도 같은 척도)', () => {
    const p = aoParameters(5000, LOOK);
    assert.equal(p.thickness, 40);
  });

  test('나머지 모양 값과 표본 수를 그대로 넘긴다', () => {
    const p = aoParameters(5000, LOOK);
    assert.deepEqual({ distanceExponent: p.distanceExponent, scale: p.scale, samples: p.samples, blendIntensity: p.blendIntensity }, { distanceExponent: 1.5, scale: 1, samples: AO_SAMPLES, blendIntensity: 0.9 });
  });

  test('반경을 정수 m로 맞춰 회전 중(거리 그대로)에는 값이 바뀌지 않는다', () => {
    assert.deepEqual(aoParameters(5003, LOOK), aoParameters(5000, LOOK));
  });
});
