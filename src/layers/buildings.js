// 3D 건물 레이어: 외곽선을 높이만큼 돌출한 병합 BufferGeometry 1개(draw call 1회).
// 흰 매트 재질(flatShading으로 면 법선을 셰이더에서 구함)과 벽 아래쪽 정점색으로 음영을 낸다.
// 피킹은 Raycaster가 부르는 mesh.raycast를 격자 DDA(createBuildingPicker)로 바꿔 끼워 빠르게 한다.
import * as THREE from 'three';

import { decodeBuildings } from '../data/decode.js';
import { buildExtrusion, createBuildingPicker, buildingAtTriangle, buildingCard } from './building-mesh.js';

export const BUILDING_COLOR = '#f5f5f3';
export const BUILDING_SWATCH = '#b9bec6'; // 패널 견본: 흰 바탕에서 보이도록 옅은 회색
const SELECT_COLOR = '#2b2f36';

const toV2 = (ring) => ring.map(([x, z]) => new THREE.Vector2(x, z));
const triangulate = (contour, holes) => THREE.ShapeUtils.triangulateShape(toV2(contour), holes.map(toV2));

export function createBuildingLayer(payload) {
  const d = decodeBuildings(payload);
  const g = buildExtrusion(d, triangulate);
  const picker = createBuildingPicker(g, d);

  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(g.positions, 3);
  geometry.setAttribute('position', position);
  const colors = new Uint8Array(g.shade.length * 3);
  for (let i = 0; i < g.shade.length; i++) colors.fill(g.shade[i], 3 * i, 3 * i + 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
  geometry.setIndex(new THREE.BufferAttribute(g.indices, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();

  const material = new THREE.MeshLambertMaterial({ color: BUILDING_COLOR, vertexColors: true, flatShading: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'buildings';
  mesh.raycast = (raycaster, intersects) => {
    const { origin: o, direction: dir } = raycaster.ray;
    const hit = picker.raycast([o.x, o.y, o.z], [dir.x, dir.y, dir.z], raycaster.far);
    if (!hit || hit.distance < raycaster.near) return;
    intersects.push({ distance: hit.distance, point: new THREE.Vector3(...hit.point), object: mesh, faceIndex: hit.faceIndex, buildingIndex: hit.building });
  };

  // 선택 표시: 고른 건물만 옅게 덮고 모서리를 진하게 그린다. 위치 버퍼는 본 형상과 같이 쓴다.
  const group = new THREE.Group();
  group.name = 'buildings';
  group.add(mesh);
  const fillGeo = new THREE.BufferGeometry();
  fillGeo.setAttribute('position', position);
  const fill = new THREE.Mesh(fillGeo, new THREE.MeshBasicMaterial({ color: SELECT_COLOR, transparent: true, opacity: 0.16, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, depthWrite: false }));
  const edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: SELECT_COLOR }));
  for (const o of [fill, edges]) { o.visible = false; o.raycast = () => {}; o.renderOrder = 5; group.add(o); }

  function highlight(i) {
    if (i == null) { fill.visible = false; edges.visible = false; return; }
    const sub = g.indices.slice(g.triStart[i] * 3, g.triStart[i + 1] * 3);
    fillGeo.setIndex(new THREE.BufferAttribute(sub, 1));
    // 모서리: 이 건물의 삼각형만 담은 작은 형상에서 EdgesGeometry를 뽑는다(벽과 지붕 경계, 세로 모서리).
    const local = new Float32Array(sub.length * 3);
    sub.forEach((v, k) => local.set(g.positions.subarray(3 * v, 3 * v + 3), 3 * k));
    const tmp = new THREE.BufferGeometry();
    tmp.setAttribute('position', new THREE.BufferAttribute(local, 3));
    edges.geometry.dispose();
    edges.geometry = new THREE.EdgesGeometry(tmp, 20);
    tmp.dispose();
    fill.visible = true;
    edges.visible = true;
  }

  return {
    id: 'buildings',
    label: '건물',
    color: BUILDING_SWATCH,
    object3d: group,
    mesh,
    count: d.count,
    triangleCount: g.triangleCount,
    highlight,
    attributes: (i) => d.attributes(i),
    pick(hit) {
      if (hit.object !== mesh) return null;
      const i = hit.buildingIndex ?? buildingAtTriangle(g.triStart, hit.faceIndex);
      return { ...buildingCard(d.attributes(i)), buildingIndex: i };
    },
  };
}
