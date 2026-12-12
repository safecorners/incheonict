import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { bboxOf, bufferBbox, pointInRing } from '../../src/geo/polygon.js';
import { regionArea } from '../lib/region.mjs';
import { ROOT, readManifestEntry, writeRegionRecord, regionView, appendProcessLog, nowKst, summarizeBody } from '../lib/common.mjs';

export const VEHICLE_HIGHWAY = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road)(_link)?$/;

const round7 = (v) => Math.round(v * 1e7) / 1e7;
const roundPt = ([lon, lat]) => [round7(lon), round7(lat)];
const samePt = (a, b) => a[0] === b[0] && a[1] === b[1];
const inBbox = ([lon, lat], [w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n;
const insideTestOf = (area) => (Array.isArray(area) ? (pt) => inBbox(pt, area) : area);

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
        cur.reverse();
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

export function assembleRings(members) {
  const ways = members.filter((m) => m.type === 'way' && Array.isArray(m.geometry) && m.geometry.length >= 2);
  const lines = (role) => ways.filter((m) => (role === 'inner' ? m.role === 'inner' : m.role !== 'inner'))
    .map((m) => m.geometry.map((g) => roundPt([g.lon, g.lat])));
  const o = stitch(lines('outer'));
  const i = stitch(lines('inner'));
  return { outer: o.rings, inner: i.rings, open: [...o.open, ...i.open] };
}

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

const polygonsOf = (geometry) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates);
const boundaryIdentity = ({ name, nameEn, osmId, adminLevel }) => ({ name, nameEn, osmId, adminLevel });

export function buildAoiBoundary(json, aoi, title) {
  if (aoi.include.length === 1 && aoi.exclude.length === 0) return buildBoundary(json, aoi.include[0].name);
  const included = aoi.include.map((d) => buildBoundary(json, d.name));
  return {
    name: title,
    districts: included.map(boundaryIdentity),
    geometry: { type: 'MultiPolygon', coordinates: included.flatMap((b) => polygonsOf(b.geometry)) },
    exclude: aoi.exclude.map((d) => buildBoundary(json, d.name)).map((b) => ({ ...boundaryIdentity(b), geometry: b.geometry })),
  };
}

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
  const implied = tags.highway === 'motorway' || tags.junction === 'roundabout' || tags.junction === 'circular';
  return { oneway: implied, reverse: false };
}

const intOrUndef = (v) => (v != null && /^\d+$/.test(v) ? Number(v) : undefined);

export function buildRoads(json, area) {
  const inside = insideTestOf(area);
  const coords = new Map();
  for (const e of json.elements) if (e.type === 'node') coords.set(e.id, roundPt([e.lon, e.lat]));
  const roads = [];
  const used = new Set();
  const stats = { rawWays: 0, dropped: { outOfWindow: 0, missingNode: 0, outsideNodes: 0 }, split: 0, reversed: 0, byHighway: {} };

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
      if (inside(coords.get(id))) run.push(id);
      else { stats.dropped.outsideNodes++; if (run.length >= 2) parts.push(run); run = []; }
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

function insideRuns(points, inside) {
  const runs = [];
  let run = [];
  for (const p of points) {
    if (inside(p)) run.push(p);
    else { runs.push(run); run = []; }
  }
  runs.push(run);
  return runs;
}

export function clipLineToArea(line, inside) {
  return insideRuns(line, inside).filter((run) => run.length >= 2);
}

export function clipRingToArea(ring, inside) {
  const open = samePt(ring[0], ring.at(-1)) ? ring.slice(0, -1) : ring;
  const kept = open.filter(inside);
  if (kept.length < 3) return null;
  return [...kept, kept[0]];
}

function waterKind(tags) {
  if (tags.natural === 'coastline') return 'coast';
  if (tags.waterway) return 'river';
  if (tags.natural === 'water' && /^(river|canal|stream|oxbow|ditch|drain)$/.test(tags.water ?? '')) return 'river';
  return 'lake';
}

function waterClipper(area, stats) {
  if (Array.isArray(area)) return { line: (l) => clipLineToBbox(l, area), ring: (r) => clipRingToBbox(r, area) };
  return {
    line: (l) => clipLineToArea(l, area),
    ring: (r) => {
      const clipped = clipRingToArea(r, area);
      if (clipped && clipped.length < r.length) stats.trimmedPolygons++;
      return clipped;
    },
  };
}

export function buildWater(json, area) {
  const features = [];
  const stats = { rawElements: 0, dropped: { outOfWindow: 0, openRing: 0 }, trimmedPolygons: 0, byKind: {} };
  const clip = waterClipper(area, stats);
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
        clip.line(line).forEach((part, k, all) => push(el, kind, 'LineString', part.map(roundPt), all.length > 1 ? k + 1 : 0));
      } else {
        const ring = clip.ring(line);
        if (ring) push(el, kind, 'Polygon', [ring], 0);
      }
    } else {
      const { outer, inner, open } = assembleRings(el.members ?? []);
      if (open.length) stats.dropped.openRing += open.length;
      const polys = [];
      for (const o of outer) {
        const ring = clip.ring(o);
        if (!ring) continue;
        const holes = inner.filter((h) => pointInRing(h[0], o)).map((h) => clip.ring(h)).filter(Boolean);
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

async function writeJson(dir, name, data) {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), `${JSON.stringify(data)}\n`);
}

const readRaw = async (rel) => parseOverpass(await readFile(join(ROOT, rel), 'utf8'));

export function osmRecordFor(entry, region) {
  if (!entry?.regions?.[region.id]?.queries) {
    throw new Error(`manifest에 ${region.id} 지역의 osm 수집 기록이 없습니다. node scripts/collect-osm.mjs --region ${region.id}를 먼저 실행하세요`);
  }
  return regionView(entry, region.id);
}

function describeBoundary(b) {
  if (!b.districts) return `경계: ${b.name} (relation ${b.osmId}), ${b.geometry.type}`;
  const list = (ds) => ds.map((d) => `${d.name} ${d.osmId}`).join(', ');
  return `경계: ${b.name} = 구 ${b.districts.length}개 (relation ${list(b.districts)}), 폴리곤 ${b.geometry.coordinates.length}개. 제외: ${list(b.exclude) || '없음'}`;
}

const ROAD_WATER_OUTPUTS = ['roads.json', 'nodes.json', 'water.json'];

export async function removeRoadWaterOutputs(dir) {
  const present = ROAD_WATER_OUTPUTS.filter((name) => existsSync(join(dir, name)));
  for (const name of present) await rm(join(dir, name));
  return present;
}

export async function processOsm({ dir, region }) {
  const manifestEntry = await readManifestEntry('osm');
  const entry = osmRecordFor(manifestEntry, region);
  const q = entry.queries;
  const meta = (count, osmBase) => ({ source: 'osm', sourceName: 'OpenStreetMap (Overpass API), ODbL', osmBase, fetchedAt: entry.fetchedAt, generatedAt: nowKst(), count });

  const boundary = buildAoiBoundary(await readRaw(q.boundary.file), region.aoi, region.title);
  await writeJson(dir, 'boundary.json', { meta: meta(1, q.boundary.osmBase), ...boundary });
  if (!q.roads) {
    const removed = await removeRoadWaterOutputs(dir);
    const removedNote = removed.length ? `, 이전 경계로 자른 ${removed.join(', ')} 삭제` : '';
    const summary = [describeBoundary(boundary), `도로·수계: 아직 수집하지 않음 (collect-osm --only boundary)${removedNote}`];
    await appendProcessLog('OSM 경계 정제', summary);
    return summary;
  }

  const area = await regionArea(region);
  const roadParts = [q.roads].flat();
  const roadsRaw = roadParts.length === 1 ? await readRaw(roadParts[0].file) : mergeOverpass(await Promise.all(roadParts.map((part) => readRaw(part.file))));
  const { roads, nodes, stats: roadStats } = buildRoads(roadsRaw, area);
  const waterRaw = mergeOverpass(await Promise.all(q.water.map((part) => readRaw(part.file))));
  const { features, stats: waterStats } = buildWater(waterRaw, area);

  const roadsOsmBase = roadsRaw.osm3s.timestamp_osm_base;
  await writeJson(dir, 'roads.json', { meta: meta(roads.length, roadsOsmBase), roads });
  await writeJson(dir, 'nodes.json', { meta: meta(roadStats.nodes, roadsOsmBase), nodes });
  await writeJson(dir, 'water.json', { meta: meta(features.length, waterRaw.osm3s.timestamp_osm_base), features });

  await writeRegionRecord('osm', region.id, (fresh) => ({
    ...fresh,
    counts: {
      roads: { raw: roadStats.rawWays, inWindow: roads.length, split: roadStats.split, reversedOneway: roadStats.reversed, dropped: roadStats.dropped },
      nodes: roadStats.nodes,
      water: { raw: waterStats.rawElements, features: features.length, byKind: waterStats.byKind, dropped: waterStats.dropped, trimmedPolygons: waterStats.trimmedPolygons },
    },
    processedAt: nowKst(),
  }));

  const summary = [
    describeBoundary(boundary),
    `도로: 원본 way ${roadStats.rawWays} → 창 안 ${roads.length}개 (나뉜 way ${roadStats.split}, oneway=-1 뒤집음 ${roadStats.reversed}, 창 밖 제외 ${roadStats.dropped.outOfWindow}, 노드 누락 제외 ${roadStats.dropped.missingNode}, 창 밖이라 뺀 노드 참조 ${roadStats.dropped.outsideNodes})`,
    `도로 노드: ${roadStats.nodes}개`,
    `수계: 원본 ${waterStats.rawElements} → ${features.length}개 ${JSON.stringify(waterStats.byKind)} (창 밖 제외 ${waterStats.dropped.outOfWindow}, 닫히지 않은 링 ${waterStats.dropped.openRing}, 창 밖 꼭짓점을 뺀 면 ${waterStats.trimmedPolygons})`,
  ];
  await appendProcessLog('OSM 정제', summary);
  return summary;
}
