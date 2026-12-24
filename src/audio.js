// A small synthesised engine. No samples: a few detuned saws through a filter.
export class Engine {
  constructor() { this.on = false; }

  async toggle() {
    this.on = !this.on;
    if (this.on && !this.ctx) this.start();
    if (this.ctx) {
      if (this.on) await this.ctx.resume();
      this.master.gain.setTargetAtTime(this.on ? 0.16 : 0, this.ctx.currentTime, 0.05);
    }
    return this.on;
  }

  start() {
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.Q.value = 2.5;
    const drive = ctx.createWaveShaper();
    drive.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh(((i - 128) / 128) * 2.6));
    this.voices = [[1, 0.5, 'sawtooth'], [0.5, 0.42, 'square'], [1.503, 0.2, 'sawtooth'], [2.01, 0.16, 'sawtooth']].map(([ratio, level, type]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; g.gain.value = level;
      o.connect(g).connect(this.filter);
      o.start();
      return { o, ratio };
    });
    // wind and tyre roar
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = noise; src.loop = true;
    this.wind = ctx.createGain(); this.wind.gain.value = 0;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass'; band.frequency.value = 900; band.Q.value = 0.5;
    src.connect(band).connect(this.wind).connect(this.master);
    src.start();
    this.level = ctx.createGain();
    this.filter.connect(drive).connect(this.level).connect(this.master).connect(ctx.destination);
  }

  update(v, gear, gears, pedal, model, running) {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime;
    const rev = Math.min(1.05, v / gears[gear - 1]);
    const peak = model === 'formula' ? 330 : model === 'gt' ? 215 : 120;
    const f = peak * (0.32 + 0.68 * rev);
    for (const { o, ratio } of this.voices) o.frequency.setTargetAtTime(f * ratio, t, 0.018);
    const load = Math.max(0, pedal);
    this.filter.frequency.setTargetAtTime(350 + f * (1.6 + load * 5), t, 0.03);
    this.level.gain.setTargetAtTime(running ? 0.28 + load * 0.6 : 0, t, 0.04);
    this.wind.gain.setTargetAtTime(running ? (v / 90) ** 2 * 0.5 : 0, t, 0.08);
  }
}
