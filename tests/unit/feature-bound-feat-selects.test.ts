import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEntry } from '../../packages/shared/src/interpreter/evaluator.ts';
import {
  createContext,
  getFeatSlotCountFromContext,
  getFeatSlotsFromContext,
  getPowerSelectionsFromContext,
} from '../../packages/shared/src/interpreter/context.ts';

// Cleric/Wizard "Ritual Casting" is a Feat select with a restricting
// Category and a default ("Ritual Caster") — CB fills it silently. We
// counted it as a general feat slot (Discord: cleric showing an extra
// slot) and never granted the default.

test('categorized + defaulted Feat select auto-grants and adds no slot', () => {
  const ctx = createContext(1);
  evaluateEntry({
    internalId: 'ID_TEST_RITUAL_CASTING', name: 'Ritual Casting', elementType: 'Class Feature',
    rules: [{ tag: 'select', attrs: { type: 'Feat', number: '1', default: 'Ritual Caster', Category: 'Ritual Casting' } }],
  } as any, ctx);
  assert.equal(getFeatSlotCountFromContext(ctx), 0);
  assert.ok(ctx.grantedNames.has('Ritual Caster'));
});

test('plain Feat selects still count as general slots', () => {
  const ctx = createContext(1);
  evaluateEntry({
    internalId: 'ID_TEST_LEVEL_1', name: '1', elementType: 'Level',
    rules: [{ tag: 'select', attrs: { type: 'Feat', number: '1' } }],
  } as any, ctx);
  assert.equal(getFeatSlotCountFromContext(ctx), 1);
  assert.equal(getFeatSlotsFromContext(ctx).length, 1);
});

test('Dilettante-family $$NOT_CLASS Power selects are not generic power slots', () => {
  const ctx = createContext(1);
  evaluateEntry({
    internalId: 'ID_TEST_DILETTANTE', name: 'Dilettante', elementType: 'Racial Trait',
    rules: [{ tag: 'select', attrs: { name: 'Dilettante', type: 'Power', number: '1', Category: '$$NOT_CLASS,at-will,1' } }],
  } as any, ctx);
  evaluateEntry({
    internalId: 'ID_TEST_LEVEL_1', name: '1', elementType: 'Level',
    rules: [{ tag: 'select', attrs: { type: 'Power', number: '2', Category: '$$CLASS,at-will,1' } }],
  } as any, ctx);
  const slots = getPowerSelectionsFromContext(ctx);
  // The two class at-wills count; the Dilettante pick does not.
  assert.equal(slots.filter(s => s.usage === 'At-Will').length, 2);
  // The selection itself stays pending for the race step's choice UI.
  assert.equal(ctx.pendingSelections.filter(s => s.name === 'Dilettante').length, 1);
});

test('categorized but un-defaulted Feat select stays pending, not a general slot', () => {
  const ctx = createContext(1);
  evaluateEntry({
    internalId: 'ID_TEST_BONUS', name: 'Bonus Expertise', elementType: 'Class Feature',
    rules: [{ tag: 'select', attrs: { type: 'Feat', number: '1', Category: 'Expertise' } }],
  } as any, ctx);
  assert.equal(getFeatSlotCountFromContext(ctx), 0);
  assert.equal(ctx.pendingSelections.length, 1); // surfaced to choice UI instead
});
