// Turns a scribble into a circuit that could exist: closed, smooth, wide enough
// everywhere, laid over the hills, with a bridge wherever it crosses itself.

import { smoother } from './optimise.js';
import { landHeight } from './terrain.js';

export const ROAD_WIDTH = 12;
const STATION = 4; // metres between stations in the finished track
const MIN_RADIUS = 13; // tightest centreline the road width can follow
const CLEARANCE = 7.5; // metres from lower road to upper road at a bridge
const CODE_STEP = 24; // metres between points in a share link
const MIN_LENGTH = 700;
const MAX_LENGTH = 14000;

export class TrackError extends Error {}

// ---------- polyline helpers (closed loops, points as [x[], y[]]) ----------

function loopLength(x, y) {
  let t = 0;
  for (let i = 0, n = x.length; i < n; i++) t += Math.hypot(x[(i + 1) % n] - x[i], y[(i + 1) % n] - y[i]);
  return t;
}

/** Evenly spaced points along a closed loop, Catmull-Rom between the originals. */
function resampleLoop(x, y, step) {
  const n = x.length;
  const s = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) s[i + 1] = s[i] + Math.hypot(x[(i + 1) % n] - x[i], y[(i + 1) % n] - y[i]);
  const m = Math.max(12, Math.round(s[n] / step));
  const ox = new Float64Array(m), oy = new Float64Array(m);
  let j = 0;
  const curve = (p, a, b, c, d, t) =>
    0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  for (let i = 0; i < m; i++) {
    const at = (i / m) * s[n];
    while (s[j + 1] <= at) j++;
    const t = (at - s[j]) / (s[j + 1] - s[j]);
    const a = (j - 1 + n) % n, c = (j + 1) % n, d = (j + 2) % n;
    ox[i] = curve(0, x[a], x[j], x[c], x[d], t);
    oy[i] = curve(0, y[a], y[j], y[c], y[d], t);
  }
  return [ox, oy];
}

function smoothLoop(x, y, metres, step) {
  const n = x.length;
  const f = smoother(n, metres / step);
  const t = new Float64Array(n);
  for (const a of [x, y]) {
    f(a, t); f(t, a);
  }
}

function curvature(x, y, out = new Float64Array(x.length)) {
  const n = x.length;
  for (let i = 0; i < n; i++) {
    const h = (i + n - 1) % n, j = (i + 1) % n;
    const ax = x[i] - x[h], ay = y[i] - y[h], bx = x[j] - x[i], by = y[j] - y[i];
    const d = Math.hypot(ax, ay) * Math.hypot(bx, by) * Math.hypot(ax + bx, ay + by);
    out[i] = d > 0 ? (2 * (ax * by - ay * bx)) / d : 0;
  }
  return out;
}

/** Relax only the places that are too tight, leaving the rest as drawn. */
function openTightCorners(x, y) {
  const n = x.length;
  const k = new Float64Array(n);
  const mask = new Float64Array(n);
  const nx = new Float64Array(n), ny = new Float64Array(n);
  for (let round = 0; round < 900; round++) {
    curvature(x, y, k);
    let tight = false;
    mask.fill(0);
    for (let i = 0; i < n; i++) {
      if (Math.abs(k[i]) * MIN_RADIUS > 1) {
        tight = true;
        for (let q = -7; q <= 7; q++) {
          const j = (i + q + n) % n;
          mask[j] = Math.max(mask[j], 1 - Math.abs(q) / 8);
        }
      }
    }
    if (!tight) return true;
    for (let i = 0; i < n; i++) {
      const h = (i + n - 1) % n, j = (i + 1) % n;
      nx[i] = x[i] + 0.45 * mask[i] * ((x[h] + x[j]) / 2 - x[i]);
      ny[i] = y[i] + 0.45 * mask[i] * ((y[h] + y[j]) / 2 - y[i]);
    }
    x.set(nx); y.set(ny);
  }
  return false;
}

/** Where the loop crosses itself: [{ a, b, angle }], stations a < b. */
export function findCrossings(x, y) {
  const n = x.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n;
    const x1 = Math.min(x[i], x[i2]), x2 = Math.max(x[i], x[i2]);
    const y1 = Math.min(y[i], y[i2]), y2 = Math.max(y[i], y[i2]);
    for (let j = i + 2; j < n; j++) {
      const j2 = (j + 1) % n;
      if (j2 === i) continue;
      if (Math.max(x[j], x[j2]) < x1 || Math.min(x[j], x[j2]) > x2) continue;
      if (Math.max(y[j], y[j2]) < y1 || Math.min(y[j], y[j2]) > y2) continue;
      const ax = x[i2] - x[i], ay = y[i2] - y[i], bx = x[j2] - x[j], by = y[j2] - y[j];
      const den = ax * by - ay * bx;
      if (den === 0) continue;
      const cx = x[j] - x[i], cy = y[j] - y[i];
      const t = (cx * by - cy * bx) / den, u = (cx * ay - cy * ax) / den;
      if (t < 0 || t >= 1 || u < 0 || u >= 1) continue;
      const angle = Math.asin(Math.min(1, Math.abs(den) / (Math.hypot(ax, ay) * Math.hypot(bx, by))));
      out.push({ a: i, b: j, angle });
    }
  }
  return out;
}

/** Push apart stretches of road that run too close without crossing. */
function separate(x, y, step) {
  const n = x.length;
  const gap = ROAD_WIDTH + 7;
  const near = Math.ceil((Math.PI * gap * 0.62) / step);
  const px = new Float64Array(n), py = new Float64Array(n);
  const spread = smoother(n, 14 / step);
  const t = new Float64Array(n);
  for (let round = 0; round < 60; round++) {
    const skip = new Uint8Array(n);
    for (const c of findCrossings(x, y)) {
      const reach = Math.ceil((gap / Math.max(0.35, Math.sin(c.angle)) + 10) / step);
      for (const s of [c.a, c.b]) for (let q = -reach; q <= reach; q++) skip[(s + q + n) % n] = 1;
    }
    px.fill(0); py.fill(0);
    let clashes = 0;
    for (let i = 0; i < n; i++) {
      if (skip[i]) continue;
      for (let j = i + near; j < n && j <= i + n - near; j++) {
        if (skip[j]) continue;
        const dx = x[j] - x[i], dy = y[j] - y[i];
        if (dx > gap || dx < -gap || dy > gap || dy < -gap) continue;
        const d = Math.hypot(dx, dy);
        if (d >= gap || d === 0) continue;
        clashes++;
        const w = (0.5 * (gap - d)) / d;
        px[i] -= w * dx; py[i] -= w * dy;
        px[j] += w * dx; py[j] += w * dy;
      }
    }
    if (!clashes) return true;
    for (let i = 0; i < n; i++) {
      const m = Math.hypot(px[i], py[i]);
      if (m > 4) { px[i] *= 4 / m; py[i] *= 4 / m; }
    }
    spread(px, t); px.set(t);
    spread(py, t); py.set(t);
    for (let i = 0; i < n; i++) { x[i] += 1.6 * px[i]; y[i] += 1.6 * py[i]; }
    if (round % 6 === 5) { smoothLoop(x, y, 5, step); openTightCorners(x, y); }
  }
  return false;
}

// ---------- scribble to loop ----------

/** Join the two ends of a freehand stroke, trimming any overlap or tails. */
function closeStroke(px, py) {
  const n = px.length;
  const s = new Float64Array(n);
  for (let i = 1; i < n; i++) s[i] = s[i - 1] + Math.hypot(px[i] - px[i - 1], py[i] - py[i - 1]);
  const total = s[n - 1];
  let best = Infinity, from = 0, to = n - 1;
  for (let i = 0; i < n && s[i] < total * 0.22; i++) {
    for (let j = n - 1; j > i && s[j] > total * 0.78; j--) {
      const cost = Math.hypot(px[i] - px[j], py[i] - py[j]) + 0.12 * (s[i] + total - s[j]);
      if (cost < best) { best = cost; from = i; to = j; }
    }
  }
  const x = Array.from(px.slice(from, to + 1));
  const y = Array.from(py.slice(from, to + 1));
  // bridge what is left with a curve that leaves and arrives in the drawn directions
  const m = x.length;
  const gap = Math.hypot(x[0] - x[m - 1], y[0] - y[m - 1]);
  if (gap > 30 && m > 8) {
    const back = Math.max(0, m - 5);
    const tangent = (ax, ay) => { const l = Math.hypot(ax, ay) || 1; return [(ax / l) * gap, (ay / l) * gap]; };
    const [ox, oy] = tangent(x[m - 1] - x[back], y[m - 1] - y[back]);
    const [ix, iy] = tangent(x[4] - x[0], y[4] - y[0]);
    const steps = Math.ceil(gap / 8);
    const x0 = x[m - 1], y0 = y[m - 1], x1 = x[0], y1 = y[0];
    for (let q = 1; q < steps; q++) {
      const t = q / steps, t2 = t * t, t3 = t2 * t;
      const a = 2 * t3 - 3 * t2 + 1, b = t3 - 2 * t2 + t, c = -2 * t3 + 3 * t2, d = t3 - t2;
      x.push(a * x0 + b * ox + c * x1 + d * ix);
      y.push(a * y0 + b * oy + c * y1 + d * iy);
    }
  }
  return [x, y];
}

/**
 * Clean a freehand stroke into evenly spaced loop points, ready to encode.
 * @param stroke [[x, y], ...] in metres
 */
export function tidy(stroke) {
  const px = [], py = [];
  for (const [x, y] of stroke) {
    const l = px.length - 1;
    if (l < 0 || Math.hypot(x - px[l], y - py[l]) > 3) { px.push(x); py.push(y); }
  }
  let drawn = 0;
  for (let i = 1; i < px.length; i++) drawn += Math.hypot(px[i] - px[i - 1], py[i] - py[i - 1]);
  if (px.length < 8 || drawn < MIN_LENGTH * 0.8) throw new TrackError('That one is too short. Draw a bigger loop.');
  let [x, y] = closeStroke(px, py);
  [x, y] = resampleLoop(x, y, STATION);
  smoothLoop(x, y, 13, STATION);
  [x, y] = resampleLoop(x, y, STATION);
  openTightCorners(x, y);
  separate(x, y, STATION);
  [x, y] = resampleLoop(x, y, STATION);
  openTightCorners(x, y);
  const length = loopLength(x, y);
  if (length < MIN_LENGTH) throw new TrackError('That one is too short. Draw a bigger loop.');
  if (length > MAX_LENGTH) throw new TrackError('That one is over 14 km. Try something shorter.');
  return resampleLoop(x, y, CODE_STEP);
}

// ---------- share codes ----------

/** Loop points to a URL-safe string: a start position, then half-metre steps. */
export function encode([x, y]) {
  const n = x.length;
  const bytes = new Uint8Array(4 + 2 * (n - 1));
  let cx = Math.round(x[0] * 2), cy = Math.round(y[0] * 2);
  const view = new DataView(bytes.buffer);
  view.setInt16(0, cx); view.setInt16(2, cy);
  for (let i = 1; i < n; i++) {
    const dx = clamp127(Math.round(x[i] * 2) - cx), dy = clamp127(Math.round(y[i] * 2) - cy);
    view.setInt8(2 + 2 * i, dx); view.setInt8(3 + 2 * i, dy);
    cx += dx; cy += dy;
  }
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

const clamp127 = (v) => Math.max(-127, Math.min(127, v));

export function decode(code) {
  if (!/^[\w-]{60,4000}$/.test(code)) throw new TrackError('This link does not hold a circuit.');
  const s = atob(code.replaceAll('-', '+').replaceAll('_', '/'));
  const bytes = Uint8Array.from(s, (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const n = 1 + ((bytes.length - 4) >> 1);
  const x = [], y = [];
  let cx = view.getInt16(0), cy = view.getInt16(2);
  x.push(cx / 2); y.push(cy / 2);
  for (let i = 1; i < n; i++) {
    cx += view.getInt8(2 + 2 * i); cy += view.getInt8(3 + 2 * i);
    x.push(cx / 2); y.push(cy / 2);
  }
  return [x, y];
}

// ---------- loop to finished track ----------

/** Give every pass over a crossing enough height to clear the one below. */
function buildBridges(z, crossings, step) {
  const n = z.length;
  const settle = smoother(n, 16 / step);
  const t = new Float64Array(n);
  for (const c of crossings) {
    const up = z[c.a] >= z[c.b] ? 'a' : 'b';
    c.over = c[up];
    c.under = up === 'a' ? c.b : c.a;
  }
  const bump = (at, height, reach) => {
    for (let q = -reach; q <= reach; q++) {
      z[(at + q + n) % n] += (height * (1 + Math.cos((Math.PI * q) / reach))) / 2;
    }
  };
  for (let round = 0; round < 40; round++) {
    let worst = 0;
    for (const c of crossings) {
      const need = CLEARANCE - (z[c.over] - z[c.under]);
      if (need <= 0.05) continue;
      worst = Math.max(worst, need);
      const apart = Math.min(Math.abs(c.a - c.b), n - Math.abs(c.a - c.b));
      const reach = Math.max(8, Math.min(Math.round(170 / step), Math.round(apart * 0.5)));
      bump(c.over, need * 0.75, reach);
      bump(c.under, -need * 0.35, reach);
    }
    settle(z, t); z.set(t);
    if (worst < 0.3 && round > 2) break;
  }
  for (const c of crossings) {
    c.clear = z[c.over] - z[c.under];
    if (c.clear < 5) throw new TrackError('Those roads cross too close together for a bridge. Give the crossing more room.');
  }
}

/** Build the finished track from loop points. Same points in, same track out. */
export function buildTrack(points) {
  let [x, y] = resampleLoop(points[0], points[1], STATION);
  smoothLoop(x, y, 7, STATION);
  for (let round = 0; round < 8; round++) {
    const settled = openTightCorners(x, y);
    [x, y] = resampleLoop(x, y, STATION);
    if (settled && round > 0) break;
  }
  smoothLoop(x, y, 2.5, STATION);
  [x, y] = resampleLoop(x, y, STATION);
  if (curvature(x, y).some((k) => Math.abs(k) * 9 > 1)) {
    throw new TrackError('One of those corners folds back on itself. Give it a wider turn.');
  }

  const start = findStart(x, y);
  x = rotate(x, start); y = rotate(y, start);

  const n = x.length;
  const length = loopLength(x, y);
  if (!(length >= MIN_LENGTH * 0.8 && length <= MAX_LENGTH * 1.1)) throw new TrackError('This link does not hold a circuit.');
  const ds = length / n;
  const nx = new Float64Array(n), ny = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const h = (i + n - 1) % n, j = (i + 1) % n;
    const tx = x[j] - x[h], ty = y[j] - y[h], m = Math.hypot(tx, ty);
    nx[i] = -ty / m; ny[i] = tx / m;
  }

  const z = new Float64Array(n);
  for (let i = 0; i < n; i++) z[i] = Math.max(0.6, landHeight(x[i], y[i]));
  const level = smoother(n, 42 / ds);
  const t = new Float64Array(n);
  level(z, t); level(t, z);
  const crossings = findCrossings(x, y);
  if (crossings.length > 14) throw new TrackError('That is a knot, not a circuit. Try fewer crossings.');
  buildBridges(z, crossings, ds);

  const dz = new Float64Array(n), kv = new Float64Array(n);
  for (let i = 0; i < n; i++) dz[i] = z[(i + 1) % n] - z[i];
  for (let i = 0; i < n; i++) kv[i] = (dz[i] - dz[(i + n - 1) % n]) / (ds * ds);

  const half = new Float64Array(n).fill(ROAD_WIDTH / 2);
  const kappa = curvature(x, y);
  return {
    n, ds, length, x, y, z, nx, ny, left: half, right: half, kappa,
    env: { dz, kv }, crossings, corners: findCorners(kappa, ds),
  };
}

const rotate = (a, k) => Float64Array.from(a, (_, i) => a[(i + k) % a.length]);

/** Start line goes a third of the way down the longest straight. */
function findStart(x, y) {
  const n = x.length;
  const k = curvature(x, y);
  let best = 0, at = 0, run = 0;
  for (let i = 0; i < 2 * n; i++) {
    if (Math.abs(k[i % n]) < 1 / 260) {
      run++;
      if (run > best && run < n) { best = run; at = i - run + 1; }
    } else run = 0;
  }
  return (at + Math.round(best * 0.4)) % n;
}

function findCorners(kappa, ds) {
  const n = kappa.length;
  const corners = [];
  let open = null;
  for (let i = 0; i < n; i++) {
    const k = kappa[i];
    if (Math.abs(k) > 1 / 190) {
      if (open && Math.sign(open.k) !== Math.sign(k)) { corners.push(open); open = null; }
      if (!open) open = { from: i, at: i, k, to: i, turn: 0 };
      open.to = i;
      open.turn += k * ds;
      if (Math.abs(k) > Math.abs(open.k)) { open.k = k; open.at = i; }
    } else if (open) { corners.push(open); open = null; }
  }
  if (open) corners.push(open);
  return corners.filter((c) => Math.abs(c.turn) > 0.3).map((c, i) => ({ ...c, number: i + 1 }));
}
