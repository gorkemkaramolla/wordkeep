// Provider chain with a small in-memory LRU. Runs in the service worker only.
import * as google from './providers/google.js';
import * as googleDict from './providers/google_dict.js';
import * as mymemory from './providers/mymemory.js';
import { cleanLines } from './util.js';

export const HARD_MAX_CHARS = 2000;
const TIMEOUT_MS = 6000;
const STAGGER_MS = 1500; // start the next provider early when the current one is slow
const CACHE_MAX = 100;

const providers = [google, googleDict, mymemory];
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
  const text = cleanLines(rawText);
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

/**
 * Staggered race: the first provider starts immediately; each next one starts when the
 * previous fails or after STAGGER_MS, whichever comes first. First success wins.
 */
function runChain(text, { to, from }) {
  return new Promise((resolve, reject) => {
    const started = new Array(providers.length).fill(false);
    let pending = 0, done = false, lastErr;
    const controllers = [];
    const finish = (result) => {
      done = true;
      for (const c of controllers) c.abort();
      resolve(result);
    };
    const start = (i) => {
      if (done || i >= providers.length || started[i]) return;
      started[i] = true;
      pending++;
      const p = providers[i];
      const ctl = new AbortController();
      controllers.push(ctl);
      const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
      p.translate(text, { to, from, signal: ctl.signal }).then(
        (r) => { clearTimeout(timer); if (!done) finish({ alternatives: [], ...r, provider: p.id, to }); },
        (e) => {
          clearTimeout(timer);
          pending--;
          lastErr = e;
          if (done) return;
          start(i + 1);
          if (pending === 0 && started.every(Boolean)) reject(new TranslateError(lastErr?.message || 'Translation unavailable', 'unavailable'));
        },
      );
      setTimeout(() => start(i + 1), STAGGER_MS);
    };
    start(0);
  });
}
