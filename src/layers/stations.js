import * as THREE from 'three';

import { createMarkers } from './markers.js';
import { stationCard, stationMarkerRadius } from './facility-data.js';
import { THEME } from '../theme.js';

const STATION_COLOR = THEME.scene.facilities.station;

export function createStationLayer({ stations }) {
  const group = new THREE.Group();
  group.name = 'stations';
  const material = new THREE.MeshLambertMaterial({ color: STATION_COLOR });
  const parts = [
    { kind: '소방서', geometry: new THREE.BoxGeometry(1.7, 3.2, 1.7).translate(0, 1.6, 0) },
    { kind: '안전센터', geometry: new THREE.CylinderGeometry(1, 1, 2.4, 20).translate(0, 1.2, 0) },
  ].map((p) => {
    const items = stations.filter((s) => s.kind === p.kind);
    const markers = createMarkers({ name: `stations-${p.kind}`, coords: items.map((s) => s.coord), geometry: p.geometry, material });
    group.add(markers.mesh);
    return { ...p, items, markers };
  });

  return {
    id: 'stations',
    label: '소방서·안전센터',
    color: STATION_COLOR,
    object3d: group,
    count: stations.length,
    countByKind: Object.fromEntries(parts.map((p) => [p.kind, p.items.length])),
    setMarkerScale(radii) { for (const p of parts) p.markers.setScale(stationMarkerRadius(radii.shared)); },
    pick(hit) {
      const part = parts.find((p) => p.markers.mesh === hit.object);
      if (!part || hit.instanceId == null) return null;
      const pos = part.markers.positions[hit.instanceId];
      return { ...stationCard(part.items[hit.instanceId]), at: [pos.x, pos.z], radius_m: part.markers.scale() };
    },
  };
}
