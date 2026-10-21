// Provider chain with a small in-memory LRU. Runs in the service worker only.
import * as google from './providers/google.js';
import * as mymemory from './providers/mymemory.js';
import { clean } from './util.js';

export const HARD_MAX_CHARS = 2000;
const TIMEOUT_MS = 8000;
const CACHE_MAX = 100;

const providers = [google, mymemory];
const cache = new Map(); // key -> result; Map keeps insertion order for LRU eviction

export class TranslateError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code; // 'empty' | 'too_long' | 'unavailable'
  }
}

export async function translate(rawText, { to = 'tr', from = 'auto' } = {}) {
  const text = clean(rawText);
  if (!text) throw new TranslateError('Nothing to translate', 'empty');
  if (text.length > HARD_MAX_CHARS) throw new TranslateError('Selection too long', 'too_long');

  const key = `${from}>${to}:${text}`;
  if (cache.has(key)) {
    const hit = cache.get(key);
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }

  let lastErr;
  for (const p of providers) {
    try {
      const { translation, detectedLang } = await p.translate(text, {
        to,
        from,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const result = { translation, detectedLang, provider: p.id };
      cache.set(key, result);
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      return result;
    } catch (e) {
      lastErr = e;
    }
  }
  throw new TranslateError(lastErr?.message || 'Translation unavailable', 'unavailable');
}
