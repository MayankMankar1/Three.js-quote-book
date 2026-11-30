// Outline-font hands (Caveat, Cedarville Cursive, Oswald, Kalam). The browser shapes
// the text (so Hindi conjuncts and matras join correctly); the pen then sweeps along
// each word while the ink is revealed under the nib.

import { INK } from './config.js';

export const TYPED_HANDS = {
  caveat:     { family: 'QB Caveat',     url: 'assets/fonts/web/caveat.woff',     weight: 500, maxSize: 80, minSize: 30, lineHeight: 1.12, stroke: 0 },
  cedarville: { family: 'QB Cedarville', url: 'assets/fonts/web/cedarville.woff', weight: 400, maxSize: 72, minSize: 26, lineHeight: 1.34, stroke: 0.02 },
  oswald:     { family: 'QB Oswald',     url: 'assets/fonts/web/oswald.woff',     weight: 400, maxSize: 74, minSize: 24, lineHeight: 1.2, stroke: 0 },
  kalam:      { family: 'QB Kalam',      url: 'assets/fonts/web/kalam.woff',      weight: 400, maxSize: 60, minSize: 24, lineHeight: 1.5,  stroke: 0 },
};

export async function loadTypedFonts() {
  await Promise.all(Object.values(TYPED_HANDS).map(async (h) => {
    const face = new FontFace(h.family, `url(${h.url})`, { weight: String(h.weight) });
    document.fonts.add(await face.load());
  }));
}

const REVEAL_K = 4; // "pen distance" per horizontal pixel, so typed hands write at a believable pace

let measureCtx = null;
function mctx() {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  return measureCtx;
}
const fontCss = (h, size) => `${h.weight} ${size}px "${h.family}"`;

function wrap(ctx, text, maxW) {
  const lines = [];
  for (const para of text.split('\n')) {
    const words = para.split(' ').filter(Boolean);
    let line = '';
    for (let word of words) {
      // break words that are wider than the line on their own
      while (ctx.measureText(word).width > maxW) {
        let cut = word.length - 1;
        while (cut > 1 && ctx.measureText(word.slice(0, cut)).width > maxW) cut--;
        if (line) { lines.push(line); line = ''; }
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const test = line ? line + ' ' + word : word;
      if (line && ctx.measureText(test).width > maxW) { lines.push(line); line = word; }
      else line = test;
    }
    lines.push(line);
  }
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines;
}

/**
 * Fit `text` into a box and return line placements.
 * opts: { hand, box: {left, right, top, bottom}, maxSize, minSize, align, valign }
 */
export function fitText(text, { hand, box, maxSize, minSize, align = 'left', valign = 0.4 }) {
  const ctx = mctx();
  const maxW = box.right - box.left, maxH = box.bottom - box.top;
  let size = maxSize ?? hand.maxSize, lines;
  const min = minSize ?? hand.minSize;
  for (; size >= min; size -= 2) {
    ctx.font = fontCss(hand, size);
    lines = wrap(ctx, text, maxW);
    if (lines.length * size * hand.lineHeight <= maxH) break;
  }
  let truncated = false;
  if (size < min) {
    size = min;
    ctx.font = fontCss(hand, size);
    lines = wrap(ctx, text, maxW);
    const fit = Math.max(1, Math.floor(maxH / (size * hand.lineHeight)));
    if (lines.length > fit) { lines = lines.slice(0, fit); lines[fit - 1] = lines[fit - 1].replace(/\s*\S*$/, '') + '…'; truncated = true; }
  }
  const lh = size * hand.lineHeight;
  const blockH = lines.length * lh;
  let y = box.top + Math.max(0, (maxH - blockH) * valign) + size * 0.82;
  const out = [];
  for (const text of lines) {
    const w = ctx.measureText(text).width;
    const x = align === 'right' ? box.right - w : align === 'center' ? box.left + (maxW - w) / 2 : box.left;
    out.push({ text, x, y, size, width: w });
    y += lh;
  }
  return { lines: out, size, height: blockH, bottom: box.top + Math.max(0, (maxH - blockH) * valign) + blockH, truncated };
}

/** Paint laid-out lines in ink. */
export function paintLines(ctx, hand, lines) {
  ctx.save();
  ctx.fillStyle = INK;
  ctx.strokeStyle = INK;
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  for (const l of lines) {
    ctx.font = fontCss(hand, l.size);
    ctx.fillText(l.text, l.x, l.y);
    if (hand.stroke) { ctx.lineWidth = l.size * hand.stroke; ctx.strokeText(l.text, l.x, l.y); }
  }
  ctx.restore();
}

/**
 * Turn laid-out lines into reveal strokes, one per word, which the Writer animates.
 * Each line gets its own small ink layer so revealing one line never uncovers
 * tall letters of the line below.
 */
export function revealStrokes(hand, lines, kind, canvasW) {
  const ctx = mctx();
  const strokes = [];
  for (const l of lines) {
    const top = Math.floor(l.y - l.size * 1.1), bottom = Math.ceil(l.y + l.size * 0.6);
    const layer = document.createElement('canvas');
    layer.width = canvasW; layer.height = bottom - top;
    const lg = layer.getContext('2d');
    lg.translate(0, -top);
    paintLines(lg, hand, [l]);
    ctx.font = fontCss(hand, l.size);
    const re = /\S+/g;
    let m;
    while ((m = re.exec(l.text))) {
      const before = ctx.measureText(l.text.slice(0, m.index)).width;
      const w = ctx.measureText(m[0]).width;
      const x0 = l.x + before - 3, x1 = l.x + before + w + 4;
      strokes.push({
        type: 'reveal', kind, layer, top, bottom,
        x0, x1, mid: l.y - l.size * 0.3, size: l.size,
        len: (x1 - x0) * REVEAL_K, width: 0,
      });
    }
  }
  return strokes;
}

export function revealPoint(s, d, out) {
  const t = Math.max(0, Math.min(1, d / s.len));
  const x = s.x0 + (s.x1 - s.x0) * t;
  // the nib bobs up and down about once per letter, like real handwriting
  const wave = Math.sin(((x - s.x0) / (s.size * 0.42)) * Math.PI * 2);
  out.x = x;
  out.y = s.mid + wave * s.size * 0.17;
  return out;
}

export function drawReveal(ctx, s, from, to) {
  if (to <= from) return null;
  const xa = Math.floor(s.x0 + (s.x1 - s.x0) * (from / s.len));
  const xb = Math.ceil(s.x0 + (s.x1 - s.x0) * Math.min(1, to / s.len));
  const h = s.bottom - s.top;
  const x = Math.max(0, xa), w = Math.max(1, Math.min(s.layer.width, xb) - x);
  ctx.drawImage(s.layer, x, 0, w, h, x, s.top, w, h);
  return [x, s.top, x + w, s.bottom];
}
