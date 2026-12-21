export const SHADOW_MAP_SIZE = 4096;
const GROUND_SPREAD = 1.6;
const SIZE_STEPS_PER_DOUBLING = 2;
const SNAP_CELLS = 16;
const LIGHT_DISTANCE_IN_HALF_SIZES = 4;
const DEPTH_REACH_IN_HALF_SIZES = 3;
const NORMAL_BIAS_TEXELS = 1;
const LOWEST_SUN_SINE_FOR_BIAS = 0.45;

const roundUpToStep = (value) => 2 ** (Math.ceil(Math.log2(value) * SIZE_STEPS_PER_DOUBLING) / SIZE_STEPS_PER_DOUBLING);
const snapTo = (value, step) => Math.round(value / step) * step;
const unit = (v) => v.map((c) => c / Math.hypot(...v));
const lowSunBias = (sineOfElevation) => 1 / Math.max(LOWEST_SUN_SINE_FOR_BIAS, sineOfElevation);

export function fitSunShadow({ target, viewDistance_m, fov_deg, aspect, sunPosition, mapSize = SHADOW_MAP_SIZE }) {
  const visibleHalfWidth_m = viewDistance_m * Math.tan((fov_deg * Math.PI) / 360) * Math.max(1, aspect);
  const halfSize_m = roundUpToStep(visibleHalfWidth_m * GROUND_SPREAD);
  const snap_m = (2 * halfSize_m) / SNAP_CELLS;
  const center = [snapTo(target[0], snap_m), 0, snapTo(target[2], snap_m)];
  const sunDirection = unit(sunPosition);
  const lightDistance_m = LIGHT_DISTANCE_IN_HALF_SIZES * halfSize_m;
  return {
    target: center,
    sunDirection,
    position: center.map((v, i) => v + sunDirection[i] * lightDistance_m),
    halfSize_m,
    near: lightDistance_m - DEPTH_REACH_IN_HALF_SIZES * halfSize_m,
    far: lightDistance_m + DEPTH_REACH_IN_HALF_SIZES * halfSize_m,
    snap_m,
    normalBias_m: (NORMAL_BIAS_TEXELS * lowSunBias(sunDirection[1]) * 2 * halfSize_m) / mapSize,
  };
}
