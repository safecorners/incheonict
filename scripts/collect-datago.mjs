// data.go.kr 수집 진입점. 데이터셋별 어댑터가 공용 수집기(표준데이터 / odcloud)를 부른다.
//   node scripts/collect-datago.mjs                 # 전체
//   node scripts/collect-datago.mjs hydrants        # 하나만
// 원본은 maps/raw/datago/<id>/에 페이지별로 남기고, 있으면 다시 받지 않는다.
import { join, relative } from 'node:path';

import { ROOT, runMain, readKey, writeManifestEntry, readManifestEntry, appendProcessLog, nowKst } from './lib/common.mjs';
import { collectStandard } from './lib/datago-standard.mjs';
import { collectOdcloud } from './lib/datago-odcloud.mjs';

const RAW = join(ROOT, 'maps', 'raw', 'datago');
const STANDARD_BASE = 'https://api.data.go.kr/openapi';

// 표준데이터 어댑터: 조회(query)마다 페이지를 넘기며 받는다.
const STANDARD = {
  hydrants: {
    source: 'data.go.kr 전국소방용수시설표준데이터 (소방청)',
    endpoint: `${STANDARD_BASE}/tn_pubr_public_ffus_wtrcns_api`,
    // 데이터 창이 인천 남동구 + 2 km라 시흥시(경기) 일부가 걸린다.
    queries: [
      { label: 'incheon', query: { ctprvnNm: '인천광역시' } },
      { label: 'siheung', query: { signguNm: '시흥시' } },
    ],
  },
  schoolzones: {
    source: 'data.go.kr 전국어린이보호구역표준데이터',
    endpoint: `${STANDARD_BASE}/tn_pubr_public_child_prtc_zn_api`,
    // 시도·시군구 파라미터가 거부되어(2026-12-12 점검) 전국을 받아 데이터 창으로 거른다.
    queries: [{ label: 'all', query: {} }],
  },
};

async function collectStandardDataset(id, key) {
  const spec = STANDARD[id];
  const dir = join(RAW, id);
  const previous = await readManifestEntry(id);
  const queries = [];
  const lines = [];
  for (const q of spec.queries) {
    const r = await collectStandard({ endpoint: spec.endpoint, query: q.query, rawDir: dir, label: q.label, key, log: (m) => console.log(`… ${id} ${m}`) });
    queries.push({ label: q.label, query: q.query, totalCount: r.totalCount, pages: r.pages, files: r.files.map((f) => relative(ROOT, f)) });
    lines.push(`${q.label} ${JSON.stringify(q.query)}: 총 ${r.totalCount}건, ${r.pages}페이지 (새로 받은 페이지 ${r.fetchedPages})`);
    console.log(`✓ ${id} ${q.label}: ${r.totalCount}건 (새로 받은 페이지 ${r.fetchedPages}/${r.pages})`);
    q.fetched = r.fetchedPages;
  }
  const fetchedAny = spec.queries.some((q) => q.fetched > 0);
  const entry = {
    ...(previous ?? {}),
    id,
    source: spec.source,
    endpoint: spec.endpoint,
    method: 'openapi (표준데이터, pageNo/numOfRows=1000, type=json)',
    fetchedAt: fetchedAny || !previous?.fetchedAt ? nowKst() : previous.fetchedAt,
    rawFiles: queries.flatMap((q) => q.files),
    queries: queries.map(({ files, ...rest }) => rest),
    counts: { ...(previous?.counts ?? {}), raw: queries.reduce((s, q) => s + q.totalCount, 0) },
  };
  await writeManifestEntry(entry);
  if (fetchedAny) await appendProcessLog(`data.go.kr 수집: ${id}`, lines);
}

// odcloud 어댑터: Swagger에서 최신 uddi를 찾아 전부 받는다(지역 필터 없음).
const ODCLOUD = {
  stations: { source: 'data.go.kr 소방청_전국소방서 좌표현황(XY좌표)', namespace: '15138232/v1' },
  centers: { source: 'data.go.kr 인천광역시_119안전센터 위치', namespace: '15159534/v1' },
};

async function collectOdcloudDataset(id, key) {
  const spec = ODCLOUD[id];
  const previous = await readManifestEntry(id);
  const r = await collectOdcloud({ namespace: spec.namespace, rawDir: join(RAW, id), key, log: (m) => console.log(`… ${id} ${m}`) });
  console.log(`✓ ${id}: ${r.totalCount}건, 기준일 ${r.uddi.date} (새로 받은 페이지 ${r.fetchedPages}/${r.pages})`);
  const entry = {
    ...(previous ?? {}),
    id,
    source: spec.source,
    endpoint: r.uddi.url,
    namespace: spec.namespace,
    uddi: r.uddi.path,
    uddiSummary: r.uddi.summary,
    referenceDate: r.uddi.date,
    method: 'openapi (odcloud, Swagger 최신 uddi, page/perPage=1000, returnType=JSON)',
    fetchedAt: r.fetchedPages > 0 || !previous?.fetchedAt ? nowKst() : previous.fetchedAt,
    rawFiles: [relative(ROOT, join(RAW, id, 'swagger.json')), ...r.files.map((f) => relative(ROOT, f))],
    counts: { ...(previous?.counts ?? {}), raw: r.totalCount },
  };
  await writeManifestEntry(entry);
  if (r.fetchedPages > 0) {
    await appendProcessLog(`data.go.kr 수집: ${id}`, [
      `Swagger(${spec.namespace})의 uddi 후보 ${r.uddi.candidates}개 중 최신 기준일 ${r.uddi.date}: ${r.uddi.path}`,
      `총 ${r.totalCount}건, ${r.pages}페이지`,
    ]);
  }
}

const ADAPTERS = {
  ...Object.fromEntries(Object.keys(STANDARD).map((id) => [id, collectStandardDataset])),
  ...Object.fromEntries(Object.keys(ODCLOUD).map((id) => [id, collectOdcloudDataset])),
};

runMain(async (args) => {
  const names = args.length ? args : Object.keys(ADAPTERS);
  for (const n of names) if (!ADAPTERS[n]) throw new Error(`알 수 없는 데이터셋: ${n} (가능: ${Object.keys(ADAPTERS).join(', ')})`);
  const key = readKey('DATA_GO_KR_SERVICE_KEY');
  for (const id of names) await ADAPTERS[id](id, key);
});
