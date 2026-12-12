import * as THREE from 'three';

import { createBuildingPicker, buildingCard, rayBoxSpan, buildingSlice } from './building-mesh.js';
import { mergeChunks } from '../data/building-chunk.js';
import { buildWithDeadline } from '../techniques/naive.js';

export const BUILDING_COLOR = '#f5f5f3';
export const BUILDING_SWATCH = '#b9bec6';
const SELECT_COLOR = '#2b2f36';

const toV2 = (ring) => ring.map(([x, z]) => new THREE.Vector2(x, z));
export const triangulate = (contour, holes) => THREE.ShapeUtils.triangulateShape(toV2(contour), holes.map(toV2));

const ignoreRaycast = () => {};
const fullBuilt = (total) => ({ built: total, total, cutoff: null });

function meshFrom({ positions, colors, indices }, material, box) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  if (box) {
    geometry.boundingBox = new THREE.Box3(new THREE.Vector3(box[0], box[1], box[2]), new THREE.Vector3(box[3], box[4], box[5]));
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
  } else {
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.raycast = ignoreRaycast;
  return mesh;
}

function chunkMeshes(chunks, material) {
  const group = new THREE.Group();
  group.name = 'buildings-chunks';
  chunks.forEach((c, k) => {
    const mesh = meshFrom(c, material, c.box);
    mesh.name = `buildings-chunk-${k}`;
    group.add(mesh);
  });
  return { object: group, built: fullBuilt(chunks.reduce((s, c) => s + c.count, 0)) };
}

function mergedMesh(chunks, material) {
  const mesh = meshFrom(mergeChunks(chunks), material, null);
  mesh.name = 'buildings-merged';
  return { object: mesh, built: fullBuilt(chunks.reduce((s, c) => s + c.count, 0)) };
}

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

function buildingMesh(c, i, material) {
  const { first, count, indices } = buildingSlice(c, i);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(c.positions.subarray(3 * first, 3 * (first + count)), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(c.colors.subarray(3 * first, 3 * (first + count)), 3, true));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.raycast = ignoreRaycast;
  return mesh;
}

async function naiveMeshes(chunks, material) {
  const group = new THREE.Group();
  group.name = 'buildings-naive';
  const owners = chunks.flatMap((c, k) => Array.from({ length: c.count }, (_, i) => [k, i]));
  const built = await buildWithDeadline({
    total: owners.length,
    now: () => performance.now(),
    pause: nextTask,
    build(n) {
      const [k, i] = owners[n];
      group.add(buildingMesh(chunks[k], i, material));
    },
  });
  return { object: group, built };
}

const BODIES = { chunk: chunkMeshes, merge: mergedMesh, naive: naiveMeshes };

function createChunkPicking(chunks) {
  const pickers = new Array(chunks.length).fill(null);
  return function raycast(o, dir, far) {
    let best = null;
    chunks.forEach((c, k) => {
      const [x0, y0, z0, x1, y1, z1] = c.box;
      const span = rayBoxSpan(o, dir, [x0, y0, z0], [x1, y1, z1]);
      if (!span || span[0] > (best?.distance ?? far)) return;
      pickers[k] ??= createBuildingPicker(c);
      const hit = pickers[k].raycast(o, dir, best?.distance ?? far);
      if (hit && (!best || hit.distance < best.distance)) best = { ...hit, chunk: k };
    });
    return best;
  };
}

export async function createBuildingLayer(chunks, { mesh: meshMode = 'chunk', attributesOf, count }) {
  const material = new THREE.MeshLambertMaterial({ color: BUILDING_COLOR, vertexColors: true, flatShading: true });
  const body = await BODIES[meshMode](chunks, material);
  const raycastChunks = createChunkPicking(chunks);

  const group = new THREE.Group();
  group.name = 'buildings';
  group.add(body.object);
  group.raycast = (raycaster, intersects) => {
    const { origin: o, direction: dir } = raycaster.ray;
    const hit = raycastChunks([o.x, o.y, o.z], [dir.x, dir.y, dir.z], raycaster.far);
    if (!hit || hit.distance < raycaster.near) return;
    intersects.push({ distance: hit.distance, point: new THREE.Vector3(...hit.point), object: group, building: { chunk: hit.chunk, index: hit.building } });
  };
  const fill = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: SELECT_COLOR, transparent: true, opacity: 0.16, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, depthWrite: false }));
  const edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: SELECT_COLOR }));
  for (const o of [fill, edges]) { o.visible = false; o.raycast = ignoreRaycast; o.renderOrder = 5; group.add(o); }

  function highlight(building) {
    if (building == null) { fill.visible = false; edges.visible = false; return; }
    const c = chunks[building.chunk];
    const sub = c.indices.subarray(c.triStart[building.index] * 3, c.triStart[building.index + 1] * 3);
    const local = new Float32Array(sub.length * 3);
    sub.forEach((v, k) => local.set(c.positions.subarray(3 * v, 3 * v + 3), 3 * k));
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
    count,
    triangleCount: chunks.reduce((s, c) => s + c.triangleCount, 0),
    highlight,
    attributes: (building) => attributesOf(building.chunk)(building.index),
    pick(hit) {
      if (hit.object !== group) return null;
      return { ...buildingCard(attributesOf(hit.building.chunk)(hit.building.index)), building: hit.building };
    },
  };
}
