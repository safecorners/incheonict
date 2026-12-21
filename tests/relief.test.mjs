import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { reliefNotice, reliefScale } from '../src/techniques/relief.js';

const appSource = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const every100m = Array.from({ length: 600 }, (_, i) => 100 * (i + 1));

describe('reliefScale (먼 화면에서 건물 높이를 키운다)', () => {
  test('8 km까지는 실제 높이다', () => {
    for (const distance_m of [150, 900, 7999, 8000]) assert.equal(reliefScale(distance_m), 1);
  });

  test('멀어질수록 커지고 3배를 넘지 않는다', () => {
    const scales = every100m.map(reliefScale);
    assert.ok(scales.every((s, i) => s >= 1 && s <= 3 && (i === 0 || s >= scales[i - 1])));
    assert.equal(reliefScale(20000), 3);
    assert.equal(reliefScale(80000), 3);
  });

  test('0.1배씩만 바뀌어 끊겨 보이지 않으면서, 그림자 지도를 프레임마다 다시 그리지 않는다', () => {
    const scales = every100m.map(reliefScale);
    for (const scale of scales) assert.ok(Math.abs(scale * 10 - Math.round(scale * 10)) < 1e-9);
    scales.slice(1).forEach((scale, i) => assert.ok(scale - scales[i] < 0.1 + 1e-9));
    assert.equal(new Set(scales).size, 21);
  });
});

describe('reliefNotice (높이를 키운 동안 적는 고지)', () => {
  test('키운 배율을 «높이 ×3»처럼 적고, 실제 높이면 적지 않는다', () => {
    assert.match(reliefNotice(3), /높이 ×3(?!\.)/);
    assert.match(reliefNotice(1.4), /높이 ×1\.4/);
    assert.equal(reliefNotice(1), null);
  });
});

describe('app.js 연결 (원경 부조)', () => {
  test('배율이 바뀌면 고지와 고른 건물의 붉은 실이 따라간다', () => {
    assert.match(appSource, /if \(buildingLayer\.relief\(\) === shownRelief\) return;[\s\S]*notices\.set\('relief', reliefNotice\(shownRelief\)\);\s*followSelectedBuilding\(\);/);
  });
});
