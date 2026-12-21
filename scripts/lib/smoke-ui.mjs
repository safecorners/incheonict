import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { ROOT } from './common.mjs';

export const DEFAULT_VIEWPORT = [1440, 813];
export const FIRST_SCREEN = ['title', 'menu', 'source'];
export const TOP_LEVEL = ['title', 'menu', 'panels', 'info', 'source'];
export const MENU_STEPS = [
  { name: '레이어 누름', click: 'menu-layers', expect: { open: 'layers', focus: 'menu-layers' } },
  { name: '기법 누름', click: 'menu-techniques', expect: { open: 'techniques', focus: 'menu-techniques' } },
  { name: '해와 연도 누름', click: 'menu-sun', expect: { open: 'sun', focus: 'menu-sun' } },
  { name: 'Esc', key: 'Escape', expect: { open: null, focus: 'menu-sun' } },
];

export function parseSmokeArgs(args) {
  const o = { viewport: DEFAULT_VIEWPORT, url: `${pathToFileURL(join(ROOT, 'dist', 'incheon-map.html')).href}?scene=incheon`, chrome: undefined, timeout_s: 120 };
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
