// You, in the same car, on the same tyres. The driving model uses the solver's
// own grip, drag and power numbers, so a perfect driver would match its lap.
import { ROAD_WIDTH } from './sim/track.js';

const HALF = ROAD_WIDTH / 2;
const G = 9.81;
const WALL = HALF + 13.4;

export class Driver {
  constructor(track, car, world, ideal) {
    this.track = track;
    this.car = car;
    this.world = world;
    this.ideal = ideal; // LapPlayback of the solved line
    this.speeds = new Float32Array(track.n); // this lap's speed at each station, 0 = not yet
    this.pose = { ax: 0, ay: 0, kappa: 0, slip: 0, pedal: 0 };
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.best = null;
    this.reset(track.n - Math.round(150 / track.ds));
    this.lapTime = 0;
    this.running = false; // the clock starts at the line
    this.progress = 0;
  }

  /** Put the car on the ideal line at a station, already moving. */
  reset(station, share = 0.8) {
    const p = this.ideal.sample(this.ideal.timeAt(station));
    Object.assign(this.pose, { x: p.x, y: p.y, z: p.z, heading: p.heading, pitch: p.pitch, v: p.v * share, ax: 0, ay: 0, kappa: 0 });
    this.i = Math.floor(station) % this.track.n;
    this.station = station;
    this.steer = 0;
  }

  /** input: { steer -1..1 (left +), throttle 0..1, brake 0..1, analogue } */
  step(dt, input) {
    const { track, car, pose } = this;
    const n = track.n;
    // hands and feet are not instant, unless they are on a real wheel
    const quick = input.analogue ? 30 : input.steer === 0 ? 7 : 4.2;
    this.steer += clamp(input.steer - this.steer, quick * dt);
    this.throttle += clamp(input.throttle - this.throttle, 7 * dt);
    this.brake += clamp(input.brake - this.brake, 9 * dt);

    const off = Math.abs(this.offset ?? 0);
    const deck = this.world.deck[this.i];
    const surface = off < HALF + 1.2 ? 1 : 0.5;
    const v = Math.max(0.5, pose.v);
    const u = v * v;
    const load = Math.max(0.5, G + (car.aero + track.env.kv[this.i]) * u);
    const grip = car.mu * load * surface;

    // full lock asks for slightly more than the tyres have, so overdoing it runs wide
    const lock = Math.min(1 / 9, (1.12 * grip) / u);
    let lat = u * this.steer * lock;
    let long = 0;
    if (this.brake > 0.02) long = -this.brake * Math.min(car.brakeMax, grip);
    else long = this.throttle * Math.min(car.power / v, car.traction * grip);
    const use = Math.hypot(lat, long) / grip;
    let scrub = 0;
    if (use > 1) { lat /= use; long /= use; scrub = Math.min(2.5, (use - 1) * 5); }
    const slope = track.env.dz[this.i] / track.ds;
    let a = long - car.drag * u - car.roll - G * slope - scrub;
    if (surface < 1) a -= 5 + 0.05 * v;
    pose.v = Math.max(0, v + a * dt);
    if (pose.v < 1 && this.throttle < 0.1) pose.v = 0;
    pose.kappa = lat / u;
    pose.heading += pose.kappa * pose.v * dt;
    pose.x += Math.cos(pose.heading) * pose.v * dt;
    pose.y += Math.sin(pose.heading) * pose.v * dt;
    pose.ax += (a - pose.ax) * Math.min(1, dt * 12);
    pose.ay = lat;
    pose.slip = Math.max(0, use - 1) * Math.sign(this.steer) * 0.4;
    pose.pedal = this.brake > 0.02 ? -this.brake : this.throttle;
    this.use = use;

    this.locate();

    // barriers, or the parapet of a bridge
    const wall = deck ? HALF - 0.9 : WALL;
    if (Math.abs(this.offset) > wall) {
      const side = Math.sign(this.offset);
      const push = Math.abs(this.offset) - wall;
      pose.x -= track.nx[this.i] * side * push;
      pose.y -= track.ny[this.i] * side * push;
      this.offset = side * wall;
      const along = Math.atan2(-track.nx[this.i], track.ny[this.i]);
      const into = Math.sin(pose.heading - along) * side;
      if (into > 0) {
        pose.v *= Math.max(0.25, 1 - into * 1.4);
        pose.heading = along - side * 0.02;
      }
    }
    pose.z = this.height();
    pose.pitch = Math.atan2(track.env.dz[this.i], track.ds) * Math.cos(pose.heading - Math.atan2(-track.nx[this.i], track.ny[this.i]));

    if (this.running) {
      this.lapTime += dt;
      this.speeds[this.i] = pose.v;
    }
    return this.finishLine(dt);
  }

  /** Follow the nearest station, only ever looking a little way from the last one. */
  locate() {
    const { track, pose } = this;
    const n = track.n;
    let best = Infinity, at = this.i;
    for (let q = -6; q <= 10; q++) {
      const j = (this.i + q + n) % n;
      const d = (track.x[j] - pose.x) ** 2 + (track.y[j] - pose.y) ** 2;
      if (d < best) { best = d; at = j; }
    }
    const dx = pose.x - track.x[at], dy = pose.y - track.y[at];
    this.offset = dx * track.nx[at] + dy * track.ny[at];
    const along = (dx * track.ny[at] - dy * track.nx[at]) / track.ds;
    const station = (at + Math.max(-0.5, Math.min(0.5, along)) + n) % n;
    let moved = station - this.station;
    if (moved > n / 2) moved -= n;
    if (moved < -n / 2) moved += n;
    this.moved = moved;
    this.station = station;
    this.i = at;
    this.lost = best > 45 * 45;
  }

  height() {
    const { track } = this;
    const i = Math.floor(this.station) % track.n, f = this.station - Math.floor(this.station);
    return track.z[i] + (track.z[(i + 1) % track.n] - track.z[i]) * f;
  }

  /** Returns a finished lap time when the car completes a full lap. */
  finishLine(dt) {
    const n = this.track.n;
    this.progress += this.moved;
    const crossed = this.moved > 0 && this.station < 12 && this.station - this.moved < 0;
    if (!crossed) return null;
    const over = this.moved > 0 ? (this.station / this.moved) * dt : 0; // time since the line, within this frame
    const full = this.running && this.progress > n * 0.97;
    const time = this.lapTime - over;
    this.running = true;
    this.lapTime = over;
    this.progress = this.station;
    this.speeds.fill(0);
    if (!full) return null;
    if (this.best === null || time < this.best) this.best = time;
    return time;
  }

  /** Seconds ahead (-) or behind (+) the solved lap at this point on the road. */
  gap() {
    return this.running ? this.lapTime - this.ideal.timeAt(this.station) : 0;
  }
}

const clamp = (v, m) => (v < -m ? -m : v > m ? m : v);

// ---------- keyboard, touch, gamepads and wheels ----------

export class Controls {
  constructor(surface) {
    this.keys = new Set();
    this.touches = new Map();
    this.active = false;
    this.pad = null;
    const map = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'go', KeyW: 'go', ArrowDown: 'stop', KeyS: 'stop', Space: 'stop' };
    addEventListener('keydown', (e) => { if (this.active && map[e.code]) { this.keys.add(map[e.code]); e.preventDefault(); } });
    addEventListener('keyup', (e) => { if (map[e.code]) this.keys.delete(map[e.code]); });
    addEventListener('blur', () => { this.keys.clear(); this.touches.clear(); });
    surface.addEventListener('pointerdown', (e) => {
      if (!this.active || e.pointerType === 'mouse') return;
      this.touch = true;
      this.touches.set(e.pointerId, { x0: e.clientX, x: e.clientX, right: e.clientX > innerWidth * 0.6 });
    });
    surface.addEventListener('pointermove', (e) => { const t = this.touches.get(e.pointerId); if (t) t.x = e.clientX; });
    for (const type of ['pointerup', 'pointercancel']) surface.addEventListener(type, (e) => this.touches.delete(e.pointerId));
  }

  begin() {
    this.active = true;
    this.touch = matchMedia('(pointer: coarse)').matches;
    this.keys.clear();
    this.touches.clear();
  }

  end() { this.active = false; }

  read() {
    const k = this.keys;
    const pad = this.readPad();
    if (pad) return pad;
    if (this.touch && !k.size) {
      let steer = 0, brake = 0;
      for (const t of this.touches.values()) {
        if (t.right) brake = 1;
        else steer = -Math.max(-1, Math.min(1, (t.x - t.x0) / 70));
      }
      return { steer, brake, throttle: brake ? 0 : 1, analogue: true };
    }
    return { steer: (k.has('left') ? 1 : 0) - (k.has('right') ? 1 : 0), throttle: k.has('go') ? 1 : 0, brake: k.has('stop') ? 1 : 0 };
  }

  /**
   * Standard gamepads have a fixed layout. Wheels do not, so for those the
   * pedals are learned: the first axis pushed is the accelerator, the second
   * the brake. this.ask holds the instruction to show, if any.
   */
  readPad() {
    this.ask = null;
    const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p && p.connected);
    if (!pad) { this.pad = null; return null; }
    const dead = (v) => (Math.abs(v) < 0.06 ? 0 : v);
    if (pad.mapping === 'standard') {
      const steer = -dead(pad.axes[0] ?? 0), throttle = pad.buttons[7]?.value ?? 0, brake = pad.buttons[6]?.value ?? 0;
      if (steer || throttle > 0.05 || brake > 0.05) this.padUsed = true;
      return this.padUsed && !this.keys.size ? { steer: Math.sign(steer) * Math.abs(steer) ** 1.4, throttle, brake, analogue: true } : null;
    }
    if (this.pad?.id !== pad.id) this.pad = { id: pad.id, rest: [...pad.axes], pedals: [] };
    const w = this.pad;
    if (w.pedals.length < 2) {
      for (let a = 1; a < pad.axes.length; a++) {
        const push = pad.axes[a] - w.rest[a];
        if (Math.abs(push) > 0.7 && !w.pedals.some((p) => p.axis === a)) { w.pedals.push({ axis: a, rest: w.rest[a], span: Math.sign(push) * (Math.abs(w.rest[a]) > 0.5 ? 2 : 1) }); break; }
      }
      this.ask = w.pedals.length === 0 ? 'Wheel found. Press the accelerator all the way.' : w.pedals.length === 1 ? 'Now press the brake all the way.' : null;
      if (w.pedals.length < 2) return null;
    }
    const pedal = (p) => Math.max(0, Math.min(1, (pad.axes[p.axis] - p.rest) / p.span));
    return { steer: Math.max(-1, Math.min(1, -(pad.axes[0] ?? 0) * 3)), throttle: pedal(w.pedals[0]), brake: pedal(w.pedals[1]), analogue: true };
  }
}
