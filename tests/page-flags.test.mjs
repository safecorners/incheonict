import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { PAGE_FLAGS, TECHNIQUES } from '../src/techniques/registry.js';
import { defaultState, parseFlags, reloadHref } from '../src/techniques/flags.js';

const HERE = 'https://example.test/map.html';
const appSource = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

describe('PAGE_FLAGS (주소로 고르는 것 전부: 기법 + 보기 + 장면 + 자라는 도시)', () => {
  test('기법에 보기, 장면, 자라는 도시를 더한 것이고, 기법 패널에 나오는 목록은 그대로다', () => {
    assert.deepEqual(PAGE_FLAGS.slice(0, TECHNIQUES.length), TECHNIQUES);
    assert.deepEqual(PAGE_FLAGS.slice(TECHNIQUES.length).map((f) => f.id), ['view', 'scene', 'grow']);
    assert.ok(!TECHNIQUES.some((t) => ['view', 'scene', 'grow'].includes(t.id)));
  });

  test('기본 빌드에서 ?view=iso를 알아듣고, 없으면 원근이다', () => {
    assert.deepEqual(parseFlags('?view=iso', PAGE_FLAGS).unknown, []);
    assert.equal(parseFlags('?view=iso', PAGE_FLAGS).state.view, 'iso');
    assert.equal(parseFlags('', PAGE_FLAGS).state.view, 'perspective');
  });

  test('기법 때문에 다시 열어도 지금 보기가 주소에 남는다', () => {
    const state = { ...defaultState(PAGE_FLAGS), view: 'iso', worker: false };
    assert.equal(reloadHref(HERE, state, PAGE_FLAGS), `${HERE}?worker=off&view=iso`);
  });

  test('id도 값 이름(?chunk 같은 줄임)도 서로 겹치지 않는다', () => {
    const names = PAGE_FLAGS.flatMap((f) => [f.id, ...(f.choices && f.shorthand !== false ? f.choices.map((c) => c.value) : [])]);
    assert.equal(new Set(names).size, names.length);
  });
});

describe('app.js 연결 (현상)', () => {
  test('쉬는 동안에는 카메라 컨트롤을 돌리지 않고, 입력이 카메라를 건드리면 깨운다', () => {
    assert.match(appSource, /const cameraTouched = \(\) => views\.controls\.autoRotate \|\| !samePose\(lastPose, poseNow\(\)\);[\s\S]*if \(finish\?\.develop\.frozen && cameraTouched\(\)\) redevelop\(\);/);
    assert.match(appSource, /if \(!resting\) views\.update\(/);
  });

  test('기법·창 크기·레이어·주제·보기·장면·회전이 바뀌면 현상을 처음부터 다시 한다', () => {
    const body = (name) => appSource.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))?.[0] ?? '';
    for (const name of ['resize', 'applyPixelRatio', 'setLayerMode', 'goToScene', 'turnView']) assert.match(body(name), /redevelop\(\)/, name);
    for (const handler of [/onChange\(id, value\) \{[\s\S]*?redevelop\(\)/, /onToggle: \(layer, on\) => \{\s*redevelop\(\)/, /onModeChange\(mode, active\) \{\s*redevelop\(\)/]) assert.match(appSource, handler);
  });
});

describe('app.js 연결 (기본 빌드가 아이소메트릭을 켠다)', () => {
  test('주소를 읽고 다시 쓸 때 측정 여부에 맞춘 같은 플래그 목록을 쓴다', () => {
    assert.match(appSource, /const pageFlags = pageFlagsFor\(perfRun\);/);
    assert.match(appSource, /parseFlags\(window\.location\.search, pageFlags,/);
    assert.match(appSource, /reloadHref\(window\.location\.href, \{[^}]*\}, pageFlags\)/);
  });

  test('아이소메트릭 카메라를 만들 재료를 주고, 움직임을 줄이라는 설정이면 회전을 바로 끝낸다', () => {
    assert.doesNotMatch(appSource, /iso: null/);
    assert.match(appSource, /turnDuration_ms: reducedMotion \? 0 : ISO_TURN_MS/);
  });
});

describe('app.js 연결 (연필선)', () => {
  test('?stream=off여도 조각 형상이면 연필선에 쓸 와이어 인덱스를 준비한다 (워커와 메인 모두)', () => {
    assert.match(appSource, /const needsWire = techniques\.stream \|\| techniques\.mesh === 'chunk';/);
    assert.match(appSource, /wire: needsWire,/);
    assert.match(appSource, /prepareChunkText\(text, triangulate, \{ wire: needsWire \}\)/);
  });

  test('단계 5에서 미리 컴파일하기 전에 연필선을 붙여, 첫 화면에서 새로 컴파일하지 않는다', () => {
    assert.match(appSource, /buildingLayer\.updateLod\(views\.lodEye\(\)\);\s*await compileFor\(/);
  });
});

describe('app.js 연결 (같은 해 형제)', () => {
  test('카드의 단추가 띄울 해를 바꾸고 현상을 처음부터 다시 한다', () => {
    assert.match(appSource, /onToggle\(year\) \{\s*buildingLayer\.setFocusYear\(year\);\s*redevelop\(\);/);
  });
});
