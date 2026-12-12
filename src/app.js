// 소방 3D 지도 앱 진입점(지역은 빌드가 넣은 data-window가 정한다). build.mjs가 이 파일과 로컬 import를 한 모듈로 묶어 HTML에 넣는다.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import { toLocal, setOrigin } from './geo/project.js';
import { createBaseLayers } from './layers/base.js';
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
import { runPerf, PERF_TARGET_FPS } from './perf.js';

const readData = (id) => JSON.parse(document.getElementById(id).textContent);

// 투영 원점은 지역 설정에서 온다(regions/<지역>.json → window.json → data-window). 다른 좌표 변환보다 먼저 정한다.
const windowData = readData('data-window');
setOrigin(windowData.origin);

// 도로·노드는 압축 형식(src/geo/codec.js)으로 들어 있다.
const roadsPayload = readData('data-roads');
const roadNet = decodeRoads(roadsPayload);
const buildingsPayload = readData('data-buildings');

const data = {
  window: windowData,
  boundary: readData('data-boundary'),
  water: readData('data-water'),
  roads: { meta: roadsPayload.meta, roads: roadNet.roads },
  nodes: { nodes: roadNet.nodes },
  hydrants: readData('data-hydrants'),
  schoolzones: readData('data-schoolzones'),
  stations: readData('data-stations'),
};

const container = document.getElementById('map');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setClearColor('#ffffff');
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight('#ffffff', '#e6e8ec', 1.2));
const sun = new THREE.DirectionalLight('#ffffff', 1.6);
sun.position.set(-3000, 6000, 2000);
scene.add(sun);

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

// 첫 화면: 집중구역(간석오거리역)을 초점으로, 남동구 경계 전체가 화면 90% 안에 들어오는 비스듬한 시점
const camera = new THREE.PerspectiveCamera(35, container.clientWidth / container.clientHeight, 5, 200000);
const TILT_DEG = 50;
const [fx, fz] = toLocal(data.window.focus.center);
const target = [fx, 0, fz];
const aoiPoints = [];
for (const poly of data.boundary.geometry.type === 'Polygon' ? [data.boundary.geometry.coordinates] : data.boundary.geometry.coordinates) {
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
const credits = readData('data-credits');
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

let lastFrame_ms = null;
renderer.setAnimationLoop((now) => {
  // deltaTime을 넘기면 자동 회전(#perf)이 프레임률과 관계없이 시간 기준으로 돈다. 감쇠 동작은 그대로다.
  controls.update(lastFrame_ms === null ? null : (now - lastFrame_ms) / 1000);
  lastFrame_ms = now;
  updateMarkerScale();
  renderer.render(scene, camera);
  labels.update(camera, camera.position.distanceTo(controls.target), { width: container.clientWidth, height: container.clientHeight, obstacles });
});

// 성능 측정 모드: 주소 끝에 #perf를 붙여 열면 모든 레이어를 켠 채로 10초 자동 회전하며 평균 fps를 재고 카드로 보여 준다.
if (window.location.hash === '#perf') {
  for (const box of document.querySelectorAll('#layers input[type=checkbox]')) {
    if (!box.checked) box.click();
  }
  card.show({ kind: '성능 측정 (#perf)', title: '측정 중… (10초 자동 회전)', rows: [] }, { pin: true });
  runPerf({ controls }).then((r) => {
    const info = renderer.info.render;
    const fmt = (v, d = 1) => v.toFixed(d);
    const result = {
      ...r,
      drawCalls: info.calls,
      triangles: info.triangles,
      pixelRatio: renderer.getPixelRatio(),
      viewport: [container.clientWidth, container.clientHeight],
      layersOn: layers.filter((l) => l.object3d.visible).map((l) => l.id),
      labels: labels.placed().length,
    };
    window.__namdongMap.perf = result;
    card.show({
      kind: '성능 측정 (#perf)',
      title: `평균 ${fmt(r.avgFps)} fps · ${r.pass ? '통과' : '미달'} (기준 ${PERF_TARGET_FPS} fps)`,
      rows: [
        ['측정', `${fmt(r.duration_s)}초 자동 회전 360°, ${r.frames}프레임`],
        ['프레임 시간', `p95 ${fmt(r.p95_ms)} ms · 최대 ${fmt(r.max_ms)} ms · 50 ms 초과 ${r.slowFrames}회`],
        ['draw call', String(result.drawCalls)],
        ['삼각형', result.triangles.toLocaleString('ko-KR')],
        ['화면', `${result.viewport.join('×')} · 픽셀 비율 ${result.pixelRatio}`],
        ['켜진 레이어', result.layersOn.join(', ')],
      ],
    }, { pin: true });
  });
}

// 브라우저 스모크 테스트에서 상태를 확인하기 위한 읽기 전용 핸들
window.__namdongMap = {
  scene, camera, controls, renderer, counts: base.counts,
  layers: Object.fromEntries(layers.map((l) => [l.id, { count: l.count, visible: () => l.object3d.visible, object3d: l.object3d }])),
  card: { current: () => card.current(), pinned: () => card.isPinned() },
  buildings: { count: buildingLayer.count, triangles: buildingLayer.triangleCount, attributes: buildingLayer.attributes },
  labels: { candidates: labelCandidates.length, placed: () => labels.placed() },
  credits,
  perf: null,
};
