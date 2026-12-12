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
];
