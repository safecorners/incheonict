import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { LIGHT_UP_MS, createRamp } from '../src/techniques/ramp.js';

describe('createRamp (그림자·AO를 서서히 켠다)', () => {
  test('점등 시간은 650 ms다', () => {
    assert.equal(LIGHT_UP_MS, 650);
  });

  test('시작하기 전에는 0을 넣어 둔다', () => {
    const applied = [];
    createRamp({ duration_ms: 650, apply: (v) => applied.push(v) });
    assert.deepEqual(applied, [0]);
  });

  test('시작한 뒤 줄어들지 않고 커져서, 시간이 다 되면 정확히 1이다', () => {
    const applied = [];
    const ramp = createRamp({ duration_ms: 650, apply: (v) => applied.push(v) });
    for (let now = 1000; now <= 1700; now += 50) ramp.update(now);
    for (let i = 1; i < applied.length; i++) assert.ok(applied[i] >= applied[i - 1], `${i}: ${applied}`);
    assert.ok(applied[7] > 0.3 && applied[7] < 0.7, `가운데 값 ${applied[7]}`);
    assert.equal(applied.at(-1), 1);
  });

  test('처음 갱신한 시각이 시작이다 (컴파일을 기다린 시간은 세지 않는다)', () => {
    const applied = [];
    const ramp = createRamp({ duration_ms: 650, apply: (v) => applied.push(v) });
    ramp.update(90000);
    assert.ok(applied.at(-1) < 0.01);
  });

  test('바뀌는 동안만 참을 돌려주고, 끝나면 다시 넣지 않는다', () => {
    let calls = 0;
    const ramp = createRamp({ duration_ms: 100, apply: () => { calls++; } });
    assert.equal(ramp.update(0), true);
    assert.equal(ramp.update(60), true);
    assert.equal(ramp.update(100), true);
    const callsAtEnd = calls;
    assert.equal(ramp.update(116), false);
    assert.equal(ramp.update(132), false);
    assert.equal(calls, callsAtEnd);
  });

  test('시간이 0이면(움직임 줄이기) 처음부터 1이다', () => {
    const applied = [];
    const ramp = createRamp({ duration_ms: 0, apply: (v) => applied.push(v) });
    assert.deepEqual(applied, [1]);
    assert.equal(ramp.update(0), false);
  });
});
