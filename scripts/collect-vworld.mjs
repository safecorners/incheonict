// 브이월드 수집 진입점.
//   node scripts/collect-vworld.mjs buildings   # 사람이 받은 SHP 세트가 있는지 확인하고 manifest에 기록
//   node scripts/collect-vworld.mjs satellite   # 위성 타일 1장 접근 확인(저장하지 않음)과 약관 판단을 manifest에 기록
//   node scripts/collect-vworld.mjs             # 전체
import { stat, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { ROOT, runMain, readKey, writeManifestEntry, readManifestEntry, appendProcessLog, nowKst } from './lib/common.mjs';
import { loadRegion, parseRegionArgs, processedDir } from './lib/region.mjs';
import { parsePrj } from './lib/shp.mjs';
import { SHP_DIR, SHP_BASE, checkShpSet } from './process/buildings.mjs';

async function collectBuildings() {
  const { names, missing } = checkShpSet(SHP_DIR, SHP_BASE);
  if (missing.length) {
    throw new Error(`브이월드 SHP 파일이 없습니다: ${missing.join(', ')}. 브이월드에 로그인해 GIS건물통합정보(인천)를 받아 ${relative(ROOT, SHP_DIR)}/에 넣으세요 (maps/raw/manual/README.md).`);
  }
  const files = [];
  for (const name of names) {
    const s = await stat(join(SHP_DIR, name));
    files.push({ file: relative(ROOT, join(SHP_DIR, name)), bytes: s.size, modifiedAt: nowKst(s.mtime) });
  }
  const prj = parsePrj(await readFile(join(SHP_DIR, `${SHP_BASE}.prj`), 'utf8'));
  const previous = await readManifestEntry('buildings');
  const entry = {
    ...previous,
    id: 'buildings',
    source: '브이월드 GIS건물통합정보 (국토교통부), 인천 SHP',
    dataset: SHP_BASE,
    method: 'manual-download (브이월드 로그인 필요, 사람이 받아 배치)',
    crs: `EPSG:${prj.epsg}`,
    fetchedAt: previous?.fetchedAt ?? nowKst(),
    checkedAt: nowKst(),
    rawFiles: files.map((f) => f.file),
    files,
    gitignored: true,
  };
  await writeManifestEntry(entry);
  const lines = [`SHP 세트 4개 확인: ${files.map((f) => `${f.file.split('/').pop()} ${(f.bytes / 1024 / 1024).toFixed(1)} MiB`).join(', ')}`, `좌표계 .prj → EPSG:${prj.epsg}`];
  await appendProcessLog('브이월드 수집: buildings (수동 SHP 확인)', lines);
  return lines;
}

// ── 위성 (Satellite WMTS) ─────────────────────────────────────────────
// 2026-12-12 약관 확인 결과: 브이월드 이용약관 제19조가 오픈플랫폼 데이터의 무단 저장과, 사전 승낙 없는 복제·타인 제공을 금지한다.
// 위성 타일을 받아 HTML에 넣는 것은 저장이자 재배포이므로 위성 레이어를 뺀다(SPEC «브이월드 이용약관», Task 15).
export const SATELLITE_DECISION = Object.freeze({
  included: false,
  decidedAt: '2026-12-12',
  terms: {
    url: 'https://www.vworld.kr/v4po_prcint_a001.do',
    article: '브이월드 이용약관 제19조(저작권)',
    clause: '오픈플랫폼에서 제공되는 데이터는 무단으로 저장하지 못합니다. 다만, 다운로드 서비스의 개별 라이선스가 표시된 자료는 해당 라이선스에 따릅니다.',
    clause2: '회원은 서비스를 이용하여 얻는 정보를 사전 승낙 없이 복사, 복제, 변경, 번역, 출판, 방송, 기타 등의 방법으로 사용하거나 이를 타인에게 제공할 수 없습니다.',
  },
  copyrightPolicy: {
    url: 'https://www.vworld.kr/v4po_prcint_a006.do',
    summary: '공공누리 표시가 부착되지 않은 자료는 담당 부서와 사전에 협의한 뒤 이용해야 한다. 위성 WMTS 타일에는 개별 라이선스(공공누리) 표시가 없다.',
  },
  reason: '타일을 저장해 단일 HTML에 data URI로 넣는 방식은 저장·재배포에 해당한다. 아티팩트 CSP가 외부 타일 요청을 막으므로 실시간 호출로 대신할 수도 없다.',
});

const R2D = 180 / Math.PI;
export function tileOf([lon, lat], z) {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(((1 - Math.asinh(Math.tan(lat / R2D)) / Math.PI) / 2) * n);
  return { z, x, y };
}

export function satelliteTileUrl({ z, x, y }, key = '***') {
  return `https://api.vworld.kr/req/wmts/1.0.0/${key}/Satellite/${z}/${y}/${x}.jpeg`;
}

async function checkSatellite({ dir }) {
  const key = readKey('VWORLD_API_KEY');
  const win = JSON.parse(await readFile(join(dir, 'window.json'), 'utf8'));
  const tile = tileOf(win.focus.center, 17);
  // 접근 확인용 1장: 응답 형식과 크기만 보고 파일로 저장하지 않는다.
  const res = await fetch(satelliteTileUrl(tile, key), { headers: { Referer: 'http://localhost/' }, signal: AbortSignal.timeout(30_000) });
  const body = Buffer.from(await res.arrayBuffer());
  const access = { tile, url: satelliteTileUrl(tile), status: res.status, contentType: res.headers.get('content-type'), bytes: body.length, jpeg: body[0] === 0xff && body[1] === 0xd8, saved: false, checkedAt: nowKst() };
  const entry = {
    id: 'satellite',
    source: '브이월드 위성지도 (Satellite WMTS)',
    endpoint: 'https://api.vworld.kr/req/wmts/1.0.0/{key}/Satellite/{z}/{y}/{x}.jpeg',
    method: 'excluded (약관상 저장·재배포 불가)',
    included: false,
    accessCheck: access,
    decision: SATELLITE_DECISION,
    rawFiles: [],
  };
  await writeManifestEntry(entry);
  const lines = [
    `접근 확인: z${tile.z}/${tile.x}/${tile.y} → HTTP ${access.status}, ${access.contentType}, ${access.bytes} B (JPEG ${access.jpeg ? '맞음' : '아님'}). 파일로 저장하지 않았다.`,
    `약관: ${SATELLITE_DECISION.terms.article} — "${SATELLITE_DECISION.terms.clause.split('.')[0]}."`,
    '판단: 위성 레이어를 빼고 진행한다(Task 16 건너뜀). 근거는 manifest의 satellite.decision.',
  ];
  await appendProcessLog('브이월드 수집: satellite (접근 확인, 약관상 제외)', lines);
  return lines;
}

const STEPS = { buildings: collectBuildings, satellite: checkSatellite };

if (import.meta.main) runMain(async (args) => {
  const { region: id, rest } = parseRegionArgs(args);
  const ctx = { dir: processedDir(await loadRegion(id)) };
  const names = rest.length ? rest : Object.keys(STEPS);
  for (const name of names) {
    const step = STEPS[name];
    if (!step) throw new Error(`알 수 없는 수집 단계: ${name} (가능: ${Object.keys(STEPS).join(', ')})`);
    console.log(`… ${name}`);
    for (const line of await step(ctx)) console.log(`  ${line}`);
  }
});
