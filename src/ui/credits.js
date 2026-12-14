export function creditDateText(s) {
  if (!s.included) return s.decidedAt ? `싣지 않음 · 확인 ${s.decidedAt}` : '싣지 않음';
  if (s.captureYear && !s.referenceDate) return `촬영 ${s.captureYear}`;
  if (!s.fetchedAt || s.fetchedAt === s.referenceDate) return `기준 ${s.referenceDate}`;
  return `기준 ${s.referenceDate} · 수집 ${s.fetchedAt}`;
}

export function creditDateSpan(sources) {
  const dates = sources.filter((s) => s.included && s.referenceDate).flatMap((s) => s.referenceDate.split('~')).sort();
  if (!dates.length) return '';
  return dates[0] === dates.at(-1) ? dates[0] : `${dates[0]}~${dates.at(-1)}`;
}

const el = (tag, className, text) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

export function creditSummaryText(sources) {
  const span = creditDateSpan(sources);
  const marks = ['© OpenStreetMap', 'ⓒ 브이월드', '공공데이터포털', ...sources.filter((s) => s.included && s.mark).map((s) => s.mark)];
  return `${marks.join(' · ')}${span ? ` · 기준 ${span}` : ''}`;
}

function sourceItem(s) {
  const li = el('li', s.included ? '' : 'excluded');
  li.dataset.source = s.id;
  const head = el('div', 'row-head');
  head.append(el('span', 'data', s.data), el('span', 'date', creditDateText(s)));
  li.append(head, el('div', 'src', s.source));
  if (s.note) li.append(el('div', 'note', s.note));
  return li;
}

export function createCreditsPanel(root, { sources }, { open = false } = {}) {
  root.replaceChildren();
  const list = el('ul');
  list.id = 'source-list';
  list.hidden = !open;
  list.append(...sources.map(sourceItem));
  const toggle = el('button', 'source-toggle', creditSummaryText(sources));
  toggle.type = 'button';
  toggle.id = 'source-toggle';
  toggle.setAttribute('aria-controls', list.id);
  toggle.setAttribute('aria-expanded', String(open));
  toggle.title = '출처와 기준일 펼치기';
  toggle.addEventListener('click', () => {
    list.hidden = !list.hidden;
    toggle.setAttribute('aria-expanded', String(!list.hidden));
  });
  root.append(list, toggle);
  return toggle;
}
