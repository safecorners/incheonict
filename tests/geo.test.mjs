import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { setOrigin, toLocal, fromLocal, normalizeLonLat } from '../src/geo/project.js';
import { tmForward, tmInverse, EPSG5186, epsg5186ToWgs84, wgs84ToEpsg5186 } from '../src/geo/tm.js';
import { pointInRing, pointInPolygon, pointInGeometry, bboxOf, bufferBbox } from '../src/geo/polygon.js';

// 남동구 지역 설정(regions/namdong.json)의 원점. 투영 원점은 코드에 두지 않고 data-window에서 받는다.
const ORIGIN = { lon: 126.7317, lat: 37.447 };
setOrigin(ORIGIN);

// 두 [lon, lat] 사이 거리(m). 로컬 평면 근사로 충분하다(수 m 이하 비교용).
function groundDistance_m(a, b) {
  const [ax, az] = toLocal(a, { lon: a[0], lat: a[1] });
  const [bx, bz] = toLocal(b, { lon: a[0], lat: a[1] });
  return Math.hypot(ax - bx, az - bz);
}

describe('project: 로컬 평면 투영', () => {
  test('원점을 정하기 전에는 toLocal·fromLocal이 실패한다 (남동구 고정 원점 없음)', async () => {
    const fresh = await import('../src/geo/project.js?no-origin');
    assert.throws(() => fresh.toLocal([126.7, 37.4]), /투영 원점/);
    assert.throws(() => fresh.fromLocal([0, 0]), /투영 원점/);
  });

  test('setOrigin은 숫자가 아닌 원점을 거부한다', async () => {
    const fresh = await import('../src/geo/project.js?bad-origin');
    assert.throws(() => fresh.setOrigin({ lon: '126.7', lat: 37.4 }), /투영 원점/);
    assert.throws(() => fresh.setOrigin(undefined), /투영 원점/);
  });

  test('ORIGIN은 (0, 0)으로 간다', () => {
    const [x, z] = toLocal([ORIGIN.lon, ORIGIN.lat]);
    assert.ok(x === 0 && z === 0, `${x}, ${z}`); // -0도 0으로 본다
  });

  test('북쪽은 -z, 동쪽은 +x', () => {
    const [xN, zN] = toLocal([ORIGIN.lon, ORIGIN.lat + 0.01]);
    const [xE, zE] = toLocal([ORIGIN.lon + 0.01, ORIGIN.lat]);
    assert.ok(zN < 0 && Math.abs(xN) < 1e-9);
    assert.ok(xE > 0 && Math.abs(zE) < 1e-9);
  });

  test('위도 0.01°는 약 1.11 km', () => {
    const [, z] = toLocal([ORIGIN.lon, ORIGIN.lat + 0.01]);
    assert.ok(Math.abs(-z - 1113.2) < 1, `got ${-z}`);
  });

  test('toLocal → fromLocal 왕복 오차가 1e-9° 미만', () => {
    const p = [126.7079, 37.4680];
    const back = fromLocal(toLocal(p));
    assert.ok(Math.abs(back[0] - p[0]) < 1e-9 && Math.abs(back[1] - p[1]) < 1e-9);
  });
});

describe('tm: 횡메르카토르 정·역변환', () => {
  // EPSG Guidance Note 7-2, 1.3.5.1 Transverse Mercator 예제 (OSGB 1936 / British National Grid).
  // 알고리즘 자체를 다른 타원체·원점에서 공개 예제로 확인한다.
  const OSGB = {
    a: 6377563.396, invF: 299.32496, lat0: 49, lon0: -2, k0: 0.9996012717, fe: 400000, fn: -100000,
  };

  test('EPSG GN7-2 예제: 50°30′N 0°30′E → E 577274.99, N 69740.50', () => {
    const [e, n] = tmForward([0.5, 50.5], OSGB);
    assert.ok(Math.abs(e - 577274.99) < 0.01, `E ${e}`);
    assert.ok(Math.abs(n - 69740.50) < 0.01, `N ${n}`);
  });

  test('EPSG GN7-2 예제 역변환', () => {
    const [lon, lat] = tmInverse([577274.99, 69740.50], OSGB);
    assert.ok(Math.abs(lon - 0.5) < 1e-7 && Math.abs(lat - 50.5) < 1e-7, `${lon}, ${lat}`);
  });

  test('EPSG:5186 매개변수가 .prj와 같다', () => {
    assert.equal(EPSG5186.a, 6378137);
    assert.equal(EPSG5186.invF, 298.257222101);
    assert.deepEqual(
      [EPSG5186.lat0, EPSG5186.lon0, EPSG5186.k0, EPSG5186.fe, EPSG5186.fn],
      [38, 127, 1, 200000, 600000],
    );
  });

  // 브이월드 지오코더(api.vworld.kr/req/address getcoord)가 같은 주소에 대해 crs=epsg:4326과
  // crs=epsg:5186으로 돌려준 값 (2026-12-12 조회). 서버 쪽 변환이라 이 구현과 독립적이다.
  const REFERENCE_POINTS = [
    { name: '남동구청 (소래로 633)', wgs84: [126.73195696437367, 37.44629315914646], tm: [176281.187380261, 538577.125407792] },
    { name: '인천시청 (정각로 29)', wgs84: [126.7079847401137, 37.45576820841785], tm: [174163.167970584, 539635.031641311] },
    { name: '국토지리정보원 (월드컵로 92)', wgs84: [127.05514090517966, 37.27617411380349], tm: [204890.375824558, 519664.252601677] },
    { name: '강화군청 (강화대로 394)', wgs84: [126.48733818400234, 37.74646840989911], tm: [154816.919897924, 571983.244976343] },
    { name: '강릉시청 (강릉대로 33, 중앙경선에서 약 165 km)', wgs84: [128.87547100062363, 37.75383915577969], tm: [365283.794122167, 574334.196517188] },
  ];

  for (const p of REFERENCE_POINTS) {
    test(`EPSG:5186 → WGS84 오차 1 m 미만: ${p.name}`, () => {
      const got = epsg5186ToWgs84(p.tm);
      const d = groundDistance_m(got, p.wgs84);
      assert.ok(d < 1, `오차 ${d.toFixed(3)} m`);
    });

    test(`WGS84 → EPSG:5186 오차 1 m 미만: ${p.name}`, () => {
      const [x, y] = wgs84ToEpsg5186(p.wgs84);
      const d = Math.hypot(x - p.tm[0], y - p.tm[1]);
      assert.ok(d < 1, `오차 ${d.toFixed(3)} m`);
    });
  }

  test('정 → 역 왕복 오차가 1 mm 미만 (남동구 범위)', () => {
    for (const p of [[126.68, 37.40], [126.78, 37.49], [126.7079, 37.4680]]) {
      const back = epsg5186ToWgs84(wgs84ToEpsg5186(p));
      assert.ok(groundDistance_m(back, p) < 0.001);
    }
  });
});

describe('normalizeLonLat: 값의 범위로 위경도 순서 판별', () => {
  test('정상 순서는 그대로 [lon, lat]', () => {
    assert.deepEqual(normalizeLonLat(126.7317, 37.447), [126.7317, 37.447]);
  });

  test('뒤바뀐 순서는 바로잡는다', () => {
    assert.deepEqual(normalizeLonLat(37.447, 126.7317), [126.7317, 37.447]);
  });

  test('문자열 숫자도 받는다', () => {
    assert.deepEqual(normalizeLonLat('126.7317', ' 37.447 '), [126.7317, 37.447]);
  });

  test('빈 값은 null', () => {
    for (const [a, b] of [['', '37.4'], [null, 37.4], [126.7, undefined], ['  ', ' '], [NaN, 37.4]]) {
      assert.equal(normalizeLonLat(a, b), null, `${a}, ${b}`);
    }
  });

  test('범위 밖이면 null', () => {
    for (const [a, b] of [[0, 0], [200, 37.4], [126.7, 45], [140, 37.4], [126.7, 126.8]]) {
      assert.equal(normalizeLonLat(a, b), null, `${a}, ${b}`);
    }
  });
});

describe('polygon: point-in-polygon', () => {
  const outer = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
  const hole = [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]];
  const donut = [outer, hole];

  test('링 안·밖', () => {
    assert.equal(pointInRing([5, 5], outer), true);
    assert.equal(pointInRing([15, 5], outer), false);
  });

  test('구멍 안의 점은 밖이다', () => {
    assert.equal(pointInPolygon([5, 5], donut), false);
  });

  test('구멍 밖, 외곽 안의 점은 안이다', () => {
    assert.equal(pointInPolygon([2, 2], donut), true);
  });

  test('MultiPolygon: 두 번째 폴리곤 안의 점', () => {
    const multi = { type: 'MultiPolygon', coordinates: [donut, [[[20, 20], [30, 20], [30, 30], [20, 30], [20, 20]]]] };
    assert.equal(pointInGeometry([25, 25], multi), true);
    assert.equal(pointInGeometry([5, 5], multi), false);
    assert.equal(pointInGeometry([15, 15], multi), false);
  });

  test('Polygon 지오메트리도 받는다', () => {
    assert.equal(pointInGeometry([2, 2], { type: 'Polygon', coordinates: donut }), true);
  });
});

describe('polygon: bbox와 m 단위 버퍼', () => {
  test('MultiPolygon의 bbox', () => {
    const multi = { type: 'MultiPolygon', coordinates: [[[[126.6, 37.4], [126.7, 37.4], [126.7, 37.5], [126.6, 37.4]]], [[[126.75, 37.35], [126.8, 37.35], [126.8, 37.38], [126.75, 37.35]]]] };
    assert.deepEqual(bboxOf(multi), [126.6, 37.35, 126.8, 37.5]);
  });

  test('좌표 배열의 bbox', () => {
    assert.deepEqual(bboxOf([[1, 2], [3, -1], [0, 5]]), [0, -1, 3, 5]);
  });

  test('2 km 버퍼는 네 방향으로 2000 m ± 1 m 넓힌다', () => {
    const b = [126.67, 37.39, 126.78, 37.49];
    const w = bufferBbox(b, 2000);
    const south = groundDistance_m([126.7, b[1]], [126.7, w[1]]);
    const north = groundDistance_m([126.7, b[3]], [126.7, w[3]]);
    const west = groundDistance_m([b[0], 37.44], [w[0], 37.44]);
    const east = groundDistance_m([b[2], 37.44], [w[2], 37.44]);
    for (const d of [south, north, west, east]) assert.ok(Math.abs(d - 2000) < 1, `${d}`);
  });
});
