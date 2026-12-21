import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

import { MOVING, advanceDevelop, sampleWeight, subpixelOffset } from '../techniques/develop.js';
import { createDevelopLights } from './develop-lights.js';
import { SELECTION_LAYER } from './view-layers.js';

const FULL_SCREEN_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
const COPY_FRAGMENT = `
uniform sampler2D tImage;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(tImage, vUv);
}`;
const SHOW_FRAGMENT = `
uniform sampler2D tModel;
uniform sampler2D tDeveloped;
uniform float fade;
varying vec2 vUv;
void main() {
  gl_FragColor = mix(texture2D(tModel, vUv), linearToOutputTexel(texture2D(tDeveloped, vUv)), fade);
}`;

function fullScreenPass(fragmentShader, uniformNames, blending = { blending: THREE.NoBlending }) {
  return new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms: Object.fromEntries(uniformNames.map((name) => [name, { value: null }])),
    vertexShader: FULL_SCREEN_VERTEX,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    ...blending,
  }));
}

function createTargets(renderer) {
  const size = new THREE.Vector2();
  const linear = { type: THREE.HalfFloatType };
  let targets = null;
  return function fitted() {
    const { x: width, y: height } = renderer.getDrawingBufferSize(size);
    if (!targets) {
      targets = {
        sample: new THREE.WebGLRenderTarget(width, height, linear),
        sum: new THREE.WebGLRenderTarget(width, height, { ...linear, depthBuffer: false }),
        model: new THREE.FramebufferTexture(width, height),
      };
    } else if (targets.sample.width !== width || targets.sample.height !== height) {
      targets.sample.setSize(width, height);
      targets.sum.setSize(width, height);
      targets.model.dispose();
      targets.model = new THREE.FramebufferTexture(width, height);
    }
    return targets;
  };
}

export function createDevelop({ renderer, scene, hemisphere, sunShadow, sunlight, sunRadius_deg }) {
  const lights = createDevelopLights({ renderer, scene, hemisphere, sunShadow, sunlight, sunRadius_deg });
  const fittedTargets = createTargets(renderer);
  const accumulate = fullScreenPass(COPY_FRAGMENT, ['tImage'], {
    blending: THREE.CustomBlending, blendSrc: THREE.ConstantAlphaFactor, blendDst: THREE.OneMinusConstantAlphaFactor, transparent: true,
  });
  const copy = fullScreenPass(COPY_FRAGMENT, ['tImage']);
  const show = fullScreenPass(SHOW_FRAGMENT, ['tModel', 'tDeveloped', 'fade']);
  let state = MOVING;
  let targets = null;
  let enabled = false;
  let prepared = false;
  let programsReady = false;
  let developLit = false;
  let selected = false;
  let shownStale = false;
  let sceneRenders = 0;

  function lightFor(developing) {
    if (developing === developLit) return;
    developLit = developing;
    if (developing) lights.enter();
    else lights.leave();
  }

  function canDevelop() {
    programsReady ||= prepared && renderer.info.programs.every((program) => program.isReady());
    return enabled && programsReady;
  }

  function drawInto(target, draw) {
    const { autoClear } = renderer;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    draw();
    renderer.setRenderTarget(null);
    renderer.autoClear = autoClear;
  }

  function drawJittered(camera, index, { layers }) {
    const { width, height } = targets.sample;
    const { aspect } = camera;
    const { mask } = camera.layers;
    camera.setViewOffset(width, height, ...subpixelOffset(index), width, height);
    layers(camera.layers);
    renderer.render(scene, camera);
    camera.layers.mask = mask;
    if (camera.isPerspectiveCamera) camera.aspect = aspect;
    camera.clearViewOffset();
  }

  const withoutSelection = { layers: (visible) => visible.disable(SELECTION_LAYER) };
  const selectionOnly = { layers: (visible) => visible.set(SELECTION_LAYER) };

  function takeSample(index, camera, view) {
    lightFor(true);
    lights.aim(index, view);
    renderer.setRenderTarget(targets.sample);
    drawJittered(camera, index, withoutSelection);
    sceneRenders++;
    accumulate.material.uniforms.tImage.value = targets.sample.texture;
    accumulate.material.blendAlpha = sampleWeight(index);
    drawInto(targets.sum, () => accumulate.render(renderer));
  }

  function drawSelectionOverSum(camera) {
    copy.material.uniforms.tImage.value = targets.sum.texture;
    drawInto(targets.sample, () => {
      copy.render(renderer);
      drawJittered(camera, state.samples - 1, selectionOnly);
    });
    return targets.sample.texture;
  }

  function showDeveloped(camera, fade) {
    const { uniforms } = show.material;
    uniforms.tDeveloped.value = selected ? drawSelectionOverSum(camera) : targets.sum.texture;
    uniforms.tModel.value = targets.model;
    uniforms.fade.value = fade;
    drawInto(null, () => show.render(renderer));
    shownStale = false;
  }

  function keepModelImage() {
    targets = fittedTargets();
    renderer.setRenderTarget(null);
    renderer.copyFramebufferToTexture(targets.model);
  }

  return {
    get frozen() { return state.phase !== 'moving'; },
    phase: () => state.phase,
    available: canDevelop,
    samples: () => state.samples,
    sceneRenders: () => sceneRenders,
    setEnabled(on) {
      enabled = on;
      state = MOVING;
    },
    wake() {
      state = MOVING;
    },
    redraw() {
      shownStale = true;
    },
    selectionChanged(shown) {
      shownStale ||= shown || selected;
      selected = shown;
    },
    prepare(camera) {
      const previous = renderer.getRenderTarget();
      lightFor(true);
      renderer.setRenderTarget(fittedTargets().sample);
      renderer.compile(scene, camera);
      renderer.setRenderTarget(previous);
      lightFor(false);
      prepared = true;
    },
    frame({ camera, view, now_ms, moving, drawModel }) {
      state = advanceDevelop(state, { now_ms, moving, available: canDevelop() });
      if (state.phase === 'settled') {
        if (shownStale) showDeveloped(camera, state.fade);
        return;
      }
      if (state.samples === 0) {
        lightFor(false);
        drawModel();
        if (state.phase === 'developing') keepModelImage();
        return;
      }
      if (state.sample !== null) takeSample(state.sample, camera, view);
      if (state.fade > 0) showDeveloped(camera, state.fade);
    },
  };
}
