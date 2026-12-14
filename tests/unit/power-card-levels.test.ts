import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stripLeveledText, stripCardLevels, cardToHomebrewEntry, type PowerCard,
} from '../../packages/client/src/components/powercards/types.ts';

/** "Hide higher-level text" — level-aware scaling resolution (
 *  a level-21 wizard's Magic Missile showed the level-1 damage line). */

const MM_EFFECT =
  '2 + Intelligence modifier force damage. Level 11: 3 + Intelligence modifier force damage. Level 21: 5 + Intelligence modifier force damage.';

test('no character level: all scaling text drops, base stands', () => {
  assert.equal(stripLeveledText(MM_EFFECT), '2 + Intelligence modifier force damage.');
});

test('epic character gets the earned tier, not the level-1 text', () => {
  assert.equal(stripLeveledText(MM_EFFECT, 21), '5 + Intelligence modifier force damage.');
});

test('mid-paragon character gets Level 11, not Level 21', () => {
  assert.equal(stripLeveledText(MM_EFFECT, 15), '3 + Intelligence modifier force damage.');
});

test('heroic character keeps the base text', () => {
  assert.equal(stripLeveledText(MM_EFFECT, 5), '2 + Intelligence modifier force damage.');
});

test('replacement targets the sentence it restates, not its neighbor', () => {
  const hit = '1d8 + Strength modifier damage. The target is slowed. Level 21: 2d8 + Strength modifier damage.';
  assert.equal(
    stripLeveledText(hit, 21),
    '2d8 + Strength modifier damage. The target is slowed.',
  );
});

test('"at Nth level" bump clauses: kept once earned, hidden before', () => {
  const hit = '1d8 + Dexterity modifier damage. Increase damage to 2d8 at 21st level.';
  assert.equal(stripLeveledText(hit, 21), '1d8 + Dexterity modifier damage. Increase damage to 2d8 at 21st level.');
  assert.equal(stripLeveledText(hit, 11), '1d8 + Dexterity modifier damage.');
  assert.equal(stripLeveledText(hit), '1d8 + Dexterity modifier damage.');
});

test('missing space after the period still parses ("damage.Level 11:")', () => {
  const t = '2 + Intelligence modifier force damage.Level 11: 3 + Intelligence modifier force damage.';
  assert.equal(stripLeveledText(t, 11), '3 + Intelligence modifier force damage.');
  assert.equal(stripLeveledText(t), '2 + Intelligence modifier force damage.');
});

function card(over: Partial<PowerCard>): PowerCard {
  return { id: 'c1', name: 'Test Power', usage: 'At-Will', keywords: [], ...over };
}

test('Level-N field lines: highest earned stays labeled, others drop', () => {
  const c = card({
    effect: 'Base effect.',
    extraLines: [
      { key: 'Level 11', label: 'Level 11', text: 'Better effect.' },
      { key: 'Level 21', label: 'Level 21', text: 'Best effect.' },
    ],
  });
  const at15 = stripCardLevels(c, 15);
  assert.deepEqual(at15.extraLines?.map(l => l.label), ['Level 11']);
  const at1 = stripCardLevels(c, 1);
  assert.deepEqual(at1.extraLines, []);
  const noLvl = stripCardLevels(c);
  assert.deepEqual(noLvl.extraLines, []);
});

test('section headers survive the strip (empty text is not level text)', () => {
  const c = card({
    extraLines: [
      { key: 'augment-2-header', label: 'Augment 2', text: '', header: true },
      { key: 'Hit (Augment 2)', label: 'Hit', text: '2d8 + Charisma modifier damage.' },
    ],
  });
  const s = stripCardLevels(c, 9);
  assert.deepEqual(s.extraLines?.map(l => l.label), ['Augment 2', 'Hit']);
});

test('rider lines never export to homebrew (character math, not rules)', () => {
  const c = card({
    hit: '1d8 damage.',
    extraLines: [
      { key: 'Aftereffect', label: 'Aftereffect', text: 'The target is dazed.' },
      { key: 'feat:Arcane Prodigy', label: 'Feat — Arcane Prodigy', text: '+2 damage once per encounter.', rider: true },
    ],
  });
  const e = cardToHomebrewEntry(c) as { fields: Record<string, string> };
  assert.equal(e.fields['Aftereffect'], 'The target is dazed.');
  assert.equal(e.fields['feat:Arcane Prodigy'], undefined);
});
