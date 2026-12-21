import * as THREE from 'three';

import { createMarkers } from './markers.js';
import { pinParts } from './pins.js';
import { stationCard, stationMarkerRadius } from './facility-data.js';
import { THEME } from '../theme.js';

const STATION_COLOR = THEME.scene.facilities.station;

export function createStationLayer({ stations }) {
  const group = new THREE.Group();
  group.name = 'stations';
  const material = new THREE.MeshLambertMaterial({ color: STATION_COLOR });
  const parts = [
    { kind: '소방서', head: 'block' },
    { kind: '안전센터', head: 'ball' },
  ].map((p) => {
    const items = stations.filter((s) => s.kind === p.kind);
    const markers = createMarkers({ name: `stations-${p.kind}`, coords: items.map((s) => s.coord), parts: pinParts(p.head, material) });
    group.add(markers.object3d);
    return { ...p, items, markers };
  });

  return {
    id: 'stations',
    label: '소방서·안전센터',
    color: STATION_COLOR,
    object3d: group,
    count: stations.length,
    countByKind: Object.fromEntries(parts.map((p) => [p.kind, p.items.length])),
    setMarkerScale: (radii) => parts.map((p) => p.markers.setScale(stationMarkerRadius(radii.shared))).some(Boolean),
    setShadows(on) { for (const p of parts) p.markers.setShadows(on); },
    pick(hit) {
      const part = parts.find((p) => p.markers.pickedIndex(hit) !== null);
      if (!part) return null;
      const pos = part.markers.positions[hit.instanceId];
      return { ...stationCard(part.items[hit.instanceId]), at: [pos.x, pos.z], radius_m: part.markers.scale() };
    },
  };
}
