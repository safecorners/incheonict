// 어린이보호구역 레이어: 앰버 반투명 원(실제 반경, 기본 300 m)과 테두리. InstancedMesh 2개(draw call 2회).
// 지면(y = 0)에 붙어 있다. 바탕 지도는 깊이를 쓰지 않으므로 깊이 검사만 켜 두면 z-fighting 없이 도로·경계 위에 그려지고,
// 깊이를 쓰는 시설 마커(이후 건물)에는 가려진다. 반투명이라 불투명 마커보다 나중에 그려지기 때문이다.
import * as THREE from 'three';

import { toLocal } from '../geo/project.js';
import { schoolzoneCard } from './facility-data.js';

export const SCHOOLZONE_COLOR = '#e89a00';
const ORDER = { fill: -41, edge: -40 };

export function createSchoolzoneLayer({ zones }) {
  const group = new THREE.Group();
  group.name = 'schoolzones';
  const flat = (geo) => geo.rotateX(-Math.PI / 2);
  const fill = new THREE.InstancedMesh(
    flat(new THREE.CircleGeometry(1, 48)),
    new THREE.MeshBasicMaterial({ color: SCHOOLZONE_COLOR, transparent: true, opacity: 0.16, depthWrite: false }),
    zones.length,
  );
  const edge = new THREE.InstancedMesh(
    flat(new THREE.RingGeometry(0.975, 1, 64)),
    new THREE.MeshBasicMaterial({ color: SCHOOLZONE_COLOR, transparent: true, opacity: 0.85, depthWrite: false }),
    zones.length,
  );
  fill.renderOrder = ORDER.fill;
  edge.renderOrder = ORDER.edge;
  edge.raycast = () => {}; // 피킹은 채움 원으로만

  const centers = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  zones.forEach((z, i) => {
    const [x, zz] = toLocal(z.coord);
    centers.push([x, zz]);
    m.compose(new THREE.Vector3(x, 0, zz), q, new THREE.Vector3(z.radius_m, 1, z.radius_m));
    fill.setMatrixAt(i, m);
    edge.setMatrixAt(i, m);
  });
  fill.computeBoundingSphere();
  edge.computeBoundingSphere();
  group.add(fill, edge);

  return {
    id: 'schoolzones',
    label: '어린이보호구역',
    color: SCHOOLZONE_COLOR,
    object3d: group,
    count: zones.length,
    pick(hit) {
      if (hit.object !== fill || hit.instanceId == null) return null;
      const z = zones[hit.instanceId];
      // 선택 고리(반경 1.35~1.75배)가 구역 테두리 바로 바깥에 오도록
      return { ...schoolzoneCard(z), at: centers[hit.instanceId], radius_m: z.radius_m / 1.3 };
    },
  };
}
