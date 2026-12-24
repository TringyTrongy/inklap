// Three cars built from a few dozen boxes each. No real team, no real maker.
import * as THREE from 'three';
import { Solid } from './geometry.js';

const PAINT = '#ee3a28', INK = '#1b1e46', WHITE = '#f6f7fb', TYRE = '#1a1b26', CARBON = '#2a2c3c', GLASS = '#33416b';

// x = left, y = up, z = forward. Origin on the road, between the axles.
const BODY = {
  formula(s) {
    s.colour(CARBON).box(1.5, 0.06, 3.5, 0, 0.1, -0.15); // floor
    s.colour(PAINT);
    s.loft([0.3, 0.14, 0.62, 0.75], [0.12, 0.2, 0.34, 2.75]); // nose
    s.loft([0.36, 0.12, 0.7, -0.55], [0.3, 0.14, 0.62, 0.75]); // tub
    s.loft([0.17, 0.16, 0.5, -2.35], [0.34, 0.12, 0.98, -0.7]); // engine cover
    for (const k of [1, -1]) {
      s.colour(WHITE).loft([0.16, 0.12, 0.36, -1.7], [0.27, 0.12, 0.62, 0.15], k * 0.5); // sidepod
      s.colour(INK).loft([0.17, 0.36, 0.38, -1.7], [0.275, 0.62, 0.64, 0.15], k * 0.5);
    }
    s.colour(INK).loft([0.04, 0.5, 0.96, -2.2], [0.05, 0.95, 1.06, -0.75]); // fin
    s.colour(CARBON).box(0.34, 0.2, 0.3, 0, 0.98, -0.62); // airbox
    s.colour(TYRE).box(0.42, 0.06, 0.8, 0, 0.7, -0.1); // cockpit opening
    s.colour(WHITE).box(0.27, 0.27, 0.3, 0, 0.82, -0.2); // helmet
    s.colour(TYRE).box(0.28, 0.09, 0.05, 0, 0.83, -0.035);
    s.colour(CARBON); // halo
    s.box(0.05, 0.34, 0.06, 0, 0.8, 0.42).box(0.62, 0.06, 0.07, 0, 0.98, 0.34);
    for (const k of [1, -1]) s.box(0.06, 0.06, 0.9, k * 0.29, 0.98, -0.1);
    // wings
    s.colour(INK).box(1.86, 0.04, 0.34, 0, 0.13, 2.72).box(1.7, 0.03, 0.18, 0, 0.21, 2.6);
    s.colour(PAINT); for (const k of [1, -1]) s.box(0.04, 0.2, 0.48, k * 0.94, 0.18, 2.68);
    s.colour(INK).box(1.0, 0.05, 0.36, 0, 0.9, -2.5).box(1.0, 0.04, 0.2, 0, 1.0, -2.66);
    s.colour(PAINT); for (const k of [1, -1]) s.box(0.04, 0.62, 0.52, k * 0.51, 0.74, -2.52);
    s.colour(CARBON).box(0.08, 0.5, 0.18, 0, 0.6, -2.42);
    s.colour('#ff5a3c').box(0.1, 0.12, 0.04, 0, 0.36, -2.62); // rain light
    for (const k of [1, -1]) for (const [z, y] of [[1.72, 0.34], [-1.62, 0.36]]) s.colour(CARBON).box(0.62, 0.04, 0.06, k * 0.45, y, z);
    return { wheels: [[0.83, 0.34, 1.72, 0.33, 0.32], [0.8, 0.35, -1.62, 0.34, 0.4]], eye: [0, 1.38, -0.55], length: 5.4 };
  },
  gt(s) {
    s.colour(CARBON).box(1.9, 0.1, 4.4, 0, 0.15, 0);
    s.colour(PAINT);
    s.loft([0.95, 0.2, 0.78, 0.7], [0.88, 0.2, 0.52, 2.15]); // bonnet
    s.loft([0.97, 0.2, 0.84, -1.3], [0.95, 0.2, 0.78, 0.7]); // doors
    s.loft([0.9, 0.3, 0.8, -2.15], [0.97, 0.2, 0.84, -1.3]);
    s.colour(WHITE).loft([0.24, 0.78, 0.795, 0.7], [0.24, 0.52, 0.535, 2.15]);
    s.colour(GLASS).loft([0.62, 0.8, 1.2, -0.3], [0.8, 0.78, 0.8, 0.85]);
    s.loft([0.78, 0.8, 0.82, -1.75], [0.62, 0.8, 1.2, -0.75]);
    s.colour(PAINT).box(1.26, 0.05, 0.62, 0, 1.2, -0.52);
    s.colour(GLASS).box(1.3, 0.38, 0.5, 0, 1.0, -0.52);
    s.colour(INK).box(1.8, 0.05, 0.36, 0, 1.14, -2.1);
    for (const k of [1, -1]) {
      s.colour(CARBON).box(0.05, 0.36, 0.14, k * 0.55, 0.95, -2.05);
      s.colour(WHITE).box(0.34, 0.1, 0.06, k * 0.66, 0.5, 2.14);
      s.colour('#ff5a3c').box(0.4, 0.08, 0.05, k * 0.62, 0.66, -2.15);
    }
    s.colour(CARBON).box(1.85, 0.05, 0.4, 0, 0.12, 2.2);
    return { wheels: [[0.86, 0.34, 1.32, 0.34, 0.28], [0.86, 0.35, -1.32, 0.35, 0.31]], eye: [0.3, 1.05, 0.1], length: 4.5 };
  },
  hatch(s) {
    s.colour(PAINT);
    s.loft([0.86, 0.26, 0.92, 0.85], [0.82, 0.26, 0.74, 1.95]);
    s.loft([0.88, 0.24, 0.95, -1.9], [0.86, 0.24, 0.92, 0.85]);
    s.colour(GLASS).loft([0.7, 0.92, 1.42, 0.0], [0.82, 0.9, 0.93, 0.95]);
    s.box(1.5, 0.44, 1.5, 0, 1.16, -0.75);
    s.loft([0.8, 0.95, 0.98, -1.93], [0.72, 0.95, 1.4, -1.45]);
    s.colour(PAINT).box(1.42, 0.06, 1.7, 0, 1.43, -0.72);
    for (const k of [1, -1]) {
      s.box(0.05, 0.5, 0.09, k * 0.75, 1.18, -0.6);
      s.colour(WHITE).box(0.34, 0.14, 0.06, k * 0.6, 0.64, 1.94);
      s.colour('#ff5a3c').box(0.16, 0.3, 0.06, k * 0.74, 0.76, -1.92);
      s.colour(PAINT);
    }
    s.colour(CARBON).box(1.7, 0.16, 0.08, 0, 0.36, 1.97).box(1.74, 0.14, 0.08, 0, 0.36, -1.93);
    return { wheels: [[0.78, 0.31, 1.22, 0.31, 0.2], [0.78, 0.31, -1.25, 0.31, 0.2]], eye: [0.34, 1.16, 0.1], length: 3.9 };
  },
};

export class Car {
  constructor({ ghost = false } = {}) {
    this.root = new THREE.Group(); // placed on the road
    this.body = new THREE.Group(); // leans on its springs
    this.root.add(this.body);
    this.wheels = [];
    this.ghost = ghost;
    this.material = ghost
      ? new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide })
      : new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true });
    this.mask = ghost && new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
    this.spin = 0;
    this.lean = 0;
    this.dive = 0;
  }

  setModel(id) {
    if (this.model === id) return;
    this.model = id;
    this.body.clear();
    for (const w of this.wheels) this.root.remove(w.hub);
    this.wheels = [];
    const s = new Solid();
    const spec = BODY[id](s);
    this.eye = new THREE.Vector3(...spec.eye);
    this.length = spec.length;
    const add = (parent, g) => {
      const m = new THREE.Mesh(g, this.material);
      m.castShadow = !this.ghost;
      if (this.ghost) {
        // fill the depth buffer first, so the ghost is one clean shape
        const mask = new THREE.Mesh(g, this.mask);
        mask.renderOrder = 3;
        m.renderOrder = 4;
        parent.add(mask);
      }
      parent.add(m);
      return m;
    };
    add(this.body, s.geometry());
    spec.wheels.forEach(([x, y, z, r, w], axle) => {
      for (const k of [1, -1]) {
        const hub = new THREE.Group();
        hub.position.set(k * x, y, z);
        const tyre = new THREE.Group();
        hub.add(tyre);
        add(tyre, new Solid().colour(TYRE).wheel(r, w, 0, 0, 0).geometry());
        this.root.add(hub);
        this.wheels.push({ hub, tyre, r, front: axle === 0 });
      }
    });
  }

  /** pose: { x, y, z, heading, pitch, v, kappa, ax, ay } in simulation axes. */
  place(pose, dt) {
    const { root } = this;
    root.position.set(pose.x, pose.z, -pose.y);
    root.rotation.set(-pose.pitch, pose.heading + Math.PI / 2, 0, 'YXZ');
    const k = 1 - Math.exp(-dt * 9);
    const soft = this.model === 'hatch' ? 2.6 : this.model === 'gt' ? 1.1 : 0.45;
    this.lean += (clamp(pose.ay * 0.0045 * soft, 0.1) - this.lean) * k;
    this.dive += (clamp(-pose.ax * 0.0028 * soft, 0.07) - this.dive) * k;
    this.body.rotation.set(this.dive, 0, this.lean);
    this.spin += (pose.v * dt) / 0.33;
    const steer = clamp(Math.atan(pose.kappa * 3.1) * 1.25 + (pose.slip ?? 0), 0.5);
    for (const w of this.wheels) {
      w.tyre.rotation.x = this.spin % (Math.PI * 2);
      if (w.front) w.hub.rotation.y = steer;
    }
  }
}

const clamp = (v, m) => Math.max(-m, Math.min(m, v));
