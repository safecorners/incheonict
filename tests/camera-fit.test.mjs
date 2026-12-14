import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { cameraOffset, orbitOffset, viewCamera, projectToView, fitDistance } from '../src/camera-fit.js';
import { toLocal } from '../src/geo/project.js';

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

const near = (a, b, eps = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) < eps);

describe('orbitOffset (초점에서 카메라까지: 거리, 수직에서 잰 기울기, 카메라 쪽 방위)', () => {
  test('방위 180°(남쪽)는 지금의 cameraOffset과 같다', () => {
    for (const tilt of [0, 40, 50, 80]) assert.ok(near(orbitOffset(1000, tilt, 180), cameraOffset(1000, tilt)), String(tilt));
  });

  test('방위 0°는 북쪽(−z), 90°는 동쪽(+x), 225°는 남서쪽(−x, +z)', () => {
    const [x0, , z0] = orbitOffset(1000, 40, 0);
    const [x90, , z90] = orbitOffset(1000, 40, 90);
    const [x225, , z225] = orbitOffset(1000, 40, 225);
    assert.ok(Math.abs(x0) < 1e-9 && z0 < 0);
    assert.ok(x90 > 0 && Math.abs(z90) < 1e-9);
    assert.ok(x225 < 0 && z225 > 0 && Math.abs(x225 - -z225) < 1e-9);
  });

  test('길이는 거리, 높이는 거리 × cos 기울기', () => {
    const offset = orbitOffset(650, 40, 225);
    assert.ok(Math.abs(Math.hypot(...offset) - 650) < 1e-9);
    assert.ok(Math.abs(offset[1] - 650 * Math.cos((40 * Math.PI) / 180)) < 1e-9);
  });
});

describe('viewCamera (실험 설정의 처음 시점 → 카메라 위치와 대상)', () => {
  const ORIGIN = { lon: 126.66, lat: 37.485 };
  const VIEW = { center: [126.619, 37.4759], distance_m: 650, tilt_deg: 40, bearing_deg: 225 };

  test('대상은 초점의 로컬 좌표(높이 0), 위치는 대상 + orbitOffset', () => {
    const { position, target } = viewCamera(VIEW, ORIGIN);
    const [x, z] = toLocal(VIEW.center, ORIGIN);
    assert.deepEqual(target, [x, 0, z]);
    assert.ok(near(position, [x, 0, z].map((v, i) => v + orbitOffset(650, 40, 225)[i])));
  });

  test('원점을 인자로 받아 전역 원점(setOrigin)에 기대지 않는다', () => {
    const other = { lon: 126.62, lat: 37.48 };
    const { target } = viewCamera(VIEW, other);
    assert.deepEqual(target, [...toLocal(VIEW.center, other)].flatMap((v, i) => (i === 0 ? [v, 0] : [v])));
  });

  test('카메라는 초점에서 정확히 distance_m 떨어져 남서쪽 위에 있다', () => {
    const { position, target } = viewCamera(VIEW, ORIGIN);
    const d = position.map((v, i) => v - target[i]);
    assert.ok(Math.abs(Math.hypot(...d) - 650) < 1e-9);
    assert.ok(d[0] < 0 && d[1] > 0 && d[2] > 0);
  });
});
