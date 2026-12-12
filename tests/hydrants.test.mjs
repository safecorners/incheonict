import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { parseStandardPage } from '../scripts/lib/datago-standard.mjs';
import { HYDRANT_TYPES, buildHydrants } from '../scripts/process/hydrants.mjs';
import { ROOT } from '../scripts/lib/common.mjs';

const WINDOW = [126.60, 37.40, 126.80, 37.50];
const page = parseStandardPage(readFileSync(new URL('./fixtures/datago-standard-page.json', import.meta.url), 'utf8'));
const row = (over) => ({ ...page.items[0], ...over });

describe('HYDRANT_TYPES', () => {
  test('시설유형코드 6종을 유형·세부유형으로 옮긴다 (근거: fcltyNo 표기 교차표)', () => {
    assert.deepEqual(HYDRANT_TYPES['1'], { type: '소화전', subtype: '지상식' });
    assert.deepEqual(HYDRANT_TYPES['2'], { type: '소화전', subtype: '지하식' });
    assert.deepEqual(HYDRANT_TYPES['3'], { type: '급수탑' });
    assert.deepEqual(HYDRANT_TYPES['4'], { type: '저수조' });
    assert.deepEqual(HYDRANT_TYPES['5'], { type: '소화전', subtype: '승하강식' });
    assert.deepEqual(HYDRANT_TYPES['6'], { type: '비상소화장치' });
  });
});

describe('buildHydrants', () => {
  test('실제 응답 형태의 항목을 계약 형태(id, type, center, coord [lon, lat])로 바꾼다', () => {
    const { hydrants } = buildHydrants(page.items, WINDOW);
    assert.equal(hydrants.length, 2);
    const h = hydrants[0];
    assert.equal(h.id, '1:중부-중앙-중앙050');
    assert.equal(h.type, '소화전');
    assert.equal(h.subtype, '지상식');
    assert.equal(h.typeCode, '1');
    assert.equal(h.center, '중앙119안전센터');
    assert.deepEqual(h.coord, [126.6290110565, 37.4692730058]);
    assert.equal(h.address, '인천광역시 중구 제물량로 131');
    assert.equal(h.location, '신흥약국');
    assert.equal(h.protector, false);
    assert.equal(h.pressure, 4);
  });

  test('도로명 주소가 없으면 지번 주소를 쓰고, 빈 값은 필드를 두지 않는다', () => {
    const { hydrants } = buildHydrants([row({ rdnmadr: '', lnmadr: '인천광역시 남동구 간석동 1', descLc: '', waterPressr: '' })], WINDOW);
    assert.equal(hydrants[0].address, '인천광역시 남동구 간석동 1');
    assert.equal('location' in hydrants[0], false);
    assert.equal('pressure' in hydrants[0], false);
  });

  test('데이터 창 밖, 좌표 없음, 알 수 없는 유형은 사유별로 버린다', () => {
    const { hydrants, stats } = buildHydrants([
      row({ fcltyNo: 'a' }),
      row({ fcltyNo: 'b', longitude: '126.40' }),
      row({ fcltyNo: 'c', latitude: '', longitude: '' }),
      row({ fcltyNo: 'd', fcltySeCode: '9 ' }),
    ], WINDOW);
    assert.deepEqual(hydrants.map((h) => h.id), ['1:a']);
    assert.deepEqual(stats.dropped, { outOfWindow: 1, noCoord: 1, unknownType: 1, duplicate: 0 });
    assert.equal(stats.raw, 4);
    assert.equal(stats.inWindow, 1);
  });

  test('위경도가 뒤바뀐 행은 값의 범위로 바로잡고 센다', () => {
    const { hydrants, stats } = buildHydrants([row({ latitude: '126.70', longitude: '37.45' })], WINDOW);
    assert.deepEqual(hydrants[0].coord, [126.70, 37.45]);
    assert.equal(stats.swapped, 1);
  });

  test('시설번호가 같아도 유형이 다르면 다른 시설이다', () => {
    const { hydrants } = buildHydrants([row({ fcltyNo: '송도-신송-신송001' }), row({ fcltyNo: '송도-신송-신송001', fcltySeCode: '3 ', latitude: '37.4693' })], WINDOW);
    assert.deepEqual(hydrants.map((h) => h.id), ['1:송도-신송-신송001', '3:송도-신송-신송001']);
  });

  test('번호·유형이 같고 좌표가 다르면 순서대로 접미사를 붙이고, 좌표까지 같으면 중복으로 버린다', () => {
    const { hydrants, stats } = buildHydrants([
      row({ fcltyNo: 'x' }),
      row({ fcltyNo: 'x', latitude: '37.4700' }),
      row({ fcltyNo: 'x' }),
    ], WINDOW);
    assert.deepEqual(hydrants.map((h) => h.id), ['1:x', '1:x~2']);
    assert.equal(stats.dropped.duplicate, 1);
    assert.equal(stats.suffixed, 1);
  });

  test('AOI 판정 함수를 받으면 그 밖의 시설을 창 밖으로 센다', () => {
    const westOfJemulpo = ([lon]) => lon < 126.62;
    const { hydrants, stats } = buildHydrants(page.items, westOfJemulpo);
    assert.ok(hydrants.every((h) => westOfJemulpo(h.coord)));
    assert.equal(hydrants.length + stats.dropped.outOfWindow, buildHydrants(page.items, () => true).hydrants.length);
    assert.ok(stats.dropped.outOfWindow > 0);
  });

  test('유형별 건수를 센다', () => {
    const { stats } = buildHydrants([row({ fcltyNo: 'a' }), row({ fcltyNo: 'b', fcltySeCode: '6 ' })], WINDOW);
    assert.deepEqual(stats.byType, { 소화전: 1, 비상소화장치: 1 });
  });
});

const PROCESSED = join(ROOT, 'maps', 'processed', 'namdong', 'hydrants.json');
describe('processed/hydrants.json 계약', { skip: !existsSync(PROCESSED) && '정제 결과 없음' }, () => {
  test('meta·건수·필드·창 안 좌표·id 유일', () => {
    const data = JSON.parse(readFileSync(PROCESSED, 'utf8'));
    const win = JSON.parse(readFileSync(join(ROOT, 'maps', 'processed', 'namdong', 'window.json'), 'utf8')).bbox;
    assert.equal(data.meta.source, 'hydrants');
    assert.ok(data.hydrants.length > 0);
    assert.equal(data.meta.count, data.hydrants.length);
    assert.equal(new Set(data.hydrants.map((h) => h.id)).size, data.hydrants.length);
    for (const h of data.hydrants) {
      assert.ok(h.id && h.type, h.id);
      const [lon, lat] = h.coord;
      assert.ok(lon >= win[0] && lon <= win[2] && lat >= win[1] && lat <= win[3], h.id);
    }
    const manifest = JSON.parse(readFileSync(join(ROOT, 'maps', 'manifest.json'), 'utf8')).sources.find((s) => s.id === 'hydrants').regions.namdong;
    assert.equal(manifest.counts.inWindow, data.hydrants.length);
  });
});
