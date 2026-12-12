import * as THREE from 'three';

import { toLocal } from '../geo/project.js';

export function createMarkers({ name, coords, geometry, material, heightScale = 1 }) {
  const mesh = new THREE.InstancedMesh(geometry, material, coords.length);
  mesh.name = name;
  const positions = coords.map((c) => {
    const [x, z] = toLocal(c);
    return new THREE.Vector3(x, 0, z);
  });
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  let current = 0;

  function setScale(radius_m) {
    if (radius_m === current) return;
    current = radius_m;
    s.set(radius_m, radius_m * heightScale, radius_m);
    for (let i = 0; i < positions.length; i++) mesh.setMatrixAt(i, m.compose(positions[i], q, s));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.computeBoundingBox?.();
  }
  setScale(10);

  return { mesh, positions, setScale, scale: () => current };
}
