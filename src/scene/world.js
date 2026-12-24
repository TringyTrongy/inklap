// The landscape and everything built on it.
import * as THREE from 'three';
import { landHeight, woodland, random, RELIEF } from '../sim/terrain.js';
import { ROAD_WIDTH } from '../sim/track.js';
import { refine, refineTrack, ribbon, Solid, FINE } from './geometry.js';

export const COLOURS = {
  low: '#a8d08d', high: '#dbe8ae', wood: '#7fb377', water: '#79bfe2', contour: '#a9743f',
  ink: '#1b1e46', road: '#2b2e52', paint: '#f6f7fb', red: '#ee3a28',
  sky: '#cfe6f1', haze: '#e4eff0', gravel: '#e2cfa0', grid: '#6fa9cf',
};

const SIZE = 3800;
const CELL = 9.5;
const GRID = Math.round(SIZE / CELL);
const HALF = ROAD_WIDTH / 2;
const FLAT = HALF + 15; // ground is level with the road out to here
const BLEND = 78; // and back to natural land by here

export class World {
  constructor() {
    this.group = new THREE.Group();
    this.built = new THREE.Group();
    this.group.add(this.built);
    this.uniforms = { uMap: { value: 1 } };
    this.makeLand();
    this.makeTrees();
    this.makeClouds();
  }

  // ---------- land ----------

  makeLand() {
    const N = GRID + 1;
    const pos = new Float32Array(N * N * 3);
    this.base = new Float32Array(N * N);
    const wood = new Float32Array(N * N);
    this.road = new Float32Array(N * N).fill(1);
    for (let r = 0, i = 0; r < N; r++) {
      for (let c = 0; c < N; c++, i++) {
        const x = -SIZE / 2 + c * CELL, y = SIZE / 2 - r * CELL;
        const h = landHeight(x, y);
        this.base[i] = h;
        wood[i] = woodland(x, y);
        pos[i * 3] = x; pos[i * 3 + 1] = h; pos[i * 3 + 2] = -y;
      }
    }
    const index = new Uint32Array(GRID * GRID * 6);
    for (let r = 0, k = 0; r < GRID; r++) {
      for (let c = 0; c < GRID; c++) {
        const a = r * N + c, b = a + 1, d = a + N, e = d + 1;
        index[k++] = a; index[k++] = d; index[k++] = b;
        index[k++] = b; index[k++] = d; index[k++] = e;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('wood', new THREE.BufferAttribute(wood, 1));
    g.setAttribute('road', new THREE.BufferAttribute(this.road, 1));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial();
    const col = (c) => ({ value: new THREE.Color(c) });
    Object.assign(this.uniforms, {
      cLow: col(COLOURS.low), cHigh: col(COLOURS.high), cWood: col(COLOURS.wood),
      cWater: col(COLOURS.water), cLine: col(COLOURS.contour), cGrid: col(COLOURS.grid),
    });
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float wood; attribute float road;
          varying float vWood; varying float vRoad; varying vec3 vLand;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vWood = wood; vRoad = road; vLand = position;
          transformed.y = max(transformed.y, 0.0);`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform float uMap; uniform vec3 cLow, cHigh, cWood, cWater, cLine, cGrid;
          varying float vWood; varying float vRoad; varying vec3 vLand;
          float isoline(float h, float gap, float px) {
            float v = h / gap;
            float w = max(fwidth(v), 1e-4);
            float d = abs(fract(v - 0.5) - 0.5);
            // fade out where lines would be closer than a few pixels
            return (1.0 - smoothstep(w * (px - 0.5), w * (px + 0.5), d)) * (1.0 - smoothstep(0.16, 0.4, w));
          }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float h = vLand.y;
          vec3 land = mix(cLow, cHigh, smoothstep(2.0, ${(RELIEF * 0.72).toFixed(1)}, h));
          land = mix(land, cWood, smoothstep(-0.012, 0.012, vWood) * smoothstep(0.25, 0.6, vRoad));
          // mown stripes beside the road
          float band = step(0.5, fract((vLand.x * 0.8 + vLand.z * 0.6) / 13.0));
          land *= 1.0 + (band - 0.5) * 0.055 * (1.0 - smoothstep(0.55, 1.0, vRoad)) * (1.0 - uMap);
          float dry = step(0.5, h);
          float minor = dry * isoline(h, 2.5, 0.55) * 0.42;
          float major = dry * isoline(h, 12.5, 1.0) * 0.75;
          land = mix(land, cLine, max(minor, major) * (0.55 + 0.45 * uMap));
          vec2 g = vLand.xz / 500.0;
          vec2 gw = fwidth(g);
          vec2 gd = abs(fract(g - 0.5) - 0.5);
          float grid = max(1.0 - smoothstep(gw.x * 0.4, gw.x * 1.4, gd.x), 1.0 - smoothstep(gw.y * 0.4, gw.y * 1.4, gd.y));
          // the lake, with a darker shoreline
          float shore = fwidth(h) + 0.02;
          land = mix(land, cWater, 1.0 - smoothstep(0.12, 0.12 + shore, h));
          land = mix(land, cWater * 0.72, (1.0 - smoothstep(shore * 0.8, shore * 1.8, abs(h - 0.12 - shore))) * 0.9);
          land = mix(land, cGrid, grid * 0.6 * uMap);
          diffuseColor.rgb = land;`);
    };
    this.land = new THREE.Mesh(g, mat);
    this.land.receiveShadow = true;
    this.group.add(this.land);
  }

  /** Lower or raise the ground to meet the road. */
  shapeLand(track) {
    const N = GRID + 1;
    const pos = this.land.geometry.attributes.position.array;
    const sum = new Float32Array(N * N), weight = new Float32Array(N * N);
    const near = new Float32Array(N * N).fill(1e6);
    if (track) {
      const deck = this.deck;
      const reach = Math.ceil(BLEND / CELL);
      for (let i = 0; i < track.n; i++) {
        if (deck[i]) continue;
        const px = track.x[i], py = track.y[i];
        const c0 = Math.round((px + SIZE / 2) / CELL), r0 = Math.round((SIZE / 2 - py) / CELL);
        for (let r = Math.max(0, r0 - reach); r <= Math.min(GRID, r0 + reach); r++) {
          for (let c = Math.max(0, c0 - reach); c <= Math.min(GRID, c0 + reach); c++) {
            const dx = -SIZE / 2 + c * CELL - px, dy = SIZE / 2 - r * CELL - py;
            const d2 = dx * dx + dy * dy;
            if (d2 > BLEND * BLEND) continue;
            const k = r * N + c;
            const d = Math.sqrt(d2);
            if (d < near[k]) near[k] = d;
            const w = 1 / (d + 1.5) ** 5;
            sum[k] += w * track.z[i];
            weight[k] += w;
          }
        }
      }
    }
    for (let i = 0; i < N * N; i++) {
      let h = this.base[i];
      if (weight[i] > 0) {
        const t = smoothstep(FLAT, BLEND, near[i]);
        h = (sum[i] / weight[i] - 0.45) * (1 - t) + h * t;
      }
      pos[i * 3 + 1] = h;
      this.road[i] = smoothstep(HALF + 6, HALF + 34, near[i]);
    }
    this.near = near;
    const g = this.land.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.road.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }

  groundAt(x, y) {
    const N = GRID + 1;
    const c = clamp((x + SIZE / 2) / CELL, 0, GRID - 0.001), r = clamp((SIZE / 2 - y) / CELL, 0, GRID - 0.001);
    const ci = Math.floor(c), ri = Math.floor(r), fc = c - ci, fr = r - ri;
    const p = this.land.geometry.attributes.position.array;
    const h = (rr, cc) => Math.max(0, p[(rr * N + cc) * 3 + 1]);
    return (h(ri, ci) * (1 - fc) + h(ri, ci + 1) * fc) * (1 - fr) + (h(ri + 1, ci) * (1 - fc) + h(ri + 1, ci + 1) * fc) * fr;
  }

  clearance(x, y) {
    const c = Math.round((x + SIZE / 2) / CELL), r = Math.round((SIZE / 2 - y) / CELL);
    return this.near?.[clamp(r, 0, GRID) * (GRID + 1) + clamp(c, 0, GRID)] ?? 1e6;
  }

  // ---------- trees ----------

  makeTrees() {
    const fir = new Solid();
    const cone = (r, y0, y1, c) => {
      fir.colour(c);
      const s = 6;
      for (let i = 0; i < s; i++) {
        const a = (i / s) * Math.PI * 2, b = ((i + 1) / s) * Math.PI * 2;
        fir.tri([r * Math.cos(b), y0, r * Math.sin(b)], [r * Math.cos(a), y0, r * Math.sin(a)], [0, y1, 0]);
      }
    };
    fir.colour('#6d5340').box(0.5, 1.6, 0.5, 0, 0.6, 0);
    cone(2.5, 1.2, 6.2, '#4c8a62'); cone(1.9, 3.6, 8.6, '#5a9a6d');
    const round = new THREE.IcosahedronGeometry(2.7, 0);
    round.translate(0, 4.2, 0);
    const leaf = new Solid().colour('#6d5340').box(0.5, 2.6, 0.5, 0, 1, 0).geometry();
    const broad = merge(leaf, paint(round, '#7fb069'));
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const MAX = matchMedia('(pointer: coarse)').matches ? 2200 : 5600; // phones get thinner woods
    this.trees = [fir.geometry(), broad].map((g) => {
      const m = new THREE.InstancedMesh(g, material, MAX);
      m.castShadow = true;
      m.count = 0;
      m.frustumCulled = false;
      this.group.add(m);
      return m;
    });
  }

  plantTrees() {
    const r = random(5);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
    const count = [0, 0];
    for (let i = 0; i < 21000; i++) {
      const x = (r() - 0.5) * SIZE * 0.96, y = (r() - 0.5) * SIZE * 0.96;
      const kind = r() < 0.62 ? 0 : 1, size = 0.8 + r() * 0.75, turn = r() * 6.28, shade = 0.88 + r() * 0.22;
      const w = woodland(x, y);
      const away = this.clearance(x, y);
      // woods, a scatter of lone trees, and a few more where the crowd would want shade
      const chance = w > 0 ? 1 : away < 110 ? 0.16 : 0.035;
      if (r() > chance || away < HALF + 19) continue;
      if (this.groundAt(x, y) < 0.4) continue;
      const t = this.trees[kind];
      if (count[kind] >= t.instanceMatrix.count) continue;
      p.set(x, this.groundAt(x, y) - 0.2, -y);
      m.compose(p, q.setFromAxisAngle(up, turn), s.set(size, size * (0.9 + shade * 0.2), size));
      t.setMatrixAt(count[kind], m);
      t.setColorAt(count[kind], c.setRGB(shade, shade, shade));
      count[kind]++;
    }
    this.trees.forEach((t, k) => {
      t.count = count[k];
      t.instanceMatrix.needsUpdate = true;
      if (t.instanceColor) t.instanceColor.needsUpdate = true;
    });
  }

  makeClouds() {
    const puff = new THREE.IcosahedronGeometry(1, 1);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true, fog: false, emissive: '#c4d8ea', emissiveIntensity: 0.55 });
    const r = random(31);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    this.clouds = new THREE.InstancedMesh(puff, mat, 120);
    let k = 0;
    for (let c = 0; c < 22; c++) {
      const a = (c / 22) * Math.PI * 2 + r() * 0.2, d = 1500 + r() * 1300, y = 330 + r() * 260, size = 45 + r() * 55;
      for (let b = 0; b < 5; b++) {
        const s = size * (0.55 + r() * 0.6) * (b === 0 ? 1.25 : 1);
        m.compose(new THREE.Vector3(Math.cos(a) * d + (b - 2) * size * 0.95, y + r() * size * 0.25, Math.sin(a) * d + (r() - 0.5) * size), q, new THREE.Vector3(s * 1.25, s * 0.5, s));
        this.clouds.setMatrixAt(k++, m);
      }
    }
    this.clouds.count = k;
    this.clouds.frustumCulled = false;
  }

  // ---------- circuit ----------

  clear() {
    for (const o of [...this.built.children]) {
      this.built.remove(o);
      o.geometry?.dispose();
      if (o.material && !o.userData.shared) o.material.dispose();
    }
  }

  reset() {
    this.clear();
    this.track = null;
    this.deck = null;
    this.shapeLand(null);
    this.plantTrees();
  }

  build(track) {
    this.clear();
    this.track = track;
    const { n, ds } = track;

    // stations carried by a bridge rather than an embankment
    this.deck = new Uint8Array(n);
    for (const c of track.crossings) {
      const reach = Math.ceil(((HALF + 7) / Math.max(0.3, Math.sin(c.angle)) + 9) / ds);
      for (let q = -reach; q <= reach; q++) {
        const i = (c.over + q + n) % n;
        if (track.z[i] - track.z[c.under] > 3.2) this.deck[i] = 1;
      }
    }
    this.shapeLand(track);
    this.plantTrees();

    const fine = (this.fine = refineTrack(track));
    const deck = (i) => this.deck[Math.floor(i / FINE) % n];
    const lambert = (extra) => new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, ...extra });
    const add = (g, m, shadow = 'receive') => {
      const mesh = new THREE.Mesh(g, m);
      mesh.receiveShadow = shadow !== 'none';
      mesh.castShadow = shadow === 'both';
      this.built.add(mesh);
      return mesh;
    };
    const C = (c) => new THREE.Color(c);

    // asphalt, with faint paving joints so speed reads at ground level
    const tones = [C('#2b2e52'), C('#2e3157'), C('#292c4e')];
    add(ribbon(fine, () => [HALF, -HALF, 0, 0], (i) => tones[Math.floor(i / 9) % 3]),
      lambert({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    // sides: a skirt into the ground, or the edge of a bridge deck
    const wall = C('#c9ccd8'), earth = C('#a9c48c');
    for (const s of [1, -1]) {
      add(ribbon(fine, (i) => [s * HALF, s * (HALF + (deck(i) ? 0.4 : 3.5)), 0, deck(i) ? 0 : -0.5],
        (i) => (deck(i) ? wall : earth)), lambert({ vertexColors: true }));
      add(ribbon(fine, (i) => (deck(i) ? [s * (HALF + 0.4), s * (HALF + 0.4), 0.7, -1.1] : null), () => wall),
        lambert({ vertexColors: true }), 'both');
      add(ribbon(fine, (i) => (deck(i) ? [s * HALF, s * (HALF + 0.4), 0.7, 0.7] : null), () => wall), lambert({ vertexColors: true }));
      add(ribbon(fine, (i) => (deck(i) ? [s * HALF, s * HALF, 0, 0.7] : null), () => wall), lambert({ vertexColors: true }));
    }
    add(ribbon(fine, (i) => (deck(i) ? [HALF + 0.4, -HALF - 0.4, -1.1, -1.1] : null), () => C('#9a9eb4')), lambert({ vertexColors: true }), 'both');

    // white edge lines
    const paintMat = lambert({ color: COLOURS.paint, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    for (const s of [1, -1]) add(ribbon(fine, () => [s * (HALF - 0.12), s * (HALF - 0.38), 0.02, 0.02]), paintMat);

    this.addKerbs(track, fine, add, lambert);
    this.addRails(track, fine, add, lambert);
    this.addPillars(track, add, lambert);
    this.addStart(track, add, lambert);
  }

  addKerbs(track, fine, add, lambert) {
    const { n, ds } = track;
    const kerb = { left: new Uint8Array(n), right: new Uint8Array(n) };
    const trap = { left: new Float32Array(n), right: new Float32Array(n) };
    const m = (metres) => Math.round(metres / ds);
    for (const c of track.corners) {
      const inside = c.k > 0 ? 'left' : 'right', outside = c.k > 0 ? 'right' : 'left';
      const mark = (side, a, b) => { for (let q = a; q <= b; q++) kerb[side][(q + n) % n] = 1; };
      mark(inside, c.from - m(4), c.to + m(6));
      mark(outside, c.to - m(8), c.to + m(34));
      mark(outside, c.from - m(26), c.from - m(2));
      if (Math.abs(c.k) > 1 / 75) {
        const a = c.from + m(2), b = c.to + m(14);
        for (let q = a; q <= b; q++) {
          const t = Math.sin((Math.PI * (q - a)) / (b - a));
          const i = (q + n) % n;
          trap[outside][i] = Math.max(trap[outside][i], 11 * Math.sqrt(Math.max(0, t)));
        }
      }
    }
    const red = new THREE.Color(COLOURS.red), white = new THREE.Color(COLOURS.paint), sand = new THREE.Color(COLOURS.gravel);
    const st = (i) => Math.floor(i / FINE) % n;
    const width = { left: refine(trap.left), right: refine(trap.right) };
    for (const [side, s] of [['left', 1], ['right', -1]]) {
      const on = (i) => kerb[side][st(i)] && !this.deck[st(i)];
      add(ribbon(fine, (i) => (on(i) ? [s * (HALF - 0.02), s * (HALF + 1.15), 0.03, 0.12] : null),
        (i) => ((i >> 1) % 2 ? red : white)), lambert({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
      add(ribbon(fine, (i) => (width[side][i] > 0.05 && !this.deck[st(i)] ? [s * (HALF + 1.25), s * (HALF + 1.25 + width[side][i]), 0.0, -0.12] : null), () => sand),
        lambert({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    }
  }

  /** Barriers set back from the road, with coloured boards on the fast bits. */
  addRails(track, fine, add, lambert) {
    const { n } = track;
    const back = HALF + 14.5;
    const rail = new THREE.Color('#c9ccd8'), post = new THREE.Color('#9ea3b8');
    const boards = ['#ee3a28', '#1b1e46', '#f6f7fb', '#f2b631', '#2f7fc4'].map((c) => new THREE.Color(c));
    for (const s of [1, -1]) {
      const ok = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const x = track.x[i] + track.nx[i] * s * back, y = track.y[i] + track.ny[i] * s * back;
        const folds = track.kappa[i] * s * (back + 6) > 0.8; // inside of a tight corner
        ok[i] = !folds && !this.deck[i] && this.clearance(x, y) > back - 5.5 ? 1 : 0;
      }
      const run = Uint8Array.from(ok, (_, i) => {
        for (let q = -2; q <= 2; q++) if (!ok[(i + q + n) % n]) return 0;
        return 1;
      });
      const st = (i) => Math.floor(i / FINE) % n;
      const on = (i) => run[st(i)];
      const board = (i) => on(i) && Math.floor(st(i) / 14) % 3 === 0 && Math.abs(track.kappa[st(i)]) < 1 / 120;
      const o = s * back;
      add(ribbon(fine, (i) => (on(i) && !board(i) ? [o, o, 0.95, 0.35] : null), (i) => (i % 3 ? rail : post)), lambert({ vertexColors: true }), 'both');
      add(ribbon(fine, (i) => (board(i) ? [o, o + s * 0.1, -0.4, 1.15] : null), (i) => boards[Math.floor(i / 7) % 5]), lambert({ vertexColors: true }), 'both');
    }
  }

  addPillars(track, add, lambert) {
    const s = new Solid().colour('#b4b8c8');
    let any = false;
    for (const c of track.crossings) {
      for (const way of [-1, 1]) {
        // a pier either side of the road below, square to the road above
        const off = Math.ceil((HALF + 3.4) / Math.max(0.35, Math.sin(c.angle)) / track.ds);
        const i = (c.over + way * off + track.n) % track.n;
        if (!this.deck[i]) continue;
        const ground = this.groundAt(track.x[i], track.y[i]) - 1;
        const top = track.z[i] - 1.1;
        if (top - ground < 1) continue;
        const turn = Math.atan2(track.ny[i], track.nx[i]);
        s.at(new THREE.Matrix4().makeRotationY(turn).setPosition(track.x[i], (top + ground) / 2, -track.y[i]));
        s.box(HALF * 1.7, top - ground, 1.1, 0, 0, 0);
        any = true;
      }
    }
    if (any) add(s.geometry(), lambert({ vertexColors: true }), 'both');
  }

  addStart(track, add, lambert) {
    const at = (i, lift = 0) => {
      const turn = Math.atan2(track.ny[i], track.nx[i]);
      return new THREE.Matrix4().makeRotationY(turn).setPosition(track.x[i], track.z[i] + lift, -track.y[i]);
    };
    const s = new Solid();
    // chequered line; local x points left across the road, local z along it
    for (let a = 0; a < 16; a++) for (let b = 0; b < 3; b++) {
      s.at(at(0)).colour((a + b) % 2 ? '#f6f7fb' : '#15172f');
      const w = (HALF * 2) / 16;
      s.quad([-HALF + a * w, 0.04, b * w - 1], [-HALF + a * w, 0.04, (b + 1) * w - 1], [-HALF + (a + 1) * w, 0.04, (b + 1) * w - 1], [-HALF + (a + 1) * w, 0.04, b * w - 1]);
    }
    add(s.geometry(), lambert({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }));

    const g = new Solid().at(at(0)).colour(COLOURS.ink);
    g.box(0.6, 8.5, 0.6, HALF + 2.6, 3.6, 0).box(0.6, 8.5, 0.6, -HALF - 2.6, 3.6, 0);
    g.box(HALF * 2 + 6.4, 1.7, 0.8, 0, 7.2, 0);
    g.colour(COLOURS.red).box(HALF * 2 + 6.5, 0.22, 0.9, 0, 6.3, 0);
    for (let i = 0; i < 5; i++) g.colour('#f6f7fb').box(0.7, 0.7, 0.95, -3 + i * 1.5, 7.25, 0);
    add(g.geometry(), lambert({ vertexColors: true }), 'both');

    // grandstands on whichever side of the straight has room
    const crowd = ['#ee3a28', '#f6f7fb', '#f2b631', '#3f7fd0', '#1b1e46', '#e98fb0'];
    const r = random(9);
    const stand = new Solid();
    let any = false;
    for (const along of [-26, -13, 0, 13, 26]) {
      const i = (along + track.n) % track.n;
      for (const side of [1, -1]) {
        const d = HALF + 19;
        const x = track.x[i] + track.nx[i] * side * d, y = track.y[i] + track.ny[i] * side * d;
        const room = [-5, 0, 5].every((q) => {
          const j = (i + q + track.n) % track.n;
          return this.clearance(track.x[j] + track.nx[j] * side * (d + 8), track.y[j] + track.ny[j] * side * (d + 8)) > d + 4
            && Math.abs(track.kappa[j]) < 1 / 260;
        });
        if (!room || track.length < 1500) continue;
        const turn = Math.atan2(track.ny[i], track.nx[i]) + (side > 0 ? 0 : Math.PI);
        stand.at(new THREE.Matrix4().makeRotationY(turn).setPosition(x, this.groundAt(x, y), -y));
        for (let row = 0; row < 7; row++) {
          stand.colour(row % 2 ? '#d5d8e4' : '#c3c7d6').box(1.5, 0.9 + row * 0.9, 44, -4 + row * 1.5, (0.9 + row * 0.9) / 2 - 0.6, 0);
          for (let q = 0; q < 30; q++) if (r() < 0.78) {
            stand.colour(crowd[Math.floor(r() * crowd.length)]).box(0.5, 0.85, 0.55, -4 + row * 1.5, 0.75 + row * 0.9, -21 + q * 1.45 + r() * 0.4);
          }
        }
        stand.colour('#aab0c6').box(0.4, 10, 44, 7.6, 4, 0);
        stand.colour('#f0f2f8').loft([4.4, 9.0, 9.3, -22.5], [4.4, 9.0, 9.3, 22.5], 3.6);
        any = true;
      }
    }
    if (any) add(stand.geometry(), lambert({ vertexColors: true }), 'both');
  }
}

function paint(g, colour) {
  const c = new THREE.Color(colour);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

function merge(...gs) {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'color']) {
    const parts = gs.map((g) => g.attributes[name].array);
    const all = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
    let k = 0;
    for (const p of parts) { all.set(p, k); k += p.length; }
    out.setAttribute(name, new THREE.BufferAttribute(all, 3));
  }
  out.computeVertexNormals();
  return out;
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
