const TRUE_HEIGHT_WITHIN_M = 8000;
const TALLEST_FROM_M = 20000;
const TALLEST_SCALE = 3;
const STEPS_PER_UNIT = 10;

export function reliefScale(distance_m) {
  const share = Math.min(1, Math.max(0, Math.log(distance_m / TRUE_HEIGHT_WITHIN_M) / Math.log(TALLEST_FROM_M / TRUE_HEIGHT_WITHIN_M)));
  return Math.round((1 + (TALLEST_SCALE - 1) * share) * STEPS_PER_UNIT) / STEPS_PER_UNIT;
}

export const reliefNotice = (scale) => (scale === 1 ? null : `멀리서 보는 동안 건물 높이 ×${scale}`);
