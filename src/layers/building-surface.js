import * as THREE from 'three';

import { THEME } from '../theme.js';

const LOOK = THEME.materials.buildingSurface;

const insertAfter = (shader, anchor, code) => shader.replace(anchor, `${anchor}\n${code}`);

function shadeWalls(shader, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = insertAfter(shader.vertexShader, '#include <common>', 'attribute vec3 surfaceCode;\nvarying float vHeightFraction;');
  shader.vertexShader = insertAfter(shader.vertexShader, '#include <begin_vertex>', 'vHeightFraction = mod( surfaceCode.r, 2.0 );');
  shader.fragmentShader = insertAfter(shader.fragmentShader, '#include <common>', 'uniform float uWallBase;\nvarying float vHeightFraction;');
  shader.fragmentShader = insertAfter(shader.fragmentShader, '#include <color_fragment>', 'diffuseColor.rgb *= mix( uWallBase, 1.0, vHeightFraction );');
}

export function createBuildingSurface() {
  const uniforms = { uWallBase: { value: LOOK.wallBase } };
  const paper = new THREE.MeshLambertMaterial({ color: THEME.scene.buildings.face, flatShading: true });
  paper.onBeforeCompile = (shader) => shadeWalls(shader, uniforms);
  return { paper };
}
