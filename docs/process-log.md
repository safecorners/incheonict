# 과정 기록

벤치마크용 기록이다. 수집부터 게시까지 단계별 결정, 문제, 해결을 시간 순서로 남긴다. 인증키는 어떤 형태로도 적지 않는다.
스크립트가 덧붙이는 절은 `### 제목 (YYYY-MM-DD HH:mm KST)` 형식이다.

## Phase 1: 기반과 걷는 뼈대

### Task 1: geo 라이브러리 (2026-12-12)

- **TM 구현**: 외부 라이브러리 없이 Krüger 급수(n⁴ 차수, Karney 2011)로 정·역변환을 직접 구현했다. 역변환의 위도는 뉴턴 반복으로 구한다.
- **독립 기준점**: 이 맥에는 PROJ(cs2cs, pyproj)가 없다. 대신 브이월드 지오코더(`/req/address`, getcoord)에 같은 주소를 `crs=epsg:4326`과 `crs=epsg:5186`으로 각각 물어 서버 쪽에서 변환된 좌표쌍 5개를 얻었다(남동구청, 인천시청, 국토지리정보원, 강화군청, 강릉시청). 서버 변환이라 내 구현과 독립적이다.
  - 결과: 5곳 모두 오차 약 4 mm (중앙경선에서 약 165 km 떨어진 강릉 포함).
  - 알고리즘 자체는 EPSG Guidance Note 7-2의 OSGB 예제(다른 타원체·원점)로도 cm 이내 일치를 확인했다.
  - SHP 건물과 OSM 공통 지물은 디지타이징 차이로 수 m가 날 수 있어 1 m 기준 검증에는 쓰지 않았다.
- **위경도 판별**: `normalizeLonLat`은 필드 이름을 믿지 않고 값의 범위(위도 33~39, 경도 124~132)로 순서를 정한다. 판별할 수 없으면 `null`.

### Task 2: 수집 공용 모듈 (2026-12-12)

- `readKey`는 환경변수를 한 번 `decodeURIComponent`한다. Encoding 키와 Decoding 키가 같은 값이 되어 `URLSearchParams`에서 이중 인코딩이 생기지 않는다.
- 키 노출 방지는 두 겹이다. `maskUrl`이 `serviceKey`·`key`·`apiKey` 파라미터를 가리고, `redactSecrets`가 두 환경변수 값을 원문·디코딩·인코딩 형태 모두에서 찾아 가린다. manifest는 키로 보이는 문자열이 있으면 아예 쓰지 않는다.
- `fetchWithRetry`는 서버마다 3회씩 시도하되, 4xx(429 제외)는 다시 시도해도 같으므로 바로 다음 서버로 넘어간다. Overpass 주 서버의 영구 차단(403류) 응답에 시간을 쓰지 않기 위함이다.
- `cachedFetch`는 원본이 있으면 네트워크를 건너뛴다. 받기에 실패하면 파일을 남기지 않는다(임시 파일 → rename).

### Task 3: OSM 수집·정제 — 설계 결정 (2026-12-12)

- **미러 점검 (수집 직전)**: 노드 1개짜리 쿼리로 5곳을 확인했다.
  - `maps.mail.ru` 정상 (약 12초).
  - `overpass.private.coffee`, `overpass.kumi.systems`는 HTTP 200을 주지만 본문이 `runtime error: open64 … osm3s_osm_base` HTML이다. 같은 백엔드가 깨진 것으로 보인다. 그래서 상태 코드만 보지 않고 **응답이 정상 Overpass JSON인지까지** 확인해야 성공으로 친다(`parseOverpass`).
  - `overpass.osm.jp`는 DNS 실패, `overpass.openstreetmap.ru`는 연결 시간 초과라 목록에서 뺐다.
  - 순서: mail.ru → private.coffee → kumi. `overpass-api.de`는 영구 차단이라 처음부터 넣지 않았다.
- **캐시**: 원본 파일 이름에 쿼리 SHA-1 앞 10자리를 붙이고(`roads-<hash>.json`) 쿼리 원문을 `.overpassql`로 함께 둔다. 쿼리가 같으면 다시 보내지 않는다.
- **bbox는 전역 `[bbox:]`가 아니라 문장별 필터로 건다.** 전역 bbox는 `out geom`과 `>` 재귀 결과까지 잘라, 창 경계에 걸친 relation의 멤버 형상이나 way의 바깥 노드가 빠지기 때문이다. 자르기는 정제 단계에서 직접 한다.
- **도로 범위**: 차량이 다니는 등급만 받는다(motorway~service, `_link` 포함). 보행로·자전거길·계단은 V2 출동 경로에도, 화면에도 쓰지 않아 원본 크기만 키운다.
- **도로 자르기**: 창 밖 노드를 떼어 내고, 창 안에 남은 연속 구간(노드 2개 이상)마다 way 조각을 만든다. 조각이 여럿이면 `id`를 `<wayId>-<k>`로 하고 `osmId`를 남긴다. 새 노드를 지어내지 않으므로 V2 그래프의 노드 id가 OSM과 그대로 맞는다.
- **일방통행**: `oneway=-1`은 노드 순서를 뒤집어 `true`로 둔다. 태그가 없으면 `highway=motorway`와 회전교차로(`junction=roundabout|circular`)를 일방으로 본다.
- **수계**: 해안선은 항상 선(`coast`), 하천 선은 `river`, 물 면은 `water=river|canal…`이면 `river`, 나머지는 `lake`로 나눈다. 면은 Sutherland–Hodgman, 선은 Liang–Barsky로 창 경계에서 정확히 자른다.
- **데이터 창과 집중구역**: `window.json`에 AOI bbox, 창(AOI + 2 km), 집중구역(간석오거리역 중심 2 km × 1.5 km) bbox를 함께 둔다. 빌드와 이후 위성 타일 작업이 같은 값을 쓴다.


### Task 3: OSM 수집 1차 실패와 해결 (2026-12-12 11:33–11:41 KST)

- **1차 실행 (직접 연결)**: 경계(요소 1개)와 도로(요소 75,880개)는 `maps.mail.ru`에서 받았다. 수계 합집합 쿼리는 9회 모두 실패했다. mail.ru는 HTTP 504 3회, private.coffee와 kumi는 백엔드 오류(`runtime error: open64 … osm3s_osm_base`)와 504였다. 수집기는 설계대로 시도 내역을 출력하고 "VPN을 켠 뒤 다시 실행" 안내와 함께 코드 1로 멈췄다. 경계·도로 원본은 캐시에 남았다.
- **원인 조사**: VPN을 켜기 전에, 같은 mail.ru로 수계 쿼리를 문장별로 나눠 `out ids`로 재 보았다. 네 조각은 9~13초에 끝났고, `natural=water` way 조각만 504가 났다. 그 조각을 곧바로 세 번 다시 보내자 1.5초 만에 504, 이어서 200(12.6초, 24.2초)이 났다. **네트워크 차단이 아니라 미러의 간헐적 오류**이고, 무거운 합집합 쿼리일수록 걸리기 쉽다고 판단했다.
- **해결**: 수계 쿼리를 조각 3개(`water-lines` 해안선·하천 선, `water-areas` 물 면, `water-landuse` 하천 면·저수지)로 나누고 조각마다 따로 캐시·재시도하게 바꿨다. 정제 단계는 `mergeOverpass`로 조각을 합친다(같은 요소는 한 번만). VPN 없이 2차 실행에서 세 조각을 모두 mail.ru에서 받았다.
- 오류 요약에 Overpass HTML 머리말만 남아 원인이 안 보이던 문제도 고쳤다(`summarizeBody`: 태그·ODbL 안내 문장 제거).
- manifest의 경계·도로 항목에는 서버가 비어 있다. 1차 실행이 실패로 끝나 manifest를 쓰기 전에 멈췄기 때문이다. 두 파일 모두 `maps.mail.ru`에서 직접 연결로 받았다(이 기록이 근거).
- **결과**: 경계는 남동구 relation 2505208(MultiPolygon: 본체 58.7 km² + 0.002 km² 작은 조각). 도로 way 15,225 → 창 안 15,117(나뉜 way 3, `oneway=-1` 뒤집음 11, 창 밖 제외 111), 노드 58,869. 수계 177 → 178개(해안선 4, 하천 66, 호수·유수지 108). 데이터 창은 [126.64487, 37.362015, 126.802448, 37.497623].

### OSM 수집 (2026-12-12 11:41 KST)

- 네트워크: 직접 연결 (VPN 없음)
- boundary: 캐시 사용 (maps/raw/osm/boundary-7f7ace4da8.json)
- roads: 캐시 사용 (maps/raw/osm/roads-ed69054829.json)
- water-lines: maps.mail.ru에서 받음, 요소 61개, OSM 기준 2026-12-12T02:39:34Z, 시도 1회
- water-areas: maps.mail.ru에서 받음, 요소 116개, OSM 기준 2026-12-12T02:39:34Z, 시도 1회
- water-landuse: maps.mail.ru에서 받음, 요소 0개, OSM 기준 2026-12-12T02:39:34Z, 시도 1회

### OSM 정제 (2026-12-12 11:41 KST)

- 경계: 남동구 (relation 2505208), MultiPolygon
- 도로: 원본 way 15225 → 창 안 15117개 (나뉜 way 3, oneway=-1 뒤집음 11, 창 밖 제외 111, 노드 누락 제외 0)
- 도로 노드: 58869개
- 수계: 원본 177 → 178개 {"coast":4,"river":66,"lake":108} (창 밖 제외 0, 닫히지 않은 링 0)
