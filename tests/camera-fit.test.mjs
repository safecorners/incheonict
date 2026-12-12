import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { cameraOffset, projectToView, fitDistance } from '../src/camera-fit.js';

const OPTS = { fov_deg: 35, aspect: 4 / 3, tilt_deg: 50, margin: 0.9 };

describe('cameraOffset', () => {
  test('기울기 0°면 바로 위, 50°면 남쪽(+z)으로 기운다', () => {
    const [x0, y0, z0] = cameraOffset(1000, 0);
    assert.ok(Math.abs(x0) < 1e-9 && Math.abs(y0 - 1000) < 1e-9 && Math.abs(z0) < 1e-9);
    const [, y, z] = cameraOffset(1000, 50);
    assert.ok(z > 0 && y > 0 && Math.abs(Math.hypot(y, z) - 1000) < 1e-9);
  });
});

describe('projectToView', () => {
  test('초점은 화면 중앙(0, 0)에 온다', () => {
    const [x, y] = projectToView([500, 0, -200], [500, 0, -200], 3000, OPTS);
    assert.ok(Math.abs(x) < 1e-9 && Math.abs(y) < 1e-9);
  });

  test('북쪽 점은 화면 위(+y), 동쪽 점은 오른쪽(+x)', () => {
    const [, yN] = projectToView([0, 0, -1000], [0, 0, 0], 5000, OPTS);
    const [xE] = projectToView([1000, 0, 0], [0, 0, 0], 5000, OPTS);
    assert.ok(yN > 0 && xE > 0);
  });
});

describe('fitDistance', () => {
  const pts = [[-5000, 0, -4000], [5000, 0, -4000], [5000, 0, 6000], [-5000, 0, 6000]];

  test('모든 점이 여백 안(|ndc| ≤ margin)에 들어오는 거리', () => {
    const d = fitDistance([0, 0, 0], pts, OPTS);
    for (const p of pts) {
      const [x, y] = projectToView(p, [0, 0, 0], d, OPTS);
      assert.ok(Math.abs(x) <= OPTS.margin + 1e-6 && Math.abs(y) <= OPTS.margin + 1e-6, `${x}, ${y}`);
    }
  });

  test('최소 거리다: 조금만 가까워져도 어떤 점이 밖으로 나간다', () => {
    const d = fitDistance([0, 0, 0], pts, OPTS);
    const out = pts.some((p) => {
      const [x, y] = projectToView(p, [0, 0, 0], d * 0.97, OPTS);
      return Math.abs(x) > OPTS.margin || Math.abs(y) > OPTS.margin;
    });
    assert.ok(out);
  });
});
