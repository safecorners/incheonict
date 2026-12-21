export const GROWTH_FUNCTIONS = `
float standing( float yearCode, float growthYear, float growthSpan ) {
  if ( yearCode < 0.5 ) return 1.0;
  return clamp( ( growthYear - yearCode ) / growthSpan, 0.0, 1.0 );
}
float roofHeight( float fullHeight, float yearCode, float stands, float unknownHeight ) {
  if ( yearCode < 0.5 ) return min( fullHeight, unknownHeight );
  return fullHeight * stands;
}
float standingFloors( float floors, float yearCode, float stands, float unknownHeight ) {
  if ( yearCode < 0.5 ) return floors * step( 1000.0, unknownHeight );
  return floors * stands;
}`;

export const STRATA_FUNCTIONS = `
float layerLine( float heightFraction, float floors, float perPixel ) {
  float floorPixels = 1.0 / ( max( floors, 1.0 ) * perPixel );
  float level = heightFraction * floors;
  float boundary = floor( level + 0.5 );
  float isInside = step( 0.5, boundary ) * step( boundary, floors - 0.5 );
  float offsetPixels = min( fract( level ), 1.0 - fract( level ) ) * floorPixels;
  return isInside * ( 1.0 - smoothstep( 0.25, 0.75, offsetPixels ) ) * smoothstep( 3.0, 8.0, floorPixels );
}
float topFold( float heightFraction, float perPixel, float isWall ) {
  float belowTopPixels = ( 1.0 - heightFraction ) / perPixel;
  return isWall * ( 1.0 - smoothstep( 0.35, 0.85, belowTopPixels ) ) * smoothstep( 2.0, 6.0, 1.0 / perPixel );
}
float paperGrain( float noise, float amount ) {
  return 1.0 + amount * ( noise / 63.5 - 1.0 );
}
float strataLight( float heightFraction, float floors, float noise, float perPixel, float isWall, float lineDark, float foldLight, float grain, float enabled ) {
  float lined = 1.0 - lineDark * layerLine( heightFraction, floors, perPixel );
  float folded = 1.0 + foldLight * topFold( heightFraction, perPixel, isWall );
  return mix( 1.0, lined * folded * paperGrain( noise, grain ), enabled );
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

export const PENCIL_FUNCTIONS = `
float pencilFade( float eyeDistance, float reach ) {
  return 1.0 - smoothstep( 0.6 * reach, reach, eyeDistance );
}`;

export const PENCIL_VERTEX_DECLARATIONS = `
uniform vec3 uEye;
uniform float uPencilReach;
varying float vPencilFade;
${PENCIL_FUNCTIONS}`;

export const PENCIL_VERTEX = `
float pencilDistance = distance( ( modelMatrix * vec4( transformed, 1.0 ) ).xyz, uEye );
float pencilPull = 0.0015 * pencilDistance;
mvPosition.xyz += isPerspectiveMatrix( projectionMatrix ) ? - pencilPull * normalize( mvPosition.xyz ) : vec3( 0.0, 0.0, pencilPull );
gl_Position = projectionMatrix * mvPosition;
vPencilFade = pencilFade( pencilDistance, uPencilReach ) * step( 0.0001, surfaceStands );`;

export const PENCIL_FRAGMENT_DECLARATIONS = `
varying float vPencilFade;`;

export const PENCIL_FRAGMENT = `
diffuseColor.a *= vPencilFade;`;

export const PAPER_VERTEX_DECLARATIONS = `
varying float vHeightFraction;
varying vec2 vPaper;`;

export const PAPER_VERTEX = `
vHeightFraction = surfaceIsTop;
vPaper = vec2( floor( surfaceCode.r * 0.5 ), standingFloors( surfaceCode.b, surfaceCode.g, surfaceStands, uUnknownHeight ) );`;

export const PAPER_FRAGMENT_DECLARATIONS = `
uniform float uWallBase;
uniform float uDpr;
uniform float uStrata;
uniform float uLayerLine;
uniform float uTopFold;
uniform float uGrain;
varying float vHeightFraction;
varying vec2 vPaper;
${STRATA_FUNCTIONS}`;

export const PAPER_FRAGMENT = `
float surfaceStep = fwidth( vHeightFraction ) * uDpr;
float surfaceIsWall = step( 0.00001, surfaceStep );
diffuseColor.rgb *= mix( uWallBase, 1.0, vHeightFraction );
diffuseColor.rgb *= strataLight( vHeightFraction, vPaper.y, vPaper.x, max( surfaceStep, 0.00001 ), surfaceIsWall, uLayerLine, uTopFold, uGrain, uStrata );`;
