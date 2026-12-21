import { srgbByteToLinear } from '../color/oklab.js';

const UP = [0, 1, 0];

export const hexToLinear = (hex) => [1, 3, 5].map((at) => srgbByteToLinear(parseInt(hex.slice(at, at + 2), 16)));
export const luminance = ([red, green, blue]) => 0.2126 * red + 0.7152 * green + 0.0722 * blue;
export const illuminated = (albedo, light) => albedo.map((c, i) => c * light[i]);

const facing = (normal, direction) => Math.max(0, normal[0] * direction[0] + normal[1] * direction[1] + normal[2] * direction[2]);

export function surfaceLight(lights, sunDirection, normal, { sunlit = true } = {}) {
  const skyShare = 0.5 * normal[1] + 0.5;
  const sunShare = sunlit ? lights.sunIntensity * facing(normal, sunDirection) : 0;
  return lights.sunColor.map((sun, i) => {
    const ambient = lights.skyIntensity * (lights.bounceColor[i] * (1 - skyShare) + lights.skyColor[i] * skyShare);
    return (sun * sunShare + ambient) / Math.PI;
  });
}

export const groundPlateColor = (lights, sunDirection) => surfaceLight(lights, sunDirection, UP).map((light) => 1 / light);

export function shadeRatio(lights, sunDirection) {
  const shaded = surfaceLight(lights, sunDirection, UP, { sunlit: false });
  return illuminated(shaded, groundPlateColor(lights, sunDirection));
}

const sunlitGround = (lights, sunDirection) => luminance(surfaceLight(lights, sunDirection, UP));

export function daylightAt(lights, usualDirection, sunDirection) {
  const sunIntensity = lights.sunIntensity * Math.min(1, Math.sqrt(sunDirection[1] / usualDirection[1]));
  const bySun = sunlitGround({ ...lights, sunIntensity, skyIntensity: 0 }, sunDirection);
  const byUnitSky = sunlitGround({ ...lights, sunIntensity: 0, skyIntensity: 1 }, sunDirection);
  return { ...lights, sunIntensity, skyIntensity: (sunlitGround(lights, usualDirection) - bySun) / byUnitSky };
}
