import * as THREE from 'three';

import {
  ISO_TURN_MS, bearingOf, effectiveDistance, groundShift, isoCameraDepth, isoFrustum, isoOffset, isoTurnAt, isoZoomFor,
  nearestIsoBearing, perspectiveAfterIso, pointToward, startIsoTurn,
} from '../camera-fit.js';

const PERSPECTIVE = 'perspective';
const ISO = 'iso';
const GROUND_TOLERANCE_M = 1e-6;

const xyz = (v) => [v.x, v.y, v.z];
const minus = (a, b) => a.map((v, i) => v - b[i]);
const plus = (a, b) => a.map((v, i) => v + b[i]);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const tanHalfFov = (fov_deg) => Math.tan((fov_deg * Math.PI) / 360);

function createIsoCamera({ perspective, createControls, fitDistance_m, turnDuration_ms }) {
  const fov_deg = perspective.camera.fov;
  const halfHeight_m = fitDistance_m * tanHalfFov(fov_deg);
  const [minDistance_m, maxDistance_m] = [perspective.controls.minDistance, perspective.controls.maxDistance];
  const frustum = isoFrustum(halfHeight_m, perspective.camera.aspect);
  let depth = isoCameraDepth(halfHeight_m);
  let depthFitZoom = null;
  const camera = new THREE.OrthographicCamera(frustum.left, frustum.right, frustum.top, frustum.bottom, depth.near, depth.far);
  const controls = createControls(camera);
  controls.enableRotate = false;
  controls.screenSpacePanning = true;
  controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
  controls.enableDamping = true;
  controls.minZoom = isoZoomFor(maxDistance_m, frustum, fov_deg);
  controls.maxZoom = isoZoomFor(minDistance_m, frustum, fov_deg);
  controls.enabled = false;
  let bearing_deg = nearestIsoBearing(0);
  let enteredAt_deg = bearing_deg;
  let turning = null;

  const target = () => xyz(controls.target);
  const distance_m = () => effectiveDistance(camera, fov_deg);

  function aim(bearing) {
    const at = target();
    camera.position.set(...plus(at, isoOffset(depth.distance_m, bearing)));
    camera.lookAt(...at);
  }

  function fitDepthToZoom() {
    if (camera.zoom === depthFitZoom) return;
    depthFitZoom = camera.zoom;
    depth = isoCameraDepth(halfHeight_m / camera.zoom);
    camera.near = depth.near;
    camera.far = depth.far;
    camera.updateProjectionMatrix();
    aim(bearing_deg);
  }

  function keepTargetOnGround() {
    const at = target();
    if (Math.abs(at[1]) < GROUND_TOLERANCE_M) return;
    const shift = groundShift(at, minus(at, xyz(camera.position)));
    controls.target.set(...plus(at, shift));
    camera.position.set(...plus(xyz(camera.position), shift));
  }

  return {
    camera,
    controls,
    get bearing_deg() { return bearing_deg; },
    get turned_deg() { return bearing_deg - enteredAt_deg; },
    distance_m,
    enter({ at, distance: viewDistance_m, bearing }) {
      camera.layers.mask = perspective.camera.layers.mask;
      bearing_deg = nearestIsoBearing(bearing);
      enteredAt_deg = bearing_deg;
      turning = null;
      camera.zoom = clamp(isoZoomFor(viewDistance_m, camera, fov_deg), controls.minZoom, controls.maxZoom);
      depthFitZoom = null;
      controls.target.set(...at);
      fitDepthToZoom();
      controls.update();
    },
    turn(turn, now_ms) {
      turning = startIsoTurn({ bearing_deg, turning, now_ms }, turn, turnDuration_ms);
    },
    update(now_ms) {
      if (turning) {
        const at = isoTurnAt(turning, now_ms, turnDuration_ms);
        bearing_deg = at.bearing_deg;
        if (at.done) turning = null;
        aim(bearing_deg);
      }
      controls.update();
      keepTargetOnGround();
      fitDepthToZoom();
    },
    lodEye() {
      const [x, y, z] = pointToward(target(), xyz(camera.position), distance_m());
      return { x, y, z };
    },
    resize(aspect) {
      Object.assign(camera, isoFrustum(halfHeight_m, aspect));
      camera.updateProjectionMatrix();
    },
  };
}

export function createCameraViews({ camera, controls, iso = null, onModeChange = () => {} }) {
  const perspective = { camera, controls };
  let isoCamera = null;
  let mode = PERSPECTIVE;
  let leftPerspectiveOffset = null;

  const perspectiveDistance = () => camera.position.distanceTo(controls.target);
  const ensureIso = () => (isoCamera ??= createIsoCamera({ perspective, turnDuration_ms: ISO_TURN_MS, ...iso }));

  function enterIso() {
    const view = ensureIso();
    const at = xyz(controls.target);
    leftPerspectiveOffset = minus(xyz(camera.position), at);
    controls.enabled = false;
    view.enter({ at, distance: perspectiveDistance(), bearing: bearingOf(leftPerspectiveOffset) });
    view.controls.enabled = true;
  }

  function leaveIso() {
    const at = xyz(isoCamera.controls.target);
    const distance_m = clamp(isoCamera.distance_m(), controls.minDistance, controls.maxDistance);
    isoCamera.controls.enabled = false;
    camera.position.set(...perspectiveAfterIso({ target: at, distance_m, previousOffset: leftPerspectiveOffset, turned_deg: isoCamera.turned_deg }));
    controls.target.set(...at);
    controls.enabled = true;
    controls.update();
  }

  const active = () => (mode === ISO ? isoCamera : null);

  const views = {
    get mode() { return mode; },
    get camera() { return active()?.camera ?? camera; },
    get controls() { return active()?.controls ?? controls; },
    modes: iso ? [PERSPECTIVE, ISO] : [PERSPECTIVE],
    bearing: () => active()?.bearing_deg ?? bearingOf(minus(xyz(camera.position), xyz(controls.target))),
    distance_m: () => active()?.distance_m() ?? perspectiveDistance(),
    lodEye: () => active()?.lodEye() ?? camera.position,
    setMode(next) {
      if (next === mode || !(next === PERSPECTIVE || (next === ISO && iso))) return false;
      if (next === ISO) enterIso(); else leaveIso();
      mode = next;
      onModeChange(mode, views.camera);
      return true;
    },
    turn(turn, now_ms) {
      active()?.turn(turn, now_ms);
    },
    goTo({ target, position }) {
      camera.position.set(...position);
      controls.target.set(...target);
      if (mode === ISO) enterIso();
      else controls.update();
    },
    update(elapsed_s, now_ms) {
      const view = active();
      if (view) view.update(now_ms);
      else controls.update(elapsed_s);
    },
    resize(aspect) {
      isoCamera?.resize(aspect);
    },
  };
  return views;
}
