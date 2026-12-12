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
});
