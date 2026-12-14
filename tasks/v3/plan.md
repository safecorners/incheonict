# Implementation Plan: 인천 지도 다듬기 (V3)

Source spec: [`SPEC.md`](../SPEC.md) (V3 delta `SPEC-incheon-polish.md`, 승인 2026-12-14, 구현 뒤 SPEC.md에 합치고 지웠다. 마지막 내용은 커밋 `ec6dedd`) · 의도: [`docs/intent/incheon-polish.md`](../docs/intent/incheon-polish.md)
Task list: [`tasks/todo.md`](todo.md) (작업별 수용 기준·검증·파일 목록은 그곳에 있다)
지난 계획: [`tasks/v1/`](v1/plan.md), [`tasks/v2/`](v2/plan.md) (V2 계획은 2026-12-14에 옮겼다. 남은 미체크 두 칸은 «하지 않음»으로 닫힌 측정 항목이다)

## Overview

인천 하나만 남기고, 공개 지도를 지도가 주인공인 화면으로 다듬는다. 스펙의 단계 순서(0 남동구 제거 → 1 UI 배치 → 2 레이어 목록 순서 → 3 소화전 크기)를 그대로 따른다. 단계가 끝날 때마다 체크포인트에서 사람이 확인한다.

모든 작업은 `test-driven-development`(실패하는 테스트 먼저)와 `incremental-implementation`(작은 단위마다 테스트·커밋)을 따른다. 1단계 UI 작업은 `frontend-ui-engineering`도 함께 쓴다.

## Architecture Decisions

- **남동구는 테스트부터 떼고 나서 지운다.**
  - 실데이터 테스트를 인천으로 옮기고, 지역 이름 예시 값을 바꾼다. 그런 다음 `regions/namdong.json`과 `maps/processed/namdong/`을 지운다.
  - 이 순서라야 작업마다 `node --test`가 초록으로 남는다.
  - `--region` 구조와 `region.mjs`의 버퍼·bbox 처리는 그대로 둔다. 지역이 하나여도 구조를 걷어 내는 일은 이번 범위가 아니다.
- **UI 상태는 DOM 없는 순수 함수로 만들고 단위 테스트한다.** 지금의 `sliderFill`, `creditDateText`와 같은 방식이다.
  - `src/ui/menu.js`: 어느 패널이 열려 있는지, 버튼 눌림, `Esc`, ✕ → 다음 상태와 `aria-expanded` 값
  - `src/ui/fullscreen.js`: 전체 화면 지원 여부와 `fullscreenchange` → 글자 숨김 상태. `document`의 전체 화면 API는 주입받아 테스트에서 가짜로 바꾼다.
  - DOM 연결은 얇게 둔다. 화면 구조와 CSS 규칙은 지금처럼 `tests/page.test.mjs`가 `index.html`을 읽어 검사한다.
- **브라우저 스모크는 의존성 없는 CDP 스크립트로 한다.**
  - `scripts/smoke-ui.mjs`를 새로 만든다. 기존 `scripts/lib/cdp.mjs`로 Chrome을 화면에 띄우고 다음을 검사한다.
    - 처음 화면에 보이는 요소
    - 패널 여닫기
    - 요소 사각형 겹침(1440×813, 375×812)
    - 전체 화면 진입과 해제
  - Playwright는 npm 의존성이라 쓰지 않는다(SPEC «Ask first»).
  - CDP의 `Input.dispatchMouseEvent` 클릭은 사용자 제스처로 인정되어 `requestFullscreen`이 동작한다. 앱 안 브라우저는 전체 화면을 막아서 쓰지 않는다.
  - 스모크는 측정이 아니다(Chrome 창 하나, 몇 초). 다만 Chrome 창이 화면에 뜨므로 돌리기 전에 한 줄로 알린다.
- **아이콘은 인라인 SVG로 직접 그린다.** 레이어(겹친 판), 기법(슬라이더), 전체 화면(네 모서리), 나오기(안쪽 모서리), GitHub 마크 다섯 개를 `index.html` 안에 둔다. 레퍼런스 아이콘은 복사하지 않는다. 색은 테마 CSS 변수를 쓴다(`theme.test.mjs`의 테마 밖 색 리터럴 금지 규칙).
- **제목은 더 이상 지역 설정에서 오지 않는다.** `<h1>`은 «INCHEON», `<title>`은 «INCHEON 3D 지도»로 템플릿에 고정한다. 템플릿에 «인천 남동구»가 없어지면 `withRegionTitle`은 할 일이 없으므로 테스트와 함께 지운다. `region.title`은 빌드 기록 문구에만 남는다.
- **측정 틀은 해시(`#perf`, `#perf:near`)로 들어온다.** 스펙의 «`?perf`»는 이 해시를 뜻한다. `perfRequest`가 측정 요청을 돌려주면 레이어·기법 패널을 V2처럼 펼친다. 이때만 «한 번에 하나만» 규칙을 따르지 않는다.
- **레이어 목록 순서**는 `src/layers/order.js`의 `LAYER_ORDER`(레이어 id 배열) 하나로 정한다. `app.js`는 이 순서로 레이어 배열을 정렬한다.
- **소화전 화면 크기**는 `hydrantMarkerPx(distance_m, { near_m, fit_m })`로 정한다.
  - `near_m` 이하에서 2.5 px, `fit_m` 이상에서 1 px이고, 그 사이는 로그 거리로 보간한다. `fit_m`은 첫 화면 거리(`dist_m`)다.
  - 소화전 레이어는 이 px로 따로 `markerRadius`를 계산한다. 소방서는 지금 공유 반지름 그대로다.

## 의존 관계

```
T1 중복 실데이터 테스트 정리 ─┐
T2 고유 실데이터 테스트 이전 ─┼─ T4 남동구 파일 삭제 ─ T5 문서 정리 ─ T6 V1 아티팩트 삭제 ─ [CP0]
T3 지역 이름 예시 값 교체 ────┘
[CP0] ─ T7 제목 ─ T8 메뉴 버튼·패널 여닫기 ─ T9 UI 스모크 스크립트 ─┬─ T10 정보 카드·출처 위치 ─┐
                                                                  ├─ T11 전체 화면 ──────────┼─ T13 좁은 화면 ─ [CP1]
                                                                  └─ T12 측정 틀·라벨 피하기 ─┘
[CP1] ─ T14 레이어 목록 순서 ─ [CP2] ─ T15 소화전 화면 크기 ─ [CP3 a/b 결정] ─ T16 SPEC 합치기·기록 ─ [CP 완료]
```

T10, T11, T12는 서로 기대지 않지만 모두 `index.html`과 `app.js`를 고친다. 그래서 한 세션에서 차례로 한다.

## Task List

### Phase 0: 남동구 제거
- [x] Task 1: 인천과 겹치는 남동구 실데이터 테스트 지우기
- [x] Task 2: 남동구에만 있는 실데이터 검사를 인천으로 옮기기
- [x] Task 3: 지역 이름 예시 값을 `incheon`으로 바꾸기
- [x] Task 4: 남동구 설정·정제 결과·비교 스크립트 지우고 이름 `incheon-map`으로
- [x] Task 5: README·scripts 문서에서 남동구 명령 정리
- [x] Task 6: V1 아티팩트 삭제 (사람 확인)

### Checkpoint 0: 남동구 제거
- [x] `node --test tests/` 전부 통과, 인천 실데이터 테스트가 건너뛰지 않고 실행됨
- [x] `node scripts/build.mjs && node scripts/verify.mjs` 통과
- [x] 성공 기준 1(namdong 흔적), 3(아티팩트) 충족
- [x] 사람 검토

### Phase 1: UI 배치
- [x] Task 7: 제목 «INCHEON»과 GitHub 아이콘, 탭 제목
- [x] Task 8: 오른쪽 위 원형 버튼과 레이어·기법 패널 여닫기
- [x] Task 9: UI 스모크 스크립트 (처음 화면, 패널 여닫기)
- [x] Task 10: 정보 카드를 제목 아래로, 출처를 하단 중앙으로
- [x] Task 11: 전체 화면 버튼과 글자 숨김
- [x] Task 12: 측정 틀에서 패널 펼치기, 라벨 피하기 대상 갱신
- [x] Task 13: 좁은 화면 배치와 겹침 검사

### Checkpoint 1: UI 배치
- [x] 테스트·빌드·verify 통과, `smoke-ui.mjs`(데스크톱·휴대폰) 통과, `file://` 콘솔 에러 0건
- [x] 성공 기준 4~7, 11, 12 충족
- [x] 사람이 스크린샷과 실제 화면으로 확인

### Phase 2: 레이어 목록 순서
- [x] Task 14: `LAYER_ORDER`로 도로 → 건물 → 시설 순서

### Checkpoint 2
- [x] 성공 기준 8 충족(단위 테스트, `smoke-ui.mjs` 데스크톱·휴대폰)
- [x] 사람이 레이어 패널 스크린샷(`cp2-layer-order.png`)으로 확인

### Phase 3: 소화전 크기
- [x] Task 15: 소화전 화면 반지름을 거리에 따라 줄이기 (a안)

### Checkpoint 3: a안/b안 결정
- [x] 성공 기준 9 충족
- [x] 사람이 첫 화면 스크린샷으로 성공 기준 10을 판정한다(2026-12-14, a안 유지). 별로면 스펙 3단계를 b안으로 고치고 Task 15b를 더한다.

### Phase 4: 마무리
- [x] Task 16: SPEC.md에 V3 합치기, README·process-log 갱신, delta 스펙 지우기

### Checkpoint 완료
- [x] 성공 기준 1~12 대조표를 process-log에 남김
- [x] 사람 검토
- [x] Pages 배포는 따로 묻는다(SPEC «Ask first»). 2026-12-14 사람 승인 뒤 배포

## Risks and Mitigations

| 위험 | 영향 | 대응 |
|---|---|---|
| 코덱 왕복 테스트를 인천 건물(91 MB)로 돌리면 `node --test`가 느려진다 | 중 | T2에서 실행 시간을 잰다. 남동구 때보다 눈에 띄게 느리면 결정적 표본(예: 조각 몇 개)으로 줄이고 이유를 process-log에 남긴다 |
| `requestFullscreen`이 CDP 클릭에서 거부된다 | 중 | T11 초반에 스모크로 먼저 확인한다. 거부되면 `Emulation`이나 키 입력 제스처로 바꾸고, 그래도 안 되면 지원 분기만 단위 테스트로 지키고 사람 확인으로 대신한다 |
| 패널이 닫혀 있어 측정 조건이 V2와 달라진다 | 중 | T12에서 `#perf`일 때 패널을 펼치는 것을 단위 테스트로 지킨다. 재측정은 하지 않는다 |
| 라벨이 열고 닫히는 패널을 따라가지 못해 버튼 아래에 겹친다 | 낮 | T12에서 피하는 대상에 버튼 줄을 넣고, 패널 `hidden` 변화에도 장애물을 다시 잰다 |
| 출처 패널을 줄이면서 필수 저작권 표기가 빠진다 | 높 | T10에서 접힌 줄에 OSM·브이월드·공공데이터포털 표기가 모두 있는지 테스트한다 |
| 버튼이 늘어 `glass` 비용이 바뀐다 | 낮 | 버튼 세 개는 작아 무시할 수준으로 본다. 재측정은 범위 밖이므로 process-log에 판단만 남긴다 |

## Open Questions

- 없음.
