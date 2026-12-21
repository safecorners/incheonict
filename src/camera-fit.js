import { toLocal } from './geo/project.js';

const RAD = Math.PI / 180;

export function cameraOffset(distance_m, tilt_deg) {
  return [0, distance_m * Math.cos(tilt_deg * RAD), distance_m * Math.sin(tilt_deg * RAD)];
}

export function orbitOffset(distance_m, tilt_deg, bearing_deg) {
  const t = tilt_deg * RAD;
  const b = bearing_deg * RAD;
  const ground_m = distance_m * Math.sin(t);
  return [ground_m * Math.sin(b), distance_m * Math.cos(t), -ground_m * Math.cos(b)];
}

export function viewCamera({ center, distance_m, tilt_deg, bearing_deg }, origin) {
  const [x, z] = toLocal(center, origin);
  const [ox, oy, oz] = orbitOffset(distance_m, tilt_deg, bearing_deg);
  return { target: [x, 0, z], position: [x + ox, oy, z + oz] };
}

export function projectToView(point, target, distance_m, { fov_deg, aspect, tilt_deg }) {
  const t = tilt_deg * RAD;
  const [ox, oy, oz] = cameraOffset(distance_m, tilt_deg);
  const c = [target[0] + ox, target[1] + oy, target[2] + oz];
  const v = [point[0] - c[0], point[1] - c[1], point[2] - c[2]];
  const forward = [0, -Math.cos(t), -Math.sin(t)];
  const up = [0, Math.sin(t), -Math.cos(t)];
  const depth = v[0] * forward[0] + v[1] * forward[1] + v[2] * forward[2];
  if (depth <= 0) return [Infinity, Infinity];
  const tanV = Math.tan((fov_deg * RAD) / 2);
  const x = v[0] / (depth * tanV * aspect);
  const y = (v[0] * up[0] + v[1] * up[1] + v[2] * up[2]) / (depth * tanV);
  return [x, y];
}

export function fitDistance(target, points, opts) {
  const fits = (d) => points.every((p) => {
    const [x, y] = projectToView(p, target, d, opts);
    return Math.abs(x) <= opts.margin && Math.abs(y) <= opts.margin;
  });
  let lo = 1;
  let hi = 1000;
  while (!fits(hi)) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid; else lo = mid;
  }
  return hi;
}

export const VIEW_FLAG = Object.freeze({
  id: 'view',
  label: '보기',
  apply: 'runtime',
  shorthand: false,
  choices: Object.freeze([Object.freeze({ value: 'perspective', label: '원근' }), Object.freeze({ value: 'iso', label: '아이소메트릭' })]),
  default: 'perspective',
});

const SCENE_TILT_DEG = 50;
const SCENE_BEARING_DEG = 225;
const nearScene = (value, label, center, distance_m) => Object.freeze({
  value, label, camera: Object.freeze({ center: Object.freeze(center), distance_m, tilt_deg: SCENE_TILT_DEG, bearing_deg: SCENE_BEARING_DEG }),
});

export const SCENES = Object.freeze([
  nearScene('guwol', '구월동', [126.7065, 37.449], 900),
  nearScene('jemulpo', '제물포', [126.6225, 37.4738], 800),
  nearScene('namdong', '남동공단', [126.693, 37.401], 1300),
  nearScene('songdo', '송도', [126.646, 37.3935], 1900),
  Object.freeze({ value: 'incheon', label: '인천 전체', camera: null }),
]);
export const FIT_SCENE = 'incheon';

export const SCENE_FLAG = Object.freeze({
  id: 'scene',
  label: '장면',
  apply: 'runtime',
  shorthand: false,
  choices: Object.freeze(SCENES.map(({ value, label }) => Object.freeze({ value, label }))),
  default: 'guwol',
});

export function sceneCamera(value, fitCamera, origin) {
  const { camera } = SCENES.find((scene) => scene.value === value);
  return camera ? viewCamera(camera, origin) : fitCamera;
}

const SAME_SCENE_TOLERANCE = 0.05;
const separation = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

export function isAtScene(scene, { target, distance_m }) {
  const scene_m = separation(scene.position, scene.target);
  const tolerance_m = scene_m * SAME_SCENE_TOLERANCE;
  return separation(scene.target, target) <= tolerance_m && Math.abs(distance_m - scene_m) <= tolerance_m;
}

export const ISO_ELEVATION_DEG = Math.atan(1 / Math.SQRT2) / RAD;
const ISO_FIRST_BEARING_DEG = 45;
const ISO_TURN_DEG = 90;
export const ISO_TURN_MS = 450;
const ISO_TURN_SIGN = Object.freeze({ ccw: 1, cw: -1 });
const ISO_TURN_KEYS = Object.freeze({ KeyQ: 'ccw', KeyE: 'cw' });
const ISO_HEIGHT_CLEARANCE_M = 1000;
const ISO_NEAR_M = 1;

export const normalizeBearing = (deg) => ((deg % 360) + 360) % 360;

export function isoOffset(distance_m, bearing_deg) {
  return orbitOffset(distance_m, 90 - ISO_ELEVATION_DEG, bearing_deg);
}

export function bearingOf([dx, , dz]) {
  return normalizeBearing(Math.atan2(dx, -dz) / RAD);
}

export function nearestIsoBearing(bearing_deg) {
  const steps = Math.round((normalizeBearing(bearing_deg) - ISO_FIRST_BEARING_DEG) / ISO_TURN_DEG);
  return normalizeBearing(ISO_FIRST_BEARING_DEG + ISO_TURN_DEG * steps);
}

export const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export function isoTurnAt({ from_deg, to_deg, start_ms }, now_ms, duration_ms = ISO_TURN_MS) {
  const t = duration_ms > 0 ? Math.min(1, Math.max(0, (now_ms - start_ms) / duration_ms)) : 1;
  const raw_deg = t === 1 ? to_deg : from_deg + (to_deg - from_deg) * easeInOut(t);
  return { bearing_deg: normalizeBearing(raw_deg), raw_deg, done: t === 1 };
}

export function startIsoTurn({ bearing_deg, turning = null, now_ms }, turn, duration_ms = ISO_TURN_MS) {
  const from_deg = turning ? isoTurnAt(turning, now_ms, duration_ms).raw_deg : bearing_deg;
  const goal_deg = (turning ? turning.to_deg : bearing_deg) + ISO_TURN_DEG * ISO_TURN_SIGN[turn];
  return { from_deg, to_deg: goal_deg, start_ms: now_ms };
}

export function isoTurnForKey({ code, ctrlKey = false, metaKey = false, altKey = false, repeat = false }) {
  if (ctrlKey || metaKey || altKey || repeat) return null;
  return ISO_TURN_KEYS[code] ?? null;
}

export function isoFrustum(halfHeight_m, aspect) {
  return { left: -halfHeight_m * aspect, right: halfHeight_m * aspect, top: halfHeight_m, bottom: -halfHeight_m };
}

const tanHalfFov = (fov_deg) => Math.tan((fov_deg * RAD) / 2);

export function effectiveDistance({ top, bottom, zoom }, fov_deg) {
  return (top - bottom) / zoom / (2 * tanHalfFov(fov_deg));
}

export function isoZoomFor(distance_m, { top, bottom }, fov_deg) {
  return (top - bottom) / (2 * distance_m * tanHalfFov(fov_deg));
}

export function isoCameraDepth(maxHalfHeight_m) {
  const distance_m = maxHalfHeight_m / Math.tan(ISO_ELEVATION_DEG * RAD) + ISO_HEIGHT_CLEARANCE_M;
  return { distance_m, near: ISO_NEAR_M, far: 2 * distance_m };
}

export function pointToward(from, toward, distance_m) {
  const d = toward.map((v, i) => v - from[i]);
  const length = Math.hypot(...d);
  return from.map((v, i) => v + (d[i] / length) * distance_m);
}

export function groundShift(target, forward) {
  if (Math.abs(forward[1]) < 1e-9) return [0, 0, 0];
  const along = -target[1] / forward[1];
  return forward.map((c) => c * along);
}

export function tiltOf([dx, dy, dz]) {
  return Math.acos(dy / Math.hypot(dx, dy, dz)) / RAD;
}

export function perspectiveAfterIso({ target, distance_m, previousOffset, turned_deg }) {
  const offset = orbitOffset(distance_m, tiltOf(previousOffset), bearingOf(previousOffset) + turned_deg);
  return target.map((v, i) => v + offset[i]);
}
