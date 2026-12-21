import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { THEME } from '../src/theme.js';
import { scalarFunctions } from './fixtures/glsl.mjs';
import { GROWTH_FUNCTIONS } from '../src/layers/surface-glsl.js';

const { createBuildingSurface, SURFACE_ANCHORS } = await import('../src/layers/building-surface.js');
const { ShaderLib } = await import('three');

const three = JSON.parse(readFileSync(new URL('./fixtures/three-shaders.json', import.meta.url), 'utf8'));
const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');

function compiled(material, shaderId) {
  const parameters = { uniforms: {}, ...ShaderLib[shaderId] };
  material.onBeforeCompile(parameters);
  return parameters;
}

const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);

function insertedLines(original, patched) {
  const left = lines(original);
  const inserted = lines(patched).filter((line) => {
    if (line !== left[0]) return true;
    left.shift();
    return false;
  });
  assert.deepEqual(left, [], '원본 줄이 빠졌거나 순서가 바뀌었다');
  return inserted;
}

const normalMaterial = () => ({ flatShading: true });
const surfaceMaterials = () => {
  const surface = createBuildingSurface();
  const normal = normalMaterial();
  surface.shapeNormals(normal);
  return { surface, materials: [['lambert', surface.paper], ['depth', surface.depth], ['normal', normal]] };
};

describe('three 셰이더 앵커', () => {
  test('발췌한 셰이더의 판과 화면이 쓰는 three의 판이 같다 (판을 올리면 발췌를 다시 뜬다)', () => {
    const used = [...page.matchAll(/npm\/three@([\d.]+)\//g)].map((m) => m[1]);
    assert.ok(used.length > 0);
    assert.deepEqual([...new Set(used)], [three.version]);
  });

  test('코드를 끼우는 자리가 셰이더마다 정확히 한 번 있다', () => {
    for (const [shaderId, stages] of Object.entries(SURFACE_ANCHORS)) {
      for (const [stage, anchors] of Object.entries(stages)) {
        for (const anchor of anchors) assert.equal(three.ShaderLib[shaderId][stage].split(anchor).length, 2, `${shaderId} ${stage} ${anchor}`);
      }
    }
  });

  test('자리가 없으면 만들 때 원인 한 줄로 멈춘다', () => {
    const broken = structuredClone(three.ShaderLib);
    broken.depth.vertexShader = broken.depth.vertexShader.replace('#include <begin_vertex>', '');
    assert.throws(() => createBuildingSurface({ shaders: broken }), (error) => {
      assert.match(error.message, /^건물 셰이더를 고칠 자리가 three에 없습니다: depth vertexShader #include <begin_vertex>$/);
      return true;
    });
  });
});

describe('createBuildingSurface: 벽 명암', () => {
  test('종이 재질은 정점 색 없이 surfaceCode의 옥상 비트로 벽 아래를 어둡게 한다', () => {
    const { paper } = createBuildingSurface();
    const { vertexShader, fragmentShader, uniforms } = compiled(paper, 'lambert');
    assert.equal(paper.vertexColors, undefined);
    assert.equal(paper.flatShading, true);
    assert.match(vertexShader, /attribute vec3 surfaceCode;/);
    assert.match(vertexShader, /vHeightFraction = surfaceIsTop;/);
    assert.match(fragmentShader, /diffuseColor\.rgb \*= mix\( uWallBase, 1\.0, vHeightFraction \);/);
    assert.equal(uniforms.uWallBase.value, THEME.materials.buildingSurface.wallBase);
  });

  test('벽 아래 명암은 V4까지 정점 색에 있던 196/255 그대로다', () => {
    assert.equal(THEME.materials.buildingSurface.wallBase, 196 / 255);
  });
});

describe('createBuildingSurface: 색·깊이·법선 패스의 정합', () => {
  test('세 재질이 같은 정점 변형과 같은 uniform 객체를 쓴다', () => {
    const { materials } = surfaceMaterials();
    const patched = materials.map(([id, material]) => compiled(material, id));
    const shaping = patched.map(({ vertexShader }) => vertexShader.slice(vertexShader.indexOf('float surfaceIsTop'), vertexShader.indexOf('transformed *=')));
    assert.ok(shaping[0].includes('roofHeight('));
    assert.equal(new Set(shaping).size, 1);
    for (const name of ['uGrowth', 'uUnknownHeight']) assert.equal(new Set(patched.map((p) => p.uniforms[name])).size, 1, name);
  });

  test('three 원본 셰이더의 줄은 하나도 빠지지 않는다 (빛 계산과 현상의 되비침 보정이 그대로 맞는다)', () => {
    const { materials } = surfaceMaterials();
    for (const [id, material] of materials) {
      const patched = compiled(material, id);
      assert.ok(insertedLines(ShaderLib[id].vertexShader, patched.vertexShader).length > 0, id);
      const fragment = insertedLines(ShaderLib[id].fragmentShader, patched.fragmentShader);
      assert.equal(fragment.length > 0, id === 'lambert', id);
      assert.ok(fragment.every((line) => !/reflectedLight|irradiance|outgoingLight/.test(line)), id);
    }
  });

  test('프로그램 캐시 열쇠가 재질마다 달라, 고치지 않은 같은 종류의 재질과 섞이지 않는다', () => {
    const { materials } = surfaceMaterials();
    const keys = materials.map(([, material]) => material.customProgramCacheKey());
    assert.equal(new Set(keys).size, 3);
    assert.ok(keys.every((key) => typeof key === 'string' && key.length > 0));
  });
});

describe('정점 변형 (GLSL을 그대로 계산)', () => {
  const { standing, roofHeight } = scalarFunctions(GROWTH_FUNCTIONS);
  const uniformsOf = (surface) => compiled(surface.paper, 'lambert').uniforms;
  const roofAt = (surface, height_m, year) => {
    const { uGrowth, uUnknownHeight } = uniformsOf(surface);
    const code = year && year - 1800;
    return roofHeight(height_m, code, standing(code, uGrowth.value.x, uGrowth.value.y), uUnknownHeight.value);
  };

  test('처음에는 모든 건물이 원래 높이다 (단계 3 화면과 같은 모양)', () => {
    const surface = createBuildingSurface();
    for (const year of [0, 1801, 1985, 2026, 2055]) for (const height_m of [0.5, 3, 12.3, 312]) assert.equal(roofAt(surface, height_m, year), height_m, `${year} ${height_m}`);
  });

  test('자라는 해를 주면 그해보다 늦은 건물은 0, 지난 건물은 원래 높이, 그 사이는 비례한다', () => {
    const surface = createBuildingSurface();
    surface.setGrowth({ year: 1986, span_years: 4 });
    assert.equal(roofAt(surface, 30, 1990), 0);
    assert.equal(roofAt(surface, 30, 1986), 0);
    assert.equal(roofAt(surface, 30, 1984), 15);
    assert.equal(roofAt(surface, 30, 1982), 30);
    assert.equal(roofAt(surface, 30, 1801), 30);
  });

  test('자라는 동안 연도를 모르는 건물은 자리만 남긴다 (0.5 m 판)', () => {
    const surface = createBuildingSurface();
    surface.setGrowth({ year: 1986, span_years: 1 });
    assert.equal(roofAt(surface, 30, 0), 0.5);
    assert.equal(roofAt(surface, 0.2, 0), 0.2);
  });

  test('자라기를 거두면 처음과 같다', () => {
    const surface = createBuildingSurface();
    const before = structuredClone({ ...uniformsOf(surface).uGrowth.value });
    surface.setGrowth({ year: 1986, span_years: 1 });
    surface.setGrowth(null);
    assert.deepEqual({ ...uniformsOf(surface).uGrowth.value }, before);
    assert.equal(roofAt(surface, 30, 0), 30);
  });

  test('아직 서지 않은 건물은 모든 정점을 한 점으로 접어 바닥에 자국이 남지 않는다', () => {
    const { vertexShader } = compiled(createBuildingSurface().paper, 'lambert');
    assert.match(vertexShader, /transformed \*= step\( [\d.e-]+, surfaceStands \);/);
    assert.equal(standing(190, 186, 1), 0);
  });

  test('surfaceCode가 없는 메시(코드 0, 0, 0)는 옥상 비트가 없어 자라는 동안에도 변형되지 않는다', () => {
    const { vertexShader } = compiled(createBuildingSurface().paper, 'lambert');
    assert.match(vertexShader, /transformed\.y = mix\( transformed\.y, roofHeight\([^;]+\), surfaceIsTop \);/);
    assert.equal(standing(0, 10, 1), 1);
  });
});
