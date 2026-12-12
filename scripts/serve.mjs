// dist/를 localhost로 띄우는 개발용 정적 서버 (의존성 없음).
//   node scripts/serve.mjs [포트] [--region namdong] [--rate <KiB/s>] [--artifact-csp]
// --rate: 응답을 조각으로 나눠 그 속도로 흘려 보낸다. 스트리밍 HTML이 받는 도중에 그려지는지 눈으로 확인하기 위함이다.
//   (측정용 스로틀은 scripts/measure.mjs의 CDP 네트워크 조건을 쓴다. 이 옵션은 개발 중 확인용이다.)
// --artifact-csp: Claude 아티팩트 게시 규칙(guide pages)에 적힌 CSP를 근사해 헤더로 붙인다(V1 게시 전 확인용).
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

// size 바이트를 chunkBytes 조각으로 나누고, 조각마다 보낸 뒤 기다릴 시간(ms)을 붙인다.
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
