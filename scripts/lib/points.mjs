export const text = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v));
export const inBbox = ([lon, lat], [w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n;
export const insideTestOf = (area) => (Array.isArray(area) ? (pt) => inBbox(pt, area) : area);

export function createIdAssigner() {
  const seen = new Map();
  const stats = { suffixed: 0, duplicate: 0 };
  function assign(base, coord) {
    const key = coord.join(',');
    const prior = seen.get(base) ?? [];
    if (prior.includes(key)) { stats.duplicate++; return null; }
    prior.push(key);
    seen.set(base, prior);
    if (prior.length === 1) return base;
    stats.suffixed++;
    return `${base}~${prior.length}`;
  }
  return { assign, stats };
}
