const RAD = Math.PI / 180;

export function markerRadius(distance_m, { fov_deg, viewportH_px, px = 5, min_m = 2 }) {
  const mPerPx = (2 * distance_m * Math.tan((fov_deg * RAD) / 2)) / viewportH_px;
  return Math.max(min_m, px * mPerPx);
}

const STEP = Math.log(1.1);
export function quantizeScale(v) {
  return Math.exp(Math.round(Math.log(v) / STEP) * STEP);
}

const SHARED_MARKER_PX = 2.5;
const HYDRANT_FAR_PX = 1;
const MIN_MARKER_RADIUS_M = 1.5;
export const STATION_SIZE_FACTOR = 1.8;
export const QUIET_HYDRANT_DISTANCE_M = 1200;
const SCHOOLZONE_SIGN_SIZE_FACTOR = 1.6;

export function hydrantMarkerPx(distance_m, { near_m = 1500, fit_m }) {
  if (distance_m <= near_m) return SHARED_MARKER_PX;
  if (distance_m >= fit_m) return HYDRANT_FAR_PX;
  const t = Math.log(distance_m / near_m) / Math.log(fit_m / near_m);
  return SHARED_MARKER_PX + (HYDRANT_FAR_PX - SHARED_MARKER_PX) * t;
}

export function facilityMarkerRadii(distance_m, { fov_deg, viewportH_px, fit_m }) {
  const radiusAt = (px) => quantizeScale(markerRadius(distance_m, { fov_deg, viewportH_px, px, min_m: MIN_MARKER_RADIUS_M }));
  return { shared: radiusAt(SHARED_MARKER_PX), hydrant: radiusAt(hydrantMarkerPx(distance_m, { fit_m })) };
}

export function stationMarkerRadius(sharedRadius_m) {
  return sharedRadius_m * STATION_SIZE_FACTOR;
}

export function schoolzoneSignRadius(sharedRadius_m) {
  return sharedRadius_m * SCHOOLZONE_SIGN_SIZE_FACTOR;
}

const exampleCircleNotice = (radius_m) => `위치 기준 ${radius_m} m 예시 원 · 실제 지정 경계 자료 없음`;

const row = (label, value) => (value === undefined || value === null || value === '' ? null : [label, String(value)]);
const compact = (rows) => rows.filter(Boolean);

export function hydrantCard(h) {
  const title = h.subtype ? `${h.type} (${h.subtype})` : h.type;
  return {
    kind: '소화전·급수탑',
    title,
    rows: compact([
      row('유형', title),
      row('관할 센터', h.center ?? '정보 없음'),
      row('위치', h.location),
      row('주소', h.address),
      h.protector === undefined ? null : row('보호틀', h.protector ? '있음' : '없음'),
      row('설치연도', h.installYear),
      row('출수압력', h.pressure),
      row('시설번호', h.id.slice(h.id.indexOf(':') + 1)),
    ]),
  };
}

export function schoolzoneCard(z) {
  return {
    kind: '어린이보호구역',
    title: z.facility,
    rows: compact([
      row('대상 시설', z.facility),
      row('시설 종류', z.kind),
      row('주소', z.address),
      row('관할 경찰서', z.police),
      z.cctv === undefined ? null : row('CCTV', `${z.cctv}대`),
      row('표시 반경', exampleCircleNotice(z.radius_m)),
      row('관리기관', z.institution),
      row('기준일', z.referenceDate),
    ]),
  };
}

const vehicleList = (v) => Object.entries(v).map(([k, n]) => (n > 1 ? `${k} ${n}` : k)).join(', ');

export function stationCard(s) {
  let count = null;
  if (s.vehicleCount !== undefined) count = s.vehicles ? `${s.vehicleCount}대` : `${s.vehicleCount}대 (종류 미기재)`;
  const origin = s.coordSource === 'centers'
    ? `인천 119안전센터 위치${s.referenceDate ? ` (${s.referenceDate})` : ''}`
    : `소방청 전국소방서 좌표현황${s.registeredAt ? ` (${s.registeredAt} 등록)` : ''}`;
  return {
    kind: '소방서·119안전센터',
    title: s.name,
    rows: compact([
      row('구분', s.kind === '안전센터' ? '119안전센터' : s.kind),
      row('소속', s.parent),
      row('주소', s.address),
      row('전화', s.phone),
      s.vehicles ? row('배치 차량', vehicleList(s.vehicles)) : null,
      row('차량 대수', count),
      s.aliases?.length ? row('옛 이름', s.aliases.join(', ')) : null,
      row('위치 출처', origin),
    ]),
  };
}
