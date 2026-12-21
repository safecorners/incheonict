const BUILT_INS = {
  abs: Math.abs,
  floor: Math.floor,
  min: Math.min,
  max: Math.max,
  exp: Math.exp,
  pow: Math.pow,
  sqrt: Math.sqrt,
  fract: (v) => v - Math.floor(v),
  mod: (a, b) => a - b * Math.floor(a / b),
  clamp: (v, low, high) => Math.min(Math.max(v, low), high),
  mix: (a, b, t) => a * (1 - t) + b * t,
  step: (edge, v) => (v < edge ? 0 : 1),
  smoothstep(low, high, v) {
    const t = Math.min(Math.max((v - low) / (high - low), 0), 1);
    return t * t * (3 - 2 * t);
  },
};

const FUNCTION_HEAD = /^float (\w+)\(([^)]*)\)/gm;

export function scalarFunctions(glsl, uniforms = {}) {
  const names = [...glsl.matchAll(FUNCTION_HEAD)].map((m) => m[1]);
  const js = glsl
    .replace(FUNCTION_HEAD, (_, name, parameters) => `function ${name}(${parameters.replaceAll('float ', '')})`)
    .replace(/^(\s+)float /gm, '$1let ');
  const scope = { ...BUILT_INS, ...uniforms };
  return new Function(...Object.keys(scope), `${js}\nreturn { ${names.join(', ')} };`)(...Object.values(scope));
}
