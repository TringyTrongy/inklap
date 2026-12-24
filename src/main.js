import '@fontsource-variable/sofia-sans-extra-condensed';
import '@fontsource-variable/sofia-sans';
import '@fontsource/libre-caslon-text/latin-400-italic.css';
import './ui/style.css';
import * as THREE from 'three';
import { World, COLOURS } from './scene/world.js';
import { RacingLine, Pen } from './scene/line.js';
import { Car } from './scene/car.js';
import { Rig } from './scene/cameras.js';
import { VEHICLES, compile } from './sim/vehicles.js';
import { tidy, encode, decode, buildTrack, TrackError } from './sim/track.js';
import { LapPlayback, gearFor, formatTime } from './lap.js';
import { Trace, drawGrip } from './ui/hud.js';
import { Engine } from './audio.js';
import { Driver, Controls } from './drive.js';
import { SAMPLES } from './samples.js';

const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- scene ----------

const canvas = $('view');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  document.body.dataset.phase = 'unsupported';
  throw e;
}
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(COLOURS.low);
scene.fog = new THREE.Fog(COLOURS.haze, 400, 1900);
const camera = new THREE.PerspectiveCamera(30, 1, 1, 8000);
const rig = new Rig(camera);

const sky = new THREE.Mesh(
  new THREE.SphereGeometry(5000, 24, 12),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { a: { value: new THREE.Color(COLOURS.haze) }, b: { value: new THREE.Color('#7fbfe6') } },
    vertexShader: 'varying vec3 d; void main() { d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 a, b; varying vec3 d;
      void main() { gl_FragColor = vec4(mix(a, b, smoothstep(0.0, 0.5, normalize(d).y)), 1.0);
        #include <colorspace_fragment>
      }`,
  }),
);
sky.renderOrder = -10;
scene.add(sky);

const hemi = new THREE.HemisphereLight('#eaf4ff', '#b7c792', 1.75);
const sun = new THREE.DirectionalLight('#fff1d6', 2.1);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.6;
const sunward = new THREE.Vector3(-0.55, 0.72, 0.42).normalize();
scene.add(hemi, sun, sun.target);

const world = new World();
const stage = new THREE.Group(); // everything that rises out of the map together
stage.add(world.group);
scene.add(stage);
const line = new RacingLine();
stage.add(line.group);
scene.add(world.clouds);
const pen = new Pen();
scene.add(pen.group);
const car = new Car();
const ghost = new Car({ ghost: true });
stage.add(car.root, ghost.root);
car.root.visible = ghost.root.visible = false;

// rain: short streaks in a box that travels with the camera
const RAIN = 1400, BOX = 60;
const drops = new Float32Array(RAIN * 3).map(() => Math.random() * BOX);
const rain = new THREE.LineSegments(
  new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAIN * 6), 3)),
  new THREE.LineBasicMaterial({ color: '#eef4ff', transparent: true, opacity: 0.45, depthWrite: false }),
);
rain.frustumCulled = false;
rain.visible = false;
scene.add(rain);
let damp = 0;
const DRY = { haze: new THREE.Color(COLOURS.haze), top: new THREE.Color('#7fbfe6') }, WET = { haze: new THREE.Color('#b9c6cd'), top: new THREE.Color('#8496a6') };

function weather(dt, map) {
  damp += ((state.wet ? 1 : 0) - damp) * (1 - Math.exp(-dt * 2));
  scene.fog.color.lerpColors(DRY.haze, WET.haze, damp);
  sky.material.uniforms.a.value.copy(scene.fog.color);
  sky.material.uniforms.b.value.lerpColors(DRY.top, WET.top, damp);
  sun.intensity = 2.1 - 1.55 * damp;
  hemi.intensity = 1.75 - 0.2 * damp;
  scene.fog.far *= 1 - 0.45 * damp * (1 - map);
  world.clouds.material.color.setScalar(1 - 0.35 * damp);
  rain.visible = damp > 0.1 && map < 0.05;
  if (!rain.visible) return;
  rain.material.opacity = 0.45 * damp;
  const p = rain.geometry.attributes.position.array, c = camera.position;
  const wrap = (v) => ((v % BOX) + BOX) % BOX - BOX / 2;
  for (let i = 0; i < RAIN; i++) {
    drops[i * 3 + 1] -= dt * 26;
    const x = c.x + wrap(drops[i * 3] - c.x), y = c.y + wrap(drops[i * 3 + 1] - c.y), z = c.z + wrap(drops[i * 3 + 2] - c.z);
    p.set([x, y, z, x + 0.05, y + 0.85, z], i * 6);
  }
  rain.geometry.attributes.position.needsUpdate = true;
}

// ---------- state ----------

const state = {
  phase: 'draw', // draw, build, solve, ride, drive
  clock: 0, // seconds in this phase
  vehicle: 'formula',
  wet: false,
  view: 'chase',
  track: null, code: null,
  lap: null, centre: null, // LapPlayback
  t: 0,
  gear: 1,
  frames: [], // solver snapshots waiting to be shown
  solved: false,
  controls: null,
};
const engine = new Engine();
const trace = new Trace($('trace'));
const controls = new Controls(canvas);
let driver = null;
let challenge = null; // a lap time that arrived in the link
const pose = {}, ghostPose = {};
let compiled = compile(VEHICLES.formula);

function setPhase(phase) {
  state.phase = phase;
  state.clock = 0;
  document.body.dataset.phase = phase;
}

// ---------- solver ----------

const worker = new Worker(new URL('./sim/worker.js', import.meta.url), { type: 'module' });
let job = 0;

function solve({ warm = false } = {}) {
  compiled = compile(VEHICLES[state.vehicle], { wet: state.wet });
  state.frames = [];
  state.solved = false;
  const { n, length, x, y, nx, ny, left, right, env } = state.track;
  worker.postMessage({
    id: ++job, car: compiled, controls: warm ? state.controls : null,
    track: { n, length, x, y, nx, ny, left, right, env },
  });
}

worker.onmessage = ({ data }) => {
  if (data.id !== job) return;
  if (data.type === 'centre') {
    state.centre = new LapPlayback(state.track, data.centre, compiled);
    return;
  }
  state.frames.push(data);
  if (data.type === 'done') {
    state.solved = true;
    state.controls = data.line.controls;
    if (state.phase === 'ride') {
      adopt(data.line);
      if (state.driveNext) { state.driveNext = false; startDriving(); }
    }
  } else if (state.phase === 'ride') {
    line.update(data.line);
  }
};

/** Make a finished line the one being driven. */
function adopt(solution) {
  const share = state.lap ? state.t / state.lap.time : 0;
  state.lap = new LapPlayback(state.track, solution, compiled);
  state.t = share * state.lap.time;
  line.update(solution);
  trace.set(state.track, state.lap, state.centre);
}

// ---------- making a circuit ----------

let morph = null;

function construct(code, { stroke = null, instant = false } = {}) {
  const track = buildTrack(decode(code));
  state.track = track;
  state.code = code;
  state.lap = null;
  state.controls = null;
  state.t = 0;
  state.mine = null;
  $('share').textContent = 'Copy link';
  line.setTrack(track);
  line.mesh.visible = false;
  car.root.visible = ghost.root.visible = false;
  solve();
  const km = (track.length / 1000).toFixed(2);
  const bridges = track.crossings.length;
  $('facts').textContent = [`${km} km`, `${track.corners.length} corners`, bridges && `${bridges} bridge${bridges > 1 ? 's' : ''}`].filter(Boolean).join(', ');
  // the corner to watch while solving: tight, and with room to swing
  state.hero = track.corners.reduce((a, b) => (Math.abs(b.k) * Math.min(1.8, Math.abs(b.turn)) > Math.abs(a.k) * Math.min(1.8, Math.abs(a.turn)) ? b : a), track.corners[0]) ?? { at: 0, k: 0.01 };
  morph = stroke && !calm ? prepareMorph(stroke, track) : null;
  if (!morph) pen.set([]);
  setPhase('build');
  state.raised = false;
  if (instant || !morph) state.clock = 0.7;
  writeLink();
}

/** Pair up points on the drawn stroke with points on the finished road. */
function prepareMorph(stroke, track) {
  const N = 360;
  const along = (pts, closed) => {
    const m = pts.length, s = [0];
    const count = closed ? m : m - 1;
    for (let i = 0; i < count; i++) s.push(s[i] + Math.hypot(pts[(i + 1) % m][0] - pts[i][0], pts[(i + 1) % m][1] - pts[i][1]));
    const out = [];
    for (let i = 0, j = 0; i < N; i++) {
      const d = (i / (closed ? N : N - 1)) * s[count];
      while (j < count - 1 && s[j + 1] < d) j++;
      const f = (d - s[j]) / (s[j + 1] - s[j] || 1);
      const a = pts[j], b = pts[(j + 1) % m];
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
    return out;
  };
  const from = along(stroke, false);
  const road = Array.from(track.x, (x, i) => [x, track.y[i]]);
  let near = 0, best = Infinity;
  road.forEach(([x, y], i) => { const d = Math.hypot(x - from[0][0], y - from[0][1]); if (d < best) { best = d; near = i; } });
  const to = along([...road.slice(near), ...road.slice(0, near)], true);
  return { from, to, now: from.map((p) => [...p]) };
}

function finishStroke(stroke) {
  try {
    construct(encode(tidy(stroke)), { stroke });
  } catch (e) {
    if (!(e instanceof TrackError)) throw e;
    pen.set([]);
    toast(e.message);
    document.body.classList.remove('drawing');
  }
}

function startAgain() {
  if (state.phase === 'drive') stopDriving();
  job++;
  setPhase('draw');
  document.body.classList.remove('drawing');
  state.track = state.lap = state.centre = state.code = null;
  car.root.visible = ghost.root.visible = false;
  line.clear();
  pen.set([]);
  pen.material.opacity = 1;
  world.reset();
  stage.scale.y = 0.001;
  rig.glide(calm ? 0 : 1.4);
  demo.t = 0;
}

// ---------- drawing ----------

const ray = new THREE.Raycaster();
const paper = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const hit = new THREE.Vector3(), ndc = new THREE.Vector2();
let stroke = null;

function toMap(e) {
  ndc.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
  ray.setFromCamera(ndc, camera);
  ray.ray.intersectPlane(paper, hit);
  return [hit.x, -hit.z];
}

canvas.addEventListener('pointerdown', (e) => {
  if (state.phase === 'solve') { state.skip = true; return; }
  if (state.phase !== 'draw' || !e.isPrimary || rig.blend < 1) return;
  try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  stroke = [toMap(e)];
  pen.material.opacity = 1;
  pen.set([]);
  document.body.classList.add('drawing');
});
canvas.addEventListener('pointermove', (e) => {
  if (!stroke || !e.isPrimary) return;
  for (const m of e.getCoalescedEvents?.() ?? [e]) {
    const p = toMap(m), l = stroke[stroke.length - 1];
    if (Math.hypot(p[0] - l[0], p[1] - l[1]) > 4) stroke.push(p);
  }
  pen.set(stroke);
});
const lift = () => { if (stroke) { const s = stroke; stroke = null; finishStroke(s); } };
canvas.addEventListener('pointerup', lift);
canvas.addEventListener('pointercancel', () => { stroke = null; pen.set([]); document.body.classList.remove('drawing'); });

// a quiet demonstration on the blank map: a loop that draws itself
const demo = { t: 0, points: SAMPLES.crossover };
function drawDemo(dt) {
  if (stroke || demo.off) return;
  demo.t += dt;
  const T = demo.t % 7;
  const cut = Math.floor(demo.points.length * Math.min(1, T / 4.4));
  const portrait = innerWidth < innerHeight;
  const scale = portrait ? 0.45 : 0.56;
  const dx = portrait ? 0 : 400 * camera.aspect - 390, dy = portrait ? 350 / camera.aspect - 390 : 60;
  pen.material.opacity = 0.28 * Math.min(1, Math.max(0, (6.6 - T) / 0.8));
  pen.set(demo.points.slice(0, cut).map(([x, y]) => (portrait ? [y * scale * 1.2 + dx, x * scale + dy] : [x * scale + dx, y * scale + dy])));
}

// ---------- controls ----------

const VIEWS = { chase: 'Chase', onboard: 'Onboard', trackside: 'Trackside', helicopter: 'Helicopter', map: 'Map' };

function radios(host, name, items, value, onChange) {
  for (const [id, label] of Object.entries(items)) {
    const l = document.createElement('label');
    const i = Object.assign(document.createElement('input'), { type: 'radio', name, value: id, checked: id === value });
    const s = Object.assign(document.createElement('span'), { textContent: label });
    i.addEventListener('change', () => onChange(id));
    l.append(i, s);
    host.append(l);
  }
}

function setView(id) {
  state.view = id;
  state.fresh = true;
  rig.slot = -1;
  rig.glide(calm || id === 'trackside' ? 0 : id === 'map' ? 1.8 : 1.1);
}

function forgetTime() {
  state.mine = null;
  challenge = null;
  $('share').textContent = 'Copy link';
}

function setVehicle(id) {
  state.vehicle = id;
  car.setModel(id);
  ghost.setModel(id);
  if (state.track) { forgetTime(); solve({ warm: true }); writeLink(); }
}

function setWet(wet) {
  state.wet = wet;
  $('wet').setAttribute('aria-pressed', wet);
  if (state.track) { forgetTime(); solve({ warm: true }); writeLink(); }
}

// ---------- driving ----------

const recordKey = () => `inklap ${state.vehicle}${state.wet ? ' rain' : ''} ${state.code}`;
function record(time) {
  try {
    const old = parseFloat(localStorage.getItem(recordKey())) || null;
    if (time && (!old || time < old)) localStorage.setItem(recordKey(), time.toFixed(3));
    return old;
  } catch { return null; }
}

function startDriving() {
  if (!state.lap) return;
  if (!state.solved) { state.driveNext = true; return; } // a new car or rain is still being solved
  driver = new Driver(state.track, compiled, world, state.lap);
  controls.begin();
  setPhase('drive');
  line.update(state.lap.line, state.lap.pedal);
  trace.set(state.track, state.lap, null);
  trace.mine = driver.speeds;
  $('drive').textContent = 'Stop driving';
  $('drive').blur();
  if (state.view !== 'chase' && state.view !== 'onboard') {
    document.querySelector('[name=cam][value=chase]').checked = true;
    setView('chase');
  }
  state.fresh = true;
  if (challenge) toast(`The time to beat is ${formatTime(challenge)}.`, 5000);
  else toast(controls.touch ? 'Slide a thumb on the left to steer. Hold the right side to brake.' : 'Arrow keys or WASD to drive. R puts you back on the road.', 5000);
}

function stopDriving() {
  controls.end();
  driver = null;
  trace.mine = null;
  $('result').classList.remove('on');
  $('drive').textContent = 'Drive it yourself';
  setPhase('ride');
  state.fresh = true;
  state.t = 0;
  line.update(state.lap.line);
  trace.set(state.track, state.lap, state.centre);
}

/** What a finished lap says about you. 107% is the old qualifying cut-off. */
function finishLap(time) {
  $('toast').classList.remove('on');
  const share = (time / state.lap.time) * 100;
  const before = record(time);
  const best = driver.best;
  let verdict;
  if (challenge && time < challenge) { verdict = `That beats the ${formatTime(challenge)} you were sent.`; challenge = null; }
  else if (share <= 100) verdict = 'Quicker than the solver. That should not happen.';
  else if (share <= 107) verdict = 'Inside 107%, so you would have made the grid.';
  else verdict = `${formatTime(state.lap.time * 1.07)} would put you inside 107%.`;
  $('resultTime').textContent = formatTime(time);
  $('resultNote').innerHTML = `<b>${share.toFixed(1)}%</b> of the solved lap. ${verdict}${before && time < before ? ' Your best yet.' : ''}`;
  $('result').classList.add('on');
  clearTimeout(finishLap.timer);
  finishLap.timer = setTimeout(() => $('result').classList.remove('on'), 7000);
  state.mine = best;
  $('share').textContent = `Copy link with ${formatTime(best)}`;
  writeLink();
}

let spare = 0;
function tickDrive(dt) {
  const STEP = 1 / 120;
  spare = Math.min(0.1, spare + dt);
  const input = controls.read();
  if (controls.ask && $('toast').textContent !== controls.ask) toast(controls.ask, 60000);
  while (spare >= STEP) {
    spare -= STEP;
    const time = driver.step(STEP, input);
    if (time) finishLap(time);
    if (driver.lost) driver.reset(driver.i, 0.3);
  }
  const p = driver.pose;
  car.place(p, dt);
  const { gears } = VEHICLES[state.vehicle];
  state.gear = gearFor(p.v, gears, state.gear);
  ghost.root.visible = driver.running && driver.lapTime < state.lap.time;
  if (ghost.root.visible) ghost.place(state.lap.sample(driver.lapTime, ghostPose), dt);
  const fresh = state.fresh;
  state.fresh = false;
  p.station = driver.station;
  look(p, dt, fresh);
  engine.update(p.v, state.gear, gears, p.pedal, state.vehicle, true);
  $('lap').textContent = formatTime(driver.lapTime);
  const gap = driver.gap();
  $('delta').innerHTML = driver.running
    ? `<b class="${gap > 0 ? 'late' : ''}">${gap > 0 ? '+' : '\u2212'}${Math.abs(gap).toFixed(2)} s</b> on the solved lap`
    : 'The clock starts at the line';
  dials(p);
}

function look(p, dt, fresh) {
  if (state.view === 'chase') rig.chase(p, dt, world, fresh);
  else if (state.view === 'onboard') rig.onboard(p, car);
  else if (state.view === 'trackside') rig.trackside(state.track, p, world);
  else if (state.view === 'helicopter') rig.helicopter(p, dt, fresh);
  else rig.map(state.track, camera.aspect, panelShare());
}

function dials(p) {
  $('speed').textContent = Math.round(p.v * 3.6);
  $('gear').textContent = state.gear;
  trace.cursor(p.station);
  $('trace').setAttribute('aria-valuenow', Math.round((p.station / state.track.n) * 100));
  drawGrip($('grip'), p, compiled);
}

$('drive').addEventListener('click', () => (state.phase === 'drive' ? stopDriving() : startDriving()));
addEventListener('keydown', (e) => {
  if (state.phase !== 'drive') return;
  if (e.code === 'KeyR') driver.reset(driver.i, 0.3);
  if (e.code === 'Escape') stopDriving();
});

function writeLink() {
  const p = new URLSearchParams({ c: state.code });
  if (state.vehicle !== 'formula') p.set('car', state.vehicle);
  if (state.wet) p.set('rain', '1');
  if (state.mine) p.set('t', state.mine.toFixed(3));
  history.replaceState(null, '', `#${p}`);
}

let toastTimer;
function toast(text, time = 3600) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), time);
}

$('again').addEventListener('click', () => {
  startAgain();
  history.replaceState(null, '', location.pathname + location.search);
});
$('wet').addEventListener('click', () => setWet(!state.wet));
$('share').addEventListener('click', async () => {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title: 'Inklap', text: state.mine ? `I drove this circuit in ${formatTime(state.mine)}. Beat that.` : 'A circuit I drew in Inklap', url: location.href }); } catch { /* closed */ }
    return;
  }
  try {
    await navigator.clipboard.writeText(location.href);
    toast('Link copied. It holds this whole circuit.');
  } catch { toast('Copy the address bar: it holds this whole circuit.'); }
});
$('sound').addEventListener('click', async () => {
  const on = await engine.toggle();
  $('sound').setAttribute('aria-pressed', on);
  $('sound').textContent = on ? 'Sound on' : 'Sound off';
});
for (const b of document.querySelectorAll('[data-sample]')) {
  b.addEventListener('click', () => {
    if (state.phase !== 'draw') return;
    document.body.classList.add('drawing');
    const pts = SAMPLES[b.dataset.sample];
    const fit = innerWidth < innerHeight ? pts.map(([x, y]) => [y * 1.15, x * 1.15]) : pts;
    pen.material.opacity = 1;
    pen.set(fit);
    finishStroke(fit);
  });
}

// scrub along the lap on the speed trace
{
  const el = $('trace');
  const go = (e) => {
    const r = el.getBoundingClientRect();
    const f = Math.min(0.9999, Math.max(0, (e.clientX - r.left) / r.width));
    if (state.lap) state.t = state.lap.timeAt(f * state.track.n);
  };
  el.addEventListener('pointerdown', (e) => { state.scrub = true; el.setPointerCapture(e.pointerId); go(e); });
  el.addEventListener('pointermove', (e) => { if (state.scrub) go(e); });
  for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, () => { state.scrub = false; });
  el.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 0.5, ArrowLeft: -0.5, PageUp: 5, PageDown: -5 }[e.key];
    if (d && state.lap) { state.t = Math.max(0, Math.min(state.lap.time - 0.01, state.t + d)); e.preventDefault(); }
  });
}

// ---------- each frame ----------

let shown = null;

function tickBuild(dt) {
  const T = 0.75;
  if (morph) {
    const e = ease(Math.min(1, state.clock / T));
    morph.now.forEach((p, i) => { p[0] = mix(morph.from[i][0], morph.to[i][0], e); p[1] = mix(morph.from[i][1], morph.to[i][1], e); });
    pen.material.opacity = 1;
    pen.set(morph.now, e > 0.5);
  }
  if (state.clock < T) return;
  if (!state.raised) {
    state.raised = true;
    world.build(state.track);
    morph = null;
    pen.set([]);
    line.mesh.visible = true;
    setPhase('solve');
    state.skip = false;
    shown = null;
    rig.glide(calm ? 0 : 2.6);
  }
}

function tickSolve() {
  const wait = calm ? 0 : 1.5, play = calm ? 1.2 : 6, hold = 1.1;
  stage.scale.y = calm ? 1 : 0.001 + 0.999 * rise(Math.min(1, state.clock / 2.4));
  const f = Math.min(1, Math.max(0, (state.clock - wait) / play));
  const total = 3000;
  const want = Math.pow(f, 3.2) * total;
  let pick = null;
  for (const s of state.frames) if (s.type === 'line' && s.iteration <= Math.max(3, want)) pick = s;
  if (f >= 1 && state.solved) pick = state.frames[state.frames.length - 1];
  if (pick && pick !== shown) {
    if (shown && shown.iteration < 1200 && line.strands.length < 60) line.addStrand(shown.line);
    shown = pick;
    line.update(pick.line);
    const saved = state.centre ? state.centre.time - pick.line.time : 0;
    $('lap').textContent = formatTime(pick.line.time);
    $('delta').innerHTML = `<b>${saved.toFixed(2)} s</b> quicker than the middle of the road`;
    trace.progress(state.frames, pick, state.centre?.time);
  }
  rig.corner(state.track, state.hero, state.clock, camera.aspect);
  if (state.solved && (state.skip || state.clock > wait + play + hold)) {
    const done = state.frames[state.frames.length - 1];
    line.clearStrands();
    state.lap = null;
    state.t = 0;
    adopt(done.line);
    // join the lap just before the corner on screen, so the car drives into the shot
    state.t = (state.lap.timeAt(state.hero.at) - 2.5 + state.lap.time) % state.lap.time;
    stage.scale.y = 1;
    car.root.visible = ghost.root.visible = true;
    setPhase('ride');
    setView(state.view);
    rig.glide(calm ? 0 : 2.4);
    trace.draw();
  }
}

function tickRide(dt) {
  const { lap, centre } = state;
  if (!state.scrub) state.t += dt;
  if (state.t >= lap.time) state.t -= lap.time;
  lap.sample(state.t, pose);
  car.place(pose, dt);
  const gears = VEHICLES[state.vehicle].gears;
  state.gear = gearFor(pose.v, gears, state.gear);
  if (centre) {
    // both cars start each lap together, so the gap is all down to the line
    centre.sample(Math.min(state.t, centre.time - 0.001), ghostPose);
    ghost.place(ghostPose, dt);
  }
  const fresh = state.fresh;
  state.fresh = false;
  look(pose, dt, fresh);

  engine.update(pose.v, state.gear, gears, pose.pedal, state.vehicle, !state.scrub);
  $('lap').textContent = formatTime(state.t);
  if (centre) {
    const gap = centre.timeAt(pose.station) - state.t;
    $('delta').innerHTML = `<b>${gap < 0 ? '+' : '\u2212'}${Math.abs(gap).toFixed(2)} s</b> on the middle of the road`;
  }
  dials(pose);
}

const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const rise = (t) => { const s = 1.35, u = t - 1; return 1 + (s + 1) * u * u * u + s * u * u; };

function frame(dt, draw = true) {
  state.clock += dt;
  if (state.phase === 'draw') {
    drawDemo(dt);
    rig.sheet(camera.aspect, camera.aspect < 1 ? 700 : 800);
    stage.scale.y = 0.001;
  } else if (state.phase === 'build') {
    rig.sheet(camera.aspect, camera.aspect < 1 ? 700 : 800);
    tickBuild(dt);
  } else if (state.phase === 'solve') tickSolve();
  if (state.phase === 'ride') tickRide(dt);
  else if (state.phase === 'drive') tickDrive(dt);
  rig.update(dt);

  // how map-like the view is, from ground level (0) to straight down (1)
  const height = camera.position.y;
  const map = ease(Math.min(1, Math.max(0, (height - 220) / 700)));
  world.uniforms.uMap.value = map;
  scene.fog.near = mix(320, 6000, map);
  scene.fog.far = mix(1750, 12000, map);
  const riding = state.phase === 'ride' || state.phase === 'drive';
  line.width.value = mix(state.phase === 'solve' || state.view === 'helicopter' ? 2 : 0.9, 9, map);
  line.alpha.value = riding && (state.view === 'onboard' || state.view === 'chase') ? 0.8 : 1;
  if (riding) {
    const big = state.view === 'map' ? mix(1, 15, map) : 1;
    car.root.scale.setScalar(big);
    ghost.root.scale.setScalar(big);
    // let the ghost fade rather than fill the screen
    ghost.material.opacity = 0.42 * Math.min(1, Math.max(0, (camera.position.distanceTo(ghost.root.position) - 6) / 9));
  }
  camera.near = Math.max(0.15, Math.min(60, height * 0.02));
  if (riding && state.view !== 'map' && rig.blend >= 1) camera.near = 0.15;
  camera.updateProjectionMatrix();
  // slide the picture up so the controls never cover the car
  shift += (panelShare() - shift) * (calm ? 1 : 1 - Math.exp(-dt * 4));
  camera.projectionMatrix.elements[9] = -shift;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  sky.position.copy(camera.position);
  world.clouds.visible = map < 0.05;
  world.clouds.rotation.y += dt * 0.002;

  weather(dt, map);

  // the shadow map covers just what the camera is interested in
  const spread = height > 400 ? 900 : height > 60 ? 190 : 90;
  const focus = riding && height < 400 ? car.root.position : height > 400 ? sun.target.position.set(0, 0, 0) : rig.goal.look;
  const c = sun.shadow.camera;
  if (c.right !== spread) {
    c.left = c.bottom = -spread; c.right = c.top = spread; c.near = 1; c.far = 2400;
    c.updateProjectionMatrix();
  }
  const texel = (spread * 2) / 2048;
  sun.target.position.set(Math.round(focus.x / texel) * texel, focus.y, Math.round(focus.z / texel) * texel);
  sun.position.copy(sun.target.position).addScaledVector(sunward, 1100);
  if (draw) renderer.render(scene, camera);
}

/** Height of the controls at the bottom, as a share of the screen. */
let shift = 0, panels = {};
function measure() {
  const strip = $('strip').offsetHeight;
  const choices = $('choices');
  const bottom = choices.offsetHeight ? innerHeight - choices.offsetTop : strip;
  panels = { draw: 0, build: 0, solve: Math.min(230, Math.max(150, innerHeight * 0.26)), ride: innerWidth < 900 ? bottom : strip + 20 };
  panels.drive = innerWidth < 900 ? strip + 60 : panels.ride;
}
const panelShare = () => (panels[state.phase] ?? 0) / innerHeight;

// ---------- size, and staying smooth on slower machines ----------

let quality = Math.min(2, devicePixelRatio || 1);
function resize() {
  renderer.setPixelRatio(quality);
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  trace.draw();
  measure();
}
addEventListener('resize', resize);

let last = 0, slow = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const raw = (now - last) / 1000;
  last = now;
  // after a second and a half of missed frames, draw less: fewer pixels first, then no shadows
  if (raw < 1) slow = raw > 0.024 ? slow + raw : Math.max(0, slow - raw * 0.5);
  if (slow > 1.5) {
    slow = 0;
    if (quality > 0.65) { quality = Math.max(0.65, quality * 0.75); resize(); }
    else if (sun.castShadow) sun.castShadow = false;
  }
  frame(Math.min(0.1, raw));
}

// ---------- go ----------

radios($('cars'), 'car', { formula: 'Formula', gt: 'GT', hatch: 'Hatchback' }, state.vehicle, setVehicle);
radios($('cams'), 'cam', VIEWS, state.view, setView);
car.setModel(state.vehicle);
ghost.setModel(state.vehicle);
resize();
world.reset();
stage.scale.y = 0.001;

function openLink() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (!p.has('c')) return false;
  try {
    if (VEHICLES[p.get('car')]) { state.vehicle = p.get('car'); car.setModel(state.vehicle); ghost.setModel(state.vehicle); }
    state.wet = p.get('rain') === '1';
    $('wet').setAttribute('aria-pressed', state.wet);
    for (const i of document.querySelectorAll('[name=car]')) i.checked = i.value === state.vehicle;
    document.body.classList.add('drawing');
    construct(p.get('c'), { instant: true });
    const t = parseFloat(p.get('t'));
    if (t > 5 && t < 3600) { challenge = t; toast(`Someone drove this one in ${formatTime(t)}. Your turn.`, 7000); }
    return true;
  } catch (e) {
    toast(e instanceof TrackError ? e.message : 'This link does not hold a circuit.');
    document.body.classList.remove('drawing');
    return false;
  }
}
openLink();
addEventListener('hashchange', () => {
  if (new URLSearchParams(location.hash.slice(1)).get('c') === state.code) return;
  if (state.phase !== 'draw') startAgain();
  openLink();
});
rig.sheet(camera.aspect, camera.aspect < 1 ? 700 : 800);

if (new URLSearchParams(location.search).has('step')) {
  // hand-cranked mode, for tests and for rendering clips frame by frame
  window.inklap = { frame, get driver() { return driver; }, controls, pen, demo, startDriving, finishLap, state, rig, setView, setVehicle, setWet, construct, finishStroke, startAgain, SAMPLES, renderer };
} else requestAnimationFrame((t) => { last = t; loop(t); });
