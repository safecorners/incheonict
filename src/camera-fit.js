// 첫 화면 구도 계산 (three.js 없이 테스트할 수 있는 순수 함수).
// 카메라는 초점에서 남쪽(+z)으로 tilt_deg만큼 기울어진 방향에 있고 북쪽을 바라본다.
const RAD = Math.PI / 180;

// 초점에서 카메라까지의 오프셋 [x, y, z]
export function cameraOffset(distance_m, tilt_deg) {
  return [0, distance_m * Math.cos(tilt_deg * RAD), distance_m * Math.sin(tilt_deg * RAD)];
}

// 점을 정규화 화면 좌표 [x, y](-1~1, 위가 +y)로. 카메라 뒤에 있으면 [Infinity, Infinity].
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

// 모든 점이 |x|, |y| ≤ margin 안에 들어오는 최소 거리(m). 이분 탐색.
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
