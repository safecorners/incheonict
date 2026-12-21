import { ISO_TURN_MS } from './camera-fit.js';

export const PERF_TARGET_FPS = 50;
const SLOW_FRAME_MS = 50;

const intervals = (times) => times.slice(1).map((t, i) => t - times[i]);
const ascending = (values) => [...values].sort((a, b) => a - b);

function median(values) {
  if (!values.length) return null;
  const sorted = ascending(values);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function p95(values) {
  if (!values.length) return null;
  return ascending(values)[Math.min(values.length - 1, Math.ceil(values.length * 0.95) - 1)];
}

export function summarizeFrames(times) {
  if (times.length < 2) throw new Error('프레임이 2개 이상 있어야 잴 수 있습니다');
  const dt = intervals(times);
  const total_ms = times.at(-1) - times[0];
  const avgFps = (dt.length * 1000) / total_ms;
  return {
    frames: dt.length,
    duration_s: total_ms / 1000,
    avgFps,
    avg_ms: total_ms / dt.length,
    p95_ms: p95(dt),
    max_ms: ascending(dt).at(-1),
    slowFrames: dt.filter((d) => d > SLOW_FRAME_MS).length,
    pass: avgFps >= PERF_TARGET_FPS,
  };
}

export function rotateSpeedFor(duration_s) {
  return 60 / duration_s;
}

export const medianInterval = (times) => median(intervals(times));

export const FIRST_LAP_S = 2;

function recordUntil(finished, requestFrame, onFrame = () => {}) {
  return new Promise((resolve) => {
    const times = [];
    const step = (now) => {
      times.push(now);
      const elapsed_ms = now - times[0];
      onFrame(elapsed_ms);
      if (finished(elapsed_ms)) resolve(times);
      else requestFrame(step);
    };
    requestFrame(step);
  });
}

const recordFrames = (duration_ms, requestFrame, onFrame) => recordUntil((elapsed_ms) => elapsed_ms >= duration_ms, requestFrame, onFrame);

const nextFrameOf = (fn) => requestAnimationFrame(fn);
const IDLE_WARMUP_MS = 1500;

export async function runPerf({ controls, warmup_ms = IDLE_WARMUP_MS, duration_s = 10, warmupLap_s = FIRST_LAP_S, requestFrame = nextFrameOf }) {
  const idle = await recordFrames(warmup_ms, requestFrame);
  const prev = { autoRotate: controls.autoRotate, speed: controls.autoRotateSpeed };
  controls.autoRotate = true;
  controls.autoRotateSpeed = rotateSpeedFor(warmupLap_s);
  const firstLap = await recordFrames(warmupLap_s * 1000, requestFrame);
  controls.autoRotateSpeed = rotateSpeedFor(duration_s);
  const measured = await recordFrames(duration_s * 1000, requestFrame);
  controls.autoRotate = prev.autoRotate;
  controls.autoRotateSpeed = prev.speed;
  return { rotation: summarizeFrames(measured), firstLap: summarizeFrames(firstLap), idleFrame_ms: medianInterval(idle) };
}

export const ISO_PERF_TURNS = 24;
export const ISO_PERF_INTERVAL_MS = ISO_TURN_MS;
const TURNS_PER_LAP = 4;

export async function runIsoPerf({ turn, warmup_ms = IDLE_WARMUP_MS, requestFrame = nextFrameOf }) {
  const recordTurns = (count) => {
    let turned = 0;
    return recordFrames(count * ISO_PERF_INTERVAL_MS, requestFrame, (elapsed_ms) => {
      if (turned === count || elapsed_ms < turned * ISO_PERF_INTERVAL_MS) return;
      turned++;
      turn('cw');
    });
  };
  const idle = await recordFrames(warmup_ms, requestFrame);
  const firstLap = await recordTurns(TURNS_PER_LAP);
  const measured = await recordTurns(ISO_PERF_TURNS);
  return { rotation: summarizeFrames(measured), firstLap: summarizeFrames(firstLap), idleFrame_ms: medianInterval(idle) };
}

export const STILL_PERF_ROUNDS = 5;
const SETTLED_WATCH_MS = 1000;
const DEVELOP_LIMIT_MS = 15000;

async function developOnce({ develop, redevelop, limit_ms, requestFrame }) {
  let developingFrom_ms = null;
  const settled = () => develop.phase() === 'settled';
  const times = await recordUntil((elapsed_ms) => settled() || elapsed_ms >= limit_ms, requestFrame, (elapsed_ms) => {
    if (elapsed_ms === 0) redevelop();
    if (develop.phase() === 'developing') developingFrom_ms ??= elapsed_ms;
  });
  const developed_ms = times.at(-1) - times[0];
  return settled() ? { developed_ms, developing_ms: developed_ms - developingFrom_ms } : null;
}

export async function runStillPerf({
  develop, redevelop, sampleTimes, renderCount,
  warmup_ms = IDLE_WARMUP_MS, watch_ms = SETTLED_WATCH_MS, limit_ms = DEVELOP_LIMIT_MS, requestFrame = nextFrameOf,
}) {
  const idle = await recordFrames(warmup_ms, requestFrame);
  const nextDevelop = () => developOnce({ develop, redevelop, limit_ms, requestFrame });
  const works = await nextDevelop();
  const warmupSamples = sampleTimes.length;
  const rounds = [];
  let settledSceneRenders = works ? 0 : null;
  while (works && rounds.length < STILL_PERF_ROUNDS) {
    rounds.push(await nextDevelop());
    const before = renderCount();
    await recordFrames(watch_ms, requestFrame);
    settledSceneRenders += renderCount() - before;
  }
  const measured = sampleTimes.slice(warmupSamples);
  const medianOf = (key) => median(rounds.filter(Boolean).map((round) => round[key]));
  return {
    rotation: null,
    firstLap: null,
    idleFrame_ms: medianInterval(idle),
    still: {
      rounds: rounds.length,
      sample_ms: { median: median(measured), p95: p95(measured) },
      developed_ms: medianOf('developed_ms'),
      developing_ms: medianOf('developing_ms'),
      settledSceneRenders,
    },
  };
}

export function timeSamples({ develop, drawInfo, finishGpu, now = () => performance.now() }) {
  const sampleTimes = [];
  let lastDrawn = null;
  return {
    sampleTimes,
    lastDrawn: () => lastDrawn,
    frame(options) {
      if (develop.phase() === 'developing') finishGpu();
      const taken = develop.samples();
      const start = now();
      develop.frame(options);
      if (develop.samples() <= taken) return;
      finishGpu();
      sampleTimes.push(now() - start);
      lastDrawn = { calls: drawInfo.calls, triangles: drawInfo.triangles };
    },
  };
}

export function gpuWaiter(gl) {
  const pixel = new Uint8Array(4);
  return () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
}

export function loadingMetrics(marks) {
  const stages = {};
  const blocks = {};
  for (const { name, startTime } of marks) {
    if (/^stage-\d$/.test(name) || name === 'ready') stages[name] = startTime;
    else if (name.startsWith('block:')) blocks[name.slice(6)] = startTime;
  }
  const times = Object.values(blocks);
  const lastBlock_ms = times.length ? Math.max(...times) : null;
  return {
    stages, blocks, lastBlock_ms,
    stage1BeforeLastBlock: stages['stage-1'] != null && lastBlock_ms != null ? stages['stage-1'] < lastBlock_ms : null,
  };
}

export function summarizeLongTasks(tasks, readyAt) {
  if (!tasks) return null;
  const sum = (list) => ({ count: list.length, total_ms: list.reduce((s, t) => s + t.duration, 0) });
  const before = tasks.filter((t) => t.startTime < readyAt);
  const after = tasks.filter((t) => t.startTime >= readyAt);
  return {
    ...sum(tasks),
    max_ms: tasks.length ? Math.max(...tasks.map((t) => t.duration)) : 0,
    beforeReady: sum(before),
    afterReady: sum(after),
  };
}

export function gpuBufferBytes(objects) {
  const seen = new Set();
  let bytes = 0;
  const add = (array) => {
    if (!array || seen.has(array)) return;
    seen.add(array);
    bytes += array.byteLength;
  };
  for (const o of objects) {
    const g = o.geometry;
    if (g) {
      for (const attr of Object.values(g.attributes ?? {})) add(attr.array ?? attr.data?.array);
      add(g.index?.array);
    }
    add(o.instanceMatrix?.array);
    add(o.instanceColor?.array);
  }
  return bytes;
}

export const NEAR_VIEW_DISTANCE_M = 2000;

export const PERF_VIEWS = ['fit', 'near', 'iso', 'still'];

export function perfRequest(hash) {
  if (hash === '#perf') return { view: 'fit' };
  if (hash === '#perf:near') return { view: 'near', distance_m: NEAR_VIEW_DISTANCE_M };
  if (hash === '#perf:iso') return { view: 'iso' };
  if (hash === '#perf:still') return { view: 'still' };
  return null;
}

export const perfHash = (view) => (view === 'fit' ? '#perf' : `#perf:${view}`);

export function viewToOpen(chosen, perfRun) {
  if (!perfRun) return chosen;
  return perfRun.view === 'iso' ? 'iso' : 'perspective';
}

export function createStopwatch(now = () => performance.now()) {
  const totals = {};
  const add = (label, ms) => { totals[label] = (totals[label] ?? 0) + ms; };
  return {
    add,
    time(label, fn) {
      const start = now();
      try {
        return fn();
      } finally {
        add(label, now() - start);
      }
    },
    totals: () => ({ ...totals }),
  };
}
