import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { findJsComments, findCssComments, findHtmlComments, findComments } from '../scripts/lib/comments.mjs';

const lines = (...rows) => rows.join('\n');
const linesOf = (found) => found.map((comment) => comment.line);

describe('findJsComments', () => {
  test('문자열 안의 // 와 /* 는 주석이 아니다', () => {
    const src = lines(
      "const url = 'https://example.com/a';",
      'const glob = "src/**/*.js";',
      "const escaped = 'it\\'s // not';",
    );
    assert.deepEqual(findJsComments(src), []);
  });

  test('정규식 리터럴 안의 // 는 주석이 아니다', () => {
    const src = lines(
      'const absolute = /^(?:https?:)?\\/\\//;',
      'const inClass = /[/*]+/g.test(x);',
      'return /\\/\\/ x/.exec(s);',
    );
    assert.deepEqual(findJsComments(src), []);
  });

  test('나눗셈 두 번은 정규식도 주석도 아니다', () => {
    assert.deepEqual(findJsComments('const r = a / b / c;\nconst s = (x) / 2 / y;'), []);
  });

  test('템플릿 리터럴과 중첩된 ${} 안의 // 는 주석이 아니다', () => {
    const src = lines(
      'const header = `// ---- ${name}`;',
      "const nested = `a ${cond ? `/* ${'//'} */` : { k: '//' }.k} b`;",
      'const multi = `',
      '// still template',
      '`;',
    );
    assert.deepEqual(findJsComments(src), []);
  });

  test('한 줄 주석의 줄 번호와 내용을 돌려준다', () => {
    const src = lines('const a = 1;', '', 'const b = 2; // 설명', '// 머리');
    const found = findJsComments(src);
    assert.deepEqual(linesOf(found), [3, 4]);
    assert.equal(found[0].text, '// 설명');
  });

  test('블록 주석은 시작 줄 번호로 돌려준다', () => {
    const src = lines('const a = 1;', '/*', ' * 여러 줄', ' */', 'const b = /* 안쪽 */ 2;');
    assert.deepEqual(linesOf(findJsComments(src)), [2, 5]);
  });

  test('템플릿 식 안의 주석도 찾는다', () => {
    assert.deepEqual(linesOf(findJsComments('const t = `${a /* 숨김 */}`;')), [1]);
  });

  test('정규식 뒤의 주석도 찾는다', () => {
    assert.deepEqual(linesOf(findJsComments('const re = /a\\/b/g; // 뒤')), [1]);
  });

  test('shebang은 주석이 아니다', () => {
    assert.deepEqual(findJsComments('#!/usr/bin/env node\nconst a = 1;'), []);
  });

  test('끝나지 않은 문자열은 위치를 넣어 실패한다', () => {
    assert.throws(() => findJsComments("const a = 1;\nconst b = 'open;\n"), /2/);
  });
});

describe('findCssComments', () => {
  test('블록 주석을 찾고 문자열·url 안의 // 는 무시한다', () => {
    const src = lines(
      'a { background: url(https://x/y.png); }',
      'b::before { content: "/* not */"; }',
      '/* 진짜 */',
      'c { color: red; /* 끝 */ }',
    );
    assert.deepEqual(linesOf(findCssComments(src)), [3, 4]);
  });
});

describe('findHtmlComments', () => {
  test('HTML 주석을 찾는다', () => {
    const src = lines('<!doctype html>', '<p>안녕</p>', '<!-- 메모 -->');
    assert.deepEqual(linesOf(findHtmlComments(src)), [3]);
  });

  test('빌드 자리표시자는 주석으로 치지 않는다', () => {
    const src = lines('<!-- @BOOT -->', '<!-- @APP -->', '<!-- @DATA -->');
    assert.deepEqual(findHtmlComments(src), []);
  });

  test('자리표시자와 비슷하기만 한 주석은 찾는다', () => {
    const src = lines('<!-- @BOOT --> ', '<!-- @OTHER -->', '<!-- @APP 설명 -->');
    assert.deepEqual(linesOf(findHtmlComments(src)), [2, 3]);
  });

  test('<script> 안은 JS 규칙으로, 줄 번호는 파일 기준으로 본다', () => {
    const src = lines(
      '<html>',
      '<script type="module">',
      "const u = 'https://a/b';",
      "const tag = '<!-- not html -->';",
      'run(); // 여기',
      '</script>',
    );
    assert.deepEqual(linesOf(findHtmlComments(src)), [5]);
  });

  test('<style> 안은 CSS 규칙으로 본다', () => {
    const src = lines('<style>', 'a { b: url(//cdn/x); }', '/* 스타일 */', '</style>', '<p>// 본문 글자</p>');
    assert.deepEqual(linesOf(findHtmlComments(src)), [3]);
  });
});

describe('findComments', () => {
  test('확장자로 규칙을 고른다', () => {
    assert.deepEqual(linesOf(findComments('src/a.js', '// a')), [1]);
    assert.deepEqual(linesOf(findComments('scripts/b.mjs', 'x;\n/* b */')), [2]);
    assert.deepEqual(linesOf(findComments('src/c.css', '/* c */')), [1]);
    assert.deepEqual(linesOf(findComments('src/d.html', '<!-- d -->')), [1]);
  });

  test('모르는 확장자는 실패한다', () => {
    assert.throws(() => findComments('src/e.txt', ''), /e\.txt/);
  });
});
