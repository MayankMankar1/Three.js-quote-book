// Admin mode: unlocked with the key printed by supabase/002_admin_and_edits.sql.
// The key is stored only in this browser; every action is checked by the database.

import { admin as api } from './backend.js';

const KEY = 'quote-book:admin-key';
const $ = (s) => document.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * ctx: { toast, goToPage(n), currentPage(), onHidden(n), onRestored(row), onErased(n) }
 */
export function setupAdmin(ctx) {
  const login = $('#adminLogin'), panel = $('#adminPanel');
  const keyInput = $('#adminKeyInput'), pageInput = $('#adminPageInput'), preview = $('#adminPreview');
  const reportedEl = $('#adminReported'), hiddenEl = $('#adminHidden');
  let key = null;
  try { key = localStorage.getItem(KEY); } catch {}

  const setUnlocked = (on) => document.body.classList.toggle('is-admin', on);

  async function verifyStored() {
    if (!key) return;
    try {
      if (await api.check(key)) setUnlocked(true);
      else { forget(); }
    } catch { /* offline: keep the key, try again later */ setUnlocked(true); }
  }

  function forget() {
    key = null;
    try { localStorage.removeItem(KEY); } catch {}
    setUnlocked(false);
  }

  function open() {
    if (key && document.body.classList.contains('is-admin')) openPanel();
    else { keyInput.value = ''; login.showModal(); keyInput.focus(); }
  }

  $('#adminLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const k = keyInput.value.trim();
    try {
      if (!(await api.check(k))) return ctx.toast('That admin key isn’t right.');
      key = k;
      try { localStorage.setItem(KEY, k); } catch {}
      setUnlocked(true);
      login.close();
      ctx.toast('Admin unlocked on this browser.');
      openPanel();
    } catch (err) { ctx.toast(err.message); }
  });

  async function openPanel() {
    pageInput.value = String(ctx.currentPage() || '');
    panel.showModal();
    loadPreview();
    refreshLists();
  }

  async function loadPreview() {
    const n = parseInt(pageInput.value, 10);
    if (!n) { preview.innerHTML = '<span class="muted">Type a page number.</span>'; return; }
    try {
      const p = await api.getPage(key, n);
      if (!p) { preview.innerHTML = `<span class="muted">Page ${n} hasn’t been written.</span>`; return; }
      preview.innerHTML = `<div class="q">“${esc(p.quote)}”</div>` +
        (p.goal ? `<div class="g">Goal: ${esc(p.goal)}</div>` : '') +
        `<div class="m">${p.author ? '— ' + esc(p.author) + ' · ' : ''}${p.hidden ? '<b>torn out</b>' : 'visible'}${p.edited_at ? ' · edited' : ''}</div>`;
    } catch (err) { preview.innerHTML = `<span class="muted">${esc(err.message)}</span>`; }
  }

  async function refreshLists() {
    try {
      const o = await api.overview(key);
      reportedEl.innerHTML = o.reported.length ? o.reported.map((r) => row(r, `${r.networks} network${r.networks === 1 ? '' : 's'}`)).join('') : '<div class="muted">No reports.</div>';
      hiddenEl.innerHTML = o.hidden.length ? o.hidden.map((r) => row({ ...r, hidden: true }, '')).join('') : '<div class="muted">No torn-out pages.</div>';
    } catch (err) {
      if (err.code === 'not_admin') { forget(); panel.close(); ctx.toast('Admin key no longer works — it was probably replaced.'); }
      else reportedEl.innerHTML = `<div class="muted">${esc(err.message)}</div>`;
    }
  }

  function row(r, note) {
    return `<div class="admin-row">
      <b>p.${r.page_no}</b>
      <span class="t">“${esc(r.quote)}”${r.author ? ' — ' + esc(r.author) : ''}</span>
      ${note ? `<em>${note}</em>` : ''}
      <button class="ghost" data-a="go" data-p="${r.page_no}">Go</button>
      <button class="ghost" data-a="${r.hidden ? 'restore' : 'hide'}" data-p="${r.page_no}">${r.hidden ? 'Restore' : 'Tear out'}</button>
      <button class="ghost danger" data-a="erase" data-p="${r.page_no}">Erase</button>
    </div>`;
  }

  async function act(a, n) {
    if (!n) return ctx.toast('Type a page number first.');
    try {
      if (a === 'go') { panel.close(); ctx.goToPage(n); return; }
      if (a === 'hide') { await api.setHidden(key, n, true); ctx.onHidden(n); ctx.toast(`Page ${n} torn out.`); }
      if (a === 'restore') { await api.setHidden(key, n, false); ctx.onRestored(await api.getPage(key, n)); ctx.toast(`Page ${n} restored.`); }
      if (a === 'erase') {
        if (!confirm(`Erase page ${n} forever? Its words are deleted from the database and can’t be restored.`)) return;
        await api.erase(key, n); ctx.onErased(n); ctx.toast(`Page ${n} erased.`);
      }
      if (String(n) === pageInput.value) loadPreview();
      refreshLists();
    } catch (err) {
      if (err.code === 'not_admin') { forget(); panel.close(); }
      ctx.toast(err.message);
    }
  }

  panel.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (b) act(b.dataset.a, parseInt(b.dataset.p || pageInput.value, 10));
    if (e.target === panel || e.target.closest('[data-close]')) panel.close();
  });
  login.addEventListener('click', (e) => { if (e.target === login || e.target.closest('[data-close]')) login.close(); });
  let t;
  pageInput.addEventListener('input', () => { clearTimeout(t); t = setTimeout(loadPreview, 250); });
  $('#adminLock').addEventListener('click', () => { forget(); panel.close(); ctx.toast('Admin locked on this browser.'); });

  verifyStored();
  return { open };
}
