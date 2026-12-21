import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { encodeInts, decodeInts, encodeBuildings, encodeRoads, encodePoints, QUANTUM_M } from '../src/geo/codec.js';
import { decodeBuildings, decodeRoads, decodePoints, decodeFacilityBlock, decodeBuildingGeometry, decodeBuildingAttributes } from '../src/data/decode.js';
import { toLocal, setOrigin } from '../src/geo/project.js';
import { ROOT } from '../scripts/lib/common.mjs';

const ORIGIN = { lon: 126.7317, lat: 37.447 };
setOrigin(ORIGIN);

describe('정수 열 (zigzag varint + base64)', () => {
  test('음수, 0, 큰 수가 왕복한다', () => {
    const values = [0, 1, -1, 63, -64, 64, 127, 128, 300, -300, 99999999, -2147483, 2 ** 31 - 1];
    assert.deepEqual([...decodeInts(encodeInts(values))], values);
  });

  test('작은 수는 1바이트로 들어간다', () => {
    const b64 = encodeInts([1, -1, 5, -5, 60]);
    assert.equal(Buffer.from(b64, 'base64').length, 5);
  });

  test('빈 열', () => {
    assert.deepEqual([...decodeInts(encodeInts([]))], []);
  });

  test('정수가 아니면 거부한다', () => {
    assert.throws(() => encodeInts([1.5]), /정수/);
  });
});

const B = (over = {}) => ({
  id: 'x', ring: [[126.7050001, 37.4500002], [126.7050003, 37.4501], [126.7051, 37.4501004], [126.7051, 37.4500002], [126.7050001, 37.4500002]],
  height_m: 12.3, heightSource: 'height', floors: 4, use: '제2종근린생활시설', address: '인천광역시 남동구 구월동 123-1',
  name: '남동타워 101동', area_m2: 98.57, pnu: '2820010300101230001', srcIndex: 7, ...over,
});

const maxErr = (lonlatRing, localXz) => {
  let m = 0;
  lonlatRing.forEach((p, i) => {
    const [x, z] = toLocal(p);
    m = Math.max(m, Math.abs(x - localXz[2 * i]), Math.abs(z - localXz[2 * i + 1]));
  });
  return m;
};

describe('건물 인코딩 왕복', () => {
  const hole = [[126.70503, 37.45003], [126.70506, 37.45003], [126.70506, 37.45006], [126.70503, 37.45006], [126.70503, 37.45003]];
  const part = [[126.7060, 37.4510], [126.7060, 37.4511], [126.7061, 37.4511], [126.7060, 37.4510]];
  const input = [
    B(),
    B({ id: 'y', floors: undefined, use: undefined, name: undefined, address: undefined, heightSource: 'default', height_m: 3, area_m2: 0.5 }),
    B({ id: 'z', holes: [hole], parts: [[part]], address: '인천광역시 남동구 구월동 산 12', height_m: 317.455, area_m2: 49069.791234 }),
  ];
  const decoded = decodeBuildings(JSON.parse(JSON.stringify(encodeBuildings(input))));

  test('개수와 링 구조(바깥, 구멍, 떨어진 부분)를 되살린다', () => {
    assert.equal(decoded.count, 3);
    assert.deepEqual(decoded.polygons(0).map((p) => p.length), [1]);
    assert.deepEqual(decoded.polygons(2).map((p) => p.length), [2, 1]);
  });

  test('닫는 점을 뺀 꼭짓점이 로컬 좌표로 축마다 0.05 m 이내다', () => {
    const [[outer, h], [p]] = decoded.polygons(2);
    assert.equal(outer.length, 8);
    assert.ok(maxErr(input[2].ring.slice(0, -1), outer) <= 0.05 + 1e-9);
    assert.ok(maxErr(hole.slice(0, -1), h) <= 0.05 + 1e-9);
    assert.ok(maxErr(part.slice(0, -1), p) <= 0.05 + 1e-9);
  });

  test('카드 속성이 같다 (높이·면적은 0.01 단위)', () => {
    assert.deepEqual(decoded.attributes(0), {
      height_m: 12.3, heightSource: 'height', floors: 4, use: '제2종근린생활시설', address: '인천광역시 남동구 구월동 123-1', name: '남동타워 101동', area_m2: 98.57, pnu: '2820010300101230001',
    });
    assert.deepEqual(decoded.attributes(1), { height_m: 3, heightSource: 'default', area_m2: 0.5, pnu: '2820010300101230001' });
    assert.equal(decoded.attributes(2).height_m, 317.46);
    assert.equal(decoded.attributes(2).area_m2, 49069.79);
    assert.equal(decoded.attributes(2).address, '인천광역시 남동구 구월동 산 12');
  });

  test('고친 높이의 원값은 그 건물에만 되살아난다', () => {
    const buildings = [B(), B({ id: 'c', height_m: 3, heightSource: 'corrected', rawHeight_m: 317.455, floors: 1 }), B(), B({ id: 'd', height_m: 6, heightSource: 'corrected', rawHeight_m: 69.55, floors: 2 })];
    const d = decodeBuildings(JSON.parse(JSON.stringify(encodeBuildings(buildings))));
    assert.deepEqual([0, 1, 2, 3].map((i) => d.attributes(i).rawHeight_m), [undefined, 317.46, undefined, 69.55]);
    assert.equal('rawHeight_m' in d.attributes(0), false);
    assert.equal(d.attributes(1).height_m, 3);
    assert.equal(d.heights[1], 3);
  });

  test('사용승인연도가 카드 속성과 렌더링용 배열로 왕복하고, 모르면 속성이 없다', () => {
    const years = [1985, undefined, 1990, 1989, 1801, 2026, 2055];
    const block = JSON.parse(JSON.stringify(encodeBuildings(years.map((year, i) => B({ id: `y${i}`, year })))));
    const d = decodeBuildings(block);
    assert.deepEqual([...d.years], [1985, 0, 1990, 1989, 1801, 2026, 2055]);
    assert.deepEqual(years.map((_, i) => d.attributes(i).year), years);
    assert.equal('year' in d.attributes(1), false);
  });

  test('1926~2052년과 모름은 건물마다 1바이트다', () => {
    const years = Array.from({ length: 127 }, (_, i) => 1926 + i);
    const { year } = encodeBuildings([...years, undefined].map((y, i) => B({ id: `y${i}`, year: y })));
    assert.equal(Buffer.from(year, 'base64').length, 128);
  });

  test('JSON 변형 블록도 연도를 카드 속성과 렌더링용 배열로 준다', () => {
    const block = { format: 'json', origin: [ORIGIN.lon, ORIGIN.lat], count: 2, buildings: [B({ year: 1985 }), B()] };
    assert.deepEqual([...decodeBuildingGeometry(block).years], [1985, 0]);
    assert.deepEqual([0, 1].map((i) => decodeBuildingAttributes(block)(i).year), [1985, undefined]);
  });

  test('JSON 변형 블록도 고친 높이의 원값을 준다', () => {
    const b = B({ height_m: 3, heightSource: 'corrected', rawHeight_m: 317.455, floors: 1 });
    const block = { format: 'json', origin: [ORIGIN.lon, ORIGIN.lat], count: 2, buildings: [b, B()] };
    const attributes = decodeBuildingAttributes(block);
    assert.equal(attributes(0).rawHeight_m, 317.455);
    assert.equal('rawHeight_m' in attributes(1), false);
  });

  test('렌더링용 높이 배열을 준다', () => {
    assert.deepEqual([...decoded.heights].map((h) => Math.round(h * 100) / 100), [12.3, 3, 317.46]);
  });

  test('긴 링에서도 오차가 쌓이지 않는다 (절대값을 먼저 양자화한 뒤 차분)', () => {
    const ring = [];
    for (let i = 0; i < 2000; i++) ring.push([126.70 + i * 0.0000013, 37.45 + Math.sin(i) * 0.0000017]);
    ring.push(ring[0]);
    const d = decodeBuildings(encodeBuildings([B({ ring, holes: undefined, parts: undefined })]));
    assert.ok(maxErr(ring.slice(0, -1), d.polygons(0)[0][0]) <= 0.05 + 1e-9);
  });

  test('양자화 단위는 0.1 m다', () => {
    assert.equal(QUANTUM_M, 0.1);
  });
});

describe('도로 인코딩 왕복', () => {
  const nodes = { 10: [126.70, 37.45], 11: [126.701, 37.4505], 12: [126.702, 37.451], 20: [126.71, 37.46] };
  const roads = [
    { id: 'a', osmId: 1, highway: 'primary', oneway: true, nodes: [10, 11, 12], name: '경원대로' },
    { id: 'b', osmId: 2, highway: 'residential', oneway: false, nodes: [12, 20] },
  ];
  const d = decodeRoads(JSON.parse(JSON.stringify(encodeRoads(roads, nodes))));

  test('way 순서, 등급, 이름, 일방통행, 공유 노드를 되살린다', () => {
    assert.equal(d.roads.length, 2);
    assert.deepEqual(d.roads.map((r) => [r.highway, r.name, r.oneway]), [['primary', '경원대로', true], ['residential', undefined, false]]);
    assert.equal(d.roads[0].nodes[2], d.roads[1].nodes[0]);
  });

  test('노드 좌표가 축마다 0.05 m 이내다', () => {
    for (const r of [0, 1]) {
      roads[r].nodes.forEach((id, i) => {
        const [x, z] = toLocal(nodes[id]);
        const [lx, lz] = toLocal(d.nodes[d.roads[r].nodes[i]]);
        assert.ok(Math.abs(x - lx) <= 0.05 + 1e-6 && Math.abs(z - lz) <= 0.05 + 1e-6);
      });
    }
  });
});

const PROCESSED = join(ROOT, 'maps', 'processed', 'incheon');
describe('실데이터 왕복', { skip: !existsSync(join(PROCESSED, 'buildings.json')) && '정제 결과 없음' }, () => {
  test('buildings.json 전체가 오차 0.05 m 이내, 속성 동일로 왕복한다', () => {
    const { buildings } = JSON.parse(readFileSync(join(PROCESSED, 'buildings.json'), 'utf8'));
    const d = decodeBuildings(JSON.parse(JSON.stringify(encodeBuildings(buildings))));
    assert.equal(d.count, buildings.length);
    let worst = 0;
    const r2 = (v) => Math.round(v * 100) / 100;
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      const [[outer]] = d.polygons(i);
      worst = Math.max(worst, maxErr(b.ring.slice(0, -1), outer));
      const a = d.attributes(i);
      assert.equal(a.use, b.use);
      assert.equal(a.name, b.name);
      assert.equal(a.address, b.address);
      assert.equal(a.floors, b.floors);
      assert.equal(a.year, b.year);
      assert.equal(d.years[i], b.year ?? 0);
      assert.equal(a.pnu, b.pnu);
      assert.equal(a.heightSource, b.heightSource);
      assert.equal(a.height_m, r2(b.height_m));
      assert.equal(a.rawHeight_m, b.rawHeight_m === undefined ? undefined : r2(b.rawHeight_m));
      assert.equal(a.area_m2, r2(b.area_m2));
    }
    assert.ok(worst <= 0.05 + 1e-9, `최대 오차 ${worst}`);
  });

  test('roads.json + nodes.json이 왕복한다', () => {
    const { roads } = JSON.parse(readFileSync(join(PROCESSED, 'roads.json'), 'utf8'));
    const { nodes } = JSON.parse(readFileSync(join(PROCESSED, 'nodes.json'), 'utf8'));
    const d = decodeRoads(JSON.parse(JSON.stringify(encodeRoads(roads, nodes))));
    assert.equal(d.roads.length, roads.length);
    let worst = 0;
    roads.forEach((r, k) => {
      assert.equal(d.roads[k].highway, r.highway);
      assert.equal(d.roads[k].name, r.name);
      assert.equal(d.roads[k].nodes.length, r.nodes.length);
      r.nodes.forEach((id, i) => {
        const [x, z] = toLocal(nodes[id]);
        const [lx, lz] = toLocal(d.nodes[d.roads[k].nodes[i]]);
        worst = Math.max(worst, Math.abs(x - lx), Math.abs(z - lz));
      });
    });
    assert.ok(worst <= 0.05 + 1e-6, `최대 오차 ${worst}`);
  });
});

describe('점 시설 코덱 (소화전·구역·소방서)', () => {
  const items = [
    { id: 'h1', type: '지상식', coord: [126.7123456, 37.4512345], protector: true, installYear: 2009, pressure: 0.35, subtype: '단구' },
    { id: 'h2', type: '지하식', coord: [126.7401234, 37.4398765], protector: false, installYear: 1998, location: '' },
    { id: 's1', name: '남동소방서', coord: [126.7299, 37.4471], vehicles: { 펌프: 2, 물탱크: 1 }, sources: ['a', 'b'], phone: null },
  ];
  const encoded = JSON.parse(JSON.stringify(encodePoints(items, ORIGIN)));
  const decoded = decodePoints(encoded);

  test('좌표 왕복 오차가 0.05 m 이하다', () => {
    for (const [i, item] of items.entries()) {
      const [x0, z0] = toLocal(item.coord);
      const [x1, z1] = toLocal(decoded[i].coord);
      assert.ok(Math.hypot(x1 - x0, z1 - z0) <= 0.05, `${item.id}: ${Math.hypot(x1 - x0, z1 - z0)}`);
    }
  });

  test('속성이 그대로 돌아온다 (없는 키, null, 빈 문자열, 참·거짓, 중첩 객체·배열)', () => {
    const withoutCoord = ({ coord, ...rest }) => rest;
    assert.deepEqual(decoded.map(withoutCoord), items.map(withoutCoord));
    assert.equal('location' in decoded[0], false);
    assert.equal(decoded[1].location, '');
    assert.equal(decoded[2].phone, null);
  });

  test('같은 값은 사전에 한 번만 들어간다', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ id: `h${i}`, type: '지상식', coord: [126.71 + i * 1e-4, 37.45] }));
    const e = encodePoints(many, ORIGIN);
    assert.deepEqual(e.columns.type.dict, ['지상식']);
  });

  test('decodeFacilityBlock은 코덱 열만 풀고 나머지(meta 등)와 JSON 그대로인 블록은 건드리지 않는다', () => {
    const block = { meta: { count: 3 }, hydrants: encoded };
    const out = decodeFacilityBlock(block);
    assert.deepEqual(out.meta, { count: 3 });
    assert.equal(out.hydrants.length, 3);
    const plain = { meta: {}, hydrants: items };
    assert.equal(decodeFacilityBlock(plain).hydrants, items);
  });
});

describe('JSON 그대로인 블록 (codec-json 변형)', () => {
  const hole = [[126.70503, 37.45003], [126.70506, 37.45003], [126.70506, 37.45006], [126.70503, 37.45006], [126.70503, 37.45003]];
  const part = [[[126.7060, 37.4510], [126.7061, 37.4510], [126.7061, 37.4511], [126.7060, 37.4510]]];
  const buildings = [B(), B({ id: 'y', holes: [hole], parts: [part], name: undefined, use: undefined, floors: 0 })];
  const codecChunk = JSON.parse(JSON.stringify(encodeBuildings(buildings, ORIGIN)));
  const jsonChunk = JSON.parse(JSON.stringify({ format: 'json', origin: [ORIGIN.lon, ORIGIN.lat], buildings }));

  test('건물 형상은 코덱 블록과 같은 링 구조이고 좌표는 양자화 오차 안이다', () => {
    const a = decodeBuildingGeometry(codecChunk);
    const b = decodeBuildingGeometry(jsonChunk);
    assert.equal(b.count, 2);
    for (const key of ['ringVert', 'polyRing', 'buildingPoly']) assert.deepEqual([...b[key]], [...a[key]], key);
    assert.equal(b.xz.length, a.xz.length);
    for (let k = 0; k < a.xz.length; k++) assert.ok(Math.abs(a.xz[k] - b.xz[k]) <= QUANTUM_M / 2 + 1e-9);
    assert.deepEqual([...b.heights], [...a.heights]);
  });

  test('건물 속성은 코덱 블록과 같은 모양이다', () => {
    const a = decodeBuildingAttributes(codecChunk);
    const b = decodeBuildingAttributes(jsonChunk);
    for (const i of [0, 1]) assert.deepEqual(b(i), a(i));
  });

  test('도로는 처리된 도로·노드를 그대로 돌려주고, 노드는 도로가 가리키는 id로 찾는다', () => {
    const roads = [{ id: 'r1', highway: 'primary', oneway: false, nodes: [11, 12], name: '경인로' }];
    const nodes = { 11: [126.71, 37.41], 12: [126.72, 37.42] };
    const out = decodeRoads(JSON.parse(JSON.stringify({ format: 'json', roads, nodes })));
    assert.equal(out.roads[0].name, '경인로');
    assert.deepEqual(out.roads[0].nodes.map((id) => out.nodes[id]), [[126.71, 37.41], [126.72, 37.42]]);
  });
});
