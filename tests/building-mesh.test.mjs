import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildingVertexStarts, buildExtrusion, buildingAtTriangle, createBuildingPicker, buildingCard, buildingSlice, buildingBounds, wireIndices, roofOnlyIndices, boxArrays, buildingSurfaceCodes } from '../src/layers/building-mesh.js';
import { readSurfaceCode } from '../src/layers/surface-code.js';

function decoded(buildings) {
  const xz = [];
  const ringVert = [0];
  const polyRing = [0];
  const buildingPoly = [0];
  for (const polys of buildings.map((b) => b.polys)) {
    for (const rings of polys) {
      for (const ring of rings) { for (const [x, z] of ring) xz.push(x, z); ringVert.push(xz.length / 2); }
      polyRing.push(ringVert.length - 1);
    }
    buildingPoly.push(polyRing.length - 1);
  }
  return { count: buildings.length, xz: Float64Array.from(xz), heights: Float32Array.from(buildings.map((b) => b.h)), ringVert, polyRing, buildingPoly };
}

const fan = (contour) => contour.slice(2).map((_, i) => [0, i + 1, i + 2]);

const square = (x, z, s) => [[x, z], [x + s, z], [x + s, z + s], [x, z + s]];

function triNormal(g, t) {
  const p = (k) => { const i = g.indices[3 * t + k]; return [g.positions[3 * i], g.positions[3 * i + 1], g.positions[3 * i + 2]]; };
  const [a, b, c] = [p(0), p(1), p(2)];
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
}

describe('buildExtrusion', () => {
  const g = buildExtrusion(decoded([{ polys: [[square(0, 0, 10)]], h: 12 }, { polys: [[square(100, 0, 10).reverse()]], h: 3 }]), fan);

  test('꼭짓점마다 바닥·지붕 정점 2개, 변마다 벽 삼각형 2개, 지붕은 삼각분할', () => {
    assert.equal(g.positions.length, 2 * 8 * 3);
    assert.deepEqual([...g.triStart], [0, 10, 20]);
    assert.equal(g.indices.length, 20 * 3);
  });

  test('지붕은 건물 높이에 있고 위를 향한다', () => {
    const roofTri = 8;
    for (let k = 0; k < 3; k++) assert.equal(g.positions[3 * g.indices[3 * roofTri + k] + 1], 12);
    assert.ok(triNormal(g, roofTri)[1] > 0);
    assert.ok(triNormal(g, 18)[1] > 0, '링 방향이 반대인 건물도 지붕이 위를 향한다');
  });

  test('벽은 링 방향과 관계없이 바깥을 향한다', () => {
    for (const [t, center] of [[0, [5, 5]], [10, [105, 5]]]) {
      const i = g.indices[3 * t];
      const n = triNormal(g, t);
      const out = [g.positions[3 * i] - center[0], g.positions[3 * i + 2] - center[1]];
      assert.ok(n[0] * out[0] + n[2] * out[1] > 0, `삼각형 ${t}`);
      assert.equal(Math.abs(n[1]) < 1e-9, true);
    }
  });

  test('정점마다 3바이트 표면 코드를 달고, 지붕 정점에만 옥상 비트를 켠다', () => {
    assert.equal(g.codes.length, g.positions.length);
    for (let k = 0; k < g.positions.length / 3; k++) assert.equal(readSurfaceCode(g.codes, 3 * k).isTop, g.positions[3 * k + 1] > 0, `정점 ${k}`);
  });

  test('구멍 링의 벽도 만들고, 삼각분할에 구멍을 넘긴다', () => {
    let seenHoles = null;
    const tri = (contour, holes) => { seenHoles = holes; return fan(contour); };
    const hole = [[3, 3], [3, 6], [6, 6], [6, 3]];
    const h = buildExtrusion(decoded([{ polys: [[square(0, 0, 10), hole]], h: 5 }]), tri);
    assert.equal(seenHoles.length, 1);
    assert.equal(h.triStart[1], 8 * 2 + 2);
  });
});

describe('buildingAtTriangle', () => {
  test('삼각형 번호에서 건물 번호를 찾는다 (이분 탐색)', () => {
    const triStart = Uint32Array.from([0, 10, 20, 26]);
    assert.equal(buildingAtTriangle(triStart, 0), 0);
    assert.equal(buildingAtTriangle(triStart, 9), 0);
    assert.equal(buildingAtTriangle(triStart, 10), 1);
    assert.equal(buildingAtTriangle(triStart, 25), 2);
  });
});

describe('createBuildingPicker (격자 + 광선 DDA)', () => {
  const d = decoded([{ polys: [[square(0, 0, 10)]], h: 20 }, { polys: [[square(30, 0, 10)]], h: 5 }, { polys: [[square(500, 500, 10)]], h: 50 }]);
  const g = buildExtrusion(d, fan);
  const picker = createBuildingPicker({ ...g, ...buildingBounds(d) }, { cell_m: 16 });

  test('위에서 아래로 쏘면 그 건물 지붕에 맞는다', () => {
    const hit = picker.raycast([35, 100, 5], [0, -1, 0]);
    assert.equal(hit.building, 1);
    assert.ok(Math.abs(hit.distance - 95) < 1e-6);
    assert.equal(buildingAtTriangle(g.triStart, hit.faceIndex), 1);
  });

  test('비스듬히 쏘면 앞 건물 벽에 먼저 맞는다', () => {
    const hit = picker.raycast([200, 4, 5], [-1, 0, 0]);
    assert.equal(hit.building, 1);
    assert.ok(Math.abs(hit.distance - 160) < 1e-6);
    assert.equal(picker.raycast([200, 10, 5], [-1, 0, 0]).building, 0);
  });

  test('건물이 없는 곳은 null', () => {
    assert.equal(picker.raycast([250, 100, 250], [0, -1, 0]), null);
  });

  test('먼 격자 칸의 높은 건물도 찾는다', () => {
    const dir = [500 - 0, -(300 - 30), 500 - 0];
    const len = Math.hypot(...dir);
    const hit = picker.raycast([0, 300, 0], dir.map((v) => v / len));
    assert.equal(hit.building, 2);
  });
});

describe('buildingCard', () => {
  test('용도, 층수, 높이(출처), 주소, 건물명, 면적, PNU를 보여 준다', () => {
    const c = buildingCard({ height_m: 12.3, heightSource: 'height', floors: 4, use: '업무시설', address: '인천광역시 남동구 구월동 1-1', name: '남동타워', area_m2: 565.74, pnu: '2820010300100010001' });
    assert.equal(c.kind, '건물');
    assert.equal(c.title, '남동타워');
    assert.deepEqual(c.rows, [
      ['용도', '업무시설'], ['층수', '지상 4층'], ['높이', '12.3 m'], ['사용승인', '연도 모름'], ['주소', '인천광역시 남동구 구월동 1-1'], ['건물명', '남동타워'], ['건축면적', '565.74 m²'], ['PNU', '2820010300100010001'],
    ]);
  });

  test('높이가 추정값이면 그렇게 적고, 이름이 없으면 용도를 제목으로 쓴다', () => {
    const c = buildingCard({ height_m: 12, heightSource: 'floors', floors: 4, use: '공동주택', area_m2: 80, pnu: '2820010300100010001' });
    assert.equal(c.title, '공동주택');
    assert.deepEqual(c.rows.find((r) => r[0] === '높이'), ['높이', '약 12 m (층수 × 3 m로 추정)']);
    const d = buildingCard({ height_m: 3, heightSource: 'default', area_m2: 9.5, pnu: '2820010300100010001' });
    assert.equal(d.title, '건물');
    assert.deepEqual(d.rows.find((r) => r[0] === '높이'), ['높이', '약 3 m (높이·층수 정보 없음, 기본값)']);
    assert.equal(d.rows.some((r) => r[0] === '층수'), false);
  });

  test('사용승인연도를 알면 같은 해 동수를 적은 단추를 달고, 모르면 단추가 없다', () => {
    const a = { height_m: 12, heightSource: 'height', year: 1985, area_m2: 80, pnu: '2820010300100010001' };
    const c = buildingCard(a, { sameYear: 6403 });
    assert.deepEqual(c.toggle, { value: 1985, label: '1985년 사용승인 · 같은 해 6,403동' });
    assert.equal(c.rows.some(([label]) => label === '사용승인'), false);
    const { year: _, ...unknown } = a;
    assert.equal('toggle' in buildingCard(unknown, { sameYear: 73836 }), false);
  });

  test('이상치를 고쳤으면 고친 표시 높이와 원값을 함께 적는다', () => {
    const c = buildingCard({ height_m: 3, heightSource: 'corrected', rawHeight_m: 317.46, floors: 1, area_m2: 69, pnu: '2820010300100010001' });
    assert.deepEqual(c.rows.filter(([label]) => label.includes('높이')), [
      ['높이', '약 3 m (층수 × 3 m로 표시 높이를 고쳤다)'],
      ['원본 높이', '317.46 m (층당 30 m를 넘어 믿지 않음)'],
    ]);
  });
});

describe('buildingSlice (naive: 건물 하나의 정점·삼각형)', () => {
  const d = decoded([
    { polys: [[square(0, 0, 10)]], h: 12 },
    { polys: [[square(100, 0, 10)], [square(200, 0, 5)]], h: 3 },
    { polys: [[square(300, 0, 8)]], h: 6 },
  ]);
  const g = buildExtrusion(d, fan);
  const slices = Array.from({ length: d.count }, (_, i) => buildingSlice(g, i));

  test('건물마다 자기 정점 범위(바닥·지붕 쌍)를 준다', () => {
    assert.deepEqual(slices.map((s) => [s.first, s.count]), [[0, 8], [8, 16], [24, 8]]);
  });

  test('지역 인덱스는 자기 정점 범위 안만 가리킨다', () => {
    for (const s of slices) for (const i of s.indices) assert.ok(i >= 0 && i < s.count);
  });

  test('조각 삼각형을 전체 정점 번호로 되돌려 모으면 전체 인덱스와 같다', () => {
    const joined = slices.flatMap((s) => [...s.indices].map((i) => i + s.first));
    assert.deepEqual(joined, [...g.indices]);
  });

  test('정점이 65,536개 미만이면 16비트 인덱스를 쓴다', () => {
    assert.ok(slices[0].indices instanceof Uint16Array);
  });
});

describe('wireIndices (단계 3 와이어: 지붕 테두리 + 세로 모서리)', () => {
  const segments = (wire) => Array.from({ length: wire.length / 2 }, (_, i) => [wire[2 * i], wire[2 * i + 1]]);
  const wireOf = (...rings) => wireIndices(decoded([{ polys: [rings], h: 9 }]));
  const pencilOf = ({ indices, pencilCount }) => segments(indices.subarray(0, pencilCount));
  const inOrder = (list) => [...list].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const isVertical = ([from]) => from % 2 === 0;
  const verticalAt = (list) => list.filter(isVertical).map(([from]) => from / 2);
  const bentWall = (turn_deg) => {
    const [dx, dz] = [Math.cos(turn_deg * Math.PI / 180), Math.sin(turn_deg * Math.PI / 180)];
    return [[0, 0], [10, 0], [10 + 10 * dx, 10 * dz], [10 + 10 * dx, 40], [0, 40]];
  };

  test('사각 건물 하나는 지붕 테두리 4개와 세로 모서리 4개다', () => {
    assert.deepEqual(inOrder(segments(wireOf(square(0, 0, 10)).indices)), [[0, 1], [1, 3], [2, 3], [3, 5], [4, 5], [5, 7], [6, 7], [7, 1]]);
  });

  test('지붕 테두리는 압출의 지붕 정점(2k+1)을, 세로 모서리는 같은 링 정점의 바닥·지붕을 잇는다', () => {
    const d = decoded([{ polys: [[square(0, 0, 10), square(3, 3, 2)]], h: 9 }, { polys: [[square(30, 0, 5)]], h: 4 }]);
    const g = buildExtrusion(d, fan);
    const y = (i) => g.positions[3 * i + 1];
    for (const [a, b] of segments(wireIndices(d).indices)) {
      if (isVertical([a])) assert.deepEqual([y(a), b], [0, a + 1]);
      else assert.ok(y(a) > 0 && y(b) > 0 && a % 2 === 1 && b % 2 === 1);
    }
  });

  test('링마다 닫히고 링을 넘어 잇지 않는다 (구멍 링 포함)', () => {
    const roofs = segments(wireOf(square(0, 0, 10), square(3, 3, 2)).indices).filter((s) => !isVertical(s)).map(([a, b]) => [(a - 1) / 2, (b - 1) / 2]);
    assert.deepEqual(inOrder(roofs), [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4]]);
  });

  test('지붕 정점이 65,536개 미만이면 16비트다', () => {
    assert.ok(wireOf(square(0, 0, 10)).indices instanceof Uint16Array);
  });

  test('앞쪽 pencilCount개는 연필선으로 남길 모서리다. 지붕 테두리는 모두, 세로 모서리는 20° 이상 꺾인 곳만', () => {
    assert.deepEqual(verticalAt(pencilOf(wireOf(square(0, 0, 10)))), [0, 1, 2, 3]);
    assert.deepEqual(verticalAt(pencilOf(wireOf(bentWall(21)))), [0, 1, 2, 3, 4]);
    assert.deepEqual(verticalAt(pencilOf(wireOf(bentWall(19)))), [0, 2, 3, 4]);
    assert.equal(pencilOf(wireOf(bentWall(19))).filter((s) => !isVertical(s)).length, 5);
  });

  test('평평한 벽을 나누는 점의 세로선은 단계 3 와이어에는 있고 연필선에는 없다', () => {
    const wire = wireOf([[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]]);
    assert.deepEqual(verticalAt(segments(wire.indices)).sort(), [0, 1, 2, 3, 4]);
    assert.deepEqual(verticalAt(pencilOf(wire)), [0, 2, 3, 4]);
  });

  test('같은 점이 거듭 나와도(길이 0인 변) 앞뒤의 다른 점으로 꺾인 각을 잰다', () => {
    const wire = wireOf([[0, 0], [5, 0], [5, 0], [10, 0], [10, 10], [0, 10]]);
    assert.deepEqual(verticalAt(pencilOf(wire)), [0, 3, 4, 5]);
  });

  test('오목하게 꺾인 모서리와 구멍의 모서리도 남는다', () => {
    const lShape = [[0, 0], [10, 0], [10, 5], [5, 5], [5, 10], [0, 10]];
    assert.deepEqual(verticalAt(pencilOf(wireOf(lShape, square(1, 1, 2)))), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe('roofOnlyIndices (lod 후보 1: 지붕면만)', () => {
  test('세 정점이 모두 지붕 정점(홀수)인 삼각형만 남긴다', () => {
    const d = decoded([{ polys: [[square(0, 0, 10)]], h: 9 }, { polys: [[square(30, 0, 5), square(31, 1, 1)]], h: 4 }]);
    const g = buildExtrusion(d, fan);
    const roof = roofOnlyIndices(g.indices);
    const walls = 2 * (4 + 4 + 4);
    assert.equal(roof.length / 3, g.triangleCount - walls);
    for (let k = 0; k < roof.length; k++) assert.equal(roof[k] % 2, 1);
  });

  test('인덱스 배열 종류(16·32비트)를 지킨다', () => {
    assert.ok(roofOnlyIndices(new Uint16Array([1, 3, 5, 0, 2, 3])) instanceof Uint16Array);
    assert.deepEqual([...roofOnlyIndices(new Uint32Array([1, 3, 5, 0, 2, 3]))], [1, 3, 5]);
  });
});

describe('boxArrays (lod 후보 2: 건물 bbox 상자)', () => {
  const g = { count: 2, bounds: Float32Array.from([0, 0, 10, 20, 30, 5, 34, 7]), heights: Float32Array.from([12, 3]) };
  const surface = Uint8Array.from([80, 185, 4, 126, 0, 0]);
  const box = boxArrays({ ...g, surface });
  const at = (i) => [box.positions[3 * i], box.positions[3 * i + 1], box.positions[3 * i + 2]];

  test('건물마다 정점 8개, 삼각형 10개(벽 4면 + 지붕)다', () => {
    assert.equal(box.positions.length, 2 * 8 * 3);
    assert.equal(box.indices.length, 2 * 10 * 3);
    assert.equal(box.codes.length, box.positions.length);
  });

  test('바닥은 y=0, 지붕은 건물 높이이고 x·z는 bbox 모서리다', () => {
    const first = Array.from({ length: 8 }, (_, k) => at(k));
    assert.deepEqual(new Set(first.map(([, y]) => y)), new Set([0, 12]));
    assert.deepEqual(new Set(first.map(([x, , z]) => `${x},${z}`)), new Set(['0,0', '10,0', '10,20', '0,20']));
    assert.ok(Array.from({ length: 8 }, (_, k) => at(8 + k)).every(([x, y, z]) => x >= 30 && x <= 34 && z >= 5 && z <= 7 && (y === 0 || y === 3)));
  });

  test('모든 면이 바깥을 향한다 (앞면만 그리는 재질에서 보이게)', () => {
    for (let t = 0; t < box.indices.length / 3; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => at(box.indices[3 * t + k]));
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const owner = Math.floor(box.indices[3 * t] / 8);
      const [x0, z0, x1, z1] = g.bounds.subarray(4 * owner, 4 * owner + 4);
      const center = [(x0 + x1) / 2, g.heights[owner] / 2, (z0 + z1) / 2];
      const mid = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3);
      const outward = n[0] * (mid[0] - center[0]) + n[1] * (mid[1] - center[1]) + n[2] * (mid[2] - center[2]);
      assert.ok(outward > 0, `삼각형 ${t}`);
    }
  });

  test('표면 코드는 압출과 같게 건물의 난수·연도·층수에 지붕 정점만 옥상 비트를 켠다', () => {
    for (let k = 0; k < 16; k++) {
      const owner = Math.floor(k / 8);
      assert.deepEqual(readSurfaceCode(box.codes, 3 * k), { ...readSurfaceCode(surface, 3 * owner), isTop: at(k)[1] > 0 });
    }
  });
});

describe('buildingSurfaceCodes (건물마다 표면 코드 3바이트)', () => {
  const d = { ...decoded([{ polys: [[square(0, 0, 10)]], h: 12 }, { polys: [[square(100, 0, 10)], [square(200, 0, 5)]], h: 3 }]), floors: Uint16Array.from([4, 0]), years: Uint16Array.from([1985, 0]) };
  const surface = buildingSurfaceCodes(d);

  test('연도와 층수를 담고 옥상 비트는 끈다', () => {
    assert.equal(surface.length, 6);
    const [a, b] = [0, 1].map((i) => readSurfaceCode(surface, 3 * i));
    assert.deepEqual([a.year, a.floors, a.isTop], [1985, 4, false]);
    assert.deepEqual([b.year, b.floors, b.isTop], [0, 0, false]);
  });

  test('압출은 떨어진 부분까지 건물의 모든 정점에 같은 코드를 쓴다', () => {
    const { codes } = buildExtrusion(d, fan);
    const starts = buildingVertexStarts(d);
    for (let i = 0; i < d.count; i++) {
      const expected = readSurfaceCode(surface, 3 * i);
      for (let v = starts[i]; v < starts[i + 1]; v++) assert.deepEqual({ ...readSurfaceCode(codes, 3 * v), isTop: false }, expected, `정점 ${v}`);
    }
  });
});

describe('buildingVertexStarts (건물마다 첫 정점)', () => {
  test('건물 i의 정점은 starts[i]..starts[i+1]이고 끝은 전체 정점 수다 (바닥·지붕 2개씩)', () => {
    const d = decoded([{ polys: [[square(0, 0, 10)]], h: 5 }, { polys: [[square(20, 0, 10)], [square(40, 0, 5)]], h: 8 }]);
    const g = buildExtrusion(d, fan);
    assert.deepEqual([...buildingVertexStarts(d)], [0, 8, 24]);
    assert.equal(buildingVertexStarts(d)[2], g.positions.length / 3);
  });
});
