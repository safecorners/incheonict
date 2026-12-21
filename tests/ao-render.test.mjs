import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

const { createAo, NOT_OCCLUDING_LAYER } = await import('../src/render/ao.js');
const { SELECTION_LAYER } = await import('../src/render/view-layers.js');
const { compileFor } = await import('../src/render/compile.js');
const { composers, RenderPass, GTAOPass, OutputPass } = await import('./fixtures/fake-three-addons.mjs');
const { Scene, Group, PerspectiveCamera, OrthographicCamera, HalfFloatType } = await import('three');

const LOOK = { radiusPerViewMeter: 0.004, minRadius_m: 3, maxRadius_m: 40, thicknessPerRadius: 2, distanceExponent: 1.5, scale: 1, blendIntensity: 0.9 };

function setup(options) {
  composers.length = 0;
  const direct = [];
  const renderer = {
    shadowMap: { autoUpdate: true, needsUpdate: false },
    getSize: (v) => v.set(800, 600),
    getPixelRatio: () => 2,
    render: (scene, camera) => direct.push([scene, camera]),
  };
  const scene = new Scene();
  const roads = new Group();
  roads.isLineSegments2 = true;
  const buildings = new Group();
  scene.add(roads);
  scene.add(buildings);
  const camera = new PerspectiveCamera();
  const ao = createAo({ renderer, scene, camera, look: LOOK, ...options });
  return { renderer, scene, camera, roads, buildings, direct, ao };
}
const bit = (layer) => 1 << layer;

describe('createAo (GTAO 합성기 켜고 끄기)', () => {
  test('켜기 전에는 합성기를 만들지 않고 장면을 바로 그린다', () => {
    const { scene, camera, direct, ao } = setup();
    ao.setSize(100, 100);
    ao.setPixelRatio(1);
    ao.render();
    assert.equal(composers.length, 0);
    assert.deepEqual(direct, [[scene, camera]]);
    assert.equal(ao.compileTarget(), null);
  });

  test('켜면 합성기를 한 번 만들어(장면 → GTAO → 출력) 그것으로 그리고, 끄고 다시 켜도 다시 만들지 않는다', () => {
    const { direct, ao } = setup();
    ao.setEnabled(true);
    ao.render();
    assert.equal(composers.length, 1);
    const [composer] = composers;
    assert.deepEqual(composer.passes.map((p) => p.constructor), [RenderPass, GTAOPass, OutputPass]);
    assert.equal(composer.frames.length, 1);
    assert.equal(direct.length, 0);
    ao.setEnabled(false);
    ao.render();
    assert.equal(direct.length, 1);
    ao.setEnabled(true);
    assert.equal(composers.length, 1);
  });

  test('합성기를 만들 때마다 그 GTAO의 법선 재질을 건물 모양에 맞춘다 (자란 높이와 법선이 어긋나지 않게)', () => {
    const shaped = [];
    const { ao } = setup({ shapeNormals: (material) => shaped.push(material) });
    ao.keep(['full', 'light']);
    ao.setEnabled(true);
    assert.equal(composers.length, 2);
    assert.deepEqual(shaped, composers.map((composer) => composer.passes.find((p) => p instanceof GTAOPass).normalMaterial));
  });

  test('합성 버퍼는 화면 픽셀 크기의 HalfFloat MSAA이고, 크기·픽셀 비율 변경을 따라간다', () => {
    const { ao } = setup();
    ao.setEnabled(true);
    const [composer] = composers;
    assert.deepEqual([composer.renderTarget1.width, composer.renderTarget1.height], [1600, 1200]);
    assert.equal(composer.renderTarget1.options.type, HalfFloatType);
    assert.ok(composer.renderTarget1.options.samples > 1);
    ao.setSize(1000, 500);
    ao.setPixelRatio(1.5);
    assert.deepEqual(composer.sizes.at(-1), [1000, 500]);
    assert.equal(composer.pixelRatios.at(-1), 1.5);
  });

  describe('AO 해상도 (GTAO가 계산하는 버퍼만 줄인다)', () => {
    const gtaoOf = (composer) => composer.passes.find((p) => p instanceof GTAOPass);
    const bufferSize = (pass) => [pass.width, pass.height];

    test('기본은 화면 픽셀 그대로다', () => {
      const { ao } = setup();
      ao.setEnabled(true);
      assert.deepEqual(bufferSize(gtaoOf(composers[0])), [1600, 1200]);
    });

    test('켜기 전에 정한 비율로 GTAO 버퍼를 만들고, 장면 합성 버퍼는 화면 픽셀 그대로 둔다', () => {
      const { ao } = setup();
      ao.setResolution(0.5);
      ao.setEnabled(true);
      const [composer] = composers;
      assert.deepEqual(bufferSize(gtaoOf(composer)), [800, 600]);
      assert.deepEqual([composer.renderTarget1.width, composer.renderTarget1.height], [1600, 1200]);
    });

    test('켠 뒤에 비율을 바꾸면 GTAO 버퍼 크기가 바로 바뀐다', () => {
      const { ao } = setup();
      ao.setEnabled(true);
      ao.setResolution(0.25);
      assert.deepEqual(bufferSize(gtaoOf(composers[0])), [400, 300]);
      ao.setResolution(1);
      assert.deepEqual(bufferSize(gtaoOf(composers[0])), [1600, 1200]);
    });

    test('창 크기와 픽셀 비율이 바뀌어도 비율을 지킨다', () => {
      const { ao } = setup();
      ao.setEnabled(true);
      ao.setResolution(0.5);
      ao.setSize(1000, 500);
      assert.deepEqual(bufferSize(gtaoOf(composers[0])), [1000, 500]);
      ao.setPixelRatio(1.5);
      assert.deepEqual(bufferSize(gtaoOf(composers[0])), [750, 375]);
    });

    test('패널 값(끔이면 false, 켜면 해상도 %)으로 켜고 끄며 비율을 정한다', () => {
      const { ao } = setup();
      ao.applyTechnique(50);
      assert.equal(ao.enabled, true);
      assert.deepEqual(bufferSize(gtaoOf(composers[0])), [800, 600]);
      ao.applyTechnique(false);
      assert.equal(ao.enabled, false);
      ao.applyTechnique(100);
      assert.deepEqual(bufferSize(gtaoOf(composers[0])), [1600, 1200]);
    });

    test('버퍼 크기는 정수 픽셀로 반올림하고 1 픽셀보다 작아지지 않는다', () => {
      const { ao } = setup();
      ao.setEnabled(true);
      ao.setResolution(0.3);
      assert.deepEqual(bufferSize(gtaoOf(composers[0])), [480, 360]);
      ao.setSize(1, 1);
      ao.setPixelRatio(1);
      assert.deepEqual(bufferSize(gtaoOf(composers[0])), [1, 1]);
    });
  });

  test('그림자 지도를 언제 그릴지는 건드리지 않는다 (바뀐 쪽이 알린다)', () => {
    const { renderer, ao } = setup();
    ao.setEnabled(true);
    renderer.shadowMap = { autoUpdate: false, needsUpdate: false };
    ao.render();
    ao.render();
    assert.deepEqual(composers[0].frames.map((f) => f.shadowMap), [{ autoUpdate: false, needsUpdate: false }, { autoUpdate: false, needsUpdate: false }]);
    assert.deepEqual(renderer.shadowMap, { autoUpdate: false, needsUpdate: false });
  });

  test('화면 선(LineSegments2)은 주 카메라에는 보이고 AO 법선 패스에서는 빠진다', () => {
    const { camera, roads, buildings, ao } = setup();
    assert.equal(roads.layers.mask, bit(NOT_OCCLUDING_LAYER));
    assert.equal(buildings.layers.mask, bit(0));
    assert.ok(camera.layers.mask & bit(NOT_OCCLUDING_LAYER));
    ao.setEnabled(true);
    ao.render();
    const aoMask = composers[0].frames[0].aoCameraMask;
    assert.equal(aoMask & bit(NOT_OCCLUDING_LAYER), 0);
    assert.ok(aoMask & bit(0));
  });

  test('선택 표시(고리·강조·붉은 실)는 AO 법선 패스에서 빠져 주위를 어둡게 하지 않는다', () => {
    const { camera, ao } = setup();
    camera.layers.enable(SELECTION_LAYER);
    ao.setEnabled(true);
    ao.render();
    assert.equal(composers[0].frames[0].aoCameraMask & bit(SELECTION_LAYER), 0);
  });

  test('AO 법선 패스는 평면 셰이딩으로 면 법선을 얻는다 (건물에 normal 속성이 없다)', () => {
    const { ao } = setup();
    ao.setEnabled(true);
    const gtao = composers[0].passes.find((p) => p instanceof GTAOPass);
    assert.equal(gtao.normalMaterial.flatShading, true);
  });

  test('보는 거리로 정한 AO 값은 반경이 바뀔 때만 다시 넣는다', () => {
    const { ao } = setup();
    ao.update(5000);
    ao.setEnabled(true);
    const gtao = composers[0].passes.find((p) => p instanceof GTAOPass);
    ao.update(5000);
    ao.update(5003);
    ao.update(10000);
    assert.deepEqual(gtao.materialUpdates.map((p) => p.radius), [20, 40]);
    assert.equal(gtao.blendIntensity, LOOK.blendIntensity);
  });

  test('세기는 테마 값에 곱해진다: 켜기 전에 정해도, 반경이 바뀌어도 지킨다', () => {
    const { ao } = setup();
    ao.setStrength(0);
    ao.setEnabled(true);
    ao.update(5000);
    const gtao = composers[0].passes.find((p) => p instanceof GTAOPass);
    assert.equal(gtao.blendIntensity, 0);
    ao.setStrength(0.5);
    assert.equal(gtao.blendIntensity, LOOK.blendIntensity * 0.5);
    ao.update(10000);
    assert.equal(gtao.blendIntensity, LOOK.blendIntensity * 0.5);
    ao.setStrength(1);
    assert.equal(gtao.blendIntensity, LOOK.blendIntensity);
    assert.equal(gtao.materialUpdates.length, 2);
  });

  test('미리 컴파일할 대상은 AO를 켰을 때 장면이 그려지는 합성 버퍼, 껐을 때는 화면(null)이다', () => {
    const { ao } = setup();
    ao.setEnabled(true);
    assert.equal(ao.compileTarget(), composers[0].readBuffer);
    ao.setEnabled(false);
    assert.equal(ao.compileTarget(), null);
  });
});

describe('움직이는 동안의 가벼운 합성기 (버퍼를 다시 만들지 않고 바꿔 쓴다)', () => {
  const gtaoSize = (composer) => {
    const gtao = composer.passes.find((p) => p instanceof GTAOPass);
    return [gtao.width, gtao.height];
  };
  const both = (over = {}) => {
    const made = setup();
    made.ao.keep(['full', 'light']);
    made.ao.applyTechnique(over.ao ?? 100);
    const [full, light] = composers;
    return { ...made, full, light };
  };

  test('가벼운 합성기는 픽셀 비율 1.5, GTAO 50%이고 원래 합성기는 화면 픽셀 그대로다', () => {
    const { full, light } = both();
    assert.equal(composers.length, 2);
    assert.deepEqual([full.pixelRatio, light.pixelRatio], [2, 1.5]);
    assert.deepEqual(gtaoSize(full), [1600, 1200]);
    assert.deepEqual(gtaoSize(light), [600, 450]);
  });

  test('프레임마다 고를 뿐, 크기를 다시 정하지 않는다', () => {
    const { ao, full, light } = both();
    const resizes = () => composers.map((c) => c.sizes.length + c.pixelRatios.length);
    const before = resizes();
    ao.render({ light: true });
    ao.render({ light: true });
    ao.render({ light: false });
    ao.render({ light: true });
    assert.deepEqual([full.frames.length, light.frames.length], [1, 3]);
    assert.deepEqual(resizes(), before);
  });

  test('기기 픽셀 비율이 1.5보다 작으면 그 비율을, AO를 50%보다 낮췄으면 그 비율을 쓴다', () => {
    const { ao, light } = both({ ao: 25 });
    ao.setPixelRatio(1);
    assert.equal(light.pixelRatio, 1);
    assert.deepEqual(gtaoSize(light), [200, 150]);
  });

  test('창 크기·카메라·세기·반경이 두 합성기에 함께 들어간다', () => {
    const { ao, full, light } = both();
    const iso = new OrthographicCamera();
    ao.setSize(1000, 500);
    ao.setCamera(iso);
    ao.setStrength(0.5);
    ao.update(5000);
    for (const composer of [full, light]) {
      const [scenePass, gtao] = composer.passes;
      assert.deepEqual(composer.sizes.at(-1), [1000, 500]);
      assert.equal(scenePass.camera, iso);
      assert.equal(gtao.gtaoMaterial.defines.PERSPECTIVE_CAMERA, 0);
      assert.equal(gtao.blendIntensity, LOOK.blendIntensity * 0.5);
      assert.deepEqual(gtao.materialUpdates.map((p) => p.radius), [20]);
    }
  });

  test('가벼운 것만 두면(현상 모드) 멈춰도 그것으로 그리고, 나중에 원래 것을 더할 수 있다', () => {
    const { ao } = setup();
    ao.keep(['light']);
    ao.applyTechnique(100);
    ao.update(5000);
    ao.render({ light: false });
    assert.deepEqual(composers.map((c) => [c.pixelRatio, c.frames.length]), [[1.5, 1]]);
    assert.equal(ao.compileTarget(), composers[0].readBuffer);
    ao.keep(['full', 'light']);
    ao.render({ light: false });
    assert.deepEqual(composers.map((c) => [c.pixelRatio, c.frames.length]), [[1.5, 1], [2, 1]]);
    assert.deepEqual(composers[1].passes[1].materialUpdates.map((p) => p.radius), [20]);
  });

  test('지금 움직일 때 쓰는 비율을 알려 준다 (측정 기록용)', () => {
    const { ao } = both();
    assert.deepEqual(ao.movingQuality(), { pixelRatio: 1.5, aoPercent: 50 });
    ao.applyTechnique(false);
    assert.equal(ao.movingQuality(), null);
  });
});

describe('createAo.setCamera (원근 ↔ 아이소메트릭 직교 카메라)', () => {
  const gtaoOf = () => composers[0].passes.find((p) => p instanceof GTAOPass);
  const renderPassOf = () => composers[0].passes.find((p) => p instanceof RenderPass);

  test('AO를 끈 채로 바꾸면 그 카메라로 바로 그린다', () => {
    const { scene, direct, ao } = setup();
    const iso = new OrthographicCamera();
    ao.setCamera(iso);
    ao.render();
    assert.deepEqual(direct, [[scene, iso]]);
  });

  test('새 카메라도 화면 선 층을 본다', () => {
    const { ao } = setup();
    const iso = new OrthographicCamera();
    ao.setCamera(iso);
    assert.ok(iso.layers.mask & bit(NOT_OCCLUDING_LAYER));
  });

  test('켠 뒤에 바꾸면 장면 패스는 그 카메라, GTAO는 직교 AO 카메라와 직교 깊이 셰이더를 쓴다', () => {
    const { camera, ao } = setup();
    ao.setEnabled(true);
    assert.equal(gtaoOf().gtaoMaterial.defines.PERSPECTIVE_CAMERA, 1);
    const iso = new OrthographicCamera();
    ao.setCamera(iso);
    ao.render();
    assert.equal(renderPassOf().camera, iso);
    assert.equal(gtaoOf().camera.isOrthographicCamera, true);
    assert.equal(gtaoOf().camera.copiedFrom, iso);
    assert.equal(gtaoOf().gtaoMaterial.defines.PERSPECTIVE_CAMERA, 0);
    assert.equal(gtaoOf().gtaoMaterial.needsUpdate, true);
    assert.equal(composers[0].frames[0].aoCameraMask & bit(NOT_OCCLUDING_LAYER), 0);
    ao.setCamera(camera);
    ao.render();
    assert.equal(renderPassOf().camera, camera);
    assert.equal(gtaoOf().camera.isPerspectiveCamera, true);
    assert.equal(gtaoOf().camera.copiedFrom, camera);
    assert.equal(gtaoOf().gtaoMaterial.defines.PERSPECTIVE_CAMERA, 1);
  });

  test('직교 카메라로 바꾼 뒤에 켜도 처음부터 직교로 만든다', () => {
    const { ao } = setup();
    const iso = new OrthographicCamera();
    ao.setCamera(iso);
    ao.setEnabled(true);
    assert.equal(renderPassOf().camera, iso);
    assert.equal(gtaoOf().camera.isOrthographicCamera, true);
    assert.equal(gtaoOf().gtaoMaterial.defines.PERSPECTIVE_CAMERA, 0);
  });

  test('원근 카메라만 쓰면 직교 카메라를 만들지 않는다 (기본 빌드)', () => {
    const before = OrthographicCamera.created;
    const { ao } = setup();
    ao.setEnabled(true);
    ao.render();
    assert.equal(OrthographicCamera.created, before);
  });
});

describe('compileFor (그릴 대상에 맞춰 셰이더 미리 컴파일)', () => {
  test('컴파일하는 동안만 대상을 바꾸고 바로 되돌린다', async () => {
    const calls = [];
    let current = 'screen-target';
    let finish;
    const renderer = {
      getRenderTarget: () => current,
      setRenderTarget: (t) => { current = t; calls.push(['set', t]); },
      compileAsync: (scene, camera) => { calls.push(['compile', current, scene, camera]); return new Promise((r) => { finish = r; }); },
    };
    const done = compileFor(renderer, 'scene', 'camera', 'ao-target');
    assert.deepEqual(calls, [['set', 'ao-target'], ['compile', 'ao-target', 'scene', 'camera'], ['set', 'screen-target']]);
    finish('scene');
    assert.equal(await done, 'scene');
  });
});
