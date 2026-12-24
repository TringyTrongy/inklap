// Small helpers for building ribbons and boxes without pulling in extra modules.
import * as THREE from 'three';

/** Three times as many points, Catmull-Rom between stations, for smooth ribbons. */
export const FINE = 3;
export function refine(a) {
  const n = a.length;
  const out = new Float32Array(n * FINE);
  for (let i = 0; i < n; i++) {
    const p = a[(i + n - 1) % n], q = a[i], r = a[(i + 1) % n], s = a[(i + 2) % n];
    for (let k = 0; k < FINE; k++) {
      const t = k / FINE;
      out[i * FINE + k] = 0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s) * t * t + (3 * q - p - 3 * r + s) * t * t * t);
    }
  }
  return out;
}

/** Track centre data refined for drawing. Three.js space: x right, y up, z = -north. */
export function refineTrack(track) {
  const x = refine(track.x), y = refine(track.y), z = refine(track.z);
  const n = x.length;
  const nx = new Float32Array(n), ny = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const h = (i + n - 1) % n, j = (i + 1) % n;
    const tx = x[j] - x[h], ty = y[j] - y[h], m = Math.hypot(tx, ty) || 1;
    nx[i] = -ty / m; ny[i] = tx / m;
  }
  return { n, x, y, z, nx, ny, ds: track.length / n };
}

/**
 * A strip of road-like surface between two sideways offsets.
 * edge(i) returns [left, right, liftLeft, liftRight] or null to leave a gap;
 * colour(i) returns a THREE.Color for the segment that starts at i.
 */
export function ribbon(fine, edge, colour) {
  const pos = [], col = [];
  const { n, x, y, z, nx, ny } = fine;
  const put = (i, off, lift) => pos.push(x[i] + nx[i] * off, z[i] + lift, -(y[i] + ny[i] * off));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = edge(i), b = edge(j);
    if (!a || !b) continue;
    put(i, a[0], a[2]); put(i, a[1], a[3]); put(j, b[1], b[3]);
    put(i, a[0], a[2]); put(j, b[1], b[3]); put(j, b[0], b[2]);
    if (colour) {
      const c = colour(i);
      for (let q = 0; q < 6; q++) col.push(c.r, c.g, c.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (colour) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Collects simple solids into one vertex-coloured geometry. */
export class Solid {
  constructor() { this.pos = []; this.col = []; this.c = new THREE.Color(); this.m = new THREE.Matrix4(); this.v = new THREE.Vector3(); }
  colour(c) { this.c.set(c); return this; }
  at(m) { this.m.copy(m); return this; }
  tri(a, b, c) {
    for (const p of [a, b, c]) {
      this.v.set(p[0], p[1], p[2]).applyMatrix4(this.m);
      this.pos.push(this.v.x, this.v.y, this.v.z);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
  }
  quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }
  /** Hexahedron from a back face and a front face, each [halfWidth, bottom, top, z]. */
  loft(back, front, cx = 0) {
    const f = ([w, b, t, z]) => [[cx - w, b, z], [cx + w, b, z], [cx + w, t, z], [cx - w, t, z]];
    const p = f(back), q = f(front);
    this.quad(q[0], q[1], q[2], q[3]);
    this.quad(p[1], p[0], p[3], p[2]);
    this.quad(p[3], q[3], q[2], p[2]);
    this.quad(p[1], q[1], q[0], p[0]);
    this.quad(q[1], p[1], p[2], q[2]);
    this.quad(p[0], q[0], q[3], p[3]);
    return this;
  }
  box(w, h, d, x, y, z) { return this.loft([w / 2, y - h / 2, y + h / 2, z - d / 2], [w / 2, y - h / 2, y + h / 2, z + d / 2], x); }
  /** Cylinder lying across the car (axis along x). */
  wheel(r, w, x, y, z, sides = 18, rim = '#c9ccd6') {
    const tyre = this.c.clone();
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2, b = ((i + 1) / sides) * Math.PI * 2;
      const pa = [y + r * Math.sin(a), z + r * Math.cos(a)], pb = [y + r * Math.sin(b), z + r * Math.cos(b)];
      const L = x - w / 2, R = x + w / 2;
      this.c.copy(tyre);
      this.quad([L, pa[0], pa[1]], [R, pa[0], pa[1]], [R, pb[0], pb[1]], [L, pb[0], pb[1]]);
      this.tri([R, y, z], [R, pb[0], pb[1]], [R, pa[0], pa[1]]);
      this.tri([L, y, z], [L, pa[0], pa[1]], [L, pb[0], pb[1]]);
      this.c.set(i % 3 ? rim : '#5b5f73');
      const k = 0.6, e = 0.01;
      const s = (p, X) => [X, y + (p[0] - y) * k, z + (p[1] - z) * k];
      this.tri([R + e, y, z], s(pb, R + e), s(pa, R + e));
      this.tri([L - e, y, z], s(pa, L - e), s(pb, L - e));
    }
    this.c.copy(tyre);
    return this;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    return g;
  }
}
