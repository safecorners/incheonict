import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { prepareChunk, prepareChunkText, mergeChunks, triangulatorFrom, chunkTransferables } from '../src/data/building-chunk.js';
import { encodeBuildings, encodeRoof } from '../src/geo/codec.js';
import { decodeBuildings, decodeBuildingGeometry } from '../src/data/decode.js';
import { buildExtrusion, rayBoxSpan, WALL_BASE_SHADE } from '../src/layers/building-mesh.js';
import { ROOF_ROW_BYTES, roofRows } from '../src/layers/roof-color.js';
import { THEME } from '../src/theme.js';

const ORIGIN = { lon: 126.70, lat: 37.40 };
const fan = (contour) => contour.slice(2).map((_, i) => [0, i + 1, i + 2]);
const square = (lon, lat, d = 0.0001) => [[lon, lat], [lon, lat + d], [lon + d, lat + d], [lon + d, lat], [lon, lat]];
const building = (lon, lat, height_m) => ({ id: `b${lon}`, ring: square(lon, lat), height_m, heightSource: 'height', area_m2: 100, pnu: '2820010300101230001' });
const payload = () => JSON.parse(JSON.stringify(encodeBuildings([building(126.7001, 37.4001, 12), building(126.7010, 37.4003, 30.5)], ORIGIN)));

describe('prepareChunk (조각 블록 → 그릴 준비가 된 배열)', () => {
  const p = payload();
  const chunk = prepareChunk(p, fan);
  const reference = buildExtrusion(decodeBuildings(p), fan);

  test('위치·삼각형·건물별 첫 삼각형이 decodeBuildings + buildExtrusion과 같다', () => {
    assert.equal(chunk.count, 2);
    assert.deepEqual([...chunk.positions], [...reference.positions]);
    assert.deepEqual([...chunk.indices], [...reference.indices]);
    assert.deepEqual([...chunk.triStart], [...reference.triStart]);
    assert.equal(chunk.triangleCount, reference.triangleCount);
  });

  test('정점이 65,536개 미만이면 16비트 인덱스다 (GPU 인덱스 버퍼 절반)', () => {
    assert.ok(chunk.indices instanceof Uint16Array);
  });

  test('색은 벽 아래·위 명암을 RGB로 편 것이다', () => {
    assert.equal(chunk.colors.length, chunk.positions.length);
    assert.deepEqual([...chunk.colors.subarray(0, 6)], [WALL_BASE_SHADE, WALL_BASE_SHADE, WALL_BASE_SHADE, 255, 255, 255]);
  });

  test('건물마다 바닥 bbox(x0, z0, x1, z1)와 높이를 담는다', () => {
    assert.equal(chunk.bounds.length, 8);
    assert.deepEqual([...chunk.heights], [12, 30.5]);
    for (let i = 0; i < 2; i++) {
      const [x0, z0, x1, z1] = chunk.bounds.subarray(4 * i, 4 * i + 4);
      assert.ok(x1 - x0 > 8 && x1 - x0 < 9.5 && z1 - z0 > 10 && z1 - z0 < 12, `건물 ${i}`);
    }
  });

  test('와이어는 요청할 때만 만든다 (stream=off면 쓰지 않으므로)', () => {
    assert.equal('wire' in chunk, false);
    const withWire = prepareChunk(p, fan, { wire: true });
    assert.equal(withWire.wire.length, 2 * 2 * 2 * 4);
    assert.ok(Math.max(...withWire.wire) < withWire.positions.length / 3);
  });

  test('조각 전체 상자(box)는 모든 정점을 담는다 (시야 밖 컬링에 쓴다)', () => {
    const [minX, minY, minZ, maxX, maxY, maxZ] = chunk.box;
    assert.equal(minY, 0);
    assert.equal(maxY, 30.5);
    for (let k = 0; k < chunk.positions.length; k += 3) {
      const [x, y, z] = chunk.positions.subarray(k, k + 3);
      assert.ok(x >= minX && x <= maxX && y >= minY && y <= maxY && z >= minZ && z <= maxZ);
    }
  });
});

describe('prepareChunk: 지붕 색 (roof-color 변형)', () => {
  const PLAIN_KEYS = ['count', 'positions', 'colors', 'indices', 'triStart', 'triangleCount', 'bounds', 'heights', 'box'];
  const GEOMETRY = ['positions', 'colors', 'indices', 'triStart', 'bounds', 'heights'];
  const three = () => [building(126.7001, 37.4001, 12), building(126.7010, 37.4003, 30.5), building(126.7020, 37.4005, 8)];
  const plain = () => JSON.parse(JSON.stringify(encodeBuildings(three(), ORIGIN)));
  const withRoof = (colors) => ({ ...plain(), roof: encodeRoof(colors) });
  const red = [185, 108, 96];
  const blue = [67, 152, 203];
  const colored = prepareChunk(withRoof([red, null, blue]), fan);
  const vertexRow = (c, v) => [...c.roofVertexRows.subarray(ROOF_ROW_BYTES * v, ROOF_ROW_BYTES * (v + 1))];
  const vertexRange = (c, i) => {
    const used = [...c.indices.subarray(3 * c.triStart[i], 3 * c.triStart[i + 1])];
    return [Math.min(...used), Math.max(...used)];
  };

  test('roof가 없는 조각은 이 작업 전과 같은 키·같은 바이트다', () => {
    const chunk = prepareChunk(plain(), fan);
    assert.deepEqual(Object.keys(chunk), PLAIN_KEYS);
    assert.deepEqual(Object.keys(prepareChunk(plain(), fan, { wire: true })), [...PLAIN_KEYS, 'wire']);
  });

  test('roof 열은 있어도 색 있는 건물이 없으면 roof 없는 조각과 키·바이트가 같다 (빈 조각 382개)', () => {
    const a = prepareChunk(plain(), fan);
    const b = prepareChunk(withRoof([null, null, null]), fan);
    assert.deepEqual(Object.keys(b), Object.keys(a));
    for (const key of GEOMETRY) assert.deepEqual(Buffer.from(b[key].buffer, b[key].byteOffset, b[key].byteLength), Buffer.from(a[key].buffer, a[key].byteOffset, a[key].byteLength), key);
  });

  test('색이 있어도 형상(위치·명암·인덱스·삼각형 수)은 roof 없는 조각과 같다 (모드와 상관없이 draw call·삼각형 수 같음)', () => {
    const a = prepareChunk(plain(), fan);
    for (const key of GEOMETRY) {
      assert.equal(colored[key].constructor, a[key].constructor, key);
      assert.deepEqual([...colored[key]], [...a[key]], key);
    }
    assert.equal(colored.triangleCount, a.triangleCount);
    assert.deepEqual(colored.box, a.box);
    assert.deepEqual(Object.keys(colored), [...PLAIN_KEYS, 'roofRows', 'roofVertexRows']);
  });

  test('건물 줄(roofRows)은 테마로 만든 roofRows와 같다', () => {
    const d = decodeBuildingGeometry(withRoof([red, null, blue]));
    assert.deepEqual([...colored.roofRows], [...roofRows(d.roof, 3, THEME.roofColor)]);
  });

  test('건물의 모든 정점이 그 건물 줄을 갖는다: 같은 사진 RGB, 팔레트 번호는 테마 팔레트 안', () => {
    assert.equal(colored.roofVertexRows.length, (colored.positions.length / 3) * ROOF_ROW_BYTES);
    for (const [i, photo] of [[0, red], [2, blue]]) {
      const [first, last] = vertexRange(colored, i);
      for (let v = first; v <= last; v++) {
        const row = vertexRow(colored, v);
        assert.deepEqual(row.slice(0, 4), [...photo, 255], `건물 ${i} 정점 ${v}`);
        assert.ok(row[7] < THEME.roofColor.palette.length);
        assert.deepEqual(row, [...colored.roofRows.subarray(8 * i, 8 * i + 8)]);
      }
    }
  });

  test('색 없는 건물의 정점은 0(흰 모형 표시)이다', () => {
    const [first, last] = vertexRange(colored, 1);
    for (let v = first; v <= last; v++) assert.deepEqual(vertexRow(colored, v), [0, 0, 0, 0, 0, 0, 0, 0]);
  });

  test('mergeChunks: 색 있는 조각이 있으면 정점 줄도 이어 붙이고, 색 없는 조각 자리는 0이다', () => {
    const other = prepareChunk(plain(), fan);
    const merged = mergeChunks([other, colored]);
    assert.deepEqual([...merged.roofVertexRows], [...new Uint8Array(other.positions.length / 3 * ROOF_ROW_BYTES), ...colored.roofVertexRows]);
    assert.deepEqual(Object.keys(mergeChunks([other, prepareChunk(plain(), fan)])), ['positions', 'colors', 'indices', 'triangleCount']);
  });

  test('워커가 보낼 때 지붕 색 배열도 옮겨진다', () => {
    const chunk = prepareChunkText(JSON.stringify(withRoof([red, null, blue])), fan);
    const buffers = chunkTransferables(chunk);
    assert.ok(buffers.includes(chunk.roofRows.buffer));
    assert.ok(buffers.includes(chunk.roofVertexRows.buffer));
  });
});

describe('prepareChunkText (블록 글 → 조각, 파싱·준비 시간 포함)', () => {
  test('prepareChunk와 같은 조각에 JSON 파싱 시간과 준비 시간을 붙인다', () => {
    const payload = encodeBuildings([building(126.7001, 37.4001, 12)], ORIGIN);
    let t = 0;
    const now = () => (t += 3);
    const chunk = prepareChunkText(JSON.stringify(payload), fan, { wire: true }, now);
    const plain = prepareChunk(payload, fan, { wire: true });
    assert.deepEqual(chunk.timing, { parse_ms: 3, prepare_ms: 3 });
    assert.deepEqual([...chunk.positions], [...plain.positions]);
    assert.deepEqual([...chunk.wire], [...plain.wire]);
  });

  test('워커가 보낼 때 시간은 값으로 복사되고 배열 버퍼는 옮겨진다', () => {
    const chunk = prepareChunkText(JSON.stringify(encodeBuildings([building(126.7001, 37.4001, 12)], ORIGIN)), fan);
    const timing = { ...chunk.timing };
    const vertexCount = chunk.positions.length;
    const received = structuredClone(chunk, { transfer: chunkTransferables(chunk) });
    assert.deepEqual(received.timing, timing);
    assert.equal(received.positions.length, vertexCount);
    assert.equal(chunk.positions.length, 0);
  });
});

describe('mergeChunks (merge: 모든 조각을 메시 하나로)', () => {
  const a = prepareChunk(payload(), fan);
  const b = prepareChunk(JSON.parse(JSON.stringify(encodeBuildings([building(126.7100, 37.4100, 7)], ORIGIN))), fan);
  const merged = mergeChunks([a, b]);

  test('위치·색은 조각 순서대로 이어 붙인다', () => {
    assert.deepEqual([...merged.positions], [...a.positions, ...b.positions]);
    assert.deepEqual([...merged.colors], [...a.colors, ...b.colors]);
  });

  test('뒤 조각 인덱스는 앞 조각 정점 수만큼 밀린다 (32비트)', () => {
    assert.ok(merged.indices instanceof Uint32Array);
    const offset = a.positions.length / 3;
    assert.deepEqual([...merged.indices], [...a.indices, ...[...b.indices].map((i) => i + offset)]);
    assert.equal(merged.triangleCount, a.triangleCount + b.triangleCount);
  });
});

describe('rayBoxSpan (광선 × 상자)', () => {
  test('상자를 지나면 들어가고 나오는 거리를, 비껴가면 null을 준다', () => {
    assert.deepEqual(rayBoxSpan([0, 5, 0], [1, 0, 0], [10, 0, -1], [20, 10, 1]), [10, 20]);
    assert.equal(rayBoxSpan([0, 50, 0], [1, 0, 0], [10, 0, -1], [20, 10, 1]), null);
  });
});

describe('triangulatorFrom (three의 ShapeUtils를 [x, z] 링에 맞춘다)', () => {
  class Vector2 {
    constructor(x, y) { this.x = x; this.y = y; }
  }
  const seen = [];
  const ShapeUtils = { triangulateShape(contour, holes) { seen.push({ contour, holes }); return [[0, 1, 2]]; } };

  test('링 좌표를 Vector2로 바꿔 넘기고 결과를 그대로 준다', () => {
    const triangulate = triangulatorFrom({ ShapeUtils, Vector2 });
    const out = triangulate([[0, 0], [1, 0], [1, 1]], [[[0.2, 0.2], [0.4, 0.2], [0.4, 0.4]]]);
    assert.deepEqual(out, [[0, 1, 2]]);
    assert.ok(seen[0].contour.every((v) => v instanceof Vector2));
    assert.deepEqual([seen[0].contour[1].x, seen[0].contour[1].y], [1, 0]);
    assert.deepEqual([seen[0].holes[0][2].x, seen[0].holes[0][2].y], [0.4, 0.4]);
  });
});

describe('chunkTransferables (워커가 넘길 버퍼)', () => {
  const chunk = prepareChunk(payload(), fan);

  test('조각의 타입 배열 버퍼를 모두, 한 번씩만 담는다', () => {
    const buffers = chunkTransferables(chunk);
    const typed = Object.values(chunk).filter((v) => ArrayBuffer.isView(v));
    assert.ok(typed.every((v) => buffers.includes(v.buffer)));
    assert.equal(new Set(buffers).size, buffers.length);
  });

  test('두 배열이 버퍼를 같이 쓰면 그 버퍼는 한 번만 담는다 (중복 transfer는 오류)', () => {
    const shared = new ArrayBuffer(16);
    const buffers = chunkTransferables({ a: new Float32Array(shared, 0, 2), b: new Float32Array(shared, 8, 2), n: 3, box: [0] });
    assert.deepEqual(buffers, [shared]);
  });
});
