// The open hardcover book: boards, spine, page stacks, the two visible pages and
// a bendable page that turns over the spine.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { PAGE_W, PAGE_H, COVER_T, GUTTER, STACK_MIN, STACK_TOTAL, stack, surfaceY } from './config.js';

const SEGS = 72;
const sAt = (i) => Math.pow(i / SEGS, 1.45); // denser near the spine where the curve is tight

function leatherTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#5b1e18'; g.fillRect(0, 0, 512, 512);
  const img = g.getImageData(0, 0, 512, 512), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 22;
    d[i] += n; d[i + 1] += n * 0.5; d[i + 2] += n * 0.4;
  }
  g.putImageData(img, 0, 0);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(${Math.random() > 0.5 ? '255,220,200' : '20,5,3'},0.05)`;
    g.beginPath(); g.arc(Math.random() * 512, Math.random() * 512, 0.6 + Math.random() * 2.2, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 3);
  return t;
}

function pageEdgeTexture() {
  const c = document.createElement('canvas'); c.width = 8; c.height = 512;
  const g = c.getContext('2d');
  for (let y = 0; y < 512; y++) {
    const l = 214 + Math.random() * 30 - (Math.random() < 0.12 ? 34 : 0);
    g.fillStyle = `rgb(${l},${l - 12},${l - 34})`;
    g.fillRect(0, y, 8, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function pageSurfaceGeometry(side) {
  const sign = side === 'R' ? 1 : -1;
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= SEGS; i++) {
    const s = sAt(i);
    const x = sign * (GUTTER + s * PAGE_W), y = surfaceY(s, side);
    const u = side === 'R' ? s : 1 - s;
    pos.push(x, y, -PAGE_H / 2, x, y, PAGE_H / 2);
    uv.push(u, 1, u, 0);
  }
  for (let i = 0; i < SEGS; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    if (side === 'R') idx.push(a, b, c, c, b, d); else idx.push(a, c, b, c, d, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// The solid block of pages under each visible page (end caps + fore-edge).
function stackGeometry(side) {
  const sign = side === 'R' ? 1 : -1;
  const pos = [], uv = [], idx = [];
  const base = COVER_T;
  const hFrac = (y) => (y - base) * 14;
  for (const zc of [-PAGE_H / 2, PAGE_H / 2]) {
    const start = pos.length / 3;
    for (let i = 0; i <= SEGS; i++) {
      const s = sAt(i);
      const x = sign * (GUTTER + s * PAGE_W), top = surfaceY(s, side) - 0.0008;
      pos.push(x, base, zc, x, top, zc);
      uv.push(s * 4, 0, s * 4, hFrac(top));
    }
    for (let i = 0; i < SEGS; i++) {
      const a = start + i * 2;
      idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  }
  // fore-edge
  const xe = sign * (GUTTER + PAGE_W), te = surfaceY(1, side) - 0.0008;
  const s0 = pos.length / 3;
  pos.push(xe, base, -PAGE_H / 2, xe, te, -PAGE_H / 2, xe, base, PAGE_H / 2, xe, te, PAGE_H / 2);
  uv.push(0, 0, 0, hFrac(te), 6, 0, 6, hFrac(te));
  idx.push(s0, s0 + 1, s0 + 2, s0 + 2, s0 + 1, s0 + 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Page that can turn: positions are rebuilt every frame from the turn angle.
class TurningPage {
  constructor(frontMat, backMat) {
    const n = SEGS + 1;
    this.positions = new Float32Array(n * 2 * 3);
    const pos = new THREE.BufferAttribute(this.positions, 3);
    pos.setUsage(THREE.DynamicDrawUsage);
    const idx = [];
    for (let i = 0; i < SEGS; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    const mk = (mirror) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', pos);
      const uv = [];
      for (let i = 0; i <= SEGS; i++) { const s = sAt(i); const u = mirror ? 1 - s : s; uv.push(u, 1, u, 0); }
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      return g;
    };
    this.frontGeo = mk(false);
    this.backGeo = mk(true);
    this.front = new THREE.Mesh(this.frontGeo, frontMat);
    this.back = new THREE.Mesh(this.backGeo, backMat);
    for (const m of [this.front, this.back]) { m.castShadow = true; m.receiveShadow = true; m.visible = false; }
    this.pivotY = COVER_T + 0.008;
  }

  setVisible(v) { this.front.visible = this.back.visible = v; }

  // theta: 0 = lying on the right, PI = lying on the left.
  update(theta) {
    const p = this.positions;
    const curl = 0.75 * Math.sin(theta);
    const flat = Math.pow(1 - Math.sin(theta), 1.6); // how much of the resting curve to keep
    const t = theta / Math.PI;
    let cx = 0, cy = this.pivotY, prevS = 0;
    for (let i = 0; i <= SEGS; i++) {
      const s = sAt(i);
      const ds = (s - prevS) * PAGE_W;
      const phi = theta + curl * s * s;
      if (i > 0) { cx += Math.cos(phi) * ds; cy += Math.sin(phi) * ds; } else { cx = GUTTER * Math.cos(theta); }
      prevS = s;
      // blend toward the resting page shape near the two ends of the turn
      const rx = GUTTER + s * PAGE_W;
      const lift = 0.0025;
      const restR = { x: rx, y: surfaceY(s, 'R') + lift }, restL = { x: -rx, y: surfaceY(s, 'L') + lift };
      const flatR = { x: GUTTER + s * PAGE_W, y: this.pivotY }, flatL = { x: -(GUTTER + s * PAGE_W), y: this.pivotY };
      const dx = ((restR.x - flatR.x) * (1 - t) + (restL.x - flatL.x) * t) * flat;
      const dy = ((restR.y - flatR.y) * (1 - t) + (restL.y - flatL.y) * t) * flat;
      const x = cx + dx, y = cy + dy;
      const o = i * 6;
      p[o] = x; p[o + 1] = y; p[o + 2] = -PAGE_H / 2;
      p[o + 3] = x; p[o + 4] = y; p[o + 5] = PAGE_H / 2;
    }
    this.frontGeo.attributes.position.needsUpdate = true;
    this.frontGeo.computeVertexNormals();
    this.backGeo.attributes.normal = this.frontGeo.attributes.normal;
    this.frontGeo.computeBoundingSphere();
    this.backGeo.boundingSphere = this.frontGeo.boundingSphere;
  }
}

export class Book {
  constructor() {
    this.group = new THREE.Group();
    const leather = leatherTexture();
    const coverMat = new THREE.MeshStandardMaterial({ map: leather, color: 0xffffff, roughness: 0.62, metalness: 0.0 });
    const coverW = PAGE_W + 0.046, coverD = PAGE_H + 0.07;
    for (const sign of [-1, 1]) {
      const board = new THREE.Mesh(new RoundedBoxGeometry(coverW, COVER_T, coverD, 3, 0.009), coverMat);
      board.position.set(sign * (0.006 + coverW / 2), COVER_T / 2, 0);
      board.castShadow = board.receiveShadow = true;
      this.group.add(board);
      // gilt rule on the board's turn-in
      const rule = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.0008, coverD - 0.03), new THREE.MeshStandardMaterial({ color: 0xc9a050, metalness: 1, roughness: 0.35 }));
      rule.position.set(sign * (0.006 + coverW - 0.014), COVER_T + 0.0004, 0);
      this.group.add(rule);
    }
    // spine, bowed under the gutter
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, coverD, 24, 1, true, Math.PI / 2, Math.PI), coverMat);
    spine.rotation.x = Math.PI / 2;
    spine.position.set(0, COVER_T * 0.55, 0);
    spine.scale.set(1, 1, 0.6);
    this.group.add(spine);
    // headbands
    const bandMat = new THREE.MeshStandardMaterial({ color: 0x8a1f1a, roughness: 0.5 });
    for (const z of [-1, 1]) {
      const hb = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.03, 12), bandMat);
      hb.rotation.z = Math.PI / 2;
      hb.position.set(0, COVER_T + 0.008, z * (PAGE_H / 2 + 0.0015));
      this.group.add(hb);
    }

    // page stacks
    const edgeMat = new THREE.MeshStandardMaterial({ map: pageEdgeTexture(), color: 0xf4ead6, roughness: 0.95, side: THREE.DoubleSide });
    this.stacks = {};
    for (const side of ['L', 'R']) {
      const st = new THREE.Mesh(stackGeometry(side), edgeMat);
      st.castShadow = st.receiveShadow = true;
      this.stacks[side] = st;
      this.group.add(st);
    }

    // visible pages
    const pageMat = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
    this.leftMat = pageMat(); this.rightMat = pageMat();
    this.left = new THREE.Mesh(pageSurfaceGeometry('L'), this.leftMat);
    this.right = new THREE.Mesh(pageSurfaceGeometry('R'), this.rightMat);
    this.left.name = 'page-left'; this.right.name = 'page-right';
    for (const m of [this.left, this.right]) { m.receiveShadow = true; this.group.add(m); }

    // turning page (front = right side of the sheet, back = left side)
    this.turnFrontMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, side: THREE.FrontSide });
    this.turnBackMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, side: THREE.BackSide });
    this.turning = new TurningPage(this.turnFrontMat, this.turnBackMat);
    this.group.add(this.turning.front, this.turning.back);

    this.ribbon = this.makeRibbon();
    this.group.add(this.ribbon);
  }

  // Thicken / thin the two page stacks (how far into the book we are).
  setStackHeights(hL, hR) {
    if (Math.abs(stack.L - hL) < 1e-5 && Math.abs(stack.R - hR) < 1e-5) return;
    stack.L = hL; stack.R = hR;
    const swap = (mesh, geo) => { mesh.geometry.dispose(); mesh.geometry = geo; };
    swap(this.left, pageSurfaceGeometry('L'));
    swap(this.right, pageSurfaceGeometry('R'));
    swap(this.stacks.L, stackGeometry('L'));
    swap(this.stacks.R, stackGeometry('R'));
    swap(this.ribbon, this.makeRibbon(true));
  }

  setSpread(leftTex, rightTex) {
    this.leftMat.map = leftTex; this.leftMat.needsUpdate = true;
    this.rightMat.map = rightTex; this.rightMat.needsUpdate = true;
  }

  // Satin ribbon lying in the gutter and hanging off the bottom edge.
  makeRibbon(geometryOnly = false) {
    const pts = [];
    const x = 0.05;
    const on = (px, pz) => new THREE.Vector3(px, surfaceY(px - GUTTER) + 0.0015, pz);
    pts.push(on(x - 0.02, -PAGE_H / 2 + 0.02));
    pts.push(on(x - 0.008, 0));
    pts.push(on(x, PAGE_H / 2 - 0.01));
    pts.push(new THREE.Vector3(x + 0.008, surfaceY(x) - 0.004, PAGE_H / 2 + 0.012));
    pts.push(new THREE.Vector3(x + 0.025, COVER_T + 0.004, PAGE_H / 2 + 0.04));
    pts.push(new THREE.Vector3(x + 0.07, 0.002, PAGE_H / 2 + 0.16));
    pts.push(new THREE.Vector3(x + 0.12, 0.002, PAGE_H / 2 + 0.26));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const N = 80, w = 0.026;
    const pos = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, p = curve.getPoint(t), tan = curve.getTangent(t);
      const side = new THREE.Vector3(-tan.z, 0, tan.x).normalize().multiplyScalar(w / 2);
      // V-cut at the end
      const cut = i === N ? 0.018 : 0;
      pos.push(p.x - side.x, p.y + 0.0004, p.z - side.z, p.x + side.x - tan.x * cut, p.y + 0.0004, p.z + side.z - tan.z * cut);
    }
    for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    if (geometryOnly) return g;
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x7d1414, roughness: 0.38, metalness: 0.05, side: THREE.DoubleSide }));
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
}
