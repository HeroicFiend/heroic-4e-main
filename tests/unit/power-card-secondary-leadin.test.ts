/**
 * A line that introduces a secondary attack prints right before it (tJ5w8K3pmwH4uXucoe3B: "Ardent's
 * 'Specter of Doubt' incomplete — the power mentions a secondary attack which is missing"). Specter of Doubt keeps
 * "You can make the following secondary attack as a free action." under the rare "Each Failed Saving Throw" key,
 * which sorted to the very end of the card, after the secondary attack it introduces — so the card ended on "the
 * following secondary attack" with nothing following it. Feast of Destruction does the same under "Sustain
 * Standard". Field texts are the live compendium's (2026-09-23).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardFromEntry, orderedPowerStatLines } from '../../packages/client/src/components/powercards/types.ts';

const SPECTER = {
  Hit: '1[W] + Charisma modifier psychic damage. Whenever the primary target makes an attack, it takes 10 psychic damage (save ends).',
  ' Hit': 'The secondary target is dazed (save ends).',
  Miss: 'Whenever the primary target makes an attack, it takes 5 psychic damage (save ends).',
  'Attack Type': 'Melee weapon',
  'Primary Attack': 'Charisma vs. Will',
  'Primary Target': 'One creature',
  ' Secondary Attack': 'Charisma vs. Will',
  ' Secondary Target': 'One creature within 3 squares of the primary target',
  'Each Failed Saving Throw': 'You can make the following secondary attack as a free action.',
};

const FEAST = {
  Hit: '2d8 + Intelligence modifier fire damage, and the target takes ongoing 10 fire damage (save ends).',
  ' Hit': '2d8 + Intelligence modifier fire damage, and the target takes ongoing 5 fire damage (save ends).',
  Miss: 'Half damage and ongoing 5 fire damage (save ends).',
  Attack: 'Intelligence vs. Reflex',
  Effect: 'The burst creates a zone that lasts until the end of your next turn.',
  Target: 'Each creature in burst',
  'Attack Type': 'Area burst 2 within 20',
  'Sustain Minor': 'The zone persists until the end of your next turn.',
  'Sustain Standard': 'The zone persists until the end of your next turn, and you make the following secondary attack.',
  ' Secondary Attack': 'Intelligence vs. Reflex',
  ' Secondary Target': 'Each creature in zone',
};

const keysOf = (lines: Array<{ key: string }> | undefined) => (lines ?? []).map(l => l.key);

test('Specter of Doubt: "Each Failed Saving Throw" introduces the secondary attack and prints before it', () => {
  const card = cardFromEntry({ name: 'Specter of Doubt', fields: SPECTER });
  const keys = keysOf(card.extraLines);
  const lead = keys.indexOf('Each Failed Saving Throw');
  assert.ok(lead >= 0, 'the lead-in line is on the card');
  assert.ok(lead < keys.indexOf(' Secondary Target'), 'before the secondary target');
  assert.ok(keys.indexOf(' Secondary Target') < keys.indexOf(' Secondary Attack'));
  assert.ok(keys.indexOf(' Secondary Attack') < keys.indexOf(' Hit'), 'the secondary Hit closes the block');
  assert.equal(keys.filter(k => k === 'Each Failed Saving Throw').length, 1, 'printed once');
});

test('Feast of Destruction: the Standard sustain that makes the secondary attack prints with it; the Minor one stays the Sustain line', () => {
  const card = cardFromEntry({ name: 'Feast of Destruction', fields: FEAST });
  assert.equal(card.sustain, FEAST['Sustain Minor']);
  const keys = keysOf(card.extraLines);
  assert.ok(keys.indexOf('Sustain Standard') >= 0 && keys.indexOf('Sustain Standard') < keys.indexOf(' Secondary Target'));
});

test('the compendium page orders the same way', () => {
  const keys = keysOf(orderedPowerStatLines(SPECTER));
  assert.ok(keys.indexOf('Each Failed Saving Throw') < keys.indexOf(' Secondary Target'));
});

test('a power whose Hit introduces the attack is unchanged (the Hit already comes first)', () => {
  const fields = { Hit: '1d8 damage, and you make the following secondary attack.', ' Secondary Target': 'One creature', ' Secondary Attack': 'Strength vs. AC', ' Hit': '1d6 damage.' };
  const card = cardFromEntry({ name: 'Example', fields });
  assert.equal(card.hit, fields.Hit);
  assert.deepEqual(keysOf(card.extraLines).slice(0, 3), [' Secondary Target', ' Secondary Attack', ' Hit']);
});
