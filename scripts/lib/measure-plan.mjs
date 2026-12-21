import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { PAGE_FLAGS } from '../../src/techniques/registry.js';
import { parseBuildArgs } from '../build.mjs';
import { DEFAULT_CHUNK_M } from './building-chunks.mjs';
import { parseFlags } from '../../src/techniques/flags.js';
import { PERF_VIEWS } from '../../src/perf.js';

export const PLAN_RUN_DEFAULTS = { build: 'main', load: 'file', throttle: 'none', vsync: 'on', view: 'fit', flags: '', repeat: 1, screens: false, timeout_s: 180 };
const DESCRIPTIVE_KEYS = ['name', 'for', 'note'];
const RUN_KEYS = new Set([...DESCRIPTIVE_KEYS, ...Object.keys(PLAN_RUN_DEFAULTS)]);
const CHOICES = { load: ['file', 'network', 'pages'], throttle: ['none', 'fast4g'], vsync: ['on', 'off'], view: PERF_VIEWS };

const flagList = (flags) => flags.split(',').map((s) => s.trim()).filter(Boolean);

export const isNaiveRun = (run) => parseFlags(`?${flagList(run.flags).join('&')}`, PAGE_FLAGS).state.mesh === 'naive';

const isHttpUrl = (url) => typeof url === 'string' && /^https?:\/\//.test(url);
const fetchesOverNetwork = (run) => run.load === 'network' || run.load === 'pages';

function checkRun(run, builds, pages) {
  const fail = (why) => { throw new Error(`${run.name}: ${why}`); };
  for (const key of Object.keys(run)) if (!RUN_KEYS.has(key)) fail(`모르는 키 ${key}`);
  if (run.load === 'pages' && !isHttpUrl(pages)) fail(`load: pages 실행에는 목록의 pages에 http(s) 주소가 있어야 합니다: ${pages}`);
  if (run.load !== 'pages' && !builds.has(run.build)) fail(`빌드 ${run.build}이 목록의 builds에 없습니다`);
  for (const [key, allowed] of Object.entries(CHOICES)) if (!allowed.includes(run[key])) fail(`${key}는 ${allowed.join(' | ')} 중 하나입니다: ${run[key]}`);
  if (run.throttle !== 'none' && !fetchesOverNetwork(run)) fail('스로틀은 load: network·pages 실행에만 걸립니다');
  if (!Number.isInteger(run.repeat) || run.repeat < 1) fail(`repeat은 1 이상의 정수입니다: ${run.repeat}`);
  if (!(typeof run.timeout_s === 'number' && run.timeout_s > 0)) fail(`timeout_s는 양수(초)입니다: ${run.timeout_s}`);
  if (typeof run.screens !== 'boolean') fail(`screens는 true 또는 false입니다: ${run.screens}`);
  if (run.screens && run.repeat !== 1) fail(`스크린샷 실행은 repeat 1이어야 합니다(회차마다 같은 파일을 덮어씁니다): ${run.repeat}`);
  const { unknown } = parseFlags(`?${flagList(run.flags).join('&')}`, PAGE_FLAGS);
  if (unknown.length) fail(`앱이 모르는 플래그 ${unknown.join(', ')}`);
}

export function planRuns(plan) {
  const builds = Object.entries(plan.builds ?? {}).map(([name, args]) => ({ name, args }));
  const buildNames = new Set(builds.map((b) => b.name));
  const seen = new Set();
  const runs = (plan.runs ?? []).map((given) => {
    if (!given.name) throw new Error('측정 목록의 실행마다 이름(name)이 있어야 합니다');
    if (seen.has(given.name)) throw new Error(`실행 이름이 겹칩니다: ${given.name}`);
    seen.add(given.name);
    const run = { ...PLAN_RUN_DEFAULTS, ...plan.defaults, ...given };
    checkRun(run, buildNames, plan.pages);
    return run;
  });
  return { region: plan.region, pages: plan.pages ?? null, builds, runs: [...runs.filter((r) => !isNaiveRun(r)), ...runs.filter(isNaiveRun)] };
}

export const measureBuildFile = (measureDir, build) => join(measureDir, `${build}.html`);

export function runUrl(run, { measureDir, origin, pages = null }) {
  if (run.load === 'pages') {
    if (!pages) throw new Error(`${run.name ?? run.build}: pages 실행에는 배포 주소(pages)가 필요합니다`);
    return pages;
  }
  if (run.load === 'file') return pathToFileURL(measureBuildFile(measureDir, run.build)).href;
  if (!origin) throw new Error(`${run.name ?? run.build}: network 실행에는 로컬 서버 주소가 필요합니다`);
  return `${origin}/${run.build}.html`;
}

export const expectedLines = (runs) => runs.reduce((n, r) => n + r.repeat + (r.repeat > 1 ? 1 : 0), 0);

export const screenshotPath = (dir, region, runName, stage) => join(dir, `${region}-${runName}-${stage}.jpg`);

export function measureBuildProblems(build, info, regionId) {
  const opts = parseBuildArgs(build.args);
  const want = { region: regionId, variant: opts.variant ?? null, chunk_m: opts.chunk_m ?? DEFAULT_CHUNK_M };
  const problems = [];
  if (info.region !== want.region) problems.push(`${build.name}: 지역 ${info.region}, 목록은 ${want.region}`);
  if ((info.variant ?? null) !== want.variant) problems.push(`${build.name}: 변형 ${info.variant ?? null}, 인자는 ${want.variant}`);
  if (info.chunk_m !== want.chunk_m) problems.push(`${build.name}: 조각 ${info.chunk_m} m, 인자는 ${want.chunk_m} m`);
  return problems;
}
