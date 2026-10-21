// Answer checking and grade mapping. Pure.
import { GRADE } from './fsrs.js';

/** Lower-case, NFC, straight quotes, collapsed spaces, no surrounding punctuation. */
export function normalizeAnswer(s) {
  return String(s ?? '')
    .normalize('NFC')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―]/g, '-')
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'.,;:!?¿¡()[\]{}«»…-]+|[\s"'.,;:!?¿¡()[\]{}«»…-]+$/g, '')
    .trim();
}

/** Remove diacritics, including Turkish dotless ı and Germanic ß, for lenient matching. */
export function foldAccents(s) {
  return s
    .replace(/ı/g, 'i').replace(/İ/g, 'i').replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/œ/g, 'oe')
    .normalize('NFD').replace(/\p{M}+/gu, '');
}

/** Edit distance where swapping two adjacent letters counts as one edit (OSA). */
export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => {
    const row = new Array(n + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[m][n];
}

const typoBudget = (len) => (len <= 3 ? 0 : len <= 7 ? 1 : 2);

/**
 * Compare a typed answer with the expected ones.
 * `accepted` lists every string that counts as fully right (e.g. the saved form and its lemma).
 * Returns { verdict: 'exact' | 'accent' | 'typo' | 'wrong', closest }.
 */
export function checkTyped(input, accepted) {
  const given = normalizeAnswer(input);
  const options = [...new Set(accepted.map(normalizeAnswer).filter(Boolean))];
  if (!given) return { verdict: 'wrong', closest: options[0] || '' };
  if (options.includes(given)) return { verdict: 'exact', closest: given };
  const folded = foldAccents(given);
  const acc = options.find((o) => foldAccents(o) === folded);
  if (acc) return { verdict: 'accent', closest: acc };
  let best = null, bestD = Infinity;
  for (const o of options) {
    const d = levenshtein(folded, foldAccents(o));
    if (d < bestD) { bestD = d; best = o; }
  }
  if (best && bestD <= typoBudget(best.length)) return { verdict: 'typo', closest: best };
  return { verdict: 'wrong', closest: options[0] || '' };
}

/** Sentence tiles: compare ignoring case and punctuation. */
export function checkTiles(chosen, answerTokens) {
  const norm = (arr) => arr.map((t) => normalizeAnswer(t)).filter(Boolean).join(' ');
  return norm(chosen) === norm(answerTokens);
}

/**
 * Map an exercise outcome to an FSRS grade.
 * outcome: { correct, verdict?, hints?, ms?, kind, length? }
 */
export function gradeOf({ correct, verdict, hints = 0, ms = 0, kind, length = 6 }) {
  if (!correct) return GRADE.AGAIN;
  if (hints > 0 || verdict === 'typo' || verdict === 'accent') return GRADE.HARD;
  const recall = kind === 'type_term' || kind === 'cloze_type' || kind === 'listen_type';
  if (recall && verdict === 'exact' && ms > 0 && ms <= 2500 + 220 * length) return GRADE.EASY;
  return GRADE.GOOD;
}
