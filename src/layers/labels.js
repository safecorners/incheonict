import * as THREE from 'three';

import { DEFAULT_LAYER_MODE } from './layer-mode.js';
import { LABEL_FADE_MS, labelPlan, declutter, estimateLabelWidth } from './label-data.js';

const STYLE = {
  station: { font_px: 12.5, weight: 650, lift_px: 15 },
  major: { font_px: 12.5, weight: 600, lift_px: 0 },
  mid: { font_px: 12, weight: 500, lift_px: 0 },
  minor: { font_px: 11.5, weight: 500, lift_px: 0 },
};
const PAD_X = 4;
const BOX_H = 18;

const styleOf = (c) => (c.kind === 'station' ? STYLE.station : STYLE[c.tier]);

export function createLabelLayer(root, candidates, { isShown }) {
  const els = candidates.map((c) => {
    const e = document.createElement('span');
    e.className = c.kind === 'station' ? 'label station' : `label road ${c.tier}`;
    e.textContent = c.text;
    e.hidden = true;
    root.append(e);
    return e;
  });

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
  const lastProjection = new THREE.Matrix4();
  let lastKey = '';
  let shown = new Set();
  let placedRects = [];
  let mode = DEFAULT_LAYER_MODE;
  let movingSince_ms = null;

  function fadedOutWhileMoving(moving, now_ms) {
    if (moving !== (movingSince_ms !== null)) {
      movingSince_ms = moving ? now_ms : null;
      root.classList.toggle('moving', moving);
    }
    return moving && now_ms - movingSince_ms > LABEL_FADE_MS;
  }

  function update(camera, distance_m, { width, height, obstacles = [], moving = false, now_ms = 0 }) {
    if (fadedOutWhileMoving(moving, now_ms)) return false;
    const vis = { station: isShown('station'), road: isShown('road') };
    const key = `${width}x${height}|${vis.station}|${vis.road}|${obstacles.map((o) => `${o.x0},${o.y0},${o.x1},${o.y1}`).join(';')}`;
    const sameView = lastMatrix.equals(camera.matrixWorld) && lastProjection.equals(camera.projectionMatrix);
    if (!dirty && key === lastKey && sameView) return false;
    dirty = false;
    lastKey = key;
    lastMatrix.copy(camera.matrixWorld);
    lastProjection.copy(camera.projectionMatrix);

    const plan = labelPlan(mode, distance_m);
    const rects = [];
    const index = [];
    candidates.forEach((c, i) => {
      if (!vis[c.kind] || !plan.allows(c)) return;
      v.set(c.anchor[0], 0, c.anchor[1]).project(camera);
      const outsideClipDepth = v.z > 1 || v.z < -1;
      if (outsideClipDepth) return;
      const st = styleOf(c);
      const cx = ((v.x + 1) / 2) * width;
      const cy = ((1 - v.y) / 2) * height - st.lift_px;
      if (cx < -200 || cx > width + 200 || cy < -50 || cy > height + 50) return;
      const w = widths[i];
      rects.push({ x0: cx - w / 2, y0: cy - BOX_H / 2, x1: cx + w / 2, y1: cy + BOX_H / 2, text: c.text });
      index.push(i);
    });
    const placed = declutter(rects, { width, height, obstacles, padding_px: 3, sameTextGap_px: 260, max: plan.max });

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

  return {
    update,
    placed: () => placedRects.map((r) => ({ ...r })),
    invalidate() { dirty = true; },
    setMode(next) {
      mode = next;
      dirty = true;
    },
  };
}
