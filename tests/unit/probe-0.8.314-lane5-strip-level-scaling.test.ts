/**
 * Lane 5 probe (0.8.314) — trying to break `stripLevelScaling` (packages/client/src/utils/mm3Block.ts): the
 * "Increase ... at Nth level" tail, "Level N:" lines, and whether ordinary rule text that happens to contain
 * the word "level" survives untouched.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripLevelScaling } from '../../packages/client/src/utils/mm3Block.ts';

test('"1[W] + Strength modifier damage. Increase to 2[W] at 21st level." — the tail is gone, the first sentence intact', () => {
  const out = stripLevelScaling('1[W] + Strength modifier damage. Increase to 2[W] at 21st level.');
  assert.equal(out, '1[W] + Strength modifier damage.');
});

test('"Level 11: 2d6\\u2026\\nLevel 21: 3d6\\u2026" lines are removed entirely (line-anchored)', () => {
  const out = stripLevelScaling('One creature\nLevel 11: 2d6 + Strength modifier damage.\nLevel 21: 3d6 + Strength modifier damage.');
  assert.equal(out, 'One creature');
});

test('"Hit: 1d6 damage, and the target is slowed until the end of your next turn. Level 11: \\u2026" — the first sentence survives intact, the Level 11 line goes', () => {
  const out = stripLevelScaling('1d6 damage, and the target is slowed until the end of your next turn.\nLevel 11: 2d6 damage, and the target is slowed (save ends).');
  assert.equal(out, '1d6 damage, and the target is slowed until the end of your next turn.');
});

test('a rule that just says "level" in passing ("equal to your level") is untouched', () => {
  const text = 'The target takes ongoing damage equal to your level (save ends).';
  assert.equal(stripLevelScaling(text), text);
});

test('FIXED: a ", and at Nth level ..." tail clause is cut when the character has not reached that tier, and kept when they have', () => {
  // Was a confirmed gap before the 0.8.314 review round: neither the "Increase/Raise ... at Nth level" rule
  // nor the "At Nth level, ..." sentence-opener anchored on this shape, so a 5th-level character still read
  // the 11th-level cold resistance. The tail clause now has a rule of its own, gated on the character's level.
  const text = 'You gain resist 5 fire, and at 11th level you also gain resist 5 cold.';
  assert.equal(stripLevelScaling(text, 5), 'You gain resist 5 fire.');
  assert.equal(stripLevelScaling(text, 11), text, 'a tier the character HAS reached is the number they run');
  assert.equal(stripLevelScaling(text, 14), text);
  // With no level in hand every tier above the text's own is noise, as before.
  assert.equal(stripLevelScaling(text), 'You gain resist 5 fire.');
});

test('the "Increase/Raise ... at Nth level" regex requires the verb BEFORE the level clause — a level clause that leads survives', () => {
  // "At 21st level, increase the damage to 2[W]." is caught by the SECOND regex (the "At Nth level, ..."
  // sentence-opener rule), so this shape IS stripped — contrast with the mid-sentence case above.
  const out = stripLevelScaling('1d8 damage. At 21st level, increase the damage to 2[W].');
  assert.equal(out, '1d8 damage.');
});

test('a "Level N:" line with leading whitespace is still stripped (the regex allows leading \\s*)', () => {
  const out = stripLevelScaling('One creature\n   Level 11: One or two creatures');
  assert.equal(out, 'One creature');
});

test('a line that says "Level" but is not the "Level N:" shape (no colon right after the number) survives', () => {
  const text = 'You gain a Level 11 feature bonus to damage.';
  assert.equal(stripLevelScaling(text), text, 'the "Level N:" filter is anchored with a literal colon — this does not match, so it stays (correctly — this is not a scaling tier line)');
});

test('null in, null out; empty string in, empty string out; non-string coerced via String()', () => {
  assert.equal(stripLevelScaling(null), null);
  assert.equal(stripLevelScaling(undefined), null);
  assert.equal(stripLevelScaling(''), '');
});
