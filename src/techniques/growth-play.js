import { UNKNOWN_YEAR_PLATE_M } from '../layers/growth.js';

export const GROWTH_PLAY_MS = 8000;
export const PLAY_FROM_YEAR = 1960;
const RISE_YEARS = 6;
const YEARS_SHARE = 0.9;
const TALLEST_UNKNOWN_M = 200;

export const GROW_FLAG = Object.freeze({
  id: 'grow',
  label: '자라는 도시',
  apply: 'runtime',
  shorthand: false,
  choices: Object.freeze([Object.freeze({ value: 'manual', label: '직접 재생' }), Object.freeze({ value: 'auto', label: '열 때마다 재생' })]),
  default: 'manual',
});

const unknownHeightAt = (progress) => UNKNOWN_YEAR_PLATE_M * (TALLEST_UNKNOWN_M / UNKNOWN_YEAR_PLATE_M) ** progress;

export function growthStep(progress, lastYear) {
  if (progress >= 1) return { growth: null, year: null };
  const yearsDone = Math.min(1, progress / YEARS_SHARE);
  const front = PLAY_FROM_YEAR + (lastYear + RISE_YEARS - PLAY_FROM_YEAR) * yearsDone;
  const unknownDone = Math.max(0, (progress - YEARS_SHARE) / (1 - YEARS_SHARE));
  return {
    growth: { year: front, span_years: RISE_YEARS, unknown_m: unknownHeightAt(unknownDone) },
    year: Math.min(lastYear, Math.floor(front)),
  };
}

export const growthStart = () => growthStep(0, PLAY_FROM_YEAR).growth;

export function createGrowthPlayer({ lastYear, duration_ms, onStep }) {
  let playing = false;
  let start_ms = null;

  function show(progress) {
    const step = growthStep(progress, lastYear);
    playing = step.growth !== null;
    onStep({ ...step, playing });
  }

  return {
    playing: () => playing,
    play() {
      if (duration_ms <= 0) {
        show(1);
        return;
      }
      playing = true;
      start_ms = null;
    },
    stop() { playing = false; },
    update(now_ms) {
      if (!playing) return false;
      start_ms ??= now_ms;
      show((now_ms - start_ms) / duration_ms);
      return true;
    },
  };
}
