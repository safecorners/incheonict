import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildWithDeadline, NAIVE_DEADLINE_MS } from '../src/techniques/naive.js';

describe('buildWithDeadline (naive: 건물마다 메시를 만들다 60초에 끊는다)', () => {
  test('컷오프는 SPEC대로 페이지 시작 후 60초다', () => {
    assert.equal(NAIVE_DEADLINE_MS, 60_000);
  });

  test('마감 전이면 모두 만들고 끊기지 않는다', async () => {
    const built = [];
    const r = await buildWithDeadline({ total: 5, batch: 2, deadline_ms: 100, now: () => 0, pause: async () => {}, build: (i) => built.push(i) });
    assert.deepEqual(built, [0, 1, 2, 3, 4]);
    assert.deepEqual(r, { built: 5, total: 5, cutoff: null });
  });

  test('배치 사이마다 양보한다 (탭이 멈추지 않게)', async () => {
    let pauses = 0;
    await buildWithDeadline({ total: 5, batch: 2, deadline_ms: 100, now: () => 0, pause: async () => { pauses++; }, build: () => {} });
    assert.equal(pauses, 3);
  });

  test('마감을 넘기면 그 배치에서 멈추고 만든 수와 멈춘 시각을 남긴다', async () => {
    let t = 0;
    const built = [];
    const r = await buildWithDeadline({ total: 10, batch: 3, deadline_ms: 50, now: () => t, pause: async () => { t += 30; }, build: (i) => built.push(i) });
    assert.deepEqual(built, [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(r, { built: 6, total: 10, cutoff: { at_ms: 60, deadline_ms: 50 } });
  });
});
