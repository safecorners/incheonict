// 남동구 중심 기준 로컬 평면(m) 투영. 스크립트와 앱이 공유한다.
// 좌표 순서는 항상 [lon, lat]이다.
export const ORIGIN = { lon: 126.7317, lat: 37.4470 };
const R = 6378137;
const DEG = Math.PI / 180;

export function toLocal([lon, lat], o = ORIGIN) {
  const x_m = (lon - o.lon) * DEG * R * Math.cos(o.lat * DEG);
  const z_m = -(lat - o.lat) * DEG * R; // three.js: 북쪽 = -z
  return [x_m, z_m];
}

export function fromLocal([x_m, z_m], o = ORIGIN) {
  const lon = o.lon + x_m / (DEG * R * Math.cos(o.lat * DEG));
  const lat = o.lat - z_m / (DEG * R);
  return [lon, lat];
}

// 한국 영역의 위경도 범위. 필드 이름을 믿지 않고 값으로 순서를 판별할 때 쓴다.
const LAT_RANGE = [33, 39];
const LON_RANGE = [124, 132];

function toNumber(v) {
  if (v === null || v === undefined) return NaN;
  if (typeof v === 'string' && v.trim() === '') return NaN;
  return Number(v);
}

const inRange = (v, [lo, hi]) => v >= lo && v <= hi;

// 두 값 중 어느 쪽이 경도인지 범위로 판별해 [lon, lat]을 돌려준다. 판별할 수 없으면 null.
export function normalizeLonLat(a, b) {
  const x = toNumber(a);
  const y = toNumber(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (inRange(x, LON_RANGE) && inRange(y, LAT_RANGE)) return [x, y];
  if (inRange(y, LON_RANGE) && inRange(x, LAT_RANGE)) return [y, x];
  return null;
}
