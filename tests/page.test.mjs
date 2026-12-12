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

  test('제목·레이어·기법 패널은 한 열에 있어 높이가 바뀌어도 서로 겹치지 않는다', () => {
    const column = html.match(/<div id="left-column"[^>]*>([\s\S]*?)<\/div>\s*<aside id="info"/)?.[1] ?? '';
    assert.match(column, /<header id="title"[\s\S]*<\/header>\s*<section id="layers"[^>]*><\/section>\s*<section id="techniques"/);
    assert.match(ruleBody('#left-column') ?? '', /display:\s*flex/);
    for (const id of ['#layers', '#techniques']) assert.doesNotMatch(ruleBody(id) ?? '', /\b(?:top|bottom):/, id);
  });

  test('열이 화면보다 길면 기법 패널이 줄어들어 스크롤된다', () => {
    assert.match(ruleBody('#left-column') ?? '', /max-height:\s*calc\(100vh - 32px\)/);
    assert.match(ruleBody('#left-column > #techniques') ?? '', /overflow:\s*auto/);
    assert.match(ruleBody('#left-column > #techniques') ?? '', /min-height:\s*0/);
  });

  test('모눈종이는 완성(finished) 상태에서 사라진다', () => {
    assert.match(ruleBody('#map.finished::before') ?? '', /opacity:\s*0/);
  });

  test('로딩 줄에는 글과 막대가 있다 (부트스트랩이 채운다)', () => {
    assert.match(html, /id="progress"/);
    assert.match(html, /id="progress-bar"/);
  });

  test('패널(.card)은 뒤를 흐리고 채도를 높이는 글래스다 (Safari 접두어 포함)', () => {
    const card = ruleBody('.card') ?? '';
    for (const property of ['backdrop-filter', '-webkit-backdrop-filter']) {
      assert.match(card, new RegExp(`(?:^|[\\s;])${property}:\\s*blur\\(var\\(--glass-blur\\)\\)\\s+saturate\\(var\\(--glass-saturate\\)\\)`), property);
    }
    assert.match(card, /linear-gradient\(.*var\(--glass-top\).*var\(--glass-bottom\)/);
    assert.match(card, /inset 0 1px 0 var\(--glass-highlight\)/);
  });

  test('backdrop-filter를 지원하지 않으면 불투명 바탕으로 대체한다', () => {
    const block = html.match(/@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\) \{([\s\S]*?\})\s*\}/)?.[1] ?? '';
    assert.match(block, /\.card\s*\{[^}]*background:\s*var\(--card\)/);
  });

  test('glass를 끄면(body.no-glass) 흐림 없이 불투명 바탕이다', () => {
    const off = ruleBody('body.no-glass .card') ?? '';
    assert.match(off, /background:\s*var\(--card\)/);
    assert.match(off, /(?:^|[\s;])backdrop-filter:\s*none/);
    assert.match(off, /-webkit-backdrop-filter:\s*none/);
  });

  test('버튼은 원형이다 (정보 카드 닫기)', () => {
    assert.match(ruleBody('#info .close') ?? '', /border-radius:\s*50%/);
  });
});

