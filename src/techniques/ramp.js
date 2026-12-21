import { easeInOut } from '../camera-fit.js';

export const LIGHT_UP_MS = 650;

export function createRamp({ duration_ms, apply }) {
  let start_ms = null;
  let done = duration_ms <= 0;
  apply(done ? 1 : 0);
  return {
    update(now_ms) {
      if (done) return false;
      start_ms ??= now_ms;
      const progress = Math.min(1, (now_ms - start_ms) / duration_ms);
      done = progress === 1;
      apply(easeInOut(progress));
      return true;
    },
  };
}
