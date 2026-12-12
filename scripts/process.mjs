// 정제 진입점: maps/raw → maps/processed/<지역>
//   node scripts/process.mjs [--region namdong]        # 전체
//   node scripts/process.mjs [--region namdong] osm    # 하나만
import { runMain } from './lib/common.mjs';
import { loadRegion, parseRegionArgs, processedDir } from './lib/region.mjs';
import { processOsm } from './process/osm.mjs';
import { processHydrants } from './process/hydrants.mjs';
import { processSchoolzones } from './process/schoolzones.mjs';
import { processStations } from './process/stations.mjs';
import { processBuildings } from './process/buildings.mjs';

const STEPS = { osm: processOsm, hydrants: processHydrants, schoolzones: processSchoolzones, stations: processStations, buildings: processBuildings };

runMain(async (args) => {
  const { region: id, rest } = parseRegionArgs(args);
  const region = await loadRegion(id);
  const ctx = { region, dir: processedDir(region) };
  const names = rest.length ? rest : Object.keys(STEPS);
  for (const name of names) {
    if (!STEPS[name]) throw new Error(`알 수 없는 정제 단계: ${name} (가능: ${Object.keys(STEPS).join(', ')})`);
  }
  for (const name of names) {
    console.log(`… ${region.id} ${name} 정제`);
    for (const line of await STEPS[name](ctx)) console.log(`  ${line}`);
  }
});
