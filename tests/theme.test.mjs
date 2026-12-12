import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { THEME, themeCss } from '../src/theme.js';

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
  test('글래스 바탕이 가장 어두운 지도 면 위에 있어도 패널 글자는 4.5:1 이상이다', () => {
    const darkest = AREA_COLORS().sort((a, b) => luminance(a) - luminance(b))[0];
    for (const layer of ['top', 'bottom']) {
      const behind = over(THEME.glass[layer], darkest);
      for (const name of PANEL_TEXT) {
        const ratio = contrast(hexRgb(THEME.css[name]), behind);
        assert.ok(ratio >= 4.5, `${name} on glass-${layer}: ${ratio.toFixed(2)}`);
      }
    }
  });

  test('슬라이더 막대 안의 이름·값(ink)은 채운 부분 위에서도 4.5:1 이상이다', () => {
    const darkest = AREA_COLORS().sort((x, y) => luminance(x) - luminance(y))[0];
    const [, r, g, bl, alpha] = THEME.css['slider-fill'].match(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/).map(Number);
    const behind = over([r, g, bl, alpha], over(THEME.glass.bottom, darkest));
    assert.ok(contrast(hexRgb(THEME.css.ink), behind) >= 4.5);
  });

  test('글래스를 끄거나 지원하지 않을 때의 불투명 바탕에서도 4.5:1 이상이다', () => {
    for (const name of PANEL_TEXT) assert.ok(contrast(hexRgb(THEME.css[name]), hexRgb(THEME.css.card)) >= 4.5, name);
  });
});

