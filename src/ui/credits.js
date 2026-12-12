// 출처·기준일 패널: 빌드가 manifest에서 만든 data-credits({ sources })를 보여 준다.
// 접힌 상태에서도 필수 표기(OSM 기여자, ⓒ 브이월드)와 기준일 범위가 보이고, 펼치면 소스 7개의 기준일·수집일이 나온다.
// 처음에는 접어 둔다: 펼친 패널이 첫 화면의 남동구 일부를 가리기 때문이다.

export function creditDateText(s) {
  if (!s.included) return s.decidedAt ? `싣지 않음 · 확인 ${s.decidedAt}` : '싣지 않음';
  if (!s.fetchedAt || s.fetchedAt === s.referenceDate) return `기준 ${s.referenceDate}`;
  return `기준 ${s.referenceDate} · 수집 ${s.fetchedAt}`;
}

// 실은 소스 기준일 전체의 범위 (접힌 줄에 쓴다)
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

export function createCreditsPanel(root, { sources }, { open = false } = {}) {
  root.replaceChildren();
  const details = el('details');
  details.open = open;
  const summary = el('summary');
  const span = creditDateSpan(sources);
  summary.append(
    el('span', 'summary-title', '출처·기준일'),
    el('span', 'summary-short', `© OpenStreetMap contributors · ⓒ 브이월드 · 공공데이터포털${span ? ` · 기준 ${span}` : ''}`),
  );
  const list = el('ul');
  for (const s of sources) {
    const li = el('li', s.included ? '' : 'excluded');
    li.dataset.source = s.id;
    const head = el('div', 'row-head');
    head.append(el('span', 'data', s.data), el('span', 'date', creditDateText(s)));
    li.append(head, el('div', 'src', s.source));
    if (s.note) li.append(el('div', 'note', s.note));
    list.append(li);
  }
  details.append(summary, list);
  root.append(details);
  return details;
}
