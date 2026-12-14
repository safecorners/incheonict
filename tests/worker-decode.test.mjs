import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

import { bundleModules } from '../scripts/build.mjs';
import { createChunkPreparer, prepareAllChunks } from '../src/techniques/worker.js';
import { prepareChunk, triangulatorFrom } from '../src/data/building-chunk.js';
import { encodeBuildings, encodeRoof } from '../src/geo/codec.js';

const WORKER_ENTRY = fileURLToPath(new URL('../src/workers/prepare-worker.js', import.meta.url));
const ORIGIN = { lon: 126.70, lat: 37.40 };
const square = (lon, lat, d = 0.0001) => [[lon, lat], [lon, lat + d], [lon + d, lat + d], [lon + d, lat], [lon, lat]];
const building = (lon, lat, height_m) => ({ id: `b${lon}`, ring: square(lon, lat), height_m, heightSource: 'height', area_m2: 100, pnu: '2820010300101230001' });
const chunkText = (...buildings) => JSON.stringify(encodeBuildings(buildings, ORIGIN));

const FAKE_THREE = `export class Vector2 { constructor(x, y) { this.x = x; this.y = y; } }
export const ShapeUtils = { triangulateShape: (contour) => contour.slice(2).map((_, i) => [0, i + 1, i + 2]) };
`;

function runClassicWorker(source, self, performance) {
  const wrapped = new vm.Script(`(function (self, performance) {\n${source}\n})`, { importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
  wrapped.runInThisContext()(self, performance);
}

const vmSpawn = (source) => vmSpawnWithClock(source, globalThis.performance);

function vmSpawnWithClock(source, performance) {
  const worker = {
    onmessage: null,
    onerror: null,
    terminated: false,
    postMessage(data) { setTimeout(() => self.onmessage?.({ data })); },
    terminate() { this.terminated = true; },
  };
  const self = {
    postMessage(data, transfer = []) {
      const delivered = structuredClone(data, { transfer });
      setTimeout(() => worker.onmessage?.({ data: delivered }));
    },
  };
  runClassicWorker(source, self, performance);
  return worker;
}

describe('워커 소스 (classic Blob 워커로 뜬다)', () => {
  let source;
  before(async () => { source = await bundleModules(WORKER_ENTRY); });

  test('정적 import·export·최상위 await가 없어 classic 스크립트로 컴파일된다', () => {
    assert.doesNotThrow(() => new vm.Script(source));
  });
});

describe('createChunkPreparer (워커에 조각 준비 맡기기)', () => {
  let dir;
  let threeCoreUrl;
  let source;
  let fakeThree;

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'chunk-worker-'));
    const path = join(dir, 'three.core.js');
    await writeFile(path, FAKE_THREE);
    threeCoreUrl = pathToFileURL(path).href;
    fakeThree = await import(threeCoreUrl);
    source = await bundleModules(WORKER_ENTRY);
  });
  after(async () => { await rm(dir, { recursive: true, force: true }); });

  test('워커 결과가 메인 스레드 prepareChunk와 같다', async () => {
    const text = chunkText(building(126.7001, 37.4001, 12), building(126.7010, 37.4003, 30.5));
    const preparer = createChunkPreparer({ source, threeCoreUrl, spawn: vmSpawn });
    const fromWorker = await preparer.prepare('data-buildings-0', text);
    const onMain = prepareChunk(JSON.parse(text), triangulatorFrom(fakeThree));
    for (const key of ['positions', 'colors', 'indices', 'triStart', 'bounds', 'heights']) {
      assert.equal(fromWorker[key].constructor, onMain[key].constructor, key);
      assert.deepEqual([...fromWorker[key]], [...onMain[key]], key);
    }
    assert.deepEqual(fromWorker.box, onMain.box);
    assert.equal(fromWorker.count, 2);
    preparer.close();
  });

  test('roof가 붙은 조각(roof-color 변형)도 워커에서 준비되고, 형상은 roof 없는 조각과 같다', async () => {
    const buildings = [building(126.7001, 37.4001, 12), building(126.7010, 37.4003, 30.5)];
    const plain = JSON.parse(chunkText(...buildings));
    const withRoof = JSON.stringify({ ...plain, roof: encodeRoof([[10, 20, 30], null]) });
    const preparer = createChunkPreparer({ source, threeCoreUrl, spawn: vmSpawn });
    const fromWorker = await preparer.prepare('data-buildings-0', withRoof);
    const onMain = prepareChunk(plain, triangulatorFrom(fakeThree));
    for (const key of ['positions', 'colors', 'indices', 'triStart', 'bounds', 'heights']) assert.deepEqual([...fromWorker[key]], [...onMain[key]], key);
    preparer.close();
  });

  test('roof가 붙은 조각의 지붕 색 배열(건물 줄, 정점 줄)도 워커 결과 = 메인 스레드 결과다', async () => {
    const buildings = [building(126.7001, 37.4001, 12), building(126.7010, 37.4003, 30.5)];
    const text = JSON.stringify({ ...JSON.parse(chunkText(...buildings)), roof: encodeRoof([[185, 108, 96], null]) });
    const preparer = createChunkPreparer({ source, threeCoreUrl, spawn: vmSpawn });
    const fromWorker = await preparer.prepare('data-buildings-0', text);
    const onMain = prepareChunk(JSON.parse(text), triangulatorFrom(fakeThree));
    assert.deepEqual(Object.keys(fromWorker).filter((k) => k !== 'timing'), Object.keys(onMain));
    for (const key of ['positions', 'colors', 'indices', 'triStart', 'bounds', 'heights', 'roofRows', 'roofVertexRows']) {
      assert.equal(fromWorker[key].constructor, onMain[key].constructor, key);
      assert.deepEqual([...fromWorker[key]], [...onMain[key]], key);
    }
    assert.equal(fromWorker.roofRows[3], 255);
    preparer.close();
  });

  test('wire를 켜고 띄우면 워커 결과에도 와이어 인덱스가 온다', async () => {
    const text = chunkText(building(126.7001, 37.4001, 12));
    const preparer = createChunkPreparer({ source, threeCoreUrl, wire: true, spawn: vmSpawn });
    const fromWorker = await preparer.prepare('data-buildings-0', text);
    assert.deepEqual([...fromWorker.wire], [...prepareChunk(JSON.parse(text), triangulatorFrom(fakeThree), { wire: true }).wire]);
    preparer.close();
  });

  test('여러 조각을 연달아 보내도 각자 제 결과를 받는다', async () => {
    const preparer = createChunkPreparer({ source, threeCoreUrl, spawn: vmSpawn });
    const [a, b] = await Promise.all([
      preparer.prepare('data-buildings-0', chunkText(building(126.7001, 37.4001, 12))),
      preparer.prepare('data-buildings-1', chunkText(building(126.7001, 37.4001, 7), building(126.7010, 37.4003, 9))),
    ]);
    assert.deepEqual([a.count, b.count], [1, 2]);
    assert.deepEqual([...b.heights], [7, 9]);
    preparer.close();
  });

  test('워커가 자기 시계로 잰 파싱·준비 시간이 조각에 붙어 온다', async () => {
    let t = 0;
    const tickingClock = { now: () => (t += 4) };
    const preparer = createChunkPreparer({ source, threeCoreUrl, spawn: (s) => vmSpawnWithClock(s, tickingClock) });
    const chunk = await preparer.prepare('data-buildings-0', chunkText(building(126.7001, 37.4001, 12)));
    assert.deepEqual(chunk.timing, { parse_ms: 4, prepare_ms: 4 });
    preparer.close();
  });

  test('깨진 조각은 그 조각만 실패하고 이유를 알린다', async () => {
    const preparer = createChunkPreparer({ source, threeCoreUrl, spawn: vmSpawn });
    const broken = preparer.prepare('data-buildings-0', '{');
    const fine = preparer.prepare('data-buildings-1', chunkText(building(126.7001, 37.4001, 12)));
    await assert.rejects(broken, /data-buildings-0/);
    assert.equal((await fine).count, 1);
    preparer.close();
  });

  test('three를 받지 못하면 준비 요청이 실패한다 (메인 스레드로 돌릴 수 있게)', async () => {
    const preparer = createChunkPreparer({ source, threeCoreUrl: pathToFileURL(join(dir, 'missing.js')).href, spawn: vmSpawn });
    await assert.rejects(preparer.prepare('data-buildings-0', chunkText(building(126.7001, 37.4001, 12))), /data-buildings-0/);
    preparer.close();
  });

  test('워커가 죽으면 기다리던 요청이 모두 실패하고, 그 뒤 요청도 바로 실패한다', async () => {
    let spawned;
    const silentSpawn = () => (spawned = { postMessage() {}, terminate() {} });
    const preparer = createChunkPreparer({ source, threeCoreUrl, spawn: silentSpawn });
    const pending = preparer.prepare('data-buildings-0', '{}');
    spawned.onerror({ message: '스크립트 오류' });
    await assert.rejects(pending, /스크립트 오류/);
    await assert.rejects(preparer.prepare('data-buildings-1', '{}'), /스크립트 오류/);
  });

  test('close는 워커를 끝낸다', () => {
    let spawned;
    const preparer = createChunkPreparer({ source, threeCoreUrl, spawn: (s) => (spawned = vmSpawn(s)) });
    preparer.close();
    assert.equal(spawned.terminated, true);
  });
});

describe('prepareAllChunks (도착한 조각부터 준비)', () => {
  const ids = ['data-buildings-0', 'data-buildings-1', 'data-buildings-2'];
  const readText = async (id) => `text:${id}`;
  const prepareOnMain = (text) => ({ on: 'main', text });

  test('워커가 없으면 모두 메인 스레드에서, 조각 순서대로', async () => {
    const { chunks, preparedIn } = await prepareAllChunks(ids, { readText, preparer: null, prepareOnMain });
    assert.deepEqual(chunks.map((c) => c.text), ids.map((id) => `text:${id}`));
    assert.deepEqual(preparedIn, { worker: 0, main: 3 });
  });

  test('조각에 붙은 파싱·준비 시간을 합해 돌려준다 (시간이 없는 조각은 0으로)', async () => {
    const timed = (text) => ({ text, timing: { parse_ms: 2, prepare_ms: 5 } });
    const preparer = { prepare: async (id, text) => (id === 'data-buildings-2' ? { text } : timed(text)) };
    const { timing } = await prepareAllChunks(ids, { readText, preparer, prepareOnMain });
    assert.deepEqual(timing, { parse_ms: 4, prepare_ms: 10 });
  });

  test('워커가 실패한 조각만 메인 스레드로 돌리고 그 이유를 한 번씩 알린다', async () => {
    const preparer = { prepare: async (id, text) => { if (id === 'data-buildings-1') throw new Error('실패'); return { on: 'worker', text }; } };
    const reasons = [];
    const { chunks, preparedIn } = await prepareAllChunks(ids, { readText, preparer, prepareOnMain, onFallback: (e) => reasons.push(e.message) });
    assert.deepEqual(chunks.map((c) => c.on), ['worker', 'main', 'worker']);
    assert.deepEqual(chunks.map((c) => c.text), ids.map((id) => `text:${id}`));
    assert.deepEqual(preparedIn, { worker: 2, main: 1 });
    assert.deepEqual(reasons, ['실패']);
  });

  test('준비가 끝난 조각마다 onPrepared(순번, 조각)를 부른다 (단계 3 와이어를 바로 올리게)', async () => {
    const seen = [];
    const preparer = { prepare: async (id, text) => ({ on: 'worker', text }) };
    await prepareAllChunks(ids, { readText, preparer, prepareOnMain, onPrepared: (k, chunk) => seen.push([k, chunk.text]) });
    assert.deepEqual(seen.sort(), ids.map((id, k) => [k, `text:${id}`]));
    const onMain = [];
    await prepareAllChunks(ids, { readText, preparer: null, prepareOnMain, onPrepared: (k) => onMain.push(k) });
    assert.deepEqual(onMain, [0, 1, 2]);
  });

  test('조각이 도착하는 대로 워커에 넘긴다 (다음 조각을 기다리지 않는다)', async () => {
    const sent = [];
    let release;
    const lastArrives = new Promise((resolve) => { release = resolve; });
    const slowRead = async (id) => { if (id === 'data-buildings-2') await lastArrives; return id; };
    const preparer = { prepare: async (id) => { sent.push(id); return { id }; } };
    const done = prepareAllChunks(ids, { readText: slowRead, preparer, prepareOnMain });
    await new Promise((resolve) => setTimeout(resolve));
    assert.deepEqual(sent, ['data-buildings-0', 'data-buildings-1']);
    release();
    assert.equal((await done).chunks.length, 3);
  });
});
