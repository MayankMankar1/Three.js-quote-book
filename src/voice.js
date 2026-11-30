// Speech input via the Web Speech API (Chrome, Edge, Safari). Spoken punctuation
// like "comma" or "full stop" is turned into symbols.

const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);

export const voiceSupported = !!SR;

const SPOKEN = [
  [/\s*\b(new line|next line)\b\s*/gi, '\n'],
  [/\s*\bcomma\b/gi, ','],
  [/\s*\b(full stop|period)\b/gi, '.'],
  [/\s*\bquestion mark\b/gi, '?'],
  [/\s*\bexclamation (mark|point)\b/gi, '!'],
  [/\s*\bcolon\b/gi, ':'],
  [/\s*\bsemicolon\b/gi, ';'],
  [/\s*\b(dash|hyphen)\b\s*/gi, ' — '],
];

export function tidySpeech(text, lang = 'en') {
  if (lang === 'hi') {
    let h = text.replace(/[ \t]+/g, ' ').trim();
    if (h && !/[.?!\u0964\u0965"\u201D]$/.test(h)) h += '\u0964';
    return h;
  }
  let t = ` ${text} `;
  for (const [re, rep] of SPOKEN) t = t.replace(re, rep);
  t = t.replace(/[ \t]+/g, ' ').replace(/ ([,.?!:;])/g, '$1').trim();
  t = t.replace(/(^|[.?!]\s+|\n)([a-z])/g, (m, p, c) => p + c.toUpperCase());
  if (t && !/[.?!…"”]$/.test(t)) t += '.';
  return t;
}

// "<quote> quote by Steve Jobs my goal is to run a marathon" → { text, author, goal }
const GOAL_MARK = /[,.\u0964]?\s+(?:my goal is|my goal|goal is|mera goal hai|mera lakshya hai|मेरा लक्ष्य है|मेरा लक्ष्य|मेरा गोल है)\s+/i;
const AUTHOR_MARK = /[,.\u0964]?\s+(?:quote by|quoted by|said by|by author|author is)\s+/i;

function tidyName(raw) {
  let a = raw.trim().replace(/[.!?\u0964]+$/, '').replace(/^at\s+/i, '@');
  if (a.startsWith('@')) return a.replace(/\s+/g, '').toLowerCase();
  return a.replace(/\b([a-z])/g, (c) => c.toUpperCase());
}
const endPunct = (t) => (t && !/[.?!\u2026\u0964"\u201D]$/.test(t) ? t + (/[\u0900-\u097F]/.test(t) ? '\u0964' : '.') : t);

export function splitSpoken(text) {
  let body = text, goal = '', author = '';
  const g = body.search(GOAL_MARK);
  if (g > 0) {
    const m = body.slice(g).match(GOAL_MARK);
    goal = body.slice(g + m[0].length);
    body = body.slice(0, g);
  }
  for (const part of ['body', 'goal']) {
    const t = part === 'body' ? body : goal;
    const a = t.search(AUTHOR_MARK);
    if (a > 0 && !author) {
      const m = t.slice(a).match(AUTHOR_MARK);
      const name = t.slice(a + m[0].length);
      if (name.length >= 2 && name.length <= 40 && !/\n/.test(name)) {
        author = tidyName(name);
        if (part === 'body') body = t.slice(0, a); else goal = t.slice(0, a);
      }
    }
  }
  goal = goal.trim().replace(/[.!?\u0964]+$/, '');
  if (goal) goal = goal[0].toUpperCase() + goal.slice(1);
  return { text: endPunct(body.trim()), author, goal };
}

// kept for older callers
export function splitSpokenAuthor(text) { const r = splitSpoken(text); return { text: r.text, author: r.author }; }

export class Voice {
  constructor({ onText, onState, onError }) {
    this.onText = onText; this.onState = onState; this.onError = onError;
    this.listening = false;
    this.rec = null;
  }

  start(prefix = '', lang = 'en') {
    if (!SR || this.listening) return;
    const rec = this.rec = new SR();
    rec.lang = lang === 'hi' ? 'hi-IN' : (navigator.language && navigator.language.startsWith('en') ? navigator.language : 'en-IN');
    rec.continuous = true;
    rec.interimResults = true;
    let finalText = '';
    let silence = null;
    const resetSilence = () => {
      clearTimeout(silence);
      silence = setTimeout(() => this.stop(), 2600);
    };
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript + ' ';
        else interim += r[0].transcript;
      }
      this.onText((prefix ? prefix + ' ' : '') + (finalText + interim).trim(), false);
      resetSilence();
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      this.onError(e.error);
    };
    rec.onend = () => {
      clearTimeout(silence);
      const had = this.listening;
      this.listening = false;
      this.onState(false);
      if (had) this.onText((prefix ? prefix + ' ' : '') + finalText.trim(), true);
    };
    try {
      rec.start();
      this.listening = true;
      this.onState(true);
      silence = setTimeout(() => this.stop(), 8000);
    } catch (err) {
      this.onError(err.message || 'start-failed');
    }
  }

  stop() {
    if (this.rec && this.listening) this.rec.stop();
  }
}
