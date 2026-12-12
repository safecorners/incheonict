import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { ROOT } from './common.mjs';
import { aoiFromBoundary } from '../../src/geo/aoi.js';

const REGIONS_DIR = join(ROOT, 'regions');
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

const readProcessed = async (region, name) => JSON.parse(await readFile(join(processedDir(region), name), 'utf8'));

export async function regionArea(region) {
  if (region.clipTo === 'aoi') return aoiFromBoundary(await readProcessed(region, 'boundary.json')).contains;
  return (await readProcessed(region, 'window.json')).bbox;
}
