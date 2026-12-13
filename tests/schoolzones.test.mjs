import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildSchoolzones, DEFAULT_RADIUS_M } from '../scripts/process/schoolzones.mjs';

const WINDOW = [126.60, 37.40, 126.80, 37.50];
const ROW = {
  fcltyKnd: '초등학교', trgetFcltyNm: '연수초등학교', rdnmadr: '인천광역시 연수구 원인재로 324', lnmadr: '인천광역시 연수구 연수동 532-1',
  latitude: '37.42225853', longitude: '126.6949016', institutionNm: '인천광역시 연수구청', cmptncPolcsttnNm: '인천연수경찰서',
  cctvYn: 'Y', cctvNumber: '1', prtcareaRw: '', referenceDate: '2026-05-28', insttCode: '3520000', insttNm: '인천광역시 연수구',
};
const row = (over) => ({ ...ROW, ...over });

describe('buildSchoolzones', () => {
  test('계약 형태(id, facility, radius_m=300, coord)와 카드용 필드를 만든다', () => {
    const { zones } = buildSchoolzones([ROW], WINDOW);
    assert.deepEqual(zones[0], {
      id: '3520000:연수초등학교', facility: '연수초등학교', kind: '초등학교', radius_m: 300, coord: [126.6949016, 37.42225853],
      address: '인천광역시 연수구 원인재로 324', police: '인천연수경찰서', cctv: 1, institution: '인천광역시 연수구청', referenceDate: '2026-05-28',
    });
    assert.equal(DEFAULT_RADIUS_M, 300);
  });

  test('CCTV가 없다고 하면 0대, 값이 없으면 필드를 두지 않는다', () => {
    const { zones } = buildSchoolzones([row({ trgetFcltyNm: 'a', cctvYn: 'N', cctvNumber: '' }), row({ trgetFcltyNm: 'b', cctvYn: '', cctvNumber: '' })], WINDOW);
    assert.equal(zones[0].cctv, 0);
    assert.equal('cctv' in zones[1], false);
  });

  test('AOI 판정 함수를 받으면 그 밖의 구역을 창 밖으로 센다', () => {
    const { zones, stats } = buildSchoolzones([row({}), row({ trgetFcltyNm: 'east', longitude: '126.79' })], ([lon]) => lon < 126.78);
    assert.deepEqual(zones.map((z) => z.facility), [ROW.trgetFcltyNm.trim()]);
    assert.equal(stats.dropped.outOfWindow, 1);
  });

  test('창 밖, 좌표 없음은 사유별로 버린다', () => {
    const { zones, stats } = buildSchoolzones([row({}), row({ trgetFcltyNm: 'far', latitude: '34.76', longitude: '127.67' }), row({ trgetFcltyNm: 'none', latitude: '', longitude: '' })], WINDOW);
    assert.equal(zones.length, 1);
    assert.deepEqual(stats.dropped, { outOfWindow: 1, noCoord: 1, duplicate: 0 });
    assert.equal(stats.raw, 3);
  });

  test('같은 기관·이름에 위치가 다르면 접미사를 붙이고, 위치까지 같으면 중복으로 버린다', () => {
    const { zones, stats } = buildSchoolzones([row({}), row({ latitude: '37.43' }), row({})], WINDOW);
    assert.deepEqual(zones.map((z) => z.id), ['3520000:연수초등학교', '3520000:연수초등학교~2']);
    assert.equal(stats.dropped.duplicate, 1);
  });

  test('시설 종류별 건수를 센다', () => {
    const { stats } = buildSchoolzones([row({}), row({ trgetFcltyNm: 'x', fcltyKnd: '어린이집' })], WINDOW);
    assert.deepEqual(stats.byKind, { 초등학교: 1, 어린이집: 1 });
  });
});
