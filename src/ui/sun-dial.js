import { DEFAULT_SUN_MINUTES, DEFAULT_SUN_TIME, SUN_DAY } from '../geo/sun.js';

export const FIRST_YEAR = 1900;
const TIME_STEP_MIN = 10;
const PLAY_TEXT = '자라는 도시 재생';
const SKIPPED_TEXT = '움직임 줄이기 설정이라 애니메이션을 건너뜁니다';
const DATE_TEXT = `${DEFAULT_SUN_TIME.month}월 ${DEFAULT_SUN_TIME.day}일`;

const countText = (n) => n.toLocaleString('ko-KR');
const twoDigits = (n) => String(n).padStart(2, '0');

export const clockText = (minutes) => `${twoDigits(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`;
const spokenTime = (minutes) => `${DATE_TEXT} ${Math.floor(minutes / 60)}시 ${minutes % 60}분`;

export function standingBy({ byYear }, year) {
  let total = 0;
  for (const [built, count] of byYear) if (built <= year) total += count;
  return total;
}

export const lastYearOf = ({ byYear }) => Math.max(FIRST_YEAR + 1, ...byYear.keys());

export const yearNotice = (years, year) => `${year}년까지 지어져 지금도 서 있는 건물 ${countText(standingBy(years, year))}동 · 연도 모름 ${countText(years.unknown)}동(낮은 판)`;
const everyYearNotice = (years) => `모든 해의 건물 ${countText(standingBy(years, Infinity))}동 · 연도 모름 ${countText(years.unknown)}동`;

export function skylineShape(byYear, from, to) {
  const counts = new Array(to - from + 1).fill(0);
  for (const [year, count] of byYear) counts[Math.min(to, Math.max(from, year)) - from] += count;
  const tallest = Math.max(1, ...counts);
  const across = (at) => `${+Math.min(100, Math.max(0, (at / (to - from)) * 100)).toFixed(2)}%`;
  const steps = counts.flatMap((count, i) => {
    const top = `${+(100 - (100 * count) / tallest).toFixed(2)}%`;
    return [`${across(i - 0.5)} ${top}`, `${across(i + 0.5)} ${top}`];
  });
  return `polygon(${['0% 100%', ...steps, '100% 100%'].join(', ')})`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function dialRow({ id, name, valueClass, min, max, step, value, onInput }) {
  const slider = el('input');
  Object.assign(slider, { type: 'range', min, max, step, value });
  slider.setAttribute('id', id);
  slider.addEventListener('input', () => onInput(Number(slider.value)));
  const label = el('label', '', name);
  label.setAttribute('for', id);
  const shown = el('output', valueClass);
  shown.setAttribute('for', id);
  const head = el('div', 'dial-head');
  head.append(label, shown);
  return { slider, head, shown };
}

function growthControls({ autoPlay, skipsMotion, onPlay, onAutoPlay }) {
  const button = el('button', 'grow-play', PLAY_TEXT);
  button.type = 'button';
  let playing = false;
  button.addEventListener('click', () => onPlay(!playing));
  const box = el('input');
  Object.assign(box, { type: 'checkbox', checked: autoPlay });
  box.addEventListener('change', () => onAutoPlay(box.checked));
  const label = el('label', 'grow-auto');
  label.append(box, el('span', '', '열 때마다 재생'));
  const row = el('div', 'grow');
  row.append(button, label);
  return {
    nodes: skipsMotion ? [row, el('p', 'grow-note', SKIPPED_TEXT)] : [row],
    showPlaying(on) {
      if (on === playing) return;
      playing = on;
      button.textContent = on ? '멈춤' : PLAY_TEXT;
    },
  };
}

const ignore = () => {};

export function createSunDial(root, { years, onMinutes, onYear, autoPlay = false, skipsMotion = false, onPlay = ignore, onAutoPlay = ignore }) {
  const lastYear = lastYearOf(years);
  const chosen = (value) => (value === lastYear ? null : value);

  const time = dialRow({
    id: 'sun-time', name: '하루', valueClass: 'time-value', min: SUN_DAY.from_min, max: SUN_DAY.to_min, step: TIME_STEP_MIN, value: DEFAULT_SUN_MINUTES,
    onInput(minutes) {
      describeTime(minutes);
      onMinutes(minutes);
    },
  });
  const year = dialRow({
    id: 'sun-year', name: '지어진 해', valueClass: 'year-value', min: FIRST_YEAR, max: lastYear, step: 1, value: lastYear,
    onInput(value) {
      describeYear(chosen(value));
      onYear(chosen(value));
    },
  });
  const skyline = el('div', 'skyline');
  skyline.setAttribute('aria-hidden', 'true');
  skyline.style.setProperty('clip-path', skylineShape(years.byYear, FIRST_YEAR, lastYear));
  const note = el('p', 'year-note');

  function describeTime(minutes) {
    time.shown.textContent = `${DATE_TEXT} ${clockText(minutes)}`;
    time.slider.setAttribute('aria-valuetext', spokenTime(minutes));
  }

  function describeYear(value) {
    const text = value === null ? everyYearNotice(years) : yearNotice(years, value);
    year.shown.textContent = value === null ? '모든 해' : `${value}년까지`;
    year.slider.setAttribute('aria-valuetext', text);
    note.textContent = text;
    skyline.style.setProperty('--at', `${(((value ?? lastYear) - FIRST_YEAR) / (lastYear - FIRST_YEAR)) * 100}%`);
  }

  const grow = growthControls({ autoPlay, skipsMotion, onPlay, onAutoPlay });
  describeTime(DEFAULT_SUN_MINUTES);
  describeYear(null);
  root.replaceChildren(el('h2', '', '해와 연도'), time.head, time.slider, year.head, skyline, year.slider, note, ...grow.nodes);

  return {
    showPlaying: grow.showPlaying,
    showYear(value) {
      year.slider.value = value ?? lastYear;
      describeYear(value);
    },
  };
}
