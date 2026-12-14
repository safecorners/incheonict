import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  ROOF_INSET_M, MIN_ROOF_SAMPLES, OUTLINE_STEP_M, WINDOW_MARGIN_PX,
  buildingPixelWindow, roofSamples, outlineSharpness, measureRoof,
} from '../scripts/lib/roof-sample.mjs';
import { ORTHO_PIXEL_SIZE_M } from '../scripts/lib/ngii-sheet.mjs';
import { srgbToOklab } from '../src/color/oklab.js';
import { pointInPolygon } from '../src/geo/polygon.js';

const ORIGIN = { e: 1000, n: 2000 };
const GROUND = [60, 60, 60];
const ROOF = [200, 180, 160];
const GREEN = [70, 150, 60];
const SHADOW = [8, 8, 8];

function squareRing(e0, n0, size, { clockwise = false, closed = true } = {}) {
  const ccw = [[e0, n0], [e0 + size, n0], [e0 + size, n0 + size], [e0, n0 + size]];
  const ring = clockwise ? [...ccw].reverse() : ccw;
  return closed ? [...ring, ring[0]] : ring;
}

function rectRing(e0, n0, width, height) {
  return [[e0, n0], [e0 + width, n0], [e0 + width, n0 + height], [e0, n0 + height], [e0, n0]];
}

function makeWindow({ rowStart = 0, colStart = 0, width, height }, paint) {
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const col = colStart + x;
      const row = rowStart + y;
      const e = ORIGIN.e + (col + 0.5) * ORTHO_PIXEL_SIZE_M;
      const n = ORIGIN.n - (row + 0.5) * ORTHO_PIXEL_SIZE_M;
      data.set(paint(e, n, col, row), (y * width + x) * 3);
    }
  }
  return { rowStart, colStart, width, height, data };
}

function insideBox(e, n, e0, n0, width, height) {
  return e > e0 && e < e0 + width && n > n0 && n < n0 + height;
}

function roofOnGround(e0, n0, size, roofPaint = () => ROOF) {
  return (e, n, col, row) => (insideBox(e, n, e0, n0, size, size) ? roofPaint(e, n, col, row) : GROUND);
}

function boxBlur(window, radius) {
  const { width, height, data } = window;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sums = [0, 0, 0];
      let count = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = Math.min(width - 1, Math.max(0, x + dx));
          const yy = Math.min(height - 1, Math.max(0, y + dy));
          for (let c = 0; c < 3; c++) sums[c] += data[(yy * width + xx) * 3 + c];
          count++;
        }
      }
      for (let c = 0; c < 3; c++) out[(y * width + x) * 3 + c] = Math.round(sums[c] / count);
    }
  }
  return { ...window, data: out };
}

function oklabDistance(p, q) {
  const a = srgbToOklab(p);
  const b = srgbToOklab(q);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

const SCENE = { width: 64, height: 64 };

describe('상수', () => {
  test('안쪽 1 m, 최소 표본 16개(0.25 m 픽셀 1 m²), 외곽선 점 간격 0.5 m, 창 여백 2 px', () => {
    assert.equal(ROOF_INSET_M, 1);
    assert.equal(MIN_ROOF_SAMPLES, 16);
    assert.equal(MIN_ROOF_SAMPLES * ORTHO_PIXEL_SIZE_M ** 2, 1);
    assert.equal(OUTLINE_STEP_M, 0.5);
    assert.equal(WINDOW_MARGIN_PX, 2);
  });
});

describe('buildingPixelWindow: 건물마다 읽을 픽셀 창', () => {
  test('외곽선 경계 상자를 덮는 픽셀에 사방 여백을 더한다 (끝 번호는 포함하지 않음)', () => {
    const rings = [squareRing(1002, 1988, 10)];
    assert.deepEqual(buildingPixelWindow(rings, ORIGIN, 2), { rowStart: 6, rowEnd: 51, colStart: 6, colEnd: 51 });
  });

  test('여백을 주지 않으면 WINDOW_MARGIN_PX를 쓴다', () => {
    const rings = [squareRing(1002, 1988, 10)];
    assert.deepEqual(buildingPixelWindow(rings, ORIGIN), buildingPixelWindow(rings, ORIGIN, WINDOW_MARGIN_PX));
  });

  test('픽셀 안쪽에 걸친 꼭짓점도 그 픽셀을 덮는다', () => {
    const rings = [rectRing(1002.1, 1988.1, 1, 1)];
    assert.deepEqual(buildingPixelWindow(rings, ORIGIN, 0), { rowStart: 43, rowEnd: 48, colStart: 8, colEnd: 13 });
  });

  test('원점에 붙은 건물은 0에서 자른다', () => {
    const rings = [squareRing(1000, 1990, 10)];
    const window = buildingPixelWindow(rings, ORIGIN, 3);
    assert.equal(window.rowStart, 0);
    assert.equal(window.colStart, 0);
  });

  test('구멍은 외곽선 안에 있으므로 창을 넓히지 않는다', () => {
    const outer = squareRing(1002, 1988, 10);
    const hole = squareRing(1006, 1992, 2);
    assert.deepEqual(buildingPixelWindow([outer, hole], ORIGIN, 2), buildingPixelWindow([outer], ORIGIN, 2));
  });
});

describe('roofSamples: 지붕 표본 픽셀', () => {
  const window = makeWindow(SCENE, roofOnGround(1002, 1988, 10));

  test('10 m 사각 건물의 1 m 안쪽 픽셀은 (10 − 2) / 0.25 = 32줄 × 32칸 = 1024개', () => {
    const result = roofSamples([squareRing(1002, 1988, 10)], ORIGIN, window);
    assert.equal(result.rule, 'inset');
    assert.equal(result.count, 1024);
    assert.equal(result.samples.length, 1024);
    assert.ok(result.samples.every((rgb) => rgb.join() === ROOF.join()), '안쪽 표본은 모두 지붕 색');
  });

  test('직사각형 건물도 가로·세로 따로 계산과 맞는다 (10 m × 6 m → 32 × 16 = 512)', () => {
    const result = roofSamples([rectRing(1002, 1988, 10, 6)], ORIGIN, window);
    assert.equal(result.count, 512);
  });

  test('시계 방향과 반시계 방향 외곽선, 닫힌 고리와 열린 고리가 같은 표본을 낸다', () => {
    const counts = [
      squareRing(1002, 1988, 10),
      squareRing(1002, 1988, 10, { clockwise: true }),
      squareRing(1002, 1988, 10, { closed: false }),
      squareRing(1002, 1988, 10, { clockwise: true, closed: false }),
    ].map((ring) => roofSamples([ring], ORIGIN, window).count);
    assert.deepEqual(counts, [1024, 1024, 1024, 1024]);
  });

  test('구멍 픽셀과 구멍 둘레 1 m 안 픽셀이 빠진다: 1024 − (16 × 16 − 모서리 4 × 3) = 780', () => {
    const outer = squareRing(1002, 1988, 10);
    const hole = squareRing(1006, 1992, 2, { clockwise: true });
    const result = roofSamples([outer, hole], ORIGIN, window);
    assert.equal(result.rule, 'inset');
    assert.equal(result.count, 780);
  });

  test('외곽선 안 전부를 쓸 때도 구멍 픽셀(8 × 8 = 64)은 빠진다: 1600 − 64 = 1536', () => {
    const outer = squareRing(1002, 1988, 10);
    const hole = squareRing(1006, 1992, 2);
    const result = roofSamples([outer, hole], ORIGIN, window, { insetM: 100 });
    assert.equal(result.rule, 'all');
    assert.equal(result.count, 1536);
  });

  test('안쪽 거리 0이면 외곽선 안 픽셀 전부가 안쪽 표본이다', () => {
    const result = roofSamples([squareRing(1002, 1988, 10)], ORIGIN, window, { insetM: 0 });
    assert.equal(result.rule, 'inset');
    assert.equal(result.count, 1600);
  });

  test('3 m 건물은 안쪽 픽셀이 딱 16개(4 × 4)라 «안쪽»이다', () => {
    const result = roofSamples([squareRing(1002, 1988, 3)], ORIGIN, window);
    assert.equal(result.rule, 'inset');
    assert.equal(result.count, MIN_ROOF_SAMPLES);
  });

  test('2.75 m 건물은 안쪽 픽셀이 9개(3 × 3)라 외곽선 안 전부(11 × 11 = 121)를 쓴다', () => {
    const result = roofSamples([squareRing(1002, 1988, 2.75)], ORIGIN, window);
    assert.equal(result.rule, 'all');
    assert.equal(result.count, 121);
  });

  test('1 m 건물은 안쪽 픽셀이 없고 외곽선 안 16개 전부를 쓴다', () => {
    const result = roofSamples([squareRing(1002, 1988, 1)], ORIGIN, window);
    assert.equal(result.rule, 'all');
    assert.equal(result.count, 16);
  });

  test('1 m × 0.75 m 건물은 12개뿐이라 «표본 부족»이다', () => {
    const result = roofSamples([rectRing(1002, 1988, 1, 0.75)], ORIGIN, window);
    assert.equal(result.rule, 'insufficient');
    assert.equal(result.count, 12);
  });

  test('픽셀 중심이 하나도 들지 않는 건물은 0개 «표본 부족»이다', () => {
    const result = roofSamples([rectRing(1002.01, 1988.01, 0.1, 0.1)], ORIGIN, window);
    assert.equal(result.rule, 'insufficient');
    assert.equal(result.count, 0);
  });

  test('창 밖 픽셀은 표본에 넣지 않는다', () => {
    const partial = makeWindow({ rowStart: 0, colStart: 0, width: 28, height: 64 }, roofOnGround(1002, 1988, 10));
    const result = roofSamples([squareRing(1002, 1988, 10)], ORIGIN, partial, { insetM: 0 });
    assert.equal(result.count, (28 - 8) * 40);
  });

  test('창이 원점에서 떨어져 있어도(rowStart, colStart) 같은 픽셀을 고른다', () => {
    const shifted = makeWindow({ rowStart: 5, colStart: 6, width: 50, height: 50 }, roofOnGround(1002, 1988, 10));
    const result = roofSamples([squareRing(1002, 1988, 10)], ORIGIN, shifted);
    assert.equal(result.count, 1024);
    assert.ok(result.samples.every((rgb) => rgb.join() === ROOF.join()));
  });

  test('표본은 창의 RGB를 그대로 읽는다', () => {
    const gradient = makeWindow(SCENE, (e, n, col, row) => [col, row, 7]);
    const result = roofSamples([squareRing(1002, 1988, 3)], ORIGIN, gradient);
    const expected = [];
    for (let row = 40; row < 44; row++) for (let col = 12; col < 16; col++) expected.push([col, row, 7]);
    assert.deepEqual(result.samples.map((rgb) => rgb.join()).sort(), expected.map((rgb) => rgb.join()).sort());
  });
});

describe('roofSamples: 기울어진 오목 다각형을 하나씩 따져 본 결과와 비교', () => {
  const outer = [[1001.3, 1986.2], [1013.7, 1985.1], [1014.6, 1991.9], [1008.2, 1992.4], [1009.1, 1998.8], [1002.4, 1997.6], [1001.3, 1986.2]];
  const hole = [[1004.1, 1988.3], [1006.9, 1988.9], [1005.2, 1991.7], [1004.1, 1988.3]];
  const rings = [outer, hole];
  const labelled = makeWindow(SCENE, (e, n, col, row) => [col, row, 0]);

  function distanceToRings(e, n) {
    let best = Infinity;
    for (const ring of rings) {
      for (let i = 0; i + 1 < ring.length; i++) {
        const [ae, an] = ring[i];
        const [be, bn] = ring[i + 1];
        const t = Math.max(0, Math.min(1, ((e - ae) * (be - ae) + (n - an) * (bn - an)) / ((be - ae) ** 2 + (bn - an) ** 2)));
        best = Math.min(best, Math.hypot(ae + t * (be - ae) - e, an + t * (bn - an) - n));
      }
    }
    return best;
  }

  function expectedPixels(keep) {
    const pixels = [];
    for (let row = 0; row < SCENE.height; row++) {
      for (let col = 0; col < SCENE.width; col++) {
        const e = ORIGIN.e + (col + 0.5) * ORTHO_PIXEL_SIZE_M;
        const n = ORIGIN.n - (row + 0.5) * ORTHO_PIXEL_SIZE_M;
        if (pointInPolygon([e, n], rings) && keep(e, n)) pixels.push(`${col},${row},0`);
      }
    }
    return pixels.sort();
  }

  const sampledPixels = (options) => roofSamples(rings, ORIGIN, labelled, options).samples.map((rgb) => rgb.join()).sort();

  test('외곽선 안 픽셀은 pointInPolygon으로 하나씩 고른 것과 같다', () => {
    const expected = expectedPixels(() => true);
    assert.ok(expected.length > 1000, `픽셀 ${expected.length}`);
    assert.deepEqual(sampledPixels({ insetM: 0 }), expected);
  });

  test('1 m 안쪽 픽셀은 모든 변까지 거리를 하나씩 잰 것과 같다', () => {
    const expected = expectedPixels((e, n) => distanceToRings(e, n) >= ROOF_INSET_M);
    assert.ok(expected.length > 500, `픽셀 ${expected.length}`);
    assert.deepEqual(sampledPixels(), expected);
  });
});

describe('outlineSharpness: 보안 처리 점수 (외곽선 위 밝기 기울기 평균)', () => {
  test('경계가 뚜렷한 지붕의 점수가 같은 이미지를 상자 흐림한 것보다 크다', () => {
    const textured = (e, n, col, row) => ((col + row) % 2 ? ROOF : [150, 130, 120]);
    const sharp = makeWindow(SCENE, roofOnGround(1002, 1988, 10, textured));
    const blurred = boxBlur(sharp, 6);
    const rings = [squareRing(1002, 1988, 10)];
    const sharpScore = outlineSharpness(rings, ORIGIN, sharp).score;
    const blurredScore = outlineSharpness(rings, ORIGIN, blurred).score;
    assert.ok(sharpScore > 3 * blurredScore, `뚜렷 ${sharpScore} > 3 × 흐림 ${blurredScore}`);
  });

  test('넓고 고른 지붕(안쪽 기울기 0)도 외곽선 경계가 뚜렷하면 점수가 높다', () => {
    const big = makeWindow({ width: 180, height: 180 }, roofOnGround(1005, 1960, 30));
    const outline = outlineSharpness([squareRing(1005, 1960, 30)], ORIGIN, big);
    const interior = outlineSharpness([squareRing(1010, 1965, 20)], ORIGIN, big);
    const edgeStep = (ROOF.reduce((s, v) => s + v, 0) - GROUND.reduce((s, v) => s + v, 0)) / 3;
    assert.equal(interior.score, 0);
    assert.ok(outline.score >= 0.9 * (edgeStep / 2), `점수 ${outline.score} ≥ 밝기 차 ${edgeStep} 절반의 90 %`);
    const blurred = outlineSharpness([squareRing(1005, 1960, 30)], ORIGIN, boxBlur(big, 6));
    assert.ok(outline.score > 3 * blurred.score, `뚜렷 ${outline.score} > 3 × 흐림 ${blurred.score}`);
  });

  test('밝기는 R, G, B 평균이고 기울기는 중앙 차분이다 (밝기 차 120인 경계 → 60)', () => {
    const scene = makeWindow(SCENE, (e) => (e < 1008 ? [0, 0, 0] : [120, 120, 120]));
    const result = outlineSharpness([[[1008, 1990], [1008, 1985]]], ORIGIN, scene);
    assert.equal(result.score, 60);
    const colored = makeWindow(SCENE, (e) => (e < 1008 ? [0, 0, 0] : [120, 0, 240]));
    assert.equal(outlineSharpness([[[1008, 1990], [1008, 1985]]], ORIGIN, colored).score, 60);
  });

  test('대각 방향 기울기는 두 축 성분의 크기(√(gx² + gy²))다', () => {
    const ramp = makeWindow({ width: 20, height: 44 }, (e, n, col, row) => [3 * col + 4 * row, 3 * col + 4 * row, 3 * col + 4 * row]);
    const result = outlineSharpness([squareRing(1002, 1990, 2)], ORIGIN, ramp);
    assert.equal(result.score, 5);
  });

  test('외곽선 0.5 m 간격 점: 10 m 사각형은 변마다 20점, 모두 80점', () => {
    const scene = makeWindow(SCENE, roofOnGround(1002, 1988, 10));
    assert.equal(outlineSharpness([squareRing(1002, 1988, 10)], ORIGIN, scene).points, 80);
    assert.equal(outlineSharpness([squareRing(1002, 1988, 10, { closed: false })], ORIGIN, scene).points, 80);
    assert.equal(outlineSharpness([squareRing(1002, 1988, 10)], ORIGIN, scene, { stepM: 1 }).points, 40);
  });

  test('구멍 고리의 변도 점수에 들어간다', () => {
    const scene = makeWindow(SCENE, roofOnGround(1002, 1988, 10));
    const result = outlineSharpness([squareRing(1002, 1988, 10), squareRing(1006, 1992, 2)], ORIGIN, scene);
    assert.equal(result.points, 80 + 16);
  });

  test('시계 방향과 반시계 방향 외곽선의 점수가 같다', () => {
    const scene = makeWindow(SCENE, roofOnGround(1002, 1988, 10));
    const ccw = outlineSharpness([squareRing(1002, 1988, 10)], ORIGIN, scene);
    const cw = outlineSharpness([squareRing(1002, 1988, 10, { clockwise: true })], ORIGIN, scene);
    assert.equal(ccw.points, cw.points);
    assert.ok(Math.abs(ccw.score - cw.score) < 1e-9);
  });

  test('창 밖 점은 건너뛴다', () => {
    const half = makeWindow({ width: 30, height: 64 }, roofOnGround(1002, 1988, 10));
    const result = outlineSharpness([squareRing(1002, 1988, 10)], ORIGIN, half);
    assert.ok(result.points > 0 && result.points < 80, `점 ${result.points}`);
    assert.ok(result.score > 0);
  });

  test('창 가장자리 픽셀에 떨어진 점은 이웃이 없어 건너뛴다', () => {
    const scene = makeWindow({ width: 40, height: 40 }, () => GROUND);
    assert.equal(outlineSharpness([[[1000, 1995], [1000, 1992]]], ORIGIN, scene).points, 0);
    assert.equal(outlineSharpness([[[1000.25, 1995], [1000.25, 1992]]], ORIGIN, scene).points, 12);
  });

  test('점이 하나도 창 안에 없으면 점수는 null이다', () => {
    const scene = makeWindow(SCENE, () => GROUND);
    assert.deepEqual(outlineSharpness([squareRing(1100, 1900, 10)], ORIGIN, scene), { score: null, points: 0 });
  });
});

describe('measureRoof: 건물 하나의 대표색과 점수', () => {
  test('지붕 일부가 검은 그림자이고 나머지가 녹색이면 대표색은 녹색 쪽이다', () => {
    const shadowed = (e, n) => (e < 1005 ? SHADOW : GREEN);
    const scene = makeWindow(SCENE, roofOnGround(1002, 1988, 10, shadowed));
    const result = measureRoof([squareRing(1002, 1988, 10)], ORIGIN, scene);
    assert.equal(result.rule, 'inset');
    assert.equal(result.samples, 1024);
    assert.ok(oklabDistance(result.rgb, GREEN) < 0.01, `대표색 ${result.rgb}`);
    assert.ok(oklabDistance(result.rgb, GREEN) < oklabDistance(result.rgb, SHADOW));
  });

  test('녹색에 작은 흔들림이 섞여도 대표색은 녹색 가까이에 있다', () => {
    const noisy = (e, n, col, row) => {
      if (e < 1005) return SHADOW;
      const jitter = ((col * 7 + row * 13) % 11) - 5;
      return GREEN.map((v) => v + jitter);
    };
    const scene = makeWindow(SCENE, roofOnGround(1002, 1988, 10, noisy));
    const { rgb } = measureRoof([squareRing(1002, 1988, 10)], ORIGIN, scene);
    assert.ok(oklabDistance(rgb, GREEN) < 0.02, `대표색 ${rgb}`);
  });

  test('결과에는 대표색, 표본 수, 규칙, 점수, 점수에 쓴 점 수가 있다', () => {
    const scene = makeWindow(SCENE, roofOnGround(1002, 1988, 10));
    const result = measureRoof([squareRing(1002, 1988, 10)], ORIGIN, scene);
    assert.deepEqual(Object.keys(result).sort(), ['rgb', 'rule', 'samples', 'score', 'scorePoints']);
    assert.deepEqual(result.rgb, ROOF);
    assert.equal(result.scorePoints, 80);
    assert.ok(result.score > 0);
  });

  test('«표본 부족»이면 대표색은 null이고 점수는 그대로 낸다', () => {
    const scene = makeWindow(SCENE, roofOnGround(1002, 1988, 10));
    const result = measureRoof([rectRing(1002, 1988, 1, 0.75)], ORIGIN, scene);
    assert.equal(result.rule, 'insufficient');
    assert.equal(result.rgb, null);
    assert.equal(result.samples, 12);
    assert.equal(typeof result.score, 'number');
  });

  test('선택값(insetM, stepM)을 표본과 점수에 넘긴다', () => {
    const scene = makeWindow(SCENE, roofOnGround(1002, 1988, 10));
    const result = measureRoof([squareRing(1002, 1988, 10)], ORIGIN, scene, { insetM: 0, stepM: 1 });
    assert.equal(result.samples, 1600);
    assert.equal(result.scorePoints, 40);
  });
});
