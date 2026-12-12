// 출처·기준일 패널 내용을 manifest에서 만든다. 빌드가 결과를 data-credits 블록으로 HTML에 넣는다.
// 날짜를 손으로 적지 않고 manifest에서 읽으므로 다시 수집하면 화면 표기도 함께 바뀐다.

export const SOURCE_ORDER = ['osm', 'buildings', 'hydrants', 'stations', 'centers', 'schoolzones', 'satellite'];

const day = (iso) => (iso ? String(iso).slice(0, 10) : null);
const range = (dates) => {
  const d = [...dates].sort();
  return d.length === 1 ? d[0] : `${d[0]}~${d.at(-1)}`;
};

// 소스별 화면 문구. referenceDate(e)는 manifest 항목에서 기준일을 꺼낸다.
const TEXT = {
  osm: {
    data: '구 경계·도로·수계',
    source: '© OpenStreetMap contributors (ODbL), Overpass API',
    referenceDate: (e) => {
      const q = e.queries ?? {};
      const bases = [q.boundary?.osmBase, q.roads?.osmBase, ...(q.water ?? []).map((w) => w.osmBase)].filter(Boolean).sort();
      return day(bases.at(-1));
    },
  },
  buildings: {
    data: '3D 건물',
    source: '국토교통부 GIS건물통합정보 (ⓒ 브이월드), 인천 SHP',
    referenceDate: (e) => e.referenceDate,
    note: '시흥시(경기) 구역은 건물 없음',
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

export function buildCredits(manifest) {
  const byId = new Map((manifest.sources ?? []).map((s) => [s.id, s]));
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
      ...(t.note ? { note: t.note } : {}),
    };
  });
  for (const s of sources) {
    if (s.included && !s.referenceDate) throw new Error(`manifest의 ${s.id} 항목에 기준일이 없습니다`);
  }
  return { sources };
}
