import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { aoParameters } from '../techniques/ao.js';

export const NOT_OCCLUDING_LAYER = 1;
const COMPOSER_MSAA_SAMPLES = 4;

function keepScreenLinesOutOfAo(scene, camera) {
  scene.traverse((o) => {
    if (o.isLineSegments2) o.layers.set(NOT_OCCLUDING_LAYER);
  });
  camera.layers.enable(NOT_OCCLUDING_LAYER);
}

function normalsFromFacesLikeBuildings(normalMaterial) {
  normalMaterial.flatShading = true;
  normalMaterial.needsUpdate = true;
}

const scaledPixels = (pixels, scale) => Math.max(1, Math.round(pixels * scale));

function scaleBuffersWith(gtao, resolution) {
  const setFullSize = gtao.setSize.bind(gtao);
  let screen = [gtao.width, gtao.height];
  const applyScale = () => setFullSize(scaledPixels(screen[0], resolution.scale), scaledPixels(screen[1], resolution.scale));
  gtao.setSize = (width, height) => {
    screen = [width, height];
    applyScale();
  };
  return applyScale;
}

function createComposer({ renderer, scene, camera, aoCamera, resolution }) {
  const size = renderer.getSize(new THREE.Vector2());
  const pixelRatio = renderer.getPixelRatio();
  const target = new THREE.WebGLRenderTarget(size.x * pixelRatio, size.y * pixelRatio, { type: THREE.HalfFloatType, samples: COMPOSER_MSAA_SAMPLES });
  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(size.x, size.y);
  const scenePass = new RenderPass(scene, camera);
  composer.addPass(scenePass);
  const gtao = new GTAOPass(scene, aoCamera, size.x * pixelRatio, size.y * pixelRatio);
  normalsFromFacesLikeBuildings(gtao.normalMaterial);
  const applyResolution = scaleBuffersWith(gtao, resolution);
  composer.addPass(gtao);
  composer.addPass(new OutputPass());
  return { composer, scenePass, gtao, applyResolution };
}

function pointPassesAt(post, camera, aoCamera) {
  post.scenePass.camera = camera;
  post.gtao.camera = aoCamera;
  const perspective = camera.isPerspectiveCamera ? 1 : 0;
  const defines = post.gtao.gtaoMaterial.defines;
  if (defines.PERSPECTIVE_CAMERA === perspective) return;
  defines.PERSPECTIVE_CAMERA = perspective;
  post.gtao.gtaoMaterial.needsUpdate = true;
}

const newCameraLike = (camera) => (camera.isOrthographicCamera ? new THREE.OrthographicCamera() : new THREE.PerspectiveCamera());

export function createAo({ renderer, scene, camera, look }) {
  keepScreenLinesOutOfAo(scene, camera);
  const renderShadowMapOnlyInFirstPass = (renderPasses) => {
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderPasses();
    renderer.shadowMap.autoUpdate = true;
  };
  const aoCameras = new Map();
  const aoCameraFor = (source) => {
    const kind = source.isOrthographicCamera ? 'orthographic' : 'perspective';
    if (!aoCameras.has(kind)) aoCameras.set(kind, newCameraLike(source));
    return aoCameras.get(kind);
  };
  let viewCamera = camera;
  let aoCamera = aoCameraFor(camera);
  let post = null;
  let enabled = false;
  let applied = null;
  let strength = 1;
  const resolution = { scale: 1 };

  function syncAoCamera() {
    aoCamera.copy(viewCamera);
    aoCamera.layers.disable(NOT_OCCLUDING_LAYER);
  }

  function setEnabled(on) {
    enabled = on;
    if (on && !post) {
      post = createComposer({ renderer, scene, camera: viewCamera, aoCamera, resolution });
      pointPassesAt(post, viewCamera, aoCamera);
    }
  }

  function setCamera(next) {
    if (next === viewCamera) return;
    viewCamera = next;
    viewCamera.layers.enable(NOT_OCCLUDING_LAYER);
    aoCamera = aoCameraFor(next);
    if (post) pointPassesAt(post, viewCamera, aoCamera);
  }

  function applyStrength() {
    if (post && applied) post.gtao.blendIntensity = applied.blendIntensity * strength;
  }

  function setResolution(scale) {
    resolution.scale = scale;
    post?.applyResolution();
  }

  return {
    get enabled() { return enabled; },
    setEnabled,
    setCamera,
    setResolution,
    setStrength(value) {
      strength = value;
      applyStrength();
    },
    applyTechnique(percentOrOff) {
      if (percentOrOff !== false) setResolution(percentOrOff / 100);
      setEnabled(percentOrOff !== false);
    },
    update(viewDistance_m) {
      if (!enabled) return;
      const next = aoParameters(viewDistance_m, look);
      if (applied && applied.radius === next.radius) return;
      applied = next;
      const { blendIntensity: _, ...material } = next;
      post.gtao.updateGtaoMaterial(material);
      applyStrength();
    },
    render() {
      if (!enabled) {
        renderer.render(scene, viewCamera);
        return;
      }
      syncAoCamera();
      renderShadowMapOnlyInFirstPass(() => post.composer.render());
    },
    compileTarget: () => (enabled ? post.composer.readBuffer : null),
    setSize(width, height) {
      post?.composer.setSize(width, height);
    },
    setPixelRatio(pixelRatio) {
      post?.composer.setPixelRatio(pixelRatio);
    },
  };
}
