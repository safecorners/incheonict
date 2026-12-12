import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { summarizeFrames, rotateSpeedFor, PERF_TARGET_FPS } from '../src/perf.js';

describe('summarizeFrames (rAF 시각 → 통계)', () => {
  test('고른 16.67 ms 간격이면 평균 60 fps, p95·최대도 16.67 ms', () => {
    const t = Array.from({ length: 601 }, (_, i) => 1000 + i * (1000 / 60));
    const s = summarizeFrames(t);
    assert.equal(s.frames, 600);
    assert.ok(Math.abs(s.duration_s - 10) < 1e-9);
    assert.ok(Math.abs(s.avgFps - 60) < 1e-6);
    assert.ok(Math.abs(s.p95_ms - 1000 / 60) < 1e-6);
    assert.ok(Math.abs(s.max_ms - 1000 / 60) < 1e-6);
  });

  test('평균 fps는 프레임 수 / 전체 시간이다 (느린 프레임이 평균을 끌어내린다)', () => {
    // 10 ms 프레임 99개 + 1010 ms 프레임 1개 = 100프레임 / 2 s
    const t = [0];
    for (let i = 0; i < 99; i++) t.push(t.at(-1) + 10);
    t.push(t.at(-1) + 1010);
    const s = summarizeFrames(t);
    assert.equal(s.frames, 100);
    assert.ok(Math.abs(s.avgFps - 50) < 1e-9);
    assert.equal(s.max_ms, 1010);
    assert.equal(s.slowFrames, 1); // 50 ms를 넘은 프레임
  });

  test('목표(50 fps) 통과 여부를 함께 준다', () => {
    assert.equal(PERF_TARGET_FPS, 50);
    const fast = summarizeFrames(Array.from({ length: 101 }, (_, i) => i * 10));
    const slow = summarizeFrames(Array.from({ length: 101 }, (_, i) => i * 25));
    assert.equal(fast.pass, true);
    assert.equal(slow.pass, false);
  });

  test('프레임이 2개 미만이면 실패로 알린다', () => {
    assert.throws(() => summarizeFrames([5]), /프레임/);
  });
});

describe('rotateSpeedFor', () => {
  test('OrbitControls autoRotateSpeed: 2π/60 × speed 라디안/초가 360°/duration_s가 되게', () => {
    const speed = rotateSpeedFor(10);
    assert.ok(Math.abs(((2 * Math.PI) / 60) * speed - (2 * Math.PI) / 10) < 1e-12);
  });
});
