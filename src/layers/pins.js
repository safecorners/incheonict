import * as THREE from 'three';

import { THEME } from '../theme.js';

const STEM_RADIUS = 0.17;
const STEM_HEIGHT = 2.2;
const STEM_SIDES = 8;

const STEM_COLOR = THEME.scene.facilities.stem;

const HEADS = {
  ball: () => new THREE.SphereGeometry(0.8, 14, 10),
  block: () => new THREE.BoxGeometry(1.4, 1.4, 1.4),
  roof: () => new THREE.ConeGeometry(1.05, 1.5, 4),
};

export function pinParts(headShape, headMaterial) {
  return [
    { geometry: HEADS[headShape]().translate(0, STEM_HEIGHT + 0.5, 0), material: headMaterial },
    { geometry: new THREE.CylinderGeometry(STEM_RADIUS, STEM_RADIUS, STEM_HEIGHT, STEM_SIDES).translate(0, STEM_HEIGHT / 2, 0), material: new THREE.MeshLambertMaterial({ color: STEM_COLOR }) },
  ];
}
