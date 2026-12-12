// 정보 카드: 레이어의 pick()이 돌려준 { kind, title, rows }를 보여 준다.
// 마우스를 올리면 잠깐(고정 안 됨), 클릭하면 고정해서 띄운다. 값은 textContent로만 넣는다.
// onHide: 카드가 닫힐 때(닫기 버튼, Esc 포함) 지도 위 선택 표시도 함께 지우기 위함
export function createInfoCard(root, { onHide = () => {} } = {}) {
  let pinned = false;
  let current = null;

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
  root.append(close, kind, title, dl);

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
    root.hidden = false;
  }

  // force: 고정된 카드도 닫는다(클릭으로 빈 곳 선택, 닫기 버튼, Esc, 레이어 끄기)
  function hide(force = false) {
    if (pinned && !force) return;
    pinned = false;
    current = null;
    root.hidden = true;
    root.classList.remove('pinned');
    onHide();
  }

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(true); });
  return { show, hide, isPinned: () => pinned, current: () => current };
}
