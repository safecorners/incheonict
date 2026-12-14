import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { bundleModules, jsonScript } from '../scripts/build.mjs';

async function project(files) {
  const dir = await mkdtemp(join(tmpdir(), 'incheon-build-'));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(dir, name, '..'), { recursive: true });
    await writeFile(join(dir, name), text);
  }
  return dir;
}

const run = (code) => import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

describe('bundleModules', () => {
  test('로컬 import를 풀어 한 모듈로 합치고 실행된다', async () => {
    const dir = await project({
      'src/geo/a.js': 'export const ORIGIN = { lon: 1 };\nexport function twice(x) { return x * 2; }\n',
      'src/layers/b.js': "import { twice as t, ORIGIN } from '../geo/a.js';\nexport function b() { return t(ORIGIN.lon) + 1; }\n",
      'src/app.js': "import { b } from './layers/b.js';\nimport { twice } from './geo/a.js';\nexport const result = b() + twice(10);\n",
    });
    const code = await bundleModules(join(dir, 'src/app.js'));
    const mod = await run(code);
    assert.equal(mod.result, 23);
  });

  test('같은 이름의 최상위 선언이 모듈끼리 충돌하지 않는다', async () => {
    const dir = await project({
      'src/a.js': 'const R = 1;\nexport function a() { return R; }\n',
      'src/b.js': 'const R = 2;\nexport function b() { return R; }\n',
      'src/app.js': "import { a } from './a.js';\nimport { b } from './b.js';\nexport const result = a() * 10 + b();\n",
    });
    const mod = await run(await bundleModules(join(dir, 'src/app.js')));
    assert.equal(mod.result, 12);
  });

  test('export async function은 async를 지킨다 (안의 await가 문법 오류가 되지 않게)', async () => {
    const dir = await project({
      'src/a.js': 'export async function later(x) { return await Promise.resolve(x + 1); }\n',
      'src/app.js': "import { later } from './a.js';\nexport const result = await later(41);\n",
    });
    const mod = await run(await bundleModules(join(dir, 'src/app.js')));
    assert.equal(mod.result, 42);
  });

  test('bare import(three 등)는 맨 위로 올리고 중복을 없앤다', async () => {
    const dir = await project({
      'src/a.js': "import * as THREE from 'three';\nexport const a = () => THREE;\n",
      'src/app.js': "import * as THREE from 'three';\nimport { OrbitControls } from 'three/addons/controls/OrbitControls.js';\nimport { a } from './a.js';\na(OrbitControls);\n",
    });
    const code = await bundleModules(join(dir, 'src/app.js'));
    const lines = code.split('\n');
    assert.equal(lines.filter((l) => l === "import * as THREE from 'three';").length, 1);
    assert.ok(lines[0].startsWith('import'));
    assert.ok(lines[1].startsWith('import'));
  });
});

describe('jsonScript', () => {
  test('</script>가 들어 있어도 블록을 닫지 않고 JSON으로 되읽힌다', () => {
    const data = { name: '</script><script>alert(1)</script>', s: '<!--' };
    const html = jsonScript('data-x', data);
    assert.equal((html.match(/<\/script>/g) ?? []).length, 1);
    const inner = html.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    assert.deepEqual(JSON.parse(inner), data);
  });
});

import { prepareData, layerByteLines } from '../scripts/build.mjs';
import { decodeBuildings, decodeRoads, decodeFacilityBlock } from '../src/data/decode.js';
import { variantOutputPath } from '../scripts/build.mjs';

const ring = (lon, lat, d = 0.0002) => [[lon, lat], [lon, lat + d], [lon + d, lat + d], [lon + d, lat], [lon, lat]];
const building = (lon, lat, area_m2) => ({ id: `b${lon}`, ring: ring(lon, lat), height_m: 9, heightSource: 'floors', floors: 3, area_m2, pnu: '2820010300101230001' });
const PROCESSED = () => ({
  window: { aoiBbox: [126.70, 37.40, 126.75, 37.45], bbox: [126.68, 37.38, 126.77, 37.47], buffer_m: 2000, origin: { lon: 126.70, lat: 37.40 } },
  boundary: { meta: {}, geometry: { type: 'Polygon', coordinates: [ring(126.70, 37.40, 0.05)] } },
  water: { meta: {}, features: [] },
  roads: { meta: { count: 2 }, roads: [{ id: 'r1', highway: 'primary', oneway: false, nodes: [1, 2] }, { id: 'r2', highway: 'residential', oneway: true, nodes: [2, 3] }] },
  nodes: { meta: {}, nodes: { 1: [126.71, 37.41], 2: [126.72, 37.42], 3: [126.69, 37.39] } },
  hydrants: { meta: {}, hydrants: [{ id: 'h1', coord: [126.72, 37.42] }, { id: 'h2', coord: [126.685, 37.385] }] },
  schoolzones: { meta: {}, zones: [{ id: 'z1', coord: [126.72, 37.42] }] },
  stations: { meta: {}, stations: [{ id: 's1', coord: [126.72, 37.42] }] },
  buildings: { meta: { count: 3 }, buildings: [building(126.71, 37.41, 120), building(126.72, 37.42, 12), building(126.685, 37.385, 300)] },
});

const buildingIndex = (blocks) => blocks.find(([id]) => id === 'data-buildings-index')[1];
const buildingChunks = (blocks) => blocks.filter(([id]) => /^data-buildings-\d+$/.test(id)).map(([, value]) => value);
const decodedBuildingCount = (blocks) => buildingChunks(blocks).reduce((sum, p) => sum + decodeBuildings(p).count, 0);

describe('prepareData (인라인 데이터 준비)', () => {
  test('건물과 도로·노드를 압축 형식으로 바꾸고 나머지는 그대로 둔다', () => {
    const { blocks, report } = prepareData(PROCESSED());
    const ids = blocks.map(([id]) => id);
    assert.ok(ids.includes('data-buildings-index') && ids.includes('data-roads') && !ids.includes('data-nodes'));
    assert.equal(decodedBuildingCount(blocks), 3);
    assert.equal(buildingIndex(blocks).meta.count, 3);
    const r = blocks.find(([id]) => id === 'data-roads')[1];
    assert.equal(decodeRoads(r).roads.length, 2);
    assert.equal(decodeFacilityBlock(blocks.find(([id]) => id === 'data-hydrants')[1]).hydrants.length, 2);
    assert.deepEqual(report.steps, ['1. 인코딩 압축']);
  });

  test('경계의 제외 도형(정제용 영종구)은 화면에 쓰지 않으므로 data-boundary에 싣지 않는다', () => {
    const d = PROCESSED();
    d.boundary = { ...d.boundary, districts: [{ name: '가구' }], exclude: [{ name: '영종구', geometry: { type: 'Polygon', coordinates: [ring(126.5, 37.4)] } }] };
    const block = prepareData(d).blocks.find(([id]) => id === 'data-boundary')[1];
    assert.equal('exclude' in block, false);
    assert.deepEqual(block.districts, [{ name: '가구' }]);
    assert.deepEqual(block.geometry, d.boundary.geometry);
  });

  test('건물·도로 압축의 투영 원점은 data-window의 origin이다', () => {
    const { blocks } = prepareData(PROCESSED());
    for (const chunk of buildingChunks(blocks)) assert.deepEqual(chunk.origin, [126.70, 37.40]);
    assert.deepEqual(blocks.find(([id]) => id === 'data-roads')[1].origin, [126.70, 37.40]);
    assert.deepEqual(blocks.find(([id]) => id === 'data-window')[1].origin, { lon: 126.70, lat: 37.40 });
  });

  test('window.json에 origin이 없으면 실패한다', () => {
    const d = PROCESSED();
    delete d.window.origin;
    assert.throws(() => prepareData(d), /window\.json에 투영 원점\(origin\)이 없습니다/);
  });

  test('--min-area: 바닥면적 미만 건물을 빼고 뺀 수를 알린다', () => {
    const { blocks, report } = prepareData(PROCESSED(), { minArea_m2: 20 });
    assert.equal(decodedBuildingCount(blocks), 2);
    assert.equal(buildingIndex(blocks).meta.count, 2);
    assert.equal(buildingIndex(blocks).meta.droppedSmall, 1);
    assert.equal(report.steps[1], '2. 20 m² 미만 건물 제외 (1건)');
  });

  test('--buffer: 데이터 창을 남동구 bbox + buffer로 줄이고 창 밖 시설·건물·도로를 뺀다', () => {
    const { blocks, report } = prepareData(PROCESSED(), { buffer_m: 500 });
    const win = blocks.find(([id]) => id === 'data-window')[1];
    assert.equal(win.buffer_m, 500);
    assert.ok(win.bbox[0] > 126.69 && win.bbox[0] < 126.70);
    assert.equal(decodeFacilityBlock(blocks.find(([id]) => id === 'data-hydrants')[1]).hydrants.length, 1);
    assert.equal(decodedBuildingCount(blocks), 2);
    assert.equal(decodeRoads(blocks.find(([id]) => id === 'data-roads')[1]).roads.length, 1);
    assert.match(report.steps.at(-1), /^3\. 데이터 창 축소/);
  });

  test('건물은 조각마다 블록 하나이고, 색인 블록이 조각 순서·칸·건수를 먼저 알린다', () => {
    const { blocks } = prepareData(PROCESSED(), { chunk_m: 1000 });
    const index = buildingIndex(blocks);
    const chunkIds = blocks.map(([id]) => id).filter((id) => /^data-buildings-\d+$/.test(id));
    assert.equal(index.chunk_m, 1000);
    assert.deepEqual(index.chunks.map((c) => c.id), chunkIds);
    assert.deepEqual(chunkIds, ['data-buildings-0', 'data-buildings-1', 'data-buildings-2']);
    assert.deepEqual(index.chunks.map((c) => c.count), buildingChunks(blocks).map((p) => p.count));
    for (const c of index.chunks) assert.ok(Number.isInteger(c.col) && Number.isInteger(c.row));
  });

  test('조각은 첫 화면 초점에서 가까운 것부터 놓는다', () => {
    const d = PROCESSED();
    d.window.focus = { center: [126.685, 37.385] };
    const first = buildingChunks(prepareData(d, { chunk_m: 1000 }).blocks)[0];
    assert.equal(decodeBuildings(first).attributes(0).area_m2, 300);
  });

  test('시설(소화전·구역·소방서)은 점 코덱으로 넣고, 풀면 속성이 그대로다', () => {
    const d = PROCESSED();
    const { blocks } = prepareData(d);
    const hydrants = blocks.find(([id]) => id === 'data-hydrants')[1];
    assert.equal(hydrants.hydrants.codec, 'points');
    const back = decodeFacilityBlock(JSON.parse(JSON.stringify(hydrants)));
    assert.deepEqual(back.hydrants.map(({ coord, ...rest }) => rest), d.hydrants.hydrants.map(({ coord, ...rest }) => rest));
    assert.equal(decodeFacilityBlock(blocks.find(([id]) => id === 'data-stations')[1]).stations[0].id, 's1');
  });

  test('codec-json 변형은 건물·도로·시설을 JSON 그대로 넣는다', () => {
    const d = PROCESSED();
    const { blocks } = prepareData(d, { variant: 'codec-json' });
    const chunks = buildingChunks(blocks);
    assert.ok(chunks.every((c) => c.format === 'json' && Array.isArray(c.buildings)));
    assert.equal(decodedBuildingCount(blocks), 3);
    const roads = blocks.find(([id]) => id === 'data-roads')[1];
    assert.equal(roads.format, 'json');
    const net = decodeRoads(roads);
    assert.ok(net.roads.every((r) => r.nodes.every((id) => Array.isArray(net.nodes[id]))));
    assert.deepEqual(blocks.find(([id]) => id === 'data-hydrants')[1].hydrants, d.hydrants.hydrants);
  });

  test('모르는 변형은 거부한다', () => {
    assert.throws(() => prepareData(PROCESSED(), { variant: 'zip' }), /변형/);
  });

  test('--buffer 기록은 지역 제목을 쓴다', () => {
    const { report } = prepareData(PROCESSED(), { buffer_m: 500, region: { id: 'incheon', title: '인천 내륙' } });
    assert.match(report.steps.at(-1), /^3\. 데이터 창 축소: 인천 내륙 \+ 500 m/);
  });
});

describe('layerByteLines (용량은 상한이 아니라 측정 대상)', () => {
  test('레이어별 바이트와 전체 대비 비율을 큰 순서로 적고, 한도·초과 표시는 없다', () => {
    const lines = layerByteLines({ 'data-b': 1024 * 1024, 'data-a': 3 * 1024 * 1024 });
    assert.match(lines[0], /레이어별 바이트/);
    assert.match(lines[1], /data-a .* 3\.00 MiB .* 75\.0%/);
    assert.match(lines[2], /data-b .* 1\.00 MiB .* 25\.0%/);
    assert.match(lines.at(-1), /합계 .* 4\.00 MiB/);
    assert.doesNotMatch(lines.join('\n'), /한도|초과|여유/);
  });
});

import { markBrokenText } from '../scripts/build.mjs';

describe('markBrokenText (원본에서 깨진 글자)', () => {
  test('U+FFFD 연속은 «(글자 깨짐)» 한 번으로 바꾸고, 바꾼 곳 수를 센다', () => {
    const { text, count } = markBrokenText(JSON.stringify({ a: '나드리헤어��', b: '인천스크�N 정문', c: '정상' }));
    assert.equal(count, 2);
    assert.ok(!text.includes('�'));
    assert.deepEqual(JSON.parse(text), { a: '나드리헤어(글자 깨짐)', b: '인천스크(글자 깨짐)N 정문', c: '정상' });
  });

  test('jsonScript 결과에는 U+FFFD가 남지 않는다', () => {
    const html = jsonScript('data-x', { s: 'a�b' });
    assert.ok(!html.includes('�'));
    assert.match(html, /a\(글자 깨짐\)b/);
  });
});

import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
import { wgs84ToEpsg5186 } from '../src/geo/tm.js';
import { jsonScript as blockScript, VARIANTS } from '../scripts/build.mjs';

const ROOF_VIEW = { center: [126.619, 37.4759], distance_m: 650, tilt_deg: 40, bearing_deg: 225 };
const ROOF_REGION = {
  id: 'incheon',
  title: '인천 내륙',
  experiments: { roofColor: { sheets: ['37611005'], orthoDir: 'maps/raw/manual/ngii-ortho', captureYear: 2025, view: ROOF_VIEW, overlay: { areas: {}, swatchBuildings: [] } } },
};
const ROOF_COLORS = () => ({
  meta: { source: 'ngii-ortho' },
  excluded: { insufficientSamples: [], suspectedMasking: [] },
  colors: [{ id: 'b126.685', rgb: [200, 100, 50], samples: 40 }, { id: 'b126.71', rgb: [10, 20, 30], samples: 50 }],
});
const GROUND_CLASS_BYTES = [0, 1, 2, 3, 255, 1];
const GROUND_COLORS = () => ({
  meta: {
    source: 'ngii-ortho', crs: 'EPSG:5186', cell_m: 2, origin: { e: 164606, n: 544580 }, width: 2, height: 3,
    classes: ['paved', 'green', 'tree', 'bare'], noData: 255, rules: { sample: '칸 평균' }, counts: { cells: 6 }, generatedAt: '2026-12-14T23:18:37+09:00',
  },
  data: deflateSync(Uint8Array.from(GROUND_CLASS_BYTES)).toString('base64'),
});
const WITH_ROOF = () => ({ ...PROCESSED(), roofColors: ROOF_COLORS(), groundColors: GROUND_COLORS() });
const blocksHash = (blocks) => createHash('sha256').update(blocks.map(([id, v]) => blockScript(id, v)).join('\n')).digest('hex');
const BLOCK_HASH_BEFORE_ROOF_COLOR = {
  default: '9ff22978a227f6af4ae78b0418151edb919ae56e37d50f19ab4f64f9315f1437',
  'codec-json': 'd6337a60dc0ec87ebc6db9fa8ff0c8ef9349b5c316fdd74a00777b14545a4461',
};

describe('roof-color 변형 (지붕 색)', () => {
  test('변형 목록에 roof-color가 있고, 결과물은 dist/variants/에 쓴다', () => {
    assert.ok(VARIANTS.includes('roof-color'));
    assert.equal(parseBuildArgs(['--variant', 'roof-color']).variant, 'roof-color');
    assert.match(variantOutputPath({ output: 'incheon-map.html' }, 'roof-color'), /dist\/variants\/incheon-map-roof-color\.html$/);
  });

  test('기본 빌드와 codec-json의 데이터 블록은 이 변형을 더하기 전과 바이트 단위로 같다 (지붕 색·실험 설정이 입력에 있어도)', () => {
    assert.equal(blocksHash(prepareData(WITH_ROOF(), { region: ROOF_REGION }).blocks), BLOCK_HASH_BEFORE_ROOF_COLOR.default);
    assert.equal(blocksHash(prepareData(PROCESSED()).blocks), BLOCK_HASH_BEFORE_ROOF_COLOR.default);
    assert.equal(blocksHash(prepareData(WITH_ROOF(), { region: ROOF_REGION, variant: 'codec-json' }).blocks), BLOCK_HASH_BEFORE_ROOF_COLOR['codec-json']);
  });

  test('기본 빌드와 codec-json의 조각에는 roof가 없다', () => {
    for (const variant of [null, 'codec-json']) {
      for (const chunk of buildingChunks(prepareData(WITH_ROOF(), { region: ROOF_REGION, variant }).blocks)) assert.equal('roof' in chunk, false, variant);
    }
  });

  test('변형의 모든 조각에 roof가 있고, 디코딩한 색이 roof-colors.json과 건물별로 같다 (없는 건물은 «색 없음»)', () => {
    const { blocks } = prepareData(WITH_ROOF(), { region: ROOF_REGION, variant: 'roof-color', chunk_m: 1000 });
    const chunks = buildingChunks(JSON.parse(JSON.stringify(blocks)));
    assert.equal(chunks.length, 3);
    const byArea = { 120: [10, 20, 30, 1], 12: [0, 0, 0, 0], 300: [200, 100, 50, 1] };
    for (const chunk of chunks) {
      assert.ok(chunk.roof);
      const d = decodeBuildings(chunk);
      for (let i = 0; i < d.count; i++) assert.deepEqual([...d.roof.subarray(4 * i, 4 * i + 4)], byArea[d.attributes(i).area_m2]);
    }
  });

  test('변형도 roof 말고는 기본 빌드와 같은 조각을 만든다', () => {
    const base = buildingChunks(prepareData(WITH_ROOF(), { region: ROOF_REGION }).blocks);
    const variant = buildingChunks(prepareData(WITH_ROOF(), { region: ROOF_REGION, variant: 'roof-color' }).blocks);
    assert.deepEqual(variant.map(({ roof, ...rest }) => rest), base);
  });

  test('변형의 data-window에는 처음 시점과 바닥 색 블록 이름만 실험 설정으로 들어가고, 겹쳐 보기·원본 폴더는 들어가지 않는다', () => {
    const win = prepareData(WITH_ROOF(), { region: ROOF_REGION, variant: 'roof-color' }).blocks.find(([id]) => id === 'data-window')[1];
    assert.deepEqual(win.experiments, { roofColor: { view: ROOF_VIEW }, groundColor: { block: 'data-ground-colors' } });
    const base = prepareData(WITH_ROOF(), { region: ROOF_REGION }).blocks.find(([id]) => id === 'data-window')[1];
    assert.equal('experiments' in base, false);
    const { experiments, ...rest } = win;
    assert.deepEqual(rest, base);
  });

  test('인천 설정의 처음 시점은 차이나타운(EPSG:5186 E 166,300 / N 541,900 근처)을 남서쪽에서 45~55° 내려다보는 가까운 시점이다', () => {
    const { view } = JSON.parse(readFileSync(new URL('../regions/incheon.json', import.meta.url), 'utf8')).experiments.roofColor;
    assert.deepEqual(Object.keys(view), ['center', 'distance_m', 'tilt_deg', 'bearing_deg']);
    const [e, n] = wgs84ToEpsg5186(view.center);
    assert.ok(Math.abs(e - 166300) <= 50 && Math.abs(n - 541900) <= 50, `${e}, ${n}`);
    assert.ok(view.distance_m >= 500 && view.distance_m <= 900);
    assert.ok(90 - view.tilt_deg >= 45 && 90 - view.tilt_deg <= 55);
    assert.ok(view.bearing_deg > 180 && view.bearing_deg < 270);
  });

  test('지붕 색 데이터가 없으면 변형 빌드는 정제 명령과 함께 멈춘다', () => {
    assert.throws(() => prepareData(PROCESSED(), { region: ROOF_REGION, variant: 'roof-color' }), /roof-colors\.json.*process\.mjs/);
  });

  test('지역 설정에 처음 시점이 없으면 변형 빌드는 멈춘다', () => {
    const region = { ...ROOF_REGION, experiments: { roofColor: { ...ROOF_REGION.experiments.roofColor, view: undefined } } };
    assert.throws(() => prepareData(WITH_ROOF(), { region, variant: 'roof-color' }), /experiments\.roofColor\.view/);
  });

  test('기본 빌드와 codec-json에는 바닥 색 블록이 없다 (입력에 있어도)', () => {
    for (const variant of [null, 'codec-json']) {
      const ids = prepareData(WITH_ROOF(), { region: ROOF_REGION, variant }).blocks.map(([id]) => id);
      assert.equal(ids.includes('data-ground-colors'), false, variant);
    }
  });

  test('변형은 바닥 색 블록을 건물 조각 뒤 맨 끝에 싣고, 분류 바이트(zlib + base64)는 정제 파일 그대로다', () => {
    const { blocks } = prepareData(WITH_ROOF(), { region: ROOF_REGION, variant: 'roof-color' });
    const [id, block] = blocks.at(-1);
    assert.equal(id, 'data-ground-colors');
    assert.equal(block.data, GROUND_COLORS().data);
    assert.deepEqual([...inflateSync(Buffer.from(block.data, 'base64'))], GROUND_CLASS_BYTES);
  });

  test('바닥 색 블록의 meta는 화면에 필요한 것(좌표계·칸·원점·크기·분류 이름·자료 없음)만 남긴다', () => {
    const block = prepareData(WITH_ROOF(), { region: ROOF_REGION, variant: 'roof-color' }).blocks.at(-1)[1];
    assert.deepEqual(block.meta, {
      crs: 'EPSG:5186', cell_m: 2, origin: { e: 164606, n: 544580 }, width: 2, height: 3, classes: ['paved', 'green', 'tree', 'bare'], noData: 255,
    });
  });

  test('바닥 색 데이터가 없으면 변형 빌드는 정제 명령과 함께 멈춘다', () => {
    const d = WITH_ROOF();
    delete d.groundColors;
    assert.throws(() => prepareData(d, { region: ROOF_REGION, variant: 'roof-color' }), /ground-colors\.json.*process\.mjs.*groundcolors/);
  });

  test('바닥 색 격자가 EPSG:5186이 아니면 변형 빌드는 멈춘다', () => {
    const d = WITH_ROOF();
    d.groundColors.meta.crs = 'EPSG:4326';
    assert.throws(() => prepareData(d, { region: ROOF_REGION, variant: 'roof-color' }), /EPSG:5186/);
  });

  test('변형 빌드 단계 보고에 바닥 색 격자 크기가 나온다', () => {
    const { report } = prepareData(WITH_ROOF(), { region: ROOF_REGION, variant: 'roof-color' });
    assert.match(report.steps.join(' '), /바닥 색 2 × 3칸 \(2 m\)/);
  });

  test('건물 데이터에 없는 id의 색은 조용히 넘어가지 않고 센다', () => {
    const d = WITH_ROOF();
    d.roofColors.colors.push({ id: 'nope', rgb: [1, 2, 3], samples: 9 });
    const { report } = prepareData(d, { region: ROOF_REGION, variant: 'roof-color' });
    assert.match(report.steps.join(' '), /지붕 색 2동 \(건물 3동 중\), 건물 데이터에 없는 id 1건/);
  });
});

import { parseBuildArgs } from '../scripts/build.mjs';

describe('parseBuildArgs', () => {
  test('--region과 축소 옵션을 함께 받는다', () => {
    assert.deepEqual(parseBuildArgs(['--region', 'incheon', '--min-area', '20']), { region: 'incheon', minArea_m2: 20 });
  });

  test('--variant codec-json을 받고, 변형 HTML은 dist/variants/에 쓴다', () => {
    assert.equal(parseBuildArgs(['--variant', 'codec-json']).variant, 'codec-json');
    assert.match(variantOutputPath({ output: 'incheon-map.html' }, 'codec-json'), /dist\/variants\/incheon-map-codec-json\.html$/);
  });

  test('--chunk로 건물 조각 크기(m)를 받는다', () => {
    assert.equal(parseBuildArgs(['--chunk', '500']).chunk_m, 500);
  });

  test('--region이 없으면 기본 지역', () => {
    assert.equal(parseBuildArgs([]).region, 'incheon');
  });

  test('모르는 옵션은 거부한다', () => {
    assert.throws(() => parseBuildArgs(['--foo']), /알 수 없는 옵션: --foo/);
  });
});

import vm from 'node:vm';
import { assembleHtml, bootScript } from '../scripts/build.mjs';
import { verifyHtml, DATA_BLOCK_ORDER, blockKind } from '../scripts/verify.mjs';

describe('스트리밍 HTML 조립', () => {
  const TEMPLATE = '<!DOCTYPE html><html><head><title>t</title>\n<!-- @BOOT -->\n</head><body><div id="map"></div>\n<!-- @APP -->\n<!-- @DATA -->\n</body></html>';
  const blocks = [['data-window', { a: 1 }], ['data-credits', { c: '출처' }], ['data-roads', { r: [1, 2] }]];
  const rendered = blocks.map(([id, value]) => [id, jsonScript(id, value)]);
  const html = () => assembleHtml(TEMPLATE, { boot: 'window.__x = 1;', app: "import * as THREE from 'three';", blocks: rendered });

  test('테마 CSS는 부트스트랩 앞, 첫 그림 전에 들어간다', () => {
    const h = assembleHtml(TEMPLATE, { boot: 'window.__x = 1;', app: '', blocks: rendered, themeCss: ':root{--ink:#111111}' });
    assert.ok(h.indexOf('<style id="theme">:root{--ink:#111111}</style>') >= 0);
    assert.ok(h.indexOf('<style id="theme">') < h.indexOf('<script>window.__x = 1;'));
  });

  test('테마 CSS가 스타일 요소를 닫을 수 있으면 실패한다', () => {
    assert.throws(() => assembleHtml(TEMPLATE, { boot: '', app: '', blocks: rendered, themeCss: ':root{}</style><script>' }), /테마 CSS/);
  });

  test('prepareData는 블록을 가벼운 순서(DATA_BLOCK_ORDER)로 준다', () => {
    const manifest = JSON.parse(readFileSync(new URL('../maps/manifest.json', import.meta.url), 'utf8'));
    const d = { ...PROCESSED(), manifest };
    const kinds = prepareData(d, { region: { id: 'incheon' } }).blocks.map(([id]) => blockKind(id));
    assert.deepEqual([...new Set(kinds)], DATA_BLOCK_ORDER.filter((id) => id !== 'data-ground-colors'));
  });

  test('roof-color 변형의 블록도 DATA_BLOCK_ORDER를 따르고, 바닥 색 블록은 맨 끝이다', () => {
    const manifest = JSON.parse(readFileSync(new URL('../maps/manifest.json', import.meta.url), 'utf8'));
    const d = { ...WITH_ROOF(), manifest };
    const kinds = prepareData(d, { region: { ...ROOF_REGION, id: 'incheon' }, variant: 'roof-color' }).blocks.map(([id]) => blockKind(id));
    assert.deepEqual([...new Set(kinds)], DATA_BLOCK_ORDER);
    assert.equal(DATA_BLOCK_ORDER.at(-1), 'data-ground-colors');
  });

  test('바닥 색 블록이 건물 조각 뒤에 오면 verify를 통과한다', () => {
    const order = ['data-window', 'data-buildings-index', 'data-buildings-0', 'data-ground-colors'];
    const h = assembleHtml(TEMPLATE, { boot: '', app: '', blocks: order.map((id) => [id, jsonScript(id, {})]) });
    assert.deepEqual(verifyHtml(h, { env: {} }).problems, []);
  });

  test('건물 조각 블록은 색인 블록 뒤에 오면 verify를 통과하고, 앞에 오면 순서 오류다', () => {
    const withChunks = (order) => assembleHtml(TEMPLATE, { boot: '', app: '', blocks: order.map((id) => [id, jsonScript(id, {})]) });
    assert.deepEqual(verifyHtml(withChunks(['data-window', 'data-buildings-index', 'data-buildings-0', 'data-buildings-1']), { env: {} }).problems, []);
    assert.match(verifyHtml(withChunks(['data-window', 'data-buildings-0', 'data-buildings-index']), { env: {} }).problems.join('\n'), /순서/);
  });

  test('조각 번호가 숫자가 아닌 건물 블록은 모르는 블록이다', () => {
    const h = assembleHtml(TEMPLATE, { boot: '', app: '', blocks: [['data-buildings-x', jsonScript('data-buildings-x', {})]] });
    assert.match(verifyHtml(h, { env: {} }).problems.join('\n'), /알 수 없는 데이터 블록: data-buildings-x/);
  });

  test('블록마다 바로 뒤에 도착 신호가 붙고 verify를 통과한다', () => {
    assert.deepEqual(verifyHtml(html(), { env: {} }).problems, []);
  });

  test('부트스트랩은 <head> 안의 classic 스크립트다', () => {
    const head = html().split('</head>')[0];
    assert.match(head, /<script>window\.__x = 1;<\/script>/);
  });

  test('앱 소스는 실행되지 않는 블록으로 데이터보다 먼저 오고, 바로 뒤에서 부트스트랩이 띄운다', () => {
    const h = html();
    const app = h.indexOf('<script type="text/plain" id="app-src">');
    assert.ok(app > 0 && app < h.indexOf('id="data-window"'));
    assert.ok(h.includes("import * as THREE from 'three';</script>\n<script>__boot.start()</script>"));
  });

  test('워커 소스는 실행되지 않는 블록(#worker-src)으로 앱 소스보다 먼저 온다', () => {
    const h = assembleHtml(TEMPLATE, { boot: '', app: 'app();', worker: 'self.onmessage = null;', blocks: rendered });
    const worker = h.indexOf('<script type="text/plain" id="worker-src">\nself.onmessage = null;</script>');
    assert.ok(worker > 0 && worker < h.indexOf('id="app-src"'));
    assert.deepEqual(verifyHtml(h, { env: {} }).problems, []);
  });

  test('소스에 </script가 있으면 블록이 일찍 닫히므로 실패한다', () => {
    assert.throws(() => assembleHtml(TEMPLATE, { boot: '', app: "const s = '</script>';", blocks: rendered }), /app-src.*<\/script/);
    assert.throws(() => assembleHtml(TEMPLATE, { boot: '', app: '', worker: '</SCRIPT >', blocks: rendered }), /worker-src/);
  });

  test('빌드 정보(소스 커밋·지역)를 <meta name="build">로 새긴다', () => {
    const h = assembleHtml(TEMPLATE, { boot: '', app: '', blocks: rendered, build: { commit: 'abc"1', dirty: true, region: 'incheon' } });
    const m = /<meta name="build" content="([^"]*)">/.exec(h);
    assert.ok(m && h.indexOf(m[0]) < h.indexOf('</head>'));
    const decoded = m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    assert.deepEqual(JSON.parse(decoded), { commit: 'abc"1', dirty: true, region: 'incheon' });
  });

  test('자리표시자가 없으면 실패한다', () => {
    assert.throws(() => assembleHtml('<html></html>', { boot: '', app: '', blocks: rendered }), /@BOOT/);
  });
});

describe('bootScript (classic 부트스트랩)', () => {
  function runBoot(expect) {
    const marks = [];
    const progressEl = { textContent: '' };
    const barEl = { style: { width: '' } };
    const ctx = {
      performance: { mark: (n) => marks.push(n) },
      document: { getElementById: (id) => ({ progress: progressEl, 'progress-bar': barEl })[id] ?? null, addEventListener: () => {} },
    };
    ctx.window = ctx;
    vm.runInNewContext(bootScript(expect), ctx);
    return { ctx, marks, progressEl, barEl };
  }

  test('feed.js의 export를 모두 벗겨 classic 스크립트로 넣는다', () => {
    const boot = bootScript({});
    assert.doesNotMatch(boot, /^export\s/m);
    assert.match(boot, /function loadingProgress/);
  });

  test('로딩 줄 글과 막대 너비를 받은·처리한 바이트로 채운다', () => {
    const { ctx, progressEl, barEl } = runBoot({ 'data-window': 10, 'data-roads': 30 });
    ctx.__feed.push('data-window');
    assert.equal(progressEl.textContent, '데이터 받는 중 12%');
    assert.equal(barEl.style.width, '12%');
    ctx.__feed.push('data-roads');
    ctx.__feed.processed('data-window');
    ctx.__feed.processed('data-roads');
    assert.equal(progressEl.textContent, '그리는 중 100%');
    assert.equal(barEl.style.width, '100%');
  });

  test('export 없는 classic 스크립트로 실행되어 __feed와 __boot를 만든다', async () => {
    const { ctx, marks } = runBoot({ 'data-window': 10, 'data-roads': 30 });
    assert.equal(typeof ctx.__boot.start, 'function');
    ctx.__feed.push('data-window');
    assert.deepEqual(marks, ['block:data-window']);
  });

  test('긴 작업(Long Tasks)을 관측할 수 있으면 __boot.longTasks에 모은다', () => {
    const observed = [];
    const ctx = {
      performance: { mark: () => {} },
      document: { getElementById: () => null, addEventListener: () => {} },
      PerformanceObserver: class {
        constructor(cb) { this.cb = cb; }
        observe(opts) { observed.push(opts); this.cb({ getEntries: () => [{ startTime: 5, duration: 70 }] }); }
      },
    };
    ctx.window = ctx;
    vm.runInNewContext(bootScript({ 'data-window': 1 }), ctx);
    const plain = (v) => JSON.parse(JSON.stringify(v));
    assert.deepEqual(plain(observed), [{ type: 'longtask', buffered: true }]);
    assert.deepEqual(plain(ctx.__boot.longTasks), [{ startTime: 5, duration: 70 }]);
  });

  test('관측할 수 없으면 longTasks는 null', () => {
    const { ctx } = runBoot({ 'data-window': 1 });
    assert.equal(ctx.__boot.longTasks, null);
  });

  function runBootFull(expect) {
    const progressEl = { textContent: '' };
    const docListeners = {};
    const errors = [];
    const ctx = {
      performance: { mark: () => {} },
      document: {
        getElementById: (id) => (id === 'progress' ? progressEl : id === 'app-src' ? { textContent: 'export {}' } : null),
        addEventListener: (type, fn) => { docListeners[type] = fn; },
      },
      URL: { createObjectURL: () => 'blob:app' },
      Blob: class {},
      console: { error: (e) => errors.push(e) },
    };
    ctx.window = ctx;
    vm.runInNewContext(bootScript(expect), ctx);
    return { ctx, progressEl, docListeners, errors };
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));

  test('앱 모듈을 못 받으면 «불러오기 실패»가 남고, 뒤에 오는 도착 신호가 덮어쓰지 않는다', async () => {
    const { ctx, progressEl, errors } = runBootFull({ 'data-window': 10, 'data-roads': 30 });
    ctx.__boot.start();
    await settle();
    assert.equal(progressEl.textContent, '불러오기 실패');
    assert.equal(errors.length, 1);
    ctx.__feed.push('data-window');
    ctx.__feed.push('data-roads');
    assert.equal(progressEl.textContent, '불러오기 실패');
  });

  test('문서가 끝났는데 안 온 블록이 있으면 실패를 보이고, 그 블록을 기다리던 앱을 거부한다', async () => {
    const { ctx, progressEl, docListeners } = runBootFull({ 'data-window': 10, 'data-roads': 30 });
    ctx.__feed.push('data-window');
    const waiting = ctx.__feed.wait('data-roads');
    docListeners.DOMContentLoaded();
    await assert.rejects(waiting, /data-roads/);
    assert.match(progressEl.textContent, /불러오기 실패/);
  });

  test('문서가 끝났을 때 블록이 모두 왔으면 아무것도 바꾸지 않는다', () => {
    const { ctx, progressEl, docListeners } = runBootFull({ 'data-window': 10 });
    ctx.__feed.push('data-window');
    docListeners.DOMContentLoaded();
    assert.equal(progressEl.textContent, '그리는 중 50%');
  });
});

describe('페이지 제목 (템플릿에 고정, 지역 설정에서 오지 않는다)', () => {
  const template = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');

  test('브라우저 탭 제목은 «INCHEON 3D 지도»이고 남동구가 남지 않는다', () => {
    assert.match(template, /<title>INCHEON 3D 지도<\/title>/);
    assert.doesNotMatch(template, /남동구/);
  });

  test('빌드가 템플릿 제목을 바꾸지 않는다 (지역 제목 치환 함수가 없다)', async () => {
    const build = await import('../scripts/build.mjs');
    assert.equal('withRegionTitle' in build, false);
  });
});
