import { appendFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { ROOT, runMain, nowKst } from './lib/common.mjs';
import { loadRegion, parseRegionArgs, outputPath } from './lib/region.mjs';
import { DEFAULT_CHROME, connectCdp, launchChrome } from './lib/cdp.mjs';

export const THROTTLE = {
  fast4g: {
    preset: 'Fast 4G',
    download_Bps: (9 * 1000 * 1000) / 8 * 0.9,
    upload_Bps: (1.5 * 1000 * 1000) / 8 * 0.9,
    latency_ms: 60 * 2.75,
    source: 'ChromeDevTools/devtools-frontend front_end/core/sdk/NetworkManager.ts Fast4GConditions',
  },
};

export const VIEWPORT = [1440, 813];
export const DPR = 2;

export function parseMeasureArgs(args) {
  const { region, rest } = parseRegionArgs(args);
  const o = { region, url: null, throttle: 'none', vsync: 'on', repeat: 1, flags: '', view: 'fit', chrome: DEFAULT_CHROME, out: join(ROOT, 'docs', 'perf', 'results.jsonl'), timeout_s: 180 };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const v = () => rest[++i];
    if (a === '--url') o.url = v();
    else if (a === '--throttle') o.throttle = v();
    else if (a === '--vsync') o.vsync = v();
    else if (a === '--repeat') o.repeat = Number(v());
    else if (a === '--flags') o.flags = v() ?? '';
    else if (a === '--view') o.view = v();
    else if (a === '--chrome') o.chrome = v();
    else if (a === '--out') o.out = v();
    else if (a === '--timeout') o.timeout_s = Number(v());
    else throw new Error(`알 수 없는 옵션: ${a}`);
  }
  if (o.throttle !== 'none' && !THROTTLE[o.throttle]) throw new Error(`--throttle은 none 또는 ${Object.keys(THROTTLE).join(', ')}입니다: ${o.throttle}`);
  if (!['on', 'off'].includes(o.vsync)) throw new Error(`--vsync는 on 또는 off입니다: ${o.vsync}`);
  if (!['fit', 'near'].includes(o.view)) throw new Error(`--view는 fit 또는 near입니다: ${o.view}`);
  if (!Number.isInteger(o.repeat) || o.repeat < 1) throw new Error(`--repeat은 1 이상의 정수입니다: ${o.repeat}`);
  return o;
}

export function chromeArgs({ userDataDir, vsync }) {
  return [
    `--user-data-dir=${userDataDir}`,
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-position=0,0',
    `--window-size=${VIEWPORT[0]},${VIEWPORT[1] + 160}`,
    '--enable-precise-memory-info',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    ...(vsync === 'off' ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
  ];
}

export function conditionOf(url, throttle, vsync) {
  const isFile = url.startsWith('file://');
  if (isFile && throttle !== 'none') throw new Error('file:// 주소에는 네트워크 스로틀이 걸리지 않습니다. --throttle none으로 재거나 http(s) 주소를 쓰세요');
  return { load: isFile ? 'file' : 'network', throttle: throttle === 'none' ? null : THROTTLE[throttle], vsync, viewport: VIEWPORT, dpr: DPR };
}

const flagList = (flags) => (flags ? flags.split(',').map((s) => s.trim()).filter(Boolean) : []);

export function perfUrl(url, flags, view = 'fit') {
  const [base] = url.split('#');
  const list = flagList(flags);
  const query = list.length ? `${base.includes('?') ? '&' : '?'}${list.join('&')}` : '';
  return `${base}${query}#perf${view === 'near' ? ':near' : ''}`;
}

export function resultLine({ perf, url, condition, build, flags, run, env, consoleErrors, at }) {
  return {
    at,
    url,
    build,
    techniques: perf.techniques ?? null,
    flags: flagList(flags),
    view: perf.view ?? null,
    condition,
    env: { ...env, webglRenderer: perf.webgl?.renderer ?? null, webglVendor: perf.webgl?.vendor ?? null, display: perf.display ?? null },
    run,
    rotation: perf.rotation,
    loading: perf.loading,
    renderer: perf.renderer,
    gpuBytes: perf.gpuBytes,
    consoleErrors,
  };
}

function median(values) {
  const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export function medianLine(runs) {
  const merge = (items) => {
    const first = items.find((x) => x !== null && x !== undefined);
    if (typeof first === 'number') return median(items);
    if (first && typeof first === 'object' && !Array.isArray(first)) {
      const keys = new Set(items.flatMap((x) => (x && typeof x === 'object' ? Object.keys(x) : [])));
      return Object.fromEntries([...keys].map((k) => [k, merge(items.map((x) => x?.[k]))]));
    }
    return first ?? null;
  };
  const { run, ...rest } = merge(runs);
  return { ...rest, aggregate: { kind: 'median', runs: runs.length } };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureOnce(o, url, run) {
  const userDataDir = await mkdtemp(join(tmpdir(), 'measure-chrome-'));
  const chrome = await launchChrome({ chromePath: o.chrome, args: chromeArgs({ userDataDir, vsync: o.vsync }), userDataDir });
  try {
    const cdp = await connectCdp(await chrome.pageTarget());
    const errors = [];
    cdp.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
    cdp.on('Log.entryAdded', (p) => { if (p.entry.level === 'error') errors.push(p.entry.text); });
    await Promise.all(['Runtime.enable', 'Log.enable', 'Page.enable', 'Network.enable'].map((m) => cdp.send(m)));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT[0], height: VIEWPORT[1], deviceScaleFactor: DPR, mobile: false });
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    const condition = conditionOf(url, o.throttle, o.vsync);
    if (condition.throttle) {
      const t = condition.throttle;
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: t.latency_ms, downloadThroughput: t.download_Bps, uploadThroughput: t.upload_Bps });
    }
    await cdp.send('Page.bringToFront');
    await cdp.send('Page.navigate', { url: perfUrl(url, o.flags, o.view) });

    const deadline = Date.now() + o.timeout_s * 1000;
    let perf = null;
    while (!perf) {
      if (Date.now() > deadline) throw new Error(`${o.timeout_s}초 안에 측정이 끝나지 않았습니다 (오류 ${errors.length}건: ${errors.slice(0, 3).join(' | ')})`);
      await sleep(500);
      const r = await cdp.send('Runtime.evaluate', { expression: 'window.__incheonMap?.perf ? JSON.stringify(window.__incheonMap.perf) : null', returnByValue: true });
      if (r.result?.value) perf = JSON.parse(r.result.value);
    }
    const meta = await cdp.send('Runtime.evaluate', { expression: "document.querySelector('meta[name=build]')?.content ?? null", returnByValue: true });
    cdp.close();
    return resultLine({
      perf, url, condition, flags: o.flags, run, consoleErrors: errors.length, at: nowKst(),
      build: meta.result?.value ? JSON.parse(meta.result.value) : null,
      env: { device: cpus()[0]?.model, os: `${platform()} ${release()}`, memory_bytes: totalmem(), chrome: chrome.version.Browser },
    });
  } finally {
    await chrome.close();
    await rm(userDataDir, { recursive: true, force: true });
  }
}

const fmt = (v, d = 1) => (typeof v === 'number' ? v.toFixed(d) : '—');

async function main(args) {
  const o = parseMeasureArgs(args);
  const url = o.url ?? pathToFileURL(outputPath(await loadRegion(o.region))).href;
  await mkdir(dirname(o.out), { recursive: true });
  const lines = [];
  for (let run = 1; run <= o.repeat; run++) {
    const line = await measureOnce(o, url, run);
    lines.push(line);
    await appendFile(o.out, `${JSON.stringify(line)}\n`);
    const { rotation: r, loading: l } = line;
    console.log(`#${run} ${line.condition.load}${line.condition.throttle ? ` ${line.condition.throttle.preset}` : ''} vsync ${o.vsync}: `
      + `stage-1 ${fmt(l.stages['stage-1'], 0)} ms, 마지막 블록 ${fmt(l.lastBlock_ms, 0)} ms, ready ${fmt(l.stages.ready, 0)} ms · `
      + `유휴 프레임 ${fmt(line.env.display?.idleFrame_ms, 2)} ms · 회전 평균 ${fmt(r.avg_ms, 2)} ms (${fmt(r.avgFps)} fps), p95 ${fmt(r.p95_ms, 2)} ms, 최대 ${fmt(r.max_ms, 1)} ms, 50 ms 초과 ${r.slowFrames} · 콘솔 오류 ${line.consoleErrors}`);
  }
  if (o.repeat > 1) {
    await appendFile(o.out, `${JSON.stringify(medianLine(lines))}\n`);
    console.log(`중앙값 줄을 더했습니다 (${o.repeat}회)`);
  }
  console.log(`→ ${o.out}`);
}

if (import.meta.main) runMain(main);
