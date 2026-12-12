import * as THREE from 'three';

import { decodeBuildings } from '../data/decode.js';
import { buildExtrusion, createBuildingPicker, buildingAtTriangle, buildingCard, buildingSlice } from './building-mesh.js';
import { buildWithDeadline } from '../techniques/naive.js';

export const BUILDING_COLOR = '#f5f5f3';
export const BUILDING_SWATCH = '#b9bec6';
const SELECT_COLOR = '#2b2f36';

const toV2 = (ring) => ring.map(([x, z]) => new THREE.Vector2(x, z));
const triangulate = (contour, holes) => THREE.ShapeUtils.triangulateShape(toV2(contour), holes.map(toV2));

const ignoreRaycast = () => {};

function shadeColors(shade) {
  const colors = new Uint8Array(shade.length * 3);
  for (let i = 0; i < shade.length; i++) colors.fill(shade[i], 3 * i, 3 * i + 3);
  return colors;
}

function mergedMesh(g, colors, material) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
  geometry.setIndex(new THREE.BufferAttribute(g.indices, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'buildings-merged';
  mesh.raycast = ignoreRaycast;
  return { object: mesh, built: { built: g.triStart.length - 1, total: g.triStart.length - 1, cutoff: null } };
}

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

async function naiveMeshes(g, d, colors, material) {
  const group = new THREE.Group();
  group.name = 'buildings-naive';
  const built = await buildWithDeadline({
    total: d.count,
    now: () => performance.now(),
    pause: nextTask,
    build(i) {
      const { first, count, indices } = buildingSlice(g, d, i);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(g.positions.subarray(3 * first, 3 * (first + count)), 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(colors.subarray(3 * first, 3 * (first + count)), 3, true));
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      const mesh = new THREE.Mesh(geometry, material);
      mesh.raycast = ignoreRaycast;
      group.add(mesh);
    },
  });
  return { object: group, built };
}

export async function createBuildingLayer(payload, { mesh: meshMode = 'merge' } = {}) {
  const d = decodeBuildings(payload);
  const g = buildExtrusion(d, triangulate);
  const picker = createBuildingPicker(g, d);
  const colors = shadeColors(g.shade);
  const material = new THREE.MeshLambertMaterial({ color: BUILDING_COLOR, vertexColors: true, flatShading: true });
  const body = meshMode === 'naive' ? await naiveMeshes(g, d, colors, material) : mergedMesh(g, colors, material);

  const group = new THREE.Group();
  group.name = 'buildings';
  group.add(body.object);
  group.raycast = (raycaster, intersects) => {
    const { origin: o, direction: dir } = raycaster.ray;
    const hit = picker.raycast([o.x, o.y, o.z], [dir.x, dir.y, dir.z], raycaster.far);
    if (!hit || hit.distance < raycaster.near) return;
    intersects.push({ distance: hit.distance, point: new THREE.Vector3(...hit.point), object: group, faceIndex: hit.faceIndex, buildingIndex: hit.building });
  };
  const fill = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: SELECT_COLOR, transparent: true, opacity: 0.16, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, depthWrite: false }));
  const edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: SELECT_COLOR }));
  for (const o of [fill, edges]) { o.visible = false; o.raycast = () => {}; o.renderOrder = 5; group.add(o); }

  function highlight(i) {
    if (i == null) { fill.visible = false; edges.visible = false; return; }
    const sub = g.indices.subarray(g.triStart[i] * 3, g.triStart[i + 1] * 3);
    const local = new Float32Array(sub.length * 3);
    sub.forEach((v, k) => local.set(g.positions.subarray(3 * v, 3 * v + 3), 3 * k));
    const triangles = new THREE.BufferGeometry();
    triangles.setAttribute('position', new THREE.BufferAttribute(local, 3));
    fill.geometry.dispose();
    fill.geometry = triangles;
    edges.geometry.dispose();
    edges.geometry = new THREE.EdgesGeometry(triangles, 20);
    fill.visible = true;
    edges.visible = true;
  }

  return {
    id: 'buildings',
    label: '건물',
    color: BUILDING_SWATCH,
    object3d: group,
    mode: meshMode,
    built: body.built,
    count: d.count,
    triangleCount: g.triangleCount,
    highlight,
    attributes: (i) => d.attributes(i),
    pick(hit) {
      if (hit.object !== group) return null;
      const i = hit.buildingIndex ?? buildingAtTriangle(g.triStart, hit.faceIndex);
      return { ...buildingCard(d.attributes(i)), buildingIndex: i };
    },
  };
}
