// GitHub Pages 배포: 빌드 → verify → gh-pages 브랜치(git worktree)에 index.html(+ variants/*.html) 커밋 → (--push) 올리기.
//   node scripts/deploy.mjs [--region namdong]          # gh-pages에 커밋만 한다(올리지 않음)
//   node scripts/deploy.mjs [--region namdong] --push   # 커밋 뒤 origin/gh-pages로 올린다
// 원본 SHP가 저장소에 없어 CI에서 빌드할 수 없으므로, 로컬에서 빌드하고 검증을 통과한 결과물만 올린다(SPEC-incheon-perf 6).
// 배포 커밋에는 빌드에 쓴 소스 커밋을 적는다. 커밋하지 않은 변경으로 만든 빌드는 소스를 찾아갈 수 없어 올리지 않는다.
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { ROOT, runMain } from './lib/common.mjs';
import { loadRegion, parseRegionArgs, outputPath } from './lib/region.mjs';
import { verifyHtml, repoFileProblems } from './verify.mjs';

export const PAGES_BRANCH = 'gh-pages';

export function pagesFiles(mainPath, variantPaths) {
  return [
    { from: mainPath, to: 'index.html' },
    ...variantPaths.map((p) => ({ from: p, to: `variants/${p.split('/').at(-1)}` })),
  ];
}

export const deployMessage = (build) => `deploy: ${build.region} 빌드 (소스 ${build.commit})`;

function buildInfo(html) {
  const m = /<meta name="build" content="([^"]*)">/.exec(html);
  if (!m) throw new Error('빌드 결과에 <meta name="build">가 없습니다. scripts/build.mjs로 다시 빌드하세요');
  return JSON.parse(m[1].replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}

// steps: build, readOutputs, verify, sourceOnRemote, publish, push — 테스트에서 바꿔 끼운다.
export async function deploy({ region, push, steps }) {
  await steps.build(region);
  const outputs = await steps.readOutputs(region);
  const problems = [];
  for (const { from, html } of outputs) for (const p of await steps.verify(html)) problems.push(`${relative(ROOT, from) || from}: ${p}`);
  if (problems.length) throw new Error(`검증 실패, 배포하지 않습니다\n${problems.map((p) => `  - ${p}`).join('\n')}`);

  const build = buildInfo(outputs[0].html);
  if (build.dirty) throw new Error(`커밋하지 않은 변경으로 만든 빌드입니다(소스 ${build.commit.slice(0, 7)}). 커밋한 뒤 다시 배포하세요`);
  if (push && !(await steps.sourceOnRemote(build.commit))) {
    throw new Error(`소스 커밋 ${build.commit.slice(0, 7)}이 원격에 없습니다. 공개 버전에서 소스를 찾아갈 수 있도록 먼저 push하세요`);
  }
  const files = pagesFiles(outputs[0].from, outputs.slice(1).map((o) => o.from));
  const message = deployMessage(build);
  await steps.publish(files, message);
  if (push) await steps.push();
  return { build, files, message, pushed: push };
}

// ---- 실제 단계 ----

// stdio를 'ignore'나 'inherit'로 주면 출력이 null이다.
const git = (args, opts = {}) => (execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', ...opts }) ?? '').trim();
export const gitOk = (args) => {
  try { git(args, { stdio: 'ignore' }); return true; } catch { return false; }
};

const realSteps = {
  build: (region) => execFileSync(process.execPath, [join(ROOT, 'scripts', 'build.mjs'), '--region', region.id], { cwd: ROOT, stdio: 'inherit' }),
  async readOutputs(region) {
    const variantsDir = join(ROOT, 'dist', 'variants');
    const variants = existsSync(variantsDir) ? (await readdir(variantsDir)).filter((f) => f.endsWith('.html')).sort().map((f) => join(variantsDir, f)) : [];
    return Promise.all([outputPath(region), ...variants].map(async (from) => ({ from, html: await readFile(from, 'utf8') })));
  },
  async verify(html) {
    return [...verifyHtml(html).problems, ...await repoFileProblems()];
  },
  sourceOnRemote(commit) {
    git(['fetch', '--quiet', 'origin']);
    return git(['branch', '-r', '--contains', commit]).length > 0;
  },
  async publish(files, message) {
    const dir = await mkdtemp(join(tmpdir(), 'gh-pages-'));
    await rm(dir, { recursive: true });
    if (gitOk(['rev-parse', '--verify', '--quiet', `refs/heads/${PAGES_BRANCH}`])) git(['worktree', 'add', dir, PAGES_BRANCH]);
    else if (gitOk(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${PAGES_BRANCH}`])) git(['worktree', 'add', '-b', PAGES_BRANCH, dir, `origin/${PAGES_BRANCH}`]);
    else git(['worktree', 'add', '--orphan', '-b', PAGES_BRANCH, dir]);
    try {
      await rm(join(dir, 'index.html'), { force: true });
      await rm(join(dir, 'variants'), { recursive: true, force: true });
      for (const { from, to } of files) {
        await mkdir(dirname(join(dir, to)), { recursive: true });
        await copyFile(from, join(dir, to));
      }
      await writeFile(join(dir, '.nojekyll'), ''); // Jekyll 처리 없이 파일 그대로 낸다
      git(['-C', dir, 'add', '-A']);
      if (git(['-C', dir, 'status', '--porcelain'])) {
        git(['-C', dir, 'commit', '-q', '-m', message]);
        console.log(`✓ ${PAGES_BRANCH}에 커밋: ${message}`);
      } else console.log(`= ${PAGES_BRANCH}에 바뀐 파일이 없습니다`);
    } finally {
      git(['worktree', 'remove', '--force', dir]);
    }
  },
  push: () => git(['push', 'origin', `${PAGES_BRANCH}:${PAGES_BRANCH}`], { stdio: 'inherit' }),
};

async function main(args) {
  const { region: id, rest } = parseRegionArgs(args);
  for (const a of rest) if (a !== '--push') throw new Error(`알 수 없는 옵션: ${a} (가능: --region <지역>, --push)`);
  const push = rest.includes('--push');
  const r = await deploy({ region: await loadRegion(id), push, steps: realSteps });
  console.log(`파일: ${r.files.map((f) => f.to).join(', ')}`);
  console.log(push ? `✓ origin/${PAGES_BRANCH}에 올렸습니다` : `올리지 않았습니다. 확인 후 --push로 다시 실행하세요`);
}

if (import.meta.main) runMain(main);
