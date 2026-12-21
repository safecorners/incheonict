import * as THREE from 'three';

import { createBuildingPicker, buildingCard, rayBoxSpan, buildingSlice, roofOnlyIndices, boxArrays, pickableChunks } from './building-mesh.js';
import { mergeChunks, triangulatorFrom } from '../data/building-chunk.js';
import { buildWithDeadline } from '../techniques/naive.js';
import { createPencilLines, createWireStage } from './wire-stage.js';
import { createBuildingSurface } from './building-surface.js';
import { CODE_BYTES, countByYear, readSurfaceCode } from './surface-code.js';
import { heightShare } from './growth.js';
import { nearestRows, threadFrom } from './red-thread.js';
import { farChunks } from '../techniques/lod.js';
import { reliefScale } from '../techniques/relief.js';
import { drawOverDeveloped } from '../render/view-layers.js';
import { THEME } from '../theme.js';

const COLORS = THEME.scene.buildings;

export const triangulate = triangulatorFrom(THREE);

const SURFACE_CODE = 'surfaceCode';
const codeAttribute = (codes) => new THREE.BufferAttribute(codes, CODE_BYTES);

const ignoreRaycast = () => {};
const fullBuilt = (total) => ({ built: total, total, cutoff: null });
const buildingTotal = (chunks) => chunks.reduce((s, c) => s + c.count, 0);

export const wireUploadBytes = (c) => c.positions.byteLength + c.wire.byteLength;
const faceUploadBytes = (c) => c.codes.byteLength + c.indices.byteLength;

function applyBox(geometry, box) {
  if (!box) {
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return;
  }
  geometry.boundingBox = new THREE.Box3(new THREE.Vector3(box[0], box[1], box[2]), new THREE.Vector3(box[3], box[4], box[5]));
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
}

function createFaceMeshes({ paper, depth, matchPixelRatio }) {
  const made = new Set();
  let shadows = false;
  const applyShadows = (mesh) => {
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
  };
  return {
    make(geometry) {
      const mesh = new THREE.Mesh(geometry, paper);
      mesh.customDepthMaterial = depth;
      mesh.onBeforeRender = matchPixelRatio;
      mesh.raycast = ignoreRaycast;
      applyShadows(mesh);
      made.add(mesh);
      return mesh;
    },
    forget: (mesh) => made.delete(mesh),
    setShadows(on) {
      shadows = on;
      made.forEach(applyShadows);
    },
  };
}

function meshFrom({ codes, indices }, faces, position, box) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position);
  geometry.setAttribute(SURFACE_CODE, codeAttribute(codes));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  applyBox(geometry, box);
  return faces.make(geometry);
}

function chunkBody(chunks, faces, { queue, positionOf, onChunkShown }) {
  const group = new THREE.Group();
  group.name = 'buildings-chunks';
  const meshes = chunks.map((c, k) => {
    const mesh = meshFrom(c, faces, positionOf(k, c), c.box);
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

function mergedBody(chunks, faces, { onShown }) {
  const merged = mergeChunks(chunks);
  const mesh = meshFrom(merged, faces, new THREE.BufferAttribute(merged.positions, 3), null);
  mesh.name = 'buildings-merged';
  onShown();
  return { object: mesh, done: Promise.resolve(fullBuilt(buildingTotal(chunks))) };
}

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

function buildingMesh(c, i, faces) {
  const { first, count, indices } = buildingSlice(c, i);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(c.positions.subarray(3 * first, 3 * (first + count)), 3));
  geometry.setAttribute(SURFACE_CODE, codeAttribute(c.codes.subarray(CODE_BYTES * first, CODE_BYTES * (first + count))));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return faces.make(geometry);
}

function naiveBody(chunks, faces, { onShown, now }) {
  const group = new THREE.Group();
  group.name = 'buildings-naive';
  const owners = chunks.flatMap((c, k) => Array.from({ length: c.count }, (_, i) => [k, i]));
  const done = buildWithDeadline({
    total: owners.length,
    now,
    pause: nextTask,
    build(n) {
      const [k, i] = owners[n];
      group.add(buildingMesh(chunks[k], i, faces));
      onShown();
    },
  });
  return { object: group, done };
}

const BODIES = { chunk: chunkBody, merge: mergedBody, naive: naiveBody };
const SHARED_WITH_FULL = ['position', SURFACE_CODE];

function simplifiedGeometry(shape, c, full) {
  const geometry = new THREE.BufferGeometry();
  if (shape === 'roof') {
    for (const name of SHARED_WITH_FULL) geometry.setAttribute(name, full.getAttribute(name));
    geometry.setIndex(new THREE.BufferAttribute(roofOnlyIndices(c.indices), 1));
  } else {
    const box = boxArrays(c);
    geometry.setAttribute('position', new THREE.BufferAttribute(box.positions, 3));
    geometry.setAttribute(SURFACE_CODE, codeAttribute(box.codes));
    geometry.setIndex(new THREE.BufferAttribute(box.indices, 1));
  }
  applyBox(geometry, c.box);
  return geometry;
}

function disposeSimplified(mesh, shape) {
  mesh.parent?.remove(mesh);
  if (shape === 'roof') for (const name of SHARED_WITH_FULL) mesh.geometry.deleteAttribute(name);
  mesh.geometry.dispose();
}

function createChunkLod(faces) {
  let full = null;
  let chunks = [];
  let boxes = [];
  let distance_m = false;
  let shape = 'box';
  let simplified = [];
  let simplifiedDiscarded = false;

  function simplifiedMesh(k) {
    if (!simplified[k]) {
      const mesh = faces.make(simplifiedGeometry(shape, chunks[k], full[k].geometry));
      mesh.name = `buildings-lod-${k}`;
      full[k].parent.add(mesh);
      simplified[k] = mesh;
    }
    return simplified[k];
  }

  function clearSimplified() {
    for (const mesh of simplified) {
      if (!mesh) continue;
      faces.forget(mesh);
      disposeSimplified(mesh, shape);
    }
    simplifiedDiscarded ||= simplified.some(Boolean);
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
    update(eye, matters) {
      if (!full) return false;
      const far = farChunks(boxes, [eye.x, eye.y, eye.z], distance_m);
      let changed = simplifiedDiscarded;
      simplifiedDiscarded = false;
      for (let k = 0; k < full.length; k++) {
        const simplify = far[k] === 1;
        changed ||= full[k].visible === simplify && matters(boxes[k]);
        full[k].visible = !simplify;
        if (simplify) simplifiedMesh(k).visible = true;
        else if (simplified[k]) simplified[k].visible = false;
      }
      return changed;
    },
  };
}

function createPencil(group, { pencil, pencilReach_m }) {
  let meshes = [];
  let chunks = [];
  let boxes = [];
  let enabled = true;
  const lines = createPencilLines({
    reach_m: pencilReach_m,
    attach(k) {
      const geometry = new THREE.BufferGeometry();
      for (const name of SHARED_WITH_FULL) geometry.setAttribute(name, meshes[k].geometry.getAttribute(name));
      geometry.setIndex(new THREE.BufferAttribute(chunks[k].wire, 1));
      geometry.setDrawRange(0, chunks[k].pencilCount);
      applyBox(geometry, chunks[k].box);
      const line = new THREE.LineSegments(geometry, pencil);
      line.name = `buildings-pencil-${k}`;
      line.raycast = ignoreRaycast;
      group.add(line);
      return line;
    },
    detach(line) {
      group.remove(line);
      for (const name of SHARED_WITH_FULL) line.geometry.deleteAttribute(name);
      line.geometry.dispose();
    },
  });
  return {
    attach(full, prepared) {
      meshes = full;
      chunks = prepared;
      boxes = prepared.map((c) => c.box);
    },
    setEnabled(on) { enabled = on; },
    update: ({ x, y, z }) => lines.update(boxes, [x, y, z], (k) => enabled && meshes[k].visible && chunks[k].wire !== undefined),
  };
}

function createChunkPicking(chunks, shareOf) {
  const pickers = new Array(chunks.length).fill(null);
  return function raycast(o, dir, far) {
    let best = null;
    chunks.forEach((c, k) => {
      if (!c.count) return;
      const [x0, y0, z0, x1, y1, z1] = c.box;
      const span = rayBoxSpan(o, dir, [x0, y0, z0], [x1, y1, z1]);
      if (!span || span[0] > (best?.distance ?? far)) return;
      pickers[k] ??= createBuildingPicker(c);
      const hit = pickers[k].raycast(o, dir, best?.distance ?? far, (index) => shareOf({ chunk: k, index }));
      if (hit && (!best || hit.distance < best.distance)) best = { ...hit, chunk: k };
    });
    return best;
  };
}

export function createBuildingLayer({ mesh: meshMode = 'chunk', attributesOf, count, chunkCount, nearestTo = null, now = () => performance.now() }) {
  const surface = createBuildingSurface();
  const wireMaterial = new THREE.LineBasicMaterial({ color: COLORS.wire });
  const facesSharePositions = meshMode === 'chunk';
  const positionAttributes = new Array(chunkCount).fill(null);
  const positionOf = (k, c) => (positionAttributes[k] ??= new THREE.BufferAttribute(c.positions, 3));
  let chunks = [];
  let raycastChunks = () => null;
  let growth = null;
  let highlighted = null;

  const group = new THREE.Group();
  group.name = 'buildings';
  group.raycast = (raycaster, intersects) => {
    const { origin: o, direction: dir } = raycaster.ray;
    const relief = group.scale.y;
    const hit = raycastChunks([o.x, o.y / relief, o.z], [dir.x, dir.y / relief, dir.z], raycaster.far);
    if (!hit || hit.distance < raycaster.near) return;
    const [x, y, z] = hit.point;
    intersects.push({ distance: hit.distance, point: new THREE.Vector3(x, y * relief, z), object: group, building: { chunk: hit.chunk, index: hit.building } });
  };
  const selectFill = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: COLORS.select, transparent: true, ...THEME.materials.selectFill, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, depthWrite: false }));
  const selectEdges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: COLORS.select }));
  for (const o of [selectFill, selectEdges]) { o.visible = false; o.raycast = ignoreRaycast; o.renderOrder = 5; group.add(o); }
  drawOverDeveloped(selectFill, selectEdges);

  const faces = createFaceMeshes(surface);
  const lod = createChunkLod(faces);
  const pencil = createPencil(group, surface);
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

  function shareOf({ chunk, index }) {
    const { surface: codes, heights } = chunks[chunk];
    return heightShare(growth, readSurfaceCode(codes, CODE_BYTES * index).year, heights[index]);
  }

  function highlight(building) {
    highlighted = building;
    if (building == null) { selectFill.visible = false; selectEdges.visible = false; return; }
    const c = chunks[building.chunk];
    const sub = c.indices.subarray(c.triStart[building.index] * 3, c.triStart[building.index + 1] * 3);
    const share = shareOf(building);
    const local = new Float32Array(sub.length * 3);
    sub.forEach((v, k) => local.set([c.positions[3 * v], share * c.positions[3 * v + 1], c.positions[3 * v + 2]], 3 * k));
    const triangles = new THREE.BufferGeometry();
    triangles.setAttribute('position', new THREE.BufferAttribute(local, 3));
    selectFill.geometry.dispose();
    selectFill.geometry = triangles;
    selectEdges.geometry.dispose();
    selectEdges.geometry = new THREE.EdgesGeometry(triangles, 20);
    selectFill.visible = true;
    selectEdges.visible = true;
  }

  function placeOf(building) {
    const { bounds, heights } = chunks[building.chunk];
    const [x0, z0, x1, z1] = bounds.subarray(4 * building.index, 4 * building.index + 4);
    return { center: [(x0 + x1) / 2, (z0 + z1) / 2], top_m: heights[building.index] * shareOf(building) * group.scale.y };
  }

  function nearbyOf(building) {
    if (!nearestTo) return {};
    const { center: [x, z], top_m } = placeOf(building);
    const nearest = nearestTo([x, z]);
    return { rows: nearestRows(nearest), thread: threadFrom([x, top_m, z], nearest) };
  }

  const layer = {
    id: 'buildings',
    label: '건물',
    color: COLORS.swatch,
    object3d: group,
    mode: meshMode,
    built: null,
    count,
    years: { byYear: new Map(), unknown: 0 },
    triangleCount: 0,
    highlight,
    stands: (building) => shareOf(building) > 0,
    threadOf: (building) => nearbyOf(building).thread ?? null,
    setGrowth(next) {
      growth = next;
      surface.setGrowth(next);
      if (highlighted) highlight(highlighted);
    },
    attributes: (building) => attributesOf(building.chunk)(building.index),
    pick(hit) {
      if (hit.object !== group) return null;
      const a = attributesOf(hit.building.chunk)(hit.building.index);
      const { rows: nearest, thread } = nearbyOf(hit.building);
      const card = { ...buildingCard(a, { sameYear: layer.years.byYear.get(a.year), nearest }), building: hit.building };
      return thread ? { ...card, thread } : card;
    },
    showWire: (k, c) => wires.show(k, c),
    setLod: (distance_m) => lod.setDistance(distance_m),
    setLodShape: (shape) => lod.setShape(shape),
    updateLod(eye, matters = () => true) {
      const changed = lod.update(eye, matters);
      surface.setEye(eye);
      pencil.update(eye);
      return changed;
    },
    relief: () => group.scale.y,
    setViewDistance(distance_m) {
      const relief = reliefScale(distance_m);
      if (relief === group.scale.y) return false;
      group.scale.y = relief;
      return true;
    },
    setShadows: (on) => faces.setShadows(on),
    shapeNormals: surface.shapeNormals,
    setTone: surface.setTone,
    setFocusYear: surface.setFocusYear,
    setStrata(on) {
      surface.setStrata(on);
      pencil.setEnabled(on);
    },
    async fill(prepared, { queue = null, onFirstFace = () => {} } = {}) {
      chunks = prepared;
      layer.years = countByYear(prepared.map((c) => c.surface));
      layer.triangleCount = prepared.reduce((s, c) => s + c.triangleCount, 0);
      let faceShown = false;
      const onShown = () => {
        if (faceShown) return;
        faceShown = true;
        onFirstFace();
      };
      const body = BODIES[meshMode](prepared, faces, {
        queue,
        positionOf,
        now,
        onShown,
        onChunkShown: (k) => { wires.drop(k); onShown(); },
      });
      group.add(body.object);
      layer.built = await body.done;
      raycastChunks = createChunkPicking(pickableChunks(prepared, layer.built.built), shareOf);
      if (body.meshes) {
        lod.attach(body.meshes, prepared);
        pencil.attach(body.meshes, prepared);
      }
      wires.close();
      return layer.built;
    },
  };
  return layer;
}
