// Which surface forms of a saved word to recognise on a page. Pure.
import { normalize } from '../util.js';

const VOWEL = /[aeiou]/;

/** Regular English inflections of a lower-cased base form. */
export function inflect(w) {
  const out = new Set([w]);
  if (w.length < 3 || !/^[a-z]+$/.test(w)) return out;
  const last = w.at(-1);
  if (/(s|x|z|ch|sh)$/.test(w)) out.add(w + 'es');
  else if (last === 'y' && !VOWEL.test(w.at(-2))) { out.add(w.slice(0, -1) + 'ies'); out.add(w.slice(0, -1) + 'ied'); }
  else out.add(w + 's');
  if (last === 'e') {
    out.add(w + 'd');
    if (!w.endsWith('ee')) out.add(w.slice(0, -1) + 'ing');
    else out.add(w + 'ing');
  } else if (last === 'y') {
    out.add(w + 'ing');
    if (VOWEL.test(w.at(-2))) out.add(w + 'ed');
  } else {
    out.add(w + 'ed');
    out.add(w + 'ing');
    // stop → stopped; short words ending consonant-vowel-consonant double the consonant
    if (w.length <= 4 && /[^aeiou][aeiou][bdgklmnprt]$/.test(w)) { out.add(w + last + 'ed'); out.add(w + last + 'ing'); }
  }
  return out;
}

const isEnglish = (e) => (e.srcLang ? /^en\b/i.test(e.srcLang) : /^[a-z' -]+$/i.test(e.text || ''));

/**
 * Lower-cased forms of an entry to look for in page text: the saved text, its dictionary
 * base form, and regular inflections of the base form. Sentences are not matched.
 */
export function formsOf(entry) {
  if (entry.type !== 'word') return [];
  const base = normalize(entry.text);
  if (!base) return [];
  const forms = new Set([base]);
  if (isEnglish(entry)) {
    const lemma = normalize(entry.info?.lemma) || base;
    const [head, ...rest] = lemma.split(' ');
    const tail = rest.length ? ' ' + rest.join(' ') : '';
    for (const f of inflect(head)) forms.add(f + tail); // "give up" → "gives up", "giving up"
  }
  return [...forms];
}
