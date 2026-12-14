import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

import {
  GROUND_CLASSES, GROUND_CLASS, GROUND_CLASS_LABELS, NO_DATA_CLASS, FOOTPRINT_DILATION_M, MAJORITY_RADIUS_M, MAJORITY_PASSES, VEGETATION_TEXTURE_MIN,
  hueDegrees, classifyColor, coverageBounds, gridForBounds, cellsForMeters, assignSheets, pixelSpan, cellMeanColors, classifyCells,
  rasterizeFootprints, dilateMask, maskFootprints, majorityFilter, refineClasses, encodeClasses, decodeGroundClasses,
  countClasses, classShares, processGroundColors,
} from '../scripts/process/ground-colors.mjs';
import { orthoTiffName, ORTHO_MISSING_MESSAGE } from '../scripts/process/roof-colors.mjs';
import { renderClassImage, classSharesInBox, groundClassColors } from '../scripts/ground-overlay.mjs';
import { ORTHO_PIXEL_SIZE_M, sheetImageOrigin, sheetEpsg5186Bounds } from '../scripts/lib/ngii-sheet.mjs';
import { epsg5186ToWgs84 } from '../src/geo/tm.js';
import { THEME } from '../src/theme.js';
import { loadRegion } from '../scripts/lib/region.mjs';
import { paintRgbImage, writeRgbTiff } from './fixtures/rgb-tiff.mjs';

const { paved: PAVED, green: GREEN, tree: TREE, bare: BARE } = GROUND_CLASS;

const GRASS_RGB = [110, 160, 70];
const GRASS_SHADE_RGB = [90, 140, 50];
const TREE_RGB = [40, 80, 40];
const TREE_SHADE_RGB = [30, 70, 30];
const BARE_RGB = [200, 170, 130];
const GREY_RGB = [128, 128, 128];
const GREEN_ROOF_PAINT = [[0x6b, 0xaf, 0x93], [0x52, 0x93, 0x7f]];
const BLUE_ROOF_RGB = [80, 120, 200];

function rect(e0, n0, width, height) {
  return [[e0, n0], [e0 + width, n0], [e0 + width, n0 + height], [e0, n0 + height], [e0, n0]];
}

function fieldOf(width, height, value) {
  return new Uint8Array(width * height).fill(value);
}

function paint(field, width, [x0, y0, x1, y1], value) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) field[y * width + x] = value;
}

describe('분류 표와 상수', () => {
  test('분류는 포장 0, 녹지 1, 숲 2, 흙 3이고 자료 없음은 255다', () => {
    assert.deepEqual(GROUND_CLASSES, ['paved', 'green', 'tree', 'bare']);
    assert.deepEqual(GROUND_CLASS, { paved: 0, green: 1, tree: 2, bare: 3 });
    assert.deepEqual(GROUND_CLASS_LABELS, { paved: '포장', green: '녹지', tree: '숲', bare: '흙' });
    assert.equal(NO_DATA_CLASS, 255);
  });

  test('건물 넓힘과 다수결 반경은 미터 상수이고 다수결은 두 번 돈다', () => {
    assert.equal(FOOTPRINT_DILATION_M, 2);
    assert.equal(MAJORITY_RADIUS_M, 2);
    assert.equal(MAJORITY_PASSES, 2);
  });

  test('미터를 칸 수로 바꾼다(넓힘은 올림, 최소 1칸)', () => {
    assert.equal(cellsForMeters(2, 2), 1);
    assert.equal(cellsForMeters(2, 1), 2);
    assert.equal(cellsForMeters(2, 4), 1);
    assert.equal(cellsForMeters(3, 2), 2);
  });

  test('인천 설정: 칸 크기는 experiments.groundColor.cell_m(2 m)이고 원본은 지붕 색과 같은 도엽이다', async () => {
    const { experiments } = await loadRegion('incheon');
    assert.deepEqual(experiments.groundColor, { cell_m: 2 });
    assert.deepEqual(experiments.roofColor.sheets, ['37611005', '37611015']);
  });
});

describe('hueDegrees', () => {
  test('빨강 0°, 노랑 60°, 초록 120°, 파랑 240°, 회색 0°', () => {
    assert.equal(hueDegrees([255, 0, 0]), 0);
    assert.equal(hueDegrees([255, 255, 0]), 60);
    assert.equal(hueDegrees([0, 255, 0]), 120);
    assert.equal(hueDegrees([0, 0, 255]), 240);
    assert.equal(hueDegrees([128, 128, 128]), 0);
    assert.ok(Math.abs(hueDegrees([255, 0, 128]) - 329.88) < 0.01);
  });
});

describe('classifyColor: 칸 평균색 → 분류', () => {
  test('밝은 초록은 녹지, 어두운 초록은 숲이다', () => {
    assert.equal(classifyColor(GRASS_RGB), GREEN);
    assert.equal(classifyColor(TREE_RGB), TREE);
  });

  test('녹색·청록 지붕 페인트(#6baf93, #52937f)는 초록 지수가 높아도 색상이 135°를 넘어 식물이 아니다', () => {
    for (const rgb of GREEN_ROOF_PAINT) {
      assert.ok(2 * rgb[1] - rgb[0] - rgb[2] > 14);
      assert.ok(hueDegrees(rgb) > 135);
      assert.equal(classifyColor(rgb), PAVED);
    }
  });

  test('누런 흙은 흙이다', () => {
    assert.equal(classifyColor(BARE_RGB), BARE);
  });

  test('회색, 파란 지붕, 어두운 그림자는 포장이다', () => {
    assert.equal(classifyColor(GREY_RGB), PAVED);
    assert.equal(classifyColor(BLUE_ROOF_RGB), PAVED);
    assert.equal(classifyColor([30, 32, 35]), PAVED);
  });

  test('경계: 초록 지수 14는 식물이 아니고 15는 식물이다', () => {
    assert.equal(classifyColor([100, 107, 100]), PAVED);
    assert.equal(classifyColor([100, 108, 101]), GREEN);
  });

  test('칸 안 밝기 표준편차가 문턱값보다 작으면(보안 처리로 뭉갠 물) 초록이어도 식물이 아니다', () => {
    assert.equal(VEGETATION_TEXTURE_MIN, 1.5);
    assert.equal(classifyColor(GRASS_RGB, 0.3), PAVED);
    assert.equal(classifyColor(TREE_RGB, 1.49), PAVED);
    assert.equal(classifyColor(GRASS_RGB, 1.5), GREEN);
    assert.equal(classifyColor(TREE_RGB, 12), TREE);
    assert.equal(classifyColor(BARE_RGB, 0), BARE);
  });

  test('경계: 밝기 85 미만이면 숲, 85 이상이면 녹지', () => {
    assert.equal(classifyColor([60, 120, 74]), TREE);
    assert.equal(classifyColor([61, 120, 74]), GREEN);
  });

  test('흙은 색상 30~55°, 밝기 120 초과, R > B + 22, G > B + 8을 모두 지켜야 한다', () => {
    assert.equal(classifyColor([200, 150, 150]), PAVED);
    assert.equal(classifyColor([120, 110, 90]), PAVED);
    assert.equal(classifyColor([200, 200, 140]), PAVED);
    assert.equal(classifyColor([180, 160, 158]), PAVED);
  });
});

describe('격자 범위', () => {
  test('두 경계 상자의 합집합', () => {
    assert.deepEqual(coverageBounds([{ minE: 10, maxE: 20, minN: 50, maxN: 60 }, { minE: 8, maxE: 19, minN: 40, maxN: 51 }]), { minE: 8, maxE: 20, minN: 40, maxN: 60 });
  });

  test('원점은 칸 크기 배수로 서쪽·북쪽에 맞추고, 너비·높이는 범위를 덮도록 올린다', () => {
    assert.deepEqual(gridForBounds({ minE: 101.5, maxE: 110.2, minN: 49.1, maxN: 60.5 }, 2), { origin: { e: 100, n: 62 }, cell_m: 2, width: 6, height: 7 });
  });

  test('칸 중심이 든 도엽 경계 상자의 순번, 둘 다면 앞 도엽, 없으면 255', () => {
    const grid = { origin: { e: 0, n: 10 }, cell_m: 2, width: 5, height: 5 };
    const owner = assignSheets(grid, [{ minE: 0, maxE: 6, minN: 4, maxN: 10 }, { minE: 0, maxE: 10, minN: 0, maxN: 6 }]);
    assert.deepEqual([...owner.subarray(0, 5)], [0, 0, 0, 255, 255]);
    assert.deepEqual([...owner.subarray(10, 15)], [0, 0, 0, 1, 1]);
    assert.deepEqual([...owner.subarray(20, 25)], [1, 1, 1, 1, 1]);
  });

  test('pixelSpan: 픽셀 중심이 칸 안인 픽셀 범위를 이미지 안으로 자른다', () => {
    assert.deepEqual(pixelSpan(0, 8, 100), [0, 8]);
    assert.deepEqual(pixelSpan(3.3, 8, 100), [3, 11]);
    assert.deepEqual(pixelSpan(3.6, 8, 100), [4, 12]);
    assert.deepEqual(pixelSpan(-4, 8, 100), [0, 4]);
    assert.deepEqual(pixelSpan(96, 8, 100), [96, 100]);
    assert.deepEqual(pixelSpan(120, 8, 100), [100, 100]);
  });
});

describe('cellMeanColors와 classifyCells', () => {
  const origin = { e: 1000, n: 2000 };
  const image = paintRgbImage(16, 16, (col, row) => (col < 8 ? (row < 8 ? GRASS_RGB : TREE_RGB) : row < 8 ? [100, 100, 100] : [200, 100, 100]));
  const sheet = { origin, width: 16, height: 16 };
  const read = (s, { rowStart, rowEnd, colStart, colEnd }) => {
    const width = colEnd - colStart;
    const data = new Uint8Array(width * (rowEnd - rowStart) * 3);
    for (let r = rowStart; r < rowEnd; r++) data.set(image.data.subarray((r * 16 + colStart) * 3, (r * 16 + colEnd) * 3), (r - rowStart) * width * 3);
    return { rowStart, colStart, width, height: rowEnd - rowStart, data };
  };

  test('2 m 칸은 0.25 m 픽셀 8 × 8의 평균이고, 도엽이 없거나 이미지 밖인 칸은 표본 0이다', () => {
    const grid = { origin: { e: 1000, n: 2000 }, cell_m: 2, width: 3, height: 2 };
    const owner = new Uint8Array([0, 0, 0, 0, 0, 255]);
    const { rgb, sampled, lumaStd } = cellMeanColors(grid, [sheet], owner, read);
    assert.deepEqual([...lumaStd], [0, 0, 0, 0, 0, 0]);
    assert.deepEqual([...rgb.subarray(0, 3)], GRASS_RGB);
    assert.deepEqual([...rgb.subarray(3, 6)], [100, 100, 100]);
    assert.deepEqual([...rgb.subarray(9, 12)], TREE_RGB);
    assert.deepEqual([...rgb.subarray(12, 15)], [200, 100, 100]);
    assert.deepEqual([...sampled], [1, 1, 0, 1, 1, 0]);
  });

  test('칸 경계가 픽셀과 어긋나면 중심이 칸 안인 픽셀을 쓴다', () => {
    const grid = { origin: { e: 1001, n: 2000 }, cell_m: 2, width: 1, height: 1 };
    const { rgb, lumaStd } = cellMeanColors(grid, [sheet], new Uint8Array([0]), read);
    assert.deepEqual([...rgb], [105, 130, 85]);
    assert.ok(Math.abs(lumaStd[0] - 20 / 3) < 1e-4);
  });

  test('표본이 없는 칸은 자료 없음, 나머지는 평균색과 밝기 표준편차로 분류한다', () => {
    const classes = classifyCells({
      rgb: new Uint8Array([...GRASS_RGB, ...TREE_RGB, ...BARE_RGB, ...GREY_RGB, ...GRASS_RGB, 0, 0, 0]),
      sampled: new Uint8Array([1, 1, 1, 1, 1, 0]),
      lumaStd: new Float32Array([10, 10, 10, 10, 0.2, 0]),
    });
    assert.deepEqual([...classes], [GREEN, TREE, BARE, PAVED, PAVED, NO_DATA_CLASS]);
  });
});

describe('건물 자리 빼기', () => {
  const grid = { origin: { e: 0, n: 20 }, cell_m: 2, width: 10, height: 10 };

  test('칸 중심이 외곽선 안인 칸을 칠하고, 구멍(안뜰)은 빼고, 격자 밖은 무시한다', () => {
    const mask = rasterizeFootprints(grid, [[rect(2, 6, 12, 8), rect(6, 8, 4, 4)], [rect(-10, -10, 5, 5)]]);
    const rows = Array.from({ length: 10 }, (_, y) => [...mask.subarray(y * 10, y * 10 + 10)].join(''));
    assert.deepEqual(rows, [
      '0000000000', '0000000000', '0000000000',
      '0111111000', '0110011000', '0110011000', '0111111000',
      '0000000000', '0000000000', '0000000000',
    ]);
  });

  test('dilateMask는 정사각 반경만큼 넓힌다', () => {
    const mask = fieldOf(5, 5, 0);
    mask[12] = 1;
    assert.deepEqual([...dilateMask(mask, 5, 5, 1)], [0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
    assert.equal(dilateMask(mask, 5, 5, 2).reduce((s, v) => s + v, 0), 25);
  });

  test('건물 안은 무조건 포장, 넓힌 띠는 숲이 아니면 포장, 자료 없음은 그대로', () => {
    const classes = new Uint8Array([GREEN, TREE, BARE, TREE, NO_DATA_CLASS, GREEN]);
    const footprint = new Uint8Array([1, 1, 0, 0, 0, 0]);
    const dilated = new Uint8Array([1, 1, 1, 1, 1, 0]);
    maskFootprints(classes, footprint, dilated);
    assert.deepEqual([...classes], [PAVED, PAVED, PAVED, TREE, NO_DATA_CLASS, GREEN]);
  });
});

describe('majorityFilter: 다수결', () => {
  test('포장 가운데 외딴 녹지 한 칸은 지워진다', () => {
    const classes = fieldOf(5, 5, PAVED);
    classes[12] = GREEN;
    assert.deepEqual([...majorityFilter(classes, 5, 5, 1, fieldOf(5, 5, 0))], [...fieldOf(5, 5, PAVED)]);
    assert.equal(classes[12], GREEN);
  });

  test('넓은 녹지의 안쪽은 남는다', () => {
    const classes = fieldOf(9, 9, PAVED);
    paint(classes, 9, [1, 1, 8, 8], GREEN);
    const out = majorityFilter(classes, 9, 9, 1, fieldOf(9, 9, 0));
    for (let y = 2; y < 7; y++) for (let x = 2; x < 7; x++) assert.equal(out[y * 9 + x], GREEN, `${x},${y}`);
  });

  test('건너뛸 칸은 바뀌지 않고 이웃 표에도 들지 않는다', () => {
    const classes = fieldOf(3, 3, PAVED);
    classes[4] = GREEN;
    const skip = new Uint8Array([1, 1, 1, 1, 0, 1, 1, 1, 1]);
    classes[0] = GREEN;
    const out = majorityFilter(classes, 3, 3, 1, skip);
    assert.equal(out[4], GREEN);
    assert.equal(out[0], GREEN);
  });

  test('자료 없음 칸은 바뀌지 않고 세지 않는다', () => {
    const classes = fieldOf(3, 3, NO_DATA_CLASS);
    classes[4] = GREEN;
    classes[0] = PAVED;
    const out = majorityFilter(classes, 3, 3, 1, fieldOf(3, 3, 0));
    assert.equal(out[4], GREEN);
    assert.equal(out[8], NO_DATA_CLASS);
  });

  test('동점이면 지금 분류를 둔다', () => {
    const classes = new Uint8Array([GREEN, PAVED]);
    assert.deepEqual([...majorityFilter(classes, 2, 1, 1, fieldOf(2, 1, 0))], [GREEN, PAVED]);
  });
});

describe('refineClasses: 건물 빼기 → 다수결 반복', () => {
  test('건물에 덮인 녹지는 포장, 건물 옆 숲은 남고, 외딴 흙 한 칸은 지워진다', () => {
    const grid = { origin: { e: 0, n: 40 }, cell_m: 2, width: 20, height: 20 };
    const classes = fieldOf(20, 20, GREEN);
    paint(classes, 20, [10, 0, 20, 20], TREE);
    classes[3 * 20 + 3] = BARE;
    const footprint = rasterizeFootprints(grid, [[rect(8, 16, 12, 12)]]);
    const out = refineClasses(classes, grid, footprint);
    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 20; x++) if (footprint[y * 20 + x]) assert.equal(out[y * 20 + x], PAVED, `${x},${y}`);
    }
    assert.equal(out[8 * 20 + 3], PAVED);
    assert.equal(out[8 * 20 + 10], TREE);
    assert.equal(out[10 * 20 + 16], TREE);
    assert.equal(out[3 * 20 + 3], GREEN);
    assert.equal(out[18 * 20 + 2], GREEN);
  });
});

describe('격자 인코딩', () => {
  test('zlib + base64 왕복, 길이가 맞지 않으면 멈춘다', () => {
    const classes = new Uint8Array([0, 1, 2, 3, 255, 0]);
    const data = encodeClasses(classes);
    assert.deepEqual([...inflateSync(Buffer.from(data, 'base64'))], [...classes]);
    assert.deepEqual([...decodeGroundClasses({ meta: { width: 3, height: 2 }, data })], [...classes]);
    assert.throws(() => decodeGroundClasses({ meta: { width: 2, height: 2 }, data }), /6 B.*4/);
  });

  test('분류별 칸 수와 자료 있는 칸 대비 비율', () => {
    const counts = countClasses(new Uint8Array([0, 0, 1, 2, 255, 3, 0, 255]));
    assert.deepEqual(counts, { cells: 8, noData: 2, classes: { paved: 3, green: 1, tree: 1, bare: 1 } });
    assert.deepEqual(classShares(counts), { paved: 0.5, green: 0.1667, tree: 0.1667, bare: 0.1667 });
  });
});

const IMAGE_PX = 400;
const REGION = {
  id: 'incheon',
  experiments: {
    roofColor: { sheets: ['37611005', '37611015'], orthoDir: 'maps/raw/manual/ngii-ortho', captureYear: 2025 },
    groundColor: { cell_m: 2 },
  },
};

function northSheetScene() {
  const b = sheetEpsg5186Bounds('37611005');
  const e = (dx) => b.minE + dx;
  const n = (dy) => b.maxN - dy;
  return {
    grass: { minE: e(2), maxE: e(24), minN: n(24), maxN: n(2) },
    trees: { minE: e(26), maxE: e(44), minN: n(24), maxN: n(2) },
    bare: { minE: e(2), maxE: e(24), minN: n(46), maxN: n(30) },
    smoothGreen: { minE: e(26), maxE: e(44), minN: n(46), maxN: n(30) },
    building: rect(e(6), n(18), 10, 10),
    at: (dx, dy) => [e(dx), n(dy)],
  };
}

const inside = (box, [pe, pn]) => pe >= box.minE && pe < box.maxE && pn >= box.minN && pn < box.maxN;

function paintSheet(sheet) {
  const origin = sheetImageOrigin(sheet);
  const scene = sheet === '37611005' ? northSheetScene() : null;
  return paintRgbImage(IMAGE_PX, IMAGE_PX, (col, row) => {
    const point = [origin.e + (col + 0.5) * ORTHO_PIXEL_SIZE_M, origin.n - (row + 0.5) * ORTHO_PIXEL_SIZE_M];
    if (!scene) return GREY_RGB;
    const checker = (col + row) % 2 === 0;
    if (inside(scene.grass, point)) return checker ? GRASS_RGB : GRASS_SHADE_RGB;
    if (inside(scene.trees, point)) return checker ? TREE_RGB : TREE_SHADE_RGB;
    if (inside(scene.smoothGreen, point)) return GRASS_RGB;
    if (inside(scene.bare, point)) return BARE_RGB;
    return GREY_RGB;
  });
}

function makeRoot({ withOrtho = REGION.experiments.roofColor.sheets } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ground-colors-'));
  const dir = join(root, 'maps', 'processed', 'incheon');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(root, 'docs', 'process-log.md'), '# 과정 기록\n');
  writeFileSync(join(root, 'maps', 'manifest.json'), `${JSON.stringify({ sources: [{ id: 'osm', source: 'OSM' }] })}\n`);
  const buildings = [
    { id: 'on-grass', ring: northSheetScene().building.map(epsg5186ToWgs84) },
    { id: 'elsewhere', ring: rect(180000, 543000, 10, 10).map(epsg5186ToWgs84) },
  ];
  writeFileSync(join(dir, 'buildings.json'), JSON.stringify({ meta: { count: buildings.length }, buildings }));
  if (withOrtho.length) {
    const orthoDir = join(root, 'maps', 'raw', 'manual', 'ngii-ortho');
    mkdirSync(orthoDir, { recursive: true });
    for (const sheet of withOrtho) writeRgbTiff(join(orthoDir, orthoTiffName(sheet, 2025)), paintSheet(sheet));
  }
  return { root, dir };
}

describe('processGroundColors: 원본이나 설정이 없을 때', () => {
  test('정사영상이 없으면 지붕 색과 같은 문구로 멈추고 아무것도 쓰지 않는다', async () => {
    const { root, dir } = makeRoot({ withOrtho: [] });
    try {
      await assert.rejects(processGroundColors({ dir, region: REGION }, { root }), (err) => err.message === ORTHO_MISSING_MESSAGE);
      assert.equal(existsSync(join(dir, 'ground-colors.json')), false);
      assert.equal(JSON.parse(readFileSync(join(root, 'maps', 'manifest.json'), 'utf8')).sources.length, 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('도엽 하나가 빠져도 멈추고 빠진 파일 이름을 덧붙인다', async () => {
    const { root, dir } = makeRoot({ withOrtho: ['37611005'] });
    try {
      await assert.rejects(processGroundColors({ dir, region: REGION }, { root }), (err) => err.message.startsWith(ORTHO_MISSING_MESSAGE) && err.message.includes('37611015'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('experiments.groundColor.cell_m이 없거나 0.25 m의 정수배가 아니면 멈춘다', async () => {
    const { roofColor } = REGION.experiments;
    await assert.rejects(processGroundColors({ dir: tmpdir(), region: { id: 'x', experiments: { roofColor } } }), /experiments\.groundColor\.cell_m/);
    await assert.rejects(processGroundColors({ dir: tmpdir(), region: { id: 'x', experiments: { roofColor, groundColor: { cell_m: 0.3 } } } }), /experiments\.groundColor\.cell_m/);
    await assert.rejects(processGroundColors({ dir: tmpdir(), region: { id: 'x', experiments: { groundColor: { cell_m: 2 } } } }), /experiments\.roofColor/);
  });
});

describe('processGroundColors: 합성 정사영상 두 도엽', () => {
  let root;
  let dir;
  let lines;
  let doc;
  let classes;
  let manifest;
  let log;
  const scene = northSheetScene();

  const classAt = ([e, n]) => {
    const { origin, cell_m, width } = doc.meta;
    return classes[Math.floor((origin.n - n) / cell_m) * width + Math.floor((e - origin.e) / cell_m)];
  };

  before(async () => {
    ({ root, dir } = makeRoot());
    lines = await processGroundColors({ dir, region: REGION }, { root });
    doc = JSON.parse(readFileSync(join(dir, 'ground-colors.json'), 'utf8'));
    classes = decodeGroundClasses(doc);
    manifest = JSON.parse(readFileSync(join(root, 'maps', 'manifest.json'), 'utf8'));
    log = readFileSync(join(root, 'docs', 'process-log.md'), 'utf8');
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test('격자는 두 도엽 경계 상자 합집합을 2 m 칸으로 덮고, 원점은 2 m 배수다', () => {
    const union = coverageBounds(['37611005', '37611015'].map(sheetEpsg5186Bounds));
    const { meta } = doc;
    assert.equal(meta.crs, 'EPSG:5186');
    assert.equal(meta.cell_m, 2);
    assert.deepEqual({ origin: meta.origin, cell_m: meta.cell_m, width: meta.width, height: meta.height }, gridForBounds(union, 2));
    assert.ok(meta.origin.e <= union.minE && meta.origin.e + meta.width * 2 >= union.maxE);
    assert.ok(meta.origin.n >= union.maxN && meta.origin.n - meta.height * 2 <= union.minN);
    assert.equal(classes.length, meta.width * meta.height);
  });

  test('meta에 분류 표, 자료 없음 번호, 배열 순서, 인코딩, 출처가 있다', () => {
    const { meta } = doc;
    assert.deepEqual(meta.classes, GROUND_CLASSES);
    assert.deepEqual(meta.classLabels, GROUND_CLASS_LABELS);
    assert.equal(meta.noData, NO_DATA_CLASS);
    assert.match(meta.layout, /북/);
    assert.match(meta.encoding, /base64/);
    assert.deepEqual(meta.sheets, ['37611005', '37611015']);
    assert.equal(meta.captureYear, 2025);
    assert.match(meta.sourceName, /15059919/);
    assert.match(meta.generatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);
  });

  test('칠한 대로 분류된다: 결이 있는 녹지와 숲, 흙, 결 없이 매끈한 초록과 회색은 포장', () => {
    assert.equal(classAt(scene.at(20, 4)), GREEN);
    assert.equal(classAt(scene.at(36, 12)), TREE);
    assert.equal(classAt(scene.at(12, 38)), BARE);
    assert.equal(classAt(scene.at(35, 38)), PAVED);
    assert.equal(classAt(scene.at(48, 26)), PAVED);
  });

  test('녹지 위 건물 자리와 2 m 띠는 포장이다', () => {
    assert.equal(classAt(scene.at(11, 13)), PAVED);
    assert.equal(classAt(scene.at(7, 9)), PAVED);
    assert.equal(classAt(scene.at(17, 13)), PAVED);
    assert.equal(classAt(scene.at(21, 13)), GREEN);
  });

  test('이미지가 없는 곳과 경계 상자 밖은 자료 없음이다', () => {
    assert.equal(classAt(scene.at(300, 300)), NO_DATA_CLASS);
    assert.equal(classes[0], NO_DATA_CLASS);
  });

  test('건수 불변식: 칸 수 = 자료 없음 + 분류별 합, 비율 합은 1', () => {
    const { counts, shares } = doc.meta;
    assert.deepEqual(counts, countClasses(classes));
    assert.equal(counts.cells, doc.meta.width * doc.meta.height);
    assert.equal(counts.noData + Object.values(counts.classes).reduce((s, v) => s + v, 0), counts.cells);
    assert.ok(Math.abs(Object.values(shares).reduce((s, v) => s + v, 0) - 1) < 0.001);
    assert.equal(doc.meta.buildings, 1);
  });

  test('manifest groundColors.regions.incheon이 파일과 같고 다른 출처는 그대로다', () => {
    const entry = manifest.sources.find((s) => s.id === 'groundColors');
    assert.ok(manifest.sources.find((s) => s.id === 'osm'));
    const record = entry.regions.incheon;
    assert.deepEqual(record.sheets, ['37611005', '37611015']);
    assert.equal(record.cell_m, 2);
    assert.deepEqual(record.size, { width: doc.meta.width, height: doc.meta.height });
    assert.deepEqual(record.counts, doc.meta.counts);
    assert.deepEqual(record.shares, doc.meta.shares);
    assert.equal(record.output, 'maps/processed/incheon/ground-colors.json');
    assert.match(entry.source, /국토지리정보원/);
    assert.equal(entry.rawFiles.length, 2);
  });

  test('출력 줄에 칸 크기, 격자 크기, 분류 비율이 있고 process-log에도 남는다', () => {
    const text = lines.join('\n');
    assert.match(text, /2 m/);
    assert.match(text, new RegExp(`${doc.meta.width} × ${doc.meta.height}`));
    assert.match(text, /포장 \d/);
    assert.match(text, /녹지 \d/);
    assert.match(log, /### 바닥 색 정제/);
  });
});

describe('ground-overlay: 확인 그림', () => {
  const doc = { meta: { origin: { e: 0, n: 8 }, cell_m: 2, width: 4, height: 4 } };
  const classes = new Uint8Array([0, 1, 2, 3, 1, 1, 2, 2, 255, 0, 0, 0, 3, 3, 3, 3]);
  const colors = [[10, 10, 10], [20, 20, 20], [30, 30, 30], [40, 40, 40]];
  const noData = [99, 99, 99];

  test('테마의 분류 색 네 개를 분류 순서로 읽는다', () => {
    assert.deepEqual(groundClassColors().length, 4);
    assert.deepEqual(Object.keys(THEME.diagnostics.groundClass), GROUND_CLASSES);
  });

  test('상자를 축척대로 그리고, 칸 분류 색을 칠한다(자료 없음·격자 밖은 따로)', () => {
    const image = renderClassImage(doc, classes, { minE: 0, maxE: 10, minN: 2, maxN: 8 }, 1, colors, noData);
    assert.equal(image.width, 10);
    assert.equal(image.height, 6);
    const at = (x, y) => [...image.data.subarray((y * 10 + x) * 3, (y * 10 + x) * 3 + 3)];
    assert.deepEqual(at(0, 0), colors[0]);
    assert.deepEqual(at(3, 1), colors[1]);
    assert.deepEqual(at(7, 0), colors[3]);
    assert.deepEqual(at(0, 4), noData);
    assert.deepEqual(at(9, 0), noData);
  });

  test('상자 안 칸 중심 기준 분류 비율', () => {
    assert.deepEqual(classSharesInBox(doc, classes, { minE: 0, maxE: 8, minN: 4, maxN: 8 }), { cells: 8, noData: 0, shares: { paved: 0.125, green: 0.375, tree: 0.375, bare: 0.125 } });
  });
});
