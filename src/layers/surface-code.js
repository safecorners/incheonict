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
