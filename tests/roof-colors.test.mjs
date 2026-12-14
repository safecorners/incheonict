import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  SECURITY_MASK_SCORE_THRESHOLD, PALETTE_SIZE, PALETTE_SEED, ORTHO_MISSING_MESSAGE, EXCLUSION_LABELS,
  orthoTiffName, toEpsg5186Rings, selectTargets, judgeRoof, scoreSummary, paletteSeed, processRoofColors,
} from '../scripts/process/roof-colors.mjs';
import { ORTHO_PIXEL_SIZE_M, SHEET_MARGIN_WEST_M, SHEET_MARGIN_NORTH_M, sheetImageOrigin } from '../scripts/lib/ngii-sheet.mjs';
import { MIN_ROOF_SAMPLES } from '../scripts/lib/roof-sample.mjs';
import { kMeansColors, srgbToOklab } from '../src/color/oklab.js';
import { epsg5186ToWgs84, wgs84ToEpsg5186 } from '../src/geo/tm.js';
import { paintRgbImage, writeRgbTiff } from './fixtures/rgb-tiff.mjs';
import { loadRegion } from '../scripts/lib/region.mjs';

function rect(e0, n0, width, height) {
  return [[e0, n0], [e0 + width, n0], [e0 + width, n0 + height], [e0, n0 + height], [e0, n0]];
}

const SHEET_A = { sheet: 'A', origin: { e: 1000, n: 2000 }, width: 400, height: 400, sheetBounds: { minE: 1010, maxE: 1090, minN: 1910, maxN: 1990 } };
const SHEET_B = { sheet: 'B', origin: { e: 1000, n: 1920 }, width: 400, height: 400, sheetBounds: { minE: 1010, maxE: 1090, minN: 1830, maxN: 1910 } };
const SHEETS = [SHEET_A, SHEET_B];

describe('상수', () => {
  test('보안 처리 문턱값은 0보다 크고 10보다 작은 이름 붙은 상수다', () => {
    assert.ok(Number.isFinite(SECURITY_MASK_SCORE_THRESHOLD));
    assert.ok(SECURITY_MASK_SCORE_THRESHOLD > 0 && SECURITY_MASK_SCORE_THRESHOLD < 10);
  });

  test('팔레트는 8색, 시드는 정수다', () => {
    assert.equal(PALETTE_SIZE, 8);
    assert.ok(Number.isInteger(PALETTE_SEED));
  });

  test('원본이 없을 때 문구와 뺀 사유 이름', () => {
    assert.equal(ORTHO_MISSING_MESSAGE, '`maps/raw/manual/ngii-ortho/`에 정사영상이 없습니다');
    assert.deepEqual(EXCLUSION_LABELS, { outsideImage: '이미지 밖', insufficientSamples: '표본 부족', suspectedMasking: '보안 처리 의심' });
  });

  test('인천 지역 설정의 실험 도엽은 차이나타운 두 장이고, 원본 폴더와 촬영연도를 함께 둔다', async () => {
    const { experiments } = await loadRegion('incheon');
    const { overlay, view, ...source } = experiments.roofColor;
    assert.ok(overlay && view);
    assert.deepEqual(source, { sheets: ['37611005', '37611015'], orthoDir: 'maps/raw/manual/ngii-ortho', captureYear: 2025 });
  });

  test('정사영상 TIFF 이름은 «(B060)정사영상_연도_도엽.tif»다', () => {
    assert.equal(orthoTiffName('37611005', 2025), '(B060)정사영상_2025_37611005.tif');
  });
});

describe('toEpsg5186Rings', () => {
  test('바깥 고리와 구멍을 EPSG:5186 [바깥, ...구멍]으로 바꾼다', () => {
    const outer = rect(166200, 541800, 20, 10).map(epsg5186ToWgs84);
    const hole = rect(166205, 541803, 4, 4).map(epsg5186ToWgs84);
    const rings = toEpsg5186Rings({ id: 'x', ring: outer, holes: [hole] });
    assert.equal(rings.length, 2);
    assert.deepEqual(rings[0], outer.map(wgs84ToEpsg5186));
    assert.deepEqual(rings[1], hole.map(wgs84ToEpsg5186));
    assert.ok(Math.abs(rings[0][1][0] - 166220) < 1e-6);
  });

  test('구멍이 없으면 고리 하나다', () => {
    assert.equal(toEpsg5186Rings({ id: 'x', ring: rect(166200, 541800, 5, 5).map(epsg5186ToWgs84) }).length, 1);
  });
});

describe('selectTargets: 대상 건물과 도엽 고르기', () => {
  const pick = (buildings) => selectTargets(buildings.map(([id, ring]) => ({ id, rings: [ring] })), SHEETS);

  test('꼭짓점이 모두 한 이미지 안이면 대상이고, 그 이미지의 도엽을 쓴다', () => {
    const { targets, outsideImage } = pick([['a', rect(1020, 1950, 10, 10)], ['b', rect(1020, 1850, 10, 10)]]);
    assert.deepEqual(targets.map((t) => [t.id, t.sheet]), [['a', 'A'], ['b', 'B']]);
    assert.deepEqual(outsideImage, []);
  });

  test('두 이미지가 겹치는 여백에서는 경계 상자 중심이 든 도엽을 쓴다', () => {
    const { targets } = pick([['north', rect(1020, 1908, 10, 8)], ['south', rect(1020, 1902, 10, 6)]]);
    assert.deepEqual(targets.map((t) => [t.id, t.sheet]), [['north', 'A'], ['south', 'B']]);
  });

  test('겹친 여백이면서 중심이 어느 도엽 경계 상자에도 없으면 설정 순서의 첫 도엽을 쓴다', () => {
    const { targets } = pick([['west', rect(1002, 1905, 4, 10)]]);
    assert.deepEqual(targets.map((t) => [t.id, t.sheet]), [['west', 'A']]);
  });

  test('이미지에 걸치지만 어느 한 이미지에도 꼭짓점이 모두 들지 않으면 «이미지 밖»이다', () => {
    const { targets, outsideImage } = pick([
      ['east-edge', rect(1095, 1950, 10, 10)],
      ['across-both', rect(1020, 1895, 10, 30)],
      ['south-edge', rect(1020, 1815, 10, 10)],
    ]);
    assert.deepEqual(targets, []);
    assert.deepEqual(outsideImage, ['east-edge', 'across-both', 'south-edge']);
  });

  test('이미지와 겹치지 않는 건물은 대상도 «이미지 밖»도 아니다', () => {
    const { targets, outsideImage } = pick([['far', rect(5000, 5000, 10, 10)], ['touching', rect(1100, 1950, 10, 10)]]);
    assert.deepEqual(targets, []);
    assert.deepEqual(outsideImage, []);
  });

  test('이미지 오른쪽 끝 좌표의 꼭짓점은 이미지 밖이다(반열린 범위)', () => {
    const { targets, outsideImage } = pick([['edge', rect(1090, 1950, 10, 10)]]);
    assert.deepEqual(targets, []);
    assert.deepEqual(outsideImage, ['edge']);
  });

  test('대상은 도엽 설정 순서, 그 안에서 창 시작 행 순서로 정렬한다', () => {
    const { targets } = pick([['b-low', rect(1020, 1840, 5, 5)], ['a-low', rect(1020, 1930, 5, 5)], ['a-high', rect(1020, 1980, 5, 5)], ['b-high', rect(1020, 1880, 5, 5)]]);
    assert.deepEqual(targets.map((t) => t.id), ['a-high', 'a-low', 'b-high', 'b-low']);
  });

  test('창은 여백 2 px를 두고 이미지 오른쪽·아래 끝에서 자른다', () => {
    const { targets } = pick([['corner', rect(1095, 1820.5, 4.9, 3)]]);
    assert.equal(targets.length, 1);
    const { window } = targets[0];
    assert.equal(window.colEnd, 400);
    assert.equal(window.rowEnd, 400);
    assert.equal(window.colStart, Math.floor((1095 - 1000) / ORTHO_PIXEL_SIZE_M) - 2);
  });
});

describe('judgeRoof: 뺀 사유', () => {
  const ok = { rule: 'inset', samples: 100, score: 20, rgb: [1, 2, 3] };

  test('표본이 충분하고 점수가 문턱값 이상이면 뺄 사유가 없다', () => {
    assert.equal(judgeRoof(ok), null);
    assert.equal(judgeRoof({ ...ok, rule: 'all', samples: MIN_ROOF_SAMPLES }), null);
    assert.equal(judgeRoof({ ...ok, score: SECURITY_MASK_SCORE_THRESHOLD }), null);
  });

  test('표본 부족이 먼저다(점수가 낮아도)', () => {
    assert.equal(judgeRoof({ ...ok, rule: 'insufficient', samples: 3, rgb: null, score: 0 }), 'insufficientSamples');
  });

  test('점수가 문턱값보다 낮거나 잴 수 없으면 보안 처리 의심이다', () => {
    assert.equal(judgeRoof({ ...ok, score: SECURITY_MASK_SCORE_THRESHOLD - 0.01 }), 'suspectedMasking');
    assert.equal(judgeRoof({ ...ok, score: null }), 'suspectedMasking');
  });

  test('문턱값을 넘겨 받을 수 있다', () => {
    assert.equal(judgeRoof({ ...ok, score: 20 }, 25), 'suspectedMasking');
    assert.equal(judgeRoof({ ...ok, score: 0.5 }, 0.1), null);
  });
});

describe('scoreSummary: 점수 분포', () => {
  test('백분위는 선형 보간이고 최솟값·최댓값·건수를 함께 낸다', () => {
    const s = scoreSummary(Array.from({ length: 101 }, (_, i) => i / 10));
    assert.equal(s.count, 101);
    assert.equal(s.min, 0);
    assert.equal(s.max, 10);
    assert.equal(s.percentiles.p50, 5);
    assert.equal(s.percentiles.p10, 1);
    assert.ok(Math.abs(s.percentiles.p25 - 2.5) < 1e-9);
    assert.deepEqual(Object.keys(s.percentiles), ['p1', 'p5', 'p10', 'p25', 'p50', 'p75', 'p90', 'p99']);
  });

  test('0~10을 1 간격으로 나누고 10 이상은 한 칸에 모은다', () => {
    const s = scoreSummary([0, 0.5, 1, 1.99, 9.99, 10, 55]);
    assert.equal(s.histogram.length, 11);
    assert.deepEqual(s.histogram[0], { from: 0, to: 1, count: 2 });
    assert.deepEqual(s.histogram[1], { from: 1, to: 2, count: 2 });
    assert.deepEqual(s.histogram[9], { from: 9, to: 10, count: 1 });
    assert.deepEqual(s.histogram[10], { from: 10, to: null, count: 2 });
  });

  test('null 점수는 세지 않고, 값이 없으면 백분위가 null이다', () => {
    const s = scoreSummary([null, null]);
    assert.equal(s.count, 0);
    assert.equal(s.percentiles.p50, null);
    assert.equal(s.min, null);
  });
});

describe('paletteSeed: k-평균 중심 8색', () => {
  const colors = Array.from({ length: 300 }, (_, i) => [(i * 37) % 256, (i * 91) % 256, (i * 53) % 256]);

  test('고정 시드라 두 번 돌려도 같고, 8색이며 0~255 정수다', () => {
    const a = paletteSeed(colors);
    assert.deepEqual(a, paletteSeed(colors));
    assert.equal(a.length, PALETTE_SIZE);
    for (const rgb of a) for (const v of rgb) assert.ok(Number.isInteger(v) && v >= 0 && v <= 255);
  });

  test('k-평균(k 8, PALETTE_SEED) 중심을 OKLab 밝기 순으로 둔 것이다', () => {
    const expected = kMeansColors(colors, { k: PALETTE_SIZE, seed: PALETTE_SEED }).sort((p, q) => srgbToOklab(p)[0] - srgbToOklab(q)[0]);
    assert.deepEqual(paletteSeed(colors), expected);
  });

  test('서로 다른 색이 8개 이하이면 그 색들이다', () => {
    assert.deepEqual(paletteSeed([[0, 0, 0], [255, 255, 255], [0, 0, 0]]), [[0, 0, 0], [255, 255, 255]]);
  });
});

const GROUND = [30, 30, 30];
const RED = [200, 60, 40];
const GREEN = [60, 160, 70];
const BLUE = [50, 90, 200];
const IMAGE_PX = 160;
const REGION = { id: 'incheon', experiments: { roofColor: { sheets: ['37611005', '37611015'], orthoDir: 'maps/raw/manual/ngii-ortho', captureYear: 2025 } } };

function sceneFor(sheet) {
  const o = sheetImageOrigin(sheet);
  const at = (x, y, w, h) => rect(o.e + x, o.n - y - h, w, h);
  if (sheet === '37611005') {
    return {
      origin: o,
      painted: [
        { id: 'red', ring: at(4.1, 4.1, 8, 6), color: RED },
        { id: 'green', ring: at(16.1, 4.1, 6, 6), color: GREEN },
        { id: 'tiny', ring: at(26.1, 4.1, 0.6, 0.6), color: RED },
        { id: 'flat', ring: at(4.1, 20.1, 8, 8), color: GROUND },
      ],
      unpainted: [
        { id: 'straddle', ring: at(36.1, 20.1, 8, 4) },
        { id: 'far', ring: at(300, 300, 5, 5) },
      ],
    };
  }
  return { origin: o, painted: [{ id: 'blue', ring: at(10.1, 10.1, 10, 7), color: BLUE }], unpainted: [] };
}

function paintScene({ origin, painted }) {
  return paintRgbImage(IMAGE_PX, IMAGE_PX, (col, row) => {
    const e = origin.e + (col + 0.5) * ORTHO_PIXEL_SIZE_M;
    const n = origin.n - (row + 0.5) * ORTHO_PIXEL_SIZE_M;
    const hit = painted.find(({ ring }) => e > ring[0][0] && e < ring[1][0] && n > ring[0][1] && n < ring[2][1]);
    return hit ? hit.color : GROUND;
  });
}

function makeRoot({ withOrtho = ['37611005', '37611015'] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'roof-colors-'));
  const dir = join(root, 'maps', 'processed', 'incheon');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(root, 'docs', 'process-log.md'), '# 과정 기록\n');
  writeFileSync(join(root, 'maps', 'manifest.json'), `${JSON.stringify({ sources: [{ id: 'osm', source: 'OSM' }] })}\n`);
  const buildings = [];
  for (const sheet of REGION.experiments.roofColor.sheets) {
    const scene = sceneFor(sheet);
    for (const b of [...scene.painted, ...scene.unpainted]) buildings.push({ id: b.id, ring: b.ring.map(epsg5186ToWgs84), address: `주소 ${b.id}` });
  }
  buildings.push({ id: 'elsewhere', ring: rect(180000, 543000, 10, 10).map(epsg5186ToWgs84) });
  writeFileSync(join(dir, 'buildings.json'), JSON.stringify({ meta: { count: buildings.length }, buildings }));
  if (withOrtho.length) {
    const orthoDir = join(root, 'maps', 'raw', 'manual', 'ngii-ortho');
    mkdirSync(orthoDir, { recursive: true });
    for (const sheet of withOrtho) writeRgbTiff(join(orthoDir, orthoTiffName(sheet, 2025)), paintScene(sceneFor(sheet)));
  }
  return { root, dir };
}

describe('processRoofColors: 원본이 없을 때', () => {
  test('정사영상 폴더가 없으면 한 줄 문구로 멈추고 아무것도 쓰지 않는다', async () => {
    const { root, dir } = makeRoot({ withOrtho: [] });
    try {
      await assert.rejects(processRoofColors({ dir, region: REGION }, { root }), (err) => err.message === ORTHO_MISSING_MESSAGE);
      assert.equal(existsSync(join(dir, 'roof-colors.json')), false);
      assert.equal(JSON.parse(readFileSync(join(root, 'maps', 'manifest.json'), 'utf8')).sources.length, 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('도엽 하나가 빠져도 같은 문구로 멈추고, 빠진 파일 이름을 덧붙인다', async () => {
    const { root, dir } = makeRoot({ withOrtho: ['37611005'] });
    try {
      await assert.rejects(processRoofColors({ dir, region: REGION }, { root }), (err) => err.message.startsWith(ORTHO_MISSING_MESSAGE) && err.message.includes('37611015') && !err.message.includes('\n'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('지역 설정에 experiments.roofColor가 없으면 멈춘다', async () => {
    await assert.rejects(processRoofColors({ dir: tmpdir(), region: { id: 'x' } }), /experiments\.roofColor/);
  });
});

describe('processRoofColors: 합성 정사영상 두 도엽', () => {
  let root;
  let dir;
  let lines;
  let doc;
  let manifest;
  let log;

  before(async () => {
    ({ root, dir } = makeRoot());
    lines = await processRoofColors({ dir, region: REGION }, { root });
    doc = JSON.parse(readFileSync(join(dir, 'roof-colors.json'), 'utf8'));
    manifest = JSON.parse(readFileSync(join(root, 'maps', 'manifest.json'), 'utf8'));
    log = readFileSync(join(root, 'docs', 'process-log.md'), 'utf8');
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test('색을 뽑은 건물은 id 순이고, 칠한 색 그대로다', () => {
    assert.deepEqual(doc.colors.map((c) => c.id), ['blue', 'green', 'red']);
    const byId = Object.fromEntries(doc.colors.map((c) => [c.id, c]));
    assert.deepEqual(byId.red.rgb, RED);
    assert.deepEqual(byId.green.rgb, GREEN);
    assert.deepEqual(byId.blue.rgb, BLUE);
    assert.deepEqual(Object.keys(byId.red), ['id', 'rgb', 'samples']);
  });

  test('rgb는 0~255 정수 세 개이고 samples ≥ 16이다', () => {
    for (const c of doc.colors) {
      assert.equal(c.rgb.length, 3);
      for (const v of c.rgb) assert.ok(Number.isInteger(v) && v >= 0 && v <= 255);
      assert.ok(Number.isInteger(c.samples) && c.samples >= MIN_ROOF_SAMPLES);
    }
  });

  test('뺀 건물은 사유별 id 목록으로 남는다(이미지 밖은 건수만)', () => {
    assert.deepEqual(doc.excluded, { insufficientSamples: ['tiny'], suspectedMasking: ['flat'] });
  });

  test('meta: 출처, 도엽, 촬영연도, 픽셀 크기, 원점 규칙, 건수, 문턱값, 팔레트 출발값', () => {
    const { meta } = doc;
    assert.equal(meta.source, 'ngii-ortho');
    assert.deepEqual(meta.sheets, ['37611005', '37611015']);
    assert.equal(meta.captureYear, 2025);
    assert.equal(meta.gsd_m, ORTHO_PIXEL_SIZE_M);
    assert.equal(meta.originRule.westMargin_m, SHEET_MARGIN_WEST_M);
    assert.equal(meta.originRule.northMargin_m, SHEET_MARGIN_NORTH_M);
    assert.equal(meta.maskingRule.threshold, SECURITY_MASK_SCORE_THRESHOLD);
    assert.match(meta.generatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);
    assert.deepEqual(meta.counts, {
      candidates: 6, targets: 5, extracted: 3,
      excluded: { outsideImage: 1, insufficientSamples: 1, suspectedMasking: 1 },
      bySheet: { 37611005: { targets: 4, extracted: 2 }, 37611015: { targets: 1, extracted: 1 } },
    });
    assert.deepEqual(meta.paletteSeed, paletteSeed(doc.colors.map((c) => c.rgb)));
    assert.equal(meta.paletteRule.k, PALETTE_SIZE);
    assert.equal(meta.paletteRule.seed, PALETTE_SEED);
  });

  test('건수 불변식: 대상 = 뽑음 + 표본 부족 + 보안 처리 의심, 후보 = 뽑음 + 뺀 수 전부', () => {
    const { counts } = doc.meta;
    assert.equal(counts.extracted, doc.colors.length);
    assert.equal(counts.excluded.insufficientSamples, doc.excluded.insufficientSamples.length);
    assert.equal(counts.excluded.suspectedMasking, doc.excluded.suspectedMasking.length);
    assert.equal(counts.targets, counts.extracted + counts.excluded.insufficientSamples + counts.excluded.suspectedMasking);
    assert.equal(counts.candidates, counts.extracted + Object.values(counts.excluded).reduce((s, v) => s + v, 0));
  });

  test('manifest roofColors.regions.incheon 건수가 파일과 같고, 다른 출처는 그대로다', () => {
    const entry = manifest.sources.find((s) => s.id === 'roofColors');
    assert.ok(manifest.sources.find((s) => s.id === 'osm'));
    const record = entry.regions.incheon;
    assert.deepEqual(record.sheets, ['37611005', '37611015']);
    assert.equal(record.captureYear, 2025);
    assert.deepEqual(record.counts, doc.meta.counts);
    assert.equal(record.threshold, SECURITY_MASK_SCORE_THRESHOLD);
    assert.match(entry.source, /국토지리정보원/);
    assert.match(entry.source, /15059919/);
    assert.deepEqual(entry.rawFiles, ['maps/raw/manual/ngii-ortho/(B060)정사영상_2025_37611005.tif', 'maps/raw/manual/ngii-ortho/(B060)정사영상_2025_37611015.tif']);
  });

  test('출력 줄에 대상 수, 뽑은 수, 사유별로 뺀 수, 점수 분포가 있고 process-log에도 남는다', () => {
    const text = lines.join('\n');
    assert.match(text, /대상 5동/);
    assert.match(text, /색을 뽑음 3동/);
    assert.match(text, /이미지 밖 1/);
    assert.match(text, /표본 부족 1/);
    assert.match(text, /보안 처리 의심 1/);
    assert.match(text, /점수 분포/);
    assert.match(text, /p50/);
    assert.match(log, /### 지붕 색 정제/);
    assert.match(log, /대상 5동/);
  });
});
