export const MENU_PANELS = [
  { panel: 'layers', button: 'menu-layers' },
  { panel: 'techniques', button: 'menu-techniques' },
  { panel: 'sun', button: 'menu-sun' },
];

const PANELS_WHILE_MEASURING = ['layers', 'techniques'];

const buttonOf = (panel) => MENU_PANELS.find((p) => p.panel === panel)?.button ?? null;

export const initialMenu = ({ expandAll = false } = {}) => ({ open: null, all: expandAll });

export function openPanels(state) {
  if (state.all) return PANELS_WHILE_MEASURING;
  return state.open ? [state.open] : [];
}

export function pressMenuButton(state, panel) {
  if (!buttonOf(panel)) throw new Error(`메뉴에 없는 패널: ${panel}`);
  if (state.all) return initialMenu();
  return { open: state.open === panel ? null : panel, all: false };
}

export function closeMenu(state) {
  return { state: initialMenu(), focus: state.open ? buttonOf(state.open) : null };
}

export function menuAriaExpanded(state) {
  const open = openPanels(state);
  return Object.fromEntries(MENU_PANELS.map(({ panel, button }) => [button, String(open.includes(panel))]));
}

export function menuBodyClass(state) {
  return { 'menu-open': openPanels(state).length > 0 };
}

export function labelObstacleIds(state) {
  return ['title', 'menu', ...openPanels(state), 'info', 'source'];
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

export function connectMenu(doc = document, { expandAll = false } = {}) {
  let state = initialMenu({ expandAll });
  const panelOf = (id) => doc.getElementById(id);

  function render() {
    for (const [button, expanded] of Object.entries(menuAriaExpanded(state))) doc.getElementById(button).setAttribute('aria-expanded', expanded);
    const open = openPanels(state);
    for (const { panel } of MENU_PANELS) panelOf(panel).hidden = !open.includes(panel);
    for (const [name, on] of Object.entries(menuBodyClass(state))) doc.body.classList.toggle(name, on);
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
    if (e.key !== 'Escape' || !openPanels(state).length) return;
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
