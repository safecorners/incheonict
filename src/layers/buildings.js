import * as THREE from 'three';

import { createBuildingPicker, buildingCard, rayBoxSpan, buildingSlice, roofOnlyIndices, boxArrays, pickableChunks } from './building-mesh.js';
import { mergeChunks, triangulatorFrom } from '../data/building-chunk.js';
import { buildWithDeadline } from '../techniques/naive.js';
import { createWireStage } from './wire-stage.js';
import { farChunks } from '../techniques/lod.js';

export const BUILDING_COLOR = '#f5f5f3';
export const BUILDING_SWATCH = '#b9bec6';
const WIRE_COLOR = '#7b8594';
const SELECT_COLOR = '#2b2f36';

export const triangulate = triangulatorFrom(THREE);

const ignoreRaycast = () => {};
const fullBuilt = (total) => ({ built: total, total, cutoff: null });
const buildingTotal = (chunks) => chunks.reduce((s, c) => s + c.count, 0);

export const wireUploadBytes = (c) => c.positions.byteLength + c.wire.byteLength;
const faceUploadBytes = (c) => c.colors.byteLength + c.indices.byteLength;

function applyBox(geometry, box) {
  if (!box) {
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return;
  }
  geometry.boundingBox = new THREE.Box3(new THREE.Vector3(box[0], box[1], box[2]), new THREE.Vector3(box[3], box[4], box[5]));
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
}

function meshFrom({ colors, indices }, material, position, box) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  applyBox(geometry, box);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.raycast = ignoreRaycast;
  return mesh;
}

function chunkBody(chunks, material, { queue, positionOf, onChunkShown }) {
  const group = new THREE.Group();
  group.name = 'buildings-chunks';
  const meshes = chunks.map((c, k) => {
    const mesh = meshFrom(c, material, positionOf(k, c), c.box);
    mesh.name = `buildings-chunk-${k}`;
    const show = () => {
      group.add(mesh);
      onChunkShown(k);
    };
    if (queue) queue.push({ bytes: faceUploadBytes(c), run: show });
    else show();
    return mesh;
  });
  const allShown = queue ? queue.drained() : Promise.resolve();
  return { object: group, meshes, done: allShown.then(() => fullBuilt(buildingTotal(chunks))) };
}

function mergedBody(chunks, material, { onShown }) {
  const merged = mergeChunks(chunks);
  const mesh = meshFrom(merged, material, new THREE.BufferAttribute(merged.positions, 3), null);
  mesh.name = 'buildings-merged';
  onShown();
  return { object: mesh, done: Promise.resolve(fullBuilt(buildingTotal(chunks))) };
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

function naiveBody(chunks, material, { onShown, now }) {
  const group = new THREE.Group();
  group.name = 'buildings-naive';
  const owners = chunks.flatMap((c, k) => Array.from({ length: c.count }, (_, i) => [k, i]));
  const done = buildWithDeadline({
    total: owners.length,
    now,
    pause: nextTask,
    build(n) {
      const [k, i] = owners[n];
      group.add(buildingMesh(chunks[k], i, material));
      onShown();
    },
  });
  return { object: group, done };
}

const BODIES = { chunk: chunkBody, merge: mergedBody, naive: naiveBody };

function simplifiedGeometry(shape, c, full) {
  const geometry = new THREE.BufferGeometry();
  if (shape === 'roof') {
    geometry.setAttribute('position', full.getAttribute('position'));
    geometry.setAttribute('color', full.getAttribute('color'));
    geometry.setIndex(new THREE.BufferAttribute(roofOnlyIndices(c.indices), 1));
  } else {
    const box = boxArrays(c);
    geometry.setAttribute('position', new THREE.BufferAttribute(box.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(box.colors, 3, true));
    geometry.setIndex(new THREE.BufferAttribute(box.indices, 1));
  }
  applyBox(geometry, c.box);
  return geometry;
}

function disposeSimplified(mesh, shape) {
  mesh.parent?.remove(mesh);
  if (shape === 'roof') {
    mesh.geometry.deleteAttribute('position');
    mesh.geometry.deleteAttribute('color');
  }
  mesh.geometry.dispose();
}

function createChunkLod(material) {
  let full = null;
  let chunks = [];
  let boxes = [];
  let distance_m = false;
  let shape = 'box';
  let simplified = [];

  function simplifiedMesh(k) {
    if (!simplified[k]) {
      const mesh = new THREE.Mesh(simplifiedGeometry(shape, chunks[k], full[k].geometry), material);
      mesh.name = `buildings-lod-${k}`;
      mesh.raycast = ignoreRaycast;
      full[k].parent.add(mesh);
      simplified[k] = mesh;
    }
    return simplified[k];
  }

  function clearSimplified() {
    simplified.forEach((mesh) => mesh && disposeSimplified(mesh, shape));
    simplified = [];
  }

  return {
    attach(meshes, prepared) {
      full = meshes;
      chunks = prepared;
      boxes = prepared.map((c) => c.box);
    },
    setDistance(value) { distance_m = value; },
    setShape(value) {
      if (value === shape) return;
      clearSimplified();
      shape = value;
    },
    update(eye) {
      if (!full) return;
      const far = farChunks(boxes, [eye.x, eye.y, eye.z], distance_m);
      for (let k = 0; k < full.length; k++) {
        const simplify = far[k] === 1;
        full[k].visible = !simplify;
        if (simplify) simplifiedMesh(k).visible = true;
        else if (simplified[k]) simplified[k].visible = false;
      }
    },
  };
}

function createChunkPicking(chunks) {
  const pickers = new Array(chunks.length).fill(null);
  return function raycast(o, dir, far) {
    let best = null;
    chunks.forEach((c, k) => {
      if (!c.count) return;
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

export function createBuildingLayer({ mesh: meshMode = 'chunk', attributesOf, count, chunkCount, now = () => performance.now() }) {
  const material = new THREE.MeshLambertMaterial({ color: BUILDING_COLOR, vertexColors: true, flatShading: true });
  const wireMaterial = new THREE.LineBasicMaterial({ color: WIRE_COLOR });
  const facesSharePositions = meshMode === 'chunk';
  const positionAttributes = new Array(chunkCount).fill(null);
  const positionOf = (k, c) => (positionAttributes[k] ??= new THREE.BufferAttribute(c.positions, 3));
  let chunks = [];
  let raycastChunks = () => null;

  const group = new THREE.Group();
  group.name = 'buildings';
  group.raycast = (raycaster, intersects) => {
    const { origin: o, direction: dir } = raycaster.ray;
    const hit = raycastChunks([o.x, o.y, o.z], [dir.x, dir.y, dir.z], raycaster.far);
    if (!hit || hit.distance < raycaster.near) return;
    intersects.push({ distance: hit.distance, point: new THREE.Vector3(...hit.point), object: group, building: { chunk: hit.chunk, index: hit.building } });
  };
  const selectFill = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: SELECT_COLOR, transparent: true, opacity: 0.16, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, depthWrite: false }));
  const selectEdges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: SELECT_COLOR }));
  for (const o of [selectFill, selectEdges]) { o.visible = false; o.raycast = ignoreRaycast; o.renderOrder = 5; group.add(o); }

  const lod = createChunkLod(material);
  const wires = createWireStage({
    attach(k, c) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', positionOf(k, c));
      geometry.setIndex(new THREE.BufferAttribute(c.wire, 1));
      applyBox(geometry, c.box);
      const wire = new THREE.LineSegments(geometry, wireMaterial);
      wire.name = `buildings-wire-${k}`;
      wire.raycast = ignoreRaycast;
      group.add(wire);
      return wire;
    },
    detach(wire) {
      group.remove(wire);
      if (facesSharePositions) wire.geometry.deleteAttribute('position');
      wire.geometry.dispose();
    },
  });

  function highlight(building) {
    if (building == null) { selectFill.visible = false; selectEdges.visible = false; return; }
    const c = chunks[building.chunk];
    const sub = c.indices.subarray(c.triStart[building.index] * 3, c.triStart[building.index + 1] * 3);
    const local = new Float32Array(sub.length * 3);
    sub.forEach((v, k) => local.set(c.positions.subarray(3 * v, 3 * v + 3), 3 * k));
    const triangles = new THREE.BufferGeometry();
    triangles.setAttribute('position', new THREE.BufferAttribute(local, 3));
    selectFill.geometry.dispose();
    selectFill.geometry = triangles;
    selectEdges.geometry.dispose();
    selectEdges.geometry = new THREE.EdgesGeometry(triangles, 20);
    selectFill.visible = true;
    selectEdges.visible = true;
  }

  const layer = {
    id: 'buildings',
    label: '건물',
    color: BUILDING_SWATCH,
    object3d: group,
    mode: meshMode,
    built: null,
    count,
    triangleCount: 0,
    highlight,
    attributes: (building) => attributesOf(building.chunk)(building.index),
    pick(hit) {
      if (hit.object !== group) return null;
      return { ...buildingCard(attributesOf(hit.building.chunk)(hit.building.index)), building: hit.building };
    },
    showWire: (k, c) => wires.show(k, c),
    setLod: (distance_m) => lod.setDistance(distance_m),
    setLodShape: (shape) => lod.setShape(shape),
    updateLod: (eye) => lod.update(eye),
    async fill(prepared, { queue = null, onFirstFace = () => {} } = {}) {
      chunks = prepared;
      layer.triangleCount = prepared.reduce((s, c) => s + c.triangleCount, 0);
      let faceShown = false;
      const onShown = () => {
        if (faceShown) return;
        faceShown = true;
        onFirstFace();
      };
      const body = BODIES[meshMode](prepared, material, {
        queue,
        positionOf,
        now,
        onShown,
        onChunkShown: (k) => { wires.drop(k); onShown(); },
      });
      group.add(body.object);
      layer.built = await body.done;
      raycastChunks = createChunkPicking(pickableChunks(prepared, layer.built.built));
      if (body.meshes) lod.attach(body.meshes, prepared);
      wires.close();
      return layer.built;
    },
  };
  return layer;
}
