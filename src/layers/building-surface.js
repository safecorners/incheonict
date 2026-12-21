import * as THREE from 'three';

import { THEME } from '../theme.js';
import { YEAR_BASE } from './surface-code.js';
import {
  GROWTH_VERTEX,
  GROWTH_VERTEX_DECLARATIONS,
  PAPER_FRAGMENT,
  PAPER_FRAGMENT_DECLARATIONS,
  PAPER_VERTEX,
  PAPER_VERTEX_DECLARATIONS,
} from './surface-glsl.js';

const LOOK = THEME.materials.buildingSurface;
const DECLARATIONS = '#include <common>';
const POSITION = '#include <begin_vertex>';
const ALBEDO = '#include <color_fragment>';
const GROWN = { vertexShader: [DECLARATIONS, POSITION] };

export const SURFACE_ANCHORS = {
  lambert: { ...GROWN, fragmentShader: [DECLARATIONS, ALBEDO] },
  depth: GROWN,
  normal: GROWN,
};

const EVERYONE_STANDS = { year: YEAR_BASE + 10000, span_years: 1 };
const UNLIMITED_HEIGHT_M = 100000;
const UNKNOWN_YEAR_PLATE_M = 0.5;

function requireAnchors(shaders) {
  for (const [shaderId, stages] of Object.entries(SURFACE_ANCHORS)) {
    for (const [stage, anchors] of Object.entries(stages)) {
      for (const anchor of anchors) {
        if (!shaders[shaderId]?.[stage].includes(anchor)) throw new Error(`건물 셰이더를 고칠 자리가 three에 없습니다: ${shaderId} ${stage} ${anchor}`);
      }
    }
  }
}

const insertAfter = (shader, anchor, code) => shader.replace(anchor, `${anchor}${code}`);

function insertInto(shader, stage, declarations, main, mainAnchor) {
  shader[stage] = insertAfter(insertAfter(shader[stage], DECLARATIONS, declarations), mainAnchor, main);
}

function patchMaterial(material, key, uniforms, patch) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    patch(shader);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

const growOnly = (shader) => insertInto(shader, 'vertexShader', GROWTH_VERTEX_DECLARATIONS, GROWTH_VERTEX, POSITION);

function growAndPaper(shader) {
  insertInto(shader, 'vertexShader', GROWTH_VERTEX_DECLARATIONS + PAPER_VERTEX_DECLARATIONS, GROWTH_VERTEX + PAPER_VERTEX, POSITION);
  insertInto(shader, 'fragmentShader', PAPER_FRAGMENT_DECLARATIONS, PAPER_FRAGMENT, ALBEDO);
}

export function createBuildingSurface({ shaders = THREE.ShaderLib } = {}) {
  requireAnchors(shaders);
  const uniforms = {
    uGrowth: { value: new THREE.Vector2() },
    uUnknownHeight: { value: UNLIMITED_HEIGHT_M },
    uWallBase: { value: LOOK.wallBase },
    uDpr: { value: 1 },
    uStrata: { value: 1 },
    uLayerLine: { value: LOOK.layerLine },
    uTopFold: { value: LOOK.topFold },
    uGrain: { value: LOOK.grain },
  };
  const cssSize = new THREE.Vector2();

  function matchPixelRatio(renderer) {
    const target = renderer.getRenderTarget();
    uniforms.uDpr.value = target ? target.width / renderer.getSize(cssSize).x : renderer.getPixelRatio();
  }

  function setGrowth(growth) {
    const { year, span_years } = growth ?? EVERYONE_STANDS;
    uniforms.uGrowth.value.set(year - YEAR_BASE, span_years);
    uniforms.uUnknownHeight.value = growth ? UNKNOWN_YEAR_PLATE_M : UNLIMITED_HEIGHT_M;
  }
  setGrowth(null);

  return {
    paper: patchMaterial(new THREE.MeshLambertMaterial({ color: THEME.scene.buildings.face, flatShading: true }), 'building-paper', uniforms, growAndPaper),
    depth: patchMaterial(new THREE.MeshDepthMaterial(), 'building-depth', uniforms, growOnly),
    shapeNormals: (normalMaterial) => patchMaterial(normalMaterial, 'building-normal', uniforms, growOnly),
    setGrowth,
    setStrata(on) { uniforms.uStrata.value = on ? 1 : 0; },
    matchPixelRatio,
  };
}
