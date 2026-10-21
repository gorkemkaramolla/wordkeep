// Dictionary enrichment for saved words: part of speech, base form, pronunciation,
// definitions, example sentences, synonyms and alternative senses.
// The response of the translate endpoint carries all of this when asked with extra `dt` flags.

const ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const FLAGS = ['t', 'bd', 'md', 'ex', 'rm', 'ss'];

const arr = (x) => (Array.isArray(x) ? x : []);
const str = (x) => (typeof x === 'string' ? x.trim() : '');
const uniq = (list, n) => {
  const out = [], seen = new Set();
  for (const v of list) {
    const k = v.toLowerCase();
    if (!v || seen.has(k)) continue;
    seen.add(k);
    out.push(v);
    if (out.length >= n) break;
  }
  return out;
};

/** Pure parser for the translate response (array form). */
export function parseEnrichment(json) {
  const segments = arr(json?.[0]);
  const translation = segments.map((s) => str(arr(s)[0])).join('').trim();
  const phonetic = segments.map((s) => str(arr(s)[3])).find((p, i) => p && arr(segments[i])[0] == null) || '';

  const dict = arr(json?.[1]);
  const syn = arr(json?.[11]);
  const defs = arr(json?.[12]);
  const ex = arr(json?.[13]);

  const pos = str(arr(dict[0])[0]) || str(arr(defs[0])[0]) || str(arr(syn[0])[0]);
  const lemma = str(arr(defs[0])[2]) || str(arr(dict[0])[3]) || str(arr(syn[0])[2]);

  const senses = uniq(dict.flatMap((d) => arr(arr(d)[1]).map(str)), 8);
  const definitions = defs.flatMap((d) => {
    const p = str(arr(d)[0]);
    return arr(arr(d)[1]).map((x) => ({ pos: p, text: str(arr(x)[0]), example: str(arr(x)[2]) }));
  }).filter((d) => d.text).slice(0, 3);
  const synonyms = uniq(syn.flatMap((s) => arr(arr(s)[1]).flatMap((g) => arr(arr(g)[0]).map(str))), 8);
  const examples = uniq(arr(ex[0]).map((x) => str(arr(x)[0])), 4);

  return {
    translation,
    detectedLang: str(json?.[2]),
    info: { pos, lemma, phonetic, senses, definitions, examples, synonyms, fetchedAt: 0 },
  };
}

/** Fetch and parse. Throws on network or HTTP errors (status is attached for backoff). */
export async function fetchEnrichment(text, { from = 'auto', to = 'tr', signal } = {}) {
  const url = new URL(ENDPOINT);
  url.searchParams.set('client', 'gtx');
  url.searchParams.set('sl', from || 'auto');
  url.searchParams.set('tl', to);
  for (const f of FLAGS) url.searchParams.append('dt', f);
  url.searchParams.set('q', text);
  const res = await fetch(url, { signal });
  if (!res.ok) {
    const err = new Error(`enrich ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const parsed = parseEnrichment(await res.json());
  parsed.info.fetchedAt = Date.now();
  return parsed;
}

/** Cheap guess used only when no detection is available (old entries). */
export function guessLang(text) {
  if (/[çğıöşüİ]/i.test(text)) return 'tr';
  if (/[؀-ۿ]/.test(text)) return 'ar';
  if (/[぀-ヿ]/.test(text)) return 'ja';
  if (/[가-힯]/.test(text)) return 'ko';
  if (/[一-鿿]/.test(text)) return 'zh';
  if (/[Ѐ-ӿ]/.test(text)) return 'ru';
  return 'en';
}
