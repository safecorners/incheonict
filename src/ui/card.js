export function createInfoCard(root, { onHide = () => {}, onToggle = () => {} } = {}) {
  let pinned = false;
  let current = null;
  let toggled = null;

  root.hidden = true;
  root.setAttribute('role', 'region');
  root.setAttribute('aria-live', 'polite');
  const kind = document.createElement('p');
  kind.className = 'kind';
  const title = document.createElement('h2');
  title.id = 'info-title';
  root.setAttribute('aria-labelledby', title.id);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'close';
  close.textContent = '×';
  close.setAttribute('aria-label', '정보 카드 닫기');
  close.addEventListener('click', () => hide(true));
  const dl = document.createElement('dl');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'card-toggle';
  toggle.hidden = true;
  toggle.setAttribute('aria-pressed', 'false');
  toggle.addEventListener('click', () => setToggled(toggled === null ? current.toggle.value : null));
  root.append(close, kind, title, dl, toggle);

  function setToggled(value) {
    if (value === toggled) return;
    toggled = value;
    toggle.setAttribute('aria-pressed', String(toggled !== null));
    onToggle(toggled);
  }

  function showToggle(next) {
    toggle.hidden = !next;
    if (next) toggle.textContent = next.label;
    if (next?.value !== toggled) setToggled(null);
  }

  function show(card, { pin = false } = {}) {
    if (pinned && !pin && current) return;
    current = card;
    pinned = pin;
    root.classList.toggle('pinned', pin);
    kind.textContent = card.kind;
    title.textContent = card.title;
    dl.replaceChildren();
    for (const [k, v] of card.rows) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      dl.append(dt, dd);
    }
    showToggle(card.toggle);
    root.hidden = false;
  }

  function hide(force = false) {
    if (pinned && !force) return;
    pinned = false;
    current = null;
    root.hidden = true;
    root.classList.remove('pinned');
    showToggle(null);
    onHide();
  }

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(true); });
  return { show, hide, isPinned: () => pinned, current: () => current };
}
