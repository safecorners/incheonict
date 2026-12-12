// 지도 라벨: 센터 이름과 도로 이름을 DOM 글자로 지도 위에 띄운다(CSS2DRenderer와 같은 방식, 의존성 없이).
// 카메라가 움직인 프레임에만 후보를 화면에 투영하고, 우선순위 순으로 겹치지 않게 놓는다(label-data.js).
import * as THREE from 'three';

import { labelVisibleAt, labelBudget, declutter, estimateLabelWidth } from './label-data.js';

const STYLE = {
  station: { font_px: 12.5, weight: 650, lift_px: 15 }, // 마커 위로 띄운다
  major: { font_px: 12.5, weight: 600, lift_px: 0 },
  mid: { font_px: 12, weight: 500, lift_px: 0 },
  minor: { font_px: 11.5, weight: 500, lift_px: 0 },
};
const PAD_X = 4;
const BOX_H = 18;

const styleOf = (c) => (c.kind === 'station' ? STYLE.station : STYLE[c.tier]);

// root: 지도 위 오버레이(pointer-events 없음). isShown(kind): 해당 레이어가 켜져 있는지.
export function createLabelLayer(root, candidates, { isShown }) {
  const els = candidates.map((c) => {
    const e = document.createElement('span');
    e.className = c.kind === 'station' ? 'label station' : `label road ${c.tier}`;
    e.textContent = c.text;
    e.hidden = true;
    root.append(e);
    return e;
  });

  // 글자 폭: canvas로 잰다. 웹폰트가 늦게 오면 다시 잰다.
  const ctx = document.createElement('canvas').getContext('2d');
  let widths = [];
  let dirty = true;
  function measure() {
    const family = getComputedStyle(root).fontFamily || 'sans-serif';
    widths = candidates.map((c) => {
      const st = styleOf(c);
      if (!ctx) return estimateLabelWidth(c.text, st.font_px) + PAD_X * 2;
      ctx.font = `${st.weight} ${st.font_px}px ${family}`;
      return ctx.measureText(c.text).width + PAD_X * 2;
    });
    dirty = true;
  }
  measure();
  document.fonts?.ready.then(measure);

  const v = new THREE.Vector3();
  const lastMatrix = new THREE.Matrix4();
  let lastKey = '';
  let shown = new Set();
  let placedRects = [];

  // distance_m: 카메라와 초점 사이 거리. obstacles: 라벨을 놓지 않을 화면 사각형(UI 패널).
  function update(camera, distance_m, { width, height, obstacles = [] }) {
    const vis = { station: isShown('station'), road: isShown('road') };
    const key = `${width}x${height}|${vis.station}|${vis.road}|${obstacles.map((o) => `${o.x0},${o.y0},${o.x1},${o.y1}`).join(';')}`;
    if (!dirty && key === lastKey && lastMatrix.equals(camera.matrixWorld)) return false;
    dirty = false;
    lastKey = key;
    lastMatrix.copy(camera.matrixWorld);

    const rects = [];
    const index = [];
    candidates.forEach((c, i) => {
      if (!vis[c.kind] || !labelVisibleAt(c, distance_m)) return;
      v.set(c.anchor[0], 0, c.anchor[1]).project(camera);
      if (v.z > 1 || v.z < -1) return; // 카메라 뒤나 먼 평면 밖
      const st = styleOf(c);
      const cx = ((v.x + 1) / 2) * width;
      const cy = ((1 - v.y) / 2) * height - st.lift_px;
      if (cx < -200 || cx > width + 200 || cy < -50 || cy > height + 50) return;
      const w = widths[i];
      rects.push({ x0: cx - w / 2, y0: cy - BOX_H / 2, x1: cx + w / 2, y1: cy + BOX_H / 2, text: c.text });
      index.push(i);
    });
    const placed = declutter(rects, { width, height, obstacles, padding_px: 3, sameTextGap_px: 260, max: labelBudget(distance_m) });

    const next = new Set();
    placedRects = [];
    for (const k of placed) {
      const i = index[k];
      const r = rects[k];
      next.add(i);
      placedRects.push({ ...r, kind: candidates[i].kind });
      const e = els[i];
      e.style.transform = `translate(${Math.round(r.x0)}px, ${Math.round(r.y0)}px)`;
      e.style.width = `${Math.ceil(r.x1 - r.x0)}px`;
      e.hidden = false;
    }
    for (const i of shown) if (!next.has(i)) els[i].hidden = true;
    shown = next;
    return true;
  }

  return { update, placed: () => placedRects.map((r) => ({ ...r })), invalidate() { dirty = true; } };
}
