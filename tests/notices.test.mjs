import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createNotices } from '../src/ui/notices.js';
import { FakeElement, installFakeDocument } from './fixtures/fake-dom.mjs';

function setup() {
  installFakeDocument();
  const root = new FakeElement('footer');
  const toggle = new FakeElement('button');
  root.append(toggle);
  const notices = createNotices(root);
  const [box] = root.children;
  return { root, toggle, notices, box, lines: () => box.children.map((c) => c.textContent) };
}

describe('createNotices (지도가 사실 그대로가 아닐 때 늘 보이는 고지)', () => {
  test('출처 카드의 맨 위에 놓이고, 적을 것이 없으면 자리를 차지하지 않는다', () => {
    const { root, toggle, box } = setup();
    assert.deepEqual(root.children, [box, toggle]);
    assert.equal(box.hidden, true);
  });

  test('고지는 종류마다 한 줄이고, 같은 종류를 다시 적으면 그 줄만 바뀐다', () => {
    const { notices, box, lines } = setup();
    notices.set('year', '1985년까지');
    notices.set('relief', '높이 ×3');
    assert.equal(box.hidden, false);
    assert.deepEqual(lines(), ['1985년까지', '높이 ×3']);
    notices.set('year', '1990년까지');
    assert.deepEqual(lines(), ['1990년까지', '높이 ×3']);
  });

  test('null을 적으면 그 줄이 사라지고, 다 사라지면 숨는다', () => {
    const { notices, box, lines } = setup();
    notices.set('year', '1985년까지');
    notices.set('relief', '높이 ×3');
    notices.set('year', null);
    assert.deepEqual(lines(), ['높이 ×3']);
    notices.set('relief', null);
    assert.equal(box.hidden, true);
  });

  test('지금 적힌 줄을 엽서에 옮길 수 있게 돌려준다', () => {
    const { notices } = setup();
    notices.set('year', '1985년까지');
    assert.deepEqual(notices.lines(), ['1985년까지']);
  });

  test('같은 글이면 DOM을 건드리지 않는다 (프레임마다 불러도 된다)', () => {
    const { notices, box } = setup();
    notices.set('relief', '높이 ×3');
    const [line] = box.children;
    notices.set('relief', '높이 ×3');
    assert.equal(box.children[0], line);
  });
});
