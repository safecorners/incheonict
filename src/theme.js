const INK = '#2b2f36';
const INK_MUTED = '#52575f';
const LABEL_MUTED = '#6b7079';
const WHITE = '#ffffff';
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
    finish: WHITE,
    'label-station': '#b51d16',
    'label-road-major': '#3d424a',
    'label-road-mid': '#555b64',
    'label-road-minor': LABEL_MUTED,
    'label-halo': WHITE,
  },
  scene: {
    finish: WHITE,
    stage1Wire: '#56606e',
    map: {
      ground: WHITE,
      outside: '#f1f2f4',
      boundary: '#4a4f57',
      water: '#dbe6ef',
      waterLine: '#c3d4e3',
      road: { major: '#9aa0a8', mid: '#b3b7be', minor: '#c9ccd1' },
    },
    buildings: { face: '#f5f5f3', swatch: '#b9bec6', wire: '#7b8594', select: INK },
    facilities: { hydrant: '#1f5fbf', station: '#d7261e', schoolzone: '#e89a00' },
    halo: INK,
    shadow: '#24303f',
    lights: { sky: WHITE, ground: '#e6e8ec', sun: WHITE },
  },
  materials: {
    selectFill: { opacity: 0.16 },
    halo: { opacity: 0.85 },
    schoolzoneFill: { opacity: 0.16 },
    schoolzoneLine: { opacity: 0.85 },
    shadowReceiver: { opacity: 0.22 },
  },
  post: {
    ao: { radiusPerViewMeter: 0.004, minRadius_m: 3, maxRadius_m: 40, thicknessPerRadius: 2, distanceExponent: 1.5, scale: 1, blendIntensity: 0.9 },
  },
  lights: {
    hemisphereIntensity: 1.2,
    sunIntensity: 1.6,
    sunPosition: [-3000, 6000, 2000],
  },
  roofColor: {
    palette: ['#c56e5e', '#b29b81', '#63b897', '#4a9c84', '#4495cd', '#c3cfc5', '#828e82', '#495d59'],
    wallLighten: 0.35,
    wallChroma: 0.5,
  },
  groundColor: {
    green: '#b5d69a',
    tree: '#8fbf7f',
    bare: '#eadbb8',
  },
  diagnostics: {
    roofJudgement: {
      extracted: '#ffe100',
      suspectedMasking: '#ff2bd6',
      insufficientSamples: '#00d5ff',
      unjudged: '#ff7a00',
    },
    outsideImage: '#202326',
    swatchBackground: WHITE,
    groundClass: {
      paved: '#b8b4ac',
      green: '#8fd65c',
      tree: '#1f7a3a',
      bare: '#e0a95c',
    },
    groundOutline: '#ff2bd6',
  },
};

export const THEME = THEME_A;

export function themeCss(theme) {
  return `:root{${Object.entries(theme.css).map(([name, value]) => `--${name}:${value}`).join(';')}}`;
}
