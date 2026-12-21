export const MODEL = 'model';
export const FIRE = 'fire';
export const CHILDREN = 'children';

export const DEFAULT_LAYER_MODE = MODEL;
export const LAYER_MODES = Object.freeze([
  Object.freeze({ value: MODEL, label: '모형' }),
  Object.freeze({ value: FIRE, label: '소방' }),
  Object.freeze({ value: CHILDREN, label: '어린이' }),
]);
