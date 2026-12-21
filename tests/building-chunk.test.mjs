import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { prepareChunk, prepareChunkText, mergeChunks, triangulatorFrom, chunkTransferables } from '../src/data/building-chunk.js';
import { encodeBuildings } from '../src/geo/codec.js';
import { decodeBuildings } from '../src/data/decode.js';
import { buildExtrusion, rayBoxSpan } from '../src/layers/building-mesh.js';
import { readSurfaceCode } from '../src/layers/surface-code.js';

const ORIGIN = { lon: 126.70, lat: 37.40 };
const fan = (contour) => contour.slice(2).map((_, i) => [0, i + 1, i + 2]);
const square = (lon, lat, d = 0.0001) => [[lon, lat], [lon, lat + d], [lon + d, lat + d], [lon + d, lat], [lon, lat]];
const building = (lon, lat, height_m, floors, year) => ({ id: `b${lon}`, ring: square(lon, lat), height_m, heightSource: 'height', floors, year, area_m2: 100, pnu: '2820010300101230001' });
const payload = () => JSON.parse(JSON.stringify(encodeBuildings([building(126.7001, 37.4001, 12, 4, 1985), building(126.7010, 37.4003, 30.5)], ORIGIN)));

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

  test('표면 코드는 정점마다 3바이트로, V4까지의 정점 색과 크기가 같다 (정점 버퍼 증가 0 B)', () => {
    const vertices = chunk.positions.length / 3;
    assert.ok(chunk.codes instanceof Uint8Array);
    assert.equal(chunk.codes.byteLength, 3 * vertices);
    assert.equal(chunk.positions.byteLength + chunk.codes.byteLength, (12 + 3) * vertices);
    assert.equal('colors' in chunk, false);
  });

  test('건물마다 코드(surface)를 따로 두어 상자 단순화와 연도 세기가 함께 쓴다', () => {
    assert.equal(chunk.surface.length, 3 * chunk.count);
    assert.deepEqual([0, 1].map((i) => readSurfaceCode(chunk.surface, 3 * i).floors), [4, 0]);
    assert.deepEqual([0, 1].map((i) => readSurfaceCode(chunk.surface, 3 * i).year), [1985, 0]);
    assert.deepEqual({ ...readSurfaceCode(chunk.codes, 0) }, readSurfaceCode(chunk.surface, 0));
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
    assert.equal(withWire.pencilCount, withWire.wire.length, '네모난 건물은 모든 모서리가 연필선이다');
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

  test('위치·표면 코드는 조각 순서대로 이어 붙인다', () => {
    assert.deepEqual([...merged.positions], [...a.positions, ...b.positions]);
    assert.deepEqual([...merged.codes], [...a.codes, ...b.codes]);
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
