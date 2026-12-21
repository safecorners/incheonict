import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { techniquesFromBuild, variantLink, JSON_VARIANT } from '../src/techniques/codec.js';
import { VARIANTS } from '../scripts/build.mjs';
import { TECHNIQUES } from '../src/techniques/registry.js';
import { parseFlags } from '../src/techniques/flags.js';

describe('codec 기법 (빌드 변형)', () => {
  test('등록 표의 codec은 빌드 기법이고 변형 이름은 codec-json이다', () => {
    const codec = TECHNIQUES.find((t) => t.id === 'codec');
    assert.deepEqual([codec.apply, codec.variant, codec.default], ['build', 'codec-json', true]);
    assert.ok(VARIANTS.includes(JSON_VARIANT));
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

  test('다른 변형은 JSON 변형 링크를 만들지 않는다 (variants/variants/…를 가리키지 않게)', () => {
    for (const protocol of ['file:', 'http:', 'https:']) {
      assert.equal(variantLink({ output: 'incheon-map.html', variant: 'other' }, protocol), null);
    }
  });

  test('빌드 정보가 없으면 링크를 만들지 않는다', () => {
    assert.equal(variantLink(null, 'https:'), null);
  });
});
