import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { encodeInts, decodeInts, encodeBuildings, encodeRoads, QUANTUM_M } from '../src/geo/codec.js';
import { decodeBuildings, decodeRoads } from '../src/data/decode.js';
import { toLocal, setOrigin } from '../src/geo/project.js';
import { ROOT } from '../scripts/lib/common.mjs';

// 남동구 지역 설정(regions/namdong.json)의 원점. 투영 원점은 코드에 두지 않고 data-window에서 받는다.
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

// 구월동 부근에 꼭짓점 4~5개짜리 건물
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
    assert.equal(outer.length, 8); // 4 꼭짓점 × (x, z)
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
    assert.equal(d.roads[0].nodes[2], d.roads[1].nodes[0]); // 12번 노드를 공유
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

const PROCESSED = join(ROOT, 'maps', 'processed', 'namdong');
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
      assert.equal(a.pnu, b.pnu);
      assert.equal(a.heightSource, b.heightSource);
      assert.equal(a.height_m, r2(b.height_m));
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
