import * as THREE from 'three';

import { createMarkers } from './markers.js';
import { hydrantCard } from './facility-data.js';
import { THEME } from '../theme.js';

const HYDRANT_COLOR = THEME.scene.facilities.hydrant;

export function createHydrantLayer({ hydrants }) {
  const geometry = new THREE.CylinderGeometry(1, 1, 0.96, 14).translate(0, 0.48, 0);
  const material = new THREE.MeshLambertMaterial({ color: HYDRANT_COLOR });
  const markers = createMarkers({ name: 'hydrants', coords: hydrants.map((h) => h.coord), parts: [{ geometry, material }] });
  return {
    id: 'hydrants',
    label: '소화전·급수탑',
    color: HYDRANT_COLOR,
    object3d: markers.object3d,
    count: hydrants.length,
    setMarkerScale: (radii) => markers.setScale(radii.hydrant),
    pick(hit) {
      const i = markers.pickedIndex(hit);
      if (i === null) return null;
      const p = markers.positions[i];
      return { ...hydrantCard(hydrants[i]), at: [p.x, p.z], radius_m: markers.scale() };
    },
  };
}
