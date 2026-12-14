# Tasks: 인천 지도 다듬기 (V3)

Source: [`SPEC.md`](../SPEC.md) (V3 delta `SPEC-incheon-polish.md`는 합친 뒤 지웠다. 마지막 내용은 커밋 `ec6dedd`), [`plan.md`](plan.md) (16개 작업, 체크포인트 5개)

**공통 완료 조건** (모든 작업)
- 실패하는 테스트를 먼저 쓴다(RED). 그다음 통과시키고(GREEN) 정리한다.
- `node --test tests/`가 전부 통과한다.
- 코드에 주석을 쓰지 않는다. 디버그 출력이 남아 있지 않다. 인증키 문자열이 어떤 파일·로그에도 없다.
- 결정·문제·해결을 `docs/process-log.md`의 «V3» 절에 남긴다.
- 작업 단위로 커밋한다.
- 측정 배치(`measure.mjs`)는 돌리지 않는다. 브라우저 스모크(`smoke-ui.mjs`)는 Chrome 창을 띄우므로 돌리기 전에 한 줄로 알린다.

공통 검증 명령:
```bash
node --test tests/
node scripts/build.mjs && node scripts/verify.mjs dist/incheon-map.html
node scripts/smoke-ui.mjs
```
`smoke-ui.mjs`는 Task 9부터 쓴다.

---

## Phase 0: 남동구 제거

### Task 1: 인천과 겹치는 남동구 실데이터 테스트 지우기

**설명:** `maps/processed/namdong/`을 읽는 데이터 계약 검사 중, 인천에 같은 검사가 이미 있는 것을 지운다. 인천 쪽 검사는 `incheon-data.test.mjs`, `buildings.test.mjs`의 인천 절, `aoi.test.mjs`에 있다. 지우기 전에 짝이 되는 인천 검사가 있는지 항목마다 대조한다.

**수용 기준:**
- [x] `buildings`, `hydrants`, `schoolzones` 테스트에 `processed/namdong` 경로가 없다.
- [x] 지운 검사마다 같은 내용의 인천 검사 이름을 process-log에 대조표로 남긴다. 인천에 없는 검사는 지우지 않고 Task 2로 넘긴다.
- [x] 인천 실데이터 테스트가 건너뛰지 않고 실행된다(`node --test`의 skip 0건 확인).

**검증:** `node --test tests/`, `grep -n "processed', 'namdong'" tests/{buildings,hydrants,schoolzones}.test.mjs`의 결과가 비어 있음

**의존:** 없음

**파일:** `tests/buildings.test.mjs`, `tests/hydrants.test.mjs`, `tests/schoolzones.test.mjs`, (필요하면) `tests/incheon-data.test.mjs`, `docs/process-log.md`

**규모:** S

### Task 2: 남동구에만 있는 실데이터 검사를 인천으로 옮기기

**설명:** 코덱 왕복(`codec`), 실제 데이터 라벨 배치(`labels`), 경계·도로 실데이터(`osm`, «경계가 남동구청을 포함한다» 포함)를 `maps/processed/incheon/`으로 옮긴다. Task 1에서 넘어온 검사가 있으면 함께 옮긴다.

**수용 기준:**
- [x] 세 테스트가 인천 데이터로 통과한다. 남동구청 좌표 검사는 인천 내륙 경계로 바꿔 유지한다.
- [x] 코덱 왕복 테스트의 실행 시간을 옮기기 전과 비교해 process-log에 남긴다. 눈에 띄게 느리면 결정적 표본으로 줄이고 이유를 적는다.
- [x] 세 파일에 `namdong` 경로가 없다.

**검증:** `node --test tests/codec.test.mjs tests/labels.test.mjs tests/osm.test.mjs`, 전체 `node --test tests/`

**의존:** 없음

**파일:** `tests/codec.test.mjs`, `tests/labels.test.mjs`, `tests/osm.test.mjs`, `docs/process-log.md`

**규모:** S

### Task 3: 지역 이름 예시 값을 `incheon`으로 바꾸기

**설명:** 지역 이름을 예시 값으로만 쓰는 테스트의 `'namdong'`을 `'incheon'`으로 바꾼다. 검사 내용은 그대로다.
- `credits.test.mjs`는 `regions/namdong.json`의 `creditNotes`(시흥 건물 없음)를 읽는다. 인천 설정에는 이 값이 없으므로, 필요한 경우만 테스트 안에서 만든 지역 객체로 바꾼다.
- `region.test.mjs`의 «namdong 설정에 V1 고정값» 테스트는 지운다.

**수용 기준:**
- [x] 다음 테스트에 `namdong` 지역 값이 없다: `deploy`, `verify`, `build`, `common`, `credits`, `measure`, `measure-plan`, `region`. 예외는 임시 폴더 접두사인데, 이것도 `incheon-`으로 바꾼다.
- [x] `stations.test.mjs`의 `NAMDONG_ROW`(남동소방서 보정 데이터)와 `tests/fixtures/overpass-small.json`은 그대로다.
- [x] 바꾼 테스트가 모두 통과한다.

**검증:** `node --test tests/`, `grep -rln -i namdong tests/`의 결과가 `stations.test.mjs`, `fixtures/overpass-small.json`, Task 4에서 지울 `compare-processed.test.mjs`뿐

**의존:** 없음

**파일:** 위 테스트 8개. 한 줄씩 값만 바꾸는 기계적 수정이라 한 작업으로 묶는다.

**규모:** S (파일 수는 많지만 값 교체)

### Task 4: 남동구 설정·정제 결과·비교 스크립트 지우고 이름 `incheon-map`으로

**설명:** 테스트가 남동구에 기대지 않게 된 뒤 남동구 파일을 지운다.

**수용 기준:**
- [x] 다음이 없다.
  - `regions/namdong.json`
  - `maps/processed/namdong/`
  - `scripts/compare-processed.mjs`와 `tests/compare-processed.test.mjs`
  - `maps/manifest.json`의 `regions.namdong` 항목
  - 로컬 `dist/namdong-map.html`
- [x] `--region namdong`을 주면 «알 수 없는 지역» 오류로 멈춘다(테스트).
- [x] `package.json`의 `name`과 `scripts/collect-osm.mjs`의 `User-Agent` 이름이 `incheon-map`이다. `description`에서 V1 남동구 언급을 뺀다.
- [x] 성공 기준 1을 만족한다. `src/`, `scripts/`, `tests/`, `regions/`에 남은 `namdong`은 Task 3의 예외뿐이다.

**검증:** `node --test tests/`, `node scripts/build.mjs && node scripts/verify.mjs dist/incheon-map.html`, `git grep -n -i namdong -- src scripts tests regions package.json`

**의존:** Task 1, 2, 3

**파일:** `regions/namdong.json`, `maps/processed/namdong/`, `scripts/compare-processed.mjs`, `tests/compare-processed.test.mjs`, `maps/manifest.json`, `package.json`, `scripts/collect-osm.mjs`, `tests/region.test.mjs`

**규모:** M (대부분 삭제)

### Task 5: README·scripts 문서에서 남동구 명령 정리

**설명:** 지금 쓸 수 있는 명령과 결과물을 설명하는 문서에서 `--region namdong`과 `namdong-map.html`을 뺀다. 지난 기록은 손대지 않는다. 지난 기록은 process-log, `tasks/v1/`, `tasks/v2/`, `results.jsonl`, SPEC.md 부록 D다. SPEC.md 본문은 V3를 합칠 때(Task 16) 고친다.

**수용 기준:**
- [x] `docs/scripts.md`의 명령 표에 `--region namdong`이 없다. 지역 옵션은 «지역은 `incheon` 하나»로 설명한다.
- [x] README의 «다시 만드는 명령»과 크기 표에서 `namdong-map.html` 행과 «V1 범위는 `--region namdong`» 문장을 뺀다. V1이 남동구였다는 역사 설명은 남긴다.

**검증:** `grep -n "namdong" README.md docs/scripts.md`의 결과가 역사 설명뿐, `node --test tests/`(README 결과 표 테스트 포함)

**의존:** Task 4

**파일:** `README.md`, `docs/scripts.md`

**규모:** S

### Task 6: V1 아티팩트 삭제 (사람 확인)

**설명:** 아티팩트 목록에서 V1 남동구 지도를 찾는다. 제목, 링크, 마지막 수정일을 사람에게 보여 주고, 확인을 받은 뒤 `delete_artifact`로 지운다. 목록에 없거나 비슷한 것이 여러 개면 지우지 않고 묻는다.

**수용 기준:**
- [x] 사람이 대상을 확인했다.
- [x] 삭제 뒤 아티팩트 목록에 그 아티팩트가 없다.
- [x] process-log에 지운 아티팩트의 제목과 날짜를 남긴다. 링크와 slug는 남기지 않는다.

**검증:** `list_artifacts`로 확인

**의존:** 없음 (Phase 0 끝에 한다)

**파일:** `docs/process-log.md`

**규모:** XS

### Checkpoint 0: 남동구 제거
- [x] `node --test tests/` 전부 통과, skip 0건(인천 실데이터 있음)
- [x] `node scripts/build.mjs && node scripts/verify.mjs dist/incheon-map.html` 통과
- [x] 성공 기준 1, 2, 3 충족
- [x] 사람 검토 후 Phase 1로

---

## Phase 1: UI 배치

### Task 7: 제목 «INCHEON»과 GitHub 아이콘, 탭 제목

**설명:** 제목 카드를 지도 위에 직접 얹는 큰 제목으로 바꾼다.
- `<h1>`은 «INCHEON»(대문자, 크게)이다.
- 그 아래 GitHub 아이콘 링크를 둔다. 인라인 SVG이고 `aria-label`은 «소스와 측정 기록 (GitHub)»이다.
- 로딩 막대는 그대로다. 안내 문구는 지운다.
- `<title>`은 «INCHEON 3D 지도»다. `claude:search` 메타 설명의 «인천 남동구»는 «인천 내륙»으로 고친다.
- 템플릿에 지역 자리표시자가 없어지므로 `withRegionTitle`과 그 테스트를 지운다.

**수용 기준:**
- [x] `page.test.mjs`가 다음을 검사한다.
  - `<h1>`의 글자가 «INCHEON»이다.
  - 제목 안에 링크 하나만 있고, 그 링크는 `aria-label`과 SVG를 가진다.
  - 안내 문구가 없다.
  - 제목이 클릭을 받지 않고 링크는 받는다. 이 기존 규칙은 유지한다.
- [x] 빌드 결과의 `<title>`이 «INCHEON 3D 지도»다(`build.test.mjs`).
- [x] 큰 제목 글자는 지도 바탕 위에서 대비 4.5:1 이상이다(`theme.test.mjs`).

**검증:** `node --test tests/`, 빌드·verify, `file://`로 열어 제목 확인(가벼운 확인)

**의존:** Checkpoint 0

**파일:** `src/index.html`, `scripts/build.mjs`, `tests/build.test.mjs`, `tests/page.test.mjs`, `src/theme.js`(제목 글자 변수가 필요하면)

**규모:** M

### Task 8: 오른쪽 위 원형 버튼과 레이어·기법 패널 여닫기

**설명:** 오른쪽 위에 원형 아이콘 버튼 줄(레이어, 기법, 전체 화면 자리)을 두고, 레이어·기법 패널을 버튼 아래에서 여닫게 한다.
- 상태는 순수 함수 `src/ui/menu.js`로 만든다. 버튼 눌림, ✕, `Esc`를 받아 다음 상태(열린 패널 id 또는 없음)를 돌려준다.
- DOM 연결은 `app.js`에서 얇게 한다.
- 전체 화면 버튼은 자리와 아이콘만 두고 동작은 Task 11에서 붙인다.
- `#left-column`을 없애고, 레이어·기법 패널을 오른쪽 열로 옮긴다.

**수용 기준:**
- [x] `menu.js` 단위 테스트가 다음을 검사한다.
  - 처음에는 아무 패널도 열려 있지 않다.
  - 버튼을 누르면 그 패널이 열리고, 다시 누르면 닫힌다.
  - 다른 버튼을 누르면 열려 있던 패널이 닫히고 새 패널이 열린다(하나만).
  - `Esc`와 ✕는 닫고, 포커스를 돌려줄 버튼 id를 알려 준다.
  - 버튼마다 `aria-expanded` 값이 맞다.
- [x] `page.test.mjs`가 다음을 검사한다.
  - 버튼 세 개가 `aria-label`, `title`, `aria-controls`, 인라인 SVG를 가진다.
  - 버튼 크기는 44 px 이상이다.
  - 패널은 처음에 `hidden`이다.
- [x] 버튼 아이콘 색은 대비 3:1 이상이다(`theme.test.mjs`).
- [x] 패널 안 컨트롤과 기법 동작은 그대로다(기존 테스트 통과).

**검증:** `node --test tests/`, 빌드·verify, `file://`에서 열고 닫기 가벼운 확인

**의존:** Task 7

**파일:** `src/ui/menu.js`(새), `tests/menu.test.mjs`(새), `src/index.html`, `src/app.js`, `tests/page.test.mjs`

**규모:** M

### Task 9: UI 스모크 스크립트 (처음 화면, 패널 여닫기)

**설명:** `scripts/smoke-ui.mjs`를 만든다. `scripts/lib/cdp.mjs`로 Chrome을 화면에 띄워 `dist/incheon-map.html`을 열고, 준비가 끝날 때까지 기다린 뒤 검사한다. 실패하면 0이 아닌 코드와 원인 한 줄을 낸다. 판정 로직(보이는 요소 목록 → 통과/실패, 사각형 겹침)은 순수 함수로 떼어 단위 테스트한다.

**수용 기준:**
- [x] 처음 화면에 보이는 요소는 제목, 원형 버튼 세 개, 출처뿐이다(성공 기준 4). 출처 위치는 Task 10 전이므로 아직 오른쪽 아래다.
- [x] CDP 클릭으로 레이어 → 기법 → `Esc` 순서로 눌렀을 때 열린 패널과 `aria-expanded`, 포커스가 맞다(성공 기준 5).
- [x] 콘솔 에러 0건이다.
- [x] `--viewport 1440x813`과 `--viewport 375x812` 옵션을 받는다. 휴대폰 크기의 겹침 판정은 Task 13에서 켠다.
- [x] `docs/scripts.md`에 명령과 옵션을 적는다.

**검증:** `node --test tests/smoke-ui.test.mjs`, `node scripts/smoke-ui.mjs` (Chrome 창이 뜬다고 알리고 실행)

**의존:** Task 8

**파일:** `scripts/smoke-ui.mjs`(새), `scripts/lib/smoke-ui.mjs`(새, 판정 함수), `tests/smoke-ui.test.mjs`(새), `docs/scripts.md`

**규모:** M

### Task 10: 정보 카드를 제목 아래로, 출처를 하단 중앙으로

**설명:**
- **정보 카드**(`#info`): 왼쪽 제목 아래로 옮긴다. 화면 높이를 넘으면 카드 안에서 스크롤된다.
- **출처 패널**(`#source`): 하단 중앙으로 옮기고, 펼치면 위쪽으로 열린다.
- **접힌 줄**: «© OpenStreetMap · ⓒ 브이월드 · 공공데이터포털 · 기준 {기간}». 이 글자는 `credits.js`의 순수 함수로 만든다.

**수용 기준:**
- [x] 접힌 줄 함수가 세 출처 표기와 기준 기간을 모두 담는다(`credits.test.mjs`). 펼친 목록은 지금과 같다.
- [x] `page.test.mjs`가 위치 규칙을 검사한다: `#info`는 왼쪽(제목 아래), `#source`는 아래 가운데이고 펼침 방향은 위쪽.
- [x] 스모크: 데스크톱 크기에서 정보 카드(시설 하나를 눌러 띄움), 열린 패널, 출처, 버튼 줄이 서로 겹치지 않는다(성공 기준 6, 데스크톱).

**검증:** `node --test tests/`, 빌드·verify, `node scripts/smoke-ui.mjs`

**의존:** Task 9

**파일:** `src/index.html`, `src/ui/credits.js`, `tests/credits.test.mjs`, `tests/page.test.mjs`, `scripts/lib/smoke-ui.mjs`

**규모:** M

### Task 11: 전체 화면 버튼과 글자 숨김

**설명:** 전체 화면 버튼에 동작을 붙인다. 상태는 순수 함수 `src/ui/fullscreen.js`로 만든다. 이 함수는 `document`의 전체 화면 API(`requestFullscreen`, `exitFullscreen`, `fullscreenElement`, `fullscreenchange`)를 주입받는다.
- **글자 숨김**: `body`의 클래스 하나로 제목, 열린 패널, 정보 카드를 숨긴다. 버튼 줄은 흐리게 남고, 출처는 그대로 남는다.
- **지원하지 않을 때**: `requestFullscreen`이 없거나 거부되면 글자 숨김만 켜고 끈다.
- **아이콘과 상태 알림**: 아이콘은 «들어가기»와 «나오기»로 바뀌고, `aria-pressed`로 상태를 알린다.

**수용 기준:**
- [x] `fullscreen.js` 단위 테스트가 다음을 검사한다.
  - 지원할 때: 누르면 전체 화면 요청과 함께 글자 숨김이 켜진다.
  - `fullscreenchange`로 빠져나오면 글자 숨김이 꺼진다.
  - 다시 누르면 `exitFullscreen`을 부른다.
  - 지원하지 않을 때와 요청이 거부될 때는 글자 숨김만 바뀐다.
- [x] 글자 숨김 중에는 시설을 눌러도 정보 카드가 뜨지 않는다(단위 또는 스모크).
- [x] 스모크: CDP 클릭으로 `document.fullscreenElement`가 채워지고 글자가 숨는다. 다시 누르면 둘 다 풀린다(성공 기준 7). 이 항목은 작업 초반에 먼저 확인한다(plan 위험 2번).

**검증:** `node --test tests/`, 빌드·verify, `node scripts/smoke-ui.mjs`

**의존:** Task 9

**파일:** `src/ui/fullscreen.js`(새), `tests/fullscreen.test.mjs`(새), `src/index.html`, `src/app.js`, `scripts/lib/smoke-ui.mjs`

**규모:** M

### Task 12: 측정 틀에서 패널 펼치기, 라벨 피하기 대상 갱신

**설명:**
- **측정 틀**: `perfRequest(location.hash)`가 측정 요청을 돌려주면(`#perf`, `#perf:near`) 레이어·기법 패널을 V2처럼 둘 다 펼친다.
- **라벨 피하기**: 장애물 목록([app.js:397](../src/app.js))에서 `left-column` 시대의 목록을 버튼 줄, 열린 패널, 정보 카드, 출처로 바꾼다. 패널을 열거나 닫으면 장애물을 다시 잰다.

**수용 기준:**
- [x] 측정 요청이 있을 때와 없을 때 처음 열린 패널이 맞다. 이 판정을 순수 함수로 두고 단위 테스트한다.
- [x] `measure.mjs`가 쓰는 DOM(`#layers input[type=checkbox]` 등)이 패널이 닫혀 있어도 있다(`page.test.mjs`).
- [x] 장애물 목록에 버튼 줄이 들어 있고, 닫힌 패널은 빠진다(단위 테스트).

**검증:** `node --test tests/`, 빌드·verify, `file://…#perf`로 열어 패널이 펼쳐지는지 가벼운 확인(측정은 돌리지 않음)

**의존:** Task 8

**파일:** `src/app.js`, `src/ui/menu.js`, `tests/menu.test.mjs`, `tests/page.test.mjs`

**규모:** S

### Task 13: 좁은 화면 배치와 겹침 검사

**설명:** 폭 600 px 미만에서 다음과 같이 배치한다.
- 열린 패널은 화면 폭에서 좌우 여백을 뺀 너비로 버튼 줄 아래에 열린다.
- 정보 카드는 제목 아래에서 폭에 맞춰 줄어든다.
- 정보 카드와 열린 패널이 겹치면 정보 카드를 숨긴다.
- 출처 줄은 화면 폭 안에서 말줄임한다.

스모크의 휴대폰 크기 겹침 판정을 켠다.

**수용 기준:**
- [x] `page.test.mjs`가 600 px 미디어 쿼리 규칙을 검사한다.
- [x] 스모크: 375×812에서 처음 화면, 패널 열기, 정보 카드 띄우기, 출처 펼치기 상태 모두에서 보이는 요소끼리 겹치지 않는다(성공 기준 6, 휴대폰).
- [x] 스모크: 1440×813도 계속 통과한다.

**검증:** `node --test tests/`, 빌드·verify, `node scripts/smoke-ui.mjs --viewport 375x812`, `node scripts/smoke-ui.mjs --viewport 1440x813`

**의존:** Task 10, 11, 12

**파일:** `src/index.html`, `src/app.js`(겹칠 때 카드 숨김), `tests/page.test.mjs`, `scripts/lib/smoke-ui.mjs`

**규모:** S

### Checkpoint 1: UI 배치
- [x] `node --test tests/`, 빌드·verify 통과
- [x] `smoke-ui.mjs` 데스크톱·휴대폰 통과, `file://` 콘솔 에러 0건
- [x] 성공 기준 4, 5, 6, 7, 11, 12 충족
- [x] 데스크톱·휴대폰 스크린샷(처음 화면, 패널 열림, 전체 화면)을 사람에게 보여 주고 확인을 받음

---

## Phase 2: 레이어 목록 순서

### Task 14: `LAYER_ORDER`로 도로 → 건물 → 시설 순서

**설명:** `src/layers/order.js`에 `LAYER_ORDER = ['roads', 'buildings', 'hydrants', 'stations', 'schoolzones']`를 두고, `app.js`가 레이어 배열을 이 순서로 정렬한다. 지도에서 겹치는 순서(`renderOrder`)는 건드리지 않는다.

**수용 기준:**
- [x] 정렬 함수가 순서대로 돌려준다. 목록에 없는 id나 빠진 id가 있으면 오류를 낸다(단위 테스트).
- [x] 레이어 패널 목록이 도로, 건물, 소화전·급수탑, 소방서·안전센터, 어린이보호구역 순이다(성공 기준 8, 스모크에서 확인).
- [x] `renderOrder` 값은 바뀌지 않는다(기존 테스트 통과).

**검증:** `node --test tests/`, 빌드·verify, `node scripts/smoke-ui.mjs`

**의존:** Checkpoint 1

**파일:** `src/layers/order.js`(새), `tests/layer-order.test.mjs`(새), `src/app.js`, `scripts/lib/smoke-ui.mjs`

**규모:** S

### Checkpoint 2
- [x] 성공 기준 8 충족(단위 테스트, `smoke-ui.mjs` 데스크톱·휴대폰)
- [x] 사람이 레이어 패널 스크린샷(`cp2-layer-order.png`)으로 확인

---

## Phase 3: 소화전 크기

### Task 15: 소화전 화면 반지름을 거리에 따라 줄이기 (a안)

**설명:** `facility-data.js`에 `hydrantMarkerPx(distance_m, { near_m: 1500, fit_m })`를 둔다.
- `near_m` 이하에서 2.5 px, `fit_m` 이상에서 1 px이고, 그 사이는 로그 거리로 보간한다.
- `updateMarkerScale`은 소화전만 이 px로 `markerRadius`를 따로 계산한다. 최소 반지름 1.5 m는 그대로다.
- 소방서는 지금처럼 공유 반지름(2.5 px)에 `SIZE_FACTOR`를 곱한다.

**수용 기준:**
- [x] `hydrantMarkerPx`의 경계(근거리 2.5, 첫 화면 거리 1)와 단조 감소를 단위 테스트한다.
- [x] 소방서 마커 반지름 계산이 V2와 같다(단위 테스트).
- [x] 출발값 1,500 m와 1 px을 process-log에 남긴다.

**검증:** `node --test tests/`, 빌드·verify, 첫 화면과 가까운 화면 스크린샷 두 장(`smoke-ui.mjs --shots`)

**의존:** Checkpoint 2

**파일:** `src/layers/facility-data.js`, `tests/facility-data.test.mjs`, `src/app.js`, `src/layers/hydrants.js`, `scripts/smoke-ui.mjs`(스크린샷 옵션)

**규모:** S

### Checkpoint 3: a안/b안 결정
- [x] 성공 기준 9 충족
- [x] 사람이 첫 화면 스크린샷으로 성공 기준 10을 판정한다(2026-12-14, «전보다 좋아졌다», a안 유지). 값 조정이 필요하면 바꾸고 process-log에 남긴다.
- [ ] ~~a안이 별로면: 스펙 3단계를 b안으로 고쳐 승인받고 Task 15b를 더한다.~~ a안으로 충족해 하지 않는다.

---

## Phase 4: 마무리

### Task 16: SPEC.md에 V3 합치기, README·process-log 갱신, delta 스펙 지우기

**설명:** V2 때와 같은 방식으로 `SPEC-incheon-polish.md`의 결과를 SPEC.md 본문에 합치고 delta 파일을 지운다.

**수용 기준:**
- [x] SPEC.md를 고친다.
  - 단계 표에 V3 행을 넣고, 상태 줄과 의도·계획 링크를 갱신한다.
  - «공간 범위»의 namdong 행과 «`--region namdong` 재생성 = V1» 문장을 뺀다.
  - «화면과 패널»과 «레퍼런스» 문장을 바꾸고, 프로젝트 구조와 Testing Strategy를 갱신한다.
  - 부록 D(V1 기록)는 남긴다.
- [x] README에 V3 화면 설명(원형 버튼, 전체 화면, 소화전 크기)과 `smoke-ui.mjs` 명령을 더한다.
- [x] process-log에 성공 기준 1~12 대조표(판정과 근거)를 남긴다.
- [x] `SPEC-incheon-polish.md`를 `Status: implemented`로 바꾼 커밋을 남긴 뒤 지운다.

**검증:** `node --test tests/`, `grep -n namdong SPEC.md`가 부록 D·역사 설명뿐

**의존:** Checkpoint 3

**파일:** `SPEC.md`, `README.md`, `docs/process-log.md`, `SPEC-incheon-polish.md`

**규모:** M

### Checkpoint 완료
- [x] 성공 기준 1~12 모두 충족 또는 사람 판정 (process-log «SPEC 성공 기준 대조표 (V3)», 기준 10은 Checkpoint 3 사람 판정)
- [x] 사람 검토
- [x] Pages 배포는 따로 묻는다(빌드 → verify → `deploy.mjs --region incheon --push`). 2026-12-14 사람 승인 뒤 배포
