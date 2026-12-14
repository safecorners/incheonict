import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_SCALE_M, JUDGEMENT_ORDER, parseOverlayArgs, overlayArea, judgementIndex, outputSize, toOutputPixel,
  composeOrtho, drawRing, drawBuildings, buildingsInBox, countJudgements, swatchRows, swatchImage, hexToRgb,
} from '../scripts/roof-overlay.mjs';
import { loadRegion } from '../scripts/lib/region.mjs';
import { sheetImageOrigin, ORTHO_PIXEL_SIZE_M } from '../scripts/lib/ngii-sheet.mjs';
import { THEME } from '../src/theme.js';

const RED = [255, 0, 0];
const BLUE = [0, 0, 255];
const BLACK = [0, 0, 0];

function blankImage(width, height, fill = BLACK) {
  const data = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) data.set(fill, i * 3);
  return { width, height, data };
}

const pixelAt = (image, x, y) => [...image.data.subarray((y * image.width + x) * 3, (y * image.width + x) * 3 + 3)];

function paintedPixels(image, rgb) {
  const found = [];
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) if (pixelAt(image, x, y).every((c, i) => c === rgb[i])) found.push([x, y]);
  }
  return found;
}

describe('parseOverlayArgs', () => {
  test('--area 이름과 기본 축척', () => {
    assert.deepEqual(parseOverlayArgs(['--area', 'chinatown']), { area: 'chinatown', scale: DEFAULT_SCALE_M, swatches: false });
    assert.deepEqual(parseOverlayArgs(['--area=inner-harbor']), { area: 'inner-harbor', scale: DEFAULT_SCALE_M, swatches: false });
    assert.equal(DEFAULT_SCALE_M, 0.5);
  });

  test('--scale은 0.25 m의 정수배만 받는다', () => {
    assert.equal(parseOverlayArgs(['--area', 'x', '--scale', '0.25']).scale, 0.25);
    assert.equal(parseOverlayArgs(['--area', 'x', '--scale=1']).scale, 1);
    for (const bad of ['0', '-0.5', '0.3', 'abc', '']) assert.throws(() => parseOverlayArgs(['--area', 'x', '--scale', bad]), /--scale/, bad);
  });

  test('--swatches만 줘도 된다', () => {
    assert.deepEqual(parseOverlayArgs(['--swatches']), { area: null, scale: DEFAULT_SCALE_M, swatches: true });
  });

  test('아무것도 없거나 모르는 인자, 빈 --area는 멈춘다', () => {
    assert.throws(() => parseOverlayArgs([]), /--area 또는 --swatches/);
    assert.throws(() => parseOverlayArgs(['--area', 'x', '--bogus']), /알 수 없는 인자: --bogus/);
    assert.throws(() => parseOverlayArgs(['--area']), /--area 뒤에/);
    assert.throws(() => parseOverlayArgs(['--area', '--swatches']), /--area 뒤에/);
  });
});

describe('지역 설정 experiments.roofColor.overlay', () => {
  test('차이나타운과 내항 상자가 있고, 상자는 두 도엽 이미지 안이다', async () => {
    const { experiments } = await loadRegion('incheon');
    const { overlay, sheets } = experiments.roofColor;
    assert.deepEqual(Object.keys(overlay.areas).sort(), ['chinatown', 'inner-harbor']);
    const images = sheets.map((sheet) => {
      const origin = sheetImageOrigin(sheet);
      return { minE: origin.e, maxE: origin.e + 9288 * ORTHO_PIXEL_SIZE_M, minN: origin.n - 11532 * ORTHO_PIXEL_SIZE_M, maxN: origin.n };
    });
    for (const [name, box] of Object.entries(overlay.areas)) {
      assert.ok(box.minE < box.maxE && box.minN < box.maxN, name);
      assert.ok(box.minE >= Math.min(...images.map((i) => i.minE)) && box.maxE <= Math.min(...images.map((i) => i.maxE)), name);
      assert.ok(box.minN >= Math.min(...images.map((i) => i.minN)) && box.maxN <= Math.max(...images.map((i) => i.maxN)), name);
    }
  });

  test('견본 건물 10동 id가 겹치지 않는다', async () => {
    const { overlay } = (await loadRegion('incheon')).experiments.roofColor;
    assert.equal(overlay.swatchBuildings.length, 10);
    assert.equal(new Set(overlay.swatchBuildings).size, 10);
    for (const id of overlay.swatchBuildings) assert.match(id, /^\d{28}$/);
  });
});

describe('overlayArea', () => {
  const config = { overlay: { areas: { a: { minE: 1, maxE: 2, minN: 3, maxN: 4 }, b: { minE: 5, maxE: 6, minN: 7, maxN: 8 } } } };

  test('이름으로 상자를 찾는다', () => {
    assert.deepEqual(overlayArea(config, 'b'), { minE: 5, maxE: 6, minN: 7, maxN: 8 });
  });

  test('모르는 이름이면 아는 이름을 알려 주고 멈춘다', () => {
    assert.throws(() => overlayArea(config, 'c'), /알 수 없는 구역: c \(가능: a, b\)/);
    assert.throws(() => overlayArea({}, 'a'), /overlay\.areas/);
  });
});

describe('judgementIndex', () => {
  test('colors는 색 뽑음, excluded는 사유별 판정이다', () => {
    const index = judgementIndex({
      colors: [{ id: 'a', rgb: [1, 2, 3], samples: 20 }],
      excluded: { suspectedMasking: ['b', 'c'], insufficientSamples: ['d'] },
    });
    assert.deepEqual([...index].sort(), [['a', 'extracted'], ['b', 'suspectedMasking'], ['c', 'suspectedMasking'], ['d', 'insufficientSamples']]);
  });

  test('판정 순서는 아래에서 위로 그리는 순서다 (보안 처리 의심이 맨 위)', () => {
    assert.deepEqual(JUDGEMENT_ORDER, ['unjudged', 'extracted', 'insufficientSamples', 'suspectedMasking']);
    assert.deepEqual(Object.keys(THEME.diagnostics.roofJudgement).sort(), [...JUDGEMENT_ORDER].sort());
  });
});

describe('outputSize, toOutputPixel', () => {
  const box = { minE: 1000, maxE: 1010, minN: 2000, maxN: 2005 };

  test('상자 크기 / 축척을 올림한 픽셀 수', () => {
    assert.deepEqual(outputSize(box, 0.5), { width: 20, height: 10 });
    assert.deepEqual(outputSize({ ...box, maxE: 1010.1 }, 0.5), { width: 21, height: 10 });
  });

  test('왼쪽 위가 (0, 0)이고 북쪽이 위다', () => {
    assert.deepEqual(toOutputPixel(box, 0.5, [1000, 2005]), [0, 0]);
    assert.deepEqual(toOutputPixel(box, 0.5, [1010, 2000]), [20, 10]);
    assert.deepEqual(toOutputPixel(box, 0.5, [1001, 2004]), [2, 2]);
  });
});

describe('composeOrtho', () => {
  const SIZE = 40;
  const northSheet = { sheet: 'N', origin: { e: 0, n: 10 }, width: SIZE, height: SIZE, sheetBounds: { minE: 0, maxE: 10, minN: 5, maxN: 10 } };
  const southSheet = { sheet: 'S', origin: { e: 0, n: 7 }, width: SIZE, height: SIZE, sheetBounds: { minE: 0, maxE: 10, minN: -3, maxN: 5 } };

  function solidReader(colors) {
    return (sheet, { rowStart, rowEnd, colStart, colEnd }) => {
      const width = colEnd - colStart;
      const height = rowEnd - rowStart;
      return { rowStart, colStart, width, height, data: blankImage(width, height, colors[sheet.sheet]).data };
    };
  }

  test('출력 픽셀 중심이 든 도엽 경계 상자의 도엽 사진을 쓴다 (겹친 여백에서도)', () => {
    const box = { minE: 0, maxE: 4, minN: 3, maxN: 8 };
    const image = composeOrtho(box, 0.5, [northSheet, southSheet], solidReader({ N: RED, S: BLUE }), BLACK);
    assert.equal(image.width, 8);
    assert.equal(image.height, 10);
    for (let y = 0; y < 10; y++) {
      const centerN = 8 - (y + 0.5) * 0.5;
      assert.deepEqual(pixelAt(image, 3, y), centerN >= 5 ? RED : BLUE, `행 ${y} (N ${centerN})`);
    }
  });

  test('어느 이미지에도 없는 곳은 바깥 색이다', () => {
    const box = { minE: 9, maxE: 11, minN: 9, maxN: 11 };
    const image = composeOrtho(box, 0.5, [northSheet], solidReader({ N: RED }), BLACK);
    assert.deepEqual(pixelAt(image, 0, 3), RED);
    assert.deepEqual(pixelAt(image, 3, 3), BLACK);
    assert.deepEqual(pixelAt(image, 0, 0), BLACK);
  });

  test('도엽 경계 상자 밖이라도 이미지 안이면 그 이미지를 쓴다', () => {
    const box = { minE: 0, maxE: 1, minN: 9, maxN: 10 };
    const sheet = { ...northSheet, sheetBounds: { minE: 100, maxE: 101, minN: 100, maxN: 101 } };
    const image = composeOrtho(box, 0.5, [sheet], solidReader({ N: RED }), BLACK);
    assert.deepEqual(paintedPixels(image, RED).length, 4);
  });

  test('축척이 0.25 m의 n배이면 n × n 원본 픽셀을 평균한다 (가로·세로 모두)', () => {
    const sheet = { ...northSheet, sheetBounds: { minE: 0, maxE: 10, minN: 0, maxN: 10 } };
    const reader = (s, { rowStart, rowEnd, colStart, colEnd }) => {
      const width = colEnd - colStart;
      const height = rowEnd - rowStart;
      const data = new Uint8Array(width * height * 3);
      for (let r = 0; r < height; r++) {
        for (let c = 0; c < width; c++) {
          const base = (colStart + c) % 2 === 0 ? [100, 0, 200] : [200, 50, 0];
          data.set(base.map((v) => v + ((rowStart + r) % 2) * 20), (r * width + c) * 3);
        }
      }
      return { rowStart, colStart, width, height, data };
    };
    const image = composeOrtho({ minE: 0, maxE: 1, minN: 9, maxN: 10 }, 0.5, [sheet], reader, BLACK);
    assert.deepEqual(pixelAt(image, 0, 0), [160, 35, 110]);
    assert.deepEqual(pixelAt(image, 1, 1), [160, 35, 110]);
    const full = composeOrtho({ minE: 0, maxE: 1, minN: 9, maxN: 10 }, 0.25, [sheet], reader, BLACK);
    assert.deepEqual([pixelAt(full, 0, 0), pixelAt(full, 1, 0), pixelAt(full, 0, 1)], [[100, 0, 200], [200, 50, 0], [120, 20, 220]]);
  });

  test('도엽마다 상자와 겹치는 창 하나만 읽는다', () => {
    const reads = [];
    const reader = (sheet, window) => {
      reads.push([sheet.sheet, window]);
      return solidReader({ N: RED, S: BLUE })(sheet, window);
    };
    composeOrtho({ minE: 1, maxE: 3, minN: 6, maxN: 8 }, 0.5, [northSheet, southSheet], reader, BLACK);
    assert.deepEqual(reads, [
      ['N', { rowStart: 8, rowEnd: 16, colStart: 4, colEnd: 12 }],
      ['S', { rowStart: 0, rowEnd: 4, colStart: 4, colEnd: 12 }],
    ]);
  });
});

describe('drawRing', () => {
  test('닫힌 고리의 변을 두께 1로 그리면 둘레 픽셀만 칠한다', () => {
    const image = blankImage(10, 10);
    drawRing(image, [[2, 2], [6, 2], [6, 5], [2, 5], [2, 2]], RED, 1);
    const painted = paintedPixels(image, RED);
    assert.equal(painted.length, 2 * 5 + 2 * 2);
    assert.ok(painted.every(([x, y]) => x === 2 || x === 6 || y === 2 || y === 5));
  });

  test('열린 고리도 첫 점으로 돌아가 닫는다', () => {
    const open = blankImage(10, 10);
    const closed = blankImage(10, 10);
    drawRing(open, [[2, 2], [6, 2], [6, 5], [2, 5]], RED, 1);
    drawRing(closed, [[2, 2], [6, 2], [6, 5], [2, 5], [2, 2]], RED, 1);
    assert.deepEqual(open.data, closed.data);
  });

  test('대각선은 끝점을 포함해 빈틈 없이 이어진다', () => {
    const image = blankImage(10, 10);
    drawRing(image, [[1, 1], [7, 4]], RED, 1);
    const onLine = paintedPixels(image, RED).filter(([x, y]) => y <= x);
    assert.ok(onLine.some(([x, y]) => x === 1 && y === 1));
    assert.ok(onLine.some(([x, y]) => x === 7 && y === 4));
    for (let x = 1; x <= 7; x++) assert.ok(onLine.some(([px]) => px === x), `열 ${x}`);
  });

  test('두께 2는 오른쪽·아래로, 두께 3은 양쪽으로 한 칸씩 넓힌다', () => {
    const two = blankImage(10, 10);
    drawRing(two, [[2, 4], [6, 4]], RED, 2);
    assert.deepEqual(new Set(paintedPixels(two, RED).map(([, y]) => y)), new Set([4, 5]));
    const three = blankImage(10, 10);
    drawRing(three, [[2, 4], [6, 4]], RED, 3);
    assert.deepEqual(new Set(paintedPixels(three, RED).map(([, y]) => y)), new Set([3, 4, 5]));
  });

  test('그림 밖으로 나가는 변은 안쪽 부분만 칠하고 멈추지 않는다', () => {
    const image = blankImage(5, 5);
    drawRing(image, [[-3, 2], [8, 2]], RED, 1);
    assert.deepEqual(paintedPixels(image, RED), [[0, 2], [1, 2], [2, 2], [3, 2], [4, 2]]);
  });
});

describe('buildingsInBox, countJudgements, drawBuildings', () => {
  const box = { minE: 0, maxE: 100, minN: 0, maxN: 100 };
  const square = (e, n, size = 10) => [[[e, n], [e + size, n], [e + size, n + size], [e, n + size], [e, n]]];
  const buildings = [
    { id: 'in', rings: square(10, 10) },
    { id: 'edge', rings: square(95, 50) },
    { id: 'touch', rings: square(100, 50) },
    { id: 'out', rings: square(200, 200) },
    { id: 'masked', rings: square(40, 40) },
    { id: 'none', rings: square(60, 60) },
  ];

  test('상자와 넓이가 있게 겹치는 건물만 고른다', () => {
    assert.deepEqual(buildingsInBox(buildings, box).map((b) => b.id), ['in', 'edge', 'masked', 'none']);
  });

  test('경계 상자 중심이 상자 안인 건물을 판정별로 센다 (목록에 없으면 판정 없음)', () => {
    const index = new Map([['in', 'extracted'], ['edge', 'extracted'], ['masked', 'suspectedMasking']]);
    assert.deepEqual(countJudgements(buildingsInBox(buildings, box), box, index), { unjudged: 1, extracted: 1, insufficientSamples: 0, suspectedMasking: 1 });
  });

  test('판정 색으로 외곽선을 그리고, 보안 처리 의심을 맨 위에 그린다', () => {
    const colors = { unjudged: [1, 1, 1], extracted: [2, 2, 2], insufficientSamples: [3, 3, 3], suspectedMasking: [4, 4, 4] };
    const overlapping = [
      { id: 'masked', rings: square(10, 10) },
      { id: 'in', rings: square(10, 10) },
      { id: 'none', rings: square(40, 40) },
    ];
    const index = new Map([['in', 'extracted'], ['masked', 'suspectedMasking']]);
    const image = blankImage(100, 100);
    drawBuildings(image, box, 1, overlapping, index, colors, 1);
    assert.deepEqual(pixelAt(image, 10, 90), [4, 4, 4]);
    assert.deepEqual(pixelAt(image, 40, 60), [1, 1, 1]);
    assert.equal(paintedPixels(image, [2, 2, 2]).length, 0);
  });
});

describe('견본', () => {
  const doc = {
    meta: { paletteSeed: [[1, 2, 3], [4, 5, 6]] },
    colors: [{ id: 'a', rgb: [10, 20, 30], samples: 16 }, { id: 'b', rgb: [40, 50, 60], samples: 16 }],
  };

  test('윗줄은 팔레트 출발값, 아랫줄은 견본 건물 색을 주어진 순서로', () => {
    assert.deepEqual(swatchRows(doc, ['b', 'a']), [[[1, 2, 3], [4, 5, 6]], [[40, 50, 60], [10, 20, 30]]]);
  });

  test('색이 없는 견본 건물이면 멈춘다', () => {
    assert.throws(() => swatchRows(doc, ['a', 'zz']), /견본 건물 zz의 색이 roof-colors\.json에 없습니다/);
  });

  test('칸은 바탕 위 간격을 두고 왼쪽부터 놓인다', () => {
    const image = swatchImage([[RED], [BLUE, RED]], { block: 4, gap: 2, background: [9, 9, 9] });
    assert.equal(image.width, 2 + 2 * (4 + 2));
    assert.equal(image.height, 2 + 2 * (4 + 2));
    assert.deepEqual(pixelAt(image, 0, 0), [9, 9, 9]);
    assert.deepEqual(pixelAt(image, 2, 2), RED);
    assert.deepEqual(pixelAt(image, 5, 5), RED);
    assert.deepEqual(pixelAt(image, 8, 2), [9, 9, 9]);
    assert.deepEqual(pixelAt(image, 2, 8), BLUE);
    assert.deepEqual(pixelAt(image, 8, 8), RED);
    assert.equal(paintedPixels(image, RED).length, 32);
  });

  test('hexToRgb', () => {
    assert.deepEqual(hexToRgb(THEME.diagnostics.swatchBackground), [255, 255, 255]);
    assert.deepEqual(hexToRgb('#0a10ff'), [10, 16, 255]);
    assert.throws(() => hexToRgb('red'), /#rrggbb/);
  });
});
