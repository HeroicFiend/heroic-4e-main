/**
 * The Sustain line prints the action it costs.
 *
 * (tracker tVLRhmQCfNSO71EWf1Qj): Grab Attack's card said "Sustain:"
 * where the data says "Sustain Minor". The card reader picked the field by
 * key and then threw the key away. Fields below are verbatim from prod
 * (/api/entries/4d833bb4-069c-4213-9d0a-e862fa368be5).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardFromEntry, cardToHomebrewEntry } from '../../packages/client/src/components/powercards/types.js';

const GRAB_ATTACK = {
  name: 'Grab Attack',
  keywords: ['Weapon'],
  fields: {
    Hit: 'You grab the target until the end of your next turn. You can end the grab as a free action.',
    Attack: 'Strength vs. Reflex',
    Target: 'One creature that is no more than one size category larger than you',
    Display: 'Attack',
    'Action Type': 'Standard action',
    'Attack Type': 'Melee touch',
    'Power Usage': 'At-Will',
    Requirement: 'You must have a hand free.',
    'Sustain Minor': 'The grab persists until the end of your next turn.',
  },
};

test('the matched key is kept as the label', () => {
  const card = cardFromEntry(GRAB_ATTACK as never);
  assert.equal(card.sustain, 'The grab persists until the end of your next turn.');
  assert.equal(card.sustainLabel, 'Sustain Minor');
});

test('a plain Sustain field keeps the plain label', () => {
  const card = cardFromEntry({ name: 'X', fields: { Sustain: 'It keeps going.' } } as never);
  assert.equal(card.sustainLabel, undefined, 'nothing to add to a bare Sustain');
  assert.equal(card.sustain, 'It keeps going.');
});

test('the other actions the data uses are read the same way', () => {
  for (const key of ['Sustain Standard', 'Sustain Move', 'Sustain Free']) {
    const card = cardFromEntry({ name: 'X', fields: { [key]: 'It keeps going.' } } as never);
    assert.equal(card.sustainLabel, key, `${key} must survive onto the card`);
  }
});

test('the Sustain line does not leak into the extra stat lines as well', () => {
  const card = cardFromEntry(GRAB_ATTACK as never);
  assert.ok(!(card.extraLines ?? []).some(l => /sustain/i.test(l.label)),
    'the field is consumed once');
});

test('a card saved as homebrew round-trips under the key it came from', () => {
  const card = cardFromEntry(GRAB_ATTACK as never);
  const fields = (cardToHomebrewEntry(card) as { fields: Record<string, string> }).fields;
  assert.equal(fields['Sustain Minor'], 'The grab persists until the end of your next turn.');
  assert.equal(cardFromEntry({ name: 'X', fields } as never).sustainLabel, 'Sustain Minor');
});

test('a PLAIN sustain round-trips as plain — the export invents no action', () => {
  const card = cardFromEntry({ name: 'X', fields: { Sustain: 'It keeps going.' } } as never);
  const fields = (cardToHomebrewEntry(card) as { fields: Record<string, string> }).fields;
  assert.equal(fields['Sustain'], 'It keeps going.', 'under "Sustain", not "Sustain Minor"');
  assert.equal(fields['Sustain Minor'], undefined);
  assert.equal(cardFromEntry({ name: 'X', fields } as never).sustainLabel, undefined);
});

test('a bare Sustain beside a labelled one is the labelled one, printed once', () => {
  const card = cardFromEntry({
    name: 'X',
    fields: { Sustain: 'Same instruction, no action named.', 'Sustain Minor': 'The zone persists.' },
  } as never);
  assert.equal(card.sustainLabel, 'Sustain Minor');
  assert.equal(card.sustain, 'The zone persists.');
  assert.ok(!(card.extraLines ?? []).some(l => /^sustain/i.test(l.key)), 'printed once');
});
