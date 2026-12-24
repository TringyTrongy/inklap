import test from 'node:test';
import assert from 'node:assert/strict';
import { LapSolver } from '../src/sim/lap.js';
import { Optimiser, simulate, smoother } from '../src/sim/optimise.js';
import { VEHICLES, compile } from '../src/sim/vehicles.js';
import { tidy, encode, decode, buildTrack, TrackError } from '../src/sim/track.js';
import { random } from '../src/sim/terrain.js';
import { LapPlayback } from '../src/lap.js';
import { Driver } from '../src/drive.js';
import { SAMPLES } from '../src/samples.js';

const circuit = (stroke) => buildTrack(decode(encode(tidy(stroke))));
const solve = (track, car, options) => {
  const o = new Optimiser(track, car, options);
  while (!o.done) o.step();
  return o;
};

/** A wobbly closed curve with hills, not from the track builder. */
function wobble(n = 400) {
  const x = new Float64Array(n), y = new Float64Array(n), dz = new Float64Array(n), kv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = (i / n) * 2 * Math.PI;
    const r = 300 + 90 * Math.sin(3 * t) + 40 * Math.cos(5 * t + 1);
    x[i] = r * Math.cos(t); y[i] = r * Math.sin(t);
    dz[i] = 0.1 * Math.sin(2 * t); kv[i] = 4e-4 * Math.cos(4 * t);
  }
  return { n, x, y, env: { dz, kv } };
}

test('the gradient matches finite differences', () => {
  const { n, x, y, env } = wobble();
  for (const vehicle of Object.values(VEHICLES)) {
    const car = compile(vehicle);
    const s = new LapSolver(n);
    s.lap(x, y, env, car);
    s.gradient(x, y);
    const gx = s.gx.slice();
    let error = 0, size = 0;
    for (let q = 0; q < 60; q++) {
      const i = (q * 37) % n, h = 1e-6, keep = x[i];
      x[i] = keep + h; const a = s.lap(x, y, env, car);
      x[i] = keep - h; const b = s.lap(x, y, env, car);
      x[i] = keep;
      const slope = (a - b) / (2 * h);
      error += (gx[i] - slope) ** 2; size += slope ** 2;
    }
    assert.ok(Math.sqrt(error / size) < 1e-4, `${vehicle.id}: relative error ${Math.sqrt(error / size)}`);
  }
});

test('a constant-radius circle gives the textbook cornering speed', () => {
  const n = 600, R = 80;
  const x = new Float64Array(n), y = new Float64Array(n), flat = new Float64Array(n);
  for (let i = 0; i < n; i++) { const t = (i / n) * 2 * Math.PI; x[i] = R * Math.cos(t); y[i] = R * Math.sin(t); }
  const car = compile(VEHICLES.hatch); // no downforce, so v^2 = mu g R
  const time = new LapSolver(n).lap(x, y, { dz: flat, kv: flat }, car);
  const expected = (2 * Math.PI * R) / Math.sqrt(car.mu * 9.81 * R);
  assert.ok(Math.abs(time / expected - 1) < 0.002, `${time} vs ${expected}`);
});

test('smoother solves (1 - L^2 d2) on a loop', () => {
  const n = 50, L = 3, r = random(4);
  const src = Float64Array.from({ length: n }, r), out = new Float64Array(n);
  smoother(n, L)(src, out);
  for (let i = 0; i < n; i++) {
    const back = out[i] - L * L * (out[(i + 1) % n] - 2 * out[i] + out[(i + n - 1) % n]);
    assert.ok(Math.abs(back - src[i]) < 1e-9);
  }
});

test('the solved line is quicker, stays on the road, and different starts agree', () => {
  const track = circuit(SAMPLES.harbour), car = compile(VEHICLES.formula);
  const a = solve(track, car);
  assert.ok(a.time < a.startTime * 0.95);
  a.snapshot().offsets.forEach((o, i) => assert.ok(Math.abs(o) <= track.left[i] - car.halfWidth + 1e-6));
  const controls = Float64Array.from(a.p, (_, i) => 4 * Math.sin(i * 0.7));
  const b = solve(track, car, { controls });
  assert.ok(Math.abs(a.time - b.time) < 0.3, `${a.time} vs ${b.time}`);
});

test('random nudges cannot find a clearly better line', () => {
  const track = circuit(SAMPLES.ridge), car = compile(VEHICLES.gt);
  const o = solve(track, car);
  const r = random(12);
  const { spline, lo, hi } = o;
  let best = o.time;
  const p = o.best.slice(), offsets = new Float64Array(track.n);
  for (let q = 0; q < 1500; q++) {
    const trial = p.slice(), at = Math.floor(r() * spline.k), size = (r() - 0.5) * 0.6;
    for (const [d, w] of [[-1, 0.5], [0, 1], [1, 0.5]]) {
      const i = (at + d + spline.k) % spline.k;
      trial[i] = Math.min(hi[i], Math.max(lo[i], trial[i] + size * w));
    }
    const t = simulate(track, car, spline.sample(trial, offsets)).time;
    if (t < best) { best = t; p.set(trial); }
  }
  assert.ok(o.time - best < 0.15, `hill climbing found ${(o.time - best).toFixed(3)} s`);
});

test('a separate time-stepped driver can follow the line, and cannot beat it', () => {
  const track = circuit(SAMPLES.crossover), car = compile(VEHICLES.formula);
  const lap = new LapPlayback(track, solve(track, car).snapshot(), car);
  const d = new Driver(track, car, { deck: new Uint8Array(track.n) }, lap);
  const times = [];
  for (let t = 0; t < 300 && times.length < 2; t += 1 / 120) {
    const p = d.pose;
    const aim = lap.sample(lap.timeAt((d.station + (6 + p.v * 0.22) / track.ds) % track.n));
    const angle = Math.atan2(aim.y - p.y, aim.x - p.x) - p.heading;
    const want = (2 * Math.sin(angle)) / Math.hypot(aim.x - p.x, aim.y - p.y);
    const lock = Math.min(1 / 9, (1.12 * car.mu * (9.81 + car.aero * p.v * p.v)) / (p.v * p.v));
    const target = lap.sample(lap.timeAt((d.station + (0.06 * p.v) / track.ds) % track.n)).v * 0.985;
    const done = d.step(1 / 120, {
      steer: Math.max(-1, Math.min(1, want / lock)), throttle: p.v < target ? 1 : 0, brake: p.v > target * 1.02 ? 1 : 0, analogue: true,
    });
    if (done) times.push(done);
  }
  assert.equal(times.length, 2);
  for (const t of times) assert.ok(t > lap.time && t < lap.time * 1.03, `${t} vs ${lap.time}`);
});

test('scribbles become circuits, or a clear refusal', () => {
  let built = 0;
  for (let s = 0; s < 40; s++) {
    const r = random(s * 7 + 1), a = Array.from({ length: 5 }, () => r() * 6.28), b = Array.from({ length: 5 }, r);
    const stroke = [];
    for (let i = 0; i < 160; i++) {
      const t = (i / 160) * 6.283;
      let x = 0, y = 0;
      for (let q = 1; q < 5; q++) {
        x += (420 / q) * Math.cos(q * t + a[q]) * (b[q] + 0.3);
        y += (300 / q) * Math.sin(q * t + a[(q + 2) % 5]) * (b[(q + 1) % 5] + 0.3);
      }
      stroke.push([x + r() * 4, y + r() * 4]);
    }
    try {
      const code = encode(tidy(stroke));
      const track = buildTrack(decode(code)), again = buildTrack(decode(code));
      assert.deepEqual(track.x, again.x);
      assert.ok(track.kappa.every((k) => Math.abs(k) < 1 / 8.9));
      for (const c of track.crossings) assert.ok(c.clear >= 5);
      built++;
    } catch (e) {
      if (!(e instanceof TrackError)) throw e;
    }
  }
  assert.ok(built > 34, `${built} of 40`);
  assert.throws(() => tidy([[0, 0], [10, 0], [20, 5]]), TrackError);
  assert.throws(() => decode('<script>'), TrackError);
});
