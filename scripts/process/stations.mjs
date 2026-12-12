import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { ROOT, readManifestEntry, writeRegionRecord, appendProcessLog, nowKst } from '../lib/common.mjs';
import { parseOdcloudPage } from '../lib/datago-odcloud.mjs';
import { text, insideTestOf } from '../lib/points.mjs';
import { regionArea } from '../lib/region.mjs';
import { normalizeLonLat } from '../../src/geo/project.js';

export function parseStationName(name) {
  const parts = text(name).split('-');
  const parent = parts[0].replace(/_인천$/, '').trim();
  if (parts.length < 2) return { parent, short: null, aliases: [] };
  const aliases = [];
  let mid = parts[1].replace(/\(구\.([^)]+)\)/g, (_, old) => { aliases.push(old.trim()); return ''; });
  mid = mid.replace(/\([^)]*\)/g, '');
  const short = mid.split('_').at(-1).trim();
  return { parent, short, aliases };
}

export function shortCenterName(name) {
  const s = text(name).replace(/\s+/g, '');
  if (!s.endsWith('안전센터')) return null;
  const short = s.replace(/안전센터$/, '').replace(/119$/, '');
  return short || null;
}

const stripIncheon = (s) => text(s).replace(/^인천(?!소방본부)/, '');

export function addressKeys(address) {
  const s = text(address).replace(/\([^)]*\)/g, ' ');
  const keys = [];
  for (const m of s.matchAll(/([가-힣A-Za-z0-9]+(?:로|길))\s*(\d+번?길)?\s*(\d+(?:-\d+)?)(?![\d번길])/g)) keys.push(`${m[1]}${m[2] ?? ''}${m[3]}`);
  for (const m of s.matchAll(/([가-힣]+동\d*가?)\s*(\d+(?:-\d+)?)(?!\d)/g)) keys.push(`${m[1]}${m[2]}`);
  return [...new Set(keys)];
}

export function parseVehicles(list) {
  const items = text(list).split(',').map((s) => s.trim().replace(/\s*등$/, '')).filter(Boolean);
  if (!items.length) return null;
  const out = {};
  for (const item of items) {
    const m = /^(.*?)\s*\((\d+)\)$/.exec(item);
    const name = (m ? m[1] : item).trim();
    out[name] = (out[name] ?? 0) + (m ? Number(m[2]) : 1);
  }
  return out;
}

const KNOWN_SWAPS = [['남동소방서', '부평소방서']];

export function fixKnownSwaps(rows, centers) {
  const out = rows.map((r) => ({ ...r }));
  const fixes = [];
  const nameOf = (r) => text(r['소방서 및 안전센터명']);
  for (const [a, b] of KNOWN_SWAPS) {
    const ra = out.find((r) => text(r['유형']) === '소방서' && nameOf(r) === a);
    const rb = out.find((r) => text(r['유형']) === '소방서' && nameOf(r) === b);
    if (!ra || !rb) continue;
    const keysA = addressKeys(ra['주소']);
    const evidence = centers.find((c) => text(c['센터구분']) === '소방서' && stripIncheon(c['센터명'] ?? c['상위본부명']) === b
      && [...addressKeys(c['도로명주소']), ...addressKeys(c['지번주소'])].some((k) => keysA.includes(k)));
    if (!evidence) continue;
    ra['소방서 및 안전센터명'] = b;
    rb['소방서 및 안전센터명'] = a;
    fixes.push(`stations의 '${a}' 행(${text(ra['주소'])})과 '${b}' 행(${text(rb['주소'])})의 이름을 맞바꿈: centers가 ${b}를 ${text(evidence['도로명주소'])}에 둠`);
  }
  return { rows: out, fixes };
}

const STATION_KIND = { 소방서: '소방서', '119안전센터': '안전센터' };

function fromStationsRow(r, stats) {
  const kind = STATION_KIND[text(r['유형'])];
  const name = parseStationName(r['소방서 및 안전센터명']);
  const coord = normalizeLonLat(r['X좌표'], r['Y좌표']);
  if (coord && coord[0] !== Number(r['X좌표'])) stats.swappedCoord.stations++;
  if (!kind || (kind === '안전센터' && !name.short)) return { other: true };
  const short = kind === '소방서' ? name.parent : name.short;
  return {
    kind, short, aliases: name.aliases, parent: name.parent, coord,
    address: text(r['주소']), phone: text(r['전화번호']), registeredAt: text(r['등록일']),
    keys: addressKeys(r['주소']), label: kind === '소방서' ? name.parent : `${name.short}119안전센터 (${name.parent})`,
  };
}

function fromCentersRow(c, stats) {
  const coord = normalizeLonLat(c['경도'], c['위도']);
  if (coord && coord[0] !== Number(c['경도'])) stats.swappedCoord.centers++;
  const unit = text(c['센터구분']);
  let kind = null;
  let short = null;
  if (unit === '소방서') { kind = '소방서'; short = stripIncheon(c['센터명'] || c['상위본부명']); }
  else if (shortCenterName(c['센터명'])) { kind = '안전센터'; short = shortCenterName(c['센터명']); }
  if (!kind) return { other: true, label: `${text(c['센터명'])} (${text(c['상위본부명'])}, ${unit || '구분 없음'})` };
  const road = text(c['도로명주소']);
  const area = text(c['행정구역명']);
  return {
    kind, short, coord,
    parent: kind === '소방서' ? short : stripIncheon(c['상위본부명']),
    address: road.startsWith('인천') ? road : null,
    partialAddress: area && !road.includes(area) ? `${road} (${area})` : road,
    vehicles: parseVehicles(c['배치차량종류']),
    vehicleCount: Number.isFinite(Number(c['배치차량대수'])) && text(c['배치차량대수']) !== '' ? Number(c['배치차량대수']) : undefined,
    referenceDate: text(c['기준일자']),
    keys: [...addressKeys(c['도로명주소']), ...addressKeys(c['지번주소'])],
    label: kind === '소방서' ? short : `${short}119안전센터 (${stripIncheon(c['상위본부명'])})`,
  };
}

export function buildStations({ stations: stationRows, centers: centerRows }, area) {
  const inside = insideTestOf(area);
  const stats = {
    raw: { stations: stationRows.length, stationsIncheon: 0, centers: centerRows.length },
    swappedCoord: { stations: 0, centers: 0 },
    matched: { name: 0, address: 0 },
    unmatched: { stations: [], centers: [] },
    coordSource: { centers: 0, stations: 0 },
    dropped: { otherRegion: 0, otherUnit: 0, noCoord: 0, outOfWindow: 0 },
    otherUnits: [],
    fixes: [],
  };
  const incheon = stationRows.filter((r) => text(r['상위 본부명']) === '인천소방본부');
  stats.raw.stationsIncheon = incheon.length;
  stats.dropped.otherRegion = stationRows.length - incheon.length;
  const fixed = fixKnownSwaps(incheon, centerRows);
  stats.fixes = fixed.fixes;

  const sRecs = [];
  for (const r of fixed.rows) {
    const rec = fromStationsRow(r, stats);
    if (rec.other) { stats.dropped.otherUnit++; stats.otherUnits.push(`${text(r['소방서 및 안전센터명'])} (stations, ${text(r['유형'])})`); continue; }
    sRecs.push(rec);
  }
  const cRecs = [];
  for (const c of centerRows) {
    const rec = fromCentersRow(c, stats);
    if (rec.other) { stats.dropped.otherUnit++; stats.otherUnits.push(rec.label); continue; }
    cRecs.push(rec);
  }

  const used = new Set();
  const merged = [];
  for (const c of cRecs) {
    const free = sRecs.filter((s) => !used.has(s) && s.kind === c.kind);
    let s = free.find((x) => x.short === c.short || x.aliases.includes(c.short));
    let by = s ? 'name' : null;
    if (!s) { s = free.find((x) => x.keys.some((k) => c.keys.includes(k))); by = s ? 'address' : null; }
    if (s) { used.add(s); stats.matched[by]++; } else stats.unmatched.centers.push(c.label);
    merged.push({ c, s, by });
  }
  for (const s of sRecs) if (!used.has(s)) { merged.push({ c: null, s, by: null }); stats.unmatched.stations.push(s.label); }

  const stations = [];
  for (const { c, s, by } of merged) {
    const base = c ?? s;
    const name = base.kind === '소방서' ? base.short : `${base.short}119안전센터`;
    const coordSource = c?.coord ? 'centers' : s?.coord ? 'stations' : null;
    if (!coordSource) { stats.dropped.noCoord++; continue; }
    const coord = coordSource === 'centers' ? c.coord : s.coord;
    if (!inside(coord)) { stats.dropped.outOfWindow++; continue; }

    const out = { id: `${base.kind}:${base.short}`, name, kind: base.kind, parent: c?.parent ?? s.parent };
    const aliases = [...new Set([...(s?.aliases ?? []), ...(s && c && s.short !== c.short ? [s.short] : [])])];
    if (aliases.length) out.aliases = aliases;
    out.address = c?.address ?? s?.address ?? c.partialAddress;
    if (s?.phone) out.phone = s.phone;
    out.coord = coord;
    out.coordSource = coordSource;
    out.vehicles = c?.vehicles ?? null;
    if (c?.vehicleCount !== undefined) out.vehicleCount = c.vehicleCount;
    out.sources = [s && 'stations', c && 'centers'].filter(Boolean);
    if (by) out.matchedBy = by;
    if (c?.referenceDate) out.referenceDate = c.referenceDate;
    if (s?.registeredAt) out.registeredAt = s.registeredAt;
    stations.push(out);
    stats.coordSource[coordSource]++;
  }
  const ids = stations.map((s) => s.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) throw new Error(`stations id가 겹칩니다: ${dup}`);
  stats.inWindow = stations.length;
  return { stations, stats };
}

async function readOdcloudItems(entry) {
  const pages = entry.rawFiles.filter((f) => !f.endsWith('swagger.json'));
  const parsed = await Promise.all(pages.map(async (f) => parseOdcloudPage(await readFile(join(ROOT, f), 'utf8'))));
  return parsed.flatMap((p) => p.data);
}

export async function processStations({ dir, region }) {
  const sEntry = await readManifestEntry('stations');
  const cEntry = await readManifestEntry('centers');
  if (!sEntry?.rawFiles?.length || !cEntry?.rawFiles?.length) throw new Error('manifest에 stations·centers 수집 기록이 없습니다. 먼저 node scripts/collect-datago.mjs stations centers를 실행하세요.');
  const { stations, stats } = buildStations({ stations: await readOdcloudItems(sEntry), centers: await readOdcloudItems(cEntry) }, await regionArea(region));

  const meta = {
    source: 'stations', sourceName: `${sEntry.source} + ${cEntry.source}`,
    referenceDate: { stations: sEntry.referenceDate, centers: cEntry.referenceDate },
    fetchedAt: { stations: sEntry.fetchedAt, centers: cEntry.fetchedAt }, generatedAt: nowKst(), count: stations.length,
  };
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'stations.json'), `${JSON.stringify({ meta, stations })}\n`);

  const byKind = stations.reduce((m, s) => ((m[s.kind] = (m[s.kind] ?? 0) + 1), m), {});
  await writeRegionRecord('stations', region.id, {
    counts: { raw: stats.raw.stations, incheon: stats.raw.stationsIncheon, inWindow: stations.length, byKind, swappedCoord: stats.swappedCoord, coordSource: stats.coordSource, matched: stats.matched, dropped: stats.dropped, nameFixes: stats.fixes.length },
    processedAt: nowKst(),
  });
  await writeRegionRecord('centers', region.id, {
    counts: { raw: stats.raw.centers, swappedCoord: stats.swappedCoord.centers, noCoord: (await readOdcloudItems(cEntry)).filter((c) => !normalizeLonLat(c['경도'], c['위도'])).length, otherUnits: stats.otherUnits.filter((l) => !l.includes('(stations,')).length, unmatched: stats.unmatched.centers.length },
    processedAt: nowKst(),
  });

  const summary = [
    `stations 전국 ${stats.raw.stations}건 중 인천소방본부 ${stats.raw.stationsIncheon}건, centers ${stats.raw.centers}건 → 데이터 창 안 ${stations.length}곳 (${Object.entries(byKind).map(([k, v]) => `${k} ${v}`).join(', ')})`,
    `좌표 필드 뒤바뀜: stations ${stats.swappedCoord.stations}건(X좌표에 위도), centers ${stats.swappedCoord.centers}건(경도 필드에 위도)`,
    `좌표 출처(창 안): centers ${stats.coordSource.centers}, stations ${stats.coordSource.stations}`,
    `결합: 이름 ${stats.matched.name}, 주소 ${stats.matched.address}`,
    ...stats.fixes.map((f) => `이름 바로잡음: ${f}`),
    `centers에만 있음(인천 전체): ${stats.unmatched.centers.join(', ') || '없음'}`,
    `stations에만 있음(인천 전체): ${stats.unmatched.stations.join(', ') || '없음'}`,
    `버림: 다른 시도 ${stats.dropped.otherRegion}, 안전센터·소방서 아닌 단위 ${stats.dropped.otherUnit}(${stats.otherUnits.join(', ')}), 좌표 없음 ${stats.dropped.noCoord}, 창 밖 ${stats.dropped.outOfWindow}`,
  ];
  await appendProcessLog('소방서·안전센터 정제', summary);
  return summary;
}
