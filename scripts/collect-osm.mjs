// OSM Overpass 수집: 지역 경계 → 데이터 창 → 창 안의 도로·수계. 지역 값은 regions/<지역>.json에서 온다.
// 원본은 maps/raw/osm/에 쿼리 해시를 붙여 보관하고, 같은 쿼리는 다시 보내지 않는다.
//   node scripts/collect-osm.mjs [--region namdong]            # 직접 연결
//   node scripts/collect-osm.mjs [--region namdong] --via-vpn  # VPN으로 받았음을 기록
import { createHash } from 'node:crypto';
import { writeFile, mkdir } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { ROOT, runMain, fetchWithRetry, cachedFetch, writeManifestEntry, readManifestEntry, appendProcessLog, nowKst } from './lib/common.mjs';
import { parseOverpass, buildBoundary, computeWindow, VEHICLE_HIGHWAY } from './process/osm.mjs';
import { loadRegion, parseRegionArgs, processedDir } from './lib/region.mjs';
import { toLocal, fromLocal } from '../src/geo/project.js';

// overpass-api.de(주 서버)는 2026-12-12 이 IP를 영구 차단했다고 응답해 목록에서 뺀다.
// 2026-12-12 점검: mail.ru 정상, private.coffee·kumi는 같은 백엔드가 깨져 200 HTML 오류를 돌려줌.
export const MIRRORS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const RAW_DIR = join(ROOT, 'maps', 'raw', 'osm');

const bboxFilter = ([w, s, e, n]) => `(${s},${w},${n},${e})`;

// 지역 경계 relation 쿼리. 남동구 쿼리는 V1과 글자까지 같아 원본 캐시(쿼리 해시)를 그대로 쓴다.
export function boundaryQuery({ aoi }) {
  if (aoi.include.length !== 1) throw new Error('경계 쿼리는 아직 포함 경계 하나만 지원합니다 (인천 내륙은 Task 5)');
  const [inc] = aoi.include;
  return `[out:json][timeout:180];
area["boundary"="administrative"]["admin_level"="${aoi.within.adminLevel}"]["name"="${aoi.within.name}"]->.inc;
rel(area.inc)["boundary"="administrative"]["admin_level"="${inc.adminLevel}"]["name"="${inc.name}"];
out geom;`;
}

const QUERIES = {
  roads: (bbox) => `[out:json][timeout:600][maxsize:1073741824];
way["highway"~"${VEHICLE_HIGHWAY.source}"]${bboxFilter(bbox)};
out body;
>;
out skel qt;`,
  // 수계는 조각 3개로 나눈다. mail.ru 미러가 무거운 합집합 쿼리에 간헐적으로 504를 내기 때문이다(2026-12-12).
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

async function runQuery(name, query) {
  const hash = createHash('sha1').update(query).digest('hex').slice(0, 10);
  const file = join(RAW_DIR, `${name}-${hash}.json`);
  await mkdir(RAW_DIR, { recursive: true });
  await writeFile(join(RAW_DIR, `${name}-${hash}.overpassql`), `${query}\n`);
  let server = null;
  let tries = [];
  const { body, cached } = await cachedFetch(file, async () => {
    console.log(`… ${name}: Overpass 요청 (미러 ${MIRRORS.length}곳 순환)`);
    const r = await fetchWithRetry(MIRRORS, {
      init: {
        method: 'POST',
        body: new URLSearchParams({ data: query }),
        headers: { 'User-Agent': 'namdong-fire-map/0.1 (open data benchmark; node)' },
      },
      timeout_ms: 660_000,
      backoff_ms: 5000,
      parse: async (res) => { const text = await res.text(); parseOverpass(text); return text; },
    });
    server = r.url;
    tries = r.tries;
    return r.body;
  });
  const json = parseOverpass(body);
  console.log(`✓ ${name}: ${json.elements.length}개 요소${cached ? ' (캐시)' : ` ← ${new URL(server).host}`}`);
  return { json, record: { file: relative(ROOT, file), hash, cached, server, osmBase: json.osm3s?.timestamp_osm_base, elements: json.elements.length, tries } };
}

// 첫 화면 집중구역: 지역 설정 focus.center 중심 focus.size_m 크기의 bbox
export function focusBbox({ focus, origin }) {
  const [cx, cz] = toLocal(focus.center, origin);
  const [hw, hh] = [focus.size_m[0] / 2, focus.size_m[1] / 2];
  const [w, n] = fromLocal([cx - hw, cz - hh], origin);
  const [e, s] = fromLocal([cx + hw, cz + hh], origin);
  return [w, s, e, n].map((v) => Math.round(v * 1e6) / 1e6);
}

async function main(args) {
  const { region: id, rest } = parseRegionArgs(args);
  const region = await loadRegion(id);
  const dir = processedDir(region);
  const viaVpn = rest.includes('--via-vpn');
  const network = viaVpn ? 'VPN' : '직접 연결 (VPN 없음)';
  const fetchedAt = nowKst();
  const previous = await readManifestEntry('osm');

  const results = {};
  try {
    const boundary = await runQuery('boundary', boundaryQuery(region));
    results.boundary = boundary.record;
    const b = buildBoundary(boundary.json, region.aoi.include[0].name);
    const window = { ...computeWindow(b.geometry, region.buffer_m), origin: region.origin, focus: { ...region.focus, bbox: focusBbox(region) }, generatedAt: nowKst() };
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'window.json'), `${JSON.stringify(window, null, 2)}\n`);
    console.log(`✓ 데이터 창: [${window.bbox.join(', ')}] (AOI + ${region.buffer_m} m)`);

    results.roads = (await runQuery('roads', QUERIES.roads(window.bbox))).record;
    for (const [name, query] of Object.entries(QUERIES.water(window.bbox))) {
      results[name] = (await runQuery(name, query)).record;
    }
  } catch (e) {
    if (e.attempts) {
      const done = Object.keys(results);
      throw new Error(`${e.message}\n받아 둔 조각: ${done.join(', ') || '없음'} (다시 실행하면 캐시에서 건너뜀)\nOverpass 미러가 모두 실패했습니다. VPN을 켠 뒤 다시 실행하세요: node scripts/collect-osm.mjs --via-vpn`);
    }
    throw e;
  }

  // 캐시에서 읽은 조각은 처음 받을 때의 서버·네트워크 기록을 이어받는다.
  const prevQuery = (r) => Object.values(previous?.queries ?? {}).flat().find((p) => p.file === r.file);
  const describe = (r) => {
    const prev = r.cached ? prevQuery(r) : undefined;
    return {
      file: r.file, hash: r.hash, osmBase: r.osmBase, elements: r.elements,
      server: r.server ?? prev?.server ?? null,
      network: r.cached ? (prev?.network ?? null) : network,
      fetchedAt: r.cached ? (prev?.fetchedAt ?? null) : fetchedAt,
    };
  };
  const all = Object.values(results);
  const entry = {
    id: 'osm',
    region: region.id, // 원본 쿼리(경계·창)는 지역마다 다르다. 정제·빌드가 이 값을 확인한다
    source: 'OpenStreetMap (Overpass API), ODbL',
    endpoint: [...new Set(all.map((r) => describe(r).server).filter(Boolean))].join(', '),
    mirrors: MIRRORS,
    method: 'overpass',
    network: [...new Set(all.map((r) => describe(r).network).filter(Boolean))].join(', '),
    fetchedAt,
    rawFiles: all.map((r) => r.file),
    queries: {
      boundary: describe(results.boundary),
      roads: describe(results.roads),
      water: Object.keys(results).filter((k) => k.startsWith('water-')).map((k) => ({ part: k, ...describe(results[k]) })),
    },
  };
  await writeManifestEntry(entry);

  const lines = [`네트워크: ${network}`];
  for (const [k, r] of Object.entries(results)) {
    if (r.cached) { lines.push(`${k}: 캐시 사용 (${r.file})`); continue; }
    const failed = r.tries.filter((t) => t.error).map((t) => `${new URL(t.url).host} #${t.attempt} ${t.error}`);
    lines.push(`${k}: ${new URL(r.server).host}에서 받음, 요소 ${r.elements}개, OSM 기준 ${r.osmBase}, 시도 ${r.tries.length}회${failed.length ? ` (실패: ${failed.join('; ')})` : ''}`);
  }
  if (Object.values(results).some((r) => !r.cached)) await appendProcessLog('OSM 수집', lines);
}

if (import.meta.main) runMain(main);
