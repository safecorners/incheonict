import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { composePostcard, createShutter, postcardLayout, postcardName, postcardText, savePostcard, wrapAtDots } from '../src/ui/postcard.js';
import { creditSummaryText } from '../src/ui/credits.js';
import { WHOLE_DAY_NOTICE } from '../src/ui/sun-dial.js';
import { THEME } from '../src/theme.js';

const SOURCES = [
  { id: 'a', included: true, referenceDate: '2025-08-25' },
  { id: 'b', included: true, referenceDate: '2026-12-09' },
];
const appSource = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const CHAR_PX = 10;
const widthOf = (text) => text.length * CHAR_PX;
const text = (over = {}) => postcardText({ scene: '구월동', minutes: 600, notices: [], sources: SOURCES, ...over });

describe('postcardText (엽서에 적는 글)', () => {
  test('제목, 장면과 해 시각, 출처와 기준일이 들어간다', () => {
    const { title, place, credit } = text();
    assert.equal(title, 'INCHEON');
    assert.equal(place, '구월동 · 10월 20일 10:00');
    assert.equal(credit, creditSummaryText(SOURCES));
    assert.match(credit, /© OpenStreetMap · ⓒ 브이월드 · 공공데이터포털 · 기준 2025-08-25~2026-12-09/);
  });

  test('장면에서 벗어났으면 «인천», 하루 노출이면 시각 없이 날짜만 적는다', () => {
    assert.equal(text({ scene: null }).place, '인천 · 10월 20일 10:00');
    assert.equal(text({ minutes: null }).place, '구월동 · 10월 20일');
  });

  test('화면에 떠 있던 고지를 그대로 옮긴다', () => {
    assert.deepEqual(text({ notices: [WHOLE_DAY_NOTICE, '높이 ×3'] }).notices, [WHOLE_DAY_NOTICE, '높이 ×3']);
  });
});

describe('postcardName (파일 이름)', () => {
  test('장면과 시각이 드러나는 영문 이름이다', () => {
    assert.equal(postcardName({ scene: 'guwol', minutes: 600 }), 'incheon-guwol-1000.png');
    assert.equal(postcardName({ scene: null, minutes: null }), 'incheon.png');
  });
});

describe('wrapAtDots (긴 줄은 « · »에서 나눈다)', () => {
  test('폭 안에 들면 한 줄이고, 넘치면 항목 사이에서만 나뉜다', () => {
    assert.deepEqual(wrapAtDots('가나 · 다라 · 마바', 200, widthOf), ['가나 · 다라 · 마바']);
    assert.deepEqual(wrapAtDots('가나 · 다라 · 마바', 80, widthOf), ['가나 · 다라', '마바']);
  });

  test('한 항목이 폭보다 길어도 버리지 않는다', () => {
    assert.deepEqual(wrapAtDots('아주 긴 항목 하나 · 나', 40, widthOf), ['아주 긴 항목 하나', '나']);
  });
});

describe('postcardLayout (그림 둘레의 흰 여백과 글 자리)', () => {
  const layoutOf = (width, height, over) => postcardLayout({ width, height, text: text(over), widthOf: (line, font_px) => (line.length * font_px) / 2 });

  test('그림은 줄이거나 자르지 않고 여백 안에 그대로 놓인다', () => {
    const { image, width, height } = layoutOf(2880, 1626);
    assert.deepEqual([image.width, image.height], [2880, 1626]);
    assert.equal(width, 2880 + 2 * image.x);
    assert.ok(image.y === image.x && height > image.y + 1626);
  });

  test('모든 글은 그림 아래에 있고, 서로 겹치지 않으며, 종이 안에 든다', () => {
    for (const [w, h] of [[2880, 1626], [750, 1624], [640, 1136], [320, 568]]) {
      const { image, lines, width, height } = layoutOf(w, h, { notices: [WHOLE_DAY_NOTICE, '1985년까지 지어져 지금도 서 있는 건물 64,000동 · 연도 모름 73,836동(낮은 판)'] });
      let above = image.y + image.height;
      for (const line of lines) {
        assert.ok(line.y - line.font_px >= above, `${w}: ${line.text}`);
        assert.ok(line.x === image.x && line.x + (line.text.length * line.font_px) / 2 <= width, `${w}: ${line.text}`);
        above = line.y;
      }
      assert.ok(above < height);
    }
  });

  test('출처와 기준일은 좁은 그림에서도 빠지지 않고 다 적힌다', () => {
    const { lines } = layoutOf(640, 1136);
    const written = lines.map((line) => line.text).join(' · ');
    for (const part of creditSummaryText(SOURCES).split(' · ')) assert.ok(written.includes(part), part);
  });
});

function fakeCanvas() {
  const drawn = [];
  const context = {
    fillRect: (...box) => drawn.push({ rect: box, fill: context.fillStyle }),
    drawImage: (picture, ...at) => drawn.push({ picture, at }),
    fillText: (line, x, y) => drawn.push({ line, x, y, fill: context.fillStyle, font: context.font }),
    measureText: (line) => ({ width: line.length * 6 }),
  };
  return { width: 0, height: 0, drawn, getContext: () => context };
}

describe('composePostcard (화면을 옮겨 그린다)', () => {
  test('흰 종이 위에 배경색, 지도, 글 순서로 그린다 (지도 캔버스는 바탕이 투명하다)', () => {
    const picture = { width: 1000, height: 600 };
    const card = composePostcard(picture, text(), { createCanvas: fakeCanvas });
    const [paper, ground, map, ...lines] = card.drawn;
    assert.deepEqual([paper.rect, paper.fill], [[0, 0, card.width, card.height], THEME.css.card]);
    assert.deepEqual([ground.rect.slice(2), ground.fill], [[1000, 600], THEME.scene.finish]);
    assert.equal(map.picture, picture);
    assert.deepEqual(map.at, ground.rect.slice(0, 2));
    assert.ok(lines.length >= 3 && lines.every((l) => typeof l.line === 'string'));
    assert.deepEqual(new Set(lines.map((l) => l.fill)), new Set([THEME.css.ink, THEME.css['ink-muted']]));
  });
});

describe('createShutter (완성된 화면이 그려진 바로 그 프레임에 찍는다)', () => {
  function setup({ phase = 'moving', available = true } = {}) {
    const state = { phase, available };
    const redrawn = [];
    const develop = { phase: () => state.phase, available: () => state.available, redraw: () => redrawn.push(state.phase) };
    const taken = [];
    const shutter = createShutter({ develop, take: () => taken.push(state.phase) });
    const frame = (moving = false) => {
      const opened = shutter.open(moving);
      if (opened) shutter.take();
    };
    return { state, redrawn, taken, shutter, frame };
  }

  test('누르지 않으면 아무 일도 하지 않는다', () => {
    const { taken, redrawn, frame } = setup({ phase: 'settled' });
    frame();
    assert.deepEqual([taken, redrawn], [[], []]);
  });

  test('현상이 끝나 있으면 화면을 다시 내게 하고 그 프레임에 한 번 찍는다 (WebGL 버퍼는 그린 프레임에만 남아 있다)', () => {
    const { taken, redrawn, shutter, frame } = setup({ phase: 'settled' });
    shutter.press();
    frame();
    frame();
    assert.deepEqual([taken, redrawn], [['settled'], ['settled']]);
  });

  test('현상 중이면 끝날 때까지 기다린다', () => {
    const { state, taken, shutter, frame } = setup({ phase: 'developing' });
    shutter.press();
    frame();
    assert.equal(shutter.waiting(), true);
    state.phase = 'settled';
    frame();
    assert.deepEqual(taken, ['settled']);
    assert.equal(shutter.waiting(), false);
  });

  test('현상을 쓰지 않으면 멈춘 모형을 찍고, 움직이는 동안에는 기다린다', () => {
    const { taken, redrawn, shutter, frame } = setup({ available: false });
    shutter.press();
    frame(true);
    assert.deepEqual(taken, []);
    frame(false);
    assert.deepEqual([taken, redrawn], [['moving'], []]);
  });
});

describe('savePostcard (PNG 내려받기)', () => {
  function setup(blob) {
    const link = { clicked: 0, click() { this.clicked++; } };
    const urls = [];
    const page = { createElement: () => link };
    const api = { createObjectURL: (b) => { urls.push(b); return 'blob:postcard'; }, revokeObjectURL: (url) => urls.push(url) };
    const canvas = { toBlob: (done, type) => done(type === 'image/png' ? blob : null) };
    return { link, urls, save: () => savePostcard(canvas, 'incheon.png', { page, api, later: (run) => run() }) };
  }

  test('기기 안에서 PNG를 만들어 이름을 붙여 내려받고, 임시 주소를 거둔다', async () => {
    const blob = {};
    const { link, urls, save } = setup(blob);
    assert.equal(await save(), true);
    assert.deepEqual([link.href, link.download, link.clicked], ['blob:postcard', 'incheon.png', 1]);
    assert.deepEqual(urls, [blob, 'blob:postcard']);
  });

  test('브라우저가 PNG를 만들지 못하면 내려받지 않고 false를 돌려준다', async () => {
    const { link, save } = setup(null);
    assert.equal(await save(), false);
    assert.equal(link.clicked, 0);
  });
});

describe('app.js 연결 (엽서)', () => {
  test('프레임을 그린 직후 같은 콜백에서 찍는다', () => {
    assert.match(appSource, /const shutterOpen = shutter\?\.open\([^)]*\) \?\? false;[\s\S]*finish\.drawFrame\(\{[\s\S]*?\n {4}\}\);\s*if \(shutterOpen\) shutter\.take\(\);/);
  });

  test('엽서를 만들다 실패해도 그리기 반복이 멎지 않고, 사용자에게 알린다', () => {
    const body = appSource.match(/async function takePostcard\(\) \{[\s\S]*?\n\}/)[0];
    assert.match(body, /try \{[\s\S]*composePostcard\([\s\S]*\} catch \(error\) \{[\s\S]*notices\.set\('postcard', '엽서를 저장하지 못했습니다'\);[\s\S]*\} finally \{\s*sunDial\.showPostcardWaiting\(false\);/);
    assert.match(appSource, /onPostcard\(\) \{\s*notices\.set\('postcard', null\);/);
  });

  test('화면에 떠 있는 고지와 출처를 엽서에도 적는다', () => {
    assert.match(appSource, /postcardText\(\{[^}]*notices: notices\.lines\(\), sources: credits\.sources \}\)/);
  });
});
