import { extname } from 'node:path';

const WORDS_BEFORE_REGEX = new Set([
  'return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof',
]);
const PUNCTUATION_BEFORE_DIVISION = new Set([')', ']']);
const BUILD_PLACEHOLDER = /^<!-- @(BOOT|APP|DATA) -->$/;
const WORD_START = /[A-Za-z_$#À-￿]/;
const WORD_PART = /[\w$À-￿]/;
const DIGIT = /[0-9]/;
const NUMBER_PART = /[\w.]/;
const WHITESPACE = /\s/;

function lineAt(src, offset) {
  let line = 1;
  for (let k = 0; k < offset; k++) if (src[k] === '\n') line++;
  return line;
}

function failAt(src, offset, what) {
  throw new Error(`${what} (${lineAt(src, offset)}번째 줄)`);
}

function endOfQuoted(src, start) {
  const quote = src[start];
  let j = start + 1;
  for (;;) {
    if (j >= src.length || src[j] === '\n') failAt(src, start, '끝나지 않은 문자열');
    if (src[j] === '\\') j += 2;
    else if (src[j] === quote) return j + 1;
    else j++;
  }
}

function endOfBlockComment(src, start) {
  const close = src.indexOf('*/', start + 2);
  if (close < 0) failAt(src, start, '끝나지 않은 블록 주석');
  return close + 2;
}

function endOfLine(src, start) {
  const newline = src.indexOf('\n', start);
  return newline < 0 ? src.length : newline;
}

function readTemplateChunk(src, start) {
  let j = start;
  while (j < src.length) {
    if (src[j] === '\\') j += 2;
    else if (src[j] === '`') return { end: j + 1, opensExpression: false };
    else if (src[j] === '$' && src[j + 1] === '{') return { end: j + 2, opensExpression: true };
    else j++;
  }
  return failAt(src, start, '끝나지 않은 템플릿 문자열');
}

function endOfRegex(src, start) {
  let j = start + 1;
  let inClass = false;
  for (;;) {
    const c = src[j];
    if (j >= src.length || c === '\n') failAt(src, start, '끝나지 않은 정규식');
    if (c === '\\') { j += 2; continue; }
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) break;
    j++;
  }
  j++;
  while (j < src.length && WORD_PART.test(src[j])) j++;
  return j;
}

function regexCanStartAfter(previous) {
  if (!previous) return true;
  if (previous.type === 'word') return WORDS_BEFORE_REGEX.has(previous.text);
  if (previous.type === 'punct') return !PUNCTUATION_BEFORE_DIVISION.has(previous.text);
  return false;
}

export function jsCommentRanges(src) {
  const ranges = [];
  const braceStack = [];
  let previous = null;
  let i = src.startsWith('#!') ? endOfLine(src, 0) : 0;
  const advance = (type, end) => {
    previous = { type, text: src.slice(i, end) };
    i = end;
  };
  const advanceTemplate = (chunkStart) => {
    const { end, opensExpression } = readTemplateChunk(src, chunkStart);
    if (opensExpression) braceStack.push('template');
    advance('template', end);
  };
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (WHITESPACE.test(c)) {
      i++;
    } else if (c === '/' && next === '/') {
      const end = endOfLine(src, i);
      ranges.push({ start: i, end });
      i = end;
    } else if (c === '/' && next === '*') {
      const end = endOfBlockComment(src, i);
      ranges.push({ start: i, end });
      i = end;
    } else if (c === '"' || c === "'") {
      advance('string', endOfQuoted(src, i));
    } else if (c === '`') {
      advanceTemplate(i + 1);
    } else if (c === '}' && braceStack.at(-1) === 'template') {
      braceStack.pop();
      advanceTemplate(i + 1);
    } else if (c === '/' && regexCanStartAfter(previous)) {
      advance('regex', endOfRegex(src, i));
    } else if (WORD_START.test(c)) {
      let j = i + 1;
      while (j < src.length && WORD_PART.test(src[j])) j++;
      advance('word', j);
    } else if (DIGIT.test(c) || (c === '.' && DIGIT.test(next ?? ''))) {
      let j = i + 1;
      while (j < src.length && NUMBER_PART.test(src[j])) j++;
      advance('number', j);
    } else {
      if (c === '{') braceStack.push('{');
      else if (c === '}') braceStack.pop();
      advance('punct', i + 1);
    }
  }
  return ranges;
}

export function cssCommentRanges(src) {
  const ranges = [];
  let i = 0;
  while (i < src.length) {
    if (src.startsWith('/*', i)) {
      const end = endOfBlockComment(src, i);
      ranges.push({ start: i, end });
      i = end;
    } else if (src[i] === '"' || src[i] === "'") {
      i = endOfQuoted(src, i);
    } else {
      i++;
    }
  }
  return ranges;
}

function shiftRanges(ranges, offset) {
  return ranges.map(({ start, end }) => ({ start: start + offset, end: end + offset }));
}

export function htmlCommentRanges(src) {
  const ranges = [];
  const lower = src.toLowerCase();
  const regionStart = /<!--|<(script|style)\b[^>]*>/gi;
  let match;
  while ((match = regionStart.exec(src))) {
    const start = match.index;
    if (match[0] === '<!--') {
      const close = src.indexOf('-->', start + 4);
      if (close < 0) failAt(src, start, '끝나지 않은 HTML 주석');
      const end = close + 3;
      if (!BUILD_PLACEHOLDER.test(src.slice(start, end))) ranges.push({ start, end });
      regionStart.lastIndex = end;
      continue;
    }
    const tag = match[1].toLowerCase();
    const bodyStart = start + match[0].length;
    const bodyEnd = lower.indexOf(`</${tag}`, bodyStart);
    if (bodyEnd < 0) failAt(src, start, `끝나지 않은 <${tag}>`);
    const body = src.slice(bodyStart, bodyEnd);
    const bodyRanges = tag === 'script' ? jsCommentRanges(body) : cssCommentRanges(body);
    ranges.push(...shiftRanges(bodyRanges, bodyStart));
    regionStart.lastIndex = bodyEnd;
  }
  return ranges;
}

function describeRanges(src, ranges) {
  return ranges.map(({ start, end }) => ({ line: lineAt(src, start), text: src.slice(start, end) }));
}

export const findJsComments = (src) => describeRanges(src, jsCommentRanges(src));
export const findCssComments = (src) => describeRanges(src, cssCommentRanges(src));
export const findHtmlComments = (src) => describeRanges(src, htmlCommentRanges(src));

const FINDER_BY_EXTENSION = {
  '.js': findJsComments,
  '.mjs': findJsComments,
  '.cjs': findJsComments,
  '.css': findCssComments,
  '.html': findHtmlComments,
};

export const hasCommentRules = (path) => Object.hasOwn(FINDER_BY_EXTENSION, extname(path));

export function findComments(path, src) {
  if (!hasCommentRules(path)) throw new Error(`주석 규칙이 없는 파일: ${path}`);
  return FINDER_BY_EXTENSION[extname(path)](src);
}
