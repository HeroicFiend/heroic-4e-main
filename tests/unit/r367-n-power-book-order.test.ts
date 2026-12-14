// 0.8.367 lane N (RITQlUX3): a power's lines print in the book's order, not one fixed order. Thundering
// Armor printed Target / Attack / Hit / Effect / Secondary Target; the book prints Primary Target / Effect /
// Secondary Target / Attack / Hit (the primary target gets the AC bonus, the SECONDARY target is attacked).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookOrderKind, inBookOrder, storedLineOrder, withStoredOrder } from '../../packages/shared/src/rules/powerLineOrder.ts';
import { orderedPowerStatLines, slotBookOrder, cardFromEntry, collectExtraLines } from '../../packages/client/src/components/powercards/types.ts';

// The production compendium's fields for Thundering Armor (ID_FMP_POWER_4199), keys as stored (note the indent).
const THUNDERING_ARMOR: Record<string, string> = {
  Hit: '1d8 + Intelligence modifier thunder damage, and you push the secondary target 1 square away from the primary target.',
  Attack: 'Intelligence vs. Fortitude',
  Effect: 'The primary target gains a +1 power bonus to AC until the end of your next turn.  Make an attack.',
  'Primary Target': 'You or one ally in burst',
  ' Secondary Target': 'One creature adjacent to the primary target in burst',
};
const labels = (f: Record<string, string>) => orderedPowerStatLines(f).map(l => l.label);

test('Thundering Armor: Primary Target, Effect, Secondary Target, Attack, Hit', () => {
  assert.equal(bookOrderKind(THUNDERING_ARMOR), 'primary-target');
  assert.deepEqual(labels(THUNDERING_ARMOR), ['Primary Target', 'Effect', 'Secondary Target', 'Attack', 'Hit']);
});

test('an Effect that happens before the attack prints above it', () => {
  const f = { Target: 'One creature', Attack: 'Strength vs. AC', Hit: '2[W] + Strength modifier damage.',
    Effect: 'Before the attack, you shift 2 squares.' };
  assert.equal(bookOrderKind(f), 'before-target');
  assert.deepEqual(labels(f), ['Effect', 'Target', 'Attack', 'Hit']);
});

test('a power with its own Primary Attack keeps its Effect after its Hit', () => {
  const f = { 'Primary Target': 'One creature', 'Primary Attack': 'Intelligence vs. Reflex', Hit: '2d6 lightning damage.',
    Effect: 'Make a secondary attack.', ' Secondary Target': 'One creature within 5 squares', ' Secondary Attack': 'Intelligence vs. Reflex',
    ' Hit': '1d6 lightning damage.' };
  assert.equal(bookOrderKind(f), null);
  assert.deepEqual(labels(f), ['Primary Target', 'Primary Attack', 'Hit', 'Effect', 'Secondary Target', 'Secondary Attack', 'Hit']);
});

test('an ordinary power and an Effect that follows the hit are untouched', () => {
  const f = { Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] damage.', Effect: 'You mark the target.' };
  assert.equal(bookOrderKind(f), null);
  assert.deepEqual(labels(f), ['Target', 'Attack', 'Hit', 'Effect']);
  // "Make the attack one more time" repeats the attack; it does not lead it.
  assert.equal(bookOrderKind({ ...f, Effect: 'Make the attack one more time against the same target.' }), null);
});

test('a follow-up whose only attack is Secondary prints its target and attack before its Hit', () => {
  const f = { 'Secondary Target': 'The triggering enemy', 'Secondary Attack': 'Constitution vs. Reflex', Hit: '1d6 thunder damage.' };
  assert.equal(bookOrderKind(f), 'secondary-only');
  assert.deepEqual(labels(f), ['Secondary Target', 'Secondary Attack', 'Hit']);
});

test('the slot cards (builder, sheet, studio) get the same order and the Primary Target label', () => {
  const extra = collectExtraLines(THUNDERING_ARMOR, new Set(['Hit', 'Miss', 'Effect', 'Attack', 'Primary Target'])) ?? [];
  const pos = slotBookOrder(THUNDERING_ARMOR, { target: 'Primary Target', attack: 'Attack' }, extra.map(l => l.key))!;
  const rows = Object.keys(pos).sort((a, b) => pos[a] - pos[b]);
  assert.deepEqual(rows, ['target', 'effect', 'x: Secondary Target', 'attack', 'hit']);
  const card = cardFromEntry({ name: 'Thundering Armor', fields: THUNDERING_ARMOR } as never);
  assert.equal(card.targetLabel, 'Primary Target');
  assert.ok(card.bodyOrder && card.bodyOrder.effect < card.bodyOrder.attack);
  // A power already in book order carries no order at all.
  assert.equal(slotBookOrder({ Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W].' }, { target: 'Target', attack: 'Attack' }, []), undefined);
});

test('inBookOrder keeps lines it does not know where they were', () => {
  const items = [{ key: 'Primary Target' }, { key: 'Attack' }, { key: 'Hit' }, { key: 'Effect' }, { key: ' Secondary Target' }, { key: 'rider' }];
  assert.deepEqual(inBookOrder(items, THUNDERING_ARMOR).map(i => i.key), ['Primary Target', 'Effect', ' Secondary Target', 'Attack', 'Hit', 'rider']);
});

// Migration 105: the printed order STORED for the powers the wording rule cannot read (Iron Dragon Charge prints its
// Effect above the attack with no cue). The API sends it beside `fields` as `fieldOrder`.
const IRON_DRAGON_CHARGE: Record<string, string> = {
  Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.',
  Effect: 'You charge.', Special: 'When charging, you can use this power in place of a melee basic attack.',
};
const STORED = ['Effect', 'Target', 'Attack', 'Hit'];

test('a stored order wins: its lines take their derived places in its order, every other line stays', () => {
  assert.deepEqual(labels(IRON_DRAGON_CHARGE).slice(0, 4), ['Target', 'Attack', 'Hit', 'Effect']);
  const f = withStoredOrder(IRON_DRAGON_CHARGE, STORED);
  assert.deepEqual(Object.keys(f), Object.keys(IRON_DRAGON_CHARGE), 'the order is not a field: no key loop or JSON sees it');
  assert.equal(JSON.stringify(f), JSON.stringify(IRON_DRAGON_CHARGE));
  assert.deepEqual(labels(f), ['Effect', 'Target', 'Attack', 'Hit', 'Special']);
  // The slot cards (builder picker, sheet, studio) read it too.
  const card = cardFromEntry({ name: 'Iron Dragon Charge', fields: IRON_DRAGON_CHARGE, fieldOrder: STORED } as never);
  assert.ok(card.bodyOrder && card.bodyOrder.effect < card.bodyOrder.target && card.bodyOrder.target < card.bodyOrder.attack);
});

test('a stored label the entry lacks is ignored; a line the stored order lacks keeps its derived place', () => {
  // Production's patched fields may lack a line the XML had ("Miss") or carry one it did not ("Secondary Target").
  const f = withStoredOrder({ ...IRON_DRAGON_CHARGE, ' Secondary Target': 'One creature adjacent' }, ['Effect', 'Target', 'Attack', 'Hit', 'Miss']);
  assert.deepEqual(orderedPowerStatLines(f).map(l => l.key), ['Effect', 'Target', 'Attack', 'Hit', ' Secondary Target', 'Special']);
  // No stored order (most powers, or the API before 105): the derived order, the same object.
  assert.equal(withStoredOrder(IRON_DRAGON_CHARGE, null), IRON_DRAGON_CHARGE);
  assert.equal(storedLineOrder(IRON_DRAGON_CHARGE), null);
});
