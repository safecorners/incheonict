import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gunzipSync } from 'node:zlib';
import { request } from 'node:http';

import { chunkPlan, createDistServer, parseServeArgs } from '../scripts/serve.mjs';

describe('chunkPlan (느린 전송 계획)', () => {
  test('조각들이 빈틈 없이 처음부터 끝까지 덮는다', () => {
    const plan = chunkPlan(100_000, { kibPerSec: 100, chunkBytes: 16_384 });
    assert.equal(plan[0].start, 0);
    for (let i = 1; i < plan.length; i++) assert.equal(plan[i].start, plan[i - 1].end);
    assert.equal(plan.at(-1).end, 100_000);
  });

  test('조각마다 기다리는 시간은 조각 바이트 / 속도다', () => {
    const plan = chunkPlan(20_480, { kibPerSec: 10, chunkBytes: 10_240 });
    assert.deepEqual(plan.map((c) => c.delay_ms), [1000, 1000]);
  });

  test('속도를 주지 않으면 한 번에 보낸다', () => {
    assert.deepEqual(chunkPlan(5000, {}), [{ start: 0, end: 5000, delay_ms: 0 }]);
  });
});

describe('createDistServer', () => {
  async function serve(opts) {
    const dir = await mkdtemp(join(tmpdir(), 'serve-'));
    const body = 'x'.repeat(40_000);
    await writeFile(join(dir, 'a-map.html'), body);
    const server = createDistServer({ dir, index: 'a-map.html', ...opts });
    await new Promise((r) => server.listen(0, 'localhost', r));
    return { server, body, url: `http://localhost:${server.address().port}/` };
  }

  test('느린 전송이어도 내용이 같고, 속도에 맞춰 시간이 걸린다', async () => {
    const { server, body, url } = await serve({ rateKiBs: 200, chunkBytes: 8192 });
    try {
      const t0 = performance.now();
      const res = await fetch(url);
      const text = await res.text();
      const elapsed = performance.now() - t0;
      assert.equal(text, body);
      assert.ok(elapsed >= 150, `elapsed ${elapsed} ms`);
      assert.equal(res.headers.get('content-length'), String(body.length));
    } finally {
      server.close();
    }
  });

  function rawGet(url, headers) {
    return new Promise((resolve, reject) => {
      request(url, { headers }, (res) => {
        const parts = [];
        res.on('data', (d) => parts.push(d));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
      }).on('error', reject).end();
    });
  }

  test('gzip을 켜면 받아들이는 요청에 압축해 보내고(Pages처럼), 풀면 원래 내용이다', async () => {
    const { server, body, url } = await serve({ gzip: true });
    try {
      const res = await rawGet(url, { 'Accept-Encoding': 'gzip, deflate' });
      assert.equal(res.headers['content-encoding'], 'gzip');
      assert.equal(Number(res.headers['content-length']), res.body.length);
      assert.ok(res.body.length < body.length);
      assert.equal(gunzipSync(res.body).toString(), body);
    } finally {
      server.close();
    }
  });

  test('gzip을 켜도 압축을 받지 않는 요청에는 그대로 보낸다', async () => {
    const { server, body, url } = await serve({ gzip: true });
    try {
      const res = await rawGet(url, {});
      assert.equal(res.headers['content-encoding'], undefined);
      assert.equal(res.body.toString(), body);
    } finally {
      server.close();
    }
  });

  test('깨진 퍼센트 인코딩 요청은 400으로 거절하고 서버는 계속 응답한다', async () => {
    const { server, body, url } = await serve({});
    try {
      const bad = await rawGet(`${url}%`, {});
      assert.equal(bad.status, 400);
      const ok = await rawGet(url, {});
      assert.equal(ok.body.toString(), body);
    } finally {
      server.close();
    }
  });

  test('경로를 빠져나가는 요청은 거부한다', async () => {
    const { server, url } = await serve({});
    try {
      const res = await fetch(`${url}..%2f..%2fetc%2fpasswd`);
      assert.ok(res.status === 403 || res.status === 404);
    } finally {
      server.close();
    }
  });
});

describe('parseServeArgs', () => {
  test('포트, --artifact-csp, --rate, --gzip을 받는다', () => {
    assert.deepEqual(parseServeArgs(['8773', '--gzip']), { port: 8773, csp: false, rateKiBs: 0, gzip: true });
    assert.deepEqual(parseServeArgs(['--artifact-csp', '--rate', '512']), { port: 8765, csp: true, rateKiBs: 512, gzip: false });
  });

  test('--rate 뒤에 값이 없으면 실패한다', () => {
    assert.throws(() => parseServeArgs(['--rate']), /KiB\/s/);
  });
});
