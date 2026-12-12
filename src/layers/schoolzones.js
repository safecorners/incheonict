import * as THREE from 'three';

import { toLocal } from '../geo/project.js';
import { schoolzoneCard } from './facility-data.js';
import { THEME } from '../theme.js';

const SCHOOLZONE_COLOR = THEME.scene.facilities.schoolzone;
const ORDER = { fill: -41, edge: -40 };

export function createSchoolzoneLayer({ zones }) {
  const group = new THREE.Group();
  group.name = 'schoolzones';
  const flat = (geo) => geo.rotateX(-Math.PI / 2);
  const fill = new THREE.InstancedMesh(
    flat(new THREE.CircleGeometry(1, 48)),
    new THREE.MeshBasicMaterial({ color: SCHOOLZONE_COLOR, transparent: true, ...THEME.materials.schoolzoneFill, depthWrite: false }),
    zones.length,
  );
  const edge = new THREE.InstancedMesh(
    flat(new THREE.RingGeometry(0.975, 1, 64)),
    new THREE.MeshBasicMaterial({ color: SCHOOLZONE_COLOR, transparent: true, ...THEME.materials.schoolzoneLine, depthWrite: false }),
    zones.length,
  );
  fill.renderOrder = ORDER.fill;
  edge.renderOrder = ORDER.edge;
  const excludeFromPicking = () => {};
  edge.raycast = excludeFromPicking;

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
      return { ...schoolzoneCard(z), at: centers[hit.instanceId], radius_m: z.radius_m / 1.3 };
    },
  };
}
