import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

import { DEFAULT_SUN_TIME, INCHEON, solarPosition, sunDirection } from '../src/geo/sun.js';

const near = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} (기대 ${expected} ± ${tolerance})`);
const noonOf = (month, day) => {
  let best = null;
  for (let minute = 0; minute < 24 * 60; minute += 1) {
    const at = solarPosition({ month, day, hour: 0, minute });
    if (!best || at.elevation_deg > best.elevation_deg) best = { ...at, minute };
  }
  return best;
};

test('기본 시각은 10월 20일 10:00이고 고도 33°, 방위 138° 안팎이다', () => {
  assert.deepEqual({ ...DEFAULT_SUN_TIME }, { month: 10, day: 20, hour: 10, minute: 0 });
  const { elevation_deg, azimuth_deg } = solarPosition(DEFAULT_SUN_TIME);
  near(elevation_deg, 33, 1, '고도');
  near(azimuth_deg, 138, 1, '방위');
});

test('절기별 남중 고도는 90° − 위도 + 적위와 맞는다', () => {
  for (const [month, day, declination_deg] of [[3, 20, 0], [6, 21, 23.44], [9, 23, 0], [12, 21, -23.44]]) {
    const noon = noonOf(month, day);
    near(noon.elevation_deg, 90 - INCHEON.lat + declination_deg, 0.5, `${month}/${day} 남중 고도`);
    near(noon.azimuth_deg, 180, 1, `${month}/${day} 남중 방위`);
  }
});

test('인천의 남중은 표준시 정오보다 늦다(경도 126.66°는 135°보다 서쪽)', () => {
  const noon = noonOf(4, 15);
  assert.ok(noon.minute > 12 * 60 + 25 && noon.minute < 12 * 60 + 45, `${noon.minute}분`);
});

test('하지에는 동짓날보다 해가 북쪽에서 뜬다', () => {
  const summer = solarPosition({ month: 6, day: 21, hour: 6, minute: 0 });
  const winter = solarPosition({ month: 12, day: 21, hour: 8, minute: 30 });
  assert.ok(summer.azimuth_deg < 90 && winter.azimuth_deg > 90);
});

test('한밤중에는 고도가 음수다', () => {
  assert.ok(solarPosition({ month: 10, day: 20, hour: 0, minute: 30 }).elevation_deg < -30);
});

test('해 방향은 x 동, y 위, z 남의 단위 벡터다', () => {
  for (const [elevation_deg, azimuth_deg, expected] of [[0, 90, [1, 0, 0]], [0, 180, [0, 0, 1]], [0, 270, [-1, 0, 0]], [0, 0, [0, 0, -1]], [90, 123, [0, 1, 0]]]) {
    sunDirection({ elevation_deg, azimuth_deg }).forEach((v, i) => near(v, expected[i], 1e-12, `고도 ${elevation_deg} 방위 ${azimuth_deg}의 ${i}축`));
  }
  const morning = sunDirection(solarPosition(DEFAULT_SUN_TIME));
  near(Math.hypot(...morning), 1, 1e-12, '길이');
  assert.ok(morning[0] > 0 && morning[2] > 0, '오전 10시 해는 남동쪽이다');
  assert.ok(sunDirection(solarPosition({ month: 10, day: 20, hour: 16, minute: 0 }))[0] < 0, '오후 해는 서쪽이다');
});

test('실행 환경의 시간대와 무관하다', () => {
  const script = "import('./src/geo/sun.js').then((m) => console.log(JSON.stringify(m.solarPosition(m.DEFAULT_SUN_TIME))))";
  const inZone = (TZ) => execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url), env: { ...process.env, TZ }, encoding: 'utf8' });
  assert.equal(inZone('Asia/Seoul'), inZone('America/Los_Angeles'));
});
