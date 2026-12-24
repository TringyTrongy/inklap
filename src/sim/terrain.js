// The land itself: smooth rolling hills from a few octaves of value noise.
// Everything (track heights, the ground mesh, trees) reads this one function.

function hash(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Gradient noise, about -0.7 to 0.7. */
function noise(x, y, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const g = (cx, cy) => {
    const a = hash(ix + cx, iy + cy, seed) * Math.PI * 2;
    return Math.cos(a) * (fx - cx) + Math.sin(a) * (fy - cy);
  };
  const a = g(0, 0), b = g(1, 0), c = g(0, 1), d = g(1, 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export const RELIEF = 62; // metres from the lake to the highest hill, roughly

/** Ground height in metres at (x, y). Below 0 is lake bed. */
export function landHeight(x, y) {
  // bend the coordinates a little so valleys wander
  const wx = x + 130 * noise(x / 520, y / 520, 5), wy = y + 130 * noise(x / 520 + 7, y / 520, 6);
  const h = 0.47 +
    0.62 * noise(wx / 780 + 3.7, wy / 780 + 9.1, 11) +
    0.27 * noise((wx * 0.8 + wy * 0.6) / 330 + 1.3, (wy * 0.8 - wx * 0.6) / 330 + 4.2, 23) +
    0.07 * noise(x / 130, y / 130, 37);
  return RELIEF * (h - 0.17) * 1.3;
}

/** Above 0 is woodland; bigger is denser. */
export function woodland(x, y) {
  const wx = x + 60 * noise(x / 150, y / 150, 61), wy = y + 60 * noise(x / 150, y / 150 + 9, 62);
  return noise(wx / 260 + 40, wy / 260 + 12, 71) + 0.35 * noise((wx + wy) / 95, (wy - wx) / 95, 83) - 0.13;
}

export function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
