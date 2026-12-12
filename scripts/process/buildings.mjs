// 건물 정제: 브이월드 GIS건물통합정보 인천 SHP(EPSG:5186) → 데이터 창에 든 건물 → maps/processed/buildings.json
// 파일을 스트리밍으로 읽는다(.shp 청크, .dbf 레코드 단위). 속성 매핑과 높이 채우기 규칙은 SPEC «건물 속성 매핑».
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, readManifestEntry, writeManifestEntry, appendProcessLog, nowKst } from '../lib/common.mjs';
import { readShpRecords, groupRings, parsePrj, signedArea } from '../lib/shp.mjs';
import { openDbf } from '../lib/dbf.mjs';
import { createIdAssigner } from '../lib/points.mjs';
import { tmInverse, tmForward, EPSG5186 } from '../../src/geo/tm.js';

export const SHP_DIR = join(ROOT, 'maps', 'raw', 'manual', 'vworld-buildings');
export const SHP_BASE = 'AL_D010_28_20261209';
export const FLOOR_HEIGHT_M = 3;
export const DEFAULT_HEIGHT_M = 3;
export const MIN_SHAPE_AREA_M2 = 1; // 이보다 작은 외곽선은 그릴 수 없는 찌꺼기 도형으로 본다
const FIELDS = ['A1', 'A2', 'A4', 'A5', 'A6', 'A9', 'A12', 'A16', 'A22', 'A23', 'A24', 'A25', 'A26'];
const EXTS = ['shp', 'shx', 'dbf', 'prj'];

export function checkShpSet(dir, base) {
  const names = EXTS.map((e) => `${base}.${e}`);
  return { names, missing: names.filter((n) => !existsSync(join(dir, n))) };
}

// 높이: A16 > 0이면 그대로, 아니면 지상층수 × 3 m, 그것도 없으면 3 m. 어느 규칙을 썼는지 남긴다.
export function fillHeight(height, floors) {
  if (height > 0) return { height_m: height, heightSource: 'height' };
  if (floors > 0) return { height_m: floors * FLOOR_HEIGHT_M, heightSource: 'floors' };
  return { height_m: DEFAULT_HEIGHT_M, heightSource: 'default' };
}

// WGS84 데이터 창의 네 모서리와 변 위의 점을 모두 품는 EPSG:5186 bbox(+여유 m). .shp를 빠르게 거르는 데 쓴다.
export function tmFilterBbox([w, s, e, n], margin_m = 100, params = EPSG5186) {
  const xs = [];
  const ys = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    for (const p of [[w + (e - w) * t, s], [w + (e - w) * t, n], [w, s + (n - s) * t], [e, s + (n - s) * t]]) {
      const [x, y] = tmForward(p, params);
      xs.push(x);
      ys.push(y);
    }
  }
  return [Math.min(...xs) - margin_m, Math.min(...ys) - margin_m, Math.max(...xs) + margin_m, Math.max(...ys) + margin_m];
}

// 건물명(A24) + 건물동명(A25). 원본에는 둘이 같거나(예: '리더스타워 A동' 두 번) 한쪽이 다른 쪽을 품는 경우가 있다.
export function buildingName(name, dong) {
  if (!name || !dong) return name || dong || '';
  if (dong.includes(name)) return dong;
  if (name.includes(dong)) return name;
  return `${name} ${dong}`;
}

const round7 = (v) => Math.round(v * 1e7) / 1e7;
const round2 = (v) => Math.round(v * 100) / 100;

// 원본 레코드 하나 → { building } 또는 { reason }. 꼭짓점이 하나라도 창 밖이면 버린다(창 경계에 걸친 건물 포함).
export function buildBuilding(rec, v, { window, deleted = false, params = EPSG5186 }) {
  if (deleted) return { reason: 'deleted' };
  const polys = groupRings(rec.rings).filter((p) => p[0].length >= 4);
  if (!polys.length) return { reason: 'emptyShape' };

  const [w, s, e, n] = window;
  let inside = 0;
  let total = 0;
  const toWgs = (ring) => ring.map((xy) => {
    const [lon, lat] = tmInverse(xy, params);
    total++;
    if (lon >= w && lon <= e && lat >= s && lat <= n) inside++;
    return [round7(lon), round7(lat)];
  });
  // 가장 큰 부분을 ring으로, 나머지는 parts로
  const sized = polys.map((p) => ({ p, area: Math.abs(signedArea(p[0])) - p.slice(1).reduce((a, h) => a + Math.abs(signedArea(h)), 0) }));
  sized.sort((a, b) => b.area - a.area);
  const shapeArea = sized.reduce((a, x) => a + x.area, 0);
  const wgs = sized.map(({ p }) => p.map(toWgs));
  if (inside === 0) return { reason: 'outOfWindow' };
  if (inside < total) return { reason: 'straddlesWindow' };
  if (shapeArea < MIN_SHAPE_AREA_M2) return { reason: 'degenerate' };

  const b = { id: v.A1 };
  const [main, ...rest] = wgs;
  b.ring = main[0];
  if (main.length > 1) b.holes = main.slice(1);
  if (rest.length) b.parts = rest;
  Object.assign(b, fillHeight(v.A16, v.A26));
  if (v.A26 > 0) b.floors = v.A26;
  if (v.A9) b.use = v.A9;
  if (v.A4) b.address = [v.A4, v.A6 === '2' ? '산' : '', v.A5].filter(Boolean).join(' ');
  const name = buildingName(v.A24, v.A25);
  if (name) b.name = name;
  const areaFromShape = !(v.A12 > 0);
  b.area_m2 = areaFromShape ? round2(shapeArea) : v.A12;
  b.pnu = v.A2;
  b.srcIndex = rec.index;
  return { building: b, areaFromShape, sigungu: v.A23, referenceDate: v.A22 };
}

export async function processBuildings() {
  const { missing } = checkShpSet(SHP_DIR, SHP_BASE);
  if (missing.length) throw new Error(`브이월드 SHP 파일이 없습니다: ${missing.join(', ')} (maps/raw/manual/README.md 참고)`);
  const entry = await readManifestEntry('buildings');
  if (!entry) throw new Error('manifest에 buildings 기록이 없습니다. 먼저 node scripts/collect-vworld.mjs buildings를 실행하세요.');
  const params = parsePrj(await readFile(join(SHP_DIR, `${SHP_BASE}.prj`), 'utf8'));
  if (params.epsg !== 5186) throw new Error(`.prj가 EPSG:5186이 아닙니다 (${params.epsg})`);
  const win = JSON.parse(await readFile(join(ROOT, 'maps', 'processed', 'window.json'), 'utf8'));

  const filterBbox = tmFilterBbox(win.bbox, 100, params);
  const dbf = await openDbf(join(SHP_DIR, `${SHP_BASE}.dbf`));
  const buildings = [];
  const ids = createIdAssigner();
  const stats = { raw: dbf.header.count, candidates: 0, kept: 0, heightSource: {}, bySigungu: {}, areaFromShape: 0, withHoles: 0, multiPart: 0, idSuffixed: 0, dropped: { outOfWindow: 0, straddlesWindow: 0, deleted: 0, emptyShape: 0, degenerate: 0, duplicate: 0 } };
  const refDates = new Set();
  const started = Date.now();
  try {
    for await (const rec of readShpRecords(join(SHP_DIR, `${SHP_BASE}.shp`), { filterBbox })) {
      stats.candidates++;
      const row = await dbf.read(rec.index, FIELDS);
      const r = buildBuilding(rec, row.values, { window: win.bbox, deleted: row.deleted, params });
      if (r.reason) { stats.dropped[r.reason]++; continue; }
      const id = ids.assign(r.building.id, r.building.ring[0]);
      if (!id) { stats.dropped.duplicate++; continue; }
      r.building.id = id;
      buildings.push(r.building);
      stats.heightSource[r.building.heightSource] = (stats.heightSource[r.building.heightSource] ?? 0) + 1;
      stats.bySigungu[r.sigungu] = (stats.bySigungu[r.sigungu] ?? 0) + 1;
      if (r.areaFromShape) stats.areaFromShape++;
      if (r.building.holes) stats.withHoles++;
      if (r.building.parts) stats.multiPart++;
      if (r.referenceDate) refDates.add(r.referenceDate);
    }
  } finally {
    await dbf.close();
  }
  stats.dropped.outOfWindow += stats.raw - stats.candidates; // bbox로 미리 건너뛴 레코드
  stats.kept = buildings.length;
  stats.idSuffixed = ids.stats.suffixed;
  const elapsed_s = (Date.now() - started) / 1000;

  const referenceDate = [...refDates].sort().at(-1)?.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const meta = {
    source: 'buildings', sourceName: entry.source, referenceDate, crs: 'EPSG:4326 (원본 EPSG:5186에서 변환)', generatedAt: nowKst(), count: buildings.length,
    heightRule: `A16 > 0이면 그대로, 아니면 지상층수 × ${FLOOR_HEIGHT_M} m, 그것도 없으면 ${DEFAULT_HEIGHT_M} m`,
    coverageNote: '인천 SHP만 쓴다. 데이터 창의 시흥시(경기) 구역에는 건물이 없다.',
  };
  const outPath = join(ROOT, 'maps', 'processed', 'buildings.json');
  await mkdir(join(ROOT, 'maps', 'processed'), { recursive: true });
  // 한 줄에 건물 하나: diff와 부분 읽기가 쉽다.
  await writeFile(outPath, `{"meta":${JSON.stringify(meta)},"buildings":[\n${buildings.map((b) => JSON.stringify(b)).join(',\n')}\n]}\n`);
  const bytes = (await stat(outPath)).size;

  entry.counts = stats;
  entry.referenceDate = referenceDate;
  entry.processedAt = nowKst();
  await writeManifestEntry(entry);

  const pct = (k) => `${k} ${stats.heightSource[k] ?? 0} (${(((stats.heightSource[k] ?? 0) / stats.kept) * 100).toFixed(1)}%)`;
  const summary = [
    `원본 ${stats.raw}건 → bbox 후보 ${stats.candidates}건 → 데이터 창 안 ${stats.kept}건 (${elapsed_s.toFixed(1)}초, ${(bytes / 1024 / 1024).toFixed(1)} MiB)`,
    `버림: 창 밖 ${stats.dropped.outOfWindow}, 창 경계에 걸침 ${stats.dropped.straddlesWindow}, 삭제 표시 ${stats.dropped.deleted}, 빈 도형 ${stats.dropped.emptyShape}, 1 m² 미만 찌꺼기 도형 ${stats.dropped.degenerate}, 완전 중복 ${stats.dropped.duplicate}`,
    `높이 출처: ${['height', 'floors', 'default'].map(pct).join(', ')}`,
    `시군구별(A23): ${Object.entries(stats.bySigungu).sort().map(([k, c]) => `${k} ${c}`).join(', ')}`,
    `면적을 외곽선으로 계산 ${stats.areaFromShape}건, 구멍 있음 ${stats.withHoles}건, 여러 부분 ${stats.multiPart}건, id 접미사 ${stats.idSuffixed}건`,
    `데이터 기준일(A22): ${[...refDates].sort().join(', ')}. 시흥시(경기) 구역은 인천 SHP 범위 밖이라 건물이 비어 있다.`,
  ];
  await appendProcessLog('건물 정제', summary);
  return summary;
}
