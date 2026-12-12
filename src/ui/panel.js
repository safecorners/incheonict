// 레이어 패널: 레이어마다 체크박스(토글), 색 견본, 이름, 개수. 레이어 인터페이스의 id·label·color·count·object3d만 본다.
const fmt = (n) => n.toLocaleString('ko-KR');

export function createLayerPanel(root, layers, { onToggle = () => {} } = {}) {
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
  root.append(heading, list);
}
