import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifyHtml, verifyTarget } from '../scripts/verify.mjs';

const VERIFY = fileURLToPath(new URL('../scripts/verify.mjs', import.meta.url));

const page = ({ head = '', body = '' } = {}) => `<!DOCTYPE html><html><head>
<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js"}}</script>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" media="print" onload="this.media='all'">
${head}</head><body>
<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>
<script type="text/plain" id="app-src">import * as THREE from 'three';</script><script>__boot.start()</script>
<script type="application/json" id="data-water">{"w":[]}</script><script>__feed.push("data-water")</script>
<script type="application/json" id="data-roads">{"roads":[1,2,3]}</script><script>__feed.push("data-roads")</script>
${body}</body></html>`;

describe('verifyHtml', () => {
  test('외부 스타일시트가 렌더와 뒤따르는 스크립트를 막으면 실패한다', () => {
    const html = page({ head: '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/x@1/x.css">' });
    assert.ok(verifyHtml(html, { env: {} }).problems.some((p) => p.includes('스타일시트') && p.includes('x.css')));
  });

  test('media="print"로 받고 onload에서 켜는 외부 스타일시트는 통과한다', () => {
    const html = page({ head: '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/x@1/x.css" media="print" onload="this.media=\'all\'">' });
    assert.deepEqual(verifyHtml(html, { env: {} }).problems.filter((p) => p.includes('스타일시트')), []);
  });

  test('modulepreload가 importmap과 다른 three 버전을 가리키면 실패한다', () => {
    const html = page({ head: '<link rel="modulepreload" href="https://cdn.jsdelivr.net/npm/three@0.186.0/build/three.core.js">' });
    assert.ok(verifyHtml(html, { env: {} }).problems.some((p) => p.includes('modulepreload') && p.includes('three@0.186.0')));
  });

  test('importmap과 같은 three 버전의 modulepreload는 통과한다', () => {
    const html = page({ head: '<link rel="modulepreload" href="https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.core.js">' });
    assert.deepEqual(verifyHtml(html, { env: {} }).problems.filter((p) => p.includes('modulepreload')), []);
  });

  test('데이터 블록이 가벼운 순서(경계 → 수계 → 도로 → 시설 → 건물)가 아니면 실패한다', () => {
    const html = page().replace(
      /(<script type="application\/json" id="data-water">[\s\S]*?push\("data-water"\)<\/script>)\n(<script type="application\/json" id="data-roads">[\s\S]*?push\("data-roads"\)<\/script>)/,
      '$2\n$1',
    );
    assert.ok(verifyHtml(html, { env: {} }).problems.some((p) => p.includes('데이터 블록 순서')));
  });

  test('블록 바로 뒤에 도착 신호가 없으면 실패한다', () => {
    const html = page().replace('<script>__feed.push("data-roads")</script>', '');
    assert.ok(verifyHtml(html, { env: {} }).problems.some((p) => p.includes('도착 신호') && p.includes('data-roads')));
  });

  test('목록에 없는 데이터 블록은 실패한다', () => {
    const html = page({ body: '<script type="application/json" id="data-x">{}</script><script>__feed.push("data-x")</script>' });
    assert.ok(verifyHtml(html, { env: {} }).problems.some((p) => p.includes('data-x')));
  });

  test('앱 소스와 시작 신호가 첫 데이터 블록보다 앞에 없으면 실패한다 (스트리밍이 안 됨)', () => {
    const html = page().replace('<script type="text/plain" id="app-src">', '<!-- moved -->').replace('</body>', '<script type="text/plain" id="app-src">x</script></body>');
    assert.ok(verifyHtml(html, { env: {} }).problems.some((p) => p.includes('앱 소스')));
  });

  test('앱 소스 크기를 app-js로 센다', () => {
    assert.equal(verifyHtml(page(), { env: {} }).sizes['app-js'], Buffer.byteLength("import * as THREE from 'three';"));
  });

  test('깨끗한 페이지는 통과한다 (링크 href는 요청이 아니다)', () => {
    const r = verifyHtml(page(), { env: {} });
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.hosts, ['cdn.jsdelivr.net']);
  });

  test('크기는 상한 없이 재기만 한다 (V2: 16 MiB를 넘어도 크기로 실패하지 않는다)', () => {
    const big = page().replace('</body>', `<!--${'x'.repeat(17 * 1024 * 1024)}--></body>`);
    const r = verifyHtml(big, { env: {} });
    assert.ok(r.sizes.total > 16 * 1024 * 1024);
    assert.deepEqual(r.problems.filter((p) => p.includes('크기')), []);
  });

  test('gzip 크기를 함께 잰다', () => {
    const r = verifyHtml(page(), { env: {} });
    assert.ok(r.sizes.gzip > 0 && r.sizes.gzip < r.sizes.total);
  });

  test('jsdelivr 밖의 스크립트·스타일·import는 실패한다', () => {
    for (const extra of [
      { head: '<script src="https://unpkg.com/three"></script>' },
      { head: '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=X">' },
      { body: '<script type="module">import x from "https://esm.sh/x";</script>' },
      { head: '<style>@import url("https://evil.test/a.css"); body{background:url(https://tiles.test/1.png)}</style>' },
      { body: '<img src="https://xdworld.vworld.kr/2d/Satellite/1.jpeg">' },
    ]) {
      const r = verifyHtml(page(extra), { env: {} });
      assert.ok(r.problems.some((p) => p.includes('외부 호스트')), JSON.stringify(extra));
    }
  });

  test('jsdelivr라도 /npm/ 밖의 경로(/gh/ 등)는 아티팩트 CSP에서 막히므로 실패한다', () => {
    const r = verifyHtml(page({ head: '<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/x.css">' }), { env: {} });
    assert.ok(r.problems.some((p) => p.includes('/npm/')), r.problems.join('; '));
  });

  test('외부 fetch( 호출은 실패한다', () => {
    const r = verifyHtml(page({ body: '<script>fetch("https://api.vworld.kr/req")</script>' }), { env: {} });
    assert.ok(r.problems.some((p) => p.includes('fetch')));
  });

  test('U+FFFD(깨진 글자)가 있으면 아티팩트 게시가 거부되므로 실패한다', () => {
    const r = verifyHtml(page({ body: '<script type="application/json" id="data-x">{"s":"a\uFFFDb"}</script>' }), { env: {} });
    assert.ok(r.problems.some((p) => /U\+FFFD/.test(p)));
  });

  test('두 인증키 문자열을 원문·디코딩 형태 모두 찾아낸다', () => {
    const env = { DATA_GO_KR_SERVICE_KEY: 'abcDEF123%2B%2F%3D%3D', VWORLD_API_KEY: 'VW-KEY-1234' };
    const decoded = verifyHtml(page({ body: '<p>abcDEF123+/==</p>' }), { env });
    const vworld = verifyHtml(page({ body: '<p>VW-KEY-1234</p>' }), { env });
    assert.ok(decoded.problems.some((p) => p.includes('DATA_GO_KR_SERVICE_KEY')));
    assert.ok(vworld.problems.some((p) => p.includes('VWORLD_API_KEY')));
    assert.ok(!decoded.problems.join(' ').includes('abcDEF123'), '보고서에 키를 쓰지 않는다');
  });

  test('레이어별 바이트를 data-* 블록 id로 센다', () => {
    const r = verifyHtml(page(), { env: {} });
    assert.equal(r.sizes['data-roads'], '{"roads":[1,2,3]}'.length);
    assert.equal(r.sizes['data-water'], '{"w":[]}'.length);
    assert.ok(r.sizes.total > r.sizes['data-roads']);
  });
});

describe('verify.mjs CLI', () => {
  test('키 문자열을 넣은 파일에는 0이 아닌 코드로 실패하고 키를 출력하지 않는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'namdong-verify-'));
    const file = join(dir, 'bad.html');
    await writeFile(file, page({ body: '<p>VW-KEY-1234</p>' }));
    const r = spawnSync(process.execPath, [VERIFY, file], { env: { ...process.env, VWORLD_API_KEY: 'VW-KEY-1234' }, encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.ok(!(r.stdout + r.stderr).includes('VW-KEY-1234'));
  });

  test('깨끗한 파일은 0으로 끝난다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'namdong-verify-'));
    const file = join(dir, 'ok.html');
    await writeFile(file, page());
    const r = spawnSync(process.execPath, [VERIFY, file, '--no-repo-files'], { env: { ...process.env, VWORLD_API_KEY: 'VW-KEY-1234' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
});

describe('verifyTarget (검사할 파일)', () => {
  test('파일을 주지 않으면 기본 지역(인천) 빌드 결과를 검사한다', async () => {
    const t = await verifyTarget([]);
    assert.match(t.file, /dist\/incheon-map\.html$/);
    assert.equal(t.repoFiles, true);
  });

  test('--region으로 지역 빌드 결과를 고른다', async () => {
    assert.match((await verifyTarget(['--region', 'namdong'])).file, /dist\/namdong-map\.html$/);
  });

  test('파일 경로를 주면 그 파일이고, --no-repo-files로 저장소 파일 검사를 뺀다', async () => {
    assert.deepEqual(await verifyTarget(['dist/x.html', '--no-repo-files']), { file: 'dist/x.html', repoFiles: false });
  });
});
