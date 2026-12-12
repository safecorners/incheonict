// 단일 HTML 빌드: src/index.html 템플릿에 앱 JS(로컬 모듈을 하나로 묶음)와 데이터를 인라인으로 넣는다.
//   node scripts/build.mjs  →  dist/namdong-map.html
// 이 단계에서는 데이터를 압축하지 않은 JSON으로 넣는다.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import { ROOT, runMain } from './lib/common.mjs';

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

// JSON을 <script type="application/json">에 넣는다. '<'를 \u003c로 바꿔 </script>로 블록이 닫히지 않게 한다.
export function jsonScript(id, data) {
  return `<script type="application/json" id="${id}">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

// 빌드에 넣는 정제 데이터: [블록 id, 파일]
const DATA_FILES = [
  ['data-window', 'window.json'],
  ['data-boundary', 'boundary.json'],
  ['data-water', 'water.json'],
  ['data-roads', 'roads.json'],
  ['data-nodes', 'nodes.json'],
  ['data-hydrants', 'hydrants.json'],
  ['data-schoolzones', 'schoolzones.json'],
  ['data-stations', 'stations.json'],
];

async function build() {
  const template = await readFile(join(ROOT, 'src', 'index.html'), 'utf8');
  const app = await bundleModules(join(ROOT, 'src', 'app.js'));
  const blocks = [];
  for (const [id, name] of DATA_FILES) {
    const path = join(ROOT, 'maps', 'processed', name);
    if (!existsSync(path)) throw new Error(`정제 데이터가 없습니다: maps/processed/${name} (node scripts/process.mjs 먼저 실행)`);
    blocks.push(jsonScript(id, JSON.parse(await readFile(path, 'utf8'))));
  }
  for (const marker of ['<!-- @DATA -->', '<!-- @APP -->']) {
    if (!template.includes(marker)) throw new Error(`템플릿에 ${marker} 자리표시자가 없습니다`);
  }
  const html = template
    .replace('<!-- @DATA -->', () => blocks.join('\n'))
    .replace('<!-- @APP -->', () => `<script type="module">\n${app}</script>`);
  const outPath = join(ROOT, 'dist', 'namdong-map.html');
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, html);
  console.log(`✓ ${relative(ROOT, outPath)} (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MiB)`);
}

if (import.meta.main) runMain(build);
