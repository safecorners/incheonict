import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { sliderFill } from '../src/ui/technique-panel.js';

describe('sliderFill (막대를 채울 비율)', () => {
  test('최솟값은 0%, 최댓값은 100%, 그 사이는 비례한다', () => {
    assert.equal(sliderFill(500, 500, 8000), 0);
    assert.equal(sliderFill(8000, 500, 8000), 100);
    assert.equal(sliderFill(4250, 500, 8000), 50);
  });
});
