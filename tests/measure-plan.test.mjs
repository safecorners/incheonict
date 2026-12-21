import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { planRuns, runUrl, expectedLines, screenshotPath, PLAN_RUN_DEFAULTS, measureBuildProblems } from '../scripts/lib/measure-plan.mjs';
import { parseMeasureArgs } from '../scripts/measure.mjs';
import { parseBuildArgs, buildMeta } from '../scripts/build.mjs';

const plan = (over = {}) => ({
  region: 'incheon',
  builds: { main: [], 'codec-json': ['--variant', 'codec-json'] },
  defaults: { repeat: 3 },
  runs: [{ name: 'load-file' }],
  ...over,
});

describe('planRuns (측정 목록 → 실행 목록)', () => {
  test('실행마다 기본값을 채운다 (목록의 defaults가 스크립트 기본값보다 앞선다)', () => {
    const { runs } = planRuns(plan());
    assert.deepEqual(runs[0], { ...PLAN_RUN_DEFAULTS, name: 'load-file', repeat: 3 });
    assert.equal(runs[0].build, 'main');
    assert.equal(runs[0].load, 'file');
  });

  test('빌드 목록은 이름과 build.mjs 인자다', () => {
    assert.deepEqual(planRuns(plan()).builds, [{ name: 'main', args: [] }, { name: 'codec-json', args: ['--variant', 'codec-json'] }]);
  });

  test('naive 실행은 목록 순서와 상관없이 맨 뒤로 보낸다 (나머지는 순서 그대로)', () => {
    const runs = [{ name: 'a' }, { name: 'n', flags: 'naive' }, { name: 'b', flags: 'mesh=naive' }, { name: 'c', flags: 'merge' }];
    assert.deepEqual(planRuns(plan({ runs })).runs.map((r) => r.name), ['a', 'c', 'n', 'b']);
  });

  test('실행 이름이 없거나 겹치면 실패한다', () => {
    assert.throws(() => planRuns(plan({ runs: [{}] })), /이름/);
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a' }, { name: 'a' }] })), /겹칩니다: a/);
  });

  test('목록에 없는 빌드를 쓰면 실패한다', () => {
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', build: 'chunk-500' }] })), /a: 빌드 chunk-500/);
  });

  test('모르는 키는 실패한다 (오타로 조건이 빠지지 않게)', () => {
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', vsnyc: 'off' }] })), /a: 모르는 키 vsnyc/);
  });

  test('앱이 모르는 플래그나 빌드 기법(codec)을 플래그로 주면 실패한다', () => {
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', flags: 'mesh=chunky' }] })), /a: 앱이 모르는 플래그 mesh=chunky/);
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', flags: 'codec=off' }] })), /a: 앱이 모르는 플래그 codec=off/);
  });

  test('스로틀은 네트워크 실행에만 건다', () => {
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', throttle: 'fast4g' }] })), /a: .*network/);
    assert.equal(planRuns(plan({ runs: [{ name: 'a', load: 'network', throttle: 'fast4g' }] })).runs[0].throttle, 'fast4g');
  });

  test('vsync·view·repeat·load 값을 검사한다', () => {
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', vsync: 'maybe' }] })), /a: vsync/);
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', view: 'far' }] })), /a: view/);
    assert.equal(planRuns(plan({ runs: [{ name: 'a', view: 'iso', flags: 'scene=guwol' }] })).runs[0].view, 'iso');
    assert.equal(planRuns(plan({ runs: [{ name: 'a', view: 'still' }] })).runs[0].view, 'still');
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', repeat: 0 }] })), /a: repeat/);
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', load: 'cdn' }] })), /a: load/);
  });
});

describe('planRuns: 시간 제한·스크린샷 값 검사', () => {
  test('timeout_s는 양수여야 한다 (NaN이면 측정이 끝나지 않는다)', () => {
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', timeout_s: '300s' }] })), /a: timeout_s/);
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', timeout_s: 0 }] })), /a: timeout_s/);
    assert.equal(planRuns(plan({ runs: [{ name: 'a', timeout_s: 300 }] })).runs[0].timeout_s, 300);
  });

  test('screens는 true/false이고, 스크린샷 실행은 한 번만 돈다 (회차마다 덮어쓰지 않게)', () => {
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', screens: 'yes', repeat: 1 }] })), /a: screens/);
    assert.throws(() => planRuns(plan({ runs: [{ name: 'a', screens: true }] })), /a: 스크린샷 실행은 repeat 1/);
    assert.equal(planRuns(plan({ runs: [{ name: 'a', screens: true, repeat: 1 }] })).runs[0].screens, true);
  });
});

describe('runUrl (실행할 주소)', () => {
  test('file 실행은 측정 빌드 파일, network 실행은 같은 파일을 로컬 서버로', () => {
    assert.equal(runUrl({ build: 'main', load: 'file' }, { measureDir: '/d/dist/measure', origin: null }), 'file:///d/dist/measure/main.html');
    assert.equal(runUrl({ build: 'codec-json', load: 'network' }, { measureDir: '/d/dist/measure', origin: 'http://localhost:9000' }), 'http://localhost:9000/codec-json.html');
  });

  test('network 실행인데 서버가 없으면 실패한다', () => {
    assert.throws(() => runUrl({ build: 'main', load: 'network' }, { measureDir: '/d', origin: null }), /서버/);
  });
});

describe('Pages 실행 (load: pages, 배포된 주소를 잰다)', () => {
  const PAGES = 'https://safecorners.github.io/incheonict/';
  const pagesPlan = (over = {}) => ({ region: 'incheon', pages: PAGES, builds: {}, runs: [{ name: 'load-pages-4g', load: 'pages', throttle: 'fast4g' }], ...over });

  test('목록의 pages 주소로 재고, 로컬 측정 빌드가 없어도 된다', () => {
    const { runs, pages } = planRuns(pagesPlan());
    assert.equal(pages, PAGES);
    assert.deepEqual([runs[0].load, runs[0].throttle], ['pages', 'fast4g']);
    assert.equal(runUrl(runs[0], { measureDir: '/d', origin: null, pages }), PAGES);
  });

  test('스크린샷 실행도 된다', () => {
    const { runs } = planRuns(pagesPlan({ runs: [{ name: 'screens-pages-4g', load: 'pages', throttle: 'fast4g', screens: true }] }));
    assert.equal(runs[0].screens, true);
  });

  test('목록에 pages 주소가 없거나 http(s)가 아니면 실패한다', () => {
    assert.throws(() => planRuns(pagesPlan({ pages: undefined })), /pages/);
    assert.throws(() => planRuns(pagesPlan({ pages: 'file:///d/index.html' })), /pages/);
  });

  test('pages 실행인데 주소를 넘기지 않으면 실패한다', () => {
    assert.throws(() => runUrl({ build: 'main', load: 'pages' }, { measureDir: '/d', origin: null }), /pages/);
  });
});

describe('expectedLines (results.jsonl에 늘어날 줄 수)', () => {
  test('실행마다 반복 수, 반복이 2 이상이면 중앙값 줄 하나 더', () => {
    assert.equal(expectedLines([{ repeat: 3 }, { repeat: 1 }, { repeat: 2 }]), 3 + 1 + 1 + 2 + 1);
  });
});

describe('screenshotPath (단계 스크린샷 파일)', () => {
  test('지역-실행-단계.jpg', () => {
    assert.equal(screenshotPath('/d/screens', 'incheon', 'screens-4g', 'stage-3'), '/d/screens/incheon-screens-4g-stage-3.jpg');
  });
});

describe('parseMeasureArgs --plan', () => {
  test('--plan, --dry-run, --only, --skip-builds, --allow-dirty를 받는다', () => {
    const o = parseMeasureArgs(['--plan', 'docs/perf/runs-phase3.json', '--dry-run', '--only', 'a, b', '--skip-builds', '--allow-dirty']);
    assert.deepEqual([o.plan, o.dryRun, o.only, o.skipBuilds, o.allowDirty], ['docs/perf/runs-phase3.json', true, ['a', 'b'], true, true]);
  });

  test('--timeout은 양수 초여야 한다', () => {
    assert.throws(() => parseMeasureArgs(['--timeout', '5m']), /--timeout/);
    assert.equal(parseMeasureArgs(['--timeout', '300']).timeout_s, 300);
  });

  test('목록 없이 쓰면 기본값은 끔', () => {
    const o = parseMeasureArgs([]);
    assert.deepEqual([o.plan, o.dryRun, o.only, o.skipBuilds, o.allowDirty], [null, false, null, false, false]);
  });
});

describe('parseBuildArgs --out', () => {
  test('--out으로 결과 파일 경로를 바꾼다 (측정 빌드)', () => {
    assert.equal(parseBuildArgs(['--out', 'dist/measure/main.html']).out, 'dist/measure/main.html');
  });
});

import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBuildInfo } from '../scripts/lib/build-info.mjs';

describe('readBuildInfo (큰 빌드 파일의 앞부분만 읽어 빌드 정보)', () => {
  test('<meta name="build">를 앞부분에서 읽는다 (뒤의 데이터는 읽지 않는다)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'build-info-'));
    const file = join(dir, 'main.html');
    const meta = JSON.stringify({ commit: 'abc', dirty: false, region: 'incheon', variant: null }).replace(/"/g, '&quot;');
    await writeFile(file, `<!DOCTYPE html><head><meta name="build" content="${meta}"></head>${'x'.repeat(200_000)}`);
    assert.deepEqual(await readBuildInfo(file), { commit: 'abc', dirty: false, region: 'incheon', variant: null });
  });
});

describe('buildMeta (빌드 정보)', () => {
  const commit = { commit: 'abc', dirty: false };
  const region = { id: 'incheon', output: 'incheon-map.html' };

  test('지역, 결과물, 변형, 건물 조각 크기를 남긴다', () => {
    assert.deepEqual(buildMeta(commit, region, {}), { commit: 'abc', dirty: false, region: 'incheon', output: 'incheon-map.html', variant: null, chunk_m: 1000 });
    assert.deepEqual(buildMeta(commit, region, { variant: 'codec-json', chunk_m: 500 }).chunk_m, 500);
  });
});

describe('measureBuildProblems (측정 빌드가 목록과 맞는가)', () => {
  const info = (over = {}) => ({ commit: 'abc', dirty: false, region: 'incheon', variant: null, chunk_m: 1000, ...over });

  test('지역·변형·조각 크기가 목록대로면 문제없다', () => {
    assert.deepEqual(measureBuildProblems({ name: 'main', args: [] }, info(), 'incheon'), []);
    assert.deepEqual(measureBuildProblems({ name: 'c', args: ['--variant', 'codec-json'] }, info({ variant: 'codec-json' }), 'incheon'), []);
    assert.deepEqual(measureBuildProblems({ name: 'k', args: ['--chunk', '500'] }, info({ chunk_m: 500 }), 'incheon'), []);
  });

  test('다른 지역으로 만든 빌드를 알아챈다 (--skip-builds로 남은 빌드)', () => {
    assert.match(measureBuildProblems({ name: 'main', args: [] }, info({ region: 'other' }), 'incheon').join(), /main: 지역 other/);
  });

  test('변형·조각 크기가 인자와 다르면 알아챈다', () => {
    assert.match(measureBuildProblems({ name: 'codec-json', args: ['--variant', 'codec-json'] }, info(), 'incheon').join(), /codec-json: 변형 null/);
    assert.match(measureBuildProblems({ name: 'chunk-500', args: ['--chunk', '500'] }, info(), 'incheon').join(), /chunk-500: 조각 1000 m/);
  });

  test('조각 크기를 남기지 않은 옛 빌드는 확인할 수 없어 다시 빌드하게 한다', () => {
    assert.match(measureBuildProblems({ name: 'main', args: [] }, info({ chunk_m: undefined }), 'incheon').join(), /main: 조각 undefined m/);
  });
});
