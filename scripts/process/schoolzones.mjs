// 어린이보호구역 정제: 표준데이터 전국 원본 → 데이터 창 안 → maps/processed/schoolzones.json
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { ROOT, readManifestEntry, writeManifestEntry, appendProcessLog, nowKst } from '../lib/common.mjs';
import { text, inBbox, createIdAssigner } from '../lib/points.mjs';
import { readStandardItems } from './hydrants.mjs';
import { normalizeLonLat } from '../../src/geo/project.js';

// 원본에는 구역 범위가 없다. 법령상 보호구역은 시설 주출입문 기준 반경 300 m(필요시 500 m)라 표시용 기본값 300 m를 쓴다.
export const DEFAULT_RADIUS_M = 300;

export function buildSchoolzones(items, bbox) {
  const stats = { raw: items.length, inWindow: 0, swapped: 0, suffixed: 0, byKind: {}, dropped: { outOfWindow: 0, noCoord: 0, duplicate: 0 } };
  const ids = createIdAssigner();
  const zones = [];
  for (const it of items) {
    const coord = normalizeLonLat(it.longitude, it.latitude);
    if (!coord) { stats.dropped.noCoord++; continue; }
    if (coord[0] !== Number(it.longitude)) stats.swapped++;
    if (!inBbox(coord, bbox)) { stats.dropped.outOfWindow++; continue; }
    const facility = text(it.trgetFcltyNm);
    const id = ids.assign(`${text(it.insttCode)}:${facility}`, coord);
    if (!id) { stats.dropped.duplicate++; continue; }

    const z = { id, facility };
    const kind = text(it.fcltyKnd);
    if (kind) z.kind = kind;
    z.radius_m = DEFAULT_RADIUS_M;
    z.coord = coord;
    const address = text(it.rdnmadr) || text(it.lnmadr);
    if (address) z.address = address;
    const police = text(it.cmptncPolcsttnNm);
    if (police) z.police = police;
    const cctvN = text(it.cctvNumber);
    if (cctvN && Number.isFinite(Number(cctvN))) z.cctv = Number(cctvN);
    else if (text(it.cctvYn) === 'N') z.cctv = 0;
    const institution = text(it.institutionNm);
    if (institution) z.institution = institution;
    const ref = text(it.referenceDate);
    if (ref) z.referenceDate = ref;

    zones.push(z);
    stats.inWindow++;
    if (kind) stats.byKind[kind] = (stats.byKind[kind] ?? 0) + 1;
  }
  stats.suffixed = ids.stats.suffixed;
  return { zones, stats };
}

export async function processSchoolzones() {
  const entry = await readManifestEntry('schoolzones');
  if (!entry?.rawFiles?.length) throw new Error('manifest에 schoolzones 수집 기록이 없습니다. 먼저 node scripts/collect-datago.mjs schoolzones를 실행하세요.');
  const window = JSON.parse(await readFile(join(ROOT, 'maps', 'processed', 'window.json'), 'utf8'));
  const items = await readStandardItems(entry);
  const { zones, stats } = buildSchoolzones(items, window.bbox);
  const referenceDates = [...new Set(zones.map((z) => z.referenceDate).filter(Boolean))].sort();
  const byInstitution = zones.reduce((m, z) => ((m[z.institution] = (m[z.institution] ?? 0) + 1), m), {});

  const meta = { source: 'schoolzones', sourceName: entry.source, referenceDate: referenceDates.at(-1), referenceDates, fetchedAt: entry.fetchedAt, generatedAt: nowKst(), count: zones.length, radiusNote: `반경은 표시용 기본값 ${DEFAULT_RADIUS_M} m (원본에 범위 없음)` };
  await mkdir(join(ROOT, 'maps', 'processed'), { recursive: true });
  await writeFile(join(ROOT, 'maps', 'processed', 'schoolzones.json'), `${JSON.stringify({ meta, zones })}\n`);

  entry.counts = { raw: stats.raw, inWindow: stats.inWindow, byKind: stats.byKind, byInstitution, swappedCoord: stats.swapped, idSuffixed: stats.suffixed, dropped: stats.dropped };
  entry.referenceDates = referenceDates;
  entry.processedAt = nowKst();
  await writeManifestEntry(entry);

  const summary = [
    `원본 전국 ${stats.raw}건 → 데이터 창 안 ${stats.inWindow}건`,
    `시설 종류별: ${Object.entries(stats.byKind).map(([k, v]) => `${k} ${v}`).join(', ')}`,
    `관리기관별: ${Object.entries(byInstitution).map(([k, v]) => `${k} ${v}`).join(', ')}`,
    `버림: 창 밖 ${stats.dropped.outOfWindow}, 좌표 없음 ${stats.dropped.noCoord}, 완전 중복 ${stats.dropped.duplicate}`,
    `위경도 뒤바뀜 바로잡음 ${stats.swapped}건, 같은 기관·이름에 위치가 달라 id 접미사를 붙인 구역 ${stats.suffixed}건`,
    `기준일(관리기관마다 다름): ${referenceDates.join(', ')}`,
  ];
  await appendProcessLog('어린이보호구역 정제', summary);
  return summary;
}
