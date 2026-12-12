// 바탕 지도 데이터 변환 (three.js 없이 테스트할 수 있는 순수 함수).
import { toLocal } from '../geo/project.js';

const MAJOR = /^(motorway|trunk|primary)(_link)?$/;
const MID = /^(secondary|tertiary)(_link)?$/;

export const ROAD_TIERS = ['major', 'mid', 'minor'];

export function roadTier(highway) {
  if (MAJOR.test(highway)) return 'major';
  if (MID.test(highway)) return 'mid';
  return 'minor';
}

// 도로를 등급별 선분 배열(LineSegments용 [x0,y0,z0, x1,y1,z1, …])로 만든다.
export function roadSegments(roads, nodes) {
  const lists = { major: [], mid: [], minor: [] };
  const counts = { major: 0, mid: 0, minor: 0 };
  const local = new Map();
  const at = (id) => {
    let p = local.get(id);
    if (!p) { p = toLocal(nodes[id]); local.set(id, p); }
    return p;
  };
  for (const road of roads) {
    const tier = roadTier(road.highway);
    const out = lists[tier];
    counts[tier]++;
    for (let i = 0; i + 1 < road.nodes.length; i++) {
      const [x0, z0] = at(road.nodes[i]);
      const [x1, z1] = at(road.nodes[i + 1]);
      out.push(x0, 0, z0, x1, 0, z1);
    }
  }
  return { major: Float32Array.from(lists.major), mid: Float32Array.from(lists.mid), minor: Float32Array.from(lists.minor), counts };
}

// [lon, lat] 링 → THREE.Shape용 [x, y] (y = 북쪽 m = -z). 닫는 점은 뺀다.
export function ringToShapePoints(ring) {
  const pts = ring.map((p) => {
    const [x, z] = toLocal(p);
    return [x, -z];
  });
  const [a, b] = [pts[0], pts.at(-1)];
  if (pts.length > 1 && a[0] === b[0] && a[1] === b[1]) pts.pop();
  return pts;
}

// 1단계 와이어: 구 경계 링과 해안선을 선분 배열로. 가장 먼저 도착하는 작은 블록(경계·수계)만으로 그린다.
export function wireSegments(boundary, water) {
  const out = [];
  const counts = { boundary: 0, coast: 0 };
  const addLine = (coords, key) => {
    for (let i = 0; i + 1 < coords.length; i++) {
      const [ax, az] = toLocal(coords[i]);
      const [bx, bz] = toLocal(coords[i + 1]);
      out.push(ax, 0, az, bx, 0, bz);
      counts[key]++;
    }
  };
  const g = boundary.geometry;
  for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) for (const ring of poly) addLine(ring, 'boundary');
  for (const f of water.features) if (f.type === 'LineString' && f.kind === 'coast') addLine(f.coordinates, 'coast');
  return { positions: Float32Array.from(out), counts };
}
