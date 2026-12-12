import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { findComments, hasCommentRules } from '../scripts/lib/comments.mjs';

const repoRoot = join(import.meta.dirname, '..');
const CODE_DIRECTORIES = ['src', 'scripts', 'tests'];

function trackedCodeFiles() {
  const listed = execFileSync('git', ['ls-files', '-z', '--', ...CODE_DIRECTORIES], { cwd: repoRoot, encoding: 'utf8' });
  return listed.split('\0').filter((path) => path && hasCommentRules(path) && existsSync(join(repoRoot, path)));
}

test('src·scripts·tests 코드 파일을 찾는다', () => {
  const files = trackedCodeFiles();
  for (const directory of CODE_DIRECTORIES) {
    assert.ok(files.some((path) => path.startsWith(`${directory}/`)), `${directory}/ 아래 코드 파일이 없다`);
  }
  assert.ok(files.includes('src/index.html'));
});

test('코드에 주석이 없다 (AGENTS.md «코드에 주석을 쓰지 않는다»)', () => {
  const violations = trackedCodeFiles().flatMap((path) =>
    findComments(path, readFileSync(join(repoRoot, path), 'utf8')).map(({ line, text }) => `${path}:${line}: ${text.split('\n')[0]}`),
  );
  assert.deepEqual(violations, [], `주석 ${violations.length}개:\n${violations.join('\n')}`);
});
