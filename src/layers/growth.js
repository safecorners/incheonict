export const UNKNOWN_YEAR_PLATE_M = 0.5;

const clamp01 = (value) => Math.min(1, Math.max(0, value));

export const unknownHeight = ({ unknown_m = UNKNOWN_YEAR_PLATE_M }) => unknown_m;

export const standsUpTo = (year) => ({ year: year + 1, span_years: 1 });

export function heightShare(growth, year, height_m) {
  if (!growth) return 1;
  if (!year) return Math.min(1, unknownHeight(growth) / height_m);
  return clamp01((growth.year - year) / growth.span_years);
}
