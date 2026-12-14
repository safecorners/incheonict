import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  ROOF_MODES,
  DEFAULT_ROOF_MODE,
  ROOF_ROW_BYTES,
  ROOF_ATTRIBUTES,
  parseRoofMode,
  ROOF_FLAG,
  roofRows,
  spreadRows,
  roofAttributesFrom,
  createRoofColoring,
} from '../src/layers/roof-color.js';
import { nearestPaletteIndex, wallTone } from '../src/color/oklab.js';
import { THEME } from '../src/theme.js';

const hexBytes = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const LOOK = { palette: THEME.roofColor.palette, wallLighten: 0.35, wallChroma: 0.5 };
const TONE = { lighten: LOOK.wallLighten, chroma: LOOK.wallChroma };
const decodedRoof = (colors) => {
  const roof = new Uint8Array(colors.length * 4);
  colors.forEach((c, i) => { if (c) roof.set([...c, 1], 4 * i); });
  return roof;
};
const rowOf = (rows, i) => [...rows.subarray(ROOF_ROW_BYTES * i, ROOF_ROW_BYTES * (i + 1))];

const LAMBERT_LIKE = {
  vertexShader: '#include <common>\n#include <color_pars_vertex>\nvoid main() {\n#include <color_vertex>\n#include <begin_vertex>\n}',
  fragmentShader: '#include <common>\n#include <color_pars_fragment>\nvoid main() {\nvec4 diffuseColor = vec4( diffuse, opacity );\n#include <color_fragment>\n#include <normal_fragment_begin>\n}',
};
const shaderLike = () => ({ uniforms: { diffuse: { value: 1 } }, ...LAMBERT_LIKE });

describe('건물 색 모드', () => {
  test('흰 모형 0, 사진 1, 팔레트 2이고 기본은 사진이다', () => {
    assert.deepEqual(ROOF_MODES, { white: 0, photo: 1, palette: 2 });
    assert.equal(DEFAULT_ROOF_MODE, 'photo');
  });

  test('parseRoofMode는 세 이름을 그대로, 나머지는 사진으로 읽는다 (?roof= 값)', () => {
    for (const name of ['white', 'photo', 'palette']) assert.equal(parseRoofMode(name), name);
    for (const value of [undefined, null, '', 'PHOTO', 'red', '1', 'constructor', 'toString']) assert.equal(parseRoofMode(value), 'photo', String(value));
  });
});

describe('roofRows (건물마다 8바이트: 사진 RGB, 색 있음, 벽 톤 RGB, 팔레트 번호)', () => {
  const photo = [185, 108, 96];
  const blue = [67, 152, 203];
  const rows = roofRows(decodedRoof([photo, null, blue]), 3, LOOK);

  test('한 줄은 8바이트이고 건물 수만큼 있다', () => {
    assert.equal(ROOF_ROW_BYTES, 8);
    assert.ok(rows instanceof Uint8Array);
    assert.equal(rows.length, 3 * 8);
  });

  test('색 있는 건물: 사진 RGB, 255, 사진 색의 벽 톤, 테마 팔레트 최근접 번호', () => {
    const palette = LOOK.palette.map(hexBytes);
    assert.deepEqual(rowOf(rows, 0), [...photo, 255, ...wallTone(photo, TONE), nearestPaletteIndex(photo, palette)]);
    assert.deepEqual(rowOf(rows, 2), [...blue, 255, ...wallTone(blue, TONE), nearestPaletteIndex(blue, palette)]);
  });

  test('색 없는 건물은 0으로 채운다 (셰이더가 흰 모형 색을 쓰는 표시)', () => {
    assert.deepEqual(rowOf(rows, 1), [0, 0, 0, 0, 0, 0, 0, 0]);
  });

  test('roof가 없거나 색 있는 건물이 하나도 없으면 null이다 (속성을 만들지 않는다)', () => {
    assert.equal(roofRows(undefined, 3, LOOK), null);
    assert.equal(roofRows(decodedRoof([null, null]), 2, LOOK), null);
  });

  test('검정 사진 색도 색 있음으로 본다 (표시는 색 있음 바이트로만 정한다)', () => {
    assert.deepEqual(rowOf(roofRows(decodedRoof([[0, 0, 0]]), 1, LOOK), 0).slice(0, 4), [0, 0, 0, 255]);
  });

  test('팔레트 번호는 테마 팔레트를 따른다 (팔레트를 바꾸면 정제를 다시 돌리지 않아도 된다)', () => {
    const two = { ...LOOK, palette: ['#000000', '#ffffff'] };
    const picked = roofRows(decodedRoof([[20, 20, 20], [240, 240, 240]]), 2, two);
    assert.deepEqual([picked[7], picked[15]], [0, 1]);
  });
});

describe('spreadRows (건물 줄을 그 건물의 모든 정점에 펴기)', () => {
  test('건물 i의 줄을 정점 starts[i]..starts[i+1]에 그대로 복사한다', () => {
    const rows = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
    const spread = spreadRows(rows, [0, 2, 5]);
    assert.equal(spread.length, 5 * 8);
    for (const v of [0, 1]) assert.deepEqual(rowOf(spread, v), [1, 2, 3, 4, 5, 6, 7, 8]);
    for (const v of [2, 3, 4]) assert.deepEqual(rowOf(spread, v), [9, 10, 11, 12, 13, 14, 15, 16]);
  });
});

describe('roofAttributesFrom (정점 줄 → three 속성, 버퍼 하나)', () => {
  class InterleavedBuffer {
    constructor(array, stride) { this.array = array; this.stride = stride; }
  }
  class InterleavedBufferAttribute {
    constructor(data, itemSize, offset, normalized) { Object.assign(this, { data, itemSize, offset, normalized }); }
  }

  test('줄 하나(8바이트)를 세 속성이 나눠 읽는다: 사진+표시 4, 벽 톤 3, 팔레트 번호 1', () => {
    assert.deepEqual(ROOF_ATTRIBUTES.map(({ name, itemSize, offset, normalized }) => [name, itemSize, offset, normalized]), [
      ['roofPhoto', 4, 0, true],
      ['wallPhoto', 3, 4, true],
      ['roofPaletteIndex', 1, 7, false],
    ]);
  });

  test('버퍼 하나를 보폭 8로 만들고 세 속성이 그 버퍼를 함께 쓴다', () => {
    const rows = new Uint8Array(3 * 8);
    const attributes = roofAttributesFrom({ InterleavedBuffer, InterleavedBufferAttribute }, rows);
    assert.deepEqual(attributes.map(([name]) => name), ['roofPhoto', 'wallPhoto', 'roofPaletteIndex']);
    const [buffer] = new Set(attributes.map(([, a]) => a.data));
    assert.equal(buffer.array, rows);
    assert.equal(buffer.stride, 8);
    assert.ok(attributes.every(([, a]) => a.data === buffer));
    assert.deepEqual(attributes.map(([, a]) => [a.itemSize, a.offset, a.normalized]), [[4, 0, true], [3, 4, true], [1, 7, false]]);
  });
});

describe('createRoofColoring (모드 uniform과 재질 패치)', () => {
  test('처음 모드는 넘긴 이름, 없으면 사진이다', () => {
    assert.equal(createRoofColoring(LOOK).mode, 'photo');
    assert.equal(createRoofColoring(LOOK).uniforms.roofColorMode.value, 1);
    assert.equal(createRoofColoring(LOOK, 'palette').uniforms.roofColorMode.value, 2);
    assert.equal(createRoofColoring(LOOK, 'nonsense').mode, 'photo');
  });

  test('팔레트 uniform은 지붕 팔레트와 그 벽 톤을 0~1 sRGB로 편 값이다', () => {
    const { uniforms } = createRoofColoring(LOOK);
    const roof = LOOK.palette.flatMap(hexBytes).map((c) => c / 255);
    const wall = LOOK.palette.flatMap((hex) => wallTone(hexBytes(hex), TONE)).map((c) => c / 255);
    assert.ok(uniforms.roofPaletteColors.value instanceof Float32Array);
    assert.deepEqual([...uniforms.roofPaletteColors.value], [...Float32Array.from(roof)]);
    assert.deepEqual([...uniforms.wallPaletteColors.value], [...Float32Array.from(wall)]);
  });

  test('setMode는 같은 uniform 객체의 값만 바꾼다 (버퍼·재질은 그대로)', () => {
    const coloring = createRoofColoring(LOOK);
    const uniform = coloring.uniforms.roofColorMode;
    for (const [name, value] of Object.entries(ROOF_MODES)) {
      coloring.setMode(name);
      assert.equal(coloring.uniforms.roofColorMode, uniform);
      assert.equal(uniform.value, value);
      assert.equal(coloring.mode, name);
    }
  });

  test('모르는 모드 이름은 받지 않는다', () => {
    assert.throws(() => createRoofColoring(LOOK).setMode('red'), /red/);
  });

  test('patch는 재질마다 같은 onBeforeCompile과 같은 프로그램 캐시 키를 준다 (조각이 많아도 프로그램 하나)', () => {
    const coloring = createRoofColoring(LOOK);
    const a = coloring.patch({});
    const b = coloring.patch({});
    assert.equal(typeof a.onBeforeCompile, 'function');
    assert.equal(a.onBeforeCompile, b.onBeforeCompile);
    assert.equal(a.customProgramCacheKey(), b.customProgramCacheKey());
    assert.notEqual(a.customProgramCacheKey(), '');
  });

  test('컴파일 때 셰이더 uniform에 같은 uniform 객체를 넣는다 (모드를 바꾸면 모든 재질에 바로 닿는다)', () => {
    const coloring = createRoofColoring(LOOK);
    const shader = shaderLike();
    coloring.patch({}).onBeforeCompile(shader);
    assert.equal(shader.uniforms.diffuse.value, 1);
    for (const name of ['roofColorMode', 'roofPaletteColors', 'wallPaletteColors']) assert.equal(shader.uniforms[name], coloring.uniforms[name], name);
  });

  test('정점 셰이더: 속성·uniform 선언은 common 뒤, 색 고르기는 color_vertex 뒤에 넣는다', () => {
    const shader = shaderLike();
    createRoofColoring(LOOK).patch({}).onBeforeCompile(shader);
    const v = shader.vertexShader;
    for (const declaration of ['attribute vec4 roofPhoto;', 'attribute vec3 wallPhoto;', 'attribute float roofPaletteIndex;', 'uniform int roofColorMode;', 'uniform vec3 roofPaletteColors[ 8 ];', 'uniform vec3 wallPaletteColors[ 8 ];']) {
      assert.ok(v.indexOf(declaration) > v.indexOf('#include <common>'), declaration);
      assert.ok(v.indexOf(declaration) < v.indexOf('void main'), declaration);
    }
    assert.ok(v.indexOf('vRoofColored =') > v.indexOf('#include <color_vertex>'));
    assert.ok(v.indexOf('vRoofColored =') < v.indexOf('#include <begin_vertex>'));
  });

  test('조각 셰이더: 지붕·벽 색은 color_fragment 앞에서 정한다 (지금의 정점 음영이 그 위에 곱해진다)', () => {
    const shader = shaderLike();
    createRoofColoring(LOOK).patch({}).onBeforeCompile(shader);
    const f = shader.fragmentShader;
    const picked = f.indexOf('diffuseColor.rgb = sRGBTransferEOTF');
    assert.ok(picked > f.indexOf('vec4 diffuseColor'));
    assert.ok(picked < f.indexOf('#include <color_fragment>'));
    assert.ok(f.indexOf('#include <color_fragment>') < f.indexOf('#include <normal_fragment_begin>'));
    assert.match(f, /dFdx\( vViewPosition \)/);
    assert.match(f, /viewMatrix/);
  });

  test('흰 모형 모드와 색 없는 건물은 원래 재질 색을 그대로 둔다 (색 있음 표시가 0이면 고르지 않는다)', () => {
    const shader = shaderLike();
    createRoofColoring(LOOK).patch({}).onBeforeCompile(shader);
    assert.match(shader.vertexShader, /vRoofColored = roofColorMode == 0 \? 0\.0 : roofPhoto\.a;/);
    assert.match(shader.fragmentShader, /if \( vRoofColored > 0\.5 \)/);
  });

  test('넣는 GLSL에는 주석이 없다', () => {
    const shader = shaderLike();
    createRoofColoring(LOOK).patch({}).onBeforeCompile(shader);
    for (const source of [shader.vertexShader, shader.fragmentShader]) assert.doesNotMatch(source, /\/\/|\/\*/);
  });

  test('three 셰이더에 넣을 자리가 없으면 조용히 넘어가지 않고 멈춘다', () => {
    const patched = createRoofColoring(LOOK).patch({});
    assert.throws(() => patched.onBeforeCompile({ ...shaderLike(), fragmentShader: '#include <common>\nvoid main() {}' }), /color_fragment/);
    assert.throws(() => patched.onBeforeCompile({ ...shaderLike(), vertexShader: '#include <common>\nvoid main() {}' }), /color_vertex/);
  });
});

describe('ROOF_FLAG (?roof= 플래그와 «건물 색» 라디오)', () => {
  test('값은 ROOF_MODES 순서 그대로, 기본은 photo, 이름은 «건물 색»', () => {
    assert.deepEqual(ROOF_FLAG.choices.map((c) => c.value), Object.keys(ROOF_MODES));
    assert.equal(ROOF_FLAG.default, DEFAULT_ROOF_MODE);
    assert.deepEqual([ROOF_FLAG.id, ROOF_FLAG.label, ROOF_FLAG.apply, ROOF_FLAG.shorthand], ['roof', '건물 색', 'runtime', false]);
  });

  test('라디오 글은 흰 모형 / 사진 색 / 팔레트', () => {
    assert.deepEqual(ROOF_FLAG.choices.map((c) => c.label), ['흰 모형', '사진 색', '팔레트']);
  });

  test('플래그로 읽은 값은 parseRoofMode가 그대로 받는다', () => {
    for (const { value } of ROOF_FLAG.choices) assert.equal(parseRoofMode(value), value);
  });
});
