import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseStandardPage, standardUrl, collectStandard } from '../scripts/lib/datago-standard.mjs';

const PAGE_TEXT = readFileSync(new URL('./fixtures/datago-standard-page.json', import.meta.url), 'utf8');
const ENDPOINT = 'https://api.data.go.kr/openapi/tn_pubr_public_ffus_wtrcns_api';

describe('parseStandardPage', () => {
  test('response 래퍼 없이 header·body가 최상위인 응답에서 항목과 총 건수를 꺼낸다', () => {
    const page = parseStandardPage(PAGE_TEXT);
    assert.equal(page.totalCount, 5);
    assert.equal(page.pageNo, 1);
    assert.equal(page.items.length, 2);
    assert.equal(page.items[0].fcltyNo, '중부-중앙-중앙050');
  });

  test('항목이 하나면 객체로, 없으면 빈 문자열로 와도 배열로 돌려준다', () => {
    const one = JSON.stringify({ header: { resultCode: '00' }, body: { items: { item: { a: 1 } }, totalCount: 1, pageNo: 1 } });
    assert.deepEqual(parseStandardPage(one).items, [{ a: 1 }]);
    const none = JSON.stringify({ header: { resultCode: '00' }, body: { items: '', totalCount: 0, pageNo: 1 } });
    assert.deepEqual(parseStandardPage(none).items, []);
  });

  test('resultCode가 00이 아니면 코드와 메시지를 담아 던진다', () => {
    const bad = JSON.stringify({ header: { resultCode: '30', resultMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR' } });
    assert.throws(() => parseStandardPage(bad), /30.*SERVICE_KEY_IS_NOT_REGISTERED_ERROR/);
  });

  test('JSON이 아닌 응답(XML 오류)은 원인 코드를 뽑아 던진다', () => {
    const xml = '<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR</returnAuthMsg><returnReasonCode>22</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>';
    assert.throws(() => parseStandardPage(xml), /22.*LIMITED_NUMBER/);
  });
});

describe('standardUrl', () => {
  test('디코딩된 키를 한 번만 인코딩하고 type=json, 페이지 파라미터를 붙인다', () => {
    const url = standardUrl(ENDPOINT, { ctprvnNm: '인천광역시' }, { key: 'ab+c/d==', pageNo: 3, numOfRows: 1000 });
    const u = new URL(url);
    assert.equal(u.searchParams.get('serviceKey'), 'ab+c/d==');
    assert.equal(u.searchParams.get('pageNo'), '3');
    assert.equal(u.searchParams.get('numOfRows'), '1000');
    assert.equal(u.searchParams.get('type'), 'json');
    assert.equal(u.searchParams.get('ctprvnNm'), '인천광역시');
    assert.ok(!url.includes('%25'), '이중 인코딩 없음');
  });
});

function fakeApi(total, { failPage } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    const u = new URL(url);
    const pageNo = Number(u.searchParams.get('pageNo'));
    const rows = Number(u.searchParams.get('numOfRows'));
    calls.push(pageNo);
    if (pageNo === failPage) return new Response('busy', { status: 500 });
    const start = (pageNo - 1) * rows;
    const item = Array.from({ length: Math.max(0, Math.min(rows, total - start)) }, (_, i) => ({ n: start + i }));
    return new Response(JSON.stringify({ header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' }, body: { items: { item }, numOfRows: rows, pageNo, totalCount: total } }));
  };
  return { fetchImpl, calls };
}

describe('collectStandard', () => {
  const opts = (dir, fetchImpl) => ({ endpoint: ENDPOINT, query: {}, rawDir: dir, label: 'incheon', key: 'k', numOfRows: 2, fetchImpl, sleep: async () => {}, backoff_ms: 0 });

  test('총 건수만큼 페이지를 넘기며 페이지별 원본 파일을 남긴다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'std-'));
    const { fetchImpl, calls } = fakeApi(5);
    const r = await collectStandard(opts(dir, fetchImpl));
    assert.deepEqual(calls, [1, 2, 3]);
    assert.equal(r.totalCount, 5);
    assert.equal(r.items.length, 5);
    assert.deepEqual(readdirSync(dir).sort(), ['incheon-p001.json', 'incheon-p002.json', 'incheon-p003.json']);
    assert.equal(r.fetchedPages, 3);
  });

  test('중간 페이지에서 실패하면 받아 둔 페이지는 남고, 다시 실행하면 그 다음부터 받는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'std-'));
    const first = fakeApi(5, { failPage: 2 });
    await assert.rejects(collectStandard(opts(dir, first.fetchImpl)), /모든 서버에서 실패/);
    assert.deepEqual(readdirSync(dir), ['incheon-p001.json']);

    const second = fakeApi(5);
    const r = await collectStandard(opts(dir, second.fetchImpl));
    assert.deepEqual(second.calls, [2, 3], '1페이지는 캐시');
    assert.equal(r.items.length, 5);
    assert.equal(r.fetchedPages, 2);
  });

  test('받은 항목 수가 총 건수와 다르면 던진다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'std-'));
    const fetchImpl = async (url) => {
      const pageNo = Number(new URL(url).searchParams.get('pageNo'));
      return new Response(JSON.stringify({ header: { resultCode: '00' }, body: { items: { item: pageNo === 1 ? [{}, {}] : [{}] }, pageNo, totalCount: 5 } }));
    };
    await assert.rejects(collectStandard(opts(dir, fetchImpl)), /총 건수 5.*4/);
  });

  test('원본 파일에 인증키가 남지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'std-'));
    const { fetchImpl } = fakeApi(1);
    await collectStandard({ ...opts(dir, fetchImpl), key: 'SECRETKEY123' });
    for (const f of readdirSync(dir)) assert.ok(!readFileSync(join(dir, f), 'utf8').includes('SECRETKEY123'));
  });
});
