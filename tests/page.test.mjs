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

  test('GitHub 아이콘은 제목 오른쪽 같은 줄에 있고, 진행 표시는 다음 줄로 내려간다', () => {
    const title = ruleBody('#title') ?? '';
    for (const rule of [/display:\s*flex/, /flex-wrap:\s*wrap/, /align-items:\s*center/]) assert.match(title, rule);
    assert.ok(titleBlock().indexOf('<h1>') < titleBlock().indexOf('class="repo"'));
    assert.match(ruleBody('#title .loading') ?? '', /flex-basis:\s*100%/);
  });

  test('제목 안 링크는 클릭을 받는다', () => {
    assert.match(ruleBody('#title a') ?? '', /pointer-events:\s*auto/);
    assert.match(titleBlock(), /<a\b[^>]*href="https:\/\/github\.com\/safecorners\/incheonict"/);
  });

  const tagOf = (id) => html.match(new RegExp(`<[a-z]+\\b[^>]*\\bid="${id}"[^>]*>`))?.[0] ?? '';
  const buttonBlock = (id) => html.match(new RegExp(`<button\\b[^>]*\\bid="${id}"[^>]*>[\\s\\S]*?<\\/button>`))?.[0] ?? '';

  test('왼쪽 한 열(#left-column)은 없다', () => {
    assert.doesNotMatch(html, /left-column/);
  });

  test('오른쪽 위 버튼 줄에 레이어, 기법, 해와 연도, 전체 화면 순으로 원형 버튼 네 개가 있다', () => {
    const row = html.match(/<nav id="menu"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '';
    assert.deepEqual([...row.matchAll(/<button\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]), ['menu-layers', 'menu-techniques', 'menu-sun', 'menu-fullscreen']);
    assert.match(ruleBody('#menu') ?? '', /top:\s*16px/);
    assert.match(ruleBody('#menu') ?? '', /right:\s*16px/);
  });

  test('버튼마다 글자 없이 aria-label·title·인라인 SVG 아이콘을 가진다', () => {
    for (const id of ['menu-layers', 'menu-techniques', 'menu-sun', 'menu-fullscreen']) {
      const b = buttonBlock(id);
      assert.match(b, /\baria-label="[^"]+"/, id);
      assert.match(b, /\btitle="[^"]+"/, id);
      assert.match(b, /type="button"/, id);
      assert.match(b, /<svg\b[^>]*aria-hidden="true"/, id);
      assert.equal(b.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').trim(), '', id);
    }
  });

  test('패널 버튼은 aria-controls로 패널을 가리키고 처음엔 aria-expanded="false", 전체 화면 버튼은 aria-pressed="false"다', () => {
    assert.match(tagOf('menu-layers'), /aria-controls="layers"/);
    assert.match(tagOf('menu-techniques'), /aria-controls="techniques"/);
    assert.match(tagOf('menu-sun'), /aria-controls="sun"/);
    for (const id of ['menu-layers', 'menu-techniques', 'menu-sun']) assert.match(tagOf(id), /aria-expanded="false"/, id);
    assert.match(tagOf('menu-fullscreen'), /aria-pressed="false"/);
  });

  test('원형 버튼은 누르는 면적이 44×44 px 이상이다', () => {
    const round = ruleBody('.round') ?? '';
    const px = (prop) => Number(round.match(new RegExp(`(?:^|[\\s;])${prop}:\\s*(\\d+)px`))?.[1] ?? 0);
    assert.ok(px('width') >= 44 && px('height') >= 44, round);
    assert.match(round, /border-radius:\s*50%/);
  });

  test('레이어·기법·해 패널은 처음에 닫혀(hidden) 있고, 버튼 줄 아래에서 열린다', () => {
    for (const id of ['layers', 'techniques', 'sun']) assert.match(tagOf(id), /\bhidden\b/, id);
    const panels = html.match(/<div id="panels"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';
    assert.match(panels, /<section id="layers"[\s\S]*<section id="techniques"[\s\S]*<section id="sun"/);
    assert.match(ruleBody('#panels') ?? '', /right:\s*16px/);
    assert.match(ruleBody('#panels > .card[hidden]') ?? '', /display:\s*none/);
  });

  test('패널이 화면보다 길면 패널 안에서 스크롤된다', () => {
    assert.match(ruleBody('#panels') ?? '', /max-height:\s*calc\(100vh - \d+px\)/);
    assert.match(ruleBody('#panels > .card') ?? '', /overflow:\s*auto/);
  });

  test('정보 카드는 왼쪽 제목 아래에 뜨고, 화면보다 길면 카드 안에서 스크롤된다', () => {
    const info = ruleBody('#info') ?? '';
    assert.match(info, /left:\s*\d+px/);
    assert.match(info, /top:\s*\d+px/);
    assert.doesNotMatch(info, /(?:^|[\s;])right:/);
    assert.match(info, /max-height:\s*calc\(100vh - \d+px\)/);
    assert.match(info, /overflow:\s*auto/);
  });

  test('출처는 화면 아래 가운데에 붙어 펼치면 위로 자란다', () => {
    const source = ruleBody('#source') ?? '';
    assert.match(source, /left:\s*50%/);
    assert.match(source, /transform:\s*translateX\(-50%\)/);
    assert.match(source, /bottom:\s*\d+px/);
    assert.doesNotMatch(source, /(?:^|[\s;])(?:top|right):/);
  });

  test('글자 숨김(body.text-hidden)은 제목·패널·정보 카드를 숨기고 출처는 남긴다', () => {
    assert.match(ruleBody('body.text-hidden #title, body.text-hidden #panels, body.text-hidden #info') ?? '', /display:\s*none/);
    assert.doesNotMatch(html, /body\.text-hidden #source/);
  });

  test('글자 숨김 중 버튼 줄은 흐리게 남고, 올리거나 포커스하면 또렷해진다', () => {
    assert.match(ruleBody('body.text-hidden #menu') ?? '', /opacity:\s*0?\.\d+/);
    assert.match(ruleBody('body.text-hidden #menu:hover, body.text-hidden #menu:focus-within') ?? '', /opacity:\s*1/);
  });

  test('측정 스크립트가 쓰는 패널 DOM(#layers, #techniques)은 닫혀 있어도 문서에 있다', () => {
    assert.match(html, /<section id="layers"[^>]*\bhidden\b/);
    assert.match(html, /<section id="techniques"[^>]*\bhidden\b/);
    assert.doesNotMatch(ruleBody('#panels > .card[hidden]') ?? '', /content-visibility|contain:/);
  });

  const mediaBody = (max_px) => html.match(new RegExp(`@media \\(max-width: ${max_px}px\\) \\{([\\s\\S]*?)\\n  \\}`))?.[1] ?? '';
  const narrowRule = (selector, max_px = 599) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return mediaBody(max_px).match(new RegExp(`(?:^|[\\s}])${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? null;
  };

  const TITLE_WIDTH_PER_FONT_PX = 4.64;
  const REPO_ICON_PX = 32;
  const NARROW_WIDTHS_PX = [320, 344, 359, 360, 375, 390, 429, 430, 480, 599];
  const lastPx = (selector, property, width_px) => {
    const rules = [ruleBody(selector), ...[599, 429, 359].filter((max_px) => width_px <= max_px).map((max_px) => narrowRule(selector, max_px))];
    const values = rules.map((rule) => rule?.match(new RegExp(`(?:^|[\\s;])${property}:\\s*([\\d.]+)px`))?.[1]).filter(Boolean);
    return Number(values.at(-1));
  };

  test('좁은 화면 어느 폭에서도 제목과 아이콘이 네 버튼의 줄과 닿지 않는다', () => {
    const stacked = (width_px) => width_px <= 429 && /flex-direction:\s*column/.test(narrowRule('#title', 429) ?? '');
    for (const width_px of NARROW_WIDTHS_PX) {
      const heading_px = lastPx('#title h1', 'font-size', width_px) * TITLE_WIDTH_PER_FONT_PX;
      const icon_px = stacked(width_px) ? 0 : lastPx('#title', 'column-gap', width_px) + REPO_ICON_PX;
      const titleEnd_px = lastPx('#title', 'left', width_px) + heading_px + icon_px;
      const menuStart_px = width_px - lastPx('#menu', 'right', width_px) - 4 * 44 - 3 * lastPx('#menu', 'gap', width_px);
      assert.ok(titleEnd_px + 6 <= menuStart_px, `${width_px}: 제목 끝 ${titleEnd_px} px, 버튼 줄 시작 ${menuStart_px} px`);
    }
  });

  test('세로로 쌓은 제목과 아이콘은 정보 카드·패널이 열리는 96 px 위에서 끝난다', () => {
    const title_px = lastPx('#title', 'top', 375) + lastPx('#title h1', 'font-size', 375) + REPO_ICON_PX;
    assert.ok(title_px <= 96, String(title_px));
  });

  test('좁은 화면(600 px 미만)에서 열린 패널은 좌우 여백만 빼고 화면 폭으로 제목 아래에 열린다', () => {
    const panels = narrowRule('#panels') ?? '';
    assert.match(panels, /left:\s*\d+px/);
    assert.match(panels, /right:\s*\d+px/);
    assert.match(panels, /top:\s*\d+px/);
    assert.match(narrowRule('#panels > .card') ?? '', /max-width:\s*none/);
  });

  test('좁은 화면에서 정보 카드는 제목 아래에서 화면 폭에 맞춰 줄고, 패널이 열리면 먼저 숨는다', () => {
    const info = narrowRule('#info') ?? '';
    assert.match(info, /left:\s*\d+px/);
    assert.match(info, /right:\s*\d+px/);
    assert.match(info, /width:\s*auto/);
    assert.match(narrowRule('body.menu-open #info') ?? '', /display:\s*none/);
  });

  test('좁은 화면에서 펼친 출처와 정보 카드는 높이 한도로 서로 닿지 않는다 (카드 아래 끝 50vh − 8 px < 출처 위 끝 55vh − 12 px)', () => {
    assert.match(narrowRule('#info') ?? '', /top:\s*96px/);
    assert.match(narrowRule('#info') ?? '', /max-height:\s*calc\(50vh - 104px\)/);
    assert.match(narrowRule('#source') ?? '', /max-height:\s*45vh/);
  });

  test('좁은 화면에서 열린 패널과 펼친 출처는 닿지 않는다 (375×812, 320×568에서 패널 아래 끝 < 출처 위 끝)', () => {
    const px = (rule, property) => Number(rule.match(new RegExp(`(?:^|[\\s;])${property}:\\s*(\\d+)px`))?.[1]);
    const share = (rule) => rule.match(/max-height:\s*(?:calc\()?(\d+)vh(?: - (\d+)px)?/).slice(1).map((v) => Number(v ?? 0));
    const panels = narrowRule('#panels') ?? '';
    const source = narrowRule('#source') ?? '';
    const [panelShare, panelLess_px] = share(panels);
    const [sourceShare, sourceLess_px] = share(source);
    for (const viewportH_px of [812, 568]) {
      const panelsEnd_px = px(panels, 'top') + (panelShare / 100) * viewportH_px - panelLess_px;
      const sourceStart_px = viewportH_px - px(ruleBody('#source') ?? '', 'bottom') - ((sourceShare / 100) * viewportH_px - sourceLess_px);
      assert.ok(panelsEnd_px < sourceStart_px, `${viewportH_px}: 패널 끝 ${panelsEnd_px} px, 출처 시작 ${sourceStart_px} px`);
    }
  });

  test('출처 접힌 줄은 화면 폭 안에서 말줄임한다', () => {
    assert.match(ruleBody('#source') ?? '', /max-width:\s*calc\(100vw - \d+px\)/);
    const toggle = ruleBody('#source .source-toggle') ?? '';
    for (const rule of [/white-space:\s*nowrap/, /overflow:\s*hidden/, /text-overflow:\s*ellipsis/]) assert.match(toggle, rule);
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

  test('닫기 버튼(정보 카드, 패널)은 원형이다', () => {
    assert.match(ruleBody('.card .close') ?? '', /border-radius:\s*50%/);
  });

  test('라디오 묶음(#layers fieldset)은 테두리 없이 놓고, 제목(legend)은 패널 제목과 같은 작은 글씨다', () => {
    const fieldset = ruleBody('#layers fieldset') ?? '';
    assert.match(fieldset, /border:\s*0/);
    assert.match(fieldset, /margin:[^;]*\d+px/);
    const legend = ruleBody('#layers legend') ?? '';
    assert.match(legend, /font-size:\s*11\.5px/);
    assert.match(legend, /color:\s*var\(--ink-muted\)/);
  });

  test('라디오도 체크박스와 같은 줄 모양(#layers label)과 강조색(#layers input)을 쓴다', () => {
    assert.match(ruleBody('#layers label') ?? '', /display:\s*flex/);
    assert.match(ruleBody('#layers input') ?? '', /accent-color:\s*var\(--ink\)/);
  });

  test('«보기» 묶음(#layers .view-mode)은 들여 쓰지 않고 레이어 목록과 줄로 나눈다', () => {
    const group = ruleBody('#layers .view-mode') ?? '';
    assert.match(group, /margin:\s*8px 0 0/);
    assert.match(group, /border-top:\s*1px solid var\(--glass-edge\)/);
  });

  test('회전 버튼 줄은 숨기면(hidden) 자리를 차지하지 않는다', () => {
    assert.match(ruleBody('#layers .turn') ?? '', /display:\s*flex/);
    assert.match(ruleBody('#layers .turn[hidden]') ?? '', /display:\s*none/);
  });

  test('회전 버튼은 진한 글자(--ink)이고 키보드 초점 테두리가 보이며 24px보다 크다', () => {
    const button = ruleBody('#layers .turn button') ?? '';
    assert.match(button, /color:\s*var\(--ink\)/);
    const height = Number(button.match(/min-height:\s*(\d+)px/)?.[1]);
    assert.ok(height >= 24, String(height));
    assert.match(ruleBody('#layers .turn button:focus-visible') ?? '', /outline:\s*2px solid var\(--ink\)/);
  });
});
