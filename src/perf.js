import { ISO_TURN_MS } from './camera-fit.js';

export const PERF_TARGET_FPS = 50;
const SLOW_FRAME_MS = 50;

export function summarizeFrames(times) {
  if (times.length < 2) throw new Error('프레임이 2개 이상 있어야 잴 수 있습니다');
  const dt = [];
  for (let i = 1; i < times.length; i++) dt.push(times[i] - times[i - 1]);
  const total_ms = times.at(-1) - times[0];
  const sorted = [...dt].sort((a, b) => a - b);
  const avgFps = (dt.length * 1000) / total_ms;
  return {
    frames: dt.length,
    duration_s: total_ms / 1000,
    avgFps,
    avg_ms: total_ms / dt.length,
    p95_ms: sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)],
    max_ms: sorted.at(-1),
    slowFrames: dt.filter((d) => d > SLOW_FRAME_MS).length,
    pass: avgFps >= PERF_TARGET_FPS,
  };
}

export function rotateSpeedFor(duration_s) {
  return 60 / duration_s;
}

export function medianInterval(times) {
  const dt = [];
  for (let i = 1; i < times.length; i++) dt.push(times[i] - times[i - 1]);
  if (!dt.length) return null;
  dt.sort((a, b) => a - b);
  const mid = Math.floor(dt.length / 2);
  return dt.length % 2 ? dt[mid] : (dt[mid - 1] + dt[mid]) / 2;
}

export const FIRST_LAP_S = 2;

function recordFrames(duration_ms, requestFrame, onFrame = () => {}) {
  return new Promise((resolve) => {
    const times = [];
    const step = (now) => {
      times.push(now);
      onFrame(now - times[0]);
      if (now - times[0] < duration_ms) requestFrame(step);
      else resolve(times);
    };
    requestFrame(step);
  });
}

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

export const PERF_VIEWS = ['fit', 'near', 'iso'];

export function perfRequest(hash) {
  if (hash === '#perf') return { view: 'fit' };
  if (hash === '#perf:near') return { view: 'near', distance_m: NEAR_VIEW_DISTANCE_M };
  if (hash === '#perf:iso') return { view: 'iso' };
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
