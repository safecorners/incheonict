export const YEAR_BASE = 1800;
export const NOISE_LEVELS = 128;
export const CODE_BYTES = 3;

const BYTE_MAX = 255;
const ROOF_BIT = 1;
const NOISE_GRID_PER_METER = 10;

const yearByte = (year) => (year > YEAR_BASE && year <= YEAR_BASE + BYTE_MAX ? year - YEAR_BASE : 0);

export function writeSurfaceCode(bytes, offset, { noise, isTop, year, floors }) {
  bytes[offset] = noise * 2 + (isTop ? ROOF_BIT : 0);
  bytes[offset + 1] = yearByte(year);
  bytes[offset + 2] = Math.min(BYTE_MAX, floors);
}

export function readSurfaceCode(bytes, offset) {
  const year = bytes[offset + 1];
  return { noise: bytes[offset] >> 1, isTop: (bytes[offset] & ROOF_BIT) === 1, year: year && YEAR_BASE + year, floors: bytes[offset + 2] };
}

export function countByYear(surfaces) {
  const byYear = new Map();
  let unknown = 0;
  for (const surface of surfaces) {
    for (let at = 1; at < surface.length; at += CODE_BYTES) {
      if (surface[at] === 0) unknown++;
      else byYear.set(YEAR_BASE + surface[at], (byYear.get(YEAR_BASE + surface[at]) ?? 0) + 1);
    }
  }
  return { byYear: new Map([...byYear].sort(([a], [b]) => a - b)), unknown };
}

export const withRoofBit = ([red, green, blue]) => [red | ROOF_BIT, green, blue];

export function buildingNoise(x, z) {
  const column = Math.round(x * NOISE_GRID_PER_METER);
  const row = Math.round(z * NOISE_GRID_PER_METER);
  let h = Math.imul(column, 374761393) + Math.imul(row, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h ^= h >>> 13;
  return (h >>> 0) % NOISE_LEVELS;
}
