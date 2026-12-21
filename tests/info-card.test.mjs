import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { FakeElement, installFakeDocument } from './fixtures/fake-dom.mjs';
import { createInfoCard } from '../src/ui/card.js';

const page = installFakeDocument();

const plain = { kind: '소화전·급수탑', title: '지상식', rows: [['유형', '지상식']] };
const building = (year, count = 6403) => ({ kind: '건물', title: `${year}년 집`, rows: [['용도', '단독주택']], toggle: { value: year, label: `${year}년 사용승인 · 같은 해 ${count}동` } });

function setup() {
  const root = new FakeElement('aside');
  const chosen = [];
  const card = createInfoCard(root, { onToggle: (value) => chosen.push(value) });
  const button = () => root.descendants().find((e) => e.className === 'card-toggle');
  return { root, card, chosen, button };
}

describe('createInfoCard: 켜고 끄는 단추', () => {
  test('카드가 단추를 갖고 있을 때만 보인다', () => {
    const { card, button } = setup();
    card.show(plain, { pin: true });
    assert.equal(button().hidden, true);
    card.show(building(1985), { pin: true });
    assert.equal(button().hidden, false);
    assert.equal(button().textContent, '1985년 사용승인 · 같은 해 6403동');
    assert.equal(button().type, 'button');
    assert.equal(button().getAttribute('aria-pressed'), 'false');
  });

  test('누르면 값을 알리고 눌린 상태가 되며, 다시 누르면 거둔다', () => {
    const { card, chosen, button } = setup();
    card.show(building(1985), { pin: true });
    button().click();
    assert.equal(button().getAttribute('aria-pressed'), 'true');
    button().click();
    assert.equal(button().getAttribute('aria-pressed'), 'false');
    assert.deepEqual(chosen, [1985, null]);
  });

  test('같은 값을 가진 다른 카드로 옮기면 눌린 채로 둔다', () => {
    const { card, chosen, button } = setup();
    card.show(building(1985), { pin: true });
    button().click();
    card.show({ ...building(1985), title: '다른 집' }, { pin: true });
    assert.equal(button().getAttribute('aria-pressed'), 'true');
    assert.deepEqual(chosen, [1985]);
  });

  test('값이 다르거나 단추가 없는 카드로 옮기거나 카드를 닫으면 거둔다', () => {
    for (const leave of [(card) => card.show(building(2003), { pin: true }), (card) => card.show(plain, { pin: true }), (card) => card.hide(true)]) {
      const { card, chosen, button } = setup();
      card.show(building(1985), { pin: true });
      button().click();
      leave(card);
      assert.deepEqual(chosen, [1985, null]);
      assert.equal(button().getAttribute('aria-pressed'), 'false');
    }
  });

  test('누르지 않았으면 카드를 바꾸거나 닫아도 아무것도 알리지 않는다', () => {
    const { card, chosen } = setup();
    card.show(building(1985), { pin: true });
    card.show(plain, { pin: true });
    card.hide(true);
    assert.deepEqual(chosen, []);
  });

  test('Esc로 닫아도 거둔다', () => {
    const { card, chosen, button } = setup();
    card.show(building(1985), { pin: true });
    button().click();
    page.press('Escape');
    assert.deepEqual(chosen, [1985, null]);
  });
});
