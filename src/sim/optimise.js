// Finds the fastest line by gradient descent on lap time itself.
//
// The line is a cubic B-spline of sideways offsets from the centreline, with a
// control point roughly every 16 m. The spline matters: give the solver one free
// number per station and it finds station-to-station zigzags that look fast to
// the simulator but that no car could follow. (tests/ checks that lap times hold
// when the line is resampled four times finer.)
//
// Three things make plain gradient descent work from there:
//
//   * Smoothing. Moving a single control point bends the line sharply, and corner
//     speed depends on curvature, so raw gradients are useless spikes. Each step
//     is passed through (1 - L^2 d2/ds2)^-2, which is cheap (four tridiagonal
//     sweeps) and turns spikes into moves a car could follow.
//   * Local scaling. A hairpin has a far bigger gradient than a fast kink.
//     Steps are normalised by the recent gradient size nearby, so every corner
//     is worked on at once.
//   * A shrinking step. Lap time has creases (the exact spot where braking takes
//     over from cornering), so steps start at tens of centimetres and shrink to
//     millimetres, and the best line seen is always kept.

import { LapSolver } from './lap.js';

const STAGES = 6;
const SPACING = 16; // metres between control points, before rounding

export class Optimiser {
  /**
   * @param track   { n, length, x, y, nx, ny, left, right, env }, where left and
   *                right are the metres of road on each side of the reference line
   * @param car     compiled vehicle
   * @param options { iterations, controls } controls warm-starts from another run
   */
  constructor(track, car, { iterations = 3000, controls = null, spacing = SPACING } = {}) {
    const n = (this.n = track.n);
    this.track = track;
    this.car = car;
    this.total = iterations;
    this.iteration = 0;
    this.solver = new LapSolver(n);
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.o = new Float64Array(n);

    const spline = (this.spline = new LoopSpline(n, Math.max(6, Math.round(track.length / spacing))));
    const k = spline.k;
    const f = () => new Float64Array(k);
    this.p = f(); this.g = f(); this.d = f(); this.tmp = f();
    this.m = f(); this.v = f(); this.local = f();
    // a B-spline stays inside the range of its control points, so keeping each
    // control inside the narrowest road it touches keeps the car on the road
    this.hi = f().fill(Infinity);
    this.lo = f().fill(-Infinity);
    for (let i = 0; i < n; i++) {
      const hi = Math.max(0, track.left[i] - car.halfWidth);
      const lo = Math.min(0, car.halfWidth - track.right[i]);
      for (let q = 0; q < 4; q++) {
        const c = (spline.first[i] + q) % k;
        this.hi[c] = Math.min(this.hi[c], hi);
        this.lo[c] = Math.max(this.lo[c], lo);
      }
    }
    if (controls?.length === k) for (let i = 0; i < k; i++) this.p[i] = clamp(controls[i], this.lo[i], this.hi[i]);

    const h = track.length / k;
    this.smoothers = Array.from({ length: STAGES }, (_, q) =>
      smoother(k, (20 * (6 / 20) ** (q / (STAGES - 1))) / h));
    this.blur = smoother(k, 60 / h);
    this.best = this.p.slice();
    this.time = Infinity;
    this.startTime = 0;
  }

  get done() { return this.iteration >= this.total; }

  step() {
    const { n, track, spline, lo, hi, p, o, x, y, g, d, tmp, m, v, local, solver } = this;
    const B1 = 0.9, B2 = 0.95;
    const progress = this.iteration / this.total;
    const rate = 0.5 * (0.002 / 0.5) ** progress;

    spline.sample(p, o);
    for (let i = 0; i < n; i++) {
      x[i] = track.x[i] + track.nx[i] * o[i];
      y[i] = track.y[i] + track.ny[i] * o[i];
    }
    const t = solver.lap(x, y, track.env, this.car);
    if (this.iteration === 0) this.startTime = t;
    if (t < this.time) { this.time = t; this.best.set(p); }

    solver.gradient(x, y);
    for (let i = 0; i < n; i++) o[i] = solver.gx[i] * track.nx[i] + solver.gy[i] * track.ny[i];
    spline.gather(o, g);
    const k = spline.k;
    for (let i = 0; i < k; i++) {
      // a control already at the edge of the road cannot go further out
      if ((p[i] >= hi[i] && g[i] < 0) || (p[i] <= lo[i] && g[i] > 0)) g[i] = 0;
    }
    const smooth = this.smoothers[Math.min(STAGES - 1, Math.floor(progress * STAGES))];
    smooth(g, tmp);
    smooth(tmp, d);

    let peak = 0;
    for (let i = 0; i < k; i++) {
      tmp[i] = d[i] * d[i];
      if (tmp[i] > peak) peak = tmp[i];
    }
    this.iteration++;
    if (peak === 0) return t;
    this.blur(tmp, local);
    const c1 = rate / (1 - B1 ** this.iteration);
    const c2 = 1 / (1 - B2 ** this.iteration);
    for (let i = 0; i < k; i++) {
      m[i] = B1 * m[i] + (1 - B1) * d[i];
      v[i] = B2 * v[i] + (1 - B2) * (Math.max(0, local[i]) + 1e-3 * peak);
      p[i] = clamp(p[i] - (c1 * m[i]) / Math.sqrt(v[i] * c2), lo[i], hi[i]);
    }
    return t;
  }

  /** The best line so far, with speeds. Safe to call between steps. */
  snapshot() {
    const offsets = this.spline.sample(this.best, new Float64Array(this.n));
    return {
      ...simulate(this.track, this.car, offsets),
      offsets: Float32Array.from(offsets),
      controls: Float32Array.from(this.best),
    };
  }
}

/** Lap a given set of offsets. */
export function simulate(track, car, offsets) {
  const { n } = track;
  const solver = new LapSolver(n);
  const x = new Float64Array(n), y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = track.x[i] + track.nx[i] * offsets[i];
    y[i] = track.y[i] + track.ny[i] * offsets[i];
  }
  const time = solver.lap(x, y, track.env, car);
  return { time, x: Float32Array.from(x), y: Float32Array.from(y), u: Float32Array.from(solver.u) };
}

/** Uniform cubic B-spline on a closed loop, sampled at n evenly spaced stations. */
export class LoopSpline {
  constructor(n, k) {
    this.n = n;
    this.k = k;
    this.first = new Int32Array(n);
    this.w = new Float64Array(n * 4);
    for (let i = 0; i < n; i++) {
      const s = (i / n) * k;
      const j = Math.floor(s);
      const t = s - j;
      const r = 1 - t;
      this.first[i] = (j - 1 + k) % k;
      this.w.set([
        (r * r * r) / 6,
        (3 * t * t * t - 6 * t * t + 4) / 6,
        (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6,
        (t * t * t) / 6,
      ], i * 4);
    }
  }
  sample(p, out) {
    const { n, k, first, w } = this;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let q = 0; q < 4; q++) sum += w[i * 4 + q] * p[(first[i] + q) % k];
      out[i] = sum;
    }
    return out;
  }
  /** Transpose of sample(): turns a per-station gradient into a per-control one. */
  gather(g, out) {
    const { n, k, first, w } = this;
    out.fill(0);
    for (let i = 0; i < n; i++) for (let q = 0; q < 4; q++) out[(first[i] + q) % k] += w[i * 4 + q] * g[i];
    return out;
  }
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Solver for (1 - L^2 d2) out = src on a closed loop, L in stations.
 * Tridiagonal elimination with the wrap-around handled by Sherman-Morrison.
 */
export function smoother(n, L) {
  const a = L * L;
  const b = 1 + 2 * a;
  const gamma = -b;
  const inv = new Float64Array(n);
  const z = new Float64Array(n);
  const diag = (i) => (i === 0 ? b - gamma : i === n - 1 ? b - (a * a) / gamma : b);
  inv[0] = 1 / diag(0);
  for (let i = 1; i < n; i++) inv[i] = 1 / (diag(i) - a * a * inv[i - 1]);
  const sweep = (r, out) => {
    out[0] = r[0] * inv[0];
    for (let i = 1; i < n; i++) out[i] = (r[i] + a * out[i - 1]) * inv[i];
    for (let i = n - 2; i >= 0; i--) out[i] += a * inv[i] * out[i + 1];
  };
  const w = new Float64Array(n);
  w[0] = gamma;
  w[n - 1] = -a;
  sweep(w, z);
  const wrap = -a / gamma;
  const scale = 1 / (1 + z[0] + wrap * z[n - 1]);
  return (src, out) => {
    sweep(src, out);
    const f = (out[0] + wrap * out[n - 1]) * scale;
    for (let i = 0; i < n; i++) out[i] -= f * z[i];
  };
}
