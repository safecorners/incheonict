import * as THREE from 'three';

import { createMarkers } from './markers.js';
import { pinParts } from './pins.js';
import { schoolzoneCard, schoolzoneSignRadius } from './facility-data.js';
import { CHILDREN } from './layer-mode.js';
import { drawOverDeveloped } from '../render/view-layers.js';
import { THEME } from '../theme.js';

const COLORS = THEME.scene.facilities;
const POOL_ORDER = -41;
const POOL_SIDES = 96;

const ignoreRaycast = () => {};

const poolMaterial = () => new THREE.MeshBasicMaterial({
  color: THEME.scene.schoolzonePool,
  blending: THREE.CustomBlending,
  blendEquation: THREE.MinEquation,
  transparent: true,
  depthWrite: false,
});

function createPools(centers, radii_m) {
  const geometry = new THREE.CircleGeometry(1, POOL_SIDES).rotateX(-Math.PI / 2);
  const material = poolMaterial();
  const all = new THREE.InstancedMesh(geometry, material, centers.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  centers.forEach((center, i) => all.setMatrixAt(i, m.compose(center, q, new THREE.Vector3(radii_m[i], 1, radii_m[i]))));
  all.computeBoundingSphere();
  const one = new THREE.Mesh(geometry, material);
  all.name = 'schoolzone-pools';
  one.name = 'schoolzone-pool-selected';
  for (const pool of [all, one]) {
    pool.renderOrder = POOL_ORDER;
    pool.raycast = ignoreRaycast;
    pool.visible = false;
  }
  drawOverDeveloped(one);
  return {
    meshes: [all, one],
    showAll(on) { all.visible = on; },
    showOne(i) {
      one.visible = i !== null;
      if (i === null) return;
      one.position.set(centers[i].x, 0, centers[i].z);
      one.scale.set(radii_m[i], 1, radii_m[i]);
    },
  };
}

export function createSchoolzoneLayer({ zones }) {
  const group = new THREE.Group();
  group.name = 'schoolzones';
  const paper = new THREE.MeshLambertMaterial({ color: COLORS.paper });
  const colored = new THREE.MeshLambertMaterial({ color: COLORS.schoolzone });
  const signs = createMarkers({ name: 'schoolzone-signs', coords: zones.map((z) => z.coord), parts: pinParts('roof', paper) });
  const [head] = signs.meshes;
  const pools = createPools(signs.positions, zones.map((z) => z.radius_m));
  group.add(signs.object3d, ...pools.meshes);

  return {
    id: 'schoolzones',
    label: '어린이보호구역',
    color: COLORS.schoolzone,
    object3d: group,
    count: zones.length,
    setMarkerScale: (radii) => signs.setScale(schoolzoneSignRadius(radii.shared)),
    setShadows: (on) => signs.setShadows(on),
    setMode(mode) {
      pools.showAll(mode === CHILDREN);
      head.material = mode === CHILDREN ? colored : paper;
    },
    showSelection: (card) => pools.showOne(card?.schoolzone ?? null),
    pick(hit) {
      const i = signs.pickedIndex(hit);
      if (i === null) return null;
      const { x, z } = signs.positions[i];
      return { ...schoolzoneCard(zones[i]), at: [x, z], radius_m: signs.scale(), schoolzone: i };
    },
  };
}
