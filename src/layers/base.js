// 바탕 지도: 데이터 창 지면(회색), 남동구 지면(흰색), 수계, 도로, 구 경계.
// 모두 y = 0 평면에 있으므로 깊이 대신 renderOrder로 쌓는다(z-fighting 없음). 이후의 건물·시설은 이 위에 그려진다.
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

import { toLocal } from '../geo/project.js';
import { ROAD_TIERS, roadSegments, ringToShapePoints } from './base-data.js';

export const COLORS = {
  ground: '#ffffff',
  outside: '#f1f2f4',
  boundary: '#4a4f57',
  water: '#dbe6ef',
  waterLine: '#c3d4e3', // 선(하천·해안선)은 면 색으로는 흰 바탕에서 보이지 않아 한 단계 진하게
  road: { major: '#9aa0a8', mid: '#b3b7be', minor: '#c9ccd1' },
};

// 도로 폭(m, 월드 단위). 간선일수록 굵다.
const ROAD_WIDTH_M = { major: 14, mid: 9, minor: 4.5 };

const ORDER = { outside: -50, ground: -49, water: -48, waterLine: -47, roadMinor: -46, roadMid: -45, roadMajor: -44, boundary: -43 };

function flatMaterial(color, extra = {}) {
  return new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, ...extra });
}

function lineMaterial(color, width, worldUnits) {
  return new LineMaterial({ color, linewidth: width, worldUnits, depthTest: false, depthWrite: false });
}

function toShape(polygon) {
  const shape = new THREE.Shape(ringToShapePoints(polygon[0]).map(([x, y]) => new THREE.Vector2(x, y)));
  for (const hole of polygon.slice(1)) shape.holes.push(new THREE.Path(ringToShapePoints(hole).map(([x, y]) => new THREE.Vector2(x, y))));
  return shape;
}

// Shape(xy, y = 북쪽)를 지면(xz)에 눕힌다: (x, y) → (x, 0, -y)
function flatShapeMesh(shapes, material, order) {
  const geo = new THREE.ShapeGeometry(shapes);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.renderOrder = order;
  return mesh;
}

function segmentsMesh(positions, material, order) {
  const geo = new LineSegmentsGeometry();
  geo.setPositions(positions);
  const mesh = new LineSegments2(geo, material);
  mesh.renderOrder = order;
  return mesh;
}

const polygonsOf = (geom) => (geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates);

export function createBaseLayers({ window: win, boundary, water, roads, nodes }) {
  const group = new THREE.Group();
  group.name = 'base';

  // 데이터 창 전체: 옅은 회색
  const [w, s, e, n] = win.bbox;
  const [x0, z0] = toLocal([w, n]);
  const [x1, z1] = toLocal([e, s]);
  const outside = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2), flatMaterial(COLORS.outside));
  outside.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
  outside.renderOrder = ORDER.outside;
  group.add(outside);

  // 남동구: 흰 지면 + 진회색 경계선
  const aoiPolys = polygonsOf(boundary.geometry);
  group.add(flatShapeMesh(aoiPolys.map(toShape), flatMaterial(COLORS.ground), ORDER.ground));
  const boundarySegs = [];
  for (const poly of aoiPolys) {
    for (const ring of poly) {
      for (let i = 0; i + 1 < ring.length; i++) {
        const [ax, az] = toLocal(ring[i]);
        const [bx, bz] = toLocal(ring[i + 1]);
        boundarySegs.push(ax, 0, az, bx, 0, bz);
      }
    }
  }
  const boundaryLine = segmentsMesh(boundarySegs, lineMaterial(COLORS.boundary, 2.2, false), ORDER.boundary);
  boundaryLine.name = 'boundary';
  group.add(boundaryLine);

  // 수계: 면은 한 메시, 선(하천·해안선)은 한 선분 묶음
  const waterPolys = water.features.filter((f) => f.type === 'Polygon').map((f) => toShape(f.coordinates));
  if (waterPolys.length) group.add(flatShapeMesh(waterPolys, flatMaterial(COLORS.water), ORDER.water));
  const waterSegs = [];
  for (const f of water.features.filter((g) => g.type === 'LineString')) {
    for (let i = 0; i + 1 < f.coordinates.length; i++) {
      const [ax, az] = toLocal(f.coordinates[i]);
      const [bx, bz] = toLocal(f.coordinates[i + 1]);
      waterSegs.push(ax, 0, az, bx, 0, bz);
    }
  }
  if (waterSegs.length) group.add(segmentsMesh(waterSegs, lineMaterial(COLORS.waterLine, 6, true), ORDER.waterLine));

  // 도로: 등급별 한 선분 묶음 (draw call 3회)
  const segs = roadSegments(roads.roads, nodes.nodes);
  const roadGroup = new THREE.Group();
  roadGroup.name = 'roads';
  const tierOrder = { major: ORDER.roadMajor, mid: ORDER.roadMid, minor: ORDER.roadMinor };
  for (const tier of ROAD_TIERS) {
    if (!segs[tier].length) continue;
    roadGroup.add(segmentsMesh(segs[tier], lineMaterial(COLORS.road[tier], ROAD_WIDTH_M[tier], true), tierOrder[tier]));
  }
  group.add(roadGroup);

  return {
    group,
    roads: roadGroup,
    counts: { roads: roads.roads.length, roadsByTier: segs.counts, water: water.features.length },
    extent: { x0, z0, x1, z1 },
  };
}
