/**
 * Inline math annotation for non-attack power text (tracker ZCBJn9ws).
 * A user's three motivating examples are the spec:
 *   Call Spirit Companion — "10 + one-half your level" HP
 *   Spirit Infusion      — "+ your Wisdom modifier" damage
 *   Speak with Spirits    — "+ your Wisdom modifier" to next roll
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { annotatePowerText, type PowerTextMathContext } from '../../packages/shared/src/rules/powerText.js';

const ctx: PowerTextMathContext = {
  level: 14,
  abilityMods: { Str: 1, Con: 2, Dex: 0, Int: -1, Wis: 5, Cha: 3 },
  surgeValue: 12,
};

test('N + one-half your level annotates the total', () => {
  assert.equal(
    annotatePowerText('The spirit has 10 + one-half your level hit points.', ctx),
    'The spirit has 10 + one-half your level (17) hit points.',
  );
});

test('bare half-level forms annotate, in all spellings', () => {
  assert.equal(annotatePowerText('a bonus equal to one-half your level.', ctx),
    'a bonus equal to one-half your level (7).');
  assert.equal(annotatePowerText('equal to half your level.', ctx),
    'equal to half your level (7).');
  assert.equal(annotatePowerText('equal to 1/2 your level.', ctx),
    'equal to 1/2 your level (7).');
});

test('N + ability modifier annotates the total', () => {
  assert.equal(
    annotatePowerText('regains hit points equal to 5 + your Wisdom modifier.', ctx),
    'regains hit points equal to 5 + your Wisdom modifier (10).',
  );
});

test('bare ability modifier annotates signed', () => {
  assert.equal(
    annotatePowerText('deals extra damage equal to your Wisdom modifier.', ctx),
    'deals extra damage equal to your Wisdom modifier (+5).',
  );
  assert.equal(
    annotatePowerText('a penalty equal to your Intelligence modifier.', ctx),
    'a penalty equal to your Intelligence modifier (−1).',
  );
});

test('twice your modifier doubles', () => {
  assert.equal(
    annotatePowerText('gain temporary hit points equal to twice your Charisma modifier.', ctx),
    'gain temporary hit points equal to twice your Charisma modifier (6).',
  );
});

test('healing surge value annotates, with and without a base', () => {
  assert.equal(annotatePowerText('regains 10 + your healing surge value.', ctx),
    'regains 10 + your healing surge value (22).');
  assert.equal(annotatePowerText('spend a surge and regain your healing surge value.', ctx),
    'spend a surge and regain your healing surge value (12).');
  const noSurge = { ...ctx, surgeValue: null };
  assert.equal(annotatePowerText('regains 10 + your healing surge value.', noSurge),
    'regains 10 + your healing surge value.');
});

test('multiple phrases in one line each annotate once', () => {
  assert.equal(
    annotatePowerText('10 + one-half your level hit points and takes 5 + one-half your level damage.', ctx),
    '10 + one-half your level (17) hit points and takes 5 + one-half your level (12) damage.',
  );
});

test('already-annotated text is not double-annotated', () => {
  const once = annotatePowerText('equal to your Wisdom modifier.', ctx);
  assert.equal(annotatePowerText(once, ctx), once);
  const combined = annotatePowerText('10 + one-half your level hit points.', ctx);
  assert.equal(annotatePowerText(combined, ctx), combined);
});

test('unrecognized text passes through untouched', () => {
  const s = 'You shift 3 squares and gain concealment until end of turn.';
  assert.equal(annotatePowerText(s, ctx), s);
  assert.equal(annotatePowerText('', ctx), '');
});

test('a dice term is never read as a flat number (Pacifist Healer)', () => {
  // "1d6 + your Charisma modifier" used to annotate as 6 + 3 = "(9)".
  assert.equal(
    annotatePowerText('the target regains additional hit points equal to 1d6 + your Charisma modifier.', ctx),
    'the target regains additional hit points equal to 1d6 + your Charisma modifier (+3).',
  );
  assert.equal(
    annotatePowerText('deals 2d10 + one-half your level damage.', ctx),
    'deals 2d10 + one-half your level (7) damage.',
  );
  assert.equal(
    annotatePowerText('regain 1d8 + your healing surge value hit points.', ctx),
    'regain 1d8 + your healing surge value (12) hit points.',
  );
});
