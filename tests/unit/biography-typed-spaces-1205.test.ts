/**
 * 0.8.363 verify lane (qfGa8GHw): the Biography's short fields (gender, age, height, weight) could not hold a
 * space typed from the keyboard. Each keystroke went through clampBiographyField, which trimmed, and the input is
 * re-rendered from the store, so "87 winters" became "87winters" and "180 lb." (the field's own placeholder) became
 * "180lb.". A keystroke now keeps its spaces (only newlines and tabs become a space); the saved payload, a load and
 * the sheets still read the trimmed value.
 * The headless probe scripts/qa-tmp/r363/v2-item06-bio.mjs types every field and reads the sheets and the .dnd4e.
 *
 * Run: node --import tsx --test tests/unit/biography-typed-spaces-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { clampBiographyField, normalizeBiography } from '../../packages/client/src/utils/biography.ts';

/** What a keystroke-by-keystroke typing of `text` leaves in the store (each step reads the previous stored value). */
function typeInto(key: 'gender' | 'age' | 'height' | 'weight', text: string): string {
  let v = '';
  for (const ch of text) v = clampBiographyField(key, v + ch, { editing: true });
  return v;
}

test('typing a space in a short field keeps it', () => {
  assert.equal(typeInto('age', '87 winters'), '87 winters');
  assert.equal(typeInto('weight', '180 lb.'), '180 lb.');
  assert.equal(typeInto('gender', 'Non binary'), 'Non binary');
  assert.equal(typeInto('height', '5\' 10"'), '5\' 10"');
});

test('a keystroke still turns a pasted newline or tab into a space and keeps the length limit', () => {
  assert.equal(clampBiographyField('age', 'a\nb\tc', { editing: true }), 'a b c');
  assert.equal(clampBiographyField('age', 'x'.repeat(60), { editing: true }).length, 40);
});

test('outside editing (a load, the sheets) the short fields are trimmed and squeezed as before', () => {
  assert.equal(clampBiographyField('age', '  87   winters  '), '87 winters');
  assert.equal(normalizeBiography({ weight: '180 lb. ' }).weight, '180 lb.');
});

test('the store keeps keystrokes as typed and saves the trimmed biography', () => {
  const src = fs.readFileSync('packages/client/src/stores/builder-v3.ts', 'utf8');
  assert.match(src, /\[key\]: clampBiographyField\(key, value, \{ editing: true \}\)/);
  assert.match(src, /biography: normalizeBiography\(biography\.value\),/);
});
