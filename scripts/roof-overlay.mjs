import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ROOT, runMain } from './lib/common.mjs';
import { loadRegion, DEFAULT_REGION } from './lib/region.mjs';
import { openTiff } from './lib/tiff.mjs';
import { writePng } from './lib/png.mjs';
import { sheetImageOrigin, sheetEpsg5186Bounds, ORTHO_PIXEL_SIZE_M } from './lib/ngii-sheet.mjs';
import { orthoTiffName, toEpsg5186Rings, EXCLUSION_LABELS } from './process/roof-colors.mjs';
import { THEME } from '../src/theme.js';

export const DEFAULT_SCALE_M = 0.5;
export const OUTLINE_THICKNESS_PX = 2;
export const JUDGEMENT_ORDER = ['unjudged', 'extracted', 'insufficientSamples', 'suspectedMasking'];
export const JUDGEMENT_LABELS = Object.freeze({
  extracted: '색 뽑음',
  suspectedMasking: EXCLUSION_LABELS.suspectedMasking,
  insufficientSamples: EXCLUSION_LABELS.insufficientSamples,
  unjudged: '판정 없음(이미지 밖·대상 아님)',
});
export const SWATCH_BLOCK_PX = 64;
export const SWATCH_GAP_PX = 8;

const OUTPUT_DIR = join(ROOT, 'docs', 'perf', 'screens', 'v4');
const BOX_PREFILTER_MARGIN_M = 300;
const SCALE_TOLERANCE = 1e-9;
const HEX_COLOR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

function flagValue(args, i, name) {
  const value = args[i + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${name} 뒤에 값이 필요합니다`);
  return value;
}

function parseScale(text) {
  const scale = text.trim() === '' ? Number.NaN : Number(text);
  const ratio = scale / ORTHO_PIXEL_SIZE_M;
  if (!(scale > 0) || Math.abs(ratio - Math.round(ratio)) > SCALE_TOLERANCE) {
    throw new Error(`--scale은 ${ORTHO_PIXEL_SIZE_M} m의 정수배(m/픽셀)여야 합니다 (받은 것 ${JSON.stringify(text)})`);
  }
  return scale;
}

export function parseOverlayArgs(args) {
  const options = { area: null, scale: DEFAULT_SCALE_M, swatches: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const [name, inline] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    if (name === '--swatches' && inline === undefined) options.swatches = true;
    else if (name === '--area') options.area = inline ?? flagValue(args, i++, '--area');
    else if (name === '--scale') options.scale = parseScale(inline ?? flagValue(args, i++, '--scale'));
    else throw new Error(`알 수 없는 인자: ${arg}`);
  }
  if (options.area === '') throw new Error('--area 뒤에 값이 필요합니다');
  if (options.area === null && !options.swatches) throw new Error('--area 또는 --swatches가 필요합니다');
  return options;
}

export function overlayArea(config, name) {
  const areas = config?.overlay?.areas;
  if (!areas) throw new Error('지역 설정에 experiments.roofColor.overlay.areas가 없습니다');
  if (!Object.hasOwn(areas, name)) throw new Error(`알 수 없는 구역: ${name} (가능: ${Object.keys(areas).join(', ')})`);
  return areas[name];
}

export function judgementIndex(doc) {
  const index = new Map(doc.colors.map(({ id }) => [id, 'extracted']));
  for (const reason of ['insufficientSamples', 'suspectedMasking']) {
    for (const id of doc.excluded?.[reason] ?? []) index.set(id, reason);
  }
  return index;
}

export function outputSize(box, scale) {
  return { width: Math.ceil((box.maxE - box.minE) / scale), height: Math.ceil((box.maxN - box.minN) / scale) };
}

export function toOutputPixel(box, scale, [e, n]) {
  return [(e - box.minE) / scale, (box.maxN - n) / scale];
}

function imageContains(sheet, [e, n]) {
  const col = (e - sheet.origin.e) / ORTHO_PIXEL_SIZE_M;
  const row = (sheet.origin.n - n) / ORTHO_PIXEL_SIZE_M;
  return col >= 0 && col < sheet.width && row >= 0 && row < sheet.height;
}

function boundsContain(bounds, [e, n]) {
  return e >= bounds.minE && e <= bounds.maxE && n >= bounds.minN && n <= bounds.maxN;
}

function sheetForPoint(sheets, point) {
  const containing = sheets.filter((sheet) => imageContains(sheet, point));
  return containing.find((sheet) => boundsContain(sheet.sheetBounds, point)) ?? containing[0] ?? null;
}

function sourceWindow(box, sheet) {
  const colStart = Math.max(0, Math.floor((box.minE - sheet.origin.e) / ORTHO_PIXEL_SIZE_M));
  const colEnd = Math.min(sheet.width, Math.ceil((box.maxE - sheet.origin.e) / ORTHO_PIXEL_SIZE_M));
  const rowStart = Math.max(0, Math.floor((sheet.origin.n - box.maxN) / ORTHO_PIXEL_SIZE_M));
  const rowEnd = Math.min(sheet.height, Math.ceil((sheet.origin.n - box.minN) / ORTHO_PIXEL_SIZE_M));
  return colStart < colEnd && rowStart < rowEnd ? { rowStart, rowEnd, colStart, colEnd } : null;
}

function averageSourceBlock(window, origin, [cornerE, cornerN], factor, out, at) {
  const colStart = Math.floor((cornerE - origin.e) / ORTHO_PIXEL_SIZE_M);
  const rowStart = Math.floor((origin.n - cornerN) / ORTHO_PIXEL_SIZE_M);
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let row = Math.max(rowStart, window.rowStart); row < Math.min(rowStart + factor, window.rowStart + window.height); row++) {
    for (let col = Math.max(colStart, window.colStart); col < Math.min(colStart + factor, window.colStart + window.width); col++) {
      const i = ((row - window.rowStart) * window.width + (col - window.colStart)) * 3;
      r += window.data[i];
      g += window.data[i + 1];
      b += window.data[i + 2];
      count++;
    }
  }
  if (count === 0) return false;
  out[at] = Math.round(r / count);
  out[at + 1] = Math.round(g / count);
  out[at + 2] = Math.round(b / count);
  return true;
}

export function composeOrtho(box, scale, sheets, readWindow, outsideRgb) {
  const { width, height } = outputSize(box, scale);
  const factor = Math.round(scale / ORTHO_PIXEL_SIZE_M);
  const windows = new Map();
  for (const sheet of sheets) {
    const window = sourceWindow(box, sheet);
    if (window) windows.set(sheet, readWindow(sheet, window));
  }
  const readSheets = [...windows.keys()];
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 3;
      const sheet = sheetForPoint(readSheets, [box.minE + (x + 0.5) * scale, box.maxN - (y + 0.5) * scale]);
      if (!sheet || !averageSourceBlock(windows.get(sheet), sheet.origin, [box.minE + x * scale, box.maxN - y * scale], factor, data, at)) data.set(outsideRgb, at);
    }
  }
  return { width, height, data };
}

function stampSquare(image, x, y, rgb, thickness) {
  const before = Math.floor((thickness - 1) / 2);
  for (let dy = -before; dy < thickness - before; dy++) {
    for (let dx = -before; dx < thickness - before; dx++) {
      const px = x + dx;
      const py = y + dy;
      if (px >= 0 && px < image.width && py >= 0 && py < image.height) image.data.set(rgb, (py * image.width + px) * 3);
    }
  }
}

function drawLine(image, [x0, y0], [x1, y1], rgb, thickness) {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const stepX = x0 < x1 ? 1 : -1;
  const stepY = y0 < y1 ? 1 : -1;
  let error = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    stampSquare(image, x, y, rgb, thickness);
    if (x === x1 && y === y1) return;
    const doubled = 2 * error;
    if (doubled >= dy) {
      error += dy;
      x += stepX;
    }
    if (doubled <= dx) {
      error += dx;
      y += stepY;
    }
  }
}

export function drawRing(image, points, rgb, thickness) {
  const pixels = points.map(([x, y]) => [Math.floor(x), Math.floor(y)]);
  for (let i = 0; i < pixels.length; i++) drawLine(image, pixels[i], pixels[(i + 1) % pixels.length], rgb, thickness);
}

function ringBounds(ring) {
  const eastings = ring.map(([e]) => e);
  const northings = ring.map(([, n]) => n);
  return { minE: Math.min(...eastings), maxE: Math.max(...eastings), minN: Math.min(...northings), maxN: Math.max(...northings) };
}

export function buildingsInBox(buildings, box) {
  return buildings.filter(({ rings }) => {
    const b = ringBounds(rings[0]);
    return b.minE < box.maxE && b.maxE > box.minE && b.minN < box.maxN && b.maxN > box.minN;
  });
}

function centerInBox({ rings }, box) {
  const b = ringBounds(rings[0]);
  const e = (b.minE + b.maxE) / 2;
  const n = (b.minN + b.maxN) / 2;
  return e >= box.minE && e < box.maxE && n >= box.minN && n < box.maxN;
}

export function countJudgements(buildings, box, index) {
  const counts = Object.fromEntries(JUDGEMENT_ORDER.map((name) => [name, 0]));
  for (const building of buildings) if (centerInBox(building, box)) counts[index.get(building.id) ?? 'unjudged']++;
  return counts;
}

export function drawBuildings(image, box, scale, buildings, index, colors, thickness = OUTLINE_THICKNESS_PX) {
  for (const judgement of JUDGEMENT_ORDER) {
    for (const building of buildings) {
      if ((index.get(building.id) ?? 'unjudged') !== judgement) continue;
      for (const ring of building.rings) drawRing(image, ring.map((point) => toOutputPixel(box, scale, point)), colors[judgement], thickness);
    }
  }
}

export function hexToRgb(hex) {
  const match = HEX_COLOR.exec(hex);
  if (!match) throw new Error(`색은 #rrggbb여야 합니다 (받은 것 ${JSON.stringify(hex)})`);
  return match.slice(1).map((part) => parseInt(part, 16));
}

export function swatchRows(doc, sampleIds) {
  const byId = new Map(doc.colors.map(({ id, rgb }) => [id, rgb]));
  const samples = sampleIds.map((id) => {
    if (!byId.has(id)) throw new Error(`견본 건물 ${id}의 색이 roof-colors.json에 없습니다`);
    return byId.get(id);
  });
  return [doc.meta.paletteSeed, samples];
}

export function swatchImage(rows, { block = SWATCH_BLOCK_PX, gap = SWATCH_GAP_PX, background }) {
  const columns = Math.max(...rows.map((row) => row.length));
  const width = gap + columns * (block + gap);
  const height = gap + rows.length * (block + gap);
  const data = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) data.set(background, i * 3);
  rows.forEach((row, r) => row.forEach((rgb, c) => {
    const left = gap + c * (block + gap);
    const top = gap + r * (block + gap);
    for (let y = top; y < top + block; y++) for (let x = left; x < left + block; x++) data.set(rgb, (y * width + x) * 3);
  }));
  return { width, height, data };
}

function judgementColors() {
  return Object.fromEntries(Object.entries(THEME.diagnostics.roofJudgement).map(([name, hex]) => [name, hexToRgb(hex)]));
}

function openSheets(config) {
  return config.sheets.map((sheet) => {
    const tiff = openTiff(join(ROOT, config.orthoDir, orthoTiffName(sheet, config.captureYear)));
    return { sheet, tiff, origin: sheetImageOrigin(sheet), width: tiff.width, height: tiff.height, sheetBounds: sheetEpsg5186Bounds(sheet) };
  });
}

async function readProcessedJson(region, name) {
  return JSON.parse(await readFile(join(ROOT, 'maps', 'processed', region.id, name), 'utf8'));
}

async function buildingsNear(region, box) {
  const near = (e, n) => e > box.minE - BOX_PREFILTER_MARGIN_M && e < box.maxE + BOX_PREFILTER_MARGIN_M
    && n > box.minN - BOX_PREFILTER_MARGIN_M && n < box.maxN + BOX_PREFILTER_MARGIN_M;
  const { buildings } = await readProcessedJson(region, 'buildings.json');
  const nearby = buildings.filter((b) => near(...toEpsg5186Rings({ ring: [b.ring[0]] })[0][0]));
  return buildingsInBox(nearby.map((b) => ({ id: b.id, rings: toEpsg5186Rings(b) })), box);
}

const formatBytes = (bytes) => `${bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MiB` : `${(bytes / 1024).toFixed(1)} KiB`} (${bytes.toLocaleString('en-US')} B)`;

async function writeOverlay(region, config, doc, areaName, scale) {
  const box = overlayArea(config, areaName);
  const sheets = openSheets(config);
  let image;
  try {
    image = composeOrtho(box, scale, sheets, (sheet, window) => sheet.tiff.readWindow(window), hexToRgb(THEME.diagnostics.outsideImage));
  } finally {
    for (const sheet of sheets) sheet.tiff.close();
  }
  const buildings = await buildingsNear(region, box);
  const index = judgementIndex(doc);
  drawBuildings(image, box, scale, buildings, index, judgementColors());
  const path = join(OUTPUT_DIR, `overlay-${areaName}.png`);
  const bytes = await writePng(path, image);
  const counts = countJudgements(buildings, box, index);
  console.log(`✔ ${path.slice(ROOT.length + 1)}: ${image.width} × ${image.height} px, ${scale} m/px, ${formatBytes(bytes)}`);
  console.log(`  상자 E ${box.minE}~${box.maxE}, N ${box.minN}~${box.maxN}`);
  console.log(`  중심이 상자 안인 건물 ${Object.values(counts).reduce((a, b) => a + b, 0)}동: ${JUDGEMENT_ORDER.map((name) => `${JUDGEMENT_LABELS[name]} ${counts[name]}`).join(', ')}`);
}

async function writeSwatches(config, doc) {
  const rows = swatchRows(doc, config.overlay?.swatchBuildings ?? []);
  const path = join(OUTPUT_DIR, 'swatches.png');
  const image = swatchImage(rows, { background: hexToRgb(THEME.diagnostics.swatchBackground) });
  const bytes = await writePng(path, image);
  console.log(`✔ ${path.slice(ROOT.length + 1)}: ${image.width} × ${image.height} px, ${formatBytes(bytes)} (윗줄 팔레트 출발값 ${rows[0].length}색, 아랫줄 견본 건물 ${rows[1].length}동)`);
}

async function main(args) {
  const options = parseOverlayArgs(args);
  const region = await loadRegion(DEFAULT_REGION);
  const config = region.experiments?.roofColor;
  if (!config) throw new Error('지역 설정에 experiments.roofColor가 없습니다');
  const doc = await readProcessedJson(region, 'roof-colors.json');
  if (options.area !== null) await writeOverlay(region, config, doc, options.area, options.scale);
  if (options.swatches) await writeSwatches(config, doc);
}

if (import.meta.main) runMain(main);
