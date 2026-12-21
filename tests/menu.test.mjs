import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { MENU_PANELS, initialMenu, pressMenuButton, closeMenu, menuAriaExpanded, openPanels, labelObstacleIds, menuBodyClass } from '../src/ui/menu.js';

describe('메뉴 상태 (레이어·기법·해 패널, 한 번에 하나)', () => {
  test('패널은 레이어, 기법, 해와 연도 세 개이고 버튼 id와 짝이 있다', () => {
    assert.deepEqual(MENU_PANELS.map((p) => [p.panel, p.button]), [['layers', 'menu-layers'], ['techniques', 'menu-techniques'], ['sun', 'menu-sun']]);
  });

  test('처음에는 아무 패널도 열려 있지 않다', () => {
    assert.deepEqual(openPanels(initialMenu()), []);
  });

  test('버튼을 누르면 그 패널이 열리고, 다시 누르면 닫힌다', () => {
    const opened = pressMenuButton(initialMenu(), 'layers');
    assert.deepEqual(openPanels(opened), ['layers']);
    assert.deepEqual(openPanels(pressMenuButton(opened, 'layers')), []);
  });

  test('다른 버튼을 누르면 열려 있던 패널이 닫히고 새 패널만 열린다', () => {
    assert.deepEqual(openPanels(pressMenuButton(pressMenuButton(initialMenu(), 'layers'), 'techniques')), ['techniques']);
  });

  test('Esc나 ✕로 닫으면 포커스를 돌려줄 버튼 id를 알려 준다', () => {
    const { state, focus } = closeMenu(pressMenuButton(initialMenu(), 'techniques'));
    assert.deepEqual(openPanels(state), []);
    assert.equal(focus, 'menu-techniques');
  });

  test('열린 패널이 없을 때 닫기는 아무것도 바꾸지 않고 포커스도 옮기지 않는다', () => {
    const { state, focus } = closeMenu(initialMenu());
    assert.deepEqual(openPanels(state), []);
    assert.equal(focus, null);
  });

  test('모르는 패널 id는 받지 않는다', () => {
    assert.throws(() => pressMenuButton(initialMenu(), 'info'), /info/);
  });

  test('버튼마다 aria-expanded 값은 그 패널이 열렸는지다', () => {
    assert.deepEqual(menuAriaExpanded(initialMenu()), { 'menu-layers': 'false', 'menu-techniques': 'false', 'menu-sun': 'false' });
    assert.deepEqual(menuAriaExpanded(pressMenuButton(initialMenu(), 'techniques')), { 'menu-layers': 'false', 'menu-techniques': 'true', 'menu-sun': 'false' });
  });
});

describe('측정 틀(#perf)에서는 두 패널을 펼친다', () => {
  test('측정 요청이 있으면 처음부터 레이어·기법 패널만 열려 있다 (V2 측정 조건이라 해 패널은 더하지 않는다)', () => {
    const state = initialMenu({ expandAll: true });
    assert.deepEqual(openPanels(state), ['layers', 'techniques']);
    assert.deepEqual(menuAriaExpanded(state), { 'menu-layers': 'true', 'menu-techniques': 'true', 'menu-sun': 'false' });
  });

  test('측정 요청이 없으면 둘 다 닫혀 있다', () => {
    assert.deepEqual(openPanels(initialMenu({ expandAll: false })), []);
  });

  test('둘 다 펼친 상태에서 버튼이나 Esc를 누르면 모두 닫히고 보통 규칙으로 돌아간다', () => {
    const all = initialMenu({ expandAll: true });
    assert.deepEqual(openPanels(pressMenuButton(all, 'layers')), []);
    assert.deepEqual(openPanels(pressMenuButton(pressMenuButton(all, 'layers'), 'techniques')), ['techniques']);
    const { state, focus } = closeMenu(all);
    assert.deepEqual(openPanels(state), []);
    assert.equal(focus, null);
  });
});

describe('labelObstacleIds (라벨이 피하는 요소)', () => {
  test('제목, 버튼 줄, 정보 카드, 출처는 늘 피하고 열린 패널만 더한다', () => {
    assert.deepEqual(labelObstacleIds(initialMenu()), ['title', 'menu', 'info', 'source']);
    assert.deepEqual(labelObstacleIds(pressMenuButton(initialMenu(), 'techniques')), ['title', 'menu', 'techniques', 'info', 'source']);
  });

  test('닫힌 패널은 빠진다', () => {
    assert.ok(!labelObstacleIds(pressMenuButton(initialMenu(), 'layers')).includes('techniques'));
  });
});

describe('menuBodyClass (좁은 화면에서 정보 카드를 숨기는 표시)', () => {
  test('패널이 하나라도 열려 있으면 body에 menu-open을 단다', () => {
    assert.deepEqual(menuBodyClass(initialMenu()), { 'menu-open': false });
    assert.deepEqual(menuBodyClass(pressMenuButton(initialMenu(), 'layers')), { 'menu-open': true });
    assert.deepEqual(menuBodyClass(initialMenu({ expandAll: true })), { 'menu-open': true });
  });
});
