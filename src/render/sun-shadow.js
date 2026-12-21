import * as THREE from 'three';

import { fitSunShadow, SHADOW_MAP_SIZE } from '../techniques/shadow.js';
import { THEME } from '../theme.js';

const SHADOW_RECEIVER_ORDER = -42;
const ignoreRaycast = () => {};

const sameVector = (a, b) => a.every((v, i) => v === b[i]);
const sameFit = (a, b) => b !== null && a.halfSize_m === b.halfSize_m && sameVector(a.target, b.target) && sameVector(a.sunDirection, b.sunDirection);

function createShadowReceiver({ center: [x, z], width_m, depth_m }) {
  const receiver = new THREE.Mesh(
    new THREE.PlaneGeometry(width_m, depth_m).rotateX(-Math.PI / 2),
    new THREE.ShadowMaterial({ color: THEME.scene.shadow, transparent: true, ...THEME.materials.shadowReceiver, depthWrite: false }),
  );
  receiver.name = 'shadow-receiver';
  receiver.position.set(x, 0, z);
  receiver.receiveShadow = true;
  receiver.renderOrder = SHADOW_RECEIVER_ORDER;
  receiver.raycast = ignoreRaycast;
  receiver.visible = false;
  return receiver;
}

export function createSunShadow({ renderer, sun, casters, ground }) {
  renderer.shadowMap.enabled = true;
  sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  const receiver = createShadowReceiver(ground);
  let enabled = false;
  let fitted = null;

  function aimSun(fit) {
    sun.position.set(...fit.position);
    sun.target.position.set(...fit.target);
    sun.target.updateMatrixWorld();
    const camera = sun.shadow.camera;
    camera.left = -fit.halfSize_m;
    camera.right = fit.halfSize_m;
    camera.top = fit.halfSize_m;
    camera.bottom = -fit.halfSize_m;
    camera.near = fit.near;
    camera.far = fit.far;
    camera.updateProjectionMatrix();
    sun.shadow.normalBias = fit.normalBias_m;
  }

  return {
    object3d: receiver,
    setEnabled(on) {
      enabled = on;
      fitted = null;
      sun.castShadow = on;
      receiver.visible = on;
      casters.setShadows(on);
    },
    update(view) {
      if (!enabled) return false;
      const fit = fitSunShadow(view);
      if (sameFit(fit, fitted)) return false;
      fitted = fit;
      aimSun(fit);
      return true;
    },
  };
}
