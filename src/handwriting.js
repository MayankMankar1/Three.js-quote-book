// Page layout + pen strokes.
//  • "script" uses a single-stroke font: the pen traces every letter in order.
//  • Other hands (and all Hindi text) use outline fonts from typed.js: the pen
//    sweeps along each word while the ink appears under the nib.

import { CANVAS_W, CANVAS_H, MARGIN, GOAL_BOX_H, INK } from './config.js';
import { TYPED_HANDS, fitText, paintLines, revealStrokes, revealPoint, drawReveal } from './typed.js';

export const HAND_KEYS = ['script', 'caveat', 'cedarville', 'oswald'];
const SCRIPT = { file: 'assets/fonts/script.json', lineHeight: 0.96, space: 1.05, nib: 0.05, maxSize: 86 };

const CHAR_MAP = {
  '‘': "'", '’': "'", '‚': ',', '„': '“', '…': '...',
  '•': '·', '−': '-', '―': '—', ' ': ' ', '\t': ' ',
  '′': "'", '″': '"', 'ʼ': "'",
};
export const DEVANAGARI = /[ऀ-ॿ]/;

export class Hand {
  constructor(json, opts) {
    this.opts = opts;
    this.units = json.unitsPerEm;
    this.defaultAdvance = json.defaultAdvance;
    this.glyphs = new Map();
    for (const [ch, [adv, strokes]] of Object.entries(json.glyphs)) this.glyphs.set(ch, { adv, strokes });
  }
  has(ch) { return this.glyphs.has(ch); }
  advance(ch) { return (this.glyphs.get(ch) || { adv: this.defaultAdvance }).adv; }
}

export async function loadScriptHand() {
  const res = await fetch(SCRIPT.file);
  if (!res.ok) throw new Error(`Could not load ${SCRIPT.file}`);
  return new Hand(await res.json(), SCRIPT);
}

// ---------- text cleanup ----------

export function stripUnsupported(t) {
  return (t || '').replace(/\p{Extended_Pictographic}|\p{Emoji_Modifier}|‍|️/gu, '');
}

export function cleanQuoteText(raw) {
  let t = stripUnsupported(raw).replace(/\r/g, '');
  t = t.replace(/https?:\/\/\S+/g, '').replace(/pic\.(twitter|x)\.com\/\S+/g, '');
  t = t.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  let open = true;
  t = t.replace(/"/g, () => { const q = open ? '“' : '”'; open = !open; return q; });
  if (t && !/^[“«'"]/.test(t)) t = '“' + t + '”';
  return t;
}

export function cleanAuthor(raw) {
  const a = stripUnsupported(raw).trim().replace(/^[-–—\s]+/, '');
  return a ? '— ' + a : '';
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

// ---------- page regions ----------

export function pageBoxes(side, hasGoal) {
  const left = side === 'R' ? MARGIN.inner : MARGIN.outer;
  const right = CANVAS_W - (side === 'R' ? MARGIN.outer : MARGIN.inner);
  const bottom = CANVAS_H - MARGIN.bottom;
  const goalTop = bottom - GOAL_BOX_H;
  return {
    left, right,
    quote: { left, right, top: MARGIN.top, bottom: hasGoal ? goalTop - 30 : bottom },
    goalLabelY: goalTop + 22,
    goal: { left, right, top: goalTop + 50, bottom },
  };
}

// ---------- single-stroke engine (Script) ----------

function normalizeChars(hand, text, missing) {
  let out = '';
  for (const raw of text) {
    const ch = CHAR_MAP[raw] ?? raw;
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

function wrapStroke(hand, text, scale, maxW) {
  const lines = [];
  const spaceW = hand.advance(' ') * scale * hand.opts.space;
  const wordW = (w) => { let s = 0; for (const c of w) s += hand.advance(c) * scale; return s; };
  for (const para of text.split('\n')) {
    const words = para.split(' ').filter(Boolean);
    let line = [], lineW = 0;
    for (let word of words) {
      let w = wordW(word);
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
  return lines;
}

function strokeRun(hand, strokes, str, x, y, size, width, slope, kind, jitter) {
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
    cx += (ch === ' ' ? hand.advance(' ') * hand.opts.space : g.adv) * k;
  }
}

function runWidth(hand, str, size) {
  const k = size / hand.units;
  let w = 0;
  for (const c of str) w += (c === ' ' ? hand.advance(' ') * hand.opts.space : hand.advance(c)) * k;
  return w;
}

// Fit a block of text into a box with the stroke font; returns where it ended.
function strokeBlock(hand, text, box, { maxSize, minSize = 30, reserve = () => 0, valign = 0.4, kind }, strokes, jitter) {
  const maxW = box.right - box.left, maxH = box.bottom - box.top;
  const LH = hand.opts.lineHeight;
  let F = maxSize, lines, truncated = false;
  for (; F >= minSize; F -= 2) {
    lines = wrapStroke(hand, text, F / hand.units, maxW);
    if (lines.length * F * LH + reserve(F) <= maxH) break;
  }
  if (F < minSize) {
    F = minSize;
    lines = wrapStroke(hand, text, F / hand.units, maxW);
    const fit = Math.max(1, Math.floor((maxH - reserve(F)) / (F * LH)));
    if (lines.length > fit) {
      lines = lines.slice(0, fit);
      const last = lines[fit - 1];
      last[last.length - 1] = last[last.length - 1].replace(/[\s.,;:”]*$/, '') + '...';
      truncated = true;
    }
  }
  const nibW = Math.max(2.1, Math.min(4.6, F * hand.opts.nib));
  const blockH = lines.length * F * LH + reserve(F);
  let baseline = box.top + Math.max(0, (maxH - blockH) * valign) + F * 0.62;
  lines.forEach((words, i) => {
    const slope = jitter(0.006) - 0.003;
    const x = box.left + (i === 0 ? 0 : jitter(5) + 4);
    strokeRun(hand, strokes, words.join(' '), x, baseline, F, nibW, slope, kind, jitter);
    baseline += F * LH;
  });
  return { F, nibW, lastBaseline: baseline - F * LH, truncated };
}

function layoutScript({ entry, hand, side, rand }) {
  const jitter = (amt) => (rand() * 2 - 1) * amt;
  const missing = new Set();
  const quote = normalizeChars(hand, cleanQuoteText(entry.quote), missing);
  const by = normalizeChars(hand, cleanAuthor(entry.author), missing);
  const goal = normalizeChars(hand, stripUnsupported(entry.goal || '').trim(), missing);
  const boxes = pageBoxes(side, !!goal);
  const strokes = [];

  const authorSize = (f) => Math.max(34, Math.min(56, f * 0.66));
  const q = strokeBlock(hand, quote, boxes.quote, {
    maxSize: SCRIPT.maxSize, minSize: 30, kind: 'quote',
    reserve: (f) => (by ? authorSize(f) * 1.7 : 0),
  }, strokes, jitter);

  if (by) {
    const A = authorSize(q.F);
    const w = runWidth(hand, by, A);
    const x = Math.max(boxes.quote.left, boxes.quote.right - w - 8);
    strokeRun(hand, strokes, by, x, q.lastBaseline + A * 1.3, A, Math.max(2, q.nibW * 0.82), jitter(0.004), 'author', jitter);
  }
  let truncated = q.truncated;
  if (goal) {
    const g = strokeBlock(hand, goal, boxes.goal, { maxSize: 52, minSize: 28, valign: 0, kind: 'goal' }, strokes, jitter);
    truncated = truncated || g.truncated;
  }
  return { strokes, missing, truncated, paint: (ctx) => drawAllStrokes(ctx, strokes) };
}

// ---------- outline-font engine (Caveat, Cedarville, Oswald, Kalam) ----------

function layoutTyped({ entry, handKey, side }) {
  const hand = TYPED_HANDS[handKey];
  const quote = cleanQuoteText(entry.quote);
  const by = cleanAuthor(entry.author);
  const goal = stripUnsupported(entry.goal || '').trim();
  const boxes = pageBoxes(side, !!goal);
  const authorSize = (s) => Math.max(26, Math.min(46, s * 0.7));

  // leave room for the author line under the quote
  let q = fitText(quote, { hand, box: boxes.quote });
  if (by) {
    const shrunk = { ...boxes.quote, bottom: boxes.quote.bottom - authorSize(q.size) * 1.6 };
    q = fitText(quote, { hand, box: shrunk });
  }
  const lines = { quote: q.lines, author: [], goal: [] };
  if (by) {
    const A = authorSize(q.size);
    const a = fitText(by, { hand, box: { left: boxes.quote.left, right: boxes.quote.right, top: q.bottom + A * 0.35, bottom: q.bottom + A * 1.8 }, maxSize: A, minSize: 20, align: 'right', valign: 0 });
    lines.author = a.lines;
  }
  let truncated = q.truncated;
  if (goal) {
    const g = fitText(goal, { hand, box: boxes.goal, maxSize: Math.min(46, Math.round(hand.maxSize * 0.68)), minSize: 20, valign: 0 });
    lines.goal = g.lines;
    truncated = truncated || g.truncated;
  }
  const all = [...lines.quote, ...lines.author, ...lines.goal];
  let cached = null;
  return {
    missing: new Set(), truncated,
    get strokes() {
      if (!cached) cached = [
        ...revealStrokes(hand, lines.quote, 'quote', CANVAS_W),
        ...revealStrokes(hand, lines.author, 'author', CANVAS_W),
        ...revealStrokes(hand, lines.goal, 'goal', CANVAS_W),
      ];
      return cached;
    },
    paint: (ctx) => paintLines(ctx, hand, all),
  };
}

/**
 * Lay out a page entry ({quote, goal, author, hand}) for a page side.
 * Returns { strokes, paint(ctx), missing, truncated }.
 */
export function layoutPage({ entry, script, side, seed }) {
  const text = `${entry.quote} ${entry.goal || ''} ${entry.author || ''}`;
  if (DEVANAGARI.test(text) || entry.hand === 'kalam') return layoutTyped({ entry, handKey: 'kalam', side });
  if (entry.hand && entry.hand !== 'script' && TYPED_HANDS[entry.hand]) return layoutTyped({ entry, handKey: entry.hand, side });
  return layoutScript({ entry, hand: script, side, rand: mulberry32(seed >>> 0) });
}

// ---------- stroke geometry (Script) ----------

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
  const pts = [smooth[0], smooth[1]];
  for (let i = 2; i < smooth.length; i += 2) {
    const x0 = pts[pts.length - 2], y0 = pts[pts.length - 1];
    const x1 = smooth[i], y1 = smooth[i + 1];
    const d = Math.hypot(x1 - x0, y1 - y0);
    if (d < 0.3) continue;
    const n = Math.ceil(d / 2.5);
    for (let j = 1; j <= n; j++) pts.push(x0 + (x1 - x0) * j / n, y0 + (y1 - y0) * j / n);
  }
  if (pts.length === 2) pts.push(pts[0] + 0.6, pts[1] + 0.4);
  const n = pts.length / 2;
  const cum = new Float32Array(n);
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  return { type: 'pen', pts: Float32Array.from(pts), cum, len: cum[n - 1], width, kind };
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

const NIB_ANGLE = -0.62;
const tmpA = { x: 0, y: 0 }, tmpB = { x: 0, y: 0 };

export function drawStrokeRange(ctx, stroke, from, to) {
  if (to <= from) return null;
  const { pts, cum, len, width } = stroke;
  const n = cum.length;
  ctx.lineCap = 'round';
  ctx.strokeStyle = INK;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  let i = 0;
  { let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= from) lo = m; else hi = m; } i = lo; }
  for (; i < n - 1 && cum[i] < to; i++) {
    const a = Math.max(from, cum[i]), b = Math.min(to, cum[i + 1]);
    if (b <= a) continue;
    pointAt(stroke, a, tmpA); pointAt(stroke, b, tmpB);
    const dx = pts[i * 2 + 2] - pts[i * 2], dy = pts[i * 2 + 3] - pts[i * 2 + 1];
    let w = width * (0.58 + 0.62 * Math.abs(Math.sin(Math.atan2(dy, dx) - NIB_ANGLE)));
    const edge = Math.min(a, len - b);
    if (edge < 6) w *= 1 + 0.18 * (1 - edge / 6);
    ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(tmpA.x, tmpA.y); ctx.lineTo(tmpB.x, tmpB.y); ctx.stroke();
    const pad = w + 3;
    x0 = Math.min(x0, tmpA.x - pad, tmpB.x - pad); y0 = Math.min(y0, tmpA.y - pad, tmpB.y - pad);
    x1 = Math.max(x1, tmpA.x + pad, tmpB.x + pad); y1 = Math.max(y1, tmpA.y + pad, tmpB.y + pad);
  }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

export function drawAllStrokes(ctx, strokes) {
  for (const s of strokes) drawStrokeRange(ctx, s, 0, s.len);
}

// ---------- dispatch for the Writer ----------

export function strokePoint(s, d, out) { return s.type === 'reveal' ? revealPoint(s, d, out) : pointAt(s, d, out); }
export function drawStroke(ctx, s, from, to) { return s.type === 'reveal' ? drawReveal(ctx, s, from, to) : drawStrokeRange(ctx, s, from, to); }
