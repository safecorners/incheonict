# Tasks: 채색 실험 (V4)

Source: [`SPEC-coloring.md`](../SPEC-coloring.md), [`plan.md`](plan.md) (10개 작업, 체크포인트 3개)

**공통 완료 조건** (모든 작업)
- 실패하는 테스트를 먼저 쓴다(RED). 그다음 통과시키고(GREEN) 정리한다.
- `node --test tests/`가 전부 통과한다.
- 코드에 주석을 쓰지 않는다. 디버그 출력이 남아 있지 않다. 인증키 문자열이 어떤 파일·로그에도 없다.
- 결정·문제·해결을 `docs/process-log.md`의 «V4» 절에 남긴다.
- 작업 단위로 커밋한다.
- 측정 배치(`measure.mjs`)는 돌리지 않는다. Chrome 창을 띄우는 일(`smoke-ui.mjs`, 스크린샷)은 승인을 받고 한다.

공통 검증 명령:
```bash
node --test tests/
node scripts/build.mjs && node scripts/verify.mjs dist/incheon-map.html
```
Task 6부터 변형도 확인한다:
```bash
node scripts/build.mjs --variant roof-color && node scripts/verify.mjs dist/variants/incheon-map-roof-color.html
```

---

## Phase 1: 사진 → 지붕 색 데이터

### Task 1: 색 공용 모듈

**설명:** 정제와 앱이 함께 쓰는 색 계산을 `src/color/oklab.js`에 둔다. 들어가는 것은 sRGB(0~255) ↔ OKLab 변환, 표본의 채널별 중앙값, 팔레트 최근접 색, 벽 톤, 고정 시드 k-평균이다. 벽 톤은 OKLab 밝기를 흰색 쪽으로 비율만큼 올리고 채도에 계수를 곱한다.

**수용 기준:**
- [x] sRGB → OKLab → sRGB 왕복 오차가 채널마다 1 이하다(검정, 흰색, 원색, 회색, 무작위 색).
- [x] 알려진 기준값과 맞는다: 흰색 L = 1, 검정 L = 0, 회색은 a, b ≈ 0.
- [x] 벽 톤: 계수 0이면 원래 색이다. 밝기는 원래 이상이고, 채도는 원래 이하다. 결과는 0~255 정수다.
- [x] 최근접 색이 OKLab 거리로 고르고, 거리가 같으면 앞 번호를 고른다.
- [x] k-평균은 같은 입력·시드에서 같은 결과를 낸다. 점이 k보다 적으면 있는 만큼만 돌려준다.

**검증:**
- [x] `node --test tests/oklab.test.mjs`
- [x] `tests/no-comments.test.mjs`, `tests/theme.test.mjs` 통과 (색 리터럴 규칙)

**의존:** 없음

**파일:**
- `src/color/oklab.js`
- `tests/oklab.test.mjs`

**규모:** S

### Task 2: TIFF 읽기와 도엽 위치 계산

**설명:** `scripts/lib/tiff.mjs`는 압축 없는 8비트 RGB 스트립 TIFF의 헤더를 읽고, 행 범위의 픽셀을 돌려준다. 다른 형식이면 원인 한 줄로 멈춘다. `scripts/lib/ngii-sheet.mjs`는 도엽 번호를 위경도 범위, EPSG:5186 경계 상자, 이미지 원점으로 바꾸고, 픽셀 ↔ 좌표 변환을 한다.

**수용 기준:**
- [x] 테스트 안에서 만든 작은 합성 TIFF(리틀 엔디언)의 크기, 스트립 위치, 지정한 행 범위 픽셀을 정확히 읽는다.
- [x] 압축 TIFF, 16비트 TIFF, 팔레트 TIFF, 한 스트립에 여러 행이 든 경우의 처리가 정해져 있다. 지원하지 않는 형식은 원인 한 줄과 함께 오류를 낸다. 여러 행 스트립은 지원하면 테스트하고, 아니면 오류를 낸다.
- [x] `37611005`가 37.475~37.5°N, 126.6~126.625°E이고, `37611015`가 그 남쪽이다. 잘못된 번호는 오류를 낸다.
- [x] 이미지 원점이 경계 상자의 `(최소 E − 50, 최대 N + 49)`이다(process-log에 잰 값 164,567.96 / 544,628.29 ± 0.01 m). 0.25 m 픽셀 ↔ 좌표 왕복이 맞는다.
- [x] 받은 실제 파일이 있으면 헤더가 9288 × 11532, RGB 8비트, 압축 없음인지 확인한다. 파일이 없으면 이 검사만 건너뛴다(gitignore된 원본).

**검증:**
- [x] `node --test tests/tiff.test.mjs tests/ngii-sheet.test.mjs`

**의존:** 없음

**파일:**
- `scripts/lib/tiff.mjs`
- `scripts/lib/ngii-sheet.mjs`
- `tests/tiff.test.mjs`
- `tests/ngii-sheet.test.mjs`

**규모:** M

### Task 3: 건물 지붕 표본, 대표색, 보안 처리 점수

**설명:** `scripts/lib/roof-sample.mjs`에 순수 함수를 둔다. 하나는 EPSG:5186 외곽선과 픽셀 창을 받아 외곽선에서 1 m 안쪽 픽셀을 고른다(부족하면 외곽선 안 전부, 그래도 16개 미만이면 «표본 부족»). 하나는 대표색(OKLab 채널별 중앙값 → sRGB)을 낸다. 하나는 외곽선 0.5 m 간격 점 위의 밝기 기울기 평균(보안 처리 점수)을 낸다.

**수용 기준:**
- [x] 합성 이미지에서 사각 건물의 1 m 안쪽 픽셀 수가 계산과 맞는다. 구멍 난 외곽선(holes)에서는 구멍 픽셀이 빠진다.
- [x] 아주 작은 건물은 «외곽선 안 전부», 그보다 작으면 «표본 부족»이 된다.
- [x] 지붕 일부가 검은 그림자이고 나머지가 녹색이면 대표색은 녹색 쪽이다.
- [x] 경계가 뚜렷한 합성 지붕의 점수가 같은 이미지를 흐린 것보다 크다.
- [x] 넓고 고른 지붕(안쪽 기울기 ≈ 0)이라도 외곽선 경계가 뚜렷하면 점수가 높다.

**검증:**
- [x] `node --test tests/roof-sample.test.mjs`

**의존:** Task 1, Task 2

**파일:**
- `scripts/lib/roof-sample.mjs`
- `tests/roof-sample.test.mjs`

**규모:** S

### Task 4: 정제 단계 `roofcolors`와 데이터 계약

**설명:** `scripts/process/roof-colors.mjs`를 `process.mjs`에 등록한다.
- `regions/incheon.json`의 `experiments.roofColor.sheets`에 있는 도엽마다 대상 건물을 고른다(꼭짓점이 모두 이미지 안, 겹치는 여백에서는 중심이 든 도엽).
- 행 순서로 읽으며 대표색과 점수를 낸다.
- 점수 분포를 출력하고, 문턱값으로 «보안 처리 의심»을 뺀다.
- `roof-colors.json`과 manifest `roofColors.regions.incheon`을 쓴다.
- k-평균 중심 8색을 `meta.paletteSeed`에 넣는다.
- 받은 원본은 `maps/raw/manual/README.md`에 적는다.

**수용 기준:**
- [x] `node scripts/process.mjs --region incheon roofcolors`가 끝까지 돈다. 출력에는 대상 수, 색을 뽑은 수, 사유별로 뺀 수(이미지 밖, 표본 부족, 보안 처리 의심)와 점수 분포 요약이 있다.
- [x] 데이터 검증: 모든 `id`가 `buildings.json`에 있다. `rgb`는 0~255 정수 세 개이고 `samples ≥ 16`이다. manifest 건수 = 파일 건수, 대상 = 뽑은 수 + 뺀 수다.
- [x] 문턱값과 그 근거(분포 그래프 또는 백분위 표)가 process-log에 있다. 문턱값은 이름 붙은 상수다.
- [x] 원본 파일이 없으면 «`maps/raw/manual/ngii-ortho/`에 정사영상이 없습니다» 한 줄과 함께 0이 아닌 코드로 끝난다.
- [x] 차이나타운 둘레 건물 몇 동의 색을 Checkpoint 1용 견본 표(건물 id, 주소, RGB)로 남긴다.

**검증:**
- [x] `node --test tests/roof-colors.test.mjs`
- [x] 실행 출력을 process-log에 남긴다

**의존:** Task 1, 2, 3

**파일:**
- `scripts/process/roof-colors.mjs`
- `scripts/process.mjs`
- `regions/incheon.json`
- `maps/raw/manual/README.md`
- `tests/roof-colors.test.mjs`
- (결과) `maps/processed/incheon/roof-colors.json`, `maps/manifest.json`

**규모:** M

### Task 5: 정합·판정 확인 그림

**설명:**
- `scripts/lib/png.mjs`: npm 의존성 없이 RGB PNG를 쓴다(`node:zlib`).
- `scripts/roof-overlay.mjs`: 범위(EPSG:5186 상자)를 받아 정사영상 일부를 잘라, 건물 외곽선을 판정별 색으로 겹친 PNG를 만든다. 판정은 색 뽑음, 보안 처리 의심, 표본 부족 세 가지다.
- 두 장을 만든다: 차이나타운~자유공원, 내항 보안 처리 구역. 결과물은 `docs/perf/screens/v4/`에 둔다.

**수용 기준:**
- [x] PNG 인코더 결과를 다시 읽어 크기와 픽셀이 같다(테스트 안에서 IHDR·IDAT를 inflate해 비교).
- [x] 두 확인 그림이 만들어지고, 외곽선이 지붕과 맞는다(사람 확인).
- [x] 내항 구역에서는 «보안 처리 의심» 색이, 차이나타운 육지에서는 «색 뽑음» 색이 대부분이다(사람 확인, 수치는 process-log).
- [x] 판정 색은 테마의 이름 붙은 값이다(테마 밖 색 리터럴 금지).

**검증:**
- [x] `node --test tests/png.test.mjs`
- [x] `node scripts/roof-overlay.mjs --area chinatown` / `--area inner-harbor`

**의존:** Task 4

**파일:**
- `scripts/lib/png.mjs`
- `scripts/roof-overlay.mjs`
- `src/theme.js` (판정 색)
- `tests/png.test.mjs`
- `docs/perf/screens/v4/overlay-*.png`

**규모:** M

### Checkpoint 1: 데이터 (사람 확인)
- [x] `node --test tests/` 통과
- [x] 확인 그림 두 장을 사람이 보고 정합과 보안 처리 판정을 승인한다. 잘못 잡히면 손으로 그린 다각형으로 바꿀지 정한다
- [x] 팔레트 출발값 8색 견본과 차이나타운 건물 색 견본을 사람이 본다
- [x] process-log에 Checkpoint 1 기록

---

## Phase 2: 변형에서 보이기

### Task 6: 빌드 변형 `roof-color`

**설명:**
- `VARIANTS`에 `roof-color`를 더한다.
- 변형 빌드에서만 `roof-colors.json`을 읽어, 건물 조각 블록의 `roof` 필드를 채운다. 조각 안 건물 순서대로 RGB를 넣고, 색이 없으면 «색 없음» 표시를 둔다.
- `data-window`에 `experiments.roofColor`(처음 시점 초점·거리·방향)를 넣는다.
- 출처에 정사영상 줄을 더하고, 접힌 줄에 «국토지리정보원»을 더한다.
- 기본 빌드와 `codec-json`에는 아무것도 더하지 않는다.

**수용 기준:**
- [x] 같은 입력에서 기본 빌드의 데이터 블록들이 이 작업 전과 바이트 단위로 같다. 테스트는 작은 픽스처로 하고, 실제 인천 빌드는 블록 해시를 비교한다.
- [x] 변형의 조각 블록에만 `roof`가 있고, 디코딩한 색이 `roof-colors.json`과 건물별로 같다.
- [x] 변형 출처 목록에 «정사영상: 국토지리정보원 (2025 촬영, 25 cm), 공공데이터포털 15059919 (이용허락범위 제한 없음)»이 있다. 기본 빌드에는 없다.
- [x] `verify.mjs`가 두 결과물 모두 통과한다.

**검증:**
- [x] `node --test tests/build.test.mjs tests/codec.test.mjs tests/codec-variant.test.mjs tests/credits.test.mjs`
- [x] 공통 검증 명령 두 줄

**의존:** Task 4

**파일:**
- `scripts/build.mjs`
- `src/geo/codec.js`
- `scripts/lib/credits.mjs`
- `regions/incheon.json`
- `tests/build.test.mjs`, `tests/codec.test.mjs`, `tests/credits.test.mjs`

**규모:** M

### Task 7: 조각 색 속성과 건물 재질

**설명:**
- `src/layers/roof-color.js`: 모드(흰 모형 0, 사진 1, 팔레트 2), 정점 속성 만들기, 재질 패치를 둔다.
- 조각 준비(`prepareChunk`, 워커와 메인 공통)가 `roof` 필드가 있을 때 정점마다 사진 RGB와 팔레트 RGB(테마 팔레트 최근접)를 만든다.
- 건물 재질은 `onBeforeCompile`로 면 법선이 위를 향하면 지붕 색, 아니면 벽 톤(테마 계수)을 쓰고, 지금의 정점 음영을 곱한다. 색 없음이면 흰 모형 색을 쓴다.
- LOD `box`·`roof` 지오메트리도 같은 속성을 받는다.
- 팔레트 8색과 벽 톤 계수는 `THEME_A.roofColor`에 둔다. 팔레트 출발값은 Task 4의 `paletteSeed`를 조금 밝게 다듬은 값이다.

**수용 기준:**
- [x] `roof`가 없는 조각의 준비 결과(속성, 바이트)는 이 작업 전과 같다.
- [x] `roof`가 있는 조각에서 건물마다 그 건물의 모든 정점이 같은 사진 RGB를 갖고, 팔레트 RGB는 테마 팔레트 중 하나다. 색 없음 건물은 표시 값이다.
- [x] 워커 준비 결과 = 메인 스레드 준비 결과 (기존 테스트 확장)
- [x] 모드를 바꿔도 지오메트리, draw call, 삼각형 수가 같다(단위 테스트로 지오메트리·인덱스 불변 확인).
- [x] 셰이더 미리 컴파일 경로에 새 재질이 들어간다.

**검증:**
- [x] `node --test tests/roof-color.test.mjs tests/building-chunk.test.mjs tests/worker-decode.test.mjs tests/lod.test.mjs tests/theme.test.mjs`
- [x] 변형 빌드 후 로컬 서버로 열어 콘솔 에러 0건(앱 안 브라우저, 기본 모드)

**의존:** Task 1, Task 6

**파일:**
- `src/layers/roof-color.js`
- `src/data/building-chunk.js`
- `src/layers/buildings.js`
- `src/theme.js`
- `tests/roof-color.test.mjs` (+ `building-chunk`, `worker-decode`, `lod` 테스트)

**규모:** M

### Task 8: «건물 색» 라디오, `?roof=` 플래그, 처음 시점

**설명:**
- `data-window`에 `experiments.roofColor`가 있을 때만 레이어 패널 건물 항목 아래에 «건물 색» 라디오 세 개(흰 모형 / 사진 색 / 팔레트)를 둔다.
- 라디오는 `fieldset`·`legend`로 묶고 키보드로 고른다.
- `?roof=white|photo|palette`로 처음 값을 정하고, 기본값은 `photo`다.
- 처음 시점은 실험 설정의 초점·거리·방향이다.
- 바꾸면 재질 uniform만 바뀐다.

**수용 기준:**
- [x] 변형에서만 라디오가 있고, 기본 빌드의 패널 DOM은 이 작업 전과 같다.
- [x] `?roof=` 해석: 세 값, 없음(→ `photo`), 모르는 값(→ `photo`와 «모르는 플래그» 알림, 기존 방식)
- [x] 라디오를 바꾸면 카메라 위치와 대상이 그대로이고 새로고침이 없다.
- [x] 라디오 글자가 글래스 위 WCAG AA 4.5:1이다(기존 대비 테스트에 포함).

**검증:**
- [x] `node --test tests/page.test.mjs tests/techniques.test.mjs tests/roof-color.test.mjs`
- [x] 변형을 로컬 서버로 열어 세 모드를 눈으로 본다(앱 안 브라우저)

**의존:** Task 7

**파일:**
- `src/ui/panel.js`
- `src/app.js`
- `src/index.html` (라디오 스타일)
- `src/techniques/flags.js` 또는 `src/layers/roof-color.js` (플래그 해석)
- `tests/page.test.mjs`, `tests/techniques.test.mjs`

**규모:** M

### Checkpoint 2: 화면 (사람 확인)
- [x] `node --test tests/` 통과, 두 빌드 `verify.mjs` 통과
- [ ] 로컬 서버(`node scripts/serve.mjs`)로 변형을 열어 사람이 세 모드를 본다 (마지막 비교로 넘김)
- [ ] (마지막 비교로 넘김) 벽 톤 계수와 팔레트 값을 사람과 조정하고, 값과 이유를 process-log에 남긴다
- [x] 기본 빌드 화면이 V3와 같다

---

## Phase 3: 비교와 마무리

### Task 9: 변형 스모크와 비교 스크린샷

**설명:** `smoke-ui.mjs`에 변형 경로를 더한다.
- 변형을 열어 콘솔 에러 0건을 확인한다.
- 세 모드를 라디오로 바꾸며 `renderer.info`의 draw call·삼각형 수가 같은지 본다.
- 시점 두 개(비스듬히 가까이, 위에서)에서 모드마다 한 장씩, 모두 여섯 장을 `docs/perf/screens/v4/`에 저장한다.

Chrome 창을 띄우므로 **돌리기 전에 승인을 받는다.**

**수용 기준:**
- [x] 스모크 판정 함수(모드별 `renderer.info` 비교, 스크린샷 이름 규칙)가 단위 테스트를 통과한다.
- [x] 승인 뒤 실행: 1440×813에서 통과하고, 스크린샷 여섯 장이 생긴다.
- [x] 기존 기본 빌드 스모크(1440×813, 375×812)도 그대로 통과한다.

**검증:**
- [x] `node --test tests/smoke-ui.test.mjs`
- [x] `node scripts/smoke-ui.mjs --url file://…/incheon-map-roof-color.html --shots docs/perf/screens/v4` (승인 뒤)

**의존:** Task 8

**파일:**
- `scripts/smoke-ui.mjs`
- `scripts/lib/` 스모크 판정 함수
- `tests/smoke-ui.test.mjs`
- `docs/perf/screens/v4/*.png`

**규모:** M

### Task 10: 문서, 사람의 선택, SPEC.md에 합치기

**설명:**
- `docs/scripts.md`에 새 명령과 옵션을 더한다. README에 변형 링크(로컬 빌드)와 «채색 실험» 짧은 절을 더한다.
- 사람이 스크린샷 여섯 장과 실제 화면을 보고 안을 고르면, 결정과 이유를 process-log와 SPEC.md 부록 A에 남긴다.
- SPEC.md에 V4를 합친다: 데이터 소스 표, 데이터 계약, 빌드 변형, Out of Scope 갱신, 부록 C의 C안 상태.
- `SPEC-coloring.md`를 `Status: implemented`로 바꾸고 커밋한 뒤 지운다.

**수용 기준:**
- [x] 성공 기준 1~10 대조표가 process-log에 있다.
- [ ] SPEC.md만 읽어도 V4 결과(데이터, 변형, 결정)를 알 수 있다.
- [x] README 결과 표 검사(`perf-table.mjs --check`)가 그대로 통과한다.

**검증:**
- [x] `node --test tests/`
- [x] `node scripts/perf-table.mjs --check README.md`

**의존:** Task 9, 사람의 선택

**파일:**
- `docs/scripts.md`, `README.md`, `SPEC.md`, `SPEC-coloring.md`, `docs/process-log.md`

**규모:** M

### Checkpoint 3: 완료
- [ ] 성공 기준 1~10을 모두 충족
- [ ] 사람이 안을 골랐다. 다음 단계(V5: 인천 전체, 로딩 전환 연출) 의도는 따로 인터뷰한다
- [ ] Pages 배포는 하지 않는다(물으면 Ask first)

---

## Phase 4 (추가, 2026-12-14): 아이소메트릭 보기와 바닥 색

추가 인터뷰로 생겼다(`docs/intent/coloring.md` «추가 인터뷰», `SPEC-coloring.md` «5. 추가»). Task 10의 사람 선택은 이 단계의 비교까지 본 뒤에 받는다.

### Task 11: 바닥 색 정제 단계 `groundcolors`
- [x] 분류 함수(초록 지수 + 색상 범위, 흙, 포장)와 건물 자리 빼기, 다수결 필터가 단위 테스트를 통과한다
- [x] 실제 실행으로 분류 격자 파일과 manifest 기록이 생긴다. 분류 비율이 process-log에 있다
- [x] 차이나타운 확인 그림(분류 색)이 `docs/perf/screens/v4/`에 있다
- 파일: `scripts/process/ground-colors.mjs`, `scripts/process.mjs`, `tests/ground-colors.test.mjs`, `maps/processed/incheon/ground-colors.*`, `maps/manifest.json`

### Task 12: 변형에 바닥 색 층
- [x] 변형 빌드에만 바닥 색 블록이 들어가고, 기본 빌드 데이터 블록은 그대로다
- [x] 바닥 색 평면이 정사영상 범위에 맞게 깔리고(텍스처 한 장, draw call 1), 도로·물·건물이 그 위에 보인다
- [x] 분류 색은 테마의 이름 붙은 값이다
- 파일: `scripts/build.mjs`, `src/layers/ground-color.js`, `src/app.js`, `src/theme.js`, 테스트

### Task 13: 아이소메트릭 보기와 90° 회전
- [x] «보기» 선택(원근 / 아이소메트릭)과 `?view=iso`. 변형에서만
- [x] 직교 카메라 35.26°, 방위 45° + 90° × k, ⟲ ⟳ 버튼과 `Q`/`E`, 확대·이동, 건물 고르기
- [x] 거리에 기대는 것(LOD, 라벨, 마커, 그림자)이 직교 카메라에서도 맞게 돈다. 원근으로 돌아오면 지금과 같다
- [x] 앱 안 브라우저에서 콘솔 에러 0건
- 파일: `src/camera-fit.js`, `src/app.js`, `src/ui/panel.js`, `src/techniques/flags.js`, `src/index.html`, 테스트

### Task 14: 아이소메트릭 비교 스크린샷
- [ ] 스모크 변형 경로에 아이소메트릭 시점을 더해 `roof-iso-{white,photo,palette}.png` 세 장을 찍는다
- [ ] 세 모드 draw call·삼각형이 같다
- 파일: `scripts/smoke-ui.mjs`, `scripts/lib/smoke-ui.mjs`, `tests/smoke-ui.test.mjs`
