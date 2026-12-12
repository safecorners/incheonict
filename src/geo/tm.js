// 횡메르카토르(TM) 정·역변환. 외부 라이브러리 없이 Krüger 급수(n⁴ 차수)로 구현한다.
// 중앙경선에서 수백 km 안에서 mm 수준으로 정확하다.
// 참고: C. F. F. Karney, "Transverse Mercator with an accuracy of a few nanometers", J. Geodesy 85 (2011).
const DEG = Math.PI / 180;

// EPSG:5186 Korea 2000 / Central Belt 2010 (GRS80). 건물 SHP의 .prj와 같다.
export const EPSG5186 = Object.freeze({
  a: 6378137, invF: 298.257222101, lat0: 38, lon0: 127, k0: 1, fe: 200000, fn: 600000,
});

const cache = new WeakMap();

// 매개변수마다 한 번만 계수를 계산한다.
function constants(p) {
  let c = cache.get(p);
  if (c) return c;
  const f = 1 / p.invF;
  const n = f / (2 - f);
  const n2 = n * n, n3 = n2 * n, n4 = n3 * n;
  const e = Math.sqrt(f * (2 - f));
  const A = (p.a / (1 + n)) * (1 + n2 / 4 + n4 / 64);
  const alpha = [
    n / 2 - (2 * n2) / 3 + (5 * n3) / 16 + (41 * n4) / 180,
    (13 * n2) / 48 - (3 * n3) / 5 + (557 * n4) / 1440,
    (61 * n3) / 240 - (103 * n4) / 140,
    (49561 * n4) / 161280,
  ];
  const beta = [
    n / 2 - (2 * n2) / 3 + (37 * n3) / 96 - n4 / 360,
    n2 / 48 + n3 / 15 - (437 * n4) / 1440,
    (17 * n3) / 480 - (37 * n4) / 840,
    (4397 * n4) / 161280,
  ];
  c = { e, A, alpha, beta };
  // 원점위도의 자오선 호(정규화): 경도차 0에서의 ξ
  c.xi0 = forwardXiEta(p.lat0 * DEG, 0, c)[0];
  cache.set(p, c);
  return c;
}

function forwardXiEta(phi, dLambda, { e, alpha }) {
  const sinPhi = Math.sin(phi);
  const t = Math.sinh(Math.atanh(sinPhi) - e * Math.atanh(e * sinPhi));
  const xiP = Math.atan2(t, Math.cos(dLambda));
  const etaP = Math.atanh(Math.sin(dLambda) / Math.sqrt(1 + t * t));
  let xi = xiP, eta = etaP;
  for (let j = 1; j <= 4; j++) {
    xi += alpha[j - 1] * Math.sin(2 * j * xiP) * Math.cosh(2 * j * etaP);
    eta += alpha[j - 1] * Math.cos(2 * j * xiP) * Math.sinh(2 * j * etaP);
  }
  return [xi, eta];
}

// [lon, lat](도) → [x, y](m, 동향·북향)
export function tmForward([lon, lat], p) {
  const c = constants(p);
  const [xi, eta] = forwardXiEta(lat * DEG, (lon - p.lon0) * DEG, c);
  const x = p.fe + p.k0 * c.A * eta;
  const y = p.fn + p.k0 * c.A * (xi - c.xi0);
  return [x, y];
}

// [x, y](m) → [lon, lat](도)
export function tmInverse([x, y], p) {
  const c = constants(p);
  const xi = (y - p.fn) / (p.k0 * c.A) + c.xi0;
  const eta = (x - p.fe) / (p.k0 * c.A);
  let xiP = xi, etaP = eta;
  for (let j = 1; j <= 4; j++) {
    xiP -= c.beta[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    etaP -= c.beta[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const dLambda = Math.atan2(Math.sinh(etaP), Math.cos(xiP));
  const tauP = Math.sin(xiP) / Math.sqrt(Math.sinh(etaP) ** 2 + Math.cos(xiP) ** 2);
  const lat = Math.atan(conformalToGeodeticTan(tauP, c.e)) / DEG;
  return [p.lon0 + dLambda / DEG, lat];
}

// 등각위도의 tan(τ′)에서 측지위도의 tan(τ)를 뉴턴 반복으로 구한다 (Karney 2011, 식 19–21).
function conformalToGeodeticTan(tauP, e) {
  const e2 = e * e;
  let tau = tauP;
  for (let i = 0; i < 10; i++) {
    const s = Math.sqrt(1 + tau * tau);
    const sigma = Math.sinh(e * Math.atanh((e * tau) / s));
    const tauI = tau * Math.sqrt(1 + sigma * sigma) - sigma * s;
    const dTau = ((tauP - tauI) / Math.sqrt(1 + tauI * tauI)) * ((1 + (1 - e2) * tau * tau) / ((1 - e2) * s));
    tau += dTau;
    if (Math.abs(dTau) < 1e-14) break;
  }
  return tau;
}

export const epsg5186ToWgs84 = (xy) => tmInverse(xy, EPSG5186);
export const wgs84ToEpsg5186 = (lonLat) => tmForward(lonLat, EPSG5186);
