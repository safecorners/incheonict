// 소화전·급수탑 레이어: 진한 파랑 짧은 기둥. 레이어 공통 인터페이스 { id, label, color, object3d, count, pick, setMarkerScale }.
import * as THREE from 'three';

import { createMarkers } from './markers.js';
import { hydrantCard } from './facility-data.js';

export const HYDRANT_COLOR = '#1f5fbf';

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
    setMarkerScale: markers.setScale,
    pick(hit) {
      if (hit.object !== markers.mesh || hit.instanceId == null) return null;
      const p = markers.positions[hit.instanceId];
      return { ...hydrantCard(hydrants[hit.instanceId]), at: [p.x, p.z], radius_m: markers.scale() };
    },
  };
}
