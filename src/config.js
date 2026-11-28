// Shared dimensions for the book. World units: 1 unit ≈ one page width.

export const PAGE_W = 1.0;
export const PAGE_H = 1.42;
export const COVER_T = 0.026;   // hardcover board thickness
export const STACK_H = 0.07;    // height of the page stack on each side
export const GUTTER = 0.004;    // half-gap at the spine

// Page canvas resolution (keeps the PAGE_W : PAGE_H ratio).
export const CANVAS_W = 1024;
export const CANVAS_H = Math.round(1024 * PAGE_H / PAGE_W);

// Text block on a page, in canvas pixels. "inner" is the spine side.
export const MARGIN = { inner: 132, outer: 104, top: 214, bottom: 236 };

export const INK = '#18213f';

// Height of the top page surface at distance s (0 = spine, 1 = outer edge).
// Pages dive into the gutter, rise quickly, then droop slightly to the edge.
export function surfaceY(s) {
  const rise = 1 - Math.exp(-s * 9);
  const droop = 1 - 0.22 * s * s;
  return COVER_T + 0.006 + STACK_H * rise * droop;
}

// Canvas-space (px, py) on a page side → world position on the page surface.
export function pageToWorld(side, px, py, out) {
  const u = px / CANVAS_W;
  const s = side === 'R' ? u : 1 - u;
  const x = (side === 'R' ? 1 : -1) * (GUTTER + s * PAGE_W);
  const z = -PAGE_H / 2 + (py / CANVAS_H) * PAGE_H;
  out.set(x, surfaceY(s), z);
  return out;
}

export const SERIF = '"Palatino Linotype", Palatino, "Book Antiqua", "Iowan Old Style", Georgia, "Times New Roman", serif';
