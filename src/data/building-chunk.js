import { decodeBuildingGeometry } from './decode.js';
import { buildExtrusion, buildingBounds, buildingVertexStarts, indexArrayFor, shadeColors, wireIndices } from '../layers/building-mesh.js';
import { ROOF_ROW_BYTES, roofRows as roofRowsOf, spreadRows } from '../layers/roof-color.js';
import { THEME } from '../theme.js';

function chunkBox(bounds, heights, count) {
  const box = [Infinity, 0, Infinity, -Infinity, 0, -Infinity];
  for (let i = 0; i < count; i++) {
    box[0] = Math.min(box[0], bounds[4 * i]);
    box[2] = Math.min(box[2], bounds[4 * i + 1]);
    box[3] = Math.max(box[3], bounds[4 * i + 2]);
    box[5] = Math.max(box[5], bounds[4 * i + 3]);
    box[4] = Math.max(box[4], heights[i]);
  }
  return box;
}

export function prepareChunk(payload, triangulate, { wire = false, roofLook = THEME.roofColor } = {}) {
  const d = decodeBuildingGeometry(payload);
  const g = buildExtrusion(d, triangulate);
  const { bounds, heights } = buildingBounds(d);
  const indices = indexArrayFor(g.positions.length / 3, g.indices.length);
  indices.set(g.indices);
  const chunk = {
    count: d.count,
    positions: g.positions,
    colors: shadeColors(g.shade),
    indices,
    triStart: g.triStart,
    triangleCount: g.triangleCount,
    bounds,
    heights,
    box: chunkBox(bounds, heights, d.count),
  };
  const roofRows = roofRowsOf(d.roof, d.count, roofLook);
  if (roofRows) {
    chunk.roofRows = roofRows;
    chunk.roofVertexRows = spreadRows(roofRows, buildingVertexStarts(d));
  }
  if (wire) chunk.wire = wireIndices(d.ringVert);
  return chunk;
}

export function prepareChunkText(text, triangulate, options, now = () => performance.now()) {
  const t0 = now();
  const payload = JSON.parse(text);
  const t1 = now();
  const chunk = prepareChunk(payload, triangulate, options);
  const t2 = now();
  return { ...chunk, timing: { parse_ms: t1 - t0, prepare_ms: t2 - t1 } };
}

function mergedRoofRows(chunks, vertexCount) {
  const rows = new Uint8Array(vertexCount * ROOF_ROW_BYTES);
  let vertexOffset = 0;
  for (const c of chunks) {
    if (c.roofVertexRows) rows.set(c.roofVertexRows, vertexOffset * ROOF_ROW_BYTES);
    vertexOffset += c.positions.length / 3;
  }
  return rows;
}

export function mergeChunks(chunks) {
  const sum = (key) => chunks.reduce((s, c) => s + c[key].length, 0);
  const positions = new Float32Array(sum('positions'));
  const colors = new Uint8Array(sum('colors'));
  const indices = new Uint32Array(sum('indices'));
  let vertexOffset = 0;
  let floatOffset = 0;
  let indexOffset = 0;
  for (const c of chunks) {
    positions.set(c.positions, floatOffset);
    colors.set(c.colors, floatOffset);
    for (let k = 0; k < c.indices.length; k++) indices[indexOffset + k] = c.indices[k] + vertexOffset;
    floatOffset += c.positions.length;
    indexOffset += c.indices.length;
    vertexOffset += c.positions.length / 3;
  }
  const merged = { positions, colors, indices, triangleCount: indices.length / 3 };
  if (chunks.some((c) => c.roofVertexRows)) merged.roofVertexRows = mergedRoofRows(chunks, vertexOffset);
  return merged;
}

export function triangulatorFrom({ ShapeUtils, Vector2 }) {
  const toVectors = (ring) => ring.map(([x, z]) => new Vector2(x, z));
  return (contour, holes) => ShapeUtils.triangulateShape(toVectors(contour), holes.map(toVectors));
}

export function chunkTransferables(chunk) {
  const buffers = new Set();
  for (const value of Object.values(chunk)) if (ArrayBuffer.isView(value)) buffers.add(value.buffer);
  return [...buffers];
}
