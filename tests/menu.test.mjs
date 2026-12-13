import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { MENU_PANELS, initialMenu, pressMenuButton, closeMenu, menuAriaExpanded } from '../src/ui/menu.js';

describe('메뉴 상태 (레이어·기법 패널, 한 번에 하나)', () => {
  test('패널은 레이어와 기법 두 개이고 버튼 id와 짝이 있다', () => {
    assert.deepEqual(MENU_PANELS.map((p) => [p.panel, p.button]), [['layers', 'menu-layers'], ['techniques', 'menu-techniques']]);
  });

  test('처음에는 아무 패널도 열려 있지 않다', () => {
    assert.deepEqual(initialMenu(), { open: null });
  });

  test('버튼을 누르면 그 패널이 열리고, 다시 누르면 닫힌다', () => {
    const opened = pressMenuButton(initialMenu(), 'layers');
    assert.deepEqual(opened, { open: 'layers' });
    assert.deepEqual(pressMenuButton(opened, 'layers'), { open: null });
  });

  test('다른 버튼을 누르면 열려 있던 패널이 닫히고 새 패널만 열린다', () => {
    assert.deepEqual(pressMenuButton({ open: 'layers' }, 'techniques'), { open: 'techniques' });
  });

  test('Esc나 ✕로 닫으면 포커스를 돌려줄 버튼 id를 알려 준다', () => {
    assert.deepEqual(closeMenu({ open: 'techniques' }), { state: { open: null }, focus: 'menu-techniques' });
  });

  test('열린 패널이 없을 때 닫기는 아무것도 바꾸지 않고 포커스도 옮기지 않는다', () => {
    assert.deepEqual(closeMenu({ open: null }), { state: { open: null }, focus: null });
  });

  test('모르는 패널 id는 받지 않는다', () => {
    assert.throws(() => pressMenuButton(initialMenu(), 'info'), /info/);
  });

  test('버튼마다 aria-expanded 값은 그 패널이 열렸는지다', () => {
    assert.deepEqual(menuAriaExpanded({ open: null }), { 'menu-layers': 'false', 'menu-techniques': 'false' });
    assert.deepEqual(menuAriaExpanded({ open: 'techniques' }), { 'menu-layers': 'false', 'menu-techniques': 'true' });
  });
});
