// 수집기가 함께 쓰는 네트워크·기록 계층. npm 의존성 없음.
// 인증키는 환경변수에서만 읽고, URL·오류·로그·manifest에 절대 남기지 않는다.
import { readFile, writeFile, mkdir, rename, appendFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SECRET_ENV_NAMES = ['DATA_GO_KR_SERVICE_KEY', 'VWORLD_API_KEY'];

// 환경변수의 키를 읽어 한 번 디코딩한다. Encoding 키든 Decoding 키든 같은 값이 된다.
export function readKey(name, env = process.env) {
  const raw = env[name]?.trim();
  if (!raw) throw new Error(`환경변수 ${name}가 없습니다. Claude 앱 환경변수에 등록한 뒤 새 세션에서 다시 실행하세요.`);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const KEY_PARAM = /([?&;](?:serviceKey|key|apiKey)=)[^&#\s"']*/gi;

export function maskUrl(url) {
  return String(url).replace(KEY_PARAM, '$1***');
}

// 환경변수 키 값이 파일·URL에 나타날 수 있는 모든 형태 (원문, 디코딩, 인코딩, 폼 인코딩)
export function secretForms(env = process.env) {
  const out = [];
  for (const name of SECRET_ENV_NAMES) {
    const raw = env[name]?.trim();
    if (!raw || raw.length < 4) continue;
    let decoded = raw;
    try { decoded = decodeURIComponent(raw); } catch { /* 그대로 */ }
    const forms = new Set([raw, decoded, encodeURIComponent(decoded), new URLSearchParams({ k: decoded }).toString().slice(2)]);
    out.push({ name, forms: [...forms] });
  }
  return out;
}

// 키 파라미터를 가리고, 환경변수에 든 키 값이 어떤 형태로든 보이면 가린다.
export function redactSecrets(text, env = process.env) {
  let out = maskUrl(text);
  for (const { name, forms } of secretForms(env)) for (const f of forms) out = out.split(f).join(`<${name}>`);
  return out;
}

export function containsSecret(text, env = process.env) {
  return redactSecrets(text, env) !== maskUrl(text) || text !== maskUrl(text);
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 오류 응답 본문을 한 줄 요약으로: HTML 태그와 머리말, Overpass의 ODbL 안내 문장을 걷어 낸다.
export function summarizeBody(text, max = 200) {
  return String(text)
    .replace(/<head[\s\S]*?<\/head>/i, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/The data included in this document is from www\.openstreetmap\.org\. The data is made available under ODbL\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// 서버 목록을 차례로 돌며 서버마다 attempts회까지 시도한다.
// 4xx(429 제외)는 그 서버에서 더 시도해도 같으므로 바로 다음 서버로 넘어간다.
// 성공하면 { url, body, tries }, 모두 실패하면 시도 내역(e.attempts)을 담은 오류를 던진다.
export async function fetchWithRetry(urls, {
  fetchImpl = globalThis.fetch,
  init = {},
  attempts = 3,
  backoff_ms = 2000,
  timeout_ms = 180_000,
  sleep = defaultSleep,
  parse = (res) => res.text(),
} = {}) {
  const tries = [];
  for (const url of urls) {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const started = Date.now();
      const record = { url: maskUrl(url), attempt };
      try {
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeout_ms), ...init });
        record.status = res.status;
        if (!res.ok) {
          const snippet = summarizeBody(await res.text().catch(() => ''));
          const err = new Error(`HTTP ${res.status}${snippet ? ` ${snippet}` : ''}`);
          err.status = res.status;
          throw err;
        }
        const body = await parse(res);
        record.ms = Date.now() - started;
        tries.push(record);
        return { url, body, tries };
      } catch (e) {
        record.ms = Date.now() - started;
        record.error = redactSecrets(e.cause?.code ? `${e.message} (${e.cause.code})` : e.message);
        tries.push(record);
        const clientError = e.status >= 400 && e.status < 500 && e.status !== 429;
        if (clientError) break;
        if (attempt < attempts) await sleep(backoff_ms * attempt);
      }
    }
  }
  const lines = tries.map((t) => `  - ${t.url} #${t.attempt}: ${t.error}`);
  const err = new Error(`모든 서버에서 실패했습니다 (${tries.length}회 시도)\n${lines.join('\n')}`);
  err.attempts = tries;
  throw err;
}

async function writeAtomic(path, text) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, text);
  await rename(tmp, path);
}

// 원본 파일이 있으면 그것을 쓰고, 없으면 fetcher()로 받아 저장한다. 같은 쿼리를 다시 보내지 않기 위함.
export async function cachedFetch(rawPath, fetcher) {
  if (existsSync(rawPath)) return { body: await readFile(rawPath, 'utf8'), cached: true };
  const body = await fetcher();
  await writeAtomic(rawPath, body);
  return { body, cached: false };
}

function assertNoSecret(text, env, what) {
  if (containsSecret(text, env)) throw new Error(`${what}에 인증키로 보이는 문자열이 있어 쓰지 않았습니다.`);
}

export async function readManifestEntry(id, { path = join(ROOT, 'maps', 'manifest.json') } = {}) {
  if (!existsSync(path)) return undefined;
  return JSON.parse(await readFile(path, 'utf8')).sources.find((s) => s.id === id);
}

// maps/manifest.json의 sources를 id 기준으로 병합한다.
export async function writeManifestEntry(entry, { path = join(ROOT, 'maps', 'manifest.json'), env = process.env } = {}) {
  if (!entry?.id) throw new Error('manifest 항목에 id가 없습니다.');
  const manifest = existsSync(path) ? JSON.parse(await readFile(path, 'utf8')) : { sources: [] };
  const i = manifest.sources.findIndex((s) => s.id === entry.id);
  if (i >= 0) manifest.sources[i] = entry; else manifest.sources.push(entry);
  manifest.updatedAt = nowKst();
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  assertNoSecret(text, env, 'manifest');
  await writeAtomic(path, text);
  return manifest;
}

// docs/process-log.md에 시각이 붙은 절을 덧붙인다. 키는 가려서 쓴다.
export async function appendProcessLog(section, lines, { path = join(ROOT, 'docs', 'process-log.md'), env = process.env } = {}) {
  const stamp = nowKst().slice(0, 16).replace('T', ' ');
  const body = lines.map((l) => `- ${l}`).join('\n');
  const block = redactSecrets(`\n### ${section} (${stamp} KST)\n\n${body}\n`, env);
  if (!existsSync(path)) await writeAtomic(path, '# 과정 기록\n');
  await appendFile(path, block);
}

export function nowKst(date = new Date()) {
  return new Date(date.getTime() + 9 * 3600_000).toISOString().replace(/\.\d{3}Z$/, '+09:00');
}

// 스크립트 진입점: 실패하면 원인을 출력하고 0이 아닌 코드로 끝낸다.
export async function runMain(main) {
  try {
    await main(process.argv.slice(2));
  } catch (e) {
    console.error(`✖ ${redactSecrets(e.message)}`);
    process.exitCode = 1;
  }
}
