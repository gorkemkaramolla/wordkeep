import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modelForLang, modelForScript } from '../../extension/shared/ocrlang.js';

test('language codes map to Tesseract models', () => {
  assert.equal(modelForLang('tr'), 'tur');
  assert.equal(modelForLang('zh-Hant'), 'chi_tra');
  assert.equal(modelForLang('pt-BR'), 'por'); // region falls back to the language
  assert.equal(modelForLang('iw'), 'heb');    // CLD's old Hebrew code
  assert.equal(modelForLang('xx'), null);
  assert.equal(modelForLang(undefined), null);
});

test('scripts map to a model; Latin is left to the first pass', () => {
  assert.equal(modelForScript('Cyrillic'), 'rus');
  assert.equal(modelForScript('Japanese'), 'jpn');
  assert.equal(modelForScript('Latin'), null);
});
