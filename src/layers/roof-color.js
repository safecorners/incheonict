import { nearestPaletteIndex, wallTone } from '../color/oklab.js';

export const ROOF_MODES = Object.freeze({ white: 0, photo: 1, palette: 2 });
export const DEFAULT_ROOF_MODE = 'photo';

export function parseRoofMode(value) {
  return typeof value === 'string' && Object.hasOwn(ROOF_MODES, value) ? value : DEFAULT_ROOF_MODE;
}

const ROOF_MODE_LABELS = Object.freeze({ white: '흰 모형', photo: '사진 색', palette: '팔레트' });

export const ROOF_FLAG = Object.freeze({
  id: 'roof',
  label: '건물 색',
  apply: 'runtime',
  shorthand: false,
  choices: Object.keys(ROOF_MODES).map((value) => Object.freeze({ value, label: ROOF_MODE_LABELS[value] })),
  default: DEFAULT_ROOF_MODE,
});

export const ROOF_ROW_BYTES = 8;
export const ROOF_ATTRIBUTES = Object.freeze([
  { name: 'roofPhoto', itemSize: 4, offset: 0, normalized: true },
  { name: 'wallPhoto', itemSize: 3, offset: 4, normalized: true },
  { name: 'roofPaletteIndex', itemSize: 1, offset: 7, normalized: false },
]);

const BYTE_MAX = 255;
const DECODED_ROOF_BYTES = 4;
const COLORED_FLAG_AT = 3;

const hexBytes = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toneOf = ({ wallLighten, wallChroma }) => ({ lighten: wallLighten, chroma: wallChroma });

export function roofRows(roof, count, look) {
  if (!roof) return null;
  const palette = look.palette.map(hexBytes);
  const tone = toneOf(look);
  const rows = new Uint8Array(count * ROOF_ROW_BYTES);
  let colored = 0;
  for (let i = 0; i < count; i++) {
    const at = DECODED_ROOF_BYTES * i;
    if (!roof[at + COLORED_FLAG_AT]) continue;
    const photo = [roof[at], roof[at + 1], roof[at + 2]];
    rows.set([...photo, BYTE_MAX, ...wallTone(photo, tone), nearestPaletteIndex(photo, palette)], ROOF_ROW_BYTES * i);
    colored++;
  }
  return colored ? rows : null;
}

export function spreadRows(rows, starts) {
  const last = starts.length - 1;
  const spread = new Uint8Array(starts[last] * ROOF_ROW_BYTES);
  for (let i = 0; i < last; i++) {
    const row = rows.subarray(ROOF_ROW_BYTES * i, ROOF_ROW_BYTES * (i + 1));
    for (let v = starts[i]; v < starts[i + 1]; v++) spread.set(row, ROOF_ROW_BYTES * v);
  }
  return spread;
}

export function roofAttributesFrom({ InterleavedBuffer, InterleavedBufferAttribute }, vertexRows) {
  const buffer = new InterleavedBuffer(vertexRows, ROOF_ROW_BYTES);
  return ROOF_ATTRIBUTES.map(({ name, itemSize, offset, normalized }) => [name, new InterleavedBufferAttribute(buffer, itemSize, offset, normalized)]);
}

const vertexDeclarations = (paletteSize) => `
attribute vec4 roofPhoto;
attribute vec3 wallPhoto;
attribute float roofPaletteIndex;
uniform int roofColorMode;
uniform vec3 roofPaletteColors[ ${paletteSize} ];
uniform vec3 wallPaletteColors[ ${paletteSize} ];
varying vec3 vRoofSrgb;
varying vec3 vWallSrgb;
varying float vRoofColored;
`;

const VERTEX_PICK = `
int roofPaletteSlot = int( roofPaletteIndex + 0.5 );
bool roofUsesPalette = roofColorMode == ${ROOF_MODES.palette};
vRoofSrgb = roofUsesPalette ? roofPaletteColors[ roofPaletteSlot ] : roofPhoto.rgb;
vWallSrgb = roofUsesPalette ? wallPaletteColors[ roofPaletteSlot ] : wallPhoto;
vRoofColored = roofColorMode == ${ROOF_MODES.white} ? 0.0 : roofPhoto.a;
`;

const FRAGMENT_DECLARATIONS = `
varying vec3 vRoofSrgb;
varying vec3 vWallSrgb;
varying float vRoofColored;
`;

const FRAGMENT_PICK = `
if ( vRoofColored > 0.5 ) {
  vec3 roofFaceNormal = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
  float roofFaceUp = abs( ( vec4( roofFaceNormal, 0.0 ) * viewMatrix ).y );
  vec3 roofSurfaceSrgb = roofFaceUp > 0.5 ? vRoofSrgb : vWallSrgb;
  diffuseColor.rgb = sRGBTransferEOTF( vec4( roofSurfaceSrgb, 1.0 ) ).rgb;
}
`;

const COMMON = '#include <common>';
const COLOR_VERTEX = '#include <color_vertex>';
const COLOR_FRAGMENT = '#include <color_fragment>';

function insertAt(source, anchor, text, { before = false } = {}) {
  if (!source.includes(anchor)) throw new Error(`건물 색 셰이더: three 셰이더에 ${anchor}가 없습니다`);
  return source.replace(anchor, before ? `${text}\n${anchor}` : `${anchor}\n${text}`);
}

function paletteUniform(colors) {
  return Float32Array.from(colors.flat(), (c) => c / BYTE_MAX);
}

export function createRoofColoring(look, initialMode = DEFAULT_ROOF_MODE) {
  const palette = look.palette.map(hexBytes);
  const tone = toneOf(look);
  const uniforms = {
    roofColorMode: { value: ROOF_MODES[parseRoofMode(initialMode)] },
    roofPaletteColors: { value: paletteUniform(palette) },
    wallPaletteColors: { value: paletteUniform(palette.map((c) => wallTone(c, tone))) },
  };
  const declarations = vertexDeclarations(palette.length);
  const programKey = `roof-color-${palette.length}`;

  function injectRoofColor(shader) {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = insertAt(insertAt(shader.vertexShader, COMMON, declarations), COLOR_VERTEX, VERTEX_PICK);
    shader.fragmentShader = insertAt(insertAt(shader.fragmentShader, COMMON, FRAGMENT_DECLARATIONS), COLOR_FRAGMENT, FRAGMENT_PICK, { before: true });
  }
  const sameProgramForEveryMaterial = () => programKey;

  return {
    uniforms,
    get mode() {
      return Object.keys(ROOF_MODES).find((name) => ROOF_MODES[name] === uniforms.roofColorMode.value);
    },
    setMode(name) {
      if (!Object.hasOwn(ROOF_MODES, name)) throw new RangeError(`모르는 건물 색 모드: ${name}`);
      uniforms.roofColorMode.value = ROOF_MODES[name];
    },
    patch(material) {
      material.onBeforeCompile = injectRoofColor;
      material.customProgramCacheKey = sameProgramForEveryMaterial;
      return material;
    },
  };
}
