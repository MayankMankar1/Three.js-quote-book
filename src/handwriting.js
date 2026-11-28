// Single-stroke handwriting: lays a quote out with a stroke font and turns it into
// pen strokes (polylines in page-canvas pixels) that the pen can trace in order.

import { CANVAS_W, CANVAS_H, MARGIN, INK } from './config.js';

export const HANDS = {
  script: { file: 'assets/fonts/script.json', label: 'Script', lineHeight: 0.96, space: 1.05, nib: 0.05, maxSize: 86 },
  casual: { file: 'assets/fonts/casual.json', label: 'Casual', lineHeight: 1.0, space: 0.95, nib: 0.055, maxSize: 84 },
  clean:  { file: 'assets/fonts/clean.json',  label: 'Clean',  lineHeight: 1.1, space: 0.9, nib: 0.048, maxSize: 78 },
};

const CHAR_MAP = {
  '‘': "'", '’': "'", '‚': ',', '„': '“', '…': '...',
  '•': '·', '−': '-', '―': '—', ' ': ' ', '\t': ' ',
  '′': "'", '″': '"', 'ʼ': "'",
};

export class Hand {
  constructor(key, json, opts) {
    this.key = key;
    this.label = opts.label;
    this.opts = opts;
    this.units = json.unitsPerEm;
    this.defaultAdvance = json.defaultAdvance;
    this.glyphs = new Map();
    for (const [ch, [adv, strokes]] of Object.entries(json.glyphs)) {
      this.glyphs.set(ch, { adv, strokes });
    }
  }
  has(ch) { return this.glyphs.has(ch); }
  advance(ch) { return (this.glyphs.get(ch) || { adv: this.defaultAdvance }).adv; }
}

export async function loadHands() {
  const out = {};
  await Promise.all(Object.entries(HANDS).map(async ([key, opts]) => {
    const res = await fetch(opts.file);
    if (!res.ok) throw new Error(`Could not load ${opts.file}`);
    out[key] = new Hand(key, await res.json(), opts);
  }));
  return out;
}

// ---------- text cleanup ----------

export function cleanQuoteText(raw) {
  let t = (raw || '').replace(/\r/g, '');
  t = t.replace(/https?:\/\/\S+/g, '').replace(/pic\.(twitter|x)\.com\/\S+/g, '');
  t = t.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  // Straight double quotes → curly pairs.
  let open = true;
  t = t.replace(/"/g, () => { const q = open ? '“' : '”'; open = !open; return q; });
  // Wrap in quotes unless it is already quoted.
  if (t && !/^[“«'"]/.test(t)) t = '“' + t + '”';
  return t;
}

export function cleanAuthor(raw) {
  let a = (raw || '').trim().replace(/^[-–—\s]+/, '');
  if (!a) return '';
  return '— ' + a;
}

// ---------- seeded randomness so a page always redraws identically ----------

export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- layout ----------

function normalizeChars(hand, text, missing) {
  let out = '';
  for (const raw of text) {
    let ch = CHAR_MAP[raw] ?? raw;
    for (const c of ch) {
      if (c === '\n' || c === ' ' || hand.has(c)) out += c;
      else {
        const plain = c.normalize('NFD').replace(/[̀-ͯ]/g, '');
        if (plain && [...plain].every((p) => hand.has(p))) out += plain;
        else missing.add(c);
      }
    }
  }
  return out;
}

function wrapLines(hand, text, scale, maxW) {
  const lines = [];
  const spaceW = hand.advance(' ') * scale * (hand.opts.space || 1);
  const wordW = (w) => { let s = 0; for (const c of w) s += hand.advance(c) * scale; return s; };
  for (const para of text.split('\n')) {
    const words = para.split(' ').filter(Boolean);
    let line = [], lineW = 0;
    for (let word of words) {
      let w = wordW(word);
      // Break words that are wider than a full line.
      while (w > maxW) {
        let cut = '', cw = 0;
        for (const c of word) { const a = hand.advance(c) * scale; if (cw + a > maxW * 0.98) break; cut += c; cw += a; }
        if (!cut) break;
        if (line.length) { lines.push(line); line = []; lineW = 0; }
        lines.push([cut]);
        word = word.slice(cut.length); w = wordW(word);
      }
      if (!word) continue;
      const add = (line.length ? spaceW : 0) + w;
      if (line.length && lineW + add > maxW) { lines.push(line); line = [word]; lineW = w; }
      else { line.push(word); lineW += add; }
    }
    lines.push(line);
  }
  while (lines.length && lines[lines.length - 1].length === 0) lines.pop();
  return { lines, spaceW, wordW };
}

/**
 * Lay out a quote on a page side and return the pen strokes.
 * @returns {{strokes: Array, fontSize: number, missing: Set<string>, truncated: boolean}}
 */
export function layoutQuote({ text, author, hand, side, seed }) {
  const rand = mulberry32(seed >>> 0);
  const jitter = (amt) => (rand() * 2 - 1) * amt;
  const missing = new Set();
  const quote = normalizeChars(hand, cleanQuoteText(text), missing);
  const by = normalizeChars(hand, cleanAuthor(author), missing);

  const left = side === 'R' ? MARGIN.inner : MARGIN.outer;
  const right = CANVAS_W - (side === 'R' ? MARGIN.outer : MARGIN.inner);
  const top = MARGIN.top, bottom = CANVAS_H - MARGIN.bottom;
  const maxW = right - left, maxH = bottom - top;
  const LH = hand.opts.lineHeight;

  let F = hand.opts.maxSize, wrap, truncated = false;
  const authorSize = (f) => Math.max(34, Math.min(58, f * 0.66));
  const blockH = (f, n) => n * f * LH + (by ? authorSize(f) * 1.7 : 0);
  for (; F >= 30; F -= 2) {
    wrap = wrapLines(hand, quote, F / hand.units, maxW);
    if (blockH(F, wrap.lines.length) <= maxH) break;
  }
  if (F < 30) {
    F = 30;
    wrap = wrapLines(hand, quote, F / hand.units, maxW);
    const fit = Math.max(1, Math.floor((maxH - (by ? authorSize(F) * 1.5 : 0)) / (F * LH)));
    if (wrap.lines.length > fit) {
      wrap.lines = wrap.lines.slice(0, fit);
      const last = wrap.lines[fit - 1];
      last[last.length - 1] = last[last.length - 1].replace(/[\s.,;:”]*$/, '') + '...';
      truncated = true;
    }
  }

  const strokes = [];
  const nibW = Math.max(2.1, Math.min(4.6, F * hand.opts.nib));
  const capH = F * 0.62;
  const totalH = blockH(F, wrap.lines.length);
  let baseline = top + Math.max(0, (maxH - totalH) * 0.4) + capH;

  const writeRun = (str, x, y, size, width, slope, kind) => {
    const k = size / hand.units;
    let cx = x;
    for (const ch of str) {
      const g = hand.glyphs.get(ch);
      if (!g) { cx += hand.advance(ch) * k; continue; }
      const gk = k * (1 + jitter(0.025));
      const rot = slope + jitter(0.018);
      const ox = cx + jitter(1.2);
      const oy = y + (cx - x) * Math.tan(slope) + jitter(1.4);
      const c = Math.cos(rot), s = Math.sin(rot);
      for (const st of g.strokes) {
        const pts = [];
        for (let i = 0; i < st.length; i += 2) {
          const gx = st[i] * gk, gy = st[i + 1] * gk;
          pts.push(ox + gx * c - gy * s, oy - (gx * s + gy * c));
        }
        strokes.push(makeStroke(pts, width, kind));
      }
      cx += (ch === ' ' ? hand.advance(' ') * (hand.opts.space || 1) : g.adv) * k;
    }
    return cx;
  };

  wrap.lines.forEach((words, i) => {
    const slope = jitter(0.006) - 0.003;
    const x = left + (i === 0 ? 0 : jitter(5) + 4);
    writeRun(words.join(' '), x, baseline, F, nibW, slope, 'quote');
    baseline += F * LH;
  });

  if (by) {
    const A = authorSize(F);
    const k = A / hand.units;
    let w = 0; for (const c of by) w += (c === ' ' ? hand.advance(' ') * (hand.opts.space || 1) : hand.advance(c)) * k;
    baseline += A * 0.75;
    const x = Math.max(left, right - w - 8);
    writeRun(by, x, baseline, A, Math.max(2, nibW * 0.82), jitter(0.004), 'author');
  }

  return { strokes, fontSize: F, missing, truncated };
}

// ---------- stroke geometry ----------

function chaikin(pts, iterations) {
  let p = pts;
  for (let it = 0; it < iterations; it++) {
    if (p.length < 6) return p;
    const out = [p[0], p[1]];
    for (let i = 0; i < p.length - 2; i += 2) {
      const x0 = p[i], y0 = p[i + 1], x1 = p[i + 2], y1 = p[i + 3];
      out.push(0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1, 0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1);
    }
    out.push(p[p.length - 2], p[p.length - 1]);
    p = out;
  }
  return p;
}

function makeStroke(rawPts, width, kind) {
  const smooth = chaikin(rawPts, 2);
  // Resample so every segment is at most ~2.5px — smooth pen motion and width changes.
  const pts = [smooth[0], smooth[1]];
  for (let i = 2; i < smooth.length; i += 2) {
    const x0 = pts[pts.length - 2], y0 = pts[pts.length - 1];
    const x1 = smooth[i], y1 = smooth[i + 1];
    const d = Math.hypot(x1 - x0, y1 - y0);
    if (d < 0.3) continue;
    const n = Math.ceil(d / 2.5);
    for (let j = 1; j <= n; j++) pts.push(x0 + (x1 - x0) * j / n, y0 + (y1 - y0) * j / n);
  }
  if (pts.length === 2) pts.push(pts[0] + 0.6, pts[1] + 0.4); // dots: give them a tiny length
  const n = pts.length / 2;
  const cum = new Float32Array(n);
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  return { pts: Float32Array.from(pts), cum, len: cum[n - 1], width, kind };
}

export function pointAt(stroke, dist, out) {
  const { pts, cum } = stroke;
  const n = cum.length;
  if (dist <= 0) { out.x = pts[0]; out.y = pts[1]; return out; }
  if (dist >= stroke.len) { out.x = pts[n * 2 - 2]; out.y = pts[n * 2 - 1]; return out; }
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= dist) lo = mid; else hi = mid; }
  const t = (dist - cum[lo]) / Math.max(1e-6, cum[hi] - cum[lo]);
  out.x = pts[lo * 2] + (pts[hi * 2] - pts[lo * 2]) * t;
  out.y = pts[lo * 2 + 1] + (pts[hi * 2 + 1] - pts[lo * 2 + 1]) * t;
  return out;
}

// ---------- ink ----------

const NIB_ANGLE = -0.62; // radians; strokes across the nib come out thicker
const tmpA = { x: 0, y: 0 }, tmpB = { x: 0, y: 0 };

/**
 * Draw the part of a stroke between two arc lengths onto an ink canvas.
 * Returns the dirty rectangle [x0, y0, x1, y1] or null.
 */
export function drawStrokeRange(ctx, stroke, from, to) {
  if (to <= from) return null;
  const { pts, cum, len, width } = stroke;
  const n = cum.length;
  ctx.lineCap = 'round';
  ctx.strokeStyle = INK;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  // first segment index touching `from`
  let i = 0;
  { let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= from) lo = m; else hi = m; } i = lo; }
  for (; i < n - 1 && cum[i] < to; i++) {
    const a = Math.max(from, cum[i]), b = Math.min(to, cum[i + 1]);
    if (b <= a) continue;
    pointAt(stroke, a, tmpA); pointAt(stroke, b, tmpB);
    const dx = pts[i * 2 + 2] - pts[i * 2], dy = pts[i * 2 + 3] - pts[i * 2 + 1];
    const ang = Math.atan2(dy, dx);
    let w = width * (0.58 + 0.62 * Math.abs(Math.sin(ang - NIB_ANGLE)));
    // ink pools a little where the nib lands and lifts
    const edge = Math.min(a, len - b);
    if (edge < 6) w *= 1 + 0.18 * (1 - edge / 6);
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(tmpA.x, tmpA.y);
    ctx.lineTo(tmpB.x, tmpB.y);
    ctx.stroke();
    const pad = w + 3;
    x0 = Math.min(x0, tmpA.x - pad, tmpB.x - pad); y0 = Math.min(y0, tmpA.y - pad, tmpB.y - pad);
    x1 = Math.max(x1, tmpA.x + pad, tmpB.x + pad); y1 = Math.max(y1, tmpA.y + pad, tmpB.y + pad);
  }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

export function drawAllStrokes(ctx, strokes) {
  for (const s of strokes) drawStrokeRange(ctx, s, 0, s.len);
}
