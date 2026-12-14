import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';

import { ROOT, runMain } from './lib/common.mjs';
import { DATA_BLOCK_ORDER, BUILDING_CHUNK_BLOCKS, GROUND_COLOR_BLOCK, blockKind, feedSignal } from './verify.mjs';
import { encodeBuildings, encodeRoads, encodePoints, encodeRoof } from '../src/geo/codec.js';
import { buildCredits } from './lib/credits.mjs';
import { loadRegion, parseRegionArgs, processedDir, outputPath } from './lib/region.mjs';
import { osmRecordFor } from './process/osm.mjs';
import { chunkBuildings, chunkBlockId, DEFAULT_CHUNK_M } from './lib/building-chunks.mjs';
import { toLocal } from '../src/geo/project.js';
import { THEME, themeCss } from '../src/theme.js';

const IMPORT_RE = /^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?[ \t]*$/gm;
const EXPORT_DECL_RE = /^export\s+((?:async\s+)?function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm;
const EXPORT_LIST_RE = /^export\s*\{([^}]*)\};?[ \t]*$/gm;

function toDestructure(clause) {
  const c = clause.trim();
  const star = /^\*\s+as\s+([\w$]+)$/.exec(c);
  if (star) return { star: star[1] };
  const named = /^\{([\s\S]*)\}$/.exec(c);
  if (!named) throw new Error(`로컬 모듈의 이 import 형식은 지원하지 않습니다: import ${c}`);
  const parts = named[1].split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/\s+as\s+/, ': '));
  return { named: `{ ${parts.join(', ')} }` };
}

export async function bundleModules(entryPath) {
  const entry = resolve(entryPath);
  const base = dirname(entry);
  const order = [];
  const parsed = new Map();
  const bare = new Map();
  const visiting = new Set();

  async function visit(file) {
    if (parsed.has(file)) return;
    if (visiting.has(file)) throw new Error(`순환 import: ${relative(base, file)}`);
    visiting.add(file);
    const src = await readFile(file, 'utf8');
    const deps = [];
    let body = src.replace(IMPORT_RE, (stmt, clause, spec) => {
      if (spec.startsWith('.') || spec.startsWith('/')) {
        const dep = resolve(dirname(file), spec);
        deps.push(dep);
        const d = toDestructure(clause);
        const key = JSON.stringify(relative(base, dep));
        return d.star ? `const ${d.star} = __m[${key}];` : `const ${d.named} = __m[${key}];`;
      }
      bare.set(stmt.trim().replace(/;?$/, ';').replace(/"/g, "'"), true);
      return '';
    });
    for (const dep of deps) await visit(dep);

    const exported = [];
    if (file !== entry) {
      body = body.replace(EXPORT_DECL_RE, (_, kind, name) => { exported.push(name); return `${kind} ${name}`; });
      body = body.replace(EXPORT_LIST_RE, (_, list) => {
        for (const item of list.split(',').map((s) => s.trim()).filter(Boolean)) {
          const [local, as] = item.split(/\s+as\s+/);
          exported.push(as ? `${as}: ${local}` : local);
        }
        return '';
      });
      if (/^export\s/m.test(body)) throw new Error(`${relative(base, file)}: 지원하지 않는 export 형식이 있습니다`);
    }
    parsed.set(file, { body: body.trim(), exported });
    order.push(file);
    visiting.delete(file);
  }

  await visit(entry);
  const out = [...bare.keys(), 'const __m = {};'];
  for (const file of order) {
    const { body, exported } = parsed.get(file);
    const name = relative(base, file);
    if (file === entry) out.push(`// ---- ${name}`, body);
    else out.push(`{ // ---- ${name}`, body, `__m[${JSON.stringify(name)}] = { ${exported.join(', ')} };`, '}');
  }
  return `${out.join('\n')}\n`;
}

export function markBrokenText(json) {
  let count = 0;
  const text = json.replace(/\uFFFD+/g, () => { count++; return '(글자 깨짐)'; });
  return { text, count };
}

export function jsonScript(id, data) {
  return `<script type="application/json" id="${id}">${markBrokenText(JSON.stringify(data)).text.replace(/</g, '\\u003c')}</script>`;
}

const PROCESSED_FILES = {
  window: 'window.json', boundary: 'boundary.json', water: 'water.json', roads: 'roads.json', nodes: 'nodes.json',
  hydrants: 'hydrants.json', schoolzones: 'schoolzones.json', stations: 'stations.json', buildings: 'buildings.json',
};

const ROOF_COLORS_FILE = 'roof-colors.json';
const GROUND_COLORS_FILE = 'ground-colors.json';
const GROUND_COLOR_CRS = 'EPSG:5186';

const M_PER_DEG_LAT = 111320;
function expandBbox([w, s, e, n], buffer_m) {
  const dLat = buffer_m / M_PER_DEG_LAT;
  const dLon = buffer_m / (M_PER_DEG_LAT * Math.cos((((s + n) / 2) * Math.PI) / 180));
  return [w - dLon, s - dLat, e + dLon, n + dLat];
}
const inBox = ([lon, lat], [w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n;

const withoutExcludedGeometry = ({ exclude, ...boundary }) => boundary;

export const ROOF_COLOR_VARIANT = 'roof-color';
export const PUBLISHED_VARIANTS = ['codec-json'];
export const EXPERIMENT_VARIANTS = [ROOF_COLOR_VARIANT];
export const VARIANTS = [...PUBLISHED_VARIANTS, ...EXPERIMENT_VARIANTS];

export const variantOutputPath = (region, variant) => join(ROOT, 'dist', 'variants', region.output.replace(/\.html$/, `-${variant}.html`));

const usesCodec = (variant) => variant !== 'codec-json';
const usesRoofColor = (variant) => variant === ROOF_COLOR_VARIANT;

function buildingChunkPayload(buildings, origin, variant, roofById) {
  if (!usesCodec(variant)) return { format: 'json', origin: [origin.lon, origin.lat], buildings };
  const payload = encodeBuildings(buildings, origin);
  if (!roofById) return payload;
  return { ...payload, roof: encodeRoof(buildings.map((b) => roofById.get(b.id) ?? null)) };
}

function roofColorLookup(roofColors, buildings, region) {
  if (!roofColors) throw new Error(`지붕 색 데이터 ${ROOF_COLORS_FILE}이 없습니다 (node scripts/process.mjs --region ${region?.id ?? '<지역>'} roofcolors 먼저 실행)`);
  const roofById = new Map(roofColors.colors.map((c) => [c.id, c.rgb]));
  const ids = new Set(buildings.map((b) => b.id));
  const matched = [...roofById.keys()].filter((id) => ids.has(id)).length;
  const step = `지붕 색 ${matched}동 (건물 ${buildings.length}동 중), 건물 데이터에 없는 id ${roofById.size - matched}건`;
  return { roofById, step };
}

function roofColorExperiment(region) {
  const view = region?.experiments?.roofColor?.view;
  if (!view) throw new Error(`regions/${region?.id ?? '<지역>'}.json에 experiments.roofColor.view(처음 시점)가 없습니다`);
  return { roofColor: { view }, groundColor: { block: GROUND_COLOR_BLOCK } };
}

function groundColorPayload(groundColors, region) {
  if (!groundColors) throw new Error(`바닥 색 데이터 ${GROUND_COLORS_FILE}이 없습니다 (node scripts/process.mjs --region ${region?.id ?? '<지역>'} groundcolors 먼저 실행)`);
  const { crs, cell_m, origin, width, height, classes, noData } = groundColors.meta;
  if (crs !== GROUND_COLOR_CRS) throw new Error(`바닥 색 격자의 좌표계가 ${GROUND_COLOR_CRS}가 아닙니다: ${crs}`);
  const block = { meta: { crs, cell_m, origin, width, height, classes, noData }, data: groundColors.data };
  return { block, step: `바닥 색 ${width} × ${height}칸 (${cell_m} m)` };
}

function roadsPayload(meta, roads, nodes, origin, variant) {
  if (usesCodec(variant)) return { meta, ...encodeRoads(roads, nodes, origin) };
  const used = {};
  for (const r of roads) for (const id of r.nodes) used[id] = nodes[id];
  return { meta, format: 'json', roads, nodes: used };
}

function facilityPayload(block, key, items, origin, variant) {
  return { ...block, [key]: usesCodec(variant) ? encodePoints(items, origin) : items };
}

function buildingBlocks(buildings, meta, { origin, focus, chunk_m, variant, roofById }) {
  const chunks = chunkBuildings(buildings, { origin, size_m: chunk_m, focus: focus ? toLocal(focus, origin) : [0, 0] });
  const index = { meta, chunk_m, chunks: chunks.map((c, i) => ({ id: chunkBlockId(i), col: c.col, row: c.row, count: c.buildings.length })) };
  return { index, chunks: chunks.map((c, i) => [chunkBlockId(i), buildingChunkPayload(c.buildings, origin, variant, roofById)]) };
}

export function prepareData(d, { minArea_m2 = 0, buffer_m = null, region, chunk_m = DEFAULT_CHUNK_M, variant = null } = {}) {
  if (variant !== null && !VARIANTS.includes(variant)) throw new Error(`알 수 없는 빌드 변형: ${variant} (가능: ${VARIANTS.join(', ')})`);
  const steps = [usesCodec(variant) ? '1. 인코딩 압축' : '1. JSON 그대로 (codec-json 변형)'];
  let win = d.window;
  const { origin } = win;
  if (!origin) throw new Error('window.json에 투영 원점(origin)이 없습니다 (regions/<지역>.json의 origin)');
  let { buildings } = d.buildings;
  let { hydrants } = d.hydrants;
  let { zones } = d.schoolzones;
  let { stations } = d.stations;
  let { roads } = d.roads;
  const bMeta = { ...d.buildings.meta };

  if (minArea_m2 > 0) {
    const before = buildings.length;
    buildings = buildings.filter((b) => b.area_m2 >= minArea_m2);
    bMeta.droppedSmall = before - buildings.length;
    bMeta.minArea_m2 = minArea_m2;
    steps.push(`2. ${minArea_m2} m² 미만 건물 제외 (${bMeta.droppedSmall}건)`);
  }
  if (buffer_m != null) {
    const bbox = expandBbox(win.aoiBbox, buffer_m).map((v) => Math.round(v * 1e6) / 1e6);
    win = { ...win, bbox, buffer_m };
    const before = { buildings: buildings.length, roads: roads.length, hydrants: hydrants.length };
    buildings = buildings.filter((b) => b.ring.every((p) => inBox(p, bbox)));
    hydrants = hydrants.filter((h) => inBox(h.coord, bbox));
    zones = zones.filter((z) => inBox(z.coord, bbox));
    stations = stations.filter((s) => inBox(s.coord, bbox));
    roads = roads.filter((r) => r.nodes.every((id) => inBox(d.nodes.nodes[id], bbox)));
    steps.push(`3. 데이터 창 축소: ${region?.title ?? '경계'} + ${buffer_m} m (건물 ${before.buildings}→${buildings.length}, 도로 ${before.roads}→${roads.length}, 소방용수 ${before.hydrants}→${hydrants.length})`);
  }
  bMeta.count = buildings.length;
  let roofById = null;
  let groundColor = null;
  if (usesRoofColor(variant)) {
    win = { ...win, experiments: roofColorExperiment(region) };
    const roof = roofColorLookup(d.roofColors, buildings, region);
    roofById = roof.roofById;
    groundColor = groundColorPayload(d.groundColors, region);
    steps.push(`4. ${roof.step}`, `5. ${groundColor.step}`);
  }
  const building = buildingBlocks(buildings, bMeta, { origin, focus: win.focus?.center, chunk_m, variant, roofById });

  const byId = {
    'data-window': win,
    'data-credits': d.manifest ? buildCredits(d.manifest, region, { ortho: usesRoofColor(variant) }) : undefined,
    'data-boundary': withoutExcludedGeometry(d.boundary),
    'data-water': d.water,
    'data-roads': roadsPayload({ ...d.roads.meta, count: roads.length }, roads, d.nodes.nodes, origin, variant),
    'data-hydrants': facilityPayload(d.hydrants, 'hydrants', hydrants, origin, variant),
    'data-schoolzones': facilityPayload(d.schoolzones, 'zones', zones, origin, variant),
    'data-stations': facilityPayload(d.stations, 'stations', stations, origin, variant),
    'data-buildings-index': building.index,
    [GROUND_COLOR_BLOCK]: groundColor?.block,
  };
  const blocks = DATA_BLOCK_ORDER.flatMap((id) => {
    if (id === BUILDING_CHUNK_BLOCKS) return building.chunks;
    return byId[id] === undefined ? [] : [[id, byId[id]]];
  });
  return { blocks, report: { steps } };
}

const LOADER_DIR = join(ROOT, 'src', 'loader');

export function bootScript(expect) {
  const feed = readFileSync(join(LOADER_DIR, 'feed.js'), 'utf8').replace(/^export function /gm, 'function ');
  if (/^export\s/m.test(feed)) throw new Error('src/loader/feed.js: 부트스트랩에 넣을 수 없는 export가 있습니다');
  const boot = readFileSync(join(LOADER_DIR, 'bootstrap.js'), 'utf8');
  return `${feed}\n${boot}\n__boot.init(${JSON.stringify(expect)});\n`;
}

export const buildMeta = (commit, region, opts) => ({
  ...commit, region: region.id, output: region.output, variant: opts.variant ?? null, chunk_m: opts.chunk_m ?? DEFAULT_CHUNK_M,
});

function sourceCommit() {
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
  return { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain').length > 0 };
}

const escapeAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function sourceBlock(id, source) {
  if (/<\/script/i.test(source)) throw new Error(`${id} 소스에 </script가 있어 블록이 일찍 닫힙니다`);
  return `<script type="text/plain" id="${id}">\n${source}</script>`;
}

export function assembleHtml(template, { boot, app, worker = null, blocks, build = null, themeCss = '' }) {
  for (const marker of ['<!-- @BOOT -->', '<!-- @APP -->', '<!-- @DATA -->']) {
    if (!template.includes(marker)) throw new Error(`템플릿에 ${marker} 자리표시자가 없습니다`);
  }
  if (/<\/style/i.test(themeCss)) throw new Error('테마 CSS에 </style이 있어 스타일 요소를 닫습니다');
  const themeStyle = themeCss ? `<style id="theme">${themeCss}</style>\n` : '';
  const workerScript = worker === null ? '' : `${sourceBlock('worker-src', worker)}\n`;
  const appScript = `${workerScript}${sourceBlock('app-src', app)}\n<script>__boot.start()</script>`;
  const data = blocks.map(([id, html]) => `${html}${feedSignal(id)}`).join('\n');
  return template
    .replace('<!-- @BOOT -->', () => `${build ? `<meta name="build" content="${escapeAttr(JSON.stringify(build))}">\n` : ''}${themeStyle}<script>${boot}</script>`)
    .replace('<!-- @APP -->', () => appScript)
    .replace('<!-- @DATA -->', () => data);
}

const fmtBytes = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(2)} MiB` : `${(b / 1024).toFixed(1)} KiB`);

export function layerByteLines(sizes) {
  const rows = Object.entries(sizes).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((s, [, v]) => s + v, 0);
  const pct = (v) => `${((v / total) * 100).toFixed(1)}%`;
  return [
    '레이어별 바이트',
    ...rows.map(([k, v]) => `  ${k.padEnd(18)} ${fmtBytes(v).padStart(11)} ${pct(v).padStart(6)}`),
    `  ${'합계'.padEnd(16)} ${fmtBytes(total).padStart(11)}`,
  ];
}

export function parseBuildArgs(args) {
  const { region, rest } = parseRegionArgs(args);
  const opts = { region };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--min-area') opts.minArea_m2 = Number(rest[++i]);
    else if (rest[i] === '--buffer') opts.buffer_m = Number(rest[++i]);
    else if (rest[i] === '--chunk') opts.chunk_m = Number(rest[++i]);
    else if (rest[i] === '--variant') opts.variant = rest[++i];
    else if (rest[i] === '--out') opts.out = rest[++i];
    else throw new Error(`알 수 없는 옵션: ${rest[i]} (가능: --region <지역>, --min-area <m²>, --buffer <m>, --chunk <m>, --variant ${VARIANTS.join('|')}, --out <파일>)`);
  }
  return opts;
}

async function build(args) {
  const opts = parseBuildArgs(args);
  const region = await loadRegion(opts.region);
  const dir = processedDir(region);
  const template = await readFile(join(ROOT, 'src', 'index.html'), 'utf8');
  const app = await bundleModules(join(ROOT, 'src', 'app.js'));
  const worker = await bundleModules(join(ROOT, 'src', 'workers', 'prepare-worker.js'));
  const processed = {};
  for (const [key, name] of Object.entries(PROCESSED_FILES)) {
    const path = join(dir, name);
    if (!existsSync(path)) throw new Error(`정제 데이터가 없습니다: ${relative(ROOT, path)} (node scripts/process.mjs --region ${region.id} 먼저 실행)`);
    processed[key] = JSON.parse(await readFile(path, 'utf8'));
  }
  processed.manifest = JSON.parse(await readFile(join(ROOT, 'maps', 'manifest.json'), 'utf8'));
  const roofColorsPath = join(dir, ROOF_COLORS_FILE);
  if (usesRoofColor(opts.variant) && existsSync(roofColorsPath)) processed.roofColors = JSON.parse(await readFile(roofColorsPath, 'utf8'));
  const groundColorsPath = join(dir, GROUND_COLORS_FILE);
  if (usesRoofColor(opts.variant) && existsSync(groundColorsPath)) processed.groundColors = JSON.parse(await readFile(groundColorsPath, 'utf8'));
  osmRecordFor(processed.manifest.sources.find((src) => src.id === 'osm'), region);
  const { blocks, report } = prepareData(processed, { ...opts, region });
  const scripts = blocks.map(([id, value]) => jsonScript(id, value));
  const broken = blocks.map(([id, value]) => [id, markBrokenText(JSON.stringify(value)).count]).filter(([, n]) => n > 0);
  const expect = Object.fromEntries(blocks.map(([id], i) => [id, Buffer.byteLength(scripts[i])]));
  const boot = bootScript(expect);
  const build = buildMeta(sourceCommit(), region, opts);
  const html = assembleHtml(template, { boot, app, worker, blocks: blocks.map(([id], i) => [id, scripts[i]]), build, themeCss: themeCss(THEME) });
  const outPath = opts.out ? resolve(ROOT, opts.out) : opts.variant ? variantOutputPath(region, opts.variant) : outputPath(region);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, html);

  const sizes = {};
  blocks.forEach(([id], i) => { sizes[blockKind(id)] = (sizes[blockKind(id)] ?? 0) + Buffer.byteLength(scripts[i]); });
  sizes['app-js'] = Buffer.byteLength(app);
  sizes['worker-js'] = Buffer.byteLength(worker);
  sizes.bootstrap = Buffer.byteLength(boot);
  sizes['html-shell'] = Buffer.byteLength(html) - Object.values(sizes).reduce((a, b) => a + b, 0);
  console.log(`✓ ${relative(ROOT, outPath)} (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MiB) · 소스 ${build.commit.slice(0, 7)}${build.dirty ? ' + 커밋 안 한 변경' : ''}`);
  console.log(`축소 단계: ${report.steps.join(' → ')}`);
  console.log(`건물 조각: ${opts.chunk_m ?? DEFAULT_CHUNK_M} m 격자, ${blocks.filter(([id]) => blockKind(id) === BUILDING_CHUNK_BLOCKS).length}개 블록`);
  if (broken.length) console.log(`원본에서 깨진 글자 «(글자 깨짐)» 표시: ${broken.map(([id, n]) => `${id} ${n}곳`).join(', ')}`);
  for (const line of layerByteLines(sizes)) console.log(line);
}

if (import.meta.main) runMain(build);
