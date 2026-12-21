import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { srgbToOklab, oklabToSrgb, medianColor, nearestPaletteIndex, wallTone, kMeansColors, oklchToLinear, linearToOklab } from '../src/color/oklab.js';

const BLACK = [0, 0, 0];
const WHITE = [255, 255, 255];
const RED = [255, 0, 0];
const GREEN = [0, 255, 0];
const BLUE = [0, 0, 255];
const PRIMARIES = [RED, GREEN, BLUE, [0, 255, 255], [255, 0, 255], [255, 255, 0]];
const GREYS = [1, 17, 64, 119, 128, 200, 254].map((v) => [v, v, v]);

function seededColors(count, seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state >>> 24;
  };
  return Array.from({ length: count }, () => [next(), next(), next()]);
}

const chromaOf = ([, a, b]) => Math.hypot(a, b);
const distanceOklab = (x, y) => {
  const [p, q] = [srgbToOklab(x), srgbToOklab(y)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};
const isByteTriple = (c) => c.length === 3 && c.every((v) => Number.isInteger(v) && v >= 0 && v <= 255);

describe('srgbToOklab·oklabToSrgb', () => {
  test('sRGB → OKLab → sRGB 왕복 오차는 채널마다 1 이하다 (검정, 흰색, 원색, 회색, 무작위 색)', () => {
    const colors = [BLACK, WHITE, ...PRIMARIES, ...GREYS, ...seededColors(500, 20261214)];
    for (const color of colors) {
      const back = oklabToSrgb(srgbToOklab(color));
      assert.ok(isByteTriple(back), String(back));
      for (let i = 0; i < 3; i++) assert.ok(Math.abs(back[i] - color[i]) <= 1, `${color} → ${back}`);
    }
  });

  test('흰색은 L = 1, 검정은 L = 0이고 둘 다 a, b ≈ 0이다', () => {
    const [wl, wa, wb] = srgbToOklab(WHITE);
    assert.ok(Math.abs(wl - 1) < 1e-4, String(wl));
    assert.ok(Math.abs(wa) < 1e-4 && Math.abs(wb) < 1e-4);
    assert.deepEqual(srgbToOklab(BLACK).map((v) => Math.abs(v) < 1e-12), [true, true, true]);
  });

  test('회색은 a, b ≈ 0이고 밝을수록 L이 크다', () => {
    let previousL = 0;
    for (const grey of GREYS) {
      const [l, a, b] = srgbToOklab(grey);
      assert.ok(Math.abs(a) < 1e-4 && Math.abs(b) < 1e-4, `${grey}: ${a}, ${b}`);
      assert.ok(l > previousL);
      previousL = l;
    }
  });

  test('원색은 Ottosson 공개 기준값과 1e-3 안에서 맞는다', () => {
    const references = [
      [RED, [0.62796, 0.22486, 0.12585]],
      [GREEN, [0.86644, -0.23389, 0.1795]],
      [BLUE, [0.45201, -0.03246, -0.31153]],
    ];
    for (const [color, expected] of references) {
      const actual = srgbToOklab(color);
      for (let i = 0; i < 3; i++) assert.ok(Math.abs(actual[i] - expected[i]) < 1e-3, `${color}: ${actual}`);
    }
  });

  test('oklabToSrgb는 범위 밖 OKLab을 0~255 정수로 자른다', () => {
    assert.deepEqual(oklabToSrgb([1.2, 0, 0]), WHITE);
    assert.deepEqual(oklabToSrgb([-0.1, 0, 0]), BLACK);
    assert.ok(isByteTriple(oklabToSrgb([0.7, 0.4, -0.4])));
  });
});

describe('medianColor (OKLab 채널별 중앙값)', () => {
  test('색 하나면 그 색이다', () => {
    assert.deepEqual(medianColor([[30, 120, 60]]), [30, 120, 60]);
  });

  test('소수의 그림자(검정) 표본이 섞여도 결과는 초록에 머문다', () => {
    const green = [70, 140, 60];
    const samples = [...Array(14).fill(green), ...Array(6).fill(BLACK)];
    const median = medianColor(samples);
    assert.ok(distanceOklab(median, green) < 0.01, String(median));
  });

  test('짝수 개면 가운데 두 값의 평균이다 (회색 두 개 → 그 사이 밝기)', () => {
    const [l] = srgbToOklab(medianColor([[100, 100, 100], [200, 200, 200]]));
    const expected = (srgbToOklab([100, 100, 100])[0] + srgbToOklab([200, 200, 200])[0]) / 2;
    assert.ok(Math.abs(l - expected) < 0.005);
  });

  test('표본 순서와 무관하다', () => {
    const samples = seededColors(41, 7);
    assert.deepEqual(medianColor(samples), medianColor([...samples].reverse()));
  });

  test('표본이 없으면 null이다', () => {
    assert.equal(medianColor([]), null);
  });
});

describe('nearestPaletteIndex', () => {
  test('OKLab 거리로 가장 가까운 팔레트 색의 번호를 고른다', () => {
    const palette = [WHITE, RED, GREEN, BLUE, BLACK];
    assert.equal(nearestPaletteIndex([230, 40, 30], palette), 1);
    assert.equal(nearestPaletteIndex([20, 30, 200], palette), 3);
    assert.equal(nearestPaletteIndex([240, 240, 235], palette), 0);
  });

  test('sRGB 거리와 OKLab 거리가 다르면 OKLab 거리를 따른다', () => {
    const color = [0, 0, 120];
    const palette = [BLACK, [40, 40, 255]];
    const srgbSquared = (p) => p.reduce((s, v, i) => s + (v - color[i]) ** 2, 0);
    assert.ok(srgbSquared(palette[0]) < srgbSquared(palette[1]));
    assert.ok(distanceOklab(color, palette[1]) < distanceOklab(color, palette[0]));
    assert.equal(nearestPaletteIndex(color, palette), 1);
  });

  test('거리가 같으면 앞 번호를 고른다', () => {
    assert.equal(nearestPaletteIndex(RED, [GREEN, RED, RED]), 1);
    assert.equal(nearestPaletteIndex([128, 128, 128], [[128, 128, 128], [128, 128, 128]]), 0);
  });

  test('팔레트가 비면 -1이다', () => {
    assert.equal(nearestPaletteIndex(RED, []), -1);
  });
});

describe('wallTone', () => {
  const COLORS = [BLACK, WHITE, ...PRIMARIES, ...GREYS, ...seededColors(300, 99)];

  test('lighten 0, chroma 1이면 원래 색이다', () => {
    for (const color of COLORS) assert.deepEqual(wallTone(color, { lighten: 0, chroma: 1 }), color);
  });

  test('밝기는 원래 이상, 채도는 원래 이하이고 결과는 0~255 정수다', () => {
    for (const options of [{ lighten: 0.35, chroma: 0.5 }, { lighten: 0.1, chroma: 0.9 }, { lighten: 1, chroma: 0 }]) {
      for (const color of COLORS) {
        const tone = wallTone(color, options);
        assert.ok(isByteTriple(tone), `${color} → ${tone}`);
        const [before, after] = [srgbToOklab(color), srgbToOklab(tone)];
        assert.ok(after[0] >= before[0] - 0.005, `밝기 ${color} → ${tone}`);
        assert.ok(chromaOf(after) <= chromaOf(before) + 0.005, `채도 ${color} → ${tone}`);
      }
    }
  });

  test('L은 흰색 쪽으로 lighten 비율만큼, a·b는 chroma 배로 간다', () => {
    const color = [180, 60, 40];
    const [l, a, b] = srgbToOklab(color);
    const [tl, ta, tb] = srgbToOklab(wallTone(color, { lighten: 0.35, chroma: 0.5 }));
    assert.ok(Math.abs(tl - (l + (1 - l) * 0.35)) < 0.005);
    assert.ok(Math.abs(ta - a * 0.5) < 0.005);
    assert.ok(Math.abs(tb - b * 0.5) < 0.005);
  });

  test('lighten 1, chroma 0이면 흰색이다', () => {
    assert.deepEqual(wallTone([90, 30, 160], { lighten: 1, chroma: 0 }), WHITE);
  });
});

describe('kMeansColors (고정 시드 k-평균)', () => {
  const twoGroups = [
    ...seededColors(40, 3).map(([r, g, b]) => [200 + (r % 20), 40 + (g % 20), 30 + (b % 20)]),
    ...seededColors(40, 4).map(([r, g, b]) => [40 + (r % 20), 150 + (g % 20), 50 + (b % 20)]),
  ];

  test('같은 입력·시드면 같은 결과다', () => {
    const colors = seededColors(400, 11);
    assert.deepEqual(kMeansColors(colors, { k: 8, seed: 42 }), kMeansColors(colors, { k: 8, seed: 42 }));
  });

  test('중심은 k개이고 모두 0~255 정수다', () => {
    const centers = kMeansColors(seededColors(400, 11), { k: 8, seed: 1 });
    assert.equal(centers.length, 8);
    for (const center of centers) assert.ok(isByteTriple(center), String(center));
  });

  test('뚜렷한 두 무리는 각 무리 가운데로 모인다', () => {
    const centers = kMeansColors(twoGroups, { k: 2, seed: 5 });
    assert.equal(centers.length, 2);
    const groupMedians = [medianColor(twoGroups.slice(0, 40)), medianColor(twoGroups.slice(40))];
    for (const expected of groupMedians) assert.ok(centers.some((c) => distanceOklab(c, expected) < 0.03), `${expected} 근처 중심 없음: ${JSON.stringify(centers)}`);
  });

  test('서로 다른 점이 k보다 적으면 있는 만큼만 돌려준다', () => {
    const centers = kMeansColors([RED, GREEN, RED, BLUE, GREEN], { k: 8, seed: 1 });
    assert.equal(centers.length, 3);
    assert.deepEqual([...centers].sort(), [RED, GREEN, BLUE].sort());
  });

  test('점이 없으면 빈 배열이다', () => {
    assert.deepEqual(kMeansColors([], { k: 8, seed: 1 }), []);
  });
});

describe('oklchToLinear · linearToOklab (8비트로 자르지 않는 변환)', () => {
  test('명도 L의 무채색은 선형 값이 모두 L³이다', () => {
    for (const lightness of [0.2, 0.9, 1]) for (const channel of oklchToLinear([lightness, 0, 0])) assert.ok(Math.abs(channel - lightness ** 3) < 1e-6);
  });

  test('명도, 채도, 색상각이 왕복한다', () => {
    for (const [lightness, chroma, hue_deg] of [[0.9, 0.022, 80], [0.97, 0.004, 250], [0.6, 0.1, 320]]) {
      const [l, a, b] = linearToOklab(oklchToLinear([lightness, chroma, hue_deg]));
      assert.ok(Math.abs(l - lightness) < 1e-6);
      assert.ok(Math.abs(Math.hypot(a, b) - chroma) < 1e-6);
      assert.ok(Math.abs((((Math.atan2(b, a) * 180) / Math.PI + 360) % 360) - hue_deg) < 1e-2);
    }
  });

  test('80°는 붉은 기가 많은 따뜻한 색, 250°는 푸른 기가 많은 차가운 색이다', () => {
    const [warmRed, , warmBlue] = oklchToLinear([0.9, 0.022, 80]);
    const [coldRed, , coldBlue] = oklchToLinear([0.97, 0.004, 250]);
    assert.ok(warmRed > warmBlue && coldBlue > coldRed);
  });
});
