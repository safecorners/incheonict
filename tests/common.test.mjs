import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  readKey, maskUrl, redactSecrets, fetchWithRetry, cachedFetch, writeManifestEntry, readManifestEntry, regionView, writeRegionRecord, appendProcessLog, nowKst,
} from '../scripts/lib/common.mjs';

const tempDir = () => mkdtemp(join(tmpdir(), 'namdong-common-'));
const noSleep = async () => {};

describe('readKey', () => {
  test('인코딩된 키를 한 번 디코딩한다', () => {
    assert.equal(readKey('K', { K: 'ab%2Bcd%2F%3D%3D' }), 'ab+cd/==');
  });

  test('이미 디코딩된 키는 그대로 둔다', () => {
    assert.equal(readKey('K', { K: 'ab+cd/==' }), 'ab+cd/==');
  });

  test('없으면 환경변수 이름을 담은 한 줄 오류를 던진다', () => {
    assert.throws(() => readKey('MISSING_KEY', {}), (e) => e.message.includes('MISSING_KEY') && !e.message.includes('\n'));
  });

  test('공백뿐이면 없는 것으로 본다', () => {
    assert.throws(() => readKey('K', { K: '  ' }));
  });
});

describe('maskUrl', () => {
  test('인코딩된 serviceKey를 가린다', () => {
    const url = 'https://api.data.go.kr/openapi/x?serviceKey=ab%2Bcd%3D%3D&pageNo=1&type=json';
    assert.equal(maskUrl(url), 'https://api.data.go.kr/openapi/x?serviceKey=***&pageNo=1&type=json');
  });

  test('디코딩된 키(+, /, = 포함)도 가린다', () => {
    const url = 'https://api.odcloud.kr/api/15138232/v1/uddi:x?page=1&serviceKey=ab+cd/ef==&returnType=JSON';
    assert.equal(maskUrl(url), 'https://api.odcloud.kr/api/15138232/v1/uddi:x?page=1&serviceKey=***&returnType=JSON');
  });

  test('key, apiKey 등 여러 파라미터를 함께 가린다 (대소문자 무시)', () => {
    const url = 'https://api.vworld.kr/req/wmts?key=SECRET1&apiKey=SECRET2&ServiceKey=SECRET3&layer=Satellite';
    const masked = maskUrl(url);
    assert.equal(masked, 'https://api.vworld.kr/req/wmts?key=***&apiKey=***&ServiceKey=***&layer=Satellite');
  });

  test('URL 객체도 받는다', () => {
    assert.equal(maskUrl(new URL('https://x.test/a?key=abc')), 'https://x.test/a?key=***');
  });

  test('비슷한 이름(monkey=)은 건드리지 않는다', () => {
    assert.equal(maskUrl('https://x.test/?monkey=banana&key=s'), 'https://x.test/?monkey=banana&key=***');
  });
});

describe('redactSecrets', () => {
  test('환경변수 키 값을 원문·디코딩·인코딩 형태 모두 가린다', () => {
    const env = { DATA_GO_KR_SERVICE_KEY: 'ab%2Bcd%3D%3D', VWORLD_API_KEY: 'VW-123' };
    const text = 'raw ab%2Bcd%3D%3D / decoded ab+cd== / vworld VW-123';
    const out = redactSecrets(text, env);
    assert.ok(!out.includes('ab%2Bcd') && !out.includes('ab+cd') && !out.includes('VW-123'), out);
  });
});

describe('fetchWithRetry', () => {
  test('첫 서버가 계속 실패하면 둘째 서버로 넘어가 성공한다', async () => {
    const calls = [];
    const fakeFetch = async (url) => {
      calls.push(url);
      if (url.startsWith('https://a.test')) return new Response('busy', { status: 504 });
      return new Response('{"ok":true}', { status: 200 });
    };
    const result = await fetchWithRetry(['https://a.test/api', 'https://b.test/api'], { fetchImpl: fakeFetch, sleep: noSleep });
    assert.equal(result.url, 'https://b.test/api');
    assert.equal(result.body, '{"ok":true}');
    assert.equal(calls.filter((u) => u.startsWith('https://a.test')).length, 3);
    assert.equal(result.tries.length, 4);
  });

  test('모두 실패하면 시도 내역을 담은 오류를 던지고 키를 드러내지 않는다', async () => {
    const fakeFetch = async (url) => {
      if (url.includes('a.test')) throw new TypeError('fetch failed');
      return new Response('overloaded', { status: 504 });
    };
    await assert.rejects(
      fetchWithRetry(['https://a.test/q?key=SECRET', 'https://b.test/q?key=SECRET'], { fetchImpl: fakeFetch, sleep: noSleep }),
      (e) => {
        assert.equal(e.attempts.length, 6);
        assert.ok(e.message.includes('a.test') && e.message.includes('b.test'));
        assert.ok(e.message.includes('HTTP 504') && e.message.includes('fetch failed'));
        assert.ok(!e.message.includes('SECRET') && !JSON.stringify(e.attempts).includes('SECRET'));
        return true;
      },
    );
  });

  test('HTML 오류 본문은 태그를 지운 요약으로 남긴다', async () => {
    const html = '<?xml version="1.0"?><!DOCTYPE html><html><body><p><strong>Error</strong>: runtime error: open64</p></body></html>';
    const fakeFetch = async () => new Response(html, { status: 504 });
    await assert.rejects(fetchWithRetry(['https://a.test/'], { fetchImpl: fakeFetch, sleep: noSleep, attempts: 1 }), (e) => {
      assert.match(e.attempts[0].error, /^HTTP 504 Error : runtime error: open64$/);
      return true;
    });
  });

  test('4xx(429 제외)는 같은 서버에서 재시도하지 않고 다음 서버로 간다', async () => {
    let aCalls = 0;
    const fakeFetch = async (url) => {
      if (url.includes('a.test')) { aCalls++; return new Response('banned', { status: 403 }); }
      return new Response('ok');
    };
    const result = await fetchWithRetry(['https://a.test/', 'https://b.test/'], { fetchImpl: fakeFetch, sleep: noSleep });
    assert.equal(aCalls, 1);
    assert.equal(result.url, 'https://b.test/');
  });

  test('parse가 던지면 실패로 보고 재시도한다', async () => {
    let n = 0;
    const fakeFetch = async () => new Response(++n < 2 ? 'not json' : '{"v":1}');
    const result = await fetchWithRetry(['https://a.test/'], { fetchImpl: fakeFetch, sleep: noSleep, parse: async (res) => JSON.parse(await res.text()) });
    assert.deepEqual(result.body, { v: 1 });
    assert.equal(result.tries.length, 2);
  });
});

describe('cachedFetch', () => {
  test('원본 파일이 없으면 받아서 저장한다', async () => {
    const dir = await tempDir();
    const rawPath = join(dir, 'raw', 'osm', 'a.json');
    const r = await cachedFetch(rawPath, async () => '{"x":1}');
    assert.equal(r.cached, false);
    assert.equal(await readFile(rawPath, 'utf8'), '{"x":1}');
  });

  test('원본 파일이 있으면 네트워크를 건너뛴다', async () => {
    const dir = await tempDir();
    const rawPath = join(dir, 'a.json');
    await writeFile(rawPath, 'cached-body');
    let called = false;
    const r = await cachedFetch(rawPath, async () => { called = true; return 'new'; });
    assert.equal(called, false);
    assert.equal(r.cached, true);
    assert.equal(r.body, 'cached-body');
  });

  test('fetcher가 실패하면 파일을 남기지 않는다', async () => {
    const dir = await tempDir();
    const rawPath = join(dir, 'a.json');
    await assert.rejects(cachedFetch(rawPath, async () => { throw new Error('down'); }));
    assert.equal(existsSync(rawPath), false);
  });
});

describe('writeManifestEntry', () => {
  test('같은 id는 덮어쓰고 다른 id는 보존한다', async () => {
    const dir = await tempDir();
    const path = join(dir, 'manifest.json');
    await writeManifestEntry({ id: 'osm', counts: { raw: 1 } }, { path, env: {} });
    await writeManifestEntry({ id: 'hydrants', counts: { raw: 5 } }, { path, env: {} });
    await writeManifestEntry({ id: 'osm', counts: { raw: 2 } }, { path, env: {} });
    const m = JSON.parse(await readFile(path, 'utf8'));
    assert.deepEqual(m.sources.map((s) => s.id), ['osm', 'hydrants']);
    assert.equal(m.sources[0].counts.raw, 2);
    assert.equal(m.sources[1].counts.raw, 5);
  });

  test('readManifestEntry: id로 항목을 읽고, 없으면 undefined', async () => {
    const dir = await tempDir();
    const path = join(dir, 'manifest.json');
    assert.equal(await readManifestEntry('osm', { path }), undefined);
    await writeManifestEntry({ id: 'osm', counts: { raw: 3 } }, { path, env: {} });
    assert.equal((await readManifestEntry('osm', { path })).counts.raw, 3);
    assert.equal(await readManifestEntry('nope', { path }), undefined);
  });

  test('키 문자열이 들어 있으면 쓰지 않고 실패한다', async () => {
    const dir = await tempDir();
    const path = join(dir, 'manifest.json');
    await assert.rejects(writeManifestEntry({ id: 'x', endpoint: 'https://a.test/?k=VW-123' }, { path, env: { VWORLD_API_KEY: 'VW-123' } }));
    assert.equal(existsSync(path), false);
  });
});

describe('지역별 manifest 기록', () => {
  test('regionView: 공유 필드 위에 그 지역 기록을 얹고, 다른 지역 기록은 보이지 않는다', () => {
    const entry = { id: 'hydrants', source: 'S', counts: { raw: 10 }, regions: { namdong: { counts: { raw: 10, inWindow: 3 } }, incheon: { counts: { raw: 10, inWindow: 7 } } } };
    assert.deepEqual(regionView(entry, 'namdong'), { id: 'hydrants', source: 'S', counts: { raw: 10, inWindow: 3 } });
    assert.equal(regionView(entry, 'incheon').counts.inWindow, 7);
  });

  test('regionView: 그 지역 기록이 없으면 공유 필드만, 항목이 없으면 undefined', () => {
    assert.deepEqual(regionView({ id: 'x', source: 'S' }, 'incheon'), { id: 'x', source: 'S' });
    assert.equal(regionView(undefined, 'incheon'), undefined);
  });

  test('writeRegionRecord: 그 지역 기록만 바꾸고 다른 지역과 공유 필드는 보존한다', async () => {
    const dir = await tempDir();
    const path = join(dir, 'manifest.json');
    await writeManifestEntry({ id: 'hydrants', source: 'S', regions: { namdong: { counts: { inWindow: 3 } } } }, { path, env: {} });
    await writeRegionRecord('hydrants', 'incheon', { counts: { inWindow: 7 } }, { path, env: {} });
    const e = await readManifestEntry('hydrants', { path });
    assert.equal(e.source, 'S');
    assert.deepEqual(e.regions, { namdong: { counts: { inWindow: 3 } }, incheon: { counts: { inWindow: 7 } } });
  });

  test('writeRegionRecord: 함수를 주면 쓰는 순간의 그 지역 기록에 적용한다', async () => {
    const dir = await tempDir();
    const path = join(dir, 'manifest.json');
    await writeManifestEntry({ id: 'osm', regions: { incheon: { queries: { roads: 'old' } } } }, { path, env: {} });
    const staleRead = await readManifestEntry('osm', { path });
    await writeRegionRecord('osm', 'incheon', { queries: { roads: 'new' } }, { path, env: {} });
    await writeRegionRecord('osm', 'incheon', (fresh) => ({ ...fresh, counts: { roads: 1 } }), { path, env: {} });
    const e = await readManifestEntry('osm', { path });
    assert.deepEqual(e.regions.incheon, { queries: { roads: 'new' }, counts: { roads: 1 } });
    assert.equal(staleRead.regions.incheon.queries.roads, 'old');
  });

  test('writeRegionRecord: 수집 기록이 없는 소스에는 쓰지 않는다', async () => {
    const dir = await tempDir();
    const path = join(dir, 'manifest.json');
    await assert.rejects(writeRegionRecord('nope', 'incheon', {}, { path, env: {} }), /manifest에 nope 항목이 없습니다/);
  });
});

describe('appendProcessLog', () => {
  test('절 제목과 항목을 덧붙이고 기존 내용을 보존한다', async () => {
    const dir = await tempDir();
    const path = join(dir, 'docs', 'process-log.md');
    await mkdir(join(dir, 'docs'));
    await writeFile(path, '# 과정 기록\n');
    await appendProcessLog('OSM 수집', ['미러 A 실패', '미러 B 성공'], { path, env: {} });
    const text = await readFile(path, 'utf8');
    assert.ok(text.startsWith('# 과정 기록\n'));
    assert.match(text, /\n### OSM 수집 \(\d{4}-\d{2}-\d{2} \d{2}:\d{2} KST\)\n\n- 미러 A 실패\n- 미러 B 성공\n/);
  });

  test('키 문자열은 가려서 기록한다', async () => {
    const dir = await tempDir();
    const path = join(dir, 'log.md');
    await appendProcessLog('t', ['url https://a.test/?serviceKey=abc&x=1', 'raw VW-123'], { path, env: { VWORLD_API_KEY: 'VW-123' } });
    const text = await readFile(path, 'utf8');
    assert.ok(!text.includes('VW-123') && !text.includes('serviceKey=abc'), text);
  });
});

describe('nowKst', () => {
  test('+09:00 오프셋의 ISO 시각', () => {
    assert.match(nowKst(new Date('2026-12-12T01:30:00Z')), /^2026-12-12T10:30:00\+09:00$/);
  });
});
