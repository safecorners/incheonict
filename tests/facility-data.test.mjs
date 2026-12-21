import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { markerRadius, quantizeScale, hydrantCard, hydrantMarkerPx, facilityMarkerRadii, stationMarkerRadius, STATION_SIZE_FACTOR } from '../src/layers/facility-data.js';

describe('markerRadius', () => {
  test('화면에서 목표 픽셀 반경이 되도록 카메라 거리에 비례한다', () => {
    const r = markerRadius(10_000, { fov_deg: 35, viewportH_px: 1000, px: 5, min_m: 2 });
    assert.ok(Math.abs(r - 5 * (2 * 10_000 * Math.tan((17.5 * Math.PI) / 180)) / 1000) < 1e-9);
  });

  test('가까이 가도 최소 반경 아래로 작아지지 않는다', () => {
    assert.equal(markerRadius(50, { fov_deg: 35, viewportH_px: 1000, px: 5, min_m: 2 }), 2);
  });
});

describe('quantizeScale', () => {
  test('10% 단위 로그 계단으로 묶어 작은 줌 변화에는 같은 값을 준다', () => {
    assert.equal(quantizeScale(10), quantizeScale(10.3));
    assert.notEqual(quantizeScale(10), quantizeScale(12));
    const q = quantizeScale(37);
    assert.ok(q / 37 > 0.9 && q / 37 < 1.1);
  });
});

describe('hydrantMarkerPx (소화전 화면 반지름, a안)', () => {
  const opts = { near_m: 1500, fit_m: 24_000 };

  test('near_m 이하에서는 V2와 같은 2.5 px이다', () => {
    assert.equal(hydrantMarkerPx(1500, opts), 2.5);
    assert.equal(hydrantMarkerPx(300, opts), 2.5);
  });

  test('첫 화면 거리 fit_m 이상에서는 1 px이다', () => {
    assert.equal(hydrantMarkerPx(24_000, opts), 1);
    assert.equal(hydrantMarkerPx(60_000, opts), 1);
  });

  test('near_m의 기본값은 1,500 m다', () => {
    assert.equal(hydrantMarkerPx(1500, { fit_m: 24_000 }), 2.5);
    assert.ok(hydrantMarkerPx(1600, { fit_m: 24_000 }) < 2.5);
  });

  test('사이에서는 로그 거리로 이어져 두 거리의 기하평균에서 가운데 값 1.75 px이다', () => {
    assert.ok(Math.abs(hydrantMarkerPx(Math.sqrt(1500 * 24_000), opts) - 1.75) < 1e-9);
  });

  test('거리가 멀수록 줄어든다', () => {
    const ds = [1500, 2000, 3000, 5000, 8000, 12_000, 18_000, 24_000];
    const px = ds.map((d) => hydrantMarkerPx(d, opts));
    for (let i = 1; i < px.length; i++) assert.ok(px[i] < px[i - 1], `${ds[i]} m: ${px[i]} ≥ ${px[i - 1]}`);
  });

  test('첫 화면 거리가 near_m보다 가까워도 값이 끊기지 않는다', () => {
    assert.equal(hydrantMarkerPx(800, { near_m: 1500, fit_m: 1000 }), 2.5);
    assert.equal(hydrantMarkerPx(1600, { near_m: 1500, fit_m: 1000 }), 1);
  });
});

describe('facilityMarkerRadii (시설 마커 반지름)', () => {
  const view = { fov_deg: 35, viewportH_px: 813, fit_m: 24_000 };
  const v2SharedRadius = (d) => quantizeScale(markerRadius(d, { fov_deg: 35, viewportH_px: 813, px: 2.5, min_m: 1.5 }));
  const distances = [150, 600, 1500, 4000, 12_000, 24_000, 60_000];

  test('공유 반지름은 V2와 같다(2.5 px, 최소 1.5 m)', () => {
    for (const d of distances) assert.equal(facilityMarkerRadii(d, view).shared, v2SharedRadius(d), `${d} m`);
  });

  test('소방서 반지름은 공유 반지름에 정한 배수를 곱한다', () => {
    for (const d of distances) assert.equal(stationMarkerRadius(facilityMarkerRadii(d, view).shared), v2SharedRadius(d) * STATION_SIZE_FACTOR, `${d} m`);
  });

  test('소화전 반지름은 hydrantMarkerPx로 계산하고 최소 1.5 m를 지킨다', () => {
    for (const d of distances) {
      const want = quantizeScale(markerRadius(d, { fov_deg: 35, viewportH_px: 813, px: hydrantMarkerPx(d, { fit_m: 24_000 }), min_m: 1.5 }));
      assert.equal(facilityMarkerRadii(d, view).hydrant, want, `${d} m`);
    }
    assert.equal(facilityMarkerRadii(150, view).hydrant, quantizeScale(1.5));
  });

  test('가까이에서는 소화전과 공유 반지름이 같고, 첫 화면에서는 소화전이 2.5배 작다', () => {
    assert.equal(facilityMarkerRadii(1000, view).hydrant, facilityMarkerRadii(1000, view).shared);
    const far = facilityMarkerRadii(24_000, view);
    assert.ok(Math.abs(far.shared / far.hydrant - 2.5) < 0.3, `${far.shared / far.hydrant}`);
  });
});

describe('hydrantCard', () => {
  test('유형(세부 유형), 관할 센터, 위치, 주소를 담는다', () => {
    const card = hydrantCard({ id: '1:남동-간석-간석001', type: '소화전', subtype: '지상식', typeCode: '1', center: '간석119안전센터', coord: [126.7, 37.46], address: '인천광역시 남동구 석정로 1', location: '간석시장 앞', protector: true, installYear: 2003, pressure: 4 });
    assert.equal(card.title, '소화전 (지상식)');
    assert.equal(card.kind, '소화전·급수탑');
    assert.deepEqual(card.rows, [
      ['유형', '소화전 (지상식)'],
      ['관할 센터', '간석119안전센터'],
      ['위치', '간석시장 앞'],
      ['주소', '인천광역시 남동구 석정로 1'],
      ['보호틀', '있음'],
      ['설치연도', '2003'],
      ['출수압력', '4'],
      ['시설번호', '남동-간석-간석001'],
    ]);
  });

  test('없는 값은 행을 만들지 않는다', () => {
    const card = hydrantCard({ id: '6:x', type: '비상소화장치', typeCode: '6', coord: [126.7, 37.46] });
    assert.equal(card.title, '비상소화장치');
    assert.deepEqual(card.rows, [['유형', '비상소화장치'], ['관할 센터', '정보 없음'], ['시설번호', 'x']]);
  });
});

describe('schoolzoneCard', () => {
  test('대상 시설명을 제목으로, 종류·주소·관할 경찰서·CCTV·반경을 담는다', async () => {
    const { schoolzoneCard } = await import('../src/layers/facility-data.js');
    const card = schoolzoneCard({ id: '3530000:구월초등학교', facility: '구월초등학교', kind: '초등학교', radius_m: 300, coord: [126.7, 37.45], address: '인천광역시 남동구 예술로 1', police: '인천남동경찰서', cctv: 4, institution: '인천광역시 남동구', referenceDate: '2026-08-24' });
    assert.equal(card.kind, '어린이보호구역');
    assert.equal(card.title, '구월초등학교');
    assert.deepEqual(card.rows, [
      ['대상 시설', '구월초등학교'],
      ['시설 종류', '초등학교'],
      ['주소', '인천광역시 남동구 예술로 1'],
      ['관할 경찰서', '인천남동경찰서'],
      ['CCTV', '4대'],
      ['표시 반경', '위치 기준 300 m 예시 원 · 실제 지정 경계 자료 없음'],
      ['관리기관', '인천광역시 남동구'],
      ['기준일', '2026-08-24'],
    ]);
  });
});

describe('stationCard', () => {
  test('차량 정보가 있는 센터: 이름, 소속, 주소, 차량 종류·대수', async () => {
    const { stationCard } = await import('../src/layers/facility-data.js');
    const card = stationCard({ id: '안전센터:고잔', name: '고잔119안전센터', kind: '안전센터', parent: '공단소방서', address: '인천광역시 남동구 남동서로 208(고잔동)', phone: '032-723-5512', coord: [126.69, 37.41], coordSource: 'centers', vehicles: { 펌프차: 2, 물탱크차: 1, 구급차: 1 }, vehicleCount: 4, referenceDate: '2026-05-08' });
    assert.equal(card.kind, '소방서·119안전센터');
    assert.equal(card.title, '고잔119안전센터');
    assert.deepEqual(card.rows, [
      ['구분', '119안전센터'],
      ['소속', '공단소방서'],
      ['주소', '인천광역시 남동구 남동서로 208(고잔동)'],
      ['전화', '032-723-5512'],
      ['배치 차량', '펌프차 2, 물탱크차, 구급차'],
      ['차량 대수', '4대'],
      ['위치 출처', '인천 119안전센터 위치 (2026-05-08)'],
    ]);
  });

  test('차량 정보가 없는 센터(간석)는 차량 항목을 숨긴다', async () => {
    const { stationCard } = await import('../src/layers/facility-data.js');
    const card = stationCard({ id: '안전센터:간석', name: '간석119안전센터', kind: '안전센터', parent: '남동소방서', address: '인천광역시 남동구 백범로 248번길', coord: [126.72, 37.46], coordSource: 'stations', vehicles: null, registeredAt: '2018-03-17' });
    assert.equal(card.rows.some(([k]) => k.includes('차량')), false);
    assert.deepEqual(card.rows.at(-1), ['위치 출처', '소방청 전국소방서 좌표현황 (2018-03-17 등록)']);
  });

  test('종류 없이 총 대수만 있으면 대수만 보이고, 옛 이름을 보여 준다', async () => {
    const { stationCard } = await import('../src/layers/facility-data.js');
    const card = stationCard({ id: '안전센터:부흥', name: '부흥119안전센터', kind: '안전센터', parent: '부평소방서', aliases: ['부평'], coord: [126.72, 37.49], coordSource: 'stations', vehicles: null, vehicleCount: 4 });
    assert.deepEqual(card.rows.find(([k]) => k === '차량 대수'), ['차량 대수', '4대 (종류 미기재)']);
    assert.deepEqual(card.rows.find(([k]) => k === '옛 이름'), ['옛 이름', '부평']);
    assert.equal(card.rows.some(([k]) => k === '배치 차량'), false);
  });

  test('소방서는 구분이 소방서다', async () => {
    const { stationCard } = await import('../src/layers/facility-data.js');
    const card = stationCard({ id: '소방서:남동소방서', name: '남동소방서', kind: '소방서', parent: '남동소방서', coord: [126.71, 37.45], coordSource: 'stations', vehicles: null });
    assert.deepEqual(card.rows[0], ['구분', '소방서']);
  });
});
