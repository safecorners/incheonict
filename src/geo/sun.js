const RAD = Math.PI / 180;
const KST_OFFSET_H = 9;
const DAY_MS = 86400000;
const J2000_MS = Date.UTC(2000, 0, 1, 12);
const DAYS_PER_CENTURY = 36525;

export const INCHEON = Object.freeze({ lat: 37.485, lon: 126.66 });
export const DEFAULT_SUN_TIME = Object.freeze({ month: 10, day: 20, hour: 10, minute: 0 });
export const SUN_DAY = Object.freeze({ from_min: 8 * 60, to_min: 16 * 60 });
export const DEFAULT_SUN_MINUTES = DEFAULT_SUN_TIME.hour * 60 + DEFAULT_SUN_TIME.minute;
const DEFAULT_YEAR = 2026;

const wrap360 = (deg) => ((deg % 360) + 360) % 360;
const sinDeg = (deg) => Math.sin(deg * RAD);
const cosDeg = (deg) => Math.cos(deg * RAD);

function sunOnEcliptic(centuries) {
  const meanLongitude = 280.46646 + centuries * (36000.76983 + centuries * 0.0003032);
  const meanAnomaly = 357.52911 + centuries * (35999.05029 - centuries * 0.0001537);
  const center = (1.914602 - centuries * 0.004817) * sinDeg(meanAnomaly) + 0.019993 * sinDeg(2 * meanAnomaly) + 0.000289 * sinDeg(3 * meanAnomaly);
  const ascendingNode = 125.04 - 1934.136 * centuries;
  return {
    longitude_deg: meanLongitude + center - 0.00569 - 0.00478 * sinDeg(ascendingNode),
    obliquity_deg: 23.4393 - 0.013 * centuries + 0.00256 * cosDeg(ascendingNode),
  };
}

function sunOnEquator({ longitude_deg, obliquity_deg }) {
  return {
    declination_rad: Math.asin(sinDeg(obliquity_deg) * sinDeg(longitude_deg)),
    rightAscension_deg: Math.atan2(cosDeg(obliquity_deg) * sinDeg(longitude_deg), cosDeg(longitude_deg)) / RAD,
  };
}

const siderealAngle = (daysSinceJ2000, lon) => 280.46061837 + 360.98564736629 * daysSinceJ2000 + lon;

export function solarPosition({ year = DEFAULT_YEAR, month, day, hour, minute = 0 }, { lat, lon } = INCHEON) {
  const daysSinceJ2000 = (Date.UTC(year, month - 1, day, hour - KST_OFFSET_H, minute) - J2000_MS) / DAY_MS;
  const { declination_rad, rightAscension_deg } = sunOnEquator(sunOnEcliptic(daysSinceJ2000 / DAYS_PER_CENTURY));
  const hourAngle_rad = (siderealAngle(daysSinceJ2000, lon) - rightAscension_deg) * RAD;
  const up = sinDeg(lat) * Math.sin(declination_rad) + cosDeg(lat) * Math.cos(declination_rad) * Math.cos(hourAngle_rad);
  const east = -Math.cos(declination_rad) * Math.sin(hourAngle_rad);
  const north = cosDeg(lat) * Math.sin(declination_rad) - sinDeg(lat) * Math.cos(declination_rad) * Math.cos(hourAngle_rad);
  return { elevation_deg: Math.asin(up) / RAD, azimuth_deg: wrap360(Math.atan2(east, north) / RAD) };
}

export function sunDirection({ elevation_deg, azimuth_deg }) {
  const horizontal = cosDeg(elevation_deg);
  return [horizontal * sinDeg(azimuth_deg), sinDeg(elevation_deg), -horizontal * cosDeg(azimuth_deg)];
}

export function sunDirectionAt(minutes) {
  const { month, day } = DEFAULT_SUN_TIME;
  return sunDirection(solarPosition({ month, day, hour: Math.floor(minutes / 60), minute: minutes % 60 }));
}
