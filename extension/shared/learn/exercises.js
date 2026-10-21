// Exercise generation. Pure: entries in, plain serialisable exercise objects out.
// Rendering and answer collection live in the practice page; checking lives in grading.js.
import { normalizeAnswer } from './grading.js';

/* ---------- small utilities ---------- */

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rng = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const baseLang = (l) => String(l || '').toLowerCase().split('-')[0];
const lemmaOf = (e) => normalizeAnswer(e.info?.lemma || e.text);
const posOf = (e) => e.info?.pos || '';

/** Words of a sentence as tiles; trailing punctuation stays attached to its word. */
export function tokenize(text) {
  return String(text).trim().split(/\s+/).filter(Boolean);
}

/** Find `term` in `sentence` on word boundaries (Unicode aware). */
export function findSpan(sentence, term) {
  if (!sentence || !term) return null;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(term)}(?![\\p{L}\\p{N}])`, 'iu');
  const m = re.exec(sentence);
  if (!m) return null;
  return { before: sentence.slice(0, m.index), match: m[0], after: sentence.slice(m.index + m[0].length) };
}

const decodeEntities = (s) =>
  s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Dictionary example "his <b>ubiquitous</b> influence" → span with the bold part as the answer. */
export function exampleSpan(html) {
  const m = /^(.*?)<b>(.*?)<\/b>(.*)$/is.exec(String(html || ''));
  if (!m) return null;
  const strip = (s) => decodeEntities(s.replace(/<[^>]+>/g, ''));
  const match = strip(m[2]).trim();
  if (!match) return null;
  return { before: strip(m[1]), match, after: strip(m[3]) };
}

/** Sentence to use for a cloze: the learner's own context early on, a fresh example later. */
export function clozeSource(entry, { preferExample = false } = {}) {
  const own = entry.context ? findSpan(entry.context, entry.text) : null;
  const examples = (entry.info?.examples || []).map(exampleSpan).filter(Boolean);
  const fresh = examples.find((x) => normalizeAnswer(x.before + x.match + x.after) !== normalizeAnswer(entry.context || ''));
  if (preferExample && fresh) return { ...fresh, source: 'example' };
  if (own) return { ...own, source: 'context' };
  if (fresh) return { ...fresh, source: 'example' };
  return null;
}

/* ---------- distractors ---------- */

/**
 * Pick `n` plausible wrong options for `target` from the learner's own list.
 * field: 'translation' (meanings) or 'text' (terms).
 * Never a different form of the same word, never something that is also a valid meaning.
 */
export function pickDistractors(target, pool, field, rng = Math.random, n = 3) {
  const want = normalizeAnswer(target[field]);
  if (!want) return null;
  const targetLemma = lemmaOf(target);
  const tText = normalizeAnswer(target.text), tTrans = normalizeAnswer(target.translation);
  const tSenses = (target.info?.senses || []).map(normalizeAnswer);
  // never offer the term among meanings (or the meaning among terms), nor another valid sense
  const banned = new Set([want, tText, tTrans, ...tSenses]);
  const tLen = want.length;
  const scored = [];
  const seen = new Set();
  for (const e of pool) {
    if (e.id === target.id) continue;
    const v = normalizeAnswer(e[field]);
    if (!v || banned.has(v) || seen.has(v)) continue;
    if (lemmaOf(e) === targetLemma) continue;
    // the same concept saved in the other direction ("tanecikli" → "granular") is a sibling too
    const eText = normalizeAnswer(e.text), eTrans = normalizeAnswer(e.translation);
    if (eTrans === tText || eText === tTrans || tSenses.includes(eText)) continue;
    // avoid near-identical options ("uç nokta" vs "uç noktalar")
    if (Math.min(v.length, tLen) >= 3 && (v.includes(want) || want.includes(v))) continue;
    seen.add(v);
    let score = Math.abs(v.length - tLen) / Math.max(v.length, tLen, 1);
    if (e.type !== target.type) score += 2;
    if (posOf(e) && posOf(target) && posOf(e) !== posOf(target)) score += 0.6;
    score += rng() * 0.5;
    scored.push({ score, value: e[field] });
  }
  if (scored.length < n) return null;
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, n).map((x) => x.value);
}

function multipleChoice(correct, wrong, rng) {
  const options = shuffle([correct, ...wrong], rng);
  return { options, answerIndex: options.indexOf(correct) };
}

/* ---------- builders: each returns an exercise or null when it is not possible ---------- */

const accepted = (e) => [e.text, e.info?.lemma].filter(Boolean);

export const builders = {
  intro(e) {
    return { kind: 'intro', entryId: e.id };
  },

  mc_meaning(e, env) {
    if (e.type !== 'word') return null;
    const wrong = pickDistractors(e, env.pool, 'translation', env.rng);
    if (!wrong) return null;
    return { kind: 'mc_meaning', entryId: e.id, ...multipleChoice(e.translation, wrong, env.rng) };
  },

  mc_term(e, env) {
    if (e.type !== 'word') return null;
    const wrong = pickDistractors(e, env.pool, 'text', env.rng);
    if (!wrong) return null;
    return { kind: 'mc_term', entryId: e.id, ...multipleChoice(e.text, wrong, env.rng) };
  },

  mc_sentence(e, env) {
    if (e.type !== 'sentence') return null;
    const wrong = pickDistractors(e, env.pool.filter((x) => x.type === 'sentence'), 'translation', env.rng);
    if (!wrong) return null;
    return { kind: 'mc_sentence', entryId: e.id, ...multipleChoice(e.translation, wrong, env.rng) };
  },

  cloze_mc(e, env) {
    if (e.type !== 'word') return null;
    const span = clozeSource(e, { preferExample: env.preferExample });
    if (!span) return null;
    const wrong = pickDistractors(e, env.pool, 'text', env.rng);
    if (!wrong) return null;
    // keep the sentence's casing on the options so capitalisation does not give it away
    const fit = (w) => (/^\p{Lu}/u.test(span.match) ? w.charAt(0).toUpperCase() + w.slice(1) : w.toLowerCase());
    const correct = span.match;
    return { kind: 'cloze_mc', entryId: e.id, sentence: { before: span.before, after: span.after, source: span.source }, ...multipleChoice(correct, wrong.map(fit), env.rng) };
  },

  cloze_type(e, env) {
    if (e.type !== 'word') return null;
    const span = clozeSource(e, { preferExample: env.preferExample });
    if (!span) return null;
    return {
      kind: 'cloze_type', entryId: e.id,
      sentence: { before: span.before, after: span.after, source: span.source },
      accepted: [span.match], near: accepted(e).filter((x) => normalizeAnswer(x) !== normalizeAnswer(span.match)),
      hint: span.match,
    };
  },

  type_term(e) {
    if (e.type !== 'word' || !e.translation) return null;
    return { kind: 'type_term', entryId: e.id, accepted: accepted(e), near: [], hint: e.text };
  },

  definition_mc(e, env) {
    const def = e.info?.definitions?.[0]?.text;
    if (e.type !== 'word' || !def) return null;
    // the definition must not contain the word itself
    if (findSpan(def, e.text) || (e.info?.lemma && findSpan(def, e.info.lemma))) return null;
    const wrong = pickDistractors(e, env.pool, 'text', env.rng);
    if (!wrong) return null;
    return { kind: 'definition_mc', entryId: e.id, definition: def, ...multipleChoice(e.text, wrong, env.rng) };
  },

  listen_mc(e, env) {
    if (e.type !== 'word' || !env.canSpeak(e)) return null;
    const wrong = pickDistractors(e, env.pool, 'translation', env.rng);
    if (!wrong) return null;
    return { kind: 'listen_mc', entryId: e.id, ...multipleChoice(e.translation, wrong, env.rng) };
  },

  listen_type(e, env) {
    if (e.type !== 'word' || !env.canSpeak(e)) return null;
    return { kind: 'listen_type', entryId: e.id, accepted: accepted(e), near: [], hint: e.text };
  },

  build_sentence(e, env) {
    if (e.type !== 'sentence') return null;
    const tokens = tokenize(e.text);
    if (tokens.length < 3 || tokens.length > 14) return null;
    const own = new Set(tokens.map(normalizeAnswer));
    const extra = shuffle(
      env.pool.filter((x) => x.id !== e.id).flatMap((x) => tokenize(x.text)).filter((w) => w.length > 2 && !own.has(normalizeAnswer(w))),
      env.rng,
    ).filter((w, i, a) => a.findIndex((y) => normalizeAnswer(y) === normalizeAnswer(w)) === i).slice(0, 2);
    return { kind: 'build_sentence', entryId: e.id, tokens, bank: shuffle([...tokens, ...extra], env.rng) };
  },

  flash(e) {
    return { kind: 'flash', entryId: e.id };
  },
};

/** Several weak items at once as a tap-to-match round. */
export function buildMatch(entries, rng = Math.random) {
  const usable = [];
  const seenL = new Set(), seenR = new Set();
  for (const e of entries) {
    const l = normalizeAnswer(e.text), r = normalizeAnswer(e.translation);
    if (!l || !r || seenL.has(l) || seenR.has(r)) continue;
    seenL.add(l); seenR.add(r);
    usable.push(e);
  }
  if (usable.length < 3) return null;
  const pairs = usable.slice(0, 5).map((e) => ({ entryId: e.id, left: e.text, right: e.translation }));
  return { kind: 'match', entryIds: pairs.map((p) => p.entryId), left: shuffle(pairs.map((p) => ({ entryId: p.entryId, label: p.left })), rng), right: shuffle(pairs.map((p) => ({ entryId: p.entryId, label: p.right })), rng) };
}

/* ---------- choosing what to ask ---------- */

const WORD_LADDER = {
  first: ['mc_meaning'],
  weak: ['mc_meaning', 'mc_term', 'listen_mc'],
  building: ['cloze_mc', 'mc_term', 'definition_mc', 'listen_mc', 'mc_meaning'],
  solid: ['cloze_type', 'type_term', 'listen_type', 'cloze_mc'],
  strong: ['type_term', 'cloze_type', 'listen_type'],
};
const SENTENCE_LADDER = { first: ['mc_sentence'], weak: ['mc_sentence'], building: ['mc_sentence', 'build_sentence'], solid: ['build_sentence', 'mc_sentence'], strong: ['build_sentence', 'mc_sentence'] };

/** Which rung of the difficulty ladder an item is on. */
export function rungOf(srs, { easier = false } = {}) {
  if (!srs) return 'first';
  if (easier || srs.state !== 'review') return 'weak';
  if (srs.s < 2) return 'weak';
  if (srs.s < 7) return 'building';
  if (srs.s < 21) return 'solid';
  return 'strong';
}

/**
 * Build the exercise for one item.
 * env: { pool, rng, canSpeak(entry), recentKinds: string[] }
 */
export function exerciseFor(entry, env, { easier = false } = {}) {
  const rung = rungOf(entry.srs, { easier });
  const ladder = (entry.type === 'sentence' ? SENTENCE_LADDER : WORD_LADDER)[rung];
  // first listed kinds are the rung's main exercise; vary, but avoid repeating the last two kinds
  const recent = new Set((env.recentKinds || []).slice(-2));
  const ordered = shuffle(ladder, env.rng).sort((a, b) => (recent.has(a) ? 1 : 0) - (recent.has(b) ? 1 : 0));
  const local = { ...env, preferExample: rung === 'strong' };
  for (const kind of ordered) {
    const ex = builders[kind](entry, local);
    if (ex) return ex;
  }
  // nothing fits (tiny list, no context, no voice): fall back through the easy kinds
  for (const kind of ['mc_meaning', 'mc_sentence', 'type_term']) {
    if (rung === 'first' && kind === 'type_term') continue;
    const ex = builders[kind](entry, local);
    if (ex) return ex;
  }
  return builders.flash(entry);
}

export { baseLang };
