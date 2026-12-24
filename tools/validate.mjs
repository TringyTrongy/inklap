// How close is the simulator to reality? Runs it on real circuit geometry and
// compares with the fastest 2019 qualifying laps.
//
//   node tools/validate.mjs
//
// Circuit centrelines and widths are downloaded, not bundled: they come from the
// TUM racetrack-database (https://github.com/TUMFTM/racetrack-database, LGPL-3.0).
// Qualifying times are from the 2019 pole position table on formula1.com.
// The circuits are treated as flat, at sea level, with one car setup everywhere.
import { Optimiser, smoother } from '../src/sim/optimise.js';
import { compile, VEHICLES } from '../src/sim/vehicles.js';

const POLE = {
  Austin: 92.029, Budapest: 74.572, Catalunya: 75.406, Hockenheim: 71.767, Melbourne: 80.486,
  MexicoCity: 75.024, Montreal: 70.24, Monza: 79.307, Sakhir: 87.866, SaoPaulo: 67.508,
  Shanghai: 91.547, Silverstone: 85.093, Sochi: 91.628, Spa: 102.519, Spielberg: 63.003,
  Suzuka: 87.064, YasMarina: 94.779,
};
const STEP = 4;

async function load(name) {
  const res = await fetch(`https://raw.githubusercontent.com/TUMFTM/racetrack-database/master/tracks/${name}.csv`);
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  const rows = (await res.text()).trim().split('\n').slice(1).map((l) => l.split(',').map(Number)); // x, y, right, left
  const m = rows.length;
  const edges = { left: [], right: [] };
  rows.forEach(([x, y, right, left], i) => {
    const a = rows[(i + m - 1) % m], b = rows[(i + 1) % m];
    const h = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / h, ny = (b[0] - a[0]) / h;
    edges.left.push([x + nx * left, y + ny * left]);
    edges.right.push([x - nx * right, y - ny * right]);
  });

  // smooth reference line, then measure the road to each edge along its normals
  let x = Float64Array.from(rows, (r) => r[0]), y = Float64Array.from(rows, (r) => r[1]);
  for (let round = 0; round < 2; round++) {
    [x, y] = even(x, y);
    const f = smoother(x.length, 7 / STEP), t = new Float64Array(x.length);
    for (const a of [x, y]) { f(a, t); f(t, a); }
  }
  const n = x.length, make = () => new Float64Array(n);
  const track = { n, x, y, nx: make(), ny: make(), left: make(), right: make(), env: { dz: make(), kv: make() }, length: 0 };
  for (let i = 0; i < n; i++) {
    const h = (i + n - 1) % n, j = (i + 1) % n;
    const d = Math.hypot(x[j] - x[h], y[j] - y[h]);
    track.nx[i] = -(y[j] - y[h]) / d; track.ny[i] = (x[j] - x[h]) / d;
    track.length += Math.hypot(x[j] - x[i], y[j] - y[i]);
    track.left[i] = reach(edges.left, x[i], y[i], track.nx[i], track.ny[i]);
    track.right[i] = reach(edges.right, x[i], y[i], -track.nx[i], -track.ny[i]);
  }
  return track;
}

function even(x, y) {
  const m = x.length, s = [0];
  for (let i = 0; i < m; i++) s.push(s[i] + Math.hypot(x[(i + 1) % m] - x[i], y[(i + 1) % m] - y[i]));
  const n = Math.round(s[m] / STEP), ox = new Float64Array(n), oy = new Float64Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    const d = (i / n) * s[m];
    while (s[j + 1] < d) j++;
    const f = (d - s[j]) / (s[j + 1] - s[j]), k = (j + 1) % m;
    ox[i] = x[j] * (1 - f) + x[k] * f; oy[i] = y[j] * (1 - f) + y[k] * f;
  }
  return [ox, oy];
}

/** Distance from a point to a road edge in one direction. */
function reach(edge, px, py, dx, dy) {
  let best = Infinity;
  edge.forEach((a, i) => {
    if (Math.abs(a[0] - px) > 40 || Math.abs(a[1] - py) > 40) return;
    const b = edge[(i + 1) % edge.length];
    const ex = b[0] - a[0], ey = b[1] - a[1], den = ex * dy - ey * dx;
    if (Math.abs(den) < 1e-9) return;
    const ax = a[0] - px, ay = a[1] - py;
    const along = (dx * ay - dy * ax) / den, away = (ex * ay - ey * ax) / den;
    if (along >= 0 && along <= 1 && away > 0 && away < best) best = away;
  });
  return best > 30 ? 1 : best;
}

const car = compile(VEHICLES.formula);
let total = 0, worst = 0;
console.log('| Circuit | Simulated | 2019 pole | Difference |\n| --- | --- | --- | --- |');
const clock = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}`;
for (const [name, pole] of Object.entries(POLE)) {
  const solver = new Optimiser(await load(name), car);
  while (!solver.done) solver.step();
  const off = (solver.time / pole - 1) * 100;
  total += Math.abs(off); worst = Math.max(worst, Math.abs(off));
  console.log(`| ${name} | ${clock(solver.time)} | ${clock(pole)} | ${off > 0 ? '+' : ''}${off.toFixed(1)}% |`);
}
console.log(`\nMean absolute difference ${(total / Object.keys(POLE).length).toFixed(1)}%, largest ${worst.toFixed(1)}%.`);
