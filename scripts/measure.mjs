import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { ROOT, runMain, nowKst } from './lib/common.mjs';
import { loadRegion, parseRegionArgs, outputPath } from './lib/region.mjs';
import { DEFAULT_CHROME, connectCdp, launchChrome } from './lib/cdp.mjs';
import { planRuns, runUrl, expectedLines, screenshotPath, measureBuildFile, measureBuildProblems } from './lib/measure-plan.mjs';
import { readBuildInfo } from './lib/build-info.mjs';
import { PERF_VIEWS, perfHash } from '../src/perf.js';
import { createDistServer } from './serve.mjs';

export const MEASURE_DIR = join(ROOT, 'dist', 'measure');
export const SCREENS_DIR = join(ROOT, 'docs', 'perf', 'screens');
const STAGE_MARK = /^stage-\d$|^ready$/;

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
  const o = {
    region, url: null, throttle: 'none', vsync: 'on', repeat: 1, flags: '', view: 'fit', chrome: DEFAULT_CHROME, out: join(ROOT, 'docs', 'perf', 'results.jsonl'), timeout_s: 180,
    plan: null, dryRun: false, only: null, skipBuilds: false, allowDirty: false,
  };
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
    else if (a === '--plan') o.plan = v();
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--only') o.only = (v() ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--skip-builds') o.skipBuilds = true;
    else if (a === '--allow-dirty') o.allowDirty = true;
    else throw new Error(`알 수 없는 옵션: ${a}`);
  }
  if (o.throttle !== 'none' && !THROTTLE[o.throttle]) throw new Error(`--throttle은 none 또는 ${Object.keys(THROTTLE).join(', ')}입니다: ${o.throttle}`);
  if (!['on', 'off'].includes(o.vsync)) throw new Error(`--vsync는 on 또는 off입니다: ${o.vsync}`);
  if (!PERF_VIEWS.includes(o.view)) throw new Error(`--view는 ${PERF_VIEWS.join(' | ')} 중 하나입니다: ${o.view}`);
  if (!Number.isInteger(o.repeat) || o.repeat < 1) throw new Error(`--repeat은 1 이상의 정수입니다: ${o.repeat}`);
  if (!(o.timeout_s > 0)) throw new Error(`--timeout은 양수(초)입니다: ${o.timeout_s}`);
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
  return `${base}${query}${perfHash(view)}`;
}

export function resultLine({ perf, url, condition, build, flags, run, env, consoleErrors, at, plan = null, screens = null }) {
  return {
    at,
    url,
    plan,
    build,
    techniques: perf.techniques ?? null,
    flags: flagList(flags),
    view: perf.view ?? null,
    condition,
    env: { ...env, webglRenderer: perf.webgl?.renderer ?? null, webglVendor: perf.webgl?.vendor ?? null, display: perf.display ?? null },
    run,
    rotation: perf.rotation ?? null,
    firstLap: perf.firstLap ?? null,
    still: perf.still ?? null,
    loading: perf.loading,
    renderer: perf.renderer,
    buildings: perf.buildings ?? null,
    gpuBytes: perf.gpuBytes,
    screens,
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

async function shootNewStages(cdp, o, screens) {
  const r = await cdp.send('Runtime.evaluate', { expression: "JSON.stringify({ now: performance.now(), marks: performance.getEntriesByType('mark').map((m) => [m.name, m.startTime]) })", returnByValue: true });
  if (!r.result?.value) return;
  const { now, marks } = JSON.parse(r.result.value);
  const fresh = marks.filter(([name]) => STAGE_MARK.test(name) && !screens[name]);
  if (!fresh.length) return;
  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 });
  for (const [name, mark_ms] of fresh) {
    screens[name] = { mark_ms, shot_ms: now };
    await writeFile(screenshotPath(o.screens.dir, o.screens.region, o.screens.run, name), Buffer.from(shot.data, 'base64'));
  }
}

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
    const screens = o.screens ? {} : null;
    let perf = null;
    while (!perf) {
      if (Date.now() > deadline) throw new Error(`${o.timeout_s}초 안에 측정이 끝나지 않았습니다 (오류 ${errors.length}건: ${errors.slice(0, 3).join(' | ')})`);
      await sleep(screens ? 100 : 500);
      if (screens) await shootNewStages(cdp, o, screens);
      const r = await cdp.send('Runtime.evaluate', { expression: 'window.__incheonMap?.perf ? JSON.stringify(window.__incheonMap.perf) : null', returnByValue: true });
      if (r.result?.value) perf = JSON.parse(r.result.value);
    }
    const meta = await cdp.send('Runtime.evaluate', { expression: "document.querySelector('meta[name=build]')?.content ?? null", returnByValue: true });
    cdp.close();
    return resultLine({
      perf, url, condition, flags: o.flags, run, consoleErrors: errors.length, at: nowKst(), plan: o.planRef ?? null, screens,
      build: meta.result?.value ? JSON.parse(meta.result.value) : null,
      env: { device: cpus()[0]?.model, os: `${platform()} ${release()}`, memory_bytes: totalmem(), chrome: chrome.version.Browser },
    });
  } finally {
    await chrome.close();
    await rm(userDataDir, { recursive: true, force: true });
  }
}

const fmt = (v, d = 1) => (typeof v === 'number' ? v.toFixed(d) : '—');

const rotationSummary = (r) => `회전 평균 ${fmt(r.avg_ms, 2)} ms (${fmt(r.avgFps)} fps), p95 ${fmt(r.p95_ms, 2)} ms, 최대 ${fmt(r.max_ms, 1)} ms, 50 ms 초과 ${r.slowFrames}`;
const stillSummary = (s) => `표본 중앙값 ${fmt(s.sample_ms.median, 2)} ms, p95 ${fmt(s.sample_ms.p95, 2)} ms, 멈춘 뒤 ${fmt(s.developed_ms, 0)} ms에 완성 (현상 ${fmt(s.developing_ms, 0)} ms), 완성 뒤 렌더 ${fmt(s.settledSceneRenders, 0)}회`;

export function runSummary({ condition, loading: l, env, rotation, still, consoleErrors }, run) {
  return [
    `#${run} ${condition.load}${condition.throttle ? ` ${condition.throttle.preset}` : ''} vsync ${condition.vsync}: stage-1 ${fmt(l.stages['stage-1'], 0)} ms, 마지막 블록 ${fmt(l.lastBlock_ms, 0)} ms, ready ${fmt(l.stages.ready, 0)} ms`,
    `유휴 프레임 ${fmt(env.display?.idleFrame_ms, 2)} ms`,
    still ? stillSummary(still) : rotationSummary(rotation),
    `콘솔 오류 ${consoleErrors}`,
  ].join(' · ');
}

async function measureRepeated(o, url) {
  await mkdir(dirname(o.out), { recursive: true });
  const lines = [];
  for (let run = 1; run <= o.repeat; run++) {
    const line = await measureOnce(o, url, run);
    lines.push(line);
    await appendFile(o.out, `${JSON.stringify(line)}\n`);
    console.log(runSummary(line, run));
  }
  if (o.repeat > 1) {
    await appendFile(o.out, `${JSON.stringify(medianLine(lines))}\n`);
    console.log(`중앙값 줄을 더했습니다 (${o.repeat}회)`);
  }
  return lines.length + (o.repeat > 1 ? 1 : 0);
}

function selectRuns(runs, only) {
  if (!only) return runs;
  const missing = only.filter((name) => !runs.some((r) => r.name === name));
  if (missing.length) throw new Error(`측정 목록에 없는 실행: ${missing.join(', ')}`);
  return runs.filter((r) => only.includes(r.name));
}

function printPlan(planFile, builds, runs) {
  console.log(`측정 목록 ${relative(ROOT, planFile)}`);
  console.log(`빌드 ${builds.length}개 → ${relative(ROOT, MEASURE_DIR)}/`);
  for (const b of builds) console.log(`  ${b.name.padEnd(12)} build.mjs ${b.args.join(' ') || '(기본)'}`);
  console.log(`실행 ${runs.length}개`);
  for (const r of runs) {
    const cond = [r.load, r.throttle !== 'none' && r.throttle, `vsync ${r.vsync}`, r.view, r.screens && '스크린샷'].filter(Boolean).join(' · ');
    console.log(`  ${r.name.padEnd(24)} ${r.build.padEnd(11)} ${(r.flags || '(기본)').padEnd(16)} ${cond} × ${r.repeat}`);
  }
  console.log(`results.jsonl에 늘어날 줄: ${expectedLines(runs)}`);
}

async function checkedBuilds(builds, regionId, allowDirty) {
  const infos = [];
  for (const b of builds) {
    const file = measureBuildFile(MEASURE_DIR, b.name);
    if (!existsSync(file)) throw new Error(`측정 빌드가 없습니다: ${relative(ROOT, file)} (--skip-builds 없이 다시 실행)`);
    infos.push({ ...b, file, info: await readBuildInfo(file) });
  }
  const mismatched = infos.flatMap((b) => measureBuildProblems(b, b.info, regionId));
  if (mismatched.length) throw new Error(`측정 빌드가 목록과 다릅니다 (--skip-builds 없이 다시 실행)\n${mismatched.map((p) => `  - ${p}`).join('\n')}`);
  const commits = new Set(infos.map((b) => b.info.commit));
  if (commits.size > 1) throw new Error(`측정 빌드의 소스 커밋이 서로 다릅니다: ${infos.map((b) => `${b.name} ${b.info.commit.slice(0, 7)}`).join(', ')}`);
  const dirty = infos.filter((b) => b.info.dirty);
  if (dirty.length && !allowDirty) throw new Error(`커밋하지 않은 변경으로 만든 측정 빌드입니다(${dirty.map((b) => b.name).join(', ')}). 커밋한 뒤 다시 재거나 --allow-dirty`);
  return infos;
}

async function startGzipServer(files) {
  const server = createDistServer({ dir: MEASURE_DIR, index: 'main.html', gzip: true });
  await server.warmGzip(files);
  await new Promise((r) => server.listen(0, 'localhost', r));
  return { server, origin: `http://localhost:${server.address().port}` };
}

async function runPlan(o) {
  const planFile = resolve(ROOT, o.plan);
  const plan = planRuns(JSON.parse(await readFile(planFile, 'utf8')));
  const region = await loadRegion(plan.region ?? o.region);
  const runs = selectRuns(plan.runs, o.only);
  const builds = plan.builds.filter((b) => runs.some((r) => r.load !== 'pages' && r.build === b.name));
  printPlan(planFile, builds, runs);
  if (o.dryRun) return;

  if (!o.skipBuilds) {
    for (const b of builds) {
      execFileSync(process.execPath, [join(ROOT, 'scripts', 'build.mjs'), '--region', region.id, ...b.args, '--out', measureBuildFile(MEASURE_DIR, b.name)], { cwd: ROOT, stdio: 'inherit' });
    }
  }
  const infos = await checkedBuilds(builds, region.id, o.allowDirty);
  console.log(`측정 빌드 소스 ${infos[0]?.info.commit.slice(0, 7)}`);
  const networkBuilds = infos.filter((b) => runs.some((r) => r.load === 'network' && r.build === b.name));
  const served = networkBuilds.length ? await startGzipServer(networkBuilds.map((b) => b.file)) : null;
  await mkdir(SCREENS_DIR, { recursive: true });
  let written = 0;
  try {
    for (const run of runs) {
      console.log(`\n▶ ${run.name} (${run.build}, ${run.flags || '기본'})`);
      const url = runUrl(run, { measureDir: MEASURE_DIR, origin: served?.origin ?? null, pages: plan.pages });
      const ro = {
        ...o, throttle: run.throttle, vsync: run.vsync, view: run.view, flags: run.flags, repeat: run.repeat, timeout_s: run.timeout_s,
        planRef: { file: relative(ROOT, planFile), run: run.name },
        screens: run.screens ? { dir: SCREENS_DIR, region: region.id, run: run.name } : null,
      };
      written += await measureRepeated(ro, url);
    }
  } finally {
    served?.server.close();
  }
  console.log(`\nresults.jsonl에 ${written}줄을 더했습니다 (예상 ${expectedLines(runs)}) → ${o.out}`);
}

async function main(args) {
  const o = parseMeasureArgs(args);
  if (o.plan) {
    await runPlan(o);
    return;
  }
  const url = o.url ?? pathToFileURL(outputPath(await loadRegion(o.region))).href;
  await measureRepeated(o, url);
  console.log(`→ ${o.out}`);
}

if (import.meta.main) runMain(main);
