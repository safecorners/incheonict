import * as THREE from 'three';

import { toLocal } from '../geo/project.js';

function raycastOnlyWhileShown(raycaster, intersects) {
  if (this.visible) THREE.InstancedMesh.prototype.raycast.call(this, raycaster, intersects);
}

export function createMarkers({ name, coords, parts }) {
  const group = new THREE.Group();
  group.name = name;
  const positions = coords.map((c) => {
    const [x, z] = toLocal(c);
    return new THREE.Vector3(x, 0, z);
  });
  const meshes = parts.map(({ geometry, material }) => {
    const mesh = new THREE.InstancedMesh(geometry, material, coords.length);
    mesh.name = name;
    mesh.raycast = raycastOnlyWhileShown;
    group.add(mesh);
    return mesh;
  });
  const [{ instanceMatrix: sharedMatrix }] = meshes;
  for (const mesh of meshes) mesh.instanceMatrix = sharedMatrix;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  let current = 0;

  function setScale(radius_m) {
    if (radius_m === current) return false;
    current = radius_m;
    s.set(radius_m, radius_m, radius_m);
    positions.forEach((p, i) => meshes[0].setMatrixAt(i, m.compose(p, q, s)));
    sharedMatrix.needsUpdate = true;
    for (const mesh of meshes) {
      mesh.computeBoundingSphere();
      mesh.computeBoundingBox();
    }
    return true;
  }
  setScale(10);

  return {
    object3d: group,
    meshes,
    positions,
    setScale,
    scale: () => current,
    setShadows(on) {
      for (const mesh of meshes) mesh.castShadow = on;
    },
    pickedIndex: (hit) => (meshes.includes(hit.object) && hit.instanceId != null ? hit.instanceId : null),
  };
}
