import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { parseStationName, shortCenterName, addressKeys, parseVehicles, fixKnownSwaps, buildStations } from '../scripts/process/stations.mjs';
import { ROOT } from '../scripts/lib/common.mjs';

describe('parseStationName (stations 이름 → 소속·센터명)', () => {
  test('소방서-센터-119 안전센터', () => {
    assert.deepEqual(parseStationName('공단소방서-논현-119 안전센터'), { parent: '공단소방서', short: '논현', aliases: [] });
  });
  test('소방서_인천 접미사와 (구.옛이름) 별칭', () => {
    assert.deepEqual(parseStationName('남동소방서_인천-담방(구.서창)-119 안전센터'), { parent: '남동소방서', short: '담방', aliases: ['서창'] });
  });
  test('가운데 토막의 마지막 _ 뒤가 센터명 (공단_고잔, 서부(인천)_신현, 부평_삼산)', () => {
    assert.equal(parseStationName('공단소방서-공단_고잔-119 안전센터').short, '고잔');
    assert.equal(parseStationName('서부소방서_인천-서부(인천)_신현-119 안전센터').short, '신현');
    assert.equal(parseStationName('부평소방서_인천-부평_삼산-119 안전센터').short, '삼산');
  });
  test('소방서 행은 이름 그대로', () => {
    assert.deepEqual(parseStationName('남동소방서'), { parent: '남동소방서', short: null, aliases: [] });
  });
});

describe('shortCenterName (centers 센터명 정규화)', () => {
  test('공백, 119, 안전센터 접미사를 뗀다', () => {
    assert.equal(shortCenterName('고잔119안전센터'), '고잔');
    assert.equal(shortCenterName(' 미래 119 안전센터'), '미래');
  });
  test('안전센터가 아닌 단위는 null', () => {
    assert.equal(shortCenterName('119구조대'), null);
    assert.equal(shortCenterName('덕적119지역대'), null);
    assert.equal(shortCenterName(null), null);
  });
});

describe('addressKeys', () => {
  test('도로명은 공백을 빼고 "도로명+번호"로, 지번은 "동+번지"로 뽑는다', () => {
    assert.deepEqual(addressKeys('인천광역시 연수구 청량로 155번길 7(옥련동)'), ['청량로155번길7']);
    assert.deepEqual(addressKeys('청량로155번길7'), ['청량로155번길7']);
    assert.deepEqual(addressKeys('인천광역시 서구 왕길동 635-4'), ['왕길동635-4']);
    assert.deepEqual(addressKeys('인천광역시 남구 한나루로 607 인천종합건설본부 (도화동)'), ['한나루로607']);
  });
  test('빈 값은 빈 배열', () => {
    assert.deepEqual(addressKeys(''), []);
    assert.deepEqual(addressKeys(null), []);
  });
});

describe('parseVehicles', () => {
  test('쉼표 목록을 {종류: 대수}로, (n)은 대수로 읽는다', () => {
    assert.deepEqual(parseVehicles('펌프차(2), 구급차'), { 펌프차: 2, 구급차: 1 });
    assert.deepEqual(parseVehicles('펌프차,물탱크차,구급차'), { 펌프차: 1, 물탱크차: 1, 구급차: 1 });
  });
  test('끝의 "등"을 떼고, 같은 종류는 더한다', () => {
    assert.deepEqual(parseVehicles('지휘차,화재조사차,안전차 등'), { 지휘차: 1, 화재조사차: 1, 안전차: 1 });
    assert.deepEqual(parseVehicles('구급차, 특별구급차등, 구급차'), { 구급차: 2, 특별구급차: 1 });
  });
  test('비어 있으면 null', () => {
    assert.equal(parseVehicles(''), null);
    assert.equal(parseVehicles(undefined), null);
  });
});

const S = (name, kind, x, y, addr, phone = '032-000-0000') => ({ 'X좌표': x, 'Y좌표': y, '등록일': '2018-03-17', '상위 본부명': '인천소방본부', '소방서 및 안전센터명': name, '유형': kind, '전화번호': phone, '주소': addr });
const C = (hq, kind, name, lonField, latField, road, jibun, count, types) => ({ '경도': lonField, '위도': latField, '기준일자': '2026-05-08', '도로명주소': road, '지번주소': jibun, '배치차량대수': count, '배치차량종류': types, '상위본부명': hq, '센터구분': kind, '센터명': name, '행정구역명': '' });

const NAMDONG_ROW = S('남동소방서', '소방서', '37.5202441', '126.7221321', '인천시 부평구 부평대로 324(갈산동)');
const BUPYEONG_ROW = S('부평소방서', '소방서', '37.4489466', '126.7164002', '인천시 남동구 인주대로 714(구월동)');
const BUPYEONG_CENTERS = C('인천소방본부', '소방서', '인천부평소방서', '', '', '인천광역시 부평구 부평대로 324', '갈산동 437-3', 3, '지휘차,화재조사차,안전차 등');

describe('fixKnownSwaps (남동·부평소방서 이름 뒤바뀜)', () => {
  test('centers가 부평소방서를 남동소방서 행의 주소에 두면 두 행의 이름을 맞바꾼다', () => {
    const { rows, fixes } = fixKnownSwaps([NAMDONG_ROW, BUPYEONG_ROW], [BUPYEONG_CENTERS]);
    assert.equal(rows[0]['소방서 및 안전센터명'], '부평소방서');
    assert.equal(rows[1]['소방서 및 안전센터명'], '남동소방서');
    assert.equal(fixes.length, 1);
    assert.match(fixes[0], /남동소방서.*부평소방서/);
  });
  test('근거(centers 주소 일치)가 없으면 바꾸지 않는다', () => {
    const { rows, fixes } = fixKnownSwaps([NAMDONG_ROW, BUPYEONG_ROW], []);
    assert.equal(rows[0]['소방서 및 안전센터명'], '남동소방서');
    assert.deepEqual(fixes, []);
  });
});

describe('buildStations', () => {
  const WINDOW = [126.60, 37.36, 126.80, 37.50];

  test('이름으로 결합하고, centers 좌표(뒤바뀐 경도·위도 필드 포함)를 우선한다', () => {
    const { stations, stats } = buildStations({
      stations: [S('공단소방서-공단_고잔-119 안전센터', '119안전센터', '37.4081309', '126.6930221', '인천광역시 남동구 남동서로 208(고잔동)', '032-723-5512')],
      centers: [C('인천공단소방서', '119안전센터', '고잔119안전센터', '37.4081250', '126.6930690', '남동서로208', '633', 10, '펌프차,물탱크차,구급차')],
    }, WINDOW);
    assert.equal(stations.length, 1);
    const s = stations[0];
    assert.equal(s.id, '안전센터:고잔');
    assert.equal(s.name, '고잔119안전센터');
    assert.equal(s.kind, '안전센터');
    assert.equal(s.parent, '공단소방서');
    assert.equal(s.coordSource, 'centers');
    assert.deepEqual(s.coord, [126.693069, 37.408125]);
    assert.deepEqual(s.vehicles, { 펌프차: 1, 물탱크차: 1, 구급차: 1 });
    assert.equal(s.vehicleCount, 10);
    assert.equal(s.address, '인천광역시 남동구 남동서로 208(고잔동)');
    assert.equal(s.matchedBy, 'name');
    assert.equal(stats.swappedCoord.centers, 1);
  });

  test('AOI 판정 함수를 받으면 그 밖의 센터를 창 밖으로 센다', () => {
    const rows = {
      stations: [S('공단소방서-공단_고잔-119 안전센터', '119안전센터', '37.4081309', '126.6930221', '인천광역시 남동구 남동서로 208(고잔동)', '032-723-5512')],
      centers: [C('인천공단소방서', '119안전센터', '고잔119안전센터', '37.4081250', '126.6930690', '남동서로208', '633', 10, '펌프차,물탱크차,구급차')],
    };
    const { stations, stats } = buildStations(rows, ([lon]) => lon > 126.7);
    assert.equal(stations.length, 0);
    assert.equal(stats.dropped.outOfWindow, 1);
  });

  test('이름이 바뀐 센터는 주소로 결합한다 (부평 → 부흥, 부평대로 8)', () => {
    const { stations } = buildStations({
      stations: [S('부평소방서_인천-부평-119 안전센터', '119안전센터', '37.4921796', '126.7234499', '인천광역시 부평구 부평대로 8')],
      centers: [C('인천부평소방서', '119안전센터', '부흥119안전센터', '', '', '인천광역시 부평구 부평대로 8', '부평동 194-5', 3, '펌프차,물탱크차,구급차')],
    }, WINDOW);
    assert.equal(stations.length, 1);
    assert.equal(stations[0].name, '부흥119안전센터');
    assert.equal(stations[0].matchedBy, 'address');
    assert.equal(stations[0].coordSource, 'stations', 'centers 좌표가 비어 있어 stations 좌표');
    assert.deepEqual(stations[0].aliases, ['부평']);
  });

  test('centers에 없는 센터(남동소방서 산하)는 stations 좌표, vehicles null', () => {
    const { stations, stats } = buildStations({
      stations: [S('남동소방서_인천-간석-119 안전센터', '119안전센터', '37.4627611', '126.7218843', '인천광역시 남동구 백범로 248번길')],
      centers: [],
    }, WINDOW);
    assert.equal(stations[0].name, '간석119안전센터');
    assert.equal(stations[0].parent, '남동소방서');
    assert.equal(stations[0].vehicles, null);
    assert.equal('vehicleCount' in stations[0], false);
    assert.equal(stations[0].coordSource, 'stations');
    assert.deepEqual(stats.unmatched.stations, ['간석119안전센터 (남동소방서)']);
  });

  test('stations에 없는 센터(소래)와 소방서 행(센터명 없음)도 centers만으로 넣는다', () => {
    const { stations } = buildStations({
      stations: [],
      centers: [
        C('인천공단소방서', '119안전센터', '소래119안전센터', '37.3862860', '126.7207510', '에코중앙로86', '766-2', 4, '펌프차,물탱크차,고가차,구급차'),
        C('인천송도소방서', '소방서', null, '126.6515624', '37.3671720', '인천 연수구 첨단대로60번길 15', '인천 연수구 송도동 208-1', 6, '재난지휘차,행정차'),
      ],
    }, WINDOW);
    assert.deepEqual(stations.map((s) => [s.id, s.name, s.parent, s.coordSource]), [
      ['안전센터:소래', '소래119안전센터', '공단소방서', 'centers'],
      ['소방서:송도소방서', '송도소방서', '송도소방서', 'centers'],
    ]);
  });

  test('구조대·지역대 등 안전센터·소방서가 아닌 단위와 창 밖 행은 사유별로 버린다', () => {
    const { stations, stats } = buildStations({
      stations: [S('강화소방서-강화-119 안전센터', '119안전센터', '37.7396808', '126.4874741', '인천광역시 강화군 강화읍 남문로23번길 11')],
      centers: [C('인천공단소방서', '구조대', '119구조대', '37.4078370', '126.6934050', '남동서로208', '633', 2, '구조차,구난차')],
    }, WINDOW);
    assert.equal(stations.length, 0);
    assert.equal(stats.dropped.outOfWindow, 1);
    assert.equal(stats.dropped.otherUnit, 1);
    assert.deepEqual(stats.otherUnits, ['119구조대 (인천공단소방서, 구조대)']);
  });

  test('소방서 행은 이름 뒤바뀜을 고친 뒤 결합한다', () => {
    const { stations, stats } = buildStations({ stations: [NAMDONG_ROW, BUPYEONG_ROW], centers: [BUPYEONG_CENTERS] }, WINDOW);
    const namdong = stations.find((s) => s.name === '남동소방서');
    assert.deepEqual(namdong.coord, [126.7164002, 37.4489466]);
    assert.equal(namdong.address, '인천시 남동구 인주대로 714(구월동)');
    assert.equal(stats.fixes.length, 1);
    assert.equal(stations.some((s) => s.name === '부평소방서'), false, '부평소방서는 창 밖(갈산동)');
  });
});

const PROCESSED = join(ROOT, 'maps', 'processed', 'namdong', 'stations.json');
describe('processed/stations.json 계약', { skip: !existsSync(PROCESSED) && '정제 결과 없음' }, () => {
  const data = existsSync(PROCESSED) ? JSON.parse(readFileSync(PROCESSED, 'utf8')) : null;
  test('필드, 창 안 좌표, id 유일, manifest 일치', () => {
    const win = JSON.parse(readFileSync(join(ROOT, 'maps', 'processed', 'namdong', 'window.json'), 'utf8')).bbox;
    assert.equal(data.meta.source, 'stations');
    assert.equal(data.meta.count, data.stations.length);
    assert.equal(new Set(data.stations.map((s) => s.id)).size, data.stations.length);
    for (const s of data.stations) {
      assert.ok(s.id && s.name && ['소방서', '안전센터'].includes(s.kind) && s.parent, s.id);
      assert.ok(['centers', 'stations'].includes(s.coordSource), s.id);
      assert.ok(s.vehicles === null || typeof s.vehicles === 'object', s.id);
      const [lon, lat] = s.coord;
      assert.ok(lon >= win[0] && lon <= win[2] && lat >= win[1] && lat <= win[3], s.id);
    }
    const manifest = JSON.parse(readFileSync(join(ROOT, 'maps', 'manifest.json'), 'utf8')).sources.find((s) => s.id === 'stations').regions.namdong;
    assert.equal(manifest.counts.inWindow, data.stations.length);
    assert.ok(manifest.counts.swappedCoord);
    assert.ok(manifest.counts.coordSource);
  });
  test('남동소방서와 산하 4개 센터가 있고 차량 정보는 null이다', () => {
    const byName = Object.fromEntries(data.stations.map((s) => [s.name, s]));
    assert.ok(byName['남동소방서']);
    for (const n of ['간석', '만수', '구월', '담방']) {
      const s = byName[`${n}119안전센터`];
      assert.ok(s, n);
      assert.equal(s.parent, '남동소방서');
      assert.equal(s.vehicles, null);
    }
  });
});
