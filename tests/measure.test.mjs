import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { parseMeasureArgs, THROTTLE, chromeArgs, conditionOf, medianLine, resultLine, perfUrl, runSummary } from '../scripts/measure.mjs';
import { createCdpClient } from '../scripts/lib/cdp.mjs';

describe('parseMeasureArgs --view', () => {
  test('기본은 첫 화면(fit), near와 iso, still을 받고 그 밖은 거부한다', () => {
    assert.equal(parseMeasureArgs([]).view, 'fit');
    assert.equal(parseMeasureArgs(['--view', 'near']).view, 'near');
    assert.equal(parseMeasureArgs(['--view', 'iso']).view, 'iso');
    assert.equal(parseMeasureArgs(['--view', 'still']).view, 'still');
    assert.throws(() => parseMeasureArgs(['--view', 'far']), /--view는 fit \| near \| iso \| still 중 하나/);
  });
});

describe('parseMeasureArgs', () => {
  test('기본값: 1회, 스로틀 없음, vsync 켬, results.jsonl', () => {
    const o = parseMeasureArgs([]);
    assert.equal(o.repeat, 1);
    assert.equal(o.throttle, 'none');
    assert.equal(o.vsync, 'on');
    assert.equal(o.flags, '');
    assert.equal(o.url, null);
    assert.match(o.out, /docs\/perf\/results\.jsonl$/);
  });

  test('주소·스로틀·vsync·반복·플래그를 받는다', () => {
    const o = parseMeasureArgs(['--url', 'http://localhost:8765/', '--throttle', 'fast4g', '--vsync', 'off', '--repeat', '3', '--flags', 'naive,worker']);
    assert.deepEqual(
      { url: o.url, throttle: o.throttle, vsync: o.vsync, repeat: o.repeat, flags: o.flags },
      { url: 'http://localhost:8765/', throttle: 'fast4g', vsync: 'off', repeat: 3, flags: 'naive,worker' },
    );
  });

  test('모르는 값은 거부한다', () => {
    assert.throws(() => parseMeasureArgs(['--throttle', 'slow4g']), /--throttle/);
    assert.throws(() => parseMeasureArgs(['--vsync', 'maybe']), /--vsync/);
    assert.throws(() => parseMeasureArgs(['--repeat', '0']), /--repeat/);
    assert.throws(() => parseMeasureArgs(['--what']), /알 수 없는 옵션/);
  });
});

describe('THROTTLE (Chrome DevTools 프리셋 실제 값)', () => {
  test('Fast 4G = devtools-frontend Fast4GConditions: 9 Mbps×0.9 down, 1.5 Mbps×0.9 up, 60 ms×2.75', () => {
    assert.deepEqual(THROTTLE.fast4g, {
      preset: 'Fast 4G',
      download_Bps: (9 * 1000 * 1000) / 8 * 0.9,
      upload_Bps: (1.5 * 1000 * 1000) / 8 * 0.9,
      latency_ms: 60 * 2.75,
      source: 'ChromeDevTools/devtools-frontend front_end/core/sdk/NetworkManager.ts Fast4GConditions',
    });
    assert.equal(THROTTLE.fast4g.download_Bps, 1_012_500);
    assert.equal(THROTTLE.fast4g.latency_ms, 165);
  });
});

describe('chromeArgs', () => {
  test('임시 프로필, 디버깅 포트, 정밀 힙, 가려진 창도 멈추지 않게', () => {
    const a = chromeArgs({ userDataDir: '/tmp/p', vsync: 'on' });
    for (const f of ['--window-position=0,0', '--user-data-dir=/tmp/p', '--remote-debugging-port=0', '--enable-precise-memory-info', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']) assert.ok(a.includes(f), f);
    assert.ok(!a.includes('--disable-gpu-vsync'));
  });

  test('vsync 해제면 vsync·프레임 제한을 푼다', () => {
    const a = chromeArgs({ userDataDir: '/tmp/p', vsync: 'off' });
    assert.ok(a.includes('--disable-gpu-vsync') && a.includes('--disable-frame-rate-limit'));
  });
});

describe('conditionOf', () => {
  test('file:// 주소는 받는 시간이 없는 조건이다 (스로틀이 걸리지 않음)', () => {
    assert.deepEqual(conditionOf('file:///a/b.html', 'none', 'on'), { load: 'file', throttle: null, vsync: 'on', viewport: [1440, 813], dpr: 2 });
  });

  test('네트워크 주소 + fast4g면 프리셋 실제 값을 함께 남긴다', () => {
    const c = conditionOf('https://safecorners.github.io/incheonict/', 'fast4g', 'off');
    assert.equal(c.load, 'network');
    assert.deepEqual(c.throttle, THROTTLE.fast4g);
    assert.equal(c.vsync, 'off');
  });

  test('file://에 스로틀을 걸면 실패한다 (걸리지 않는 조건을 기록하지 않는다)', () => {
    assert.throws(() => conditionOf('file:///a.html', 'fast4g', 'on'), /file:\/\//);
  });
});

describe('resultLine', () => {
  const perf = {
    rotation: { frames: 600, avg_ms: 16.6, p95_ms: 17, max_ms: 30, slowFrames: 0, avgFps: 60 },
    loading: { stages: { 'stage-0': 10, 'stage-1': 50, ready: 900 }, blocks: {}, lastBlock_ms: 800, stage1BeforeLastBlock: true, longTasks: null, heap_bytes: 100 },
    renderer: { calls: 14, triangles: 2, geometries: 3, textures: 0 },
    gpuBytes: 1234,
    webgl: { renderer: 'ANGLE (Apple, M3 Pro)', vendor: 'Google Inc. (Apple)' },
    display: { screen: [1512, 982], availLeft: 0, idleFrame_ms: 8.33 },
    techniques: { mesh: 'merge' },
  };
  const line = resultLine({
    perf, url: 'file:///x.html', condition: conditionOf('file:///x.html', 'none', 'on'),
    build: { commit: 'abc123', dirty: false, region: 'incheon' }, flags: 'naive, worker=off', run: 1,
    env: { device: 'Apple M3 Pro', os: 'darwin 25.6.0', chrome: 'Chrome/158.0' }, consoleErrors: 0, at: '2026-12-12T22:00:00+09:00',
  });

  test('회전 지표와 로딩 지표가 한 줄에 담긴다', () => {
    assert.equal(line.rotation.p95_ms, 17);
    assert.equal(line.loading.stages['stage-1'], 50);
  });

  test('기기, Chrome 버전, WebGL 렌더러, 조건, 빌드 커밋, 켜진 기법이 들어간다', () => {
    assert.equal(line.env.device, 'Apple M3 Pro');
    assert.equal(line.env.chrome, 'Chrome/158.0');
    assert.equal(line.env.webglRenderer, 'ANGLE (Apple, M3 Pro)');
    assert.equal(line.condition.load, 'file');
    assert.equal(line.build.commit, 'abc123');
  });

  test('건물을 어디서 준비했는지(워커·메인)와 건물 형상 상태를 남기고, 예전 빌드는 null이다', () => {
    const withBuildings = resultLine({ perf: { ...perf, buildings: { mode: 'chunk', built: 397, total: 397, cutoff: null, preparedIn: 'worker' } }, url: 'file:///x.html', condition: null, build: null, flags: '', run: 1, env: {}, consoleErrors: 0, at: '' });
    assert.equal(withBuildings.buildings.preparedIn, 'worker');
    assert.equal(line.buildings, null);
  });

  describe('멈춘 화면 측정(#perf:still)', () => {
    const still = { rounds: 5, sample_ms: { median: 8.25, p95: 11.5 }, developed_ms: 1250, developing_ms: 1084, settledSceneRenders: 0 };
    const stillLine = resultLine({ perf: { ...perf, rotation: null, firstLap: null, still }, url: 'file:///x.html', condition: conditionOf('file:///x.html', 'none', 'on'), build: null, flags: '', run: 1, env: {}, consoleErrors: 0, at: '' });

    test('현상 지표를 남기고, 회전 측정의 줄에서는 null이다', () => {
      assert.deepEqual(stillLine.still, still);
      assert.equal(stillLine.rotation, null);
      assert.equal(line.still, null);
    });

    test('요약 한 줄은 회전 대신 표본당 ms, 완성 시간, 완성 뒤 렌더 횟수를 보여 준다', () => {
      const text = runSummary(stillLine, 1);
      assert.match(text, /표본 중앙값 8\.25 ms, p95 11\.50 ms/);
      assert.match(text, /멈춘 뒤 1250 ms에 완성 \(현상 1084 ms\)/);
      assert.match(text, /완성 뒤 렌더 0회/);
      assert.doesNotMatch(text, /회전/);
    });

    test('회전 측정의 요약은 그대로다', () => {
      assert.match(runSummary(line, 2), /^#2 file vsync on: stage-1 50 ms, 마지막 블록 800 ms, ready 900 ms · 유휴 프레임 8\.33 ms · 회전 평균 16\.60 ms \(60\.0 fps\), p95 17\.00 ms, 최대 30\.0 ms, 50 ms 초과 0 · 콘솔 오류 0$/);
    });

    test('여러 번 재면 현상 지표도 중앙값으로 묶는다', () => {
      const slower = { ...stillLine, still: { ...still, sample_ms: { median: 10.25, p95: 13.5 } } };
      assert.deepEqual(medianLine([stillLine, slower]).still.sample_ms, { median: 9.25, p95: 12.5 });
    });
  });

  test('앱이 실제로 잰 시점(view)을 남기고, 예전 빌드는 null이다', () => {
    const near = resultLine({ perf: { ...perf, view: { view: 'near', distance_m: 2000 } }, url: 'file:///x.html', condition: null, build: null, flags: '', run: 1, env: {}, consoleErrors: 0, at: '' });
    assert.deepEqual(near.view, { view: 'near', distance_m: 2000 });
    assert.equal(line.view, null);
  });

  test('켜진 기법은 앱이 실제로 쓴 상태이고, 넘긴 플래그는 따로 남긴다', () => {
    assert.deepEqual(line.techniques, { mesh: 'merge' });
    assert.deepEqual(line.flags, ['naive', 'worker=off']);
  });

  test('앱이 기법 상태를 남기지 않은 옛 빌드면 techniques는 null', () => {
    const old = resultLine({ perf: { ...perf, techniques: undefined }, url: 'file:///x.html', condition: line.condition, build: null, flags: '', run: 1, env: {}, consoleErrors: 0, at: '' });
    assert.equal(old.techniques, null);
    assert.deepEqual(old.flags, []);
  });

  test('측정 창이 뜬 디스플레이와 유휴 프레임 간격(주사율)을 남긴다', () => {
    assert.deepEqual(line.env.display, { screen: [1512, 982], availLeft: 0, idleFrame_ms: 8.33 });
  });

  test('측정 목록으로 잰 줄은 목록 파일·실행 이름과 스크린샷 시각을 남기고, 아니면 null', () => {
    assert.deepEqual([line.plan, line.screens], [null, null]);
    const planned = resultLine({
      perf, url: 'file:///x.html', condition: conditionOf('file:///x.html', 'none', 'on'), build: null, flags: '', run: 1, env: {}, consoleErrors: 0, at: 'x',
      plan: { file: 'docs/perf/runs-phase3.json', run: 'screens-4g' }, screens: { 'stage-3': { mark_ms: 900, shot_ms: 950 } },
    });
    assert.deepEqual(planned.plan, { file: 'docs/perf/runs-phase3.json', run: 'screens-4g' });
    assert.deepEqual(planned.screens, { 'stage-3': { mark_ms: 900, shot_ms: 950 } });
  });

  test('측정 바퀴 앞의 첫 바퀴(한 번만 하는 업로드·단순화 포함)를 따로 남기고, 옛 빌드는 null', () => {
    assert.equal(line.firstLap, null);
    const withFirstLap = resultLine({ perf: { ...perf, firstLap: { frames: 200, max_ms: 80 } }, url: 'file:///x.html', condition: conditionOf('file:///x.html', 'none', 'on'), build: null, flags: '', run: 1, env: {}, consoleErrors: 0, at: 'x' });
    assert.deepEqual(withFirstLap.firstLap, { frames: 200, max_ms: 80 });
  });

  test('JSON 한 줄로 직렬화된다', () => {
    assert.ok(!JSON.stringify(line).includes('\n'));
  });
});

describe('perfUrl (측정할 주소)', () => {
  test('플래그를 URL 쿼리로 넣고 #perf로 연다', () => {
    assert.equal(perfUrl('file:///d/incheon-map.html', 'naive, worker=off'), 'file:///d/incheon-map.html?naive&worker=off#perf');
  });

  test('플래그가 없으면 쿼리 없이, 원래 해시는 버린다', () => {
    assert.equal(perfUrl('http://localhost:8768/#x', ''), 'http://localhost:8768/#perf');
  });

  test('이미 쿼리가 있으면 이어 붙인다', () => {
    assert.equal(perfUrl('http://localhost:8768/?a', 'naive'), 'http://localhost:8768/?a&naive#perf');
  });

  test('아이소메트릭 회전(--view iso)은 #perf:iso로 연다', () => {
    assert.equal(perfUrl('file:///d/incheon-map.html', 'scene=guwol', 'iso'), 'file:///d/incheon-map.html?scene=guwol#perf:iso');
  });

  test('가까운 시점(--view near)은 #perf:near로 연다', () => {
    assert.equal(perfUrl('file:///d/incheon-map.html', 'merge', 'near'), 'file:///d/incheon-map.html?merge#perf:near');
    assert.equal(perfUrl('file:///d/incheon-map.html', '', 'fit'), 'file:///d/incheon-map.html#perf');
  });
});

describe('medianLine (--repeat N의 중앙값 줄)', () => {
  test('숫자는 회차별 중앙값, 나머지는 첫 회차 값, 집계 표시를 붙인다', () => {
    const runs = [
      { run: 1, rotation: { p95_ms: 18, frames: 600 }, loading: { stages: { ready: 900 } }, env: { chrome: 'C' } },
      { run: 2, rotation: { p95_ms: 16, frames: 610 }, loading: { stages: { ready: 1100 } }, env: { chrome: 'C' } },
      { run: 3, rotation: { p95_ms: 17, frames: 590 }, loading: { stages: { ready: 1000 } }, env: { chrome: 'C' } },
    ];
    const m = medianLine(runs);
    assert.equal(m.rotation.p95_ms, 17);
    assert.equal(m.rotation.frames, 600);
    assert.equal(m.loading.stages.ready, 1000);
    assert.equal(m.env.chrome, 'C');
    assert.deepEqual(m.aggregate, { kind: 'median', runs: 3 });
    assert.equal(m.run, undefined);
  });

  test('짝수 회차면 가운데 두 값의 평균', () => {
    assert.equal(medianLine([{ a: 1 }, { a: 4 }]).a, 2.5);
  });

  test('어느 회차에 값이 없으면(null) 있는 값들로만', () => {
    assert.equal(medianLine([{ a: null }, { a: 3 }, { a: 5 }]).a, 4);
  });
});

describe('createCdpClient', () => {
  function fakeSocket() {
    const sent = [];
    const listeners = {};
    return {
      sent,
      send: (text) => sent.push(JSON.parse(text)),
      addEventListener: (type, fn) => { listeners[type] = fn; },
      receive: (msg) => listeners.message({ data: JSON.stringify(msg) }),
      closeFromPeer: () => listeners.close?.({}),
    };
  }

  test('소켓이 닫히면 응답을 기다리던 요청을 모두 거부한다 (Chrome이 죽음)', async () => {
    const ws = fakeSocket();
    const cdp = createCdpClient(ws);
    const p = cdp.send('Runtime.evaluate', { expression: '1' });
    ws.closeFromPeer();
    await assert.rejects(p, /Runtime\.evaluate.*닫혔/);
    await assert.rejects(cdp.send('Runtime.evaluate'), /닫혔/);
  });

  test('응답이 timeout_ms 안에 오지 않으면 거부한다 (응답 없는 대상)', async () => {
    const ws = fakeSocket();
    const cdp = createCdpClient(ws, { timeout_ms: 20 });
    await assert.rejects(cdp.send('Runtime.evaluate', { expression: '1' }), /Runtime\.evaluate.*20 ms/);
  });

  test('제때 온 응답은 시간 제한 타이머를 남기지 않는다', async () => {
    const ws = fakeSocket();
    const cdp = createCdpClient(ws, { timeout_ms: 10_000 });
    const p = cdp.send('Page.enable');
    ws.receive({ id: ws.sent[0].id, result: {} });
    assert.deepEqual(await p, {});
  });

  test('send는 같은 id의 응답으로 풀리고, 오류 응답은 거부된다', async () => {
    const ws = fakeSocket();
    const cdp = createCdpClient(ws);
    const p1 = cdp.send('Runtime.evaluate', { expression: '1' });
    const p2 = cdp.send('Page.navigate', { url: 'x' });
    ws.receive({ id: ws.sent[1].id, error: { message: 'Cannot navigate' } });
    ws.receive({ id: ws.sent[0].id, result: { result: { value: 1 } } });
    assert.deepEqual(await p1, { result: { value: 1 } });
    await assert.rejects(p2, /Page\.navigate: Cannot navigate/);
  });

  test('이벤트는 메서드 이름으로 받는다', () => {
    const ws = fakeSocket();
    const cdp = createCdpClient(ws);
    const got = [];
    cdp.on('Runtime.exceptionThrown', (p) => got.push(p));
    ws.receive({ method: 'Runtime.exceptionThrown', params: { exceptionDetails: { text: 'x' } } });
    assert.deepEqual(got, [{ exceptionDetails: { text: 'x' } }]);
  });
});
