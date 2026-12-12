// 성능 측정 모드(#perf): 모든 레이어를 켠 채로 10초 동안 자동 회전하며 rAF 간격으로 프레임 시간을 잰다.
// 로딩 지표(단계 시각, 블록 도착, 긴 작업)와 GPU 버퍼 추정도 여기서 모은다. 순수 함수는 three.js 없이 테스트한다.
// 수치는 반올림하지 않은 원값으로 둔다(SPEC-incheon-perf Code Style).

export const PERF_TARGET_FPS = 50;
const SLOW_FRAME_MS = 50;

// rAF 시각(ms) 목록 → 통계. 평균 fps = 프레임 수 / 전체 시간 (느린 프레임이 그대로 평균에 반영된다).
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

// OrbitControls는 deltaTime을 받으면 초당 (2π/60)·autoRotateSpeed 라디안을 돈다. duration_s에 한 바퀴가 되게.
export function rotateSpeedFor(duration_s) {
  return 60 / duration_s;
}

// rAF 시각 간격의 중앙값. 멈춰 있는 동안 재면 vsync 켬일 때 화면 주사율 주기가 된다(60 Hz ≈ 16.7 ms, 120 Hz ≈ 8.3 ms).
export function medianInterval(times) {
  const dt = [];
  for (let i = 1; i < times.length; i++) dt.push(times[i] - times[i - 1]);
  if (!dt.length) return null;
  dt.sort((a, b) => a - b);
  const mid = Math.floor(dt.length / 2);
  return dt.length % 2 ? dt[mid] : (dt[mid - 1] + dt[mid]) / 2;
}

// 측정 실행: warmup_ms 동안 멈춘 화면의 rAF 간격(idleFrame_ms)을 재고, 자동 회전을 켜 duration_s 동안 rAF 시각을 모은다.
export function runPerf({ controls, warmup_ms = 1500, duration_s = 10 }) {
  return new Promise((resolve) => {
    const idle = [];
    const idleStep = (now) => {
      idle.push(now);
      if (now - idle[0] < warmup_ms) requestAnimationFrame(idleStep);
    };
    requestAnimationFrame(idleStep);
    setTimeout(() => {
      const prev = { autoRotate: controls.autoRotate, speed: controls.autoRotateSpeed };
      controls.autoRotate = true;
      controls.autoRotateSpeed = rotateSpeedFor(duration_s);
      const times = [];
      const step = (now) => {
        times.push(now);
        if (now - times[0] < duration_s * 1000) {
          requestAnimationFrame(step);
          return;
        }
        controls.autoRotate = prev.autoRotate;
        controls.autoRotateSpeed = prev.speed;
        resolve({ rotation: summarizeFrames(times), idleFrame_ms: medianInterval(idle) });
      };
      requestAnimationFrame(step);
    }, warmup_ms);
  });
}

// performance.mark 목록 → 단계(stage-N, ready) 시각과 블록 도착(block:<id>) 시각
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

// Long Tasks API 항목 → 개수·합·최대, 완성(ready) 전후. 관측하지 못했으면 null.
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

// 장면 객체들이 가진 버퍼(정점 속성, 인덱스, 인스턴스 행렬·색) 바이트 합. GPU에 올라가는 양의 추정이다.
// 같은 배열(공유 지오메트리, 인터리브 버퍼)은 한 번만 센다.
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
