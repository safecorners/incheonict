import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { summarizeFrames, rotateSpeedFor, PERF_TARGET_FPS, loadingMetrics, summarizeLongTasks, gpuBufferBytes, medianInterval, perfRequest, NEAR_VIEW_DISTANCE_M, createStopwatch, runPerf, runIsoPerf, viewToOpen, ISO_PERF_TURNS, ISO_PERF_INTERVAL_MS, PERF_VIEWS, perfHash, runStillPerf, timeSamples, gpuWaiter, STILL_PERF_ROUNDS } from '../src/perf.js';
import { ISO_TURN_MS } from '../src/camera-fit.js';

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

  test('#perf:iso는 아이소메트릭으로 열고, 나머지 측정은 주소의 보기와 상관없이 원근으로 연다', () => {
    assert.deepEqual(perfRequest('#perf:iso'), { view: 'iso' });
    assert.equal(viewToOpen('perspective', perfRequest('#perf:iso')), 'iso');
    assert.equal(viewToOpen('iso', perfRequest('#perf')), 'perspective');
    assert.equal(viewToOpen('iso', perfRequest('#perf:near')), 'perspective');
    assert.equal(viewToOpen('iso', null), 'iso');
    assert.equal(viewToOpen('perspective', null), 'perspective');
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

  describe('runIsoPerf (아이소메트릭 90° 회전 24회)', () => {
    async function run(over = {}) {
      const turns = [];
      const frames = steadyFrames(10, { autoRotate: false });
      let last = 0;
      const requestFrame = (fn) => frames.requestFrame((now) => { last = now; fn(now); });
      const running = runIsoPerf({ turn: (direction) => turns.push([direction, last]), warmup_ms: 100, requestFrame, ...over });
      await frames.runUntilSettled(running);
      return { turns, result: await running };
    }

    test('회전 한 번에 걸리는 450 ms마다 24회 돌려 쉬지 않고 도는 동안을 잰다', () => {
      assert.equal(ISO_PERF_TURNS, 24);
      assert.equal(ISO_PERF_INTERVAL_MS, 450);
      assert.equal(ISO_PERF_INTERVAL_MS, ISO_TURN_MS);
    });

    test('한 바퀴(4회)로 데운 뒤, 같은 방향으로 450 ms 간격 24회를 부른다', async () => {
      const { turns } = await run();
      assert.equal(turns.length, 4 + 24);
      assert.deepEqual([...new Set(turns.map(([direction]) => direction))], ['cw']);
      const measured = turns.slice(4).map(([, at]) => at);
      assert.deepEqual(measured.slice(1).map((at, i) => at - measured[i]), Array(23).fill(450));
    });

    test('데우기 전 정지 구간에서는 돌리지 않는다', async () => {
      const { turns } = await run({ warmup_ms: 300 });
      assert.ok(turns[0][1] >= 300);
    });

    test('결과 형식은 runPerf와 같다: 첫 바퀴와 측정 구간을 따로 준다', async () => {
      const { result } = await run();
      assert.deepEqual(Object.keys(result), ['rotation', 'firstLap', 'idleFrame_ms']);
      assert.equal(result.rotation.duration_s, 24 * 0.45);
      assert.equal(result.firstLap.duration_s, 4 * 0.45);
      assert.equal(result.idleFrame_ms, 10);
      assert.equal(result.rotation.avgFps, 100);
    });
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

describe('#perf:still (멈춘 화면이 완성되기까지)', () => {
  const FRAME_MS = 10;

  function appWithDevelop({ samples = 4, waitFrames = 3, sample_ms = () => 6, available = true, leak = false } = {}) {
    let now = 0;
    let pending = [];
    let still = 0;
    let taken = 0;
    let phase = 'moving';
    let renders = 0;
    const sampleTimes = [];
    const wakes = [];
    const develop = { phase: () => phase, samples: () => taken };
    function drawFrame() {
      if (!available) return;
      if (phase === 'settled') {
        if (leak) renders++;
        return;
      }
      renders++;
      if (phase === 'moving') {
        if (still++ >= waitFrames) phase = 'developing';
        return;
      }
      if (taken < samples) sampleTimes.push(sample_ms(sampleTimes.length, taken++));
      else phase = 'settled';
    }
    return {
      wakes,
      options: {
        develop,
        redevelop() {
          wakes.push(now);
          [phase, taken, still] = ['moving', 0, 0];
        },
        sampleTimes,
        renderCount: () => renders,
        warmup_ms: 100,
        watch_ms: 50,
        limit_ms: 400,
        requestFrame: (fn) => pending.push(fn),
      },
      async run(promise) {
        let done = false;
        promise.then(() => { done = true; });
        while (!done) {
          now += FRAME_MS;
          drawFrame();
          const due = pending;
          pending = [];
          for (const fn of due) fn(now);
          await new Promise((resolve) => setImmediate(resolve));
        }
        return promise;
      },
    };
  }

  const measure = (over) => {
    const app = appWithDevelop(over);
    return app.run(runStillPerf(app.options)).then((result) => ({ app, result }));
  };

  test('주소 #perf:still은 still 측정이고, 원근 화면에서 잰다', () => {
    assert.deepEqual(perfRequest('#perf:still'), { view: 'still' });
    assert.deepEqual(PERF_VIEWS, ['fit', 'near', 'iso', 'still']);
    assert.equal(perfHash('still'), '#perf:still');
    assert.equal(viewToOpen('iso', { view: 'still' }), 'perspective');
  });

  test('한 번 데운 뒤 정한 횟수만큼 다시 현상시킨다', async () => {
    const { app, result } = await measure();
    assert.equal(app.wakes.length, 1 + STILL_PERF_ROUNDS);
    assert.equal(result.still.rounds, STILL_PERF_ROUNDS);
  });

  test('완성 시간은 멈춘 프레임부터 완성된 프레임까지, 현상 시간은 현상이 시작된 프레임부터 잰다', async () => {
    const { result } = await measure({ samples: 4, waitFrames: 3 });
    const untilDeveloping = 4;
    const untilSettled = untilDeveloping + 4 + 1;
    assert.equal(result.still.developed_ms, untilSettled * FRAME_MS);
    assert.equal(result.still.developing_ms, (untilSettled - untilDeveloping) * FRAME_MS);
  });

  test('표본당 ms는 데우는 동안의 표본을 뺀 중앙값과 p95다', async () => {
    const samples = 4;
    const { result } = await measure({ samples, sample_ms: (order, index) => (order < samples * 2 ? 500 : [4, 5, 6, 20][index]) });
    assert.deepEqual(result.still.sample_ms, { median: 5.5, p95: 20 });
  });

  test('완성된 뒤 지켜보는 동안 렌더 호출이 없으면 0, 새면 그 횟수를 모두 센다', async () => {
    assert.equal((await measure()).result.still.settledSceneRenders, 0);
    assert.ok((await measure({ leak: true })).result.still.settledSceneRenders >= STILL_PERF_ROUNDS * 4);
  });

  test('회전하지 않으므로 회전 지표는 null이고, 모니터 주기는 남긴다', async () => {
    const { result } = await measure();
    assert.deepEqual(Object.keys(result), ['rotation', 'firstLap', 'idleFrame_ms', 'still']);
    assert.equal(result.rotation, null);
    assert.equal(result.firstLap, null);
    assert.equal(result.idleFrame_ms, FRAME_MS);
  });

  test('현상이 꺼져 있으면 한 번만 기다려 보고 값을 null로 끝낸다', async () => {
    const { app, result } = await measure({ available: false });
    assert.equal(app.wakes.length, 1);
    assert.deepEqual(result.still, { rounds: 0, sample_ms: { median: null, p95: null }, developed_ms: null, developing_ms: null, settledSceneRenders: null });
  });

  describe('timeSamples (표본 한 장을 GPU가 끝낼 때까지)', () => {
    function timed(script) {
      let clock = 0;
      let samples = 0;
      const log = [];
      const develop = {
        phase: () => script.phase,
        samples: () => samples,
        frame(options) {
          log.push(['frame', options]);
          clock += 3;
          samples = script.samples;
        },
      };
      const drawInfo = { calls: 14, triangles: 200 };
      const timer = timeSamples({ develop, drawInfo, finishGpu: () => { log.push(['gpu']); clock += 4; }, now: () => clock });
      return { timer, log, drawInfo };
    }

    test('표본을 뜬 프레임은 GPU가 끝날 때까지 재고, 앞서 밀린 GPU 일은 빼고 잰다', () => {
      const { timer, log } = timed({ phase: 'developing', samples: 1 });
      timer.frame('options');
      assert.deepEqual(log, [['gpu'], ['frame', 'options'], ['gpu']]);
      assert.deepEqual(timer.sampleTimes, [7]);
    });

    test('표본을 뜨지 않은 프레임은 재지 않고, 움직이거나 완성된 프레임은 GPU를 기다리지도 않는다', () => {
      for (const phase of ['moving', 'settled']) {
        const { timer, log } = timed({ phase, samples: 0 });
        timer.frame();
        assert.deepEqual(timer.sampleTimes, []);
        assert.deepEqual(log.map(([what]) => what), ['frame']);
      }
    });

    test('완성되면 그릴 것이 없으므로 draw call과 삼각형은 마지막 표본의 것을 남긴다', () => {
      const { timer, drawInfo } = timed({ phase: 'developing', samples: 1 });
      assert.equal(timer.lastDrawn(), null);
      timer.frame();
      Object.assign(drawInfo, { calls: 0, triangles: 0 });
      assert.deepEqual(timer.lastDrawn(), { calls: 14, triangles: 200 });
    });
  });

  test('gpuWaiter는 화면의 픽셀 하나를 읽어 GPU가 끝나기를 기다린다', () => {
    const reads = [];
    const gl = { RGBA: 'rgba', UNSIGNED_BYTE: 'u8', readPixels: (...args) => reads.push(args) };
    const wait = gpuWaiter(gl);
    wait();
    wait();
    assert.equal(reads.length, 2);
    assert.deepEqual(reads[0].slice(0, 6), [0, 0, 1, 1, 'rgba', 'u8']);
    assert.equal(reads[0][6].length, 4);
    assert.equal(reads[0][6], reads[1][6]);
  });
});
