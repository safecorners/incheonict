import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildCredits, SOURCE_ORDER } from '../scripts/lib/credits.mjs';
import { prepareData } from '../scripts/build.mjs';

const manifest = JSON.parse(readFileSync(new URL('../maps/manifest.json', import.meta.url), 'utf8'));
const entry = (id) => manifest.sources.find((s) => s.id === id);

describe('buildCredits (실제 manifest)', () => {
  const credits = buildCredits(manifest);
  const byId = Object.fromEntries(credits.sources.map((s) => [s.id, s]));

  test('7개 소스가 정해진 순서로 모두 있다', () => {
    assert.deepEqual(credits.sources.map((s) => s.id), SOURCE_ORDER);
    assert.equal(SOURCE_ORDER.length, 7);
    assert.deepEqual([...SOURCE_ORDER].sort(), ['buildings', 'centers', 'hydrants', 'osm', 'satellite', 'schoolzones', 'stations']);
  });

  test('단일 기준일(odcloud 2종, 건물)은 manifest의 referenceDate 그대로다', () => {
    for (const id of ['stations', 'centers', 'buildings']) assert.equal(byId[id].referenceDate, entry(id).referenceDate, id);
  });

  test('표준데이터는 manifest referenceDates의 최솟값~최댓값(하나면 그 날짜)이다', () => {
    for (const id of ['hydrants', 'schoolzones']) {
      const dates = [...entry(id).referenceDates].sort();
      const expected = dates.length === 1 ? dates[0] : `${dates[0]}~${dates.at(-1)}`;
      assert.equal(byId[id].referenceDate, expected, id);
    }
  });

  test('OSM 기준일은 manifest에 기록된 Overpass osmBase 중 가장 늦은 날짜다', () => {
    const q = entry('osm').queries;
    const bases = [q.boundary.osmBase, q.roads.osmBase, ...q.water.map((w) => w.osmBase)].sort();
    assert.equal(byId.osm.referenceDate, bases.at(-1).slice(0, 10));
  });

  test('수집일은 manifest fetchedAt의 날짜다', () => {
    for (const id of ['osm', 'hydrants', 'schoolzones', 'stations', 'centers', 'buildings']) {
      assert.equal(byId[id].fetchedAt, entry(id).fetchedAt.slice(0, 10), id);
    }
  });

  test('위성은 싣지 않았다고 근거(약관 조항)와 함께 표시한다', () => {
    assert.equal(byId.satellite.included, false);
    assert.match(byId.satellite.note, /제19조/);
    assert.equal(byId.satellite.decidedAt, entry('satellite').decision.decidedAt);
    assert.ok(SOURCE_ORDER.filter((id) => id !== 'satellite').every((id) => byId[id].included === true));
  });

  test('필수 표기: ⓒ 브이월드, OSM 기여자, 시흥시 건물 없음', () => {
    const text = JSON.stringify(credits);
    assert.match(text, /ⓒ 브이월드/);
    assert.match(text, /© OpenStreetMap contributors/);
    assert.match(byId.buildings.note, /시흥시\(경기\) 구역은 건물 없음/);
  });
});

describe('buildCredits (잘못된 manifest)', () => {
  test('소스가 빠지면 조용히 넘어가지 않고 실패한다', () => {
    const broken = { sources: manifest.sources.filter((s) => s.id !== 'centers') };
    assert.throws(() => buildCredits(broken), /centers/);
  });
});

describe('prepareData + manifest', () => {
  test('manifest를 넘기면 data-credits 블록이 생긴다', () => {
    const d = {
      window: { aoiBbox: [0, 0, 1, 1], bbox: [0, 0, 1, 1], origin: { lon: 0.5, lat: 0.5 } }, boundary: {}, water: {},
      roads: { meta: {}, roads: [] }, nodes: { nodes: {} }, hydrants: { meta: {}, hydrants: [] },
      schoolzones: { meta: {}, zones: [] }, stations: { meta: {}, stations: [] }, buildings: { meta: {}, buildings: [] },
      manifest,
    };
    const block = prepareData(d).blocks.find(([id]) => id === 'data-credits');
    assert.ok(block);
    assert.deepEqual(block[1], buildCredits(manifest));
  });
});

import { creditDateText } from '../src/ui/credits.js';

describe('creditDateText (패널 날짜 문구)', () => {
  test('실은 소스는 기준일과 수집일, 뺀 소스는 싣지 않음과 확인일', () => {
    assert.equal(creditDateText({ included: true, referenceDate: '2026-12-06', fetchedAt: '2026-12-12' }), '기준 2026-12-06 · 수집 2026-12-12');
    assert.equal(creditDateText({ included: false, referenceDate: null, decidedAt: '2026-12-12' }), '싣지 않음 · 확인 2026-12-12');
  });

  test('기준일과 수집일이 같으면 한 번만 적는다', () => {
    assert.equal(creditDateText({ included: true, referenceDate: '2026-12-12', fetchedAt: '2026-12-12' }), '기준 2026-12-12');
  });
});

import { creditDateSpan } from '../src/ui/credits.js';

describe('creditDateSpan (접힌 줄의 기준일 범위)', () => {
  test('실은 소스 기준일(범위 포함)의 가장 이른 날~가장 늦은 날', () => {
    const span = creditDateSpan([
      { included: true, referenceDate: '2026-12-06' },
      { included: true, referenceDate: '2025-12-30~2026-10-31' },
      { included: true, referenceDate: '2024-02-07' },
      { included: false, referenceDate: null },
    ]);
    assert.equal(span, '2024-02-07~2026-12-06');
  });

  test('실제 manifest로 만든 출처에서도 계산된다', () => {
    assert.match(creditDateSpan(buildCredits(manifest).sources), /^\d{4}-\d{2}-\d{2}~\d{4}-\d{2}-\d{2}$/);
  });
});
