// 결과물 검증: 크기, 외부 호스트, 인증키 문자열, 외부 fetch(, 깨진 글자(U+FFFD), 레이어별 바이트.
//   node scripts/verify.mjs dist/namdong-map.html [--no-repo-files]
// --no-repo-files를 주지 않으면 maps/manifest.json과 docs/process-log.md에서도 키 문자열을 찾는다.
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, secretForms } from './lib/common.mjs';

export const MAX_BYTES = 16 * 1024 * 1024;
export const ALLOWED_HOSTS = ['cdn.jsdelivr.net'];

// 페이지가 실제로 요청하는 URL의 호스트만 모은다. <a href>는 사용자가 누를 때의 이동이라 요청이 아니다.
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

export function verifyHtml(html, { env = process.env, maxBytes = MAX_BYTES } = {}) {
  const problems = [];
  const total = Buffer.byteLength(html);
  if (total >= maxBytes) problems.push(`크기 ${total} B가 한도 ${maxBytes} B 이상입니다`);

  const urls = requestedUrls(html);
  const hosts = [...new Set(urls.map((u) => u.host))].sort();
  const foreign = hosts.filter((h) => !ALLOWED_HOSTS.includes(h));
  if (foreign.length) problems.push(`허용되지 않은 외부 호스트: ${foreign.join(', ')}`);
  // 아티팩트 CSP는 jsdelivr 가운데 /npm/ 경로만 스크립트·스타일·폰트로 허용한다.
  const offPath = urls.filter((u) => u.host === 'cdn.jsdelivr.net' && !u.path.startsWith('/npm/'));
  if (offPath.length) problems.push(`jsdelivr는 /npm/ 경로만 쓸 수 있습니다: ${[...new Set(offPath.map((u) => u.path))].join(', ')}`);

  if (/\bfetch\(\s*["'`](?:https?:)?\/\//.test(html)) problems.push('외부 URL로 가는 fetch( 호출이 있습니다');
  const broken = (html.match(/\uFFFD/g) ?? []).length;
  if (broken) problems.push(`깨진 글자(U+FFFD)가 ${broken}개 있습니다. 아티팩트 게시가 거부됩니다`);

  for (const { name, forms } of secretForms(env)) {
    if (forms.some((f) => html.includes(f))) problems.push(`인증키 문자열 발견: ${name}`);
  }

  const sizes = { total };
  for (const m of html.matchAll(/<script\b[^>]*\bid="(data-[^"]+)"[^>]*>([\s\S]*?)<\/script>/g)) sizes[m[1]] = Buffer.byteLength(m[2]);
  let appJs = 0;
  for (const m of html.matchAll(/<script\b[^>]*type="module"[^>]*>([\s\S]*?)<\/script>/g)) appJs += Buffer.byteLength(m[1]);
  sizes['app-js'] = appJs;
  return { problems, hosts, sizes };
}

const fmt = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(2)} MiB` : `${(b / 1024).toFixed(1)} KiB`);

async function main(args) {
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) throw new Error('사용법: node scripts/verify.mjs <html 파일> [--no-repo-files]');
  const html = await readFile(file, 'utf8');
  const { problems, hosts, sizes } = verifyHtml(html);

  if (!args.includes('--no-repo-files')) {
    for (const rel of ['maps/manifest.json', 'docs/process-log.md']) {
      const path = join(ROOT, rel);
      if (!existsSync(path)) continue;
      const text = await readFile(path, 'utf8');
      for (const { name, forms } of secretForms()) if (forms.some((f) => text.includes(f))) problems.push(`${rel}에 인증키 문자열 발견: ${name}`);
    }
  }

  console.log(`파일: ${file}`);
  console.log(`크기: ${fmt(sizes.total)} / 한도 ${fmt(MAX_BYTES)} (${((sizes.total / MAX_BYTES) * 100).toFixed(1)}%)`);
  console.log(`외부 호스트: ${hosts.join(', ') || '없음'}`);
  console.log('레이어별 바이트:');
  const rows = Object.entries(sizes).filter(([k]) => k !== 'total').sort((a, b) => b[1] - a[1]);
  for (const [k, v] of rows) console.log(`  ${k.padEnd(18)} ${fmt(v).padStart(11)}`);
  if (problems.length) {
    for (const p of problems) console.error(`✖ ${p}`);
    process.exitCode = 1;
  } else console.log('✓ 검증 통과');
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((e) => { console.error(`✖ ${e.message}`); process.exitCode = 1; });
}
