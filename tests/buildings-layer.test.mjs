import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { prepareChunk } from '../src/data/building-chunk.js';
import { encodeBuildings } from '../src/geo/codec.js';
import { createUploadQueue } from '../src/loader/upload-queue.js';
import { pickableChunks } from '../src/layers/building-mesh.js';

const { createBuildingLayer } = await import('../src/layers/buildings.js');
const { SELECTION_LAYER } = await import('../src/render/view-layers.js');
const { releasedByDispose, Vector3 } = await import('three');

const ORIGIN = { lon: 126.70, lat: 37.40 };
const fan = (contour) => contour.slice(2).map((_, i) => [0, i + 1, i + 2]);
const square = (lon, lat, d = 0.0001) => [[lon, lat], [lon, lat + d], [lon + d, lat + d], [lon + d, lat], [lon, lat]];
const building = (lon, lat, height_m, year) => ({ id: `b${lon}`, ring: square(lon, lat), height_m, year, heightSource: 'height', area_m2: 100, pnu: '2820010300101230001' });
const chunkOf = (...buildings) => prepareChunk(encodeBuildings(buildings, ORIGIN), fan, { wire: true });
const twoChunks = () => [chunkOf(building(126.7001, 37.4001, 12)), chunkOf(building(126.7101, 37.4001, 30))];
const attributesOf = (k) => (i) => ({ use: `조각${k}-건물${i}`, height_m: 10, heightSource: 'height', area_m2: 100, pnu: 'x' });

function manualFrames() {
  const pending = [];
  return {
    nextFrame: (run) => pending.push(run),
    async runAll() {
      while (pending.length) {
        pending.shift()();
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
  };
}

const descendants = (o) => o.children.flatMap((c) => [c, ...descendants(c)]);
const named = (group, prefix) => descendants(group).filter((o) => o.name.startsWith(prefix));
const centerOf = (c, i) => [(c.bounds[4 * i] + c.bounds[4 * i + 2]) / 2, (c.bounds[4 * i + 1] + c.bounds[4 * i + 3]) / 2];

function castRay(layer, origin, direction) {
  const hits = [];
  layer.object3d.raycast({ ray: { origin: new Vector3(...origin), direction: new Vector3(...direction) }, near: 0, far: Infinity }, hits);
  return hits;
}

const castDownAt = (layer, [x, z]) => castRay(layer, [x, 1000, z], [0, -1, 0]);

async function filledWithStream(mode, chunks) {
  const frames = manualFrames();
  const queue = createUploadQueue({ budgetBytes: 1, nextFrame: frames.nextFrame });
  const layer = createBuildingLayer({ mesh: mode, attributesOf, count: 2, chunkCount: chunks.length });
  chunks.forEach((c, k) => queue.push({ bytes: 1, run: () => layer.showWire(k, c) }));
  const filling = layer.fill(chunks, { queue });
  await frames.runAll();
  await filling;
  return layer;
}

describe('createBuildingLayer: 와이어 → 면 (가짜 three로 버퍼 수명 확인)', () => {
  test('chunk: 면이 보이면 와이어를 거두되, 면과 함께 쓰는 위치 버퍼는 놓지 않는다', async () => {
    const chunks = twoChunks();
    const frames = manualFrames();
    const queue = createUploadQueue({ budgetBytes: 1, nextFrame: frames.nextFrame });
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: 2 });
    chunks.forEach((c, k) => layer.showWire(k, c));
    const wires = named(layer.object3d, 'buildings-wire-');
    const wirePositions = wires.map((w) => w.geometry.getAttribute('position'));
    const filling = layer.fill(chunks, { queue });
    await frames.runAll();
    await filling;
    const faces = named(layer.object3d, 'buildings-chunk-');
    assert.equal(wires.length, 2);
    assert.equal(faces.length, 2);
    assert.deepEqual(faces.map((f) => f.geometry.getAttribute('position')), wirePositions);
    assert.deepEqual(named(layer.object3d, 'buildings-wire-'), []);
    assert.ok(wires.every((w) => w.geometry.disposed));
    for (const p of wirePositions) assert.ok(!releasedByDispose.includes(p));
  });

  test('merge: 와이어는 면과 위치 버퍼를 함께 쓰지 않으므로 거둘 때 위치 버퍼까지 놓는다', async () => {
    const chunks = twoChunks();
    const frames = manualFrames();
    const queue = createUploadQueue({ budgetBytes: 1, nextFrame: frames.nextFrame });
    const layer = createBuildingLayer({ mesh: 'merge', attributesOf, count: 2, chunkCount: 2 });
    chunks.forEach((c, k) => layer.showWire(k, c));
    const wirePositions = named(layer.object3d, 'buildings-wire-').map((w) => w.geometry.getAttribute('position'));
    assert.equal(wirePositions.length, 2);
    const filling = layer.fill(chunks, { queue });
    await frames.runAll();
    await filling;
    assert.deepEqual(named(layer.object3d, 'buildings-wire-'), []);
    for (const p of wirePositions) assert.ok(releasedByDispose.includes(p));
  });

  test('채우기가 끝난 뒤 늦게 온 와이어는 붙지 않는다', async () => {
    const chunks = twoChunks();
    const layer = await filledWithStream('merge', chunks);
    assert.equal(layer.showWire(0, chunks[0]), false);
    assert.deepEqual(named(layer.object3d, 'buildings-wire-'), []);
  });
});

describe('createBuildingLayer: lod (먼 조각 단순화)', () => {
  const far = { x: 1e6, y: 1e5, z: 1e6 };

  async function lodLayer(chunks) {
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: chunks.length });
    await layer.fill(chunks);
    layer.setLod(500);
    return layer;
  }

  test('먼 조각은 단순 메시로 바꾸고, 다시 가까워지면 원래 메시를 보인다', async () => {
    const chunks = twoChunks();
    const layer = await lodLayer(chunks);
    layer.updateLod(far);
    const faces = named(layer.object3d, 'buildings-chunk-');
    const simple = named(layer.object3d, 'buildings-lod-');
    assert.equal(simple.length, 2);
    assert.deepEqual(faces.map((f) => f.visible), [false, false]);
    assert.deepEqual(simple.map((m) => m.visible), [true, true]);
    const [x, z] = centerOf(chunks[0], 0);
    layer.updateLod({ x, y: 50, z });
    assert.deepEqual(faces.map((f) => f.visible), [true, false]);
    assert.equal(simple[0].visible, false);
  });

  test('보이는 메시가 바뀐 때만 참을 돌려준다 (그림자 지도를 다시 그릴 때를 안다)', async () => {
    const chunks = twoChunks();
    const layer = await lodLayer(chunks);
    const [x, z] = centerOf(chunks[0], 0);
    assert.equal(layer.updateLod({ x, y: 50, z }), true);
    assert.equal(layer.updateLod({ x: x + 1, y: 50, z }), false);
    assert.equal(layer.updateLod(far), true);
    assert.equal(layer.updateLod(far), false);
    layer.setLodShape('roof');
    assert.equal(layer.updateLod(far), true);
    assert.equal(layer.updateLod(far), false);
    layer.setLod(false);
    assert.equal(layer.updateLod(far), true);
  });

  test('그림자 지도에 찍히지 않는 조각만 바뀌었으면 거짓이다. 메시는 그래도 바뀐다', async () => {
    const chunks = twoChunks();
    const layer = await lodLayer(chunks);
    const [x, z] = centerOf(chunks[0], 0);
    const only = (k) => (box) => box === chunks[k].box;
    layer.updateLod(far);
    assert.equal(layer.updateLod({ x, y: 50, z }, only(1)), false);
    assert.equal(named(layer.object3d, 'buildings-chunk-')[0].visible, true);
    layer.updateLod(far);
    assert.equal(layer.updateLod({ x, y: 50, z }, only(0)), true);
  });

  test('단순화할 조각이 없으면 아무것도 바뀌지 않는다', async () => {
    const layer = createBuildingLayer({ mesh: 'merge', attributesOf, count: 2, chunkCount: 2 });
    await layer.fill(twoChunks());
    assert.equal(layer.updateLod(far), false);
  });

  test('roof는 원래 조각의 위치·표면 코드 버퍼를 함께 쓰고, 형상을 바꿀 때 그 버퍼는 놓지 않는다', async () => {
    const chunks = twoChunks();
    const layer = await lodLayer(chunks);
    layer.setLodShape('roof');
    layer.updateLod(far);
    const faces = named(layer.object3d, 'buildings-chunk-');
    const roofs = named(layer.object3d, 'buildings-lod-');
    assert.equal(roofs.length, 2);
    roofs.forEach((r, k) => {
      assert.equal(r.geometry.getAttribute('position'), faces[k].geometry.getAttribute('position'));
      assert.equal(r.geometry.getAttribute('surfaceCode'), faces[k].geometry.getAttribute('surfaceCode'));
    });
    layer.setLodShape('box');
    assert.deepEqual(named(layer.object3d, 'buildings-lod-'), []);
    assert.ok(roofs.every((r) => r.geometry.disposed));
    for (const f of faces) {
      assert.ok(!releasedByDispose.includes(f.geometry.getAttribute('position')));
      assert.ok(!releasedByDispose.includes(f.geometry.getAttribute('surfaceCode')));
    }
  });

  test('box는 자기 버퍼를 쓰고, 형상을 바꾸면 그 버퍼까지 놓는다', async () => {
    const chunks = twoChunks();
    const layer = await lodLayer(chunks);
    layer.updateLod(far);
    const boxes = named(layer.object3d, 'buildings-lod-');
    const faces = named(layer.object3d, 'buildings-chunk-');
    assert.equal(boxes.length, 2);
    boxes.forEach((b, k) => assert.notEqual(b.geometry.getAttribute('position'), faces[k].geometry.getAttribute('position')));
    const boxPositions = boxes.map((b) => b.geometry.getAttribute('position'));
    layer.setLodShape('roof');
    for (const p of boxPositions) assert.ok(releasedByDispose.includes(p));
  });
});

describe('createBuildingLayer: 표면 코드 속성', () => {
  const FACES = { chunk: 'buildings-chunk-', merge: 'buildings-merged', naive: '' };
  const facesOf = (layer, prefix) => descendants(layer.object3d).filter((o) => o.geometry?.index && o.name.startsWith(prefix) && o.renderOrder !== 5);

  for (const [mesh, prefix] of Object.entries(FACES)) {
    test(`${mesh}: 면마다 surfaceCode(Uint8×3, 정규화하지 않음)를 달고 색 속성은 없다`, async () => {
      const chunks = twoChunks();
      const layer = createBuildingLayer({ mesh, attributesOf, count: 2, chunkCount: 2 });
      await layer.fill(chunks);
      const faces = facesOf(layer, prefix);
      assert.ok(faces.length > 0);
      const bytes = faces.flatMap((f) => [...f.geometry.getAttribute('surfaceCode').array]);
      assert.deepEqual(bytes, chunks.flatMap((c) => [...c.codes]));
      for (const f of faces) {
        assert.equal(f.geometry.getAttribute('surfaceCode').normalized, false);
        assert.equal(f.geometry.getAttribute('surfaceCode').itemSize, 3);
        assert.equal(f.geometry.getAttribute('color'), undefined);
      }
    });
  }

  for (const mesh of Object.keys(FACES)) {
    test(`${mesh}: 면의 그림자는 면과 같은 변형을 가진 깊이 재질 하나로 그린다`, async () => {
      const layer = createBuildingLayer({ mesh, attributesOf, count: 2, chunkCount: 2 });
      await layer.fill(twoChunks());
      const faces = facesOf(layer, FACES[mesh]);
      assert.equal(faces[0].customDepthMaterial.constructor.name, 'MeshDepthMaterial');
      assert.equal(new Set(faces.map((f) => f.customDepthMaterial)).size, 1);
      assert.equal(new Set(faces.map((f) => f.material)).size, 1);
    });
  }

  test('면은 그리기 직전에 버퍼의 픽셀 비율을 알려 선 폭을 CSS 픽셀로 맞춘다', async () => {
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: 2 });
    await layer.fill(twoChunks());
    const asked = [];
    const renderer = { getRenderTarget: () => { asked.push('target'); return null; }, getPixelRatio: () => 2 };
    for (const face of named(layer.object3d, 'buildings-chunk-')) face.onBeforeRender(renderer);
    assert.equal(asked.length, 2);
  });

  test('GTAO 법선 재질을 건물 모양에 맞추는 함수를 내준다', () => {
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: 2 });
    const normal = {};
    layer.shapeNormals(normal);
    assert.equal(typeof normal.onBeforeCompile, 'function');
  });

  test('상자로 단순화한 조각도 surfaceCode를 달고 같은 깊이 재질을 쓴다', async () => {
    const chunks = twoChunks();
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: 2 });
    await layer.fill(chunks);
    layer.setLod(500);
    layer.updateLod({ x: 1e6, y: 1e5, z: 1e6 });
    const [face] = named(layer.object3d, 'buildings-chunk-');
    for (const box of named(layer.object3d, 'buildings-lod-')) {
      assert.equal(box.geometry.getAttribute('surfaceCode').array.length, box.geometry.getAttribute('position').array.length);
      assert.equal(box.customDepthMaterial, face.customDepthMaterial);
    }
  });
});

describe('createBuildingLayer: 연필선', () => {
  const eyeAt = (chunk, y = 50) => {
    const [x, z] = centerOf(chunk, 0);
    return { x, y, z };
  };
  const pencils = (layer) => named(layer.object3d, 'buildings-pencil-');

  async function pencilLayer({ mesh = 'chunk', lod = false } = {}) {
    const chunks = [chunkOf(building(126.7001, 37.4001, 12)), chunkOf(building(126.7401, 37.4001, 30))];
    const layer = createBuildingLayer({ mesh, attributesOf, count: 2, chunkCount: 2 });
    await layer.fill(chunks);
    layer.setLod(lod);
    return { chunks, layer };
  }

  test('1.5 km 안의 조각에만 붙고, 면의 위치·표면 코드 버퍼와 단계 3 와이어 인덱스를 그대로 쓴다', async () => {
    const { chunks, layer } = await pencilLayer();
    layer.updateLod(eyeAt(chunks[0]));
    const [line, ...rest] = pencils(layer);
    const [face] = named(layer.object3d, 'buildings-chunk-');
    assert.equal(rest.length, 0);
    assert.equal(line.name, 'buildings-pencil-0');
    assert.equal(line.geometry.getAttribute('position'), face.geometry.getAttribute('position'));
    assert.equal(line.geometry.getAttribute('surfaceCode'), face.geometry.getAttribute('surfaceCode'));
    assert.equal(line.geometry.index.array, chunks[0].wire);
    assert.deepEqual(line.geometry.drawRange, { start: 0, count: chunks[0].pencilCount });
  });

  test('멀어지면 거두되 면과 함께 쓰는 버퍼는 놓지 않는다', async () => {
    const { chunks, layer } = await pencilLayer();
    layer.updateLod(eyeAt(chunks[0]));
    const [line] = pencils(layer);
    const [face] = named(layer.object3d, 'buildings-chunk-');
    layer.updateLod(eyeAt(chunks[0], 5000));
    assert.deepEqual(pencils(layer), []);
    assert.ok(line.geometry.disposed);
    for (const name of ['position', 'surfaceCode']) assert.ok(!releasedByDispose.includes(face.geometry.getAttribute(name)), name);
  });

  test('상자로 단순화한 조각에는 긋지 않는다 (선과 면이 어긋나지 않게)', async () => {
    const { chunks, layer } = await pencilLayer({ lod: 500 });
    layer.updateLod(eyeAt(chunks[0], 1000));
    assert.equal(named(layer.object3d, 'buildings-chunk-')[0].visible, false);
    assert.deepEqual(pencils(layer), []);
  });

  test('strata를 끄면 다음 갱신에서 거두고 켜면 다시 붙는다', async () => {
    const { chunks, layer } = await pencilLayer();
    layer.updateLod(eyeAt(chunks[0]));
    layer.setStrata(false);
    layer.updateLod(eyeAt(chunks[0]));
    assert.deepEqual(pencils(layer), []);
    layer.setStrata(true);
    layer.updateLod(eyeAt(chunks[0]));
    assert.equal(pencils(layer).length, 1);
  });

  test('그림자를 드리우지 않고, 표본에 함께 쌓이도록 기본 층에 있으며, 집기를 막지 않는다', async () => {
    const { chunks, layer } = await pencilLayer();
    layer.setShadows(true);
    layer.updateLod(eyeAt(chunks[0]));
    const [line] = pencils(layer);
    assert.deepEqual([line.castShadow, line.receiveShadow, line.layers.mask, line.constructor.name], [false, false, 1, 'LineSegments']);
    const hits = [];
    line.raycast({}, hits);
    assert.deepEqual(hits, []);
  });

  test('조각 메시가 없는 merge와 naive에는 연필선이 없다', async () => {
    for (const mesh of ['merge', 'naive']) {
      const { chunks, layer } = await pencilLayer({ mesh });
      layer.updateLod(eyeAt(chunks[0]));
      assert.deepEqual(pencils(layer), [], mesh);
    }
  });

  test('와이어 없이 준비한 조각에는 긋지 않는다', async () => {
    const chunks = [prepareChunk(encodeBuildings([building(126.7001, 37.4001, 12)], ORIGIN), fan)];
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 1, chunkCount: 1 });
    await layer.fill(chunks);
    layer.updateLod(eyeAt(chunks[0]));
    assert.deepEqual(pencils(layer), []);
  });
});

describe('createBuildingLayer: 붉은 실의 시작점', () => {
  test('카드에 건물 중심에서 잰 거리 줄과, 옥상 한가운데에서 두 대상까지 이을 실이 담긴다', async () => {
    const chunks = twoChunks();
    const asked = [];
    const nearestTo = (from) => {
      asked.push(from);
      return { hydrant: { name: '지상식', distance_m: 42, at: [1, 2] }, station: { name: '가119안전센터', distance_m: 900, at: [3, 4] } };
    };
    const layer = createBuildingLayer({ attributesOf, count: 2, chunkCount: 2, nearestTo });
    await layer.fill(chunks);
    const center = centerOf(chunks[1], 0);
    const [hit] = castDownAt(layer, center);
    const card = layer.pick(hit);
    assert.deepEqual(asked, [center]);
    assert.deepEqual(card.thread, { from: [center[0], chunks[1].heights[0], center[1]], to: [[1, 2], [3, 4]] });
    assert.ok(card.rows.some(([label, value]) => label === '가까운 소화전' && value === '42 m · 지상식'));
    assert.ok(card.rows.some(([, value]) => value === '직선거리(도로 거리·출동 시간 아님)'));
  });

  test('찾는 함수를 주지 않으면 거리 줄도 실도 없다', async () => {
    const chunks = twoChunks();
    const layer = createBuildingLayer({ attributesOf, count: 2, chunkCount: 2 });
    await layer.fill(chunks);
    const card = layer.pick(castDownAt(layer, centerOf(chunks[0], 0))[0]);
    assert.equal(card.thread, undefined);
    assert.ok(!card.rows.some(([label]) => label === '거리 기준'));
  });
});

describe('createBuildingLayer: 지어진 해까지만 세우기', () => {
  const homes = () => [chunkOf(building(126.7001, 37.4001, 12, 1985), building(126.7005, 37.4001, 9)), chunkOf(building(126.7101, 37.4001, 30, 2001))];
  const at = (chunk, index) => ({ chunk, index });

  async function yearLayer() {
    const chunks = homes();
    const layer = createBuildingLayer({ attributesOf, count: 3, chunkCount: 2, nearestTo: () => ({ hydrant: { name: '지상식', distance_m: 1, at: [1, 2] }, station: null }) });
    await layer.fill(chunks);
    return { chunks, layer };
  }
  const topAt = (layer, center) => {
    const [hit] = castDownAt(layer, center);
    return hit && Number(hit.point.y.toFixed(6));
  };

  test('늦게 지은 건물은 집히지 않고, 연도 모름은 0.5 m 판으로 집힌다', async () => {
    const { chunks, layer } = await yearLayer();
    layer.setGrowth({ year: 1986, span_years: 1 });
    assert.equal(topAt(layer, centerOf(chunks[0], 0)), 12);
    assert.equal(topAt(layer, centerOf(chunks[0], 1)), 0.5);
    assert.equal(topAt(layer, centerOf(chunks[1], 0)), undefined);
    assert.deepEqual([at(0, 0), at(0, 1), at(1, 0)].map(layer.stands), [true, true, false]);
  });

  test('null이면 모두 원래 높이로 돌아온다', async () => {
    const { chunks, layer } = await yearLayer();
    layer.setGrowth({ year: 1986, span_years: 1 });
    layer.setGrowth(null);
    assert.equal(topAt(layer, centerOf(chunks[1], 0)), 30);
    assert.equal(layer.stands(at(1, 0)), true);
  });

  test('강조한 형상과 붉은 실의 시작점도 보이는 높이를 따른다', async () => {
    const { layer } = await yearLayer();
    layer.highlight(at(0, 0));
    const fill = () => descendants(layer.object3d).find((o) => o.layers.mask === 1 << SELECTION_LAYER && o.geometry.attributes.position);
    const tallest = () => Math.max(...fill().geometry.attributes.position.array.filter((_, i) => i % 3 === 1));
    assert.equal(tallest(), 12);
    layer.setGrowth({ year: 1988, span_years: 6 });
    assert.equal(tallest(), 6);
    assert.equal(layer.threadOf(at(0, 0)).from[1], 6);
    layer.setGrowth(null);
    assert.equal(tallest(), 12);
  });
});

describe('createBuildingLayer: 원경 부조', () => {
  async function farLayer() {
    const chunks = twoChunks();
    const layer = createBuildingLayer({ attributesOf, count: 2, chunkCount: 2, nearestTo: () => ({ hydrant: { name: '지상식', distance_m: 1, at: [1, 2] }, station: null }) });
    await layer.fill(chunks);
    return { chunks, layer };
  }

  test('배율이 바뀐 때만 알려, 그때만 그림자를 다시 그린다', async () => {
    const { layer } = await farLayer();
    assert.deepEqual([layer.setViewDistance(900), layer.setViewDistance(40000), layer.setViewDistance(41000), layer.setViewDistance(900)], [false, true, false, true]);
  });

  test('8 km보다 멀면 건물 전체를 한 번에 세로로 키운다 (버퍼는 그대로)', async () => {
    const { layer } = await farLayer();
    layer.setViewDistance(40000);
    const { x, y, z } = layer.object3d.scale;
    assert.deepEqual([x, y, z], [1, 3, 1]);
    assert.equal(layer.relief(), 3);
    layer.setViewDistance(900);
    assert.equal(layer.object3d.scale.y, 1);
  });

  test('커진 건물의 윗부분을 눌러도 그 건물이 집히고, 맞은 점과 거리는 화면에 보이는 자리다', async () => {
    const { chunks, layer } = await farLayer();
    const [x, z] = centerOf(chunks[1], 0);
    const above = [[x - 500, 60, z], [1, 0, 0]];
    assert.deepEqual(castRay(layer, ...above), []);
    layer.setViewDistance(40000);
    const [hit] = castRay(layer, ...above);
    assert.deepEqual(hit.building, { chunk: 1, index: 0 });
    assert.ok(Math.abs(hit.point.y - 60) < 1e-6);
    assert.ok(Math.abs(hit.distance - (chunks[1].bounds[0] - (x - 500))) < 1e-3);
    const [roof] = castDownAt(layer, [x, z]);
    assert.ok(Math.abs(roof.point.y - 90) < 1e-6 && Math.abs(roof.distance - 910) < 1e-6);
  });

  test('실제 높이로는 앞 건물 위를 지나던 광선이, 키우면 화면에 보이는 대로 앞 건물에 막힌다', async () => {
    const { chunks, layer } = await farLayer();
    const [x, z] = centerOf(chunks[0], 0);
    const [farX, farZ] = centerOf(chunks[1], 0);
    const from = [x - 100, 25, z];
    const span = [farX - from[0], 20 - from[1], farZ - from[2]];
    const cast = () => castRay(layer, from, span.map((v) => v / Math.hypot(...span))).map((h) => h.building.chunk);
    assert.deepEqual(cast(), [1]);
    layer.setViewDistance(40000);
    assert.deepEqual(cast(), [0]);
  });

  test('붉은 실도 커진 옥상에서 시작한다', async () => {
    const { layer } = await farLayer();
    layer.setViewDistance(40000);
    assert.equal(layer.threadOf({ chunk: 1, index: 0 }).from[1], 90);
  });
});

describe('createBuildingLayer: 같은 해 형제', () => {
  const homes = () => [chunkOf(building(126.7001, 37.4001, 12, 1985), building(126.7005, 37.4001, 9)), chunkOf(building(126.7101, 37.4001, 30, 1985))];
  const yearsOf = (k) => (i) => ({ year: [[1985, undefined], [1985]][k][i], height_m: 10, heightSource: 'height', area_m2: 100, pnu: 'x' });

  async function yearLayer() {
    const chunks = homes();
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf: yearsOf, count: 3, chunkCount: 2 });
    await layer.fill(chunks);
    return { chunks, layer };
  }

  test('카드의 같은 해 동수는 모든 조각에서 센 연도별 건수다', async () => {
    const { chunks, layer } = await yearLayer();
    const [hit] = castDownAt(layer, centerOf(chunks[0], 0));
    assert.equal(layer.pick(hit).toggle.label, '1985년 사용승인 · 같은 해 2동');
    assert.deepEqual([...layer.years.byYear], [[1985, 2]]);
    assert.equal(layer.years.unknown, 1);
  });

  test('연도를 모르는 건물의 카드에는 단추가 없다', async () => {
    const { chunks, layer } = await yearLayer();
    const [hit] = castDownAt(layer, centerOf(chunks[0], 1));
    assert.equal(layer.pick(hit).toggle, undefined);
  });

  test('같은 해를 띄워도 어떤 버퍼도 다시 올리지 않는다', async () => {
    const { layer } = await yearLayer();
    const buffers = () => descendants(layer.object3d).filter((o) => o.geometry).flatMap((o) => [...Object.values(o.geometry.attributes), o.geometry.index]).filter(Boolean);
    const before = buffers();
    layer.setFocusYear(1985);
    assert.deepEqual(buffers(), before);
    assert.ok(buffers().every((b) => !b.needsUpdate));
  });
});

describe('createBuildingLayer: 건물 집기', () => {
  test('조각을 가로지르는 광선은 가장 가까운 건물을 집는다', async () => {
    const chunks = twoChunks();
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: 2 });
    await layer.fill(chunks);
    const [, z] = centerOf(chunks[1], 0);
    const fromEast = castRay(layer, [1e5, 5, z], [-1, 0, 0]);
    assert.deepEqual(fromEast.map((h) => h.building), [{ chunk: 1, index: 0 }]);
    assert.equal(layer.pick(fromEast[0]).title, '조각1-건물0');
    const fromWest = castRay(layer, [-1e5, 5, z], [1, 0, 0]);
    assert.deepEqual(fromWest.map((h) => h.building), [{ chunk: 0, index: 0 }]);
  });

  test('면이 다 올라가기 전에는 건물이 집히지 않는다', async () => {
    const chunks = twoChunks();
    const frames = manualFrames();
    const queue = createUploadQueue({ budgetBytes: 1, nextFrame: frames.nextFrame });
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: 2 });
    const filling = layer.fill(chunks, { queue });
    assert.deepEqual(castDownAt(layer, centerOf(chunks[0], 0)), []);
    await frames.runAll();
    await filling;
    assert.equal(castDownAt(layer, centerOf(chunks[0], 0)).length, 1);
  });

  test('naive가 시간 제한에 끊기면 만들지 않은 건물은 집히지 않는다', async () => {
    const chunks = twoChunks();
    const layer = createBuildingLayer({ mesh: 'naive', attributesOf, count: 2, chunkCount: 2, now: () => 61_000 });
    const built = await layer.fill(chunks);
    assert.equal(built.built, 0);
    assert.ok(built.cutoff);
    assert.deepEqual(castDownAt(layer, centerOf(chunks[0], 0)), []);
  });
});

describe('pickableChunks (만든 건물만 집히게)', () => {
  const chunk = (count) => ({ count, box: [0, 0, 0, 1, 1, 1] });

  test('조각 순서대로 만든 수만큼 남기고 나머지 조각은 0동', () => {
    const chunks = [chunk(3), chunk(2), chunk(4)];
    assert.deepEqual(pickableChunks(chunks, 4).map((c) => c.count), [3, 1, 0]);
  });

  test('다 만들었으면 원래 조각 그대로', () => {
    const chunks = [chunk(3), chunk(2)];
    assert.deepEqual(pickableChunks(chunks, 5), chunks);
    assert.equal(pickableChunks(chunks, 5)[0], chunks[0]);
  });
});

describe('선택 표시의 카메라 층', () => {
  test('건물 강조(면과 모서리)만 선택 층에 있고, 건물 면은 기본 층에 있다 (현상이 강조를 쌓지 않게)', async () => {
    const chunks = twoChunks();
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: chunks.length });
    await layer.fill(chunks);
    layer.highlight({ chunk: 0, index: 0 });
    const masks = (selecting) => descendants(layer.object3d).filter((o) => o.material && o.visible && (o.renderOrder === 5) === selecting).map((o) => o.layers.mask);
    assert.deepEqual(masks(true), [1 << SELECTION_LAYER, 1 << SELECTION_LAYER]);
    assert.deepEqual([...new Set(masks(false))], [1]);
  });
});

describe('createBuildingLayer 그림자 (shadow)', () => {
  const shadowFlags = (meshes) => meshes.map((m) => [m.name, m.castShadow, m.receiveShadow]);
  const FACE_MESHES = { chunk: 2, merge: 1, naive: 2 };

  for (const [mesh, faceCount] of Object.entries(FACE_MESHES)) {
    test(`${mesh}: 켜면 건물 면(${faceCount}개)이 그림자를 드리우고 받으며, 끄면 둘 다 끈다`, async () => {
      const chunks = twoChunks();
      const layer = createBuildingLayer({ mesh, attributesOf, count: 2, chunkCount: chunks.length });
      await layer.fill(chunks);
      const drawn = descendants(layer.object3d).filter((o) => o.geometry);
      layer.setShadows(true);
      const lit = drawn.filter((o) => o.castShadow);
      assert.equal(lit.length, faceCount);
      assert.ok(lit.every((o) => o.receiveShadow));
      layer.setShadows(false);
      assert.deepEqual(drawn.filter((o) => o.castShadow || o.receiveShadow), []);
    });
  }

  test('선택 덧칠은 그림자를 드리우지 않는다', async () => {
    const chunks = twoChunks();
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: chunks.length });
    await layer.fill(chunks);
    layer.highlight({ chunk: 0, index: 0 });
    layer.setShadows(true);
    const lit = descendants(layer.object3d).filter((o) => o.castShadow).map((o) => o.name);
    assert.deepEqual(lit.sort(), ['buildings-chunk-0', 'buildings-chunk-1']);
  });

  test('와이어는 그림자를 드리우지도 받지도 않는다 (면이 오기 전, 와이어만 있을 때 켜도)', async () => {
    const chunks = twoChunks();
    const frames = manualFrames();
    const queue = createUploadQueue({ budgetBytes: 1, nextFrame: frames.nextFrame });
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: chunks.length });
    chunks.forEach((c, k) => layer.showWire(k, c));
    layer.setShadows(true);
    const wires = named(layer.object3d, 'buildings-wire-');
    assert.equal(wires.length, 2);
    assert.deepEqual(wires.filter((w) => w.castShadow || w.receiveShadow), []);
    const filling = layer.fill(chunks, { queue });
    await frames.runAll();
    await filling;
    assert.deepEqual(named(layer.object3d, 'buildings-chunk-').map((m) => [m.name, m.castShadow]), [['buildings-chunk-0', true], ['buildings-chunk-1', true]]);
  });

  test('켠 뒤에 만들어지는 단순화(lod) 메시도 그림자를 따른다', async () => {
    const chunks = twoChunks();
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: chunks.length });
    await layer.fill(chunks);
    layer.setShadows(true);
    layer.setLod(500);
    layer.updateLod({ x: 1e6, y: 50, z: 1e6 });
    const simplified = named(layer.object3d, 'buildings-lod-');
    assert.equal(simplified.length, 2);
    assert.deepEqual(shadowFlags(simplified), simplified.map((m) => [m.name, true, true]));
    layer.setShadows(false);
    assert.deepEqual(shadowFlags(named(layer.object3d, 'buildings-lod-')), simplified.map((m) => [m.name, false, false]));
  });

  test('형상을 바꿔 버린 단순화 메시는 더 붙들지 않는다 (그림자를 바꿔도 건드리지 않음)', async () => {
    const chunks = twoChunks();
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: chunks.length });
    await layer.fill(chunks);
    layer.setLod(500);
    layer.updateLod({ x: 1e6, y: 50, z: 1e6 });
    const discarded = named(layer.object3d, 'buildings-lod-');
    layer.setLodShape('roof');
    layer.setShadows(true);
    assert.deepEqual(shadowFlags(discarded), discarded.map((m) => [m.name, false, false]));
  });

  test('켠 뒤에 채운 건물(조각 업로드 중 켬)도 그림자를 따른다', async () => {
    const chunks = twoChunks();
    const layer = createBuildingLayer({ mesh: 'chunk', attributesOf, count: 2, chunkCount: chunks.length });
    layer.setShadows(true);
    await layer.fill(chunks);
    assert.deepEqual(shadowFlags(named(layer.object3d, 'buildings-chunk-')), [['buildings-chunk-0', true, true], ['buildings-chunk-1', true, true]]);
  });
});
