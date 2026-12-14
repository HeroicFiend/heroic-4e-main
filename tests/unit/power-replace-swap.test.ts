/**
 * Direct power swaps — <replace power-replace="NEW_ID:OLD_ID"> (wave-2 H2).
 * Skald Training says "You swap your majestic word for the skald's aura
 * power"; the interpreter recorded the replacement but nothing consumed it,
 * so the character kept Majestic Word and never gained Skald's Aura.
 * The both-ID form now applies to grantedIds at evaluation time.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from '../../packages/shared/src/interpreter/context.js';
import { evaluateEntry } from '../../packages/shared/src/interpreter/evaluator.js';
import type { EntryWithRules } from '../../packages/shared/src/interpreter/types.js';

const MAJESTIC_WORD = 'ID_FMP_POWER_2339';
const SKALDS_AURA = 'ID_FMP_POWER_15849';

const bardFeature: EntryWithRules = {
  internalId: 'ID_FMP_CLASS_FEATURE_696', name: 'Majestic Word', elementType: 'Class Feature',
  rules: [{ tag: 'grant', attrs: { name: MAJESTIC_WORD, type: 'Power' }, children: [] }],
} as any;

const skaldTraining: EntryWithRules = {
  internalId: 'ID_FMP_FEAT_3668', name: 'Skald Training', elementType: 'Feat',
  rules: [{ tag: 'replace', attrs: { 'power-replace': `${SKALDS_AURA}:${MAJESTIC_WORD}` }, children: [] }],
} as any;

test('power-replace NEW:OLD swaps the granted power (Skald Training)', () => {
  const ctx = createContext(1);
  evaluateEntry(bardFeature, ctx);
  assert.ok(ctx.grantedIds.has(MAJESTIC_WORD));

  evaluateEntry(skaldTraining, ctx, (id) =>
    id === SKALDS_AURA ? ({ internalId: id, name: "Skald's Aura", rules: [] } as any) : null);
  assert.ok(!ctx.grantedIds.has(MAJESTIC_WORD), 'old power removed');
  assert.ok(ctx.grantedIds.has(SKALDS_AURA), 'new power granted');
  assert.ok(ctx.grantedNames.has("Skald's Aura"), 'new power name available for requires checks');
});

test('power-replace no-ops when the old power was never granted', () => {
  const ctx = createContext(1);
  evaluateEntry(skaldTraining, ctx);
  assert.ok(!ctx.grantedIds.has(SKALDS_AURA), 'swap does not fire without the old power');
});

test('slot-spec power-replace ("binding bola:encounter,3+") stays a schedule entry', () => {
  const ctx = createContext(3);
  const bolaNovice: EntryWithRules = {
    internalId: 'ID_TEST_BOLA', name: 'Bola Novice', elementType: 'Feat',
    rules: [{ tag: 'replace', attrs: { 'power-replace': 'binding bola:encounter,3+' }, children: [] }],
  } as any;
  evaluateEntry(bolaNovice, ctx);
  assert.equal(ctx.replacements.length, 1);
  assert.ok(!ctx.grantedIds.has('binding bola'), 'name-form target never touches grantedIds');
});
