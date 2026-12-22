// Parametry z formuláře, odkazu a uloženého scénáře.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validParam, DEFAULT_PARAMS } from '../src/web/store.js';

test('parametry: mimo meze platí nejbližší mez, prázdné nebo nečíselné pole dostane výchozí hodnotu', () => {
  assert.deepEqual(['500', '0', '-3', '7.5'].map((v) => validParam('km', v)), [60, 2, 2, 7.5]);
  assert.deepEqual(['', ' ', 'abc', null, undefined].map((v) => validParam('hours', v)), Array(5).fill(DEFAULT_PARAMS.hours));
  assert.equal(validParam('mode', 'instant'), 'instant'); // volby bez mezí se nemění
});

test('parametry: neznámý typ hráze (starší nebo ručně upravený odkaz) → sypaná', () => {
  assert.deepEqual(['arch', 'gravity', 'fill', 'xyz', undefined].map((v) => validParam('damType', v)), ['arch', 'gravity', 'fill', 'fill', 'fill']);
});
