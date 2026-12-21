import { CODE_BYTES, buildingNoise, withRoofBit, writeSurfaceCode } from './surface-code.js';

const VERTICES_PER_RING_VERTEX = 2;

export function buildingVertexStarts({ count, ringVert, polyRing, buildingPoly }) {
  const starts = new Uint32Array(count + 1);
  for (let i = 0; i <= count; i++) starts[i] = VERTICES_PER_RING_VERTEX * ringVert[polyRing[buildingPoly[i]]];
  return starts;
}

function ringArea(xz, from, to) {
  let s = 0;
  for (let i = from, j = to - 1; i < to; j = i++) s += xz[2 * j] * xz[2 * i + 1] - xz[2 * i] * xz[2 * j + 1];
  return s / 2;
}

export function buildingSurfaceCodes({ count, xz, ringVert, polyRing, buildingPoly, floors, years }) {
  const surface = new Uint8Array(CODE_BYTES * count);
  for (let i = 0; i < count; i++) {
    const corner = ringVert[polyRing[buildingPoly[i]]];
    writeSurfaceCode(surface, CODE_BYTES * i, { noise: buildingNoise(xz[2 * corner], xz[2 * corner + 1]), isTop: false, year: years?.[i] ?? 0, floors: floors?.[i] ?? 0 });
  }
  return surface;
}

export function buildExtrusion(d, triangulate, surface = buildingSurfaceCodes(d)) {
  const { count, xz, heights, ringVert, polyRing, buildingPoly } = d;
  const V = xz.length / 2;
  const positions = new Float32Array(V * 2 * 3);
  const codes = new Uint8Array(V * 2 * CODE_BYTES);
  const vertexHeight = new Float32Array(V);
  for (let i = 0; i < count; i++) {
    const v0 = ringVert[polyRing[buildingPoly[i]]];
    const v1 = ringVert[polyRing[buildingPoly[i + 1]]];
    vertexHeight.fill(heights[i], v0, v1);
    const wallCode = surface.subarray(CODE_BYTES * i, CODE_BYTES * (i + 1));
    const roofCode = withRoofBit(wallCode);
    for (let k = v0; k < v1; k++) {
      codes.set(wallCode, CODE_BYTES * 2 * k);
      codes.set(roofCode, CODE_BYTES * (2 * k + 1));
    }
  }
  for (let k = 0; k < V; k++) {
    const x = xz[2 * k];
    const z = xz[2 * k + 1];
    positions.set([x, 0, z, x, vertexHeight[k], z], 6 * k);
  }

  let roofBound = 0;
  for (let p = 0; p + 1 < polyRing.length; p++) {
    const nRings = polyRing[p + 1] - polyRing[p];
    roofBound += Math.max(0, ringVert[polyRing[p + 1]] - ringVert[polyRing[p]] + 2 * (nRings - 1) - 2);
  }
  const indices = new Uint32Array((2 * V + roofBound) * 3);
  const triStart = new Uint32Array(count + 1);
  let t = 0;
  const tri = (a, b, c) => { indices[3 * t] = a; indices[3 * t + 1] = b; indices[3 * t + 2] = c; t++; };

  for (let i = 0; i < count; i++) {
    triStart[i] = t;
    for (let p = buildingPoly[i]; p < buildingPoly[i + 1]; p++) {
      for (let r = polyRing[p]; r < polyRing[p + 1]; r++) {
        const from = ringVert[r];
        const to = ringVert[r + 1];
        const isOuter = r === polyRing[p];
        const area = ringArea(xz, from, to);
        const reverse = isOuter ? area > 0 : area < 0;
        const n = to - from;
        for (let e = 0; e < n; e++) {
          let a = from + e;
          let b = from + ((e + 1) % n);
          if (reverse) [a, b] = [b, a];
          tri(2 * a, 2 * b, 2 * b + 1);
          tri(2 * a, 2 * b + 1, 2 * a + 1);
        }
      }
      const ringPts = (r) => {
        const pts = [];
        for (let k = ringVert[r]; k < ringVert[r + 1]; k++) pts.push([xz[2 * k], xz[2 * k + 1]]);
        return pts;
      };
      const contour = ringPts(polyRing[p]);
      const holes = [];
      for (let r = polyRing[p] + 1; r < polyRing[p + 1]; r++) holes.push(ringPts(r));
      const polygonFirstVertex = ringVert[polyRing[p]];
      for (const [a, b, c] of triangulate(contour, holes)) {
        const ia = polygonFirstVertex + a;
        const ib = polygonFirstVertex + b;
        const ic = polygonFirstVertex + c;
        const ux = xz[2 * ib] - xz[2 * ia];
        const uz = xz[2 * ib + 1] - xz[2 * ia + 1];
        const vx = xz[2 * ic] - xz[2 * ia];
        const vz = xz[2 * ic + 1] - xz[2 * ia + 1];
        if (uz * vx - ux * vz >= 0) tri(2 * ia + 1, 2 * ib + 1, 2 * ic + 1);
        else tri(2 * ia + 1, 2 * ic + 1, 2 * ib + 1);
      }
    }
  }
  triStart[count] = t;
  return { positions, codes, indices: indices.subarray(0, 3 * t), triStart, triangleCount: t };
}

const UINT16_LIMIT = 65536;

export const indexArrayFor = (vertexCount, length) => (vertexCount < UINT16_LIMIT ? new Uint16Array(length) : new Uint32Array(length));

export function buildingSlice(g, i) {
  const from = 3 * g.triStart[i];
  const to = 3 * g.triStart[i + 1];
  let first = Infinity;
  let last = -Infinity;
  for (let k = from; k < to; k++) { first = Math.min(first, g.indices[k]); last = Math.max(last, g.indices[k]); }
  const count = last - first + 1;
  const indices = indexArrayFor(count, to - from);
  for (let k = from; k < to; k++) indices[k - from] = g.indices[k] - first;
  return { first, count, indices };
}

export function buildingAtTriangle(triStart, face) {
  let lo = 0;
  let hi = triStart.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (triStart[mid] <= face) lo = mid; else hi = mid - 1;
  }
  return lo;
}

function rayTriangle(o, d, P, ia, ib, ic) {
  const ax = P[3 * ia], ay = P[3 * ia + 1], az = P[3 * ia + 2];
  const e1x = P[3 * ib] - ax, e1y = P[3 * ib + 1] - ay, e1z = P[3 * ib + 2] - az;
  const e2x = P[3 * ic] - ax, e2y = P[3 * ic + 1] - ay, e2z = P[3 * ic + 2] - az;
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return -1;
  const inv = 1 / det;
  const tx = o[0] - ax, ty = o[1] - ay, tz = o[2] - az;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return -1;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < 0 || u + v > 1) return -1;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t > 1e-9 ? t : -1;
}

export function rayBoxSpan(o, d, min, max) {
  let t0 = 0;
  let t1 = Infinity;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-15) {
      if (o[a] < min[a] || o[a] > max[a]) return null;
      continue;
    }
    let ta = (min[a] - o[a]) / d[a];
    let tb = (max[a] - o[a]) / d[a];
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

const PENCIL_TURN_COS = Math.cos((20 * Math.PI) / 180);

const samePoint = (xz, a, b) => xz[2 * a] === xz[2 * b] && xz[2 * a + 1] === xz[2 * b + 1];

function turnsSharply(xz, from, to, at) {
  let before = at;
  let after = at;
  do before = before > from ? before - 1 : to - 1; while (before !== at && samePoint(xz, before, at));
  do after = after + 1 < to ? after + 1 : from; while (after !== at && samePoint(xz, after, at));
  const inX = xz[2 * at] - xz[2 * before];
  const inZ = xz[2 * at + 1] - xz[2 * before + 1];
  const outX = xz[2 * after] - xz[2 * at];
  const outZ = xz[2 * after + 1] - xz[2 * at + 1];
  return inX * outX + inZ * outZ <= PENCIL_TURN_COS * Math.sqrt((inX * inX + inZ * inZ) * (outX * outX + outZ * outZ));
}

export function wireIndices({ ringVert, xz }) {
  const ringVertices = ringVert[ringVert.length - 1];
  const indices = indexArrayFor(2 * ringVertices, 4 * ringVertices);
  let pencilCount = 0;
  let flatStart = indices.length;
  for (let r = 0; r + 1 < ringVert.length; r++) {
    const from = ringVert[r];
    const to = ringVert[r + 1];
    for (let a = from; a < to; a++) {
      const b = a + 1 < to ? a + 1 : from;
      indices[pencilCount++] = 2 * a + 1;
      indices[pencilCount++] = 2 * b + 1;
      if (turnsSharply(xz, from, to, a)) {
        indices[pencilCount++] = 2 * a;
        indices[pencilCount++] = 2 * a + 1;
      } else {
        indices[--flatStart] = 2 * a + 1;
        indices[--flatStart] = 2 * a;
      }
    }
  }
  return { indices, pencilCount };
}

export function roofOnlyIndices(indices) {
  const isRoof = (t) => (indices[t] & indices[t + 1] & indices[t + 2] & 1) === 1;
  let roofTriangles = 0;
  for (let t = 0; t < indices.length; t += 3) if (isRoof(t)) roofTriangles++;
  const roof = new indices.constructor(3 * roofTriangles);
  let w = 0;
  for (let t = 0; t < indices.length; t += 3) {
    if (!isRoof(t)) continue;
    roof[w++] = indices[t];
    roof[w++] = indices[t + 1];
    roof[w++] = indices[t + 2];
  }
  return roof;
}

const BOX_CORNERS = [[0, 1], [2, 1], [2, 3], [0, 3]];

export function boxArrays({ count, bounds, heights, surface }) {
  const positions = new Float32Array(count * 8 * 3);
  const codes = new Uint8Array(count * 8 * CODE_BYTES);
  const indices = indexArrayFor(count * 8, count * 30);
  let w = 0;
  const tri = (a, b, c) => { indices[w++] = a; indices[w++] = b; indices[w++] = c; };
  for (let i = 0; i < count; i++) {
    const first = 8 * i;
    const wallCode = surface.subarray(CODE_BYTES * i, CODE_BYTES * (i + 1));
    const roofCode = withRoofBit(wallCode);
    BOX_CORNERS.forEach(([xAt, zAt], c) => {
      const x = bounds[4 * i + xAt];
      const z = bounds[4 * i + zAt];
      positions.set([x, 0, z, x, heights[i], z], 3 * (first + 2 * c));
      codes.set(wallCode, CODE_BYTES * (first + 2 * c));
      codes.set(roofCode, CODE_BYTES * (first + 2 * c + 1));
    });
    for (let c = 0; c < 4; c++) {
      const a = first + 2 * c;
      const b = first + 2 * ((c + 1) % 4);
      tri(b, a, a + 1);
      tri(b, a + 1, b + 1);
    }
    tri(first + 1, first + 7, first + 5);
    tri(first + 1, first + 5, first + 3);
  }
  return { positions, codes, indices };
}

export function buildingBounds(d) {
  const { count, xz, heights, ringVert, polyRing, buildingPoly } = d;
  const bounds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let k = ringVert[polyRing[buildingPoly[i]]]; k < ringVert[polyRing[buildingPoly[i + 1]]]; k++) {
      const x = xz[2 * k], z = xz[2 * k + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    bounds.set([x0, z0, x1, z1], 4 * i);
  }
  return { count, bounds, heights };
}

const atFullHeight = () => 1;

export function createBuildingPicker(g, { cell_m = 64 } = {}) {
  const { count, bounds: bbox, heights } = g;
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity, maxH = 0;
  for (let i = 0; i < count; i++) {
    minX = Math.min(minX, bbox[4 * i]); minZ = Math.min(minZ, bbox[4 * i + 1]); maxX = Math.max(maxX, bbox[4 * i + 2]); maxZ = Math.max(maxZ, bbox[4 * i + 3]);
    maxH = Math.max(maxH, heights[i]);
  }
  const cols = Math.max(1, Math.ceil((maxX - minX) / cell_m) || 1);
  const rows = Math.max(1, Math.ceil((maxZ - minZ) / cell_m) || 1);
  const cellOf = (v, min, n) => Math.min(n - 1, Math.max(0, Math.floor((v - min) / cell_m)));
  const cellStart = new Uint32Array(cols * rows + 1);
  const forCells = (i, fn) => {
    const c0 = cellOf(bbox[4 * i], minX, cols), c1 = cellOf(bbox[4 * i + 2], minX, cols);
    const r0 = cellOf(bbox[4 * i + 1], minZ, rows), r1 = cellOf(bbox[4 * i + 3], minZ, rows);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) fn(r * cols + c);
  };
  for (let i = 0; i < count; i++) forCells(i, (cell) => cellStart[cell + 1]++);
  for (let c = 0; c < cols * rows; c++) cellStart[c + 1] += cellStart[c];
  const cellItems = new Uint32Array(cellStart[cols * rows]);
  const fill = cellStart.slice(0, cols * rows);
  for (let i = 0; i < count; i++) forCells(i, (cell) => { cellItems[fill[cell]++] = i; });
  const stamp = new Uint32Array(count);
  let epoch = 0;

  function raycast(o, dir, far = Infinity, shareOf = atFullHeight) {
    const span = rayBoxSpan(o, dir, [minX, 0, minZ], [maxX, maxH, maxZ]);
    if (!span) return null;
    const [tIn, tOut] = span;
    epoch++;
    const origin = [...o];
    const direction = [...dir];
    let best = Math.min(far, Infinity);
    let bestB = -1;
    let bestFace = -1;
    const sx = o[0] + dir[0] * tIn;
    const sz = o[2] + dir[2] * tIn;
    let c = cellOf(sx, minX, cols);
    let r = cellOf(sz, minZ, rows);
    const stepC = dir[0] > 0 ? 1 : -1;
    const stepR = dir[2] > 0 ? 1 : -1;
    const nextX = minX + (c + (stepC > 0 ? 1 : 0)) * cell_m;
    const nextZ = minZ + (r + (stepR > 0 ? 1 : 0)) * cell_m;
    let tMaxC = Math.abs(dir[0]) < 1e-15 ? Infinity : (nextX - o[0]) / dir[0];
    let tMaxR = Math.abs(dir[2]) < 1e-15 ? Infinity : (nextZ - o[2]) / dir[2];
    const tDeltaC = Math.abs(dir[0]) < 1e-15 ? Infinity : cell_m / Math.abs(dir[0]);
    const tDeltaR = Math.abs(dir[2]) < 1e-15 ? Infinity : cell_m / Math.abs(dir[2]);
    let tEnter = tIn;
    while (c >= 0 && c < cols && r >= 0 && r < rows && tEnter <= tOut && tEnter <= best) {
      const cell = r * cols + c;
      for (let k = cellStart[cell]; k < cellStart[cell + 1]; k++) {
        const b = cellItems[k];
        if (stamp[b] === epoch) continue;
        stamp[b] = epoch;
        const share = shareOf(b);
        if (share <= 0) continue;
        origin[1] = o[1] / share;
        direction[1] = dir[1] / share;
        const box = rayBoxSpan(origin, direction, [bbox[4 * b], 0, bbox[4 * b + 1]], [bbox[4 * b + 2], heights[b], bbox[4 * b + 3]]);
        if (!box || box[0] > best) continue;
        for (let f = g.triStart[b]; f < g.triStart[b + 1]; f++) {
          const t = rayTriangle(origin, direction, g.positions, g.indices[3 * f], g.indices[3 * f + 1], g.indices[3 * f + 2]);
          if (t > 0 && t < best) { best = t; bestB = b; bestFace = f; }
        }
      }
      if (tMaxC < tMaxR) { tEnter = tMaxC; tMaxC += tDeltaC; c += stepC; } else { tEnter = tMaxR; tMaxR += tDeltaR; r += stepR; }
    }
    if (bestB < 0) return null;
    return { building: bestB, faceIndex: bestFace, distance: best, point: [o[0] + dir[0] * best, o[1] + dir[1] * best, o[2] + dir[2] * best] };
  }

  return { raycast, cells: cols * rows };
}

const HEIGHT_NOTE = { floors: '층수 × 3 m로 추정', default: '높이·층수 정보 없음, 기본값', corrected: '층수 × 3 m로 표시 높이를 고쳤다' };
const num = (v) => String(Math.round(v * 100) / 100);

const countText = (n) => n.toLocaleString('ko-KR');

export function buildingCard(a, { sameYear = 0, nearest = [] } = {}) {
  const rows = [];
  if (a.use) rows.push(['용도', a.use]);
  if (a.floors) rows.push(['층수', `지상 ${a.floors}층`]);
  rows.push(['높이', a.heightSource === 'height' ? `${num(a.height_m)} m` : `약 ${num(a.height_m)} m (${HEIGHT_NOTE[a.heightSource]})`]);
  if (a.rawHeight_m) rows.push(['원본 높이', `${num(a.rawHeight_m)} m (층당 30 m를 넘어 믿지 않음)`]);
  if (!a.year) rows.push(['사용승인', '연도 모름']);
  if (a.address) rows.push(['주소', a.address]);
  if (a.name) rows.push(['건물명', a.name]);
  rows.push(['건축면적', `${num(a.area_m2)} m²`]);
  rows.push(...nearest);
  rows.push(['PNU', a.pnu]);
  const card = { kind: '건물', title: a.name || a.use || '건물', rows };
  if (a.year) card.toggle = { value: a.year, label: `${a.year}년 사용승인 · 같은 해 ${countText(sameYear)}동` };
  return card;
}

export function pickableChunks(chunks, built) {
  let left = built;
  return chunks.map((c) => {
    const count = Math.min(c.count, left);
    left -= count;
    return count === c.count ? c : { ...c, count };
  });
}
