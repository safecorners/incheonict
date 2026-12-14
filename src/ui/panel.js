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

export function createLayerPanel(root, layers, { onToggle = () => {}, roofColor = null } = {}) {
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
}
