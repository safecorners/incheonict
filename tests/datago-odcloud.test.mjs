import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { latestUddi, parseOdcloudPage, odcloudUrl, collectOdcloud } from '../scripts/lib/datago-odcloud.mjs';

const PAGE_TEXT = readFileSync(new URL('./fixtures/odcloud-page.json', import.meta.url), 'utf8');
const swagger = (...summaries) => ({
  host: 'api.odcloud.kr', basePath: '/api',
  paths: Object.fromEntries(summaries.map((s, i) => [`/15138232/v1/uddi:0000000${i}-aaaa`, { get: { summary: s, parameters: [] } }])),
});

describe('latestUddi', () => {
  test('요약의 _YYYYMMDD 기준일이 가장 늦은 uddi 경로를 고른다', () => {
    const r = latestUddi(swagger('소방청_전국소방서 좌표현황(XY좌표)_20230101', '소방청_전국소방서 좌표현황(XY좌표)_20240901', '소방청_전국소방서 좌표현황(XY좌표)_20220601'));
    assert.equal(r.path, '/15138232/v1/uddi:00000001-aaaa');
    assert.equal(r.date, '2024-09-01');
    assert.equal(r.url, 'https://api.odcloud.kr/api/15138232/v1/uddi:00000001-aaaa');
  });

  test('경로가 없으면 던진다', () => {
    assert.throws(() => latestUddi({ paths: {} }), /uddi/);
  });
});

describe('parseOdcloudPage', () => {
  test('data 배열과 totalCount를 꺼낸다', () => {
    const p = parseOdcloudPage(PAGE_TEXT);
    assert.equal(p.totalCount, 57);
    assert.equal(p.data.length, 2);
    assert.equal(p.data[0].센터명, '고잔119안전센터');
  });

  test('오류 응답(code·msg)은 원인을 담아 던진다', () => {
    assert.throws(() => parseOdcloudPage('{"code":-4,"msg":"등록되지 않은 인증키 입니다."}'), /-4.*등록되지 않은 인증키/);
    assert.throws(() => parseOdcloudPage('<html>bad gateway</html>'), /odcloud/);
  });
});

describe('odcloudUrl', () => {
  test('page, perPage, returnType=JSON, serviceKey를 한 번만 인코딩해 붙인다', () => {
    const u = new URL(odcloudUrl('https://api.odcloud.kr/api/15159534/v1/uddi:abc', { key: 'a+b/c==', page: 2, perPage: 1000 }));
    assert.equal(u.searchParams.get('serviceKey'), 'a+b/c==');
    assert.equal(u.searchParams.get('page'), '2');
    assert.equal(u.searchParams.get('perPage'), '1000');
    assert.equal(u.searchParams.get('returnType'), 'JSON');
  });
});

describe('collectOdcloud', () => {
  const api = (total) => {
    const calls = [];
    const fetchImpl = async (url) => {
      const u = new URL(url);
      if (u.host === 'infuser.odcloud.kr') { calls.push('swagger'); return new Response(JSON.stringify(swagger('x_20240901'))); }
      const page = Number(u.searchParams.get('page'));
      const perPage = Number(u.searchParams.get('perPage'));
      calls.push(page);
      const start = (page - 1) * perPage;
      const data = Array.from({ length: Math.max(0, Math.min(perPage, total - start)) }, (_, i) => ({ n: start + i }));
      return new Response(JSON.stringify({ currentCount: data.length, data, matchCount: total, page, perPage, totalCount: total }));
    };
    return { fetchImpl, calls };
  };

  test('Swagger에서 최신 uddi를 찾아 모든 페이지를 받고, 기준일을 붙인 원본 파일을 남긴다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'odc-'));
    const { fetchImpl, calls } = api(5);
    const r = await collectOdcloud({ namespace: '15138232/v1', rawDir: dir, key: 'k', perPage: 2, fetchImpl, sleep: async () => {}, backoff_ms: 0 });
    assert.deepEqual(calls, ['swagger', 1, 2, 3]);
    assert.equal(r.items.length, 5);
    assert.equal(r.uddi.date, '2024-09-01');
    assert.deepEqual(readdirSync(dir).sort(), ['20240901-p001.json', '20240901-p002.json', '20240901-p003.json', 'swagger.json']);
  });

  test('다시 실행하면 같은 기준일의 페이지는 받지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'odc-'));
    await collectOdcloud({ namespace: '15138232/v1', rawDir: dir, key: 'k', perPage: 2, fetchImpl: api(5).fetchImpl, sleep: async () => {}, backoff_ms: 0 });
    const second = api(5);
    const r = await collectOdcloud({ namespace: '15138232/v1', rawDir: dir, key: 'k', perPage: 2, fetchImpl: second.fetchImpl, sleep: async () => {}, backoff_ms: 0 });
    assert.deepEqual(second.calls, ['swagger']);
    assert.equal(r.fetchedPages, 0);
  });
});
