import { FIRST_LAP_S, ISO_PERF_TURNS, PERF_TARGET_FPS, STILL_PERF_ROUNDS } from '../perf.js';

const ISO_TURNS_TEXT = `90° 회전 ${ISO_PERF_TURNS}회`;
const WAIT_DETAIL = { iso: `첫 바퀴 + ${ISO_TURNS_TEXT}`, still: `데우기 + 현상 ${STILL_PERF_ROUNDS}회` };
const LAP_WAIT_DETAIL = `첫 바퀴 ${FIRST_LAP_S}초 + 10초 자동 회전`;

export const perfWaitTitle = (view) => `측정 중… (${WAIT_DETAIL[view] ?? LAP_WAIT_DETAIL})`;

const fixed = (value, digits = 1) => (typeof value === 'number' ? value.toFixed(digits) : '—');

function rotationCard(rotation, turned) {
  return {
    title: `평균 ${fixed(rotation.avgFps)} fps · ${rotation.pass ? '통과' : '미달'} (기준 ${PERF_TARGET_FPS} fps)`,
    rows: [
      ['측정', `${fixed(rotation.duration_s)}초 ${turned}, ${rotation.frames}프레임`],
      ['프레임 시간', `p95 ${fixed(rotation.p95_ms)} ms · 최대 ${fixed(rotation.max_ms)} ms · 50 ms 초과 ${rotation.slowFrames}회`],
    ],
  };
}

function stillCard({ rounds, sample_ms, developed_ms, developing_ms, settledSceneRenders }) {
  return {
    title: rounds ? `표본당 ${fixed(sample_ms.median)} ms · 멈춘 뒤 ${fixed(developed_ms, 0)} ms에 완성` : '현상이 꺼져 있어 재지 못했습니다',
    rows: [
      ['측정', `멈춘 화면 현상 ${rounds}회`],
      ['표본당 시간', `중앙값 ${fixed(sample_ms.median)} ms · p95 ${fixed(sample_ms.p95)} ms`],
      ['완성까지', `멈춘 뒤 ${fixed(developed_ms, 0)} ms · 현상 ${fixed(developing_ms, 0)} ms`],
      ['완성 뒤 렌더', `${fixed(settledSceneRenders, 0)}회`],
    ],
  };
}

export function perfResultCard({ view, rotation, still }) {
  if (still) return stillCard(still);
  return rotationCard(rotation, view === 'iso' ? `아이소메트릭 ${ISO_TURNS_TEXT}` : '자동 회전 360°');
}
