import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
const ruleBody = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return html.match(new RegExp(`(?:^|[\\s}])${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? null;
};

describe('index.html (단계 0 화면과 완성 전환)', () => {
  test('제목은 클릭을 받지 않아 그 위에서 끌어도 지도가 돈다', () => {
    assert.match(ruleBody('#title') ?? '', /pointer-events:\s*none/);
  });

  test('제목 안 링크는 클릭을 받는다', () => {
    assert.match(ruleBody('#title a') ?? '', /pointer-events:\s*auto/);
    assert.match(html.match(/<header[^>]*id="title"[\s\S]*?<\/header>/)?.[0] ?? '', /<a href="https:\/\/github\.com\/safecorners\/incheonict"/);
  });

  test('레이어 패널은 제목과 한 열에 있어 제목 높이가 바뀌어도 겹치지 않는다', () => {
    const column = html.match(/<div id="left-column"[^>]*>([\s\S]*?)<\/div>\s*<section id="techniques"/)?.[1] ?? '';
    assert.match(column, /<header id="title"[\s\S]*<\/header>\s*<section id="layers"/);
    assert.match(ruleBody('#left-column') ?? '', /display:\s*flex/);
    assert.doesNotMatch(ruleBody('#layers') ?? '', /\btop:/);
  });

  test('모눈종이는 완성(finished) 상태에서 사라진다', () => {
    assert.match(ruleBody('#map.finished::before') ?? '', /opacity:\s*0/);
  });

  test('로딩 줄에는 글과 막대가 있다 (부트스트랩이 채운다)', () => {
    assert.match(html, /id="progress"/);
    assert.match(html, /id="progress-bar"/);
  });
});
