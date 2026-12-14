import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { deploy, pagesFiles, deployMessage, parseDeployArgs, regionOutputs } from '../scripts/deploy.mjs';
import { VARIANTS, PUBLISHED_VARIANTS } from '../scripts/build.mjs';

const BUILD = { commit: '51ffefa0123456789abcdef0123456789abcdef0', dirty: false, region: 'incheon' };
const PAGE = `<!DOCTYPE html><html><head><meta name="build" content="${JSON.stringify(BUILD).replace(/"/g, '&quot;')}"></head><body></body></html>`;

const pageOf = (build) => PAGE.replace(/content="[^"]*"/, `content="${JSON.stringify(build).replace(/"/g, '&quot;')}"`);

function fakeSteps({ problems = [], html = PAGE, variants = [], published = [], pushed = [], remoteHas = true } = {}) {
  return {
    build: async () => {},
    readOutputs: async () => [{ from: '/dist/incheon-map.html', html, variant: null }, ...variants],
    verify: () => problems,
    sourceOnRemote: () => remoteHas,
    publish: async (files, message) => published.push({ files, message }),
    push: async () => pushed.push(true),
  };
}

describe('deploy', () => {
  test('verify가 실패하면 아무것도 올리지 않고 멈춘다', async () => {
    const published = [];
    const pushed = [];
    const steps = fakeSteps({ problems: ['인증키 문자열 발견: VWORLD_API_KEY'], published, pushed });
    await assert.rejects(deploy({ region: 'incheon', push: true, steps }), /검증 실패.*인증키/s);
    assert.deepEqual(published, []);
    assert.deepEqual(pushed, []);
  });

  test('커밋하지 않은 변경으로 만든 빌드(dirty)는 올리지 않는다 (소스 커밋을 찾아갈 수 없음)', async () => {
    const published = [];
    const dirty = PAGE.replace('false', 'true');
    await assert.rejects(deploy({ region: 'incheon', push: false, steps: fakeSteps({ html: dirty, published }) }), /커밋하지 않은 변경/);
    assert.deepEqual(published, []);
  });

  test('빌드 정보가 없는 HTML은 올리지 않는다', async () => {
    const steps = fakeSteps({ html: '<html></html>' });
    await assert.rejects(deploy({ region: 'incheon', push: false, steps }), /meta name="build"/);
  });

  test('소스 커밋이 원격에 없으면 push하지 않는다', async () => {
    const pushed = [];
    const steps = fakeSteps({ pushed, remoteHas: false });
    await assert.rejects(deploy({ region: 'incheon', push: true, steps }), /원격에 없습니다/);
    assert.deepEqual(pushed, []);
  });

  test('--push 없이는 gh-pages에 커밋만 하고 올리지 않는다', async () => {
    const published = [];
    const pushed = [];
    await deploy({ region: 'incheon', push: false, steps: fakeSteps({ published, pushed }) });
    assert.equal(published.length, 1);
    assert.deepEqual(published[0].files.map((f) => f.to), ['index.html']);
    assert.match(published[0].message, /51ffefa0123456789abcdef0123456789abcdef0/);
    assert.deepEqual(pushed, []);
  });

  test('변형이 다른 커밋으로 만든 빌드면 올리지 않는다 (지난 빌드가 남은 경우)', async () => {
    const published = [];
    const stale = { from: '/dist/variants/incheon-map-codec-json.html', variant: 'codec-json', html: pageOf({ ...BUILD, commit: '0ldc0mm1t', variant: 'codec-json' }) };
    await assert.rejects(deploy({ region: 'incheon', push: false, steps: fakeSteps({ variants: [stale], published }) }), /incheon-map-codec-json\.html.*0ldc0mm/s);
    assert.deepEqual(published, []);
  });

  test('같은 커밋의 변형은 variants/로 함께 올린다', async () => {
    const published = [];
    const variant = { from: '/dist/variants/incheon-map-codec-json.html', variant: 'codec-json', html: pageOf({ ...BUILD, variant: 'codec-json' }) };
    await deploy({ region: 'incheon', push: false, steps: fakeSteps({ variants: [variant], published }) });
    assert.deepEqual(published[0].files.map((f) => f.to), ['index.html', 'variants/incheon-map-codec-json.html']);
  });

  test('변형 파일이 변형 없이 만들어졌으면 올리지 않는다 (JSON 변형 링크가 코덱 빌드를 열지 않게)', async () => {
    const published = [];
    const wrong = { from: '/dist/variants/incheon-map-codec-json.html', variant: 'codec-json', html: pageOf({ ...BUILD, variant: null }) };
    await assert.rejects(deploy({ region: 'incheon', push: false, steps: fakeSteps({ variants: [wrong], published }) }), /incheon-map-codec-json\.html.*변형 null.*codec-json/s);
    assert.deepEqual(published, []);
  });

  test('본 빌드가 변형으로 만들어졌으면 올리지 않는다', async () => {
    const published = [];
    await assert.rejects(deploy({ region: 'incheon', push: false, steps: fakeSteps({ html: pageOf({ ...BUILD, variant: 'codec-json' }), published }) }), /incheon-map\.html.*변형 codec-json/s);
    assert.deepEqual(published, []);
  });

  test('GitHub 파일 한도(100 MiB)를 넘는 파일이 있으면 올리기 전에 멈춘다', async () => {
    const published = [];
    await assert.rejects(deploy({ region: 'incheon', push: false, fileLimitBytes: 100, steps: fakeSteps({ published }) }), /incheon-map\.html.*100 B/s);
    assert.deepEqual(published, []);
  });

  test('--push면 커밋 뒤에 올린다', async () => {
    const pushed = [];
    await deploy({ region: 'incheon', push: true, steps: fakeSteps({ pushed }) });
    assert.deepEqual(pushed, [true]);
  });
});

describe('regionOutputs (올릴 파일: 이 지역의 본 빌드와 변형만)', () => {
  test('본 빌드 다음에 변형마다 dist/variants/<결과물>-<변형>.html, 기대하는 변형 이름과 함께', () => {
    const files = regionOutputs({ output: 'incheon-map.html' });
    assert.match(files[0].from, /dist\/incheon-map\.html$/);
    assert.equal(files[0].variant, null);
    assert.match(files[1].from, /dist\/variants\/incheon-map-codec-json\.html$/);
    assert.equal(files[1].variant, 'codec-json');
    assert.equal(files.length, 2);
  });

  test('실험 변형(roof-color)은 공개 페이지에 올리지 않는다', () => {
    assert.ok(VARIANTS.includes('roof-color'));
    assert.equal(PUBLISHED_VARIANTS.includes('roof-color'), false);
    assert.equal(regionOutputs({ output: 'incheon-map.html' }).some((f) => f.variant === 'roof-color' || /roof-color/.test(f.from)), false);
  });
});

describe('pagesFiles', () => {
  test('지역 결과물은 index.html, 빌드 변형은 variants/로 간다', () => {
    assert.deepEqual(pagesFiles('/d/dist/incheon-map.html', ['/d/dist/variants/codec-json.html']), [
      { from: '/d/dist/incheon-map.html', to: 'index.html' },
      { from: '/d/dist/variants/codec-json.html', to: 'variants/codec-json.html' },
    ]);
  });
});

describe('deployMessage', () => {
  test('배포 커밋에 빌드에 쓴 소스 커밋과 지역을 적는다', () => {
    assert.equal(deployMessage(BUILD), `deploy: incheon 빌드 (소스 ${BUILD.commit})`);
  });
});

import { gitOk } from '../scripts/deploy.mjs';

describe('gitOk', () => {
  test('성공한 git 명령은 true (출력을 버려도)', () => {
    assert.equal(gitOk(['rev-parse', '--verify', '--quiet', 'HEAD']), true);
  });

  test('실패한 git 명령은 false', () => {
    assert.equal(gitOk(['rev-parse', '--verify', '--quiet', 'refs/heads/no-such-branch-xyz']), false);
  });
});

describe('parseDeployArgs (공개 게시는 지역을 꼭 적는다)', () => {
  test('--region이 없으면 기본 지역으로 올리지 않고 실패한다', () => {
    assert.throws(() => parseDeployArgs(['--push']), /--region/);
    assert.throws(() => parseDeployArgs([]), /--region/);
  });

  test('--region과 --push를 받는다', () => {
    assert.deepEqual(parseDeployArgs(['--region', 'incheon', '--push']), { region: 'incheon', push: true });
    assert.deepEqual(parseDeployArgs(['--region=incheon']), { region: 'incheon', push: false });
  });

  test('모르는 옵션은 거부한다', () => {
    assert.throws(() => parseDeployArgs(['--region', 'incheon', '--force']), /알 수 없는 옵션: --force/);
  });
});
