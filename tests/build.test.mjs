import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { bundleModules, jsonScript } from '../scripts/build.mjs';

async function project(files) {
  const dir = await mkdtemp(join(tmpdir(), 'namdong-build-'));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(dir, name, '..'), { recursive: true });
    await writeFile(join(dir, name), text);
  }
  return dir;
}

// 번들을 data: URL 모듈로 실제 실행해 본다. 외부(bare) import는 없는 경우만.
const run = (code) => import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

describe('bundleModules', () => {
  test('로컬 import를 풀어 한 모듈로 합치고 실행된다', async () => {
    const dir = await project({
      'src/geo/a.js': 'export const ORIGIN = { lon: 1 };\nexport function twice(x) { return x * 2; }\n',
      'src/layers/b.js': "import { twice as t, ORIGIN } from '../geo/a.js';\nexport function b() { return t(ORIGIN.lon) + 1; }\n",
      'src/app.js': "import { b } from './layers/b.js';\nimport { twice } from './geo/a.js';\nexport const result = b() + twice(10);\n",
    });
    const code = await bundleModules(join(dir, 'src/app.js'));
    const mod = await run(code);
    assert.equal(mod.result, 23);
  });

  test('같은 이름의 최상위 선언이 모듈끼리 충돌하지 않는다', async () => {
    const dir = await project({
      'src/a.js': 'const R = 1;\nexport function a() { return R; }\n',
      'src/b.js': 'const R = 2;\nexport function b() { return R; }\n',
      'src/app.js': "import { a } from './a.js';\nimport { b } from './b.js';\nexport const result = a() * 10 + b();\n",
    });
    const mod = await run(await bundleModules(join(dir, 'src/app.js')));
    assert.equal(mod.result, 12);
  });

  test('bare import(three 등)는 맨 위로 올리고 중복을 없앤다', async () => {
    const dir = await project({
      'src/a.js': "import * as THREE from 'three';\nexport const a = () => THREE;\n",
      'src/app.js': "import * as THREE from 'three';\nimport { OrbitControls } from 'three/addons/controls/OrbitControls.js';\nimport { a } from './a.js';\na(OrbitControls);\n",
    });
    const code = await bundleModules(join(dir, 'src/app.js'));
    const lines = code.split('\n');
    assert.equal(lines.filter((l) => l === "import * as THREE from 'three';").length, 1);
    assert.ok(lines[0].startsWith('import'));
    assert.ok(lines[1].startsWith('import'));
  });
});

describe('jsonScript', () => {
  test('</script>가 들어 있어도 블록을 닫지 않고 JSON으로 되읽힌다', () => {
    const data = { name: '</script><script>alert(1)</script>', s: '<!--' };
    const html = jsonScript('data-x', data);
    assert.equal((html.match(/<\/script>/g) ?? []).length, 1);
    const inner = html.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    assert.deepEqual(JSON.parse(inner), data);
  });
});
