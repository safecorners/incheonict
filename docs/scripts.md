# 스크립트 사용법

코드에 주석을 두지 않으므로(AGENTS.md) 각 명령의 쓰임과 옵션을 여기에 모은다. 지역은 `incheon`(인천 내륙) 하나이고, `--region`을 빼면 `incheon`이다.

## 수집

| 명령 | 하는 일 |
|---|---|
| `node scripts/collect-osm.mjs [--region incheon] [--only boundary] [--via-vpn]` | OSM Overpass: 지역 경계(포함·제외 구를 한 번에) → 데이터 창 → 창 안의 도로·수계. 지역 설정에 `osmTiles`가 있으면 도로·수계를 rows×cols 타일로 나눠 따로 질의·캐시하고, 미러가 모두 실패한 타일은 2×2로 쪼개(최대 두 번) 다시 받는다(조각 이름 `r2c1-r1c1`). 전에 쪼갠 적이 있으면(조각 원본이나 쿼리 파일이 있으면) 큰 타일을 건너뛰고 바로 쪼갠다. 원본은 `maps/raw/osm/`에 쿼리 해시를 붙여 두고(받은 서버·네트워크·시각은 옆의 `.source.json`), 같은 쿼리는 다시 보내지 않는다. `--only boundary`는 경계와 데이터 창만 받는다. `--via-vpn`은 VPN으로 받았음을 기록하고, 이 IP를 차단한 `overpass-api.de`를 서버 목록 맨 앞에 넣는다. 수집 기록은 manifest `osm.regions.<지역>`에 둔다. |
| `node scripts/collect-datago.mjs [hydrants …]` | data.go.kr 수집. 이름을 주면 그 데이터셋만. 원본은 `maps/raw/datago/<id>/`에 페이지별로 남기고, 있으면 다시 받지 않는다. |
| `node scripts/collect-vworld.mjs [--region incheon] [buildings] [satellite]` | `buildings`: 사람이 받은 SHP 세트가 있는지 확인하고 manifest에 기록. `satellite`: 위성 타일 1장 접근 확인(저장하지 않음)과 약관 판단 기록. 이름을 빼면 둘 다. |

## 정제·비교

| 명령 | 하는 일 |
|---|---|
| `node scripts/process.mjs [--region incheon] [osm hydrants schoolzones stations buildings]` | `maps/raw` → `maps/processed/<지역>/`. 단계 이름을 주면 그 단계만. 지역 설정 `clipTo: "aoi"`면 `boundary.json`의 AOI(포함 구 − 제외 구)로, 없으면 `window.json`의 직사각형 창으로 자른다. 정제 건수는 manifest `<소스>.regions.<지역>`에 둔다. |

## 빌드·검증·배포

| 명령 | 하는 일 |
|---|---|
| `node scripts/build.mjs [--region incheon] [--min-area 20] [--buffer 500]` | `src/index.html` 템플릿에 부트스트랩, 앱 JS(로컬 모듈을 하나로 묶음), 데이터 블록을 넣어 `dist/<지역 output>`을 만든다. 건물·도로·노드는 압축 형식(`src/geo/codec.js`), 나머지는 정제 JSON 그대로. 페이지 제목(«INCHEON 3D 지도»)은 템플릿에 고정이고, 정제용 제외 경계 도형은 싣지 않는다. 레이어별 바이트 표를 출력한다(상한 없음). |
| `node scripts/verify.mjs [<html> \| --region <지역>] [--no-repo-files]` | 파일을 주지 않으면 지역 빌드 결과(`dist/<지역 output>`, 기본 인천)를 검사한다. 크기(원본·gzip, 상한 없이 출력만), 외부 호스트, 인증키 문자열, 외부 `fetch(`, 깨진 글자(U+FFFD), 데이터 블록 순서·도착 신호, modulepreload 버전, 막는 스타일시트, 레이어별 바이트. `--no-repo-files`를 빼면 `maps/manifest.json`과 `docs/process-log.md`에서도 키 문자열을 찾는다. |
| `node scripts/deploy.mjs --region <지역> [--push]` | 공개 게시라 `--region`을 꼭 적는다(기본 지역으로 실수로 올리지 않게). 빌드 → 검증 → `gh-pages` 브랜치(git worktree)에 `index.html`을 커밋. `--push`일 때만 원격에 올린다. 원본 SHP가 저장소에 없어 CI에서 빌드할 수 없으므로 로컬에서 검증한 결과물만 올린다. 커밋하지 않은 변경으로 만든 빌드는 소스를 찾아갈 수 없어 올리지 않는다. |

## 미리보기·측정

| 명령 | 하는 일 |
|---|---|
| `node scripts/serve.mjs [포트] [--region incheon] [--rate <KiB/s>] [--artifact-csp]` | `dist/`를 localhost로 띄운다. `--rate`: 응답을 조각으로 나눠 그 속도로 흘려, 스트리밍 HTML이 받는 도중에 그려지는지 눈으로 본다(측정용 스로틀은 `measure.mjs`의 CDP 조건을 쓴다). `--artifact-csp`: Claude 아티팩트 게시 규칙의 CSP를 근사해 헤더로 붙인다. |
| `node scripts/smoke-ui.mjs [--viewport 1440x813\|375x812] [--url <file://… \| http(s)://…>] [--shots <폴더>] [--chrome <경로>] [--timeout <초>]` | 화면 배치 스모크. Chrome을 임시 프로필로 화면에 띄워(측정이 아니라 창 하나, 몇 초) 빌드 결과(기본 `dist/incheon-map.html`을 `file://`로)를 열고 `ready`를 기다린 뒤 검사한다. 처음 화면에 보이는 요소가 제목·버튼 줄·출처뿐인지, CDP 클릭·키로 레이어 → 기법 → `Esc`를 눌렀을 때 열린 패널·`aria-expanded`·포커스가 맞는지, 소방서를 눌러 정보 카드가 뜨는지, 출처 목록이 위로 펼쳐지는지, 전체 화면 버튼으로 `document.fullscreenElement`와 글자 숨김이 함께 켜지고 꺼지는지(글자 숨김 중엔 정보 카드가 뜨지 않는지), 보이는 요소(제목, 버튼 줄, 패널, 정보 카드, 출처)끼리 겹치지 않는지, 콘솔 에러가 0건인지. 하나라도 어긋나면 원인을 한 줄로 내고 0이 아닌 코드로 끝난다. `--shots`를 주면 단계마다 PNG를 `<폴더>/<너비x높이>/`에 남긴다. **roof-color 변형**: 따로 옵션이 없고, 연 빌드의 `<meta name="build">` `variant`가 `roof-color`이면(`--url file://…/dist/variants/incheon-map-roof-color.html`) 건물 색 비교 경로로 돈다. 처음 화면(제목·버튼 줄·출처, 겹침), 레이어 → 기법 → `Esc`, 출처 펼침, 콘솔 에러 0건은 그대로 보고, 첫 화면이 인천 전체여야 하는 단계(첫 화면 마커, 소방서 정보 카드, 전체 화면, 가까운 화면 마커)는 건너뛴다. 대신 시점 셋(`oblique` = 설정의 처음 시점, `top` = 같은 초점을 750 m에서 기울기 1°로 내려다봄, 방위 그대로, `iso` = 원근 카메라를 `oblique`로 되돌린 뒤 레이어 패널의 «보기» 라디오를 CDP 클릭으로 «아이소메트릭»으로 바꿈, 직교 카메라·방위 225°)마다 «건물 색» 라디오를 CDP 클릭으로 흰 모형 → 사진 색 → 팔레트로 고르고, 패널을 닫고 포인터를 버튼 줄 틈(지도 밖)에 둔 뒤 몇 프레임 기다려 `renderer.info.render`의 draw call·삼각형 수, `buildings.roofMode()`, 체크된 라디오, 그리는 카메라(`view.camera()`)의 위치·초점과 종류, `view.mode()`, `view.bearing()`, `groundColor.shown()`을 읽는다. 세 모드의 draw call·삼각형 수가 같고, 모드가 고른 값으로 바뀌고, 카메라가 1 mm 넘게 움직이지 않고, 보기·카메라 종류가 시점에 맞고(`oblique`·`top`은 원근, `iso`는 직교에 방위 225°), 바닥 색이 흰 모형에서 꺼지고 사진 색·팔레트에서 켜져야 통과다. `--shots <폴더>`를 주면 단계 PNG 대신 비교 스크린샷 아홉 장 `roof-<oblique|top|iso>-<white|photo|palette>.png`를 `<폴더>/`에 바로 쓴다(크기 폴더 없음, 비교본은 `docs/perf/screens/v4`). 판정 함수는 `scripts/lib/smoke-ui.mjs`. |
| `node scripts/measure.mjs [--url <file://… \| http(s)://…>] [--region incheon] [--throttle none\|fast4g] [--vsync on\|off] [--repeat N] [--flags "a,b"] [--chrome <경로>] [--out <jsonl>] [--timeout <초>]` | Chrome을 임시 프로필로 띄워 CDP로 주소의 `#perf`를 열고, 앱의 측정 JSON에 실행 환경(기기, Chrome 버전, WebGL 렌더러, 조건, 빌드 커밋)을 붙여 `docs/perf/results.jsonl`에 한 줄씩 쌓는다. `--url`이 없으면 지역 빌드 결과를 `file://`로 연다. 측정 창은 화면에 띄운다(숨겨진 창은 rAF가 묶여 회전 수치가 틀린다). |
| `node scripts/perf-table.mjs [--check [README.md]]` | `docs/perf/results.jsonl`의 중앙값 줄(측정 목록 파일 + 실행 이름)에서 README 결과 표(마크다운)를 만든다. 표에 옮길 때만 반올림한다. `--check`는 README에 출력이 그대로 들어 있는지 확인하고 다르면 실패한다(`tests/perf-table.test.mjs`도 같은 확인). 표의 행 정의는 스크립트의 `TABLES`에 있다. |
