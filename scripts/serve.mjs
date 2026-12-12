import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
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

export function createDistServer({ dir, index, csp = false, rateKiBs = 0, chunkBytes } = {}) {
  return createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    const file = join(dir, path.endsWith(sep) || path.endsWith('/') ? `${path}${index}` : path);
    if (!file.startsWith(dir + sep)) { res.writeHead(403).end(); return; }
    let body;
    try {
      body = await readFile(file);
    } catch {
      res.writeHead(404).end('not found');
      return;
    }
    const headers = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Length': body.length };
    if (csp) headers['Content-Security-Policy'] = ARTIFACT_CSP;
    res.writeHead(200, headers);
    for (const { start, end, delay_ms } of chunkPlan(body.length, { kibPerSec: rateKiBs, chunkBytes })) {
      if (res.destroyed) return;
      res.write(body.subarray(start, end));
      if (delay_ms) await sleep(delay_ms);
    }
    res.end();
  });
}

async function main(args) {
  const { region: id, rest } = parseRegionArgs(args);
  const port = Number(rest.find((a) => /^\d+$/.test(a)) ?? 8765);
  const csp = rest.includes('--artifact-csp');
  const rateAt = rest.indexOf('--rate');
  const rateKiBs = rateAt >= 0 ? Number(rest[rateAt + 1]) : 0;
  if (rateAt >= 0 && !(rateKiBs > 0)) throw new Error('--rate 뒤에 KiB/s 값이 필요합니다');
  const index = basename(outputPath(await loadRegion(id)));
  const server = createDistServer({ dir: join(ROOT, 'dist'), index, csp, rateKiBs });
  server.listen(port, 'localhost', () => {
    const notes = [csp && '아티팩트 CSP 근사', rateKiBs && `느린 전송 ${rateKiBs} KiB/s`].filter(Boolean);
    console.log(`http://localhost:${port}/ → ${index}${notes.length ? ` (${notes.join(', ')})` : ''}`);
  });
}

if (import.meta.main) runMain(main);
