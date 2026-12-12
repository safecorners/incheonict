// 시설 마커: 같은 종류는 InstancedMesh 하나(draw call 1회).
// 크기는 카메라 거리에 맞춰 바꾸되, 그 배율을 인스턴스 행렬에 넣어 Raycaster의 instanceId 피킹이 화면과 정확히 맞게 한다.
import * as THREE from 'three';

import { toLocal } from '../geo/project.js';

// geometry는 반경 1 m 기준으로 만든다(배율 = 화면에 보일 반경 m).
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
