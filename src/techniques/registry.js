export const TECHNIQUES = [
  {
    id: 'mesh',
    label: '건물 형상',
    apply: 'reload',
    choices: [
      { value: 'naive', label: '건물마다 메시' },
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
  { id: 'ao', label: 'AO 후처리 (GTAO)', apply: 'runtime', default: true },
  { id: 'codec', label: '압축 코덱', apply: 'build', default: true, variant: 'codec-json' },
];
