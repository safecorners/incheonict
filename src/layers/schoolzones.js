import * as THREE from 'three';

import { createMarkers } from './markers.js';
import { pinParts } from './pins.js';
import { schoolzoneCard, schoolzoneSignRadius } from './facility-data.js';
import { THEME } from '../theme.js';

const COLORS = THEME.scene.facilities;

export function createSchoolzoneLayer({ zones }) {
  const group = new THREE.Group();
  group.name = 'schoolzones';
  const paper = new THREE.MeshLambertMaterial({ color: COLORS.paper });
  const signs = createMarkers({ name: 'schoolzone-signs', coords: zones.map((z) => z.coord), parts: pinParts('roof', paper) });
  group.add(signs.object3d);

  return {
    id: 'schoolzones',
    label: '어린이보호구역',
    color: COLORS.schoolzone,
    object3d: group,
    count: zones.length,
    setMarkerScale: (radii) => signs.setScale(schoolzoneSignRadius(radii.shared)),
    pick(hit) {
      const i = signs.pickedIndex(hit);
      if (i === null) return null;
      const { x, z } = signs.positions[i];
      return { ...schoolzoneCard(zones[i]), at: [x, z], radius_m: signs.scale() };
    },
  };
}
