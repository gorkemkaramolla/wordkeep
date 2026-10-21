import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflect, formsOf } from '../../extension/shared/learn/forms.js';

const has = (set, ...words) => words.every((w) => [...set].includes(w));

test('regular English inflections', () => {
  assert.ok(has(inflect('endpoint'), 'endpoint', 'endpoints', 'endpointed', 'endpointing'));
  assert.ok(has(inflect('borrow'), 'borrows', 'borrowed', 'borrowing'));
  assert.ok(has(inflect('cache'), 'caches', 'cached', 'caching'));
  assert.ok(has(inflect('agree'), 'agrees', 'agreed', 'agreeing'));
  assert.ok(has(inflect('apply'), 'applies', 'applied', 'applying'));
  assert.ok(has(inflect('delay'), 'delays', 'delayed', 'delaying'));
  assert.ok(has(inflect('stop'), 'stopped', 'stopping'));
  assert.ok(has(inflect('patch'), 'patches', 'patched'));
});

test('short and non-Latin words are left alone', () => {
  assert.deepEqual([...inflect('go')], ['go']);
  assert.deepEqual([...inflect('çalışmak')], ['çalışmak']);
});

test('an inflected save also matches its base form and siblings', () => {
  const forms = formsOf({ type: 'word', text: 'endpoints', srcLang: 'en', info: { lemma: 'endpoint' } });
  assert.ok(has(forms, 'endpoints', 'endpoint'));
});

test('phrases inflect their first word', () => {
  assert.ok(has(formsOf({ type: 'word', text: 'give up', srcLang: 'en' }), 'give up', 'gives up', 'giving up'));
});

test('other languages match exactly; sentences never match', () => {
  assert.deepEqual(formsOf({ type: 'word', text: 'Tanecikli', srcLang: 'tr' }), ['tanecikli']);
  assert.deepEqual(formsOf({ type: 'sentence', text: 'They run in a separate thread.' }), []);
});
