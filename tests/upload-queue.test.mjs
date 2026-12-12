import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createUploadQueue } from '../src/loader/upload-queue.js';

function manualFrames() {
  const pending = [];
  return {
    nextFrame: (fn) => pending.push(fn),
    step() {
      const due = pending.splice(0);
      for (const fn of due) fn();
    },
    get waiting() { return pending.length; },
  };
}

const task = (log, name, bytes) => ({ bytes, run: () => log.push(name) });

describe('createUploadQueue (프레임당 바이트 예산)', () => {
  test('한 프레임에 예산까지 올리고 나머지는 다음 프레임으로 넘긴다', () => {
    const frames = manualFrames();
    const log = [];
    const queue = createUploadQueue({ budgetBytes: 100, nextFrame: frames.nextFrame });
    for (const [name, bytes] of [['a', 40], ['b', 50], ['c', 30], ['d', 60]]) queue.push(task(log, name, bytes));
    assert.deepEqual(log, []);
    frames.step();
    assert.deepEqual(log, ['a', 'b']);
    frames.step();
    assert.deepEqual(log, ['a', 'b', 'c', 'd']);
    assert.equal(frames.waiting, 0);
  });

  test('예산보다 큰 일도 프레임마다 적어도 하나는 올린다', () => {
    const frames = manualFrames();
    const log = [];
    const queue = createUploadQueue({ budgetBytes: 10, nextFrame: frames.nextFrame });
    queue.push(task(log, 'big', 500));
    queue.push(task(log, 'small', 1));
    frames.step();
    assert.deepEqual(log, ['big']);
    frames.step();
    assert.deepEqual(log, ['big', 'small']);
  });

  test('프레임 요청은 한 번만 걸고, 큐가 비면 더 걸지 않는다', () => {
    const frames = manualFrames();
    const queue = createUploadQueue({ budgetBytes: 100, nextFrame: frames.nextFrame });
    queue.push(task([], 'a', 1));
    queue.push(task([], 'b', 1));
    assert.equal(frames.waiting, 1);
    frames.step();
    assert.equal(frames.waiting, 0);
  });

  test('drained는 남은 일이 다 올라가면 풀리고, 빈 큐면 바로 풀린다', async () => {
    const frames = manualFrames();
    const queue = createUploadQueue({ budgetBytes: 10, nextFrame: frames.nextFrame });
    await queue.drained();
    let done = false;
    queue.push(task([], 'a', 10));
    queue.push(task([], 'b', 10));
    const drained = queue.drained().then(() => { done = true; });
    frames.step();
    await Promise.resolve();
    assert.equal(done, false);
    frames.step();
    await drained;
    assert.equal(done, true);
  });

  test('일 안에서 넣은 일은 다음 프레임에 올린다', () => {
    const frames = manualFrames();
    const log = [];
    const queue = createUploadQueue({ budgetBytes: 1000, nextFrame: frames.nextFrame });
    queue.push({ bytes: 1, run: () => { log.push('a'); queue.push(task(log, 'b', 1)); } });
    frames.step();
    assert.deepEqual(log, ['a']);
    frames.step();
    assert.deepEqual(log, ['a', 'b']);
  });

  test('일 하나가 던져도 같은 프레임의 나머지 일과 다음 일은 올라가고, drained가 풀리며, 오류는 onError로 간다', async () => {
    const frames = manualFrames();
    const log = [];
    const errors = [];
    const queue = createUploadQueue({ budgetBytes: 100, nextFrame: frames.nextFrame, onError: (e) => errors.push(e.message) });
    queue.push(task(log, 'a', 40));
    queue.push({ bytes: 40, run: () => { throw new Error('업로드 실패'); } });
    queue.push(task(log, 'c', 10));
    queue.push(task(log, 'd', 90));
    const drained = queue.drained();
    frames.step();
    assert.deepEqual(log, ['a', 'c']);
    frames.step();
    assert.deepEqual(log, ['a', 'c', 'd']);
    await drained;
    assert.deepEqual(errors, ['업로드 실패']);
  });
});
