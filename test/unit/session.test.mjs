import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, dueItems, newItems, nextDue, passEligible, peekCounts } from '../../extension/shared/learn/session.js';

const DAY = 86_400_000;
const NOW = new Date(2026, 9, 21, 14).getTime();

let n = 0;
const word = (text, translation, extra = {}) => ({ id: `w${++n}`, text, translation, type: 'word', status: 'learning', seenCount: 1, createdAt: NOW - n * 1000, context: '', srs: null, ...extra });
const withSrs = (e, srs) => ({ ...e, srs: { state: 'review', d: 5, reps: 2, lapses: 0, ...srs } });

test('dayKey rolls over at 4 a.m.', () => {
  assert.equal(dayKey(new Date(2026, 9, 21, 3, 30).getTime()), '2026-10-20');
  assert.equal(dayKey(new Date(2026, 9, 21, 4, 30).getTime()), '2026-10-21');
});

test('due, new and next-due helpers skip known and untranslated items', () => {
  const items = [
    withSrs(word('endpoints', 'uç noktalar'), { due: NOW - 1 }),
    withSrs(word('ubiquitous', 'her yerde bulunan'), { due: NOW + DAY }),
    withSrs(word('borrow', 'ödünç almak', { status: 'known' }), { due: NOW - 1 }),
    word('granular', 'granüler'),
    word('thread', ''),
  ];
  assert.deepEqual(dueItems(items, NOW).map((e) => e.text), ['endpoints']);
  assert.deepEqual(newItems(items).map((e) => e.text), ['granular']);
  assert.equal(nextDue(items, NOW), NOW + DAY);
});

test('reading past a word counts only when it is due or settled', () => {
  assert.equal(passEligible(withSrs(word('a', 'x'), { due: NOW - 1 }), NOW), true);
  assert.equal(passEligible(withSrs(word('b', 'x'), { due: NOW + DAY }), NOW), false);
  assert.equal(passEligible(word('c', 'x', { createdAt: NOW - 60_000 }), NOW), false, 'just saved, probably the same page');
  assert.equal(passEligible(word('d', 'x', { createdAt: NOW - DAY }), NOW), true);
  assert.equal(passEligible(word('e', 'x', { status: 'known', createdAt: NOW - DAY }), NOW), false);
});

test('repeated peeks within half an hour are one lapse', () => {
  assert.equal(peekCounts(word('a', 'x'), NOW), true);
  assert.equal(peekCounts(withSrs(word('b', 'x'), { last: NOW - 60_000 }), NOW), false);
  assert.equal(peekCounts(withSrs(word('c', 'x'), { last: NOW - DAY }), NOW), true);
});
