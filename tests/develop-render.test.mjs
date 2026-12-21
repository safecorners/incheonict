import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { FIRST_SHOWN_SAMPLES, SAMPLE_COUNT, SKY_LIGHT_PER_HEMISPHERE, WALL_FILL_PER_SKY, sampleWeight, subpixelOffset } from '../src/techniques/develop.js';

const { createDevelop } = await import('../src/render/develop.js');
const { createSunShadow } = await import('../src/render/sun-shadow.js');
const { SELECTION_LAYER } = await import('../src/render/view-layers.js');
const { Color, ConstantAlphaFactor, DirectionalLight, HalfFloatType, HemisphereLight, OneMinusConstantAlphaFactor, OrthographicCamera, PerspectiveCamera, Scene } = await import('three');

const FRAME_MS = 1000 / 60;
const SUN = [0.56, 0.54, 0.63];
const VIEW = { target: [500, 0, -800], viewDistance_m: 900, fov_deg: 35, aspect: 1.6 };
const rgb = (c) => [c.r, c.g, c.b];
const unit = (v) => v.map((c) => c / Math.hypot(...v));

function setup({ camera = new PerspectiveCamera(), programs = [{ isReady: () => true }] } = {}) {
  const journal = [];
  const size = [1600, 1000];
  let target = null;
  const renderer = {
    autoClear: true,
    shadowMap: { enabled: false, autoUpdate: true, needsUpdate: false },
    info: { programs },
    getDrawingBufferSize: (v) => v.set(...size),
    getRenderTarget: () => target,
    setRenderTarget: (next) => { target = next; },
    copyFramebufferToTexture: (texture) => journal.push({ copied: texture, target }),
    compile: () => journal.push({ compiled: true, target, lights: lightsNow() }),
    render(object, viewCamera) {
      journal.push({
        object,
        target,
        autoClear: renderer.autoClear,
        camera: viewCamera,
        mask: viewCamera?.layers.mask,
        view: viewCamera?.view && { ...viewCamera.view },
        lights: lightsNow(),
        shadowsRedrawn: renderer.shadowMap.needsUpdate,
        blendAlpha: object.material?.blendAlpha,
        uniforms: object.material?.uniforms && Object.fromEntries(Object.entries(object.material.uniforms).map(([k, u]) => [k, u.value])),
      });
      renderer.shadowMap.needsUpdate = false;
    },
  };
  const scene = new Scene();
  const hemisphere = new HemisphereLight(new Color(0.7, 0.8, 0.9), new Color(0.6, 0.5, 0.4), 2.1);
  const sun = new DirectionalLight(new Color(1, 0.9, 0.7), 2.6);
  scene.add(hemisphere, sun);
  const sunShadow = createSunShadow({ renderer, sun, casters: { setShadows() {} }, ground: { center: [0, 0], width_m: 100, depth_m: 100 }, plateColorFor: () => [1, 1, 1] });
  sunShadow.setEnabled(true);
  let moment = { direction: unit(SUN), lights: { skyIntensity: 2.1 } };
  const shone = [];
  const sunlight = { now: () => moment, sampleMoment: (index) => dayMoments?.[index] ?? moment, shine: (next) => shone.push(next) };
  let dayMoments = null;
  const develop = createDevelop({ renderer, scene, hemisphere, sunShadow, sunlight, sunRadius_deg: 0.5 });
  const sky = scene.children.find((o) => o instanceof DirectionalLight && o !== sun);
  function lightsNow() {
    return { hemisphereSky: rgb(hemisphere.color), hemisphereGround: rgb(hemisphere.groundColor), skyShown: sky.visible, sunFrom: unit([sun.position.x - sun.target.position.x, sun.position.y, sun.position.z - sun.target.position.z]) };
  }
  camera.aspect = 1.6;
  camera.layers.enable(1);
  camera.layers.enable(SELECTION_LAYER);
  const drawModel = () => {
    sunShadow.update({ ...VIEW, sunPosition: SUN });
    journal.push({ model: true, target, lights: lightsNow() });
  };
  let now_ms = 0;
  const frame = (over = {}) => {
    journal.length = 0;
    now_ms += FRAME_MS;
    develop.frame({ camera, view: VIEW, now_ms, moving: false, drawModel, ...over });
    return [...journal];
  };
  const frames = (count, over) => Array.from({ length: count }, () => frame(over));
  const untilDeveloping = () => {
    let entries = frame();
    while (!entries.some((e) => e.copied)) entries = frame();
    return entries;
  };
  const settle = () => { while (develop.phase() !== 'settled') frame(); };
  develop.setEnabled(true);
  develop.prepare(camera);
  journal.length = 0;
  return { renderer, scene, camera, sun, sky, hemisphere, sunShadow, develop, frame, frames, untilDeveloping, settle, size, journal, lightsNow, setMoment: (next) => { moment = next; }, setDay: (moments) => { dayMoments = moments; }, shone, now: () => moment };
}
const isScene = (e) => e.object instanceof Scene;
const ofCanvas = (entries) => entries.filter((e) => e.object && e.target === null);

describe('createDevelop: 모형에서 현상으로', () => {
  test('움직이는 동안과 멈춘 지 150 ms까지는 모형만 그린다', () => {
    const { frames, develop } = setup();
    for (const entries of [...frames(3, { moving: true }), ...frames(8)]) {
      assert.equal(entries.length, 1);
      assert.equal(entries[0].model, true);
    }
    assert.deepEqual([develop.phase(), develop.frozen], ['moving', false]);
  });

  test('현상을 시작하는 프레임에는 모형을 한 번 더 그리고 그 화면을 간직한다', () => {
    const { untilDeveloping, develop } = setup();
    const entries = untilDeveloping();
    assert.equal(entries[0].model, true);
    assert.equal(entries[1].target, null);
    assert.deepEqual([entries[1].copied.image.width, entries[1].copied.image.height], [1600, 1000]);
    assert.deepEqual([develop.phase(), develop.frozen], ['developing', true]);
  });

  test('8장이 쌓이기 전에는 화면을 건드리지 않고, 그 뒤부터 화면에 낸다', () => {
    const { untilDeveloping, frames } = setup();
    untilDeveloping();
    const shown = frames(12).map((entries) => ofCanvas(entries).length);
    assert.deepEqual(shown.slice(0, FIRST_SHOWN_SAMPLES), Array(FIRST_SHOWN_SAMPLES).fill(0));
    assert.deepEqual(shown.slice(FIRST_SHOWN_SAMPLES), [1, 1, 1, 1]);
  });

  test('간직한 모형 화면에서 쌓은 화면으로 fade가 0에서 1까지 오른다', () => {
    const { untilDeveloping, frames } = setup();
    const [, { copied }] = untilDeveloping();
    const shown = frames(SAMPLE_COUNT).flatMap(ofCanvas);
    assert.ok(shown.every((e) => e.uniforms.tModel === copied));
    const fades = shown.map((e) => e.uniforms.fade);
    assert.ok(fades.every((f, i) => f > 0 && (i === 0 || f >= fades[i - 1])));
    assert.equal(fades.at(-1), 1);
  });

  test('프레임마다 장면을 한 번씩 64번 그리고, 완성되면 아무것도 그리지 않는다', () => {
    const { untilDeveloping, frames, develop } = setup();
    untilDeveloping();
    const scenes = frames(90).map((entries) => entries.filter(isScene).length);
    assert.deepEqual(scenes.slice(0, SAMPLE_COUNT), Array(SAMPLE_COUNT).fill(1));
    assert.ok(scenes.slice(SAMPLE_COUNT).every((n) => n === 0));
    assert.equal(develop.phase(), 'settled');
    assert.equal(develop.sceneRenders(), SAMPLE_COUNT);
    assert.deepEqual(frames(5).flat(), []);
    assert.equal(develop.frozen, true);
  });
});

describe('createDevelop: 표본 한 장', () => {
  test('MSAA 없는 HalfFloat 타깃에 깊이와 함께 그리고, 깊이 없는 HalfFloat 타깃에 쌓는다', () => {
    const { untilDeveloping, frame } = setup();
    untilDeveloping();
    const [scene, quad] = frame();
    assert.ok(isScene(scene));
    assert.equal(scene.autoClear, true);
    assert.deepEqual([scene.target.options.type, scene.target.options.samples ?? 0, scene.target.options.depthBuffer ?? true], [HalfFloatType, 0, true]);
    assert.deepEqual([quad.target.options.type, quad.target.options.depthBuffer], [HalfFloatType, false]);
    assert.notEqual(quad.target, scene.target);
    assert.equal(quad.uniforms.tImage, scene.target.texture);
    assert.equal(quad.autoClear, false);
  });

  test('누적 가중치는 1, 1/2, … 1/64이고 상수 알파로 섞는다', () => {
    const { untilDeveloping, frames } = setup();
    untilDeveloping();
    const added = frames(SAMPLE_COUNT).map((entries) => entries[1]);
    assert.deepEqual(added.map((e) => e.blendAlpha), Array.from({ length: SAMPLE_COUNT }, (_, i) => sampleWeight(i)));
    const { material } = added[0].object;
    assert.deepEqual([material.blendSrc, material.blendDst], [ConstantAlphaFactor, OneMinusConstantAlphaFactor]);
    assert.deepEqual([material.depthTest, material.depthWrite], [false, false]);
  });

  test('카메라를 한 픽셀 안에서 흔들고, 그린 뒤에는 화면비까지 되돌린다', () => {
    for (const camera of [new PerspectiveCamera(), new OrthographicCamera()]) {
      const { untilDeveloping, frame } = setup({ camera });
      camera.aspect = 1.6000001;
      untilDeveloping();
      for (let i = 0; i < 3; i++) {
        const [{ view }] = frame();
        assert.deepEqual([view.offsetX, view.offsetY], subpixelOffset(i));
        assert.deepEqual([view.fullWidth, view.fullHeight, view.width, view.height], [1600, 1000, 1600, 1000]);
        assert.equal(camera.view.enabled, false);
        assert.equal(camera.aspectAtClear, 1.6000001);
      }
    }
  });

  test('선택 표시 층은 표본에 넣지 않고, 화면 선 층은 넣는다', () => {
    const { untilDeveloping, frame, camera } = setup();
    untilDeveloping();
    const [scene] = frame();
    assert.equal(scene.mask & (1 << SELECTION_LAYER), 0);
    assert.equal(scene.mask & 0b11, 0b11);
    assert.notEqual(camera.layers.mask & (1 << SELECTION_LAYER), 0);
  });

  test('해는 원반 안에서, 하늘빛은 반구 안에서 매번 다른 방향이고 그때마다 그림자를 다시 그린다', () => {
    const { untilDeveloping, frames, sun, sky } = setup();
    untilDeveloping();
    const scenes = frames(6).map(([scene]) => scene);
    const directions = scenes.map((e) => e.lights.sunFrom.map((v) => v.toFixed(6)).join());
    assert.equal(new Set(directions).size, 6);
    for (const e of scenes) assert.ok(e.lights.sunFrom.reduce((s, v, i) => s + v * unit(SUN)[i], 0) > Math.cos((0.6 * Math.PI) / 180));
    assert.ok(scenes.every((e) => e.shadowsRedrawn));
    assert.deepEqual([sun.castShadow, sky.castShadow], [true, true]);
  });

  test('하늘 그림자 지도는 1024²이고, 해 그림자 지도의 1/16 넓이다 (표본당 12 ms 예산)', () => {
    const { untilDeveloping, frame, sun, sky } = setup();
    untilDeveloping();
    frame();
    assert.deepEqual([sky.shadow.mapSize.x, sky.shadow.mapSize.y], [1024, 1024]);
    assert.equal((sun.shadow.mapSize.x * sun.shadow.mapSize.y) / (sky.shadow.mapSize.x * sky.shadow.mapSize.y), 16);
    const texel_m = (2 * sky.shadow.camera.right) / 1024;
    const steepness = 1 / Math.max(0.45, unit([sky.position.x - sky.target.position.x, sky.position.y, sky.position.z - sky.target.position.z])[1]);
    assert.ok(Math.abs(sky.shadow.normalBias - texel_m * steepness) < 1e-9);
  });

  test('반구광은 하늘빛을 끄고 되비친 빛만 남기며, 하늘빛은 그림자를 드리우는 빛이 맡는다', () => {
    const { untilDeveloping, frame, sky } = setup();
    untilDeveloping();
    const [{ lights }] = frame();
    assert.equal(lights.skyShown, true);
    assert.deepEqual(lights.hemisphereSky, [0, 0, 0]);
    lights.hemisphereGround.forEach((v, i) => assert.ok(Math.abs(v - ([0.6, 0.5, 0.4][i] + WALL_FILL_PER_SKY * [0.7, 0.8, 0.9][i])) < 1e-12));
    assert.deepEqual(rgb(sky.color), [0.7, 0.8, 0.9]);
    assert.ok(Math.abs(sky.intensity - 2.1 * SKY_LIGHT_PER_HEMISPHERE) < 1e-12);
  });
});

describe('createDevelop: 해 다이얼을 따른다', () => {
  test('시각을 바꾸면 다음 현상의 해 방향과 하늘빛 세기가 그 시각을 따른다', () => {
    const { untilDeveloping, frame, setMoment, sky } = setup();
    const evening = { direction: unit([-0.7, 0.3, 0.5]), lights: { skyIntensity: 2.9 } };
    setMoment(evening);
    untilDeveloping();
    const [{ lights }] = frame().filter(isScene);
    const towardsEvening = lights.sunFrom.reduce((sum, v, i) => sum + v * evening.direction[i], 0);
    assert.ok(towardsEvening > Math.cos((0.6 * Math.PI) / 180), String(towardsEvening));
    assert.ok(Math.abs(sky.intensity - 2.9 * SKY_LIGHT_PER_HEMISPHERE) < 1e-9);
  });
});

describe('createDevelop: 하루 노출', () => {
  const hours = Array.from({ length: SAMPLE_COUNT }, (_, i) => ({ direction: unit([Math.cos((i / 63) * Math.PI), 0.6, 0.5]), lights: { skyIntensity: 2 + i / 63 } }));

  test('표본마다 그 시각의 빛을 비추고, 그 시각의 해 방향으로 그림자를 맞춘다', () => {
    const { untilDeveloping, frame, setDay, shone, sky } = setup();
    setDay(hours);
    untilDeveloping();
    shone.length = 0;
    for (const hour of hours.slice(0, 12)) {
      const [{ lights }] = frame().filter(isScene);
      assert.equal(shone.at(-1), hour);
      assert.ok(lights.sunFrom.reduce((sum, v, i) => sum + v * hour.direction[i], 0) > Math.cos((0.6 * Math.PI) / 180));
      assert.ok(Math.abs(sky.intensity - hour.lights.skyIntensity * SKY_LIGHT_PER_HEMISPHERE) < 1e-9);
    }
  });

  test('모형으로 돌아가면 고른 시각의 빛을 다시 비춘다', () => {
    const { untilDeveloping, frame, setDay, shone, now } = setup();
    setDay(hours);
    untilDeveloping();
    frame();
    frame({ moving: true });
    assert.equal(shone.at(-1), now());
  });
});

describe('createDevelop: 입력이 들어오면 곧바로 모형', () => {
  const MODEL_LIGHTS = { hemisphereSky: [0.7, 0.8, 0.9], hemisphereGround: [0.6, 0.5, 0.4], skyShown: false, sunFrom: unit(SUN).map((v) => +v.toFixed(9)) };
  const rounded = (lights) => ({ ...lights, sunFrom: lights.sunFrom.map((v) => +v.toFixed(9)) });

  for (const [name, reach] of [['현상 중', (s) => { s.untilDeveloping(); s.frames(20); }], ['완성 뒤', (s) => s.settle()]]) {
    test(`${name}에 움직이면 그 프레임에 모형만, 원래 빛으로 그린다`, () => {
      const s = setup();
      reach(s);
      const entries = s.frame({ moving: true });
      assert.deepEqual(entries.map((e) => [e.model, e.target]), [[true, null]]);
      assert.deepEqual(rounded(entries[0].lights), MODEL_LIGHTS);
      assert.equal(s.develop.frozen, false);
      assert.equal(s.renderer.autoClear, true);
    });

    test(`${name}에 깨우면(기법·레이어·창 크기) 다음 프레임이 모형이고, 다시 처음부터 쌓는다`, () => {
      const s = setup();
      reach(s);
      s.develop.wake();
      assert.equal(s.develop.frozen, false);
      assert.equal(s.frame()[0].model, true);
      s.untilDeveloping();
      assert.equal(s.frame()[1].blendAlpha, 1);
    });
  }

  test('끄면 현상하지 않고, 켜면 다시 현상한다', () => {
    const s = setup();
    s.settle();
    s.develop.setEnabled(false);
    assert.ok(s.frames(30).every((entries) => entries.length === 1 && entries[0].model));
    s.develop.setEnabled(true);
    s.settle();
    assert.equal(s.develop.phase(), 'settled');
  });
});

describe('createDevelop: 완성된 화면을 다시 낸다', () => {
  test('완성 뒤에 다시 내라고 하면 장면을 그리지 않고 쌓은 그림만 한 번 화면에 낸다', () => {
    const { settle, develop, frame } = setup();
    settle();
    develop.redraw();
    const entries = frame();
    assert.equal(entries.filter(isScene).length, 0);
    assert.equal(ofCanvas(entries).length, 1);
    assert.deepEqual(frame(), []);
  });

  test('현상을 쓸 수 있는지 알려 준다 (끄면 모형을 바로 찍는다)', () => {
    const { develop } = setup();
    assert.equal(develop.available(), true);
    develop.setEnabled(false);
    assert.equal(develop.available(), false);
  });
});

describe('createDevelop: 준비와 버퍼', () => {
  test('현상의 빛으로 셰이더를 미리 컴파일하고, 바로 원래 빛으로 돌아온다', () => {
    const s = setup();
    s.develop.prepare(s.camera);
    const compiled = s.journal.find((e) => e.compiled);
    assert.equal(compiled.lights.skyShown, true);
    assert.equal(compiled.target.options.type, HalfFloatType);
    assert.equal(s.lightsNow().skyShown, false);
    assert.equal(s.renderer.getRenderTarget(), null);
  });

  test('셰이더가 다 준비될 때까지는 모형만 그린다', () => {
    let ready = false;
    const s = setup({ programs: [{ isReady: () => true }, { isReady: () => ready }] });
    assert.ok(s.frames(30).every((entries) => entries.length === 1 && entries[0].model));
    ready = true;
    s.untilDeveloping();
    assert.equal(s.develop.phase(), 'developing');
  });

  test('화면 크기가 그대로면 타깃을 다시 만들지 않고, 바뀌면 크기만 바꾼다', () => {
    const s = setup();
    const targetsOf = (entries) => entries.slice(0, 2).map((e) => e.target);
    const [, first] = s.untilDeveloping();
    const [sample, sum] = targetsOf(s.frame());
    s.develop.wake();
    assert.equal(s.untilDeveloping()[1].copied, first.copied);
    assert.deepEqual(targetsOf(s.frame()), [sample, sum]);
    assert.deepEqual([sample.resized, sum.resized], [undefined, undefined]);
    s.size.splice(0, 2, 800, 500);
    s.develop.wake();
    const [, { copied }] = s.untilDeveloping();
    assert.deepEqual([copied.image.width, copied.image.height], [800, 500]);
    assert.equal(first.copied.disposed, true);
    assert.deepEqual(targetsOf(s.frame()), [sample, sum]);
    assert.deepEqual([sample.width, sample.height, sum.width, sum.height], [800, 500, 800, 500]);
  });
});

describe('createDevelop: 선택 표시를 덧그린다', () => {
  const orderOf = (entries) => entries.map((e) => (isScene(e) ? 'selection' : e.target === null ? 'canvas' : 'copy'));

  test('완성 뒤에 선택이 바뀌면 현상을 되돌리지 않고, 깊이를 남긴 마지막 표본과 같은 자리에서 덧칠만 한 번 다시 그린다', () => {
    const s = setup();
    s.settle();
    s.develop.selectionChanged(true);
    const entries = s.frame();
    assert.deepEqual(orderOf(entries), ['copy', 'selection', 'canvas']);
    const [copy, selection, canvas] = entries;
    assert.equal(copy.target, selection.target);
    assert.equal(selection.mask, 1 << SELECTION_LAYER);
    assert.deepEqual([selection.view.enabled, selection.view.offsetX, selection.view.offsetY], [true, ...subpixelOffset(SAMPLE_COUNT - 1)]);
    assert.equal(s.camera.view.enabled, false);
    assert.deepEqual([copy.autoClear, selection.autoClear], [false, false]);
    assert.equal(canvas.uniforms.tDeveloped, selection.target.texture);
    assert.equal(canvas.uniforms.fade, 1);
    assert.equal(s.develop.phase(), 'settled');
    assert.equal(s.develop.sceneRenders(), SAMPLE_COUNT);
    assert.deepEqual(s.frame(), []);
  });

  test('선택이 없으면 옮겨 그리지 않고 쌓은 그림을 바로 낸다. 선택을 지우면 한 번 내고, 지운 것을 또 지우면 그리지 않는다', () => {
    const s = setup();
    s.settle();
    s.develop.selectionChanged(true);
    s.frame();
    s.develop.selectionChanged(false);
    const entries = s.frame();
    assert.deepEqual(orderOf(entries), ['canvas']);
    assert.equal(entries[0].uniforms.tDeveloped.ofTarget.options.depthBuffer, false);
    s.develop.selectionChanged(false);
    assert.deepEqual(s.frame(), []);
  });

  test('현상 중에 마우스를 올려도 표본 번호가 이어지고, 선택은 쌓는 그림에 섞이지 않는다', () => {
    const s = setup();
    s.untilDeveloping();
    s.frames(20);
    s.develop.selectionChanged(true);
    const entries = s.frame();
    assert.equal(entries[1].blendAlpha, sampleWeight(20));
    assert.deepEqual(entries.slice(2).map((e) => (isScene(e) ? 'selection' : e.target === null ? 'canvas' : 'copy')), ['copy', 'selection', 'canvas']);
  });

  test('선택 덧칠은 표본의 깊이를 지키려고 깊이를 지우지도 쓰지도 않는 판으로 그림만 옮긴다', () => {
    const s = setup();
    s.settle();
    s.develop.selectionChanged(true);
    const [copy] = s.frame();
    assert.deepEqual([copy.object.material.depthTest, copy.object.material.depthWrite], [false, false]);
  });
});
