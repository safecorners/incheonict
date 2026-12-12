const gapOutside = (v, lo, hi) => Math.max(lo - v, 0, v - hi);

export function farChunks(boxes, [ex, ey, ez], distance_m) {
  const far = new Uint8Array(boxes.length);
  if (distance_m === false) return far;
  boxes.forEach(([x0, y0, z0, x1, y1, z1], k) => {
    const gap = Math.hypot(gapOutside(ex, x0, x1), gapOutside(ey, y0, y1), gapOutside(ez, z0, z1));
    far[k] = gap > distance_m ? 1 : 0;
  });
  return far;
}
