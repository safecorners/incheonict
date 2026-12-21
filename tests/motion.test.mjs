import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { STILL_BELOW_PX, apparentMotion_px, createMotionWatch, samePose } from '../src/techniques/motion.js';

const LENS = { fov_deg: 35, viewportH_px: 900 };
const pose = (over = {}) => ({ eye: [0, 600, 800], target: [0, 0, 0], ...over });
const METERS_PER_PX = (2 * 1000 * Math.tan((17.5 * Math.PI) / 180)) / 900;

describe('apparentMotion_px (화면에서 보이는 움직임)', () => {
  test('시점과 초점을 함께 옮기면 옮긴 거리를 초점 거리의 픽셀로 센다', () => {
    const shift = 10 * METERS_PER_PX;
    const moved = pose({ eye: [shift, 600, 800], target: [shift, 0, 0] });
    assert.ok(Math.abs(apparentMotion_px(pose(), moved, LENS) - 10) < 0.01);
  });

  test('초점을 두고 돌아도, 다가가도 움직임이다', () => {
    assert.ok(apparentMotion_px(pose(), pose({ eye: [10, 600, 799.9] }), LENS) > 5);
    assert.ok(apparentMotion_px(pose(), pose({ eye: [0, 594, 792] }), LENS) > 5);
  });

  test('같은 거리라도 멀리서 보면 덜 움직인다', () => {
    const near = apparentMotion_px(pose(), pose({ target: [5, 0, 0] }), LENS);
    const far = apparentMotion_px(pose({ eye: [0, 6000, 8000] }), pose({ eye: [0, 6000, 8000], target: [5, 0, 0] }), LENS);
    assert.ok(Math.abs(near / far - 10) < 0.1);
  });
});

describe('samePose (쉬는 동안 입력이 카메라를 건드렸는지)', () => {
  test('눈과 초점이 숫자까지 같을 때만 같은 자세다: 한 픽셀에 못 미치는 끌기도 알아챈다', () => {
    assert.equal(samePose(pose(), pose()), true);
    assert.equal(samePose(pose(), pose({ eye: [1e-9, 600, 800] })), false);
    assert.equal(samePose(pose(), pose({ target: [0, 0, 1e-9] })), false);
    assert.equal(samePose(null, pose()), false);
  });
});

describe('createMotionWatch (움직이는지 멈췄는지)', () => {
  test('처음 본 자세는 움직인 것으로 본다', () => {
    assert.equal(createMotionWatch().moved(pose(), LENS), true);
  });

  test('자세가 그대로면 멈춘 것이다', () => {
    const watch = createMotionWatch();
    watch.moved(pose(), LENS);
    assert.equal(watch.moved(pose(), LENS), false);
  });

  test('관성으로 남은 0.15 px보다 작은 미끄러짐은 멈춘 것으로 본다', () => {
    assert.equal(STILL_BELOW_PX, 0.15);
    const watch = createMotionWatch();
    watch.moved(pose(), LENS);
    assert.equal(watch.moved(pose({ target: [0.1 * METERS_PER_PX, 0, 0] }), LENS), false);
    assert.equal(watch.moved(pose({ target: [0.4 * METERS_PER_PX, 0, 0] }), LENS), true);
  });
});
