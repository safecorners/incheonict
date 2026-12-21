import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { ISO_TURN_MS, bearingOf, isoOffset, isoCameraDepth, orbitOffset, tiltOf } from '../src/camera-fit.js';

const { createCameraViews } = await import('../src/render/camera-views.js');
const { PerspectiveCamera, OrthographicCamera, Vector3, MOUSE, TOUCH } = await import('three');

const FOV = 35;
const FIT_M = 20000;
const RANGE = [150, FIT_M * 2.5];
const TARGET = [-3621, 0, 1010];
const START_OFFSET = orbitOffset(650, 40, 225);
const TAN_HALF = Math.tan((FOV * Math.PI) / 360);

const xyz = (v) => [v.x, v.y, v.z];
const close = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const near = (a, b, eps = 1e-6) => a.every((v, i) => close(v, b[i], eps));
const minus = (a, b) => a.map((v, i) => v - b[i]);

function fakeControls(camera) {
  return {
    object: camera,
    target: new Vector3(),
    enabled: true,
    updates: [],
    update(elapsed) { this.updates.push(elapsed); },
  };
}

function setup({ iso = true } = {}) {
  const camera = new PerspectiveCamera();
  camera.fov = FOV;
  camera.aspect = 1.6;
  camera.layers.enable(1);
  camera.position.set(...TARGET.map((v, i) => v + START_OFFSET[i]));
  const controls = fakeControls(camera);
  controls.target.set(...TARGET);
  controls.minDistance = RANGE[0];
  controls.maxDistance = RANGE[1];
  const made = [];
  const changes = [];
  const views = createCameraViews({
    camera,
    controls,
    iso: iso && {
      createControls: (c) => { const ctl = fakeControls(c); made.push(ctl); return ctl; },
      fitDistance_m: FIT_M,
      turnDuration_ms: ISO_TURN_MS,
    },
    onModeChange: (mode, active) => changes.push([mode, active]),
  });
  return { camera, controls, views, made, changes };
}

const offsetOf = (views) => minus(xyz(views.camera.position), xyz(views.controls.target));

describe('createCameraViews (원근만)', () => {
  test('원근 카메라와 컨트롤을 그대로 쓰고, 거리는 카메라에서 대상까지다', () => {
    const { camera, controls, views } = setup({ iso: false });
    assert.equal(views.mode, 'perspective');
    assert.equal(views.camera, camera);
    assert.equal(views.controls, controls);
    assert.ok(close(views.distance_m(), 650));
    assert.equal(views.lodEye(), camera.position);
  });

  test('한 프레임마다 원근 컨트롤을 지난 프레임 시간으로 갱신한다', () => {
    const { controls, views } = setup({ iso: false });
    views.update(0.016, 1000);
    assert.deepEqual(controls.updates, [0.016]);
  });

  test('아이소메트릭으로 바꾸거나 돌리라고 해도 아무것도 만들지 않고 그대로다', () => {
    const before = OrthographicCamera.created;
    const { camera, views, changes } = setup({ iso: false });
    const position = xyz(camera.position);
    assert.equal(views.setMode('iso'), false);
    views.turn('ccw', 0);
    views.update(0.016, ISO_TURN_MS);
    views.resize(2);
    assert.equal(views.mode, 'perspective');
    assert.deepEqual(xyz(camera.position), position);
    assert.equal(OrthographicCamera.created, before);
    assert.deepEqual(changes, []);
  });
});

describe('createCameraViews (아이소메트릭)', () => {
  test('바꾸기 전에는 직교 카메라와 컨트롤을 만들지 않는다', () => {
    const before = OrthographicCamera.created;
    const { views, made } = setup();
    views.update(0.016, 0);
    assert.equal(OrthographicCamera.created, before);
    assert.equal(made.length, 0);
  });

  test('바꾸면 직교 카메라가 같은 대상을 방위 225°, 35.26°에서 보고 원근 컨트롤은 쉰다', () => {
    const { controls, views, made, changes } = setup();
    assert.equal(views.setMode('iso'), true);
    assert.equal(views.mode, 'iso');
    assert.equal(views.camera.isOrthographicCamera, true);
    assert.equal(views.controls, made[0]);
    assert.deepEqual(xyz(views.controls.target), TARGET);
    assert.ok(near(offsetOf(views), isoOffset(isoCameraDepth(650 * TAN_HALF).distance_m, 225)));
    assert.equal(views.bearing(), 225);
    assert.equal(controls.enabled, false);
    assert.equal(made[0].enabled, true);
    assert.deepEqual(changes, [['iso', views.camera]]);
  });

  test('직교 컨트롤은 왼쪽·오른쪽 끌기와 한 손가락이 화면 평행 이동이고 회전은 막는다, 확대 한계는 원근 거리 한계와 같다', () => {
    const { views } = setup();
    views.setMode('iso');
    const { controls, camera } = views;
    assert.equal(controls.enableRotate, false);
    assert.equal(controls.screenSpacePanning, true);
    assert.deepEqual(controls.mouseButtons, { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN });
    assert.deepEqual(controls.touches, { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_PAN });
    camera.zoom = controls.minZoom;
    assert.ok(close(views.distance_m(), RANGE[1]));
    camera.zoom = controls.maxZoom;
    assert.ok(close(views.distance_m(), RANGE[0]));
  });

  test('처음 확대는 원근에서 보던 거리와 같은 높이를 보이게 한다', () => {
    const { views } = setup();
    views.setMode('iso');
    assert.ok(close(views.distance_m(), 650));
    views.camera.zoom *= 2;
    assert.ok(close(views.distance_m(), 325));
  });

  test('확대가 바뀌면 카메라 거리와 near/far를 보이는 높이에 맞춰 다시 잡는다 (깊이 정밀도, 화면은 그대로)', () => {
    const { views } = setup();
    views.setMode('iso');
    views.camera.zoom *= 4;
    views.update(0.016, 0);
    const depth = isoCameraDepth(650 * TAN_HALF / 4);
    assert.ok(near(offsetOf(views), isoOffset(depth.distance_m, 225)));
    assert.deepEqual([views.camera.near, views.camera.far], [depth.near, depth.far]);
    assert.deepEqual(xyz(views.controls.target), TARGET);
  });

  test('직교 카메라는 원근 카메라의 층(화면 선)을 그대로 본다', () => {
    const { camera, views } = setup();
    views.setMode('iso');
    assert.equal(views.camera.layers.mask, camera.layers.mask);
  });

  test('LOD 눈 위치는 대상에서 카메라 쪽으로 환산 거리만큼 떨어진 점이다', () => {
    const { views } = setup();
    views.setMode('iso');
    const eye = views.lodEye();
    const offset = minus(xyz(eye), TARGET);
    assert.ok(close(Math.hypot(...offset), 650));
    assert.ok(close(bearingOf(offset), 225, 1e-9));
  });

  test('⟲는 450 ms 동안 방위 +90°로 돌고, 대상은 그대로다', () => {
    const { views } = setup();
    views.setMode('iso');
    views.turn('ccw', 1000);
    views.update(0.016, 1000 + ISO_TURN_MS / 2);
    assert.ok(close(views.bearing(), 270));
    views.update(0.016, 1000 + ISO_TURN_MS);
    assert.equal(views.bearing(), 315);
    assert.ok(close(bearingOf(offsetOf(views)), 315, 1e-9));
    assert.deepEqual(xyz(views.controls.target), TARGET);
  });

  test('화면 평행 이동으로 대상이 땅에서 뜨면 시선을 따라 땅으로 내린다 (화면은 그대로)', () => {
    const { views } = setup();
    views.setMode('iso');
    const offset = offsetOf(views);
    const lifted = [TARGET[0] + 30, 50, TARGET[2] - 10];
    views.controls.target.set(...lifted);
    views.camera.position.set(...lifted.map((v, i) => v + offset[i]));
    views.update(0.016, 0);
    assert.ok(close(views.controls.target.y, 0));
    assert.ok(near(offsetOf(views), offset));
  });

  test('창 크기가 바뀌면 좌우 폭만 바뀌고 보이는 높이(환산 거리)는 그대로다', () => {
    const { views } = setup();
    views.setMode('iso');
    const before = views.distance_m();
    views.resize(2);
    assert.ok(close(views.camera.right / views.camera.top, 2));
    assert.ok(close(views.distance_m(), before));
  });

  test('원근으로 돌아오면 돌리지 않았을 때 처음 자리 그대로이고 원근 컨트롤이 다시 돈다', () => {
    const { camera, controls, views, made, changes } = setup();
    views.setMode('iso');
    assert.equal(views.setMode('perspective'), true);
    assert.equal(views.camera, camera);
    assert.ok(near(xyz(camera.position), TARGET.map((v, i) => v + START_OFFSET[i])));
    assert.deepEqual(xyz(controls.target), TARGET);
    assert.equal(controls.enabled, true);
    assert.equal(made[0].enabled, false);
    assert.deepEqual(changes.map(([mode]) => mode), ['iso', 'perspective']);
  });

  test('아이소메트릭에서 옮기고 확대하고 돌린 것을 원근이 이어받는다 (기울기는 원근 것)', () => {
    const { camera, controls, views } = setup();
    views.setMode('iso');
    views.turn('cw', 0);
    views.update(0.016, ISO_TURN_MS);
    const moved = [TARGET[0] + 400, 0, TARGET[2] + 200];
    const offset = offsetOf(views);
    views.controls.target.set(...moved);
    views.camera.position.set(...moved.map((v, i) => v + offset[i]));
    views.camera.zoom *= 2;
    views.setMode('perspective');
    const back = minus(xyz(camera.position), xyz(controls.target));
    assert.deepEqual(xyz(controls.target), moved);
    assert.ok(close(Math.hypot(...back), 325));
    assert.ok(close(bearingOf(back), 135, 1e-9));
    assert.ok(close(tiltOf(back), 40, 1e-9));
  });

  test('같은 보기를 다시 고르면 아무것도 하지 않는다', () => {
    const { views, changes } = setup();
    assert.equal(views.setMode('perspective'), false);
    views.setMode('iso');
    assert.equal(views.setMode('iso'), false);
    assert.deepEqual(changes.map(([mode]) => mode), ['iso']);
  });

  test('원근 보기에서는 Q/E 회전을 무시한다', () => {
    const { camera, views } = setup();
    const position = xyz(camera.position);
    views.turn('ccw', 0);
    views.update(0.016, ISO_TURN_MS);
    assert.deepEqual(xyz(camera.position), position);
  });

  test('두 번째로 바꿀 때는 만든 직교 카메라를 다시 쓴다', () => {
    const { views, made } = setup();
    views.setMode('iso');
    const iso = views.camera;
    views.setMode('perspective');
    views.setMode('iso');
    assert.equal(views.camera, iso);
    assert.equal(made.length, 1);
  });
});

describe('createCameraViews.goTo (장면으로 옮기기)', () => {
  const PLACE = { target: [4000, 0, 3900], position: [4000, 0, 3900].map((v, i) => v + orbitOffset(900, 50, 225)[i]) };
  const offsetFrom = (place) => minus(place.position, place.target);

  test('원근이면 카메라와 대상을 그 자리에 놓고 컨트롤을 갱신한다', () => {
    const { camera, controls, views } = setup();
    views.goTo(PLACE);
    assert.deepEqual(xyz(camera.position), PLACE.position);
    assert.deepEqual(xyz(controls.target), PLACE.target);
    assert.equal(controls.updates.length, 1);
    assert.ok(close(views.distance_m(), 900));
  });

  test('아이소메트릭이면 같은 대상을 같은 크기로 보고, 돌던 것은 멈춘다', () => {
    const { views, changes } = setup();
    views.setMode('iso');
    views.turn('ccw', 0);
    views.goTo(PLACE);
    views.update(0.016, ISO_TURN_MS / 2);
    assert.equal(views.mode, 'iso');
    assert.deepEqual(xyz(views.controls.target), PLACE.target);
    assert.ok(close(views.distance_m(), 900));
    assert.equal(views.bearing(), 225);
    assert.equal(changes.length, 1);
  });

  test('아이소메트릭에서 옮긴 뒤 원근으로 돌아오면 그 장면의 원근 자리다', () => {
    const { camera, controls, views } = setup();
    views.setMode('iso');
    views.goTo(PLACE);
    assert.equal(controls.enabled, false);
    views.setMode('perspective');
    assert.ok(near(xyz(camera.position), PLACE.position));
    assert.deepEqual(xyz(controls.target), PLACE.target);
    assert.ok(near(offsetOf(views), offsetFrom(PLACE)));
  });
});
