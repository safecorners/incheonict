import { medianColor } from '../../src/color/oklab.js';
import { ORTHO_PIXEL_SIZE_M, epsg5186ToPixel, epsg5186ToPixelIndex } from './ngii-sheet.mjs';

export const ROOF_INSET_M = 1;
export const MIN_ROOF_SAMPLES = 16;
export const OUTLINE_STEP_M = 0.5;
export const WINDOW_MARGIN_PX = 2;

const CHANNELS = 3;

function ringPixelBounds(ring, origin) {
  let minCol = Infinity;
  let maxCol = -Infinity;
  let minRow = Infinity;
  let maxRow = -Infinity;
  for (const point of ring) {
    const [col, row] = epsg5186ToPixel(origin, point);
    if (col < minCol) minCol = col;
    if (col > maxCol) maxCol = col;
    if (row < minRow) minRow = row;
    if (row > maxRow) maxRow = row;
  }
  return { minCol, maxCol, minRow, maxRow };
}

export function buildingPixelWindow(rings, origin, marginPx = WINDOW_MARGIN_PX) {
  const { minCol, maxCol, minRow, maxRow } = ringPixelBounds(rings[0], origin);
  return {
    rowStart: Math.max(0, Math.floor(minRow) - marginPx),
    rowEnd: Math.floor(maxRow) + 1 + marginPx,
    colStart: Math.max(0, Math.floor(minCol) - marginPx),
    colEnd: Math.floor(maxCol) + 1 + marginPx,
  };
}

function squaredDistanceToSegment(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / lengthSquared));
  const ex = ax + t * dx - x;
  const ey = ay + t * dy - y;
  return ex * ex + ey * ey;
}

function pixelCenterE(origin, col) {
  return origin.e + (col + 0.5) * ORTHO_PIXEL_SIZE_M;
}

function pixelCenterN(origin, row) {
  return origin.n - (row + 0.5) * ORTHO_PIXEL_SIZE_M;
}

function sampleGrid(rings, origin, window) {
  const { minCol, maxCol, minRow, maxRow } = ringPixelBounds(rings[0], origin);
  const colFrom = Math.max(window.colStart, Math.floor(minCol));
  const rowFrom = Math.max(window.rowStart, Math.floor(minRow));
  const colTo = Math.min(window.colStart + window.width - 1, Math.floor(maxCol));
  const rowTo = Math.min(window.rowStart + window.height - 1, Math.floor(maxRow));
  return { colFrom, rowFrom, width: Math.max(0, colTo - colFrom + 1), height: Math.max(0, rowTo - rowFrom + 1) };
}

function firstColumnCenteredAtOrEastOf(origin, e) {
  let col = Math.ceil((e - origin.e) / ORTHO_PIXEL_SIZE_M - 0.5);
  while (pixelCenterE(origin, col - 1) >= e) col--;
  while (pixelCenterE(origin, col) < e) col++;
  return col;
}

function sortedRingCrossings(ring, n, crossings) {
  crossings.length = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ei, ni] = ring[i];
    const [ej, nj] = ring[j];
    if ((ni > n) !== (nj > n)) crossings.push(((ej - ei) * (n - ni)) / (nj - ni) + ei);
  }
  return crossings.sort((p, q) => p - q);
}

function fillRingSpans(mask, grid, origin, ring, value) {
  const crossings = [];
  for (let y = 0; y < grid.height; y++) {
    sortedRingCrossings(ring, pixelCenterN(origin, grid.rowFrom + y), crossings);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = Math.max(0, firstColumnCenteredAtOrEastOf(origin, crossings[k]) - grid.colFrom);
      const to = Math.min(grid.width, firstColumnCenteredAtOrEastOf(origin, crossings[k + 1]) - grid.colFrom);
      if (from < to) mask.fill(value, y * grid.width + from, y * grid.width + to);
    }
  }
}

function insideMask(rings, origin, grid) {
  const mask = new Uint8Array(grid.width * grid.height);
  fillRingSpans(mask, grid, origin, rings[0], 1);
  for (let k = 1; k < rings.length; k++) fillRingSpans(mask, grid, origin, rings[k], 0);
  return mask;
}

function markEdgeBand(band, inside, grid, origin, a, b, insetM) {
  const reachPx = insetM / ORTHO_PIXEL_SIZE_M;
  const [colA, rowA] = epsg5186ToPixel(origin, a);
  const [colB, rowB] = epsg5186ToPixel(origin, b);
  const xFrom = Math.max(0, Math.floor(Math.min(colA, colB) - reachPx) - grid.colFrom);
  const xTo = Math.min(grid.width - 1, Math.ceil(Math.max(colA, colB) + reachPx) - grid.colFrom);
  const yFrom = Math.max(0, Math.floor(Math.min(rowA, rowB) - reachPx) - grid.rowFrom);
  const yTo = Math.min(grid.height - 1, Math.ceil(Math.max(rowA, rowB) + reachPx) - grid.rowFrom);
  const minSquared = insetM * insetM;
  for (let y = yFrom; y <= yTo; y++) {
    const n = pixelCenterN(origin, grid.rowFrom + y);
    for (let x = xFrom; x <= xTo; x++) {
      const index = y * grid.width + x;
      if (!inside[index] || band[index]) continue;
      if (squaredDistanceToSegment(pixelCenterE(origin, grid.colFrom + x), n, a, b) < minSquared) band[index] = 1;
    }
  }
}

function edgeBandMask(rings, origin, grid, inside, insetM) {
  const band = new Uint8Array(grid.width * grid.height);
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) markEdgeBand(band, inside, grid, origin, ring[i], ring[(i + 1) % ring.length], insetM);
  }
  return band;
}

function candidateOffsets(grid, window, inside, band) {
  const all = [];
  const inset = [];
  for (let y = 0; y < grid.height; y++) {
    const rowOffset = (grid.rowFrom + y - window.rowStart) * window.width - window.colStart;
    for (let x = 0; x < grid.width; x++) {
      const index = y * grid.width + x;
      if (!inside[index]) continue;
      const offset = (rowOffset + grid.colFrom + x) * CHANNELS;
      all.push(offset);
      if (!band[index]) inset.push(offset);
    }
  }
  return { all, inset };
}

function chooseSampleRule({ all, inset }) {
  if (inset.length >= MIN_ROOF_SAMPLES) return { rule: 'inset', offsets: inset };
  if (all.length >= MIN_ROOF_SAMPLES) return { rule: 'all', offsets: all };
  return { rule: 'insufficient', offsets: all };
}

function readRgb(data, offset) {
  return [data[offset], data[offset + 1], data[offset + 2]];
}

export function roofSamples(rings, origin, window, { insetM = ROOF_INSET_M } = {}) {
  const grid = sampleGrid(rings, origin, window);
  const inside = insideMask(rings, origin, grid);
  const band = edgeBandMask(rings, origin, grid, inside, insetM);
  const { rule, offsets } = chooseSampleRule(candidateOffsets(grid, window, inside, band));
  return { rule, count: offsets.length, samples: offsets.map((offset) => readRgb(window.data, offset)) };
}

function luminance(data, offset) {
  return (data[offset] + data[offset + 1] + data[offset + 2]) / CHANNELS;
}

function gradientMagnitude(window, x, y) {
  const { width, data } = window;
  const at = (xx, yy) => luminance(data, (yy * width + xx) * CHANNELS);
  const gx = (at(x + 1, y) - at(x - 1, y)) / 2;
  const gy = (at(x, y + 1) - at(x, y - 1)) / 2;
  return Math.hypot(gx, gy);
}

function hasBothNeighbours(window, x, y) {
  return x >= 1 && y >= 1 && x <= window.width - 2 && y <= window.height - 2;
}

function forEachOutlinePoint(rings, stepM, visit) {
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [ae, an] = ring[i];
      const [be, bn] = ring[(i + 1) % ring.length];
      const length = Math.hypot(be - ae, bn - an);
      const count = Math.ceil(length / stepM);
      for (let k = 0; k < count; k++) {
        const t = (k * stepM) / length;
        visit(ae + t * (be - ae), an + t * (bn - an));
      }
    }
  }
}

export function outlineSharpness(rings, origin, window, { stepM = OUTLINE_STEP_M } = {}) {
  let sum = 0;
  let points = 0;
  forEachOutlinePoint(rings, stepM, (e, n) => {
    const [col, row] = epsg5186ToPixelIndex(origin, [e, n]);
    const x = col - window.colStart;
    const y = row - window.rowStart;
    if (!hasBothNeighbours(window, x, y)) return;
    sum += gradientMagnitude(window, x, y);
    points++;
  });
  return { score: points ? sum / points : null, points };
}

export function measureRoof(rings, origin, window, { insetM = ROOF_INSET_M, stepM = OUTLINE_STEP_M } = {}) {
  const { rule, count, samples } = roofSamples(rings, origin, window, { insetM });
  const { score, points } = outlineSharpness(rings, origin, window, { stepM });
  return {
    rgb: rule === 'insufficient' ? null : medianColor(samples),
    samples: count,
    rule,
    score,
    scorePoints: points,
  };
}
