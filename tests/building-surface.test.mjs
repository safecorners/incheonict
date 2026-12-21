import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { THEME } from '../src/theme.js';

const { createBuildingSurface } = await import('../src/layers/building-surface.js');

const LAMBERT = {
  vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n#include <project_vertex>\n}',
  fragmentShader: '#include <common>\nvoid main() {\n#include <color_fragment>\n}',
};
const compiled = (material, shader = LAMBERT) => {
  const parameters = { uniforms: {}, ...shader };
  material.onBeforeCompile(parameters);
  return parameters;
};

describe('createBuildingSurface: 벽 명암', () => {
  test('종이 재질은 정점 색 없이 surfaceCode의 옥상 비트로 벽 아래를 어둡게 한다', () => {
    const { paper } = createBuildingSurface();
    const { vertexShader, fragmentShader, uniforms } = compiled(paper);
    assert.equal(paper.vertexColors, undefined);
    assert.equal(paper.flatShading, true);
    assert.match(vertexShader, /attribute vec3 surfaceCode;/);
    assert.match(vertexShader, /vHeightFraction = mod\( surfaceCode\.r, 2\.0 \);/);
    assert.match(fragmentShader, /diffuseColor\.rgb \*= mix\( uWallBase, 1\.0, vHeightFraction \);/);
    assert.equal(uniforms.uWallBase.value, THEME.materials.buildingSurface.wallBase);
  });

  test('벽 아래 명암은 V4까지 정점 색에 있던 196/255 그대로다', () => {
    assert.equal(THEME.materials.buildingSurface.wallBase, 196 / 255);
  });
});
