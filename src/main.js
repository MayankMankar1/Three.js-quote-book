import * as THREE from 'three';
import { createStage } from './scene.js';
import { Book } from './book.js';
import { buildPen, buildCap, penQuaternion } from './pen.js';
import { PageStore } from './paper.js';
import { loadScriptHand, DEVANAGARI, stripUnsupported } from './handwriting.js';
import { loadTypedFonts } from './typed.js';
import { Writer } from './writer.js';
import { Sound } from './audio.js';
import { Voice, voiceSupported, tidySpeech, splitSpoken } from './voice.js';
import * as api from './backend.js';
import { setupAdmin } from './admin.js';
import { pageToWorld, CAPACITY, stack, stackHeightsFor } from './config.js';

const $ = (s) => document.querySelector(s);
const ui = {
  loader: $('#loader'), loaderSub: $('#loader .loader-sub'),
  prev: $('#prevBtn'), next: $('#nextBtn'), label: $('#pageLabel'), count: $('#countLabel'),
  gotoForm: $('#gotoForm'), gotoInput: $('#gotoInput'),
  view: $('#viewBtn'), sound: $('#soundBtn'), snap: $('#snapBtn'), menuBtn: $('#menuBtn'), menu: $('#menu'),
  dock: $('#dock'), composer: $('#composer'), quote: $('#quoteInput'), goal: $('#goalInput'), author: $('#authorInput'),
  mic: $('#micBtn'), lang: $('#langBtn'), write: $('#writeBtn'), counter: $('#counter'),
  hands: [...document.querySelectorAll('[data-hand]')], hindiChip: $('#hindiChip'),
  status: $('#statusText'), speeds: [...document.querySelectorAll('[data-speed]')], skip: $('#skipBtn'), progress: $('#progressBar'),
  doneTitle: $('#doneTitle'), doneSub: $('#doneSub'), myPageBtn: $('#myPageBtn'), shareBtn: $('#shareBtn'), copyBtn: $('#copyBtn'),
  editBtn: $('#editBtn'), cancelEdit: $('#cancelEditBtn'), writeLabel: $('#writeLabel'), fine: $('#fineText'),
  fullBtn: $('#fullBtn'), toast: $('#toast'), toastText: $('#toastText'), toastAction: $('#toastAction'),
  about: $('#about'),
};

// ---------- scene ----------

const stage = createStage($('#stage'));
const { renderer, scene, camera, controls } = stage;
const book3d = new Book();
scene.add(book3d.group);

const UP = new THREE.Vector3(0, 1, 0);
const pen = buildPen();
scene.add(pen);
const REST = { pos: new THREE.Vector3(1.2, 0.021, 0.3), quat: penQuaternion(new THREE.Vector3(0.3, 0, 1), UP) };
pen.position.copy(REST.pos);
pen.quaternion.copy(REST.quat);
const cap = buildCap();
cap.position.set(1.4, 0.024, -0.12);
cap.quaternion.copy(penQuaternion(new THREE.Vector3(-0.35, 0, -1), UP));
scene.add(cap);

const sound = new Sound();
const writer = new Writer();
let pages;           // PageStore
let book;            // pages.book: { pages: Map, lastPage, myPage }
let spread = 0;
let busy = false;    // the pen is (about to be) writing
let session = null;  // { page, side, index, own }
const remoteQueue = [];

// ---------- helpers ----------

let toastTimer;
function toast(msg, { ms = 3600, action = null } = {}) {
  ui.toastText.textContent = msg;
  ui.toastAction.hidden = !action;
  ui.toastAction.onclick = action ? () => { ui.toast.classList.remove('show'); action.fn(); } : null;
  if (action) ui.toastAction.textContent = action.label;
  const r = ui.dock.getBoundingClientRect();
  ui.toast.style.bottom = `${Math.round(window.innerHeight - r.top + 12)}px`;
  ui.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('show'), action ? Math.max(ms, 7000) : ms);
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const maxSpread = () => Math.floor(Math.min(book.lastPage + 1, CAPACITY + 1) / 2);
const pagesLeft = () => Math.max(0, CAPACITY - book.lastPage);
const pageUrl = (n) => `${location.origin}${location.pathname}#p${n}`;

// ---------- spreads, page turning, stack thickness ----------

const stackTarget = { L: stack.L, R: stack.R };
function showSpread(k) {
  const l = pages.get(2 * k), r = pages.get(2 * k + 1);
  for (const p of pages.cache.values()) p.pinned = false;
  l.pinned = r.pinned = true;
  book3d.setSpread(l.texture, r.texture);
  Object.assign(stackTarget, stackHeightsFor(k));
  updateNav();
}

function updateStacks(dt) {
  const a = 1 - Math.exp(-dt * 6);
  const L = stack.L + (stackTarget.L - stack.L) * a, R = stack.R + (stackTarget.R - stack.R) * a;
  if (Math.abs(L - stack.L) > 1e-5 || Math.abs(R - stack.R) > 1e-5) book3d.setStackHeights(L, R);
}

const turn = { active: false, dir: 1, to: 0, t: 0, dur: 0.9, target: 0, waiters: [] };

function flipTo(target) {
  target = Math.max(0, Math.min(maxSpread(), target));
  turn.target = target;
  if (!turn.active && target === spread) return Promise.resolve();
  return new Promise((res) => turn.waiters.push(res));
}

// One animated turn from the current spread to `to` (may skip many spreads).
function startTurn(dir, to) {
  const k = spread;
  const fm = book3d.turnFrontMat, bm = book3d.turnBackMat;
  if (dir > 0) {
    fm.map = pages.get(2 * k + 1).texture;
    bm.map = pages.get(2 * to).texture;
    book3d.rightMat.map = pages.get(2 * to + 1).texture;
  } else {
    fm.map = pages.get(2 * to + 1).texture;
    bm.map = pages.get(2 * k).texture;
    book3d.leftMat.map = pages.get(2 * to).texture;
  }
  fm.needsUpdate = bm.needsUpdate = book3d.rightMat.needsUpdate = book3d.leftMat.needsUpdate = true;
  Object.assign(turn, { active: true, dir, to, t: 0, dur: Math.abs(to - k) > 1 ? 0.8 : 0.95 });
  book3d.turning.update(dir > 0 ? 0 : Math.PI);
  book3d.turning.setVisible(true);
  sound.flip();
}

function updateTurn(dt) {
  if (!turn.active) {
    if (turn.target !== spread) {
      const dist = turn.target - spread;
      startTurn(Math.sign(dist), Math.abs(dist) > 2 ? turn.target : spread + Math.sign(dist));
    } else if (turn.waiters.length) turn.waiters.splice(0).forEach((r) => r());
    return;
  }
  turn.t += dt / turn.dur;
  const e = ease(Math.min(1, turn.t));
  book3d.turning.update(turn.dir > 0 ? e * Math.PI : (1 - e) * Math.PI);
  if (turn.t >= 1) {
    turn.active = false;
    book3d.turning.setVisible(false);
    spread = turn.to;
    showSpread(spread);
  }
}

function updateNav() {
  const k = spread;
  ui.label.textContent = k === 0 ? 'Title · page 1' : (2 * k + 1 > CAPACITY ? `Page ${CAPACITY} · the end` : `Pages ${2 * k}–${2 * k + 1}`);
  ui.count.textContent = `${book.lastPage} of ${CAPACITY} written`;
  ui.prev.disabled = busy || k <= 0;
  ui.next.disabled = busy || k >= maxSpread();
}

async function goToPage(n, { focus = true } = {}) {
  if (!Number.isFinite(n)) return;
  n = Math.max(0, Math.min(Math.min(book.lastPage + 1, CAPACITY), Math.round(n)));
  await flipTo(Math.floor(n / 2));
  if (focus && n > 0) goView(n % 2 === 0 ? 'L' : 'R');
}

// ---------- camera ----------

const VIEWS = {
  overview: { target: new THREE.Vector3(0, 0.02, 0.26), dir: new THREE.Vector3(0, 2.86, 2.3).normalize(), halfW: 1.08, halfH: 0.9 },
  L: { target: new THREE.Vector3(-0.52, 0.05, 0.16), dir: new THREE.Vector3(-0.06, 1.6, 0.9).normalize(), halfW: 0.66, halfH: 0.82 },
  R: { target: new THREE.Vector3(0.52, 0.05, 0.16), dir: new THREE.Vector3(0.06, 1.6, 0.9).normalize(), halfW: 0.66, halfH: 0.82 },
};
let currentView = 'overview';
let camTween = null;
let userMoved = false;

function viewPose(name) {
  const v = VIEWS[name];
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const d = Math.max(v.halfW / Math.tan(hfov / 2), v.halfH / Math.tan(vfov / 2));
  return { target: v.target.clone(), pos: v.target.clone().addScaledVector(v.dir, d) };
}

function goView(name, dur = 1.2) {
  currentView = name;
  userMoved = false;
  const to = viewPose(name);
  controls.maxDistance = Math.max(6.5, to.pos.distanceTo(to.target) * 1.3);
  camTween = { from: { pos: camera.position.clone(), target: controls.target.clone() }, to, t: 0, dur };
}
controls.addEventListener('start', () => { camTween = null; userMoved = true; });

function updateCamera(dt) {
  if (!camTween) return;
  camTween.t += dt / camTween.dur;
  const e = ease(Math.min(1, camTween.t));
  camera.position.lerpVectors(camTween.from.pos, camTween.to.pos, e);
  controls.target.lerpVectors(camTween.from.target, camTween.to.target, e);
  if (camTween.t >= 1) camTween = null;
}

window.addEventListener('resize', () => {
  if (userMoved || camTween) return;
  const p = viewPose(currentView);
  camera.position.copy(p.pos); controls.target.copy(p.target);
});

// ---------- pen ----------

const penAnim = { mode: 'rest', t: 0, from: null, side: 'R', lean: new THREE.Vector3(), lastTip: new THREE.Vector3() };
const WRITE_DIR = new THREE.Vector3(0.36, 0.82, 0.46).normalize();
const tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), tmpDir = new THREE.Vector3(), leanTarget = new THREE.Vector3();

function tipWorld(side, tip, lift, out) {
  pageToWorld(side, tip.x, tip.y, out);
  out.y += 0.0011 + lift * 0.042;
  return out;
}

function penTo(mode, dur) {
  penAnim.from = { pos: pen.position.clone(), quat: pen.quaternion.clone() };
  penAnim.mode = mode; penAnim.t = 0; penAnim.dur = dur;
}

function updatePen(dt) {
  const a = penAnim;
  if (a.mode === 'rest') return;
  if (a.mode === 'approach' || a.mode === 'leave') {
    a.t += dt / a.dur;
    const e = ease(Math.min(1, a.t));
    const toPos = a.mode === 'leave' ? REST.pos : tipWorld(a.side, writer.tip, 1, tmpV);
    const toQuat = a.mode === 'leave' ? REST.quat : penQuaternion(WRITE_DIR, UP, tmpQ);
    pen.position.lerpVectors(a.from.pos, toPos, e);
    pen.position.y += Math.sin(Math.PI * e) * 0.28;
    pen.quaternion.slerpQuaternions(a.from.quat, toQuat, e);
    if (a.t >= 1) {
      if (a.mode === 'leave') a.mode = 'rest';
      else { a.mode = 'descend'; a.t = 0; }
    }
    return;
  }
  if (a.mode === 'descend') {
    a.t += dt / 0.16;
    tipWorld(a.side, writer.tip, 1 - ease(Math.min(1, a.t)), pen.position);
    pen.quaternion.copy(penQuaternion(WRITE_DIR, UP, tmpQ));
    a.lastTip.copy(pen.position);
    if (a.t >= 1) { a.mode = 'writing'; sound.tap(); }
    return;
  }
  if (a.mode === 'writing') {
    tipWorld(a.side, writer.tip, writer.lift, pen.position);
    const vel = tmpV.copy(pen.position).sub(a.lastTip).divideScalar(Math.max(dt, 1e-3));
    a.lastTip.copy(pen.position);
    leanTarget.set(-vel.x, 0, -vel.z).multiplyScalar(0.045);
    if (leanTarget.length() > 0.14) leanTarget.setLength(0.14);
    a.lean.lerp(leanTarget, 1 - Math.exp(-dt * 7));
    tmpDir.copy(WRITE_DIR).add(a.lean).normalize();
    pen.quaternion.copy(penQuaternion(tmpDir, UP, tmpQ));
  }
}

// ---------- the pen writes a page (yours, or someone else's live) ----------

async function playPage(index, { own, edited = false }) {
  busy = true;
  setDock('writing', { own, index, edited });
  // blank the page first so it turns into view empty, then the pen fills it
  const entry = book.pages.get(index);
  const page = pages.beginWriting(index, entry);
  pages.refresh(index + 1);
  await flipTo(Math.floor(index / 2));
  showSpread(spread);
  const side = index % 2 === 0 ? 'L' : 'R';
  session = { page, side, index, own, edited };
  writer.start(page.layout.strokes, page.ink.getContext('2d'));
  penAnim.side = side;
  penTo('approach', 1.0);
  if (own && currentView !== side) goView(side, 1.3);
}

function finishSession() {
  if (!session) return;
  const { own, index, edited } = session;
  pages.endWriting(session.page);
  session = null;
  sound.pen(false, 0);
  penTo('leave', 1.1);
  busy = false;
  updateNav();
  if (own) {
    endEdit();
    setDock('done');
    toast(edited ? `Page ${index} rewritten.` : `Page ${index} is yours. Share it so others write theirs.`);
  } else {
    setDock(baseDockState());
  }
  // pages that arrived while the pen was busy
  if (remoteQueue.length) {
    const queued = remoteQueue.splice(0);
    if (queued.length === 1 && !own) playPage(queued[0].n, { own: false, edited: queued[0].edited });
    else toast(`${queued.length} new page${queued.length > 1 ? 's were' : ' was'} written meanwhile.`, { action: { label: 'See latest', fn: () => goToPage(book.lastPage) } });
  }
}

function updateWriting(dt) {
  if (!session || penAnim.mode !== 'writing') return;
  const dirty = writer.update(dt);
  if (dirty) pages.compositeInk(session.page, session.page.ink, dirty);
  sound.pen(writer.down, writer.speed);
  ui.progress.style.transform = `scaleX(${writer.progress.toFixed(3)})`;
  if (!writer.active) finishSession();
}

function skipWriting() {
  if (!session) return;
  penAnim.mode = 'writing';
  writer.finish();
  pages.compositeInk(session.page, session.page.ink, null);
  finishSession();
}

// ---------- keeping in sync with everyone else ----------

let knownHidden = new Set();
let lastEditSeen = null;
const sameContent = (a, b) => a.quote === b.quote && (a.goal || null) === (b.goal || null) && (a.author || null) === (b.author || null) && a.hand === b.hand;

// A page was written or edited by someone (Realtime or a catch-up poll).
function onRow(row, { quiet = false } = {}) {
  if (!row || !row.page_no) return;
  const n = row.page_no;
  if (row.hidden) { dropPage(n); return; }
  const existing = book.pages.get(n);
  const edited = !!(existing && row.edited_at && row.edited_at !== existing.edited_at);
  if (existing && !edited) return;
  if (row.edited_at && (!lastEditSeen || row.edited_at > lastEditSeen)) lastEditSeen = row.edited_at;
  if (edited && (sameContent(existing, row) || (session && session.index === n))) { existing.edited_at = row.edited_at; return; }
  book.pages.set(n, row);
  knownHidden.delete(n);
  book.lastPage = Math.max(book.lastPage, n);
  pages.refresh(n); pages.refresh(n + 1); pages.refresh(n - 1);
  if (!busy) showSpread(spread);
  updateNav();
  if (dockState === 'compose' && !editing && book.lastPage >= CAPACITY) setDock('full');
  else if (dockState === 'done') setDock('done');
  if (quiet) return;
  if (busy) { remoteQueue.push({ n, edited }); return; }
  const near = Math.abs(Math.floor(n / 2) - spread) <= 1;
  const composing = ui.composer.contains(document.activeElement) || ui.quote.value.trim();
  if (near && !composing) playPage(n, { own: false, edited });
  else toast(`Someone just ${edited ? 'edited' : 'wrote'} page ${n}.`, { action: { label: 'Watch', fn: () => !busy && playPage(n, { own: false, edited }) } });
}

// A page was torn out (by you as admin, or by reports).
function dropPage(n) {
  knownHidden.add(n);
  if (!book.pages.has(n) || (session && session.index === n)) return;
  book.pages.delete(n);
  pages.refresh(n);
  if (!busy) showSpread(spread);
  if (dockState === 'done') setDock('done');
}

// Every poll: catch up on pages, edits and torn-out pages Realtime may have missed.
async function onStatus(s) {
  if (!s) return;
  if (s.last_page > book.lastPage) {
    const after = book.lastPage;
    book.lastPage = s.last_page;
    (await api.fetchPages(after)).forEach((r) => onRow(r));
    pages.refreshAll(); if (!busy) showSpread(spread); updateNav();
  }
  if (Array.isArray(s.hidden)) {
    const hidden = new Set(s.hidden);
    for (const n of hidden) dropPage(n);
    const restored = [...knownHidden].filter((n) => !hidden.has(n));
    knownHidden = hidden;
    if (restored.length) (await api.fetchPagesIn(restored)).forEach((r) => onRow(r, { quiet: true }));
  }
  if (s.last_edit && (!lastEditSeen || s.last_edit > lastEditSeen)) {
    const rows = await api.fetchEditedSince(lastEditSeen || '1970-01-01T00:00:00Z');
    lastEditSeen = s.last_edit;
    rows.forEach((r) => onRow(r));
  }
}

// ---------- the dock (composer / writing status / your page / full) ----------

let dockState = 'compose';
function baseDockState() {
  if (book.myPage) return 'done';
  if (book.lastPage >= CAPACITY) return 'full';
  return 'compose';
}
function setDock(state, info = {}) {
  dockState = state;
  ui.dock.dataset.state = state;
  if (state === 'writing') {
    ui.status.textContent = info.own
      ? (info.edited ? 'The pen is rewriting your page…' : 'The pen is writing your page…')
      : (info.edited ? `Page ${info.index} is being rewritten…` : `Someone is writing page ${info.index}…`);
    ui.progress.style.transform = 'scaleX(0)';
  } else if (state === 'sending') {
    ui.status.textContent = editing ? 'Saving your edit…' : 'Finding your page…';
  } else if (state === 'done') {
    ui.doneTitle.textContent = `You wrote page ${book.myPage}`;
    ui.doneSub.textContent = pagesLeft() ? `${pagesLeft()} pages left. Share it so others write theirs.` : 'The book is full — every page is written.';
  }
  updateNav();
}

let hand = localStorage.getItem('quote-book:hand') || 'script';
function setHand(h) {
  hand = h;
  localStorage.setItem('quote-book:hand', h);
  ui.hands.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.hand === h)));
}
ui.hands.forEach((b) => b.addEventListener('click', () => setHand(b.dataset.hand)));

function isHindi() { return DEVANAGARI.test(ui.quote.value + ui.goal.value + ui.author.value); }
function refreshComposer() {
  const hi = isHindi();
  ui.composer.classList.toggle('is-hindi', hi);
  const len = [...ui.quote.value.trim()].length;
  ui.counter.textContent = len > 200 ? `${len}/280` : '';
  ui.counter.classList.toggle('over', len > 280);
}
function autosize() {
  ui.quote.style.height = 'auto';
  ui.quote.style.height = Math.min(ui.quote.scrollHeight, 150) + 'px';
  refreshComposer();
}

const X_LINK = /https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/\d+\S*/i;
ui.quote.addEventListener('input', () => {
  cancelAutoWrite();
  const m = ui.quote.value.match(X_LINK);
  if (m) {
    if (!ui.author.value.trim()) ui.author.value = '@' + m[1];
    ui.quote.value = ui.quote.value.replace(X_LINK, '').trim();
    if (!ui.quote.value) toast(`Got @${m[1]} from the link — now paste the post’s text.`);
  }
  autosize();
});
ui.quote.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ui.composer.requestSubmit(); }
});
for (const el of [ui.goal, ui.author]) {
  el.addEventListener('input', () => { cancelAutoWrite(); refreshComposer(); });
}
ui.composer.addEventListener('focusin', () => ui.composer.classList.add('expanded'));
ui.composer.addEventListener('focusout', () => setTimeout(() => {
  if (!ui.composer.contains(document.activeElement) && !ui.quote.value.trim() && !ui.goal.value.trim() && !ui.author.value.trim()) ui.composer.classList.remove('expanded');
}, 150));

// ---------- editing your own page ----------

let editing = false;
function startEdit() {
  const entry = book.pages.get(book.myPage);
  if (!entry) return toast(knownHidden.has(book.myPage) ? api.messageFor('page_hidden') : 'Your page isn\u2019t loaded yet \u2014 try again in a moment.');
  editing = true;
  ui.quote.value = entry.quote || '';
  ui.goal.value = entry.goal || '';
  ui.author.value = entry.author || '';
  if (['script', 'caveat', 'cedarville', 'oswald'].includes(entry.hand)) setHand(entry.hand);
  ui.composer.classList.add('editing', 'expanded');
  ui.writeLabel.textContent = 'Rewrite my page';
  ui.fine.textContent = `Editing page ${book.myPage} \u00B7 everyone sees the change`;
  setDock('compose');
  autosize();
  goToPage(book.myPage);
  ui.quote.focus();
}
function endEdit() {
  editing = false;
  ui.quote.value = ui.goal.value = ui.author.value = '';
  ui.composer.classList.remove('editing');
  ui.writeLabel.textContent = 'Write my page';
  ui.fine.textContent = 'One page each \u00B7 public \u00B7 you can edit it later from this browser';
  autosize();
}
ui.editBtn.addEventListener('click', startEdit);
ui.cancelEdit.addEventListener('click', () => { endEdit(); ui.composer.classList.remove('expanded'); setDock(baseDockState()); });

// Mirror the server's cleanup so the page you see is exactly what everyone sees.
const cleanBody = (t, max) => [...t.replace(/[ \t\r]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()].slice(0, max).join('');

ui.composer.addEventListener('submit', async (e) => {
  e.preventDefault();
  cancelAutoWrite();
  if (voice.listening) voice.stop();
  if (busy) return;
  const quote = cleanBody(stripUnsupported(ui.quote.value), 1000);
  const goal = cleanBody(stripUnsupported(ui.goal.value).replace(/\n+/g, ' '), 120);
  const author = cleanBody(stripUnsupported(ui.author.value).replace(/\s+/g, ' '), 40);
  if ([...quote].length < 2) { shake(); toast('Write a quote first — a line you live by.'); return; }
  if ([...quote].length > 280) { shake(); toast('Keep the quote under 280 characters.'); return; }
  const h = DEVANAGARI.test(quote + goal + author) ? 'kalam' : hand;

  sound.unlock();
  busy = true;
  setDock('sending');
  if (editing) {
    try {
      const n = await api.editMyPage({ quote, goal, author, hand: h });
      const prev = book.pages.get(n) || {};
      book.pages.set(n, { ...prev, page_no: n, quote, goal: goal || null, author: author || null, hand: h, lang: h === 'kalam' ? 'hi' : 'en', edited_at: new Date().toISOString() });
      history.replaceState(null, '', '#p' + n);
      busy = false;
      await playPage(n, { own: true, edited: true });
    } catch (err) {
      busy = false;
      toast(err.message || 'Something went wrong.', { ms: 5200 });
      if (err.code === 'page_hidden' || err.code === 'no_page_to_edit' || err.code === 'edit_limit') { endEdit(); setDock(baseDockState()); }
      else setDock('compose');
    }
    return;
  }
  try {
    const n = await api.writePage({ quote, goal, author, hand: h });
    const entry = { page_no: n, quote, goal: goal || null, author: author || null, hand: h, lang: h === 'kalam' ? 'hi' : 'en', created_at: new Date().toISOString() };
    book.pages.set(n, entry);
    book.lastPage = Math.max(book.lastPage, n);
    book.myPage = n;
    try { localStorage.setItem('quote-book:my-page', String(n)); } catch {}
    history.replaceState(null, '', '#p' + n);
    pages.refreshAll();
    busy = false;
    await playPage(n, { own: true });
  } catch (err) {
    busy = false;
    toast(err.message || 'Something went wrong.', { ms: 5200 });
    if (err.code === 'already_wrote') {
      try { const s = await api.bookStatus(); if (s.my_page) { book.myPage = s.my_page; pages.refreshAll(); } } catch {}
      setDock(book.myPage ? 'done' : 'compose');
    } else if (err.code === 'book_full') setDock('full');
    else setDock('compose');
  }
});

function shake() { ui.dock.classList.add('shake'); setTimeout(() => ui.dock.classList.remove('shake'), 400); }

ui.speeds.forEach((b) => b.addEventListener('click', () => {
  writer.speedMul = Number(b.dataset.speed);
  ui.speeds.forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
}));
ui.skip.addEventListener('click', skipWriting);

ui.myPageBtn.addEventListener('click', () => goToPage(book.myPage));
ui.shareBtn.addEventListener('click', () => {
  const n = book.myPage;
  const text = `I wrote page ${n} of a ${CAPACITY}-page book written by strangers on the internet ✍️\n\nWrite yours before it fills up:`;
  window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(pageUrl(n))}`, '_blank', 'noopener');
});
ui.copyBtn.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(pageUrl(book.myPage)); toast('Link copied.'); }
  catch { toast(pageUrl(book.myPage), { ms: 8000 }); }
});
ui.fullBtn.addEventListener('click', () => goToPage(1));

// ---------- top bar ----------

ui.prev.addEventListener('click', () => { if (!busy) { sound.unlock(); flipTo(spread - 1); } });
ui.next.addEventListener('click', () => { if (!busy) { sound.unlock(); flipTo(spread + 1); } });
ui.view.addEventListener('click', () => goView('overview'));

function openGoto() {
  if (busy) return;
  ui.gotoForm.hidden = false;
  ui.label.hidden = true;
  ui.gotoInput.value = '';
  ui.gotoInput.placeholder = `1–${Math.min(book.lastPage + 1, CAPACITY)}`;
  ui.gotoInput.focus();
}
function closeGoto() { ui.gotoForm.hidden = true; ui.label.hidden = false; }
ui.label.addEventListener('click', openGoto);
ui.gotoForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const n = parseInt(ui.gotoInput.value, 10);
  closeGoto();
  if (n >= 0) { sound.unlock(); goToPage(n); }
});
ui.gotoInput.addEventListener('blur', () => setTimeout(closeGoto, 120));

function renderSoundBtn() { ui.sound.setAttribute('aria-pressed', String(sound.enabled)); ui.sound.title = sound.enabled ? 'Sound on' : 'Sound off'; }
ui.sound.addEventListener('click', () => { sound.unlock(); sound.setEnabled(!sound.enabled); renderSoundBtn(); });
renderSoundBtn();

ui.snap.addEventListener('click', () => {
  renderer.render(scene, camera);
  renderer.domElement.toBlob((blob) => {
    if (!blob) return toast('Could not capture the picture.');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `quote-book-page-${Math.max(1, spread * 2)}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Saved a picture of the book.');
  }, 'image/png');
});

ui.menuBtn.addEventListener('click', (e) => { e.stopPropagation(); ui.menu.hidden = !ui.menu.hidden; });
document.addEventListener('click', (e) => { if (!ui.menu.contains(e.target)) ui.menu.hidden = true; });
ui.menu.addEventListener('click', async (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  ui.menu.hidden = true;
  if (act === 'goto') openGoto();
  else if (act === 'latest') goToPage(book.lastPage || 0);
  else if (act === 'next') goToPage(Math.min(book.lastPage + 1, CAPACITY));
  else if (act === 'about') ui.about.showModal();
  else if (act === 'admin') adminUi.open();
  else if (act === 'report') reportFlow();
});
ui.about.addEventListener('click', (e) => { if (e.target === ui.about || e.target.closest('[data-close]')) ui.about.close(); });

async function reportFlow() {
  let n = currentView === 'L' ? 2 * spread : currentView === 'R' ? 2 * spread + 1 : NaN;
  if (!book.pages.has(n)) {
    const ans = prompt('Which page number do you want to report?', String(book.pages.has(2 * spread + 1) ? 2 * spread + 1 : 2 * spread || ''));
    if (ans === null) return;
    n = parseInt(ans, 10);
  }
  if (!book.pages.has(n)) return toast('There is no written page with that number.');
  if (!confirm(`Report page ${n}? Pages reported by several people are hidden until they are reviewed.`)) return;
  try { await api.reportPage(n); toast('Thanks — the page has been reported.'); }
  catch (err) { toast(err.message); }
}

// ---------- voice ----------

let voiceLang = localStorage.getItem('quote-book:voice-lang') || 'en';
function renderLang() { ui.lang.textContent = voiceLang === 'hi' ? 'हिं' : 'EN'; ui.lang.title = voiceLang === 'hi' ? 'Speaking Hindi — tap for English' : 'Speaking English — tap for Hindi'; }
ui.lang.addEventListener('click', () => { voiceLang = voiceLang === 'hi' ? 'en' : 'hi'; localStorage.setItem('quote-book:voice-lang', voiceLang); renderLang(); });
renderLang();

let autoTimer = null;
function cancelAutoWrite() {
  if (!autoTimer) return;
  clearTimeout(autoTimer); autoTimer = null;
  ui.write.classList.remove('arming');
}

const voice = new Voice({
  onText(text, final) {
    if (!final) { ui.quote.value = text; autosize(); return; }
    const { text: body, author, goal } = splitSpoken(tidySpeech(text, voiceLang));
    ui.quote.value = body;
    if (author && !ui.author.value.trim()) ui.author.value = author;
    if (goal && !ui.goal.value.trim()) ui.goal.value = goal;
    autosize();
    if (body.trim().length > 1 && !busy) {
      ui.write.classList.add('arming');
      autoTimer = setTimeout(() => { autoTimer = null; ui.write.classList.remove('arming'); ui.composer.requestSubmit(); }, 1800);
    }
  },
  onState(on) {
    ui.mic.setAttribute('aria-pressed', String(on));
    ui.composer.classList.toggle('is-listening', on);
    if (on) ui.composer.classList.add('expanded');
  },
  onError(err) {
    const msg = {
      'not-allowed': 'Microphone is blocked. Allow it from the address bar, then try again.',
      'service-not-allowed': 'Microphone is blocked. Allow it from the address bar, then try again.',
      network: 'Voice typing needs an internet connection.',
      'audio-capture': 'No microphone found.',
    }[err] || `Voice input stopped (${err}).`;
    toast(msg, { ms: 4500 });
  },
});
if (!voiceSupported) {
  ui.mic.disabled = true;
  ui.mic.title = 'Voice input is not supported in this browser — try Chrome or Edge.';
}
ui.mic.addEventListener('click', () => {
  sound.unlock();
  cancelAutoWrite();
  if (voice.listening) voice.stop();
  else voice.start(ui.quote.value.trim(), voiceLang);
});

// ---------- pointer: click pages to turn or focus ----------

const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let downAt = null;
function hitPage(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.intersectObjects([book3d.left, book3d.right], false)[0] || null;
}
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY, t: performance.now() }; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  const quick = performance.now() - downAt.t < 450;
  downAt = null;
  if (moved > 6 || !quick || busy) return;
  sound.unlock();
  const hit = hitPage(e);
  if (!hit) { if (currentView !== 'overview') goView('overview'); return; }
  const isRight = hit.object === book3d.right;
  const u = hit.uv.x;
  if (isRight && u > 0.8) return void flipTo(spread + 1);
  if (!isRight && u < 0.2) return void flipTo(spread - 1);
  const side = isRight ? 'R' : 'L';
  goView(currentView === side ? 'overview' : side);
});
let hoverRaf = 0;
renderer.domElement.addEventListener('pointermove', (e) => {
  if (hoverRaf || e.buttons) return;
  hoverRaf = requestAnimationFrame(() => {
    hoverRaf = 0;
    const hit = hitPage(e);
    let cur = '';
    if (hit) {
      const u = hit.uv.x, isRight = hit.object === book3d.right;
      if ((isRight && u > 0.8 && spread < maxSpread()) || (!isRight && u < 0.2 && spread > 0)) cur = 'pointer';
      else cur = 'zoom-in';
    }
    renderer.domElement.style.cursor = cur;
  });
});

window.addEventListener('keydown', (e) => {
  const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName || '');
  if (e.key === 'Escape') { if (voice.listening) voice.stop(); cancelAutoWrite(); document.activeElement?.blur(); ui.menu.hidden = true; return; }
  if (typing || busy) return;
  if (e.key === 'ArrowRight') flipTo(spread + 1);
  else if (e.key === 'ArrowLeft') flipTo(spread - 1);
  else if (e.key === 'o' || e.key === 'O') goView('overview');
  else if (e.key === 'g' || e.key === 'G') { e.preventDefault(); openGoto(); }
  else if (e.key === '/') { e.preventDefault(); ui.quote.focus(); }
});

function hashPage() {
  const m = location.hash.match(/^#p(\d{1,3})$/);
  return m ? parseInt(m[1], 10) : null;
}
window.addEventListener('hashchange', () => {
  if (location.hash === '#admin') { history.replaceState(null, '', location.pathname); adminUi.open(); return; }
  const n = hashPage(); if (n != null && !busy) goToPage(n);
});

// ---------- admin ----------

const adminUi = setupAdmin({
  toast,
  goToPage: (n) => goToPage(n),
  currentPage: () => {
    if (currentView === 'L') return 2 * spread;
    if (currentView === 'R') return 2 * spread + 1;
    return book.pages.has(2 * spread + 1) ? 2 * spread + 1 : 2 * spread;
  },
  onHidden: (n) => dropPage(n),
  onErased: (n) => dropPage(n),
  onRestored: (row) => { if (row) { knownHidden.delete(row.page_no); onRow({ ...row, hidden: false }, { quiet: true }); } },
});

// ---------- loop ----------

const timer = new THREE.Timer();
timer.connect(document);
function tick(time) {
  timer.update(time);
  const dt = Math.min(timer.getDelta(), 0.1);
  updateTurn(dt);
  updateStacks(dt);
  updateCamera(dt);
  updatePen(dt);
  updateWriting(dt);
  controls.update();
  renderer.render(scene, camera);
}

// ---------- boot ----------

async function loadBook() {
  const [status, rows] = await Promise.all([api.bookStatus(), api.fetchPages(0)]);
  book.lastPage = status.last_page || 0;
  book.myPage = status.my_page ?? null;
  knownHidden = new Set(status.hidden || []);
  lastEditSeen = status.last_edit || null;
  for (const r of rows) {
    book.pages.set(r.page_no, r);
    if (r.edited_at && (!lastEditSeen || r.edited_at > lastEditSeen)) lastEditSeen = r.edited_at;
  }
}

async function boot() {
  const [script] = await Promise.all([loadScriptHand(), loadTypedFonts()]);
  pages = new PageStore(renderer, script);
  book = pages.book;
  setHand(['script', 'caveat', 'cedarville', 'oswald'].includes(hand) ? hand : 'script');

  let online = true;
  try { await loadBook(); }
  catch (err) {
    online = false;
    console.warn('Could not load the book', err);
  }

  const fromHash = hashPage();
  const start = fromHash != null ? Math.min(fromHash, book.lastPage + 1) : book.lastPage;
  spread = Math.floor(Math.max(0, start) / 2);
  turn.target = spread;
  const h0 = stackHeightsFor(spread);
  book3d.setStackHeights(h0.L, h0.R);
  showSpread(spread);
  setDock(baseDockState());

  const startPose = viewPose('overview');
  camera.position.copy(startPose.target).add(new THREE.Vector3(0.6, 5.2, 3.4));
  controls.target.copy(startPose.target);
  goView(fromHash ? (fromHash % 2 === 0 ? 'L' : 'R') : 'overview', 2.4);
  renderer.setAnimationLoop(tick);
  requestAnimationFrame(() => ui.loader.classList.add('done'));

  if (!online) {
    toast('Couldn’t reach the book. Retrying…', { ms: 6000 });
    const retry = setInterval(async () => {
      try { await loadBook(); clearInterval(retry); pages.refreshAll(); showSpread(spread); setDock(baseDockState()); toast('Connected.'); }
      catch {}
    }, 8000);
  }
  api.subscribePages({ onRow, onStatus });
  if (location.hash === '#admin') { history.replaceState(null, '', location.pathname); adminUi.open(); }
  window.__quoteBook = { goToPage, flipTo, goView, onRow, onStatus, get spread() { return spread; }, get book() { return book; }, writer, skipWriting };
}

boot().catch((err) => {
  console.error(err);
  ui.loaderSub.textContent = 'Could not open the book: ' + err.message;
});
