# Tasks: 인천 내륙 3D 지도 — three.js 성능 탐험 (V2)

Source: `SPEC-incheon-perf.md`(V2가 끝나 [`SPEC.md`](../../SPEC.md)에 합치고 지웠다, 마지막 내용: 커밋 `8c79f8e`), [`plan.md`](plan.md) (21개 작업, 체크포인트 5개)

**공통 완료 조건** (모든 작업)
- 실패하는 테스트를 먼저 쓴다(RED). 그다음 통과시키고(GREEN) 정리한다.
- `node --test tests/`가 전부 통과한다(V1 테스트 포함).
- 디버그 출력이 남아 있지 않다. 인증키 문자열이 어떤 파일·로그에도 없다.
- 결정·문제·해결을 `docs/process-log.md`에 남긴다.
- **기법 작업**(T9, T11~T19)은 같은 측정 틀로 전후를 재고 `docs/perf/results.jsonl`에 남긴다. 수치 없이 «빨라졌다»고 쓰지 않는다.
- **Phase 3부터는 구현과 측정을 나눈다**(2026-12-13 사용자 결정, plan.md «Phase 3»).
  - 구현 작업은 잴 실행을 측정 목록 `docs/perf/runs-phase3.json`에 더하고, 측정 칸은 비워 둔다.
  - 측정은 코드 리뷰(Task R3) 뒤에 Task M3에서 한꺼번에 한다. 측정 전까지 그 기법은 끝나지 않은 것이다.
  - 구현 중 브라우저 확인은 기본 모드에서 값(기법 상태, `renderer.info`, 콘솔)을 읽는 가벼운 확인만 한다. `naive`처럼 무거운 모드는 앱 안 브라우저에 띄우지 않는다.
- 작업 단위로 커밋한다.

공통 검증 명령:
```bash
node --test tests/
node scripts/build.mjs --region <region> && node scripts/verify.mjs dist/<region>-map.html
```

---

## Phase 1: 걷는 뼈대 (남동구 데이터로)

### Task 1: 지역 설정과 지역별 정제 폴더
**Description:** 지역마다 다른 값(AOI 정의, 버퍼, 투영 원점, 초점, 출력 이름)을 `regions/*.json`으로 모은다. 정제·빌드가 `--region`을 받게 한다. V1 정제 결과를 `maps/processed/namdong/`으로 옮긴다. 이 작업에서는 남동구만 동작하면 된다.

**Acceptance criteria:**
- [x] `node scripts/process.mjs --region namdong` 결과가 옮기기 전 V1 파일과 `meta.generatedAt`만 빼고 바이트 단위로 같다.
- [x] `node scripts/build.mjs --region namdong`이 V1과 같은 화면을 만든다(레이어 개수 일치, 콘솔 0건).
- [x] 투영 원점을 `window.json`에서 읽고, 코드 안의 남동구 고정값(`ORIGIN`, OSM 쿼리 속 구 이름, 출력 이름)이 지역 설정으로 옮겨졌다.

**Verification:**
- [x] 공통 검증 명령 (`--region namdong`)
- [x] 옮기기 전후 `processed/` 비교 스크립트 결과를 process-log에 기록

**Dependencies:** None
**Files likely touched:** `regions/namdong.json`, `scripts/lib/common.mjs`, `scripts/process.mjs`, `scripts/build.mjs`, `src/geo/project.js`
**Estimated scope:** M

### Task 2: 스트리밍 HTML과 단계 0~1 표시
**Description:** 데이터 블록을 가벼운 순서로 배치하고, 블록마다 classic 인라인 도착 신호를 붙인다. 문서 맨 앞에 classic 부트스트랩을 둔다. 부트스트랩은 0단계(모눈종이, 제목, 로딩 %)를 그리고, `import()`로 three.js와 앱을 불러온 뒤 도착한 블록부터 처리한다. 1단계는 경계·해안선 와이어다. 단계마다 `performance.mark('stage-N')`을 남긴다. **첫 단계는 이 구조가 실제로 파싱 도중에 그려지는지 확인하는 실측이다**(plan 위험 1).

**Acceptance criteria:**
- [x] 빌드된 HTML의 블록 순서가 경계 → 수계 → 도로 → 시설 → 건물이고, 블록마다 도착 신호가 뒤따른다(빌드 테스트). `verify.mjs`도 이 순서를 검사한다.
- [x] 네트워크를 느리게 걸고 열었을 때 `stage-1` 시각이 마지막 블록 도착 시각보다 앞선다.
- [x] 이후 단계는 지금처럼 한 번에 그려도 된다. 최종 화면과 기능(토글, 카드, 라벨, `#perf`)은 V1과 같다.

**Verification:**
- [x] 공통 검증 명령 (`--region namdong`)
- [x] `scripts/serve.mjs`에 느린 전송 옵션을 더하거나 CDP 스로틀로 열어 단계 시각 확인, 스크린샷 두 장(0단계, 1단계)

**Dependencies:** Task 1
**Files likely touched:** `src/index.html`, `scripts/build.mjs`, `scripts/verify.mjs`, `src/loader/bootstrap.js`, `src/loader/feed.js`, `src/app.js`
**Estimated scope:** M

### Task 3: CDP 측정 스크립트
**Description:** `scripts/measure.mjs`가 Chrome을 임시 프로필로 띄운다. 그다음 CDP(Node 내장 `WebSocket`)로 주소를 열고, 조건을 걸고, 앱이 남긴 측정 JSON을 받아 `docs/perf/results.jsonl`에 한 줄로 쌓는다.
- 조건: `file://` / Fast 4G 스로틀, vsync 켬 / 해제(`--disable-gpu-vsync --disable-frame-rate-limit`)
- 앱 측정(`src/perf.js`)에 더할 것: 단계 시각, 긴 작업(50 ms 초과), JS 힙, `renderer.info`, GPU 버퍼 바이트 추정

**Acceptance criteria:**
- [x] 한 번 실행하면 회전 지표(평균·p95·최대 프레임 시간, 50 ms 초과 횟수)와 로딩 지표(단계 시각, 긴 작업, 힙)가 한 줄에 담긴다.
- [x] 각 줄에 기기, Chrome 버전, WebGL 렌더러 문자열, 조건(스로틀 실제 값 포함), 빌드 커밋, 켜진 기법이 들어간다.
- [x] `--repeat 3`이면 3회 재고 중앙값 줄을 따로 남긴다.

**Verification:**
- [x] `node --test tests/` (통계·결과 줄 형식·인자 파싱 테스트)
- [x] 남동구 빌드로 두 조건 실측 → `results.jsonl` 줄 확인

**Dependencies:** Task 2
**Files likely touched:** `scripts/measure.mjs`, `scripts/lib/cdp.mjs`, `src/perf.js`, `tests/measure.test.mjs`
**Estimated scope:** M

### Task 4: GitHub Pages 배포
**Description:** `scripts/deploy.mjs`가 빌드 → `verify.mjs` → `gh-pages` 브랜치(git worktree)에 `index.html`(+ `variants/*.html`)을 올린다. 배포 커밋에는 빌드에 쓴 `main` 커밋을 적는다. Pages 소스는 `gh-pages` 브랜치 루트로 설정한다. **첫 push와 Pages 켜기 직전에 사람에게 확인한다**(공개 게시).

**Acceptance criteria:**
- [x] `verify.mjs`가 실패하면 아무것도 올리지 않고 멈춘다(테스트).
- [x] `https://safecorners.github.io/incheonict/`에서 남동구 뼈대가 콘솔 0건으로 열리고 출처 표기가 보인다.
- [x] 같은 주소를 Fast 4G로 측정한 줄이 `results.jsonl`에 있다.

**Verification:**
- [x] `node --test tests/`
- [x] 배포 후 Pages 주소 스모크 + `node scripts/measure.mjs --url <Pages> --throttle fast4g`

**Dependencies:** Task 2 (측정 확인은 Task 3)
**Files likely touched:** `scripts/deploy.mjs`, `scripts/verify.mjs`, `tests/deploy.test.mjs`
**Estimated scope:** S

### Checkpoint 1: 뼈대
- [x] 테스트 전부 통과, 빌드·검증 통과
- [x] Pages 주소에서 0→1단계가 쌓이고, Fast 4G 측정에서 `stage-1`이 마지막 블록 도착보다 앞선다
- [x] `file://`과 Pages + Fast 4G 측정이 `results.jsonl`에 있다
- [x] **사람 검토** (결정은 `docs/process-log.md` «Checkpoint 1 사람 검토 결정»)

---

## Phase 2: 인천 내륙 데이터

### Task 5: OSM 경계 확인과 인천 AOI
**Description:** 먼저 OSM에 2026 개편 구(제물포·영종·서해·검단) 경계가 있는지 확인한다. 그 결과로 `regions/incheon.json`의 포함·제외 경계를 정한다.
- 포함: 강화·옹진을 뺀 구 경계들
- 제외: 영종구 경계, 없으면 «영종도» 섬 폴리곤

AOI 판정 함수(«포함 중 하나 안 + 제외 어디에도 없음»)를 만들고, 인천 `boundary.json`과 `window.json`을 만든다.

**Acceptance criteria:**
- [x] OSM 확인 결과(어떤 relation·way를 썼는지, id 포함)와 영종 처리 방식이 process-log에 있다.
- [x] AOI 판정이 구멍, 여러 조각, 제외 경계를 처리한다(테스트). 남동구청·부평역은 안, 영종도 공항·강화읍·서울시청은 밖이다.
- [x] 수집이 Overpass 미러 순환·캐시·VPN 안내 규칙(V1)을 따른다.

**Verification:**
- [x] `node --test tests/`
- [x] `node scripts/collect-osm.mjs --region incheon --only boundary` 실행 기록

**Dependencies:** Task 1
**Files likely touched:** `regions/incheon.json`, `scripts/collect-osm.mjs`, `src/geo/aoi.js`, `tests/aoi.test.mjs`
**Estimated scope:** M

### Task 6: 인천 도로·수계 수집·정제
**Description:** 인천 내륙 bbox로 도로·수계를 받는다. 필요하면 bbox를 타일로 나눠 질의한다. 정제는 직사각형 창이 아니라 AOI로 자른다. 인천대교 같은 경계를 넘는 도로는 경계에서 끊는다.

**Acceptance criteria:**
- [x] 모든 도로 노드와 수계 좌표가 AOI 안이고, `roads`의 노드 id가 모두 `nodes`에 있다(데이터 테스트).
- [x] 버린 way·노드 수가 사유별로 manifest에 있다.
- [x] 받은 원본이 `maps/raw/osm/`에 캐시되어 다시 실행해도 질의하지 않는다.

**Verification:**
- [x] `node --test tests/`
- [x] `node scripts/collect-osm.mjs --region incheon && node scripts/process.mjs --region incheon --only osm`

**Dependencies:** Task 5
**Files likely touched:** `scripts/collect-osm.mjs`, `scripts/process/osm.mjs`, `tests/osm.test.mjs`
**Estimated scope:** M

### Task 7: 인천 시설 다시 거르기
**Description:** 이미 받은 원본을 AOI로 다시 거른다. 소화전은 인천 원본만 쓰고, 어린이보호구역은 전국 원본을 쓴다. 소방서·센터는 인천 전체를 결합한다(V1 규칙: 좌표 판별, 이름 정규화, `vehicles: null`).

**Acceptance criteria:**
- [x] 세 파일 모두 건수 > 0이고 모든 좌표가 AOI 안이다.
- [x] 영종·강화·옹진 안의 시설이 0건이다.
- [x] 버린 건수가 사유별로 manifest에 있다.

**Verification:**
- [x] `node --test tests/`
- [x] `node scripts/process.mjs --region incheon --only hydrants,schoolzones,stations`

**Dependencies:** Task 5
**Files likely touched:** `scripts/process/hydrants.mjs`, `scripts/process/schoolzones.mjs`, `scripts/process/stations.mjs`, `tests/facility-filter.test.mjs`
**Estimated scope:** M

### Task 8: 인천 건물 정제
**Description:** 같은 SHP를 AOI로 거른다. 결과가 V1의 약 2배라서 메모리에 모아 쓰지 않고 스트리밍으로 쓴다.

**Acceptance criteria:**
- [x] 결과 건물 중 `28155`(영종구)는 0건이다. 나머지 구의 건수는 SPEC 규모 실측 표와 같다(28140 제외, 경계에 걸친 건물 차이는 process-log에 수를 적는다). → 영종구 주소 0건 + 모든 꼭짓점 AOI 안으로 확인. 코드 28155에는 제물포구 중복 레코드가 섞여 있어 «28155 0건»은 맞출 수 없다(process-log 문제 7). 이 해석을 Checkpoint 2 사람 검토에서 받아들였다(2026-12-13).
- [x] 정제 중 최대 메모리와 걸린 시간이 process-log에 있다.
- [x] `--region namdong` 건물 결과는 V1과 같다.

**Verification:**
- [x] `node --test tests/`
- [x] `node scripts/process.mjs --region incheon --only buildings`

**Dependencies:** Task 5
**Files likely touched:** `scripts/process/buildings.mjs`, `tests/buildings.test.mjs`
**Estimated scope:** S

### Task 9: 인천 빌드와 출발점 측정
**Description:** 인천 데이터를 V1 렌더링 방식(전체 병합) 그대로 빌드한다. 이것이 `merge` 기법의 상태이자 비교의 출발점이다. 첫 화면 초점과 카메라 범위를 인천에 맞추고, 두 조건으로 측정한다. 인천 빌드는 16 MiB를 넘을 수 있으므로 `verify.mjs`의 16 MiB 상한 검사를 빼고, 크기는 레이어별 바이트 표로 기록만 한다(SPEC 절별 변경 «용량 예산»). V1의 나머지 검사는 유지한다. 인천을 빌드할 수 있게 되므로 `DEFAULT_REGION`을 `incheon`으로 바꾼다(Checkpoint 1 사람 검토 결정).

**Acceptance criteria:**
- [x] `dist/incheon-map.html`이 `file://`에서 콘솔 0건으로 열리고, 패널의 레이어별 개수가 `processed/incheon/` 건수와 같다.
- [x] 출발점 측정(용량 표, 단계 시각, vsync 켬·해제 회전 프레임 시간, 힙)이 `results.jsonl`에 있다.
- [x] 피킹(건물·시설 클릭 카드)이 인천 범위에서도 동작한다.
- [x] `--region` 없이 실행한 정제·빌드·검증·배포·측정이 인천을 대상으로 한다(`DEFAULT_REGION = 'incheon'`).

**Verification:**
- [x] 공통 검증 명령 (`--region incheon`, 기본 지역)
- [x] `node scripts/measure.mjs --url file://… --vsync on|off --repeat 3`

**Dependencies:** Task 3, 6, 7, 8
**Files likely touched:** `scripts/build.mjs`, `scripts/verify.mjs`, `scripts/lib/region.mjs`, `regions/incheon.json`, `src/camera-fit.js`, `src/app.js`
**Estimated scope:** S

### Checkpoint 2: 인천 데이터
- [x] 소스별 건수 > 0, 모든 좌표 AOI 안, 건물 `28155` 0건 (28155는 «영종구 주소 0건 + 모든 꼭짓점 AOI 안»으로 확인, 사람 검토에서 받아들임)
- [x] 인천 지도가 전체 레이어로 뜬다(아직 V1 화면)
- [x] 출발점 수치가 기록되어 있다
- [x] Pages에 인천 빌드를 다시 올리고 Fast 4G로 측정한다 (사용자 승인 후 2026-12-13, ready 8.33 s)
- [x] **사람 검토**: AOI 모양, 영종 제외, 출발점 수치 (2026-12-13 사용자 확인)

---

## Phase 3: 기법 탐험

구현 순서: T10 → T11 → T13 → T12 → T14 → T15 → T16 → R3 → M3. 각 작업에서 «(M3)»를 붙인 수용 기준과 검증 명령은 Task M3에서 한다.

### Task 10: 기법 등록 표와 기법 패널
**Description:** `src/techniques/registry.js` 하나에 기법을 선언한다. 패널(아직 V1 스타일), URL 플래그 변환, 측정 기록의 «켜진 기법» 필드가 이 표를 읽는다.
- 실행 중 기법(`runtime`)은 즉시 바뀐다.
- 새로고침 기법(`reload`)은 URL을 바꿔 다시 연다.
- 빌드 변형(`build`)은 변형 파일 링크로 연다.

**Acceptance criteria:**
- [x] 등록 표 ↔ URL 플래그가 왕복 변환된다(테스트). 모르는 플래그는 무시하고 경고 한 줄을 띄운다.
- [x] 패널에서 바꾼 상태가 `window.__incheonMap.perf`의 기법 필드와 같다.
- [x] 등록 표에 시험용 항목 하나를 더하면 패널·플래그·기록에 함께 나타난다.

**Verification:**
- [x] `node --test tests/`
- [x] 브라우저에서 토글 → `renderer.info`와 기록 필드 확인

**Dependencies:** Task 9
**Files likely touched:** `src/techniques/registry.js`, `src/techniques/flags.js`, `src/ui/technique-panel.js`, `src/perf.js`, `tests/techniques.test.mjs`
**Estimated scope:** M

### Task 11: `naive` — 건물마다 메시
**Description:** `?naive`면 건물마다 `Mesh` 하나를 만든다. 60초 안에 단계 3을 넘지 못하면 그때까지의 수치를 기록하고 멈춘다.

**Acceptance criteria:**
- [x] `?naive`에서 draw call이 건물 수에 비례한다(또는 컷오프 기록이 남는다). — 건물마다 면 메시 하나(테스트), 그리기 호출 214,594 = 건물 214,581 + 나머지 13
- [ ] ~~(M3) `naive`와 `merge`를 같은 조건으로 잰 줄이 `results.jsonl`에 있다.~~ 하지 않음: 측정 기기가 멈춰 측정 불가로 기록 (naive 측정 포기 — process-log «naive 측정 포기 (2026-12-13)»)

**Verification:**
- [x] `node --test tests/`
- [ ] ~~(M3) `node scripts/measure.mjs --flags naive --vsync off --repeat 3`~~ 하지 않음 (naive 측정 포기 — process-log «naive 측정 포기 (2026-12-13)»)

**Dependencies:** Task 10
**Files likely touched:** `src/techniques/naive.js`, `src/layers/buildings.js`, `tests/naive.test.mjs`
**Estimated scope:** S

### Task 12: `worker` — Blob 워커 디코딩
**Description:** 인라인 소스를 Blob URL 워커로 띄워 건물·도로 압축 데이터를 풀고, 타입 배열을 transferable로 넘긴다. `?worker=off`면 메인 스레드에서 같은 디코더를 쓴다.

**Acceptance criteria:**
- [x] 워커와 메인 스레드 디코딩 결과가 같다(테스트).
- [x] `file://`과 Pages 양쪽에서 워커가 뜬다(Blob URL). — `file://`·localhost 확인. Pages + Fast 4G 4회 모두 397조각을 워커에서 준비(`preparedIn: { worker: 397, main: 0 }`, `runs-pages.json`)
- [x] (M3) 켬·끔 전후로 로딩 중 긴 작업 수와 단계 시각이 기록되어 있다. (측정 2026-12-13, process-log «측정 M3(naive 제외)·M4»)

**Verification:**
- [x] `node --test tests/`
- [x] (M3) `node scripts/measure.mjs --flags worker=off` vs 기본, 두 조건

**Dependencies:** Task 10
**Files likely touched:** `src/loader/worker.js`, `src/data/decode.js`, `scripts/build.mjs`, `tests/worker-decode.test.mjs`
**Estimated scope:** M

### Task 13: `chunk` — 공간 조각 병합 + 시야 밖 컬링
**Description:** 건물을 격자 조각으로 나눠 조각마다 병합 지오메트리를 만든다. 빌드도 건물 블록을 조각 단위로 나눠 HTML에 넣는다. 조각별 bounding sphere로 시야 밖 조각을 그리지 않는다. 피킹 대응 표도 조각 단위로 바꾼다.

**Acceptance criteria:**
- [x] 조각 나누기가 모든 건물을 정확히 한 번씩 담는다(테스트).
- [x] 확대한 시점에서 그리는 삼각형 수가 `merge`보다 줄어든다(`renderer.info`, 3 km 시점 1,756,337 vs 5,243,973).
- [x] (M3) 조각 크기 후보 2~3개의 측정 결과와 고른 이유가 기록되어 있다. — 1 km 유지(사용자 결정, process-log «기본값 인터뷰»)

**Verification:**
- [x] `node --test tests/`
- [x] (M3) `node scripts/measure.mjs --flags merge` vs 기본, vsync 해제, 첫 화면과 `--view near` 각각

**Dependencies:** Task 10
**Files likely touched:** `src/techniques/chunk.js`, `src/layers/building-mesh.js`, `scripts/build.mjs`, `src/geo/codec.js`, `tests/chunk.test.mjs`
**Estimated scope:** M

### Task 14: `stream` — 조각 단위 단계 업로드
**Description:** 건물 조각이 도착·디코딩되는 대로 프레임당 예산 안에서 GPU에 올린다. 먼저 와이어로 보이고(단계 3), 면이 채워진다(단계 4). `?stream=off`면 모든 조각을 받은 뒤 한꺼번에 올린다.

**Acceptance criteria:**
- [x] (M3) Fast 4G에서 첫 건물 와이어(`stage-3`)가 마지막 건물 블록 도착보다 앞선다. (1.9 s 대 7.9 s)
- [x] (M3) 업로드 중 회전이 멈추지 않는다(로딩 구간 긴 작업 수 기록, 하한은 없음). (Fast 4G 긴 작업 4개, 최대 84 ms)
- [x] (M3) 켬·끔 전후 단계 시각이 두 조건 모두 기록되어 있다.

**Verification:**
- [x] `node --test tests/` (프레임 예산 스케줄러 테스트)
- [x] (M3) 두 조건 측정 + 단계 3·4 스크린샷 (`incheon-screens-4g-*`)

**Dependencies:** Task 12, 13
**Files likely touched:** `src/loader/upload-scheduler.js`, `src/techniques/stream.js`, `src/layers/buildings.js`, `tests/upload-scheduler.test.mjs`
**Estimated scope:** M

### Task 15: `lod` — 먼 조각 단순화
**Description:** 카메라에서 먼 조각은 단순화한 형상으로 그린다. 후보는 지붕면만 남기기 또는 건물 bbox 상자이고, Task에서 비교해 고른다. 거리는 패널 슬라이더로 바꾼다.

**Acceptance criteria:**
- [x] 거리 슬라이더를 바꾸면 그리는 삼각형 수가 즉시 바뀐다.
- [x] (M3) 단순화 방식 후보의 삼각형 수·프레임 시간 비교와 고른 이유가 기록되어 있다. — box와 roof의 프레임 차이가 0.1 ms 안이라 box 유지 (측정 2026-12-13, process-log «측정 M3(naive 제외)·M4»)
- [x] 기본 거리에서 첫 화면이 눈에 띄게 달라지지 않는다(스크린샷 비교). — `box` 기본, `roof`는 달라져서 탈락

**Verification:**
- [x] `node --test tests/`
- [x] (M3) vsync 해제 측정: `lod=off` vs 기본 vs `roof`, `--view near` 포함

**Dependencies:** Task 13
**Files likely touched:** `src/techniques/lod.js`, `src/layers/building-mesh.js`, `src/ui/technique-panel.js`, `tests/lod.test.mjs`
**Estimated scope:** M

### Task 16: `codec` — JSON 빌드 변형과 시설 압축
**Description:** `--variant codec-json`이면 V1 코덱 대신 JSON을 넣은 변형 HTML을 만든다(`dist/variants/`). 지금 JSON 그대로인 소화전·구역 같은 시설에도 코덱을 적용한다. 기법 패널에서 변형 링크를 연다.

**Acceptance criteria:**
- [x] 시설 코덱 왕복 오차가 0.05 m 이하이고 속성이 보존된다(테스트).
- [x] 두 빌드의 용량(원본, gzip)이 기록되어 있다. (M3) 파싱·디코딩 시간 (측정 2026-12-13, process-log «측정 M3(naive 제외)·M4»)
- [x] 배포 스크립트가 변형 파일을 `variants/`로 함께 올린다. (같은 커밋 확인, 100 MiB 한도 확인)

**Verification:**
- [x] `node --test tests/`
- [x] `node scripts/build.mjs --region incheon --variant codec-json`, (M3) 두 조건 측정

**Dependencies:** Task 10
**Files likely touched:** `src/geo/codec.js`, `src/data/decode.js`, `scripts/build.mjs`, `scripts/deploy.mjs`, `tests/codec.test.mjs`
**Estimated scope:** M

### Task R3: Phase 3 코드 리뷰
**Description:** Task 10~16에서 바뀐 src·scripts·tests를 맥락 없이 새로 띄운 리뷰 에이전트가 읽기만 하며 본다(Phase 2 리뷰와 같은 방식). 지적 사항은 테스트 먼저 고친다. 측정은 리뷰를 반영한 코드로 하므로 이 작업이 M3보다 앞선다.

**Acceptance criteria:**
- [x] 리뷰 범위·발견·고친 것·그대로 둔 것과 이유가 process-log에 있다.
- [x] 고친 지적 사항마다 실패를 재현한 테스트가 있다(재현하지 못한 것은 그렇다고 적는다).

**Verification:**
- [x] `node --test tests/`, 공통 검증 명령

**Dependencies:** Task 16
**Estimated scope:** S

### Task M3: Phase 3 측정
**Description:** 측정 목록 `docs/perf/runs-phase3.json`을 `node scripts/measure.mjs --plan docs/perf/runs-phase3.json`으로 한 번에 돌린다. Chrome은 한 번에 하나만 띄우고 실행마다 닫는다. `naive`는 넣지 않는다(측정 불가로 기록). 사용자가 기기를 쓰지 않는 때에 사용자 확인 후 시작한다.

**Acceptance criteria:**
- [x] 3a 작업의 «(M3)» 항목이 모두 `results.jsonl` 줄로 채워진다. (naive는 측정 불가로 기록, Pages 워커 확인은 따로)
- [x] 기법별 전후 표(기계와 무관한 지표, 기계마다 다른 지표)와 해석이 process-log에 있다.
- [x] 조각 크기·단순화 방식·프레임 예산처럼 측정으로 고르기로 한 값을 정하고 이유를 적는다. — 조각 1 km, 단순화 box, 업로드 예산 프레임당 4 MiB (process-log «기본값 인터뷰», «M3», «업로드 예산 4 MiB 확정»)

**Verification:**
- [x] `results.jsonl`의 새 줄 수 = 측정 목록의 실행 수 × 반복 + 중앙값 줄 (89줄, naive 뺀 목록)

**Dependencies:** Task R3
**Estimated scope:** M

### Checkpoint 3: 기법
- [x] `merge`, `naive`, `worker`, `chunk`, `stream`, `lod`, `codec`이 토글로 동작하고 각각 전후 측정이 있다 — naive는 측정 불가(기기 멈춤)와 그리기 호출 214,594로 기록, 이것을 완료로 인정(2026-12-13 사용자 결정)
- [x] 0→4단계가 실제 로딩으로 쌓인다(Pages + Fast 4G) — `load-pages-4g` 중앙값: 단계 0→5가 0.84/1.88/2.25/2.52/8.72/8.86 s, 마지막 블록 8.64 s보다 stage-1이 앞선다
- [x] Pages 다시 배포 (2026-12-13, 소스 `16088a9`, Phase 4까지 포함·측정 전. 측정으로 값이 바뀌면 다시)
- [x] **사람 검토**: 쌓여 가는 화면, 기법별 수치 (2026-12-14, Pages + Fast 4G 측정·스크린샷 `815aecd`)

---

## Phase 4: 화면 완성

### Task 17: 테마(A안)와 단계 화면 다듬기
**Description:** `src/theme.js`에 A안의 색, 재질, 후처리 묶음, 글래스 바탕색을 모은다. 0~3단계 화면을 이 프로젝트의 디자인으로 다듬는다(모눈종이, 제목, 바이트 기준 로딩 %). 단계 4→5 전환을 정리한다. 레퍼런스의 색값·글꼴 조합·레이아웃은 옮기지 않는다.

**Acceptance criteria:**
- [x] 색·재질 값이 `theme.js` 밖에 하드코딩되어 있지 않다(검색 테스트).
- [x] 로딩 %가 받은·처리한 바이트에서 계산된다(흉내 내는 진행률 없음).
- [x] 제목은 클릭을 받지 않고(그 위 드래그로 회전), 링크는 클릭된다.

**Verification:**
- [x] `node --test tests/`
- [x] 단계 0~5 스크린샷 (Pages + Fast 4G) — `docs/perf/screens/incheon-screens-pages-4g-*` (로컬 gzip 서버본은 `incheon-screens-finish-4g-*`)

**Dependencies:** Task 14
**Files likely touched:** `src/theme.js`, `src/loader/bootstrap.js`, `src/index.html`, `src/layers/base.js`, `tests/theme.test.mjs`
**Estimated scope:** M

### Task 18: `shadow`·`ao` — 5단계 완성과 회전 하한 판정
**Description:** 그림자(방향광 shadow map)와 AO 후처리(0.187.0 addons)를 5단계에 더하고 패널 토글로 둔다. 기본 설정에서 SPEC 성공 기준 7의 회전 하한을 판정한다.

**Acceptance criteria:**
- [x] 두 토글이 실행 중에 바로 바뀌고, 각각 켬·끔 프레임 시간이 기록되어 있다. (측정 2026-12-13, process-log «측정 M3(naive 제외)·M4»)
- [x] 기본 설정이 주 화면(120 Hz), vsync 켬에서 평균 50 fps 이상, p95 33 ms 이하다. 못 넘으면 기본값을 끄거나 품질을 낮추고 그 결정과 수치를 기록한다. — 못 넘음(첫 화면 43 fps, 가까이 37 fps·p95 33.4 ms). AO 해상도 슬라이더(T19a)와 M4a로도 넘는 값이 없어 기본 AO 100 %를 유지하고 미달을 기록했다(사용자 결정, process-log «AO 기본값: 100 % 유지»)

**Verification:**
- [x] `node --test tests/`
- [x] `node scripts/measure.mjs --vsync on --repeat 3` (기본값), `--vsync off` (토글별)

**Dependencies:** Task 17
**Files likely touched:** `src/techniques/shadow.js`, `src/techniques/ao.js`, `src/app.js`, `src/theme.js`
**Estimated scope:** M

### Task 19: `glass`·`dpr` — 프로스티드 글래스 패널
**Description:** 레이어 패널, 기법 패널, 측정 카드, 정보 카드, 출처 패널, 원형 버튼을 프로스티드 글래스로 바꾼다. 그 내용은 흐림+채도, 테마 바탕색의 반투명 그라디언트, 안쪽 하이라이트, 부드러운 그림자, 값이 막대 안에 든 슬라이더다. `backdrop-filter`를 지원하지 않으면 불투명 바탕으로 대체한다. `glass`·`dpr` 토글을 둔다.

**Acceptance criteria:**
- [x] 모든 패널에 `backdrop-filter`가 적용되고, 미지원 시 대체 스타일이 적용된다.
- [x] 키보드 조작과 대비(WCAG AA 텍스트 4.5:1)가 V1 수준을 유지한다.
- [x] `glass` 켬·끔, `dpr` 1/1.5/2의 프레임 시간이 기록되어 있다. (측정 2026-12-13, process-log «측정 M3(naive 제외)·M4»)

**Verification:**
- [x] `node --test tests/`
- [x] 스크린샷(패널 열림), 측정 `--flags glass=off`, `dpr=1|1.5|2`

**Dependencies:** Task 17
**Files likely touched:** `src/ui/glass.css`, `src/ui/panel.js`, `src/ui/technique-panel.js`, `src/ui/card.js`, `src/ui/credits.js`
**Estimated scope:** M

### Task R4: Phase 4 코드 리뷰
**Description:** Task 17~19에서 바뀐 src·scripts·tests를 맥락 없이 새로 띄운 리뷰 에이전트가 읽기만 하며 본다(R3와 같은 방식). 지적 사항은 테스트 먼저 고친다. M4보다 앞선다.

**Acceptance criteria:**
- [x] 리뷰 범위·발견·고친 것·그대로 둔 것과 이유가 process-log에 있다.
- [x] 고친 지적 사항마다 테스트가 있다(app.js 배선처럼 단위 테스트가 없는 것은 그렇다고 적는다).

**Verification:**
- [x] `node --test tests/`, 공통 검증 명령

**Dependencies:** Task 19
**Estimated scope:** S

### Task M4: Phase 4 측정
**Description:** 측정 목록 `docs/perf/runs-phase4.json`을 `node scripts/measure.mjs --plan docs/perf/runs-phase4.json`으로 한 번에 돌린다(M3와 같은 방식, 사용자 확인 후 시작). 기본값(그림자·AO·글래스 켬, dpr 2)을 기준으로 토글 하나씩 바꾼다.

**Acceptance criteria:**
- [x] T17·T18·T19의 측정·스크린샷 항목이 `results.jsonl` 줄과 `docs/perf/screens/`로 채워진다. (Pages 스크린샷은 제외)
- [x] 회전 하한(평균 50 fps 이상, p95 33 ms 이하, vsync 켬, 120 Hz) 판정. 못 넘으면 기본값이나 품질을 바꾸고 그 결정과 수치를 적는다. — 판정: 못 넘음. 기본값은 바꾸지 않고 미달을 기록했다(M4a, process-log «AO 기본값: 100 % 유지»)

**Verification:**
- [x] `results.jsonl`의 새 줄 수 = 측정 목록의 실행 수 × 반복 + 중앙값 줄 (`--dry-run` 기준 61줄) — 61줄

**Dependencies:** Task R4, Task M3
**Estimated scope:** M

### Task 19a: AO 해상도 슬라이더
**Description:** AO를 계산하는 버퍼만 화면 픽셀의 일부(예: 25%~100%)로 줄여 그리고, 장면은 원래 해상도로 그린다. 패널에서는 `lod`처럼 체크박스(켬·끔)와 슬라이더로 바꾼다. 실행 중에 바로 적용한다. 기본값은 M4a 측정으로 정한다.

**Acceptance criteria:**
- [x] 슬라이더 값에 따라 GTAO 버퍼 크기가 바뀌고, 창 크기·dpr 변경에도 비율을 지킨다(테스트).
- [x] URL 플래그로 왕복한다(테스트).
- [x] 앱 안 브라우저에서 값별 화면을 확인한다(시간 수치는 쓰지 않는다).

**Verification:**
- [x] `node --test tests/`, 공통 검증 명령

**Dependencies:** Task 19
**Estimated scope:** S

### Task M4a: AO 해상도 측정과 기본값 결정
**Description:** AO 해상도 단계별로 vsync 끔 프레임과 vsync 켬 회전 하한을 잰다(사용자 승인 후). 하한을 넘는 가장 높은 해상도를 기본값으로 하고, 결정과 수치를 적는다. 넘는 값이 없어도 AO를 기본에서 끄지 않는다(사용자 결정, M4a 뒤).

**Acceptance criteria:**
- [x] 단계별 측정 줄이 `results.jsonl`에 있다.
- [x] 기본값과 이유가 process-log에 있고, ~~기본값으로 회전 하한(첫 화면, 가까이)을 넘는다~~ (넘는 해상도가 없어 기본 100 %를 그대로 두고 하한 미달을 기록했다, 사용자 결정)

**Dependencies:** Task 19a
**Estimated scope:** S

### Checkpoint 4: 화면
- [x] 기법 11개 모두 토글·측정 완료 (naive는 측정 불가 기록으로 인정, 2026-12-13 사용자 결정)
- [x] 회전 하한 충족 또는 기본값 조정 기록 (하한 미달, 기본값 유지 기록: process-log «AO 기본값: 100 % 유지»)
- [x] Pages 다시 배포 (gh-pages `4f41f24`, 소스 `e891df4`)
- [x] **사람 검토**: 완성 화면, 글래스 패널 (2026-12-13, 배포본 `4f41f24`)

---

## Phase 5: 기록과 마무리

### Task 20: README
**Description:** 저장소 루트 `README.md`에 다음을 쓴다.
- 한 줄 소개와 Pages 링크
- How: 기법마다 파일 경로와 무엇을 왜 했는지
- 결과 표: 기계와 무관한 지표 / 기계마다 다른 지표, 측정 기기
- Learned, 플래그 목록, 재생성 명령, 모델 표기

결과 표는 `results.jsonl`에서 만드는 작은 스크립트로 옮겨, 손으로 옮겨 적지 않는다.

**Acceptance criteria:**
- [x] 결과 표의 모든 수치가 `results.jsonl`의 줄로 추적된다(스크립트 출력과 README가 같다). — 행마다 측정 줄 표기, naive 행만 센 값(측정 불가 기록)
- [x] 기법 11개 모두 How 항목과 결과 표 행이 있다. (테스트)
- [x] 재생성 명령을 새 셸에서 그대로 따라 하면 빌드가 된다(원본 SHP 필요 표기 포함). — `env -i` 새 셸, process-log «Task 20»

**Verification:**
- [x] `node scripts/perf-table.mjs` 출력과 README 표 비교 (`--check`, `tests/perf-table.test.mjs`)
- [x] README 명령 따라 하기

**Dependencies:** Checkpoint 4
**Files likely touched:** `README.md`, `scripts/perf-table.mjs`, `tests/perf-table.test.mjs`
**Estimated scope:** S

### Task 21: 최종 검증, 배포, SPEC 반영
**Description:** SPEC-incheon-perf 성공 기준 1~11 대조표를 process-log에 쓰고 최종 빌드를 Pages에 올린다. SPEC.md에 V2 결과를 반영하고(V1/V2/V3 구분 갱신), delta spec의 `Status`를 `implemented`로 바꾼다.

**Acceptance criteria:**
- [x] 성공 기준 11개 각각에 근거(파일, 측정 줄, 스크린샷, 주소)가 있는 대조표가 있다. (process-log «SPEC 성공 기준 대조표 (V2)»)
- [x] 전체 파이프라인(`process → build → verify → test`)을 처음부터 다시 실행해 통과한 기록이 있다. (process-log «Task 21»)
- [x] SPEC.md가 현재 시스템(V2)을 설명한다. («현재 시스템 (V2)» 절, delta spec `Status: implemented`)

**Verification:**
- [x] 공통 검증 명령 (두 지역)
- [x] Pages 최종 스모크 + 두 조건 측정 — 최종 배포 gh-pages `788245d`(소스 `83166b8`) 스모크 완료. 두 조건 측정은 같은 앱 소스(`bac1485` 이후 변경 없음)의 M4a·Pages 줄 (process-log «최종 배포와 Pages 스모크»)

**Dependencies:** Task 20
**Files likely touched:** `docs/process-log.md`, `SPEC.md`, `SPEC-incheon-perf.md`
**Estimated scope:** S

### Checkpoint: Complete
- [x] SPEC-incheon-perf 성공 기준 1~11 전부 충족 (대조표) — 기준 7(회전 하한)은 미달이고 SPEC이 요구한 결정과 수치를 기록했다(«AO 기본값: 100 % 유지»)
- [x] **사람 검토** 후 V2 종료 (2026-12-14, 기준 7 미달을 받아들이고 V2 종료)
