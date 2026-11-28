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

export function tidySpeech(text) {
  let t = ` ${text} `;
  for (const [re, rep] of SPOKEN) t = t.replace(re, rep);
  t = t.replace(/[ \t]+/g, ' ').replace(/ ([,.?!:;])/g, '$1').trim();
  t = t.replace(/(^|[.?!]\s+|\n)([a-z])/g, (m, p, c) => p + c.toUpperCase());
  if (t && !/[.?!…"”]$/.test(t)) t += '.';
  return t;
}

// "... quote by Steve Jobs" / "... said by @naval" → { text, author }
export function splitSpokenAuthor(text) {
  const m = text.match(/^([\s\S]*?)[,.]?\s+(?:quote by|quoted by|said by|by author|author is)\s+([^\n]{2,40}?)[.!?]?$/i);
  if (!m) return { text, author: '' };
  let author = m[2].trim().replace(/^at\s+/i, '@');
  author = author.replace(/\b([a-z])/g, (c) => c.toUpperCase());
  if (author.startsWith('@')) author = author.replace(/\s+/g, '').toLowerCase();
  let body = m[1].trim();
  if (body && !/[.?!…"”]$/.test(body)) body += '.';
  return { text: body, author };
}

export class Voice {
  constructor({ onText, onState, onError }) {
    this.onText = onText; this.onState = onState; this.onError = onError;
    this.listening = false;
    this.rec = null;
  }

  start(prefix = '') {
    if (!SR || this.listening) return;
    const rec = this.rec = new SR();
    const lang = navigator.language && navigator.language.startsWith('en') ? navigator.language : 'en-US';
    rec.lang = lang;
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
