import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { ROOT, runMain } from './lib/common.mjs';
import { loadRegion, parseRegionArgs, outputPath } from './lib/region.mjs';
import { verifyHtml, repoFileProblems } from './verify.mjs';
import { PUBLISHED_VARIANTS, variantOutputPath } from './build.mjs';
import { buildInfo } from './lib/build-info.mjs';

export const PAGES_BRANCH = 'gh-pages';
export const GITHUB_FILE_LIMIT_BYTES = 100 * 1024 * 1024;

export const regionOutputs = (region) => [
  { from: outputPath(region), variant: null },
  ...PUBLISHED_VARIANTS.map((variant) => ({ from: variantOutputPath(region, variant), variant })),
];

const fmtLimit = (bytes) => (bytes >= 1024 * 1024 ? `${bytes / 1024 / 1024} MiB` : `${bytes} B`);

export function pagesFiles(mainPath, variantPaths) {
  return [
    { from: mainPath, to: 'index.html' },
    ...variantPaths.map((p) => ({ from: p, to: `variants/${p.split('/').at(-1)}` })),
  ];
}

export const deployMessage = (build) => `deploy: ${build.region} 빌드 (소스 ${build.commit})`;

function oversizedProblems(outputs, limit) {
  return outputs
    .filter(({ html }) => Buffer.byteLength(html) > limit)
    .map(({ from, html }) => `${relative(ROOT, from) || from}: ${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MiB가 GitHub 파일 한도 ${fmtLimit(limit)}를 넘습니다`);
}

function staleVariantProblems(outputs, main) {
  return outputs.slice(1).flatMap(({ from, html }) => {
    const b = buildInfo(html);
    return b.commit === main.commit && b.dirty === main.dirty && b.region === main.region ? [] : [`${relative(ROOT, from) || from}: 본 빌드(${main.commit.slice(0, 7)})와 다른 빌드입니다(${String(b.commit).slice(0, 7)}, ${b.region})`];
  });
}

function wrongVariantProblems(outputs) {
  return outputs.flatMap(({ from, html, variant = null }) => {
    const built = buildInfo(html).variant ?? null;
    return built === variant ? [] : [`${relative(ROOT, from) || from}: 변형 ${built}로 만든 빌드인데 이 자리는 ${variant}입니다`];
  });
}

export async function deploy({ region, push, steps, fileLimitBytes = GITHUB_FILE_LIMIT_BYTES }) {
  await steps.build(region);
  const outputs = await steps.readOutputs(region);
  const problems = [];
  for (const { from, html } of outputs) for (const p of await steps.verify(html)) problems.push(`${relative(ROOT, from) || from}: ${p}`);
  if (problems.length) throw new Error(`검증 실패, 배포하지 않습니다\n${problems.map((p) => `  - ${p}`).join('\n')}`);

  const build = buildInfo(outputs[0].html);
  const mismatched = [...staleVariantProblems(outputs, build), ...wrongVariantProblems(outputs), ...oversizedProblems(outputs, fileLimitBytes)];
  if (mismatched.length) throw new Error(`올릴 수 없는 파일이 있습니다\n${mismatched.map((p) => `  - ${p}`).join('\n')}`);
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

const git = (args, opts = {}) => (execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', ...opts }) ?? '').trim();
export const gitOk = (args) => {
  try { git(args, { stdio: 'ignore' }); return true; } catch { return false; }
};

const realSteps = {
  build(region) {
    const build = (extra) => execFileSync(process.execPath, [join(ROOT, 'scripts', 'build.mjs'), '--region', region.id, ...extra], { cwd: ROOT, stdio: 'inherit' });
    build([]);
    for (const variant of PUBLISHED_VARIANTS) build(['--variant', variant]);
  },
  async readOutputs(region) {
    return Promise.all(regionOutputs(region).map(async ({ from, variant }) => ({ from, variant, html: await readFile(from, 'utf8') })));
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
      await writeFile(join(dir, '.nojekyll'), '');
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

export function parseDeployArgs(args) {
  if (!args.some((a) => a === '--region' || a.startsWith('--region='))) {
    throw new Error('배포는 공개 게시라 지역을 꼭 적어야 합니다: node scripts/deploy.mjs --region <지역> [--push]');
  }
  const { region, rest } = parseRegionArgs(args);
  for (const a of rest) if (a !== '--push') throw new Error(`알 수 없는 옵션: ${a} (가능: --region <지역>, --push)`);
  return { region, push: rest.includes('--push') };
}

async function main(args) {
  const { region: id, push } = parseDeployArgs(args);
  const r = await deploy({ region: await loadRegion(id), push, steps: realSteps });
  console.log(`파일: ${r.files.map((f) => f.to).join(', ')}`);
  console.log(push ? `✓ origin/${PAGES_BRANCH}에 올렸습니다` : `올리지 않았습니다. 확인 후 --push로 다시 실행하세요`);
}

if (import.meta.main) runMain(main);
