// Everything drawn flat on the road: the pen stroke, the racing line and the
// faded history of the lines the solver tried on the way.
import * as THREE from 'three';
import { refine, FINE } from './geometry.js';

const STOPS = ['#ff4326', '#ffb52e', '#d9f06a', '#46d6ff'].map((c) => new THREE.Color(c));

/** Colour for a speed between the slowest and fastest points of the lap. */
export function speedColour(t, out = new THREE.Color()) {
  const s = Math.max(0, Math.min(0.9999, t)) * (STOPS.length - 1);
  const i = Math.floor(s);
  return out.copy(STOPS[i]).lerp(STOPS[i + 1], s - i);
}

export class RacingLine {
  constructor() {
    this.group = new THREE.Group();
    this.width = { value: 1.4 };
    this.alpha = { value: 1 };
    this.material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8,
      uniforms: { uWidth: this.width, uAlpha: this.alpha },
      vertexShader: `attribute vec3 side; attribute vec3 tint; uniform float uWidth; varying vec3 vTint; varying float vEdge;
        void main() { vTint = tint; vEdge = side.y; vec3 p = position + vec3(side.x, 0.0, side.z) * uWidth * 0.5;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
      fragmentShader: `uniform float uAlpha; varying vec3 vTint; varying float vEdge;
        void main() { float e = 1.0 - smoothstep(1.0 - 2.0 * fwidth(vEdge), 1.0, abs(vEdge)); gl_FragColor = vec4(vTint, uAlpha * e);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = null;
    this.strands = [];
    this.strandMaterial = new THREE.MeshBasicMaterial({
      color: '#c9ccff', transparent: true, opacity: 0.65, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -7, polygonOffsetUnits: -7,
    });
  }

  setTrack(track) {
    this.clear();
    this.track = track;
    this.z = refine(track.z);
    const n = track.n * FINE;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array((n + 1) * 6);
    this.side = new Float32Array((n + 1) * 6);
    this.tint = new Float32Array((n + 1) * 6);
    const index = new Uint32Array(n * 6);
    for (let i = 0; i < n; i++) index.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3], i * 6);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('side', new THREE.BufferAttribute(this.side, 3));
    g.setAttribute('tint', new THREE.BufferAttribute(this.tint, 3));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.group.add(this.mesh);
  }

  /** pedal: optional per-station pedal values, to colour by braking instead of speed. */
  update(line, pedal = null) {
    const x = refine(line.x), y = refine(line.y), u = refine(line.u);
    const n = x.length;
    let lo = Infinity, hi = 0;
    for (const v of line.u) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    lo = Math.sqrt(lo); hi = Math.sqrt(hi);
    const c = new THREE.Color();
    const p = pedal && refine(pedal);
    for (let k = 0; k <= n; k++) {
      const i = k % n, h = (i + n - 1) % n, j = (i + 1) % n;
      const tx = x[j] - x[h], ty = y[j] - y[h], m = Math.hypot(tx, ty) || 1;
      const q = k * 6;
      for (const [o, s] of [[0, 1], [3, -1]]) {
        this.pos[q + o] = x[i]; this.pos[q + o + 1] = this.z[i] + 0.06; this.pos[q + o + 2] = -y[i];
        this.side[q + o] = (-ty / m) * s; this.side[q + o + 1] = s; this.side[q + o + 2] = (-tx / m) * s;
      }
      if (p) speedColour(p[i] < 0 ? 0.25 * Math.max(0, 1 + p[i] * 1.6) : 0.62 + 0.38 * Math.min(1, p[i] * 1.5), c);
      else speedColour((Math.sqrt(Math.max(0, u[i])) - lo) / (hi - lo || 1), c);
      this.tint.set([c.r, c.g, c.b, c.r, c.g, c.b], q);
    }
    for (const a of ['position', 'side', 'tint']) this.mesh.geometry.attributes[a].needsUpdate = true;
  }

  /** Leave a faint copy of a line behind. */
  addStrand(line) {
    const { z, n } = this.track;
    const pos = new Float32Array((n + 1) * 6);
    const w = 0.17;
    for (let k = 0; k <= n; k++) {
      const i = k % n, h = (i + n - 1) % n, j = (i + 1) % n;
      const tx = line.x[j] - line.x[h], ty = line.y[j] - line.y[h], m = Math.hypot(tx, ty) || 1;
      const ox = (-ty / m) * w, oy = (tx / m) * w;
      pos.set([line.x[i] + ox, z[i] + 0.05, -(line.y[i] + oy), line.x[i] - ox, z[i] + 0.05, -(line.y[i] - oy)], k * 6);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(this.strandIndex(n));
    const l = new THREE.Mesh(g, this.strandMaterial);
    l.frustumCulled = false;
    l.renderOrder = 1;
    this.group.add(l);
    this.strands.push(l);
  }

  strandIndex(n) {
    if (this.shared?.count === n * 6) return this.shared;
    const index = new Uint32Array(n * 6);
    for (let i = 0; i < n; i++) index.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3], i * 6);
    return (this.shared = new THREE.BufferAttribute(index, 1));
  }

  clearStrands() {
    for (const l of this.strands) { this.group.remove(l); l.geometry.dispose(); }
    this.strands = [];
  }

  clear() {
    this.clearStrands();
    if (this.mesh) { this.group.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh = null; }
  }
}

/** A round-capped pen stroke on the flat map. */
export class Pen {
  constructor(max = 6000) {
    this.max = max;
    this.pos = new Float32Array(max * 6);
    const index = new Uint32Array(max * 6);
    for (let i = 0; i < max - 1; i++) index.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3], i * 6);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    this.material = new THREE.MeshBasicMaterial({ color: '#1b1e46', transparent: true, side: THREE.DoubleSide, depthTest: false });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    const disc = new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2);
    this.caps = [0, 1].map(() => new THREE.Mesh(disc, this.material));
    this.group = new THREE.Group();
    this.group.add(this.mesh, ...this.caps);
    this.group.renderOrder = 5;
    this.width = 10;
    this.set([]);
  }

  set(points, closed = false) {
    const n = Math.min(points.length, this.max - 1);
    this.group.visible = n > 1;
    if (n < 2) return;
    const w = this.width / 2;
    const m = closed ? n + 1 : n;
    for (let k = 0; k < m; k++) {
      const i = k % n;
      const a = points[closed ? (i + n - 1) % n : Math.max(0, i - 1)], b = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
      const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1;
      const nx = (-ty / l) * w, ny = (tx / l) * w;
      const [x, y] = points[i];
      this.pos.set([x + nx, 0.5, -(y + ny), x - nx, 0.5, -(y - ny)], k * 6);
    }
    this.mesh.geometry.setDrawRange(0, (m - 1) * 6);
    this.mesh.geometry.attributes.position.needsUpdate = true;
    const ends = [points[0], points[n - 1]];
    this.caps.forEach((c, i) => { c.position.set(ends[i][0], 0.5, -ends[i][1]); c.scale.setScalar(w); });
  }
}
