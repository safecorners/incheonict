import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { prepareChunk } from '../src/data/building-chunk.js';
import { encodeBuildings, encodeRoof } from '../src/geo/codec.js';
import { createUploadQueue } from '../src/loader/upload-queue.js';
import { pickableChunks, boxArrays } from '../src/layers/building-mesh.js';
import { ROOF_ATTRIBUTES, ROOF_MODES } from '../src/layers/roof-color.js';

const { createBuildingLayer } = await import('../src/layers/buildings.js');
const { releasedByDispose, Vector3 } = await import('three');

const ORIGIN = { lon: 126.70, lat: 37.40 };
const fan = (contour) => contour.slice(2).map((_, i) => [0, i + 1, i + 2]);
const square = (lon, lat, d = 0.0001) => [[lon, lat], [lon, lat + d], [lon + d, lat + d], [lon + d, lat], [lon, lat]];
const building = (lon, lat, height_m) => ({ id: `b${lon}`, ring: square(lon, lat), height_m, heightSource: 'height', area_m2: 100, pnu: '2820010300101230001' });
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

  test('roof는 원래 조각의 위치·색 버퍼를 함께 쓰고, 형상을 바꿀 때 그 버퍼는 놓지 않는다', async () => {
    const chunks = twoChunks();
    const layer = await lodLayer(chunks);
    layer.setLodShape('roof');
    layer.updateLod(far);
    const faces = named(layer.object3d, 'buildings-chunk-');
    const roofs = named(layer.object3d, 'buildings-lod-');
    assert.equal(roofs.length, 2);
    roofs.forEach((r, k) => {
      assert.equal(r.geometry.getAttribute('position'), faces[k].geometry.getAttribute('position'));
      assert.equal(r.geometry.getAttribute('color'), faces[k].geometry.getAttribute('color'));
    });
    layer.setLodShape('box');
    assert.deepEqual(named(layer.object3d, 'buildings-lod-'), []);
    assert.ok(roofs.every((r) => r.geometry.disposed));
    for (const f of faces) {
      assert.ok(!releasedByDispose.includes(f.geometry.getAttribute('position')));
      assert.ok(!releasedByDispose.includes(f.geometry.getAttribute('color')));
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


describe('createBuildingLayer: 건물 색 (roof-color 변형)', () => {
  const ROOF_NAMES = ROOF_ATTRIBUTES.map((a) => a.name);
  const coloredChunk = () => prepareChunk({ ...encodeBuildings([building(126.7001, 37.4001, 12), building(126.7004, 37.4001, 20)], ORIGIN), roof: encodeRoof([[185, 108, 96], null]) }, fan, { wire: true });
  const mixedChunks = () => [coloredChunk(), chunkOf(building(126.7101, 37.4001, 30))];
  const roofAttributesOf = (mesh) => ROOF_NAMES.map((name) => mesh.geometry.getAttribute(name));
  const isRoofMaterial = (material) => typeof material.onBeforeCompile === 'function';
  const drawState = (layer) => descendants(layer.object3d).filter((o) => o.geometry).map((o) => [o.name, o.material, o.geometry.index, ...Object.values(o.geometry.attributes)]);

  async function filled(mesh, chunks = mixedChunks(), options = {}) {
    const layer = createBuildingLayer({ mesh, attributesOf, count: 3, chunkCount: chunks.length, ...options });
    await layer.fill(chunks);
    return { layer, chunks };
  }

  test('chunk: 색 있는 조각만 건물 색 재질과 지붕 색 속성 셋(버퍼 하나)을 받고, 나머지 조각은 지금 재질 그대로다', async () => {
    const { layer, chunks } = await filled('chunk');
    const [colored, plain] = named(layer.object3d, 'buildings-chunk-');
    const attributes = roofAttributesOf(colored);
    assert.ok(attributes.every(Boolean));
    assert.equal(new Set(attributes.map((a) => a.data)).size, 1);
    assert.equal(attributes[0].data.array, chunks[0].roofVertexRows);
    assert.ok(isRoofMaterial(colored.material));
    assert.deepEqual(roofAttributesOf(plain), [undefined, undefined, undefined]);
    assert.ok(!isRoofMaterial(plain.material));
  });

  test('건물 색 재질은 지금 재질과 같은 값(색, 정점 색, 면 음영)을 쓴다', async () => {
    const { layer } = await filled('chunk');
    const [colored, plain] = named(layer.object3d, 'buildings-chunk-');
    for (const key of ['color', 'vertexColors', 'flatShading']) assert.equal(colored.material[key], plain.material[key], key);
  });

  test('모드를 바꿔도 메시·재질·지오메트리·인덱스·속성이 그대로다 (uniform 값만 바뀐다)', async () => {
    const { layer } = await filled('chunk');
    assert.equal(layer.roofMode(), 'photo');
    const before = drawState(layer);
    const [colored] = named(layer.object3d, 'buildings-chunk-');
    for (const mode of ['white', 'palette', 'photo']) {
      layer.setRoofMode(mode);
      assert.equal(layer.roofMode(), mode);
      assert.deepEqual(drawState(layer), before);
    }
    const shader = { uniforms: {}, vertexShader: '#include <common>\n#include <color_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>' };
    colored.material.onBeforeCompile(shader);
    layer.setRoofMode('palette');
    assert.equal(shader.uniforms.roofColorMode.value, ROOF_MODES.palette);
  });

  test('처음 모드를 넘길 수 있다 (?roof= 값)', async () => {
    const { layer } = await filled('chunk', mixedChunks(), { roofMode: 'white' });
    assert.equal(layer.roofMode(), 'white');
  });

  test('색 없는 데이터(기본 빌드)에서는 건물 색 재질을 쓰는 메시가 없다', async () => {
    const { layer } = await filled('chunk', twoChunks());
    const meshes = descendants(layer.object3d).filter((o) => o.name.startsWith('buildings-chunk-'));
    assert.equal(meshes.length, 2);
    assert.ok(meshes.every((m) => !isRoofMaterial(m.material) && roofAttributesOf(m).every((a) => a === undefined)));
  });

  test('셰이더 미리 컴파일: 채우기가 끝나면 건물 색 재질을 쓰는 메시가 레이어(장면) 안에 있다', async () => {
    const { layer } = await filled('chunk');
    assert.ok(descendants(layer.object3d).some((o) => o.material && isRoofMaterial(o.material)));
  });

  test('merge: 합친 메시가 지붕 색 속성과 건물 색 재질을 받는다', async () => {
    const { layer, chunks } = await filled('merge');
    const [merged] = named(layer.object3d, 'buildings-merged');
    assert.ok(isRoofMaterial(merged.material));
    assert.equal(roofAttributesOf(merged)[0].data.array.length, (chunks[0].positions.length + chunks[1].positions.length) / 3 * 8);
  });

  test('naive: 건물 메시마다 자기 정점의 지붕 색 줄을 받는다', async () => {
    const chunks = mixedChunks();
    const { layer } = await filled('naive', chunks);
    const meshes = descendants(layer.object3d).filter((o) => o.geometry?.getAttribute('color'));
    assert.equal(meshes.length, 3);
    const [first, second, third] = meshes;
    assert.ok(isRoofMaterial(first.material) && isRoofMaterial(second.material));
    assert.ok(!isRoofMaterial(third.material));
    const vertexCount = first.geometry.getAttribute('position').array.length / 3;
    assert.deepEqual([...roofAttributesOf(first)[0].data.array], [...chunks[0].roofVertexRows.subarray(0, vertexCount * 8)]);
    assert.ok(roofAttributesOf(second)[0].data.array.every((b) => b === 0));
  });

  test('lod roof: 원래 조각의 지붕 색 속성을 함께 쓰고, 형상을 바꿀 때 그 속성은 놓지 않는다', async () => {
    const { layer } = await filled('chunk');
    layer.setLod(500);
    layer.setLodShape('roof');
    layer.updateLod({ x: 1e6, y: 1e5, z: 1e6 });
    const [full] = named(layer.object3d, 'buildings-chunk-');
    const [simple] = named(layer.object3d, 'buildings-lod-');
    assert.deepEqual(roofAttributesOf(simple), roofAttributesOf(full));
    assert.ok(isRoofMaterial(simple.material));
    layer.setLodShape('box');
    for (const a of roofAttributesOf(full)) assert.ok(!releasedByDispose.includes(a));
  });

  test('lod box: 상자 정점 8개마다 그 건물의 지붕 색 줄을 받는다', async () => {
    const { layer, chunks } = await filled('chunk');
    layer.setLod(500);
    layer.updateLod({ x: 1e6, y: 1e5, z: 1e6 });
    const [box, plainBox] = named(layer.object3d, 'buildings-lod-');
    assert.ok(isRoofMaterial(box.material));
    assert.deepEqual([...roofAttributesOf(box)[0].data.array], [...boxArrays(chunks[0]).roofVertexRows]);
    assert.ok(!isRoofMaterial(plainBox.material));
    assert.equal(plainBox.geometry.getAttribute('roofPhoto'), undefined);
  });
});
