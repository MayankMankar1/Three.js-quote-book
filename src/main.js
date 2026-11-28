import * as THREE from 'three';
import { createStage } from './scene.js';
import { Book } from './book.js';
import { buildPen, buildCap, penQuaternion } from './pen.js';
import { PageStore } from './paper.js';
import { loadHands } from './handwriting.js';
import { Writer } from './writer.js';
import { Sound } from './audio.js';
import { Voice, voiceSupported, tidySpeech, splitSpokenAuthor } from './voice.js';
import { loadQuotes, saveQuotes, newQuote, exportQuotes, importQuotes } from './store.js';
import { pageToWorld } from './config.js';

const $ = (s) => document.querySelector(s);
const ui = {
  loader: $('#loader'), prev: $('#prevBtn'), next: $('#nextBtn'), label: $('#pageLabel'), count: $('#countLabel'),
  view: $('#viewBtn'), sound: $('#soundBtn'), snap: $('#snapBtn'), menuBtn: $('#menuBtn'), menu: $('#menu'),
  composer: $('#composer'), quote: $('#quoteInput'), author: $('#authorInput'), mic: $('#micBtn'),
  write: $('#writeBtn'), hands: [...document.querySelectorAll('[data-hand]')], status: $('#statusText'),
  speeds: [...document.querySelectorAll('[data-speed]')], skip: $('#skipBtn'), toast: $('#toast'),
  importFile: $('#importFile'), listenHint: $('#listenHint'), progress: $('#progressBar'),
};

// ---------- scene ----------

const stage = createStage($('#stage'));
const { renderer, scene, camera, controls } = stage;
const book = new Book();
scene.add(book.group);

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

let hands, pages;
let quotes = loadQuotes();
let spread = 0;
let busy = false;

// ---------- helpers ----------

let toastTimer;
function toast(msg, ms = 3200) {
  ui.toast.textContent = msg;
  ui.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('show'), ms);
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const maxSpread = () => Math.floor((quotes.length + 1) / 2);

// ---------- spreads & page turning ----------

function showSpread(k) {
  const l = pages.get(2 * k), r = pages.get(2 * k + 1);
  for (const p of pages.cache.values()) p.pinned = false;
  l.pinned = r.pinned = true;
  book.setSpread(l.texture, r.texture);
  updateNav();
}

const turn = { active: false, dir: 1, t: 0, dur: 0.9, target: 0, waiters: [] };

function flipTo(target) {
  target = Math.max(0, Math.min(maxSpread(), target));
  turn.target = target;
  if (!turn.active && target === spread) return Promise.resolve();
  return new Promise((res) => turn.waiters.push(res));
}

function startTurn(dir) {
  const k = spread;
  const fm = book.turnFrontMat, bm = book.turnBackMat;
  if (dir > 0) {
    fm.map = pages.get(2 * k + 1).texture;
    bm.map = pages.get(2 * k + 2).texture;
    book.rightMat.map = pages.get(2 * k + 3).texture;
  } else {
    fm.map = pages.get(2 * k - 1).texture;
    bm.map = pages.get(2 * k).texture;
    book.leftMat.map = pages.get(2 * k - 2).texture;
  }
  fm.needsUpdate = bm.needsUpdate = book.rightMat.needsUpdate = book.leftMat.needsUpdate = true;
  Object.assign(turn, { active: true, dir, t: 0, dur: Math.abs(turn.target - spread) > 1 ? 0.55 : 0.95 });
  book.turning.update(dir > 0 ? 0 : Math.PI);
  book.turning.setVisible(true);
  sound.flip();
}

function updateTurn(dt) {
  if (!turn.active) {
    if (turn.target !== spread) startTurn(Math.sign(turn.target - spread));
    else if (turn.waiters.length) { turn.waiters.splice(0).forEach((r) => r()); }
    return;
  }
  turn.t += dt / turn.dur;
  const e = ease(Math.min(1, turn.t));
  book.turning.update(turn.dir > 0 ? e * Math.PI : (1 - e) * Math.PI);
  if (turn.t >= 1) {
    turn.active = false;
    book.turning.setVisible(false);
    spread += turn.dir;
    showSpread(spread);
  }
}

function updateNav() {
  const k = spread;
  ui.label.textContent = k === 0 ? 'Title · page 1' : `Pages ${2 * k}–${2 * k + 1}`;
  ui.count.textContent = quotes.length === 1 ? '1 quote' : `${quotes.length} quotes`;
  ui.prev.disabled = busy || k <= 0;
  ui.next.disabled = busy || k >= maxSpread();
}

// ---------- camera ----------

const VIEWS = {
  overview: { target: new THREE.Vector3(0, 0.02, 0.2), dir: new THREE.Vector3(0, 2.86, 2.3).normalize(), halfW: 1.08, halfH: 0.86 },
  L: { target: new THREE.Vector3(-0.52, 0.05, 0.13), dir: new THREE.Vector3(-0.06, 1.6, 0.9).normalize(), halfW: 0.66, halfH: 0.8 },
  R: { target: new THREE.Vector3(0.52, 0.05, 0.13), dir: new THREE.Vector3(0.06, 1.6, 0.9).normalize(), halfW: 0.66, halfH: 0.8 },
};
let currentView = 'overview';
let camTween = null;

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
controls.addEventListener('start', () => { camTween = null; });

function updateCamera(dt) {
  if (!camTween) return;
  camTween.t += dt / camTween.dur;
  const e = ease(Math.min(1, camTween.t));
  camera.position.lerpVectors(camTween.from.pos, camTween.to.pos, e);
  controls.target.lerpVectors(camTween.from.target, camTween.to.target, e);
  if (camTween.t >= 1) camTween = null;
}

// ---------- pen ----------

const penAnim = { mode: 'rest', t: 0, from: null, side: 'R', lean: new THREE.Vector3(), lastTip: new THREE.Vector3() };
const WRITE_DIR = new THREE.Vector3(0.36, 0.82, 0.46).normalize();
const tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), tmpDir = new THREE.Vector3();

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
    const toPos = a.mode === 'leave' ? REST.pos : tipWorld(a.side, writer.tip, 1, tmpV.clone());
    const toQuat = a.mode === 'leave' ? REST.quat : penQuaternion(WRITE_DIR, UP, tmpQ);
    pen.position.lerpVectors(a.from.pos, toPos, e);
    pen.position.y += Math.sin(Math.PI * e) * 0.28;
    pen.quaternion.slerpQuaternions(a.from.quat, toQuat, e);
    if (a.t >= 1) {
      if (a.mode === 'leave') { a.mode = 'rest'; }
      else { a.mode = 'descend'; a.t = 0; }
    }
    return;
  }
  if (a.mode === 'descend') {
    a.t += dt / 0.16;
    const lift = 1 - ease(Math.min(1, a.t));
    tipWorld(a.side, writer.tip, lift, pen.position);
    pen.quaternion.copy(penQuaternion(WRITE_DIR, UP, tmpQ));
    a.lastTip.copy(pen.position);
    if (a.t >= 1) { a.mode = 'writing'; sound.tap(); }
    return;
  }
  if (a.mode === 'writing') {
    tipWorld(a.side, writer.tip, writer.lift, pen.position);
    // lean the barrel a touch against the direction of travel
    const vel = tmpV.copy(pen.position).sub(a.lastTip).divideScalar(Math.max(dt, 1e-3));
    a.lastTip.copy(pen.position);
    const target = new THREE.Vector3(-vel.x, 0, -vel.z).multiplyScalar(0.045);
    if (target.length() > 0.14) target.setLength(0.14);
    a.lean.lerp(target, 1 - Math.exp(-dt * 7));
    tmpDir.copy(WRITE_DIR).add(a.lean).normalize();
    pen.quaternion.copy(penQuaternion(tmpDir, UP, tmpQ));
  }
}

// ---------- writing ----------

let session = null; // { page, side, index }

async function writeQuote(text, author, hand) {
  if (busy) return;
  text = text.trim();
  if (!text) { ui.composer.classList.add('shake'); setTimeout(() => ui.composer.classList.remove('shake'), 400); toast('Type or say a quote first.'); return; }
  busy = true;
  sound.unlock();
  setWritingUI(true);

  const q = newQuote({ text, author, hand });
  quotes.push(q);
  if (!saveQuotes(quotes)) toast('Could not save to this browser — the page will still be written.');
  pages.setQuotes(quotes);
  const index = quotes.length;
  const side = index % 2 === 0 ? 'L' : 'R';
  updateNav();

  await flipTo(Math.floor(index / 2));
  const page = pages.beginWriting(index, q);
  pages.refresh(index + 1); // the next blank page now shows the "waiting" hint
  showSpread(spread);
  session = { page, side, index };

  const { missing, truncated } = page.layout;
  if (truncated) toast('That one is long — it was trimmed to fit the page.');
  else if (missing.size) toast(`Skipped characters the pen can’t write: ${[...missing].slice(0, 8).join(' ')}`);

  writer.start(page.layout.strokes, page.ink.getContext('2d'));
  penAnim.side = side;
  penTo('approach', 1.0);
  if (currentView !== side) goView(side, 1.3);
}

function finishSession() {
  if (!session) return;
  pages.endWriting(session.page);
  session = null;
  sound.pen(false, 0);
  penTo('leave', 1.1);
  busy = false;
  setWritingUI(false);
  updateNav();
  ui.quote.value = '';
  ui.author.value = '';
  autosize();
}

function updateWriting(dt) {
  if (!session || (penAnim.mode !== 'writing')) return;
  const dirty = writer.update(dt);
  if (dirty) pages.compositeInk(session.page, session.page.ink, dirty);
  sound.pen(writer.down, writer.speed);
  ui.progress.style.transform = `scaleX(${writer.progress.toFixed(3)})`;
  if (!writer.active) finishSession();
}

function skipWriting() {
  if (!session) return;
  if (penAnim.mode !== 'writing') { penAnim.mode = 'writing'; }
  writer.finish();
  pages.compositeInk(session.page, session.page.ink, null);
  finishSession();
}

// ---------- UI ----------

function setWritingUI(on) {
  ui.composer.classList.toggle('is-writing', on);
  ui.status.textContent = on ? 'The pen is writing…' : '';
  ui.progress.style.transform = 'scaleX(0)';
  ui.write.disabled = on;
}

let hand = localStorage.getItem('quote-book:hand') || 'script';
function setHand(h) {
  hand = h;
  localStorage.setItem('quote-book:hand', h);
  ui.hands.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.hand === h)));
}
ui.hands.forEach((b) => b.addEventListener('click', () => setHand(b.dataset.hand)));

function autosize() {
  ui.quote.style.height = 'auto';
  ui.quote.style.height = Math.min(ui.quote.scrollHeight, 168) + 'px';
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
ui.author.addEventListener('input', cancelAutoWrite);
ui.composer.addEventListener('submit', (e) => {
  e.preventDefault();
  cancelAutoWrite();
  if (voice.listening) voice.stop();
  writeQuote(ui.quote.value, ui.author.value, hand);
});

ui.speeds.forEach((b) => b.addEventListener('click', () => {
  writer.speedMul = Number(b.dataset.speed);
  ui.speeds.forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
}));
ui.skip.addEventListener('click', skipWriting);

ui.prev.addEventListener('click', () => { if (!busy) { sound.unlock(); flipTo(spread - 1); } });
ui.next.addEventListener('click', () => { if (!busy) { sound.unlock(); flipTo(spread + 1); } });
ui.view.addEventListener('click', () => goView('overview'));

function renderSoundBtn() { ui.sound.setAttribute('aria-pressed', String(sound.enabled)); ui.sound.title = sound.enabled ? 'Sound on' : 'Sound off'; }
ui.sound.addEventListener('click', () => { sound.unlock(); sound.setEnabled(!sound.enabled); renderSoundBtn(); });
renderSoundBtn();

ui.snap.addEventListener('click', () => {
  renderer.render(scene, camera);
  renderer.domElement.toBlob((blob) => {
    if (!blob) return toast('Could not capture the picture.');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `quote-book-${spread * 2 || 1}.png`;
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
  if (busy) return toast('Wait for the pen to finish.');
  if (act === 'export') {
    if (!quotes.length) return toast('No quotes to export yet.');
    exportQuotes(quotes);
  } else if (act === 'import') {
    ui.importFile.click();
  } else if (act === 'tear') {
    if (!quotes.length) return toast('Nothing to tear out.');
    if (!confirm('Tear out the last written page?')) return;
    quotes.pop(); saveQuotes(quotes); pages.setQuotes(quotes); pages.refreshAll();
    await flipTo(Math.min(spread, maxSpread()));
    showSpread(spread);
    toast('Page torn out.');
  } else if (act === 'clear') {
    if (!quotes.length) return toast('The book is already empty.');
    if (!confirm('Start a new book? This removes every quote saved in this browser. Export first if you want to keep them.')) return;
    quotes = []; saveQuotes(quotes); pages.setQuotes(quotes); pages.refreshAll();
    await flipTo(0);
    showSpread(spread);
    toast('A fresh book.');
  }
});
ui.importFile.addEventListener('change', async () => {
  const file = ui.importFile.files[0];
  ui.importFile.value = '';
  if (!file) return;
  try {
    const added = await importQuotes(file);
    quotes = quotes.concat(added); saveQuotes(quotes); pages.setQuotes(quotes); pages.refreshAll();
    showSpread(spread);
    toast(`Imported ${added.length} quote${added.length === 1 ? '' : 's'}.`);
    flipTo(maxSpread());
  } catch (err) {
    toast(`Import failed: ${err.message}`);
  }
});

// ---------- voice ----------

let autoTimer = null;
function cancelAutoWrite() {
  if (!autoTimer) return;
  clearTimeout(autoTimer); autoTimer = null;
  ui.write.classList.remove('arming');
}

const voice = new Voice({
  onText(text, final) {
    if (!final) { ui.quote.value = text; autosize(); return; }
    const tidy = tidySpeech(text);
    const { text: body, author } = splitSpokenAuthor(tidy);
    ui.quote.value = body;
    if (author && !ui.author.value.trim()) ui.author.value = author;
    autosize();
    if (body.trim().length > 1 && !busy) {
      ui.write.classList.add('arming');
      autoTimer = setTimeout(() => { autoTimer = null; ui.write.classList.remove('arming'); ui.composer.requestSubmit(); }, 1600);
    }
  },
  onState(on) {
    ui.mic.setAttribute('aria-pressed', String(on));
    ui.composer.classList.toggle('is-listening', on);
  },
  onError(err) {
    const msg = {
      'not-allowed': 'Microphone is blocked. Allow it from the address bar, then try again.',
      'service-not-allowed': 'Microphone is blocked. Allow it from the address bar, then try again.',
      'network': 'Voice typing needs an internet connection.',
      'audio-capture': 'No microphone found.',
    }[err] || `Voice input stopped (${err}).`;
    toast(msg, 4500);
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
  else voice.start(ui.quote.value.trim());
});

// ---------- pointer: click pages to turn or focus ----------

const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let downAt = null;
function hitPage(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.intersectObjects([book.left, book.right], false)[0] || null;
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
  const isRight = hit.object === book.right;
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
      const u = hit.uv.x, isRight = hit.object === book.right;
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
  else if (e.key === '/') { e.preventDefault(); ui.quote.focus(); }
});

// Re-fit the framing on resize unless the reader has moved the camera themselves.
let userMoved = false;
controls.addEventListener('start', () => { userMoved = true; });
window.addEventListener('resize', () => {
  if (userMoved || camTween) return;
  const p = viewPose(currentView);
  camera.position.copy(p.pos); controls.target.copy(p.target);
});

// ---------- loop ----------

const timer = new THREE.Timer();
timer.connect(document);
function tick(time) {
  timer.update(time);
  const dt = Math.min(timer.getDelta(), 0.1);
  updateTurn(dt);
  updateCamera(dt);
  updatePen(dt);
  updateWriting(dt);
  controls.update();
  renderer.render(scene, camera);
}

// ---------- boot ----------

async function boot() {
  hands = await loadHands();
  pages = new PageStore(renderer, hands);
  pages.setQuotes(quotes);
  setHand(hands[hand] ? hand : 'script');
  spread = quotes.length ? Math.floor(quotes.length / 2) : 0; // open on the latest quote
  turn.target = spread;
  showSpread(spread);
  // start high above and settle into the overview
  const start = viewPose('overview');
  camera.position.copy(start.target).add(new THREE.Vector3(0.6, 5.2, 3.4));
  controls.target.copy(start.target);
  goView('overview', 2.4);
  renderer.setAnimationLoop(tick);
  requestAnimationFrame(() => ui.loader.classList.add('done'));
  window.__quoteBook = { writeQuote, skipWriting, flipTo, goView, get spread() { return spread; }, get quotes() { return quotes; }, writer, pen, camera, controls };
}

boot().catch((err) => {
  console.error(err);
  ui.loader.querySelector('.loader-sub').textContent = 'Could not open the book: ' + err.message;
});
