import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, readManifestEntry, writeManifestEntry, appendProcessLog, nowKst } from '../lib/common.mjs';
import { openTiff } from '../lib/tiff.mjs';
import {
  ORTHO_PIXEL_SIZE_M, SHEET_MARGIN_WEST_M, SHEET_MARGIN_NORTH_M,
  sheetImageOrigin, sheetEpsg5186Bounds, epsg5186ToPixel,
} from '../lib/ngii-sheet.mjs';
import { buildingPixelWindow, measureRoof, ROOF_INSET_M, MIN_ROOF_SAMPLES, OUTLINE_STEP_M } from '../lib/roof-sample.mjs';
import { kMeansColors, srgbToOklab } from '../../src/color/oklab.js';
import { wgs84ToEpsg5186 } from '../../src/geo/tm.js';

export const ROOF_COLOR_SOURCE = 'ngii-ortho';
export const ROOF_COLOR_SOURCE_NAME = '국토교통부 국토지리정보원_정사영상 (공공데이터포털 15059919, 이용허락범위 제한 없음)';
export const MANIFEST_ID = 'roofColors';
export const SECURITY_MASK_SCORE_THRESHOLD = 3;
export const PALETTE_SIZE = 8;
export const PALETTE_SEED = 20251121;
export const ORTHO_MISSING_MESSAGE = '`maps/raw/manual/ngii-ortho/`에 정사영상이 없습니다';
export const EXCLUSION_LABELS = Object.freeze({ outsideImage: '이미지 밖', insufficientSamples: '표본 부족', suspectedMasking: '보안 처리 의심' });

const PERCENTILES = [1, 5, 10, 25, 50, 75, 90, 99];
const HISTOGRAM_STEP = 1;
const HISTOGRAM_BUCKETS = 10;
const OUTPUT_NAME = 'roof-colors.json';

export function orthoTiffName(sheet, year) {
  return `(B060)정사영상_${year}_${sheet}.tif`;
}

export function toEpsg5186Rings(building) {
  return [building.ring, ...(building.holes ?? [])].map((ring) => ring.map(wgs84ToEpsg5186));
}

function ringBounds(ring) {
  let minE = Infinity;
  let maxE = -Infinity;
  let minN = Infinity;
  let maxN = -Infinity;
  for (const [e, n] of ring) {
    if (e < minE) minE = e;
    if (e > maxE) maxE = e;
    if (n < minN) minN = n;
    if (n > maxN) maxN = n;
  }
  return { minE, maxE, minN, maxN };
}

function imageExtent({ origin, width, height }) {
  return { minE: origin.e, maxE: origin.e + width * ORTHO_PIXEL_SIZE_M, minN: origin.n - height * ORTHO_PIXEL_SIZE_M, maxN: origin.n };
}

function boundsOverlap(a, b) {
  return a.minE < b.maxE && a.maxE > b.minE && a.minN < b.maxN && a.maxN > b.minN;
}

function containsPoint(bounds, [e, n]) {
  return e >= bounds.minE && e <= bounds.maxE && n >= bounds.minN && n <= bounds.maxN;
}

function ringInsideImage(ring, image) {
  return ring.every((point) => {
    const [col, row] = epsg5186ToPixel(image.origin, point);
    return col >= 0 && col < image.width && row >= 0 && row < image.height;
  });
}

function chooseSheet(images, bounds) {
  if (images.length === 1) return images[0];
  const center = [(bounds.minE + bounds.maxE) / 2, (bounds.minN + bounds.maxN) / 2];
  return images.find((image) => containsPoint(image.sheetBounds, center)) ?? images[0];
}

function clippedWindow(rings, image) {
  const window = buildingPixelWindow(rings, image.origin);
  return { ...window, rowEnd: Math.min(window.rowEnd, image.height), colEnd: Math.min(window.colEnd, image.width) };
}

export function selectTargets(buildings, sheets) {
  const extents = sheets.map(imageExtent);
  const targets = [];
  const outsideImage = [];
  for (const { id, rings } of buildings) {
    const bounds = ringBounds(rings[0]);
    if (!extents.some((extent) => boundsOverlap(bounds, extent))) continue;
    const containing = sheets.filter((image) => ringInsideImage(rings[0], image));
    if (!containing.length) {
      outsideImage.push(id);
      continue;
    }
    const image = chooseSheet(containing, bounds);
    targets.push({ id, rings, sheet: image.sheet, window: clippedWindow(rings, image) });
  }
  const sheetOrder = new Map(sheets.map((s, i) => [s.sheet, i]));
  targets.sort((a, b) => sheetOrder.get(a.sheet) - sheetOrder.get(b.sheet) || a.window.rowStart - b.window.rowStart);
  return { targets, outsideImage };
}

export function judgeRoof(measure, threshold = SECURITY_MASK_SCORE_THRESHOLD) {
  if (measure.rule === 'insufficient') return 'insufficientSamples';
  if (measure.score === null || measure.score < threshold) return 'suspectedMasking';
  return null;
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const at = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(at);
  const upper = Math.min(sorted.length - 1, lower + 1);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (at - lower);
}

function scoreHistogram(sorted) {
  const histogram = Array.from({ length: HISTOGRAM_BUCKETS + 1 }, (_, i) => ({
    from: i * HISTOGRAM_STEP,
    to: i < HISTOGRAM_BUCKETS ? (i + 1) * HISTOGRAM_STEP : null,
    count: 0,
  }));
  for (const score of sorted) histogram[Math.min(HISTOGRAM_BUCKETS, Math.floor(score / HISTOGRAM_STEP))].count++;
  return histogram;
}

export function scoreSummary(scores) {
  const sorted = scores.filter((s) => s !== null && Number.isFinite(s)).sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: sorted.length ? sorted[0] : null,
    max: sorted.length ? sorted.at(-1) : null,
    percentiles: Object.fromEntries(PERCENTILES.map((p) => [`p${p}`, percentile(sorted, p)])),
    histogram: scoreHistogram(sorted),
  };
}

export function paletteSeed(colors) {
  return kMeansColors(colors, { k: PALETTE_SIZE, seed: PALETTE_SEED }).sort((p, q) => srgbToOklab(p)[0] - srgbToOklab(q)[0]);
}

export function extractRoofColors(targets, readWindow, threshold = SECURITY_MASK_SCORE_THRESHOLD) {
  const colors = [];
  const excluded = { insufficientSamples: [], suspectedMasking: [] };
  const scores = [];
  for (const target of targets) {
    const image = readWindow(target.sheet, target.window);
    const measure = measureRoof(target.rings, image.origin, image.window);
    scores.push({ id: target.id, sheet: target.sheet, score: measure.score });
    const reason = judgeRoof(measure, threshold);
    if (reason) excluded[reason].push(target.id);
    else colors.push({ id: target.id, sheet: target.sheet, rgb: measure.rgb, samples: measure.samples });
  }
  return { colors, excluded, scores };
}

function byId(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function countBySheet(sheets, targets, colors) {
  return Object.fromEntries(sheets.map((sheet) => [sheet, {
    targets: targets.filter((t) => t.sheet === sheet).length,
    extracted: colors.filter((c) => c.sheet === sheet).length,
  }]));
}

export function buildRoofColorsDocument({ sheets, captureYear, targets, outsideImage, colors, excluded, threshold, generatedAt }) {
  const sortedColors = [...colors].sort((a, b) => byId(a.id, b.id));
  const counts = {
    candidates: targets.length + outsideImage.length,
    targets: targets.length,
    extracted: colors.length,
    excluded: { outsideImage: outsideImage.length, insufficientSamples: excluded.insufficientSamples.length, suspectedMasking: excluded.suspectedMasking.length },
    bySheet: countBySheet(sheets, targets, colors),
  };
  const meta = {
    source: ROOF_COLOR_SOURCE,
    sourceName: ROOF_COLOR_SOURCE_NAME,
    sheets,
    captureYear,
    gsd_m: ORTHO_PIXEL_SIZE_M,
    originRule: {
      westMargin_m: SHEET_MARGIN_WEST_M,
      northMargin_m: SHEET_MARGIN_NORTH_M,
      text: `이미지 왼쪽 위 모서리 = 도엽 경계 상자(EPSG:5186)의 (최소 E − ${SHEET_MARGIN_WEST_M} m, 최대 N + ${SHEET_MARGIN_NORTH_M} m), 픽셀 ${ORTHO_PIXEL_SIZE_M} m`,
    },
    targetRule: '외곽선 꼭짓점이 모두 한 이미지 안에 든 건물. 두 이미지에 모두 들면 경계 상자 중심이 든 도엽(없으면 설정 순서의 첫 도엽). 이미지와 겹치지만 어느 한 이미지에도 꼭짓점이 모두 들지 않으면 «이미지 밖»',
    sampleRule: `외곽선에서 ${ROOF_INSET_M} m 안쪽 픽셀(${MIN_ROOF_SAMPLES}개 미만이면 외곽선 안 전부)의 OKLab 채널별 중앙값. 그것도 ${MIN_ROOF_SAMPLES}개 미만이면 «표본 부족»`,
    maskingRule: {
      score: `외곽선 ${OUTLINE_STEP_M} m 간격 점에서 잰 RGB 평균 밝기의 중앙 차분 기울기 크기 평균`,
      threshold,
      text: `점수 < ${threshold}이면 «보안 처리 의심»(표본 부족이 먼저)`,
    },
    order: 'colors는 id 오름차순(문자열 비교)',
    generatedAt,
    counts,
    paletteRule: { k: PALETTE_SIZE, seed: PALETTE_SEED, space: 'OKLab', init: 'k-means++', order: 'OKLab 밝기 오름차순' },
    paletteSeed: paletteSeed(sortedColors.map((c) => c.rgb)),
  };
  return {
    meta,
    colors: sortedColors.map(({ id, rgb, samples }) => ({ id, rgb, samples })),
    excluded: { insufficientSamples: [...excluded.insufficientSamples].sort(byId), suspectedMasking: [...excluded.suspectedMasking].sort(byId) },
  };
}

function serializeDocument(doc) {
  const colorLines = doc.colors.map((c) => JSON.stringify(c)).join(',\n');
  return `{"meta":${JSON.stringify(doc.meta)},\n"excluded":${JSON.stringify(doc.excluded)},\n"colors":[\n${colorLines}\n]}\n`;
}

export function roofColorConfig(region) {
  const config = region.experiments?.roofColor;
  if (!config?.sheets?.length || !config.orthoDir || !config.captureYear) {
    throw new Error(`regions/${region.id}.json에 experiments.roofColor(sheets, orthoDir, captureYear)가 없습니다`);
  }
  return config;
}

export function findOrthoFiles(root, { sheets, orthoDir, captureYear }) {
  const dir = join(root, orthoDir);
  const files = sheets.map((sheet) => ({ sheet, name: orthoTiffName(sheet, captureYear), path: join(dir, orthoTiffName(sheet, captureYear)) }));
  const missing = files.filter((f) => !existsSync(f.path));
  if (missing.length === files.length) throw new Error(ORTHO_MISSING_MESSAGE);
  if (missing.length) throw new Error(`${ORTHO_MISSING_MESSAGE} (없는 파일: ${missing.map((f) => f.name).join(', ')})`);
  return files;
}

export function openSheets(files) {
  const opened = [];
  try {
    for (const file of files) {
      const tiff = openTiff(file.path);
      opened.push({ sheet: file.sheet, tiff, origin: sheetImageOrigin(file.sheet), sheetBounds: sheetEpsg5186Bounds(file.sheet), width: tiff.width, height: tiff.height });
    }
  } catch (err) {
    for (const s of opened) s.tiff.close();
    throw err;
  }
  return opened;
}

function windowReader(sheets) {
  const bySheet = new Map(sheets.map((s) => [s.sheet, s]));
  return (sheet, window) => {
    const image = bySheet.get(sheet);
    return { origin: image.origin, window: image.tiff.readWindow(window) };
  };
}

async function readBuildings(dir) {
  const path = join(dir, 'buildings.json');
  if (!existsSync(path)) throw new Error(`${path}가 없습니다. 먼저 node scripts/process.mjs buildings를 실행하세요.`);
  return JSON.parse(await readFile(path, 'utf8')).buildings;
}

function round(value, digits = 1) {
  return value === null ? '-' : value.toFixed(digits);
}

function roundedSummary({ count, min, max, percentiles }) {
  const hundredths = (v) => (v === null ? null : Math.round(v * 100) / 100);
  return { count, min: hundredths(min), max: hundredths(max), percentiles: Object.fromEntries(Object.entries(percentiles).map(([k, v]) => [k, hundredths(v)])) };
}

function summaryLines(doc, summary, elapsed_s, bytes) {
  const { counts } = doc.meta;
  const { excluded } = counts;
  const p = summary.percentiles;
  return [
    `도엽 ${doc.meta.sheets.join(', ')} (${doc.meta.captureYear} 촬영, ${doc.meta.gsd_m} m): 이미지에 걸친 건물 ${counts.candidates}동 → 대상 ${counts.targets}동 → 색을 뽑음 ${counts.extracted}동 (${elapsed_s.toFixed(1)}초, ${(bytes / 1024).toFixed(0)} KiB)`,
    `뺀 수: ${EXCLUSION_LABELS.outsideImage} ${excluded.outsideImage}, ${EXCLUSION_LABELS.insufficientSamples} ${excluded.insufficientSamples}, ${EXCLUSION_LABELS.suspectedMasking} ${excluded.suspectedMasking} (문턱값 ${doc.meta.maskingRule.threshold})`,
    `도엽별: ${Object.entries(counts.bySheet).map(([sheet, c]) => `${sheet} 대상 ${c.targets}, 뽑음 ${c.extracted}`).join(' / ')}`,
    `점수 분포 (대상 ${summary.count}동): 최소 ${round(summary.min)}, ${Object.entries(p).map(([k, v]) => `${k} ${round(v)}`).join(', ')}, 최대 ${round(summary.max)}`,
    `낮은 점수 막대: ${summary.histogram.map((b) => `${b.from}${b.to === null ? '+' : `~${b.to}`} ${b.count}`).join(', ')}`,
    `팔레트 출발값(k-평균 ${PALETTE_SIZE}, 시드 ${PALETTE_SEED}): ${doc.meta.paletteSeed.map((rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`).join(' ')}`,
  ];
}

export async function rawFileRecords(root, files) {
  return Promise.all(files.map(async (f) => ({ file: f.path.slice(root.length + 1), bytes: (await stat(f.path)).size })));
}

async function writeManifest(root, regionId, record, rawFiles) {
  const path = join(root, 'maps', 'manifest.json');
  const entry = (await readManifestEntry(MANIFEST_ID, { path })) ?? {};
  await writeManifestEntry({
    id: MANIFEST_ID,
    source: ROOF_COLOR_SOURCE_NAME,
    method: 'manual-download (국토정보플랫폼 map.ngii.go.kr 로그인, INNORIX 에이전트로 사람이 받아 배치)',
    crs: 'EPSG:5186 (좌표 태그 없음, 도엽 번호로 원점 계산)',
    rawFiles: rawFiles.map((f) => f.file),
    files: rawFiles,
    regions: { ...entry.regions, [regionId]: record },
  }, { path });
}

export async function processRoofColors({ dir, region }, { root = ROOT, threshold = SECURITY_MASK_SCORE_THRESHOLD } = {}) {
  const config = roofColorConfig(region);
  const files = findOrthoFiles(root, config);
  const started = Date.now();
  const buildings = (await readBuildings(dir)).map((b) => ({ id: b.id, rings: toEpsg5186Rings(b) }));
  const sheets = openSheets(files);
  let result;
  let selection;
  try {
    selection = selectTargets(buildings, sheets);
    result = extractRoofColors(selection.targets, windowReader(sheets), threshold);
  } finally {
    for (const s of sheets) s.tiff.close();
  }
  const doc = buildRoofColorsDocument({
    sheets: config.sheets, captureYear: config.captureYear, targets: selection.targets, outsideImage: selection.outsideImage,
    colors: result.colors, excluded: result.excluded, threshold, generatedAt: nowKst(),
  });
  const text = serializeDocument(doc);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, OUTPUT_NAME), text);
  const elapsed_s = (Date.now() - started) / 1000;

  const summary = scoreSummary(result.scores.map((s) => s.score));
  const rawFiles = await rawFileRecords(root, files);
  await writeManifest(root, region.id, {
    sheets: config.sheets, captureYear: config.captureYear, counts: doc.meta.counts, threshold,
    scoreSummary: roundedSummary(summary),
    output: `maps/processed/${region.id}/${OUTPUT_NAME}`, processedAt: nowKst(),
  }, rawFiles);

  const lines = summaryLines(doc, summary, elapsed_s, Buffer.byteLength(text));
  await appendProcessLog('지붕 색 정제', lines, { path: join(root, 'docs', 'process-log.md') });
  return lines;
}
