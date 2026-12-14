import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { techniquesFromBuild, variantLink, experimentFlags, ROOF_COLOR_VARIANT, JSON_VARIANT } from '../src/techniques/codec.js';
import { ROOF_COLOR_VARIANT as BUILD_ROOF_COLOR_VARIANT, VARIANTS } from '../scripts/build.mjs';
import { ROOF_FLAG } from '../src/layers/roof-color.js';
import { VIEW_FLAG } from '../src/camera-fit.js';
import { TECHNIQUES } from '../src/techniques/registry.js';
import { parseFlags } from '../src/techniques/flags.js';

describe('codec 기법 (빌드 변형)', () => {
  test('등록 표의 codec은 빌드 기법이고 변형 이름은 codec-json이다', () => {
    const codec = TECHNIQUES.find((t) => t.id === 'codec');
    assert.deepEqual([codec.apply, codec.variant, codec.default], ['build', 'codec-json', true]);
  });

  test('상태는 URL이 아니라 빌드 정보에서 온다', () => {
    assert.deepEqual(techniquesFromBuild({ variant: null }), { codec: true });
    assert.deepEqual(techniquesFromBuild({ variant: 'codec-json' }), { codec: false });
    assert.deepEqual(techniquesFromBuild(null), { codec: true });
    assert.equal(parseFlags('?codec=off', TECHNIQUES, techniquesFromBuild({ variant: null })).state.codec, true);
  });

  test('본 빌드는 같은 폴더 아래 variants/의 JSON 변형으로 잇는다', () => {
    assert.deepEqual(variantLink({ output: 'incheon-map.html', variant: null }, 'https:'), { href: 'variants/incheon-map-codec-json.html', text: 'JSON 변형 열기' });
  });

  test('변형은 한 단계 위 본 빌드로 잇는다 (file://은 파일 이름까지, 서버는 폴더 주소)', () => {
    assert.deepEqual(variantLink({ output: 'incheon-map.html', variant: 'codec-json' }, 'file:'), { href: '../incheon-map.html', text: '코덱 빌드 열기' });
    assert.deepEqual(variantLink({ output: 'incheon-map.html', variant: 'codec-json' }, 'https:'), { href: '../', text: '코덱 빌드 열기' });
  });

  test('실험 변형(roof-color)은 JSON 변형 링크를 만들지 않는다 (variants/variants/…를 가리키지 않게)', () => {
    for (const protocol of ['file:', 'http:', 'https:']) {
      assert.equal(variantLink({ output: 'incheon-map.html', variant: 'roof-color' }, protocol), null);
    }
  });

  test('빌드 정보가 없으면 링크를 만들지 않는다', () => {
    assert.equal(variantLink(null, 'https:'), null);
  });
});

describe('실험 변형이 더 받는 URL 플래그', () => {
  test('roof-color 변형만 ?roof=와 ?view=를 받는다', () => {
    assert.deepEqual(experimentFlags({ output: 'incheon-map.html', variant: 'roof-color' }), [ROOF_FLAG, VIEW_FLAG]);
    for (const build of [null, { variant: null }, { variant: 'codec-json' }]) assert.deepEqual(experimentFlags(build), [], JSON.stringify(build));
  });

  test('앱이 아는 변형 이름은 빌드 스크립트의 변형 이름과 같다', () => {
    assert.equal(ROOF_COLOR_VARIANT, BUILD_ROOF_COLOR_VARIANT);
    assert.ok(VARIANTS.includes(JSON_VARIANT) && VARIANTS.includes(ROOF_COLOR_VARIANT));
  });
});
