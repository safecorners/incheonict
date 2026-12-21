const INK = '#2b2f36';
const INK_MUTED = '#52575f';
const WHITE = '#ffffff';
const PAPER = '#ece8df';
const FIRE_RED = '#d7261e';
const GRID_INK = '64, 96, 128';
const SHADOW_INK = '20, 24, 31';

const GLASS = {
  top: [255, 255, 255, 0.84],
  bottom: [246, 247, 244, 0.8],
  edge: [255, 255, 255, 0.55],
  highlight: [255, 255, 255, 0.9],
  blur_px: 18,
  saturate: 1.6,
};
const rgba = (channels) => `rgba(${channels.join(', ')})`;

export const THEME_A = {
  id: 'a',
  label: 'A안 화이트톤 + 그림자·AO',
  glass: GLASS,
  css: {
    ink: INK,
    'ink-muted': INK_MUTED,
    warn: '#9a3412',
    link: '#1a45c4',
    card: WHITE,
    'card-shadow': `0 1px 2px rgba(${SHADOW_INK}, .08), 0 4px 16px rgba(${SHADOW_INK}, .08)`,
    'glass-top': rgba(GLASS.top),
    'glass-bottom': rgba(GLASS.bottom),
    'glass-edge': rgba(GLASS.edge),
    'glass-highlight': rgba(GLASS.highlight),
    'glass-shadow': `0 1px 2px rgba(${SHADOW_INK}, .06), 0 8px 24px rgba(${SHADOW_INK}, .12)`,
    'glass-blur': `${GLASS.blur_px}px`,
    'glass-saturate': String(GLASS.saturate),
    'slider-track': `rgba(${GRID_INK}, .12)`,
    'slider-fill': `rgba(${GRID_INK}, .24)`,
    hover: '#f4f5f7',
    'hover-strong': '#f1f2f4',
    paper: '#f5f6f2',
    'grid-major': `rgba(${GRID_INK}, .16)`,
    'grid-minor': `rgba(${GRID_INK}, .07)`,
    'progress-track': `rgba(${GRID_INK}, .14)`,
    'progress-fill': INK,
    finish: PAPER,
    'label-station': '#ad1a13',
    'label-road-major': '#3d424a',
    'label-road-mid': '#4b5059',
    'label-road-minor': '#555a63',
    'label-halo': WHITE,
  },
  scene: {
    finish: PAPER,
    stage1Wire: '#56606e',
    map: {
      ground: PAPER,
      boundary: '#4a4f57',
      water: '#cfdade',
      waterLine: '#c4d1d6',
      road: { major: '#d4d0c7', mid: '#dad6cd', minor: '#e0dcd3' },
      roadSwatch: '#83888f',
    },
    buildings: { face: '#f9f9f7', swatch: '#b9bec6', wire: '#7b8594', pencil: INK, select: INK },
    facilities: { hydrant: '#1f5fbf', station: FIRE_RED, schoolzone: '#e89a00', paper: '#f9f9f7', stem: '#b7b4ad' },
    schoolzonePool: '#ffe09c',
    halo: INK,
    redThread: FIRE_RED,
    lights: { sky: '#dfe8f2', ground: '#dfd8cb', sun: '#fff1dc' },
  },
  materials: {
    selectFill: { opacity: 0.16 },
    halo: { opacity: 0.85 },
    pencil: { opacity: 0.3 },
    buildingSurface: { wallBase: 196 / 255, layerLine: 0.1, topFold: 0.12, grain: 0.015, sunken: 0.45 },
  },
  paperTone: {
    oldest: { year: 1960, wall: [0.9, 0.022, 80], roof: [0.955, 0.022, 80] },
    newest: { year: 2020, wall: [0.97, 0.004, 250], roof: [0.985, 0.004, 250] },
    unknown: { wall: [0.94, 0, 0], roof: [0.97, 0, 0] },
  },
  post: {
    ao: { radiusPerViewMeter: 0.004, minRadius_m: 3, maxRadius_m: 40, thicknessPerRadius: 2, distanceExponent: 1.5, scale: 1, blendIntensity: 0.9 },
  },
  develop: { sunRadius_deg: 0.5 },
  lights: {
    hemisphereIntensity: 2.1,
    sunIntensity: 2.6,
  },
};

export const THEME = THEME_A;

export function themeCss(theme) {
  return `:root{${Object.entries(theme.css).map(([name, value]) => `--${name}:${value}`).join(';')}}`;
}
