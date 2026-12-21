import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { THEME } from '../src/theme.js';
import { scalarFunctions } from './fixtures/glsl.mjs';
import { linearToOklab } from '../src/color/oklab.js';
import { hexToLinear, luminance } from '../src/techniques/exposure.js';
import { FOCUS_FUNCTIONS, GROWTH_FUNCTIONS, PENCIL_FUNCTIONS, STRATA_FUNCTIONS, TONE_FUNCTIONS } from '../src/layers/surface-glsl.js';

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
  return { surface, materials: [['lambert', surface.paper], ['depth', surface.depth], ['normal', normal], ['basic', surface.pencil]] };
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
  test('네 재질이 같은 정점 변형과 같은 uniform 객체를 쓴다', () => {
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
      assert.equal(fragment.length > 0, ['lambert', 'basic'].includes(id), id);
      assert.ok(fragment.every((line) => !/reflectedLight|irradiance|outgoingLight/.test(line)), id);
    }
  });

  test('프로그램 캐시 열쇠가 재질마다 달라, 고치지 않은 같은 종류의 재질과 섞이지 않는다', () => {
    const { materials } = surfaceMaterials();
    const keys = materials.map(([, material]) => material.customProgramCacheKey());
    assert.equal(new Set(keys).size, 4);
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

  test('연도 모름 판의 높이는 자라는 도시의 마지막에 함께 올라간다', () => {
    const surface = createBuildingSurface();
    surface.setGrowth({ year: 2030, span_years: 6, unknown_m: 5 });
    assert.equal(roofAt(surface, 30, 0), 5);
    surface.setGrowth({ year: 2030, span_years: 6 });
    assert.equal(roofAt(surface, 30, 0), 0.5);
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

describe('층 선과 윗선 (GLSL을 그대로 계산)', () => {
  const { layerLine, topFold, paperGrain, strataLight } = scalarFunctions(STRATA_FUNCTIONS);
  const perPixel = (wallHeight_px) => 1 / wallHeight_px;
  const heights = (n) => Array.from({ length: n + 1 }, (_, i) => i / n);

  test('층 경계마다 선이 하나씩 있고, 바닥과 옥상 경계에는 없다', () => {
    const w = perPixel(200);
    for (const boundary of [1, 2, 3, 4]) assert.equal(layerLine(boundary / 5, 5, w), 1, `${boundary}층`);
    for (const edge of [0, 0.001, 0.999, 1]) assert.equal(layerLine(edge, 5, w), 0, String(edge));
    for (const middle of [0.1, 0.3, 0.5, 0.7, 0.9]) assert.equal(layerLine(middle, 5, w), 0, String(middle));
  });

  test('층 선의 폭은 CSS 픽셀로 정해져 벽이 커 보여도 굵어지지 않는다', () => {
    const widthOf = (wall_px) => heights(20000).filter((h) => h > 0.4 && h < 0.6 && layerLine(h, 2, perPixel(wall_px)) > 0.5).length / 20000 * wall_px;
    assert.ok(Math.abs(widthOf(100) - widthOf(1000)) < 0.1, `${widthOf(100)} ${widthOf(1000)}`);
    assert.ok(widthOf(1000) > 0.5 && widthOf(1000) < 1.5);
  });

  test('층수를 모르거나 1층이면 층 선이 없다', () => {
    for (const floors of [0, 1]) for (const wall_px of [5, 50, 500]) for (const h of heights(200)) assert.equal(layerLine(h, floors, perPixel(wall_px)), 0);
  });

  test('한 층이 화면에서 3 px보다 낮으면 선 농도가 0이고, 멀어질수록 끊기지 않고 옅어진다 (모아레 차단)', () => {
    const strongest = (floor_px) => Math.max(...heights(4000).map((h) => layerLine(h, 10, perPixel(10 * floor_px))));
    assert.equal(strongest(0.4), 0);
    assert.equal(strongest(3), 0);
    let previous = 0;
    for (let floor_px = 3; floor_px <= 9; floor_px += 0.05) {
      const now = strongest(floor_px);
      assert.ok(now >= previous - 1e-3 && now - previous < 0.05, `${floor_px}px: ${previous} → ${now}`);
      previous = now;
    }
    assert.ok(previous > 0.99);
  });

  test('윗선은 벽 꼭대기에서 0.85 CSS px까지만 있다', () => {
    const wall_px = 120;
    const at = (below_px) => topFold(1 - below_px / wall_px, perPixel(wall_px), 1);
    assert.equal(at(0), 1);
    assert.ok(at(0.5) > 0 && at(0.5) < 1);
    assert.equal(at(0.86), 0);
    assert.equal(at(60), 0);
  });

  test('윗선은 옥상 면에는 없고, 벽이 화면에서 몇 px밖에 안 되면 사라진다', () => {
    assert.equal(topFold(1, 1e-5, 0), 0);
    assert.equal(topFold(1, perPixel(2), 1), 0);
    assert.ok(topFold(1, perPixel(4), 1) > 0 && topFold(1, perPixel(4), 1) < 1);
    assert.equal(topFold(1, perPixel(6), 1), 1);
  });

  test('종이 난수는 0~127을 ±1.5 % 명도로 고르게 편다', () => {
    const { grain } = THEME.materials.buildingSurface;
    assert.equal(grain, 0.015);
    assert.ok(Math.abs(paperGrain(0, grain) - (1 - grain)) < 1e-12);
    assert.ok(Math.abs(paperGrain(127, grain) - (1 + grain)) < 1e-12);
  });

  test('strata를 끄면 곱하는 값이 정확히 1이라 단계 3 화면과 같은 식이다', () => {
    for (const h of heights(50)) for (const noise of [0, 64, 127]) assert.equal(strataLight(h, 12, noise, 0.004, 1, 0.1, 0.1, 0.015, 0), 1);
  });

  test('켜면 층 선은 어둡고 윗선은 밝다', () => {
    const light = (h) => strataLight(h, 5, 63.5, perPixel(200), 1, 0.1, 0.12, 0.015, 1);
    assert.ok(Math.abs(light(0.5) - 1) < 1e-9);
    assert.ok(Math.abs(light(0.4) - 0.9) < 1e-9);
    assert.ok(Math.abs(light(1) - 1.12) < 1e-9);
  });
});

describe('createBuildingSurface: strata', () => {
  test('기본으로 켜져 있고, uniform 하나로 끄고 켠다 (다시 컴파일하지 않는다)', () => {
    const surface = createBuildingSurface();
    const { uniforms } = compiled(surface.paper, 'lambert');
    assert.equal(uniforms.uStrata.value, 1);
    surface.setStrata(false);
    assert.equal(uniforms.uStrata.value, 0);
    surface.setStrata(true);
    assert.equal(uniforms.uStrata.value, 1);
  });

  test('선의 세기는 테마에서 온다', () => {
    const { uniforms } = compiled(createBuildingSurface().paper, 'lambert');
    const { layerLine, topFold, grain } = THEME.materials.buildingSurface;
    assert.deepEqual([uniforms.uLayerLine.value, uniforms.uTopFold.value, uniforms.uGrain.value], [layerLine, topFold, grain]);
  });

  test('선 폭은 max(fwidth(vHeightFraction) * dpr, 1e-5)로 잰다', () => {
    const { fragmentShader } = compiled(createBuildingSurface().paper, 'lambert');
    assert.match(fragmentShader, /float surfaceStep = fwidth\( vHeightFraction \) \* uDpr;/);
    assert.match(fragmentShader, /max\( surfaceStep, 0\.00001 \)/);
  });

  test('자라는 동안 층 간격이 눌리지 않게 보이는 층수를 높이와 함께 줄이고, 자리만 남은 건물은 층 선이 없다', () => {
    const { standingFloors } = scalarFunctions(GROWTH_FUNCTIONS);
    assert.equal(standingFloors(10, 185, 1, 100000), 10);
    assert.equal(standingFloors(10, 185, 0.5, 100000), 5);
    assert.equal(standingFloors(10, 0, 1, 100000), 10);
    assert.equal(standingFloors(10, 0, 1, 0.5), 0);
  });

  test('그리는 버퍼의 픽셀 비율을 따른다 (움직일 때 1.5, 현상과 화면은 원래 비율)', () => {
    const surface = createBuildingSurface();
    const { uniforms } = compiled(surface.paper, 'lambert');
    const renderer = (target) => ({ getRenderTarget: () => target, getPixelRatio: () => 2, getSize: (v) => v.set(800, 600) });
    surface.matchPixelRatio(renderer(null));
    assert.equal(uniforms.uDpr.value, 2);
    surface.matchPixelRatio(renderer({ width: 1200, height: 900 }));
    assert.equal(uniforms.uDpr.value, 1.5);
  });
});

describe('연필선 재질', () => {
  const { pencilFade } = scalarFunctions(PENCIL_FUNCTIONS);

  test('1.5 km에서 0이 되도록 끊기지 않고 옅어진다', () => {
    assert.equal(pencilFade(0, 1500), 1);
    assert.equal(pencilFade(900, 1500), 1);
    assert.ok(pencilFade(1300, 1500) > 0 && pencilFade(1300, 1500) < 1);
    assert.equal(pencilFade(1500, 1500), 0);
    assert.equal(pencilFade(9000, 1500), 0);
  });

  test('색과 농도는 테마에서 오고, 반투명이라 그늘진 벽에서도 벽보다 어둡다', () => {
    const { pencil } = createBuildingSurface();
    assert.equal(pencil.color, THEME.scene.buildings.pencil);
    assert.equal(pencil.opacity, THEME.materials.pencil.opacity);
    assert.deepEqual([pencil.transparent, pencil.depthWrite], [true, false]);
  });

  test('면과 같은 깊이에서 끊기지 않도록 눈 쪽으로 살짝 당긴다 (원근과 직교 모두)', () => {
    const { vertexShader } = compiled(createBuildingSurface().pencil, 'basic');
    assert.match(vertexShader, /isPerspectiveMatrix\( projectionMatrix \)/);
    assert.ok(vertexShader.indexOf('pencilPull') > vertexShader.indexOf('#include <project_vertex>'));
  });

  test('거리는 단순화 기준과 같은 눈에서 잰다 (아이소메트릭은 카메라가 아니라 가상의 눈)', () => {
    const surface = createBuildingSurface();
    const { uniforms } = compiled(surface.pencil, 'basic');
    surface.setEye({ x: 10, y: 20, z: 30 });
    assert.deepEqual({ ...uniforms.uEye.value }, { x: 10, y: 20, z: 30 });
    assert.equal(uniforms.uPencilReach.value, surface.pencilReach_m);
    assert.equal(surface.pencilReach_m, 1500);
  });
});

describe('흰색의 온도 (tone)', () => {
  const { toneAge } = scalarFunctions(TONE_FUNCTIONS);
  const { uniforms } = compiled(createBuildingSurface().paper, 'lambert');
  const [WALL, ROOF] = [0, 1];
  const linear = ({ x, y, z }) => [x, y, z];
  const paperOf = (year, face) => {
    const [old, recent, unknown] = (face === WALL ? uniforms.uToneWall : uniforms.uToneRoof).value.map(linear);
    if (year === 0) return unknown;
    const { x: oldest, y: newest } = uniforms.uToneYears.value;
    const age = toneAge(year - 1800, oldest, newest);
    return old.map((c, i) => c * (1 - age) + recent[i] * age);
  };
  const oklch = (rgb) => {
    const [lightness, a, b] = linearToOklab(rgb);
    return { lightness, chroma: Math.hypot(a, b), warmth: b };
  };
  const YEARS = Array.from({ length: 2055 - 1801 + 1 }, (_, i) => 1801 + i);

  test('벽은 1960년까지 L 0.90, C 0.022, h 80이고 2020년대는 L 0.97, C 0.004, h 250이다', () => {
    for (const year of [1881, 1930, 1960]) {
      const { lightness, chroma, warmth } = oklch(paperOf(year, WALL));
      assert.ok(Math.abs(lightness - 0.9) < 1e-4 && Math.abs(chroma - 0.022) < 1e-4 && warmth > 0, String(year));
    }
    for (const year of [2020, 2026]) {
      const { lightness, chroma, warmth } = oklch(paperOf(year, WALL));
      assert.ok(Math.abs(lightness - 0.97) < 1e-4 && Math.abs(chroma - 0.004) < 1e-4 && warmth < 0, String(year));
    }
  });

  test('모든 연도에서 벽과 지붕의 채도가 0.025 이하다', () => {
    for (const year of YEARS) for (const face of [WALL, ROOF]) assert.ok(oklch(paperOf(year, face)).chroma <= 0.025, `${year} ${face}`);
  });

  test('새 건물일수록 밝고 덜 따뜻하다 (중간에 뒤집히지 않는다)', () => {
    for (const face of [WALL, ROOF]) {
      for (let k = 1; k < YEARS.length; k++) {
        const [before, after] = [oklch(paperOf(YEARS[k - 1], face)), oklch(paperOf(YEARS[k], face))];
        assert.ok(after.lightness >= before.lightness - 1e-12 && after.warmth <= before.warmth + 1e-12, String(YEARS[k]));
      }
    }
  });

  test('연도를 모르면 무채색이고 명도는 양 끝 사이다', () => {
    for (const face of [WALL, ROOF]) {
      const { lightness, chroma } = oklch(paperOf(0, face));
      assert.ok(chroma < 1e-4);
      assert.ok(lightness > oklch(paperOf(1960, face)).lightness && lightness < oklch(paperOf(2026, face)).lightness);
    }
  });

  test('볕 받는 지붕은 모든 연도에서, 종이 난수가 가장 어두울 때도 볕 받는 바닥보다 밝다', () => {
    const ground = luminance(hexToLinear(THEME.scene.map.ground));
    const darkest = 1 - THEME.materials.buildingSurface.grain;
    for (const year of [0, ...YEARS]) assert.ok(luminance(paperOf(year, ROOF)) * darkest > ground * 1.05, `${year}: ${luminance(paperOf(year, ROOF)) * darkest} ≤ ${ground}`);
  });

  test('지붕은 같은 해의 벽보다 밝고, 어떤 색도 1을 넘지 않는다', () => {
    for (const year of [0, ...YEARS]) {
      assert.ok(luminance(paperOf(year, ROOF)) > luminance(paperOf(year, WALL)), String(year));
      for (const channel of [...paperOf(year, ROOF), ...paperOf(year, WALL)]) assert.ok(channel > 0 && channel <= 1);
    }
  });

  test('기본으로 켜져 있고 uniform 하나로 끄면 원래 종이색을 쓴다', () => {
    const surface = createBuildingSurface();
    const patched = compiled(surface.paper, 'lambert');
    assert.equal(patched.uniforms.uTone.value, 1);
    surface.setTone(false);
    assert.equal(patched.uniforms.uTone.value, 0);
    assert.match(patched.fragmentShader, /diffuseColor\.rgb = mix\( diffuseColor\.rgb, [^;]+, uTone \);/);
  });
});

describe('같은 해 형제 (uFocusYear)', () => {
  const { focusLight } = scalarFunctions(FOCUS_FUNCTIONS);

  test('띄울 해가 없으면 모든 건물이 그대로다', () => {
    for (const code of [0, 1, 185, 255]) assert.equal(focusLight(code, 0, 0.45), 1);
  });

  test('띄울 해의 건물은 그대로 두고, 다른 해와 연도 모름은 어둡게 가라앉힌다', () => {
    assert.equal(focusLight(185, 185, 0.45), 1);
    assert.equal(focusLight(185.0001, 185, 0.45), 1);
    for (const code of [0, 184, 186, 255]) assert.equal(focusLight(code, 185, 0.45), 0.45);
  });

  test('setFocusYear는 uniform 하나만 바꾼다', () => {
    const surface = createBuildingSurface();
    const { uniforms } = compiled(surface.paper, 'lambert');
    const others = () => JSON.stringify(Object.entries(uniforms).filter(([name]) => name !== 'uFocusYear'));
    const before = others();
    assert.equal(uniforms.uFocusYear.value, 0);
    surface.setFocusYear(1985);
    assert.equal(uniforms.uFocusYear.value, 185);
    assert.equal(others(), before);
    surface.setFocusYear(null);
    assert.equal(uniforms.uFocusYear.value, 0);
  });

  test('띄운 지붕은 가라앉은 지붕과 뚜렷이 갈린다 (명암비 1.8 이상)', () => {
    const { sunken } = THEME.materials.buildingSurface;
    const roof = 0.9;
    assert.ok((roof + 0.05) / (roof * sunken + 0.05) >= 1.8, String(sunken));
  });
});
