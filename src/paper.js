// Page canvases: procedural paper, printed furniture (page numbers, title page) and
// the ink layer the pen writes into. Each page becomes a THREE.CanvasTexture.

import * as THREE from 'three';
import { CANVAS_W as W, CANVAS_H as H, MARGIN, SERIF } from './config.js';
import { layoutQuote, drawAllStrokes, hashString } from './handwriting.js';

const PRINT = '#5e503e';
const bases = {};

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Cream paper with grain, fibres, aged edges and the gutter shadow on the spine side.
function paperBase(side) {
  if (bases[side]) return bases[side];
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const r = rng(side === 'R' ? 11 : 23);

  g.fillStyle = '#f2e8d2';
  g.fillRect(0, 0, W, H);

  // soft tonal blotches
  for (let i = 0; i < 14; i++) {
    const x = r() * W, y = r() * H, rad = 120 + r() * 380;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    const warm = r() > 0.5;
    grd.addColorStop(0, warm ? 'rgba(214,190,150,0.10)' : 'rgba(255,252,240,0.16)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
  }

  // fibres
  g.lineCap = 'round';
  for (let i = 0; i < 1400; i++) {
    const x = r() * W, y = r() * H, len = 4 + r() * 18, a = r() * Math.PI * 2;
    g.strokeStyle = r() > 0.5 ? 'rgba(120,96,60,0.045)' : 'rgba(255,255,255,0.10)';
    g.lineWidth = 0.6 + r() * 0.9;
    g.beginPath(); g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.cos(a + 0.6) * len * 0.5, y + Math.sin(a + 0.6) * len * 0.5, x + Math.cos(a) * len, y + Math.sin(a) * len);
    g.stroke();
  }

  // per-pixel grain
  const img = g.getImageData(0, 0, W, H), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * 9;
    d[i] += n; d[i + 1] += n; d[i + 2] += n * 0.9;
  }
  g.putImageData(img, 0, 0);

  // aged outer edges
  const edge = (x0, y0, x1, y1, alpha) => {
    const grd = g.createLinearGradient(x0, y0, x1, y1);
    grd.addColorStop(0, `rgba(150,112,62,${alpha})`);
    grd.addColorStop(1, 'rgba(150,112,62,0)');
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
  };
  edge(0, 0, 0, 46, 0.16);
  edge(0, H, 0, H - 46, 0.16);
  if (side === 'R') edge(W, 0, W - 50, 0, 0.18); else edge(0, 0, 50, 0, 0.18);

  // gutter shadow
  const gx = side === 'R' ? 0 : W;
  const dir = side === 'R' ? 1 : -1;
  const gut = g.createLinearGradient(gx, 0, gx + dir * 150, 0);
  gut.addColorStop(0, 'rgba(70,48,24,0.42)');
  gut.addColorStop(0.25, 'rgba(90,64,34,0.16)');
  gut.addColorStop(1, 'rgba(90,64,34,0)');
  g.fillStyle = gut; g.fillRect(0, 0, W, H);

  bases[side] = c;
  return c;
}

function spaced(g, text, x, y, spacing, align = 'left') {
  const chars = [...text];
  const widths = chars.map((ch) => g.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  const prev = g.textAlign; g.textAlign = 'left';
  chars.forEach((ch, i) => { g.fillText(ch, cx, y); cx += widths[i] + spacing; });
  g.textAlign = prev;
}

function ornament(g, cx, cy, w) {
  g.strokeStyle = 'rgba(111,96,76,0.7)';
  g.lineWidth = 1.4;
  g.beginPath(); g.moveTo(cx - w, cy); g.lineTo(cx - 18, cy); g.moveTo(cx + 18, cy); g.lineTo(cx + w, cy); g.stroke();
  g.fillStyle = 'rgba(111,96,76,0.85)';
  g.beginPath(); g.moveTo(cx, cy - 9); g.lineTo(cx + 9, cy); g.lineTo(cx, cy + 9); g.lineTo(cx - 9, cy); g.closePath(); g.fill();
  g.beginPath(); g.arc(cx - 26, cy, 2.6, 0, Math.PI * 2); g.arc(cx + 26, cy, 2.6, 0, Math.PI * 2); g.fill();
}

function formatDate(iso) {
  try { return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); }
  catch { return ''; }
}

// Printed parts of a page (everything that is not handwritten).
function drawPrinted(g, page) {
  const { index, side, quote, hint } = page;
  const left = side === 'R' ? MARGIN.inner : MARGIN.outer;
  const right = W - (side === 'R' ? MARGIN.outer : MARGIN.inner);
  const mid = (left + right) / 2;
  g.textBaseline = 'alphabetic';

  if (index === 0) {
    g.fillStyle = PRINT;
    g.font = `500 22px ${SERIF}`;
    spaced(g, 'A COMMONPLACE BOOK', mid, 330, 6, 'center');
    g.fillStyle = '#2c2219';
    g.textAlign = 'center';
    g.font = `italic 150px ${SERIF}`;
    g.fillText('Quotes', mid, 520);
    g.font = `italic 46px ${SERIF}`;
    g.fillStyle = '#4a3c2c';
    g.fillText('worth keeping', mid, 590);
    ornament(g, mid, 668, 150);
    g.fillStyle = PRINT;
    g.font = `italic 30px ${SERIF}`;
    g.fillText('Lines I liked on X,', mid, 770);
    g.fillText('written down by hand.', mid, 812);
    g.font = `500 20px ${SERIF}`;
    spaced(g, `VOLUME I · ${new Date().getFullYear()}`, mid, H - 196, 5, 'center');
    g.textAlign = 'left';
    return;
  }

  // running header: entry number + date
  g.fillStyle = PRINT;
  g.font = `500 21px ${SERIF}`;
  spaced(g, `Nº ${String(index).padStart(2, '0')}`, left, 150, 3, 'left');
  if (quote?.date) {
    g.font = `italic 22px ${SERIF}`;
    g.textAlign = 'right';
    g.fillText(formatDate(quote.date), right, 150);
    g.textAlign = 'left';
  }
  g.strokeStyle = 'rgba(111,96,76,0.28)';
  g.lineWidth = 1.2;
  g.beginPath(); g.moveTo(left, 170); g.lineTo(right, 170); g.stroke();

  // folio
  g.fillStyle = PRINT;
  g.font = `italic 26px ${SERIF}`;
  g.textAlign = 'center';
  g.fillText(String(index), mid, H - 104);

  if (hint) {
    g.fillStyle = 'rgba(111,96,76,0.55)';
    g.font = `italic 34px ${SERIF}`;
    g.fillText('This page is waiting.', mid, H * 0.44);
    g.font = `italic 24px ${SERIF}`;
    g.fillText('Type or speak a quote below —', mid, H * 0.44 + 48);
    g.fillText('the pen will write it here.', mid, H * 0.44 + 82);
  }
  g.textAlign = 'left';
}

export class PageStore {
  constructor(renderer, hands) {
    this.hands = hands;
    this.cache = new Map(); // index -> page
    this.maxCached = 10;
    this.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.scratch = document.createElement('canvas');
    this.scratch.width = W; this.scratch.height = H;
    this.quotes = [];
  }

  setQuotes(quotes) { this.quotes = quotes; }

  sideOf(index) { return index % 2 === 0 ? 'L' : 'R'; }

  pageInfo(index) {
    const quote = index >= 1 ? this.quotes[index - 1] : null;
    return { index, side: this.sideOf(index), quote, hint: index >= 1 && !quote && index === this.quotes.length + 1 };
  }

  // Strokes for a stored quote on its page (deterministic per quote).
  layoutFor(index, quote) {
    const hand = this.hands[quote.hand] || this.hands.script;
    return layoutQuote({ text: quote.text, author: quote.author, hand, side: this.sideOf(index), seed: hashString(quote.id + quote.text) });
  }

  get(index) {
    let page = this.cache.get(index);
    if (page) { this.cache.delete(index); this.cache.set(index, page); return page; }
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.anisotropy;
    page = { index, canvas, ctx: canvas.getContext('2d'), texture, ink: null, writing: false };
    this.render(page);
    this.cache.set(index, page);
    this.evict();
    return page;
  }

  evict() {
    for (const [idx, p] of this.cache) {
      if (this.cache.size <= this.maxCached) break;
      if (p.writing || p.pinned) continue;
      p.texture.dispose();
      this.cache.delete(idx);
    }
  }

  // Full redraw: paper + print + all stored ink.
  render(page, { blank = false } = {}) {
    const info = this.pageInfo(page.index);
    Object.assign(page, info);
    if (blank) page.hint = false;
    const g = page.ctx;
    g.globalAlpha = 1; g.filter = 'none';
    g.drawImage(paperBase(page.side), 0, 0);
    drawPrinted(g, page);
    if (info.quote && !blank) {
      const sg = this.scratch.getContext('2d');
      sg.clearRect(0, 0, W, H);
      drawAllStrokes(sg, this.layoutFor(page.index, info.quote).strokes);
      this.compositeInk(page, this.scratch, null);
    }
    page.texture.needsUpdate = true;
  }

  refresh(index) { const p = this.cache.get(index); if (p && !p.writing) this.render(p); }
  refreshAll() { for (const p of this.cache.values()) if (!p.writing) this.render(p); }

  // Begin a live-writing session on a page: clean page + empty ink layer.
  beginWriting(index, quote) {
    const page = this.get(index);
    page.writing = true;
    if (!page.ink) { page.ink = document.createElement('canvas'); page.ink.width = W; page.ink.height = H; }
    page.ink.getContext('2d').clearRect(0, 0, W, H);
    this.render(page, { blank: true }); // paper + header (quote is already stored), no ink
    page.layout = this.layoutFor(index, quote);
    return page;
  }

  endWriting(page) {
    page.writing = false;
    page.ink = null;
    this.render(page);
  }

  // Re-composite a region (or the whole page) of paper + print + ink.
  compositeInk(page, ink, rect) {
    const g = page.ctx;
    let x = 0, y = 0, w = W, h = H;
    if (rect) {
      x = Math.max(0, Math.floor(rect[0]) - 4); y = Math.max(0, Math.floor(rect[1]) - 4);
      w = Math.min(W, Math.ceil(rect[2]) + 4) - x; h = Math.min(H, Math.ceil(rect[3]) + 4) - y;
      if (w <= 0 || h <= 0) return;
      g.save();
      g.beginPath(); g.rect(x, y, w, h); g.clip();
      g.drawImage(paperBase(page.side), x, y, w, h, x, y, w, h);
      drawPrinted(g, page);
    }
    // soft bleed into the paper, then the crisp line
    g.globalAlpha = 0.22;
    g.filter = 'blur(1.6px)';
    g.drawImage(ink, x, y, w, h, x, y, w, h);
    g.filter = 'none';
    g.globalAlpha = 0.9;
    g.drawImage(ink, x, y, w, h, x, y, w, h);
    g.globalAlpha = 1;
    if (rect) g.restore();
    page.texture.needsUpdate = true;
  }
}
