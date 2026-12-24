// Quasi-steady-state lap simulation with an exact reverse-mode gradient.
//
// The line is a closed polyline. Working in u = v^2 turns the equations of
// motion into du/ds = 2a, so a lap is three sweeps:
//
//   1. corner limit   the u at which cornering uses all available grip
//   2. forward        accelerate from each station with what grip is left
//   3. backward       brake early enough for everything ahead
//
// The gradient of lap time with respect to every point on the line comes from
// running those sweeps in reverse. It costs about as much as one more lap,
// however many points the line has.

const G = 9.81;
const KAPPA_EPS = 1e-5; // smooths |kappa| at zero
const GRIP_EPS = 0.3; // m/s^2, keeps the ellipse differentiable at its tip
const U_MIN = 4;

export class LapSolver {
  constructor(n) {
    this.n = n;
    const f = () => new Float64Array(n);
    this.len = f(); this.kappa = f(); this.k = f();
    this.uc = f(); this.duc = f();
    this.uf = f(); this.u = f();
    // forward tape: d(next)/d(u), d(next)/d(k), d(next)/d(len); lim = hit corner limit
    this.fu = f(); this.fk = f(); this.fl = f(); this.fLim = new Uint8Array(n);
    this.bu = f(); this.bk = f(); this.bl = f(); this.bLim = new Uint8Array(n);
    this.gB = f(); this.gF = f(); this.gUc = f(); this.gK = f(); this.gL = f();
    this.gx = f(); this.gy = f();
    this.start = 0;
  }

  /**
   * @param x,y   line points, metres
   * @param env   { dz: rise to next station, kv: vertical curvature (+ = dip) }
   * @param c     compiled vehicle
   * @returns lap time in seconds
   */
  lap(x, y, env, c) {
    const { n, len, kappa, k, uc, duc, uf, u } = this;
    const { dz, kv } = env;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      len[i] = Math.hypot(x[j] - x[i], y[j] - y[i]);
    }
    let start = 0;
    let lowest = Infinity;
    for (let i = 0; i < n; i++) {
      const h = i === 0 ? n - 1 : i - 1;
      const j = i + 1 === n ? 0 : i + 1;
      const cross = (x[i] - x[h]) * (y[j] - y[i]) - (y[i] - y[h]) * (x[j] - x[i]);
      const chord = Math.hypot(x[j] - x[h], y[j] - y[h]);
      kappa[i] = (2 * cross) / (len[h] * len[i] * chord);
      k[i] = Math.sqrt(kappa[i] * kappa[i] + KAPPA_EPS * KAPPA_EPS);
      const den = k[i] - c.mu * (c.aero + kv[i]);
      const top = c.mu * G;
      if (den * c.uMax > top) {
        uc[i] = top / den;
        duc[i] = -top / (den * den);
      } else {
        uc[i] = c.uMax;
        duc[i] = 0;
      }
      if (uc[i] < lowest) { lowest = uc[i]; start = i; }
    }
    this.start = start;

    // forward: accelerate
    uf[start] = uc[start];
    for (let s = 0, i = start; s < n - 1; s++) {
      const j = i + 1 === n ? 0 : i + 1;
      const ui = uf[i];
      const dN = c.aero + kv[i];
      const load = Math.max(0.5, G + dN * ui);
      const grip = c.mu * load;
      const lat = ui * k[i];
      const q = grip * grip - lat * lat;
      const g = Math.sqrt((q > 0 ? q : 0) + GRIP_EPS * GRIP_EPS);
      const vi = Math.sqrt(ui);
      const tractive = c.traction * g;
      const engine = c.power / vi;
      let a, dau, dak;
      if (tractive < engine) {
        a = tractive;
        dau = q > 0 ? (c.traction * (grip * c.mu * (load > 0.5 ? dN : 0) - lat * k[i])) / g : 0;
        dak = q > 0 ? (-c.traction * lat * ui) / g : 0;
      } else {
        a = engine;
        dau = -0.5 * engine / ui;
        dak = 0;
      }
      a -= c.drag * ui + c.roll;
      dau -= c.drag;
      const cand = Math.max(U_MIN, ui + 2 * len[i] * a - 2 * G * dz[i]);
      if (cand < uc[j]) {
        uf[j] = cand;
        this.fLim[j] = 0;
        this.fu[j] = 1 + 2 * len[i] * dau;
        this.fk[j] = 2 * len[i] * dak;
        this.fl[j] = 2 * a;
      } else {
        uf[j] = uc[j];
        this.fLim[j] = 1;
      }
      i = j;
    }

    // backward: brake
    u[start] = uf[start];
    for (let s = 0, j = start; s < n - 1; s++) {
      const i = j === 0 ? n - 1 : j - 1;
      const uj = u[j];
      const dN = c.aero + kv[j];
      const load = Math.max(0.5, G + dN * uj);
      const grip = c.mu * load;
      const lat = uj * k[j];
      const q = grip * grip - lat * lat;
      const g = Math.sqrt((q > 0 ? q : 0) + GRIP_EPS * GRIP_EPS);
      let a, dau, dak;
      if (g < c.brakeMax) {
        a = g;
        dau = q > 0 ? (grip * c.mu * (load > 0.5 ? dN : 0) - lat * k[j]) / g : 0;
        dak = q > 0 ? (-lat * uj) / g : 0;
      } else {
        a = c.brakeMax;
        dau = 0;
        dak = 0;
      }
      a += c.drag * uj + c.roll;
      dau += c.drag;
      const cand = Math.max(U_MIN, uj + 2 * len[i] * a + 2 * G * dz[i]);
      if (cand < uf[i]) {
        u[i] = cand;
        this.bLim[i] = 0;
        this.bu[i] = 1 + 2 * len[i] * dau;
        this.bk[i] = 2 * len[i] * dak;
        this.bl[i] = 2 * a;
      } else {
        u[i] = uf[i];
        this.bLim[i] = 1;
      }
      j = i;
    }

    let t = 0;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      t += (2 * len[i]) / (Math.sqrt(u[i]) + Math.sqrt(u[j]));
    }
    return t;
  }

  /** Gradient of the last lap() call. Fills this.gx, this.gy. */
  gradient(x, y) {
    const { n, len, kappa, k, u, gB, gF, gUc, gK, gL, gx, gy, start } = this;
    gB.fill(0); gF.fill(0); gUc.fill(0); gK.fill(0); gL.fill(0); gx.fill(0); gy.fill(0);

    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      const vi = Math.sqrt(u[i]);
      const vj = Math.sqrt(u[j]);
      const sum = vi + vj;
      gL[i] += 2 / sum;
      const dv = (-2 * len[i]) / (sum * sum);
      gB[i] += dv / (2 * vi);
      gB[j] += dv / (2 * vj);
    }

    // undo the braking sweep, last station first
    for (let s = 0, i = start + 1 === n ? 0 : start + 1; s < n - 1; s++) {
      const j = i + 1 === n ? 0 : i + 1;
      if (this.bLim[i]) gF[i] += gB[i];
      else {
        gB[j] += gB[i] * this.bu[i];
        gK[j] += gB[i] * this.bk[i];
        gL[i] += gB[i] * this.bl[i];
      }
      i = j;
    }
    gF[start] += gB[start];

    // undo the acceleration sweep
    for (let s = 0, j = start === 0 ? n - 1 : start - 1; s < n - 1; s++) {
      const i = j === 0 ? n - 1 : j - 1;
      if (this.fLim[j]) gUc[j] += gF[j];
      else {
        gF[i] += gF[j] * this.fu[j];
        gK[i] += gF[j] * this.fk[j];
        gL[i] += gF[j] * this.fl[j];
      }
      j = i;
    }
    gUc[start] += gF[start];

    for (let i = 0; i < n; i++) {
      const h = i === 0 ? n - 1 : i - 1;
      const j = i + 1 === n ? 0 : i + 1;
      const gk = ((gK[i] + gUc[i] * this.duc[i]) * kappa[i]) / k[i];
      const ax = x[i] - x[h], ay = y[i] - y[h];
      const bx = x[j] - x[i], by = y[j] - y[i];
      const cx = x[j] - x[h], cy = y[j] - y[h];
      const chord = Math.hypot(cx, cy);
      const w = (2 * gk) / (len[h] * len[i] * chord);
      const la = gk * kappa[i] / (len[h] * len[h]);
      const lb = gk * kappa[i] / (len[i] * len[i]);
      const lc = gk * kappa[i] / (chord * chord);
      // derivative with respect to the two edge vectors, then the chord
      const dax = w * by - la * ax, day = -w * bx - la * ay;
      const dbx = -w * ay - lb * bx, dby = w * ax - lb * by;
      const dcx = -lc * cx, dcy = -lc * cy;
      gx[i] += dax - dbx; gy[i] += day - dby;
      gx[h] -= dax + dcx; gy[h] -= day + dcy;
      gx[j] += dbx + dcx; gy[j] += dby + dcy;
      // edge length
      const e = gL[i] / len[i];
      gx[i] -= e * bx; gy[i] -= e * by;
      gx[j] += e * bx; gy[j] += e * by;
    }
  }
}
