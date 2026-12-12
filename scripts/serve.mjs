import { createServer } from 'node:http';
import { readFile, stat, readdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { basename, extname, join, normalize, sep } from 'node:path';

import { ROOT, runMain } from './lib/common.mjs';
import { loadRegion, parseRegionArgs, outputPath } from './lib/region.mjs';

export const ARTIFACT_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/npm/ https://unpkg.com",
  "style-src 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/npm/ https://unpkg.com",
  'font-src data: https://fonts.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/npm/ https://unpkg.com',
  'img-src data: blob:',
  'media-src data: blob:',
  "connect-src 'none'",
  'worker-src blob:',
].join('; ');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg' };

export function chunkPlan(size, { kibPerSec, chunkBytes = 16_384 } = {}) {
  if (!kibPerSec) return [{ start: 0, end: size, delay_ms: 0 }];
  const plan = [];
  for (let start = 0; start < size; start += chunkBytes) {
    const end = Math.min(size, start + chunkBytes);
    plan.push({ start, end, delay_ms: ((end - start) / (kibPerSec * 1024)) * 1000 });
  }
  return plan;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const PAGES_LIKE_GZIP_LEVEL = 6;

function createGzipCache() {
  const cache = new Map();
  return async function gzipped(file, body) {
    const { mtimeMs } = await stat(file);
    const hit = cache.get(file);
    if (hit?.mtimeMs === mtimeMs) return hit.gz;
    const gz = gzipSync(body, { level: PAGES_LIKE_GZIP_LEVEL });
    cache.set(file, { mtimeMs, gz });
    return gz;
  };
}

const acceptsGzip = (req) => /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');

function decodedPathOrNull(url) {
  try {
    return normalize(decodeURIComponent(new URL(url, 'http://localhost').pathname));
  } catch {
    return null;
  }
}

export function createDistServer({ dir, index, csp = false, rateKiBs = 0, chunkBytes, gzip = false } = {}) {
  const gzipped = createGzipCache();
  const server = createServer((req, res) => {
    serveRequest(req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end('server error');
    });
  });
  async function serveRequest(req, res) {
    const path = decodedPathOrNull(req.url);
    if (path === null) { res.writeHead(400).end('bad request'); return; }
    const file = join(dir, path.endsWith(sep) || path.endsWith('/') ? `${path}${index}` : path);
    if (!file.startsWith(dir + sep)) { res.writeHead(403).end(); return; }
    let body;
    try {
      body = await readFile(file);
    } catch {
      res.writeHead(404).end('not found');
      return;
    }
    const headers = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' };
    if (gzip && acceptsGzip(req)) {
      body = await gzipped(file, body);
      headers['Content-Encoding'] = 'gzip';
    }
    headers['Content-Length'] = body.length;
    if (csp) headers['Content-Security-Policy'] = ARTIFACT_CSP;
    res.writeHead(200, headers);
    for (const { start, end, delay_ms } of chunkPlan(body.length, { kibPerSec: rateKiBs, chunkBytes })) {
      if (res.destroyed) return;
      res.write(body.subarray(start, end));
      if (delay_ms) await sleep(delay_ms);
    }
    res.end();
  }
  server.warmGzip = async (files) => {
    for (const file of files) await gzipped(file, await readFile(file));
  };
  return server;
}

export function parseServeArgs(rest) {
  const rateAt = rest.indexOf('--rate');
  const rateKiBs = rateAt >= 0 ? Number(rest[rateAt + 1]) : 0;
  const isRateValue = (i) => rateAt >= 0 && i === rateAt + 1;
  const port = Number(rest.find((a, i) => /^\d+$/.test(a) && !isRateValue(i)) ?? 8765);
  if (rateAt >= 0 && !(rateKiBs > 0)) throw new Error('--rate 뒤에 KiB/s 값이 필요합니다');
  return { port, csp: rest.includes('--artifact-csp'), rateKiBs, gzip: rest.includes('--gzip') };
}

async function htmlFilesUnder(dir) {
  const entries = await readdir(dir, { recursive: true });
  return entries.filter((f) => f.endsWith('.html')).map((f) => join(dir, f));
}

async function main(args) {
  const { region: id, rest } = parseRegionArgs(args);
  const { port, csp, rateKiBs, gzip } = parseServeArgs(rest);
  const index = basename(outputPath(await loadRegion(id)));
  const dir = join(ROOT, 'dist');
  const server = createDistServer({ dir, index, csp, rateKiBs, gzip });
  if (gzip) await server.warmGzip(await htmlFilesUnder(dir));
  server.listen(port, 'localhost', () => {
    const notes = [csp && '아티팩트 CSP 근사', rateKiBs && `느린 전송 ${rateKiBs} KiB/s`, gzip && `gzip ${PAGES_LIKE_GZIP_LEVEL}(Pages처럼)`].filter(Boolean);
    console.log(`http://localhost:${port}/ → ${index}${notes.length ? ` (${notes.join(', ')})` : ''}`);
  });
}

if (import.meta.main) runMain(main);
