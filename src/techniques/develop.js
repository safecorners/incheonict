import { easeInOut } from '../camera-fit.js';

export const STILL_BEFORE_DEVELOP_MS = 150;
export const SAMPLE_COUNT = 64;
export const FIRST_SHOWN_SAMPLES = 8;
export const DEVELOP_FADE_MS = 250;
export const LOWEST_SKY_ELEVATION_DEG = 15;

const PLASTIC_NUMBER = 1.324717957244746;
const R2_STEPS = [1 / PLASTIC_NUMBER, 1 / PLASTIC_NUMBER ** 2];
const SUN_STRIDE = 177;
const SKY_STRIDE = 170;
const RAD = Math.PI / 180;

const fraction = (value) => value - Math.floor(value);
const r2Point = (n) => R2_STEPS.map((step) => fraction(0.5 + step * n));

export const pixelPoint = (index) => r2Point(index + 1);
export const sunPoint = (index) => r2Point((index + 1) * SUN_STRIDE);
export const skyPoint = (index) => r2Point((index + 1) * SKY_STRIDE);

function mirroredBits(index) {
  let mirrored = 0;
  for (let rest = index, share = 0.5; rest > 0; rest = Math.floor(rest / 2), share /= 2) mirrored += (rest % 2) * share;
  return mirrored;
}

export const dayPoint = (index) => mirroredBits(index) + 0.5 / SAMPLE_COUNT;

export const subpixelOffset = (index) => pixelPoint(index).map((v) => v - 0.5);

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => v.map((c) => c / Math.hypot(...v));

export function sunSample(index, sunDirection, radius_deg) {
  const [area, turn] = sunPoint(index);
  const reach = Math.tan(radius_deg * RAD) * Math.sqrt(area);
  const across = unit(cross([0, 1, 0], sunDirection));
  const upward = cross(sunDirection, across);
  const [a, u] = [reach * Math.cos(2 * Math.PI * turn), reach * Math.sin(2 * Math.PI * turn)];
  return unit(sunDirection.map((c, i) => c + across[i] * a + upward[i] * u));
}

const LOWEST_SKY_SINE = Math.sin(LOWEST_SKY_ELEVATION_DEG * RAD);
const LOWEST_SKY_COSINE = Math.cos(LOWEST_SKY_ELEVATION_DEG * RAD);

export function skySample(index) {
  const [share, turn] = skyPoint(index);
  const sine = LOWEST_SKY_SINE + (1 - LOWEST_SKY_SINE) * share;
  const cosine = Math.sqrt(1 - sine * sine);
  return [cosine * Math.cos(2 * Math.PI * turn), sine, cosine * Math.sin(2 * Math.PI * turn)];
}

const MEAN_SKY_SINE = (1 + LOWEST_SKY_SINE) / 2;
const MEAN_SKY_COSINE = (Math.PI / 4 - (LOWEST_SKY_SINE * LOWEST_SKY_COSINE + LOWEST_SKY_ELEVATION_DEG * RAD) / 2) / (1 - LOWEST_SKY_SINE);
const HEMISPHERE_SKY_SHARE_ON_WALL = 0.5;
const SAMPLED_SKY_SHARE_ON_WALL = MEAN_SKY_COSINE / Math.PI / MEAN_SKY_SINE;

export const SKY_LIGHT_PER_HEMISPHERE = 1 / MEAN_SKY_SINE;
export const WALL_FILL_PER_SKY = (HEMISPHERE_SKY_SHARE_ON_WALL - SAMPLED_SKY_SHARE_ON_WALL) / HEMISPHERE_SKY_SHARE_ON_WALL;

export const sampleWeight = (index) => 1 / (index + 1);

export const MOVING = Object.freeze({ phase: 'moving', since_ms: null, samples: 0, sample: null, shownAt_ms: null, fade: 0 });

const fadeAt = (shownAt_ms, now_ms) => (shownAt_ms === null ? 0 : easeInOut(Math.min(1, (now_ms - shownAt_ms) / DEVELOP_FADE_MS)));

export function advanceDevelop(state, { now_ms, moving, available }) {
  if (moving || !available) return { ...MOVING, since_ms: now_ms };
  if (state.phase === 'settled') return state;
  if (state.phase === 'moving') {
    const since_ms = state.since_ms ?? now_ms;
    const waited = now_ms - since_ms >= STILL_BEFORE_DEVELOP_MS;
    return { ...MOVING, since_ms, phase: waited ? 'developing' : 'moving' };
  }
  if (state.samples === SAMPLE_COUNT && state.fade === 1) return { ...state, phase: 'settled', sample: null };
  const sample = state.samples < SAMPLE_COUNT ? state.samples : null;
  const samples = sample === null ? state.samples : state.samples + 1;
  const shownAt_ms = state.shownAt_ms ?? (samples >= FIRST_SHOWN_SAMPLES ? now_ms : null);
  return { ...state, sample, samples, shownAt_ms, fade: fadeAt(shownAt_ms, now_ms) };
}
