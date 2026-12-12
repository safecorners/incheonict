// 지역 원점 기준 로컬 평면(m) 투영. 스크립트와 앱이 공유한다.
// 좌표 순서는 항상 [lon, lat]이다. 원점은 지역 설정(regions/<id>.json → window.json)에서 받아 setOrigin으로 정한다.
const R = 6378137;
const DEG = Math.PI / 180;

let current = null;

export function setOrigin(o) {
  if (!Number.isFinite(o?.lon) || !Number.isFinite(o?.lat)) throw new Error(`투영 원점이 올바르지 않습니다: ${JSON.stringify(o)}`);
  current = { lon: o.lon, lat: o.lat };
}

export function getOrigin() {
  if (!current) throw new Error('투영 원점이 정해지지 않았습니다. setOrigin(window.origin)을 먼저 부르세요');
  return current;
}

export function toLocal([lon, lat], o = getOrigin()) {
  const x_m = (lon - o.lon) * DEG * R * Math.cos(o.lat * DEG);
  const z_m = -(lat - o.lat) * DEG * R; // three.js: 북쪽 = -z
  return [x_m, z_m];
}

export function fromLocal([x_m, z_m], o = getOrigin()) {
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
