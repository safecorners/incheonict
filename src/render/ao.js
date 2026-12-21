import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { aoParameters } from '../techniques/ao.js';
import { SELECTION_LAYER } from './view-layers.js';

export const NOT_OCCLUDING_LAYER = 1;
export const LIGHT_PIXEL_RATIO = 1.5;
export const LIGHT_AO_SCALE = 0.5;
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

function scaleBuffersWith(gtao, scaleNow) {
  const setFullSize = gtao.setSize.bind(gtao);
  let screen = [gtao.width, gtao.height];
  const applyScale = () => setFullSize(scaledPixels(screen[0], scaleNow()), scaledPixels(screen[1], scaleNow()));
  gtao.setSize = (width, height) => {
    screen = [width, height];
    applyScale();
  };
  return applyScale;
}

function createPost({ renderer, scene, camera, aoCamera, quality, shapeNormals }) {
  const size = renderer.getSize(new THREE.Vector2());
  const pixelRatio = quality.pixelRatio();
  const target = new THREE.WebGLRenderTarget(size.x * pixelRatio, size.y * pixelRatio, { type: THREE.HalfFloatType, samples: COMPOSER_MSAA_SAMPLES });
  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(size.x, size.y);
  const scenePass = new RenderPass(scene, camera);
  composer.addPass(scenePass);
  const gtao = new GTAOPass(scene, aoCamera, size.x * pixelRatio, size.y * pixelRatio);
  normalsFromFacesLikeBuildings(gtao.normalMaterial);
  shapeNormals(gtao.normalMaterial);
  const applyResolution = scaleBuffersWith(gtao, quality.resolutionScale);
  composer.addPass(gtao);
  composer.addPass(new OutputPass());
  return { composer, scenePass, gtao, applyResolution, applyPixelRatio: () => composer.setPixelRatio(quality.pixelRatio()) };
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

export function createAo({ renderer, scene, camera, look, shapeNormals = () => {} }) {
  keepScreenLinesOutOfAo(scene, camera);
  const aoCameras = new Map();
  const aoCameraFor = (source) => {
    const kind = source.isOrthographicCamera ? 'orthographic' : 'perspective';
    if (!aoCameras.has(kind)) aoCameras.set(kind, newCameraLike(source));
    return aoCameras.get(kind);
  };
  let viewCamera = camera;
  let aoCamera = aoCameraFor(camera);
  const posts = new Map();
  let kept = ['full'];
  let enabled = false;
  let applied = null;
  let strength = 1;
  let screenPixelRatio = renderer.getPixelRatio();
  let resolutionScale = 1;
  const qualities = {
    full: { pixelRatio: () => screenPixelRatio, resolutionScale: () => resolutionScale },
    light: { pixelRatio: () => Math.min(LIGHT_PIXEL_RATIO, screenPixelRatio), resolutionScale: () => Math.min(LIGHT_AO_SCALE, resolutionScale) },
  };

  function syncAoCamera() {
    aoCamera.copy(viewCamera);
    aoCamera.layers.disable(NOT_OCCLUDING_LAYER);
    aoCamera.layers.disable(SELECTION_LAYER);
  }

  function applyMaterial({ gtao }) {
    if (!applied) return;
    const { blendIntensity: _, ...material } = applied;
    gtao.updateGtaoMaterial(material);
  }

  function applyStrength({ gtao }) {
    if (applied) gtao.blendIntensity = applied.blendIntensity * strength;
  }

  function createMissingPosts() {
    if (!enabled) return;
    for (const kind of kept) {
      if (posts.has(kind)) continue;
      const post = createPost({ renderer, scene, camera: viewCamera, aoCamera, quality: qualities[kind], shapeNormals });
      pointPassesAt(post, viewCamera, aoCamera);
      applyMaterial(post);
      applyStrength(post);
      posts.set(kind, post);
    }
  }

  const postFor = (light) => posts.get(light && kept.includes('light') ? 'light' : kept[0]);

  function setEnabled(on) {
    enabled = on;
    createMissingPosts();
  }

  function setCamera(next) {
    if (next === viewCamera) return;
    viewCamera = next;
    viewCamera.layers.enable(NOT_OCCLUDING_LAYER);
    aoCamera = aoCameraFor(next);
    for (const post of posts.values()) pointPassesAt(post, viewCamera, aoCamera);
  }

  function setResolution(scale) {
    resolutionScale = scale;
    for (const post of posts.values()) post.applyResolution();
  }

  return {
    get enabled() { return enabled; },
    setEnabled,
    setCamera,
    setResolution,
    keep(kinds) {
      kept = kinds;
      createMissingPosts();
    },
    setStrength(value) {
      strength = value;
      for (const post of posts.values()) applyStrength(post);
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
      for (const post of posts.values()) {
        applyMaterial(post);
        applyStrength(post);
      }
    },
    render({ light = false } = {}) {
      if (!enabled) {
        renderer.render(scene, viewCamera);
        return;
      }
      syncAoCamera();
      postFor(light).composer.render();
    },
    movingQuality() {
      if (!enabled) return null;
      const quality = qualities[kept.includes('light') ? 'light' : kept[0]];
      return { pixelRatio: quality.pixelRatio(), aoPercent: quality.resolutionScale() * 100 };
    },
    compileTarget: () => (enabled ? postFor(false).composer.readBuffer : null),
    setSize(width, height) {
      for (const { composer } of posts.values()) composer.setSize(width, height);
    },
    setPixelRatio(pixelRatio) {
      screenPixelRatio = pixelRatio;
      for (const post of posts.values()) post.applyPixelRatio();
    },
  };
}
