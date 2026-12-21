import { beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { FIRST_YEAR, WHOLE_DAY_NOTICE, clockText, createSunDial, lastYearOf, skylineShape, standingBy, yearNotice } from '../src/ui/sun-dial.js';
import { DEFAULT_SUN_MINUTES, SUN_DAY } from '../src/geo/sun.js';
import { FakeElement, installFakeDocument } from './fixtures/fake-dom.mjs';

const appSource = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const YEARS = { byYear: new Map([[1881, 1], [1950, 9], [1985, 40], [2026, 50]]), unknown: 73836 };

describe('다이얼에 적는 글', () => {
  test('시각은 24시간 두 자리로 적는다', () => {
    assert.equal(clockText(480), '08:00');
    assert.equal(clockText(13 * 60 + 40), '13:40');
  });

  test('어느 해까지의 건물 수는 그 해를 포함해 앞선 해를 모두 더한 것이다', () => {
    assert.equal(standingBy(YEARS, 1880), 0);
    assert.equal(standingBy(YEARS, 1949), 1);
    assert.equal(standingBy(YEARS, 1985), 50);
    assert.equal(standingBy(YEARS, 2026), 100);
  });

  test('마지막 해는 자료에서 온다', () => {
    assert.equal(lastYearOf(YEARS), 2026);
  });

  test('연도를 고르면 헐린 건물은 자료에 없다는 뜻이 드러나는 말로 적고, 연도 모름을 함께 적는다', () => {
    assert.equal(yearNotice(YEARS, 1985), '1985년까지 지어져 지금도 서 있는 건물 50동 · 연도 모름 73,836동(낮은 판)');
  });
});

describe('skylineShape (연도별 건수를 도시 윤곽으로)', () => {
  const points = (shape) => shape.match(/^polygon\((.*)\)$/)[1].split(', ').map((p) => p.split(' ').map((v) => Number.parseFloat(v)));

  test('가장 많은 해가 꼭대기에 닿고, 나머지는 건수에 비례한다', () => {
    const heights = points(skylineShape(new Map([[2000, 10], [2001, 40], [2002, 0]]), 2000, 2002)).slice(1, -1).map(([, y]) => 100 - y);
    assert.deepEqual(heights, [25, 25, 100, 100, 0, 0]);
  });

  test('첫해 이전의 건수는 첫해에 모아 하나도 버리지 않는다', () => {
    const [, [, top]] = points(skylineShape(new Map([[1881, 5], [1900, 5], [1901, 10]]), 1900, 1901));
    assert.equal(top, 0);
  });

  test('윤곽은 왼쪽 아래에서 시작해 오른쪽 아래에서 끝나고, 뒤로 돌아가지 않는다', () => {
    const shape = points(skylineShape(YEARS.byYear, FIRST_YEAR, 2026));
    assert.deepEqual([shape[0], shape.at(-1)], [[0, 100], [100, 100]]);
    shape.forEach(([x], i) => assert.ok(i === 0 || x >= shape[i - 1][0]));
  });
});

describe('createSunDial (하루와 연도 다이얼)', () => {
  let root;
  let calls;
  let dial;
  beforeEach(() => {
    installFakeDocument();
    root = new FakeElement('section');
    calls = [];
    dial = createSunDial(root, { years: YEARS, onMinutes: (v) => calls.push(['minutes', v]), onYear: (v) => calls.push(['year', v]) });
  });
  const ranges = () => root.descendants().filter((e) => e.type === 'range');
  const move = (range, value) => {
    range.value = value;
    range.dispatch('input');
  };
  const textOf = (className) => root.descendants().find((e) => e.className.split(' ').includes(className)).textContent;

  test('다이얼 둘은 브라우저의 range라 키보드로 움직이고, 이름표와 이어져 있다', () => {
    const [time, year] = ranges();
    assert.deepEqual([time.min, time.max, time.step, time.value], [String(SUN_DAY.from_min), String(SUN_DAY.to_min), '10', String(DEFAULT_SUN_MINUTES)]);
    assert.deepEqual([year.min, year.max, year.step, year.value], [String(FIRST_YEAR), '2026', '1', '2026']);
    const named = root.descendants().filter((e) => e.tagName === 'LABEL' && e.getAttribute('for'));
    assert.deepEqual(named.map((l) => l.getAttribute('for')), [time.getAttribute('id'), year.getAttribute('id')]);
  });

  test('시각을 움직이면 바로 알리고, 읽어 줄 글과 보이는 글이 함께 바뀐다', () => {
    const [time] = ranges();
    assert.equal(time.getAttribute('aria-valuetext'), '10월 20일 10시 0분');
    move(time, 870);
    assert.deepEqual(calls, [['minutes', 870]]);
    assert.equal(time.getAttribute('aria-valuetext'), '10월 20일 14시 30분');
    assert.equal(textOf('time-value'), '10월 20일 14:30');
  });

  test('연도를 움직이면 그 해를 알리고, 서 있는 건물 수와 연도 모름을 읽어 주고 적는다', () => {
    const [, year] = ranges();
    move(year, 1985);
    assert.deepEqual(calls, [['year', 1985]]);
    assert.equal(year.getAttribute('aria-valuetext'), yearNotice(YEARS, 1985));
    assert.equal(textOf('year-value'), '1985년까지');
    assert.equal(textOf('year-note'), yearNotice(YEARS, 1985));
  });

  test('끝까지 밀면 거르지 않는다 (연도 모름도 원래 높이로 선다)', () => {
    const [, year] = ranges();
    move(year, 1985);
    move(year, 2026);
    assert.deepEqual(calls.at(-1), ['year', null]);
    assert.equal(textOf('year-value'), '모든 해');
    assert.equal(year.getAttribute('aria-valuetext'), '모든 해의 건물 100동 · 연도 모름 73,836동');
  });

  test('고른 해가 윤곽에서 어디인지 막대의 채움으로 보인다', () => {
    const skyline = root.descendants().find((e) => e.className === 'skyline');
    assert.equal(skyline.getAttribute('aria-hidden'), 'true');
    move(ranges()[1], 1963);
    assert.match(skyline.getAttribute('style'), /--at: 50%/);
  });

  test('값은 다이얼이 읽어 주므로 보이는 글은 따로 읽어 주지 않는다 (output은 저절로 실시간 영역이 된다)', () => {
    const outputs = root.descendants().filter((e) => e.tagName === 'OUTPUT');
    assert.deepEqual(outputs.map((e) => e.getAttribute('aria-live')), ['off', 'off']);
  });

  test('자라는 동안 같은 해를 프레임마다 받아도 글을 다시 쓰지 않는다', () => {
    dial.showYear(1985);
    const note = root.descendants().find((e) => e.className === 'year-note');
    let written = 0;
    Object.defineProperty(note, 'textContent', { set() { written++; }, get: () => '' });
    dial.showYear(1985);
    assert.equal(written, 0);
    dial.showYear(1986);
    assert.equal(written, 1);
  });

  test('밖에서 해를 바꿔도 다이얼과 글이 따라가되 되알리지 않는다', () => {
    dial.showYear(1950);
    assert.equal(ranges()[1].value, '1950');
    assert.equal(textOf('year-value'), '1950년까지');
    assert.deepEqual(calls, []);
    dial.showYear(null);
    assert.equal(textOf('year-value'), '모든 해');
  });
});

describe('createSunDial: 자라는 도시', () => {
  function setup(options = {}) {
    installFakeDocument();
    const root = new FakeElement('section');
    const calls = [];
    const dial = createSunDial(root, { years: YEARS, onMinutes() {}, onYear() {}, onPlay: (on) => calls.push(['play', on]), onAutoPlay: (on) => calls.push(['auto', on]), ...options });
    const button = root.descendants().find((e) => e.className === 'grow-play');
    const box = root.descendants().find((e) => e.dataset.sun === 'grow-auto');
    return { root, calls, dial, button, box };
  }

  test('재생 단추를 누르면 재생을 알리고, 재생 중이면 멈춤 단추가 된다', () => {
    const { calls, dial, button } = setup();
    assert.equal(button.textContent, '자라는 도시 재생');
    button.click();
    dial.showPlaying(true);
    assert.equal(button.textContent, '멈춤');
    button.click();
    dial.showPlaying(false);
    assert.equal(button.textContent, '자라는 도시 재생');
    assert.deepEqual(calls, [['play', true], ['play', false]]);
  });

  test('열 때마다 재생할지 고르는 상자는 기본으로 꺼져 있고, 바꾸면 알린다', () => {
    const { calls, box } = setup();
    assert.equal(box.checked, false);
    box.click();
    box.click();
    assert.deepEqual(calls, [['auto', true], ['auto', false]]);
    assert.equal(setup({ autoPlay: true }).box.checked, true);
  });

  test('움직임을 줄이라는 설정이면 애니메이션을 건너뛴다고 적는다', () => {
    const skipped = '움직임 줄이기 설정이라 애니메이션을 건너뜁니다';
    assert.ok(!setup().root.textContent.includes(skipped));
    assert.ok(setup({ skipsMotion: true }).root.textContent.includes(skipped));
  });
});

describe('createSunDial: 하루 노출', () => {
  function setup() {
    installFakeDocument();
    const root = new FakeElement('section');
    const calls = [];
    const dial = createSunDial(root, { years: YEARS, onMinutes() {}, onYear() {}, onWholeDay: (on) => calls.push(on) });
    const box = root.descendants().find((e) => e.dataset.sun === 'whole-day');
    return { root, calls, dial, box };
  }

  test('처음에는 꺼져 있고, 바꾸면 알린다', () => {
    const { calls, box } = setup();
    assert.equal(box.checked, false);
    box.click();
    box.click();
    assert.deepEqual(calls, [true, false]);
  });

  test('현상이나 그림자가 꺼져 있으면 고를 수 없고, 까닭을 적는다', () => {
    const { root, dial, box } = setup();
    dial.allowWholeDay(false);
    assert.equal(box.disabled, true);
    const why = root.descendants().find((e) => e.className === 'day-note');
    assert.equal(why.hidden, false);
    assert.equal(why.textContent, '그림자와 현상을 켜야 쓸 수 있습니다');
    dial.allowWholeDay(true);
    assert.deepEqual([box.disabled, why.hidden], [false, true]);
  });

  test('고지는 지형을 넣지 않았고 일조권 판정에 쓸 수 없다고 밝힌다', () => {
    assert.match(WHOLE_DAY_NOTICE, /지형 미반영 · 일조권 판정에 쓸 수 없음/);
    assert.match(WHOLE_DAY_NOTICE, /08~16시/);
  });
});

describe('createSunDial: 엽서', () => {
  test('엽서 단추를 누르면 알리고, 찍기를 기다리는 동안에는 까닭을 적고 다시 눌리지 않는다', () => {
    installFakeDocument();
    const root = new FakeElement('section');
    let pressed = 0;
    const dial = createSunDial(root, { years: YEARS, onMinutes() {}, onYear() {}, onPostcard: () => { pressed++; } });
    const button = root.descendants().find((e) => e.className === 'postcard');
    assert.equal(button.textContent, '엽서로 저장 (PNG)');
    button.click();
    assert.equal(pressed, 1);
    dial.showPostcardWaiting(true);
    assert.equal(button.disabled, true);
    assert.equal(button.textContent, '화면이 완성되면 저장합니다…');
    dial.showPostcardWaiting(false);
    assert.deepEqual([button.disabled, button.textContent], [false, '엽서로 저장 (PNG)']);
  });
});

describe('app.js 연결 (하루 노출)', () => {
  test('켜져 있는 동안에만 고지를 보이고, 켜고 끌 때 현상을 처음부터 다시 한다', () => {
    const body = appSource.match(/function applyWholeDay\(\) \{[\s\S]*?\n\}/)[0];
    for (const line of [/const on = wholeDayShown\(\);/, /sunlight\.setWholeDay\(on\);/, /notices\.set\('day', on \? WHOLE_DAY_NOTICE : null\);/, /redevelop\(\);/]) assert.match(body, line);
  });

  test('그림자나 현상을 끄면 하루 노출도 함께 물러난다', () => {
    assert.match(appSource, /for \(const id of \['shadow', 'develop'\]\)[\s\S]*?applyWholeDay\(\);/);
  });
});

describe('app.js 연결 (해 다이얼)', () => {
  test('시각을 바꾸면 빛을 옮기고 현상을 처음부터 다시 한다', () => {
    assert.match(appSource, /onMinutes\(minutes\) \{\s*sunlight\.setMinutes\(minutes\);\s*redevelop\(\);/);
  });

  test('연도를 바꾸면 건물을 세우고, 그림자를 다시 그리게 하고, 현상을 처음부터 다시 한다', () => {
    const body = appSource.match(/function growBuildings\([^)]*\) \{[\s\S]*?\n\}/)[0];
    for (const call of [/buildingLayer\.setGrowth\(growth\)/, /sunShadow\.invalidate\(\)/, /redevelop\(\)/, /followSelectedBuilding\(\)/]) assert.match(body, call);
  });
});
