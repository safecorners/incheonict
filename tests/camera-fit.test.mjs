import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  cameraOffset, orbitOffset, viewCamera, projectToView, fitDistance,
  ISO_ELEVATION_DEG, ISO_TURN_MS, VIEW_FLAG, isoOffset, bearingOf, normalizeBearing, nearestIsoBearing, startIsoTurn, isoTurnAt, easeInOut,
  isoFrustum, effectiveDistance, isoZoomFor, isoCameraDepth, pointToward, groundShift, isoTurnForKey, tiltOf, perspectiveAfterIso,
} from '../src/camera-fit.js';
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

const close = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const unit = (v) => v.map((c) => c / Math.hypot(...v));
const dot = (a, b) => a.reduce((s, c, i) => s + c * b[i], 0);

describe('ISO_ELEVATION_DEG와 isoOffset (아이소메트릭 카메라 자리)', () => {
  test('올려본 각은 atan(1/√2) ≈ 35.26°다', () => {
    assert.ok(close(Math.tan((ISO_ELEVATION_DEG * Math.PI) / 180), 1 / Math.SQRT2));
    assert.ok(close(ISO_ELEVATION_DEG, 35.2644, 1e-4));
  });

  test('길이는 거리이고 높이는 거리 × sin 35.26°, 방위는 orbitOffset과 같은 뜻이다', () => {
    for (const bearing of [45, 135, 225, 315]) {
      const offset = isoOffset(1000, bearing);
      assert.ok(close(Math.hypot(...offset), 1000));
      assert.ok(close(offset[1], 1000 * Math.sin((ISO_ELEVATION_DEG * Math.PI) / 180)));
      assert.ok(close(bearingOf(offset), bearing, 1e-9), String(bearing));
    }
  });

  test('방위 45° + 90° × k에서 x·y·z 세 축이 화면에 같은 길이로 비친다', () => {
    for (const bearing of [45, 135, 225, 315]) {
      const view = unit(isoOffset(1, bearing));
      for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) assert.ok(close(Math.abs(dot(axis, view)), 1 / Math.sqrt(3)), `${bearing} ${axis}`);
    }
  });

  test('방위 225°는 남서쪽(−x, +z) 위다 (원근 처음 시점과 같은 쪽)', () => {
    const [x, y, z] = isoOffset(1000, 225);
    assert.ok(x < 0 && y > 0 && z > 0 && close(x, -z));
  });
});

describe('bearingOf와 normalizeBearing (방위 다루기)', () => {
  test('orbitOffset의 방위를 되돌려 읽는다', () => {
    for (const bearing of [0, 30, 90, 180, 225, 359]) assert.ok(close(bearingOf(orbitOffset(500, 50, bearing)), bearing, 1e-9), String(bearing));
  });

  test('0° 이상 360° 미만으로 맞춘다', () => {
    assert.deepEqual([-90, 0, 360, 405, 725, -450].map(normalizeBearing), [270, 0, 0, 45, 5, 270]);
  });
});

describe('nearestIsoBearing (원근에서 아이소메트릭으로 바꿀 때 고르는 방위)', () => {
  test('지금 방위에서 가장 가까운 45° + 90° × k', () => {
    assert.deepEqual([225, 200, 260, 271, 10, 350, -30].map(nearestIsoBearing), [225, 225, 225, 315, 45, 315, 315]);
  });

  test('딱 가운데(0°, 90°)면 시계 방향 쪽으로 간다', () => {
    assert.deepEqual([0, 90, 180, 270].map(nearestIsoBearing), [45, 135, 225, 315]);
  });
});

describe('easeInOut (90° 회전 움직임)', () => {
  test('0에서 시작해 1에서 끝나고, 가운데는 0.5이며 줄곧 늘어난다', () => {
    assert.deepEqual([0, 0.5, 1].map(easeInOut), [0, 0.5, 1]);
    const samples = Array.from({ length: 21 }, (_, i) => easeInOut(i / 20));
    assert.ok(samples.every((v, i) => i === 0 || v > samples[i - 1]));
  });

  test('처음과 끝이 느리다 (앞뒤가 대칭)', () => {
    assert.ok(easeInOut(0.1) < 0.1 && easeInOut(0.9) > 0.9);
    assert.ok(close(easeInOut(0.2) + easeInOut(0.8), 1));
  });
});

describe('startIsoTurn과 isoTurnAt (90° 회전)', () => {
  test('⟲(ccw)는 방위 +90°, ⟳(cw)는 방위 −90°다', () => {
    assert.deepEqual(startIsoTurn({ bearing_deg: 225, now_ms: 1000 }, 'ccw'), { from_deg: 225, to_deg: 315, start_ms: 1000 });
    assert.deepEqual(startIsoTurn({ bearing_deg: 225, now_ms: 1000 }, 'cw'), { from_deg: 225, to_deg: 135, start_ms: 1000 });
  });

  test(`${ISO_TURN_MS} ms 동안 돌고, 끝나면 0~360° 방위에 멈춘다`, () => {
    const turn = startIsoTurn({ bearing_deg: 45, now_ms: 0 }, 'cw');
    assert.deepEqual(isoTurnAt(turn, 0), { bearing_deg: 45, raw_deg: 45, done: false });
    assert.ok(close(isoTurnAt(turn, ISO_TURN_MS / 2).bearing_deg, 0));
    assert.deepEqual(isoTurnAt(turn, ISO_TURN_MS), { bearing_deg: 315, raw_deg: -45, done: true });
    assert.deepEqual(isoTurnAt(turn, ISO_TURN_MS * 3), { bearing_deg: 315, raw_deg: -45, done: true });
  });

  test('도는 중에 다시 누르면 지금 각에서 이어 돌고, 끝은 늘 45° + 90° × k다', () => {
    const first = startIsoTurn({ bearing_deg: 225, now_ms: 0 }, 'ccw');
    const again = startIsoTurn({ bearing_deg: isoTurnAt(first, ISO_TURN_MS / 2).bearing_deg, turning: first, now_ms: ISO_TURN_MS / 2 }, 'ccw');
    assert.ok(close(again.from_deg, 270));
    assert.equal(again.to_deg, 405);
    assert.equal(isoTurnAt(again, ISO_TURN_MS * 2).bearing_deg, 45);
    const back = startIsoTurn({ bearing_deg: 270, turning: first, now_ms: ISO_TURN_MS / 2 }, 'cw');
    assert.equal(isoTurnAt(back, ISO_TURN_MS * 2).bearing_deg, 225);
  });

  test('시간 0이면 바로 끝난다 (움직임 줄이기 설정)', () => {
    const turn = startIsoTurn({ bearing_deg: 135, now_ms: 50 }, 'ccw');
    assert.deepEqual(isoTurnAt(turn, 50, 0), { bearing_deg: 225, raw_deg: 225, done: true });
  });
});

describe('effectiveDistance (직교 카메라 → 같은 높이를 보는 원근 거리)', () => {
  const FOV = 35;
  const tanHalf = Math.tan((FOV * Math.PI) / 360);

  test('반높이 d·tan(fov/2)인 직교 화면은 zoom 1에서 원근 거리 d와 같은 높이를 본다', () => {
    const frustum = isoFrustum(3000 * tanHalf, 1.6);
    assert.ok(close(effectiveDistance({ ...frustum, zoom: 1 }, FOV), 3000, 1e-6));
  });

  test('zoom을 두 배로 하면 거리가 반이 된다', () => {
    const frustum = isoFrustum(3000 * tanHalf, 1.6);
    assert.ok(close(effectiveDistance({ ...frustum, zoom: 2 }, FOV), 1500, 1e-6));
  });

  test('isoZoomFor는 그 거리를 내는 zoom이다 (되돌리기)', () => {
    const frustum = isoFrustum(8000, 0.7);
    for (const d of [150, 650, 12000]) assert.ok(close(effectiveDistance({ ...frustum, zoom: isoZoomFor(d, frustum, FOV) }, FOV), d, 1e-6), String(d));
  });

  test('isoFrustum은 가로세로 비를 좌우에만 쓴다', () => {
    assert.deepEqual(isoFrustum(100, 1.5), { left: -150, right: 150, top: 100, bottom: -100 });
  });
});

describe('isoCameraDepth (직교 카메라 거리와 near/far)', () => {
  const e = (ISO_ELEVATION_DEG * Math.PI) / 180;

  test('가장 멀리 본 화면 위·아래 끝의 땅과 400 m 건물이 near~far 안에 든다', () => {
    const maxHalfHeight_m = 30000;
    const { distance_m, near, far } = isoCameraDepth(maxHalfHeight_m);
    const ground_m = maxHalfHeight_m / Math.sin(e);
    const farthest = distance_m + ground_m * Math.cos(e);
    const nearestTop = distance_m - ground_m * Math.cos(e) - 400 * Math.sin(e);
    assert.ok(farthest < far && nearestTop > near, JSON.stringify({ distance_m, near, far, farthest, nearestTop }));
  });

  test('near는 0보다 크다', () => {
    assert.ok(isoCameraDepth(100).near > 0);
  });
});

describe('pointToward (한 점에서 다른 점 쪽으로 거리만큼)', () => {
  test('방향은 그대로, 길이만 바꾼다', () => {
    assert.ok(near(pointToward([10, 0, 20], [10, 300, 420], 1000), [10, 600, 820]));
  });
});

describe('groundShift (화면 평행 이동으로 뜬 대상을 시선 따라 땅으로)', () => {
  const forward = unit(isoOffset(1, 225)).map((c) => -c);

  test('대상 + 이동은 높이 0이고, 이동은 시선과 나란하다', () => {
    const target = [100, 37, -50];
    const shift = groundShift(target, forward);
    assert.ok(close(target[1] + shift[1], 0, 1e-9));
    const cross = [shift[1] * forward[2] - shift[2] * forward[1], shift[2] * forward[0] - shift[0] * forward[2], shift[0] * forward[1] - shift[1] * forward[0]];
    assert.ok(cross.every((c) => close(c, 0, 1e-9)));
  });

  test('이미 땅에 있으면 움직이지 않는다', () => {
    assert.deepEqual(groundShift([5, 0, 5], forward).map((c) => c + 0), [0, 0, 0]);
  });

  test('시선이 수평이면 움직이지 않는다', () => {
    assert.deepEqual(groundShift([5, 10, 5], [1, 0, 0]), [0, 0, 0]);
  });
});

describe('isoTurnForKey (Q/E 키)', () => {
  test('자판 배열과 상관없이 Q 자리는 ⟲(ccw), E 자리는 ⟳(cw)', () => {
    assert.equal(isoTurnForKey({ code: 'KeyQ', key: 'ㅂ' }), 'ccw');
    assert.equal(isoTurnForKey({ code: 'KeyE', key: 'e' }), 'cw');
    assert.equal(isoTurnForKey({ code: 'KeyE', key: 'E', shiftKey: true }), 'cw');
  });

  test('누르고 있어 되풀이되는 키는 돌리지 않는다', () => {
    assert.equal(isoTurnForKey({ code: 'KeyQ', key: 'q', repeat: true }), null);
  });

  test('다른 키나 Ctrl·Cmd·Alt를 함께 누르면 돌리지 않는다', () => {
    assert.equal(isoTurnForKey({ code: 'KeyW', key: 'w' }), null);
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) assert.equal(isoTurnForKey({ code: 'KeyQ', key: 'q', [modifier]: true }), null, modifier);
  });
});

describe('VIEW_FLAG (?view=, roof-color 변형만)', () => {
  test('원근이 기본이고 값 이름만으로는 고르지 않는다', () => {
    assert.equal(VIEW_FLAG.id, 'view');
    assert.equal(VIEW_FLAG.default, 'perspective');
    assert.equal(VIEW_FLAG.shorthand, false);
    assert.deepEqual(VIEW_FLAG.choices.map((c) => [c.value, c.label]), [['perspective', '원근'], ['iso', '아이소메트릭']]);
  });
});

describe('tiltOf (수직에서 잰 기울기)', () => {
  test('orbitOffset의 기울기를 되돌려 읽는다', () => {
    for (const tilt of [0, 40, 50, 80]) assert.ok(close(tiltOf(orbitOffset(700, tilt, 225)), tilt, 1e-9), String(tilt));
  });
});

describe('perspectiveAfterIso (아이소메트릭에서 원근으로 돌아올 자리)', () => {
  const target = [120, 0, -40];
  const previousOffset = orbitOffset(650, 40, 200);

  test('돌리지 않고 거리도 같으면 원근 카메라가 있던 방향·기울기 그대로다', () => {
    const position = perspectiveAfterIso({ target, distance_m: 650, previousOffset, turned_deg: 0 });
    assert.ok(near(position, target.map((v, i) => v + previousOffset[i]), 1e-9));
  });

  test('아이소메트릭에서 돈 만큼 방위를 돌리고, 기울기는 원근 것을 지킨다', () => {
    const position = perspectiveAfterIso({ target, distance_m: 900, previousOffset, turned_deg: -90 });
    const offset = position.map((v, i) => v - target[i]);
    assert.ok(close(Math.hypot(...offset), 900, 1e-9));
    assert.ok(close(bearingOf(offset), 110, 1e-9));
    assert.ok(close(tiltOf(offset), 40, 1e-9));
  });
});
