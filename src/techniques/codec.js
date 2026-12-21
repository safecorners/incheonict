export const JSON_VARIANT = 'codec-json';

export const techniquesFromBuild = (build) => ({ codec: build?.variant !== JSON_VARIANT });

export function variantLink(build, protocol) {
  if (!build?.output) return null;
  if (build.variant === JSON_VARIANT) return { href: protocol === 'file:' ? `../${build.output}` : '../', text: '코덱 빌드 열기' };
  if (build.variant) return null;
  return { href: `variants/${build.output.replace(/\.html$/, `-${JSON_VARIANT}.html`)}`, text: 'JSON 변형 열기' };
}
