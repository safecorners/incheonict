import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildCredits, SOURCE_ORDER } from '../scripts/lib/credits.mjs';
import { prepareData } from '../scripts/build.mjs';
import { regionView } from '../scripts/lib/common.mjs';

const manifest = JSON.parse(readFileSync(new URL('../maps/manifest.json', import.meta.url), 'utf8'));
const INCHEON = JSON.parse(readFileSync(new URL('../regions/incheon.json', import.meta.url), 'utf8'));
const entry = (id) => regionView(manifest.sources.find((s) => s.id === id), 'incheon');

describe('buildCredits (실제 manifest, 인천)', () => {
  const credits = buildCredits(manifest, INCHEON);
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
    const bases = [q.boundary, ...[q.roads].flat(), ...q.water].map((part) => part.osmBase).sort();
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

  test('필수 표기: ⓒ 브이월드, OSM 기여자', () => {
    const text = JSON.stringify(credits);
    assert.match(text, /ⓒ 브이월드/);
    assert.match(text, /© OpenStreetMap contributors/);
  });

  test('건물 출처에 근거 데이터셋 번호(공공데이터포털 15029175)와 이용허락범위가 있다', () => {
    assert.match(byId.buildings.source, /공공데이터포털 15029175/);
    assert.match(byId.buildings.source, /이용허락범위 제한 없음/);
  });
});

describe('buildCredits (잘못된 manifest)', () => {
  test('소스가 빠지면 조용히 넘어가지 않고 실패한다', () => {
    const broken = { sources: manifest.sources.filter((s) => s.id !== 'centers') };
    assert.throws(() => buildCredits(broken, INCHEON), /centers/);
  });

  test('그 지역 정제 기록이 없어 기준일을 못 정하면 실패한다', () => {
    assert.throws(() => buildCredits(manifest, { id: 'nowhere' }), /기준일/);
  });
});

describe('buildCredits (지역별 기록)', () => {
  test('지역마다 그 지역 정제 기록의 기준일을 쓴다', () => {
    const copyIncheonAs = (id, patchBuildings) => ({
      sources: manifest.sources.map((s) => (s.regions ? { ...s, regions: { ...s.regions, [id]: { ...s.regions.incheon, ...(s.id === 'buildings' ? patchBuildings : {}) } } } : s)),
    });
    const both = copyIncheonAs('other', { referenceDate: '2020-01-02' });
    assert.equal(buildCredits(both, { id: 'other' }).sources.find((s) => s.id === 'buildings').referenceDate, '2020-01-02');
    assert.equal(buildCredits(both, INCHEON).sources.find((s) => s.id === 'buildings').referenceDate, entry('buildings').referenceDate);
  });

  test('지역 설정의 creditNotes가 소스 주석이 된다 (없으면 주석 없음)', () => {
    const withNote = buildCredits(manifest, { id: 'incheon', creditNotes: { buildings: '메모' } });
    assert.equal(withNote.sources.find((s) => s.id === 'buildings').note, '메모');
    const without = buildCredits(manifest, { id: 'incheon' });
    assert.equal(without.sources.find((s) => s.id === 'buildings').note, undefined);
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
    const block = prepareData(d, { region: INCHEON }).blocks.find(([id]) => id === 'data-credits');
    assert.ok(block);
    assert.deepEqual(block[1], buildCredits(manifest, INCHEON));
  });
});

const ORTHO_LINE = '정사영상: 국토지리정보원 (2025 촬영, 25 cm), 공공데이터포털 15059919 (이용허락범위 제한 없음)';
const creditLines = (credits) => credits.sources.map((s) => `${s.data}: ${s.source}`);

describe('정사영상 출처 (roof-color 변형만)', () => {
  test('ortho를 켜면 출처 목록에 정사영상 줄이 위성 앞에 들어간다', () => {
    const credits = buildCredits(manifest, INCHEON, { ortho: true });
    assert.ok(creditLines(credits).includes(ORTHO_LINE));
    assert.deepEqual(credits.sources.map((s) => s.id), [...SOURCE_ORDER.filter((id) => id !== 'satellite'), 'ortho', 'satellite']);
    const ortho = credits.sources.find((s) => s.id === 'ortho');
    assert.equal(ortho.included, true);
    assert.equal(ortho.captureYear, entry('roofColors').captureYear);
    assert.equal(ortho.mark, '국토지리정보원');
  });

  test('기본은 정사영상 줄이 없고 지금과 같다', () => {
    const credits = buildCredits(manifest, INCHEON);
    assert.equal(creditLines(credits).some((line) => line.includes('정사영상') || line.includes('국토지리정보원')), false);
    assert.deepEqual(buildCredits(manifest, INCHEON, { ortho: false }), credits);
  });

  test('manifest에 그 지역 지붕 색 기록(촬영연도)이 없으면 실패한다', () => {
    const broken = { sources: manifest.sources.filter((s) => s.id !== 'roofColors') };
    assert.throws(() => buildCredits(broken, INCHEON, { ortho: true }), /roofColors/);
    assert.doesNotThrow(() => buildCredits(broken, INCHEON));
  });

  test('prepareData: roof-color 변형의 data-credits에만 정사영상 줄이 있다', () => {
    const d = () => ({
      window: { aoiBbox: [0, 0, 1, 1], bbox: [0, 0, 1, 1], origin: { lon: 0.5, lat: 0.5 } }, boundary: {}, water: {},
      roads: { meta: {}, roads: [] }, nodes: { nodes: {} }, hydrants: { meta: {}, hydrants: [] },
      schoolzones: { meta: {}, zones: [] }, stations: { meta: {}, stations: [] }, buildings: { meta: {}, buildings: [] },
      manifest, roofColors: { colors: [] }, groundColors: { meta: { crs: 'EPSG:5186', cell_m: 2, origin: { e: 0, n: 0 }, width: 0, height: 0, classes: [], noData: 255 }, data: '' },
    });
    const creditsOf = (variant) => prepareData(d(), { region: INCHEON, variant }).blocks.find(([id]) => id === 'data-credits')[1];
    assert.ok(creditLines(creditsOf('roof-color')).includes(ORTHO_LINE));
    for (const variant of [null, 'codec-json']) assert.equal(creditLines(creditsOf(variant)).includes(ORTHO_LINE), false, variant);
  });
});

import { creditDateText } from '../src/ui/credits.js';

describe('creditDateText (패널 날짜 문구)', () => {
  test('실은 소스는 기준일과 수집일, 뺀 소스는 싣지 않음과 확인일', () => {
    assert.equal(creditDateText({ included: true, referenceDate: '2026-12-06', fetchedAt: '2026-12-12' }), '기준 2026-12-06 · 수집 2026-12-12');
    assert.equal(creditDateText({ included: false, referenceDate: null, decidedAt: '2026-12-12' }), '싣지 않음 · 확인 2026-12-12');
  });

  test('촬영연도만 있는 소스(정사영상)는 촬영연도를 적는다', () => {
    assert.equal(creditDateText({ included: true, referenceDate: null, captureYear: 2025 }), '촬영 2025');
  });

  test('기준일과 수집일이 같으면 한 번만 적는다', () => {
    assert.equal(creditDateText({ included: true, referenceDate: '2026-12-12', fetchedAt: '2026-12-12' }), '기준 2026-12-12');
  });
});

import { creditDateSpan, creditSummaryText } from '../src/ui/credits.js';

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
    assert.match(creditDateSpan(buildCredits(manifest, INCHEON).sources), /^\d{4}-\d{2}-\d{2}~\d{4}-\d{2}-\d{2}$/);
  });
});

describe('creditSummaryText (출처 접힌 줄)', () => {
  const sources = buildCredits(manifest, INCHEON).sources;

  test('OSM, 브이월드, 공공데이터포털 표기와 기준 기간을 한 줄에 담는다', () => {
    assert.equal(creditSummaryText(sources), `© OpenStreetMap · ⓒ 브이월드 · 공공데이터포털 · 기준 ${creditDateSpan(sources)}`);
  });

  test('필수 저작권 표기 세 개가 빠지지 않는다', () => {
    const text = creditSummaryText(sources);
    for (const mark of ['© OpenStreetMap', 'ⓒ 브이월드', '공공데이터포털']) assert.ok(text.includes(mark), mark);
  });

  test('정사영상 출처가 있으면 접힌 줄에 «국토지리정보원»을 더하고, 기준 기간은 그대로다', () => {
    const withOrtho = buildCredits(manifest, INCHEON, { ortho: true }).sources;
    assert.equal(creditSummaryText(withOrtho), `© OpenStreetMap · ⓒ 브이월드 · 공공데이터포털 · 국토지리정보원 · 기준 ${creditDateSpan(sources)}`);
    assert.equal(creditDateSpan(withOrtho), creditDateSpan(sources));
    assert.equal(creditSummaryText(sources).includes('국토지리정보원'), false);
  });

  test('기준일이 없으면 기준 부분만 뺀다', () => {
    assert.equal(creditSummaryText([]), '© OpenStreetMap · ⓒ 브이월드 · 공공데이터포털');
  });
});
