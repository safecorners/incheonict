# Spec: 인천 소방 공공데이터 3D 지도 — V1(남동구) · V2(인천 내륙, 성능 탐험)

Status: implemented (V1 2026-12-12, V2 2026-12-14) — V1 승인 당시: Open Questions는 기본값으로 진행하고, 수집 중 확인되면 갱신한다
Revised (2026-12-12): 불법주정차 단속(`parkingfines`)은 V1에서 쓰지 않고 V2 시뮬레이터 단계로 옮겼다 (→ Out of Scope).
Revised (2026-12-12): API 실측 점검 결과와 브이월드 SHP 실물 구조를 반영했다 (→ 데이터 소스 «실측 결과», 건물 SHP 처리).
Revised (2026-12-12, Phase 3): 브이월드 이용약관 제19조(무단 저장 금지, 사전 승낙 없는 복제·제공 금지)에 따라 **위성사진 레이어를 뺐다**. 근거는 process-log Task 15와 manifest `satellite.decision`. 레이어 토글은 5종이 된다.
Revised (2026-12-12): 주정차금지구역 레이어와 남동소방서 산하 센터 차량 정보 보충을 V3로 옮겼다. Overpass 미러가 모두 실패하면 사용자가 VPN을 켜고 재실행한다.

Revised (2026-12-14): V2(인천 내륙 3D 지도 — three.js 성능 탐험)가 끝나 그 결과를 합쳤다 (→ 현재 시스템 (V2)). 아래 «Objective»부터는 V1(남동구)의 스펙으로, 현재 시스템 절과 [SPEC-incheon-perf.md](SPEC-incheon-perf.md)가 바꾼 것 말고는 그대로 유효하다.

> 전체 프로젝트의 단계 (2026-12-14 기준)
> - **V1 (완료, 2026-12-12)**: 남동구 지도 데이터를 수집·정제하고 three.js로 렌더링한다. 이 문서의 «Objective» 이하.
> - **V2 (완료, 2026-12-14)**: 인천 내륙(강화·옹진·영종 제외)으로 넓히고, 실제 로딩이 쌓여 가는 화면과 기법 11개의 성능 탐험을 더하고, GitHub Pages로 공개한다. 바뀐 것만 적은 delta spec은 [SPEC-incheon-perf.md](SPEC-incheon-perf.md)다.
> - 처음 V2·V3로 계획했던 화재 출동 시뮬레이션과 데이터 보충(주정차금지구역, 남동소방서 산하 센터 차량 정보)은 하지 않는다(2026-12-12 결정). 아래 본문에 남은 «V2 시뮬레이션», «V3» 언급은 그 계획의 흔적이다.

## 현재 시스템 (V2, 2026-12-14)

- **결과물**: `dist/incheon-map.html`(14.22 MiB, gzip 6.83 MiB) 한 파일. 더블클릭(`file://`)으로 열린다. 공개 주소 https://safecorners.github.io/incheonict/ , 빌드 변형 `variants/incheon-map-codec-json.html`. 남동구 범위는 `--region namdong`으로 같은 도구에서 `dist/namdong-map.html`을 만든다.
- **범위**: OSM 인천광역시 경계에서 강화군·옹진군·영종구를 뺀 AOI. 건물 214,581동, 소화전 등 9,414, 어린이보호구역 531, 소방서·안전센터 53. 데이터 창 버퍼는 없다. 지역 설정은 `regions/*.json`, 정제 결과는 `maps/processed/<지역>/`.
- **화면**: 모눈종이(단계 0) → 경계 와이어 → 도로 → 건물 와이어 → 면·시설 → 흰 모형 + 그림자·AO(단계 5, A안)로 쌓이며, 이 과정이 실제 로딩이다. 패널은 프로스티드 글래스다. 색·재질·후처리 값은 `src/theme.js` 한 곳에 있다.
- **기법 11개**: `naive`, `merge`, `chunk`(1 km, 기본), `lod`(3 km, box), `worker`, `stream`(프레임당 4 MiB), `codec`, `shadow`, `ao`(해상도 25~100 %, 기본 100 %), `dpr`(기본 2), `glass`. 등록 표 `src/techniques/registry.js` 하나를 패널, URL 플래그, 측정 기록이 함께 읽는다. 공개 패널에는 `naive`가 없다(`?naive`로만 연다).
- **측정**: `#perf`(10초 자동 회전), `scripts/measure.mjs`(CDP, vsync·Fast 4G 조건), 결과는 `docs/perf/results.jsonl`, README 결과 표는 `scripts/perf-table.mjs`가 만든다.
- **성능 결과 요약** (Apple M3 Pro, Chrome 158, 1440×813, dpr 2): 완성 장면 vsync 끔 19.41 ms/프레임(AO를 끄면 4.99 ms). 완성 후 회전 하한(평균 50 fps, p95 33 ms, 120 Hz)은 넘지 못했다(첫 화면 42.7 fps). AO를 기본으로 켜 두기로 한 결정과 수치는 process-log «AO 기본값: 100 % 유지»에 있다. Pages + Fast 4G에서 첫 와이어 1.88 s, 마지막 블록 8.64 s, ready 9.02 s.
- **배포**: GitHub Pages(`gh-pages` 브랜치, `scripts/deploy.mjs`). 원본 SHP가 저장소에 없어 로컬에서 빌드·검증한 결과물만 올린다. Claude 아티팩트 게시와 16 MiB 상한은 없어졌다.
- **기록**: [README.md](README.md)(How·결과 표·Learned), [docs/process-log.md](docs/process-log.md)(V2 절과 성공 기준 대조표), [docs/scripts.md](docs/scripts.md)(명령과 옵션).
- **유지되는 V1 규칙**: npm 의존성 없음, three.js 0.187.0 importmap, 인증키는 환경변수로만, 원본은 `maps/raw/`에 보존, 데이터 계약(그래프용 노드 공유 요구만 없어짐), 코드에 주석 없음(AGENTS.md).

## Objective

인천광역시 **남동구**의 소방 관련 공공데이터, OSM 지형 데이터, 브이월드 3D 건물·위성사진을 수집해 정제한다. 그 데이터를 three.js 3D 지도로 렌더링하고, 결과물은 **자체 완결형 HTML 파일 하나**로 만든다.

이 프로젝트는 **Opus 5.5 벤치마크**다. 평가 대상은 결과물만이 아니라 다음 **전 과정**이다.

1. 공공데이터 수집 (data.go.kr OpenAPI + OSM Overpass)
2. 정제 (좌표계 통일, 남동구 필터링, 결측·이상치 처리)
3. three.js 렌더링
4. 검증 및 Claude 아티팩트 게시

사람의 개입은 아래로 한정한다. **2026-12-12 기준 모두 완료되었다.**

- [x] data.go.kr 인증키 발급 → 환경변수 `DATA_GO_KR_SERVICE_KEY` 등록 (Claude 앱 환경변수, 새 세션부터 보임)
- [x] data.go.kr 데이터셋 6종 활용신청 (모두 승인)
- [x] 브이월드 로그인 → **GIS건물통합정보 인천 SHP**(`AL_D010_28_20261209`)와 컬럼정의서를 `maps/raw/manual/vworld-buildings/`에 배치 (정리 기록: `maps/raw/manual/README.md`)
- [x] 브이월드 인증키 발급 → 환경변수 `VWORLD_API_KEY` 등록 (서비스 URL `localhost`)

V1 결과물은 V2 시뮬레이션의 **바탕**이 된다. 그래서 정제 데이터는 V2가 다시 수집하지 않고 그대로 쓸 수 있는 형태로 만든다 (→ 데이터 계약).

### 사용자 시나리오

- 사용자는 HTML을 더블클릭하거나 아티팩트 링크로 열면 남동구 3D 지도를 본다. 지도에는 구 경계, 도로망, 수계·해안선, **3D 건물**, 소방시설이 표시된다.
- 간석오거리역 집중구역에는 바닥에 **위성사진**이 깔리고, 그 위에 건물이 올라간다.
- 마우스로 회전·이동·확대할 수 있다 (OrbitControls). 처음 화면은 남동구 전체가 들어오는 비스듬한 시점이다.
- 레이어 패널에서 레이어별 표시를 켜고 끌 수 있다. 패널에는 레이어별 개수가 함께 표시된다.
  - 도로
  - 소화전·급수탑
  - 소방서·119안전센터
  - 어린이보호구역
  - 건물
  - 위성사진
- 시설에 마우스를 올리거나 클릭하면 정보 카드가 뜬다.
  - 안전센터: 이름, 주소, 배치 차량 종류·대수
  - 소화전: 유형, 관할 센터
  - 어린이보호구역: 대상 시설명
  - 건물: 용도, 층수, 높이, 주소 (데이터 창 안 모든 건물)
- 센터와 주요 도로 이름은 지도 위에 라벨로 표시된다. 확대 수준에 따라 라벨 수를 조절한다.
- 화면 한쪽에 데이터 출처와 기준일이 표시된다.

## 데이터 소스

| id | 데이터셋 | 쓰는 정보 | 수집 방식 · 엔드포인트 |
|---|---|---|---|
| `hydrants` | 전국소방용수시설표준데이터 | 소화전·급수탑 위경도, 시설 유형, 관할 안전센터 | 표준데이터 API `api.data.go.kr/openapi/tn_pubr_public_ffus_wtrcns_api` |
| `schoolzones` | 전국어린이보호구역표준데이터 | 어린이보호구역 위치 | 표준데이터 API `api.data.go.kr/openapi/tn_pubr_public_child_prtc_zn_api` |
| `stations` | 소방청_전국소방서 좌표현황(XY좌표) | 소방서·안전센터 이름, 주소, 좌표 | odcloud API, namespace `15138232/v1` (현재 최신 기준일 2024-09-01) |
| `centers` | 인천광역시_119안전센터 위치 | 센터별 배치 차량 종류·대수 | odcloud API, namespace `15159534/v1` (현재 최신 기준일 2026-05-12) |
| `osm` | OpenStreetMap (Overpass API) | 남동구 행정경계, 도로망, 수계·해안선 | Overpass 미러 (주 서버 차단, 아래 참고) |
| `buildings` | 브이월드 GIS건물통합정보 (국토교통부) | 건물 외곽선, 층수, 높이, 용도, 주소 | SHP 수동 다운로드 (인천, 로그인 필요) |
| `satellite` | 브이월드 위성지도 (Satellite) | 집중구역 항공·위성 사진 | WMTS API (`VWORLD_API_KEY`) |

- V1은 data.go.kr 4종을 모두 API로 수집한다. 활용신청한 6종 중 불법주정차 과태료 현황은 V2에서, 주정차금지구역은 V3에서 쓴다. 인증키는 하나(`DATA_GO_KR_SERVICE_KEY`)로 두 계열 모두에 쓴다.
  - **표준데이터 API**(`api.data.go.kr/openapi/tn_pubr_public_*`): `serviceKey`, `pageNo`, `numOfRows`, `type=json`으로 페이지를 넘기며 받는다. 서버 쪽 지역 필터 파라미터가 있으면 그것을 먼저 쓰고, 없으면 전국을 받아 인천·데이터 창으로 거른다.
  - **odcloud API**(`api.odcloud.kr/api/<namespace>/uddi:…`): 키 없이 열리는 Swagger(`infuser.odcloud.kr/oas/docs?namespace=<ns>`)에서 **가장 최신 기준일의 uddi 경로를 찾은 다음** `serviceKey`, `page`, `perPage`, `returnType=JSON`으로 호출한다. 기준일과 uddi는 manifest에 기록한다.
- 응답 필드 이름은 아래 «실측 결과»를 기준으로 하고, 수집 단계에서 달라진 점이 있으면 process-log에 적는다. Swagger에는 필드 스키마가 없다.
- **인증키 처리**: 등록된 `DATA_GO_KR_SERVICE_KEY`에는 `%`가 들어 있어 Encoding 키로 보인다. 코드는 `decodeURIComponent`로 한 번 디코딩한 값을 `URLSearchParams`에 넣는다(이중 인코딩 방지). 이미 디코딩된 키여도 같은 코드가 동작한다.

#### 실측 결과 (2026-12-12 API 점검)

6종 모두 정상 응답(`resultCode 00` / HTTP 200)을 확인했다. V1 수집 4종에 대한 사실은 다음과 같다. 주정차금지구역 점검 결과는 V3 항목(Out of Scope)에 남긴다.

| id | 전체 건수 | 지역 필터 | 좌표 | 수집 방법 |
|---|---|---|---|---|
| `hydrants` | 199,507 | `ctprvnNm=인천광역시` → 10,848건, `signguNm=시흥시` → 1,029건 | `latitude` / `longitude` | 인천 + 시흥 두 번 받아 데이터 창으로 거른다 |
| `schoolzones` | 14,613 | 시도·시군구 파라미터 거부됨. `insttCode=3530000`(남동구만, 103건)만 동작 | 있음 | 전국 14,613건(15회 호출)을 받아 데이터 창으로 거른다 |
| `stations` | 1,216 (인천 57) | 없음 (`page`, `perPage`, `returnType`뿐) | **`X좌표`=위도, `Y좌표`=경도** (이름과 반대) | 전부 받아 거른다 |
| `centers` | 57 | 없음 | `경도`/`위도`: 43건 정상, **7건 뒤바뀜**, 7건 비어 있음 | 전부 받아 거른다 |

- 표준데이터 API 응답에는 `response` 래퍼가 없다. `header`와 `body`가 최상위에 있다. `numOfRows` 최대값은 1000이다.
- odcloud 데이터셋은 각각 uddi 경로가 하나뿐이고, 기준일은 데이터 소스 표와 같다.
- **좌표 순서 판별**: `stations`와 `centers`는 필드 이름을 믿지 않는다. 값의 범위(위도 33~39, 경도 124~132)로 행마다 판별하고, 뒤바뀐 행 수를 manifest에 기록한다.
- **`stations` 품질**: 등록일이 2018년으로 오래되었다. 남동소방서와 부평소방서의 주소가 서로 뒤바뀐 것으로 보인다. 이름은 `공단소방서-논현-119 안전센터`, `공단_고잔`처럼 `소방서-센터` 형식이므로 가운데 토막을 센터명으로 쓴다.
- **`centers` 공백**: 인천 소방서 8곳 산하만 있고, **남동소방서 산하 센터(간석, 만수, 구월, 담방)는 없다.** V1에서는 이 센터들의 위치만 `stations` 좌표로 표시하고 `vehicles`는 `null`로 둔다. 정보 카드에는 차량 항목을 표시하지 않는다. 보충은 V3에서 한다.
- **센터 좌표 우선순위**: `centers`(2026 기준일) 좌표가 유효하면 그것을 쓰고, 없으면 `stations`(2018) 좌표를 쓴다. 어느 쪽을 썼는지 `coordSource`로 남긴다.
- API 호출이 실패하면(승인 지연, 일일 한도 초과 등) 3회까지 재시도한 뒤 원인 코드를 출력하고 멈춘다. 파일 다운로드로 우회하지 않는다.
- 좌표계가 WGS84가 아니면(예: UTM-K, EPSG:5179) 스크립트 안에서 WGS84로 변환한다. 외부 라이브러리 없이 TM 공식을 직접 구현한다.
- `stations`(좌표)와 `centers`(배치 차량)는 센터 이름으로 결합한다. 이름 표기가 달라 매칭되지 않으면 정규화 규칙(공백, "119", "안전센터" 접미사)을 적용한다. 그래도 남는 것은 process-log에 목록으로 남긴다.

- **건물 SHP 처리**: 실물은 `AL_D010_28_20261209`(인천 전체 310,214건, 데이터 기준일 2026-12-06)이다. `.dbf`가 약 563 MB, `.shp`가 약 54 MB이므로 **스트리밍으로 읽는다.** 파일 전체를 메모리에 올리지 않는다.
  - npm 의존성 없이 `.shp`(Polygon)와 `.dbf`를 직접 파싱한다.
  - DBF는 CP949(`TextDecoder('euc-kr')`)로 디코딩한다. `.cpg` 파일은 없다. 빈 문자열 필드는 공백이 아니라 NUL(`\0`)로 채워져 있으므로 NUL과 공백을 함께 잘라낸다.
  - 좌표계는 `.prj` 기준 **EPSG:5186**(Korea 2000 / Central Belt 2010, TM, 중앙경선 127°, 원점위도 38°, 축척 1.0, 가산 200000/600000 m)이다. WGS84로 변환한다.
  - 거르기는 시군구 코드(`A23`)가 아니라 **좌표가 데이터 창에 걸리는지**로 한다. 데이터 창이 남동구 밖(부평·미추홀·연수 등)까지 넓기 때문이다. 참고로 남동구(`A23=28200`)만 27,189건이다.
- **건물 속성 매핑** (컬럼정의서 `테이블정의서(전체)` 시트, 전체 표는 `maps/raw/manual/README.md`):

  | 데이터 계약 | DBF 컬럼 |
  |---|---|
  | `id` | `A1` GIS건물통합식별번호 |
  | `use` | `A9` 건축물용도명 |
  | `height_m` | `A16` 높이(m), 0이면 없는 값 |
  | `floors` | `A26` 지상층수 |
  | `address` | `A4` 법정동명 + `A5` 지번 |
  | `name?` | `A24` 건물명 + `A25` 건물동명 (있을 때만) |
  | `area_m2` | `A12` 건축물면적. 0이면 외곽선 면적으로 계산 |
  | `pnu` | `A2` 고유번호(PNU). V2의 지번 매칭용으로 보존 |

- **건물 높이**: `A16`이 0보다 크면 그대로 쓴다. 아니면 `A26 × 3 m`, 그것도 없으면 3 m로 두고 `heightSource`(`height`/`floors`/`default`)를 기록한다. 남동구 기준으로 높이를 가진 건물은 52%(14,242건)뿐이라 층수 대체가 꼭 필요하다. 층수를 가진 건물은 25,181건이다.
- **Overpass 차단 (2026-12-12 발견)**: `overpass-api.de`가 이 IP를 **영구 차단**했다고 응답한다. 미러 서버 두 곳도 점검 시점에는 과부하(504)였다. 그래서 OSM 수집기는 처음부터 미러 여러 곳을 돌아가며 재시도하고, 받은 원본을 캐시해 같은 쿼리를 다시 보내지 않는다. **미러가 모두 실패하면** 수집기는 시도한 서버와 오류를 출력하고 "VPN을 켠 뒤 다시 실행하세요"라는 안내와 함께 0이 아닌 코드로 멈춘다. 사용자가 VPN을 켜면 같은 명령을 다시 실행한다. 이 경우 어떤 네트워크 경로로 받았는지 manifest와 process-log에 기록한다.
- **브이월드 API 사실 (2026-12-12 점검)**: 키가 동작한다(주소→좌표, 검색, WMTS 배경지도 타일 확인). 데이터 API(`/req/data`)는 `domain=localhost` 파라미터가 없으면 `INCORRECT_KEY`가 난다(`127.0.0.1`도 실패). **위성(Satellite) 레이어 타일은 아직 직접 확인하지 않았다.** Task 13 첫 단계에서 확인한다.
- **위성 타일 처리**: 줌 17(약 1 m/px) WMTS 타일 약 60장을 받아 `maps/raw/vworld/satellite/z17/x_y.jpeg`로 보관한다. HTML에는 타일별 data URI로 넣고, 런타임에 canvas로 이어 붙여 텍스처 한 장으로 만든다.
- **브이월드 이용약관**: 수집 전에 위성사진을 저장하고 재배포할 수 있는지 약관을 확인한다. 허용되지 않으면 **위성사진 레이어를 빼고 진행**하고, 판단 근거를 process-log에 기록한다. 화면에는 「ⓒ 브이월드」 출처를 표기한다.

### 공간 범위

- **AOI (관심 지역)**: OSM의 남동구 행정경계 폴리곤 (`admin_level=6`).
- **데이터 창**: AOI bbox + 2 km 버퍼. 도로와 시설은 이 창 안의 것을 수집·렌더링한다. 구 밖은 흐리게 표시해 AOI와 구분한다.
  - 버퍼를 두는 이유는 V2에서 구 밖 센터가 출동 후보가 될 수 있기 때문이다.
  - 건물은 인천 SHP만 쓴다. 데이터 창 중 **시흥시(경기) 구역은 건물이 비어 있다.** 화면 출처 영역에 이 점을 표기한다.
- **집중구역**: 간석오거리역(OSM node 11379638577, 37.4680, 126.7079)을 중심으로 한 약 2 km × 1.5 km 직사각형이다. 남동구, 부평구, 미추홀구 일부를 포함한다. 위성사진은 이 범위에만 깔고, 첫 화면의 카메라 초점도 이곳에 둔다.

### 용량 예산과 초과 시 축소 순서

HTML 전체 크기는 16 MiB 미만이어야 한다. 빌드 스크립트가 레이어별 바이트 수를 출력한다. 넘치면 아래 순서로 한 단계씩 적용하고, 다시 잴 때마다 process-log에 기록한다.

1. **인코딩 압축**: 좌표를 로컬 0.1 m 정수로 양자화하고, 앞 점과의 차이만 저장하고, 문자열 속성(용도, 도로명 등)은 사전으로 묶는다. 눈에 보이는 손실은 없다.
2. **소형 부속 건물 제외**: 바닥면적 20 m² 미만 건물을 뺀다. 제외 건수를 manifest에 기록한다.
3. **데이터 창 축소**: 남동구 + 2 km → 남동구 + 500 m.

위성사진(약 2 MB)은 마지막까지 유지한다.

## 데이터 계약 (`maps/processed/`, V2와 공유)

모든 좌표는 WGS84 `[lon, lat]`이다. 파일마다 `meta`(source id, 기준일, 건수)를 포함한다.

| 파일 | 형태 | 필수 필드 |
|---|---|---|
| `boundary.json` | Polygon / MultiPolygon | `name` |
| `roads.json` | way 목록 | `id`, `highway`, `name?`, `oneway`, `nodes: [osmNodeId]` |
| `nodes.json` | 도로 노드 | `id → [lon, lat]` (way끼리 노드 id를 공유해 V2에서 그래프를 바로 만들 수 있게 한다) |
| `water.json` | Polygon / LineString 목록 | `kind` (coast, river, lake) |
| `hydrants.json` | Point 목록 | `id`, `type` (소화전/급수탑/저수조 등), `center?` |
| `stations.json` | Point 목록 | `id`, `name`, `kind` (소방서/안전센터), `parent` (소속 소방서), `address`, `coordSource` (`centers`/`stations`), `vehicles: {종류: 대수} \| null` |
| `schoolzones.json` | Point 목록 | `id`, `facility`, `radius_m` (기본 300) |
| `buildings.json` | Polygon 목록 (원본 외곽선) | `id`, `ring: [[lon, lat]…]`, `height_m`, `heightSource`, `floors?`, `use?`, `address?`, `name?`, `area_m2`, `pnu` |
| `satellite.json` | 타일 색인 | `zoom`, `tiles: [{x, y, file, bbox}]`, `bbox`, `attribution` |

## 시각 스타일 (확정: 화이트톤)

밝은 화이트톤 지도로 만든다. 건물 모형을 흰 종이로 만든 듯한 깨끗한 톤이고, 데이터 레이어만 색으로 드러난다.

| 요소 | 색·표현 |
|---|---|
| 배경·지면 | 흰색 `#ffffff`. 남동구 밖 데이터 창은 옅은 회색 `#f1f2f4`로 구분 |
| 구 경계 | 진회색 `#4a4f57` 실선 |
| 수계·해안선 | 옅은 청회색 `#dbe6ef` 면. 하천·해안선 **선**은 흰 바탕에서 보이도록 한 단계 진한 `#c3d4e3` (Checkpoint 1 승인, 2026-12-12) |
| 도로 | 등급별 회색 `#c9ccd1`~`#9aa0a8`, 간선일수록 굵고 진하게 |
| 건물 | 흰색~아주 옅은 회색 매트 재질. 방향광과 앰비언트 오클루전 느낌의 음영으로 형태를 드러냄 |
| 위성사진 | 집중구역 바닥에만 원색 그대로. 경계는 흰 지면으로 부드럽게 페이드 |
| 소방서·안전센터 | 소방 레드 `#d7261e` |
| 소화전·급수탑 | 진한 파랑 `#1f5fbf` (흰 바탕에서 시안은 대비가 낮아 대체) |
| 어린이보호구역 | 앰버 `#e89a00` 반투명 원 (흰 바탕에서 노랑은 대비가 낮아 대체) |
| UI 패널·라벨 | 흰 카드, 진회색 텍스트, 얇은 그림자. 글꼴은 Pretendard(jsdelivr) 또는 시스템 산세리프 |

- 데이터 레이어 색은 흰 바탕에서 WCAG 3:1 이상의 대비를 낸다.
- 다크 모드 테마는 만들지 않는다. 사용자 설정과 관계없이 화이트톤으로 표시한다.

## Tech Stack

- **수집·정제·빌드**: Node.js 26, **npm 의존성 없음** (내장 `fetch`, `node:fs`, `node:test`)
- **앱**: three.js. 정확한 버전은 Plan 단계에서 고정하며, 릴리스된 지 2주 이상 지난 버전을 쓴다. `cdn.jsdelivr.net/npm/three@<ver>`에서 importmap(ESM)으로 불러오고, OrbitControls 같은 addons도 같은 버전을 쓴다.
- 그 밖의 외부 리소스는 쓰지 않는다(예외: Pretendard 웹폰트를 jsdelivr에서 불러올 수 있다). 데이터, CSS, 아이콘은 모두 HTML에 인라인으로 넣는다. 라벨은 canvas 텍스처 또는 CSS2DRenderer로 그린다. 외부 지도 타일 URL은 아티팩트 CSP에서 차단되므로 쓰지 않는다. 위성사진도 미리 받아 data URI로 넣는다.
- **배포**: Claude 아티팩트 (단일 HTML, 16 MiB 미만). 게시가 실패하거나 외부 공유가 막힐 때만 GitHub Pages로 대체한다.

## Commands

```bash
# 1. 수집 (data.go.kr) — 데이터셋 단위 또는 전체
node scripts/collect-datago.mjs            # 전체
node scripts/collect-datago.mjs hydrants   # 하나만

# 2. 수집 (OSM Overpass)
node scripts/collect-osm.mjs

# 2b. 수집 (브이월드) — 위성 타일 다운로드 + 수동 SHP 존재 확인
node scripts/collect-vworld.mjs

# 3. 정제 → maps/processed/*.json
node scripts/process.mjs

# 4. 단일 HTML 빌드 → dist/namdong-map.html
node scripts/build.mjs

# 5. 테스트 / 결과물 검증
node --test tests/
node scripts/verify.mjs dist/namdong-map.html
```

## Project Structure

```
SPEC.md                    → 이 문서
maps/
  raw/datago/<id>/         → data.go.kr 원본 응답 (페이지별 JSON, 손대지 않음)
  raw/manual/              → 사람이 직접 받은 파일 (현재는 브이월드 SHP만)
  raw/osm/                 → Overpass 원본 응답
  raw/manual/vworld-buildings/ → 사람이 받은 GIS건물통합정보 SHP 세트 (.shp .shx .dbf .prj)
  raw/vworld/satellite/    → 위성 WMTS 타일 원본
  processed/               → 정제 결과 (데이터 계약 참조)
  manifest.json            → 소스별 수집 기록
scripts/                   → 수집·정제·빌드·검증 스크립트 (.mjs)
src/
  index.html               → 앱 템플릿 (데이터 자리표시자 포함)
  app.js                   → three.js 앱 진입점
  layers/                  → 레이어별 메시 생성 (roads, facilities, zones …)
  geo/                     → 좌표 변환, 투영, point-in-polygon (스크립트와 앱이 공유)
scripts/lib/shp.mjs        → 무의존성 SHP/DBF 파서
tests/                     → node:test 단위·데이터 검증 테스트
dist/namdong-map.html      → 최종 결과물
docs/process-log.md        → 벤치마크용 과정 기록 (결정, 문제, 해결)
```

`maps/manifest.json`의 항목 예시는 다음과 같다. **URL에 인증키를 절대 기록하지 않는다.**

```json
{
  "id": "hydrants",
  "source": "data.go.kr 전국소방용수시설표준데이터",
  "endpoint": "https://api.data.go.kr/openapi/tn_pubr_public_...",
  "method": "openapi",
  "fetchedAt": "2026-12-12T10:30:00+09:00",
  "rawFiles": ["maps/raw/datago/hydrants/page-001.json"],
  "counts": { "raw": 120345, "inWindow": 2140, "dropped": { "noCoord": 12, "outOfWindow": 118193 } }
}
```

## Code Style

ES 모듈과 순수 함수를 쓴다. 단위는 변수 이름에 붙인다(`_m`, `_s`, `_kmh`). 좌표 순서는 항상 `[lon, lat]`이다.

```js
// src/geo/project.js — 남동구 중심 기준 로컬 평면(m) 투영. 스크립트와 앱이 공유한다.
export const ORIGIN = { lon: 126.7317, lat: 37.4470 };
const R = 6378137;

export function toLocal([lon, lat], o = ORIGIN) {
  const x_m = (lon - o.lon) * (Math.PI / 180) * R * Math.cos(o.lat * Math.PI / 180);
  const z_m = -(lat - o.lat) * (Math.PI / 180) * R; // three.js: 북쪽 = -z
  return [x_m, z_m];
}
```

- 파일·함수 이름은 kebab-case 파일과 camelCase 함수로 짓는다.
- 스크립트는 실패하면 0이 아닌 종료 코드와 원인 한 줄을 출력한다.
- 렌더링 원칙
  - 같은 종류의 시설은 `InstancedMesh` 하나로 그린다.
  - 도로는 등급별로 병합한 `LineSegments`(또는 폭이 있는 리본 메시)로 그린다.
  - 레이어 하나의 draw call은 1~3회로 제한한다.
  - 선택(피킹)은 Raycaster와 instanceId를 쓴다.
  - 건물은 `ExtrudeGeometry`를 건물마다 따로 두지 않고, 전체를 병합한 `BufferGeometry` 1~2개로 만든다. 피킹은 삼각형 인덱스에서 건물 id를 찾는 대응 표로 한다.

## Testing Strategy

| 수준 | 대상 | 도구 |
|---|---|---|
| 단위 | 좌표 변환(UTM-K, EPSG:5186 ↔ WGS84, 알려진 기준점 오차 1 m 미만), 로컬 투영, point-in-polygon, 센터 이름 정규화·매칭, SHP/DBF 파서(작은 고정 픽스처), CP949 디코딩, 좌표 양자화 왕복 오차 0.05 m 이하 | `node --test` |
| 데이터 검증 | 데이터 계약 필드 존재, 소스별 0건 아님, 모든 좌표가 데이터 창 안, `roads`의 모든 노드 id가 `nodes`에 존재, 건물 `height_m` > 0, 위성 타일이 집중구역을 빈틈없이 덮음, manifest와 건수 일치 | `node --test tests/data.test.mjs` |
| 결과물 검증 | 파일 크기 16 MiB 미만(레이어별 바이트 내역 출력), 외부 호스트는 jsdelivr만(three.js, 웹폰트), 두 인증키 문자열 모두 미포함, 외부 `fetch(` 없음 | `scripts/verify.mjs` |
| 브라우저 스모크 | `file://`로 열었을 때 콘솔 에러 0건. 레이어 토글, 시설 클릭 정보 카드, 회전·확대 동작 확인. 스크린샷 기록 | in-app 브라우저 |
| 게시 확인 | 아티팩트로 게시한 뒤 같은 스모크 시나리오 반복 | claude-artifacts |

## Boundaries

- **Always**
  - 인증키는 `process.env.DATA_GO_KR_SERVICE_KEY`, `process.env.VWORLD_API_KEY`에서만 읽는다.
  - 원본은 `maps/raw/`에 그대로 보존한다. 가공은 `processed/`에서만 한다.
  - 모든 수집은 `manifest.json`에 기록한다.
  - 버린 레코드는 사유별 건수를 남긴다.
  - 주요 결정과 문제는 `docs/process-log.md`에 기록한다.
- **Ask first**
  - npm 의존성을 추가할 때
  - 이 문서의 데이터 소스 표에 없는 데이터를 쓸 때
  - 공간 범위나 데이터 계약을 바꿀 때
  - GitHub Pages처럼 공개 배포할 때
  - git 저장소를 초기화할 때
- **Never**
  - 인증키를 파일, 로그, HTML, manifest, process-log에 쓰지 않는다.
  - 수집에 실패한 데이터를 지어내거나 임의 값으로 채우지 않는다. 실패는 실패로 보고한다.
  - data.go.kr이나 브이월드 웹페이지를 스크래핑해 파일을 자동으로 받지 않는다. 로그인이 필요한 파일과 파일데이터는 사람이 받는다.
  - 브이월드 약관이 허용하지 않는 방식으로 위성사진을 저장하거나 게시하지 않는다.
  - 지도 타일 이미지 같은 차단 리소스에 의존하지 않는다.
  - 시뮬레이션 기능(화재 발생, 경로 탐색, 차량 이동)을 V1에 넣지 않는다.

## Success Criteria

1. `maps/raw/`에 7개 소스(data.go.kr 4, OSM, 브이월드 2)의 원본이 모두 있고(위성사진은 약관상 제외된 경우 그 근거 기록으로 대신한다), `manifest.json`에 소스별 건수, 수집 시각, 수집 방식이 기록되어 있다.
2. `maps/processed/`가 데이터 계약을 따르고, 모든 좌표는 WGS84이며 데이터 창 안에 있다. 소스별 건수는 0보다 크다.
3. `node --test tests/`가 전부 통과한다.
4. `dist/namdong-map.html` 하나만 더블클릭해서(`file://`) 열리고, 콘솔 에러가 0건이다.
5. 파일 크기가 16 MiB 미만이고, 외부 요청은 three.js CDN뿐이다.
6. 첫 화면에 남동구 경계, 도로망, 수계, 3D 건물, 시설·구역 레이어가 모두 보인다. 집중구역에는 위성사진 위에 건물이 정합된다(도로·건물과 사진의 어긋남이 눈으로 보기에 수 m 이내). 화면에 표시된 레이어별 개수는 `processed/`의 건수와 일치한다.
7. 레이어 토글 6종(도로, 소화전·급수탑, 소방서·안전센터, 어린이보호구역, 건물, 위성사진)이 각각 동작한다. 시설이나 건물을 클릭하면 데이터 계약 필드가 담긴 정보 카드가 뜬다.
8. M 시리즈 맥북 Chrome에서 건물과 위성사진을 포함한 전체 레이어를 켜고 회전할 때 평균 50 fps 이상이다.
9. Claude 아티팩트로 게시되고, 게시된 페이지에서 4번과 7번 시나리오가 동작한다.
10. `docs/process-log.md`에 수집부터 게시까지 단계별 결정, 문제, 해결이 기록되어 있다.

## Out of Scope (Deferred)

- **화재 출동 시뮬레이션 전체**는 V2 delta spec으로 미룬다. 여기에는 화재 발생, 출동 편성, 도로 경로 탐색, 차량 이동, 구역별 속도 규칙, 용수시설 연결이 포함된다.
- **불법주정차 단속 데이터(`parkingfines`, odcloud `15155782/v1`)**는 V2 시뮬레이터 단계에서 쓴다. 활용신청은 승인되어 있다. 2026-12-12 API 점검 결과를 V2 스펙의 출발점으로 남긴다.
  - 57,662건이다. 위치는 좌표 없이 `간석동 50-1` 같은 지번 주소로만 온다. 고유 주소는 5,238개이고, 도로명 형식은 0.1% 미만이다.
  - 따라서 OSM 도로명 매칭은 쓸 수 없다. 검토한 대안은 건물 SHP 지번(PNU) 매칭 후 남은 주소만 브이월드 지오코더로 찾는 방식(추천), 그리고 법정동별 집계다.
- **V3: 원천 데이터 부족으로 뺀 정보 보충**. 2026-12-12 점검 결과를 V3 스펙의 출발점으로 남긴다.
  - **주정차금지구역(`noparking`)**: 인천 728건, 남동구 12건이다. 좌표가 없고 도로명·구간 문자열만 있다. `signguNm`으로 거를 수 있고, 남동구 `signguCode`는 표준 `28200`이 아니라 `35120`이다. 검토한 방안은 OSM 도로명 매칭과 브이월드 지오코더다.
  - **남동소방서 산하 센터 차량 정보**: `centers`(15159534)에 간석·만수·구월·담방 센터가 없다. 다른 공식 출처를 찾아 보충해야 한다.
- 연소·확산 물리 (바람, 건물 재질, 연기)는 필요한 데이터가 없어서 제외한다.
- 경기도(시흥시) 건물 데이터: 경기도 SHP가 매우 커서 제외한다.
- 집중구역 밖 위성사진: 용량 때문에 제외한다.
- 건물 외벽 텍스처, 지붕 모양: 외곽선을 높이만큼 돌출시킨 단순 형태로 충분하다.
- 지형 고도(DEM): 지면은 평면으로 둔다.
- 남동구 외 지역 (인천 전체, 강화·옹진).
- 서버·백엔드, 데이터 자동 갱신.
- GitHub Pages 배포는 아티팩트 게시가 실패할 때만 진행한다.

## Open Questions

1. ~~주정차금지구역 좌표~~ → 점검 결과 좌표가 없음이 확인되었다. V3로 옮긴다 (4번 참고).
2. ~~브이월드 SHP 파일 구성~~ → 해결 (2026-12-12): 인천 전체가 파일 하나(`AL_D010_28_20261209`)로 제공된다.
3. ~~불법주정차 단속 데이터의 V1 역할~~ → 해결 (2026-12-12): V1에서 쓰지 않고 V2로 옮긴다.
4. ~~주정차금지구역 그리기~~ → 해결 (2026-12-12): V1에서 빼고 V3로 옮긴다.
5. ~~남동소방서 산하 센터 차량 정보~~ → 해결 (2026-12-12): V1은 위치만 표시하고 차량 정보 보충은 V3로 옮긴다.
6. ~~Overpass 미러가 모두 실패할 때~~ → 해결 (2026-12-12): 수집기가 멈추고 안내하면 사용자가 VPN을 켠 뒤 재실행한다.
