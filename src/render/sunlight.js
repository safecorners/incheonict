import { DEFAULT_SUN_MINUTES, sunDirectionAt } from '../geo/sun.js';
import { daylightAt, groundPlateColor } from '../techniques/exposure.js';

export function createSunlight({ sun, hemisphere, lights }) {
  const usualDirection = sunDirectionAt(DEFAULT_SUN_MINUTES);
  let shown_min = DEFAULT_SUN_MINUTES;
  let now = null;

  function at(minutes) {
    const direction = sunDirectionAt(minutes);
    return { direction, lights: daylightAt(lights, usualDirection, direction) };
  }

  function setMinutes(minutes) {
    shown_min = minutes;
    now = at(minutes);
    sun.intensity = now.lights.sunIntensity;
    hemisphere.intensity = now.lights.skyIntensity;
  }
  setMinutes(DEFAULT_SUN_MINUTES);

  return {
    at,
    now: () => now,
    minutes: () => shown_min,
    setMinutes,
    plateColorFor: (direction) => groundPlateColor(now.lights, direction),
  };
}
