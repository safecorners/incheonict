import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { tileOf, satelliteTileUrl, SATELLITE_DECISION } from '../scripts/collect-vworld.mjs';

describe('위성 타일 접근 확인', () => {
  test('tileOf: 위경도 → 웹 메르카토르 타일 번호 (간석오거리역, z17)', () => {
    assert.deepEqual(tileOf([126.7079, 37.468], 17), { z: 17, x: 111668, y: 50803 });
    assert.deepEqual(tileOf([0, 0], 1), { z: 1, x: 1, y: 1 });
  });

  test('WMTS 주소의 키 자리는 경로에 들어가고, 로그용 주소에서는 가린다', () => {
    const t = { z: 17, x: 111668, y: 50803 };
    assert.equal(satelliteTileUrl(t, 'ABC-KEY'), 'https://api.vworld.kr/req/wmts/1.0.0/ABC-KEY/Satellite/17/50803/111668.jpeg');
    assert.equal(satelliteTileUrl(t), 'https://api.vworld.kr/req/wmts/1.0.0/***/Satellite/17/50803/111668.jpeg');
  });

  test('약관 판단: 저장·재배포 불가로 위성 레이어를 뺀다', () => {
    assert.equal(SATELLITE_DECISION.included, false);
    assert.match(SATELLITE_DECISION.terms.clause, /무단으로 저장하지 못합니다/);
  });
});
