export const AO_SAMPLES = 16;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function aoParameters(viewDistance_m, look) {
  const radius = Math.round(clamp(viewDistance_m * look.radiusPerViewMeter, look.minRadius_m, look.maxRadius_m));
  return {
    radius,
    thickness: radius * look.thicknessPerRadius,
    distanceExponent: look.distanceExponent,
    scale: look.scale,
    samples: AO_SAMPLES,
    blendIntensity: look.blendIntensity,
  };
}
