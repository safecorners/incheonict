import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import { toLocal, setOrigin } from './geo/project.js';
import { createBaseLayers } from './layers/base.js';
import { wireSegments } from './layers/base-data.js';
import { cameraOffset, fitDistance, SCENE_FLAG, VIEW_FLAG, ISO_TURN_MS, isAtScene, isoTurnForKey, sceneCamera } from './camera-fit.js';
import { createHydrantLayer } from './layers/hydrants.js';
import { createSchoolzoneLayer } from './layers/schoolzones.js';
import { createStationLayer } from './layers/stations.js';
import { createNearest, createRedThread } from './layers/red-thread.js';
import { createBuildingLayer, triangulate, wireUploadBytes } from './layers/buildings.js';
import { standsUpTo } from './layers/growth.js';
import { reliefNotice } from './techniques/relief.js';
import { GROWTH_PLAY_MS, createGrowthPlayer, growthStart } from './techniques/growth-play.js';
import { facilityMarkerRadii, markerRadius } from './layers/facility-data.js';
import { sortLayers } from './layers/order.js';
import { DEFAULT_LAYER_MODE, LAYER_MODES } from './layers/layer-mode.js';
import { createLayerPanel } from './ui/panel.js';
import { createInfoCard } from './ui/card.js';
import { createCreditsPanel } from './ui/credits.js';
import { createNotices } from './ui/notices.js';
import { composePostcard, createShutter, postcardName, postcardText, savePostcard } from './ui/postcard.js';
import { WHOLE_DAY_NOTICE, createSunDial, lastYearOf, yearNotice } from './ui/sun-dial.js';
import { createLabelLayer } from './layers/labels.js';
import { roadLabelCandidates, stationLabelCandidates } from './layers/label-data.js';
import { decodeRoads, decodeBuildingAttributes, decodeFacilityBlock } from './data/decode.js';
import { prepareChunkText } from './data/building-chunk.js';
import { createChunkPreparer, prepareAllChunks } from './techniques/worker.js';
import { createUploadQueue, UPLOAD_BUDGET_BYTES } from './loader/upload-queue.js';
import { runPerf, runIsoPerf, runStillPerf, timeSamples, gpuWaiter, viewToOpen, loadingMetrics, summarizeLongTasks, gpuBufferBytes, perfRequest, createStopwatch } from './perf.js';
import { TECHNIQUES, pageFlagsFor } from './techniques/registry.js';
import { parseFlags, panelRows, reloadHref } from './techniques/flags.js';
import { createTechniquePanel } from './ui/technique-panel.js';
import { perfResultCard, perfWaitTitle } from './ui/perf-card.js';
import { connectMenu, labelObstacleIds } from './ui/menu.js';
import { createFullscreenToggle, documentFullscreenApi } from './ui/fullscreen.js';
import { techniquesFromBuild, variantLink } from './techniques/codec.js';
import { THEME } from './theme.js';
import { createSunShadow } from './render/sun-shadow.js';
import { createSunlight } from './render/sunlight.js';
import { createCameraViews } from './render/camera-views.js';
import { createAo } from './render/ao.js';
import { createDevelop } from './render/develop.js';
import { SELECTION_LAYER, drawOverDeveloped } from './render/view-layers.js';
import { compileFor } from './render/compile.js';
import { effectivePixelRatio } from './techniques/dpr.js';
import { createMotionWatch, samePose } from './techniques/motion.js';
import { LIGHT_UP_MS, createRamp } from './techniques/ramp.js';
import { hexToLinear } from './techniques/exposure.js';

function readBuildMeta() {
  const content = document.querySelector('meta[name="build"]')?.content;
  try {
    return content ? JSON.parse(content) : null;
  } catch {
    return null;
  }
}
const buildMeta = readBuildMeta();
const perfRun = perfRequest(window.location.hash);
const stillRun = perfRun?.view === 'still';
const pageFlags = pageFlagsFor(perfRun);
const { state: techniques, unknown: unknownFlags } = parseFlags(window.location.search, pageFlags, techniquesFromBuild(buildMeta));
function linkForTechnique(row) {
  if (row.id !== 'codec') return null;
  const link = variantLink(buildMeta, window.location.protocol);
  return link && { ...link, href: `${link.href}${window.location.search}` };
}
const unknownFlagNotice = unknownFlags.length ? `모르는 플래그를 무시했습니다: ${unknownFlags.join(', ')}` : null;
if (unknownFlagNotice) console.warn(unknownFlagNotice);

const menu = connectMenu(document, { expandAll: Boolean(perfRun) });
const fullscreenButton = document.getElementById('menu-fullscreen');
const fullscreen = createFullscreenToggle(documentFullscreenApi(document), {
  onTextHidden(on) {
    document.body.classList.toggle('text-hidden', on);
    fullscreenButton.setAttribute('aria-pressed', String(on));
  },
});
fullscreenButton.addEventListener('click', () => fullscreen.press());
let finish = null;
const redevelop = () => finish?.develop.wake();
const runtimeTechniques = {};
const showGlassPanels = (on) => document.body.classList.toggle('no-glass', !on);
showGlassPanels(techniques.glass);
runtimeTechniques.glass = showGlassPanels;
createTechniquePanel(document.getElementById('techniques'), panelRows(TECHNIQUES, techniques), {
  notice: unknownFlagNotice,
  linkFor: linkForTechnique,
  onChange(id, value) {
    const technique = TECHNIQUES.find((t) => t.id === id);
    if (technique.apply === 'reload') {
      window.location.assign(reloadHref(window.location.href, { ...techniques, [id]: value }, pageFlags));
      return;
    }
    techniques[id] = value;
    runtimeTechniques[id]?.(value);
    redevelop();
  },
});
menu.addCloseButton('techniques');

const feed = window.__feed;
const perfMark = (name) => performance.mark(name);
const readText = async (id) => {
  await feed.wait(id);
  return document.getElementById(id).textContent;
};
const loadCpu = createStopwatch();
const readData = async (id) => {
  const text = await readText(id);
  const value = loadCpu.time('mainParse', () => JSON.parse(text));
  feed.processed(id);
  return value;
};
const decodeFacility = (block) => loadCpu.time('mainDecode', () => decodeFacilityBlock(block));

function startChunkPreparer() {
  try {
    return createChunkPreparer({
      source: document.getElementById('worker-src').textContent,
      threeCoreUrl: new URL('three.core.js', import.meta.resolve('three')).href,
      wire: needsWire,
    });
  } catch (error) {
    console.warn('조각 준비 워커를 띄우지 못해 메인 스레드에서 준비합니다', error);
    return null;
  }
}
const needsWire = techniques.stream || techniques.mesh === 'chunk';
const chunkPreparer = techniques.worker ? startChunkPreparer() : null;
let warnedFallback = false;
const warnFallbackOnce = (error) => {
  if (warnedFallback) return;
  warnedFallback = true;
  console.warn('워커에서 준비하지 못한 조각은 메인 스레드에서 준비합니다', error);
};
const afterNextRender = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
function markAfterRenderOnce(name) {
  let marked = false;
  return () => {
    if (marked) return;
    marked = true;
    afterNextRender().then(() => perfMark(name));
  };
}
const uploadQueue = techniques.stream ? createUploadQueue({ budgetBytes: UPLOAD_BUDGET_BYTES, nextFrame: (run) => requestAnimationFrame(run) }) : null;

const windowData = await readData('data-window');
setOrigin(windowData.origin);
const credits = await readData('data-credits');

const container = document.getElementById('map');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(effectivePixelRatio(techniques.dpr, window.devicePixelRatio));
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setClearColor(THEME.scene.finish, 0);
renderer.info.autoReset = false;
container.appendChild(renderer.domElement);

let layerPanel = null;
function applyPixelRatio(choice) {
  const ratio = effectivePixelRatio(choice, window.devicePixelRatio);
  renderer.setPixelRatio(ratio);
  finish?.ao.setPixelRatio(ratio);
  redevelop();
}
runtimeTechniques.dpr = applyPixelRatio;

const scene = new THREE.Scene();
const hemisphere = new THREE.HemisphereLight(THEME.scene.lights.sky, THEME.scene.lights.ground, THEME.lights.hemisphereIntensity);
scene.add(hemisphere);
const sun = new THREE.DirectionalLight(THEME.scene.lights.sun, THEME.lights.sunIntensity);
scene.add(sun);
const sunlight = createSunlight({ sun, hemisphere, lights: {
  sunColor: hexToLinear(THEME.scene.lights.sun),
  skyColor: hexToLinear(THEME.scene.lights.sky),
  bounceColor: hexToLinear(THEME.scene.lights.ground),
  sunIntensity: THEME.lights.sunIntensity,
  skyIntensity: THEME.lights.hemisphereIntensity,
} });
sun.position.set(...sunlight.now().direction);

const boundary = await readData('data-boundary');

const camera = new THREE.PerspectiveCamera(35, container.clientWidth / container.clientHeight, 5, 200000);
camera.layers.enable(SELECTION_LAYER);
const TILT_DEG = 50;
const [fx, fz] = toLocal(windowData.focus.center);
const target = [fx, 0, fz];
const aoiPoints = [];
for (const poly of boundary.geometry.type === 'Polygon' ? [boundary.geometry.coordinates] : boundary.geometry.coordinates) {
  for (const p of poly[0]) { const [x, z] = toLocal(p); aoiPoints.push([x, 0, z]); }
}
const dist_m = fitDistance(target, aoiPoints, { fov_deg: camera.fov, aspect: camera.aspect, tilt_deg: TILT_DEG, margin: 0.9 });
const fitOffset = cameraOffset(dist_m, TILT_DEG);
const fitCamera = { target, position: target.map((v, i) => v + fitOffset[i]) };
let scenePlace = sceneCamera(techniques.scene, fitCamera);
camera.position.set(...scenePlace.position);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(...scenePlace.target);
controls.enableDamping = true;
controls.maxPolarAngle = THREE.MathUtils.degToRad(80);
controls.minDistance = 150;
controls.maxDistance = dist_m * 2.5;
controls.screenSpacePanning = false;
controls.update();

const reducedMotion = !perfRun && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
const views = createCameraViews({
  camera,
  controls,
  iso: {
    createControls: (isoCamera) => new OrbitControls(isoCamera, renderer.domElement),
    fitDistance_m: dist_m,
    turnDuration_ms: reducedMotion ? 0 : ISO_TURN_MS,
  },
  onModeChange(mode, active) {
    redevelop();
    techniques.view = mode;
    finish?.ao.setCamera(active);
    layerPanel?.showView(mode);
  },
});
techniques.view = viewToOpen(techniques.view, perfRun);
if (techniques.view === 'iso') views.setMode('iso');
function turnView(turn) {
  redevelop();
  views.turn(turn, performance.now());
}
window.addEventListener('keydown', (e) => {
  if (views.mode !== 'iso') return;
  const turn = isoTurnForKey(e);
  if (!turn) return;
  e.preventDefault();
  turnView(turn);
});

function resize() {
  const { clientWidth: w, clientHeight: h } = container;
  renderer.setSize(w, h);
  finish?.ao.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  views.resize(camera.aspect);
  redevelop();
}
window.addEventListener('resize', resize);

const xyz = ({ x, y, z }) => [x, y, z];
let shownScene = techniques.scene;
function showScene(scene) {
  if (scene === shownScene) return;
  shownScene = scene;
  layerPanel?.showScene(scene);
}
const showSceneWhileThere = () => showScene(isAtScene(scenePlace, { target: xyz(views.controls.target), distance_m: views.distance_m() }) ? techniques.scene : null);
function goToScene(scene) {
  techniques.scene = scene;
  scenePlace = sceneCamera(scene, fitCamera);
  views.goTo(scenePlace);
  redevelop();
  showScene(scene);
}

const motionWatch = createMotionWatch();
const poseNow = () => ({ eye: xyz(views.lodEye()), target: xyz(views.controls.target) });

let onReadyFrame = null;
let growthPlayer = null;
let shutter = null;
let lastFrame_ms = null;
let lastPose = null;
const cameraTouched = () => views.controls.autoRotate || !samePose(lastPose, poseNow());
renderer.setAnimationLoop((now) => {
  const growing = growthPlayer?.update(now) ?? false;
  const elapsedSinceLastFrame_s = lastFrame_ms === null ? null : (now - lastFrame_ms) / 1000;
  if (finish?.develop.frozen && cameraTouched()) redevelop();
  const resting = finish?.develop.frozen ?? false;
  if (!resting) views.update(elapsedSinceLastFrame_s, now);
  lastFrame_ms = now;
  lastPose = poseNow();
  const moving = motionWatch.moved(lastPose, { fov_deg: camera.fov, viewportH_px: container.clientHeight });
  if (moving) showSceneWhileThere();
  renderer.info.reset();
  if (!resting) onReadyFrame?.before();
  if (!finish) {
    renderer.render(scene, views.camera);
  } else if (!finish.compiling) {
    const lightingUp = finish.lightUp.update(now);
    const shutterOpen = shutter?.open(moving || lightingUp || growing) ?? false;
    finish.drawFrame({
      camera: views.camera,
      view: finish.view(),
      now_ms: now,
      moving: moving || lightingUp || growing,
      drawModel() {
        finish.update();
        finish.ao.render({ light: moving || growing });
      },
    });
    if (shutterOpen) shutter.take();
  }
  onReadyFrame?.after({ moving, now_ms: now });
});

function createBoundaryAndCoastWire(boundary, water) {
  const wire = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(wireSegments(boundary, water).positions, 3)),
    new THREE.LineBasicMaterial({ color: THEME.scene.stage1Wire }),
  );
  wire.name = 'stage-1-wire';
  return wire;
}

function removeAndDispose(object3d) {
  scene.remove(object3d);
  object3d.geometry.dispose();
  object3d.material.dispose();
}

const water = await readData('data-water');
const stage1Wire = createBoundaryAndCoastWire(boundary, water);
scene.add(stage1Wire);
await afterNextRender();
perfMark('stage-1');

const roadsPayload = await readData('data-roads');
const roadNet = loadCpu.time('mainDecode', () => decodeRoads(roadsPayload));
const base = createBaseLayers({
  window: windowData,
  boundary,
  water,
  roads: { meta: roadsPayload.meta, roads: roadNet.roads },
  nodes: { nodes: roadNet.nodes },
});
scene.add(base.roads);
await afterNextRender();
perfMark('stage-2');

const data = {
  hydrants: decodeFacility(await readData('data-hydrants')),
  schoolzones: decodeFacility(await readData('data-schoolzones')),
  stations: decodeFacility(await readData('data-stations')),
};
const buildingIndex = await readData('data-buildings-index');
const chunkIds = buildingIndex.chunks.map(({ id }) => id);
const attributeDecoders = new Array(chunkIds.length).fill(null);
const attributesOf = (k) => (attributeDecoders[k] ??= decodeBuildingAttributes(JSON.parse(document.getElementById(chunkIds[k]).textContent)));
const buildingLayer = createBuildingLayer({ mesh: techniques.mesh, attributesOf, count: buildingIndex.meta.count, chunkCount: chunkIds.length, nearestTo: createNearest({ hydrants: data.hydrants.hydrants, stations: data.stations.stations }) });
buildingLayer.setStrata(techniques.strata);
buildingLayer.setTone(techniques.tone);
scene.add(buildingLayer.object3d);

const markStage3 = markAfterRenderOnce('stage-3');
const queueWire = (k, chunk) => uploadQueue.push({
  bytes: wireUploadBytes(chunk),
  run: () => {
    if (buildingLayer.showWire(k, chunk)) markStage3();
  },
});
const { chunks: preparedChunks, preparedIn, timing: chunkTiming } = await prepareAllChunks(chunkIds, {
  readText,
  preparer: chunkPreparer,
  prepareOnMain: (text) => prepareChunkText(text, triangulate, { wire: needsWire }),
  onFallback: warnFallbackOnce,
  onPrepared: (k, chunk) => {
    feed.processed(chunkIds[k]);
    if (uploadQueue) queueWire(k, chunk);
  },
});
chunkPreparer?.close();
loadCpu.add('chunkParse', chunkTiming.parse_ms);
loadCpu.add('chunkPrepare', chunkTiming.prepare_ms);

const growsOnOpen = techniques.grow === 'auto' && !perfRun && !reducedMotion;
if (growsOnOpen) buildingLayer.setGrowth(growthStart());

const facilityLayers = [createHydrantLayer(data.hydrants), createStationLayer(data.stations), createSchoolzoneLayer(data.schoolzones)];
base.group.add(base.roads);
scene.add(base.group);
for (const layer of facilityLayers) scene.add(layer.object3d);
await buildingLayer.fill(preparedChunks, { queue: uploadQueue, onFirstFace: markAfterRenderOnce('stage-4') });

const layers = sortLayers([
  { id: 'roads', label: '도로', color: THEME.scene.map.roadSwatch, object3d: base.roads, count: base.counts.roads },
  ...facilityLayers,
  buildingLayer,
]);
const pickable = layers.filter((l) => l.pick);

function groundOf({ x0, z0, x1, z1 }) {
  return { center: [(x0 + x1) / 2, (z0 + z1) / 2], width_m: x1 - x0, depth_m: z1 - z0 };
}

const shadowCasters = {
  setShadows(on) {
    for (const layer of layers) layer.setShadows?.(on);
  },
};

function createFinish() {
  const sunShadow = createSunShadow({ renderer, sun, casters: shadowCasters, ground: groundOf(base.extent), plateColorFor: sunlight.plateColorFor });
  scene.add(sunShadow.object3d);
  const ao = createAo({ renderer, scene, camera, look: THEME.post.ao, shapeNormals: buildingLayer.shapeNormals });
  ao.setCamera(views.camera);
  const develop = createDevelop({ renderer, scene, hemisphere, sunShadow, sunlight, sunRadius_deg: THEME.develop.sunRadius_deg });
  const sampleTimer = stillRun ? timeSamples({ develop, drawInfo: renderer.info.render, finishGpu: gpuWaiter(renderer.getContext()) }) : null;
  const lightUp = createRamp({
    duration_ms: reducedMotion ? 0 : LIGHT_UP_MS,
    apply(strength) {
      sunShadow.setStrength(strength);
      ao.setStrength(strength);
    },
  });
  const view = () => {
    const focus = views.controls.target;
    return { target: [focus.x, 0, focus.z], viewDistance_m: views.distance_m(), fov_deg: camera.fov, aspect: camera.aspect };
  };
  return {
    sunShadow,
    ao,
    develop,
    sampleTimer,
    drawFrame: sampleTimer?.frame ?? develop.frame,
    lightUp,
    compiling: false,
    view,
    update() {
      const now = view();
      sunShadow.update({ ...now, sunPosition: sunlight.now().direction });
      ao.update(now.viewDistance_m);
    },
    allowDevelop() {
      const on = techniques.develop && techniques.shadow;
      ao.keep(on ? ['light'] : ['full', 'light']);
      develop.setEnabled(on && (!perfRun || stillRun));
    },
  };
}

async function enterFinishStage() {
  removeAndDispose(stage1Wire);
  container.classList.add('finished');
  const next = createFinish();
  runtimeTechniques.shadow = (on) => {
    next.sunShadow.setEnabled(on);
    next.allowDevelop();
  };
  runtimeTechniques.develop = () => next.allowDevelop();
  runtimeTechniques.ao = (percentOrOff) => next.ao.applyTechnique(percentOrOff);
  next.sunShadow.setEnabled(techniques.shadow);
  next.allowDevelop();
  next.ao.applyTechnique(techniques.ao);
  next.update();
  next.compiling = true;
  finish = next;
  buildingLayer.updateLod(views.lodEye());
  await compileFor(renderer, scene, views.camera, next.ao.compileTarget());
  next.compiling = false;
}
await enterFinishStage();
await afterNextRender();
perfMark('stage-5');

const halo = new THREE.Mesh(
  new THREE.RingGeometry(1.35, 1.75, 40).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: THEME.scene.halo, depthTest: false, transparent: true, ...THEME.materials.halo }),
);
halo.renderOrder = 10;
halo.visible = false;
drawOverDeveloped(halo);
const redThread = createRedThread();
scene.add(halo, redThread.object3d);

const card = createInfoCard(document.getElementById('info'), {
  onHide: () => { selected = null; showSelection(null); },
  onToggle(year) {
    buildingLayer.setFocusYear(year);
    redevelop();
  },
});
let selected = null;

function showSelection(hitInfo, { pinned = false } = {}) {
  const c = hitInfo?.card;
  halo.visible = Boolean(c?.at);
  if (c?.at) {
    halo.position.set(c.at[0], 0.05, c.at[1]);
    halo.scale.setScalar(c.radius_m);
  }
  buildingLayer.highlight(c?.building ?? null);
  redThread.show(pinned ? c?.thread ?? null : null);
  for (const layer of layers) layer.showSelection?.(c ?? null);
  finish.develop.selectionChanged(Boolean(c));
}

function select(hitInfo, pin) {
  if (hitInfo && fullscreen.textHidden()) return;
  if (!hitInfo) {
    if (pin) { selected = null; card.hide(true); showSelection(null); } else if (!card.isPinned()) { card.hide(); showSelection(null); }
    return;
  }
  if (card.isPinned() && !pin) return;
  card.show(hitInfo.card, { pin });
  if (pin) selected = hitInfo;
  showSelection(hitInfo, { pinned: pin });
}

let layerMode = DEFAULT_LAYER_MODE;
function setLayerMode(mode) {
  layerMode = mode;
  for (const layer of layers) layer.setMode?.(mode);
  labels.setMode(mode);
  finish.sunShadow.invalidate();
  redevelop();
}

layerPanel = createLayerPanel(document.getElementById('layers'), layers, {
  onToggle: (layer, on) => {
    redevelop();
    finish.sunShadow.invalidate();
    if (!on && selected?.layer === layer) select(null, true);
  },
  mode: { options: LAYER_MODES, value: DEFAULT_LAYER_MODE, onChange: setLayerMode },
  view: { options: VIEW_FLAG.choices, value: views.mode, onChange: (mode) => views.setMode(mode), onTurn: turnView },
  scene: { options: SCENE_FLAG.choices, value: shownScene, onChange: goToScene },
});
menu.addCloseButton('layers');

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pickAt(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, views.camera);
  const visible = pickable.filter((l) => l.object3d.visible);
  const hits = raycaster.intersectObjects(visible.map((l) => l.object3d), true);
  for (const hit of hits) {
    for (const layer of visible) {
      const c = layer.pick(hit);
      if (c) return { layer, card: c };
    }
  }
  return null;
}

let down = null;
let hoverFrame = 0;
renderer.domElement.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]);
  down = null;
  if (moved < 5) select(pickAt(e.clientX, e.clientY), true);
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (e.buttons || hoverFrame) return;
  hoverFrame = requestAnimationFrame(() => {
    hoverFrame = 0;
    const hit = pickAt(e.clientX, e.clientY);
    renderer.domElement.style.cursor = hit ? 'pointer' : '';
    select(hit, false);
  });
});
renderer.domElement.addEventListener('pointerleave', () => { renderer.domElement.style.cursor = ''; select(null, false); });

let markerRadii = { shared: 0, hydrant: 0 };
function updateMarkerScale() {
  const radii = facilityMarkerRadii(views.distance_m(), { fov_deg: camera.fov, viewportH_px: container.clientHeight, fit_m: dist_m });
  if (radii.shared === markerRadii.shared && radii.hydrant === markerRadii.hydrant) return false;
  markerRadii = radii;
  redThread.setMarkerScale(radii);
  return layers.map((layer) => layer.setMarkerScale?.(radii)).some(Boolean);
}
function markerScreenPx() {
  const distance_m = views.distance_m();
  const mPerPx = markerRadius(distance_m, { fov_deg: camera.fov, viewportH_px: container.clientHeight, px: 1, min_m: 0 });
  return { distance_m, fit_m: dist_m, shared: markerRadii.shared / mPerPx, hydrant: markerRadii.hydrant / mPerPx };
}

createCreditsPanel(document.getElementById('source'), credits);
const notices = createNotices(document.getElementById('source'));

function followSelectedBuilding() {
  const building = selected?.card.building;
  if (!building) return;
  if (!buildingLayer.stands(building)) {
    select(null, true);
    return;
  }
  selected = { ...selected, card: { ...selected.card, thread: buildingLayer.threadOf(building) } };
  showSelection(selected, { pinned: true });
}

let shownRelief = 1;
function followRelief() {
  if (buildingLayer.relief() === shownRelief) return;
  shownRelief = buildingLayer.relief();
  notices.set('relief', reliefNotice(shownRelief));
  followSelectedBuilding();
}

function growBuildings(growth) {
  buildingLayer.setGrowth(growth);
  followSelectedBuilding();
  finish.sunShadow.invalidate();
  redevelop();
}

const lastYear = lastYearOf(buildingLayer.years);
let shownYear = null;
let wantsWholeDay = false;
function showYear(year) {
  shownYear = year;
  notices.set('year', year === null ? null : yearNotice(buildingLayer.years, year));
}

function standUpTo(year) {
  growBuildings(year === null ? null : standsUpTo(year));
  showYear(year);
}

function stopGrowing() {
  growthPlayer.stop();
  sunDial.showPlaying(false);
}

function rememberInAddress() {
  try {
    window.history.replaceState(null, '', reloadHref(window.location.href, techniques, pageFlags));
  } catch (error) {
    console.warn('자동 재생 선택을 주소에 남기지 못했습니다', error);
  }
}

const sunDial = createSunDial(document.getElementById('sun'), {
  years: buildingLayer.years,
  autoPlay: techniques.grow === 'auto',
  skipsMotion: reducedMotion,
  onPlay(on) {
    if (on) {
      growthPlayer.play();
      return;
    }
    stopGrowing();
    standUpTo(shownYear);
  },
  onAutoPlay(on) {
    techniques.grow = on ? 'auto' : 'manual';
    rememberInAddress();
  },
  onMinutes(minutes) {
    sunlight.setMinutes(minutes);
    redevelop();
  },
  onYear(year) {
    stopGrowing();
    standUpTo(year);
  },
  onWholeDay(on) {
    wantsWholeDay = on;
    applyWholeDay();
  },
  onPostcard() {
    notices.set('postcard', null);
    shutter.press();
    sunDial.showPostcardWaiting(true);
  },
});

async function takePostcard() {
  try {
    const minutes = wholeDayShown() ? null : sunlight.minutes();
    const scene = SCENE_FLAG.choices.find((choice) => choice.value === shownScene)?.label ?? null;
    const card = composePostcard(renderer.domElement, postcardText({ scene, minutes, notices: notices.lines(), sources: credits.sources }));
    if (!(await savePostcard(card, postcardName({ scene: shownScene, minutes })))) throw new Error('브라우저가 PNG를 만들지 못했습니다');
  } catch (error) {
    console.warn('엽서를 저장하지 못했습니다', error);
    notices.set('postcard', '엽서를 저장하지 못했습니다');
  } finally {
    sunDial.showPostcardWaiting(false);
  }
}
shutter = createShutter({ develop: finish.develop, take: takePostcard });

const canShowWholeDay = () => techniques.shadow && techniques.develop;
const wholeDayShown = () => wantsWholeDay && canShowWholeDay();

function applyWholeDay() {
  const available = canShowWholeDay();
  const on = wholeDayShown();
  sunlight.setWholeDay(on);
  sunDial.allowWholeDay(available);
  notices.set('day', on ? WHOLE_DAY_NOTICE : null);
  redevelop();
}
for (const id of ['shadow', 'develop']) {
  const apply = runtimeTechniques[id];
  runtimeTechniques[id] = (on) => {
    apply(on);
    applyWholeDay();
  };
}
applyWholeDay();

growthPlayer = createGrowthPlayer({
  lastYear,
  duration_ms: reducedMotion ? 0 : GROWTH_PLAY_MS,
  onStep({ growth, year, playing }) {
    const shown = year === lastYear ? null : year;
    growBuildings(growth);
    showYear(shown);
    sunDial.showYear(shown);
    sunDial.showPlaying(playing);
  },
});
menu.addCloseButton('sun');

const layerById = Object.fromEntries(layers.map((l) => [l.id, l]));
const labelCandidates = [...stationLabelCandidates(data.stations.stations), ...roadLabelCandidates(roadNet.roads, roadNet.nodes)];
const labels = createLabelLayer(document.getElementById('labels'), labelCandidates, {
  isShown: (kind) => (kind === 'station' ? layerById.stations : layerById.roads).object3d.visible,
});
const obstacleCandidates = ['title', 'menu', 'layers', 'techniques', 'sun', 'info', 'source'].map((id) => document.getElementById(id));
let obstacles = [];
function measureObstacles() {
  obstacles = labelObstacleIds(menu.state()).map((id) => document.getElementById(id)).filter((p) => !p.hidden).map((p) => {
    const r = p.getBoundingClientRect();
    return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
  }).filter((r) => r.x1 > r.x0 && r.y1 > r.y0);
}
measureObstacles();
new ResizeObserver(measureObstacles).observe(document.body);
for (const p of obstacleCandidates) new ResizeObserver(measureObstacles).observe(p);

runtimeTechniques.lod = (distance_m) => buildingLayer.setLod(distance_m);
runtimeTechniques.lodShape = (shape) => buildingLayer.setLodShape(shape);
runtimeTechniques.strata = (on) => buildingLayer.setStrata(on);
runtimeTechniques.tone = (on) => buildingLayer.setTone(on);
buildingLayer.setLod(techniques.lod);
buildingLayer.setLodShape(techniques.lodShape);
onReadyFrame = {
  before: () => {
    const castersChanged = [
      updateMarkerScale(),
      ...layers.map((layer) => layer.setViewDistance?.(views.distance_m())),
      buildingLayer.updateLod(views.lodEye(), finish.sunShadow.reaches),
    ].some(Boolean);
    if (castersChanged) finish.sunShadow.invalidate();
    followRelief();
  },
  after: ({ moving, now_ms }) => labels.update(views.camera, views.distance_m(), { width: container.clientWidth, height: container.clientHeight, obstacles, moving, now_ms }),
};
document.getElementById('loading').hidden = true;
await afterNextRender();
perfMark('ready');
finish.develop.prepare(views.camera);
if (growsOnOpen) growthPlayer.play();
const heapAtReady = performance.memory?.usedJSHeapSize ?? null;

function moveCameraToDistance(distance_m) {
  const offset = camera.position.clone().sub(controls.target).setLength(distance_m);
  camera.position.copy(controls.target).add(offset);
  controls.update();
}

function runPerfView() {
  if (perfRun.view === 'iso') return runIsoPerf({ turn: turnView });
  if (!stillRun) return runPerf({ controls });
  const { develop, sampleTimer } = finish;
  return runStillPerf({ develop, redevelop, sampleTimes: sampleTimer.sampleTimes, renderCount: () => renderer.info.render.frame });
}

if (perfRun) {
  for (const box of document.querySelectorAll('#layers input[type=checkbox]')) {
    if (!box.checked) box.click();
  }
  if (perfRun.view === 'near') moveCameraToDistance(perfRun.distance_m);
  card.show({ kind: '성능 측정 (#perf)', title: perfWaitTitle(perfRun.view), rows: [] }, { pin: true });
  runPerfView().then(({ rotation, firstLap, idleFrame_ms, still }) => {
    const info = finish.sampleTimer?.lastDrawn() ?? renderer.info.render;
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const objects = [];
    scene.traverse((o) => objects.push(o));
    const marks = performance.getEntriesByType('mark');
    const loading = loadingMetrics(marks);
    const result = {
      rotation,
      firstLap,
      ...(still && { still }),
      loading: {
        ...loading,
        longTasks: summarizeLongTasks(window.__boot?.longTasks, loading.stages.ready),
        cpu_ms: loadCpu.totals(),
        heapAtReady_bytes: heapAtReady,
        heapAfterRotation_bytes: performance.memory?.usedJSHeapSize ?? null,
      },
      renderer: { calls: info.calls, triangles: info.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures },
      gpuBytes: gpuBufferBytes(objects),
      webgl: dbg ? { renderer: gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL), vendor: gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) } : null,
      display: { screen: [screen.width, screen.height], availLeft: screen.availLeft, idleFrame_ms },
      pixelRatio: renderer.getPixelRatio(),
      moving: finish.ao.movingQuality(),
      viewport: [container.clientWidth, container.clientHeight],
      layersOn: layers.filter((l) => l.object3d.visible).map((l) => l.id),
      labels: labels.placed().length,
      techniques: { ...techniques },
      view: perfRun,
      buildings: { mode: buildingLayer.mode, built: buildingLayer.built.built, total: buildingLayer.built.total, cutoff: buildingLayer.built.cutoff, preparedIn },
    };
    window.__incheonMap.perf = result;
    const { title, rows } = perfResultCard({ view: perfRun.view, rotation, still });
    card.show({
      kind: '성능 측정 (#perf)',
      title,
      rows: [
        ...rows,
        ['draw call', String(result.renderer.calls)],
        ['삼각형', result.renderer.triangles.toLocaleString('ko-KR')],
        ['화면', `${result.viewport.join('×')} · 픽셀 비율 ${result.pixelRatio}`],
        ['켜진 레이어', result.layersOn.join(', ')],
      ],
    }, { pin: true });
  });
}

window.__incheonMap = {
  scene, camera, controls, renderer, counts: base.counts,
  layers: Object.fromEntries(layers.map((l) => [l.id, { count: l.count, visible: () => l.object3d.visible, object3d: l.object3d }])),
  card: { current: () => card.current(), pinned: () => card.isPinned() },
  buildings: { count: buildingLayer.count, triangles: buildingLayer.triangleCount, attributes: buildingLayer.attributes, mode: buildingLayer.mode, built: buildingLayer.built, preparedIn },
  labels: { candidates: labelCandidates.length, placed: () => labels.placed() },
  markerPx: markerScreenPx,
  develop: { phase: () => finish.develop.phase(), samples: () => finish.develop.samples(), sceneRenders: () => finish.develop.sceneRenders() },
  layerMode: { current: () => layerMode, set: setLayerMode },
  view: {
    modes: views.modes,
    mode: () => views.mode,
    camera: () => views.camera,
    controls: () => views.controls,
    setMode: (mode) => views.setMode(mode),
    turn: turnView,
    bearing: () => views.bearing(),
    distance_m: () => views.distance_m(),
  },
  sceneChoice: { current: () => shownScene, goTo: goToScene },
  credits,
  techniques,
  loadCpu_ms: () => loadCpu.totals(),
  perf: null,
};
