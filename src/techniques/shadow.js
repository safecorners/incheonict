export const SHADOW_MAP_SIZE = 4096;
const GROUND_SPREAD = 1.6;
const SIZE_STEPS_PER_DOUBLING = 2;
const SNAP_CELLS = 16;
const LIGHT_DISTANCE_IN_HALF_SIZES = 4;
const DEPTH_REACH_IN_HALF_SIZES = 3;
const NORMAL_BIAS_TEXELS = 1;

const roundUpToStep = (value) => 2 ** (Math.ceil(Math.log2(value) * SIZE_STEPS_PER_DOUBLING) / SIZE_STEPS_PER_DOUBLING);
const snapTo = (value, step) => Math.round(value / step) * step;

export function fitSunShadow({ target, viewDistance_m, fov_deg, aspect, sunPosition }) {
  const visibleHalfWidth_m = viewDistance_m * Math.tan((fov_deg * Math.PI) / 360) * Math.max(1, aspect);
  const halfSize_m = roundUpToStep(visibleHalfWidth_m * GROUND_SPREAD);
  const snap_m = (2 * halfSize_m) / SNAP_CELLS;
  const center = [snapTo(target[0], snap_m), 0, snapTo(target[2], snap_m)];
  const sunLength = Math.hypot(...sunPosition);
  const lightDistance_m = LIGHT_DISTANCE_IN_HALF_SIZES * halfSize_m;
  return {
    target: center,
    position: center.map((v, i) => v + (sunPosition[i] / sunLength) * lightDistance_m),
    halfSize_m,
    near: lightDistance_m - DEPTH_REACH_IN_HALF_SIZES * halfSize_m,
    far: lightDistance_m + DEPTH_REACH_IN_HALF_SIZES * halfSize_m,
    snap_m,
    normalBias_m: (NORMAL_BIAS_TEXELS * 2 * halfSize_m) / SHADOW_MAP_SIZE,
  };
}
