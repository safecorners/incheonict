// 두 정제 폴더를 파일마다 바이트 비교한다. "generatedAt" 값만 비교에서 뺀다(정제할 때마다 바뀌는 시각).
//   node scripts/compare-processed.mjs <기준 폴더> <비교 폴더>
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { runMain } from './lib/common.mjs';

const GENERATED_AT = /"generatedAt":\s*"[^"]*"/g;

export function sameExceptGeneratedAt(a, b) {
  return a.replace(GENERATED_AT, '"generatedAt":""') === b.replace(GENERATED_AT, '"generatedAt":""');
}

async function main([dirA, dirB]) {
  if (!dirA || !dirB) throw new Error('사용법: node scripts/compare-processed.mjs <기준 폴더> <비교 폴더>');
  const filesA = (await readdir(dirA)).filter((f) => f.endsWith('.json')).sort();
  const filesB = (await readdir(dirB)).filter((f) => f.endsWith('.json')).sort();
  const problems = [];
  for (const f of filesA.filter((x) => !filesB.includes(x))) problems.push(`${f}: 비교 폴더에 없음`);
  for (const f of filesB.filter((x) => !filesA.includes(x))) problems.push(`${f}: 기준 폴더에 없음`);
  for (const f of filesA.filter((x) => filesB.includes(x))) {
    const [a, b] = await Promise.all([readFile(join(dirA, f), 'utf8'), readFile(join(dirB, f), 'utf8')]);
    const same = sameExceptGeneratedAt(a, b);
    console.log(`${same ? '✓' : '✖'} ${f} (${Buffer.byteLength(a)} B${same ? '' : ` ↔ ${Buffer.byteLength(b)} B`})`);
    if (!same) problems.push(`${f}: 내용이 다름`);
  }
  if (problems.length) throw new Error(`정제 결과가 다릅니다\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  console.log(`✓ ${filesA.length}개 파일이 generatedAt만 빼고 같습니다`);
}

if (import.meta.main) runMain(main);
