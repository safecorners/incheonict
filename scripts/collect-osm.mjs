import { createHash } from 'node:crypto';
import { writeFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';

import { ROOT, runMain, fetchWithRetry, cachedFetch, writeManifestEntry, readManifestEntry, appendProcessLog, nowKst, writeAtomic } from './lib/common.mjs';
import { parseOverpass, buildAoiBoundary, computeWindow, VEHICLE_HIGHWAY } from './process/osm.mjs';
import { loadRegion, parseRegionArgs, processedDir } from './lib/region.mjs';
import { toLocal, fromLocal } from '../src/geo/project.js';

export const MIRRORS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const MAIN_INSTANCE = 'https://overpass-api.de/api/interpreter';

export const mirrorsFor = ({ viaVpn }) => (viaVpn ? [MAIN_INSTANCE, ...MIRRORS] : MIRRORS);

const RAW_DIR = join(ROOT, 'maps', 'raw', 'osm');
const OVERPASS_RETRY = { attempts: 6, backoff_ms: 15_000 };

const bboxFilter = ([w, s, e, n]) => `(${s},${w},${n},${e})`;

export function boundaryQuery({ aoi }) {
  const relationLine = (d) => `rel(area.inc)["boundary"="administrative"]["admin_level"="${d.adminLevel}"]["name"="${d.name}"];`;
  const boundaries = [...aoi.include, ...aoi.exclude];
  const select = boundaries.length === 1 ? relationLine(boundaries[0]) : `(\n${boundaries.map((d) => `  ${relationLine(d)}`).join('\n')}\n);`;
  return `[out:json][timeout:180];
area["boundary"="administrative"]["admin_level"="${aoi.within.adminLevel}"]["name"="${aoi.within.name}"]->.inc;
${select}
out geom;`;
}

const QUERIES = {
  roads: (bbox) => `[out:json][timeout:600][maxsize:1073741824];
way["highway"~"${VEHICLE_HIGHWAY.source}"]${bboxFilter(bbox)};
out body;
>;
out skel qt;`,
  water: (bbox) => ({
    'water-lines': `[out:json][timeout:300];
(
  way["natural"="coastline"]${bboxFilter(bbox)};
  way["waterway"~"^(river|stream|canal)$"]${bboxFilter(bbox)};
);
out geom;`,
    'water-areas': `[out:json][timeout:300];
(
  way["natural"="water"]${bboxFilter(bbox)};
  relation["natural"="water"]${bboxFilter(bbox)};
);
out geom;`,
    'water-landuse': `[out:json][timeout:300];
(
  way["waterway"="riverbank"]${bboxFilter(bbox)};
  relation["waterway"="riverbank"]${bboxFilter(bbox)};
  way["landuse"~"^(reservoir|basin)$"]${bboxFilter(bbox)};
  relation["landuse"~"^(reservoir|basin)$"]${bboxFilter(bbox)};
);
out geom;`,
  }),
};

export const sourcePathOf = (rawFile) => rawFile.replace(/\.json$/, '.source.json');

export const retryAdvice = (regionId) => `Overpass 서버가 모두 실패했습니다. VPN을 켠 뒤 다시 실행하세요: node scripts/collect-osm.mjs --region ${regionId} --via-vpn`;

export async function readSavedSource(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return undefined;
  }
}

export function describePart(r, prev, current) {
  const known = r.cached ? (prev?.server ? prev : (r.saved ?? prev)) : { server: r.server, ...current };
  return {
    file: r.file, hash: r.hash, osmBase: r.osmBase, elements: r.elements,
    server: r.server ?? known?.server ?? null,
    network: known?.network ?? null,
    fetchedAt: known?.fetchedAt ?? null,
  };
}

async function runQuery(name, query, { mirrors, network }) {
  const hash = createHash('sha1').update(query).digest('hex').slice(0, 10);
  const file = join(RAW_DIR, `${name}-${hash}.json`);
  await mkdir(RAW_DIR, { recursive: true });
  await writeFile(join(RAW_DIR, `${name}-${hash}.overpassql`), `${query}\n`);
  let server = null;
  let tries = [];
  const { body, cached } = await cachedFetch(file, async () => {
    console.log(`… ${name}: Overpass 요청 (서버 ${mirrors.length}곳 순환)`);
    const r = await fetchWithRetry(mirrors, {
      init: {
        method: 'POST',
        body: new URLSearchParams({ data: query }),
        headers: { 'User-Agent': 'namdong-fire-map/0.1 (open data benchmark; node)' },
      },
      timeout_ms: 660_000,
      ...OVERPASS_RETRY,
      parse: async (res) => { const text = await res.text(); parseOverpass(text); return text; },
    });
    server = r.url;
    tries = r.tries;
    return r.body;
  });
  const sourcePath = sourcePathOf(file);
  if (!cached) await writeAtomic(sourcePath, `${JSON.stringify({ server, network, fetchedAt: nowKst() }, null, 2)}\n`);
  const saved = cached ? await readSavedSource(sourcePath) : undefined;
  const json = parseOverpass(body);
  console.log(`✓ ${name}: ${json.elements.length}개 요소${cached ? ' (캐시)' : ` ← ${new URL(server).host}`}`);
  return { json, record: { file: relative(ROOT, file), hash, cached, server, saved, osmBase: json.osm3s?.timestamp_osm_base, elements: json.elements.length, tries } };
}

export function focusBbox({ focus, origin }) {
  const [cx, cz] = toLocal(focus.center, origin);
  const [hw, hh] = [focus.size_m[0] / 2, focus.size_m[1] / 2];
  const [w, n] = fromLocal([cx - hw, cz - hh], origin);
  const [e, s] = fromLocal([cx + hw, cz + hh], origin);
  return [w, s, e, n].map((v) => Math.round(v * 1e6) / 1e6);
}

const round6 = (v) => Math.round(v * 1e6) / 1e6;

export function queryTiles([w, s, e, n], tiling) {
  if (!tiling) return [{ name: '', bbox: [w, s, e, n] }];
  const { rows, cols } = tiling;
  const lonAt = (c) => (c === cols ? e : round6(w + ((e - w) * c) / cols));
  const latAt = (r) => (r === rows ? s : round6(n - ((n - s) * r) / rows));
  const tiles = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) tiles.push({ name: `r${r + 1}c${c + 1}`, bbox: [c === 0 ? w : lonAt(c), latAt(r + 1), lonAt(c + 1), r === 0 ? n : latAt(r)] });
  }
  return tiles;
}

const tiledName = (base, tile) => (tile.name ? `${base}-${tile.name}` : base);

const SPLIT = { rows: 2, cols: 2 };
const subTileName = (parent, sub) => (parent.name ? `${parent.name}-${sub.name}` : sub.name);

export async function fetchWithSplit(tile, fetchTile, { maxDepth = 2, splitFirst = () => false } = {}) {
  const fetchSplit = async () => {
    const parts = [];
    for (const sub of queryTiles(tile.bbox, SPLIT)) {
      parts.push(...await fetchWithSplit({ name: subTileName(tile, sub), bbox: sub.bbox }, fetchTile, { maxDepth: maxDepth - 1, splitFirst }));
    }
    return parts;
  };
  if (maxDepth > 0 && splitFirst(tile)) {
    console.log(`… ${tile.name || '창'}: 전에 쪼개 받은 조각이 있어 바로 쪼갭니다`);
    return fetchSplit();
  }
  try {
    return [{ tile, result: await fetchTile(tile) }];
  } catch (e) {
    if (!e.attempts || maxDepth === 0) throw e;
    console.log(`… ${tile.name || '창'}: 미러가 모두 실패해 2×2로 쪼개 다시 받습니다`);
    return fetchSplit();
  }
}

export const hasSplitCache = (rawNames, name) => rawNames.some((f) => f.startsWith(`${name}-r`));

export function parseCollectArgs(args) {
  const opts = { onlyBoundary: false, viaVpn: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--via-vpn') opts.viaVpn = true;
    else if (a === '--only' && args[i + 1] === 'boundary') { opts.onlyBoundary = true; i++; }
    else if (a === '--only') throw new Error(`--only는 boundary만 받습니다 (받은 값: ${args[i + 1]})`);
    else throw new Error(`알 수 없는 인자: ${a}`);
  }
  return opts;
}

export function keepCollectedParts(previousRecord, record) {
  const previousQueries = previousRecord?.queries;
  if (!previousQueries?.roads || previousQueries.boundary?.file !== record.queries.boundary.file) return record;
  return {
    ...previousRecord,
    ...record,
    rawFiles: [...new Set([...record.rawFiles, ...previousRecord.rawFiles])],
    queries: { ...record.queries, roads: previousQueries.roads, water: previousQueries.water },
  };
}

export function recordFetchedAt(results, previousRecord, now) {
  const allCached = results.every((r) => r.cached);
  return allCached && previousRecord?.fetchedAt ? previousRecord.fetchedAt : now;
}

async function main(args) {
  const { region: id, rest } = parseRegionArgs(args);
  const region = await loadRegion(id);
  const dir = processedDir(region);
  const { viaVpn, onlyBoundary } = parseCollectArgs(rest);
  const network = viaVpn ? 'VPN' : '직접 연결 (VPN 없음)';
  const mirrors = mirrorsFor({ viaVpn });
  const fetchedAt = nowKst();
  const previous = await readManifestEntry('osm');

  const results = {};
  try {
    const boundary = await runQuery('boundary', boundaryQuery(region), { mirrors, network });
    results.boundary = boundary.record;
    const b = buildAoiBoundary(boundary.json, region.aoi, region.title);
    const window = { ...computeWindow(b.geometry, region.buffer_m), origin: region.origin, focus: { ...region.focus, bbox: focusBbox(region) }, generatedAt: nowKst() };
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'window.json'), `${JSON.stringify(window, null, 2)}\n`);
    console.log(`✓ 데이터 창: [${window.bbox.join(', ')}] (AOI + ${region.buffer_m} m)`);

    if (!onlyBoundary) {
      for (const tile of queryTiles(window.bbox, region.osmTiles)) {
        const kinds = [['roads', (bbox) => QUERIES.roads(bbox)], ...Object.keys(QUERIES.water(tile.bbox)).map((part) => [part, (bbox) => QUERIES.water(bbox)[part]])];
        for (const [base, queryFor] of kinds) {
          const rawNames = existsSync(RAW_DIR) ? await readdir(RAW_DIR) : [];
          const splitFirst = (t) => hasSplitCache(rawNames, tiledName(base, t));
          const parts = await fetchWithSplit(tile, async (t) => (await runQuery(tiledName(base, t), queryFor(t.bbox), { mirrors, network })).record, { maxDepth: region.osmTiles ? 2 : 0, splitFirst });
          for (const { tile: t, result } of parts) results[tiledName(base, t)] = result;
        }
      }
    }
  } catch (e) {
    if (e.attempts) {
      const done = Object.keys(results);
      throw new Error(`${e.message}\n받아 둔 조각: ${done.join(', ') || '없음'} (다시 실행하면 캐시에서 건너뜀)\n${retryAdvice(region.id)}`);
    }
    throw e;
  }

  const previousRecord = previous?.regions?.[region.id];
  const prevQuery = (r) => Object.values(previousRecord?.queries ?? {}).flat().find((p) => p.file === r.file);
  const describe = (r) => describePart(r, r.cached ? prevQuery(r) : undefined, { network, fetchedAt });
  const all = Object.values(results);
  const record = {
    endpoint: [...new Set(all.map((r) => describe(r).server).filter(Boolean))].join(', '),
    network: [...new Set(all.map((r) => describe(r).network).filter(Boolean))].join(', '),
    fetchedAt: recordFetchedAt(all, previousRecord, fetchedAt),
    rawFiles: all.map((r) => r.file),
    queries: {
      boundary: describe(results.boundary),
      ...(onlyBoundary ? {} : {
        roads: region.osmTiles
          ? Object.keys(results).filter((k) => k.startsWith('roads-')).map((k) => ({ tile: k.slice('roads-'.length), ...describe(results[k]) }))
          : describe(results.roads),
        water: Object.keys(results).filter((k) => k.startsWith('water-')).map((k) => ({ part: k, ...describe(results[k]) })),
      }),
    },
  };
  await writeManifestEntry({
    id: 'osm',
    source: 'OpenStreetMap (Overpass API), ODbL',
    mirrors,
    method: 'overpass',
    regions: { ...previous?.regions, [region.id]: onlyBoundary ? keepCollectedParts(previousRecord, record) : record },
  });

  const lines = [`네트워크: ${network}`];
  for (const [k, r] of Object.entries(results)) {
    if (r.cached) { lines.push(`${k}: 캐시 사용 (${r.file})`); continue; }
    const failed = r.tries.filter((t) => t.error).map((t) => `${new URL(t.url).host} #${t.attempt} ${t.error}`);
    lines.push(`${k}: ${new URL(r.server).host}에서 받음, 요소 ${r.elements}개, OSM 기준 ${r.osmBase}, 시도 ${r.tries.length}회${failed.length ? ` (실패: ${failed.join('; ')})` : ''}`);
  }
  if (Object.values(results).some((r) => !r.cached)) await appendProcessLog('OSM 수집', lines);
}

if (import.meta.main) runMain(main);
