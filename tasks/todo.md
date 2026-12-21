# Tasks: 두 개의 해 (V5)

Source: [`SPEC-two-suns.md`](../SPEC-two-suns.md), [`plan.md`](plan.md) (32개 작업, 마일스톤 2개, ★ 게이트 3개)

**공통 완료 조건** (모든 작업)
- 실패하는 테스트를 먼저 쓴다(RED). 그다음 통과시키고(GREEN) 정리한다.
- `node --test tests/`가 전부 통과한다.
- 코드에 주석을 쓰지 않는다. 색·재질 값은 `src/theme.js`에만 둔다. 디버그 출력과 인증키 문자열이 어디에도 없다.
- 결정·문제·해결을 `docs/process-log.md`의 «V5» 절에 남긴다.
- 작업 단위로 한국어 커밋을 한다.
- Chrome 창을 띄우는 일(`smoke-ui.mjs`, `measure.mjs`, 스크린샷)과 `deploy.mjs`는 승인을 받고 한다.

공통 검증 명령:
```bash
node --test tests/
node scripts/build.mjs && node scripts/verify.mjs dist/incheon-map.html
node scripts/perf-table.mjs --check README.md
```

---

# 마일스톤 1

## 단계 0: 빛 바로잡기

### Task 1: 인천의 태양 위치

**설명:** `src/geo/sun.js`에 한국 표준시 날짜·시각과 위경도를 받아 태양 고도·방위를 내는 순수 함수와, 고도·방위를 지도 좌표(x 동, y 위, z 남)의 단위 벡터로 바꾸는 함수를 둔다. 기본 시각은 10월 20일 10:00이다.

**수용 기준:**
- [x] 기본 시각의 고도가 33° 안팎, 방위가 138° 안팎이다.
- [x] 하지·춘분·동지 남중 고도가 `90° − 위도 + 적위`와 0.5° 안에서 맞는다.
- [x] 오전 해는 동쪽(x > 0), 오후 해는 서쪽(x < 0), 정오 해는 남쪽(z > 0)에 있다. 벡터 길이는 1이다.
- [x] 실행 환경의 시간대(`TZ`)가 달라도 값이 같다.

**검증:**
- [x] `node --test tests/sun.test.mjs`

**의존:** 없음

**파일:** `src/geo/sun.js`, `tests/sun.test.mjs`

**규모:** S

### Task 2: 노출 위계와 바닥 정리

**설명:** `src/techniques/exposure.js`가 조명 색·세기와 해 방향에서 수평면 조도와 «하늘빛만 남은» 비율을 계산한다. 테마의 조명·바닥·도로·물 색을 새 값으로 바꾸고, `outside` 사각형을 없앤다. 바닥 그림자를 `ShadowMaterial`에서 곱하기 조도판(`MeshLambertMaterial` + `MultiplyBlending`)으로 바꾼다.

**수용 기준:**
- [x] 볕 받는 지붕의 휘도가 볕 받는 바닥보다 높다. 그늘진 지붕은 볕 받는 바닥보다 어둡다.
- [x] 볕 받는 바닥에서 조도판은 바닥색을 바꾸지 않는다(채널마다 1 ± 0.001). 그늘에서는 하늘빛 비율만큼만 남는다.
- [x] 도로는 바닥보다 4~8% 어둡고, 물은 바닥보다 조금 차고 어둡다.
- [x] `outside` 메시와 색이 없다. 경계 밖은 페이지 바탕이다.
- [x] 글자 4.5:1, 아이콘 3:1 대비가 새 바탕에서 지켜진다.

**검증:**
- [x] `node --test tests/exposure.test.mjs tests/theme.test.mjs tests/base-layers.test.mjs tests/sun-shadow.test.mjs`

**의존:** Task 1

**파일:** `src/techniques/exposure.js`, `src/theme.js`, `src/layers/base.js`, `src/layers/flat-order.js`, `src/render/sun-shadow.js`, `src/app.js`, 테스트

**규모:** M

### Task 3: 그림자 맞춤에 해 방향과 저고도 보정

**설명:** `createSunShadow.update()`가 `sunPosition`을 인자로 받고, 해 방향이 바뀌면 다시 맞춘다. `fitSunShadow`의 `normalBias_m`은 고도가 낮을수록 커진다: `1 텍셀 / max(0.45, sin(고도))`.

**수용 기준:**
- [x] 시점이 같고 해 방향만 달라도 다시 맞춘다. 같은 방향이면 다시 맞추지 않는다.
- [x] 고도 90°에서 1 텍셀, 33°에서 약 1.83 텍셀, 27° 아래에서 2.22 텍셀로 멈춘다.

**검증:**
- [x] `node --test tests/shadow.test.mjs tests/sun-shadow.test.mjs`

**의존:** Task 1

**파일:** `src/techniques/shadow.js`, `src/render/sun-shadow.js`, `src/app.js`, 테스트

**규모:** S

### Task 4: 그림자·AO 점등 램프업

**설명:** 로딩 마지막 단계(Stage 5)에서 그림자와 AO를 650 ms 동안 0에서 1로 켠다. 그림자는 `light.shadow.intensity`, AO는 `blendIntensity`를 쓴다.

**수용 기준:**
- [x] 650 ms 뒤 정확히 1이고, 그 사이에는 단조 증가한다.
- [x] `prefers-reduced-motion`이면 첫 프레임부터 1이다.
- [x] 셰이더를 다시 컴파일하지 않는다(uniform만 바뀐다).

**검증:**
- [x] `node --test tests/ramp.test.mjs tests/ao-render.test.mjs tests/sun-shadow.test.mjs`

**의존:** Task 2, Task 3

**파일:** `src/techniques/ramp.js`, `src/render/ao.js`, `src/render/sun-shadow.js`, `src/app.js`, 테스트

**규모:** S

---

## 단계 1: 조용하고 정직한 정보 레이어

### Task 5: 어린이보호구역 기호 표지와 고지

**설명:** 300 m 원을 상시 그리지 않는다. 시설 위치에 작은 모형 표지만 두고, 클릭과 마우스 오버는 그 표지 면에서만 잡는다. 카드의 «표시 반경 300 m» 줄을 고지 문구로 바꾼다.

**수용 기준:**
- [x] 표지에서 100 m 떨어진 바닥을 눌러도 보호구역이 잡히지 않는다.
- [x] 카드에 «위치 기준 300 m 예시 원 · 실제 지정 경계 자료 없음»이 항상 있다.
- [x] 쉴 때 표지는 종이색이다(유채색 없음).

**검증:**
- [x] `node --test tests/schoolzones.test.mjs tests/facility-data.test.mjs`

**의존:** Task 2

**파일:** `src/layers/schoolzones.js`, `src/layers/markers.js`, `src/layers/facility-data.js`, `src/theme.js`, 테스트

**규모:** M

### Task 6: 볕 웅덩이

**설명:** 보호구역 원을 `MinEquation`으로 그린다. 겹친 원은 한 겹과 같은 색이 된다. 표지를 골랐을 때 그 하나, «어린이» 보기에서는 전부 그린다.

**수용 기준:**
- [x] 재질의 `blendEquation`이 `MinEquation`이고, 같은 원을 두 번 겹쳐도 결과가 같다.
- [x] 쉴 때는 보이지 않는다. 고르면 그 시설 하나만, «어린이» 보기에서는 전부 보인다.
- [x] 웅덩이는 클릭을 받지 않는다.

**검증:**
- [x] `node --test tests/schoolzones.test.mjs`

**의존:** Task 5

**파일:** `src/layers/schoolzones.js`, `src/app.js`, 테스트

**규모:** S

### Task 7: 소화전 흰 핀과 소방서 빨간 핀

**설명:** 핀(가는 대 + 머리) 형상을 함께 쓴다. 소화전은 1.2 km 안에서만 흰 핀으로 보이고, «소방» 보기에서는 거리와 무관하게 머리가 파랗다. 소방서는 늘 빨간 머리다.

**수용 기준:**
- [x] 모형 보기에서 1.2 km까지 보이고 그보다 멀면 숨는다. 숨은 소화전은 클릭되지 않는다.
- [x] 거리 때문에 숨어도 레이어 체크박스 상태(`object3d.visible`)는 바뀌지 않는다.
- [x] 소방서 핀의 화면 크기가 전보다 작다.

**검증:**
- [x] `node --test tests/hydrants.test.mjs tests/stations.test.mjs tests/facility-data.test.mjs`

**의존:** Task 2

**파일:** `src/layers/pins.js`, `src/layers/hydrants.js`, `src/layers/stations.js`, `src/layers/markers.js`, `src/layers/facility-data.js`, `src/theme.js`, 테스트

**규모:** M

### Task 8: 라벨 절제

**설명:** 움직이는 동안 라벨이 사라지고(160 ms), 멈추면 다시 자리를 잡는다. 모형 보기에서는 큰 길 10개까지만 쓴다. 700 m 안으로 다가가거나 «소방»·«어린이» 보기로 바꾸면 전처럼 늘어난다.

**수용 기준:**
- [x] 모형 보기, 1 km에서 라벨은 큰 길만, 10개 이하다. 소방서 이름은 없다.
- [x] 700 m 이하에서 소방서 이름과 작은 길이 나온다. «소방» 보기는 거리와 무관하게 소방서 이름을, «어린이» 보기는 작은 길을 더 쓴다.
- [x] 움직인 지 160 ms가 지나면 자리 계산을 하지 않는다. 멈추면 바로 다시 계산한다.

**검증:**
- [x] `node --test tests/labels.test.mjs`

**의존:** 없음

**파일:** `src/techniques/motion.js`, `src/layers/label-data.js`, `src/layers/labels.js`, `src/index.html`, `src/app.js`, 테스트

**규모:** M

### Task 9: 모형 / 소방 / 어린이 보기 전환

**설명:** 레이어 패널 맨 위에 라디오 세 개를 둔다. 바꾸면 각 레이어와 라벨에 보기를 알린다. 기존 체크박스는 그대로다.

**수용 기준:**
- [x] 기본은 «모형»이다. 옵션을 주지 않은 패널의 HTML은 전과 같다.
- [x] 라디오를 바꾸면 `onChange`가 한 번 불리고, 체크박스 상태는 바뀌지 않는다.
- [x] 키보드로 고를 수 있다(`input type="radio"`, `fieldset`/`legend`).

**검증:**
- [x] `node --test tests/layer-panel.test.mjs`

**의존:** Task 6, Task 7, Task 8

**파일:** `src/layers/layer-mode.js`, `src/ui/panel.js`, `src/index.html`, `src/app.js`, 테스트

**규모:** S

---

## 단계 2: 예산 되찾기, 아이소메트릭, 장면

### Task 10: 그림자 맵 조건부 갱신

**설명:** 매 프레임 `needsUpdate = true`를 없앤다. 맞춤·해 방향·LOD·레이어 가시성·표식 크기가 바뀔 때만 그림자 맵을 다시 그린다.

**수용 기준:**
- [x] 시점이 그대로면 두 번째 프레임부터 그림자 맵을 그리지 않는다.
- [x] 다시 맞추거나, LOD가 바뀌거나, 건물 레이어를 켜고 끄면 다음 프레임에 한 번 그린다.
- [x] GTAO의 법선 패스는 그림자 맵을 다시 그리지 않는다.

**검증:**
- [x] `node --test tests/ao-render.test.mjs tests/sun-shadow.test.mjs tests/buildings-layer.test.mjs`

**의존:** Task 3

**파일:** `src/render/ao.js`, `src/render/sun-shadow.js`, `src/layers/buildings.js`, `src/app.js`, 테스트

**규모:** M

### Task 11: 움직이는 동안의 가벼운 합성기

**설명:** `createAo`가 합성기 두 벌(가벼운 것, 원래 해상도)을 들고 있고, `render({ light })`로 고른다. 가벼운 것은 픽셀 비율 1.5 이하, GTAO 50% 이하다. 상태 판정은 `src/techniques/motion.js`의 순수 함수가 한다.

**수용 기준:**
- [x] 가벼움 ↔ 원래로 바꿀 때 `setSize`/`setPixelRatio`가 불리지 않는다.
- [x] 기기 픽셀 비율이 1이면 1을, 2면 1.5를 쓴다. 패널에서 AO를 25%로 두면 25%를 쓴다.
- [x] 화면에서 0.15 px보다 작은 움직임은 멈춘 것으로 본다.

**검증:**
- [x] `node --test tests/motion.test.mjs tests/ao-render.test.mjs`

**의존:** Task 10

**파일:** `src/techniques/motion.js`, `src/render/ao.js`, `src/app.js`, 테스트

**규모:** M

### Task 12: 아이소메트릭 보기 승격

**설명:** 기본 빌드에서 `camera-views.js`의 직교 35.26° 보기, `Q`/`E` 90° 회전, `?view=iso|perspective`를 켠다.

**수용 기준:**
- [x] `?view=iso`로 열면 아이소메트릭으로 시작하고, 기본은 원근이다.
- [x] 패널의 «보기» 라디오와 90° 버튼이 나온다. `prefers-reduced-motion`이면 회전이 즉시 끝난다.
- [x] 기법 때문에 새로고침해도 고른 보기가 주소에 남는다.

**검증:**
- [x] `node --test tests/page-flags.test.mjs tests/camera-views.test.mjs tests/build.test.mjs`

**의존:** 없음

**파일:** `src/techniques/registry.js`, `src/camera-fit.js`, `src/app.js`, 테스트

**규모:** S

### Task 13: 장면 선택

**설명:** 장면 다섯 개(구월동 · 제물포 · 남동공단 · 송도 · 인천 전체)를 `camera-fit.js`에 두고, 패널 «보기» 아래에서 고른다. `?scene=`으로도 열 수 있다.

**수용 기준:**
- [x] 기본은 구월동이다. `#perf`로 열면 `?scene=`을 직접 적지 않는 한 인천 전체다.
- [x] 장면을 바꾸면 원근·아이소메트릭 모두 그 자리로 간다.
- [x] 가까운 장면 네 곳의 초점에서 450 m 안에 건물이 있다(정제 데이터로 확인).

**검증:**
- [x] `node --test tests/scenes.test.mjs tests/camera-views.test.mjs tests/layer-panel.test.mjs`

**의존:** Task 12

**파일:** `src/camera-fit.js`, `src/render/camera-views.js`, `src/ui/panel.js`, `src/app.js`, 테스트

**규모:** M

### Task 14: 아이소메트릭 회전 측정

**설명:** `#perf:iso`가 아이소메트릭으로 바꾸고 `views.turn`을 450 ms 간격으로 24회 불러 프레임을 잰다. `#perf`, `#perf:near`는 그대로다.

**수용 기준:**
- [x] 24회가 450 ms 간격으로 불리고, 결과 형식이 `runPerf`의 `rotation`과 같다.
- [x] 측정 계획(`measure-plan.mjs`)이 `iso` 시점을 안다.

**검증:**
- [x] `node --test tests/perf.test.mjs tests/measure-plan.test.mjs`

**의존:** Task 11, Task 12

**파일:** `src/perf.js`, `src/app.js`, `scripts/lib/measure-plan.mjs`, 테스트

**규모:** S

---

## 단계 3: 현상

### Task 15: 표본열과 상태 전이

**설명:** `src/techniques/develop.js`에 R2 준난수열, 서브픽셀 오프셋, 해 원반 지터, 하늘 방향(최저 고도 15°), 누적 가중치 `1 / (index + 1)`, 상태 전이(`moving` → 150 ms → `developing` 64장 → `settled`)를 순수 함수로 둔다.

**수용 기준:**
- [x] R2 64점이 8×8 칸에 고르게 퍼진다(무작위보다 빈 칸이 적다).
- [x] 가중치로 쌓은 결과가 표본 평균과 같다.
- [x] 하늘 방향의 고도가 15° 이상이고, 하늘빛 평균 조도가 반구광과 1% 안에서 맞는다(수평면·벽).
- [x] 입력이 들어오면 어느 상태에서든 `moving`으로 돌아간다. 8장 뒤 250 ms 교차 전환이 끝나고 64장이 차야 `settled`다.

**검증:**
- [x] `node --test tests/develop.test.mjs`

**의존:** 없음

**파일:** `src/techniques/develop.js`, `tests/develop.test.mjs`

**규모:** M

### Task 16: 누적 렌더러

**설명:** `src/render/develop.js`가 표본마다 해 그림자, 하늘 그림자, 장면을 MSAA 없는 타깃에 한 번 그리고 누적 타깃에 섞는다. 8장부터 마지막 모형 화면에서 누적 화면으로 250 ms 동안 넘어간다. 완성하면 아무것도 그리지 않는다.

**수용 기준:**
- [x] 64장 뒤에는 장면 렌더가 0회다.
- [x] 입력이 들어온 프레임에 바로 모형 모드로 그린다. 조명·카메라·그림자 설정이 원래대로 돌아온다.
- [x] 크기·픽셀 비율이 그대로면 타깃을 다시 만들지 않는다.
- [x] 8장 전에는 화면을 건드리지 않는다.

**검증:**
- [x] `node --test tests/develop-render.test.mjs`

**의존:** Task 2, Task 3, Task 10, Task 11, Task 15

**파일:** `src/render/develop.js`, `src/render/sun-shadow.js`, `src/theme.js`, 테스트

**규모:** L

### Task 17: 앱 연결과 선택 덧칠

**설명:** 현상을 앱의 프레임 고리에 붙이고 `develop` 기법으로 등록한다. 선택 표시(건물 강조, 고리, 볕 웅덩이)는 카메라 레이어를 나눠, 표본 타깃의 깊이 위에 덧그린다.

**수용 기준:**
- [x] `?develop=off`면 현상하지 않고, 멈추면 원래 해상도의 모형 화면이 나온다. 패널에서 실행 중에 켜고 끈다.
- [x] 현상 중·완성 뒤에 마우스를 올려도 표본 번호가 되돌아가지 않고, 완성 뒤에는 덧칠만 한 번 다시 그린다.
- [x] 레이어 켜고 끄기, 기법 바꾸기, 창 크기 바꾸기는 현상을 처음부터 다시 한다.

**검증:**
- [x] `node --test tests/develop-render.test.mjs tests/techniques.test.mjs tests/buildings-layer.test.mjs`

**의존:** Task 16

**파일:** `src/techniques/registry.js`, `src/render/view-layers.js`, `src/layers/buildings.js`, `src/layers/schoolzones.js`, `src/app.js`, 테스트

**규모:** M

### Task 18: `#perf:still` 측정 훅

**설명:** 멈춘 화면을 여러 번 다시 현상시켜 표본당 ms, 완성까지 걸린 시간, 완성 뒤 장면 렌더 횟수를 잰다.

**수용 기준:**
- [x] 결과에 `sample_ms`(중앙값·p95), `developed_ms`, `settledSceneRenders`가 있다.
- [x] `#perf`, `#perf:near`의 결과 형식은 바뀌지 않는다.

**검증:**
- [x] `node --test tests/perf.test.mjs`

**의존:** Task 17

**파일:** `src/perf.js`, `src/app.js`, 테스트

**규모:** S

---

# 마일스톤 2

## 단계 4: 켜와 선

### Task 19: 높이 이상치 정제

**설명:** 층당 30 m를 넘는 높이는 «층수 × 3 m»로 바꿔 표시하고 원값을 남긴다. 논현동 429-11(1층, 317.455 m)이 대표 사례다.

**수용 기준:**
- [ ] 바뀐 건물 목록과 원값이 process-log에 있고 사람이 확인했다. (목록 26동은 기록했다. 사람 확인이 남았다.)
- [x] 카드에는 원값과 «표시 높이를 고쳤다»는 안내가 나온다.

**검증:** `node --test tests/buildings.test.mjs tests/incheon-data.test.mjs`

**의존:** 없음 · **파일:** `scripts/process/buildings.mjs`, `src/geo/codec.js`, `src/data/decode.js`, 테스트 · **규모:** M

### Task 20: 정점 `surfaceCode` 인코딩

**설명:** `color`(Uint8×3) 자리에 건물 난수·옥상 여부, 사용승인연도, 층수를 넣는다.

**수용 기준:**
- [x] 인코딩 → 디코딩 왕복이 맞고 정점 버퍼 증가가 0 B다.
- [x] `boxArrays`, `mergeChunks`, `naive` 모드가 같은 속성을 받는다.

**검증:** `node --test tests/building-mesh.test.mjs tests/building-chunk.test.mjs`

**의존:** 없음 · **파일:** `src/layers/building-mesh.js`, `src/data/building-chunk.js`, `src/layers/buildings.js`, 테스트 · **규모:** M

### Task 21: 표면 셰이더와 앵커 테스트

**설명:** `src/layers/building-surface.js`가 `onBeforeCompile`로 Lambert에 표면 코드를 넣는다. `customDepthMaterial`, `gtao.normalMaterial`과 정점 변형을 맞춘다.

**수용 기준:**
- [x] three 0.187.0 셰이더에 앵커 문자열이 있는지 테스트한다. 없으면 원인 한 줄로 멈춘다.
- [x] 기능을 모두 끄면 단계 3의 화면과 같은 식이 된다.

**검증:** `node --test tests/building-surface.test.mjs`

**의존:** Task 20 · **파일:** `src/layers/building-surface.js`, `src/render/ao.js`, 테스트 · **규모:** L

### Task 22: 층 선과 윗선 접힘

**설명:** 벽에 층 선과 최상단 0.85 CSS px 하이라이트를 긋는다. 선 폭이 화면보다 좁아지면 연속으로 사라진다. `strata`로 등록한다.

**수용 기준:**
- [ ] 층수를 모르면 층 선이 없다. 먼 거리에서 선 농도가 0으로 간다.
- [ ] `?strata=off`로 끌 수 있다.

**검증:** `node --test tests/building-surface.test.mjs tests/techniques.test.mjs`

**의존:** Task 21 · **파일:** `src/layers/building-surface.js`, `src/techniques/registry.js`, `src/theme.js`, 테스트 · **규모:** M

### Task 23: 가까운 조각의 연필선

**설명:** 로딩 3단계 와이어 중 꺾인 각 20° 이상 모서리만 남겨 1.5 km 안 조각에 유지한다.

**수용 기준:**
- [ ] 평평한 벽을 나누는 선은 남지 않는다. 1.5 km 밖에서는 그리지 않는다.
- [ ] 연필선이 GTAO와 현상 표본에서 깨지지 않는다.

**검증:** `node --test tests/wire-stage.test.mjs tests/building-chunk.test.mjs`

**의존:** Task 20 · **파일:** `src/data/building-chunk.js`, `src/layers/wire-stage.js`, `src/layers/buildings.js`, 테스트 · **규모:** M

## 단계 5: 지어진 해와 붉은 실

### Task 24: 사용승인일자 정제와 코덱

**설명:** 원본 DBF의 `A13`을 읽어 연도로 정제하고 건물 조각 블록에 싣는다.

**수용 기준:**
- [ ] 연도가 있는 건물이 140,745동 이상이고, 잘못된 날짜는 «모름»이다. 사유별 건수가 process-log에 있다.
- [ ] 코덱 왕복이 맞고 HTML 증가가 0.4 MiB 이하다.

**검증:** `node --test tests/buildings.test.mjs tests/codec.test.mjs tests/worker-decode.test.mjs`

**의존:** 없음 · **파일:** `scripts/process/buildings.mjs`, `src/geo/codec.js`, `src/data/decode.js`, 테스트 · **규모:** M

### Task 25: 흰색의 온도

**설명:** 1960년 이전의 따뜻한 종이색에서 2020년대의 차가운 종이색까지 연도로 잇는다. `tone`으로 등록한다.

**수용 기준:**
- [ ] 모든 연도에서 OKLCH `C ≤ 0.025`다. 연도를 모르면 무채색이다.
- [ ] 볕 받는 지붕이 볕 받는 바닥보다 밝다는 관계가 모든 연도에서 지켜진다.

**검증:** `node --test tests/oklab.test.mjs tests/building-surface.test.mjs`

**의존:** Task 21, Task 24 · **파일:** `src/theme.js`, `src/layers/building-surface.js`, `src/techniques/registry.js`, 테스트 · **규모:** M

### Task 26: 같은 해 형제

**설명:** 건물 카드에 «1985년 사용승인 · 같은 해 6,403동»을 쓰고, 누르면 uniform 하나로 같은 해 건물을 띄운다.

**수용 기준:**
- [ ] 개수가 정제 데이터의 연도별 건수와 같다. 연도를 모르면 버튼이 없다.
- [ ] 버퍼를 다시 올리지 않는다.

**검증:** `node --test tests/building-mesh.test.mjs tests/building-surface.test.mjs`

**의존:** Task 24, Task 25 · **파일:** `src/layers/building-mesh.js`, `src/ui/card.js`, `src/app.js`, 테스트 · **규모:** M

### Task 27: 붉은 실

**설명:** 고른 건물에서 가장 가까운 소화전과 안전센터까지 붉은 실을 잇고 직선거리를 쓴다.

**수용 기준:**
- [ ] 최단 대상이 전수 비교와 같다. 카드에 «직선거리(도로 거리·출동 시간 아님)»가 있다.
- [ ] 실은 선택 덧칠 레이어에 있어 현상을 되돌리지 않는다.

**검증:** `node --test tests/red-thread.test.mjs`

**의존:** Task 17 · **파일:** `src/layers/red-thread.js`, `src/layers/building-mesh.js`, `src/theme.js`, `src/app.js`, 테스트 · **규모:** M

## 단계 6: 해 다이얼과 마무리

### Task 28: 하루·연도 해 다이얼

**설명:** `input type="range"` 기반 다이얼로 하루 시각과 연도를 바꾼다. 연도에는 히스토그램을 붙인다.

**수용 기준:**
- [ ] 키보드로 조작되고 값이 글로 읽힌다(`aria-valuetext`).
- [ ] 연도 조작 때 «XXXX년까지 지어져 지금도 서 있는 건물»과 «연도 모름 73,836동»이 함께 나온다.

**검증:** `node --test tests/sun-dial.test.mjs`

**의존:** Task 17, Task 24 · **파일:** `src/ui/sun-dial.js`, `src/app.js`, `src/index.html`, 테스트 · **규모:** L

### Task 29: 자라는 도시

**설명:** 패널에서 자동 재생 켜기/끄기와 수동 재생 버튼을 고른다. 셰이더가 옥상 정점의 높이만 바꾼다.

**수용 기준:**
- [ ] 기본은 수동이다. `prefers-reduced-motion`이면 애니메이션을 건너뛴다.
- [ ] 그림자와 깊이도 같은 높이를 쓴다.

**검증:** `node --test tests/sun-dial.test.mjs tests/building-surface.test.mjs`

**의존:** Task 21, Task 28 · **파일:** `src/ui/panel.js`, `src/ui/sun-dial.js`, `src/layers/building-surface.js`, 테스트 · **규모:** M

### Task 30: 하루 노출

**설명:** 현상의 해 표본을 08~16시 전체에서 뽑는다.

**수용 기준:**
- [ ] 해 표본이 시간대 전체에 고르게 퍼진다.
- [ ] «지형 미반영 · 일조권 판정에 쓸 수 없음» 고지가 켜져 있는 동안 보인다.

**검증:** `node --test tests/develop.test.mjs tests/sun-dial.test.mjs`

**의존:** Task 15, Task 28 · **파일:** `src/techniques/develop.js`, `src/render/develop.js`, `src/ui/sun-dial.js`, 테스트 · **규모:** M

### Task 31: 원경 부조와 엽서

**설명:** 8 km보다 멀면 건물 높이를 최대 3배로 키우고 «높이 ×3»을 적는다. 화면을 출처 문구와 함께 PNG로 저장한다.

**수용 기준:**
- [ ] 커진 상태에서도 클릭이 맞는 건물을 고른다(광선 y 보정).
- [ ] PNG에 출처와 기준일이 들어간다.

**검증:** `node --test tests/buildings-layer.test.mjs tests/postcard.test.mjs`

**의존:** Task 17 · **파일:** `src/layers/buildings.js`, `src/ui/postcard.js`, `src/app.js`, 테스트 · **규모:** M

### Task 32: 문서와 마무리

**설명:** README 플래그·화면·기법 표와 `docs/`를 맞추고, 성공 기준 대조표를 만들고, 결과를 `SPEC.md`에 합친 뒤 `SPEC-two-suns.md`를 지운다.

**수용 기준:**
- [ ] 성공 기준 1~7 대조표가 process-log에 있다. 못 채운 기준은 못 채웠다고 적는다.
- [ ] HTML 증가 0.4 MiB 이하, `ready` 증가 5% 이하(승인 뒤 측정).

**검증:** 공통 검증 명령

**의존:** 전부 · **파일:** `README.md`, `SPEC.md`, `docs/`, `tasks/` · **규모:** M
