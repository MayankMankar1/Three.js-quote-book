// Talks to the shared book in Supabase.
// Reads and writes use plain fetch against the REST API. Live updates use
// supabase-js Realtime (loaded on demand); if that fails we fall back to polling.

export const SUPABASE_URL = 'https://psyjazvvgeipgawbpjhi.supabase.co';
// Publishable key: designed to be public. Visitors can only read pages and call
// the write_page / report_page functions — see supabase/setup.sql.
export const SUPABASE_KEY = 'sb_publishable_AxCKFmWTtMz7jbYUkIr-Dg_MyxEYcNC';
const REALTIME_MODULE = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const headers = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
const PAGE_FIELDS = 'page_no,quote,goal,author,hand,lang,created_at,edited_at';

export class BookError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const MESSAGES = {
  already_wrote: 'You’ve already written a page in this book — it’s one page each.',
  too_many_from_network: 'A few pages were already written from your network today. Try again tomorrow.',
  no_links: 'Links can’t go in the book — just the words.',
  blocked_words: 'Let’s keep the book kind — please rephrase that.',
  quote_too_short: 'Write a little more first.',
  quote_too_long: 'That’s a bit long — keep it under 280 characters.',
  book_full: 'The book is full — all 500 pages are written.',
  bad_device: 'Something went wrong with this browser. Reload and try again.',
  network: 'Couldn’t reach the book. Check your connection and try again.',
};
export const messageFor = (code) => MESSAGES[code] || 'Something went wrong. Try again in a moment.';

export function deviceId() {
  try {
    let id = localStorage.getItem('quote-book:device');
    if (!id || !/^[A-Za-z0-9-]{16,64}$/.test(id)) {
      id = (crypto.randomUUID && crypto.randomUUID()) || Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('quote-book:device', id);
    }
    return id;
  } catch {
    // storage blocked: fall back to a per-session id
    window.__qbDevice ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    return window.__qbDevice;
  }
}

async function call(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(SUPABASE_URL + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new BookError('network', messageFor('network'));
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const code = (data && data.message) || 'unknown';
    throw new BookError(code, messageFor(code));
  }
  return data;
}

export function fetchPages(after = 0) {
  return call(`/rest/v1/pages?select=${PAGE_FIELDS}&page_no=gt.${after}&order=page_no.asc&limit=600`);
}

export function bookStatus() {
  return call('/rest/v1/rpc/book_status', { method: 'POST', body: { p_device: deviceId() } });
}

export function writePage({ quote, goal, author, hand }) {
  return call('/rest/v1/rpc/write_page', {
    method: 'POST',
    body: { p_quote: quote, p_goal: goal || null, p_author: author || null, p_hand: hand, p_device: deviceId() },
  });
}

export function editMyPage({ quote, goal, author, hand }) {
  return call('/rest/v1/rpc/edit_my_page', {
    method: 'POST',
    body: { p_device: deviceId(), p_quote: quote, p_goal: goal || null, p_author: author || null, p_hand: hand },
  });
}

export function fetchPagesIn(list) {
  if (!list.length) return Promise.resolve([]);
  return call(`/rest/v1/pages?select=${PAGE_FIELDS}&page_no=in.(${list.map(Number).join(',')})&order=page_no.asc`);
}

export function fetchEditedSince(iso) {
  return call(`/rest/v1/pages?select=${PAGE_FIELDS}&edited_at=gt.${encodeURIComponent(iso)}&order=page_no.asc`);
}

// ---- admin (every call carries the admin key; checked in the database) ----
export const admin = {
  check: (key) => call('/rest/v1/rpc/admin_check', { method: 'POST', body: { p_key: key } }),
  setHidden: (key, page, hidden) => call('/rest/v1/rpc/admin_set_hidden', { method: 'POST', body: { p_key: key, p_page: page, p_hidden: hidden } }),
  erase: (key, page) => call('/rest/v1/rpc/admin_erase', { method: 'POST', body: { p_key: key, p_page: page } }),
  getPage: (key, page) => call('/rest/v1/rpc/admin_get_page', { method: 'POST', body: { p_key: key, p_page: page } }),
  overview: (key) => call('/rest/v1/rpc/admin_overview', { method: 'POST', body: { p_key: key } }),
};

export function reportPage(pageNo) {
  return call('/rest/v1/rpc/report_page', { method: 'POST', body: { p_page: pageNo, p_device: deviceId() } });
}

/**
 * Keep the book in sync. onRow(row) is called for every page written or edited
 * by anyone (Realtime); onStatus(status) gets book_status on every poll, so the
 * app can catch up on missed pages, edits and torn-out pages.
 */
export function subscribePages({ onRow, onStatus }) {
  let stopped = false;
  let channel = null, client = null;

  const poll = async () => {
    if (stopped) return;
    try { await onStatus(await bookStatus()); } catch { /* offline: try again next tick */ }
  };
  let pollTimer = setInterval(poll, 45000);
  const fallback = () => { clearInterval(pollTimer); pollTimer = setInterval(poll, 15000); };

  (async () => {
    try {
      const { createClient } = await import(REALTIME_MODULE);
      if (stopped) return;
      client = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });
      channel = client
        .channel('pages-live')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'pages' }, (p) => onRow(p.new))
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pages' }, (p) => onRow(p.new))
        .subscribe((status) => { if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') fallback(); });
    } catch {
      fallback();
    }
  })();

  const onVisible = () => { if (document.visibilityState === 'visible') poll(); };
  document.addEventListener('visibilitychange', onVisible);

  return () => {
    stopped = true;
    clearInterval(pollTimer);
    document.removeEventListener('visibilitychange', onVisible);
    if (channel && client) client.removeChannel(channel);
  };
}
