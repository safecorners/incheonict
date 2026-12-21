import * as THREE from 'three';

import { SKY_LIGHT_PER_HEMISPHERE, WALL_FILL_PER_SKY, skySample, sunSample } from '../techniques/develop.js';
import { fitSunShadow } from '../techniques/shadow.js';
import { aimShadowLight } from './shadow-light.js';

const SKY_SHADOW_MAP_SIZE = 1024;

export function createDevelopLights({ renderer, scene, hemisphere, sunShadow, sunPosition, sunRadius_deg }) {
  const model = { sky: hemisphere.color.clone(), ground: hemisphere.groundColor.clone() };
  const wallFill = new THREE.Color().setRGB(
    model.ground.r + WALL_FILL_PER_SKY * model.sky.r,
    model.ground.g + WALL_FILL_PER_SKY * model.sky.g,
    model.ground.b + WALL_FILL_PER_SKY * model.sky.b,
  );
  const toSun = new THREE.Vector3(...sunPosition).normalize().toArray();
  const sky = new THREE.DirectionalLight(model.sky, hemisphere.intensity * SKY_LIGHT_PER_HEMISPHERE);
  sky.castShadow = true;
  sky.shadow.mapSize.set(SKY_SHADOW_MAP_SIZE, SKY_SHADOW_MAP_SIZE);
  sky.visible = false;
  scene.add(sky);

  return {
    enter() {
      sky.visible = true;
      hemisphere.color.setScalar(0);
      hemisphere.groundColor.copy(wallFill);
    },
    aim(index, view) {
      sunShadow.update({ ...view, sunPosition: sunSample(index, toSun, sunRadius_deg) });
      aimShadowLight(sky, fitSunShadow({ ...view, sunPosition: skySample(index), mapSize: SKY_SHADOW_MAP_SIZE }));
      renderer.shadowMap.needsUpdate = true;
    },
    leave() {
      sky.visible = false;
      hemisphere.color.copy(model.sky);
      hemisphere.groundColor.copy(model.ground);
    },
  };
}
