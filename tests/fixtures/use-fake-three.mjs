import { registerHooks } from 'node:module';

const FAKE_THREE_URL = new URL('./fake-three.mjs', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') return { url: FAKE_THREE_URL, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
