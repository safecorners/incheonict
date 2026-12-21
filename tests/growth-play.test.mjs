import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { GROWTH_PLAY_MS, GROW_FLAG, PLAY_FROM_YEAR, createGrowthPlayer, growthStart, growthStep } from '../src/techniques/growth-play.js';
import { UNKNOWN_YEAR_PLATE_M, heightShare } from '../src/layers/growth.js';
import { PAGE_FLAGS, TECHNIQUES } from '../src/techniques/registry.js';
import { defaultState, parseFlags, reloadHref } from '../src/techniques/flags.js';

const LAST_YEAR = 2026;
const at = (progress) => growthStep(progress, LAST_YEAR);
const progresses = Array.from({ length: 101 }, (_, i) => i / 100);
const appSource = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

describe('growthStep (8초 동안 자라는 도시)', () => {
  test('1960년까지 지은 건물이 서 있는 도시에서 시작한다', () => {
    const { growth, year } = at(0);
    assert.equal(year, PLAY_FROM_YEAR);
    assert.equal(heightShare(growth, 1950, 10), 1);
    assert.equal(heightShare(growth, 1961, 10), 0);
    assert.deepEqual(growthStart(), growth);
  });

  test('건물마다 낮아지는 일 없이 올라가고, 끝나기 전에 모두 다 선다', () => {
    for (const year of [1961, 1985, 2010, LAST_YEAR]) {
      const shares = progresses.slice(0, -1).map((p) => heightShare(at(p).growth, year, 20));
      assert.ok(shares.every((s, i) => i === 0 || s >= shares[i - 1]), String(year));
      assert.equal(shares[0], 0);
      assert.equal(shares.at(-1), 1);
    }
  });

  test('연도를 모르는 건물은 판으로 있다가 마지막에 함께 올라가, 끝에서 한꺼번에 튀어 오르지 않는다', () => {
    const heights = progresses.slice(0, -1).map((p) => 12 * heightShare(at(p).growth, 0, 12));
    assert.ok(Math.abs(heights[50] - UNKNOWN_YEAR_PLATE_M) < 1e-9);
    assert.ok(heights.every((h, i) => i === 0 || h >= heights[i - 1]));
    assert.equal(heights.at(-1), 12);
  });

  test('화면에 적는 해는 되돌아가지 않고 마지막 해를 넘지 않으며, 끝나면 거르지 않는다', () => {
    const years = progresses.slice(0, -1).map((p) => at(p).year);
    assert.ok(years.every((y, i) => Number.isInteger(y) && y <= LAST_YEAR && (i === 0 || y >= years[i - 1])));
    assert.deepEqual(at(1), { growth: null, year: null });
  });
});

describe('createGrowthPlayer (재생과 멈춤)', () => {
  const setup = (duration_ms = GROWTH_PLAY_MS) => {
    const steps = [];
    const player = createGrowthPlayer({ lastYear: LAST_YEAR, duration_ms, onStep: (step) => steps.push(step) });
    return { player, steps };
  };

  test('누르기 전에는 아무 일도 하지 않는다', () => {
    const { player, steps } = setup();
    assert.equal(player.update(1000), false);
    assert.deepEqual(steps, []);
  });

  test('첫 프레임부터 8초를 재고, 끝나면 한 번 거르지 않는 상태를 알리고 멈춘다', () => {
    const { player, steps } = setup();
    assert.equal(GROWTH_PLAY_MS, 8000);
    player.play();
    assert.equal(player.update(50000), true);
    assert.equal(steps[0].year, PLAY_FROM_YEAR);
    assert.equal(steps[0].playing, true);
    player.update(54000);
    assert.equal(player.update(58000), true);
    assert.deepEqual(steps.at(-1), { growth: null, year: null, playing: false });
    assert.equal(player.update(58016), false);
    assert.equal(steps.length, 3);
  });

  test('멈추면 그 자리에 머물고, 다시 누르면 처음부터 자란다', () => {
    const { player, steps } = setup();
    player.play();
    player.update(0);
    player.update(4000);
    player.stop();
    assert.equal(player.playing(), false);
    assert.equal(player.update(4016), false);
    player.play();
    player.update(9000);
    assert.equal(steps.at(-1).year, PLAY_FROM_YEAR);
  });

  test('움직임을 줄이라는 설정이면(0 ms) 누르자마자 끝 상태만 알린다', () => {
    const { player, steps } = setup(0);
    player.play();
    assert.deepEqual(steps, [{ growth: null, year: null, playing: false }]);
    assert.equal(player.update(16), false);
  });
});

describe('?grow (자동 재생을 주소에 남긴다)', () => {
  test('기본은 직접 재생이고, ?grow=auto면 열 때 재생한다', () => {
    assert.equal(parseFlags('', PAGE_FLAGS).state.grow, 'manual');
    assert.equal(parseFlags('?grow=auto', PAGE_FLAGS).state.grow, 'auto');
    assert.deepEqual(parseFlags('?grow=auto', PAGE_FLAGS).unknown, []);
  });

  test('기법 패널에는 나오지 않고, 다른 플래그와 함께 주소에 남는다', () => {
    assert.ok(!TECHNIQUES.includes(GROW_FLAG) && PAGE_FLAGS.includes(GROW_FLAG));
    const state = { ...defaultState(PAGE_FLAGS), grow: 'auto', worker: false };
    assert.equal(reloadHref('https://example.test/map.html', state, PAGE_FLAGS), 'https://example.test/map.html?worker=off&grow=auto');
  });
});

describe('app.js 연결 (자라는 도시)', () => {
  test('움직임을 줄이라는 설정이면 애니메이션 시간이 0이다', () => {
    assert.match(appSource, /duration_ms: reducedMotion \? 0 : GROWTH_PLAY_MS/);
  });

  test('자동 재생은 첫 화면이 준비된 뒤에 시작하고, 측정 중에는 하지 않는다', () => {
    assert.match(appSource, /const growsOnOpen = techniques\.grow === 'auto' && !perfRun && !reducedMotion;/);
    assert.match(appSource, /perfMark\('ready'\);[\s\S]*if \(growsOnOpen\) growthPlayer\.play\(\);/);
  });

  test('자동 재생이면 건물 면이 처음부터 1960년 모습으로 나타나, 다 선 도시가 번쩍이지 않는다', () => {
    assert.match(appSource, /if \(growsOnOpen\) buildingLayer\.setGrowth\(growthStart\(\)\);[\s\S]*await buildingLayer\.fill\(/);
  });

  test('자라는 동안에는 현상을 시작하지 않고 가벼운 AO로 그린다', () => {
    assert.match(appSource, /const growing = growthPlayer\?\.update\(now\) \?\? false;/);
    assert.match(appSource, /moving: moving \|\| lightingUp \|\| growing,/);
    assert.match(appSource, /ao\.render\(\{ light: moving \|\| growing \}\)/);
  });
});
