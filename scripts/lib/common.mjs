import { readFile, writeFile, mkdir, rename, appendFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SECRET_ENV_NAMES = ['DATA_GO_KR_SERVICE_KEY', 'VWORLD_API_KEY'];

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

export function secretForms(env = process.env) {
  const out = [];
  for (const name of SECRET_ENV_NAMES) {
    const raw = env[name]?.trim();
    if (!raw || raw.length < 4) continue;
    let decoded = raw;
    try { decoded = decodeURIComponent(raw); } catch {}
    const forms = new Set([raw, decoded, encodeURIComponent(decoded), new URLSearchParams({ k: decoded }).toString().slice(2)]);
    out.push({ name, forms: [...forms] });
  }
  return out;
}

export function redactSecrets(text, env = process.env) {
  let out = maskUrl(text);
  for (const { name, forms } of secretForms(env)) for (const f of forms) out = out.split(f).join(`<${name}>`);
  return out;
}

export function containsSecret(text, env = process.env) {
  return redactSecrets(text, env) !== maskUrl(text) || text !== maskUrl(text);
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function summarizeBody(text, max = 200) {
  return String(text)
    .replace(/<head[\s\S]*?<\/head>/i, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/The data included in this document is from www\.openstreetmap\.org\. The data is made available under ODbL\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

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

export async function writeAtomic(path, text) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, text);
  await rename(tmp, path);
}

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

export function regionView(entry, regionId) {
  if (!entry) return undefined;
  const { regions, ...shared } = entry;
  return { ...shared, ...regions?.[regionId] };
}

export async function writeRegionRecord(id, regionId, record, { path = join(ROOT, 'maps', 'manifest.json'), env = process.env } = {}) {
  const entry = await readManifestEntry(id, { path });
  if (!entry) throw new Error(`manifest에 ${id} 항목이 없습니다. 먼저 수집을 실행하세요.`);
  const next = typeof record === 'function' ? record(entry.regions?.[regionId]) : record;
  entry.regions = { ...entry.regions, [regionId]: next };
  return writeManifestEntry(entry, { path, env });
}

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

export async function runMain(main) {
  try {
    await main(process.argv.slice(2));
  } catch (e) {
    console.error(`✖ ${redactSecrets(e.message)}`);
    process.exitCode = 1;
  }
}
