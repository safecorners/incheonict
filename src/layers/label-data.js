// 지도 라벨의 순수 함수 (three.js 없이 테스트할 수 있음): 후보 만들기, 줌별 노출, 화면 겹침 제거.
// 후보 = { kind: 'station' | 'road', text, anchor: [x_m, z_m], priority, tier? }. 목록은 우선순위 순으로 돌려준다.
import { toLocal } from '../geo/project.js';
import { roadTier } from './base-data.js';

// 보조간선(secondary·tertiary) 이름은 카메라가 이 거리 안으로 들어와야 후보가 된다.
export const MID_ROAD_MAX_DISTANCE_M = 9000;
// 이름 있는 골목길(minor)은 동네 단위로 확대했을 때만 후보가 된다.
export const MINOR_ROAD_MAX_DISTANCE_M = 3500;
const MIN_ANCHOR_WAY_M = 150; // 이보다 짧은 조각은 앵커로 쓰지 않는다(교차로 사이 짧은 토막)

const PRIORITY = { 소방서: 0, 안전센터: 1, major: 2, mid: 3, minor: 4 };

export function stationLabelCandidates(stations) {
  return stations
    .map((s) => ({ kind: 'station', text: s.name, anchor: toLocal(s.coord), priority: PRIORITY[s.kind] ?? PRIORITY.안전센터, stationKind: s.kind }))
    .sort((a, b) => a.priority - b.priority);
}

// 선을 따라 길이로 n등분한 구간의 가운데 점들 (꺾인 선이면 선 위의 점)과 전체 길이
function samplesAlong(points, spacing_m) {
  const seg = [];
  let total = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const d = Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
    seg.push(d);
    total += d;
  }
  const n = Math.max(1, Math.floor(total / spacing_m + 1e-3));
  const at = [];
  let i = 0;
  let start = 0; // seg[i]가 시작하는 누적 길이
  for (let k = 0; k < n; k++) {
    const s = ((k + 0.5) * total) / n;
    while (i < seg.length - 1 && start + seg[i] < s) { start += seg[i]; i++; }
    const t = seg[i] ? Math.min(1, (s - start) / seg[i]) : 0;
    at.push([points[i][0] + (points[i + 1][0] - points[i][0]) * t, points[i][1] + (points[i + 1][1] - points[i][1]) * t]);
  }
  return { at, length_m: total };
}

// 이름 있는 도로의 이름별로 앵커를 고른다. way를 따라 spacing_m 간격으로 점을 찍되, 긴 way부터 보고
// 같은 이름의 앵커와 spacing_m 이상 떨어진 것만 남긴다. 먼 줌에서의 반복은 화면 거리(declutter의 sameTextGap_px)로 솎는다.
export function roadLabelCandidates(roads, nodes, { spacing_m = 300, maxPerName = 80 } = {}) {
  const byName = new Map();
  for (const road of roads) {
    if (!road.name) continue;
    const tier = roadTier(road.highway);
    const { at, length_m } = samplesAlong(road.nodes.map((id) => toLocal(nodes[id])), spacing_m);
    let g = byName.get(road.name);
    if (!g) { g = { text: road.name, tier, total_m: 0, ways: [] }; byName.set(road.name, g); }
    if (PRIORITY[tier] < PRIORITY[g.tier]) g.tier = tier; // 이름이 여러 등급에 걸치면 높은 등급으로
    g.total_m += length_m;
    g.ways.push({ at, length_m });
  }

  const groups = [...byName.values()].sort((a, b) => PRIORITY[a.tier] - PRIORITY[b.tier] || b.total_m - a.total_m);
  const out = [];
  groups.forEach((g, rank) => {
    const anchors = [];
    for (const w of g.ways.sort((a, b) => b.length_m - a.length_m)) {
      if (w.length_m < MIN_ANCHOR_WAY_M) break;
      for (const p of w.at) {
        if (anchors.length >= maxPerName) break;
        if (anchors.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) >= spacing_m * 0.9)) anchors.push(p);
      }
    }
    // 같은 등급 안의 순서는 전체 길이 순위로 (소수부로 넣어 등급 순서는 지킨다)
    const priority = PRIORITY[g.tier] + rank / (groups.length + 1);
    for (const anchor of anchors) out.push({ kind: 'road', text: g.text, tier: g.tier, anchor, priority, total_m: g.total_m });
  });
  return out;
}

export function labelVisibleAt(candidate, distance_m) {
  if (candidate.kind !== 'road') return true;
  if (candidate.tier === 'mid') return distance_m <= MID_ROAD_MAX_DISTANCE_M;
  if (candidate.tier === 'minor') return distance_m <= MINOR_ROAD_MAX_DISTANCE_M;
  return true;
}

// 화면에 놓을 라벨 수의 상한. 멀리서는 센터와 큰 길 몇 개만, 확대할수록 많이 (거리의 제곱근에 반비례).
export function labelBudget(distance_m) {
  return Math.round(Math.min(120, Math.max(16, 24 * Math.sqrt(20000 / Math.max(distance_m, 1)))));
}

// 글자 폭 추정(px). 브라우저에서는 canvas measureText를 쓰고, 테스트·대체용으로 쓴다.
export function estimateLabelWidth(text, font_px) {
  let w = 0;
  for (const ch of text) w += /[ᄀ-ᇿ㄰-㆏가-힯一-鿿]/.test(ch) ? font_px : font_px * 0.6;
  return w;
}

const hit = (a, b, pad) => a.x0 - pad < b.x1 && b.x0 - pad < a.x1 && a.y0 - pad < b.y1 && b.y0 - pad < a.y1;

// 화면 사각형 { x0, y0, x1, y1, text }를 우선순위 순서대로 받아, 겹치지 않게 놓을 수 있는 것의 인덱스를 돌려준다.
// 화면 밖으로 삐져나가거나 장애물(UI 패널)에 걸치거나, 같은 글자가 sameTextGap_px 안에 이미 있으면 뺀다. max개를 놓으면 멈춘다.
export function declutter(rects, { width, height, obstacles = [], padding_px = 0, sameTextGap_px = 0, max = Infinity }) {
  const placed = [];
  const out = [];
  rects.forEach((r, i) => {
    if (out.length >= max) return;
    if (r.x0 < 0 || r.y0 < 0 || r.x1 > width || r.y1 > height) return;
    if (obstacles.some((o) => hit(r, o, 0))) return;
    const cx = (r.x0 + r.x1) / 2;
    const cy = (r.y0 + r.y1) / 2;
    for (const p of placed) {
      if (hit(r, p, padding_px)) return;
      if (sameTextGap_px && p.text === r.text && Math.hypot((p.x0 + p.x1) / 2 - cx, (p.y0 + p.y1) / 2 - cy) < sameTextGap_px) return;
    }
    placed.push(r);
    out.push(i);
  });
  return out;
}
