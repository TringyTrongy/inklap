// Plays a solved line back in real time: where is the car t seconds into the lap?
export class LapPlayback {
  constructor(track, line, car) {
    this.track = track;
    this.line = line;
    this.car = car;
    const n = (this.n = track.n);
    this.v = Float32Array.from(line.u, Math.sqrt);
    this.at = new Float64Array(n + 1);
    this.len = new Float32Array(n);
    this.ax = new Float32Array(n);
    this.kappa = new Float32Array(n);
    this.pedal = new Float32Array(n); // -1 full brake .. 1 full throttle
    const { x, y } = line;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.len[i] = Math.hypot(x[j] - x[i], y[j] - y[i]);
      this.at[i + 1] = this.at[i] + (2 * this.len[i]) / (this.v[i] + this.v[j]);
    }
    this.time = this.at[n];
    this.top = 0;
    for (let i = 0; i < n; i++) {
      const h = (i + n - 1) % n, j = (i + 1) % n;
      this.ax[i] = (line.u[j] - line.u[i]) / (2 * this.len[i]);
      const ax = x[i] - x[h], ay = y[i] - y[h], bx = x[j] - x[i], by = y[j] - y[i];
      this.kappa[i] = (2 * (ax * by - ay * bx)) / (this.len[h] * this.len[i] * Math.hypot(x[j] - x[h], y[j] - y[h]));
      const push = this.ax[i] + car.drag * line.u[i] + car.roll + (9.81 * track.env.dz[i]) / this.len[i];
      const engine = car.power / this.v[i];
      this.pedal[i] = push >= 0 ? Math.min(1, push / Math.min(engine, 14)) : Math.max(-1, push / Math.min(car.brakeMax, car.mu * (9.81 + car.aero * line.u[i])));
      this.top = Math.max(this.top, this.v[i]);
    }
  }

  /** Fills and returns `out` with the car's state at time t (wraps every lap). */
  sample(t, out = {}) {
    const { n, at, track, line } = this;
    t = ((t % this.time) + this.time) % this.time;
    let lo = 0, hi = n;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (at[m] <= t) lo = m; else hi = m; }
    const i = lo, j = (i + 1) % n;
    const dt = t - at[i], T = at[i + 1] - at[i];
    const a = (this.v[j] - this.v[i]) / T;
    const f = Math.min(1, (this.v[i] * dt + 0.5 * a * dt * dt) / this.len[i]);
    const mix = (arr) => arr[i] + (arr[j] - arr[i]) * f;
    const h = (i + n - 1) % n, k = (j + 1) % n;
    const cr = (p) => 0.5 * (2 * p[i] + (p[j] - p[h]) * f + (2 * p[h] - 5 * p[i] + 4 * p[j] - p[k]) * f * f + (3 * p[i] - p[h] - 3 * p[j] + p[k]) * f * f * f);
    const dcr = (p) => 0.5 * ((p[j] - p[h]) + 2 * (2 * p[h] - 5 * p[i] + 4 * p[j] - p[k]) * f + 3 * (3 * p[i] - p[h] - 3 * p[j] + p[k]) * f * f);
    out.t = t;
    out.station = i + f;
    out.x = cr(line.x); out.y = cr(line.y); out.z = cr(track.z);
    out.heading = Math.atan2(dcr(line.y), dcr(line.x));
    out.pitch = Math.atan2(dcr(track.z), Math.hypot(dcr(line.x), dcr(line.y)));
    out.v = mix(this.v);
    out.kappa = mix(this.kappa);
    out.ax = mix(this.ax);
    out.ay = out.v * out.v * out.kappa;
    out.pedal = mix(this.pedal);
    return out;
  }

  /** Time at which this lap passes a (fractional) station. */
  timeAt(station) {
    const i = Math.floor(station) % this.n;
    return this.at[i] + (this.at[i + 1] - this.at[i]) * (station - Math.floor(station));
  }
}

export function gearFor(v, gears, current = 1) {
  let g = current;
  while (g < gears.length && v > gears[g - 1] * 0.985) g++;
  while (g > 1 && v < gears[g - 2] * 0.9) g--;
  return g;
}

export const formatTime = (t) => {
  if (!isFinite(t)) return '-:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return m > 0 ? `${m}:${s.toFixed(3).padStart(6, '0')}` : s.toFixed(3);
};
