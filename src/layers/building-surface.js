import * as THREE from 'three';

import { THEME } from '../theme.js';
import { oklchToLinear } from '../color/oklab.js';
import { YEAR_BASE } from './surface-code.js';
import { UNKNOWN_YEAR_PLATE_M } from './growth.js';
import {
  GROWTH_VERTEX,
  GROWTH_VERTEX_DECLARATIONS,
  PAPER_FRAGMENT,
  PAPER_FRAGMENT_DECLARATIONS,
  PAPER_VERTEX,
  PAPER_VERTEX_DECLARATIONS,
  PENCIL_FRAGMENT,
  PENCIL_FRAGMENT_DECLARATIONS,
  PENCIL_VERTEX,
  PENCIL_VERTEX_DECLARATIONS,
} from './surface-glsl.js';

const LOOK = THEME.materials.buildingSurface;
const TONE = THEME.paperTone;
const DECLARATIONS = '#include <common>';
const POSITION = '#include <begin_vertex>';
const PROJECTION = '#include <project_vertex>';
const ALBEDO = '#include <color_fragment>';
const GROWN = { vertexShader: [DECLARATIONS, POSITION] };

export const SURFACE_ANCHORS = {
  lambert: { ...GROWN, fragmentShader: [DECLARATIONS, ALBEDO] },
  depth: GROWN,
  normal: GROWN,
  basic: { vertexShader: [DECLARATIONS, POSITION, PROJECTION], fragmentShader: [DECLARATIONS, ALBEDO] },
};

const EVERYONE_STANDS = { year: YEAR_BASE + 10000, span_years: 1 };
const UNLIMITED_HEIGHT_M = 100000;
const PENCIL_REACH_M = 1500;

const papersOf = (face) => [TONE.oldest, TONE.newest, TONE.unknown].map((paper) => new THREE.Vector3(...oklchToLinear(paper[face])));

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

function growAndPencil(shader) {
  insertInto(shader, 'vertexShader', GROWTH_VERTEX_DECLARATIONS + PENCIL_VERTEX_DECLARATIONS, GROWTH_VERTEX, POSITION);
  shader.vertexShader = insertAfter(shader.vertexShader, PROJECTION, PENCIL_VERTEX);
  insertInto(shader, 'fragmentShader', PENCIL_FRAGMENT_DECLARATIONS, PENCIL_FRAGMENT, ALBEDO);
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
    uFocusYear: { value: 0 },
    uSunken: { value: LOOK.sunken },
    uTone: { value: 1 },
    uToneYears: { value: new THREE.Vector2(TONE.oldest.year - YEAR_BASE, TONE.newest.year - YEAR_BASE) },
    uToneWall: { value: papersOf('wall') },
    uToneRoof: { value: papersOf('roof') },
    uEye: { value: new THREE.Vector3() },
    uPencilReach: { value: PENCIL_REACH_M },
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
    pencil: patchMaterial(new THREE.LineBasicMaterial({ color: THEME.scene.buildings.pencil, transparent: true, depthWrite: false, ...THEME.materials.pencil }), 'building-pencil', uniforms, growAndPencil),
    pencilReach_m: PENCIL_REACH_M,
    shapeNormals: (normalMaterial) => patchMaterial(normalMaterial, 'building-normal', uniforms, growOnly),
    setGrowth,
    setFocusYear(year) { uniforms.uFocusYear.value = year === null ? 0 : year - YEAR_BASE; },
    setTone(on) { uniforms.uTone.value = on ? 1 : 0; },
    setStrata(on) { uniforms.uStrata.value = on ? 1 : 0; },
    setEye({ x, y, z }) { uniforms.uEye.value.set(x, y, z); },
    matchPixelRatio,
  };
}
