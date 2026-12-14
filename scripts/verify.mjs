import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, secretForms } from './lib/common.mjs';
import { loadRegion, parseRegionArgs, outputPath } from './lib/region.mjs';

export const ALLOWED_HOSTS = ['cdn.jsdelivr.net'];
export const BUILDING_CHUNK_BLOCKS = 'data-buildings-*';
export const GROUND_COLOR_BLOCK = 'data-ground-colors';
export const DATA_BLOCK_ORDER = [
  'data-window', 'data-credits', 'data-boundary', 'data-water', 'data-roads',
  'data-hydrants', 'data-schoolzones', 'data-stations', 'data-buildings-index', BUILDING_CHUNK_BLOCKS, GROUND_COLOR_BLOCK,
];
export const blockKind = (id) => (/^data-buildings-\d+$/.test(id) ? BUILDING_CHUNK_BLOCKS : id);
export const feedSignal = (id) => `<script>__feed.push(${JSON.stringify(id)})</script>`;

function blockProblems(html) {
  const problems = [];
  const seen = [];
  for (const m of html.matchAll(/<script\b[^>]*\bid="(data-[^"]+)"[^>]*>[\s\S]*?<\/script>/g)) {
    const id = m[1];
    seen.push(id);
    if (!DATA_BLOCK_ORDER.includes(blockKind(id))) problems.push(`알 수 없는 데이터 블록: ${id}`);
    if (!html.startsWith(feedSignal(id), m.index + m[0].length)) problems.push(`데이터 블록 바로 뒤에 도착 신호가 없습니다: ${id}`);
  }
  const app = /<script\b[^>]*\bid="app-src"[^>]*>[\s\S]*?<\/script>\s*<script>__boot\.start\(\)<\/script>/.exec(html);
  const firstData = html.search(/<script\b[^>]*\bid="data-[^"]+"/);
  if (!app || (firstData >= 0 && app.index > firstData)) problems.push('앱 소스(#app-src)와 시작 신호(__boot.start())가 첫 데이터 블록보다 앞에 있어야 합니다');
  const ranks = seen.map((id) => DATA_BLOCK_ORDER.indexOf(blockKind(id))).filter((r) => r >= 0);
  if (ranks.some((r, i) => i > 0 && r < ranks[i - 1])) problems.push(`데이터 블록 순서가 ${DATA_BLOCK_ORDER.join(' → ')}가 아닙니다: ${seen.join(' → ')}`);
  return problems;
}

function requestedUrls(html) {
  const urls = [];
  const add = (url) => {
    const m = /^(?:https?:)?\/\/([^/"'\s)?#]+)([^"'\s)]*)/i.exec(url.trim());
    if (m) urls.push({ host: m[1].toLowerCase(), path: m[2] || '/' });
  };
  for (const m of html.matchAll(/<(?:script|img|iframe|source|video|audio|embed|track|input)\b[^>]*?\bsrc\s*=\s*["']?([^"'\s>]+)/gi)) add(m[1]);
  for (const m of html.matchAll(/<link\b[^>]*?\bhref\s*=\s*["']?([^"'\s>]+)/gi)) add(m[1]);
  for (const m of html.matchAll(/<object\b[^>]*?\bdata\s*=\s*["']?([^"'\s>]+)/gi)) add(m[1]);
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']importmap["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const map = JSON.parse(m[1]);
    for (const v of Object.values(map.imports ?? {})) add(v);
    for (const scope of Object.values(map.scopes ?? {})) for (const v of Object.values(scope)) add(v);
  }
  for (const m of html.matchAll(/url\(\s*["']?((?:https?:)?\/\/[^"')\s]+)/gi)) add(m[1]);
  for (const m of html.matchAll(/@import\s+["']((?:https?:)?\/\/[^"']+)/gi)) add(m[1]);
  for (const m of html.matchAll(/\b(?:from|import)\s*\(?\s*["']((?:https?:)?\/\/[^"']+)/g)) add(m[1]);
  return urls;
}

function preloadProblems(html) {
  const map = /<script\b[^>]*type\s*=\s*["']importmap["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  const want = map && /three@[^/]+/.exec(JSON.parse(map[1]).imports?.three ?? '')?.[0];
  const problems = [];
  for (const m of html.matchAll(/<link\b[^>]*\brel\s*=\s*["']?modulepreload["']?[^>]*>/gi)) {
    const got = /three@[^/"'\s>]+/.exec(m[0])?.[0];
    if (got && got !== want) problems.push(`modulepreload의 ${got}가 importmap의 ${want ?? '(three 없음)'}와 다릅니다`);
  }
  return problems;
}

function blockingStylesheetProblems(html) {
  const problems = [];
  for (const m of html.matchAll(/<link\b[^>]*\brel\s*=\s*["']?stylesheet["']?[^>]*>/gi)) {
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(m[0])?.[1] ?? '';
    if (!/^(?:https?:)?\/\//i.test(href)) continue;
    const deferred = /\bmedia\s*=\s*["']?print\b/i.test(m[0]) && /\bonload\s*=/i.test(m[0]);
    if (!deferred) problems.push(`외부 스타일시트가 첫 그림과 스크립트를 막습니다: ${href}`);
  }
  return problems;
}

export function verifyHtml(html, { env = process.env } = {}) {
  const problems = [];
  const total = Buffer.byteLength(html);

  const urls = requestedUrls(html);
  const hosts = [...new Set(urls.map((u) => u.host))].sort();
  const foreign = hosts.filter((h) => !ALLOWED_HOSTS.includes(h));
  if (foreign.length) problems.push(`허용되지 않은 외부 호스트: ${foreign.join(', ')}`);
  const offPath = urls.filter((u) => u.host === 'cdn.jsdelivr.net' && !u.path.startsWith('/npm/'));
  if (offPath.length) problems.push(`jsdelivr는 /npm/ 경로만 쓸 수 있습니다: ${[...new Set(offPath.map((u) => u.path))].join(', ')}`);

  problems.push(...preloadProblems(html));
  problems.push(...blockingStylesheetProblems(html));

  if (/\bfetch\(\s*["'`](?:https?:)?\/\//.test(html)) problems.push('외부 URL로 가는 fetch( 호출이 있습니다');
  const broken = (html.match(/\uFFFD/g) ?? []).length;
  if (broken) problems.push(`깨진 글자(U+FFFD)가 ${broken}개 있습니다. 아티팩트 게시가 거부됩니다`);

  for (const { name, forms } of secretForms(env)) {
    if (forms.some((f) => html.includes(f))) problems.push(`인증키 문자열 발견: ${name}`);
  }
  problems.push(...blockProblems(html));

  const sizes = { total, gzip: gzipSync(html).length };
  for (const m of html.matchAll(/<script\b[^>]*\bid="(data-[^"]+)"[^>]*>([\s\S]*?)<\/script>/g)) {
    const kind = blockKind(m[1]);
    sizes[kind] = (sizes[kind] ?? 0) + Buffer.byteLength(m[2]);
  }
  sizes['app-js'] = Buffer.byteLength(/<script\b[^>]*\bid="app-src"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '');
  return { problems, hosts, sizes };
}

export async function repoFileProblems(env = process.env) {
  const problems = [];
  for (const rel of ['maps/manifest.json', 'docs/process-log.md']) {
    const path = join(ROOT, rel);
    if (!existsSync(path)) continue;
    const text = await readFile(path, 'utf8');
    for (const { name, forms } of secretForms(env)) if (forms.some((f) => text.includes(f))) problems.push(`${rel}에 인증키 문자열 발견: ${name}`);
  }
  return problems;
}

const fmt = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(2)} MiB` : `${(b / 1024).toFixed(1)} KiB`);

export async function verifyTarget(args) {
  const { region, rest } = parseRegionArgs(args);
  const given = rest.find((a) => !a.startsWith('--'));
  const file = given ?? outputPath(await loadRegion(region));
  return { file, repoFiles: !rest.includes('--no-repo-files') };
}

async function main(args) {
  const { file, repoFiles } = await verifyTarget(args);
  if (!existsSync(file)) throw new Error(`${file}이 없습니다. 먼저 node scripts/build.mjs를 실행하세요 (사용법: node scripts/verify.mjs [html 파일 | --region <지역>] [--no-repo-files])`);
  const html = await readFile(file, 'utf8');
  const { problems, hosts, sizes } = verifyHtml(html);

  if (repoFiles) problems.push(...await repoFileProblems());

  console.log(`파일: ${file}`);
  console.log(`크기: ${fmt(sizes.total)} (gzip ${fmt(sizes.gzip)})`);
  console.log(`외부 호스트: ${hosts.join(', ') || '없음'}`);
  console.log('레이어별 바이트:');
  const rows = Object.entries(sizes).filter(([k]) => k !== 'total' && k !== 'gzip').sort((a, b) => b[1] - a[1]);
  for (const [k, v] of rows) console.log(`  ${k.padEnd(18)} ${fmt(v).padStart(11)}`);
  if (problems.length) {
    for (const p of problems) console.error(`✖ ${p}`);
    process.exitCode = 1;
  } else console.log('✓ 검증 통과');
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((e) => { console.error(`✖ ${e.message}`); process.exitCode = 1; });
}
