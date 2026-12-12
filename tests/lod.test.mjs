import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { farChunks } from '../src/techniques/lod.js';

const BOXES = [
  [0, 0, 0, 1000, 30, 1000],
  [3000, 0, 0, 4000, 80, 1000],
  [0, 0, 9000, 1000, 10, 10000],
];

describe('farChunks (카메라에서 먼 조각 고르기)', () => {
  test('카메라에서 조각 상자의 가장 가까운 점까지 거리가 기준보다 멀면 단순화한다', () => {
    assert.deepEqual([...farChunks(BOXES, [500, 400, 500], 2600)], [0, 0, 1]);
    assert.deepEqual([...farChunks(BOXES, [500, 400, 500], 2500)], [0, 1, 1]);
  });

  test('카메라가 상자 위에 있으면 높이 차만큼만 떨어진 것으로 본다', () => {
    assert.deepEqual([...farChunks(BOXES, [500, 3000, 500], 2500)], [1, 1, 1]);
    assert.deepEqual([...farChunks(BOXES, [500, 2000, 500], 2500)], [0, 1, 1]);
  });

  test('경계에서는 가까운 쪽으로 본다 (거리 = 기준이면 그대로 그린다)', () => {
    assert.deepEqual([...farChunks([[0, 0, 0, 10, 0, 10]], [10, 0, 1010], 1000)], [0]);
  });

  test('lod가 꺼져 있으면(false) 어떤 조각도 단순화하지 않는다', () => {
    assert.deepEqual([...farChunks(BOXES, [500, 100000, 500], false)], [0, 0, 0]);
  });
});
