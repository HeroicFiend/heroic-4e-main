import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripLeveledText, stripCardLevels } from '../../packages/client/src/components/powercards/types.ts';

/**
 * "Hide higher-level text" for the Power Card Studio (tracker
 * NJVM3KZc7Kr4K37SxMZ1). Strips level-scaling sentences so a low-level
 * one-shot card doesn't show "Increase damage … at 21st level."
 */

test('strips embedded "at 21st level" scaling clause (Scorching Burst)', () => {
  const hit = '1d6 + Intelligence modifier fire damage.Increase damage to 2d6 + Intelligence modifier at 21st level.';
  assert.equal(stripLeveledText(hit), '1d6 + Intelligence modifier fire damage.');
});

test('strips [W] scaling clause (Twin Strike)', () => {
  assert.equal(stripLeveledText('1[W] damage per attack.Increase damage to 2[W] at 21st level.'),
    '1[W] damage per attack.');
});

test('strips multi-level "at 11th and 21st level" clause', () => {
  const hit = '1[W] + Strength modifier damage.Increase to 2[W] at 11th and 3[W] at 21st level.';
  assert.equal(stripLeveledText(hit), '1[W] + Strength modifier damage.');
});

test('strips standalone "Level N:" prefixed line', () => {
  assert.equal(stripLeveledText('Level 21: Increase the damage to 2d8.'), undefined);
  assert.equal(stripLeveledText('You gain a +2 bonus. Level 11: the bonus increases to +4.'),
    'You gain a +2 bonus.');
});

test('leaves normal text untouched', () => {
  const t = '1d8 + Wisdom modifier radiant damage, and one ally gains a +2 power bonus to their next attack roll.';
  assert.equal(stripLeveledText(t), t);
});

test('does not mangle dice or non-scaling "level" mentions', () => {
  // "target of your level or lower" is not a scaling clause — keep it.
  const t = 'The target is stunned if it is of your level or lower.';
  assert.equal(stripLeveledText(t), t);
});

test('returns undefined when everything strips away', () => {
  assert.equal(stripLeveledText('Increase the damage to 3d8 at 21st level.'), undefined);
});

test('null/empty passthrough', () => {
  assert.equal(stripLeveledText(undefined), undefined);
  assert.equal(stripLeveledText(''), '');
});

test('stripCardLevels strips mechanical fields, keeps flavor/name', () => {
  const card = {
    id: 'c1', name: 'Scorching Burst', usage: 'At-Will', keywords: [],
    hit: '1d6 fire damage.Increase damage to 2d6 at 21st level.',
    effect: 'The zone lasts until end of encounter.',
    flavor: 'Fire erupts.',
  };
  const s = stripCardLevels(card);
  assert.equal(s.hit, '1d6 fire damage.');
  assert.equal(s.effect, 'The zone lasts until end of encounter.'); // no scaling clause
  assert.equal(s.flavor, 'Fire erupts.');
  assert.equal(s.name, 'Scorching Burst');
});
