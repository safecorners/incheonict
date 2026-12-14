import * as THREE from 'three';

import { createMarkers } from './markers.js';
import { hydrantCard } from './facility-data.js';
import { THEME } from '../theme.js';

const HYDRANT_COLOR = THEME.scene.facilities.hydrant;

export function createHydrantLayer({ hydrants }) {
  const geometry = new THREE.CylinderGeometry(1, 1, 1.6, 14).translate(0, 0.8, 0);
  const material = new THREE.MeshLambertMaterial({ color: HYDRANT_COLOR });
  const markers = createMarkers({ name: 'hydrants', coords: hydrants.map((h) => h.coord), geometry, material, heightScale: 0.6 });
  return {
    id: 'hydrants',
    label: '소화전·급수탑',
    color: HYDRANT_COLOR,
    object3d: markers.mesh,
    count: hydrants.length,
    setMarkerScale: (radii) => markers.setScale(radii.hydrant),
    pick(hit) {
      if (hit.object !== markers.mesh || hit.instanceId == null) return null;
      const p = markers.positions[hit.instanceId];
      return { ...hydrantCard(hydrants[hit.instanceId]), at: [p.x, p.z], radius_m: markers.scale() };
    },
  };
}
