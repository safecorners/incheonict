import * as THREE from 'three';

import { base64ToBytes } from '../geo/codec.js';
import { epsg5186ToWgs84 } from '../geo/tm.js';
import { toLocal } from '../geo/project.js';
import { DEFAULT_ROOF_MODE } from './roof-color.js';
import { FLAT_ORDER } from './flat-order.js';
import { THEME } from '../theme.js';

export const GROUND_COLOR_CRS = 'EPSG:5186';
export const GROUND_GRID_SEGMENTS = Object.freeze({ cols: 2, rows: 5 });

const RGBA = 4;
const CLASS_VALUES = 256;
const OPAQUE = 255;
const ignoreRaycast = () => {};

const hexBytes = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function groundColorTable(classNames, look) {
  const table = new Uint8Array(CLASS_VALUES * RGBA);
  classNames.forEach((name, value) => {
    if (look[name]) table.set([...hexBytes(look[name]), OPAQUE], value * RGBA);
  });
  return table;
}

export function groundTexels(classes, table) {
  const texels = new Uint8Array(classes.length * RGBA);
  const texelWords = new Uint32Array(texels.buffer);
  const tableWords = new Uint32Array(table.buffer, table.byteOffset, CLASS_VALUES);
  for (let i = 0; i < classes.length; i++) texelWords[i] = tableWords[classes[i]];
  return texels;
}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function decodeGroundColorBlock({ meta, data }) {
  if (meta.crs !== GROUND_COLOR_CRS) throw new Error(`바닥 색 격자의 좌표계가 ${GROUND_COLOR_CRS}가 아닙니다: ${meta.crs}`);
  const classes = await inflate(base64ToBytes(data));
  if (classes.length !== meta.width * meta.height) throw new Error(`바닥 색 격자 ${classes.length} B가 너비 × 높이 ${meta.width * meta.height}와 다릅니다`);
  return { meta, classes };
}

function gridPointToLocal(meta, u, v, origin) {
  const e = meta.origin.e + u * meta.width * meta.cell_m;
  const n = meta.origin.n - v * meta.height * meta.cell_m;
  return toLocal(epsg5186ToWgs84([e, n]), origin);
}

export function groundGridGeometryData(meta, { cols, rows } = GROUND_GRID_SEGMENTS, origin) {
  const positions = new Float32Array((cols + 1) * (rows + 1) * 3);
  const uvs = new Float32Array((cols + 1) * (rows + 1) * 2);
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= cols; col++) {
      const at = row * (cols + 1) + col;
      const [u, v] = [col / cols, row / rows];
      const [x, z] = gridPointToLocal(meta, u, v, origin);
      positions.set([x, 0, z], at * 3);
      uvs.set([u, v], at * 2);
    }
  }
  const index = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const nw = row * (cols + 1) + col;
      const ne = nw + 1;
      const sw = nw + cols + 1;
      const se = sw + 1;
      index.push(nw, sw, ne, ne, sw, se);
    }
  }
  return { positions, uvs, index };
}

export function groundColorShown(roofMode) {
  return roofMode !== 'white';
}

function groundTexture(meta, classes, look, anisotropy) {
  const texels = groundTexels(classes, groundColorTable(meta.classes, look));
  const texture = new THREE.DataTexture(texels, meta.width, meta.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

function groundGeometry(meta, origin) {
  const grid = groundGridGeometryData(meta, GROUND_GRID_SEGMENTS, origin);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(grid.positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(grid.uvs, 2));
  geometry.setIndex(grid.index);
  geometry.computeBoundingSphere();
  return geometry;
}

function premultipliedOverMaterial(map) {
  return new THREE.MeshBasicMaterial({
    map,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
}

export function createGroundColorLayer({ meta, classes, look = THEME.groundColor, roofMode = DEFAULT_ROOF_MODE, anisotropy = 1, origin }) {
  const texture = groundTexture(meta, classes, look, anisotropy);
  const material = premultipliedOverMaterial(texture);
  const mesh = new THREE.Mesh(groundGeometry(meta, origin), material);
  mesh.name = 'ground-color';
  mesh.renderOrder = FLAT_ORDER.groundColor;
  mesh.raycast = ignoreRaycast;

  let shown = true;
  function setRoofMode(mode) {
    shown = groundColorShown(mode);
    const strength = shown ? 1 : 0;
    material.color.setScalar(strength);
    material.opacity = strength;
  }
  setRoofMode(roofMode);

  return { object3d: mesh, texture, setRoofMode, shown: () => shown };
}
