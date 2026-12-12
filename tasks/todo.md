# Tasks: 인천 남동구 소방 공공데이터 3D 지도 — V1

Source: `SPEC.md`, `tasks/plan.md`

공통 완료 조건 (모든 작업)
- `node --test tests/`가 통과한다.
- 새 동작에는 테스트가 붙어 있다.
- 디버그 출력이 남아 있지 않다.
- 인증키 문자열이 어떤 파일에도 없다.
- 수집·정제 작업은 `maps/manifest.json`과 `docs/process-log.md`를 갱신한다.

---

## Phase 1: 기반과 걷는 뼈대

### Task 1: 프로젝트 골격과 `geo` 라이브러리
**Description:** 디렉터리 구조, 공용 유틸, 좌표 처리 함수를 만든다.
- 공용 유틸: manifest 기록, process-log 추가, 재시도 붙은 fetch, 환경변수 검사
- 좌표 처리: 로컬 투영, TM 정·역변환(EPSG:5179/5186/5174 ↔ WGS84), point-in-polygon, bbox 버퍼, 양자화·차분 인코딩

**Acceptance criteria:**
- [ ] TM 변환이 알려진 기준점 3개 이상에서 오차 1 m 미만이다.
- [ ] 양자화 왕복 오차가 0.05 m 이하다.
- [ ] point-in-polygon이 구멍(hole) 있는 MultiPolygon을 처리한다.
- [ ] 환경변수가 없으면 수집 스크립트가 0이 아닌 코드와 한 줄 안내를 출력하는 헬퍼가 있다.

**Verification:**
- [ ] `node --test tests/geo.test.mjs`

**Dependencies:** None
**Files:** `src/geo/project.js`, `src/geo/tm.js`, `src/geo/polygon.js`, `src/geo/codec.js`, `scripts/lib/common.mjs`, `tests/geo.test.mjs`, `docs/process-log.md`
**Scope:** M

### Task 2: OSM 수집·정제
**Description:** Overpass에서 남동구 행정경계(admin_level=6)를 받아 AOI와 데이터 창(bbox + 2 km)을 정한다. 그 창 안의 도로(`highway`)와 수계·해안선을 받아 `boundary.json`, `roads.json`, `nodes.json`, `water.json`을 만든다. 데이터 창 정의는 `maps/processed/window.json`으로 저장해 다른 정제 단계가 쓰게 한다.

**Acceptance criteria:**
- [ ] 원본이 `maps/raw/osm/`에 저장되어 있고 manifest에 기록되어 있다.
- [ ] `roads`의 모든 노드 id가 `nodes`에 있다. `oneway`와 `name`이 보존되어 있다.
- [ ] 경계 폴리곤이 닫혀 있고 남동구청 좌표를 포함한다.

**Verification:**
- [ ] `node scripts/collect-osm.mjs && node scripts/process.mjs osm`
- [ ] `node --test tests/data.test.mjs` (OSM 계약 부분)

**Dependencies:** Task 1
**Files:** `scripts/collect-osm.mjs`, `scripts/process.mjs`, `scripts/process/osm.mjs`, `tests/data.test.mjs`
**Scope:** M

### Task 3: 단일 HTML 빌드 + 바탕 지도 렌더링 + `verify.mjs`
**Description:** 걷는 뼈대를 만든다.
- `build.mjs`가 템플릿에 JS와 압축 데이터를 인라인으로 넣어 `dist/namdong-map.html`을 만든다.
- 앱은 화이트톤 지면, 남동구 밖 회색 구분, 구 경계, 등급별 도로, 수계를 그린다. OrbitControls를 붙인다.
- `verify.mjs`는 크기, 외부 호스트, 키 문자열, 외부 `fetch`를 검사하고 레이어별 바이트를 출력한다.
- three.js 0.187.0과 Pretendard 버전을 고정한다.

**Acceptance criteria:**
- [ ] `file://`로 열었을 때 콘솔 에러가 0건이고, 남동구 지도가 보이고 회전·확대된다.
- [ ] `verify.mjs`가 통과하고 레이어별 바이트 내역을 출력한다.
- [ ] 외부 요청은 jsdelivr(three.js, 폰트)뿐이다.

**Verification:**
- [ ] `node scripts/build.mjs && node scripts/verify.mjs dist/namdong-map.html`
- [ ] in-app 브라우저로 `file://` 열기, 콘솔 확인, 스크린샷

**Dependencies:** Task 2
**Files:** `scripts/build.mjs`, `scripts/verify.mjs`, `src/index.html`, `src/app.js`, `src/layers/base.js`
**Scope:** M

### Task 4: 아티팩트 게시 스모크 테스트
**Description:** 뼈대 HTML을 Claude 아티팩트로 비공개 게시한다. importmap ESM, 폰트, 인라인 데이터가 CSP 아래에서 동작하는지 확인하고 결과를 process-log에 기록한다. 막히면 three.js를 인라인으로 넣는 방식으로 `build.mjs`를 고친다.

**Acceptance criteria:**
- [ ] 게시한 페이지에서 바탕 지도가 렌더링되고 회전된다.
- [ ] CSP 관련 실패가 있으면 대체안을 적용한 뒤 재게시해 통과한다.

**Verification:**
- [ ] 아티팩트 URL을 열어 스크린샷을 찍고 콘솔을 확인한다.

**Dependencies:** Task 3
**Files:** `scripts/build.mjs` (필요할 때만), `docs/process-log.md`
**Scope:** XS

### ✅ Checkpoint 1: 뼈대
- [ ] 테스트와 `verify.mjs`가 통과한다.
- [ ] `file://`과 아티팩트 양쪽에서 동작한다.
- [ ] **사람 검토:** 화이트톤과 첫 화면 구도

---

## Phase 2: 소방 데이터 레이어 (`DATA_GO_KR_SERVICE_KEY` 필요)

### Task 5: 표준데이터 수집기 + 소화전·급수탑 레이어
**Description:** 표준데이터 API 공용 수집기를 만든다.
- 페이지네이션, 재개, 재시도 3회, 지역 필터 파라미터 탐색 기능을 넣는다.
- 첫 데이터셋으로 `hydrants`를 연결한다. 첫 응답의 필드 이름을 process-log에 기록한다.
- `hydrants.json`을 정제한다.

앱 쪽에는 레이어 공통 인터페이스(`object3d`, `count`, `pick`), 레이어 패널(토글, 개수), 정보 카드 틀을 만들고 소화전 `InstancedMesh`를 올린다.

**Acceptance criteria:**
- [ ] 원본 페이지 JSON과 manifest가 있다. 버린 건수가 사유별로 기록되어 있다.
- [ ] 패널에 표시된 소화전 개수가 `hydrants.json` 건수와 같다.
- [ ] 소화전을 클릭하면 유형과 관할 센터 카드가 뜬다. 토글이 동작한다.

**Verification:**
- [ ] `node scripts/collect-datago.mjs hydrants && node scripts/process.mjs hydrants && node scripts/build.mjs`
- [ ] `node --test tests/`
- [ ] 브라우저에서 클릭과 토글 확인

**Dependencies:** Task 3
**Files:** `scripts/collect-datago.mjs`, `scripts/lib/datago-standard.mjs`, `scripts/process/hydrants.mjs`, `src/layers/hydrants.js`, `src/ui/panel.js`
**Scope:** M

### Task 6: 어린이보호구역·주정차금지구역 레이어
**Description:** Task 5의 수집기에 `schoolzones`와 `noparking` 어댑터를 추가한다. 정제 결과는 다음과 같다.
- 보호구역: 반경 300 m 반투명 앰버 원
- 주정차금지: 좌표가 있으면 보라 선이나 점, 주소만 있으면 버리고 건수를 기록

두 레이어를 패널과 카드에 연결한다.

**Acceptance criteria:**
- [ ] 두 데이터셋의 원본과 manifest가 있고, processed가 계약을 만족한다.
- [ ] 토글, 개수, 정보 카드가 동작한다.
- [ ] 주정차금지의 좌표 유무 판단 결과가 process-log에 있다.

**Verification:**
- [ ] `node scripts/collect-datago.mjs schoolzones noparking && node scripts/process.mjs && node scripts/build.mjs`
- [ ] `node --test tests/`
- [ ] 브라우저 확인

**Dependencies:** Task 5
**Files:** `scripts/process/schoolzones.mjs`, `scripts/process/noparking.mjs`, `src/layers/zones.js`, `tests/data.test.mjs`
**Scope:** M

### Task 7: odcloud 수집기 + 소방서·119안전센터 레이어
**Description:** odcloud 공용 수집기를 만든다. Swagger에서 최신 uddi를 찾은 뒤 page/perPage로 받고, 기준일과 uddi를 manifest에 기록한다. `stations`(좌표)와 `centers`(배치 차량)를 이름 정규화 규칙으로 결합해 `stations.json`을 만든다. 앱에는 소방 레드 마커와 차량 구성 카드를 붙인다.

**Acceptance criteria:**
- [ ] 이름 정규화와 매칭에 단위 테스트가 있다. 매칭되지 않은 센터 목록이 process-log에 있다.
- [ ] 데이터 창 안의 센터마다 `vehicles`가 채워져 있다. 비어 있으면 사유를 기록한다.
- [ ] 센터를 클릭하면 이름, 주소, 차량 종류·대수가 나온다.

**Verification:**
- [ ] `node scripts/collect-datago.mjs stations centers && node scripts/process.mjs stations && node scripts/build.mjs`
- [ ] `node --test tests/`
- [ ] 브라우저 확인

**Dependencies:** Task 5
**Files:** `scripts/lib/datago-odcloud.mjs`, `scripts/process/stations.mjs`, `src/layers/stations.js`, `tests/stations.test.mjs`
**Scope:** M

### Task 8: 불법주정차 단속 레이어
**Description:** odcloud 수집기에 `parkingfines`를 추가한다. 좌표가 있으면 마젠타 점으로 그린다. 없으면 OSM 도로 `name`과 매칭해 도로별 건수를 집계하고 색 단계로 도로를 칠한다. 매칭되지 않은 건수는 manifest에 기록한다.

**Acceptance criteria:**
- [ ] 결정한 방식(점 또는 도로 집계)과 근거가 process-log에 있다.
- [ ] 토글과 카드(장소·건수)가 동작한다.

**Verification:**
- [ ] `node scripts/collect-datago.mjs parkingfines && node scripts/process.mjs parkingfines && node scripts/build.mjs`
- [ ] `node --test tests/`
- [ ] 브라우저 확인

**Dependencies:** Task 7, Task 2
**Files:** `scripts/process/parkingfines.mjs`, `src/layers/parkingfines.js`, `tests/data.test.mjs`
**Scope:** S

### ✅ Checkpoint 2: 소방 데이터
- [ ] data.go.kr 6종이 manifest에 기록되어 있고 계약 테스트를 통과한다.
- [ ] 토글 6종(도로, 소화전, 센터, 보호구역, 주정차금지, 불법주정차)이 동작한다.
- [ ] **사람 검토:** 버린 레코드 사유와 건수, SPEC Open Question 1·3 확정

---

## Phase 3: 브이월드 건물·위성

### Task 9: 무의존성 SHP/DBF 파서
**Description:** `.shp`(Polygon·PolygonZ, 다중 링)와 `.dbf`(CP949, `.cpg`가 있으면 우선)를 스트리밍으로 읽는 파서를 만든다. 수백 MB 파일도 메모리를 넘지 않아야 한다. `.prj` WKT에서 TM 파라미터를 추출한다. 테스트 픽스처는 손으로 만든 작은 SHP/DBF를 쓴다.

**Acceptance criteria:**
- [ ] 픽스처에서 링, 구멍, 속성(한글)이 정확히 읽힌다.
- [ ] `.prj` → `src/geo/tm.js` 파라미터 변환을 테스트로 확인한다.

**Verification:**
- [ ] `node --test tests/shp.test.mjs`

**Dependencies:** Task 1 (키·SHP 없이 진행 가능)
**Files:** `scripts/lib/shp.mjs`, `scripts/lib/dbf.mjs`, `tests/fixtures/*`, `tests/shp.test.mjs`
**Scope:** S

### Task 10: 건물 정제 → `buildings.json`
**Description:** 인천 SHP에서 데이터 창에 걸리는 건물만 잘라 WGS84로 변환한다. 다음을 계산하고, 필드 매핑을 process-log에 기록한다.
- 높이: `높이` → `지상층수 × 3 m` → 3 m 순으로 대체
- `heightSource`, `area_m2`
- 용도, 주소

`collect-vworld.mjs`는 SHP가 있는지 확인하고 manifest에 기록한다.

**Acceptance criteria:**
- [ ] 모든 건물의 `height_m`이 0보다 크다. `heightSource` 분포가 manifest에 있다.
- [ ] 데이터 창 밖 건물이 0건이다. 시흥 구역이 비어 있음을 기록했다.

**Verification:**
- [ ] `node scripts/collect-vworld.mjs && node scripts/process.mjs buildings`
- [ ] `node --test tests/data.test.mjs`

**Dependencies:** Task 9, Task 2, 사람이 SHP 배치
**Files:** `scripts/collect-vworld.mjs`, `scripts/process/buildings.mjs`, `tests/data.test.mjs`
**Scope:** S

### Task 11: 압축 인코딩 + 용량 예산 리포트
**Description:** `build.mjs`의 데이터 인라인을 압축 형식으로 바꾼다. 로컬 0.1 m 정수, 차분, 문자열 사전, 정수 배열을 base64로 묶는다. 앱 쪽 디코더도 만든다. 레이어별 바이트 예산 표를 출력하고, 16 MiB를 넘으면 SPEC 순서대로 ②(20 m² 미만 제외), ③(창 축소) 옵션을 적용할 수 있게 한다.

**Acceptance criteria:**
- [ ] 인코딩 → 디코딩 왕복 테스트가 통과한다 (좌표 오차 0.05 m 이하, 속성 동일).
- [ ] 건물을 포함한 HTML이 16 MiB 미만이다. 적용한 축소 단계와 크기가 process-log에 있다.

**Verification:**
- [ ] `node --test tests/codec.test.mjs`
- [ ] `node scripts/build.mjs && node scripts/verify.mjs dist/namdong-map.html`

**Dependencies:** Task 10
**Files:** `src/geo/codec.js`, `scripts/build.mjs`, `src/data/decode.js`, `tests/codec.test.mjs`
**Scope:** M

### Task 12: 3D 건물 렌더링 + 피킹
**Description:** 디코딩한 외곽선을 삼각분할(earcut 직접 구현 또는 three.js `ShapeUtils`)한다. 이를 돌출해 병합 `BufferGeometry` 1~2개로 만들고, 흰 매트 재질과 방향광으로 음영을 넣는다. 삼각형 범위 → 건물 id 표로 피킹해 정보 카드(용도, 층수, 높이, 주소)를 띄운다. 레이어 토글을 연결한다.

**Acceptance criteria:**
- [ ] 패널에 표시된 건물 개수가 `buildings.json`(축소 적용 후) 건수와 같다.
- [ ] 아무 건물이나 클릭하면 맞는 카드가 뜬다 (샘플 5개를 원본과 대조).
- [ ] 건물 레이어의 draw call이 2회 이하다.

**Verification:**
- [ ] `node scripts/build.mjs`
- [ ] 브라우저에서 클릭 확인, `renderer.info` 확인, 스크린샷

**Dependencies:** Task 11
**Files:** `src/layers/buildings.js`, `src/app.js`, `src/ui/panel.js`
**Scope:** M

### Task 13: 위성사진
**Description:**
1. 브이월드 이용약관에서 타일 저장과 재배포가 허용되는지 확인하고 근거를 process-log에 기록한다. 금지라면 여기서 레이어를 제외하고 종료한다.
2. 허용이면 집중구역(간석오거리역 중심 2 km × 1.5 km)을 덮는 z17 WMTS 타일을 받아 `maps/raw/vworld/satellite/`에 저장하고 `satellite.json`을 만든다.
3. 앱에서 canvas로 타일을 이어 붙여 바닥 텍스처로 쓴다. EPSG:3857 → 로컬 매핑을 하고, 가장자리는 흰 지면으로 페이드한다. 토글을 붙인다.

**Acceptance criteria:**
- [ ] 약관 판단 근거가 기록되어 있다.
- [ ] (허용 시) 타일이 집중구역을 빈틈없이 덮는다 (테스트).
- [ ] (허용 시) 기준 교차로 3곳에서 OSM 도로와 사진의 어긋남이 5 m 이하다.

**Verification:**
- [ ] `node scripts/collect-vworld.mjs satellite && node scripts/process.mjs satellite && node scripts/build.mjs`
- [ ] `node --test tests/`
- [ ] 브라우저에서 확대해 정합 확인, 스크린샷

**Dependencies:** Task 3, `VWORLD_API_KEY`
**Files:** `scripts/collect-vworld.mjs`, `scripts/process/satellite.mjs`, `src/layers/satellite.js`, `tests/data.test.mjs`
**Scope:** M

### ✅ Checkpoint 3: 건물·위성
- [ ] HTML이 16 MiB 미만이고 예산 표가 process-log에 있다.
- [ ] 위성과 벡터의 정합이 확인되었다.
- [ ] **사람 검토:** 건물 표현과 위성 정합

---

## Phase 4: 마감

### Task 14: 라벨, 출처·기준일 표기, 첫 화면 카메라
**Description:** 센터 이름과 주요 도로 이름 라벨을 붙이고, 확대 수준에 따라 개수를 조절한다. 출처 패널에는 9개 소스, 기준일, 「ⓒ 브이월드」, OSM 기여자, 시흥 구역 건물 없음을 표기한다. 첫 화면은 남동구 전체가 들어오는 비스듬한 시점에 초점을 간석오거리에 둔다.

**Acceptance criteria:**
- [ ] 라벨끼리 겹치지 않는다. 확대할수록 라벨이 늘어난다.
- [ ] 출처 패널의 기준일이 manifest와 일치한다.

**Verification:**
- [ ] 브라우저에서 줌 3단계 스크린샷
- [ ] `node --test tests/`

**Dependencies:** Task 12, Task 13
**Files:** `src/layers/labels.js`, `src/ui/credits.js`, `src/app.js`
**Scope:** S

### Task 15: 성능 측정·튜닝
**Description:** 전체 레이어를 켜고 자동 회전하는 10초 구간의 평균 fps를 측정하는 디버그 모드(`#perf`)를 만든다. 50 fps에 못 미치면 다음 순서로 튜닝한다: 그림자 → 픽셀 비율 상한 → 건물 구역 분할 컬링 → 라벨 수.

**Acceptance criteria:**
- [ ] 측정값과 적용한 튜닝이 process-log에 있다.
- [ ] 평균 50 fps 이상이다.

**Verification:**
- [ ] in-app 브라우저에서 `#perf` 실행 결과 확인

**Dependencies:** Task 14
**Files:** `src/app.js`, `src/perf.js`
**Scope:** S

### Task 16: 최종 검증, 게시, process-log 마무리
**Description:**
1. 전체 파이프라인을 처음부터 다시 실행한다 (원본 캐시 사용).
2. `verify.mjs`, 테스트, 브라우저 스모크(`file://`)를 돌린다.
3. 아티팩트로 게시하고 게시본에서 스모크를 다시 돌린다.
4. SPEC 성공 기준 1~10 대조표를 process-log에 작성한다.

**Acceptance criteria:**
- [ ] SPEC 성공 기준 10개에 각각 근거(명령 출력, 스크린샷, URL)가 있다.
- [ ] 아티팩트 URL이 기록되어 있다.

**Verification:**
- [ ] `node scripts/process.mjs && node scripts/build.mjs && node scripts/verify.mjs dist/namdong-map.html && node --test tests/`
- [ ] 아티팩트 스모크

**Dependencies:** Task 15
**Files:** `docs/process-log.md`
**Scope:** S

### ✅ Checkpoint: Complete
- [ ] SPEC 성공 기준 1~10 충족
- [ ] **사람 검토** → V1 종료, V2 delta spec 착수
