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

const base = (lang) => String(lang || '').toLowerCase().split('-')[0];

/**
 * Translate into `to`. If the provider detects that the text is already in `to`
 * and a different `secondary` language is configured, translate into that instead,
 * so a Turkish reader can also look up Turkish text in English.
 */
export async function translate(rawText, { to = 'tr', secondary = '', from = 'auto' } = {}) {
  const text = clean(rawText);
  if (!text) throw new TranslateError('Nothing to translate', 'empty');
  if (text.length > HARD_MAX_CHARS) throw new TranslateError('Selection too long', 'too_long');

  const key = `${from}>${to}|${secondary}:${text}`;
  if (cache.has(key)) {
    const hit = cache.get(key);
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }

  let result = await runChain(text, { to, from });
  if (secondary && base(secondary) !== base(to) && result.detectedLang && base(result.detectedLang) === base(to)) {
    try {
      result = { ...(await runChain(text, { to: secondary, from: result.detectedLang })), redirected: true };
    } catch {
      /* keep the first result */
    }
  }
  cache.set(key, result);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return result;
}

async function runChain(text, { to, from }) {
  let lastErr;
  for (const p of providers) {
    try {
      const { translation, detectedLang } = await p.translate(text, {
        to,
        from,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return { translation, detectedLang, provider: p.id, to };
    } catch (e) {
      lastErr = e;
    }
  }
  throw new TranslateError(lastErr?.message || 'Translation unavailable', 'unavailable');
}
