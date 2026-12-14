import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync, constants as zlibConstants } from 'node:zlib';

import { ROOT, readManifestEntry, writeManifestEntry, appendProcessLog, nowKst } from '../lib/common.mjs';
import { ORTHO_PIXEL_SIZE_M, sheetEpsg5186Bounds } from '../lib/ngii-sheet.mjs';
import {
  ROOF_COLOR_SOURCE, ROOF_COLOR_SOURCE_NAME, toEpsg5186Rings, roofColorConfig, findOrthoFiles, openSheets, rawFileRecords,
} from './roof-colors.mjs';

export const GROUND_CLASSES = Object.freeze(['paved', 'green', 'tree', 'bare']);
export const GROUND_CLASS = Object.freeze(Object.fromEntries(GROUND_CLASSES.map((name, i) => [name, i])));
export const GROUND_CLASS_LABELS = Object.freeze({ paved: '포장', green: '녹지', tree: '숲', bare: '흙' });
export const NO_DATA_CLASS = 255;
export const MANIFEST_ID = 'groundColors';

export const VEGETATION_EXG_MIN = 14;
export const VEGETATION_HUE_DEG = Object.freeze([65, 135]);
export const VEGETATION_TEXTURE_MIN = 1.5;
export const TREE_LUMINANCE_BELOW = 85;
export const BARE_RED_OVER_BLUE = 22;
export const BARE_GREEN_OVER_BLUE = 8;
export const BARE_LUMINANCE_ABOVE = 120;
export const BARE_HUE_DEG = Object.freeze([30, 55]);
export const FOOTPRINT_DILATION_M = 2;
export const MAJORITY_RADIUS_M = 2;
export const MAJORITY_PASSES = 2;

const OUTPUT_NAME = 'ground-colors.json';
const SHARE_DIGITS = 4;
const SAMPLED = 1;
const IN_MASK = 1;
const BOX_PREFILTER_MARGIN_M = 300;

export function hueDegrees([r, g, b]) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const range = max - min;
  if (max === g) return 60 * ((b - r) / range) + 120;
  if (max === r) return (60 * ((g - b) / range) + 360) % 360;
  return 60 * ((r - g) / range) + 240;
}

const within = (value, [low, high]) => value >= low && value <= high;

function isVegetation(rgb, hue, lumaStd) {
  const [r, g, b] = rgb;
  return 2 * g - r - b > VEGETATION_EXG_MIN && within(hue, VEGETATION_HUE_DEG) && lumaStd >= VEGETATION_TEXTURE_MIN;
}

function isBare([r, g, b], hue, luminance) {
  return r > b + BARE_RED_OVER_BLUE && g > b + BARE_GREEN_OVER_BLUE && luminance > BARE_LUMINANCE_ABOVE && within(hue, BARE_HUE_DEG);
}

export function classifyColor(rgb, lumaStd = Infinity) {
  const hue = hueDegrees(rgb);
  const luminance = (rgb[0] + rgb[1] + rgb[2]) / 3;
  if (isVegetation(rgb, hue, lumaStd)) return luminance < TREE_LUMINANCE_BELOW ? GROUND_CLASS.tree : GROUND_CLASS.green;
  if (isBare(rgb, hue, luminance)) return GROUND_CLASS.bare;
  return GROUND_CLASS.paved;
}

export function cellsForMeters(meters, cell_m) {
  return Math.max(1, Math.ceil(meters / cell_m - 1e-9));
}

export function coverageBounds(boundsList) {
  return {
    minE: Math.min(...boundsList.map((b) => b.minE)),
    maxE: Math.max(...boundsList.map((b) => b.maxE)),
    minN: Math.min(...boundsList.map((b) => b.minN)),
    maxN: Math.max(...boundsList.map((b) => b.maxN)),
  };
}

export function gridForBounds({ minE, maxE, minN, maxN }, cell_m) {
  const origin = { e: Math.floor(minE / cell_m) * cell_m, n: Math.ceil(maxN / cell_m) * cell_m };
  return {
    origin,
    cell_m,
    width: Math.ceil((maxE - origin.e) / cell_m),
    height: Math.ceil((origin.n - minN) / cell_m),
  };
}

const boundsContain = (bounds, e, n) => e >= bounds.minE && e <= bounds.maxE && n >= bounds.minN && n <= bounds.maxN;

export function assignSheets(grid, boundsList) {
  const { origin, cell_m, width, height } = grid;
  const owner = new Uint8Array(width * height).fill(NO_DATA_CLASS);
  for (let row = 0; row < height; row++) {
    const n = origin.n - (row + 0.5) * cell_m;
    for (let col = 0; col < width; col++) {
      const e = origin.e + (col + 0.5) * cell_m;
      const index = boundsList.findIndex((bounds) => boundsContain(bounds, e, n));
      if (index >= 0) owner[row * width + col] = index;
    }
  }
  return owner;
}

export function pixelSpan(offsetPx, countPx, sizePx) {
  const clip = (value) => Math.min(sizePx, Math.max(0, value));
  return [clip(Math.ceil(offsetPx - 0.5)), clip(Math.ceil(offsetPx + countPx - 0.5))];
}

function ownedColumnRange(owner, rowOffset, width, sheetIndex) {
  let first = -1;
  let last = -1;
  for (let col = 0; col < width; col++) {
    if (owner[rowOffset + col] !== sheetIndex) continue;
    if (first < 0) first = col;
    last = col;
  }
  return first < 0 ? null : [first, last + 1];
}

function accumulateRow(grid, sheet, sheetIndex, owner, row, readWindow, { sums, channelSumSquares, counts }) {
  const { origin, cell_m, width } = grid;
  const cellPx = cell_m / ORTHO_PIXEL_SIZE_M;
  const columns = ownedColumnRange(owner, row * width, width, sheetIndex);
  if (!columns) return;
  const [rowStart, rowEnd] = pixelSpan((sheet.origin.n - (origin.n - row * cell_m)) / ORTHO_PIXEL_SIZE_M, cellPx, sheet.height);
  const colOffset = (col) => (origin.e + col * cell_m - sheet.origin.e) / ORTHO_PIXEL_SIZE_M;
  const [colStart] = pixelSpan(colOffset(columns[0]), cellPx, sheet.width);
  const [, colEnd] = pixelSpan(colOffset(columns[1] - 1), cellPx, sheet.width);
  if (rowStart >= rowEnd || colStart >= colEnd) return;
  const window = readWindow(sheet, { rowStart, rowEnd, colStart, colEnd });
  for (let col = columns[0]; col < columns[1]; col++) {
    if (owner[row * width + col] !== sheetIndex) continue;
    const [from, to] = pixelSpan(colOffset(col), cellPx, sheet.width);
    for (let r = 0; r < window.height; r++) {
      for (let c = Math.max(from, colStart); c < Math.min(to, colEnd); c++) {
        const i = (r * window.width + (c - colStart)) * 3;
        const red = window.data[i];
        const green = window.data[i + 1];
        const blue = window.data[i + 2];
        const channelSum = red + green + blue;
        sums[col * 3] += red;
        sums[col * 3 + 1] += green;
        sums[col * 3 + 2] += blue;
        channelSumSquares[col] += channelSum * channelSum;
        counts[col]++;
      }
    }
  }
}

function lumaStandardDeviation(channelSum, channelSumSquares, count) {
  return Math.sqrt(Math.max(0, count * channelSumSquares - channelSum * channelSum)) / (3 * count);
}

export function cellMeanColors(grid, sheets, owner, readWindow) {
  const { width, height } = grid;
  const rgb = new Uint8Array(width * height * 3);
  const sampled = new Uint8Array(width * height);
  const lumaStd = new Float32Array(width * height);
  const rowSums = { sums: new Float64Array(width * 3), channelSumSquares: new Float64Array(width), counts: new Uint32Array(width) };
  for (let row = 0; row < height; row++) {
    rowSums.sums.fill(0);
    rowSums.channelSumSquares.fill(0);
    rowSums.counts.fill(0);
    sheets.forEach((sheet, sheetIndex) => accumulateRow(grid, sheet, sheetIndex, owner, row, readWindow, rowSums));
    for (let col = 0; col < width; col++) {
      const count = rowSums.counts[col];
      if (!count) continue;
      const cell = row * width + col;
      sampled[cell] = SAMPLED;
      for (let k = 0; k < 3; k++) rgb[cell * 3 + k] = Math.round(rowSums.sums[col * 3 + k] / count);
      const channelSum = rowSums.sums[col * 3] + rowSums.sums[col * 3 + 1] + rowSums.sums[col * 3 + 2];
      lumaStd[cell] = lumaStandardDeviation(channelSum, rowSums.channelSumSquares[col], count);
    }
  }
  return { rgb, sampled, lumaStd };
}

export function classifyCells({ rgb, sampled, lumaStd }) {
  const classes = new Uint8Array(sampled.length).fill(NO_DATA_CLASS);
  for (let cell = 0; cell < sampled.length; cell++) {
    if (sampled[cell]) classes[cell] = classifyColor([rgb[cell * 3], rgb[cell * 3 + 1], rgb[cell * 3 + 2]], lumaStd[cell]);
  }
  return classes;
}

function fillScanline(mask, grid, rings, row) {
  const { origin, cell_m, width } = grid;
  const n = origin.n - (row + 0.5) * cell_m;
  const crossings = [];
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ei, ni] = ring[i];
      const [ej, nj] = ring[j];
      if ((ni > n) !== (nj > n)) crossings.push(ei + ((n - ni) * (ej - ei)) / (nj - ni));
    }
  }
  crossings.sort((a, b) => a - b);
  for (let k = 0; k + 1 < crossings.length; k += 2) {
    const first = Math.max(0, Math.ceil((crossings[k] - origin.e) / cell_m - 0.5));
    const last = Math.min(width - 1, Math.floor((crossings[k + 1] - origin.e) / cell_m - 0.5));
    for (let col = first; col <= last; col++) mask[row * width + col] = IN_MASK;
  }
}

export function rasterizeFootprints(grid, polygons) {
  const { origin, cell_m, height } = grid;
  const mask = new Uint8Array(grid.width * height);
  for (const rings of polygons) {
    const northings = rings[0].map(([, n]) => n);
    const firstRow = Math.max(0, Math.floor((origin.n - Math.max(...northings)) / cell_m));
    const lastRow = Math.min(height - 1, Math.floor((origin.n - Math.min(...northings)) / cell_m));
    for (let row = firstRow; row <= lastRow; row++) fillScanline(mask, grid, rings, row);
  }
  return mask;
}

export function dilateMask(mask, width, height, radius) {
  const grown = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      for (let yy = Math.max(0, y - radius); yy <= Math.min(height - 1, y + radius); yy++) {
        grown.fill(IN_MASK, yy * width + Math.max(0, x - radius), yy * width + Math.min(width - 1, x + radius) + 1);
      }
    }
  }
  return grown;
}

export function maskFootprints(classes, footprint, dilated) {
  for (let cell = 0; cell < classes.length; cell++) {
    if (classes[cell] === NO_DATA_CLASS) continue;
    if (footprint[cell] || (dilated[cell] && classes[cell] !== GROUND_CLASS.tree)) classes[cell] = GROUND_CLASS.paved;
  }
  return classes;
}

function majorityAt(classes, width, height, radius, skip, x, y, tally) {
  tally.fill(0);
  for (let yy = Math.max(0, y - radius); yy <= Math.min(height - 1, y + radius); yy++) {
    for (let xx = Math.max(0, x - radius); xx <= Math.min(width - 1, x + radius); xx++) {
      const cell = yy * width + xx;
      if (!skip[cell] && classes[cell] !== NO_DATA_CLASS) tally[classes[cell]]++;
    }
  }
  let best = classes[y * width + x];
  for (let k = 0; k < tally.length; k++) if (tally[k] > tally[best]) best = k;
  return best;
}

export function majorityFilter(classes, width, height, radius, skip) {
  const out = new Uint8Array(classes);
  const tally = new Uint32Array(GROUND_CLASSES.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = y * width + x;
      if (skip[cell] || classes[cell] === NO_DATA_CLASS) continue;
      out[cell] = majorityAt(classes, width, height, radius, skip, x, y, tally);
    }
  }
  return out;
}

export function refineClasses(classes, grid, footprint) {
  const { width, height, cell_m } = grid;
  const dilated = dilateMask(footprint, width, height, cellsForMeters(FOOTPRINT_DILATION_M, cell_m));
  let refined = maskFootprints(new Uint8Array(classes), footprint, dilated);
  const radius = cellsForMeters(MAJORITY_RADIUS_M, cell_m);
  for (let pass = 0; pass < MAJORITY_PASSES; pass++) refined = majorityFilter(refined, width, height, radius, footprint);
  return refined;
}

export function encodeClasses(classes) {
  return deflateSync(classes, { level: zlibConstants.Z_BEST_COMPRESSION }).toString('base64');
}

export function decodeGroundClasses(doc) {
  const { width, height } = doc.meta;
  const classes = new Uint8Array(inflateSync(Buffer.from(doc.data, 'base64')));
  if (classes.length !== width * height) throw new Error(`바닥 색 격자 바이트 수 ${classes.length} B가 너비 × 높이 ${width * height}와 다릅니다`);
  return classes;
}

export function countClasses(classes) {
  const byIndex = new Array(GROUND_CLASSES.length).fill(0);
  let noData = 0;
  for (const value of classes) {
    if (value === NO_DATA_CLASS) noData++;
    else byIndex[value]++;
  }
  return { cells: classes.length, noData, classes: Object.fromEntries(GROUND_CLASSES.map((name, i) => [name, byIndex[i]])) };
}

export function classShares({ cells, noData, classes }) {
  const data = cells - noData;
  const scale = 10 ** SHARE_DIGITS;
  return Object.fromEntries(Object.entries(classes).map(([name, count]) => [name, data ? Math.round((count / data) * scale) / scale : 0]));
}

function groundColorConfig(region) {
  const source = roofColorConfig(region);
  const cell_m = region.experiments?.groundColor?.cell_m;
  const ratio = cell_m / ORTHO_PIXEL_SIZE_M;
  if (!(cell_m > 0) || Math.abs(ratio - Math.round(ratio)) > 1e-9) {
    throw new Error(`regions/${region.id}.json의 experiments.groundColor.cell_m은 ${ORTHO_PIXEL_SIZE_M} m의 정수배여야 합니다 (받은 것 ${JSON.stringify(cell_m)})`);
  }
  return { ...source, cell_m };
}

function gridExtent({ origin, cell_m, width, height }) {
  return { minE: origin.e, maxE: origin.e + width * cell_m, minN: origin.n - height * cell_m, maxN: origin.n };
}

function ringOverlaps(ring, box) {
  const eastings = ring.map(([e]) => e);
  const northings = ring.map(([, n]) => n);
  return Math.min(...eastings) < box.maxE && Math.max(...eastings) > box.minE && Math.min(...northings) < box.maxN && Math.max(...northings) > box.minN;
}

async function footprintsInGrid(dir, grid) {
  const path = join(dir, 'buildings.json');
  if (!existsSync(path)) throw new Error(`${path}가 없습니다. 먼저 node scripts/process.mjs buildings를 실행하세요.`);
  const box = gridExtent(grid);
  const near = ([e, n]) => e > box.minE - BOX_PREFILTER_MARGIN_M && e < box.maxE + BOX_PREFILTER_MARGIN_M && n > box.minN - BOX_PREFILTER_MARGIN_M && n < box.maxN + BOX_PREFILTER_MARGIN_M;
  const { buildings } = JSON.parse(await readFile(path, 'utf8'));
  return buildings
    .filter((b) => near(toEpsg5186Rings({ ring: [b.ring[0]] })[0][0]))
    .map(toEpsg5186Rings)
    .filter((rings) => ringOverlaps(rings[0], box));
}

const roundTo = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;

export function buildGroundColorsDocument({ config, coverage, grid, classes, buildings, generatedAt }) {
  const counts = countClasses(classes);
  const meta = {
    source: ROOF_COLOR_SOURCE,
    sourceName: ROOF_COLOR_SOURCE_NAME,
    sheets: config.sheets,
    captureYear: config.captureYear,
    gsd_m: ORTHO_PIXEL_SIZE_M,
    crs: 'EPSG:5186',
    cell_m: grid.cell_m,
    origin: grid.origin,
    width: grid.width,
    height: grid.height,
    coverage: Object.fromEntries(Object.entries(coverage).map(([k, v]) => [k, roundTo(v, 2)])),
    layout: `행 우선. 첫 행이 북쪽(origin.n), 행 안에서는 서→동. 칸 (col, row)는 E origin.e + col × cell_m ~ + cell_m, N origin.n − (row + 1) × cell_m ~ origin.n − row × cell_m`,
    encoding: `칸마다 1바이트 분류 번호(width × height 바이트)를 zlib(deflate)로 압축하고 base64로 적은 것이 data다`,
    classes: GROUND_CLASSES,
    classLabels: GROUND_CLASS_LABELS,
    noData: NO_DATA_CLASS,
    rules: {
      coverage: '도엽 경계 상자(EPSG:5186)들의 합집합. 칸 중심이 든 도엽 경계 상자의 도엽 이미지를 쓰고(둘 다면 설정 순서의 앞 도엽), 어디에도 없거나 이미지에 표본 픽셀이 없으면 자료 없음',
      sample: `칸 안에 중심이 든 ${ORTHO_PIXEL_SIZE_M} m 픽셀들의 RGB 평균`,
      vegetation: `2G − R − B > ${VEGETATION_EXG_MIN}, 색상 ${VEGETATION_HUE_DEG[0]}~${VEGETATION_HUE_DEG[1]}°, 칸 안 픽셀 밝기 (R + G + B) / 3의 표준편차 ≥ ${VEGETATION_TEXTURE_MIN}이면 식물(결 없이 매끈한 초록은 보안 처리로 뭉갠 물로 보고 식물에서 뺀다). 평균 밝기 (R + G + B) / 3 < ${TREE_LUMINANCE_BELOW}이면 숲, 아니면 녹지`,
      bare: `R > B + ${BARE_RED_OVER_BLUE}, G > B + ${BARE_GREEN_OVER_BLUE}, 밝기 > ${BARE_LUMINANCE_ABOVE}, 색상 ${BARE_HUE_DEG[0]}~${BARE_HUE_DEG[1]}°이면 흙. 나머지는 포장`,
      footprint: `칸 중심이 건물 외곽선 안(구멍 제외)이면 포장. 외곽선을 ${FOOTPRINT_DILATION_M} m(${cellsForMeters(FOOTPRINT_DILATION_M, grid.cell_m)}칸) 넓힌 띠는 숲이 아니면 포장`,
      majority: `반경 ${MAJORITY_RADIUS_M} m(${cellsForMeters(MAJORITY_RADIUS_M, grid.cell_m)}칸) 정사각 창의 다수결을 ${MAJORITY_PASSES}번. 건물 칸과 자료 없음 칸은 바꾸지도 세지도 않고, 동점이면 그대로`,
    },
    buildings,
    counts,
    shares: classShares(counts),
    generatedAt,
  };
  return { meta, data: encodeClasses(classes) };
}

function serializeDocument(doc) {
  return `{"meta":${JSON.stringify(doc.meta, null, 1)},\n"data":${JSON.stringify(doc.data)}}\n`;
}

function percent(share) {
  return `${(share * 100).toFixed(1)} %`;
}

function summaryLines(doc, elapsed_s, bytes) {
  const { meta } = doc;
  const { counts, shares } = meta;
  return [
    `도엽 ${meta.sheets.join(', ')} (${meta.captureYear} 촬영): 칸 ${meta.cell_m} m, ${meta.width} × ${meta.height} = ${counts.cells.toLocaleString('en-US')}칸, 원점 E ${meta.origin.e} / N ${meta.origin.n} (${elapsed_s.toFixed(1)}초, ${(bytes / 1024).toFixed(0)} KiB)`,
    `자료 있는 칸 ${(counts.cells - counts.noData).toLocaleString('en-US')}, 자료 없음 ${counts.noData.toLocaleString('en-US')}, 건물 외곽선 ${meta.buildings}동`,
    `분류 비율(자료 있는 칸 대비): ${GROUND_CLASSES.map((name) => `${GROUND_CLASS_LABELS[name]} ${percent(shares[name])}`).join(', ')}`,
  ];
}

async function writeManifest(root, regionId, record, rawFiles) {
  const path = join(root, 'maps', 'manifest.json');
  const entry = (await readManifestEntry(MANIFEST_ID, { path })) ?? {};
  await writeManifestEntry({
    id: MANIFEST_ID,
    source: ROOF_COLOR_SOURCE_NAME,
    method: 'manual-download (지붕 색과 같은 정사영상에서 칸 평균색으로 분류)',
    crs: 'EPSG:5186 (좌표 태그 없음, 도엽 번호로 원점 계산)',
    rawFiles: rawFiles.map((f) => f.file),
    files: rawFiles,
    regions: { ...entry.regions, [regionId]: record },
  }, { path });
}

function classifyFromSheets(grid, sheets) {
  const owner = assignSheets(grid, sheets.map((s) => s.sheetBounds));
  const means = cellMeanColors(grid, sheets, owner, (sheet, window) => sheet.tiff.readWindow(window));
  return classifyCells(means);
}

export async function processGroundColors({ dir, region }, { root = ROOT } = {}) {
  const config = groundColorConfig(region);
  const files = findOrthoFiles(root, config);
  const started = Date.now();
  const coverage = coverageBounds(config.sheets.map(sheetEpsg5186Bounds));
  const grid = gridForBounds(coverage, config.cell_m);
  const footprints = await footprintsInGrid(dir, grid);
  const sheets = openSheets(files);
  let raw;
  try {
    raw = classifyFromSheets(grid, sheets);
  } finally {
    for (const s of sheets) s.tiff.close();
  }
  const classes = refineClasses(raw, grid, rasterizeFootprints(grid, footprints));
  const doc = buildGroundColorsDocument({ config, coverage, grid, classes, buildings: footprints.length, generatedAt: nowKst() });
  const text = serializeDocument(doc);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, OUTPUT_NAME), text);
  const elapsed_s = (Date.now() - started) / 1000;

  await writeManifest(root, region.id, {
    sheets: config.sheets, captureYear: config.captureYear, cell_m: grid.cell_m,
    origin: grid.origin, size: { width: grid.width, height: grid.height },
    counts: doc.meta.counts, shares: doc.meta.shares,
    output: `maps/processed/${region.id}/${OUTPUT_NAME}`, processedAt: nowKst(),
  }, await rawFileRecords(root, files));

  const lines = summaryLines(doc, elapsed_s, Buffer.byteLength(text));
  await appendProcessLog('바닥 색 정제', lines, { path: join(root, 'docs', 'process-log.md') });
  return lines;
}
