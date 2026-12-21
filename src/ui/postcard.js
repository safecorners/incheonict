import { THEME } from '../theme.js';
import { creditSummaryText } from './credits.js';
import { clockText, dateText } from './sun-dial.js';

const TITLE = 'INCHEON';
const ANYWHERE = '인천';
const DOT = ' · ';
const FONT_FAMILY = '"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", "Noto Sans KR", system-ui, sans-serif';
const MARGIN_SHARE = 0.03;
const LINE_HEIGHT = 1.5;
const TITLE_SHARE = 0.032;
const BODY_SHARE = 0.0125;
const SMALLEST_BODY_PX = 13;
const URL_KEPT_MS = 10000;

export function postcardText({ scene, minutes, notices, sources }) {
  const when = minutes === null ? dateText : `${dateText} ${clockText(minutes)}`;
  return { title: TITLE, place: [scene ?? ANYWHERE, when].join(DOT), notices, credit: creditSummaryText(sources) };
}

export function postcardName({ scene, minutes }) {
  const clock = minutes === null ? null : clockText(minutes).replace(':', '');
  return `${['incheon', scene, clock].filter(Boolean).join('-')}.png`;
}

export function wrapAtDots(text, maxWidth, widthOf) {
  const lines = [];
  for (const part of text.split(DOT)) {
    const longer = lines.length ? `${lines.at(-1)}${DOT}${part}` : null;
    if (longer && widthOf(longer) <= maxWidth) lines[lines.length - 1] = longer;
    else lines.push(part);
  }
  return lines;
}

export function postcardLayout({ width, height, text, widthOf }) {
  const margin = Math.round(width * MARGIN_SHARE);
  const title_px = Math.max(2 * SMALLEST_BODY_PX, Math.round(width * TITLE_SHARE));
  const body_px = Math.max(SMALLEST_BODY_PX, Math.round(width * BODY_SHARE));
  const { ink, 'ink-muted': muted } = THEME.css;
  const lines = [];
  let y = margin + height + Math.round(margin / 2);
  const write = (line, { font_px, weight, color }) => {
    y += Math.round(font_px * LINE_HEIGHT);
    lines.push({ text: line, font_px, weight, color, x: margin, y });
  };
  const writeWrapped = (line, look) => {
    for (const part of wrapAtDots(line, width, (t) => widthOf(t, look.font_px, look.weight))) write(part, look);
  };
  write(text.title, { font_px: title_px, weight: 800, color: ink });
  writeWrapped(text.place, { font_px: body_px, weight: 600, color: ink });
  for (const notice of text.notices) writeWrapped(notice, { font_px: body_px, weight: 600, color: ink });
  writeWrapped(text.credit, { font_px: body_px, weight: 400, color: muted });
  return { width: width + 2 * margin, height: y + margin, image: { x: margin, y: margin, width, height }, lines };
}

const fontOf = (font_px, weight) => `${weight} ${font_px}px ${FONT_FAMILY}`;

export function composePostcard(picture, text, { createCanvas = () => document.createElement('canvas') } = {}) {
  const card = createCanvas();
  const context = card.getContext('2d');
  const widthOf = (line, font_px, weight) => {
    context.font = fontOf(font_px, weight);
    return context.measureText(line).width;
  };
  const { width, height, image, lines } = postcardLayout({ width: picture.width, height: picture.height, text, widthOf });
  card.width = width;
  card.height = height;
  context.fillStyle = THEME.css.card;
  context.fillRect(0, 0, width, height);
  context.fillStyle = THEME.scene.finish;
  context.fillRect(image.x, image.y, image.width, image.height);
  context.drawImage(picture, image.x, image.y);
  for (const line of lines) {
    context.font = fontOf(line.font_px, line.weight);
    context.fillStyle = line.color;
    context.fillText(line.text, line.x, line.y);
  }
  return card;
}

export function createShutter({ develop, take }) {
  let waiting = false;
  return {
    waiting: () => waiting,
    press() { waiting = true; },
    open(moving) {
      if (!waiting || moving) return false;
      if (develop.phase() === 'settled') {
        develop.redraw();
        return true;
      }
      return !develop.available();
    },
    take() {
      waiting = false;
      take();
    },
  };
}

const afterDownloadStarts = (run) => setTimeout(run, URL_KEPT_MS);

export async function savePostcard(canvas, name, { page = document, api = URL, later = afterDownloadStarts } = {}) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return false;
  const url = api.createObjectURL(blob);
  Object.assign(page.createElement('a'), { href: url, download: name }).click();
  later(() => api.revokeObjectURL(url));
  return true;
}
