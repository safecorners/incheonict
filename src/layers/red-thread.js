import * as THREE from 'three';

import { toLocal } from '../geo/project.js';
import { drawOverDeveloped } from '../render/view-layers.js';
import { THEME } from '../theme.js';

const THREAD_ORDER = 11;
const THREAD_SIDES = 6;
const THREAD_PER_MARKER = 0.35;
const KNOT_PER_MARKER = 0.9;
const TARGETS = 2;
const UP = new THREE.Vector3(0, 1, 0);

const ignoreRaycast = () => {};

export const NEAREST_NOTICE = '직선거리(도로 거리·출동 시간 아님)';

function nearestAmong(items, nameOf) {
  const places = items.map((item) => ({ name: nameOf(item), at: toLocal(item.coord) }));
  return ([x, z]) => {
    let best = null;
    let bestSquared = Infinity;
    for (const place of places) {
      const dx = place.at[0] - x;
      const dz = place.at[1] - z;
      const squared = dx * dx + dz * dz;
      if (squared >= bestSquared) continue;
      best = place;
      bestSquared = squared;
    }
    return best && { ...best, distance_m: Math.sqrt(bestSquared) };
  };
}

export function createNearest({ hydrants, stations }) {
  const nearestHydrant = nearestAmong(hydrants.filter((h) => h.type === '소화전'), (h) => h.subtype);
  const nearestStation = nearestAmong(stations.filter((s) => s.kind === '안전센터'), (s) => s.name);
  return (from) => ({ hydrant: nearestHydrant(from), station: nearestStation(from) });
}

export function distanceText(distance_m) {
  const whole_m = Math.round(distance_m);
  return whole_m < 1000 ? `${whole_m} m` : `${(distance_m / 1000).toFixed(1)} km`;
}

export function nearestRows({ hydrant, station }) {
  const rowFor = (label, found) => found && [label, [distanceText(found.distance_m), found.name].filter(Boolean).join(' · ')];
  const rows = [rowFor('가까운 소화전', hydrant), rowFor('가까운 119안전센터', station)].filter(Boolean);
  return rows.length ? [...rows, ['거리 기준', NEAREST_NOTICE]] : [];
}

export function threadFrom(from, { hydrant, station }) {
  const to = [hydrant, station].filter(Boolean).map(({ at }) => at);
  return to.length ? { from, to } : null;
}

function placeLine(line, from, to, radius_m) {
  const span = to.map((v, i) => v - from[i]);
  const length_m = Math.hypot(...span);
  line.position.set(...from.map((v, i) => v + span[i] / 2));
  line.quaternion.setFromUnitVectors(UP, new THREE.Vector3(...span.map((v) => v / (length_m || 1))));
  line.scale.set(radius_m, length_m, radius_m);
}

export function createRedThread() {
  const material = new THREE.MeshBasicMaterial({ color: THEME.scene.redThread, depthTest: false, transparent: true });
  const group = new THREE.Group();
  group.name = 'red-threads';
  group.visible = false;
  const made = (name, geometry, count) => Array.from({ length: count }, () => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.renderOrder = THREAD_ORDER;
    mesh.raycast = ignoreRaycast;
    drawOverDeveloped(mesh);
    group.add(mesh);
    return mesh;
  });
  const lines = made('red-thread', new THREE.CylinderGeometry(1, 1, 1, THREAD_SIDES), TARGETS);
  const knots = made('red-knot', new THREE.SphereGeometry(1, 12, 8), 1 + TARGETS);
  let shown = null;
  let marker_m = 1;

  function place() {
    if (!shown) return;
    const ends = shown.to.map(([x, z]) => [x, 0, z]);
    lines.forEach((line, i) => {
      line.visible = i < ends.length;
      if (line.visible) placeLine(line, shown.from, ends[i], marker_m * THREAD_PER_MARKER);
    });
    const tied = [shown.from, ...ends];
    knots.forEach((knot, i) => {
      knot.visible = i < tied.length;
      if (!knot.visible) return;
      knot.position.set(...tied[i]);
      knot.scale.setScalar(marker_m * KNOT_PER_MARKER);
    });
  }

  return {
    object3d: group,
    show(thread) {
      shown = thread;
      group.visible = thread !== null;
      place();
    },
    setMarkerScale(radii) {
      marker_m = radii.shared;
      place();
    },
  };
}
