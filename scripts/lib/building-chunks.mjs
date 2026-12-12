import { toLocal } from '../../src/geo/project.js';

export const DEFAULT_CHUNK_M = 1000;

export const chunkBlockId = (order) => `data-buildings-${order}`;

function outerRingCenter(ring, origin) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const p of ring) {
    const [x, z] = toLocal(p, origin);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  return [(x0 + x1) / 2, (z0 + z1) / 2];
}

export function chunkBuildings(buildings, { origin, size_m = DEFAULT_CHUNK_M, focus = [0, 0] }) {
  if (!(size_m > 0)) throw new Error(`조각 크기는 양수여야 합니다: ${size_m}`);
  const cells = new Map();
  for (const b of buildings) {
    const [x, z] = outerRingCenter(b.ring, origin);
    const col = Math.floor(x / size_m);
    const row = Math.floor(z / size_m);
    const key = `${col},${row}`;
    if (!cells.has(key)) cells.set(key, { col, row, buildings: [] });
    cells.get(key).buildings.push(b);
  }
  const distance = (c) => Math.hypot((c.col + 0.5) * size_m - focus[0], (c.row + 0.5) * size_m - focus[1]);
  return [...cells.values()].sort((a, b) => distance(a) - distance(b) || a.row - b.row || a.col - b.col);
}
