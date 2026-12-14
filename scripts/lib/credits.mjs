import { regionView } from './common.mjs';

export const SOURCE_ORDER = ['osm', 'buildings', 'hydrants', 'stations', 'centers', 'schoolzones', 'satellite'];

const day = (iso) => (iso ? String(iso).slice(0, 10) : null);
const range = (dates) => {
  if (!dates?.length) return null;
  const d = [...dates].sort();
  return d.length === 1 ? d[0] : `${d[0]}~${d.at(-1)}`;
};

const TEXT = {
  osm: {
    data: '구 경계·도로·수계',
    source: '© OpenStreetMap contributors (ODbL), Overpass API',
    referenceDate: (e) => {
      const q = e.queries ?? {};
      const bases = [q.boundary, ...[q.roads ?? []].flat(), ...(q.water ?? [])].map((part) => part?.osmBase).filter(Boolean).sort();
      return day(bases.at(-1));
    },
  },
  buildings: {
    data: '3D 건물',
    source: '국토교통부 GIS건물통합정보 (ⓒ 브이월드), 인천 SHP · 공공데이터포털 15029175 (이용허락범위 제한 없음)',
    referenceDate: (e) => e.referenceDate,
  },
  hydrants: {
    data: '소화전·급수탑',
    source: '소방청 전국소방용수시설표준데이터 (data.go.kr)',
    referenceDate: (e) => range(e.referenceDates),
  },
  stations: {
    data: '소방서·안전센터 위치',
    source: '소방청 전국소방서 좌표현황 (data.go.kr)',
    referenceDate: (e) => e.referenceDate,
  },
  centers: {
    data: '안전센터 배치 차량',
    source: '인천광역시 119안전센터 위치 (data.go.kr)',
    referenceDate: (e) => e.referenceDate,
    note: '남동소방서 산하 4곳(간석·만수·구월·담방)은 차량 정보 없음',
  },
  schoolzones: {
    data: '어린이보호구역',
    source: '전국어린이보호구역표준데이터 (data.go.kr)',
    referenceDate: (e) => range(e.referenceDates),
    note: '반경 300 m는 표시용 기본값',
  },
  satellite: {
    data: '위성사진',
    source: '브이월드 위성지도 (ⓒ 브이월드)',
    referenceDate: () => null,
    note: '브이월드 이용약관 제19조(무단 저장·재배포 금지)에 따라 싣지 않음',
  },
};

const ORTHO_MANIFEST_ID = 'roofColors';

function orthoCredit(manifestEntry, region) {
  const captureYear = manifestEntry?.captureYear;
  if (!captureYear) throw new Error(`manifest의 ${ORTHO_MANIFEST_ID} 항목에 ${region.id} 지역 촬영연도가 없습니다 (node scripts/process.mjs --region ${region.id} roofcolors 먼저 실행)`);
  return {
    id: 'ortho',
    data: '정사영상',
    source: `국토지리정보원 (${captureYear} 촬영, 25 cm), 공공데이터포털 15059919 (이용허락범위 제한 없음)`,
    included: true,
    referenceDate: null,
    captureYear,
    mark: '국토지리정보원',
  };
}

const beforeSatellite = (sources, extra) => {
  const at = sources.findIndex((s) => s.id === 'satellite');
  return [...sources.slice(0, at), extra, ...sources.slice(at)];
};

export function buildCredits(manifest, region, { ortho = false } = {}) {
  const byId = new Map((manifest.sources ?? []).map((s) => [s.id, regionView(s, region.id)]));
  const notes = Object.fromEntries(SOURCE_ORDER.map((id) => [id, region.creditNotes?.[id] ?? TEXT[id].note]));
  const missing = SOURCE_ORDER.filter((id) => !byId.has(id));
  if (missing.length) throw new Error(`manifest에 출처 소스가 없습니다: ${missing.join(', ')}`);

  const sources = SOURCE_ORDER.map((id) => {
    const e = byId.get(id);
    const t = TEXT[id];
    const included = id === 'satellite' ? e.decision?.included === true : true;
    return {
      id,
      data: t.data,
      source: t.source,
      included,
      referenceDate: t.referenceDate(e),
      fetchedAt: day(e.fetchedAt),
      ...(id === 'satellite' ? { decidedAt: e.decision?.decidedAt ?? null } : {}),
      ...(notes[id] ? { note: notes[id] } : {}),
    };
  });
  for (const s of sources) {
    if (s.included && !s.referenceDate) throw new Error(`manifest의 ${s.id} 항목에 ${region.id} 지역 기준일이 없습니다 (정제를 먼저 실행)`);
  }
  if (!ortho) return { sources };
  const orthoEntry = (manifest.sources ?? []).find((s) => s.id === ORTHO_MANIFEST_ID);
  return { sources: beforeSatellite(sources, orthoCredit(orthoEntry && regionView(orthoEntry, region.id), region)) };
}
