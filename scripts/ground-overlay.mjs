import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ROOT, runMain } from './lib/common.mjs';
import { loadRegion, DEFAULT_REGION } from './lib/region.mjs';
import { writePng } from './lib/png.mjs';
import { GROUND_CLASSES, GROUND_CLASS_LABELS, NO_DATA_CLASS, decodeGroundClasses, countClasses, classShares } from './process/ground-colors.mjs';
import { toEpsg5186Rings } from './process/roof-colors.mjs';
import {
  DEFAULT_SCALE_M, OUTLINE_THICKNESS_PX, parseOverlayArgs, overlayArea, outputSize, toOutputPixel, drawRing, buildingsInBox, hexToRgb,
} from './roof-overlay.mjs';
import { THEME } from '../src/theme.js';

const OUTPUT_DIR = join(ROOT, 'docs', 'perf', 'screens', 'v4');
const BOX_PREFILTER_MARGIN_M = 300;

export function groundClassColors() {
  return GROUND_CLASSES.map((name) => hexToRgb(THEME.diagnostics.groundClass[name]));
}

function classAtPoint({ origin, cell_m, width, height }, classes, e, n) {
  const col = Math.floor((e - origin.e) / cell_m);
  const row = Math.floor((origin.n - n) / cell_m);
  if (col < 0 || col >= width || row < 0 || row >= height) return NO_DATA_CLASS;
  return classes[row * width + col];
}

export function renderClassImage(doc, classes, box, scale, colors, noDataRgb) {
  const { width, height } = outputSize(box, scale);
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = classAtPoint(doc.meta, classes, box.minE + (x + 0.5) * scale, box.maxN - (y + 0.5) * scale);
      data.set(value === NO_DATA_CLASS ? noDataRgb : colors[value], (y * width + x) * 3);
    }
  }
  return { width, height, data };
}

export function classSharesInBox(doc, classes, box) {
  const { origin, cell_m, width, height } = doc.meta;
  const inBox = [];
  for (let row = 0; row < height; row++) {
    const n = origin.n - (row + 0.5) * cell_m;
    if (n < box.minN || n >= box.maxN) continue;
    for (let col = 0; col < width; col++) {
      const e = origin.e + (col + 0.5) * cell_m;
      if (e >= box.minE && e < box.maxE) inBox.push(classes[row * width + col]);
    }
  }
  const counts = countClasses(inBox);
  return { cells: counts.cells, noData: counts.noData, shares: classShares(counts) };
}

async function buildingsNear(region, box) {
  const near = ([e, n]) => e > box.minE - BOX_PREFILTER_MARGIN_M && e < box.maxE + BOX_PREFILTER_MARGIN_M
    && n > box.minN - BOX_PREFILTER_MARGIN_M && n < box.maxN + BOX_PREFILTER_MARGIN_M;
  const { buildings } = JSON.parse(await readFile(join(ROOT, 'maps', 'processed', region.id, 'buildings.json'), 'utf8'));
  const nearby = buildings.filter((b) => near(toEpsg5186Rings({ ring: [b.ring[0]] })[0][0]));
  return buildingsInBox(nearby.map((b) => ({ id: b.id, rings: toEpsg5186Rings(b) })), box);
}

async function main(args) {
  const options = parseOverlayArgs(args);
  if (options.area === null) throw new Error('--area가 필요합니다');
  const region = await loadRegion(DEFAULT_REGION);
  const box = overlayArea(region.experiments?.roofColor, options.area);
  const doc = JSON.parse(await readFile(join(ROOT, 'maps', 'processed', region.id, 'ground-colors.json'), 'utf8'));
  const classes = decodeGroundClasses(doc);
  const image = renderClassImage(doc, classes, box, options.scale ?? DEFAULT_SCALE_M, groundClassColors(), hexToRgb(THEME.diagnostics.outsideImage));
  const outline = hexToRgb(THEME.diagnostics.groundOutline);
  for (const building of await buildingsNear(region, box)) {
    for (const ring of building.rings) drawRing(image, ring.map((point) => toOutputPixel(box, options.scale, point)), outline, OUTLINE_THICKNESS_PX - 1);
  }
  const path = join(OUTPUT_DIR, `ground-${options.area}.png`);
  const bytes = await writePng(path, image);
  const { cells, noData, shares } = classSharesInBox(doc, classes, box);
  console.log(`✔ ${path.slice(ROOT.length + 1)}: ${image.width} × ${image.height} px, ${options.scale} m/px, ${(bytes / 1024).toFixed(1)} KiB`);
  console.log(`  상자 E ${box.minE}~${box.maxE}, N ${box.minN}~${box.maxN}: 칸 ${cells} (자료 없음 ${noData})`);
  console.log(`  분류 비율: ${GROUND_CLASSES.map((name) => `${GROUND_CLASS_LABELS[name]} ${(shares[name] * 100).toFixed(1)} %`).join(', ')}`);
}

if (import.meta.main) runMain(main);
