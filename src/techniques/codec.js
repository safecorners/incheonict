import { ROOF_FLAG } from '../layers/roof-color.js';
import { VIEW_FLAG } from '../camera-fit.js';

export const JSON_VARIANT = 'codec-json';
export const ROOF_COLOR_VARIANT = 'roof-color';

export const techniquesFromBuild = (build) => ({ codec: build?.variant !== JSON_VARIANT });

export const experimentFlags = (build) => (build?.variant === ROOF_COLOR_VARIANT ? [ROOF_FLAG, VIEW_FLAG] : []);

export function variantLink(build, protocol) {
  if (!build?.output) return null;
  if (build.variant === JSON_VARIANT) return { href: protocol === 'file:' ? `../${build.output}` : '../', text: '코덱 빌드 열기' };
  if (build.variant) return null;
  return { href: `variants/${build.output.replace(/\.html$/, `-${JSON_VARIANT}.html`)}`, text: 'JSON 변형 열기' };
}
