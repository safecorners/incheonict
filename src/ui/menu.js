export const MENU_PANELS = [
  { panel: 'layers', button: 'menu-layers' },
  { panel: 'techniques', button: 'menu-techniques' },
];

const buttonOf = (panel) => MENU_PANELS.find((p) => p.panel === panel)?.button ?? null;

export const initialMenu = () => ({ open: null });

export function pressMenuButton(state, panel) {
  if (!buttonOf(panel)) throw new Error(`메뉴에 없는 패널: ${panel}`);
  return { open: state.open === panel ? null : panel };
}

export function closeMenu(state) {
  return { state: { open: null }, focus: state.open ? buttonOf(state.open) : null };
}

export function menuAriaExpanded(state) {
  return Object.fromEntries(MENU_PANELS.map(({ panel, button }) => [button, String(state.open === panel)]));
}

function closeButton(label, onClose) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'close';
  button.textContent = '×';
  button.setAttribute('aria-label', `${label} 패널 닫기`);
  button.addEventListener('click', onClose);
  return button;
}

export function connectMenu(doc = document) {
  let state = initialMenu();
  const panelOf = (id) => doc.getElementById(id);

  function render() {
    for (const [button, expanded] of Object.entries(menuAriaExpanded(state))) doc.getElementById(button).setAttribute('aria-expanded', expanded);
    for (const { panel } of MENU_PANELS) panelOf(panel).hidden = state.open !== panel;
  }

  function close() {
    const { state: next, focus } = closeMenu(state);
    state = next;
    render();
    if (focus) doc.getElementById(focus).focus();
  }

  for (const { panel, button } of MENU_PANELS) {
    doc.getElementById(button).addEventListener('click', () => {
      state = pressMenuButton(state, panel);
      render();
    });
  }
  doc.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !state.open) return;
    e.stopPropagation();
    close();
  }, true);
  render();

  return {
    addCloseButton(panel) {
      const root = panelOf(panel);
      root.prepend(closeButton(root.getAttribute('aria-label'), close));
    },
    state: () => state,
  };
}
