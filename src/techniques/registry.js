import { FIT_SCENE, SCENE_FLAG, VIEW_FLAG } from '../camera-fit.js';
import { GROW_FLAG } from './growth-play.js';

export const TECHNIQUES = [
  {
    id: 'mesh',
    label: '건물 형상',
    apply: 'reload',
    choices: [
      { value: 'naive', label: '건물마다 메시', inPanel: false },
      { value: 'merge', label: '전체 병합' },
      { value: 'chunk', label: '조각 병합 + 컬링' },
    ],
    default: 'chunk',
  },
  { id: 'worker', label: '워커에서 조각 준비', apply: 'reload', default: true },
  { id: 'stream', label: '조각 단계 업로드 (와이어 → 면)', apply: 'reload', default: true },
  { id: 'lod', label: '먼 조각 단순화', apply: 'runtime', range: [500, 8000], step: 100, unit: 'm', default: 3000 },
  {
    id: 'lodShape',
    label: '단순화 형상',
    apply: 'runtime',
    choices: [
      { value: 'box', label: '건물 bbox 상자' },
      { value: 'roof', label: '지붕면만' },
    ],
    default: 'box',
  },
  { id: 'shadow', label: '그림자', apply: 'runtime', default: true },
  { id: 'develop', label: '현상 (멈추면 64장 누적)', apply: 'runtime', default: true },
  { id: 'strata', label: '켜와 선 (층 선·윗선·연필선)', apply: 'runtime', default: true },
  { id: 'tone', label: '흰색의 온도 (지어진 해)', apply: 'runtime', default: true },
  { id: 'ao', label: 'AO 해상도 (GTAO)', apply: 'runtime', range: [25, 100], step: 5, unit: '%', default: 100 },
  {
    id: 'dpr',
    label: '픽셀 비율',
    apply: 'runtime',
    choices: [
      { value: '1', label: '1×' },
      { value: '1.5', label: '1.5×' },
      { value: '2', label: '2× (화면이 허락하는 만큼)' },
    ],
    default: '2',
  },
  { id: 'glass', label: '글래스 패널', apply: 'runtime', default: true },
  { id: 'codec', label: '압축 코덱', apply: 'build', default: true, variant: 'codec-json' },
];

export const PAGE_FLAGS = [...TECHNIQUES, VIEW_FLAG, SCENE_FLAG, GROW_FLAG];
const MEASURING_FLAGS = [...TECHNIQUES, VIEW_FLAG, { ...SCENE_FLAG, default: FIT_SCENE }, GROW_FLAG];

export const pageFlagsFor = (perfRun) => (perfRun ? MEASURING_FLAGS : PAGE_FLAGS);
