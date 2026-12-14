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
