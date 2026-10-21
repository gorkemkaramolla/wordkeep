import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScheduler, retrievability, intervalFor, stageOf, strengthOf, GRADE, DEFAULT_WEIGHTS } from '../../extension/shared/learn/fsrs.js';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 9, 21, 9);
const fsrs = createScheduler({ fuzz: false });

test('retrievability is 0.9 after S days and decreasing', () => {
  assert.ok(Math.abs(retrievability(10, 10) - 0.9) < 1e-9);
  assert.equal(retrievability(0, 5), 1);
  assert.ok(retrievability(30, 10) < retrievability(10, 10));
});

test('interval equals stability at 90% retention, longer at lower retention', () => {
  assert.ok(Math.abs(intervalFor(7, 0.9) - 7) < 1e-9);
  assert.ok(intervalFor(7, 0.8) > 7);
  assert.ok(intervalFor(7, 0.95) < 7);
});

test('first review uses the initial stability for each grade', () => {
  for (const g of [1, 2, 3, 4]) {
    const s = fsrs.review(null, g, T0);
    assert.equal(s.s, Math.round(DEFAULT_WEIGHTS[g - 1] * 10000) / 10000);
    assert.equal(s.reps, 1);
    assert.equal(s.last, T0);
  }
});

test('Again on a new item relearns within minutes, Good schedules days ahead', () => {
  const again = fsrs.review(null, GRADE.AGAIN, T0);
  assert.equal(again.state, 'learning');
  assert.ok(again.due - T0 <= 15 * 60_000);
  const good = fsrs.review(null, GRADE.GOOD, T0);
  assert.equal(good.state, 'review');
  assert.equal(Math.round((good.due - T0) / DAY), 3);
});

test('difficulty: Easy lowers it, Again raises it, always within 1..10', () => {
  const easy = fsrs.review(null, GRADE.EASY, T0);
  const again = fsrs.review(null, GRADE.AGAIN, T0);
  assert.ok(easy.d < again.d);
  let s = fsrs.review(null, GRADE.AGAIN, T0);
  for (let i = 1; i < 20; i++) s = fsrs.review(s, GRADE.AGAIN, T0 + i * DAY);
  assert.ok(s.d <= 10 && s.d >= 1);
});

test('successful reviews on schedule grow stability; a lapse shrinks it and counts', () => {
  let s = fsrs.review(null, GRADE.GOOD, T0);
  const s1 = s.s;
  s = fsrs.review(s, GRADE.GOOD, s.due);
  assert.ok(s.s > s1 * 1.5, `expected growth, got ${s1} -> ${s.s}`);
  const before = s.s;
  const lapsed = fsrs.review(s, GRADE.AGAIN, s.due);
  assert.ok(lapsed.s < before);
  assert.equal(lapsed.lapses, 1);
  assert.equal(lapsed.state, 'relearning');
});

test('Hard grows less than Good, Easy more', () => {
  const base = fsrs.review(null, GRADE.GOOD, T0);
  const at = base.due;
  const hard = fsrs.review(base, GRADE.HARD, at).s;
  const good = fsrs.review(base, GRADE.GOOD, at).s;
  const easy = fsrs.review(base, GRADE.EASY, at).s;
  assert.ok(hard < good && good < easy);
});

test('same-day retry uses the short-term formula and never drops on Good', () => {
  const failed = fsrs.review(null, GRADE.AGAIN, T0);
  const retry = fsrs.review(failed, GRADE.GOOD, T0 + 5 * 60_000);
  assert.ok(retry.s >= failed.s);
  assert.equal(retry.state, 'review');
  assert.ok(retry.due - T0 >= DAY);
});

test('reviewing late gives a bigger stability boost than reviewing early', () => {
  const base = fsrs.review(fsrs.review(null, GRADE.GOOD, T0), GRADE.GOOD, T0 + 3 * DAY);
  const early = fsrs.review(base, GRADE.GOOD, base.last + 1 * DAY).s;
  const late = fsrs.review(base, GRADE.GOOD, base.due + 5 * DAY).s;
  assert.ok(late > early);
});

test('fuzz is deterministic per seed and stays within ±5%', () => {
  const f = createScheduler({ fuzz: true });
  const base = { state: 'review', s: 40, d: 5, due: T0, last: T0 - 40 * DAY, reps: 4, lapses: 0 };
  const a = f.review(base, GRADE.GOOD, T0, 'item-a');
  const b = f.review(base, GRADE.GOOD, T0, 'item-a');
  assert.equal(a.due, b.due);
  const plain = fsrs.review(base, GRADE.GOOD, T0, 'item-a');
  const ratio = (a.due - T0) / (plain.due - T0);
  assert.ok(ratio > 0.94 && ratio < 1.06, `ratio ${ratio}`);
});

test('rejects invalid grades and does not mutate input', () => {
  assert.throws(() => fsrs.review(null, 0, T0), RangeError);
  const s = fsrs.review(null, GRADE.GOOD, T0);
  const copy = { ...s };
  fsrs.review(s, GRADE.AGAIN, T0 + DAY);
  assert.deepEqual(s, copy);
});

test('stage and strength labels', () => {
  assert.equal(stageOf(null), 'new');
  assert.equal(strengthOf(null), 0);
  assert.equal(stageOf({ state: 'learning', s: 0.4 }), 'learning');
  assert.equal(stageOf({ state: 'review', s: 5 }), 'young');
  assert.equal(stageOf({ state: 'review', s: 40 }), 'mature');
  assert.equal(stageOf({ state: 'review', s: 200 }), 'mastered');
  assert.equal(strengthOf({ state: 'review', s: 50 }), 4);
});

test('a well-known word reaches a month within a handful of on-time reviews', () => {
  let s = fsrs.review(null, GRADE.GOOD, T0);
  let n = 1;
  while ((s.due - s.last) / DAY < 30 && n < 10) { s = fsrs.review(s, GRADE.GOOD, s.due); n++; }
  assert.ok(n <= 5, `took ${n} reviews`);
});
