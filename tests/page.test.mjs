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

  const titleBlock = () => html.match(/<header[^>]*id="title"[\s\S]*?<\/header>/)?.[0] ?? '';

  test('제목은 «INCHEON» 한 단어를 지도 위에 직접 얹는다 (글래스 카드가 아니다)', () => {
    assert.match(titleBlock(), /<h1>INCHEON<\/h1>/);
    assert.doesNotMatch(titleBlock(), /<header[^>]*class="[^"]*card/);
  });

  test('제목 아래 링크는 GitHub 아이콘 하나이고 이름(aria-label)과 인라인 SVG를 가진다', () => {
    const links = [...titleBlock().matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)].map((m) => m[0]);
    assert.equal(links.length, 1);
    assert.match(links[0], /aria-label="소스와 측정 기록 \(GitHub\)"/);
    assert.match(links[0], /<svg\b[^>]*aria-hidden="true"[\s\S]*<\/svg>/);
  });

  test('안내 문구가 없다', () => {
    assert.doesNotMatch(html, /시설에 마우스를 올리거나 눌러/);
  });

  test('큰 제목 글자에는 지도 위에서 읽히도록 흰 테두리(halo)가 있다', () => {
    assert.match(ruleBody('#title h1') ?? '', /text-shadow:[^;]*var\(--label-halo\)/);
  });

  test('제목 안 링크는 클릭을 받는다', () => {
    assert.match(ruleBody('#title a') ?? '', /pointer-events:\s*auto/);
    assert.match(titleBlock(), /<a\b[^>]*href="https:\/\/github\.com\/safecorners\/incheonict"/);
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

