// data.go.kr odcloud API(api.odcloud.kr/api/<namespace>/uddi:…) 공용 수집기.
// 키 없이 열리는 Swagger에서 가장 최신 기준일의 uddi를 찾은 다음 page/perPage로 받는다.
// 원본은 <기준일>-pNNN.json으로 남기고, 같은 기준일 페이지가 있으면 다시 받지 않는다.
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { cachedFetch, fetchWithRetry } from './common.mjs';

export const SWAGGER_URL = (namespace) => `https://infuser.odcloud.kr/oas/docs?namespace=${namespace}`;

// paths의 summary 끝 _YYYYMMDD가 기준일이다(예: '인천광역시_119안전센터 위치_20260512').
export function latestUddi(swagger) {
  const candidates = Object.entries(swagger.paths ?? {})
    .filter(([path]) => path.includes('/uddi:'))
    .map(([path, ops]) => {
      const summary = ops.get?.summary ?? '';
      const m = /_(\d{4})(\d{2})(\d{2})\s*$/.exec(summary);
      return { path, summary, date: m ? `${m[1]}-${m[2]}-${m[3]}` : '' };
    });
  if (!candidates.length) throw new Error('Swagger에 uddi 경로가 없습니다');
  candidates.sort((a, b) => b.date.localeCompare(a.date));
  const best = candidates[0];
  const base = `https://${swagger.host ?? 'api.odcloud.kr'}${swagger.basePath ?? '/api'}`;
  return { ...best, url: `${base}${best.path}`, candidates: candidates.length };
}

export function parseOdcloudPage(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`odcloud API 오류: JSON이 아닌 응답 (${String(text).slice(0, 80)})`);
  }
  if (!Array.isArray(json.data)) throw new Error(`odcloud API 오류: ${json.code ?? '?'} ${json.msg ?? json.message ?? ''}`.trim());
  return { data: json.data, totalCount: Number(json.totalCount), page: Number(json.page), perPage: Number(json.perPage) };
}

export function odcloudUrl(url, { key, page, perPage }) {
  const u = new URL(url);
  u.search = new URLSearchParams({ serviceKey: key, page: String(page), perPage: String(perPage), returnType: 'JSON' }).toString();
  return u.toString();
}

// 반환: { items, totalCount, pages, fetchedPages, files, uddi }
export async function collectOdcloud({ namespace, rawDir, key, perPage = 1000, fetchImpl, sleep, backoff_ms, log = () => {} }) {
  await mkdir(rawDir, { recursive: true });
  const sw = await fetchWithRetry([SWAGGER_URL(namespace)], { fetchImpl, sleep, backoff_ms, timeout_ms: 60_000, parse: (res) => res.text() });
  await writeFile(join(rawDir, 'swagger.json'), sw.body);
  const uddi = latestUddi(JSON.parse(sw.body));
  const stem = uddi.date.replaceAll('-', '') || 'nodate';
  log(`Swagger: uddi ${uddi.path} (기준일 ${uddi.date}, 후보 ${uddi.candidates}개)`);

  const files = [];
  let fetchedPages = 0;
  const getPage = async (page) => {
    const file = join(rawDir, `${stem}-p${String(page).padStart(3, '0')}.json`);
    const { body, cached } = await cachedFetch(file, async () => {
      const r = await fetchWithRetry([odcloudUrl(uddi.url, { key, page, perPage })], {
        fetchImpl, sleep, backoff_ms, timeout_ms: 60_000,
        parse: async (res) => { const text = await res.text(); parseOdcloudPage(text); return text; },
      });
      return r.body;
    });
    if (!cached) fetchedPages++;
    files.push(file);
    return parseOdcloudPage(body);
  };

  const first = await getPage(1);
  const pages = Math.max(1, Math.ceil(first.totalCount / perPage));
  const items = [...first.data];
  for (let p = 2; p <= pages; p++) items.push(...(await getPage(p)).data);
  if (items.length !== first.totalCount) throw new Error(`${namespace}: 총 건수 ${first.totalCount}와 받은 항목 수 ${items.length}가 다릅니다`);
  return { items, totalCount: first.totalCount, pages, fetchedPages, files, uddi };
}
