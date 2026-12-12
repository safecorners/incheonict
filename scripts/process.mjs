// 정제 진입점: maps/raw → maps/processed
//   node scripts/process.mjs        # 전체
//   node scripts/process.mjs osm    # 하나만
import { runMain } from './lib/common.mjs';
import { processOsm } from './process/osm.mjs';
import { processHydrants } from './process/hydrants.mjs';
import { processSchoolzones } from './process/schoolzones.mjs';
import { processStations } from './process/stations.mjs';
import { processBuildings } from './process/buildings.mjs';

const STEPS = { osm: processOsm, hydrants: processHydrants, schoolzones: processSchoolzones, stations: processStations, buildings: processBuildings };

runMain(async (args) => {
  const names = args.length ? args : Object.keys(STEPS);
  for (const name of names) {
    const step = STEPS[name];
    if (!step) throw new Error(`알 수 없는 정제 단계: ${name} (가능: ${Object.keys(STEPS).join(', ')})`);
    console.log(`… ${name} 정제`);
    for (const line of await step()) console.log(`  ${line}`);
  }
});
