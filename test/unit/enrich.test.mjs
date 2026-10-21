import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEnrichment, guessLang } from '../../extension/shared/enrich.js';

// Captured from translate_a/single?dt=t&dt=bd&dt=md&dt=ex&dt=rm&dt=ss (trimmed)
const GRANULAR = [
  [['granüler', 'granular', null, null, 3], [null, null, null, 'ˈɡranyələr']],
  [['adjective', ['tanecikli', 'granül', 'taneli', 'pürüzlü'], [['tanecikli', ['granulated', 'granular'], null, 0.21]], 'granular', 3]],
  'en', null, null, null, 1, [], [['en'], null, [1], ['en']], null, null,
  [['adjective', [[['comminuted'], 'm1', [['technical']]], [['powder', 'powdered', 'grainy'], 'm1']], 'granular', 3]],
  [['adjective', [['resembling or consisting of small grains or particles.', 'm1'], ['characterized by a high level of granularity.', 'm2', 'a granular database']], 'granular', 3]],
  [[['a <b>granular</b> database', null, null, null, null, 'm2']]],
];

const ENDPOINTS = [
  [['uç noktalar', 'endpoints', null, null, 3]],
  null, 'en', null, null, null, 1, [], [['en'], null, [1], ['en']], null, null, null,
  [['noun', [['the final stage of a period or process.', 'm3', 'two lines of evolution have converged on exactly the same endpoint']], 'endpoint', 1]],
];

test('parses senses, pos, lemma, phonetic, definitions, examples and synonyms', () => {
  const { translation, detectedLang, info } = parseEnrichment(GRANULAR);
  assert.equal(translation, 'granüler');
  assert.equal(detectedLang, 'en');
  assert.equal(info.pos, 'adjective');
  assert.equal(info.lemma, 'granular');
  assert.equal(info.phonetic, 'ˈɡranyələr');
  assert.deepEqual(info.senses, ['tanecikli', 'granül', 'taneli', 'pürüzlü']);
  assert.equal(info.definitions.length, 2);
  assert.equal(info.definitions[1].example, 'a granular database');
  assert.deepEqual(info.examples, ['a <b>granular</b> database']);
  assert.deepEqual(info.synonyms, ['comminuted', 'powder', 'powdered', 'grainy']);
});

test('base form comes from definitions when the dictionary block is missing', () => {
  const { info } = parseEnrichment(ENDPOINTS);
  assert.equal(info.lemma, 'endpoint');
  assert.equal(info.pos, 'noun');
  assert.deepEqual(info.senses, []);
  assert.equal(info.phonetic, '');
});

test('tolerates empty and malformed responses', () => {
  const { info, translation } = parseEnrichment(null);
  assert.equal(translation, '');
  assert.deepEqual(info.senses, []);
  assert.doesNotThrow(() => parseEnrichment([[['x']], 'oops', 5, [1, 2]]));
});

test('guessLang for old entries without detection', () => {
  assert.equal(guessLang('ödünç almak'), 'tr');
  assert.equal(guessLang('granular'), 'en');
  assert.equal(guessLang('مرحبا'), 'ar');
  assert.equal(guessLang('ありがとう'), 'ja');
});
