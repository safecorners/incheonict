import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { perfResultCard, perfWaitTitle } from '../src/ui/perf-card.js';

const rotation = { duration_s: 10, frames: 600, avgFps: 60, pass: true, p95_ms: 17, max_ms: 30.04, slowFrames: 0 };
const still = { rounds: 5, sample_ms: { median: 8.25, p95: 11.52 }, developed_ms: 1250.4, developing_ms: 1084, settledSceneRenders: 0 };

describe('성능 측정 카드', () => {
  test('재는 동안에는 시점마다 무엇을 재는지 알린다', () => {
    assert.equal(perfWaitTitle('fit'), '측정 중… (첫 바퀴 2초 + 10초 자동 회전)');
    assert.equal(perfWaitTitle('near'), perfWaitTitle('fit'));
    assert.equal(perfWaitTitle('iso'), '측정 중… (첫 바퀴 + 90° 회전 24회)');
    assert.equal(perfWaitTitle('still'), '측정 중… (데우기 + 현상 5회)');
  });

  test('회전 측정은 평균 fps와 통과 여부, 프레임 시간을 보여 준다', () => {
    const card = perfResultCard({ view: 'fit', rotation });
    assert.equal(card.title, '평균 60.0 fps · 통과 (기준 50 fps)');
    assert.deepEqual(card.rows, [
      ['측정', '10.0초 자동 회전 360°, 600프레임'],
      ['프레임 시간', 'p95 17.0 ms · 최대 30.0 ms · 50 ms 초과 0회'],
    ]);
    assert.match(perfResultCard({ view: 'fit', rotation: { ...rotation, avgFps: 40, pass: false } }).title, /미달/);
  });

  test('아이소메트릭 측정은 90° 회전 24회라고 밝힌다', () => {
    assert.equal(perfResultCard({ view: 'iso', rotation }).rows[0][1], '10.0초 아이소메트릭 90° 회전 24회, 600프레임');
  });

  test('멈춘 화면 측정은 표본당 시간과 완성까지 걸린 시간, 완성 뒤 렌더 횟수를 보여 준다', () => {
    const card = perfResultCard({ view: 'still', rotation: null, still });
    assert.equal(card.title, '표본당 8.3 ms · 멈춘 뒤 1250 ms에 완성');
    assert.deepEqual(card.rows, [
      ['측정', '멈춘 화면 현상 5회'],
      ['표본당 시간', '중앙값 8.3 ms · p95 11.5 ms'],
      ['완성까지', '멈춘 뒤 1250 ms · 현상 1084 ms'],
      ['완성 뒤 렌더', '0회'],
    ]);
  });

  test('현상이 꺼져 있었으면 재지 못했다고 밝히고 값을 비운다', () => {
    const off = { rounds: 0, sample_ms: { median: null, p95: null }, developed_ms: null, developing_ms: null, settledSceneRenders: null };
    const card = perfResultCard({ view: 'still', rotation: null, still: off });
    assert.equal(card.title, '현상이 꺼져 있어 재지 못했습니다');
    assert.equal(card.rows[1][1], '중앙값 — ms · p95 — ms');
  });
});
