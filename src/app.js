// 남동구 소방 3D 지도 앱 진입점. build.mjs가 이 파일과 로컬 import를 한 모듈로 묶어 HTML에 넣는다.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import { toLocal } from './geo/project.js';
import { createBaseLayers } from './layers/base.js';
import { cameraOffset, fitDistance } from './camera-fit.js';

const readData = (id) => JSON.parse(document.getElementById(id).textContent);

const data = {
  window: readData('data-window'),
  boundary: readData('data-boundary'),
  water: readData('data-water'),
  roads: readData('data-roads'),
  nodes: readData('data-nodes'),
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

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

// 출처·기준일
const osmDate = (data.roads.meta.osmBase ?? '').slice(0, 10);
document.getElementById('attribution').textContent = `지도 데이터 © OpenStreetMap contributors (ODbL), 기준 ${osmDate}`;
document.getElementById('counts').textContent = `도로 ${base.counts.roads.toLocaleString('ko-KR')} · 수계 ${base.counts.water.toLocaleString('ko-KR')}`;

// 브라우저 스모크 테스트에서 상태를 확인하기 위한 읽기 전용 핸들
window.__namdongMap = { scene, camera, controls, renderer, counts: base.counts };
