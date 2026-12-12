// 점 데이터 정제 공용 도구.
export const text = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v));
export const inBbox = ([lon, lat], [w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n;

// 원본에 유일한 키가 없을 때의 id 규칙: 기본 id가 처음이면 그대로, 같은 기본 id에 위치가 다르면 ~2, ~3…,
// 위치까지 같으면 완전 중복(null). 원본 순서대로 붙이므로 다시 정제해도 같은 id가 나온다.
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
