# Spec Delta: 두 개의 해 (추상 흰 모형 완성도 돌파) — V5

Status: approved (2026-12-21) — 1번(장면 선택)과 3번(자라는 도시)을 패널에서 선택하도록 확정, 구현은 Claude Opus 5.5 (effort xhigh) 위임
원 스펙: [SPEC.md](SPEC.md) · 결정 배경: [docs/process-log.md](docs/process-log.md) «V4 마무리 및 결론: 흰 모형 유지, Arena로 V5 «두 개의 해» 방향 확정»

> 이 문서는 [SPEC.md](SPEC.md)에서 바뀌는 것만 적는다. 여기 없는 내용은 `SPEC.md`를 따른다. V5가 끝나면 결과를 `SPEC.md`에 합치고 이 파일을 지운다(V2·V3·V4와 같은 방식).

## Objective

V4 채색 실험에서 단순 압출 프리즘 214,581동에는 사실적 색칠보다 **추상적인 흰 모형**이 가장 설득력 있음을 확인했다. 그러나 현재 흰 모형은 아래 네 가지 구조적 한계로 인해 «깨끗한 GIS 뷰어»에 머물러 있다.

1. **해 방향과 노출 역전**: `sunPosition = [-3000, 6000, 2000]`(방위 236.3°, 고도 59.0°)이 아이소메트릭 기본 방위(225°)와 11.3°밖에 벌어지지 않아 그림자가 건물 뒤로 숨고, 흰 지붕(`#dfdfdd`)이 조명을 받지 않는 순백 바닥(`#fdfdfd`)보다 어둡다.
2. **회전 예산 미달과 정지 낭비**: 기본값 성능이 42.7 fps(첫 화면) / 37.2 fps(가까이)로 하한 50 fps에 미달하며, `ao.js`가 매 프레임 그림자 맵을 다시 그리고 멈춰 있어도 매 프레임 같은 장면을 반복 렌더한다.
3. **공공데이터 레이어의 충돌과 과표현**: 원천에 법정 반경이 없는 어린이보호구역 300 m 주황 원이 상시 켜져 클릭까지 가로채고, 첫 화면(54 km)에서는 건물이 1 px 미만이라 마커만 보인다.
4. **214,581동의 획일성**: 모든 건물이 같은 흰색이라 맞벽 건물이 뭉개지고 도시의 결(원도심 vs 신도시)이 드러나지 않는다.

V5 **«두 개의 해»**는 색을 칠하지 않고 **오늘의 해(太陽)**와 **지어진 해(年)** 두 축으로 이 한계를 돌파한다.
- **움직일 때는 가벼운 모형(50+ fps)**으로 회전하고, **손을 떼면 약 1초 안에 사진처럼 현상(Develop)**되어 부드러운 반그림자와 진짜 하늘빛 가림이 가라앉은 뒤 렌더를 멈춘다.
- 이미 받아 둔 원본 SHP의 미사용 컬럼 **사용승인일자(`A13`, 65.6% / 면적 86.7%)**로 흰 종이의 미세한 온도 차이와 «같은 해 형제» 탐색을 만든다.
- 공공데이터 정보는 끄지 않되, 묻기 전에는 조용하게, 건물을 누르면 **붉은 실**로 최단 소화전·119안전센터와 연결한다.

### 단일 시각 언어 (3대 불변식)

새 기능은 아래 세 규칙 중 하나로 설명되지 않으면 넣지 않는다.
1. **칠하지 않고 비춘다**: 명암·색온도 대비는 해·하늘·지면 반사에서만 나온다. 예외는 «지어진 해»의 종이 온도뿐이며 채도 상한을 **OKLCH `C ≤ 0.025`**로 테스트 고정한다.
2. **종이는 켜(Layer)로 말한다**: 층 하나가 종이 한 켜다. 선은 층 선, 벽 윗선 접힘, 가까운 조각의 연필선에만 긋는다. 근거 없는 창문·지붕 경사는 만들지 않는다.
3. **유채색은 한 번에 하나, 사람이 물었을 때만 나온다**: 쉬는 화면의 유채색은 소방서 빨간 핀 하나뿐이다.

## 가정 (검토 때 바로잡아 주세요)

1. **기본 빌드(`dist/incheon-map.html`)에 단계적으로 직접 반영**한다. 각 단계가 끝날 때마다 테스트·빌드·검증을 통과하고 공개 가능한 상태를 유지하며, 새 시각 기법은 `TECHNIQUES` 표에 등록해 URL 플래그와 패널로 켜고 끌 수 있다.
2. **원본 SHP 재정제 허용**: `maps/raw/manual/vworld-buildings/AL_D010_28_20261209.*`가 로컬에 있으므로 `scripts/process/buildings.mjs`에 `A13`(사용승인일자) 추출을 추가해 `maps/processed/incheon/buildings.json`을 다시 만든다. 새 외부 데이터 수집은 없다.
3. **이상치 높이 보정**: 남동구 논현동 429-11의 1층 69 m² 공장이 높이 317.455 m로 기록되어 있어 낮은 해에서 ~490 m 그림자를 드리운다. 카드에는 원값을 남기고 표시 높이는 «층당 30 m 초과 시 층수 × 3 m» 규칙으로 정제한다(적용 대상 목록은 `process-log.md`에 남기고 사람이 확인).
4. **단계별 시각 게이트(`★`)와 중단/축소 조건을 둔다**:
   - **단계 0(빛 바로잡기) `★`**: 상수 몇 개로 핵심 가정을 먼저 눈으로 검증한다. 기존 화면보다 낫지 않으면 멈추고 방향을 다시 본다.
   - **단계 3(현상) `★`**: 표본당 렌더가 12 ms를 넘으면 하늘 그림자를 1024²·격프레임 갱신으로 줄이고, 그래도 넘으면 해 반그림자만 누적하고 하늘 가림은 GTAO에 맡긴다.
   - **단계 5(지어진 해) `★`**: 흰색 온도(OKLCH C≤0.025)가 «때 탄 느낌»으로 보이면 기본 꺼짐으로 두고 시간 보기에서만 켠다.
5. **Pages 배포와 측정·스크린샷 Chrome 실행은 Ask first**로 유지한다(기존 Boundaries 계승).

## 현재 동작

- 조명(`src/theme.js`): `HemisphereLight('#ffffff', '#e6e8ec', 1.2)` + `DirectionalLight('#ffffff', 1.6)` 위치 `[-3000, 6000, 2000]`.
- 바닥(`src/layers/base.js`): `outside` `#f1f2f4` 사각형 + `ground` `#ffffff`(`MeshBasicMaterial`) + 도로 `#9aa0a8`/`#b3b7be`/`#c9ccd1`.
- 그림자(`src/render/sun-shadow.js`, `src/techniques/shadow.js`, `src/render/ao.js`): `sameFit`이 해 방향을 비교하지 않음, `normalBias_m`이 태양 고도와 무관한 1-texel 고정, `renderShadowMapOnlyInFirstPass`가 매 프레임 `shadowMap.needsUpdate = true`를 켬.
- 건물(`src/layers/building-mesh.js`, `src/layers/buildings.js`): `color`(Uint8×3)에 `WALL_BASE_SHADE`(196)~255를 R·G·B 3채널 중복 저장(8.67 MB), `MeshLambertMaterial({ color: '#f5f5f3', vertexColors: true, flatShading: true })`.
- 보기(`src/render/camera-views.js`, `src/app.js`): V4에서 남긴 아이소메트릭(직교 35.26° + `Q`/`E` 90° 회전) 모듈이 준비되어 있으나 `app.js`에서 `iso: null`로 비활성.
- 시설(`src/layers/schoolzones.js`, `src/layers/facility-data.js`): 531개 어린이보호구역에 300 m 주황 원(`fill` 0.16, `edge` 0.85)을 상시 그리고 `fill` 전체가 클릭을 가로챔.
- 성능(`README.md`, `src/perf.js`): M3 Pro 기본값 42.7 fps(첫 화면) / 37.2 fps(가까이). `runPerf`는 `controls.autoRotate`만 돌려 아이소메트릭 회전을 재지 못함.

## 바뀐 동작

### 1. 오늘의 해 — 빛·노출·그림자 보정 (단계 0)
- `src/geo/sun.js`: 날짜·시각으로 인천(37.485°N, 126.66°E)의 태양 고도·방위를 계산하는 순수 함수.
  - 기본 시각: **10월 20일 10:00**(고도 33°, 방위 138°). 225° 시점에서 해가 87° 옆에서 들어와 그림자가 건물 높이의 1.6배 길이로 골목을 가로지른다.
- 노출 위계(`src/theme.js`): 건물 반사율 `0.95` > 종이 바닥(`#ece8df` 계열) `0.80`으로 맞춰 **볕 받는 지붕이 볕 받는 바닥보다 밝게** 고정한다. 해 `#fff1dc`(온광) + 하늘 `#dfe8f2`(냉음영) + 종이 반사.
- 지면 정리(`src/layers/base.js`): `outside` 회색 사각형 제거(페이지 바탕과 연결), 도로는 바닥보다 4~8%만 어두운 음각 홈, 물은 바닥보다 조금 차고 어두운 단색.
- 그림자 수정(`src/render/sun-shadow.js`, `src/techniques/shadow.js`):
  - `sameFit` 비교에 해 방향을 포함하고, `sunPosition`을 인자로 받는다.
  - 저고도 사광(20°~33°) 아크네 방지를 위해 `normalBias_m`을 태양 고도에 연동해 `1 / max(0.45, sin(elev))`로 보정한다.
- Stage 5 점등 램프업(`src/app.js`): 로딩 끝에서 그림자·AO를 `650 ms` 동안 `0 → 1`로 부드럽게 켠다(`prefers-reduced-motion`이면 즉시).

### 2. 조용하고 정직한 정보 레이어 (단계 1)
- **어린이보호구역 (`src/layers/schoolzones.js`, `src/layers/facility-data.js`)**:
  - 쉴 때는 작은 모형 기호 표지만 두고, 클릭 판정을 기호 면으로 한정한다(300 m 빈 공간 오선택 제거).
  - 표지를 선택하거나 «어린이» 보기에서만 `MinEquation` 합집합 볕 웅덩이를 그린다(겹쳐도 탁해지지 않음).
  - 카드에 **«위치 기준 300 m 예시 원 · 실제 지정 경계 자료 없음»**을 항상 명시한다.
- **소화전·소방서·라벨**:
  - 소화전(9,414개): 1.2 km 이내 작은 흰 핀(«소방» 보기에서 파란 머리).
  - 소방서(53곳): 쉬는 화면의 유일한 유채색(작은 빨간 핀).
  - 라벨: 움직이면 흐려지고 멈춘 뒤 큰 길 10개 안팎만 표시(가까이 가거나 해당 보기에서 확장).
- **보기 전환 (`src/ui/panel.js`)**: 레이어 패널 상단에 **모형(기본) / 소방 / 어린이** 보기 전환을 둔다. 기존 레이어 체크박스는 그대로 유지한다.

### 3. 예산 되찾기 & 아이소메트릭 승격 (단계 2)
- **그림자 맵 조건부 갱신 (`src/render/ao.js`)**: 매 프레임 `needsUpdate = true`를 끄고, 피팅·광원·LOD·가시성 변화가 있을 때만 갱신한다.
- **모형 모드(Moving) 예산**: 움직이는 동안 `composer.setPixelRatio(1.5)` + GTAO 50%로 회전 **평균 50+ fps, p95 ≤ 33 ms**를 확보한다(두 버퍼 상시 보유로 재할당 끊김 방지).
- **아이소메트릭 기본 승격 (`src/app.js`, `src/techniques/registry.js`)**: `camera-views.js`(직교 35.26°, `Q`/`E` 90° 회전)와 `?view=iso|perspective`를 기본 빌드로 승격한다.
- **대표 장면 패널 선택 (`src/ui/panel.js`, `src/camera-fit.js`)**: 첫 화면(54 km)에서 건물이 안 보이는 문제를 해소하고 사용자가 원하는 구역을 바로 오갈 수 있도록, 레이어 패널(«보기» 아래)에 **장면 선택(구월동 · 제물포 · 남동공단 · 송도 · 인천 전체)**을 두고 `?scene=guwol|jemulpo|namdong|songdo|incheon` 플래그와 연동한다. 기본 진입은 구월동(연도 보유율 97%) 가까운 시점이며, `#perf` 측정 시에는 기존 인천 전체 시점을 유지한다.
- **아이소메트릭 성능 측정 (`src/perf.js`)**: 기존 `#perf`·`#perf:near`는 회귀 비교로 보존하고, iso 전용 측정(`views.turn` 450 ms 간격 24회)을 추가한다.

### 4. 현상(Develop): 멈추면 1초 안에 완성 (단계 3)
- `src/render/develop.js`, `src/techniques/develop.js`:
  - 입력(카메라·다이얼·창 크기) 발생 시 즉시 **모형 모드**로 전환.
  - 150 ms 정지 후 **현상 모드** 진입: MSAA·GTAO 없이 프레임마다 R2 준난수열로 ① 서브픽셀 카메라 오프셋(`setViewOffset`), ② 태양 원반 지터(반그림자), ③ 반구 하늘 방향 그림자광(최저 고도 15°, 진짜 하늘빛 가림) 표본 1장씩 누적.
  - 8장 도달 후 250 ms 교차 전환, 64장 도달 시 **완성 모드(Settled)**로 들어가 **장면 렌더 0회**로 정지한다.
  - 바닥 조도판: `ShadowMaterial`을 흰 `MeshLambertMaterial` + `MultiplyBlending`으로 교체해 해와 하늘의 조도를 함께 곱한다.
  - 마우스 오버·선택 표시: 표본 타깃의 깊이를 유지한 채 선택 메시와 마커만 덧그려 현상을 되돌리지 않는다.
  - `#perf:still`: 표본당 ms, 완성 시간, 완성 후 장면 렌더 횟수를 측정한다.
- `TECHNIQUES` 등록: `develop` (`?develop=off`로 끌 수 있음).

### 5. 켜와 선: 0바이트 정점 채널 재배치 (단계 4)
- `src/layers/building-mesh.js`, `src/layers/building-surface.js`:
  - 기존 `color`(8.67 MB, 3채널 중복)를 `surfaceCode`(Uint8×3, 정점 버퍼 증가 **0 B**)로 대체한다.
    - `R`: 상위 7비트 건물 난수(±1.5% 종이 명도 편차), 최하위 1비트 옥상 여부(`isTop` → 벽에서 0~1 높이 비율 `vHeightFraction`으로 보간).
    - `G`: `사용승인연도 - 1800` (모름 = 0).
    - `B`: 지상 층수 (모름 = 0, 상한 255).
  - 벽면에 `fract(vHeightFraction * vFloors)` 층 선과 벽 최상단 `0~0.85 CSS px` 윗선 접힘 하이라이트를 긋고, `w = max(fwidth(vHeightFraction) * dpr, 1e-5)` 연속 소멸 곡선으로 원거리 모아레를 차단한다.
  - 로딩 3단계 와이어(`c.wire`) 중 꺾인 각 ≥ 20° 모서리만 남겨 1.5 km 이내 가까운 조각에 연필선으로 유지한다.
  - `boxArrays`, `mergeChunks`, `customDepthMaterial`, `gtao.normalMaterial`과 정합을 맞추고, Three.js 0.187.0 셰이더 앵커 존재 테스트를 둔다.
  - `TECHNIQUES` 등록: `strata` (`?strata=off`).

### 6. 지어진 해 & 붉은 실 (단계 5)
- `scripts/process/buildings.mjs`, `src/geo/codec.js`, `src/data/decode.js`:
  - 원본 DBF에서 `A13`(사용승인일자)을 읽어 `buildings.json`과 건물 청크 블록(`year: encodeInts(...)`, HTML 약 +0.28 MiB)에 싣는다.
  - 높이 이상치 정제 규칙(층당 30 m 초과 → 층수 × 3 m, 원값 보존)을 적용한다.
- **흰색의 온도**: 1960년 이전 `OKLCH L 0.90, C 0.022, h 80` ~ 2020년대 `L 0.97, C 0.004, h 250`(`src/color/oklab.js` 활용). 연도 모름은 중간 무채색. `TECHNIQUES`에 `tone` 등록(`?tone=off`).
- **같은 해 형제**: 건물 카드에 «1985년 사용승인 · 같은 해 6,403동»을 표시하고, 누르면 `uFocusYear` uniform 하나로 도시 전체의 동갑 건물을 함께 띄운다.
- **붉은 실**: 건물을 누르면 메모리의 소화전·안전센터 좌표에서 최단 대상 2곳까지 붉은 실과 **직선거리**를 연결한다(도로 거리/출동 시간이 아님을 명시).

### 7. 해 다이얼 & 마무리 (단계 6)
- `src/ui/sun-dial.js`: 하루 시각 + 연도 히스토그램(스카이라인형 막대) 겸용 키보드 조작 가능(`input type="range"`) 다이얼.
  - 연도 조작 시 «XXXX년까지 지어져 지금도 서 있는 건물»과 «연도 모름 73,836동»을 함께 적는다.
- **자라는 도시 패널 선택 (`src/ui/panel.js`, `src/ui/sun-dial.js`)**: 패널에서 **«자라는 도시»** 자동 연출(첫 로딩 직후 8초 재생) 켜기/끄기와 수동 재생 버튼을 모두 선택할 수 있다. 기본값은 수동 재생(자동 재생 꺼짐)이며 `prefers-reduced-motion`에서는 애니메이션을 건너뛴다. 셰이더에서 옥상 정점(`isTop`)만 `position.y`를 조절한다.
  - **하루 노출**: 현상의 해 표본을 08~16시 전체에서 뽑는 장노출 모드(지형 미반영·일조권 판정 불가 고지).
- 8 km 이상 원경 부조(`buildingLayer.object3d.scale.y` 1→3, raycast y 보정, «높이 ×3» 표시) 및 엽서 PNG 저장(출처 문구 포함).

## Commands

```bash
node --test tests/
node scripts/process.mjs --region incheon buildings
node scripts/build.mjs --region incheon
node scripts/verify.mjs dist/incheon-map.html
node scripts/smoke-ui.mjs
```

## Project Structure (추가·변경)

```
src/geo/sun.js                  → 인천 태양 고도·방위 순수 계산
src/render/develop.js           → 현상(Develop) 누적 렌더러 및 상태 전이
src/techniques/develop.js       → R2 표본열, 상태 전이, 가중치 순수 함수
src/layers/building-surface.js  → surfaceCode 셰이더(온도, 층 선, 윗선, 연도 강조, 자라기)
src/ui/sun-dial.js              → 하루·연도 다이얼 및 하루 노출 전환
src/layers/red-thread.js        → 선택 건물 ↔ 최단 소화전·안전센터 붉은 실
```

## Testing Strategy (추가)

- **단위(순수 함수)**: `geo/sun.js`(절기별 인천 고도·방위), `techniques/develop.js`(R2 표본 분포, 상태 전이, 가중치 합), `techniques/shadow.js`(저고도 `normalBias` 보정, `sameFit` 해 방향 비교), `building-mesh.js`(`surfaceCode` 인코딩·디코딩 왕복, ≥20° 와이어 필터, 이상치 높이 정제), `oklab.js`(흰색 온도 채도 `C ≤ 0.025` 불변식), `red-thread.js`(최단 소화전·안전센터 직선거리).
- **셰이더·렌더(가짜 Three.js)**: `building-surface.js` 앵커 주입·uniform 갱신, `ao.js` 조건부 그림자 맵 갱신, `develop.js` 모드 전환·정지 후 렌더 0회, `schoolzones.js` 기호 한정 피킹 및 `MinEquation` 합집합.
- **데이터·빌드·규칙**: `A13` 정제·코덱 왕복, `verify.mjs` 통과, `tests/no-comments.test.mjs`, `tests/theme.test.mjs`(WCAG AA 대비, 색 리터럴 규칙).
- **시각·성능(승인 뒤 Chrome)**: 단계 0·3·5 ★ 게이트 전후 비교 캡처, `#perf`·`#perf:near`·iso 24회 회전·`#perf:still` 실측.

## Boundaries (바뀌는 것만)

- **Always**: 단계마다 실패 테스트 먼저(TDD), 코드 주석 금지, 색·재질 값은 `src/theme.js` 집중, 단계별 공개 가능 상태 유지, `docs/process-log.md` 기록.
- **Ask first**: Chrome 창을 띄우는 스모크·비교 스크린샷·`measure.mjs` 측정, `gh-pages` 공개 배포, OSM 공원 등 새 외부 데이터 수집.
- **Never**: 항공사진 채색·용도별 원색 채색 회귀, 근거 없는 창문·지붕 경사 절차 생성, `building` 정점 버퍼 바이트 증가, 일조권·법정 경계로 오독되는 표현.

## Success Criteria (V5)

1. **빛과 노출(단계 0)**: 기본 시각(10/20 10:00, 고도 33°, 방위 138°)에서 볕 받는 지붕이 볕 받는 바닥보다 밝고(단위 테스트 + 픽셀 표본), 기존 화면과 이름 없는 비교에서 단계 0이 선택된다(`★`).
2. **정직한 정보(단계 1)**: 어린이보호구역 300 m 빈 공간 클릭 오선택이 0건이고, 카드에 예시 원 고지가 표시되며, 모형/소방/어린이 보기 전환이 동작한다.
3. **회전 예산 회복(단계 2)**: 기준 기기(M3 Pro)에서 모형 모드 회전이 첫 화면·가까이·아이소 90° 회전 모두 **평균 50 fps 이상, p95 33 ms 이하**를 달성한다.
4. **현상 수렴 및 정지(단계 3)**: 60 Hz 기준 1.2초 이내 64장 현상 완료(표본당 ≤ 12 ms), 64장 대 512장 평균 차이 ≤ 2/255, 모드 전환 휘도 차 ≤ 2%, 완성 후 장면 렌더 0회(`★`).
5. **0바이트 표면과 켜(단계 4)**: `surfaceCode` 전환으로 건물 정점 버퍼 증가 **0 B**, 원거리 층 선·윗선 모아레 없음, 317.455 m 이상치 보정.
6. **지어진 해와 붉은 실(단계 5)**: `A13` 연도(140,745동+)가 코덱·카드·같은 해 형제에 반영되고, 흰색 온도 채도가 OKLCH `C ≤ 0.025` 이하이며, 건물 클릭 시 최단 소화전·안전센터 붉은 실과 직선거리가 표시된다(`★`).
7. **용량과 품질(단계 6)**: 전체 HTML 증가 ≤ 0.4 MiB, `ready` 증가 ≤ 5%, `node --test tests/` 및 `verify.mjs` 전부 통과, 코드 주석 0건.

## Out of Scope (Deferred)

- 바다를 판에서 파내는 해안선 다각형화: 해안선 21개 결합 난이도가 있어 V5 범위 밖(추후 검토)
- OSM 공원·녹지·철도 추가 수집 및 점묘 표현: 새 외부 수집 승인 필요, 추후 검토
- 지형 고도(DEM) 적용: 모든 층이 `y = 0` 전제
- «인천 활판(전역 압착 + 한 동 세우기)» 조작 모드: 현상 상태 기계와 충돌하여 보류

## 결정된 사항 (Open Questions 해소, 2026-12-21)

1. **시작 시점과 장면 선택**: 레이어 패널에서 **구월동 · 제물포 · 남동공단 · 송도 · 인천 전체**를 선택할 수 있게 만들고 `?scene=` 플래그와 연동한다(기본 진입 구월동, `#perf`는 기존 인천 전체 유지).
2. **구현 범위와 순서**: 단계 0~6 전체를 V5로 승인하되, 1차 마일스톤(계획 + 단계 0~3: 빛·정보·예산/아이소/장면패널·현상)을 먼저 완료·검증한 뒤 2차 마일스톤(단계 4~6: 켜·선·지어진 해·붉은 실·해 다이얼/자라는 도시 패널)을 이어서 구현한다.
3. **자라는 도시 연출**: 패널에서 자동 재생 여부와 수동 재생을 선택할 수 있게 만든다(기본은 수동 재생, `prefers-reduced-motion` 존중).
