// 성능 측정 모드(#perf): 모든 레이어를 켠 채로 10초 동안 자동 회전하며 rAF 간격으로 평균 fps를 잰다.
// summarizeFrames·rotateSpeedFor는 순수 함수라 three.js 없이 테스트한다.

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

// 측정 실행: warmup_ms 기다린 뒤 자동 회전을 켜고 duration_s 동안 rAF 시각을 모은다.
export function runPerf({ controls, warmup_ms = 1500, duration_s = 10 }) {
  return new Promise((resolve) => {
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
        resolve(summarizeFrames(times));
      };
      requestAnimationFrame(step);
    }, warmup_ms);
  });
}
