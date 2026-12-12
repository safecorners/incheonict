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
  const north_m = (lat - o.lat) * DEG * R;
  const z_m = -north_m;
  return [x_m, z_m];
}

export function fromLocal([x_m, z_m], o = getOrigin()) {
  const lon = o.lon + x_m / (DEG * R * Math.cos(o.lat * DEG));
  const lat = o.lat - z_m / (DEG * R);
  return [lon, lat];
}

const LAT_RANGE = [33, 39];
const LON_RANGE = [124, 132];

function toNumber(v) {
  if (v === null || v === undefined) return NaN;
  if (typeof v === 'string' && v.trim() === '') return NaN;
  return Number(v);
}

const inRange = (v, [lo, hi]) => v >= lo && v <= hi;

export function normalizeLonLat(a, b) {
  const x = toNumber(a);
  const y = toNumber(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (inRange(x, LON_RANGE) && inRange(y, LAT_RANGE)) return [x, y];
  if (inRange(y, LON_RANGE) && inRange(x, LAT_RANGE)) return [y, x];
  return null;
}
