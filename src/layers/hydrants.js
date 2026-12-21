import * as THREE from 'three';

import { createMarkers } from './markers.js';
import { pinParts } from './pins.js';
import { hydrantCard, QUIET_HYDRANT_DISTANCE_M } from './facility-data.js';
import { FIRE, MODEL } from './layer-mode.js';
import { THEME } from '../theme.js';

const COLORS = THEME.scene.facilities;

export function createHydrantLayer({ hydrants }) {
  const group = new THREE.Group();
  group.name = 'hydrants';
  const paper = new THREE.MeshLambertMaterial({ color: COLORS.paper });
  const colored = new THREE.MeshLambertMaterial({ color: COLORS.hydrant });
  const markers = createMarkers({ name: 'hydrant-pins', coords: hydrants.map((h) => h.coord), parts: pinParts('ball', paper) });
  const [head] = markers.meshes;
  group.add(markers.object3d);
  let mode = MODEL;
  let distance_m = 0;

  function applyVisibility() {
    const shown = mode === FIRE || distance_m <= QUIET_HYDRANT_DISTANCE_M;
    if (shown === head.visible) return false;
    for (const mesh of markers.meshes) mesh.visible = shown;
    return true;
  }

  return {
    id: 'hydrants',
    label: '소화전·급수탑',
    color: COLORS.hydrant,
    object3d: group,
    count: hydrants.length,
    setMarkerScale: (radii) => markers.setScale(radii.hydrant),
    setShadows: (on) => markers.setShadows(on),
    setMode(next) {
      mode = next;
      head.material = mode === FIRE ? colored : paper;
      applyVisibility();
    },
    setViewDistance(next_m) {
      distance_m = next_m;
      return applyVisibility();
    },
    pick(hit) {
      const i = markers.pickedIndex(hit);
      if (i === null) return null;
      const p = markers.positions[i];
      return { ...hydrantCard(hydrants[i]), at: [p.x, p.z], radius_m: markers.scale() };
    },
  };
}
