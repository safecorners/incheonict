export const STILL_BELOW_PX = 0.15;

const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function apparentMotion_px(before, after, { fov_deg, viewportH_px }) {
  const distance_m = gap(after.eye, after.target);
  const metersPerPx = (2 * distance_m * Math.tan((fov_deg * Math.PI) / 360)) / viewportH_px;
  return Math.max(gap(before.eye, after.eye), gap(before.target, after.target)) / metersPerPx;
}

const sameVector = (a, b) => a.every((v, i) => v === b[i]);

export const samePose = (a, b) => a !== null && sameVector(a.eye, b.eye) && sameVector(a.target, b.target);

export function createMotionWatch({ still_px = STILL_BELOW_PX } = {}) {
  let last = null;
  return {
    moved(pose, lens) {
      const before = last;
      last = pose;
      return before === null || apparentMotion_px(before, pose, lens) > still_px;
    },
  };
}
