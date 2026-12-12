import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { effectivePixelRatio } from '../src/techniques/dpr.js';

describe('effectivePixelRatio (고른 픽셀 비율을 화면이 가진 만큼만)', () => {
  test('화면 픽셀 비율보다 높게 고르면 화면 비율까지만 쓴다', () => {
    assert.equal(effectivePixelRatio('2', 1), 1);
    assert.equal(effectivePixelRatio('1.5', 1.25), 1.25);
  });

  test('화면이 더 촘촘하면 고른 값을 그대로 쓴다', () => {
    assert.equal(effectivePixelRatio('1', 2), 1);
    assert.equal(effectivePixelRatio('1.5', 2), 1.5);
    assert.equal(effectivePixelRatio('2', 3), 2);
  });
});
