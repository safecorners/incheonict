const fmt = (n) => n.toLocaleString('ko-KR');

const ROOF_COLOR_LAYER = 'buildings';
const ROOF_COLOR_LEGEND = '건물 색';

function roofColorGroup({ options, value, onChange }) {
  const group = document.createElement('fieldset');
  group.className = 'roof-color';
  const legend = document.createElement('legend');
  legend.textContent = ROOF_COLOR_LEGEND;
  group.append(legend);
  for (const option of options) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'roof';
    radio.value = option.value;
    radio.checked = option.value === value;
    radio.dataset.roof = option.value;
    radio.addEventListener('change', () => {
      if (radio.checked) onChange(option.value);
    });
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = option.label;
    label.append(radio, name);
    group.append(label);
  }
  return group;
}

const VIEW_LEGEND = '보기';
const ISO_VIEW = 'iso';
const TURN_BUTTONS = [
  { turn: 'ccw', text: '⟲ 90°', name: '시계 반대 방향으로 90° 돌리기', key: 'Q' },
  { turn: 'cw', text: '⟳ 90°', name: '시계 방향으로 90° 돌리기', key: 'E' },
];

function turnButton({ turn, text, name, key }, onTurn) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.turn = turn;
  button.setAttribute('aria-label', name);
  button.setAttribute('aria-keyshortcuts', key);
  button.title = `${name} (${key})`;
  button.textContent = text;
  button.addEventListener('click', () => onTurn(turn));
  return button;
}

function viewGroup({ options, value, onChange, onTurn }) {
  const group = document.createElement('fieldset');
  group.className = 'view-mode';
  const legend = document.createElement('legend');
  legend.textContent = VIEW_LEGEND;
  group.append(legend);
  const turns = document.createElement('div');
  turns.className = 'turn';
  turns.append(...TURN_BUTTONS.map((b) => turnButton(b, onTurn)));
  const radios = [];
  const show = (mode) => {
    for (const radio of radios) radio.checked = radio.value === mode;
    turns.hidden = mode !== ISO_VIEW;
  };
  for (const option of options) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'view';
    radio.value = option.value;
    radio.checked = option.value === value;
    radio.dataset.view = option.value;
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      turns.hidden = option.value !== ISO_VIEW;
      onChange(option.value);
    });
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = option.label;
    label.append(radio, name);
    group.append(label);
    radios.push(radio);
  }
  turns.hidden = value !== ISO_VIEW;
  group.append(turns);
  return { group, show };
}

const ignoreView = () => {};

export function createLayerPanel(root, layers, { onToggle = () => {}, roofColor = null, view = null } = {}) {
  root.replaceChildren();
  const heading = document.createElement('h2');
  heading.textContent = '레이어';
  const list = document.createElement('ul');
  for (const layer of layers) {
    const li = document.createElement('li');
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = layer.object3d.visible;
    box.dataset.layer = layer.id;
    box.setAttribute('aria-label', `${layer.label} (${fmt(layer.count)}개)`);
    box.addEventListener('change', () => {
      layer.object3d.visible = box.checked;
      onToggle(layer, box.checked);
    });
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.setProperty('--c', layer.color);
    swatch.setAttribute('aria-hidden', 'true');
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = layer.label;
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = fmt(layer.count);
    count.setAttribute('aria-hidden', 'true');
    label.append(box, swatch, name, count);
    li.append(label);
    if (roofColor && layer.id === ROOF_COLOR_LAYER) li.append(roofColorGroup(roofColor));
    list.append(li);
  }
  root.append(heading, list);
  if (!view) return { showView: ignoreView };
  const { group, show } = viewGroup(view);
  root.append(group);
  return { showView: show };
}
