// 소방 3D 지도 앱 진입점(지역은 빌드가 넣은 data-window가 정한다). build.mjs가 이 파일과 로컬 import를 한 모듈로 묶어 HTML에 넣는다.
// 부트스트랩(src/loader/bootstrap.js)이 문서 파싱 도중에 이 모듈을 import()한다. 데이터 블록은 아직 오는 중일 수 있으므로
// 블록마다 도착 신호(__feed)를 기다렸다가 읽는다. 단계가 끝날 때마다 performance.mark('stage-N')을 남긴다.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import { toLocal, setOrigin } from './geo/project.js';
import { createBaseLayers } from './layers/base.js';
import { wireSegments } from './layers/base-data.js';
import { cameraOffset, fitDistance } from './camera-fit.js';
import { createHydrantLayer } from './layers/hydrants.js';
import { createSchoolzoneLayer } from './layers/schoolzones.js';
import { createStationLayer } from './layers/stations.js';
import { createBuildingLayer } from './layers/buildings.js';
import { markerRadius, quantizeScale } from './layers/facility-data.js';
import { createLayerPanel } from './ui/panel.js';
import { createInfoCard } from './ui/card.js';
import { createCreditsPanel } from './ui/credits.js';
import { createLabelLayer } from './layers/labels.js';
import { roadLabelCandidates, stationLabelCandidates } from './layers/label-data.js';
import { decodeRoads } from './data/decode.js';
import { runPerf, PERF_TARGET_FPS, loadingMetrics, summarizeLongTasks, gpuBufferBytes } from './perf.js';

const feed = window.__feed;
const perfMark = (name) => performance.mark(name);
const readData = async (id) => {
  await feed.wait(id);
  return JSON.parse(document.getElementById(id).textContent);
};
// 방금 등록한 rAF가 돌 때는 그 프레임의 렌더(setAnimationLoop)가 이미 끝나 있다.
const afterNextRender = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

// 투영 원점은 지역 설정에서 온다(regions/<지역>.json → window.json → data-window). 다른 좌표 변환보다 먼저 정한다.
const windowData = await readData('data-window');
setOrigin(windowData.origin);

const container = document.getElementById('map');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(container.clientWidth, container.clientHeight);
// 로딩 중에는 캔버스를 투명하게 두어 아래의 모눈종이(0단계, CSS)가 보이게 한다. 완성되면 흰 바탕으로 덮는다.
renderer.setClearColor('#ffffff', 0);
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight('#ffffff', '#e6e8ec', 1.2));
const sun = new THREE.DirectionalLight('#ffffff', 1.6);
sun.position.set(-3000, 6000, 2000);
scene.add(sun);

const boundary = await readData('data-boundary');

// 첫 화면: 집중구역(간석오거리역)을 초점으로, 남동구 경계 전체가 화면 90% 안에 들어오는 비스듬한 시점
const camera = new THREE.PerspectiveCamera(35, container.clientWidth / container.clientHeight, 5, 200000);
const TILT_DEG = 50;
const [fx, fz] = toLocal(windowData.focus.center);
const target = [fx, 0, fz];
const aoiPoints = [];
for (const poly of boundary.geometry.type === 'Polygon' ? [boundary.geometry.coordinates] : boundary.geometry.coordinates) {
  for (const p of poly[0]) { const [x, z] = toLocal(p); aoiPoints.push([x, 0, z]); }
}
const dist_m = fitDistance(target, aoiPoints, { fov_deg: camera.fov, aspect: camera.aspect, tilt_deg: TILT_DEG, margin: 0.9 });
const [ox, oy, oz] = cameraOffset(dist_m, TILT_DEG);
camera.position.set(fx + ox, oy, fz + oz);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(fx, 0, fz);
controls.enableDamping = true;
controls.maxPolarAngle = THREE.MathUtils.degToRad(80);
controls.minDistance = 150;
controls.maxDistance = dist_m * 2.5;
controls.screenSpacePanning = false;
controls.update();

function resize() {
  const { clientWidth: w, clientHeight: h } = container;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// 렌더 루프는 1단계부터 돈다. 마커 크기·라벨은 모든 레이어가 준비된 뒤(onReadyFrame)에만 갱신한다.
let onReadyFrame = null;
let lastFrame_ms = null;
renderer.setAnimationLoop((now) => {
  // deltaTime을 넘기면 자동 회전(#perf)이 프레임률과 관계없이 시간 기준으로 돈다. 감쇠 동작은 그대로다.
  controls.update(lastFrame_ms === null ? null : (now - lastFrame_ms) / 1000);
  lastFrame_ms = now;
  onReadyFrame?.before();
  renderer.render(scene, camera);
  onReadyFrame?.after();
});

// 1단계: 구 경계·해안선 와이어. 가장 작은 블록(경계·수계)만 도착하면 그린다.
const water = await readData('data-water');
const wire = new THREE.LineSegments(
  new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(wireSegments(boundary, water).positions, 3)),
  new THREE.LineBasicMaterial({ color: '#56606e' }),
);
wire.name = 'stage-1-wire';
scene.add(wire);
await afterNextRender();
perfMark('stage-1');

// 이후 단계: 아직은 V1처럼 나머지 블록을 모두 받은 뒤 한 번에 만든다.
// 도로·노드는 압축 형식(src/geo/codec.js)으로 들어 있다.
const roadsPayload = await readData('data-roads');
const roadNet = decodeRoads(roadsPayload);
const data = {
  window: windowData,
  boundary,
  water,
  roads: { meta: roadsPayload.meta, roads: roadNet.roads },
  nodes: { nodes: roadNet.nodes },
  hydrants: await readData('data-hydrants'),
  schoolzones: await readData('data-schoolzones'),
  stations: await readData('data-stations'),
};
const buildingsPayload = await readData('data-buildings');

const base = createBaseLayers(data);
scene.add(base.group);

// 레이어 공통 인터페이스: { id, label, color, object3d, count, pick?(hit) → card | null, setMarkerScale?(m) }
const layers = [
  { id: 'roads', label: '도로', color: '#9aa0a8', object3d: base.roads, count: base.counts.roads },
  createHydrantLayer(data.hydrants),
  createStationLayer(data.stations),
  createSchoolzoneLayer(data.schoolzones),
  createBuildingLayer(buildingsPayload),
];
const buildingLayer = layers.find((l) => l.id === 'buildings');
for (const layer of layers) if (layer.object3d.parent !== base.group) scene.add(layer.object3d);
const pickable = layers.filter((l) => l.pick);

// 완성 화면은 V1과 같다: 와이어를 걷고 흰 바탕으로 모눈종이를 덮는다.
scene.remove(wire);
wire.geometry.dispose();
wire.material.dispose();
renderer.setClearColor('#ffffff', 1);

// 선택 표시: 고른 시설 바닥에 고리 하나
const halo = new THREE.Mesh(
  new THREE.RingGeometry(1.35, 1.75, 40).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: '#2b2f36', depthTest: false, transparent: true, opacity: 0.85 }),
);
halo.renderOrder = 10;
halo.visible = false;
scene.add(halo);

const card = createInfoCard(document.getElementById('info'), { onHide: () => { selected = null; mark(null); } });
let selected = null; // { layer, card }

// 선택 표시: 시설은 바닥 고리, 건물은 그 건물 덮개와 모서리
function mark(hitInfo) {
  const c = hitInfo?.card;
  halo.visible = Boolean(c?.at);
  if (c?.at) {
    halo.position.set(c.at[0], 0.05, c.at[1]);
    halo.scale.setScalar(c.radius_m);
  }
  buildingLayer.highlight(c && c.buildingIndex !== undefined ? c.buildingIndex : null);
}

function select(hitInfo, pin) {
  if (!hitInfo) {
    if (pin) { selected = null; card.hide(true); mark(null); } else if (!card.isPinned()) { card.hide(); mark(null); }
    return;
  }
  if (card.isPinned() && !pin) return;
  card.show(hitInfo.card, { pin });
  if (pin) selected = hitInfo;
  mark(hitInfo);
}

createLayerPanel(document.getElementById('layers'), layers, {
  onToggle: (layer, on) => {
    if (!on && selected?.layer === layer) select(null, true);
  },
});

// 피킹: Raycaster + instanceId. 마우스를 올리면 잠깐, 클릭하면 고정.
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pickAt(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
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

// 마커 크기: 화면에서 약 2.5 px 반경, 가까이 가도 1.5 m 아래로는 작아지지 않는다.
let markerScale = 0;
function updateMarkerScale() {
  const r = quantizeScale(markerRadius(camera.position.distanceTo(controls.target), { fov_deg: camera.fov, viewportH_px: container.clientHeight, px: 2.5, min_m: 1.5 }));
  if (r === markerScale) return;
  markerScale = r;
  for (const layer of layers) layer.setMarkerScale?.(r);
}

// 출처·기준일: 빌드가 manifest에서 만든 내용. 처음에는 접어 둔다(필수 표기와 기준일 범위는 접힌 줄에 보임).
const credits = await readData('data-credits');
createCreditsPanel(document.getElementById('source'), credits);

// 라벨: 센터 이름 + 도로 이름. 해당 레이어를 끄면 라벨도 숨는다. UI 패널 밑에는 놓지 않는다.
const layerById = Object.fromEntries(layers.map((l) => [l.id, l]));
const labelCandidates = [...stationLabelCandidates(data.stations.stations), ...roadLabelCandidates(roadNet.roads, roadNet.nodes)];
const labels = createLabelLayer(document.getElementById('labels'), labelCandidates, {
  isShown: (kind) => (kind === 'station' ? layerById.stations : layerById.roads).object3d.visible,
});
const panels = ['title', 'layers', 'info', 'source'].map((id) => document.getElementById(id));
let obstacles = [];
function measureObstacles() {
  obstacles = panels.filter((p) => !p.hidden).map((p) => {
    const r = p.getBoundingClientRect();
    return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
  }).filter((r) => r.x1 > r.x0 && r.y1 > r.y0);
}
measureObstacles();
new ResizeObserver(measureObstacles).observe(document.body);
for (const p of panels) new ResizeObserver(measureObstacles).observe(p);

onReadyFrame = {
  before: updateMarkerScale,
  after: () => labels.update(camera, camera.position.distanceTo(controls.target), { width: container.clientWidth, height: container.clientHeight, obstacles }),
};
document.getElementById('loading').hidden = true;
await afterNextRender();
perfMark('ready');
const heapAtReady = performance.memory?.usedJSHeapSize ?? null;

// 성능 측정 모드: 주소 끝에 #perf를 붙여 열면 모든 레이어를 켠 채로 10초 자동 회전하며 평균 fps를 재고 카드로 보여 준다.
if (window.location.hash === '#perf') {
  for (const box of document.querySelectorAll('#layers input[type=checkbox]')) {
    if (!box.checked) box.click();
  }
  card.show({ kind: '성능 측정 (#perf)', title: '측정 중… (10초 자동 회전)', rows: [] }, { pin: true });
  runPerf({ controls }).then(({ rotation: r, idleFrame_ms }) => {
    const info = renderer.info.render;
    const fmt = (v, d = 1) => v.toFixed(d);
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const objects = [];
    scene.traverse((o) => objects.push(o));
    const marks = performance.getEntriesByType('mark');
    const loading = loadingMetrics(marks);
    // scripts/measure.mjs가 읽는 측정 결과. 수치는 원값 그대로 둔다.
    const result = {
      rotation: r,
      loading: {
        ...loading,
        longTasks: summarizeLongTasks(window.__boot?.longTasks, loading.stages.ready),
        heapAtReady_bytes: heapAtReady,
        heapAfterRotation_bytes: performance.memory?.usedJSHeapSize ?? null,
      },
      renderer: { calls: info.calls, triangles: info.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures },
      gpuBytes: gpuBufferBytes(objects),
      webgl: dbg ? { renderer: gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL), vendor: gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) } : null,
      // 측정 창이 뜬 디스플레이. 여러 화면에서 주사율이 다르면(60/120 Hz) vsync 켬 수치가 달라진다.
      display: { screen: [screen.width, screen.height], availLeft: screen.availLeft, idleFrame_ms },
      pixelRatio: renderer.getPixelRatio(),
      viewport: [container.clientWidth, container.clientHeight],
      layersOn: layers.filter((l) => l.object3d.visible).map((l) => l.id),
      labels: labels.placed().length,
    };
    window.__incheonMap.perf = result;
    card.show({
      kind: '성능 측정 (#perf)',
      title: `평균 ${fmt(r.avgFps)} fps · ${r.pass ? '통과' : '미달'} (기준 ${PERF_TARGET_FPS} fps)`,
      rows: [
        ['측정', `${fmt(r.duration_s)}초 자동 회전 360°, ${r.frames}프레임`],
        ['프레임 시간', `p95 ${fmt(r.p95_ms)} ms · 최대 ${fmt(r.max_ms)} ms · 50 ms 초과 ${r.slowFrames}회`],
        ['draw call', String(result.renderer.calls)],
        ['삼각형', result.renderer.triangles.toLocaleString('ko-KR')],
        ['화면', `${result.viewport.join('×')} · 픽셀 비율 ${result.pixelRatio}`],
        ['켜진 레이어', result.layersOn.join(', ')],
      ],
    }, { pin: true });
  });
}

// 브라우저 스모크 테스트에서 상태를 확인하기 위한 읽기 전용 핸들
window.__incheonMap = {
  scene, camera, controls, renderer, counts: base.counts,
  layers: Object.fromEntries(layers.map((l) => [l.id, { count: l.count, visible: () => l.object3d.visible, object3d: l.object3d }])),
  card: { current: () => card.current(), pinned: () => card.isPinned() },
  buildings: { count: buildingLayer.count, triangles: buildingLayer.triangleCount, attributes: buildingLayer.attributes },
  labels: { candidates: labelCandidates.length, placed: () => labels.placed() },
  credits,
  perf: null,
};
