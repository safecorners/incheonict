import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { THEME, themeCss } from '../src/theme.js';
import { nearestPaletteIndex } from '../src/color/oklab.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const THEME_FILE = join(SRC, 'theme.js');
const sourceFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sourceFiles(join(dir, e.name)) : /\.(js|html)$/.test(e.name) ? [join(dir, e.name)] : []));
const COLOR_LITERAL = /#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?(?![0-9a-zA-Z_-])|\b(?:rgba?|hsla?)\(|\b0x[0-9a-fA-F]{6}\b/;
const MATERIAL_NUMBER = /\b(?:opacity|roughness|metalness|emissiveIntensity|intensity)\s*:\s*[\d.]/;

function linesMatching(pattern, files) {
  return files.flatMap((file) => readFileSync(file, 'utf8').split('\n').flatMap((line, i) => (pattern.test(line) ? [`${file.slice(SRC.length)}:${i + 1}: ${line.trim().slice(0, 80)}`] : [])));
}

describe('THEME (완성 톤 A안)', () => {
  test('색·재질 값은 src/theme.js에만 있다 (나머지는 테마를 읽는다)', () => {
    const others = sourceFiles(SRC).filter((f) => f !== THEME_FILE);
    assert.deepEqual(linesMatching(COLOR_LITERAL, others), []);
    assert.deepEqual(linesMatching(MATERIAL_NUMBER, others.filter((f) => f.endsWith('.js'))), []);
  });

  test('index.html이 쓰는 var(--…)는 모두 테마가 정의한다', () => {
    const html = readFileSync(join(SRC, 'index.html'), 'utf8');
    const used = new Set([...html.matchAll(/var\(--([a-z0-9-]+)/g)].map((m) => m[1]));
    const setByScript = sourceFiles(SRC).filter((f) => f.endsWith('.js')).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/['"`]--([a-z0-9-]+)['"`]/g)].map((m) => m[1]));
    const defined = new Set([...Object.keys(THEME.css), ...setByScript]);
    assert.deepEqual([...used].filter((name) => !defined.has(name)), []);
  });

  test('themeCss는 css 값을 :root 사용자 속성으로 낸다', () => {
    const css = themeCss({ css: { ink: '#111111', 'grid-major': 'rgba(1, 2, 3, .5)' } });
    assert.equal(css, ':root{--ink:#111111;--grid-major:rgba(1, 2, 3, .5)}');
  });

  test('테마 css 값에 스타일을 끝낼 수 있는 글자가 없다', () => {
    for (const [name, value] of Object.entries(THEME.css)) assert.doesNotMatch(String(value), /[;{}<>]/, name);
  });

  test('장면 색(scene)은 모두 three가 읽는 #rrggbb 형식이다', () => {
    const leaves = (o, path = []) => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? leaves(v, [...path, k]) : [[[...path, k].join('.'), v]]));
    const colors = leaves(THEME.scene);
    assert.ok(colors.length > 15);
    for (const [path, v] of colors) assert.match(v, /^#[0-9a-f]{6}$/, path);
  });

  test('글래스 값은 CSS 변수로도 나간다 (흐림·채도·바탕 그라디언트·테두리·하이라이트)', () => {
    for (const name of ['glass-top', 'glass-bottom', 'glass-edge', 'glass-highlight', 'glass-shadow', 'glass-blur', 'glass-saturate']) assert.ok(THEME.css[name], name);
    assert.equal(THEME.css['glass-top'], `rgba(${THEME.glass.top.join(', ')})`);
    assert.equal(THEME.css['glass-bottom'], `rgba(${THEME.glass.bottom.join(', ')})`);
  });
});

const hexRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toLinear = (c8) => {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const over = ([r, g, b, a], backdrop) => [r, g, b].map((c, i) => a * c + (1 - a) * backdrop[i]);
const fromLinear = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const clamp01 = (v) => Math.min(1, Math.max(0, v));
function saturateMatrix([r, g, b], s) {
  return [
    (0.213 + 0.787 * s) * r + (0.715 - 0.715 * s) * g + (0.072 - 0.072 * s) * b,
    (0.213 - 0.213 * s) * r + (0.715 + 0.285 * s) * g + (0.072 - 0.072 * s) * b,
    (0.213 - 0.213 * s) * r + (0.715 - 0.715 * s) * g + (0.072 + 0.928 * s) * b,
  ].map(clamp01);
}
const saturatedInSrgb = (rgb, s) => saturateMatrix(rgb.map((c) => c / 255), s).map((c) => c * 255);
const saturatedInLinear = (rgb, s) => saturateMatrix(rgb.map(toLinear), s).map(fromLinear);
const BACKDROP_FILTER_VARIANTS = (rgb) => [saturatedInSrgb(rgb, THEME.glass.saturate), saturatedInLinear(rgb, THEME.glass.saturate)];
const rgbaOf = (css) => css.match(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/).slice(1).map(Number);
const AREA_COLORS = () => [
  ...Object.values(THEME.scene.facilities),
  ...Object.values(THEME.scene.map.road),
  THEME.scene.map.water,
  THEME.scene.map.ground,
  THEME.scene.map.outside,
  THEME.scene.buildings.face,
].map(hexRgb);
const PANEL_TEXT = ['ink', 'ink-muted', 'warn', 'link'];

describe('패널 글자 대비 (WCAG AA 4.5:1)', () => {
  test('글래스 바탕이 지도 면(뒤 채도 필터 적용) 어느 색 위에 있어도 패널 글자는 4.5:1 이상이다', () => {
    const backdrops = AREA_COLORS().flatMap(BACKDROP_FILTER_VARIANTS);
    for (const backdrop of backdrops) {
      for (const layer of ['top', 'bottom']) {
        const behind = over(THEME.glass[layer], backdrop);
        for (const name of PANEL_TEXT) {
          const ratio = contrast(hexRgb(THEME.css[name]), behind);
          assert.ok(ratio >= 4.5, `${name} on glass-${layer} over ${backdrop.map(Math.round)}: ${ratio.toFixed(2)}`);
        }
      }
    }
  });

  test('슬라이더 막대 안의 이름·값(ink)은 막대 바탕과 채운 부분을 겹친 위에서도 4.5:1 이상이다', () => {
    for (const backdrop of AREA_COLORS().flatMap(BACKDROP_FILTER_VARIANTS)) {
      const bar = over(rgbaOf(THEME.css['slider-track']), over(THEME.glass.bottom, backdrop));
      const filled = over(rgbaOf(THEME.css['slider-fill']), bar);
      assert.ok(contrast(hexRgb(THEME.css.ink), filled) >= 4.5, String(backdrop.map(Math.round)));
    }
  });

  test('«건물 색» 라디오의 제목(legend)과 이름은 글래스 위에서 4.5:1 이상이다 (index.html의 실제 색)', () => {
    const html = readFileSync(join(SRC, 'index.html'), 'utf8');
    const colorVar = (selector) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const body = html.match(new RegExp(`(?:^|[\\s}])${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
      return body.match(/(?:^|;)\s*color:\s*var\(--([a-z-]+)\)/)?.[1] ?? 'ink';
    };
    const radioText = [colorVar('#layers legend'), colorVar('#layers .roof-color .name')];
    assert.deepEqual(radioText, ['ink-muted', 'ink']);
    for (const backdrop of AREA_COLORS().flatMap(BACKDROP_FILTER_VARIANTS)) {
      for (const layer of ['top', 'bottom']) {
        const behind = over(THEME.glass[layer], backdrop);
        for (const name of radioText) {
          const ratio = contrast(hexRgb(THEME.css[name]), behind);
          assert.ok(ratio >= 4.5, `${name} on glass-${layer} over ${backdrop.map(Math.round)}: ${ratio.toFixed(2)}`);
        }
      }
    }
    for (const name of radioText) assert.ok(contrast(hexRgb(THEME.css[name]), hexRgb(THEME.css.hover)) >= 4.5, `${name} on hover`);
  });

  test('글래스를 끄거나 지원하지 않을 때의 불투명 바탕에서도 4.5:1 이상이다', () => {
    for (const name of PANEL_TEXT) assert.ok(contrast(hexRgb(THEME.css[name]), hexRgb(THEME.css.card)) >= 4.5, name);
  });
});

describe('큰 제목 글자 대비 (WCAG AA 4.5:1)', () => {
  test('제목(ink)은 지도 바탕(모눈종이, 완성 바탕, 땅, 바깥, 물, 건물 면) 어디 위에서도 4.5:1 이상이다', () => {
    const grounds = [THEME.css.paper, THEME.css.finish, THEME.scene.map.ground, THEME.scene.map.outside, THEME.scene.map.water, THEME.scene.buildings.face];
    for (const ground of grounds) {
      const ratio = contrast(hexRgb(THEME.css.ink), hexRgb(ground));
      assert.ok(ratio >= 4.5, `ink on ${ground}: ${ratio.toFixed(2)}`);
    }
  });
});

describe('원형 버튼 아이콘 대비 (WCAG 비글자 3:1)', () => {
  test('아이콘(ink)은 지도 면 위 글래스 바탕에서 3:1 이상이다', () => {
    for (const backdrop of AREA_COLORS().flatMap(BACKDROP_FILTER_VARIANTS)) {
      for (const layer of ['top', 'bottom']) {
        const ratio = contrast(hexRgb(THEME.css.ink), over(THEME.glass[layer], backdrop));
        assert.ok(ratio >= 3, `ink on glass-${layer} over ${backdrop.map(Math.round)}: ${ratio.toFixed(2)}`);
      }
    }
  });

  test('눌린 버튼(아이콘 card, 바탕 ink)도 3:1 이상이다', () => {
    assert.ok(contrast(hexRgb(THEME.css.card), hexRgb(THEME.css.ink)) >= 3);
  });
});

describe('지붕 색 확인 그림 (diagnostics)', () => {
  const SCRIPT_FILES = ['scripts/roof-overlay.mjs', 'scripts/ground-overlay.mjs', 'scripts/process/ground-colors.mjs', 'scripts/lib/png.mjs'].map((f) => fileURLToPath(new URL(`../${f}`, import.meta.url)));

  test('판정 색은 색 뽑음, 보안 처리 의심, 표본 부족, 판정 없음 네 이름이고 서로 다른 #rrggbb다', () => {
    const judgement = THEME.diagnostics.roofJudgement;
    assert.deepEqual(Object.keys(judgement).sort(), ['extracted', 'insufficientSamples', 'suspectedMasking', 'unjudged']);
    for (const [name, value] of Object.entries(judgement)) assert.match(value, /^#[0-9a-f]{6}$/, name);
    assert.equal(new Set(Object.values(judgement)).size, 4);
  });

  test('바닥 분류 색은 포장, 녹지, 숲, 흙 순서의 서로 다른 #rrggbb이고 외곽선 색도 #rrggbb다', () => {
    const ground = THEME.diagnostics.groundClass;
    assert.deepEqual(Object.keys(ground), ['paved', 'green', 'tree', 'bare']);
    for (const [name, value] of Object.entries(ground)) assert.match(value, /^#[0-9a-f]{6}$/, name);
    assert.equal(new Set(Object.values(ground)).size, 4);
    assert.match(THEME.diagnostics.groundOutline, /^#[0-9a-f]{6}$/);
  });

  test('그림 바탕 색(이미지 밖, 견본 바탕)도 #rrggbb다', () => {
    assert.match(THEME.diagnostics.outsideImage, /^#[0-9a-f]{6}$/);
    assert.match(THEME.diagnostics.swatchBackground, /^#[0-9a-f]{6}$/);
  });

  test('확인 그림 스크립트에는 색 리터럴이 없다 (테마를 읽는다)', () => {
    const lines = SCRIPT_FILES.flatMap((file) => readFileSync(file, 'utf8').split('\n').flatMap((line, i) => (COLOR_LITERAL.test(line) ? [`${file}:${i + 1}: ${line.trim().slice(0, 80)}`] : [])));
    assert.deepEqual(lines, []);
  });
});

describe('건물 색 (roofColor: 2안 팔레트와 벽 톤)', () => {
  const look = THEME.roofColor;

  test('팔레트는 서로 다른 #rrggbb 8색이다', () => {
    assert.equal(look.palette.length, 8);
    for (const value of look.palette) assert.match(value, /^#[0-9a-f]{6}$/);
    assert.equal(new Set(look.palette).size, 8);
  });

  test('벽 톤은 밝기를 흰색 쪽으로 35 % 올리고 채도를 절반으로 줄인다 (SPEC 출발값)', () => {
    assert.equal(look.wallLighten, 0.35);
    assert.equal(look.wallChroma, 0.5);
  });

  test('팔레트에 붉은 기와 계열이 있다 (차이나타운 견본 #b96c60이 붉은 색으로 붙는다)', () => {
    const [r, g, b] = hexRgb(look.palette[nearestPaletteIndex(hexRgb('#b96c60'), look.palette.map(hexRgb))]);
    assert.ok(r > g + 40 && r > b + 40, `${r},${g},${b}`);
  });
});
