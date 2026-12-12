// data.go.kr 표준데이터 API(api.data.go.kr/openapi/tn_pubr_public_*) 공용 수집기.
// 응답에는 response 래퍼가 없고 header·body가 최상위에 있다. numOfRows 최대값은 1000이다.
// 페이지마다 원본을 <label>-pNNN.json으로 남기고, 다시 실행하면 받아 둔 페이지는 건너뛴다(중단 지점부터 재개).
import { join } from 'node:path';

import { cachedFetch, fetchWithRetry } from './common.mjs';

// 키가 틀리거나 한도를 넘으면 JSON 대신 XML 오류가 온다. 원인 코드를 뽑아 한 줄로 만든다.
function xmlError(text) {
  const tag = (name) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(text)?.[1];
  const code = tag('returnReasonCode') ?? tag('resultCode');
  const msg = tag('returnAuthMsg') ?? tag('errMsg') ?? tag('resultMsg');
  return code || msg ? `${code ?? '?'} ${msg ?? ''}`.trim() : String(text).slice(0, 120);
}

export function parseStandardPage(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`표준데이터 API 오류: ${xmlError(text)}`);
  }
  const header = json.header ?? json.response?.header;
  const body = json.body ?? json.response?.body;
  if (header?.resultCode !== '00') throw new Error(`표준데이터 API 오류: ${header?.resultCode ?? '?'} ${header?.resultMsg ?? ''}`.trim());
  const raw = body?.items?.item ?? [];
  const items = Array.isArray(raw) ? raw : [raw];
  return { items, totalCount: Number(body.totalCount), pageNo: Number(body.pageNo), numOfRows: Number(body.numOfRows) };
}

// key는 readKey로 이미 디코딩한 값이다. URLSearchParams가 한 번만 인코딩한다.
export function standardUrl(endpoint, query, { key, pageNo, numOfRows }) {
  const u = new URL(endpoint);
  u.search = new URLSearchParams({ serviceKey: key, pageNo: String(pageNo), numOfRows: String(numOfRows), type: 'json', ...query }).toString();
  return u.toString();
}

const pageFile = (rawDir, label, pageNo) => join(rawDir, `${label}-p${String(pageNo).padStart(3, '0')}.json`);

// 한 조회(endpoint + query)의 모든 페이지를 받는다.
// 반환: { items, totalCount, pages, fetchedPages, files }
export async function collectStandard({ endpoint, query = {}, rawDir, label, key, numOfRows = 1000, fetchImpl, sleep, backoff_ms, log = () => {} }) {
  const files = [];
  let fetchedPages = 0;
  const getPage = async (pageNo) => {
    const file = pageFile(rawDir, label, pageNo);
    const { body, cached } = await cachedFetch(file, async () => {
      const r = await fetchWithRetry([standardUrl(endpoint, query, { key, pageNo, numOfRows })], {
        fetchImpl, sleep, backoff_ms, timeout_ms: 60_000,
        parse: async (res) => { const text = await res.text(); parseStandardPage(text); return text; },
      });
      return r.body;
    });
    if (!cached) fetchedPages++;
    files.push(file);
    return parseStandardPage(body);
  };

  const first = await getPage(1);
  const pages = Math.max(1, Math.ceil(first.totalCount / numOfRows));
  const items = [...first.items];
  log(`${label}: 총 ${first.totalCount}건, ${pages}페이지`);
  for (let p = 2; p <= pages; p++) {
    const page = await getPage(p);
    items.push(...page.items);
  }
  if (items.length !== first.totalCount) throw new Error(`${label}: 총 건수 ${first.totalCount}와 받은 항목 수 ${items.length}가 다릅니다`);
  return { items, totalCount: first.totalCount, pages, fetchedPages, files };
}
