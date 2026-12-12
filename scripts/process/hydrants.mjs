import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { ROOT, readManifestEntry, writeRegionRecord, appendProcessLog, nowKst } from '../lib/common.mjs';
import { parseStandardPage } from '../lib/datago-standard.mjs';
import { text, insideTestOf, createIdAssigner } from '../lib/points.mjs';
import { regionArea } from '../lib/region.mjs';
import { normalizeLonLat } from '../../src/geo/project.js';

export const HYDRANT_TYPES = {
  1: { type: '소화전', subtype: '지상식' },
  2: { type: '소화전', subtype: '지하식' },
  3: { type: '급수탑' },
  4: { type: '저수조' },
  5: { type: '소화전', subtype: '승하강식' },
  6: { type: '비상소화장치' },
};

export function buildHydrants(items, area) {
  const inside = insideTestOf(area);
  const stats = { raw: items.length, inWindow: 0, swapped: 0, suffixed: 0, byType: {}, dropped: { outOfWindow: 0, noCoord: 0, unknownType: 0, duplicate: 0 } };
  const hydrants = [];
  const ids = createIdAssigner();
  for (const it of items) {
    const code = text(it.fcltySeCode);
    const kind = HYDRANT_TYPES[code];
    if (!kind) { stats.dropped.unknownType++; continue; }
    const coord = normalizeLonLat(it.longitude, it.latitude);
    if (!coord) { stats.dropped.noCoord++; continue; }
    if (coord[0] !== Number(it.longitude)) stats.swapped++;
    if (!inside(coord)) { stats.dropped.outOfWindow++; continue; }

    const id = ids.assign(`${code}:${text(it.fcltyNo)}`, coord);
    if (!id) { stats.dropped.duplicate++; continue; }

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
  stats.suffixed = ids.stats.suffixed;
  return { hydrants, stats };
}

export async function readStandardItems(entry) {
  const pages = await Promise.all(entry.rawFiles.map(async (f) => parseStandardPage(await readFile(join(ROOT, f), 'utf8'))));
  return pages.flatMap((p) => p.items);
}

export async function processHydrants({ dir, region }) {
  const entry = await readManifestEntry('hydrants');
  if (!entry?.rawFiles?.length) throw new Error('manifest에 hydrants 수집 기록이 없습니다. 먼저 node scripts/collect-datago.mjs hydrants를 실행하세요.');
    const items = await readStandardItems(entry);
  const { hydrants, stats } = buildHydrants(items, await regionArea(region));
  const referenceDates = [...new Set(items.map((i) => text(i.referenceDate)).filter(Boolean))].sort();

  const meta = { source: 'hydrants', sourceName: entry.source, referenceDate: referenceDates.at(-1), fetchedAt: entry.fetchedAt, generatedAt: nowKst(), count: hydrants.length };
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'hydrants.json'), `${JSON.stringify({ meta, hydrants })}\n`);

  const byQuery = Object.fromEntries((entry.queries ?? []).map((q) => [q.label, q.totalCount]));
  await writeRegionRecord('hydrants', region.id, {
    counts: { raw: stats.raw, byQuery, inWindow: stats.inWindow, byType: stats.byType, swappedCoord: stats.swapped, idSuffixed: stats.suffixed, dropped: stats.dropped },
    referenceDates,
    processedAt: nowKst(),
  });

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
