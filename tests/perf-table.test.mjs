import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  parseResults, medianOf, format, floorVerdict, renderTable, renderTables, readmeHasTables,
} from '../scripts/perf-table.mjs';
import { ROOT } from '../scripts/lib/common.mjs';

const line = (file, run, extra = {}) => ({
  plan: { file: `docs/perf/${file}`, run },
  aggregate: { kind: 'median', runs: 3 },
  ...extra,
});

describe('parseResults', () => {
  test('빈 줄을 건너뛰고 JSON 한 줄씩 읽는다', () => {
    const text = '{"a":1}\n\n{"a":2}\n';
    assert.deepEqual(parseResults(text), [{ a: 1 }, { a: 2 }]);
  });
});

describe('medianOf (측정 목록 파일과 실행 이름으로 중앙값 줄 찾기)', () => {
  test('회차 줄이 아니라 중앙값 줄을 고른다', () => {
    const one = { plan: { file: 'docs/perf/runs-phase3.json', run: 'frame-fit' }, run: 1, rotation: { avg_ms: 9 } };
    const median = line('runs-phase3.json', 'frame-fit', { rotation: { avg_ms: 4.6 } });
    assert.equal(medianOf([one, median], 'runs-phase3.json', 'frame-fit').rotation.avg_ms, 4.6);
  });

  test('같은 실행을 다시 재서 중앙값 줄이 둘이면 나중 줄을 쓴다', () => {
    const first = line('runs-ao.json', 'frame-ao-25-fit', { rotation: { avg_ms: 1 } });
    const later = line('runs-ao.json', 'frame-ao-25-fit', { rotation: { avg_ms: 2 } });
    assert.equal(medianOf([first, later], 'runs-ao.json', 'frame-ao-25-fit').rotation.avg_ms, 2);
  });

  test('같은 실행 이름이라도 측정 목록 파일이 다르면 다른 줄이다', () => {
    const phase4 = line('runs-phase4.json', 'frame-ao-off-fit', { rotation: { avg_ms: 4.99 } });
    const ao = line('runs-ao.json', 'frame-ao-off-fit', { rotation: { avg_ms: 5.0 } });
    assert.equal(medianOf([phase4, ao], 'runs-phase4.json', 'frame-ao-off-fit').rotation.avg_ms, 4.99);
  });

  test('줄이 없으면 파일과 실행 이름을 담아 멈춘다', () => {
    assert.throws(() => medianOf([], 'runs-phase3.json', 'frame-near'), /runs-phase3\.json.*frame-near/);
  });
});

describe('format (표에 옮길 때만 반올림)', () => {
  test('개수는 천 단위 쉼표', () => {
    assert.equal(format.count(1219), '1,219');
    assert.equal(format.count(214594), '214,594');
  });

  test('삼각형은 만 단위로 반올림', () => {
    assert.equal(format.tenThousands(3490123), '349만');
    assert.equal(format.tenThousands(5243973), '524만');
  });

  test('프레임 평균은 소수 둘째 자리, p95·최대는 첫째 자리', () => {
    assert.equal(format.ms2(4.6449), '4.64');
    assert.equal(format.ms1(37.500000001), '37.5');
  });

  test('단계 시각은 초로, 소수 둘째 자리', () => {
    assert.equal(format.seconds(8199.4), '8.20');
  });

  test('바이트는 MiB로, 소수 첫째 자리', () => {
    assert.equal(format.mib(109521912), '104.4');
  });

  test('fps는 소수 첫째 자리', () => {
    assert.equal(format.fps(42.564246), '42.6');
  });

  test('값이 없으면 대시', () => {
    assert.equal(format.count(undefined), '–');
    assert.equal(format.seconds(null), '–');
  });
});

describe('floorVerdict (회전 하한: 평균 50 fps 이상, p95 33 ms 이하)', () => {
  test('둘 다 지키면 넘는다', () => {
    assert.equal(floorVerdict({ avgFps: 50.6, p95_ms: 25.2 }), '✓');
  });

  test('경계값은 넘는 것으로 본다', () => {
    assert.equal(floorVerdict({ avgFps: 50, p95_ms: 33 }), '✓');
  });

  test('평균이 모자라면 못 넘는다', () => {
    assert.equal(floorVerdict({ avgFps: 49.5, p95_ms: 25.1 }), '✗');
  });

  test('p95가 넘치면 못 넘는다', () => {
    assert.equal(floorVerdict({ avgFps: 60, p95_ms: 33.4 }), '✗');
  });
});

describe('renderTable', () => {
  const def = {
    title: '시험 표',
    columns: [
      { head: '그리기 호출', machine: false, cell: ({ a }) => format.count(a.renderer.calls) },
      { head: '평균 ms', machine: true, cell: ({ a }) => format.ms2(a.rotation.avg_ms) },
    ],
    rows: [
      { label: '기본', refs: { a: ['runs-phase3.json', 'frame-fit'] } },
      { label: 'naive', fixed: ['214,594', '측정 불가'] },
    ],
  };
  const lines = [line('runs-phase3.json', 'frame-fit', { renderer: { calls: 410 }, rotation: { avg_ms: 4.6449 } })];

  test('제목, 머리줄, 구분줄, 행을 마크다운 표로 쓴다', () => {
    const out = renderTable(def, lines).split('\n');
    assert.equal(out[0], '#### 시험 표');
    assert.equal(out[2], '| 설정 | ◇ 그리기 호출 | ◆ 평균 ms | 측정 줄 |');
    assert.equal(out[3], '|---|---|---|---|');
    assert.equal(out[4], '| 기본 | 410 | 4.64 | `phase3/frame-fit` |');
  });

  test('고정 행은 측정 줄 대신 대시를 쓴다', () => {
    const out = renderTable(def, lines).split('\n');
    assert.equal(out[5], '| naive | 214,594 | 측정 불가 | – |');
  });
});

describe('실제 결과 파일과 README', async () => {
  const results = parseResults(await readFile(join(ROOT, 'docs', 'perf', 'results.jsonl'), 'utf8'));

  test('모든 표의 행이 results.jsonl의 중앙값 줄을 찾는다', () => {
    assert.doesNotThrow(() => renderTables(results));
  });

  test('기법 11개가 표의 행에 모두 나온다', () => {
    const out = renderTables(results);
    for (const id of ['naive', 'merge', 'chunk', 'lod', 'worker', 'stream', 'codec', 'shadow', 'ao', 'dpr', 'glass']) {
      assert.match(out, new RegExp(`^\\| [^|]*\`${id}\``, 'm'), id);
    }
  });

  test('알려진 값이 표에 그대로 나온다 (merge 그리기 호출, Pages 회전)', () => {
    const out = renderTables(results);
    assert.match(out, /^\| `merge`[^\n]*\| 14 \/ 14 \|/m);
    assert.match(out, /^\| Pages[^\n]*\| 42\.6 \| 25\.1 \| ✗ \|/m);
  });

  test('README에 스크립트 출력이 그대로 들어 있다', async () => {
    const readme = await readFile(join(ROOT, 'README.md'), 'utf8');
    assert.equal(readmeHasTables(readme, renderTables(results)), true);
  });
});
