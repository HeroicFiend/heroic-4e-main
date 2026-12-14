/**
 * 0.8.360 — resistances to one damage type do not add (interpreter/resistStacking.ts).
 *
 *   "Not Cumulative: Resistances against the same damage type are not cumulative. Only the highest resistance
 *    applies." (Rules Compendium p. 225)
 *
 * The rules below are the elements' own, as the compendium serves them (scripts/qa-tmp/resist-census-1112.mjs); each
 * expectation is the printed text of the elements involved. Before: every row was added (a tiefling from Calimshan
 * read resist 9 fire; a Legendary Hexblade of the Infernal Pact read 45 at level 21).
 *
 * Run: node --import tsx --test tests/unit/resist-stacking-1112.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createContext, resolveDeferredStatRefs, pushTypedStatBonus } from '../../packages/shared/src/interpreter/context.js';
import { evaluateEntry } from '../../packages/shared/src/interpreter/evaluator.js';
import { restackResistances, resistanceBreakdown, restatedGrantRows } from '../../packages/shared/src/interpreter/resistStacking.js';
import type { EntryWithRules } from '../../packages/shared/src/interpreter/types.js';

type Row = Record<string, string>;
const entry = (internalId: string, name: string, rows: Row[]): EntryWithRules =>
  ({ internalId, name, elementType: 'Class Feature', rules: rows.map(attrs => ({ tag: 'statadd', attrs })) } as unknown as EntryWithRules);

// "You have resist fire 5 + one-half your level."
const TIEFLING = entry('ID_FMP_RACIAL_TRAIT_39', 'Fire Resistance', [
  { name: '_generic fire resist', value: '+5' },
  { name: '_generic fire resist', value: '+HALF-LEVEL' },
  { name: 'resist:fire', value: '_generic fire resist', type: 'resist' },
]);
// "Resist 4 fire. At 11th level, your resistance improves to 7. At 21st level, it improves to 10."
const CALIMSHAN = entry('ID_H4E_CALIMSHAN_BENEFIT', 'Calimshan Benefit', [
  { name: 'resist:fire', type: 'resist', value: '+4' },
  { name: 'resist:fire', type: 'resist', value: '+7', requires: 'Paragon Tier' },
  { name: 'resist:fire', type: 'resist', value: '+10', requires: 'Epic Tier' },
]);
const ring = (id: string, name: string, n: number, kind = 'fire') => entry(id, name, [{ name: `resist:${kind}`, type: 'resist', value: `+${n}` }]);
// "You gain resist 10 fire. If you already have fire resistance as a racial trait, it increases by 5."
const DEVILS_PAWN = entry('ID_FMP_CLASS_FEATURE_3948', "Level 10 Devil's Pawn Feature", [
  { name: 'resist:fire', value: '+10', type: 'resist', zero: 'true' },
  { name: 'resist:fire', value: '+5', 'non-zero': 'true' },
]);
// "You gain resist 10 fire, or resist 5 to any damage that includes fire, …" — one amount, written twice.
const VOLCANIC = entry('ID_FMP_CLASS_FEATURE_4372', 'Volcanic Resistance', [
  { name: 'resist:fire', value: '+10', type: 'resist', zero: 'true' },
  { name: 'resist:fire', value: '+10', type: 'resist', 'non-zero': 'true' },
]);
// "You gain resist fire 5. If you already have resist fire, increase your resistance by 2."
const BOOK_IMP = entry('ID_FMP_FAMILIAR_10', 'Book Imp', [
  { name: 'resist:fire', value: '+5', type: 'resist', zero: 'true' },
  { name: 'resist:fire', value: '+2', type: 'resist', 'non-zero': 'true' },
]);
// "You gain resist 5 fire. This resistance increases to 10 at 11th level and 15 at 21st level. If you already have
//  fire resistance, it instead increases by 5." (the data's rows give +5 a tier to a character who has one — as before)
const FIREDANCER = entry('ID_FMP_FEAT_3729', 'Firedancer', [
  { name: 'resist:fire', value: '+5', type: 'resist', zero: 'true' },
  { name: 'resist:fire', value: '+5', type: 'resist', 'non-zero': 'true' },
  { name: 'resist:fire', value: '+5', type: 'resist', requires: '11 level', zero: 'true' },
  { name: 'resist:fire', value: '+5', type: 'resist', requires: '11 level', 'non-zero': 'true' },
  { name: 'resist:fire', value: '+5', type: 'resist', requires: '21 level', zero: 'true' },
  { name: 'resist:fire', value: '+5', type: 'resist', requires: '21 level', 'non-zero': 'true' },
]);
// "You gain resist 5 cold. The resistance increases to 10 at 11th level and 15 at 21st level." — untyped, additive.
const COLD_ADAPTATION = entry('ID_FMP_FEAT_COLD', 'Cold Adaptation', [
  { name: 'resist:cold', value: '+5' },
  { name: 'resist:cold', value: '+5', requires: 'Paragon Tier' },
  { name: 'resist:cold', value: '+5', requires: 'Epic Tier' },
]);
// "If you already have fire resistance, it increases by 5." — untyped.
const GUARDIAN_OF_THE_FLAME = entry('ID_FMP_CLASS_FEATURE_GOTF', 'Guardian of the Flame', [{ name: 'resist:fire', value: '+5' }]);
// "Increase your resistance to fire by one-half your level, …" — untyped.
const FORGED_IN_FLAME = entry('ID_FMP_CLASS_FEATURE_FIF', 'Forged in Flame', [{ name: 'resist:fire', value: '+HALF-LEVEL' }]);
// "You gain resist 5 fire. If you already have fire resistance, it increases by 5." — a typed +5 (PRINTED_STACKING).
const FIREBLESSED = entry('ID_FMP_CLASS_FEATURE_2522', 'Fireblessed', [{ name: 'resist:fire', type: 'resist', value: '+5' }]);
// "You gain resist 10 fire … At 21st level, the resistance increases to 20. If you already have resist 10 fire or
//  higher (or resist 20 fire or higher at 21st level), your resistance increases by 5."
const INFERNAL_ASPECT = entry('ID_WOG_LEGENDARY_HEXBLADE_CLASS_FEATURE_2B', 'Level 11 Infernal Pact Aspect (Legendary Hexblade)', [
  { name: 'resist:fire', value: '10' },
  { name: 'resist:fire', value: '20', requires: '21 level' },
]);
// "You gain resist 10 necrotic … If you already have necrotic resistance that is equal to or higher than the
//  resistance granted by this feature, that resistance instead increases by 5."
const GLOOM_ASPECT = entry('ID_FMP_CLASS_FEATURE_3735', 'Level 11 Gloom Pact Aspect (Legendary Hexblade)', [
  { name: 'resist:necrotic', type: 'resist', value: '+10' },
]);
// "The resistances granted by the bracelet of the radiant storm increase to 10."
const BRACELET = entry('ID_FMP_MAGIC_ITEM_BRACELET', 'Bracelet of the Radiant Storm (paragon tier)', [
  { name: 'resist:radiant', type: 'resist', value: '+5' }, { name: 'resist:lightning', type: 'resist', value: '+5' },
]);
const GIFTS_5 = entry('ID_FMP_ITEM_SET_GIFTS_5', 'Gifts for the Queen (5)', [
  { name: 'resist:radiant', type: 'resist', value: '+10' }, { name: 'resist:lightning', type: 'resist', value: '+10' },
]);

function seat(level: number, entries: EntryWithRules[]) {
  const ctx = createContext(level);
  if (level >= 11) ctx.grantedNames.add('Paragon Tier');
  if (level >= 21) ctx.grantedNames.add('Epic Tier');
  for (const e of entries) evaluateEntry(e, ctx);
  resolveDeferredStatRefs(ctx);
  restackResistances(ctx);
  return ctx;
}
const resist = (level: number, entries: EntryWithRules[], kind = 'fire') => seat(level, entries).stats.get(`resist:${kind}`) ?? 0;

describe('two sources of one resistance: the highest applies', () => {
  it('a tiefling from Calimshan has the racial resistance, not the two added (was 9 at level 1)', () => {
    assert.equal(resist(1, [TIEFLING, CALIMSHAN]), 5);
    assert.equal(resist(1, [CALIMSHAN, TIEFLING]), 5, 'in either order');
    assert.equal(resist(11, [TIEFLING, CALIMSHAN]), 10);
    assert.equal(resist(21, [TIEFLING, CALIMSHAN]), 15);
  });

  it('each alone is what it prints', () => {
    assert.deepEqual([1, 11, 21].map(l => resist(l, [TIEFLING])), [5, 10, 15]);
    assert.deepEqual([1, 11, 21].map(l => resist(l, [CALIMSHAN])), [4, 7, 10]);
  });

  it('two worn items: resist 5 and resist 10 are resist 10 (was 15); another damage type is its own', () => {
    assert.equal(resist(5, [ring('R1', 'Ring A', 5), ring('R2', 'Ring B', 10)]), 10);
    const ctx = seat(5, [ring('R1', 'Ring A', 5), ring('R2', 'Ring B', 10), ring('R3', 'Cloak', 5, 'cold')]);
    assert.equal(ctx.stats.get('resist:cold'), 5);
  });

  it('two copies of one item are two sources', () => {
    const r = ring('R1', 'Ring A', 5);
    assert.equal(resist(5, [r, r]), 5);
  });

  it('an item set that raises its own item\'s resistance (Gifts for the Queen: "increase to 10") reads 10, not 15', () => {
    assert.equal(resist(15, [BRACELET, GIFTS_5], 'radiant'), 10);
    assert.equal(resist(15, [BRACELET, GIFTS_5], 'lightning'), 10);
  });

  it('an item property the builder read from text (typed "item") is a source of its own', () => {
    const ctx = createContext(5);
    evaluateEntry(TIEFLING, ctx);
    pushTypedStatBonus(ctx, 'resist:fire', { value: 5, type: 'item', source: 'Some Armor' });
    resolveDeferredStatRefs(ctx);
    restackResistances(ctx);
    assert.equal(ctx.stats.get('resist:fire'), 7, 'the tiefling\'s 5 + 2 is the highest');
  });
});

describe('a row printed as an increase still adds', () => {
  it('"if you already have fire resistance, it increases by 5" (Devil\'s Pawn: a non-zero row)', () => {
    assert.equal(resist(10, [TIEFLING, DEVILS_PAWN]), 15);
    assert.equal(resist(10, [DEVILS_PAWN]), 10, 'and with none it is the feature\'s own 10');
  });

  it('Book Imp: 5, or +2 on one you have', () => {
    assert.equal(resist(1, [BOOK_IMP]), 5);
    assert.equal(resist(1, [TIEFLING, BOOK_IMP]), 7);
  });

  it('untyped rows (Guardian of the Flame, Forged in Flame): the data\'s own word for an increase', () => {
    assert.equal(resist(10, [TIEFLING, GUARDIAN_OF_THE_FLAME]), 15);
    assert.equal(resist(10, [GUARDIAN_OF_THE_FLAME]), 5);
    assert.equal(resist(10, [TIEFLING, FORGED_IN_FLAME]), 15);
  });

  it('the Adaptation feats are written additively and read as before', () => {
    assert.deepEqual([1, 11, 21].map(l => resist(l, [COLD_ADAPTATION], 'cold')), [5, 10, 15]);
  });

  it('Firedancer is as it was: 5 / 10 / 15 alone, and its non-zero rows on top of a resistance you have', () => {
    assert.deepEqual([1, 11, 21].map(l => resist(l, [FIREDANCER])), [5, 10, 15]);
    assert.equal(resist(1, [TIEFLING, FIREDANCER]), 10);
  });

  it('Fireblessed (a typed +5 printed "if you already have fire resistance, it increases by 5")', () => {
    assert.equal(resist(1, [FIREBLESSED]), 5);
    assert.equal(resist(1, [TIEFLING, FIREBLESSED]), 10);
  });
});

describe('one amount written for a character with no resistance and again for a character with one', () => {
  it('Volcanic Resistance on a tiefling: resist 10 at level 1 (was 15), the racial 15 at level 21', () => {
    assert.equal(resist(1, [VOLCANIC]), 10);
    assert.equal(resist(1, [TIEFLING, VOLCANIC]), 10);
    assert.equal(resist(21, [TIEFLING, VOLCANIC]), 15);
  });

  it('only a single zero / non-zero pair of one type and value is a restatement', () => {
    assert.equal(restatedGrantRows(VOLCANIC.rules).size, 1);
    assert.equal(restatedGrantRows(BOOK_IMP.rules).size, 0, 'different amounts: an increase');
    assert.equal(restatedGrantRows(FIREDANCER.rules).size, 0, 'three pairs: left as it was');
    assert.equal(restatedGrantRows(DEVILS_PAWN.rules).size, 0, 'an untyped non-zero row: an increase');
  });
});

describe('the Legendary Hexblade\'s pact aspects', () => {
  it('Infernal: resist 10 fire, 20 at 21st level (was 30)', () => {
    assert.equal(resist(11, [INFERNAL_ASPECT]), 10);
    assert.equal(resist(21, [INFERNAL_ASPECT]), 20);
  });

  it('on a tiefling: +5 while the racial resistance is not lower, else the aspect\'s own (was 20 at 11 and 45 at 21)', () => {
    assert.equal(resist(11, [TIEFLING, INFERNAL_ASPECT]), 15, 'racial 10 is not lower than 10: it increases by 5');
    assert.equal(resist(21, [TIEFLING, INFERNAL_ASPECT]), 20, 'racial 15 is lower than 20: resist 20');
    assert.equal(resist(21, [INFERNAL_ASPECT, TIEFLING]), 20, 'in either order');
  });

  it('Gloom: resist 10 necrotic, or +5 on one that is not lower', () => {
    assert.equal(resist(11, [GLOOM_ASPECT], 'necrotic'), 10);
    assert.equal(resist(11, [ring('R', 'Ring', 5, 'necrotic'), GLOOM_ASPECT], 'necrotic'), 10);
    assert.equal(resist(11, [ring('R', 'Ring', 10, 'necrotic'), GLOOM_ASPECT], 'necrotic'), 15);
  });
});

describe('the pass itself', () => {
  it('is idempotent, and keeps what a raw-only writer added', () => {
    const ctx = seat(1, [TIEFLING, CALIMSHAN]);
    ctx.stats.set('resist:fire', (ctx.stats.get('resist:fire') ?? 0) + 3);
    restackResistances(ctx);
    restackResistances(ctx);
    assert.equal(ctx.stats.get('resist:fire'), 8);
  });

  it('says which source counts and which is lower', () => {
    const ctx = seat(1, [TIEFLING, CALIMSHAN, GUARDIAN_OF_THE_FLAME]);
    const b = resistanceBreakdown(ctx, 'resist:fire');
    assert.equal(b.total, 10);
    assert.deepEqual(b.lines, [
      { source: 'Fire Resistance', value: 5, part: 'grant' },
      { source: 'Guardian of the Flame', value: 5, part: 'adds' },
      { source: 'Calimshan Benefit', value: 4, part: 'lower' },
    ]);
  });

  it('a conditional resistance stays out of the total, as before', () => {
    const cond = entry('ID_X', 'Raven Guardian', [{ name: 'resist:necrotic', type: 'resist', value: '+15', condition: 'while you are bloodied' }]);
    assert.equal(resist(21, [cond, ring('R', 'Ring', 5, 'necrotic')], 'necrotic'), 5);
  });

  it('an element granted inside another keeps the outer one\'s rows one source', () => {
    const ctx = createContext(1);
    const inner = ring('IN', 'Inner', 3);
    const outer = entry('OUT', 'Outer', [
      { name: 'resist:fire', type: 'resist', value: '+2' },
      { name: 'resist:fire', type: 'resist', value: '+2' },
    ]);
    // the evaluator nests through a grant; here the nesting is done by hand between the outer entry's two rows
    evaluateEntry(outer, ctx);
    evaluateEntry(inner, ctx);
    restackResistances(ctx);
    assert.equal(ctx.stats.get('resist:fire'), 4, 'outer 2 + 2 is one source of 4; inner 3 is lower');
  });
});
