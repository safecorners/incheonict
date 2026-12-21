const fmt = (n) => n.toLocaleString('ko-KR');

const MODE_LEGEND = '주제';
const VIEW_LEGEND = '보기';
const SCENE_LEGEND = '장면';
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

function radioGroup({ name, legend: title, className, dataKey, options, value, onChange }) {
  const group = document.createElement('fieldset');
  group.className = className;
  const legend = document.createElement('legend');
  legend.textContent = title;
  group.append(legend);
  const radios = options.map((option) => {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = name;
    radio.value = option.value;
    radio.checked = option.value === value;
    radio.dataset[dataKey] = option.value;
    radio.addEventListener('change', () => {
      if (radio.checked) onChange(option.value);
    });
    const text = document.createElement('span');
    text.className = 'name';
    text.textContent = option.label;
    label.append(radio, text);
    group.append(label);
    return radio;
  });
  const show = (chosen) => {
    for (const radio of radios) radio.checked = radio.value === chosen;
  };
  return { group, show };
}

const modeGroup = ({ options, value, onChange }) => radioGroup({ name: 'layer-mode', legend: MODE_LEGEND, className: 'layer-mode', dataKey: 'mode', options, value, onChange });

function viewGroup({ options, value, onChange, onTurn }) {
  const turns = document.createElement('div');
  turns.className = 'turn';
  turns.append(...TURN_BUTTONS.map((b) => turnButton(b, onTurn)));
  const showTurnsFor = (mode) => { turns.hidden = mode !== ISO_VIEW; };
  const { group, show } = radioGroup({
    name: 'view',
    legend: VIEW_LEGEND,
    className: 'view-mode',
    dataKey: 'view',
    options,
    value,
    onChange(mode) {
      showTurnsFor(mode);
      onChange(mode);
    },
  });
  showTurnsFor(value);
  group.append(turns);
  return {
    group,
    show(mode) {
      show(mode);
      showTurnsFor(mode);
    },
  };
}

const sceneGroup = ({ options, value, onChange }) => radioGroup({ name: 'scene', legend: SCENE_LEGEND, className: 'scene-choice', dataKey: 'scene', options, value, onChange });

const showNothing = () => {};

export function createLayerPanel(root, layers, { onToggle = () => {}, mode = null, view = null, scene = null } = {}) {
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
    list.append(li);
  }
  const views = view && viewGroup(view);
  const scenes = scene && sceneGroup(scene);
  const groups = [mode && modeGroup(mode), views, scenes].map((made) => made?.group);
  root.append(...[heading, groups[0], list, groups[1], groups[2]].filter(Boolean));
  return { showView: views?.show ?? showNothing, showScene: scenes?.show ?? showNothing };
}
