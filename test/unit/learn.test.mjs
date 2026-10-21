import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAnswer, foldAccents, levenshtein, checkTyped, checkTiles, gradeOf } from '../../extension/shared/learn/grading.js';
import { mulberry32, findSpan, exampleSpan, clozeSource, pickDistractors, builders, exerciseFor, buildMatch, rungOf, tokenize } from '../../extension/shared/learn/exercises.js';
import { planSession, dayKey, addDays, streak, dueItems, nextDue, stageCounts } from '../../extension/shared/learn/session.js';
import { createScheduler, GRADE } from '../../extension/shared/learn/fsrs.js';

const DAY = 86_400_000;
const NOW = new Date(2026, 9, 21, 14).getTime();
const fsrs = createScheduler({ fuzz: false });

let n = 0;
const word = (text, translation, extra = {}) => ({ id: `w${++n}`, text, translation, type: 'word', status: 'learning', seenCount: 1, createdAt: NOW - n * 1000, context: '', srs: null, ...extra });
const sentence = (text, translation, extra = {}) => ({ ...word(text, translation, extra), type: 'sentence' });

const pool = [
  word('granular', 'granüler', { context: 'Caching resources in a very granular fashion.', info: { pos: 'adjective', lemma: 'granular', senses: ['tanecikli', 'taneli'], examples: ['a <b>granular</b> database'], definitions: [{ text: 'resembling or consisting of small grains or particles.' }] } }),
  word('endpoints', 'uç noktalar', { context: 'A key is never sent to these endpoints.', info: { pos: 'noun', lemma: 'endpoint' } }),
  word('ubiquitous', 'her yerde bulunan', { info: { pos: 'adjective', lemma: 'ubiquitous' } }),
  word('borrow', 'ödünç almak', { info: { pos: 'verb', lemma: 'borrow' } }),
  word('intercept', 'yakalamak', { info: { pos: 'verb', lemma: 'intercept' } }),
  word('tanecikli', 'granular'), // a sense of the first word must never be its distractor
  word('endpoint', 'uç nokta', { info: { pos: 'noun', lemma: 'endpoint' } }), // sibling form
  word('thread', 'iş parçacığı', { info: { pos: 'noun', lemma: 'thread' } }),
];

/* ---------- grading ---------- */

test('normalizeAnswer strips punctuation, quotes and case', () => {
  assert.equal(normalizeAnswer('  “Granular.” '), 'granular');
  assert.equal(normalizeAnswer('don’t'), "don't");
});

test('foldAccents handles Turkish letters', () => {
  assert.equal(foldAccents('ödünç ığdır'), 'odunc igdir');
});

test('levenshtein counts a swap as one edit', () => {
  assert.equal(levenshtein('granular', 'garnular'), 1);
  assert.equal(levenshtein('abc', 'abc'), 0);
  assert.equal(levenshtein('kitten', 'sitting'), 3);
});

test('checkTyped: exact, accent, typo and wrong', () => {
  assert.equal(checkTyped('Granular', ['granular']).verdict, 'exact');
  assert.equal(checkTyped('odunc', ['ödünç']).verdict, 'accent');
  assert.equal(checkTyped('granlar', ['granular']).verdict, 'typo');
  assert.equal(checkTyped('grainy', ['granular']).verdict, 'wrong');
  assert.equal(checkTyped('cat', ['car']).verdict, 'wrong', 'no typo tolerance on 3-letter words');
  assert.equal(checkTyped('endpoint', ['endpoints', 'endpoint']).verdict, 'exact');
  assert.equal(checkTyped('', ['x']).verdict, 'wrong');
});

test('checkTiles ignores case and punctuation', () => {
  assert.ok(checkTiles(['they', 'run', 'fast'], ['They', 'run', 'fast.']));
  assert.ok(!checkTiles(['run', 'they', 'fast'], ['They', 'run', 'fast.']));
});

test('gradeOf maps outcomes to FSRS grades', () => {
  assert.equal(gradeOf({ correct: false, kind: 'mc_meaning' }), GRADE.AGAIN);
  assert.equal(gradeOf({ correct: true, kind: 'mc_meaning', ms: 900 }), GRADE.GOOD, 'recognition never earns Easy');
  assert.equal(gradeOf({ correct: true, kind: 'type_term', verdict: 'typo' }), GRADE.HARD);
  assert.equal(gradeOf({ correct: true, kind: 'type_term', verdict: 'exact', hints: 1 }), GRADE.HARD);
  assert.equal(gradeOf({ correct: true, kind: 'type_term', verdict: 'exact', ms: 3000, length: 8 }), GRADE.EASY);
  assert.equal(gradeOf({ correct: true, kind: 'type_term', verdict: 'exact', ms: 12000, length: 8 }), GRADE.GOOD);
});

/* ---------- exercises ---------- */

test('findSpan respects word boundaries and Unicode', () => {
  assert.deepEqual(findSpan('A thread and threads', 'thread'), { before: 'A ', match: 'thread', after: ' and threads' });
  assert.equal(findSpan('unthreaded', 'thread'), null);
  assert.ok(findSpan('Çok güzel bir ödünç alma', 'ödünç'));
});

test('exampleSpan reads the bold word and decodes entities', () => {
  assert.deepEqual(exampleSpan('his <b>ubiquitous</b> influence &amp; more'), { before: 'his ', match: 'ubiquitous', after: ' influence & more' });
  assert.equal(exampleSpan('no bold here'), null);
});

test('clozeSource prefers the learner sentence, then a fresh example when asked', () => {
  assert.equal(clozeSource(pool[0]).source, 'context');
  assert.equal(clozeSource(pool[0], { preferExample: true }).source, 'example');
  assert.equal(clozeSource(pool[2]), null);
});

test('distractors exclude the item, its other forms and its other senses', () => {
  const rng = mulberry32(1);
  for (let i = 0; i < 30; i++) {
    const meanings = pickDistractors(pool[0], pool, 'translation', rng).map(normalizeAnswer);
    assert.ok(!meanings.includes('granüler'));
    assert.ok(!meanings.includes('granular'), 'an entry saved in the other direction must not leak the term');
    const terms = pickDistractors(pool[1], pool, 'text', rng).map(normalizeAnswer);
    assert.ok(!terms.includes('endpoint'), 'sibling form must not be a distractor');
    assert.ok(!terms.includes('endpoints'));
  }
  assert.equal(pickDistractors(pool[0], pool.slice(0, 2), 'translation', rng), null, 'not enough candidates');
});

test('senses of the target are never offered as wrong meanings', () => {
  const target = word('granular', 'granüler', { info: { senses: ['taneli'] } });
  const p = [target, word('a', 'taneli'), word('b', 'kedi'), word('c', 'köpek'), word('d', 'masa')];
  for (let i = 0; i < 20; i++) assert.ok(!pickDistractors(target, p, 'translation', mulberry32(i)).includes('taneli'));
});

test('multiple choice exercises contain the answer exactly once', () => {
  const env = { pool, rng: mulberry32(7), canSpeak: () => true };
  for (const kind of ['mc_meaning', 'mc_term', 'cloze_mc', 'definition_mc', 'listen_mc']) {
    const ex = builders[kind](pool[0], env);
    assert.ok(ex, kind);
    assert.equal(ex.options.length, 4, kind);
    assert.equal(new Set(ex.options.map(normalizeAnswer)).size, 4, `${kind} options unique`);
    assert.ok(ex.answerIndex >= 0);
  }
});

test('cloze hides the word and keeps the rest of the sentence', () => {
  const ex = builders.cloze_type(pool[0], { pool, rng: mulberry32(2) });
  assert.equal(ex.sentence.before + ex.accepted[0] + ex.sentence.after, pool[0].context);
  assert.ok(!(ex.sentence.before + ex.sentence.after).includes('granular'));
});

test('definition exercise is skipped when the definition gives the word away', () => {
  const e = word('run', 'koşmak', { info: { definitions: [{ text: 'to run quickly' }] } });
  assert.equal(builders.definition_mc(e, { pool, rng: mulberry32(3) }), null);
});

test('listening needs a voice', () => {
  assert.equal(builders.listen_mc(pool[0], { pool, rng: mulberry32(4), canSpeak: () => false }), null);
});

test('build_sentence bank holds every token plus distractors', () => {
  const s = sentence('They run in a separate thread.', 'Ayrı bir iş parçacığında çalışırlar.');
  const ex = builders.build_sentence(s, { pool, rng: mulberry32(5) });
  assert.deepEqual(ex.tokens, tokenize(s.text));
  for (const t of ex.tokens) assert.ok(ex.bank.includes(t));
  assert.ok(ex.bank.length >= ex.tokens.length);
});

test('match needs three distinct pairs and caps at five', () => {
  assert.equal(buildMatch(pool.slice(0, 2)), null);
  const m = buildMatch(pool, mulberry32(6));
  assert.equal(m.left.length, 5);
  assert.deepEqual(new Set(m.left.map((x) => x.entryId)), new Set(m.right.map((x) => x.entryId)));
});

test('ladder: new → recognition, strong → production', () => {
  assert.equal(rungOf(null), 'first');
  assert.equal(rungOf({ state: 'review', s: 1 }), 'weak');
  assert.equal(rungOf({ state: 'review', s: 10 }), 'solid');
  assert.equal(rungOf({ state: 'review', s: 60 }), 'strong');
  assert.equal(rungOf({ state: 'review', s: 60 }, { easier: true }), 'weak');
  const env = { pool, rng: mulberry32(8), canSpeak: () => false, recentKinds: [] };
  assert.equal(exerciseFor({ ...pool[0], srs: null }, env).kind, 'mc_meaning');
  const strong = exerciseFor({ ...pool[0], srs: { state: 'review', s: 60 } }, env);
  assert.ok(['type_term', 'cloze_type'].includes(strong.kind), strong.kind);
});

test('falls back to a flashcard when nothing else is possible', () => {
  const lone = word('solo', 'yalnız');
  const ex = exerciseFor(lone, { pool: [lone], rng: mulberry32(9), canSpeak: () => false });
  assert.equal(ex.kind, 'flash');
});

test('avoids repeating the last exercise kind when alternatives exist', () => {
  const item = { ...pool[0], srs: { state: 'review', s: 4 } };
  let repeats = 0;
  for (let i = 0; i < 40; i++) {
    const ex = exerciseFor(item, { pool, rng: mulberry32(100 + i), canSpeak: () => true, recentKinds: ['cloze_mc'] });
    if (ex.kind === 'cloze_mc') repeats++;
  }
  assert.ok(repeats === 0, `repeated ${repeats} times`);
});

/* ---------- session ---------- */

test('dayKey rolls over at 4 a.m.', () => {
  assert.equal(dayKey(new Date(2026, 9, 21, 3, 30).getTime()), '2026-10-20');
  assert.equal(dayKey(new Date(2026, 9, 21, 4, 30).getTime()), '2026-10-21');
  assert.equal(addDays('2026-10-31', 1), '2026-11-01');
});

test('streak counts back from today or yesterday', () => {
  const days = { '2026-10-19': { reviews: 3 }, '2026-10-20': { reviews: 5 } };
  assert.equal(streak(days, '2026-10-21'), 2, 'today still open');
  assert.equal(streak({ ...days, '2026-10-21': { reviews: 1 } }, '2026-10-21'), 3);
  assert.equal(streak({ '2026-10-18': { reviews: 1 } }, '2026-10-21'), 0);
});

const withSrs = (e, srs) => ({ ...e, srs: { state: 'review', d: 5, reps: 2, lapses: 0, ...srs } });

test('session: due items first, most at risk first, plus a few new words', () => {
  const items = [
    withSrs(pool[1], { s: 10, last: NOW - 30 * DAY, due: NOW - 20 * DAY }), // very overdue
    withSrs(pool[2], { s: 10, last: NOW - 11 * DAY, due: NOW - DAY }),
    withSrs(pool[3], { s: 10, last: NOW - 2 * DAY, due: NOW + 8 * DAY }), // not due
    pool[0], pool[4], pool[7],
  ];
  const plan = planSession(items, { now: NOW, fsrs, sessionSize: 12, newPerDay: 8, rng: mulberry32(1) });
  assert.equal(plan.reviewCount, 2);
  assert.equal(plan.newCount, 3);
  const quizIds = plan.steps.filter((s) => s.type === 'quiz').map((s) => s.entryId);
  assert.ok(!quizIds.includes(pool[3].id), 'not-due item excluded');
  for (const s of plan.steps.filter((x) => x.type === 'intro')) {
    const introAt = plan.steps.indexOf(s);
    const quizAt = plan.steps.findIndex((x) => x.type === 'quiz' && x.entryId === s.entryId);
    assert.ok(quizAt > introAt, 'quiz after intro');
  }
});

test('session respects the daily new-word budget and skips new words on a big backlog', () => {
  const fresh = Array.from({ length: 20 }, (_, i) => word(`new${i}`, `yeni${i}`));
  let plan = planSession(fresh, { now: NOW, fsrs, sessionSize: 12, newPerDay: 8, newToday: 7, rng: mulberry32(2) });
  assert.equal(plan.newCount, 1);
  const backlog = Array.from({ length: 40 }, (_, i) => withSrs(word(`old${i}`, `eski${i}`), { s: 3, last: NOW - 5 * DAY, due: NOW - DAY }));
  plan = planSession([...backlog, ...fresh], { now: NOW, fsrs, sessionSize: 12, newPerDay: 8, rng: mulberry32(3) });
  assert.equal(plan.newCount, 0);
  assert.equal(plan.reviewCount, 12);
});

test('known and untranslated items never appear', () => {
  const items = [word('a', 'x', { status: 'known' }), word('b', ''), word('c', 'y')];
  const plan = planSession(items, { now: NOW, fsrs, rng: mulberry32(4) });
  const ids = plan.steps.map((s) => s.entryId).filter(Boolean);
  assert.deepEqual([...new Set(ids)], [items[2].id]);
});

test('extra practice uses not-yet-due items when nothing is due', () => {
  const items = [withSrs(pool[1], { s: 5, last: NOW - DAY, due: NOW + 4 * DAY })];
  assert.equal(planSession(items, { now: NOW, fsrs, newPerDay: 0, rng: mulberry32(5) }).steps.length, 0);
  const plan = planSession(items, { now: NOW, fsrs, newPerDay: 0, extra: true, rng: mulberry32(5) });
  assert.equal(plan.reviewCount, 1);
  assert.ok(plan.extra);
});

test('weak items are grouped into a matching round', () => {
  const weak = pool.slice(0, 5).map((e) => withSrs(e, { state: 'learning', s: 0.4, last: NOW - DAY, due: NOW - 1000 }));
  const plan = planSession(weak, { now: NOW, fsrs, newPerDay: 0, rng: mulberry32(6) });
  assert.equal(plan.steps[0].type, 'match');
  assert.equal(plan.steps[0].entryIds.length, 5);
});

test('due and next-due helpers', () => {
  const items = [withSrs(pool[1], { due: NOW - 1 }), withSrs(pool[2], { due: NOW + DAY }), withSrs(pool[3], { due: NOW + 2 * DAY })];
  assert.equal(dueItems(items, NOW).length, 1);
  assert.equal(nextDue(items, NOW), NOW + DAY);
  const counts = stageCounts([pool[0], withSrs(pool[1], { s: 30 }), { ...pool[2], status: 'known' }]);
  assert.deepEqual([counts.new, counts.mature, counts.known], [1, 1, 1]);
});
