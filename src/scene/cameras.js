// Where to look from. Each view returns a target pose; the rig glides between them.
import * as THREE from 'three';
import { ROAD_WIDTH } from '../sim/track.js';

const V = THREE.Vector3;
const HALF = ROAD_WIDTH / 2;
const up = new V(0, 1, 0);

export class Rig {
  constructor(camera) {
    this.camera = camera;
    this.from = { p: new V(), q: new THREE.Quaternion(), fov: 40 };
    this.goal = { p: new V(0, 1500, 0.01), look: new V(), fov: 40, up: new V(0, 0, -1) };
    this.q = new THREE.Quaternion();
    this.m = new THREE.Matrix4();
    this.blend = 1;
    this.duration = 1;
    this.follow = new V();
    this.lag = 0;
    this.shake = 0;
  }

  /** Start gliding from wherever the camera is now. */
  glide(seconds) {
    this.from.p.copy(this.camera.position);
    this.from.q.copy(this.camera.quaternion);
    this.from.fov = this.camera.fov;
    this.blend = seconds > 0 ? 0 : 1;
    this.duration = seconds || 1;
  }

  update(dt) {
    const { camera, goal } = this;
    this.q.setFromRotationMatrix(this.m.lookAt(goal.p, goal.look, goal.up));
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / this.duration);
      const b = this.blend;
      const e = b * b * b * (b * (b * 6 - 15) + 10);
      camera.position.lerpVectors(this.from.p, goal.p, e);
      camera.quaternion.slerpQuaternions(this.from.q, this.q, e);
      camera.fov = this.from.fov + (goal.fov - this.from.fov) * e;
    } else {
      camera.position.copy(goal.p);
      camera.quaternion.copy(this.q);
      camera.fov = goal.fov;
    }
  }

  // ---------- views ----------

  /** Straight down on the blank map. `span` is the short side of the view in metres. */
  sheet(aspect, span) {
    const g = this.goal;
    g.fov = 30;
    const height = span / Math.min(1, aspect) / (2 * Math.tan((g.fov * Math.PI) / 360));
    g.p.set(0, height, 0); g.look.set(0, 0, 0); g.up.set(0, 0, -1);
    return height;
  }

  /** The whole circuit, tipped slightly so the hills show. */
  map(track, aspect, clearBottom = 0.2) {
    const g = this.goal;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z = 0;
    for (let i = 0; i < track.n; i++) {
      x0 = Math.min(x0, track.x[i]); x1 = Math.max(x1, track.x[i]);
      y0 = Math.min(y0, track.y[i]); y1 = Math.max(y1, track.y[i]);
      z += track.z[i] / track.n;
    }
    g.fov = 30;
    const t = Math.tan((g.fov * Math.PI) / 360);
    const usable = 1 - clearBottom;
    const dist = Math.max((x1 - x0 + 160) / (2 * t * aspect), (y1 - y0 + 160) / (2 * t * usable)) * 1.05;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const tip = 0.42;
    g.look.set(cx, z, -cy);
    g.p.set(cx, z + dist * Math.cos(tip), -cy + dist * Math.sin(tip));
    g.up.copy(up);
  }

  /** Low over one corner while the line works itself out. */
  corner(track, corner, t, aspect) {
    const g = this.goal;
    const i = corner.at;
    const side = corner.k > 0 ? 1 : -1; // towards the inside
    const far = aspect < 1 ? 1.35 : 1;
    const swing = 0.55 - t * 0.075;
    const nx = track.nx[i] * side, ny = track.ny[i] * side;
    const dx = nx * Math.cos(swing) - ny * Math.sin(swing), dy = nx * Math.sin(swing) + ny * Math.cos(swing);
    const cx = track.x[i] + nx * 16, cy = track.y[i] + ny * 16;
    g.look.set(cx, track.z[i], -cy);
    g.p.set(cx + dx * 105 * far, track.z[i] + 82 * far, -(cy + dy * 105 * far));
    g.fov = 38;
    g.up.copy(up);
  }

  chase(pose, dt, world, fresh) {
    const g = this.goal;
    if (fresh) { this.lag = pose.heading; this.pull = 0; }
    this.lag += angle(pose.heading - this.lag) * (1 - Math.exp(-dt * 7));
    this.pull += (Math.max(-1.1, Math.min(1.1, pose.ax * 0.035)) - (this.pull ?? 0)) * (1 - Math.exp(-dt * 4));
    const back = 7.4 + this.pull, h = 2.35;
    const c = Math.cos(this.lag), s = Math.sin(this.lag);
    g.p.set(pose.x - c * back, pose.z - Math.sin(pose.pitch) * back + h, -(pose.y - s * back));
    g.p.y = Math.max(g.p.y, world.groundAt(g.p.x, -g.p.z) + 1.1);
    g.look.set(pose.x + c * 9, pose.z + Math.sin(pose.pitch) * 9 + 0.9, -(pose.y + s * 9));
    this.jitter(g.p, pose.v, 0.012);
    g.fov = 58 + pose.v * 0.17;
    g.up.copy(up);
  }

  onboard(pose, car) {
    const g = this.goal;
    const c = Math.cos(pose.heading), s = Math.sin(pose.heading);
    // roll-hoop camera on the formula car, the driver's seat in the others
    const { x: ex, y: ey, z: ez } = car.eye;
    g.p.set(pose.x + c * ez - s * ex, pose.z + ey + Math.sin(pose.pitch) * ez, -(pose.y + s * ez + c * ex));
    const into = Math.max(-0.35, Math.min(0.35, pose.kappa * 9));
    const a = pose.heading + into;
    g.look.set(g.p.x + Math.cos(a) * 20, g.p.y + Math.sin(pose.pitch) * 20 - (car.model === 'formula' ? 3.4 : 1.3), g.p.z - Math.sin(a) * 20);
    this.jitter(g.p, pose.v, 0.006);
    g.fov = 72;
    g.up.set(Math.sin(pose.heading) * pose.ay * 0.0016, 1, Math.cos(pose.heading) * pose.ay * 0.0016).normalize();
  }

  /** A row of fixed cameras beside the road, each following the car past. */
  trackside(track, pose, world) {
    const g = this.goal;
    const gap = Math.max(1, Math.round(track.n / Math.max(5, Math.round(track.length / 300))));
    const slot = Math.floor(pose.station / gap);
    const i = Math.min(track.n - 1, slot * gap + Math.round(gap * 0.62));
    const cut = this.slot !== slot;
    this.slot = slot;
    if (cut) {
      let side = slot % 2 ? 1 : -1;
      if (Math.abs(track.kappa[i]) > 1 / 200) side = track.kappa[i] > 0 ? -1 : 1; // outside of the bend
      const at = (sd, d) => [track.x[i] + track.nx[i] * sd * d, track.y[i] + track.ny[i] * sd * d];
      let [x, y] = at(side, HALF + 10);
      if (world.clearance(x, y) < HALF + 6) [x, y] = at(-side, HALF + 10);
      g.p.set(x, Math.max(world.groundAt(x, y), track.z[i] - 0.5) + 2 + (slot % 3) * 1.6, -y);
    }
    g.look.set(pose.x, pose.z + 0.6, -pose.y);
    const d = g.p.distanceTo(g.look);
    g.fov = Math.max(9, Math.min(52, (2 * Math.atan(9 / d) * 180) / Math.PI));
    g.up.copy(up);
    return cut;
  }

  helicopter(pose, dt, fresh) {
    const g = this.goal;
    if (fresh) this.lag = pose.heading;
    this.lag += angle(pose.heading - this.lag) * (1 - Math.exp(-dt * 1.1));
    const c = Math.cos(this.lag), s = Math.sin(this.lag);
    g.p.set(pose.x - c * 62 - s * 22, pose.z + 48, -(pose.y - s * 62 + c * 22));
    g.look.set(pose.x + c * 14, pose.z, -(pose.y + s * 14));
    g.fov = 40;
    g.up.copy(up);
  }

  jitter(p, v, amount) {
    this.shake += v * 0.05;
    const k = amount * Math.min(1, v / 80);
    p.y += Math.sin(this.shake * 7.3) * k + Math.sin(this.shake * 12.1) * k * 0.6;
  }
}

const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
