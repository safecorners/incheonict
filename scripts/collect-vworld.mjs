// 브이월드 수집 진입점.
//   node scripts/collect-vworld.mjs buildings   # 사람이 받은 SHP 세트가 있는지 확인하고 manifest에 기록
//   node scripts/collect-vworld.mjs             # 전체
import { stat, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { ROOT, runMain, writeManifestEntry, readManifestEntry, appendProcessLog, nowKst } from './lib/common.mjs';
import { parsePrj } from './lib/shp.mjs';
import { SHP_DIR, SHP_BASE, checkShpSet } from './process/buildings.mjs';

async function collectBuildings() {
  const { names, missing } = checkShpSet(SHP_DIR, SHP_BASE);
  if (missing.length) {
    throw new Error(`브이월드 SHP 파일이 없습니다: ${missing.join(', ')}. 브이월드에 로그인해 GIS건물통합정보(인천)를 받아 ${relative(ROOT, SHP_DIR)}/에 넣으세요 (maps/raw/manual/README.md).`);
  }
  const files = [];
  for (const name of names) {
    const s = await stat(join(SHP_DIR, name));
    files.push({ file: relative(ROOT, join(SHP_DIR, name)), bytes: s.size, modifiedAt: nowKst(s.mtime) });
  }
  const prj = parsePrj(await readFile(join(SHP_DIR, `${SHP_BASE}.prj`), 'utf8'));
  const previous = await readManifestEntry('buildings');
  const entry = {
    ...previous,
    id: 'buildings',
    source: '브이월드 GIS건물통합정보 (국토교통부), 인천 SHP',
    dataset: SHP_BASE,
    method: 'manual-download (브이월드 로그인 필요, 사람이 받아 배치)',
    crs: `EPSG:${prj.epsg}`,
    fetchedAt: previous?.fetchedAt ?? nowKst(),
    checkedAt: nowKst(),
    rawFiles: files.map((f) => f.file),
    files,
    gitignored: true,
  };
  await writeManifestEntry(entry);
  const lines = [`SHP 세트 4개 확인: ${files.map((f) => `${f.file.split('/').pop()} ${(f.bytes / 1024 / 1024).toFixed(1)} MiB`).join(', ')}`, `좌표계 .prj → EPSG:${prj.epsg}`];
  await appendProcessLog('브이월드 수집: buildings (수동 SHP 확인)', lines);
  return lines;
}

const STEPS = { buildings: collectBuildings };

runMain(async (args) => {
  const names = args.length ? args : Object.keys(STEPS);
  for (const name of names) {
    const step = STEPS[name];
    if (!step) throw new Error(`알 수 없는 수집 단계: ${name} (가능: ${Object.keys(STEPS).join(', ')})`);
    console.log(`… ${name}`);
    for (const line of await step()) console.log(`  ${line}`);
  }
});
