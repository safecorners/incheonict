import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { summarizeFrames, rotateSpeedFor, PERF_TARGET_FPS, loadingMetrics, summarizeLongTasks, gpuBufferBytes, medianInterval, perfRequest, NEAR_VIEW_DISTANCE_M, createStopwatch, runPerf } from '../src/perf.js';

describe('summarizeFrames (rAF 시각 → 통계)', () => {
  test('고른 16.67 ms 간격이면 평균 60 fps, p95·최대도 16.67 ms', () => {
    const t = Array.from({ length: 601 }, (_, i) => 1000 + i * (1000 / 60));
    const s = summarizeFrames(t);
    assert.equal(s.frames, 600);
    assert.ok(Math.abs(s.duration_s - 10) < 1e-9);
    assert.ok(Math.abs(s.avgFps - 60) < 1e-6);
    assert.ok(Math.abs(s.p95_ms - 1000 / 60) < 1e-6);
    assert.ok(Math.abs(s.max_ms - 1000 / 60) < 1e-6);
  });

  test('평균 fps는 프레임 수 / 전체 시간이다 (느린 프레임이 평균을 끌어내린다)', () => {
    const t = [0];
    for (let i = 0; i < 99; i++) t.push(t.at(-1) + 10);
    t.push(t.at(-1) + 1010);
    const s = summarizeFrames(t);
    assert.equal(s.frames, 100);
    assert.ok(Math.abs(s.avgFps - 50) < 1e-9);
    assert.equal(s.max_ms, 1010);
    assert.equal(s.slowFrames, 1);
  });

  test('목표(50 fps) 통과 여부를 함께 준다', () => {
    assert.equal(PERF_TARGET_FPS, 50);
    const fast = summarizeFrames(Array.from({ length: 101 }, (_, i) => i * 10));
    const slow = summarizeFrames(Array.from({ length: 101 }, (_, i) => i * 25));
    assert.equal(fast.pass, true);
    assert.equal(slow.pass, false);
  });

  test('평균 프레임 시간(ms)을 함께 준다', () => {
    const s = summarizeFrames([0, 10, 30]);
    assert.equal(s.avg_ms, 15);
  });

  test('프레임이 2개 미만이면 실패로 알린다', () => {
    assert.throws(() => summarizeFrames([5]), /프레임/);
  });
});

describe('rotateSpeedFor', () => {
  test('OrbitControls autoRotateSpeed: 2π/60 × speed 라디안/초가 360°/duration_s가 되게', () => {
    const speed = rotateSpeedFor(10);
    assert.ok(Math.abs(((2 * Math.PI) / 60) * speed - (2 * Math.PI) / 10) < 1e-12);
  });
});

describe('loadingMetrics (단계·블록 도착 시각)', () => {
  const marks = [
    { name: 'stage-0', startTime: 199 },
    { name: 'block:data-window', startTime: 200 },
    { name: 'block:data-boundary', startTime: 238 },
    { name: 'stage-1', startTime: 1530 },
    { name: 'block:data-buildings', startTime: 16990 },
    { name: 'ready', startTime: 17396 },
    { name: 'other', startTime: 5 },
  ];

  test('단계 표시와 블록 도착 시각을 원값 그대로 나눠 담는다', () => {
    const m = loadingMetrics(marks);
    assert.deepEqual(m.stages, { 'stage-0': 199, 'stage-1': 1530, ready: 17396 });
    assert.deepEqual(m.blocks, { 'data-window': 200, 'data-boundary': 238, 'data-buildings': 16990 });
    assert.equal(m.lastBlock_ms, 16990);
  });

  test('stage-1이 마지막 블록 도착보다 앞섰는지 판정한다', () => {
    assert.equal(loadingMetrics(marks).stage1BeforeLastBlock, true);
    const late = marks.map((m) => (m.name === 'stage-1' ? { ...m, startTime: 17000 } : m));
    assert.equal(loadingMetrics(late).stage1BeforeLastBlock, false);
  });
});

describe('summarizeLongTasks (50 ms 넘는 메인 스레드 작업)', () => {
  test('개수·합·최대와 완성(ready) 전후를 나눠 센다', () => {
    const tasks = [{ startTime: 100, duration: 60 }, { startTime: 900, duration: 250 }, { startTime: 2000, duration: 80 }];
    assert.deepEqual(summarizeLongTasks(tasks, 1000), {
      count: 3, total_ms: 390, max_ms: 250,
      beforeReady: { count: 2, total_ms: 310 },
      afterReady: { count: 1, total_ms: 80 },
    });
  });

  test('관측할 수 없었으면(지원 안 함) null', () => {
    assert.equal(summarizeLongTasks(null, 1000), null);
  });
});

describe('gpuBufferBytes (앱이 만든 버퍼 크기 합, 추정)', () => {
  test('지오메트리 속성·인덱스·인스턴스 버퍼를 더하고, 같은 배열은 한 번만 센다', () => {
    const shared = new Float32Array(10);
    const interleaved = { data: { array: new Float32Array(8) } };
    const objects = [
      { geometry: { attributes: { position: { array: shared }, normal: { array: new Float32Array(5) } }, index: { array: new Uint32Array(3) } } },
      { geometry: { attributes: { position: { array: shared } }, index: null } },
      { geometry: { attributes: { instanceStart: interleaved, instanceEnd: interleaved } } },
      { geometry: { attributes: {} }, instanceMatrix: { array: new Float32Array(16) }, instanceColor: { array: new Float32Array(3) } },
      { name: 'group' },
    ];
    assert.equal(gpuBufferBytes(objects), 40 + 20 + 12 + 32 + 64 + 12);
  });
});

describe('medianInterval (유휴 rAF 간격 → 화면 주사율 추정)', () => {
  test('rAF 시각 간격의 중앙값', () => {
    assert.equal(medianInterval([0, 8.3, 16.7, 25, 60]), 8.35);
  });

  test('간격이 없으면 null', () => {
    assert.equal(medianInterval([1]), null);
  });
});

describe('perfRequest (주소 해시 → 측정 요청)', () => {
  test('#perf는 첫 화면 그대로, #perf:near는 가까운 시점에서 잰다', () => {
    assert.deepEqual(perfRequest('#perf'), { view: 'fit' });
    assert.deepEqual(perfRequest('#perf:near'), { view: 'near', distance_m: NEAR_VIEW_DISTANCE_M });
  });

  test('측정 해시가 아니면 null', () => {
    assert.equal(perfRequest(''), null);
    assert.equal(perfRequest('#perfx'), null);
    assert.equal(perfRequest('#perf:far'), null);
  });
});

describe('createStopwatch (이름별 CPU 시간 합)', () => {
  const ticking = (steps) => {
    let i = 0;
    return () => steps[i++];
  };

  test('time은 함수 결과를 돌려주고 걸린 시간을 이름별로 더한다', () => {
    const watch = createStopwatch(ticking([0, 5, 10, 12, 20, 23]));
    assert.equal(watch.time('parse', () => 'a'), 'a');
    assert.equal(watch.time('decode', () => 'b'), 'b');
    watch.time('parse', () => null);
    assert.deepEqual(watch.totals(), { parse: 8, decode: 2 });
  });

  test('함수가 던져도 그때까지의 시간을 더하고 오류는 그대로 올린다', () => {
    const watch = createStopwatch(ticking([0, 4]));
    assert.throws(() => watch.time('parse', () => { throw new Error('깨진 JSON'); }), /깨진 JSON/);
    assert.deepEqual(watch.totals(), { parse: 4 });
  });

  test('add로 다른 곳(워커)에서 잰 시간을 더한다', () => {
    const watch = createStopwatch(ticking([]));
    watch.add('chunkParse', 1.5);
    watch.add('chunkParse', 2);
    assert.deepEqual(watch.totals(), { chunkParse: 3.5 });
  });
});

describe('runPerf (정지 → 첫 바퀴 → 측정 바퀴)', () => {
  function steadyFrames(frame_ms, controls) {
    let now = 0;
    let pending = [];
    const speeds = [];
    return {
      speeds,
      requestFrame: (fn) => pending.push(fn),
      async runUntilSettled(promise) {
        let settled = false;
        promise.then(() => { settled = true; });
        while (!settled) {
          now += frame_ms;
          const due = pending;
          pending = [];
          for (const fn of due) {
            speeds.push(controls.autoRotate ? controls.autoRotateSpeed : 0);
            fn(now);
          }
          await new Promise((resolve) => setImmediate(resolve));
        }
      },
    };
  }

  const runLengths = (values) => values.reduce((runs, v) => (runs.at(-1)?.[0] === v ? (runs.at(-1)[1]++, runs) : [...runs, [v, 1]]), []);

  test('정지 워밍업 뒤 빠른 첫 바퀴를 따로 재고, 그다음 측정 바퀴를 잰다', async () => {
    const controls = { autoRotate: false, autoRotateSpeed: 2 };
    const frames = steadyFrames(10, controls);
    const running = runPerf({ controls, warmup_ms: 100, duration_s: 1, warmupLap_s: 0.5, requestFrame: frames.requestFrame });
    await frames.runUntilSettled(running);
    const result = await running;
    assert.deepEqual(runLengths(frames.speeds).map(([speed]) => speed), [0, rotateSpeedFor(0.5), rotateSpeedFor(1)]);
    assert.equal(result.firstLap.duration_s, 0.5);
    assert.equal(result.rotation.duration_s, 1);
    assert.equal(result.idleFrame_ms, 10);
  });

  test('끝나면 자동 회전 설정을 되돌린다', async () => {
    const controls = { autoRotate: false, autoRotateSpeed: 2 };
    const frames = steadyFrames(10, controls);
    const running = runPerf({ controls, warmup_ms: 50, duration_s: 0.2, warmupLap_s: 0.1, requestFrame: frames.requestFrame });
    await frames.runUntilSettled(running);
    await running;
    assert.deepEqual(controls, { autoRotate: false, autoRotateSpeed: 2 });
  });
});
