import { readFile, mkdir, open, rm, rename } from 'node:fs/promises';
import { existsSync, createReadStream } from 'node:fs';
import { join, dirname } from 'node:path';

import { ROOT, readManifestEntry, writeRegionRecord, appendProcessLog, nowKst } from '../lib/common.mjs';
import { readShpRecords, groupRings, parsePrj, signedArea } from '../lib/shp.mjs';
import { openDbf } from '../lib/dbf.mjs';
import { createIdAssigner, insideTestOf } from '../lib/points.mjs';
import { regionArea } from '../lib/region.mjs';
import { tmInverse, tmForward, EPSG5186 } from '../../src/geo/tm.js';

export const SHP_DIR = join(ROOT, 'maps', 'raw', 'manual', 'vworld-buildings');
export const SHP_BASE = 'AL_D010_28_20261209';
export const FLOOR_HEIGHT_M = 3;
export const DEFAULT_HEIGHT_M = 3;
export const MAX_FLOOR_HEIGHT_M = 30;
export const FIRST_APPROVAL_YEAR = 1801;
export const MIN_SHAPE_AREA_M2 = 1;
const FIELDS = ['A1', 'A2', 'A4', 'A5', 'A6', 'A9', 'A12', 'A13', 'A16', 'A22', 'A23', 'A24', 'A25', 'A26'];
const EXTS = ['shp', 'shx', 'dbf', 'prj'];

export function checkShpSet(dir, base) {
  const names = EXTS.map((e) => `${base}.${e}`);
  return { names, missing: names.filter((n) => !existsSync(join(dir, n))) };
}

export function fillHeight(height, floors) {
  if (floors > 0 && height / floors > MAX_FLOOR_HEIGHT_M) return { height_m: floors * FLOOR_HEIGHT_M, heightSource: 'corrected', rawHeight_m: height };
  if (height > 0) return { height_m: height, heightSource: 'height' };
  if (floors > 0) return { height_m: floors * FLOOR_HEIGHT_M, heightSource: 'floors' };
  return { height_m: DEFAULT_HEIGHT_M, heightSource: 'default' };
}

const isCalendarDate = (iso) => {
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(iso);
};

export function approvalYear(text, referenceDate) {
  if (!text) return { status: 'empty' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return { status: 'badFormat' };
  if (!isCalendarDate(text)) return { status: 'badDate' };
  const year = Number(text.slice(0, 4));
  if (year < FIRST_APPROVAL_YEAR || text.replaceAll('-', '') > referenceDate) return { status: 'outOfRange' };
  return { year, status: 'known' };
}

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

export function buildingName(name, dong) {
  if (!name || !dong) return name || dong || '';
  if (dong.includes(name)) return dong;
  if (name.includes(dong)) return name;
  return `${name} ${dong}`;
}

const YEAR_UNKNOWN_REASONS = { empty: '빈 값', badFormat: '형식 다름', badDate: '달력에 없는 날', outOfRange: `${FIRST_APPROVAL_YEAR}년 전이거나 기준일 뒤` };

const rawFloorHeight = (b) => b.rawHeight_m / b.floors;

export function correctedHeightLines(buildings) {
  return buildings
    .filter((b) => b.heightSource === 'corrected')
    .sort((a, b) => rawFloorHeight(b) - rawFloorHeight(a))
    .map((b) => {
      const place = [b.address ?? '주소 없음', b.name].filter(Boolean).join(' ');
      return `${place} (${b.use ?? '용도 없음'}, ${Math.round(b.area_m2)} m²): 지상 ${b.floors}층, ${b.rawHeight_m} m → ${b.height_m} m`;
    });
}

export const addressDistrict = (address) => address?.split(' ')[1] || '(없음)';

const round7 = (v) => Math.round(v * 1e7) / 1e7;
const round2 = (v) => Math.round(v * 100) / 100;

export function buildBuilding(rec, v, { window, deleted = false, params = EPSG5186 }) {
  if (deleted) return { reason: 'deleted' };
  const polys = groupRings(rec.rings).filter((p) => p[0].length >= 4);
  if (!polys.length) return { reason: 'emptyShape' };

  const isInside = insideTestOf(window);
  let inside = 0;
  let total = 0;
  const toWgs = (ring) => ring.map((xy) => {
    const [lon, lat] = tmInverse(xy, params);
    const point = [round7(lon), round7(lat)];
    total++;
    if (isInside(point)) inside++;
    return point;
  });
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
  const approval = approvalYear(v.A13, v.A22);
  if (approval.year) b.year = approval.year;
  if (v.A9) b.use = v.A9;
  if (v.A4) b.address = [v.A4, v.A6 === '2' ? '산' : '', v.A5].filter(Boolean).join(' ');
  const name = buildingName(v.A24, v.A25);
  if (name) b.name = name;
  const areaFromShape = !(v.A12 > 0);
  b.area_m2 = areaFromShape ? round2(shapeArea) : v.A12;
  b.pnu = v.A2;
  b.srcIndex = rec.index;
  return { building: b, areaFromShape, yearStatus: approval.status, sigungu: v.A23, referenceDate: v.A22 };
}

const FLUSH_BYTES = 1 << 20;

export async function createBuildingsWriter(outPath) {
  await mkdir(dirname(outPath), { recursive: true });
  const bodyPath = `${outPath}.body`;
  const body = await open(bodyPath, 'w');
  let count = 0;
  let pending = [];
  let pendingBytes = 0;
  const flush = async () => {
    if (!pending.length) return;
    await body.write(pending.join(''));
    pending = [];
    pendingBytes = 0;
  };
  return {
    async add(building) {
      const text = `${count++ ? ',\n' : ''}${JSON.stringify(building)}`;
      pending.push(text);
      pendingBytes += text.length;
      if (pendingBytes >= FLUSH_BYTES) await flush();
    },
    async finish(meta) {
      const tmpPath = `${outPath}.tmp-${process.pid}`;
      let out = null;
      let bytes = 0;
      const write = async (chunk) => { bytes += (await out.write(chunk)).bytesWritten; };
      try {
        await flush();
        await body.close();
        out = await open(tmpPath, 'w');
        await write(`{"meta":${JSON.stringify(meta)},"buildings":[\n`);
        for await (const chunk of createReadStream(bodyPath)) await write(chunk);
        await write('\n]}\n');
        await out.close();
        out = null;
        await rename(tmpPath, outPath);
      } catch (err) {
        await body.close().catch(() => {});
        await out?.close().catch(() => {});
        await rm(tmpPath, { force: true });
        throw err;
      } finally {
        await rm(bodyPath, { force: true });
      }
      return bytes;
    },
    async abort() {
      await body.close().catch(() => {});
      await rm(bodyPath, { force: true });
    },
  };
}

export async function processBuildings({ dir, region }) {
  const { missing } = checkShpSet(SHP_DIR, SHP_BASE);
  if (missing.length) throw new Error(`브이월드 SHP 파일이 없습니다: ${missing.join(', ')} (maps/raw/manual/README.md 참고)`);
  const entry = await readManifestEntry('buildings');
  if (!entry) throw new Error('manifest에 buildings 기록이 없습니다. 먼저 node scripts/collect-vworld.mjs buildings를 실행하세요.');
  const params = parsePrj(await readFile(join(SHP_DIR, `${SHP_BASE}.prj`), 'utf8'));
  if (params.epsg !== 5186) throw new Error(`.prj가 EPSG:5186이 아닙니다 (${params.epsg})`);
  const win = JSON.parse(await readFile(join(dir, 'window.json'), 'utf8'));

  const filterBbox = tmFilterBbox(win.bbox, 100, params);
  const area = await regionArea(region);
  const outPath = join(dir, 'buildings.json');
  const dbf = await openDbf(join(SHP_DIR, `${SHP_BASE}.dbf`));
  const writer = await createBuildingsWriter(outPath).catch(async (err) => { await dbf.close(); throw err; });
  const ids = createIdAssigner();
  const stats = { raw: dbf.header.count, candidates: 0, kept: 0, heightSource: {}, approvalYear: {}, bySigungu: {}, byAddressDistrict: {}, areaFromShape: 0, withHoles: 0, multiPart: 0, idSuffixed: 0, dropped: { outOfWindow: 0, straddlesWindow: 0, deleted: 0, emptyShape: 0, degenerate: 0, duplicate: 0 } };
  const refDates = new Set();
  const corrected = [];
  const started = Date.now();
  try {
    for await (const rec of readShpRecords(join(SHP_DIR, `${SHP_BASE}.shp`), { filterBbox })) {
      stats.candidates++;
      const row = await dbf.read(rec.index, FIELDS);
      const r = buildBuilding(rec, row.values, { window: area, deleted: row.deleted, params });
      if (r.reason) { stats.dropped[r.reason]++; continue; }
      const id = ids.assign(r.building.id, r.building.ring[0]);
      if (!id) { stats.dropped.duplicate++; continue; }
      r.building.id = id;
      await writer.add(r.building);
      stats.kept++;
      stats.heightSource[r.building.heightSource] = (stats.heightSource[r.building.heightSource] ?? 0) + 1;
      stats.bySigungu[r.sigungu] = (stats.bySigungu[r.sigungu] ?? 0) + 1;
      const district = addressDistrict(r.building.address);
      stats.byAddressDistrict[district] = (stats.byAddressDistrict[district] ?? 0) + 1;
      if (r.building.heightSource === 'corrected') corrected.push(r.building);
      stats.approvalYear[r.yearStatus] = (stats.approvalYear[r.yearStatus] ?? 0) + 1;
      if (r.areaFromShape) stats.areaFromShape++;
      if (r.building.holes) stats.withHoles++;
      if (r.building.parts) stats.multiPart++;
      if (r.referenceDate) refDates.add(r.referenceDate);
    }
  } catch (err) {
    await writer.abort();
    throw err;
  } finally {
    await dbf.close();
  }
  stats.dropped.outOfWindow += stats.raw - stats.candidates;
  stats.idSuffixed = ids.stats.suffixed;
  const elapsed_s = (Date.now() - started) / 1000;

  const referenceDate = [...refDates].sort().at(-1)?.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const meta = {
    source: 'buildings', sourceName: entry.source, referenceDate, crs: 'EPSG:4326 (원본 EPSG:5186에서 변환)', generatedAt: nowKst(), count: stats.kept,
    heightRule: `층당 ${MAX_FLOOR_HEIGHT_M} m를 넘으면 지상층수 × ${FLOOR_HEIGHT_M} m로 고치고 원값은 rawHeight_m에 둠. A16 > 0이면 그대로, 아니면 지상층수 × ${FLOOR_HEIGHT_M} m, 그것도 없으면 ${DEFAULT_HEIGHT_M} m`,
    yearRule: `A13(사용승인일자)의 연도. ${FIRST_APPROVAL_YEAR}년 전, 데이터 기준일 뒤, 달력에 없는 날은 모름`,
    coverageNote: region.buildingsCoverageNote,
  };
  const bytes = await writer.finish(meta);
  const maxRss_MiB = process.resourceUsage().maxRSS / 1024;

  await writeRegionRecord('buildings', region.id, { counts: stats, referenceDate, processedAt: nowKst() });

  const pct = (k) => `${k} ${stats.heightSource[k] ?? 0} (${(((stats.heightSource[k] ?? 0) / stats.kept) * 100).toFixed(1)}%)`;
  const summary = [
    `원본 ${stats.raw}건 → bbox 후보 ${stats.candidates}건 → 데이터 창 안 ${stats.kept}건 (${elapsed_s.toFixed(1)}초, ${(bytes / 1024 / 1024).toFixed(1)} MiB, 프로세스 최대 RSS ${maxRss_MiB.toFixed(0)} MiB)`,
    `버림: 창 밖 ${stats.dropped.outOfWindow}, 창 경계에 걸침 ${stats.dropped.straddlesWindow}, 삭제 표시 ${stats.dropped.deleted}, 빈 도형 ${stats.dropped.emptyShape}, 1 m² 미만 찌꺼기 도형 ${stats.dropped.degenerate}, 완전 중복 ${stats.dropped.duplicate}`,
    `높이 출처: ${['height', 'floors', 'default', 'corrected'].map(pct).join(', ')}`,
    `층당 ${MAX_FLOOR_HEIGHT_M} m를 넘어 표시 높이를 고친 건물 ${corrected.length}동 (사람 확인 필요):`,
    ...correctedHeightLines(corrected).map((line) => `  ${line}`),
    `사용승인연도(A13): 앎 ${stats.approvalYear.known ?? 0}동. 모름 — ${Object.entries(YEAR_UNKNOWN_REASONS).map(([status, reason]) => `${reason} ${stats.approvalYear[status] ?? 0}`).join(', ')}`,
    `시군구별(A23): ${Object.entries(stats.bySigungu).sort().map(([k, c]) => `${k} ${c}`).join(', ')}`,
    `주소의 구별: ${Object.entries(stats.byAddressDistrict).sort().map(([k, c]) => `${k} ${c}`).join(', ')}`,
    `면적을 외곽선으로 계산 ${stats.areaFromShape}건, 구멍 있음 ${stats.withHoles}건, 여러 부분 ${stats.multiPart}건, id 접미사 ${stats.idSuffixed}건`,
    `데이터 기준일(A22): ${[...refDates].sort().join(', ')}. ${region.buildingsCoverageNote}`,
  ];
  await appendProcessLog('건물 정제', summary);
  return summary;
}
