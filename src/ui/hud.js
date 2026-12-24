// The instrument strip: lap clock, speed trace and the grip circle.
import { speedColour } from '../scene/line.js';

const PAPER = '#f6f7fb', DIM = '#7d84b4', WATER = '#45d3ff', AMBER = '#ffc93a';

export class Trace {
  constructor(canvas) {
    this.canvas = canvas;
    this.base = document.createElement('canvas');
  }

  set(track, best, centre) {
    this.track = track; this.best = best; this.centre = centre;
    this.draw();
  }

  draw() {
    const { canvas, base, best, centre, track } = this;
    if (!best) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = (canvas.width = base.width = Math.max(1, Math.round(canvas.clientWidth * dpr)));
    const h = (canvas.height = base.height = Math.max(1, Math.round(canvas.clientHeight * dpr)));
    const c = base.getContext('2d');
    c.clearRect(0, 0, w, h);
    const n = track.n;
    const top = Math.max(best.top, centre?.top ?? 0) * 1.04;
    let low = Infinity, high = 0;
    for (const v of best.v) { low = Math.min(low, v); high = Math.max(high, v); }
    const X = (i) => (i / n) * w, Y = (v) => h - 13 * dpr - (v / top) * (h - 20 * dpr);
    // corner numbers along the bottom
    c.font = `600 ${12 * dpr}px "Sofia Sans Extra Condensed Variable", sans-serif`;
    c.textAlign = 'center';
    c.fillStyle = DIM;
    let last = -100;
    for (const k of track.corners) {
      const x = X(k.at);
      if (x - last < 15 * dpr) continue;
      last = x;
      c.fillText(k.number, x, h - 1.5 * dpr);
    }
    if (centre) {
      c.strokeStyle = DIM; c.lineWidth = 1.25 * dpr; c.beginPath();
      for (let i = 0; i <= n; i++) c.lineTo(X(i), Y(centre.v[i % n]));
      c.stroke();
    }
    c.lineWidth = 2.5 * dpr; c.lineCap = 'round';
    for (let i = 0; i < n; i += 2) {
      const v = best.v[i];
      c.strokeStyle = `#${speedColour((v - low) / (high - low || 1)).getHexString()}`;
      c.beginPath(); c.moveTo(X(i), Y(v)); c.lineTo(X(i + 1), Y(best.v[(i + 1) % n])); c.lineTo(X(Math.min(n, i + 2)), Y(best.v[(i + 2) % n])); c.stroke();
    }
    this.X = X; this.Y = Y; this.dpr = dpr;
    this.cursor(this.at ?? 0);
  }

  /** While solving: lap time against lines tried, both on scales that show the drop. */
  progress(frames, now, worst) {
    this.X = null;
    const { canvas } = this;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = (canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr)));
    const h = (canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr)));
    const c = canvas.getContext('2d');
    const total = now.total ?? now.iteration;
    const best = now.line.time;
    const top = worst ?? frames[0].line.time;
    const range = 1.12 * Math.max(0.5, top - frames[frames.length - 1].line.time);
    const X = (i) => 4 * dpr + (Math.log(1 + i) / Math.log(1 + total)) * (w - 90 * dpr);
    const Y = (t) => 12 * dpr + ((top - t) / range) * (h - 24 * dpr);
    c.strokeStyle = '#c6a6ff'; c.lineWidth = 3 * dpr; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(X(0), Y(top));
    for (const f of frames) { if (f.iteration > now.iteration) break; c.lineTo(X(f.iteration), Y(f.line.time)); }
    c.stroke();
    c.fillStyle = PAPER;
    c.beginPath(); c.arc(X(now.iteration), Y(best), 5 * dpr, 0, 7); c.fill();
    c.font = `600 ${17 * dpr}px "Sofia Sans Extra Condensed Variable", sans-serif`;
    c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText(`${now.iteration.toLocaleString('en')} lines tried`, Math.min(w - 92 * dpr, X(now.iteration) + 12 * dpr), Y(best));
    c.textBaseline = 'alphabetic';
  }

  cursor(station) {
    this.at = station;
    if (!this.X) return;
    const c = this.canvas.getContext('2d');
    const { width: w, height: h } = this.canvas;
    c.clearRect(0, 0, w, h);
    c.drawImage(this.base, 0, 0);
    if (this.mine) {
      c.strokeStyle = PAPER; c.lineWidth = 1.75 * this.dpr; c.beginPath();
      let down = false;
      this.mine.forEach((v, i) => {
        if (!v) { down = down && i % 4 !== 0; return; }
        if (down) c.lineTo(this.X(i), this.Y(v)); else c.moveTo(this.X(i), this.Y(v));
        down = true;
      });
      c.stroke();
    }
    const x = this.X(station);
    c.fillStyle = PAPER;
    c.fillRect(x - this.dpr, 0, 2 * this.dpr, h - 13 * this.dpr);
  }
}

/** Dot in a circle: how much of the tyres' grip is in use, and which way. */
export function drawGrip(canvas, pose, car) {
  const c = canvas.getContext('2d');
  const s = canvas.width, r = s * 0.44, m = s / 2;
  c.clearRect(0, 0, s, s);
  c.lineWidth = s * 0.02;
  c.strokeStyle = DIM;
  c.beginPath(); c.arc(m, m, r, 0, 7); c.stroke();
  c.beginPath(); c.arc(m, m, r * 0.5, 0, 7); c.moveTo(m - r, m); c.lineTo(m + r, m); c.moveTo(m, m - r); c.lineTo(m, m + r);
  c.globalAlpha = 0.45; c.stroke(); c.globalAlpha = 1;
  const limit = car.mu * (9.81 + car.aero * pose.v * pose.v);
  let x = pose.ay / limit, y = pose.ax / limit;
  const l = Math.hypot(x, y);
  if (l > 1) { x /= l; y /= l; }
  c.fillStyle = l > 0.93 ? AMBER : WATER;
  c.beginPath(); c.arc(m - x * r, m - y * r, s * 0.075, 0, 7); c.fill();
}
