import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createFeed } from '../src/loader/feed.js';

// 시계와 표시(mark)를 바꿔 끼워 결과를 기록한다.
function harness(expect) {
  const marks = [];
  const progress = [];
  const feed = createFeed({ expect, mark: (name) => marks.push(name), onProgress: (p) => progress.push(p) });
  return { feed, marks, progress };
}

describe('createFeed (데이터 블록 도착 신호)', () => {
  test('도착한 블록마다 block:<id> 표시를 남긴다', () => {
    const { feed, marks } = harness({ 'data-a': 10, 'data-b': 30 });
    feed.push('data-a');
    feed.push('data-b');
    assert.deepEqual(marks, ['block:data-a', 'block:data-b']);
  });

  test('wait는 이미 도착한 블록이면 바로, 아니면 도착할 때 풀린다', async () => {
    const { feed } = harness({ 'data-a': 10, 'data-b': 30 });
    feed.push('data-a');
    const order = [];
    const b = feed.wait('data-b').then(() => order.push('b'));
    const a = feed.wait('data-a').then(() => order.push('a'));
    await a;
    assert.deepEqual(order, ['a']);
    feed.push('data-b');
    await b;
    assert.deepEqual(order, ['a', 'b']);
  });

  test('도착 순서가 섞여도 기다린 쪽이 받는 결과는 같다', async () => {
    const run = async (arrival) => {
      const { feed } = harness({ 'data-a': 1, 'data-b': 1, 'data-c': 1 });
      const got = Promise.all(['data-a', 'data-b', 'data-c'].map((id) => feed.wait(id).then(() => id)));
      for (const id of arrival) feed.push(id);
      return got;
    };
    assert.deepEqual(await run(['data-a', 'data-b', 'data-c']), await run(['data-c', 'data-a', 'data-b']));
  });

  test('진행률은 받은 블록 바이트 / 예상 바이트 합이다 (흉내 내지 않는다)', () => {
    const { feed, progress } = harness({ 'data-a': 10, 'data-b': 30 });
    assert.equal(feed.progress(), 0);
    feed.push('data-a');
    feed.push('data-b');
    assert.deepEqual(progress, [0.25, 1]);
  });

  test('같은 블록 신호가 두 번 와도 한 번만 센다', () => {
    const { feed, marks, progress } = harness({ 'data-a': 10, 'data-b': 30 });
    feed.push('data-a');
    feed.push('data-a');
    assert.deepEqual(marks, ['block:data-a']);
    assert.deepEqual(progress, [0.25]);
  });

  test('예상 목록에 없는 블록 신호는 오류다 (빌드와 앱이 어긋남)', () => {
    const { feed } = harness({ 'data-a': 10 });
    assert.throws(() => feed.push('data-x'), /예상하지 않은 데이터 블록: data-x/);
  });

  test('예상 목록에 없는 블록을 기다리면 오류다', () => {
    const { feed } = harness({ 'data-a': 10 });
    assert.throws(() => feed.wait('data-x'), /예상하지 않은 데이터 블록: data-x/);
  });

  test('has·arrived는 도착 여부와 순서를 알려 준다', () => {
    const { feed } = harness({ 'data-a': 1, 'data-b': 1 });
    feed.push('data-b');
    assert.equal(feed.has('data-a'), false);
    assert.equal(feed.has('data-b'), true);
    assert.deepEqual(feed.arrived(), ['data-b']);
  });

  test('missing은 아직 오지 않은 블록을 예상 순서대로 알려 준다', () => {
    const { feed } = harness({ 'data-a': 1, 'data-b': 1, 'data-c': 1 });
    feed.push('data-b');
    assert.deepEqual(feed.missing(), ['data-a', 'data-c']);
  });

  test('fail은 기다리는 중인 블록과 이후에 기다리는 안 온 블록을 거부한다 (문서가 블록 전에 끝남)', async () => {
    const { feed } = harness({ 'data-a': 1, 'data-b': 1 });
    feed.push('data-a');
    const pending = feed.wait('data-b');
    feed.fail(new Error('데이터가 끝까지 오지 않았습니다'));
    await assert.rejects(pending, /끝까지 오지 않았습니다/);
    await assert.rejects(feed.wait('data-b'), /끝까지 오지 않았습니다/);
    await feed.wait('data-a'); // 이미 온 블록은 그대로 읽을 수 있다
  });
});
