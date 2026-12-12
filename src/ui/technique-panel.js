const el = (tag, props = {}, children = []) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const RELOAD_HINT = '바꾸면 새로고침';

function applyHint(row) {
  return row.apply === 'reload' ? el('span', { className: 'apply', textContent: '↻', title: RELOAD_HINT }) : '';
}

function choiceRow(row, onChange) {
  const legend = el('legend', {}, [row.label, applyHint(row)]);
  const options = row.options.map((o) => {
    const input = el('input', { type: 'radio', name: `technique-${row.id}`, value: o.value, checked: o.checked });
    input.dataset.technique = row.id;
    input.addEventListener('change', () => { if (input.checked) onChange(row.id, o.value); });
    return el('label', {}, [input, el('span', { className: 'name', textContent: o.label }), el('code', { textContent: o.value })]);
  });
  return el('fieldset', {}, [legend, ...options]);
}

function toggleRow(row, onChange) {
  const input = el('input', { type: 'checkbox', checked: row.checked });
  input.dataset.technique = row.id;
  input.addEventListener('change', () => onChange(row.id, input.checked));
  return el('label', {}, [input, el('span', { className: 'name', textContent: row.label }), el('code', { textContent: row.id }), applyHint(row)]);
}

export const sliderFill = (value, min, max) => ((value - min) / (max - min)) * 100;

function rangeRow(row, onChange) {
  const box = el('input', { type: 'checkbox', checked: row.checked });
  box.dataset.technique = row.id;
  box.setAttribute('aria-label', `${row.label} 켜기`);
  const slider = el('input', { type: 'range', min: row.min, max: row.max, step: row.step ?? 1, value: row.value, disabled: !row.checked });
  slider.dataset.technique = row.id;
  slider.setAttribute('aria-label', `${row.label} (${row.unit})`);
  const name = el('span', { className: 'slider-name', textContent: row.label });
  name.setAttribute('aria-hidden', 'true');
  const output = el('output');
  const bar = el('div', { className: 'slider' }, [slider, name, output]);
  const showValue = () => {
    output.textContent = `${slider.value} ${row.unit}`;
    bar.style.setProperty('--fill', `${sliderFill(Number(slider.value), row.min, row.max)}%`);
    bar.classList.toggle('off', slider.disabled);
  };
  const send = () => onChange(row.id, box.checked ? Number(slider.value) : false);
  box.addEventListener('change', () => { slider.disabled = !box.checked; showValue(); send(); });
  slider.addEventListener(row.apply === 'runtime' ? 'input' : 'change', () => { showValue(); send(); });
  showValue();
  return el('div', { className: 'range' }, [box, bar, el('code', { textContent: row.id }), applyHint(row)]);
}

function linkRow(row, linkFor) {
  const link = linkFor(row);
  return el('p', { className: 'link' }, [
    el('span', { className: 'name', textContent: `${row.label} ${row.checked ? '켬' : '끔'}` }),
    el('code', { textContent: row.id }),
    link ? el('a', { href: link.href, textContent: link.text }) : '',
  ]);
}

export function createTechniquePanel(root, rows, { onChange, linkFor = () => null, notice = null }) {
  const controls = {
    choice: (row) => choiceRow(row, onChange),
    toggle: (row) => toggleRow(row, onChange),
    range: (row) => rangeRow(row, onChange),
    link: (row) => linkRow(row, linkFor),
  };
  root.replaceChildren(
    el('h2', { textContent: '기법' }),
    ...rows.map((row) => controls[row.control](row)),
    notice ? el('p', { className: 'notice', role: 'status', textContent: notice }) : '',
  );
}
