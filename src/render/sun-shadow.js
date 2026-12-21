import * as THREE from 'three';

import { fitSunShadow, SHADOW_MAP_SIZE } from '../techniques/shadow.js';

const PLATE_ORDER = -42;
const ignoreRaycast = () => {};

const sameVector = (a, b) => a.every((v, i) => v === b[i]);
const sameFit = (a, b) => b !== null && a.halfSize_m === b.halfSize_m && sameVector(a.target, b.target) && sameVector(a.sunDirection, b.sunDirection);

function createIlluminancePlate({ center: [x, z], width_m, depth_m }) {
  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(width_m, depth_m).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: new THREE.Color(), blending: THREE.MultiplyBlending, premultipliedAlpha: true, transparent: true, depthWrite: false }),
  );
  plate.name = 'illuminance-plate';
  plate.position.set(x, 0, z);
  plate.receiveShadow = true;
  plate.renderOrder = PLATE_ORDER;
  plate.raycast = ignoreRaycast;
  plate.visible = false;
  return plate;
}

export function createSunShadow({ renderer, sun, casters, ground, plateColorFor }) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  const plate = createIlluminancePlate(ground);
  let enabled = false;
  let fitted = null;
  let stale = false;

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
    plate.material.color.setRGB(...plateColorFor(fit.sunDirection));
  }

  return {
    object3d: plate,
    setEnabled(on) {
      enabled = on;
      fitted = null;
      sun.castShadow = on;
      plate.visible = on;
      casters.setShadows(on);
    },
    setStrength(value) {
      sun.shadow.intensity = value;
    },
    invalidate() {
      stale = true;
    },
    update(view) {
      if (!enabled) return false;
      const fit = fitSunShadow(view);
      const refit = !sameFit(fit, fitted);
      if (refit) {
        fitted = fit;
        aimSun(fit);
      }
      if (refit || stale) renderer.shadowMap.needsUpdate = true;
      stale = false;
      return refit;
    },
  };
}
