import { DEFAULT_SUN_MINUTES, SUN_DAY, sunDirectionAt } from '../geo/sun.js';
import { SAMPLE_COUNT, dayPoint } from '../techniques/develop.js';
import { daylightAt, groundPlateColor } from '../techniques/exposure.js';

export function createSunlight({ sun, hemisphere, lights }) {
  const usualDirection = sunDirectionAt(DEFAULT_SUN_MINUTES);
  let shown_min = DEFAULT_SUN_MINUTES;
  let now = null;
  let shining = null;
  let wholeDay = null;

  function at(minutes) {
    const direction = sunDirectionAt(minutes);
    return { direction, lights: daylightAt(lights, usualDirection, direction) };
  }

  const momentsOfDay = () => Array.from({ length: SAMPLE_COUNT }, (_, i) => at(SUN_DAY.from_min + (SUN_DAY.to_min - SUN_DAY.from_min) * dayPoint(i)));

  function shine(moment) {
    shining = moment;
    sun.intensity = moment.lights.sunIntensity;
    hemisphere.intensity = moment.lights.skyIntensity;
  }

  function setMinutes(minutes) {
    shown_min = minutes;
    now = at(minutes);
    shine(now);
  }
  setMinutes(DEFAULT_SUN_MINUTES);

  return {
    at,
    now: () => now,
    minutes: () => shown_min,
    setMinutes,
    shine,
    setWholeDay(on) { wholeDay = on ? momentsOfDay() : null; },
    sampleMoment: (index) => wholeDay?.[index] ?? now,
    plateColorFor: (direction) => groundPlateColor(shining.lights, direction),
  };
}
