// Quotes live in localStorage, one entry per page.

const KEY = 'quote-book:v1';

export function loadQuotes() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) || '{}');
    return Array.isArray(data.quotes) ? data.quotes.filter((q) => q && typeof q.text === 'string') : [];
  } catch {
    return [];
  }
}

export function saveQuotes(quotes) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: 1, quotes }));
    return true;
  } catch {
    return false;
  }
}

export function newQuote({ text, author, hand }) {
  const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);
  return { id, text: text.trim(), author: author.trim(), hand, date: new Date().toISOString() };
}

export function exportQuotes(quotes) {
  const blob = new Blob([JSON.stringify({ version: 1, quotes }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `quote-book-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export async function importQuotes(file) {
  const data = JSON.parse(await file.text());
  const list = Array.isArray(data) ? data : data.quotes;
  if (!Array.isArray(list)) throw new Error('No quotes found in that file');
  return list
    .filter((q) => q && typeof q.text === 'string' && q.text.trim())
    .map((q) => ({
      id: q.id || String(Math.random()).slice(2),
      text: q.text, author: q.author || '', hand: q.hand || 'script',
      date: q.date || new Date().toISOString(),
    }));
}
