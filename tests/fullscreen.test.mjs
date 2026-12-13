import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createFullscreenToggle, documentFullscreenApi } from '../src/ui/fullscreen.js';

function fakeApi({ supported = true, grant = true } = {}) {
  const calls = [];
  let element = null;
  let listener = () => {};
  const change = (next) => {
    element = next;
    listener();
  };
  const api = {
    supported,
    fullscreenElement: () => element,
    requestFullscreen: async () => {
      calls.push('request');
      if (!grant) throw new Error('not granted');
      change('html');
    },
    exitFullscreen: async () => {
      calls.push('exit');
      change(null);
    },
    onFullscreenChange: (fn) => { listener = fn; },
  };
  return { api, calls, leaveByBrowser: () => change(null) };
}

function toggleWith(options) {
  const fake = fakeApi(options);
  const seen = [];
  const toggle = createFullscreenToggle(fake.api, { onTextHidden: (on) => seen.push(on) });
  return { ...fake, toggle, seen };
}

describe('전체 화면 버튼과 글자 숨김', () => {
  test('처음에는 글자가 보이고 전체 화면이 아니다', () => {
    const { toggle, calls } = toggleWith();
    assert.equal(toggle.textHidden(), false);
    assert.deepEqual(calls, []);
  });

  test('지원할 때 누르면 전체 화면을 요청하고 글자를 숨긴다', async () => {
    const { toggle, calls, seen } = toggleWith();
    await toggle.press();
    assert.deepEqual(calls, ['request']);
    assert.equal(toggle.textHidden(), true);
    assert.deepEqual(seen, [true]);
  });

  test('다시 누르면 exitFullscreen을 부르고 글자 숨김이 풀린다', async () => {
    const { toggle, calls, seen } = toggleWith();
    await toggle.press();
    await toggle.press();
    assert.deepEqual(calls, ['request', 'exit']);
    assert.equal(toggle.textHidden(), false);
    assert.deepEqual(seen, [true, false]);
  });

  test('브라우저에서 빠져나오면(Esc, fullscreenchange) 글자 숨김도 풀린다', async () => {
    const { toggle, leaveByBrowser } = toggleWith();
    await toggle.press();
    leaveByBrowser();
    assert.equal(toggle.textHidden(), false);
  });

  test('지원하지 않으면 전체 화면 없이 글자 숨김만 켜고 끈다', async () => {
    const { toggle, calls, seen } = toggleWith({ supported: false });
    await toggle.press();
    assert.equal(toggle.textHidden(), true);
    await toggle.press();
    assert.equal(toggle.textHidden(), false);
    assert.deepEqual(calls, []);
    assert.deepEqual(seen, [true, false]);
  });

  test('요청이 거부되면 글자 숨김만 켜지고, 다시 누르면 exit 없이 꺼진다', async () => {
    const { toggle, calls } = toggleWith({ grant: false });
    await toggle.press();
    assert.equal(toggle.textHidden(), true);
    await toggle.press();
    assert.equal(toggle.textHidden(), false);
    assert.deepEqual(calls, ['request']);
  });
});

describe('documentFullscreenApi (document에서 API 꺼내기)', () => {
  test('requestFullscreen이 없는 문서(iPhone Safari)는 지원하지 않음으로 본다', () => {
    const doc = { documentElement: {}, addEventListener() {} };
    assert.equal(documentFullscreenApi(doc).supported, false);
  });

  test('있으면 지원함이고 fullscreenchange를 듣는다', () => {
    const events = [];
    const doc = { documentElement: { requestFullscreen() {} }, exitFullscreen() {}, fullscreenElement: null, addEventListener: (name) => events.push(name) };
    const api = documentFullscreenApi(doc);
    api.onFullscreenChange(() => {});
    assert.equal(api.supported, true);
    assert.deepEqual(events, ['fullscreenchange']);
  });
});
