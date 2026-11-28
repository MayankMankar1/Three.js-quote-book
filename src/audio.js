// Tiny synthesized sound: nib scratch while writing, paper rustle on page turns.

export class Sound {
  constructor() {
    this.enabled = localStorage.getItem('quote-book:sound') !== 'off';
    this.ctx = null;
  }

  // Must be called from a user gesture the first time.
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf;

    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1400;
    this.band = ctx.createBiquadFilter(); this.band.type = 'bandpass'; this.band.frequency.value = 3200; this.band.Q.value = 0.9;
    this.scratch = ctx.createGain(); this.scratch.gain.value = 0;
    this.master = ctx.createGain(); this.master.gain.value = this.enabled ? 1 : 0;
    src.connect(hp).connect(this.band).connect(this.scratch).connect(this.master).connect(ctx.destination);
    src.start();
  }

  setEnabled(on) {
    this.enabled = on;
    localStorage.setItem('quote-book:sound', on ? 'on' : 'off');
    if (this.master) this.master.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.05);
  }

  // speed: canvas px per second the nib is moving while touching the paper.
  pen(down, speed) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = down ? Math.min(1, speed / 2200) : 0;
    this.scratch.gain.setTargetAtTime(v * 0.05, t, 0.03);
    this.band.frequency.setTargetAtTime(2400 + v * 2400, t, 0.05);
  }

  flip() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.6;
    f.frequency.setValueAtTime(700, t); f.frequency.exponentialRampToValueAtTime(3200, t + 0.32);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random()); src.stop(t + 0.5);
  }

  tap() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2600; f.Q.value = 2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.08, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random()); src.stop(t + 0.06);
  }
}
