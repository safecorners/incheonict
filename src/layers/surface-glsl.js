export const GROWTH_FUNCTIONS = `
float standing( float yearCode, float growthYear, float growthSpan ) {
  if ( yearCode < 0.5 ) return 1.0;
  return clamp( ( growthYear - yearCode ) / growthSpan, 0.0, 1.0 );
}
float roofHeight( float fullHeight, float yearCode, float stands, float unknownHeight ) {
  if ( yearCode < 0.5 ) return min( fullHeight, unknownHeight );
  return fullHeight * stands;
}`;

export const GROWTH_VERTEX_DECLARATIONS = `
attribute vec3 surfaceCode;
uniform vec2 uGrowth;
uniform float uUnknownHeight;
${GROWTH_FUNCTIONS}`;

export const GROWTH_VERTEX = `
float surfaceIsTop = mod( surfaceCode.r, 2.0 );
float surfaceStands = standing( surfaceCode.g, uGrowth.x, uGrowth.y );
transformed.y = mix( transformed.y, roofHeight( transformed.y, surfaceCode.g, surfaceStands, uUnknownHeight ), surfaceIsTop );
transformed *= step( 0.0001, surfaceStands );`;

export const PAPER_VERTEX_DECLARATIONS = `
varying float vHeightFraction;`;

export const PAPER_VERTEX = `
vHeightFraction = surfaceIsTop;`;

export const PAPER_FRAGMENT_DECLARATIONS = `
uniform float uWallBase;
varying float vHeightFraction;`;

export const PAPER_FRAGMENT = `
diffuseColor.rgb *= mix( uWallBase, 1.0, vHeightFraction );`;
