import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { ROOT } from './common.mjs';
import { ROOF_COLOR_VARIANT } from '../../src/techniques/codec.js';
import { ROOF_MODES } from '../../src/layers/roof-color.js';

export const DEFAULT_VIEWPORT = [1440, 813];
export const FIRST_SCREEN = ['title', 'menu', 'source'];
export const TOP_LEVEL = ['title', 'menu', 'panels', 'info', 'source'];
export const MENU_STEPS = [
  { name: '레이어 누름', click: 'menu-layers', expect: { open: 'layers', focus: 'menu-layers' } },
  { name: '기법 누름', click: 'menu-techniques', expect: { open: 'techniques', focus: 'menu-techniques' } },
  { name: 'Esc', key: 'Escape', expect: { open: null, focus: 'menu-techniques' } },
];

export function parseSmokeArgs(args) {
  const o = { viewport: DEFAULT_VIEWPORT, url: pathToFileURL(join(ROOT, 'dist', 'incheon-map.html')).href, chrome: undefined, timeout_s: 120 };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const value = () => {
      if (i + 1 >= args.length) throw new Error(`${a} 뒤에 값이 필요합니다`);
      return args[++i];
    };
    if (a === '--viewport') {
      const m = value().match(/^(\d+)x(\d+)$/);
      if (!m) throw new Error(`--viewport는 «너비x높이»입니다: ${args[i]}`);
      o.viewport = [Number(m[1]), Number(m[2])];
    } else if (a === '--url') o.url = value();
    else if (a === '--chrome') o.chrome = value();
    else if (a === '--timeout') o.timeout_s = Number(value());
    else if (a === '--shots') o.shots = value();
    else throw new Error(`모르는 옵션: ${a}`);
  }
  return o;
}

export function firstScreenProblems(boxes) {
  return TOP_LEVEL.flatMap((id) => {
    const expected = FIRST_SCREEN.includes(id);
    if (expected && !boxes[id]) return [`처음 화면에 ${id}가 보이지 않습니다`];
    if (!expected && boxes[id]) return [`처음 화면에 ${id}가 보입니다`];
    return [];
  });
}

export function menuProblems(step, seen, expected) {
  const problems = [];
  const open = seen.open.join(',');
  if (open !== (expected.open ?? '')) problems.push(`${step}: 열린 패널 ${open || '없음'} (기대 ${expected.open ?? '없음'})`);
  for (const [button, value] of Object.entries(seen.expanded)) {
    const want = String(button === `menu-${expected.open}`);
    if (value !== want) problems.push(`${step}: ${button} aria-expanded ${value} (기대 ${want})`);
  }
  if (seen.focus !== expected.focus) problems.push(`${step}: 포커스 ${seen.focus} (기대 ${expected.focus})`);
  return problems;
}

const intersects = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

export function overlappingPairs(boxes) {
  const shown = Object.entries(boxes).filter(([, b]) => b);
  const pairs = [];
  for (let i = 0; i < shown.length; i++) {
    for (let j = i + 1; j < shown.length; j++) {
      if (intersects(shown[i][1], shown[j][1])) pairs.push(`${shown[i][0]}↔${shown[j][0]}`);
    }
  }
  return pairs;
}

export function opensUpwardProblems({ list, toggle }) {
  if (!list) return ['출처 목록이 펼쳐지지 않습니다'];
  if (list.y1 > toggle.y0) return ['출처 목록이 접힌 줄 위로 펼쳐지지 않습니다'];
  return [];
}

export const NARROW_MAX_PX = 599;

export function infoWithPanelProblems([width], info) {
  if (width <= NARROW_MAX_PX) return info ? ['좁은 화면에서 패널을 열었는데 정보 카드가 숨지 않았습니다'] : [];
  return info ? [] : ['넓은 화면에서 패널을 열자 정보 카드가 사라졌습니다'];
}

export const LAYER_LIST = [
  ['roads', '도로'],
  ['buildings', '건물'],
  ['hydrants', '소화전·급수탑'],
  ['stations', '소방서·안전센터'],
  ['schoolzones', '어린이보호구역'],
];

const listText = (names) => names.join(', ') || '없음';

export function layerListProblems(shown) {
  const seen = shown.map(({ id, name }) => `${id}:${name}`).join(',');
  const expected = LAYER_LIST.map(([id, name]) => `${id}:${name}`).join(',');
  if (seen === expected) return [];
  return [`레이어 목록 순서: ${listText(shown.map((l) => l.name))} (기대 ${listText(LAYER_LIST.map(([, name]) => name))})`];
}

export const NEAR_VIEW_M = 1000;
const SHARED_MARKER_PX = 2.5;
const MARKER_PX_TOLERANCE = 0.06;

export function markerPxProblems(step, seen, expected) {
  const off = (px, want) => Math.abs(px / want - 1) > MARKER_PX_TOLERANCE;
  return [
    off(seen.hydrant, expected.hydrant) ? `${step}: 소화전 반지름 ${seen.hydrant.toFixed(2)} px (기대 ${expected.hydrant} px)` : null,
    off(seen.shared, SHARED_MARKER_PX) ? `${step}: 공유 반지름 ${seen.shared.toFixed(2)} px (기대 ${SHARED_MARKER_PX} px)` : null,
  ].filter(Boolean);
}

export function smokeRoute(build) {
  return build?.variant === ROOF_COLOR_VARIANT ? 'roof-compare' : 'default';
}

export const ISO_COMPARE_BEARING_DEG = 225;
export const COMPARE_VIEW_SETUP = Object.freeze({
  oblique: Object.freeze({ mode: 'perspective', projection: 'perspective', camera: 'oblique' }),
  top: Object.freeze({ mode: 'perspective', projection: 'perspective', camera: 'top' }),
  iso: Object.freeze({ mode: 'iso', projection: 'orthographic', camera: 'oblique', bearing_deg: ISO_COMPARE_BEARING_DEG }),
});
export const COMPARE_VIEWS = Object.keys(COMPARE_VIEW_SETUP);
export const ROOF_MODE_ORDER = Object.keys(ROOF_MODES);
export const TOP_VIEW = { distance_m: 750, tilt_deg: 1 };

export function compareShotName(view, mode) {
  if (!COMPARE_VIEWS.includes(view)) throw new Error(`모르는 비교 시점: ${view}`);
  if (!ROOF_MODE_ORDER.includes(mode)) throw new Error(`모르는 건물 색 모드: ${mode}`);
  return `roof-${view}-${mode}`;
}

export function compareShotPlan() {
  return COMPARE_VIEWS.flatMap((view) => ROOF_MODE_ORDER.map((mode) => ({ view, mode, name: compareShotName(view, mode) })));
}

const RAD = Math.PI / 180;

export function topViewCamera({ position, target }, { distance_m, tilt_deg }) {
  const dx = position[0] - target[0];
  const dz = position[2] - target[2];
  const horizontal = Math.hypot(dx, dz);
  const [ux, uz] = horizontal > 0 ? [dx / horizontal, dz / horizontal] : [0, 1];
  const ground_m = distance_m * Math.sin(tilt_deg * RAD);
  return {
    target: [...target],
    position: [target[0] + ux * ground_m, target[1] + distance_m * Math.cos(tilt_deg * RAD), target[2] + uz * ground_m],
  };
}

const CAMERA_TOLERANCE_M = 1e-3;
const gap = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const perMode = (samples, key) => samples.map((s) => `${s.requested} ${s[key].toLocaleString('en-US')}`).join(', ');
const allSame = (values) => values.every((v) => v === values[0]);

export function roofModeProblems(view, samples, before) {
  const problems = [];
  const requested = samples.map((s) => s.requested).join(',');
  if (requested !== ROOF_MODE_ORDER.join(',')) problems.push(`${view}: 고른 모드 ${requested || '없음'} (기대 ${ROOF_MODE_ORDER.join(',')})`);
  for (const s of samples) {
    if (s.mode !== s.requested) problems.push(`${view}: ${s.requested}를 골랐는데 roofMode()가 ${s.mode}입니다`);
    if (s.checked !== s.requested) problems.push(`${view}: ${s.requested}를 골랐는데 체크된 라디오가 ${s.checked}입니다`);
  }
  if (!allSame(samples.map((s) => s.calls))) problems.push(`${view}: draw call이 모드마다 다릅니다 (${perMode(samples, 'calls')})`);
  if (!allSame(samples.map((s) => s.triangles))) problems.push(`${view}: 삼각형 수가 모드마다 다릅니다 (${perMode(samples, 'triangles')})`);
  for (const s of samples) {
    const positionGap = gap(s.position, before.position);
    const targetGap = gap(s.target, before.target);
    if (positionGap > CAMERA_TOLERANCE_M) problems.push(`${view}: ${s.requested}를 고른 뒤 카메라 위치가 ${positionGap.toFixed(3)} m 움직였습니다`);
    if (targetGap > CAMERA_TOLERANCE_M) problems.push(`${view}: ${s.requested}를 고른 뒤 카메라 초점이 ${targetGap.toFixed(3)} m 움직였습니다`);
  }
  return problems;
}

const BEARING_TOLERANCE_DEG = 0.01;
const bearingGap = (a, b) => {
  const d = (((a - b) % 360) + 360) % 360;
  return Math.min(d, 360 - d);
};

export function compareViewProblems(view, samples) {
  const expected = COMPARE_VIEW_SETUP[view];
  return samples.flatMap((s) => [
    s.viewMode !== expected.mode ? `${view}: ${s.requested}에서 보기가 ${s.viewMode}입니다 (기대 ${expected.mode})` : null,
    s.projection !== expected.projection ? `${view}: ${s.requested}에서 카메라가 ${s.projection}입니다 (기대 ${expected.projection})` : null,
    expected.bearing_deg !== undefined && bearingGap(s.bearing, expected.bearing_deg) > BEARING_TOLERANCE_DEG
      ? `${view}: ${s.requested}에서 방위가 ${s.bearing.toFixed(2)}°입니다 (기대 ${expected.bearing_deg}°)`
      : null,
  ].filter(Boolean));
}

const groundExpectedIn = (mode) => mode !== 'white';

export function groundColorProblems(view, samples) {
  if (samples.some((s) => s.ground === null || s.ground === undefined)) return [`${view}: 바닥 색 층이 없습니다`];
  return samples.flatMap((s) => {
    const want = groundExpectedIn(s.requested);
    if (s.ground === want) return [];
    return [`${view}: ${s.requested}에서 바닥 색이 ${s.ground ? '켜져' : '꺼져'} 있습니다 (기대 ${want ? '켜짐' : '꺼짐'})`];
  });
}
