import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chunkPlan, createDistServer } from '../scripts/serve.mjs';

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
      // 40,000 B / 200 KiB/s ≈ 195 ms. 조각 5개마다 기다리므로 그보다 크게 짧을 수 없다.
      assert.ok(elapsed >= 150, `elapsed ${elapsed} ms`);
      assert.equal(res.headers.get('content-length'), String(body.length));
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
