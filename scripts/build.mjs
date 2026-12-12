// 단일 HTML 빌드: src/index.html 템플릿에 앱 JS(로컬 모듈을 하나로 묶음)와 데이터를 인라인으로 넣는다.
//   node scripts/build.mjs [--region namdong]  →  dist/<지역 설정 output> (남동구: dist/namdong-map.html)
// 건물과 도로·노드는 압축 형식(src/geo/codec.js)으로, 나머지는 정제 JSON 그대로 넣는다. 레이어별 예산 표를 출력한다.
//   node scripts/build.mjs [--min-area 20] [--buffer 500]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';

import { ROOT, runMain } from './lib/common.mjs';
import { MAX_BYTES, DATA_BLOCK_ORDER, feedSignal } from './verify.mjs';
import { encodeBuildings, encodeRoads } from '../src/geo/codec.js';
import { buildCredits } from './lib/credits.mjs';
import { loadRegion, parseRegionArgs, processedDir, outputPath } from './lib/region.mjs';
import { checkOsmRegion } from './process/osm.mjs';

const IMPORT_RE = /^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?[ \t]*$/gm;
const EXPORT_DECL_RE = /^export\s+(?:async\s+)?(function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm;
const EXPORT_LIST_RE = /^export\s*\{([^}]*)\};?[ \t]*$/gm;

// `{ a, b as c }` → `{ a, b: c }`, `* as X`는 모듈 객체 전체
function toDestructure(clause) {
  const c = clause.trim();
  const star = /^\*\s+as\s+([\w$]+)$/.exec(c);
  if (star) return { star: star[1] };
  const named = /^\{([\s\S]*)\}$/.exec(c);
  if (!named) throw new Error(`로컬 모듈의 이 import 형식은 지원하지 않습니다: import ${c}`);
  const parts = named[1].split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/\s+as\s+/, ': '));
  return { named: `{ ${parts.join(', ')} }` };
}

// ES 모듈 그래프를 모듈 하나로 묶는다. 로컬 모듈은 블록 스코프로 감싸 최상위 이름 충돌을 막고,
// bare import(three, three/addons/…)는 맨 위로 올려 중복을 없앤다. 순환 import는 지원하지 않는다.
export async function bundleModules(entryPath) {
  const entry = resolve(entryPath);
  const base = dirname(entry);
  const order = [];
  const parsed = new Map();
  const bare = new Map(); // 문장 → true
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

// 원본 응답에서 이미 깨져 온 글자(U+FFFD)를 «(글자 깨짐)»으로 바꾼다. 원래 글자는 알 수 없으므로 지어내지 않고,
// 카드에서 깨졌다는 사실이 보이게 한다. 아티팩트 게시는 U+FFFD가 든 HTML을 받지 않는다. 정제 데이터는 원본대로 둔다.
export function markBrokenText(json) {
  let count = 0;
  const text = json.replace(/\uFFFD+/g, () => { count++; return '(글자 깨짐)'; });
  return { text, count };
}

// JSON을 <script type="application/json">에 넣는다. '<'를 \u003c로 바꿔 </script>로 블록이 닫히지 않게 한다.
export function jsonScript(id, data) {
  return `<script type="application/json" id="${id}">${markBrokenText(JSON.stringify(data)).text.replace(/</g, '\\u003c')}</script>`;
}

// 빌드에 읽어 들이는 정제 데이터: 이름 → 파일
const PROCESSED_FILES = {
  window: 'window.json', boundary: 'boundary.json', water: 'water.json', roads: 'roads.json', nodes: 'nodes.json',
  hydrants: 'hydrants.json', schoolzones: 'schoolzones.json', stations: 'stations.json', buildings: 'buildings.json',
};

const M_PER_DEG_LAT = 111320;
function expandBbox([w, s, e, n], buffer_m) {
  const dLat = buffer_m / M_PER_DEG_LAT;
  const dLon = buffer_m / (M_PER_DEG_LAT * Math.cos((((s + n) / 2) * Math.PI) / 180));
  return [w - dLon, s - dLat, e + dLon, n + dLat];
}
const inBox = ([lon, lat], [w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n;

// 정제 데이터 → [블록 id, 넣을 값] 목록. 건물과 도로·노드는 압축 형식(src/geo/codec.js)으로 바꾼다.
// 용량이 넘칠 때의 축소(SPEC 순서): minArea_m2(소형 부속 건물 제외), buffer_m(데이터 창을 남동구 + buffer로 축소).
export function prepareData(d, { minArea_m2 = 0, buffer_m = null } = {}) {
  const steps = ['1. 인코딩 압축'];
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
    steps.push(`3. 데이터 창 축소: 남동구 + ${buffer_m} m (건물 ${before.buildings}→${buildings.length}, 도로 ${before.roads}→${roads.length}, 소방용수 ${before.hydrants}→${hydrants.length})`);
  }
  bMeta.count = buildings.length;

  const byId = {
    'data-window': win,
    'data-credits': d.manifest ? buildCredits(d.manifest) : undefined,
    'data-boundary': d.boundary,
    'data-water': d.water,
    'data-roads': { meta: { ...d.roads.meta, count: roads.length }, ...encodeRoads(roads, d.nodes.nodes, origin) },
    'data-hydrants': { ...d.hydrants, hydrants },
    'data-schoolzones': { ...d.schoolzones, zones },
    'data-stations': { ...d.stations, stations },
    'data-buildings': { meta: bMeta, ...encodeBuildings(buildings, origin) },
  };
  // 스트리밍 HTML: 가벼운 블록부터 문서 앞쪽에 놓는다(verify.mjs DATA_BLOCK_ORDER).
  const blocks = DATA_BLOCK_ORDER.filter((id) => byId[id] !== undefined).map((id) => [id, byId[id]]);
  return { blocks, report: { steps } };
}

const LOADER_DIR = join(ROOT, 'src', 'loader');

// classic 부트스트랩: feed.js(export를 뗌) + bootstrap.js + __boot.init(블록 바이트 표)
export function bootScript(expect) {
  const feed = readFileSync(join(LOADER_DIR, 'feed.js'), 'utf8').replace(/^export function /m, 'function ');
  if (/^export\s/m.test(feed)) throw new Error('src/loader/feed.js: 부트스트랩에 넣을 수 없는 export가 있습니다');
  const boot = readFileSync(join(LOADER_DIR, 'bootstrap.js'), 'utf8');
  return `${feed}\n${boot}\n__boot.init(${JSON.stringify(expect)});\n`;
}

// 템플릿에 부트스트랩(<head>), 앱 소스(실행되지 않는 블록 + 시작 신호), 데이터 블록(블록마다 도착 신호)을 넣는다.
// blocks: [[id, jsonScript 결과]] — 순서 그대로 놓는다.
// 이 빌드에 쓴 소스 커밋. 커밋하지 않은 변경이 있으면 dirty. 공개 버전에서 소스를 찾아가고 측정 줄에 남기기 위함이다.
function sourceCommit() {
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
  return { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain').length > 0 };
}

const escapeAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function assembleHtml(template, { boot, app, blocks, build = null }) {
  for (const marker of ['<!-- @BOOT -->', '<!-- @APP -->', '<!-- @DATA -->']) {
    if (!template.includes(marker)) throw new Error(`템플릿에 ${marker} 자리표시자가 없습니다`);
  }
  const appScript = `<script type="text/plain" id="app-src">\n${app}</script>\n<script>__boot.start()</script>`;
  const data = blocks.map(([id, html]) => `${html}${feedSignal(id)}`).join('\n');
  return template
    .replace('<!-- @BOOT -->', () => `${build ? `<meta name="build" content="${escapeAttr(JSON.stringify(build))}">\n` : ''}<script>${boot}</script>`)
    .replace('<!-- @APP -->', () => appScript)
    .replace('<!-- @DATA -->', () => data);
}

const fmtBytes = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(2)} MiB` : `${(b / 1024).toFixed(1)} KiB`);

// 레이어별 바이트 예산 표 (큰 순서, 한도 대비 %)
export function budgetLines(sizes, max) {
  const rows = Object.entries(sizes).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((s, [, v]) => s + v, 0);
  const pct = (v) => `${((v / max) * 100).toFixed(1)}%`;
  return [
    `용량 예산 (한도 ${fmtBytes(max)})`,
    ...rows.map(([k, v]) => `  ${k.padEnd(18)} ${fmtBytes(v).padStart(11)} ${pct(v).padStart(6)}`),
    `  ${'합계'.padEnd(16)} ${fmtBytes(total).padStart(11)} ${pct(total).padStart(6)} ${total < max ? `여유 ${fmtBytes(max - total)}` : `초과 ${fmtBytes(total - max)}`}`,
  ];
}

export function parseBuildArgs(args) {
  const { region, rest } = parseRegionArgs(args);
  const opts = { region };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--min-area') opts.minArea_m2 = Number(rest[++i]);
    else if (rest[i] === '--buffer') opts.buffer_m = Number(rest[++i]);
    else throw new Error(`알 수 없는 옵션: ${rest[i]} (가능: --region <지역>, --min-area <m²>, --buffer <m>)`);
  }
  return opts;
}

async function build(args) {
  const opts = parseBuildArgs(args);
  const region = await loadRegion(opts.region);
  const dir = processedDir(region);
  const template = await readFile(join(ROOT, 'src', 'index.html'), 'utf8');
  const app = await bundleModules(join(ROOT, 'src', 'app.js'));
  const processed = {};
  for (const [key, name] of Object.entries(PROCESSED_FILES)) {
    const path = join(dir, name);
    if (!existsSync(path)) throw new Error(`정제 데이터가 없습니다: ${relative(ROOT, path)} (node scripts/process.mjs --region ${region.id} 먼저 실행)`);
    processed[key] = JSON.parse(await readFile(path, 'utf8'));
  }
  processed.manifest = JSON.parse(await readFile(join(ROOT, 'maps', 'manifest.json'), 'utf8'));
  // 출처 패널의 OSM 기준일이 다른 지역 수집 기록에서 오지 않게 한다.
  checkOsmRegion(processed.manifest.sources.find((src) => src.id === 'osm'), region);
  const { blocks, report } = prepareData(processed, opts);
  const scripts = blocks.map(([id, value]) => jsonScript(id, value));
  const broken = blocks.map(([id, value]) => [id, markBrokenText(JSON.stringify(value)).count]).filter(([, n]) => n > 0);
  const expect = Object.fromEntries(blocks.map(([id], i) => [id, Buffer.byteLength(scripts[i])]));
  const boot = bootScript(expect);
  const build = { ...sourceCommit(), region: region.id };
  const html = assembleHtml(template, { boot, app, blocks: blocks.map(([id], i) => [id, scripts[i]]), build });
  const outPath = outputPath(region);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, html);

  const sizes = Object.fromEntries(blocks.map(([id], i) => [id, Buffer.byteLength(scripts[i])]));
  sizes['app-js'] = Buffer.byteLength(app);
  sizes.bootstrap = Buffer.byteLength(boot);
  sizes['html-shell'] = Buffer.byteLength(html) - Object.values(sizes).reduce((a, b) => a + b, 0);
  console.log(`✓ ${relative(ROOT, outPath)} (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MiB) · 소스 ${build.commit.slice(0, 7)}${build.dirty ? ' + 커밋 안 한 변경' : ''}`);
  console.log(`축소 단계: ${report.steps.join(' → ')}`);
  if (broken.length) console.log(`원본에서 깨진 글자 «(글자 깨짐)» 표시: ${broken.map(([id, n]) => `${id} ${n}곳`).join(', ')}`);
  for (const line of budgetLines(sizes, MAX_BYTES)) console.log(line);
}

if (import.meta.main) runMain(build);
