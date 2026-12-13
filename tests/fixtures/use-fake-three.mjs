import { registerHooks } from 'node:module';

const FAKE_THREE_URL = new URL('./fake-three.mjs', import.meta.url).href;
const FAKE_ADDONS_URL = new URL('./fake-three-addons.mjs', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') return { url: FAKE_THREE_URL, shortCircuit: true };
    if (specifier.startsWith('three/addons/postprocessing/')) return { url: FAKE_ADDONS_URL, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
