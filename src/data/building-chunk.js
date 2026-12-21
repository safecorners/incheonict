import { decodeBuildingGeometry } from './decode.js';
import { buildExtrusion, buildingBounds, buildingSurfaceCodes, indexArrayFor, wireIndices } from '../layers/building-mesh.js';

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

export function prepareChunk(payload, triangulate, { wire = false } = {}) {
  const d = decodeBuildingGeometry(payload);
  const surface = buildingSurfaceCodes(d);
  const g = buildExtrusion(d, triangulate, surface);
  const { bounds, heights } = buildingBounds(d);
  const indices = indexArrayFor(g.positions.length / 3, g.indices.length);
  indices.set(g.indices);
  const chunk = {
    count: d.count,
    positions: g.positions,
    codes: g.codes,
    surface,
    indices,
    triStart: g.triStart,
    triangleCount: g.triangleCount,
    bounds,
    heights,
    box: chunkBox(bounds, heights, d.count),
  };
  if (wire) {
    const { indices: wireLines, pencilCount } = wireIndices(d);
    Object.assign(chunk, { wire: wireLines, pencilCount });
  }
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

export function mergeChunks(chunks) {
  const sum = (key) => chunks.reduce((s, c) => s + c[key].length, 0);
  const positions = new Float32Array(sum('positions'));
  const codes = new Uint8Array(sum('codes'));
  const indices = new Uint32Array(sum('indices'));
  let vertexOffset = 0;
  let floatOffset = 0;
  let indexOffset = 0;
  for (const c of chunks) {
    positions.set(c.positions, floatOffset);
    codes.set(c.codes, floatOffset);
    for (let k = 0; k < c.indices.length; k++) indices[indexOffset + k] = c.indices[k] + vertexOffset;
    floatOffset += c.positions.length;
    indexOffset += c.indices.length;
    vertexOffset += c.positions.length / 3;
  }
  return { positions, codes, indices, triangleCount: indices.length / 3 };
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
