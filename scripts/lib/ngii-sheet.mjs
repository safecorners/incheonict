import { wgs84ToEpsg5186 } from '../../src/geo/tm.js';

export const SHEET_MARGIN_WEST_M = 50;
export const SHEET_MARGIN_NORTH_M = 49;
export const ORTHO_PIXEL_SIZE_M = 0.25;

const SHEET_NUMBER = /^(\d{2})(\d)(\d{2})(\d{3})?$/;
const MIN_LAT_DEG = 33;
const MAX_LAT_DEG = 38;
const MIN_LON_DIGIT = 4;
const LON_HUNDREDS_DEG = 120;
const SCALE_50K_PER_DEGREE = 4;
const SCALE_50K_COUNT = SCALE_50K_PER_DEGREE * SCALE_50K_PER_DEGREE;
const SCALE_5K_PER_50K = 10;
const SCALE_5K_COUNT = SCALE_5K_PER_50K * SCALE_5K_PER_50K;
const MINUTES_PER_DEGREE = 60;
const SCALE_50K_MINUTES = MINUTES_PER_DEGREE / SCALE_50K_PER_DEGREE;
const SCALE_5K_MINUTES = SCALE_50K_MINUTES / SCALE_5K_PER_50K;

function invalidSheet(sheet, reason) {
  return new Error(`도엽 번호 ${JSON.stringify(sheet)}: ${reason}`);
}

function rowColumn(index, perSide) {
  return [Math.floor((index - 1) / perSide), (index - 1) % perSide];
}

function parseSheetNumber(sheet) {
  const text = Number.isInteger(sheet) ? String(sheet) : sheet;
  const match = typeof text === 'string' ? SHEET_NUMBER.exec(text) : null;
  if (!match) throw invalidSheet(sheet, '1:50,000(5자리) 또는 1:5,000(8자리) 숫자여야 합니다');
  const [, latText, lonDigitText, index50kText, index5kText] = match;
  const latDeg = Number(latText);
  const lonDigit = Number(lonDigitText);
  const index50k = Number(index50kText);
  if (latDeg < MIN_LAT_DEG || latDeg > MAX_LAT_DEG) throw invalidSheet(sheet, `위도 ${latDeg}°는 범위(${MIN_LAT_DEG}~${MAX_LAT_DEG}) 밖입니다`);
  if (lonDigit < MIN_LON_DIGIT) throw invalidSheet(sheet, `경도 ${LON_HUNDREDS_DEG + lonDigit}°는 범위(${LON_HUNDREDS_DEG + MIN_LON_DIGIT}~129) 밖입니다`);
  if (index50k < 1 || index50k > SCALE_50K_COUNT) throw invalidSheet(sheet, `1:50,000 번호 ${index50kText}는 01~${SCALE_50K_COUNT} 밖입니다`);
  const index5k = index5kText === undefined ? null : Number(index5kText);
  if (index5k !== null && (index5k < 1 || index5k > SCALE_5K_COUNT)) throw invalidSheet(sheet, `1:5,000 번호 ${index5kText}는 001~${SCALE_5K_COUNT} 밖입니다`);
  return { latDeg, lonDeg: LON_HUNDREDS_DEG + lonDigit, index50k, index5k };
}

export function sheetLonLatBounds(sheet) {
  const { latDeg, lonDeg, index50k, index5k } = parseSheetNumber(sheet);
  const [row50k, col50k] = rowColumn(index50k, SCALE_50K_PER_DEGREE);
  let northMinutes = (latDeg + 1) * MINUTES_PER_DEGREE - row50k * SCALE_50K_MINUTES;
  let westMinutes = lonDeg * MINUTES_PER_DEGREE + col50k * SCALE_50K_MINUTES;
  let sizeMinutes = SCALE_50K_MINUTES;
  if (index5k !== null) {
    const [row5k, col5k] = rowColumn(index5k, SCALE_5K_PER_50K);
    northMinutes -= row5k * SCALE_5K_MINUTES;
    westMinutes += col5k * SCALE_5K_MINUTES;
    sizeMinutes = SCALE_5K_MINUTES;
  }
  return {
    west: westMinutes / MINUTES_PER_DEGREE,
    south: (northMinutes - sizeMinutes) / MINUTES_PER_DEGREE,
    east: (westMinutes + sizeMinutes) / MINUTES_PER_DEGREE,
    north: northMinutes / MINUTES_PER_DEGREE,
  };
}

export function sheetEpsg5186Bounds(sheet) {
  const { west, south, east, north } = sheetLonLatBounds(sheet);
  const corners = [[west, south], [west, north], [east, south], [east, north]].map(wgs84ToEpsg5186);
  const eastings = corners.map(([e]) => e);
  const northings = corners.map(([, n]) => n);
  return {
    minE: Math.min(...eastings), minN: Math.min(...northings),
    maxE: Math.max(...eastings), maxN: Math.max(...northings),
  };
}

export function sheetImageOrigin(sheet) {
  const { minE, maxN } = sheetEpsg5186Bounds(sheet);
  return { e: minE - SHEET_MARGIN_WEST_M, n: maxN + SHEET_MARGIN_NORTH_M };
}

export function pixelToEpsg5186(origin, [col, row]) {
  return [origin.e + col * ORTHO_PIXEL_SIZE_M, origin.n - row * ORTHO_PIXEL_SIZE_M];
}

export function pixelCenterToEpsg5186(origin, [col, row]) {
  return pixelToEpsg5186(origin, [col + 0.5, row + 0.5]);
}

export function epsg5186ToPixel(origin, [e, n]) {
  return [(e - origin.e) / ORTHO_PIXEL_SIZE_M, (origin.n - n) / ORTHO_PIXEL_SIZE_M];
}

export function epsg5186ToPixelIndex(origin, point) {
  return epsg5186ToPixel(origin, point).map(Math.floor);
}
