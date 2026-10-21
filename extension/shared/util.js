// Small pure helpers shared by the service worker and extension pages.

export const uuid = () =>
  (globalThis.crypto?.randomUUID?.() ??
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    }));

/** Collapse whitespace and trim. Keeps original casing. */
export const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Like clean, but keeps line breaks (one per non-empty line) so lists and paragraphs survive translation. */
export const cleanLines = (s) => String(s ?? '').split('\n').map(clean).filter(Boolean).join('\n');

/** Dedupe key: cleaned, lower-cased with locale-independent folding. */
export const normalize = (s) => clean(s).toLocaleLowerCase('en');

export const wordCount = (s) => (clean(s) ? clean(s).split(' ').length : 0);

/** "run" and "give up" are words; anything longer reads as a sentence/phrase. */
export const classify = (s) => (wordCount(s) <= 2 ? 'word' : 'sentence');

export const parseTags = (s) =>
  [...new Set(String(s ?? '').split(/[,;]/).map((t) => clean(t).toLowerCase()).filter(Boolean))];

export const formatDate = (ts, locale) => {
  try {
    return new Intl.DateTimeFormat(locale || undefined, { dateStyle: 'medium' }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleDateString();
  }
};

export const relativeTime = (ts, locale) => {
  const diff = Date.now() - ts;
  const rtf = new Intl.RelativeTimeFormat(locale || undefined, { numeric: 'auto' });
  const min = 60_000, hour = 3_600_000, day = 86_400_000;
  if (diff < hour) return rtf.format(-Math.round(diff / min), 'minute');
  if (diff < day) return rtf.format(-Math.round(diff / hour), 'hour');
  if (diff < 30 * day) return rtf.format(-Math.round(diff / day), 'day');
  return formatDate(ts, locale);
};

/** "in 3 hours", "tomorrow", "in 5 days" */
export const relativeFuture = (ts, locale) => {
  const diff = Math.max(0, ts - Date.now());
  const rtf = new Intl.RelativeTimeFormat(locale || undefined, { numeric: 'auto' });
  const min = 60_000, hour = 3_600_000, day = 86_400_000;
  if (diff < hour) return rtf.format(Math.max(1, Math.round(diff / min)), 'minute');
  if (diff < 22 * hour) return rtf.format(Math.round(diff / hour), 'hour');
  if (diff < 45 * day) return rtf.format(Math.max(1, Math.round(diff / day)), 'day');
  return rtf.format(Math.round(diff / (30 * day)), 'month');
};

/** RFC 4180 CSV with UTF-8 BOM so Excel renders non-ASCII correctly. */
export const toCsv = (rows, headers) => {
  const esc = (v) => {
    const s = v == null ? '' : Array.isArray(v) ? v.join(', ') : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(esc).join(',')];
  for (const r of rows) lines.push(headers.map((h) => esc(r[h])).join(','));
  return '﻿' + lines.join('\r\n');
};

export const truncate = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

export const debounce = (fn, ms) => {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
};
