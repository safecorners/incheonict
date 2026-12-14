import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { TECHNIQUES } from '../src/techniques/registry.js';
import { defaultState, parseFlags, toFlags, panelRows, reloadHref } from '../src/techniques/flags.js';
import { ROOF_FLAG } from '../src/layers/roof-color.js';
import { VIEW_FLAG } from '../src/camera-fit.js';

const SAMPLE = [
  { id: 'mesh', label: '건물 형상', apply: 'reload', choices: [{ value: 'naive', label: '건물마다 메시' }, { value: 'merge', label: '전체 병합' }], default: 'merge' },
  { id: 'worker', label: '워커 디코딩', apply: 'reload', default: true },
  { id: 'lod', label: '먼 조각 단순화', apply: 'runtime', range: [500, 8000], step: 100, unit: 'm', default: 3000 },
  { id: 'codec', label: '압축 코덱', apply: 'build', default: true, variant: 'codec-json' },
];

describe('defaultState (등록 표의 기본값)', () => {
  test('항목마다 기본값을 그대로 담는다', () => {
    assert.deepEqual(defaultState(SAMPLE), { mesh: 'merge', worker: true, lod: 3000, codec: true });
  });

  test('빌드 기법은 빌드가 알려 준 값을 쓴다 (변형 파일)', () => {
    assert.deepEqual(defaultState(SAMPLE, { codec: false }).codec, false);
  });
});

describe('parseFlags (URL → 기법 상태)', () => {
  test('플래그가 없으면 기본값이고 경고가 없다', () => {
    assert.deepEqual(parseFlags('', SAMPLE), { state: defaultState(SAMPLE), unknown: [] });
    assert.deepEqual(parseFlags('?', SAMPLE).unknown, []);
  });

  test('선택형은 값 이름만 써도 된다 (?naive = ?mesh=naive)', () => {
    assert.equal(parseFlags('?naive', SAMPLE).state.mesh, 'naive');
    assert.equal(parseFlags('?mesh=naive', SAMPLE).state.mesh, 'naive');
  });

  test('켜고 끄는 기법: 이름만 또는 =on이면 켬, =off면 끔', () => {
    assert.equal(parseFlags('?worker=off', SAMPLE).state.worker, false);
    assert.equal(parseFlags('?worker=off&worker', SAMPLE).state.worker, true);
    assert.equal(parseFlags('?worker=on', SAMPLE).state.worker, true);
  });

  test('범위 기법: 숫자면 그 값으로 켜고, =off면 끄고, 이름만 쓰면 기본값', () => {
    assert.equal(parseFlags('?lod=2000', SAMPLE).state.lod, 2000);
    assert.equal(parseFlags('?lod=off', SAMPLE).state.lod, false);
    assert.equal(parseFlags('?lod=off&lod', SAMPLE).state.lod, 3000);
  });

  test('여러 플래그를 함께 읽는다', () => {
    assert.deepEqual(parseFlags('?naive&worker=off&lod=1500', SAMPLE).state, { mesh: 'naive', worker: false, lod: 1500, codec: true });
  });

  test('모르는 플래그와 맞지 않는 값은 무시하고 경고 목록에 남긴다', () => {
    const { state, unknown } = parseFlags('?foo&worker=maybe&lod=99999&lod=abc&mesh=cube', SAMPLE);
    assert.deepEqual(state, defaultState(SAMPLE));
    assert.deepEqual(unknown, ['foo', 'worker=maybe', 'lod=99999', 'lod=abc', 'mesh=cube']);
  });

  test('빌드 기법은 플래그로 바꿀 수 없다 (변형 파일을 연다)', () => {
    const { state, unknown } = parseFlags('?codec=off', SAMPLE);
    assert.equal(state.codec, true);
    assert.deepEqual(unknown, ['codec=off']);
  });

  test('퍼센트 인코딩된 플래그도 읽는다', () => {
    assert.equal(parseFlags('?worker%3Doff', SAMPLE).state.worker, false);
  });

  test('깨진 퍼센트 인코딩은 예외 없이 모르는 플래그로 남긴다', () => {
    assert.deepEqual(parseFlags('?%E0&worker=off', SAMPLE), { state: { ...defaultState(SAMPLE), worker: false }, unknown: ['%E0'] });
  });
});

describe('toFlags (기법 상태 → URL)', () => {
  test('기본값과 같은 항목은 쓰지 않는다', () => {
    assert.equal(toFlags(defaultState(SAMPLE), SAMPLE), '');
  });

  test('선택형은 값 이름, 끈 기법은 =off, 범위 기법은 숫자로 쓴다', () => {
    assert.equal(toFlags({ mesh: 'naive', worker: false, lod: 2000, codec: true }, SAMPLE), '?naive&worker=off&lod=2000');
    assert.equal(toFlags({ mesh: 'merge', worker: true, lod: false, codec: true }, SAMPLE), '?lod=off');
  });

  test('빌드 기법은 URL에 쓰지 않는다', () => {
    assert.equal(toFlags({ ...defaultState(SAMPLE), codec: false }, SAMPLE), '');
  });

  test('상태 → URL → 상태 왕복이 같다 (모든 조합)', () => {
    for (const mesh of ['naive', 'merge']) {
      for (const worker of [true, false]) {
        for (const lod of [false, 500, 3000, 8000]) {
          const state = { mesh, worker, lod, codec: true };
          assert.deepEqual(parseFlags(toFlags(state, SAMPLE), SAMPLE), { state, unknown: [] }, JSON.stringify(state));
        }
      }
    }
  });
});

describe('reloadHref (새로고침 기법을 바꾼 뒤 열 주소)', () => {
  test('쿼리만 새 플래그로 바꾸고 경로와 해시는 그대로 둔다', () => {
    const next = { ...defaultState(SAMPLE), mesh: 'naive' };
    assert.equal(reloadHref('file:///d/incheon-map.html?worker=off#perf', next, SAMPLE), 'file:///d/incheon-map.html?naive#perf');
  });

  test('모두 기본값이면 쿼리를 없앤다', () => {
    assert.equal(reloadHref('https://x.github.io/incheonict/?naive', defaultState(SAMPLE), SAMPLE), 'https://x.github.io/incheonict/');
  });
});

describe('panelRows (기법 패널에 그릴 행)', () => {
  test('항목마다 한 행: 적용 방식과 현재 값을 담는다', () => {
    const rows = panelRows(SAMPLE, { mesh: 'naive', worker: false, lod: false, codec: true });
    assert.deepEqual(rows.map((r) => [r.id, r.apply, r.control]), [
      ['mesh', 'reload', 'choice'], ['worker', 'reload', 'toggle'], ['lod', 'runtime', 'range'], ['codec', 'build', 'link'],
    ]);
    assert.deepEqual(rows[0].options.map((o) => [o.value, o.checked]), [['naive', true], ['merge', false]]);
    assert.equal(rows[1].checked, false);
    assert.deepEqual([rows[2].checked, rows[2].value, rows[2].min, rows[2].max, rows[2].unit], [false, 3000, 500, 8000, 'm']);
    assert.deepEqual([rows[3].checked, rows[3].variant], [true, 'codec-json']);
  });

  test('범위 기법이 켜져 있으면 그 값을 보인다', () => {
    const rows = panelRows(SAMPLE, { ...defaultState(SAMPLE), lod: 1200 });
    assert.deepEqual([rows[2].checked, rows[2].value], [true, 1200]);
  });
  describe('패널에 내놓지 않는 선택지 (inPanel: false)', () => {
    const HIDDEN_NAIVE = [{ ...SAMPLE[0], choices: [{ value: 'naive', label: '건물마다 메시', inPanel: false }, { value: 'merge', label: '전체 병합' }] }];

    test('지금 고른 값이 아니면 패널에 그리지 않는다', () => {
      const [mesh] = panelRows(HIDDEN_NAIVE, { mesh: 'merge' });
      assert.deepEqual(mesh.options, [{ value: 'merge', label: '전체 병합', checked: true }]);
    });

    test('URL로 직접 고른 값이면 체크된 채로 보인다 (아무것도 고르지 않은 패널을 만들지 않는다)', () => {
      const [mesh] = panelRows(HIDDEN_NAIVE, { mesh: 'naive' });
      assert.deepEqual(mesh.options.map((o) => [o.value, o.checked]), [['naive', true], ['merge', false]]);
    });

    test('URL 플래그로는 그대로 고를 수 있다', () => {
      assert.equal(parseFlags('?naive', HIDDEN_NAIVE).state.mesh, 'naive');
    });
  });
});

describe('등록 표에 항목 하나를 더하면', () => {
  const PROBE = { id: 'probe', label: '시험 항목', apply: 'runtime', default: false };
  const withProbe = [...SAMPLE, PROBE];

  test('기본 상태(측정 기록의 기법 필드)에 함께 나타난다', () => {
    assert.equal(defaultState(withProbe).probe, false);
  });

  test('URL 플래그로 바뀌고 되돌려 쓰인다', () => {
    const { state, unknown } = parseFlags('?probe', withProbe);
    assert.deepEqual([state.probe, unknown], [true, []]);
    assert.equal(toFlags(state, withProbe), '?probe');
  });

  test('패널 행에 함께 나타난다', () => {
    assert.deepEqual(panelRows(withProbe, defaultState(withProbe)).at(-1), { id: 'probe', label: '시험 항목', apply: 'runtime', control: 'toggle', checked: false });
  });
});

describe('TECHNIQUES (실제 등록 표)', () => {
  test('naive(건물마다 메시)는 공개 패널에 내놓지 않는다: 누르면 기기가 멈출 수 있다', () => {
    const [mesh] = panelRows(TECHNIQUES, defaultState(TECHNIQUES));
    assert.deepEqual(mesh.options.map((o) => o.value), ['merge', 'chunk']);
  });

  test('id가 겹치지 않고, 선택형 값 이름도 다른 id·값과 겹치지 않는다', () => {
    const names = TECHNIQUES.flatMap((t) => [t.id, ...(t.choices ?? []).map((c) => c.value)]);
    assert.equal(new Set(names).size, names.length);
  });

  test('적용 방식은 reload·runtime·build 중 하나다', () => {
    for (const t of TECHNIQUES) assert.ok(['reload', 'runtime', 'build'].includes(t.apply), t.id);
  });

  test('기본값만으로 만든 상태가 URL 플래그 없이 되읽힌다', () => {
    assert.deepEqual(parseFlags(toFlags(defaultState(TECHNIQUES), TECHNIQUES), TECHNIQUES).state, defaultState(TECHNIQUES));
  });

  test('워커 준비(worker)는 켬·끔이고 기본은 켬, ?worker=off로 끈다 (새로고침)', () => {
    const worker = TECHNIQUES.find((t) => t.id === 'worker');
    assert.equal(worker.default, true);
    assert.equal(worker.apply, 'reload');
    assert.equal(parseFlags('?worker=off', TECHNIQUES).state.worker, false);
    assert.equal(parseFlags('', TECHNIQUES).state.worker, true);
  });

  test('단계 업로드(stream)는 켬·끔이고 기본은 켬, ?stream=off로 끈다 (새로고침)', () => {
    const stream = TECHNIQUES.find((t) => t.id === 'stream');
    assert.equal(stream.default, true);
    assert.equal(stream.apply, 'reload');
    assert.equal(parseFlags('?stream=off', TECHNIQUES).state.stream, false);
  });

  test('그림자(shadow)는 켬·끔이고 기본은 켬, 실행 중에 바로 바뀐다(runtime)', () => {
    const shadow = TECHNIQUES.find((t) => t.id === 'shadow');
    assert.deepEqual([shadow.default, shadow.apply], [true, 'runtime']);
    assert.equal(parseFlags('?shadow=off', TECHNIQUES).state.shadow, false);
  });

  test('AO(ao)는 체크박스로 켜고 끄며 슬라이더로 해상도 25~100 %를 고르고, 실행 중에 바로 바뀐다(runtime)', () => {
    const ao = TECHNIQUES.find((t) => t.id === 'ao');
    assert.deepEqual([ao.range, ao.unit, ao.apply], [[25, 100], '%', 'runtime']);
    assert.ok(ao.default >= 25 && ao.default <= 100);
    assert.equal(parseFlags('?ao=50', TECHNIQUES).state.ao, 50);
    assert.equal(parseFlags('?ao=off', TECHNIQUES).state.ao, false);
    assert.deepEqual(parseFlags('?ao=10', TECHNIQUES).unknown, ['ao=10']);
    const [row] = panelRows(TECHNIQUES, defaultState(TECHNIQUES)).filter((r) => r.id === 'ao');
    assert.deepEqual([row.control, row.checked, row.min, row.max], ['range', true, 25, 100]);
  });

  test('AO 해상도 상태가 URL 플래그로 왕복한다 (끔·단계별 값)', () => {
    for (const ao of [false, 25, 50, 75, 100]) {
      const state = { ...defaultState(TECHNIQUES), ao };
      assert.deepEqual(parseFlags(toFlags(state, TECHNIQUES), TECHNIQUES), { state, unknown: [] }, String(ao));
    }
  });

  test('글래스 패널(glass)은 켬·끔이고 기본은 켬, 실행 중에 바로 바뀐다(runtime)', () => {
    const glass = TECHNIQUES.find((t) => t.id === 'glass');
    assert.deepEqual([glass.default, glass.apply], [true, 'runtime']);
    assert.equal(parseFlags('?glass=off', TECHNIQUES).state.glass, false);
  });

  test('픽셀 비율(dpr)은 1·1.5·2 고르기이고 기본은 2, 실행 중에 바로 바뀐다(runtime)', () => {
    const dpr = TECHNIQUES.find((t) => t.id === 'dpr');
    assert.deepEqual(dpr.choices.map((c) => c.value), ['1', '1.5', '2']);
    assert.deepEqual([dpr.default, dpr.apply], ['2', 'runtime']);
    assert.equal(parseFlags('?dpr=1.5', TECHNIQUES).state.dpr, '1.5');
  });

  test('숫자로 시작하는 선택 값은 이름만 쓰지 않고 id=값으로 쓴다 (?dpr=1.5)', () => {
    const state = { ...defaultState(TECHNIQUES), dpr: '1.5' };
    assert.equal(toFlags(state, TECHNIQUES), '?dpr=1.5');
    assert.deepEqual(parseFlags(toFlags(state, TECHNIQUES), TECHNIQUES), { state, unknown: [] });
  });

  test('먼 조각 단순화(lod)는 500~8000 m 거리이고 바로 바뀐다(runtime), 형상(lodShape)은 box·roof 고르기', () => {
    const lod = TECHNIQUES.find((t) => t.id === 'lod');
    assert.deepEqual(lod.range, [500, 8000]);
    assert.equal(lod.apply, 'runtime');
    assert.equal(parseFlags('?lod=1500', TECHNIQUES).state.lod, 1500);
    assert.equal(parseFlags('?lod=off', TECHNIQUES).state.lod, false);
    const shape = TECHNIQUES.find((t) => t.id === 'lodShape');
    assert.deepEqual(shape.choices.map((c) => c.value), ['box', 'roof']);
    assert.equal(shape.apply, 'runtime');
    assert.equal(parseFlags('?roof', TECHNIQUES).state.lodShape, 'roof');
  });

  test('건물 형상(mesh)은 naive·merge·chunk이고 기본은 chunk다', () => {
    const mesh = TECHNIQUES.find((t) => t.id === 'mesh');
    assert.deepEqual(mesh.choices.map((c) => c.value), ['naive', 'merge', 'chunk']);
    assert.equal(mesh.default, 'chunk');
  });
});

describe('줄임 플래그를 받지 않는 선택형 (shorthand: false)', () => {
  const NAMED = [...SAMPLE, { id: 'tone', label: '색조', apply: 'runtime', shorthand: false, choices: [{ value: 'warm', label: '따뜻' }, { value: 'cool', label: '차가움' }], default: 'warm' }];

  test('이름=값으로만 고르고, 값 이름만 쓰면 모르는 플래그다', () => {
    assert.equal(parseFlags('?tone=cool', NAMED).state.tone, 'cool');
    assert.deepEqual(parseFlags('?cool', NAMED), { state: defaultState(NAMED), unknown: ['cool'] });
  });

  test('URL에도 이름=값으로 쓰고 왕복이 같다', () => {
    const state = { ...defaultState(NAMED), tone: 'cool' };
    assert.equal(toFlags(state, NAMED), '?tone=cool');
    assert.deepEqual(parseFlags(toFlags(state, NAMED), NAMED), { state, unknown: [] });
  });
});

describe('?roof= (건물 색 처음 값, roof-color 변형만)', () => {
  const VARIANT_FLAGS = [...TECHNIQUES, ROOF_FLAG];

  test('세 값을 읽는다', () => {
    for (const mode of ['white', 'photo', 'palette']) {
      assert.deepEqual(parseFlags(`?roof=${mode}`, VARIANT_FLAGS), { state: { ...defaultState(VARIANT_FLAGS), roof: mode }, unknown: [] });
    }
  });

  test('없으면 photo이고 경고가 없다', () => {
    assert.deepEqual(parseFlags('', VARIANT_FLAGS), { state: defaultState(VARIANT_FLAGS), unknown: [] });
    assert.equal(defaultState(VARIANT_FLAGS).roof, 'photo');
  });

  test('모르는 값은 photo로 두고 «모르는 플래그» 목록에 남긴다', () => {
    const { state, unknown } = parseFlags('?roof=pink&roof=Palette&roof=', VARIANT_FLAGS);
    assert.equal(state.roof, 'photo');
    assert.deepEqual(unknown, ['roof=pink', 'roof=Palette', 'roof=']);
  });

  test('값 이름만으로는 고르지 않는다: ?palette는 모르는 플래그, ?roof는 지금처럼 단순화 형상 roof다', () => {
    assert.deepEqual(parseFlags('?palette', VARIANT_FLAGS).unknown, ['palette']);
    const { state, unknown } = parseFlags('?roof', VARIANT_FLAGS);
    assert.deepEqual([state.roof, state.lodShape, unknown], ['photo', 'roof', []]);
  });

  test('새로고침 기법을 바꿔 다시 열 때 지금 건물 색을 이름=값으로 남긴다 (photo는 생략)', () => {
    const state = { ...defaultState(VARIANT_FLAGS), roof: 'palette', worker: false };
    assert.equal(reloadHref('http://localhost:8765/variants/incheon-map-roof-color.html', state, VARIANT_FLAGS), 'http://localhost:8765/variants/incheon-map-roof-color.html?worker=off&roof=palette');
    assert.equal(toFlags(defaultState(VARIANT_FLAGS), VARIANT_FLAGS), '');
  });

  test('기본 빌드는 roof를 모른다: 다른 모르는 플래그처럼 무시하고 목록에 남긴다', () => {
    const { state, unknown } = parseFlags('?roof=palette', TECHNIQUES);
    assert.deepEqual([state, unknown], [defaultState(TECHNIQUES), ['roof=palette']]);
    assert.equal('roof' in state, false);
  });
});

describe('?view= (처음 보기, roof-color 변형만)', () => {
  const VARIANT_FLAGS = [...TECHNIQUES, ROOF_FLAG, VIEW_FLAG];

  test('iso와 perspective를 읽고, 없으면 perspective이며 경고가 없다', () => {
    assert.equal(parseFlags('?view=iso', VARIANT_FLAGS).state.view, 'iso');
    assert.deepEqual(parseFlags('?view=perspective', VARIANT_FLAGS).unknown, []);
    assert.deepEqual(parseFlags('', VARIANT_FLAGS), { state: defaultState(VARIANT_FLAGS), unknown: [] });
    assert.equal(defaultState(VARIANT_FLAGS).view, 'perspective');
  });

  test('모르는 값은 perspective로 두고 «모르는 플래그» 목록에 남긴다', () => {
    const { state, unknown } = parseFlags('?view=top&view=ISO&view=', VARIANT_FLAGS);
    assert.equal(state.view, 'perspective');
    assert.deepEqual(unknown, ['view=top', 'view=ISO', 'view=']);
  });

  test('값 이름만으로는 고르지 않는다: ?iso는 모르는 플래그다', () => {
    const { state, unknown } = parseFlags('?iso', VARIANT_FLAGS);
    assert.deepEqual([state.view, unknown], ['perspective', ['iso']]);
  });

  test('?roof=와 함께 쓴다', () => {
    const { state, unknown } = parseFlags('?roof=palette&view=iso', VARIANT_FLAGS);
    assert.deepEqual([state.roof, state.view, unknown], ['palette', 'iso', []]);
  });

  test('새로고침 기법을 바꿔 다시 열 때 지금 보기를 이름=값으로 남긴다 (perspective는 생략)', () => {
    const state = { ...defaultState(VARIANT_FLAGS), view: 'iso', worker: false };
    assert.equal(reloadHref('http://localhost:8765/variants/incheon-map-roof-color.html', state, VARIANT_FLAGS), 'http://localhost:8765/variants/incheon-map-roof-color.html?worker=off&view=iso');
  });

  test('기본 빌드는 view를 모른다: 다른 모르는 플래그처럼 무시하고 목록에 남긴다', () => {
    const { state, unknown } = parseFlags('?view=iso', TECHNIQUES);
    assert.deepEqual([state, unknown], [defaultState(TECHNIQUES), ['view=iso']]);
    assert.equal('view' in state, false);
  });
});
