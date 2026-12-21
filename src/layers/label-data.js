import { toLocal } from '../geo/project.js';
import { roadTier } from './base-data.js';
import { FIRE, MODEL } from './layer-mode.js';

export const MID_ROAD_MAX_DISTANCE_M = 9000;
export const MINOR_ROAD_MAX_DISTANCE_M = 3500;
export const NEAR_LABEL_DISTANCE_M = 700;
export const QUIET_LABEL_LIMIT = 10;
export const LABEL_FADE_MS = 160;
const MIN_ANCHOR_WAY_M = 150;

const PRIORITY = { 소방서: 0, 안전센터: 1, major: 2, mid: 3, minor: 4 };

export function stationLabelCandidates(stations) {
  return stations
    .map((s) => ({ kind: 'station', text: s.name, anchor: toLocal(s.coord), priority: PRIORITY[s.kind] ?? PRIORITY.안전센터, stationKind: s.kind }))
    .sort((a, b) => a.priority - b.priority);
}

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
  let segmentStart_m = 0;
  for (let k = 0; k < n; k++) {
    const s = ((k + 0.5) * total) / n;
    while (i < seg.length - 1 && segmentStart_m + seg[i] < s) { segmentStart_m += seg[i]; i++; }
    const t = seg[i] ? Math.min(1, (s - segmentStart_m) / seg[i]) : 0;
    at.push([points[i][0] + (points[i + 1][0] - points[i][0]) * t, points[i][1] + (points[i + 1][1] - points[i][1]) * t]);
  }
  return { at, length_m: total };
}

export function roadLabelCandidates(roads, nodes, { spacing_m = 300, maxPerName = 80 } = {}) {
  const byName = new Map();
  for (const road of roads) {
    if (!road.name) continue;
    const tier = roadTier(road.highway);
    const { at, length_m } = samplesAlong(road.nodes.map((id) => toLocal(nodes[id])), spacing_m);
    let g = byName.get(road.name);
    if (!g) { g = { text: road.name, tier, total_m: 0, ways: [] }; byName.set(road.name, g); }
    if (PRIORITY[tier] < PRIORITY[g.tier]) g.tier = tier;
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

export function labelBudget(distance_m) {
  return Math.round(Math.min(120, Math.max(16, 24 * Math.sqrt(20000 / Math.max(distance_m, 1)))));
}

const isStation = (candidate) => candidate.kind === 'station';

export function labelPlan(mode, distance_m) {
  const near = distance_m <= NEAR_LABEL_DISTANCE_M;
  if (mode === MODEL && !near) return { max: QUIET_LABEL_LIMIT, allows: (c) => !isStation(c) && c.tier === 'major' };
  const namesStations = mode === FIRE || near;
  return { max: labelBudget(distance_m), allows: (c) => (isStation(c) ? namesStations : labelVisibleAt(c, distance_m)) };
}

export function estimateLabelWidth(text, font_px) {
  let w = 0;
  for (const ch of text) w += /[ᄀ-ᇿ㄰-㆏가-힯一-鿿]/.test(ch) ? font_px : font_px * 0.6;
  return w;
}

const hit = (a, b, pad) => a.x0 - pad < b.x1 && b.x0 - pad < a.x1 && a.y0 - pad < b.y1 && b.y0 - pad < a.y1;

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
