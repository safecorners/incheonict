// 지역 설정(regions/<id>.json): 지역마다 다른 값(AOI, 버퍼, 투영 원점, 첫 화면 초점, 출력 이름)을 한 곳에 둔다.
// 수집·정제·빌드는 --region <id>로 지역을 고른다. 정제 결과는 maps/processed/<id>/에 둔다.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { ROOT } from './common.mjs';

const REGIONS_DIR = join(ROOT, 'regions');
// 인천 내륙 설정(Task 5)이 생기면 기본값을 incheon으로 바꾼다(SPEC-incheon-perf «지역 설정»).
export const DEFAULT_REGION = 'namdong';

async function knownRegions() {
  return (await readdir(REGIONS_DIR)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
}

export async function loadRegion(id) {
  const known = await knownRegions();
  if (!known.includes(id)) throw new Error(`알 수 없는 지역: ${id} (가능: ${known.join(', ')})`);
  return JSON.parse(await readFile(join(REGIONS_DIR, `${id}.json`), 'utf8'));
}

export const processedDir = (region) => join(ROOT, 'maps', 'processed', region.id);
export const outputPath = (region) => join(ROOT, 'dist', region.output);

// 인자 목록에서 --region <id> 또는 --region=<id>를 떼어 낸다.
export function parseRegionArgs(args) {
  const rest = [];
  let region = DEFAULT_REGION;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--region=')) region = a.slice('--region='.length);
    else if (a === '--region') {
      region = args[++i];
      if (!region || region.startsWith('--')) throw new Error('--region 뒤에 지역 이름이 필요합니다');
    } else rest.push(a);
  }
  return { region, rest };
}
