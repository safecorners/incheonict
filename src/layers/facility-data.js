// 시설 레이어의 순수 함수 (three.js 없이 테스트할 수 있음): 마커 크기, 정보 카드 내용.
const RAD = Math.PI / 180;

// 화면에서 px 반경으로 보이는 월드 반경(m). 가까이 가도 min_m보다 작아지지 않는다.
export function markerRadius(distance_m, { fov_deg, viewportH_px, px = 5, min_m = 2 }) {
  const mPerPx = (2 * distance_m * Math.tan((fov_deg * RAD) / 2)) / viewportH_px;
  return Math.max(min_m, px * mPerPx);
}

// 로그 10% 계단. 줌을 조금 바꿀 때마다 인스턴스 행렬을 다시 쓰지 않기 위함.
const STEP = Math.log(1.1);
export function quantizeScale(v) {
  return Math.exp(Math.round(Math.log(v) / STEP) * STEP);
}

// 정보 카드: { kind, title, rows: [[이름, 값]…] }. 값이 없는 행은 만들지 않는다(관할 센터는 '정보 없음'으로 남긴다).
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
      row('표시 반경', `${z.radius_m} m`),
      row('관리기관', z.institution),
      row('기준일', z.referenceDate),
    ]),
  };
}
