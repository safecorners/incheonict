# 인천 내륙 3D 지도 — three.js 성능 탐험

건물 214,581동이 든 인천 내륙(강화·옹진·영종 제외) 3D 지도를 **HTML 파일 하나**로 만들고, 그 파일이 열리며 모눈종이 위 와이어에서 완성된 지도로 쌓여 가는 과정이 **실제 로딩 그 자체**가 되게 했다. 기법 11개를 패널에서 켜고 끄며 같은 측정 틀로 쟀다. V5에서 더한 기법(`develop`, `strata`, `tone`)은 아래 결과 표에 없다.

- 지도: **https://safecorners.github.io/incheonict/** (JSON 빌드 변형: [`variants/incheon-map-codec-json.html`](https://safecorners.github.io/incheonict/variants/incheon-map-codec-json.html), 98 MiB)
- 스펙: [SPEC.md](SPEC.md) · 계획: [tasks/plan.md](tasks/plan.md), [tasks/todo.md](tasks/todo.md) · 전 과정 기록: [docs/process-log.md](docs/process-log.md)
- 측정 결과 원본: [docs/perf/results.jsonl](docs/perf/results.jsonl) (한 줄에 측정 한 번), 단계 스크린샷: [docs/perf/screens/](docs/perf/screens/)

npm 의존성이 없다. three.js 0.187.0을 jsdelivr importmap으로 받고, 빌드·측정·배포 도구는 Node.js 26 표준 라이브러리만 쓴다.

## 쌓여 가는 화면

| 단계 | 화면 | 실제로 일어나는 일 |
|---|---|---|
| 0 | 모눈종이, 제목, 로딩 % | HTML/CSS만으로 그린다. three.js를 받기 전이다 |
| 1 | 구 경계·해안선 와이어 | 가장 작은 데이터 블록을 받고 파싱한다 |
| 2 | 도로 선 | 도로 블록을 받고 디코딩한다 |
| 3 | 건물 와이어가 가까운 조각부터 | 1 km 조각 블록을 받는 대로 워커에서 준비하고, 프레임마다 4 MiB씩 GPU에 올린다 |
| 4 | 건물 면, 시설·구역 | 면 인덱스와 색을 올리고 와이어를 거둔다 |
| 5 | 흰 모형 + 그림자·AO | 셰이더를 미리 컴파일하고 그림자·AO를 650 ms 동안 서서히 켠다. 모눈종이가 사라진다 |

Pages 주소 + Fast 4G에서 단계 0→5는 0.84 / 1.88 / 2.25 / 2.52 / 8.72 / 8.86 s이고, 마지막 데이터 블록은 8.64 s에 도착한다. 첫 와이어(단계 1)가 데이터를 다 받기 약 7초 전에 그려진다(`pages/load-pages-4g`, 3회 중앙값). 스크린샷: [`incheon-screens-pages-4g-*`](docs/perf/screens/).

## 화면

V3(2026-12-14)에서 지도가 화면의 주인공이 되도록 패널을 접었다. 스크린샷: [docs/perf/screens/v3/](docs/perf/screens/v3/).

- **처음 화면**: 왼쪽 위 큰 제목 «INCHEON»과 그 오른쪽 GitHub 아이콘, 오른쪽 위 원형 버튼 네 개, 아래 가운데 출처 한 줄뿐이다.
- **원형 버튼** (왼쪽부터 레이어, 기법, 해와 연도, 전체 화면): 앞의 세 버튼은 버튼 줄 아래에 패널을 연다. 한 번에 하나만 열리고, 다시 누르거나 ✕나 `Esc`로 닫는다. 닫으면 포커스가 버튼으로 돌아온다. 아이콘은 인라인 SVG로 직접 그렸다. 레이어 목록은 도로 → 건물 → 소화전·급수탑 → 소방서·안전센터 → 어린이보호구역 순이다([`src/layers/order.js`](src/layers/order.js)의 `LAYER_ORDER`).
- **전체 화면**: 브라우저 전체 화면에 들어가며 제목, 패널, 정보 카드를 숨겨 지도만 남긴다. 버튼 줄은 흐리게, 출처 줄은 그대로 남는다. 전체 화면을 지원하지 않거나 거부하는 브라우저(iPhone Safari)에서는 글자만 숨긴다([`src/ui/fullscreen.js`](src/ui/fullscreen.js)).
- **정보 카드**는 제목 아래에, **출처**는 누르면 위로 펼쳐진다. 폭 600 px 미만에서는 패널과 카드가 화면 폭에 맞춰 열리고, 패널을 열면 카드가 숨는다.
- **주제** (레이어 패널 맨 위): 모형(기본) / 소방 / 어린이. 쉬는 화면의 유채색은 소방서 빨간 핀뿐이다. 소화전은 1.2 km 안에서만 흰 핀으로 보이고, «소방»에서는 거리와 무관하게 머리가 파랗다. 어린이보호구역은 작은 표지만 두고, 표지를 고르거나 «어린이»로 바꾸면 300 m 원을 그린다. 원천에 구역 경계가 없어 카드에 «위치 기준 300 m 예시 원 · 실제 지정 경계 자료 없음»을 늘 적는다([`src/layers/layer-mode.js`](src/layers/layer-mode.js)).
- **라벨**: 움직이는 동안 사라지고 멈추면 돌아온다. 모형 주제에서는 큰 길 이름 10개까지만 놓고, 700 m 안으로 다가가거나 다른 주제에서는 늘린다([`src/layers/label-data.js`](src/layers/label-data.js)의 `labelPlan`).
- **보기와 장면** (레이어 패널 아래): 원근(기본)과 아이소메트릭(직교 35.26°)을 고른다. 아이소메트릭에서는 `Q`/`E`나 버튼으로 90°씩 돈다. 장면은 구월동(기본) · 제물포 · 남동공단 · 송도 · 인천 전체이고, 가까운 네 곳은 남서쪽에서 내려다본다([`src/camera-fit.js`](src/camera-fit.js)의 `SCENES`).
- **현상**: 움직일 때는 가벼운 모형으로 그리고, 멈춘 지 150 ms가 지나면 해와 하늘 방향을 조금씩 바꾼 64장을 쌓아 그림자 가장자리와 골목의 하늘빛을 완성한다. 완성되면 그리기를 멈추고, 카메라를 건드리면 그 프레임에 모형으로 돌아온다. 화면으로는 아직 확인하지 않았다(단계 3 게이트).
- **건물 카드**: 건물을 누르면 옥상에서 가장 가까운 소화전과 119안전센터까지 붉은 실을 잇고 직선거리를 적는다(도로 거리·출동 시간이 아니다, [`src/layers/red-thread.js`](src/layers/red-thread.js)). «1985년 사용승인 · 같은 해 6,403동»을 누르면 다른 해의 건물이 가라앉는다.
- **해와 연도** ([`src/ui/sun-dial.js`](src/ui/sun-dial.js)): «하루» 다이얼은 10월 20일 08~16시의 해를 옮기고, «지어진 해» 다이얼은 그해까지 지어져 지금도 서 있는 건물만 세운다. 헐린 건물은 자료에 없다. 연도를 모르는 73,836동은 낮은 판으로 남긴다.
  - **하루 노출**: 현상 64장을 08~16시에 고르게 펴 하루 동안 볕이 든 비율을 한 장에 쌓는다. 지형을 넣지 않아 일조권 판정에 쓸 수 없다.
  - **자라는 도시**: 1960년부터 2026년까지 8초 동안 자란다. 기본은 직접 재생이고, «열 때마다 재생»을 켜면 주소에 `?grow=auto`가 남는다. 움직임 줄이기 설정이면 건너뛴다.
  - **엽서로 저장**: 완성된 화면을 고지·출처·기준일과 함께 PNG로 내려받는다([`src/ui/postcard.js`](src/ui/postcard.js)). 기기 안에서 만들고 어디에도 보내지 않는다.
- **원경 부조**: 카메라가 8 km보다 멀면 건물 높이를 20 km에서 3배까지 키우고 출처 줄 위에 «건물 높이 ×3»이라고 적는다([`src/techniques/relief.js`](src/techniques/relief.js)).
- **소화전 크기**: 멀리서도 보이는 «소방» 주제에서는 화면 반지름을 카메라 거리 1,500 m 이하 2.5 px에서 인천 전체 거리 1 px까지 로그 거리로 줄인다([`src/layers/facility-data.js`](src/layers/facility-data.js)의 `hydrantMarkerPx`).
- `#perf`로 열면 두 패널을 펼친 채, 인천 전체 장면에서 잰다. 그래서 V2 측정 결과와 시점이 같다. V3와 V5는 성능을 다시 재지 않았다. 아래 결과 표는 V2의 것이다.

## How

기법은 [`src/techniques/registry.js`](src/techniques/registry.js)의 등록 표 하나로 선언한다. 패널, URL 플래그, 측정 기록이 모두 이 표를 읽는다.

| 기법 | 파일 | 무엇을, 왜 |
|---|---|---|
| `naive` 건물마다 메시 | [`src/layers/buildings.js`](src/layers/buildings.js), [`src/techniques/naive.js`](src/techniques/naive.js) | 건물 214,581개에 `Mesh` 하나씩. 비교의 바닥이다. 최적화(`matrixAutoUpdate` 끄기 등)를 일부러 넣지 않았다. 60초 컷오프가 있다. 공개 패널에서는 뺐다(방문자 기기가 멈출 수 있다). `?naive`로만 연다 |
| `merge` 전체 병합 | [`src/layers/buildings.js`](src/layers/buildings.js), [`src/data/building-chunk.js`](src/data/building-chunk.js) | 397조각을 이어 붙여 메시 하나(V1 방식). 그리기 호출이 가장 적지만 늘 전부 그린다 |
| `chunk` 조각 병합 + 컬링 | [`scripts/lib/building-chunks.mjs`](scripts/lib/building-chunks.mjs), [`src/data/building-chunk.js`](src/data/building-chunk.js) | 빌드가 건물을 1 km 격자 397조각으로 나눠 첫 화면 초점에서 가까운 조각부터 HTML에 놓는다. 조각마다 빌드 때 계산한 상자로 three의 시야 컬링을 쓴다. 가까이 볼 때 그리는 삼각형이 524만에서 166만으로 준다 |
| `lod` 먼 조각 단순화 | [`src/techniques/lod.js`](src/techniques/lod.js) | 카메라에서 조각 상자까지 거리가 기준(기본 3 km)보다 먼 조각을 건물 bbox 상자(`box`, 기본) 또는 지붕면(`roof`)으로 바꾼다. `roof`는 흰 지붕이 흰 땅에 묻혀 첫 화면이 달라져서 `box`를 기본으로 했다 |
| `worker` 워커에서 조각 준비 | [`src/workers/prepare-worker.js`](src/workers/prepare-worker.js), [`src/techniques/worker.js`](src/techniques/worker.js) | `file://`에서도 뜨도록 HTML 안의 classic Blob 워커로 띄운다(Blob module 워커는 `file://`에서 실패했다). 조각 JSON을 문자열 그대로 보내고, 디코딩·압출·삼각분할한 타입 배열을 transfer로 돌려받는다. 실패한 조각만 메인 스레드에서 준비한다 |
| `stream` 단계 업로드 | [`src/loader/feed.js`](src/loader/feed.js), [`src/loader/upload-queue.js`](src/loader/upload-queue.js), [`src/layers/wire-stage.js`](src/layers/wire-stage.js) | 블록이 도착하는 대로(문서 파싱이 끝나기 전에) 처리한다. 건물은 와이어(지붕 테두리 + 세로 모서리)를 먼저, 면을 나중에 올린다. 한 프레임에 올리는 바이트를 4 MiB로 묶어 로딩 중에도 회전이 멈추지 않는다 |
| `codec` 압축 코덱 | [`src/geo/codec.js`](src/geo/codec.js), [`src/data/decode.js`](src/data/decode.js), [`src/techniques/codec.js`](src/techniques/codec.js) | 로컬 0.1 m 양자화 + 차분 varint + 사전(V1). 시설은 범용 점 코덱. 끈 결과는 빌드 변형(`--variant codec-json`)이라 별도 HTML로 Pages에 함께 올렸다 |
| `shadow` 그림자 | [`src/render/sun-shadow.js`](src/render/sun-shadow.js), [`src/techniques/shadow.js`](src/techniques/shadow.js) | 방향광 하나, 4096² 그림자 지도. 해 방향은 인천의 10월 20일 10:00 태양 위치([`src/geo/sun.js`](src/geo/sun.js), 고도 32.3°, 방위 138.7°)다. 그림자 카메라를 보이는 땅에 맞추고 격자에 붙여 회전해도 떨리지 않게 했다. 그림자 지도는 맞춤·LOD·보이는 레이어가 바뀔 때만 다시 그린다. 바닥 그림자는 조도를 곱하는 판이라 그늘의 밝기가 하늘빛 비율에서 나온다([`src/techniques/exposure.js`](src/techniques/exposure.js)) |
| `ao` AO 해상도 | [`src/render/ao.js`](src/render/ao.js), [`src/techniques/ao.js`](src/techniques/ao.js) | three 0.187.0 addons의 `GTAOPass`. 건물에 법선 속성이 없어 법선 패스도 `flatShading`으로 그린다. 슬라이더(25~100 %)는 GTAO 버퍼만 줄인다. 움직이는 동안은 미리 만들어 둔 픽셀 비율 1.5, GTAO 50 % 합성기로 바꿔 그린다 |
| `develop` 현상 | [`src/render/develop.js`](src/render/develop.js), [`src/techniques/develop.js`](src/techniques/develop.js) | 멈춘 화면에서 프레임마다 표본 한 장을 HalfFloat 타깃에 쌓는다(픽셀 위치, 반지름 0.5° 해, 고도 15° 위의 하늘). 한 프레임이 멈추지 않도록 64장을 나눠 그리고, 8장부터 보여 준다. 그림자가 켜져 있어야 동작한다. 아직 재지 않았다 |
| `strata` 켜와 선 | [`src/layers/building-surface.js`](src/layers/building-surface.js), [`src/layers/surface-glsl.js`](src/layers/surface-glsl.js) | 벽에 층 선과 꼭대기 0.85 px의 밝은 윗선을 긋고 건물마다 종이 명도를 ±1.5 % 흩는다. 정점 색 자리(Uint8×3)를 `surfaceCode`로 바꿔 써서 정점 버퍼는 그대로다. 선이 화면 픽셀보다 촘촘해지면 농도가 0으로 간다. 1.5 km 안의 조각에는 로딩 와이어 가운데 20° 이상 꺾인 모서리만 연필선으로 남긴다([`src/layers/wire-stage.js`](src/layers/wire-stage.js)) |
| `tone` 흰색의 온도 | [`src/layers/building-surface.js`](src/layers/building-surface.js), [`src/color/oklab.js`](src/color/oklab.js) | 사용승인연도로 종이색을 잇는다. 1960년까지는 따뜻한 종이(OKLCH L 0.90, C 0.022, h 80), 2020년대는 차가운 종이(L 0.97, C 0.004, h 250)다. 연도를 모르면 무채색이다. 채도는 0.025를 넘지 않는다 |
| `dpr` 픽셀 비율 | [`src/techniques/dpr.js`](src/techniques/dpr.js) | 1 / 1.5 / 2. 실제 비율은 `min(고른 값, 화면 devicePixelRatio)`다 |
| `glass` 글래스 패널 | [`src/index.html`](src/index.html), [`src/theme.js`](src/theme.js) | 모든 패널에 `backdrop-filter: blur(18px) saturate(1.6)`. 미지원이면 불투명 바탕. 글자 대비는 지도에서 가장 어두운 면 색 위에서 WCAG AA 4.5:1을 테스트로 지킨다 |

그 밖의 구조:

- **단계 로딩**: [`src/loader/bootstrap.js`](src/loader/bootstrap.js)가 단계 0을 HTML/CSS로 그리고, 블록 도착을 앱에 알린다. 로딩 %는 받은 바이트와 처리한 바이트로 계산한다. 단계마다 `performance.mark('stage-N')`을 남긴다.
- **측정 틀**: [`src/perf.js`](src/perf.js)(`#perf`, `#perf:near`)가 첫 바퀴 2초 + 10초 자동 회전을, `#perf:iso`가 아이소메트릭 90° 회전 24회를, `#perf:still`이 멈춘 화면의 현상을 재고, [`scripts/measure.mjs`](scripts/measure.mjs)가 Chrome을 임시 프로필로 띄워 CDP로 조건(vsync, 네트워크 스로틀)을 걸고 결과에 기기·브라우저·빌드 커밋을 붙인다.
- **테마**: 색·재질·빛·후처리·글래스 값은 [`src/theme.js`](src/theme.js) 한 곳에 있다(A안: 화이트톤 + 그림자·AO). 다른 파일에 색 리터럴이 있으면 테스트가 실패한다.

## 결과 표

모든 수치는 `node scripts/perf-table.mjs`가 [docs/perf/results.jsonl](docs/perf/results.jsonl)의 중앙값 줄에서 만든 출력 그대로다. 손으로 옮겨 적지 않았다. `node scripts/perf-table.mjs --check README.md`(와 `node --test tests/`)가 이 절이 결과 파일과 같은지 확인한다. 프레임 시간은 10초 자동 회전의 프레임 간격이다. vsync를 끄면(`--disable-gpu-vsync --disable-frame-rate-limit`) 기법 차이가 120 Hz 상한에 가리지 않는다.

열 이름의 ◇는 기계와 무관한 지표(`renderer.info`, 앱이 만든 GPU 버퍼 크기), ◆는 기계마다 다른 지표(시간, 힙)다. 측정 줄은 `docs/perf/<측정 목록>.json`의 실행 이름이다.

- 측정 기기: Apple M3 Pro · Chrome/158.0.8127.109 · ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)
- 창: 1440×813, dpr 2 · 네트워크 조건: Fast 4G = 받기 1,012,500 B/s, 지연 165 ms
- 잰 빌드(소스 커밋): `6c29bf3`, `f99a0d3`, `e891df4`, `bac1485` · 모든 값은 3회 중앙값 줄이다

#### 1. 출발점과 최종 기본값 (첫 화면, 전체 레이어, dpr 2)

naive는 띄우는 동안 측정 기기 전체가 멈춰 시간을 재지 못했다. 그리기 호출은 측정 줄이 아니라 건물 214,581개 + 나머지 13번으로 센 값이다(process-log «naive 측정 포기»). 비교의 출발점은 merge다.

| 설정 | ◇ 그리기 호출 | ◇ 삼각형 | ◇ GPU 버퍼 MiB | ◆ vsync 끔 평균 / p95 ms | ◆ vsync 켬 fps / p95 ms | 측정 줄 |
|---|---|---|---|---|---|---|
| `naive` 건물마다 메시 | 214,594 (센 값) | – | – | 측정 불가(기기 멈춤) | 측정 불가 | – |
| `merge` 전체 병합 (그림자·AO·글래스 끔) | 14 | 524만 | 90.0 | 4.88 / 8.1 | – | `phase3/frame-merge-fit` |
| `chunk` 1 km + `lod` 3 km box (그림자·AO·글래스 끔) | 410 | 349만 | 104.4 | 4.64 / 7.0 | – | `phase3/frame-fit` |
| 최종 기본값 (+ `shadow`·`ao` 100 %·`glass`) | 1,219 | 842만 | 104.4 | 19.41 / 37.5 | 42.7 / 25.1 | `phase4/frame-fit`, `phase4/floor-fit` |

#### 2. 건물 형상: merge · chunk · lod (M3, vsync 끔, 그림자·AO·글래스 끔)

가까이는 카메라를 목표점에서 2 km로 당긴 시점이다.

| 설정 | ◇ 그리기 호출 첫 화면 / 가까이 | ◇ 삼각형 첫 화면 / 가까이 | ◇ GPU 버퍼 MiB | ◆ 첫 화면 평균 / p95 ms | ◆ 가까이 평균 / p95 ms | 측정 줄 |
|---|---|---|---|---|---|---|
| `merge` (컬링 없음) | 14 / 14 | 524만 / 524만 | 90.0 | 4.88 / 8.1 | 4.41 / 7.2 | `phase3/frame-merge-fit`, `phase3/frame-merge-near` |
| `chunk` 1 km · `lod` 3 km box (기본) | 410 / 35 | 349만 / 166만 | 104.4 | 4.64 / 7.0 | 3.32 / 5.8 | `phase3/frame-fit`, `phase3/frame-near` |
| `chunk` 500 m | 1,368 / 61 | 349만 / 154만 | 104.4 | 6.33 / 9.3 | 3.38 / 5.8 | `phase3/frame-chunk-500-fit`, `phase3/frame-chunk-500-near` |
| `chunk` 2 km | 129 / 26 | 349만 / 203만 | 115.0 | 4.30 / 6.2 | 3.42 / 5.8 | `phase3/frame-chunk-2000-fit`, `phase3/frame-chunk-2000-near` |
| `lod` 끔 | 410 / 35 | 524만 / 176만 | 67.6 | 5.08 / 7.9 | 3.38 / 5.8 | `phase3/frame-lod-off-fit`, `phase3/frame-lod-off-near` |
| `lod` roof (지붕면만) | 410 / 35 | 235만 / 157만 | 73.4 | 4.54 / 7.1 | 3.35 / 5.6 | `phase3/frame-roof-fit`, `phase3/frame-roof-near` |

#### 3. 로딩: worker · stream · codec (M3, vsync 켬)

file은 받는 시간이 없는 `file://`, Fast 4G는 측정 스크립트가 띄운 gzip 로컬 서버에 DevTools Fast 4G 조건을 건 것이다. 마지막 줄만 실제 Pages 주소다. stream을 끄면 단계 3(와이어)이 없다.

| 설정 | ◆ stage-1 s | ◆ stage-3 s | ◆ 마지막 블록 s | ◆ ready s | ◆ 긴 작업 수 / 합 / 최대 ms | ◆ 조각 준비 CPU ms | ◆ 메인 파싱+디코딩 ms | ◆ 힙(ready) MiB | 측정 줄 |
|---|---|---|---|---|---|---|---|---|---|
| file · 기본 | 0.91 | 1.04 | 0.17 | 1.65 | 4 / 334 / 96 | 380 | 29 | 169.5 | `phase3/load-file` |
| file · `worker` 끔 | 0.87 | 1.34 | 0.14 | 1.66 | 5 / 626 / 373 | 322 | 25 | 171.4 | `phase3/load-file-worker-off` |
| file · `stream` 끔 | 0.90 | – | 0.15 | 1.65 | 3 / 255 / 107 | 345 | 25 | 143.8 | `phase3/load-file-stream-off` |
| file · `codec` 끔 (JSON 변형) | 0.79 | 1.03 | 0.44 | 1.85 | 4 / 337 / 119 | 389 | 28 | 161.7 | `phase3/load-file-codec-json` |
| file · `chunk` 500 m | 0.71 | 0.87 | 0.15 | 1.53 | 3 / 225 / 93 | 367 | 26 | 179.8 | `phase3/load-file-chunk-500` |
| file · `chunk` 2 km | 0.74 | 0.89 | 0.14 | 1.47 | 3 / 219 / 85 | 358 | 24 | 177.5 | `phase3/load-file-chunk-2000` |
| Fast 4G · 기본 | 1.50 | 1.90 | 7.93 | 8.20 | 4 / 259 / 84 | 558 | 24 | 161.7 | `phase3/load-4g` |
| Fast 4G · `worker` 끔 | 1.56 | 1.88 | 7.93 | 8.19 | 4 / 254 / 82 | 501 | 24 | 153.4 | `phase3/load-4g-worker-off` |
| Fast 4G · `stream` 끔 | 1.60 | – | 7.93 | 8.17 | 4 / 298 / 105 | 490 | 24 | 140.8 | `phase3/load-4g-stream-off` |
| Fast 4G · `codec` 끔 (JSON 변형) | 1.25 | 3.17 | 19.24 | 19.51 | 3 / 288 / 112 | 671 | 36 | 160.7 | `phase3/load-4g-codec-json` |
| Pages 주소 + Fast 4G · 최종 기본값 | 1.88 | 2.52 | 8.64 | 9.02 | 4 / 313 / 105 | 515 | 29 | 150.1 | `pages/load-pages-4g` |

#### 4. 완성 장면: shadow · ao · glass · dpr (M4, vsync 끔, 첫 화면)

| 설정 | ◇ 그리기 호출 | ◇ 삼각형 | ◆ 평균 ms | ◆ p95 ms | ◆ 최대 ms | ◆ 50 ms 넘는 프레임 | 측정 줄 |
|---|---|---|---|---|---|---|---|
| 기본 (`shadow`·`ao`·`glass` 켬, `dpr` 2) | 1,219 | 842만 | 19.41 | 37.5 | 55.1 | 3 | `phase4/frame-fit` |
| `shadow` 끔 | 820 | 627만 | 18.02 | 35.7 | 55.9 | 1 | `phase4/frame-shadow-off-fit` |
| `ao` 끔 | 808 | 563만 | 4.99 | 7.8 | 10.4 | 0 | `phase4/frame-ao-off-fit` |
| `shadow`·`ao` 끔 | 410 | 349만 | 3.30 | 4.9 | 6.9 | 0 | `phase4/frame-finish-off-fit` |
| `glass` 끔 | 1,219 | 842만 | 19.07 | 20.5 | 35.6 | 0 | `phase4/frame-glass-off-fit` |
| `dpr` 1 | 1,219 | 842만 | 7.14 | 12.9 | 14.8 | 0 | `phase4/frame-dpr-1-fit` |
| `dpr` 1.5 | 1,219 | 842만 | 12.22 | 29.8 | 31.7 | 0 | `phase4/frame-dpr-1.5-fit` |

#### 5. AO 해상도 (M4a, vsync 끔)

GTAO 버퍼만 화면 픽셀의 비율로 줄인다. 장면과 합성 버퍼는 화면 픽셀 그대로다.

| 설정 | ◆ 첫 화면 평균 / p95 ms | ◆ 가까이 평균 / p95 ms | 측정 줄 |
|---|---|---|---|
| `ao` 100 % | 20.35 / 36.1 | 26.43 / 30.6 | `ao/frame-ao-100-fit`, `ao/frame-ao-100-near` |
| `ao` 75 % | 17.98 / 35.4 | 21.29 / 23.4 | `ao/frame-ao-75-fit`, `ao/frame-ao-75-near` |
| `ao` 50 % | 16.92 / 33.9 | 18.35 / 35.6 | `ao/frame-ao-50-fit`, `ao/frame-ao-50-near` |
| `ao` 25 % | 16.27 / 33.2 | 16.58 / 17.9 | `ao/frame-ao-25-fit`, `ao/frame-ao-25-near` |
| `ao` 끔 | 5.00 / 8.0 | 4.27 / 5.5 | `ao/frame-ao-off-fit`, `ao/frame-ao-off-near` |

#### 6. 완성 후 회전 하한 (vsync 켬, 주 화면 120 Hz, 평균 50 fps 이상 · p95 33 ms 이하)

그림자·글래스 켬, dpr 2. Pages 줄은 Fast 4G 로딩이 끝난 뒤 첫 화면에서 잰 회전이다.

| 설정 | ◆ 첫 화면 fps | ◆ p95 ms | ◆ 판정 | ◆ 가까이 fps | ◆ p95 ms | ◆ 판정 | 측정 줄 |
|---|---|---|---|---|---|---|---|
| 기본 `ao` 100 % (M4) | 42.7 | 25.1 | ✗ | 37.2 | 33.4 | ✗ | `phase4/floor-fit`, `phase4/floor-near` |
| `ao` 75 % | 45.5 | 25.2 | ✗ | 43.3 | 25.1 | ✗ | `ao/floor-ao-75-fit`, `ao/floor-ao-75-near` |
| `ao` 50 % | 47.7 | 25.1 | ✗ | 46.6 | 25.1 | ✗ | `ao/floor-ao-50-fit`, `ao/floor-ao-50-near` |
| `ao` 25 % | 49.5 | 25.1 | ✗ | 50.6 | 25.2 | ✓ | `ao/floor-ao-25-fit`, `ao/floor-ao-25-near` |
| Pages 주소 · 기본 `ao` 100 % | 42.6 | 25.1 | ✗ | – | – | – | `pages/load-pages-4g` |

#### 빌드 크기 (기계와 무관)

`node scripts/build.mjs`와 `node scripts/verify.mjs`의 출력이다(2026-12-14 최종 재생성, process-log «Task 21»).

| 결과물 | 원본 | gzip | 건물 블록 | 소화전 블록 |
|---|---|---|---|---|
| `incheon-map.html` (코덱) | 14.22 MiB | 6.83 MiB | 11.46 MiB (397조각) | 1.07 MiB |
| `variants/incheon-map-codec-json.html` (JSON 그대로) | 97.77 MiB | 17.76 MiB | – | – |

### 읽는 법

- **출발점 → 최종**: `naive`는 이 기기에서 «기기 전체가 멈춘다»가 답이었다. 측정 가능한 출발점 `merge`(그리기 호출 14번) 대비 `chunk` + `lod`는 첫 화면 프레임이 비슷하고(4.88 → 4.64 ms), 가까이에서 1.1 ms 빠르다(4.41 → 3.32 ms). 완성 장면은 그림자·AO가 더해져 19.41 ms다.
- **비용의 대부분은 AO 합성 체인이다**: AO만 끄면 19.41 → 4.99 ms. AO 버퍼를 25 %로 줄여도 첫 화면 16.27 ms라, 남는 비용은 GTAO 계산이 아니라 AO를 켤 때만 쓰는 화면 크기 HalfFloat MSAA 합성 버퍼로 보인다(dpr 1이 7.14 ms인 것과 비교, process-log «측정 M4a»).
- **회전 하한은 넘지 못했다**: 기본값(AO 100 %)은 첫 화면 42.7 fps, 가까이 37.2 fps다. 하한을 넘는 AO 해상도가 없어, 기본 AO 100 %를 유지하고 미달을 기록했다(사용자 결정). 방문자는 패널에서 AO를 낮추거나 끌 수 있다.
- **워커**: `file://`에서 메인 스레드의 가장 긴 작업이 373 → 96 ms로 준다. Fast 4G에서는 블록이 천천히 와서 준비가 나뉘므로 차이가 없다. Pages에서도 397조각 모두 워커에서 준비했다(`preparedIn`).
- **코덱**: JSON 변형은 Fast 4G ready가 8.20 → 19.51 s로 늘어난다. 전송량(gzip 6.83 → 17.76 MiB) 때문이다.
- **글래스**: 평균은 0.3 ms지만 p95가 37.5 → 20.5 ms로 줄고 50 ms 넘는 프레임이 없어진다. 원인은 확인하지 않았다.

## Learned

- **22만 draw call에서 먼저 무너지는 것은 브라우저 탭이 아니라 기기였다.** 측정이 아니라 사고로 얻은 답이라, 그 뒤로 무거운 모드는 측정 스크립트로만 열고 공개 패널에서 뺐다.
- **병합은 이미 충분히 빨랐다.** `merge`의 vsync 끔 프레임은 4.88 ms로 120 Hz 상한(8.3 ms) 안이다. 조각·컬링·LOD의 이득은 1 ms 안팎이고, 그 차이는 vsync를 풀어야 보인다. 정작 상한을 깬 것은 기하가 아니라 화면 크기 후처리였다.
- **비용이 무엇을 따르는지는 한 번 더 잘라 봐야 안다.** «AO 비용은 픽셀 수를 따른다»(dpr 실험)는 맞았지만, 그 픽셀은 GTAO 버퍼가 아니라 합성 체인 전체였다. AO 해상도 슬라이더를 만들고 나서야 드러났다.
- **스트리밍 HTML의 효과는 네트워크 조건에서만 보인다.** `file://`에서는 마지막 블록이 0.17 s에 도착해 단계 화면이 거의 보이지 않는다. Fast 4G에서는 와이어가 마지막 블록보다 6초 앞선다.
- **워커의 이득도 조건을 탄다.** 블록이 한꺼번에 오는 `file://`에서만 긴 작업이 크게 줄었다. 느린 네트워크는 일을 저절로 잘게 나눈다.
- **조각은 공짜가 아니다.** 1 km 조각 397개는 한 블록보다 gzip 전송량이 10.5 % 크다. 조각마다 사전이 다시 들어가고 gzip 창(32 KiB)이 조각 사이 반복을 잡지 못한다.
- **`file://` 하나짜리 HTML이라는 제약이 설계를 정했다.** classic Blob 워커, 문서 앞쪽에 가벼운 블록, 블록 도착 신호, 바이트로 센 로딩 %가 모두 이 제약에서 나왔다.
- **숨겨진 브라우저 패널의 수치는 쓸 수 없다.** rAF가 1 Hz로 묶인다. 측정은 화면에 띄운 실제 Chrome 창에서만 했다.

## 플래그

URL 쿼리(새로고침 기법은 패널이 이 플래그를 바꿔 다시 연다)와 해시다.

| 플래그 | 뜻 |
|---|---|
| `?naive`, `?merge` | 건물 형상 (기본 `chunk`). `naive`는 기기가 멈출 수 있다 |
| `?worker=off` | 조각을 메인 스레드에서 준비 |
| `?stream=off` | 와이어 없이 모든 조각을 받은 뒤 면을 한꺼번에 |
| `?lod=<500~8000>`, `?lod=off` | 단순화 거리(m) |
| `?roof` | 단순화 형상을 지붕면으로 (기본 `box`) |
| `?shadow=off` | 그림자 끔 |
| `?ao=<25~100>`, `?ao=off` | AO 해상도(%) |
| `?develop=off` | 멈춘 화면의 현상 끔 |
| `?tone=off` | 지어진 해에 따른 종이색 끔(모두 같은 흰색) |
| `?strata=off` | 층 선·윗선·연필선과 종이 명도 차이 끔 |
| `?dpr=1`, `?dpr=1.5` | 픽셀 비율 (기본 2) |
| `?glass=off` | 글래스 끔(불투명 카드) |
| `?view=iso` | 아이소메트릭으로 연다 (기본 `perspective`) |
| `?scene=<guwol\|jemulpo\|namdong\|songdo\|incheon>` | 처음 장면 (기본 `guwol`, `#perf`로 잴 때는 `incheon`) |
| `?grow=auto` | 첫 화면이 준비되면 자라는 도시를 재생한다 (기본 `manual`, `#perf`에서는 재생하지 않는다) |
| `#perf` | 첫 화면에서 첫 바퀴 2초 + 10초 자동 회전을 재고 측정 카드에 결과를 띄운다 |
| `#perf:near` | 카메라를 목표점에서 2 km로 당긴 뒤 같은 측정 |
| `#perf:iso` | 아이소메트릭으로 바꿔 450 ms마다 90°씩, 한 바퀴로 데운 뒤 24회 도는 동안을 잰다 |
| `#perf:still` | 멈춘 화면을 한 번 데운 뒤 5회 다시 현상시켜 표본당 ms, 완성까지 걸린 시간, 완성 뒤 렌더 횟수를 잰다 |

플래그는 `?worker=off&ao=50#perf`처럼 섞어 쓴다. `codec`은 플래그가 아니라 빌드 변형이다.

## 채색 실험 기록 (V4 — 기각, 흰 모형 유지)

흰 모형을 국토지리정보원 정사영상(2025 촬영, 25 cm, 도엽 37611005·37611015)에서 뽑은 지붕 색과 2 m 바닥 분류 색으로 칠해 보는 실험을 진행했다. 원근(비스듬히·위에서)과 아이소메트릭(직교 35.26°) 세 시점에서 흰 모형·사진 색·팔레트 8색을 비교한 결과, 단순 평지붕 압출 기하에는 **추상적인 흰 모형이 가장 설득력 있다**고 결론 내려 채색을 기각했다. 실험용 `roof-color` 변형과 정사영상 정제 코드는 제거했고 비교 스크린샷과 아이소메트릭·OKLab 공용 모듈만 남겼다. 과정과 결정은 [docs/process-log.md](docs/process-log.md)와 [SPEC.md](SPEC.md) 부록 A·C에 있다.

| | 흰 모형 (유지) | 1안 사진 색 (기각) | 2안 팔레트 (기각) |
|---|---|---|---|
| 아이소메트릭 | ![](docs/perf/screens/v4/roof-iso-white.png) | ![](docs/perf/screens/v4/roof-iso-photo.png) | ![](docs/perf/screens/v4/roof-iso-palette.png) |
| 비스듬히 | ![](docs/perf/screens/v4/roof-oblique-white.png) | ![](docs/perf/screens/v4/roof-oblique-photo.png) | ![](docs/perf/screens/v4/roof-oblique-palette.png) |
| 위에서 | ![](docs/perf/screens/v4/roof-top-white.png) | ![](docs/perf/screens/v4/roof-top-photo.png) | ![](docs/perf/screens/v4/roof-top-palette.png) |

## 다시 만들기

Node.js 26 이상이 필요하다. npm 설치는 없다.

1. **원본 SHP 받기 (사람)**: 건물 원본 `AL_D010_28_20261209`(약 620 MB)는 저장소에 없다. 브이월드에 로그인해 GIS건물통합정보(인천)를 받아 `maps/raw/manual/vworld-buildings/`에 둔다. 방법은 [maps/raw/manual/README.md](maps/raw/manual/README.md)에 있다. OSM·data.go.kr 원본은 `maps/raw/`에 들어 있어 다시 받지 않아도 된다.
2. **정제 · 빌드 · 검증 · 테스트**:

```bash
node scripts/process.mjs --region incheon
```

```bash
node scripts/build.mjs --region incheon && node scripts/verify.mjs --region incheon
```

```bash
node scripts/build.mjs --region incheon --variant codec-json
```

```bash
node --test tests/
```

결과물은 `dist/incheon-map.html`, `dist/variants/incheon-map-codec-json.html`이고 더블클릭(`file://`)으로 열린다.

화면 배치 스모크는 Chrome 창 하나를 몇 초 띄워 처음 화면의 요소, 패널 여닫기와 포커스, 레이어 목록 순서, 정보 카드, 출처 펼치기, 전체 화면, 요소끼리 겹침, 소화전 반지름, 콘솔 에러를 검사한다. `--viewport`로 창 크기를(기본 1440×813), `--shots <폴더>`로 단계별 스크린샷(`<폴더>/<너비x높이>/`)을, `--url`로 다른 주소(Pages 등)를 고른다.

```bash
node scripts/smoke-ui.mjs
```

```bash
node scripts/smoke-ui.mjs --viewport 375x812
```

```bash
node scripts/smoke-ui.mjs --shots dist/smoke-shots
```

3. **측정** (Chrome 창을 여러 번 띄운다. 목록 하나에 수십 분 걸린다):

```bash
node scripts/measure.mjs --plan docs/perf/runs-phase4.json
```

```bash
node scripts/perf-table.mjs
```

4. **배포**: `node scripts/deploy.mjs --region incheon --push`. 빌드 → 검증 → `gh-pages` 브랜치에 커밋 → 푸시한다. 커밋하지 않은 변경으로 만든 빌드는 올리지 않는다. 공개된 HTML의 `<meta name="build">`에 소스 커밋이 있다.

수집 명령(`collect-osm.mjs`, `collect-datago.mjs`, `collect-vworld.mjs`)과 모든 옵션은 [docs/scripts.md](docs/scripts.md)에 있다. data.go.kr 수집은 환경변수 `DATA_GO_KR_SERVICE_KEY`가 필요하다.

## 출처

- 건물: 국토교통부 GIS건물통합정보 (ⓒ 브이월드), 기준일 2026-12-06, 공공데이터포털 15029175(«이용허락범위 제한 없음»)
- 도로·경계·수계: © OpenStreetMap contributors, ODbL
- 소방용수시설·어린이보호구역·소방서·안전센터: 공공데이터포털(data.go.kr). 데이터셋명과 기준일은 지도의 출처 패널에 있다.

## 누가 무엇을 했나

- **Claude Opus 5.5** (Claude Code): 데이터 수집·정제 코드, 지도 앱, 기법 12개, 빌드·검증·측정·배포 도구, 테스트, 측정 실행과 해석, 이 README와 [process-log](docs/process-log.md)를 포함한 모든 문서를 썼다. 커밋마다 `Co-Authored-By: Claude Opus 5.5`가 있다. 코드 리뷰 네 번(Phase 2, 2차, R3, R4)은 맥락 없이 새로 띄운 리뷰 에이전트가 읽기만 하며 했다.
- **사람**: 스펙의 결정(범위, 완성 톤, 회전 하한, 기본값, V3 화면 배치와 소화전 a안 판정), 브이월드 SHP 다운로드와 인증키 발급, 측정·배포 승인, 체크포인트 검토를 했다.
