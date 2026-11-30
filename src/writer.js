// Drives the pen through a list of strokes: draws ink as it goes, lifts between strokes.

import { strokePoint, drawStroke } from './handwriting.js';

const BASE_SPEED = 1500; // canvas px per second at 1×

export class Writer {
  constructor() {
    this.active = false;
    this.speedMul = 1;
  }

  start(strokes, inkCtx) {
    this.speedMul = this.speedMul || 1;
    this.strokes = strokes;
    this.ink = inkCtx;
    this.events = [];
    const tmpA = { x: 0, y: 0 }, tmpB = { x: 0, y: 0 };
    strokes.forEach((s, i) => {
      this.events.push({ type: 'draw', s, len: s.len });
      const next = strokes[i + 1];
      if (!next) return;
      strokePoint(s, s.len, tmpA); strokePoint(next, 0, tmpB);
      const dist = Math.hypot(tmpB.x - tmpA.x, tmpB.y - tmpA.y);
      if (dist < 2.5) return; // joined script: keep the nib down
      const lift = Math.min(1, 0.35 + dist / 260);
      this.events.push({ type: 'move', from: { ...tmpA }, to: { ...tmpB }, dur: 0.05 + Math.min(0.5, dist / 2600), lift });
    });
    this.i = 0; this.prog = 0;
    this.active = this.events.length > 0;
    this.tip = { x: 0, y: 0 };
    if (strokes.length) strokePoint(strokes[0], 0, this.tip);
    this.lift = 0; this.down = false; this.speed = 0;
    this.drawn = 0; this.total = strokes.reduce((a, s) => a + s.len, 0);
  }

  get progress() { return this.total ? this.drawn / this.total : 1; }

  /** Advance by dt seconds. Returns dirty rect union for this frame (or null). */
  update(dt) {
    if (!this.active) return null;
    let remaining = dt * this.speedMul;
    let dirty = null;
    let moved = 0;
    const merge = (r) => { if (!r) return; dirty = dirty ? [Math.min(dirty[0], r[0]), Math.min(dirty[1], r[1]), Math.max(dirty[2], r[2]), Math.max(dirty[3], r[3])] : r; };
    while (remaining > 0 && this.i < this.events.length) {
      const ev = this.events[this.i];
      if (ev.type === 'draw') {
        const speed = BASE_SPEED;
        const need = ev.len - this.prog;
        const can = remaining * speed;
        const step = Math.min(need, can);
        merge(drawStroke(this.ink, ev.s, this.prog, this.prog + step));
        this.prog += step; this.drawn += step; moved += step;
        remaining -= step / speed;
        strokePoint(ev.s, this.prog, this.tip);
        this.lift = 0; this.down = true;
        if (this.prog >= ev.len - 1e-3) { this.i++; this.prog = 0; }
        else remaining = 0;
      } else {
        const need = ev.dur - this.prog;
        const step = Math.min(need, remaining);
        this.prog += step; remaining -= step;
        const t = this.prog / ev.dur;
        const e = t * t * (3 - 2 * t);
        this.tip.x = ev.from.x + (ev.to.x - ev.from.x) * e;
        this.tip.y = ev.from.y + (ev.to.y - ev.from.y) * e;
        this.lift = Math.sin(Math.PI * t) * ev.lift;
        this.down = false;
        if (this.prog >= ev.dur - 1e-6) { this.i++; this.prog = 0; }
      }
    }
    this.speed = dt > 0 ? moved / dt : 0;
    if (this.i >= this.events.length) { this.active = false; this.down = false; }
    return dirty;
  }

  // Finish instantly: draw everything that is left.
  finish() {
    if (!this.active) return null;
    let dirty = [0, 0, 1e5, 1e5];
    for (; this.i < this.events.length; this.i++) {
      const ev = this.events[this.i];
      if (ev.type === 'draw') drawStroke(this.ink, ev.s, this.prog, ev.len);
      this.prog = 0;
    }
    const last = this.strokes[this.strokes.length - 1];
    if (last) strokePoint(last, last.len, this.tip);
    this.active = false; this.down = false; this.lift = 0; this.drawn = this.total;
    return dirty;
  }
}
