// OSM Overpass 원본 → maps/processed/<지역>/{boundary,roads,nodes,water,window}.json
// 순수 변환 함수(build*)와 파일 입출력(processOsm)을 나눈다. 변환 함수는 픽스처로 테스트한다.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { bboxOf, bufferBbox, pointInRing } from '../../src/geo/polygon.js';
import { ROOT, readManifestEntry, writeManifestEntry, appendProcessLog, nowKst, summarizeBody } from '../lib/common.mjs';

// 차량이 다니는 도로 등급. Overpass 쿼리와 렌더링이 같은 목록을 쓴다.
export const VEHICLE_HIGHWAY = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road)(_link)?$/;

const round7 = (v) => Math.round(v * 1e7) / 1e7;
const roundPt = ([lon, lat]) => [round7(lon), round7(lat)];
const samePt = (a, b) => a[0] === b[0] && a[1] === b[1];
const inBbox = ([lon, lat], [w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n;

// Overpass는 오류도 HTTP 200 HTML이나 remark로 돌려준다. 정상 JSON일 때만 통과시킨다.
export function parseOverpass(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Overpass 응답이 JSON이 아닙니다: ${summarizeBody(text)}`);
  }
  if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error(`Overpass 오류: ${json.remark}`);
  if (!Array.isArray(json.elements)) throw new Error('Overpass 응답에 elements가 없습니다');
  return json;
}

// 여러 조각 쿼리의 응답을 하나로 합친다. 같은 (type, id)는 처음 것만 남기고, 기준 시각은 가장 이른 것을 쓴다.
export function mergeOverpass(jsons) {
  const seen = new Set();
  const elements = [];
  for (const j of jsons) {
    for (const e of j.elements) {
      const k = `${e.type}/${e.id}`;
      if (seen.has(k)) continue;
      seen.add(k);
      elements.push(e);
    }
  }
  const bases = jsons.map((j) => j.osm3s?.timestamp_osm_base).filter(Boolean).sort();
  return { osm3s: { timestamp_osm_base: bases[0] }, elements };
}

// 조각난 way들을 끝점끼리 이어 닫힌 링으로 만든다. 닫히지 않는 조각은 open으로 돌려준다.
function stitch(lines) {
  const pool = lines.map((l) => l.slice());
  const rings = [];
  const open = [];
  while (pool.length) {
    let cur = pool.shift();
    let flipped = false;
    while (!(cur.length >= 4 && samePt(cur[0], cur.at(-1)))) {
      const end = cur.at(-1);
      const i = pool.findIndex((l) => samePt(l[0], end) || samePt(l.at(-1), end));
      if (i < 0) {
        if (flipped) { open.push(cur); cur = null; break; }
        cur.reverse(); // 반대쪽 끝에서 이어 본다
        flipped = true;
        continue;
      }
      const next = pool.splice(i, 1)[0];
      if (!samePt(next[0], end)) next.reverse();
      cur = cur.concat(next.slice(1));
    }
    if (cur) rings.push(cur);
  }
  return { rings, open };
}

// relation 멤버(out geom)에서 외곽·구멍 링을 만든다.
export function assembleRings(members) {
  const ways = members.filter((m) => m.type === 'way' && Array.isArray(m.geometry) && m.geometry.length >= 2);
  const lines = (role) => ways.filter((m) => (role === 'inner' ? m.role === 'inner' : m.role !== 'inner'))
    .map((m) => m.geometry.map((g) => roundPt([g.lon, g.lat])));
  const o = stitch(lines('outer'));
  const i = stitch(lines('inner'));
  return { outer: o.rings, inner: i.rings, open: [...o.open, ...i.open] };
}

// 외곽 링마다 그 안에 든 구멍을 붙여 Polygon / MultiPolygon을 만든다.
function ringsToGeometry(outer, inner) {
  const polys = outer.map((ring) => [ring]);
  for (const hole of inner) {
    const owner = polys.find((p) => pointInRing(hole[0], p[0]));
    if (owner) owner.push(hole);
  }
  if (polys.length === 0) return null;
  return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
}

export function buildBoundary(json, name) {
  if (!name) throw new Error('경계 이름이 필요합니다 (지역 설정 aoi.include)');
  const rel = json.elements.find((e) => e.type === 'relation' && e.tags?.name === name);
  if (!rel) throw new Error(`경계 relation "${name}"이 응답에 없습니다`);
  const { outer, inner, open } = assembleRings(rel.members);
  if (open.length) throw new Error(`경계 링이 닫히지 않았습니다 (열린 조각 ${open.length}개)`);
  return {
    name: rel.tags.name,
    nameEn: rel.tags['name:en'],
    osmId: rel.id,
    adminLevel: Number(rel.tags.admin_level),
    geometry: ringsToGeometry(outer, inner),
  };
}

// AOI bbox와 데이터 창(AOI bbox + 버퍼). 창은 소수 6자리에서 바깥쪽으로 반올림한다.
export function computeWindow(geometry, buffer_m = 2000) {
  const aoiBbox = bboxOf(geometry);
  const [w, s, e, n] = bufferBbox(aoiBbox, buffer_m);
  const f = 1e6;
  return { aoiBbox, bbox: [Math.floor(w * f) / f, Math.floor(s * f) / f, Math.ceil(e * f) / f, Math.ceil(n * f) / f], buffer_m };
}

function parseOneway(tags) {
  const v = tags.oneway;
  if (v === 'yes' || v === 'true' || v === '1') return { oneway: true, reverse: false };
  if (v === '-1' || v === 'reverse') return { oneway: true, reverse: true };
  if (v === 'no' || v === 'false' || v === '0') return { oneway: false, reverse: false };
  // 태그가 없을 때의 암묵 일방: 고속도로 본선, 회전교차로
  const implied = tags.highway === 'motorway' || tags.junction === 'roundabout' || tags.junction === 'circular';
  return { oneway: implied, reverse: false };
}

const intOrUndef = (v) => (v != null && /^\d+$/.test(v) ? Number(v) : undefined);

// way를 창 안의 노드로만 잘라 조각으로 나누고, 실제로 쓰인 노드만 nodes에 담는다.
export function buildRoads(json, bbox) {
  const coords = new Map();
  for (const e of json.elements) if (e.type === 'node') coords.set(e.id, roundPt([e.lon, e.lat]));
  const roads = [];
  const used = new Set();
  const stats = { rawWays: 0, dropped: { outOfWindow: 0, missingNode: 0 }, split: 0, reversed: 0, byHighway: {} };

  for (const way of json.elements) {
    if (way.type !== 'way' || !way.tags?.highway) continue;
    stats.rawWays++;
    if (way.nodes.some((id) => !coords.has(id))) { stats.dropped.missingNode++; continue; }
    const { oneway, reverse } = parseOneway(way.tags);
    const ids = reverse ? way.nodes.slice().reverse() : way.nodes;
    if (reverse) stats.reversed++;

    const parts = [];
    let run = [];
    for (const id of ids) {
      if (inBbox(coords.get(id), bbox)) run.push(id);
      else { if (run.length >= 2) parts.push(run); run = []; }
    }
    if (run.length >= 2) parts.push(run);
    if (parts.length === 0) { stats.dropped.outOfWindow++; continue; }
    if (parts.length > 1) stats.split++;

    const t = way.tags;
    parts.forEach((nodes, k) => {
      const road = { id: parts.length > 1 ? `${way.id}-${k + 1}` : String(way.id), osmId: way.id, highway: t.highway, oneway, nodes };
      if (t.name) road.name = t.name;
      if (t.ref) road.ref = t.ref;
      const lanes = intOrUndef(t.lanes);
      if (lanes) road.lanes = lanes;
      const maxspeed = intOrUndef(t.maxspeed);
      if (maxspeed) road.maxspeed_kmh = maxspeed;
      if (t.bridge && t.bridge !== 'no') road.bridge = true;
      if (t.tunnel && t.tunnel !== 'no') road.tunnel = true;
      roads.push(road);
      for (const id of nodes) used.add(id);
    });
    stats.byHighway[t.highway] = (stats.byHighway[t.highway] ?? 0) + 1;
  }

  const nodes = {};
  for (const id of [...used].sort((a, b) => a - b)) nodes[id] = coords.get(id);
  stats.ways = roads.length;
  stats.nodes = used.size;
  return { roads, nodes, stats };
}

// Liang–Barsky. 경계에서 잘린 점은 그 경계 값으로 정확히 맞춘다.
function clipSegment(a, b, [w, s, e, n]) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy];
  const q = [a[0] - w, e - a[0], a[1] - s, n - a[1]];
  const edge = [[0, w], [0, e], [1, s], [1, n]];
  let t0 = 0, t1 = 1, e0 = -1, e1 = -1;
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return null; continue; }
    const t = q[i] / p[i];
    if (p[i] < 0) { if (t > t0) { t0 = t; e0 = i; } } else if (t < t1) { t1 = t; e1 = i; }
  }
  if (t0 > t1) return null;
  const at = (t, ei) => {
    const pt = [a[0] + t * dx, a[1] + t * dy];
    if (ei >= 0) pt[edge[ei][0]] = edge[ei][1];
    return pt;
  };
  return { start: t0 > 0 ? at(t0, e0) : a, end: t1 < 1 ? at(t1, e1) : b, entered: t0 > 0, exited: t1 < 1 };
}

export function clipLineToBbox(line, bbox) {
  const parts = [];
  let cur = null;
  for (let i = 0; i + 1 < line.length; i++) {
    const c = clipSegment(line[i], line[i + 1], bbox);
    if (!c) { cur = null; continue; }
    if (!cur || c.entered) { cur = [c.start]; parts.push(cur); }
    cur.push(c.end);
    if (c.exited) cur = null;
  }
  return parts.filter((p) => p.length >= 2 && !(p.length === 2 && samePt(p[0], p[1])));
}

// Sutherland–Hodgman. 닫힌 링을 돌려주고, 남는 것이 없으면 null.
export function clipRingToBbox(ring, [w, s, e, n]) {
  let pts = samePt(ring[0], ring.at(-1)) ? ring.slice(0, -1) : ring.slice();
  const edges = [
    [(p) => p[0] >= w, 0, w], [(p) => p[0] <= e, 0, e], [(p) => p[1] >= s, 1, s], [(p) => p[1] <= n, 1, n],
  ];
  for (const [inside, axis, v] of edges) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i], prev = pts[(i + pts.length - 1) % pts.length];
      const cross = () => {
        const t = (v - prev[axis]) / (cur[axis] - prev[axis]);
        const pt = [prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])];
        pt[axis] = v;
        return pt;
      };
      if (inside(cur)) { if (!inside(prev)) out.push(cross()); out.push(cur); } else if (inside(prev)) out.push(cross());
    }
    pts = out;
    if (pts.length < 3) return null;
  }
  return [...pts, pts[0]].map(roundPt);
}

function waterKind(tags) {
  if (tags.natural === 'coastline') return 'coast';
  if (tags.waterway) return 'river';
  if (tags.natural === 'water' && /^(river|canal|stream|oxbow|ditch|drain)$/.test(tags.water ?? '')) return 'river';
  return 'lake';
}

export function buildWater(json, bbox) {
  const features = [];
  const stats = { rawElements: 0, dropped: { outOfWindow: 0, openRing: 0 }, byKind: {} };
  const push = (el, kind, type, coordinates, k) => {
    const f = { id: `${el.type[0]}${el.id}${k ? `-${k}` : ''}`, osmId: el.id, kind, type, coordinates };
    if (el.tags?.name) f.name = el.tags.name;
    features.push(f);
  };

  for (const el of json.elements) {
    if (el.type !== 'way' && el.type !== 'relation') continue;
    stats.rawElements++;
    const kind = waterKind(el.tags ?? {});
    const before = features.length;

    if (el.type === 'way') {
      const line = el.geometry.map((g) => roundPt([g.lon, g.lat]));
      const closed = line.length >= 4 && samePt(line[0], line.at(-1));
      const isLine = kind === 'coast' || (el.tags.waterway && el.tags.waterway !== 'riverbank') || !closed;
      if (isLine) {
        clipLineToBbox(line, bbox).forEach((part, k, all) => push(el, kind, 'LineString', part.map(roundPt), all.length > 1 ? k + 1 : 0));
      } else {
        const ring = clipRingToBbox(line, bbox);
        if (ring) push(el, kind, 'Polygon', [ring], 0);
      }
    } else {
      const { outer, inner, open } = assembleRings(el.members ?? []);
      if (open.length) stats.dropped.openRing += open.length;
      const polys = [];
      for (const o of outer) {
        const ring = clipRingToBbox(o, bbox);
        if (!ring) continue;
        const holes = inner.filter((h) => pointInRing(h[0], o)).map((h) => clipRingToBbox(h, bbox)).filter(Boolean);
        polys.push([ring, ...holes]);
      }
      polys.forEach((p, k) => push(el, kind, 'Polygon', p, polys.length > 1 ? k + 1 : 0));
    }

    if (features.length === before) stats.dropped.outOfWindow++;
    else stats.byKind[kind] = (stats.byKind[kind] ?? 0) + (features.length - before);
  }
  stats.features = features.length;
  return { features, stats };
}

// ---- 파일 입출력 ----

async function writeJson(dir, name, data) {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), `${JSON.stringify(data)}\n`);
}

const readRaw = async (rel) => parseOverpass(await readFile(join(ROOT, rel), 'utf8'));

// manifest의 osm 기록은 하나뿐이고, 마지막으로 수집한 지역의 원본을 가리킨다.
// 다른 지역 원본으로 정제·빌드하면 창 밖 데이터가 빠진 채 조용히 결과가 나오므로 지역이 다르면 멈춘다.
export function checkOsmRegion(entry, region) {
  if (!entry?.region) throw new Error(`manifest의 osm 수집 기록에 지역이 없습니다. node scripts/collect-osm.mjs --region ${region.id}로 다시 수집하세요`);
  if (entry.region !== region.id) {
    throw new Error(`manifest의 osm 수집 기록은 ${entry.region} 지역 것입니다(지금 지역: ${region.id}). node scripts/collect-osm.mjs --region ${region.id}를 먼저 실행하세요`);
  }
}

export async function processOsm({ dir, region }) {
  const entry = await readManifestEntry('osm');
  if (!entry?.queries) throw new Error('manifest에 osm 수집 기록이 없습니다. 먼저 node scripts/collect-osm.mjs를 실행하세요.');
  checkOsmRegion(entry, region);
  const q = entry.queries;
  const window = JSON.parse(await readFile(join(dir, 'window.json'), 'utf8'));
  const meta = (count) => ({ source: 'osm', sourceName: 'OpenStreetMap (Overpass API), ODbL', osmBase: q.roads.osmBase, fetchedAt: entry.fetchedAt, generatedAt: nowKst(), count });

  const boundary = buildBoundary(await readRaw(q.boundary.file), region.aoi.include[0].name);
  const { roads, nodes, stats: roadStats } = buildRoads(await readRaw(q.roads.file), window.bbox);
  const waterRaw = mergeOverpass(await Promise.all(q.water.map((part) => readRaw(part.file))));
  const { features, stats: waterStats } = buildWater(waterRaw, window.bbox);

  await writeJson(dir, 'boundary.json', { meta: { ...meta(1), osmBase: q.boundary.osmBase }, ...boundary });
  await writeJson(dir, 'roads.json', { meta: meta(roads.length), roads });
  await writeJson(dir, 'nodes.json', { meta: meta(roadStats.nodes), nodes });
  await writeJson(dir, 'water.json', { meta: { ...meta(features.length), osmBase: waterRaw.osm3s.timestamp_osm_base }, features });

  entry.counts = {
    roads: { raw: roadStats.rawWays, inWindow: roads.length, split: roadStats.split, reversedOneway: roadStats.reversed, dropped: roadStats.dropped },
    nodes: roadStats.nodes,
    water: { raw: waterStats.rawElements, features: features.length, byKind: waterStats.byKind, dropped: waterStats.dropped },
  };
  entry.processedAt = nowKst();
  await writeManifestEntry(entry);

  const summary = [
    `경계: ${boundary.name} (relation ${boundary.osmId}), ${boundary.geometry.type}`,
    `도로: 원본 way ${roadStats.rawWays} → 창 안 ${roads.length}개 (나뉜 way ${roadStats.split}, oneway=-1 뒤집음 ${roadStats.reversed}, 창 밖 제외 ${roadStats.dropped.outOfWindow}, 노드 누락 제외 ${roadStats.dropped.missingNode})`,
    `도로 노드: ${roadStats.nodes}개`,
    `수계: 원본 ${waterStats.rawElements} → ${features.length}개 ${JSON.stringify(waterStats.byKind)} (창 밖 제외 ${waterStats.dropped.outOfWindow}, 닫히지 않은 링 ${waterStats.dropped.openRing})`,
  ];
  await appendProcessLog('OSM 정제', summary);
  return summary;
}
