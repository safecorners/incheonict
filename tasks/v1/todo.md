# Tasks: 인천 남동구 소방 공공데이터 3D 지도 — V1

Source: `SPEC.md`, `tasks/v1/plan.md` (2026-12-12 재분할, 19개 작업)

**공통 완료 조건** (모든 작업)
- 실패하는 테스트를 먼저 쓴다(RED). 그다음 통과시키고(GREEN) 정리한다.
- `node --test tests/`가 전부 통과한다.
- 디버그 출력이 남아 있지 않다.
- 인증키 문자열이 어떤 파일·로그에도 없다.
- 수집·정제 작업은 `maps/manifest.json`과 `docs/process-log.md`를 갱신한다.
- 작업 단위로 커밋한다.

---

## Phase 1: 기반과 걷는 뼈대

### Task 1: `geo` 라이브러리
**Description:** 스크립트와 앱이 함께 쓰는 순수 좌표 함수를 만든다.
- 로컬 투영: `toLocal` / `fromLocal`
- EPSG:5186 TM 정·역변환 (GRS80)
- `normalizeLonLat(a, b)`: 값의 범위로 위경도 순서를 판별하고, 판별 불가면 `null`
- point-in-polygon: 구멍 있는 MultiPolygon 포함
- bbox 계산과 m 단위 버퍼

**Acceptance criteria:**
- [x] EPSG:5186 → WGS84 변환이 알려진 기준점 3곳 이상에서 오차 1 m 미만이다. 기준점은 국토지리정보원 기준점 또는 SHP 건물과 OSM 공통 지물에서 고른다.
- [x] `normalizeLonLat`이 정상, 뒤바뀜, 빈 값, 범위 밖 네 경우를 처리한다.
- [x] point-in-polygon이 구멍 안의 점을 밖으로 판정한다.

**Verification:**
- [x] `node --test tests/geo.test.mjs`

**Dependencies:** None
**Files:** `src/geo/project.js`, `src/geo/tm.js`, `src/geo/polygon.js`, `tests/geo.test.mjs`
**Scope:** S

### Task 2: 수집 공용 모듈
**Description:** 모든 수집기가 쓰는 네트워크·기록 계층을 만든다.
- `readKey(name)`: 환경변수 확인, 한 번 `decodeURIComponent`. 없으면 한 줄 안내와 함께 종료
- `maskUrl(url)`: `serviceKey`, `key`, `apiKey` 값을 `***`로 가림
- `fetchWithRetry(urls[], opts)`: 서버 목록을 돌며 3회씩 재시도. 모두 실패하면 시도 내역을 담은 오류를 던짐
- `cachedFetch(rawPath, fetcher)`: 원본 파일이 있으면 네트워크를 건너뜀
- `writeManifestEntry(entry)`: id 기준으로 병합
- `appendProcessLog(section, lines)`

**Acceptance criteria:**
- [x] `maskUrl`이 인코딩된 키, 디코딩된 키, 여러 파라미터 경우 모두 키를 가린다.
- [x] `fetchWithRetry`가 가짜 fetch로 "첫 서버 실패 → 둘째 서버 성공"과 "전부 실패 → 시도 내역 오류"를 처리한다.
- [x] manifest가 같은 id를 덮어쓰고 다른 id는 보존한다.

**Verification:**
- [x] `node --test tests/common.test.mjs`

**Dependencies:** None
**Files:** `scripts/lib/common.mjs`, `tests/common.test.mjs`, `docs/process-log.md`
**Scope:** S

### Task 3: OSM 수집·정제
**Description:** Overpass 미러 목록(주 서버 `overpass-api.de`는 차단되어 제외)을 `fetchWithRetry`로 돌며 받는다.
1. 남동구 행정경계(admin_level=6)를 받아 AOI와 데이터 창(bbox + 2 km)을 정하고 `maps/processed/window.json`에 저장한다.
2. 창 안의 도로(`highway`)와 수계·해안선을 받는다.
3. `boundary.json`, `roads.json`, `nodes.json`, `water.json`을 만든다.

미러가 모두 실패하면 시도한 서버와 오류를 출력하고, "VPN을 켠 뒤 다시 실행하세요" 안내와 함께 0이 아닌 코드로 멈춘다.

**Acceptance criteria:**
- [x] 원본이 `maps/raw/osm/`에 있고, manifest에 사용한 서버와 네트워크 경로(VPN 여부)가 기록되어 있다.
- [x] `roads`의 모든 노드 id가 `nodes`에 있다. `oneway`와 `name`이 보존되어 있다.
- [x] 경계 폴리곤이 닫혀 있고 남동구청(126.7320, 37.4463)을 포함한다.

**Verification:**
- [x] `node scripts/collect-osm.mjs && node scripts/process.mjs osm`
- [x] `node --test tests/osm.test.mjs` (정제 로직은 작은 Overpass 응답 픽스처로 테스트)

**Dependencies:** Task 1, Task 2
**Files:** `scripts/collect-osm.mjs`, `scripts/process.mjs`, `scripts/process/osm.mjs`, `tests/osm.test.mjs`, `tests/fixtures/overpass-small.json`
**Scope:** M

### Task 4: 단일 HTML 빌드 + 바탕 지도 렌더링 + `verify.mjs`
**Description:** 걷는 뼈대를 만든다.
- `build.mjs`는 템플릿에 JS와 데이터를 인라인으로 넣는다. 이 단계에서는 압축하지 않은 JSON을 쓴다.
- 앱은 화이트톤 지면, 남동구 밖 회색, 구 경계, 등급별 도로, 수계를 그리고 OrbitControls를 붙인다.
- `verify.mjs`는 크기(16 MiB), 외부 호스트(jsdelivr만), 키 문자열(두 환경변수 값), 외부 `fetch(`를 검사하고 레이어별 바이트를 출력한다.
- three.js 0.187.0과 Pretendard 버전을 고정한다.

**Acceptance criteria:**
- [x] `file://`로 열었을 때 콘솔 에러가 0건이고, 남동구 지도가 보이고 회전·확대된다.
- [x] `verify.mjs`가 통과하고, 일부러 키 문자열을 넣은 파일에는 실패한다.

**Verification:**
- [x] `node scripts/build.mjs && node scripts/verify.mjs dist/namdong-map.html`
- [x] `node --test tests/verify.test.mjs`
- [x] in-app 브라우저로 `file://` 열기, 콘솔 확인, 스크린샷 — 패널이 2 MB 넘는 file://을 못 열어 headless Chrome(file://)과 패널(localhost)로 나눠 확인 (process-log Task 4)

**Dependencies:** Task 3
**Files:** `scripts/build.mjs`, `scripts/verify.mjs`, `src/index.html`, `src/app.js`, `src/layers/base.js`
**Scope:** M

### Task 5: 아티팩트 게시 스모크 테스트
**Description:** 뼈대 HTML을 Claude 아티팩트로 비공개 게시한다. importmap ESM, 폰트, 인라인 데이터가 CSP 아래에서 동작하는지 확인하고 결과를 process-log에 기록한다. 막히면 three.js를 인라인으로 넣는 방식으로 `build.mjs`를 고친다.

**Acceptance criteria:**
- [x] 게시한 페이지에서 바탕 지도가 렌더링되고 회전된다.
- [x] 실패가 있었다면 대체안을 적용해 재게시한 뒤 통과한다.

**Verification:**
- [x] 아티팩트 URL 열기, 스크린샷, 콘솔 확인

**Dependencies:** Task 4
**Files:** `scripts/build.mjs` (필요할 때만), `docs/process-log.md`
**Scope:** XS

### ✅ Checkpoint 1: 뼈대
- [x] 테스트와 `verify.mjs`가 통과한다.
- [x] `file://`과 아티팩트 양쪽에서 동작한다.
- [x] **사람 검토:** 화이트톤과 첫 화면 구도 (2026-12-12 승인: 구도·수계 선 색·톤 모두 현행 유지)

---

## Phase 2: 소방 데이터 레이어

### Task 6: 소화전·급수탑 데이터
**Description:** 표준데이터 API 공용 수집기(`datago-standard.mjs`)를 만든다.
- 응답은 `response` 래퍼 없이 `header`·`body`가 최상위에 있다.
- `numOfRows=1000`으로 페이지를 넘기고, 중단 지점부터 재개한다.

`hydrants`를 `ctprvnNm=인천광역시`(약 10,848건)와 `signguNm=시흥시`(약 1,029건)로 받아 데이터 창으로 거른다. 결과는 `hydrants.json`(`id`, `type`, `center?`, 좌표)이다.

**Acceptance criteria:**
- [x] 원본 페이지 JSON이 `maps/raw/datago/hydrants/`에 있다. manifest에 지역별 건수, 창 안 건수, 버린 사유별 건수가 있다.
- [x] 응답 파싱과 정제 로직을 실제 응답 형태의 픽스처로 테스트한다.

**Verification:**
- [x] `node scripts/collect-datago.mjs hydrants && node scripts/process.mjs hydrants`
- [x] `node --test tests/hydrants.test.mjs`

**Dependencies:** Task 2, Task 3
**Files:** `scripts/collect-datago.mjs`, `scripts/lib/datago-standard.mjs`, `scripts/process/hydrants.mjs`, `tests/hydrants.test.mjs`, `tests/fixtures/datago-standard-page.json`
**Scope:** M

### Task 7: 소화전·급수탑 레이어 + 레이어 패널·정보 카드 틀
**Description:** 앱에 레이어 공통 인터페이스(`object3d`, `count`, `pick`)를 만든다. 레이어 패널(토글, 개수)과 정보 카드도 만든다. 소화전·급수탑을 진한 파랑 `InstancedMesh`로 올리고, 도로 레이어도 패널에 연결한다.

**Acceptance criteria:**
- [x] 패널에 표시된 소화전 개수가 `hydrants.json` 건수와 같다.
- [x] 소화전을 클릭하면 유형과 관할 센터 카드가 뜬다. 도로와 소화전 토글이 동작한다.

**Verification:**
- [x] `node scripts/build.mjs && node scripts/verify.mjs dist/namdong-map.html`
- [x] 브라우저에서 클릭·토글 확인, 스크린샷

**Dependencies:** Task 4, Task 6
**Files:** `src/layers/hydrants.js`, `src/ui/panel.js`, `src/ui/card.js`, `src/app.js`, `scripts/build.mjs`
**Scope:** M

### Task 8: 어린이보호구역
**Description:** 표준데이터 수집기에 `schoolzones` 어댑터를 추가한다. 시도·시군구 필터가 거부되므로 전국 14,613건(15회 호출)을 받아 데이터 창으로 거른다. 결과는 `schoolzones.json`(`id`, `facility`, `radius_m`=300)이고, 앰버 반투명 원 레이어와 토글, 카드(대상 시설명)를 붙인다.

**Acceptance criteria:**
- [x] 원본과 manifest가 있고 processed가 계약을 만족한다.
- [x] 패널 개수가 processed 건수와 같다. 토글과 카드가 동작한다.

**Verification:**
- [x] `node scripts/collect-datago.mjs schoolzones && node scripts/process.mjs schoolzones && node scripts/build.mjs`
- [x] `node --test tests/`
- [x] 브라우저 확인

**Dependencies:** Task 6, Task 7
**Files:** `scripts/process/schoolzones.mjs`, `src/layers/schoolzones.js`, `tests/schoolzones.test.mjs`
**Scope:** S

### Task 9: 소방서·안전센터 데이터
**Description:** odcloud 공용 수집기(`datago-odcloud.mjs`)를 만든다. Swagger에서 최신 uddi를 찾고 `page`/`perPage`로 받으며, 기준일과 uddi를 manifest에 기록한다. `stations`(1,216건)와 `centers`(57건)를 받아 다음 규칙으로 `stations.json`을 만든다.
- 좌표는 `normalizeLonLat`으로 판별한다. `stations`는 `X좌표`=위도이고, `centers`는 7건이 뒤바뀌어 있다.
- 이름은 `공단소방서-논현-119 안전센터`, `공단_고잔` 형식에서 센터명을 뽑아 정규화하고 두 데이터를 결합한다.
- 좌표는 `centers`가 유효하면 그것을, 아니면 `stations`를 쓰고 `coordSource`에 남긴다.
- 남동소방서 산하(간석·만수·구월·담방)는 `vehicles: null`로 둔다 (V3).

**Acceptance criteria:**
- [x] 센터명 추출·정규화·매칭에 단위 테스트가 있다. 매칭되지 않은 이름 목록이 process-log에 있다.
- [x] 뒤바뀐 좌표 건수와 `coordSource` 분포가 manifest에 있다. 모든 점이 데이터 창 안에 있다.

**Verification:**
- [x] `node scripts/collect-datago.mjs stations centers && node scripts/process.mjs stations`
- [x] `node --test tests/stations.test.mjs`

**Dependencies:** Task 1, Task 2, Task 3
**Files:** `scripts/lib/datago-odcloud.mjs`, `scripts/process/stations.mjs`, `tests/stations.test.mjs`, `tests/fixtures/odcloud-page.json`
**Scope:** M

### Task 10: 소방서·안전센터 레이어
**Description:** 소방 레드 마커(소방서와 안전센터 모양 구분)를 올리고 토글을 연결한다. 정보 카드에는 이름, 소속, 주소, 차량 종류·대수를 넣는다. `vehicles`가 `null`이면 차량 항목을 숨긴다.

**Acceptance criteria:**
- [x] 패널 개수가 `stations.json` 건수와 같다.
- [x] 차량 정보가 있는 센터와 없는 센터(예: 간석) 카드가 각각 올바르게 나온다.

**Verification:**
- [x] `node scripts/build.mjs`
- [x] 브라우저 확인, 스크린샷

**Dependencies:** Task 7, Task 9
**Files:** `src/layers/stations.js`, `src/app.js`
**Scope:** S

### ✅ Checkpoint 2: 소방 데이터
- [x] data.go.kr 4종이 manifest에 기록되어 있고 계약 테스트를 통과한다.
- [x] 토글 4종(도로, 소화전, 보호구역, 센터)이 동작한다.
- [x] **사람 검토:** 버린 레코드 사유와 건수, 좌표 뒤바뀜 처리 결과 (2026-12-12 승인)

---

## Phase 3: 브이월드 건물·위성

### Task 11: 무의존성 SHP/DBF 스트리밍 파서
**Description:** 큰 파일을 메모리에 올리지 않고 레코드 단위로 읽는 파서를 만든다.
- `.shp`: Polygon(다중 링, 구멍)을 읽는다. 레코드 bbox로 빠르게 거른다.
- `.dbf`: 헤더의 필드 정의대로 읽는다. CP949로 디코딩하고 NUL과 공백을 잘라낸다.
- `.prj`: WKT에서 TM 파라미터를 추출한다.

테스트 픽스처는 손으로 만든 작은 SHP/DBF를 쓴다.

**Acceptance criteria:**
- [x] 픽스처에서 링, 구멍, 한글 속성, NUL로 채운 빈 필드가 정확히 읽힌다.
- [x] 실제 `AL_D010_28_20261209.prj`에서 EPSG:5186 파라미터를 추출한다.
- [x] 실제 파일 앞 1,000건을 읽을 때 메모리 증가가 100 MB 미만이다 (측정값을 process-log에 기록).

**Verification:**
- [x] `node --test tests/shp.test.mjs`

**Dependencies:** Task 1
**Files:** `scripts/lib/shp.mjs`, `scripts/lib/dbf.mjs`, `tests/shp.test.mjs`, `tests/fixtures/mini.shp|shx|dbf`
**Scope:** S

### Task 12: 건물 정제 → `buildings.json`
**Description:** 인천 SHP 310,214건을 스트리밍으로 읽어 데이터 창에 걸리는 건물만 남긴다. EPSG:5186 → WGS84로 변환하고, SPEC의 속성 매핑을 적용한다.
- `A1` → `id`, `A9` → `use`, `A16` → 높이, `A26` → 층수
- `A4` + `A5` → `address`, `A24` + `A25` → `name`
- `A12` → `area_m2`, `A2` → `pnu`

높이는 `A16 > 0`이면 그대로 쓰고, 아니면 `A26 × 3 m`, 그것도 없으면 3 m로 채운다. `collect-vworld.mjs`는 SHP 4개 파일이 있는지 확인하고 manifest에 기록한다.

**Acceptance criteria:**
- [x] 모든 건물의 `height_m`이 0보다 크다. `heightSource` 분포와 시군구별 건수가 manifest에 있다.
- [x] 데이터 창 밖 건물이 0건이다. 시흥 구역이 비어 있음을 기록했다.
- [x] 샘플 5개 건물의 속성이 원본 DBF와 일치한다 (테스트).

**Verification:**
- [x] `node scripts/collect-vworld.mjs buildings && node scripts/process.mjs buildings`
- [x] `node --test tests/buildings.test.mjs`

**Dependencies:** Task 3, Task 11
**Files:** `scripts/collect-vworld.mjs`, `scripts/process/buildings.mjs`, `tests/buildings.test.mjs`
**Scope:** S

### Task 13: 압축 인코딩 + 용량 예산 리포트
**Description:** 빌드의 데이터 인라인을 압축 형식으로 바꾼다. 로컬 0.1 m 정수, 차분, 문자열 사전을 쓰고, 정수 배열은 base64로 묶는다. 앱 쪽 디코더도 만든다. 레이어별 바이트 예산 표를 출력하고, 16 MiB를 넘으면 SPEC 순서대로 축소 옵션을 적용한다.
- `--min-area 20`: 20 m² 미만 건물 제외
- `--buffer 500`: 데이터 창 축소

**Acceptance criteria:**
- [x] 인코딩 → 디코딩 왕복 테스트가 통과한다 (좌표 오차 0.05 m 이하, 속성 동일).
- [x] 건물을 포함한 HTML이 16 MiB 미만이다. 적용한 축소 단계와 크기가 process-log에 있다.

**Verification:**
- [x] `node --test tests/codec.test.mjs`
- [x] `node scripts/build.mjs && node scripts/verify.mjs dist/namdong-map.html`

**Dependencies:** Task 4, Task 12
**Files:** `src/geo/codec.js`, `src/data/decode.js`, `scripts/build.mjs`, `tests/codec.test.mjs`
**Scope:** M

### Task 14: 3D 건물 렌더링 + 피킹
**Description:** 디코딩한 외곽선을 three.js `ShapeUtils`로 삼각분할해 돌출하고, 병합 `BufferGeometry` 1~2개로 만든다. 흰 매트 재질과 방향광으로 음영을 넣는다. 삼각형 범위 → 건물 id 표로 피킹해 정보 카드(용도, 층수, 높이, 주소, 건물명)를 띄우고 토글을 연결한다.

**Acceptance criteria:**
- [x] 패널 건물 개수가 축소 적용 후 `buildings.json` 건수와 같다.
- [x] 클릭한 건물 5개의 카드가 원본과 일치한다.
- [x] 건물 레이어 draw call이 2회 이하다 (`renderer.info`).

**Verification:**
- [x] `node scripts/build.mjs`
- [x] 브라우저 클릭 확인, 스크린샷

**Dependencies:** Task 7, Task 13
**Files:** `src/layers/buildings.js`, `src/app.js`
**Scope:** M

### Task 15: 위성 타일 수집
**Description:**
1. 브이월드 이용약관에서 타일 저장·재배포 허용 여부를 확인한다. 키로 Satellite 레이어 타일 1장이 열리는지도 확인한다. 둘 다 근거를 process-log에 남긴다. 둘 중 하나라도 막히면 위성 레이어를 제외하고 T16을 건너뛴다.
2. 허용이면 집중구역(간석오거리역 중심 2 km × 1.5 km)을 덮는 z17 타일(약 60장)을 받아 `maps/raw/vworld/satellite/z17/`에 저장하고 `satellite.json`을 만든다.

**Acceptance criteria:**
- [x] 약관과 레이어 접근 확인 결과가 기록되어 있다. (약관 제19조로 제외, 타일 접근은 200 OK)
- [x] ~~(허용 시) 타일 색인이 집중구역을 빈틈없이 덮는다~~ — 허용되지 않아 해당 없음

**Verification:**
- [x] `node scripts/collect-vworld.mjs satellite` (접근 확인과 판단 기록. 받을 타일이 없어 정제 단계는 없음)
- [x] `node --test tests/satellite.test.mjs`

**Dependencies:** Task 2
**Files:** `scripts/collect-vworld.mjs`, `scripts/process/satellite.mjs`, `tests/satellite.test.mjs`
**Scope:** S

### Task 16: 위성 바닥 텍스처 렌더링 — 건너뜀 (Task 15에서 약관상 제외)
**Description:** 타일 data URI를 canvas로 이어 붙여 텍스처 한 장으로 만든다. EPSG:3857 타일 경계를 로컬 좌표로 매핑한 평면에 입히고, 가장자리는 흰 지면으로 페이드한다. 토글을 연결하고 출처를 표기한다.

**Acceptance criteria:**
- [x] ~~기준 교차로 3곳에서 OSM 도로와 사진의 어긋남이 5 m 이하다 (측정값을 process-log에 기록).~~ — 위성 제외로 해당 없음
- [x] ~~토글이 동작하고 「ⓒ 브이월드」가 표시된다.~~ — 위성 제외로 해당 없음

**Verification:**
- [x] ~~`node scripts/build.mjs && node scripts/verify.mjs dist/namdong-map.html`~~ — 위성 제외로 해당 없음
- [x] ~~브라우저에서 확대해 정합 확인, 스크린샷~~ — 위성 제외로 해당 없음

**Dependencies:** Task 4, Task 15
**Files:** `src/layers/satellite.js`, `scripts/build.mjs`, `src/app.js`
**Scope:** S

### ✅ Checkpoint 3: 건물·위성
- [x] HTML이 16 MiB 미만이고 예산 표가 process-log에 있다. (8.25 MiB)
- [x] 위성과 벡터의 정합이 5 m 이하다 (위성 제외 시 그 근거). — 약관 제19조로 제외, 근거는 process-log Task 15
- [x] **사람 검토:** 건물 표현과 위성 정합 — 2026-12-12 사용자 승인(건물 표현 승인, 위성 제외 수용, 경계 315동 버림 유지)

---

## Phase 4: 마감

### Task 17: 라벨, 출처·기준일 표기, 첫 화면 카메라
**Description:** 센터 이름과 주요 도로 이름 라벨을 붙이고, 확대 수준에 따라 개수를 조절한다. 출처 패널에는 7개 소스와 기준일, 「ⓒ 브이월드」, OSM 기여자, 시흥 구역 건물 없음을 표기한다. 첫 화면은 남동구 전체가 들어오는 비스듬한 시점에 초점을 간석오거리에 둔다.

**Acceptance criteria:**
- [x] 라벨끼리 겹치지 않는다. 확대할수록 라벨이 늘어난다. (브라우저 4단계 20→25→31→43개, 겹침 0)
- [x] 출처 패널의 기준일이 manifest와 일치한다 (빌드 시 manifest에서 주입).

**Verification:**
- [x] 브라우저에서 줌 3단계 스크린샷 (4단계, process-log Task 17)
- [x] `node --test tests/`

**Dependencies:** Task 10, Task 14, Task 16
**Files:** `src/layers/labels.js`, `src/ui/credits.js`, `src/app.js`, `scripts/build.mjs`
**Scope:** S

### Task 18: 성능 측정·튜닝
**Description:** 전체 레이어를 켜고 10초 자동 회전하며 평균 fps를 재는 `#perf` 모드를 만든다. 50 fps에 못 미치면 그림자 → 픽셀 비율 상한 → 건물 구역 분할 컬링 → 라벨 수 순서로 튜닝한다.

**Acceptance criteria:**
- [x] 측정값과 적용한 튜닝이 process-log에 있다. (튜닝 불필요, 근거 기록)
- [x] 평균 50 fps 이상이다. (M3 Pro, 픽셀 비율 2: vsync 60.0 fps, 제한 해제 422 fps)

**Verification:**
- [x] in-app 브라우저에서 `#perf` 결과 확인 — 패널이 숨겨져 rAF 1 Hz로 묶여, 같은 Mac의 Chrome(Metal GPU)을 CDP로 띄워 측정 (process-log Task 18)

**Dependencies:** Task 17
**Files:** `src/perf.js`, `src/app.js`
**Scope:** S

### Task 19: 최종 검증, 게시, process-log 마무리
**Description:**
1. 정제부터 전체 파이프라인을 다시 실행한다 (원본 캐시 사용).
2. 테스트, `verify.mjs`, `file://` 스모크를 돌린다.
3. 아티팩트로 게시하고 게시본에서 스모크를 다시 돌린다.
4. SPEC 성공 기준 1~10 대조표를 process-log에 작성한다.

**Acceptance criteria:**
- [x] 성공 기준 10개에 각각 근거(명령 출력, 스크린샷, URL)가 있다. (process-log 대조표)
- [x] 아티팩트 URL이 기록되어 있다. (https://claude.ai/artifact/XaLtnsbgTm5SE9ntDaByGB, 버전 1797057958-a201)

**Verification:**
- [x] `node scripts/process.mjs && node scripts/build.mjs && node scripts/verify.mjs dist/namdong-map.html && node --test tests/`
- [x] 아티팩트 스모크

**Dependencies:** Task 18
**Files:** `docs/process-log.md`
**Scope:** S

### ✅ Checkpoint: Complete
- [x] SPEC 성공 기준 1~10 충족 (위성 관련 항목은 약관상 제외로 해당 없음)
- [x] **사람 검토** → V1 종료, V2 delta spec 착수 (2026-12-12: 라벨 규칙·출처 패널 접힘·깨진 글자 표시 모두 승인)
