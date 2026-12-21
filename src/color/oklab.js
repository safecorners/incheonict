const BYTE_MAX = 255;

export function srgbByteToLinear(byte) {
  const c = byte / BYTE_MAX;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgbByte(linear) {
  const c = linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.min(BYTE_MAX, Math.max(0, Math.round(c * BYTE_MAX)));
}

export function linearToOklab([r, g, b]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToLinear([lightness, a, b]) {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export const srgbToOklab = (color) => linearToOklab(color.map(srgbByteToLinear));
export const oklabToSrgb = (lab) => oklabToLinear(lab).map(linearToSrgbByte);

export function oklchToLinear([lightness, chroma, hue_deg]) {
  const hue = (hue_deg * Math.PI) / 180;
  return oklabToLinear([lightness, chroma * Math.cos(hue), chroma * Math.sin(hue)]);
}

function median(values) {
  const sorted = [...values].sort((x, y) => x - y);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function medianColor(samples) {
  if (samples.length === 0) return null;
  const labs = samples.map(srgbToOklab);
  return oklabToSrgb([0, 1, 2].map((channel) => median(labs.map((lab) => lab[channel]))));
}

function squaredDistance(p, q) {
  return (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
}

function nearestIndex(point, centers) {
  let best = -1;
  let bestDistance = Infinity;
  centers.forEach((center, i) => {
    const d = squaredDistance(point, center);
    if (d < bestDistance) {
      best = i;
      bestDistance = d;
    }
  });
  return best;
}

export function nearestPaletteIndex(color, palette) {
  return nearestIndex(srgbToOklab(color), palette.map(srgbToOklab));
}

export function wallTone(color, { lighten, chroma }) {
  const [l, a, b] = srgbToOklab(color);
  return oklabToSrgb([l + (1 - l) * lighten, a * chroma, b * chroma]);
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 1831565813) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function distinctColors(colors) {
  return [...new Map(colors.map((c) => [c.join(','), c])).values()];
}

function pickWeighted(weights, random) {
  const total = weights.reduce((sum, w) => sum + w, 0);
  let target = random() * total;
  for (let i = 0; i < weights.length; i++) {
    target -= weights[i];
    if (target < 0 && weights[i] > 0) return i;
  }
  return weights.findLastIndex((w) => w > 0);
}

function kMeansPlusPlusCenters(points, k, random) {
  const centers = [points[Math.floor(random() * points.length)]];
  while (centers.length < k) {
    const weights = points.map((p) => Math.min(...centers.map((c) => squaredDistance(p, c))));
    centers.push(points[pickWeighted(weights, random)]);
  }
  return centers;
}

function meanOf(points) {
  return [0, 1, 2].map((channel) => points.reduce((sum, p) => sum + p[channel], 0) / points.length);
}

export function kMeansColors(colors, { k, seed, maxIterations = 50 }) {
  const distinct = distinctColors(colors);
  if (distinct.length <= k) return distinct.map((c) => [...c]);
  const points = colors.map(srgbToOklab);
  let centers = kMeansPlusPlusCenters(points, k, seededRandom(seed));
  let assignment = [];
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const next = points.map((p) => nearestIndex(p, centers));
    if (next.every((cluster, i) => cluster === assignment[i])) break;
    assignment = next;
    centers = centers.map((center, cluster) => {
      const members = points.filter((_, i) => assignment[i] === cluster);
      return members.length ? meanOf(members) : center;
    });
  }
  return centers.map(oklabToSrgb);
}
