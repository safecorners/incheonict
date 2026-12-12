// 소방용수시설(소화전·급수탑·저수조·비상소화장치) 정제: 표준데이터 원본 → maps/processed/hydrants.json
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { ROOT, readManifestEntry, writeManifestEntry, appendProcessLog, nowKst } from '../lib/common.mjs';
import { parseStandardPage } from '../lib/datago-standard.mjs';
import { normalizeLonLat } from '../../src/geo/project.js';

// 시설유형코드(fcltySeCode). 공식 페이지에 코드표가 없어 원본의 fcltyNo 표기로 확인했다(2026-12-12, process-log Task 6):
// fcltyNo에 '소화전'이 든 153건은 모두 1, '지하식' 35건은 2, '급수탑' 20건은 3, '저수조' 11건은 4,
// '승하강' 6건은 5, '비소함'(비상소화장치함) 50건은 6이었다. 다른 코드에 섞인 경우는 없다.
export const HYDRANT_TYPES = {
  1: { type: '소화전', subtype: '지상식' },
  2: { type: '소화전', subtype: '지하식' },
  3: { type: '급수탑' },
  4: { type: '저수조' },
  5: { type: '소화전', subtype: '승하강식' },
  6: { type: '비상소화장치' },
};

const text = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v));
const inBbox = ([lon, lat], [w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n;

export function buildHydrants(items, bbox) {
  const stats = { raw: items.length, inWindow: 0, swapped: 0, suffixed: 0, byType: {}, dropped: { outOfWindow: 0, noCoord: 0, unknownType: 0, duplicate: 0 } };
  const hydrants = [];
  const seen = new Map(); // 기본 id → [좌표 키…]
  for (const it of items) {
    const code = text(it.fcltySeCode);
    const kind = HYDRANT_TYPES[code];
    if (!kind) { stats.dropped.unknownType++; continue; }
    const coord = normalizeLonLat(it.longitude, it.latitude);
    if (!coord) { stats.dropped.noCoord++; continue; }
    if (coord[0] !== Number(it.longitude)) stats.swapped++;
    if (!inBbox(coord, bbox)) { stats.dropped.outOfWindow++; continue; }

    // 시설번호는 유일하지 않다: 같은 번호에 유형이 다른 시설(소화전과 급수탑 등)이 있고, 유형까지 같은데 위치가 다른 경우도 있다.
    const base = `${code}:${text(it.fcltyNo)}`;
    const coordKey = coord.join(',');
    const prior = seen.get(base) ?? [];
    if (prior.includes(coordKey)) { stats.dropped.duplicate++; continue; }
    prior.push(coordKey);
    seen.set(base, prior);
    const id = prior.length === 1 ? base : `${base}~${prior.length}`;
    if (prior.length > 1) stats.suffixed++;

    const h = { id, type: kind.type };
    if (kind.subtype) h.subtype = kind.subtype;
    h.typeCode = code;
    const center = text(it.safeCnterNm);
    if (center) h.center = center;
    h.coord = coord;
    const address = text(it.rdnmadr) || text(it.lnmadr);
    if (address) h.address = address;
    const location = text(it.descLc);
    if (location) h.location = location;
    const institution = text(it.institutionNm);
    if (institution) h.institution = institution;
    const prtc = text(it.prtcYn);
    if (prtc === 'Y' || prtc === 'N') h.protector = prtc === 'Y';
    const year = Number(text(it.installationYear));
    if (text(it.installationYear) && Number.isFinite(year)) h.installYear = year;
    const pressure = Number(text(it.waterPressr));
    if (text(it.waterPressr) && Number.isFinite(pressure)) h.pressure = pressure;

    hydrants.push(h);
    stats.inWindow++;
    stats.byType[kind.type] = (stats.byType[kind.type] ?? 0) + 1;
  }
  return { hydrants, stats };
}

export async function readStandardItems(entry) {
  const pages = await Promise.all(entry.rawFiles.map(async (f) => parseStandardPage(await readFile(join(ROOT, f), 'utf8'))));
  return pages.flatMap((p) => p.items);
}

export async function processHydrants() {
  const entry = await readManifestEntry('hydrants');
  if (!entry?.rawFiles?.length) throw new Error('manifest에 hydrants 수집 기록이 없습니다. 먼저 node scripts/collect-datago.mjs hydrants를 실행하세요.');
  const window = JSON.parse(await readFile(join(ROOT, 'maps', 'processed', 'window.json'), 'utf8'));
  const items = await readStandardItems(entry);
  const { hydrants, stats } = buildHydrants(items, window.bbox);
  const referenceDates = [...new Set(items.map((i) => text(i.referenceDate)).filter(Boolean))].sort();

  const meta = { source: 'hydrants', sourceName: entry.source, referenceDate: referenceDates.at(-1), fetchedAt: entry.fetchedAt, generatedAt: nowKst(), count: hydrants.length };
  await mkdir(join(ROOT, 'maps', 'processed'), { recursive: true });
  await writeFile(join(ROOT, 'maps', 'processed', 'hydrants.json'), `${JSON.stringify({ meta, hydrants })}\n`);

  const byQuery = Object.fromEntries((entry.queries ?? []).map((q) => [q.label, q.totalCount]));
  entry.counts = { raw: stats.raw, byQuery, inWindow: stats.inWindow, byType: stats.byType, swappedCoord: stats.swapped, idSuffixed: stats.suffixed, dropped: stats.dropped };
  entry.referenceDates = referenceDates;
  entry.processedAt = nowKst();
  await writeManifestEntry(entry);

  const summary = [
    `원본 ${stats.raw}건 (${Object.entries(byQuery).map(([k, v]) => `${k} ${v}`).join(', ')}) → 데이터 창 안 ${stats.inWindow}건`,
    `유형별: ${Object.entries(stats.byType).map(([k, v]) => `${k} ${v}`).join(', ')}`,
    `버림: 창 밖 ${stats.dropped.outOfWindow}, 좌표 없음 ${stats.dropped.noCoord}, 알 수 없는 유형 ${stats.dropped.unknownType}, 완전 중복 ${stats.dropped.duplicate}`,
    `위경도 뒤바뀜 바로잡음 ${stats.swapped}건, 같은 번호·유형에 위치가 달라 id 접미사를 붙인 시설 ${stats.suffixed}건`,
    `기준일: ${referenceDates.join(', ')}`,
  ];
  await appendProcessLog('소방용수시설 정제', summary);
  return summary;
}
