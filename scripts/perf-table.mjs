import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { ROOT, runMain } from './lib/common.mjs';

const FLOOR_FPS = 50;
const FLOOR_P95_MS = 33;
const NONE = '–';

export function parseResults(text) {
  return text.split('\n').filter((row) => row.trim()).map((row) => JSON.parse(row));
}

export function medianOf(lines, file, run) {
  const found = lines.filter((l) => l.aggregate?.kind === 'median' && l.plan?.file === `docs/perf/${file}` && l.plan?.run === run);
  if (!found.length) throw new Error(`results.jsonl에 중앙값 줄이 없습니다: ${file} ${run}`);
  return found.at(-1);
}

const missing = (v) => v === undefined || v === null || Number.isNaN(v);
const fixedOrNone = (digits, scale = 1) => (v) => (missing(v) ? NONE : (v / scale).toFixed(digits));

export const format = {
  count: (v) => (missing(v) ? NONE : v.toLocaleString('en-US')),
  tenThousands: (v) => (missing(v) ? NONE : `${Math.round(v / 1e4).toLocaleString('en-US')}만`),
  ms2: fixedOrNone(2),
  ms1: fixedOrNone(1),
  msInt: fixedOrNone(0),
  seconds: fixedOrNone(2, 1000),
  mib: fixedOrNone(1, 2 ** 20),
  fps: fixedOrNone(1),
};

export function floorVerdict(rotation) {
  if (!rotation) return NONE;
  return rotation.avgFps >= FLOOR_FPS && rotation.p95_ms <= FLOOR_P95_MS ? '✓' : '✗';
}

const pair = (a, b) => `${a} / ${b}`;
const shortRef = ([file, run]) => `${file.replace(/^runs-/, '').replace(/\.json$/, '')}/${run}`;

function resolveRefs(refs, lines) {
  return Object.fromEntries(Object.entries(refs).map(([key, [file, run]]) => [key, medianOf(lines, file, run)]));
}

export function renderTable(def, lines) {
  const heads = def.columns.map((c) => `${c.machine ? '◆' : '◇'} ${c.head}`);
  const out = [`#### ${def.title}`, ''];
  if (def.note) out.splice(1, 0, '', def.note);
  out.push(`| 설정 | ${heads.join(' | ')} | 측정 줄 |`);
  out.push(`|${'---|'.repeat(heads.length + 2)}`);
  for (const row of def.rows) {
    if (row.fixed) {
      out.push(`| ${row.label} | ${row.fixed.join(' | ')} | ${NONE} |`);
      continue;
    }
    const resolved = resolveRefs(row.refs, lines);
    const cells = def.columns.map((c) => c.cell(resolved));
    const sources = Object.values(row.refs).map((ref) => `\`${shortRef(ref)}\``).join(', ');
    out.push(`| ${row.label} | ${cells.join(' | ')} | ${sources} |`);
  }
  return out.join('\n');
}

const P3 = 'runs-phase3.json';
const P4 = 'runs-phase4.json';
const AO = 'runs-ao.json';
const PAGES = 'runs-pages.json';

const fitNear = (file, fit, near) => ({ a: [file, fit], b: [file, near] });

const frameColumnsFitNear = [
  { head: '그리기 호출 첫 화면 / 가까이', machine: false, cell: ({ a, b }) => pair(format.count(a.renderer.calls), format.count(b.renderer.calls)) },
  { head: '삼각형 첫 화면 / 가까이', machine: false, cell: ({ a, b }) => pair(format.tenThousands(a.renderer.triangles), format.tenThousands(b.renderer.triangles)) },
  { head: 'GPU 버퍼 MiB', machine: false, cell: ({ a }) => format.mib(a.gpuBytes) },
  { head: '첫 화면 평균 / p95 ms', machine: true, cell: ({ a }) => pair(format.ms2(a.rotation.avg_ms), format.ms1(a.rotation.p95_ms)) },
  { head: '가까이 평균 / p95 ms', machine: true, cell: ({ b }) => pair(format.ms2(b.rotation.avg_ms), format.ms1(b.rotation.p95_ms)) },
];

const loadingColumns = [
  { head: 'stage-1 s', machine: true, cell: ({ a }) => format.seconds(a.loading.stages['stage-1']) },
  { head: 'stage-3 s', machine: true, cell: ({ a }) => format.seconds(a.loading.stages['stage-3']) },
  { head: '마지막 블록 s', machine: true, cell: ({ a }) => format.seconds(a.loading.lastBlock_ms) },
  { head: 'ready s', machine: true, cell: ({ a }) => format.seconds(a.loading.stages.ready) },
  {
    head: '긴 작업 수 / 합 / 최대 ms',
    machine: true,
    cell: ({ a }) => [format.count(a.loading.longTasks.count), format.msInt(a.loading.longTasks.total_ms), format.msInt(a.loading.longTasks.max_ms)].join(' / '),
  },
  { head: '조각 준비 CPU ms', machine: true, cell: ({ a }) => format.msInt(a.loading.cpu_ms?.chunkPrepare) },
  { head: '메인 파싱+디코딩 ms', machine: true, cell: ({ a }) => format.msInt((a.loading.cpu_ms?.mainParse ?? NaN) + (a.loading.cpu_ms?.mainDecode ?? NaN)) },
  { head: '힙(ready) MiB', machine: true, cell: ({ a }) => format.mib(a.loading.heapAtReady_bytes) },
];

const floorCells = (rotation) => [format.fps(rotation?.avgFps), format.ms1(rotation?.p95_ms), floorVerdict(rotation)];

export const TABLES = [
  {
    title: '1. 출발점과 최종 기본값 (첫 화면, 전체 레이어, dpr 2)',
    note: 'naive는 띄우는 동안 측정 기기 전체가 멈춰 시간을 재지 못했다. 그리기 호출은 측정 줄이 아니라 건물 214,581개 + 나머지 13번으로 센 값이다(process-log «naive 측정 포기»). 비교의 출발점은 merge다.',
    columns: [
      { head: '그리기 호출', machine: false, cell: ({ a }) => format.count(a.renderer.calls) },
      { head: '삼각형', machine: false, cell: ({ a }) => format.tenThousands(a.renderer.triangles) },
      { head: 'GPU 버퍼 MiB', machine: false, cell: ({ a }) => format.mib(a.gpuBytes) },
      { head: 'vsync 끔 평균 / p95 ms', machine: true, cell: ({ a }) => pair(format.ms2(a.rotation.avg_ms), format.ms1(a.rotation.p95_ms)) },
      { head: 'vsync 켬 fps / p95 ms', machine: true, cell: ({ b }) => (b ? pair(format.fps(b.rotation.avgFps), format.ms1(b.rotation.p95_ms)) : NONE) },
    ],
    rows: [
      { label: '`naive` 건물마다 메시', fixed: ['214,594 (센 값)', NONE, NONE, '측정 불가(기기 멈춤)', '측정 불가'] },
      { label: '`merge` 전체 병합 (그림자·AO·글래스 끔)', refs: { a: [P3, 'frame-merge-fit'] } },
      { label: '`chunk` 1 km + `lod` 3 km box (그림자·AO·글래스 끔)', refs: { a: [P3, 'frame-fit'] } },
      { label: '최종 기본값 (+ `shadow`·`ao` 100 %·`glass`)', refs: { a: [P4, 'frame-fit'], b: [P4, 'floor-fit'] } },
    ],
  },
  {
    title: '2. 건물 형상: merge · chunk · lod (M3, vsync 끔, 그림자·AO·글래스 끔)',
    note: '가까이는 카메라를 목표점에서 2 km로 당긴 시점이다.',
    columns: frameColumnsFitNear,
    rows: [
      { label: '`merge` (컬링 없음)', refs: fitNear(P3, 'frame-merge-fit', 'frame-merge-near') },
      { label: '`chunk` 1 km · `lod` 3 km box (기본)', refs: fitNear(P3, 'frame-fit', 'frame-near') },
      { label: '`chunk` 500 m', refs: fitNear(P3, 'frame-chunk-500-fit', 'frame-chunk-500-near') },
      { label: '`chunk` 2 km', refs: fitNear(P3, 'frame-chunk-2000-fit', 'frame-chunk-2000-near') },
      { label: '`lod` 끔', refs: fitNear(P3, 'frame-lod-off-fit', 'frame-lod-off-near') },
      { label: '`lod` roof (지붕면만)', refs: fitNear(P3, 'frame-roof-fit', 'frame-roof-near') },
    ],
  },
  {
    title: '3. 로딩: worker · stream · codec (M3, vsync 켬)',
    note: 'file은 받는 시간이 없는 `file://`, Fast 4G는 측정 스크립트가 띄운 gzip 로컬 서버에 DevTools Fast 4G 조건을 건 것이다. 마지막 줄만 실제 Pages 주소다. stream을 끄면 단계 3(와이어)이 없다.',
    columns: loadingColumns,
    rows: [
      { label: 'file · 기본', refs: { a: [P3, 'load-file'] } },
      { label: 'file · `worker` 끔', refs: { a: [P3, 'load-file-worker-off'] } },
      { label: 'file · `stream` 끔', refs: { a: [P3, 'load-file-stream-off'] } },
      { label: 'file · `codec` 끔 (JSON 변형)', refs: { a: [P3, 'load-file-codec-json'] } },
      { label: 'file · `chunk` 500 m', refs: { a: [P3, 'load-file-chunk-500'] } },
      { label: 'file · `chunk` 2 km', refs: { a: [P3, 'load-file-chunk-2000'] } },
      { label: 'Fast 4G · 기본', refs: { a: [P3, 'load-4g'] } },
      { label: 'Fast 4G · `worker` 끔', refs: { a: [P3, 'load-4g-worker-off'] } },
      { label: 'Fast 4G · `stream` 끔', refs: { a: [P3, 'load-4g-stream-off'] } },
      { label: 'Fast 4G · `codec` 끔 (JSON 변형)', refs: { a: [P3, 'load-4g-codec-json'] } },
      { label: 'Pages 주소 + Fast 4G · 최종 기본값', refs: { a: [PAGES, 'load-pages-4g'] } },
    ],
  },
  {
    title: '4. 완성 장면: shadow · ao · glass · dpr (M4, vsync 끔, 첫 화면)',
    columns: [
      { head: '그리기 호출', machine: false, cell: ({ a }) => format.count(a.renderer.calls) },
      { head: '삼각형', machine: false, cell: ({ a }) => format.tenThousands(a.renderer.triangles) },
      { head: '평균 ms', machine: true, cell: ({ a }) => format.ms2(a.rotation.avg_ms) },
      { head: 'p95 ms', machine: true, cell: ({ a }) => format.ms1(a.rotation.p95_ms) },
      { head: '최대 ms', machine: true, cell: ({ a }) => format.ms1(a.rotation.max_ms) },
      { head: '50 ms 넘는 프레임', machine: true, cell: ({ a }) => format.count(a.rotation.slowFrames) },
    ],
    rows: [
      { label: '기본 (`shadow`·`ao`·`glass` 켬, `dpr` 2)', refs: { a: [P4, 'frame-fit'] } },
      { label: '`shadow` 끔', refs: { a: [P4, 'frame-shadow-off-fit'] } },
      { label: '`ao` 끔', refs: { a: [P4, 'frame-ao-off-fit'] } },
      { label: '`shadow`·`ao` 끔', refs: { a: [P4, 'frame-finish-off-fit'] } },
      { label: '`glass` 끔', refs: { a: [P4, 'frame-glass-off-fit'] } },
      { label: '`dpr` 1', refs: { a: [P4, 'frame-dpr-1-fit'] } },
      { label: '`dpr` 1.5', refs: { a: [P4, 'frame-dpr-1.5-fit'] } },
    ],
  },
  {
    title: '5. AO 해상도 (M4a, vsync 끔)',
    note: 'GTAO 버퍼만 화면 픽셀의 비율로 줄인다. 장면과 합성 버퍼는 화면 픽셀 그대로다.',
    columns: [
      { head: '첫 화면 평균 / p95 ms', machine: true, cell: ({ a }) => pair(format.ms2(a.rotation.avg_ms), format.ms1(a.rotation.p95_ms)) },
      { head: '가까이 평균 / p95 ms', machine: true, cell: ({ b }) => pair(format.ms2(b.rotation.avg_ms), format.ms1(b.rotation.p95_ms)) },
    ],
    rows: [
      { label: '`ao` 100 %', refs: fitNear(AO, 'frame-ao-100-fit', 'frame-ao-100-near') },
      { label: '`ao` 75 %', refs: fitNear(AO, 'frame-ao-75-fit', 'frame-ao-75-near') },
      { label: '`ao` 50 %', refs: fitNear(AO, 'frame-ao-50-fit', 'frame-ao-50-near') },
      { label: '`ao` 25 %', refs: fitNear(AO, 'frame-ao-25-fit', 'frame-ao-25-near') },
      { label: '`ao` 끔', refs: fitNear(AO, 'frame-ao-off-fit', 'frame-ao-off-near') },
    ],
  },
  {
    title: '6. 완성 후 회전 하한 (vsync 켬, 주 화면 120 Hz, 평균 50 fps 이상 · p95 33 ms 이하)',
    note: '그림자·글래스 켬, dpr 2. Pages 줄은 Fast 4G 로딩이 끝난 뒤 첫 화면에서 잰 회전이다.',
    columns: [
      { head: '첫 화면 fps', machine: true, cell: ({ a }) => floorCells(a.rotation)[0] },
      { head: 'p95 ms', machine: true, cell: ({ a }) => floorCells(a.rotation)[1] },
      { head: '판정', machine: true, cell: ({ a }) => floorCells(a.rotation)[2] },
      { head: '가까이 fps', machine: true, cell: ({ b }) => floorCells(b?.rotation)[0] },
      { head: 'p95 ms', machine: true, cell: ({ b }) => floorCells(b?.rotation)[1] },
      { head: '판정', machine: true, cell: ({ b }) => floorCells(b?.rotation)[2] },
    ],
    rows: [
      { label: '기본 `ao` 100 % (M4)', refs: fitNear(P4, 'floor-fit', 'floor-near') },
      { label: '`ao` 75 %', refs: fitNear(AO, 'floor-ao-75-fit', 'floor-ao-75-near') },
      { label: '`ao` 50 %', refs: fitNear(AO, 'floor-ao-50-fit', 'floor-ao-50-near') },
      { label: '`ao` 25 %', refs: fitNear(AO, 'floor-ao-25-fit', 'floor-ao-25-near') },
      { label: 'Pages 주소 · 기본 `ao` 100 %', refs: { a: [PAGES, 'load-pages-4g'] } },
    ],
  },
];

function referencedLines(lines) {
  return TABLES.flatMap((t) => t.rows.filter((r) => r.refs).flatMap((r) => Object.values(resolveRefs(r.refs, lines))));
}

const unique = (values) => [...new Set(values.filter(Boolean))];

export function describeEnvironment(lines) {
  const used = referencedLines(lines);
  const devices = unique(used.map((l) => l.env?.device));
  const chromes = unique(used.map((l) => l.env?.chrome));
  const renderers = unique(used.map((l) => l.env?.webglRenderer));
  const windows = unique(used.map((l) => `${l.condition.viewport.join('×')}, dpr ${l.condition.dpr}`));
  const throttles = unique(used.map((l) => l.condition.throttle?.preset && `${l.condition.throttle.preset} = 받기 ${format.count(l.condition.throttle.download_Bps)} B/s, 지연 ${l.condition.throttle.latency_ms} ms`));
  const commits = unique(used.map((l) => l.build?.commit?.slice(0, 7)));
  return [
    `- 측정 기기: ${devices.join(', ')} · ${chromes.join(', ')} · ${renderers.join(', ')}`,
    `- 창: ${windows.join(', ')} · 네트워크 조건: ${throttles.join(', ')}`,
    `- 잰 빌드(소스 커밋): ${commits.map((c) => `\`${c}\``).join(', ')} · 모든 값은 3회 중앙값 줄이다`,
  ].join('\n');
}

export function renderTables(lines) {
  return [
    '열 이름의 ◇는 기계와 무관한 지표(`renderer.info`, 앱이 만든 GPU 버퍼 크기), ◆는 기계마다 다른 지표(시간, 힙)다. 측정 줄은 `docs/perf/<측정 목록>.json`의 실행 이름이다.',
    '',
    describeEnvironment(lines),
    '',
    TABLES.map((def) => renderTable(def, lines)).join('\n\n'),
  ].join('\n');
}

export function readmeHasTables(readme, tables) {
  return readme.includes(tables.trim());
}

async function main(args) {
  const results = parseResults(await readFile(join(ROOT, 'docs', 'perf', 'results.jsonl'), 'utf8'));
  const tables = renderTables(results);
  const checkAt = args.indexOf('--check');
  if (checkAt < 0) {
    console.log(tables);
    return;
  }
  const readmePath = resolve(args[checkAt + 1] ?? join(ROOT, 'README.md'));
  if (!readmeHasTables(await readFile(readmePath, 'utf8'), tables)) {
    throw new Error(`${readmePath}의 결과 표가 node scripts/perf-table.mjs 출력과 다릅니다`);
  }
  console.log(`✓ ${readmePath}의 결과 표가 results.jsonl과 같습니다`);
}

if (import.meta.main) runMain(main);
