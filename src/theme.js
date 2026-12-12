const INK = '#2b2f36';
const INK_MUTED = '#6b7079';
const WHITE = '#ffffff';
const GRID_INK = '64, 96, 128';

export const THEME_A = {
  id: 'a',
  label: 'A안 화이트톤 + 그림자·AO',
  css: {
    ink: INK,
    'ink-muted': INK_MUTED,
    warn: '#9a3412',
    card: WHITE,
    'card-shadow': '0 1px 2px rgba(20, 24, 31, .08), 0 4px 16px rgba(20, 24, 31, .08)',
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
    'label-road-minor': INK_MUTED,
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
};

export const THEME = THEME_A;

export function themeCss(theme) {
  return `:root{${Object.entries(theme.css).map(([name, value]) => `--${name}:${value}`).join(';')}}`;
}
