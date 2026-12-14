/**
 * 0.8.354 (tracker uUt8YDIxS3ympd1nXFv1): a spellbook's pairs at an engine seat share one use
 * (packages/client/src/proving/spellbookGroups.ts).
 *
 * Run: node --import tsx --test tests/unit/r354-spellbook-groups.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { SPELLBOOK_GROUP, applySpellbookGroups } from '../../packages/client/src/proving/spellbookGroups.js';

type Card = { name: string; variantGroup?: string; groupChoice?: string };
const PAIRS = [
  { usage: 'Daily', level: 1, ids: ['sleep', 'sphere'] as [string, string], names: ['Sleep', 'Flaming Sphere'] as [string, string] },
  { usage: 'Utility', level: 2, ids: ['shield', 'retreat'] as [string, string], internalIds: ['ID_SHIELD', 'ID_RETREAT'] as [string, string], names: ['Shield', 'Expeditious Retreat'] as [string, string] },
];

describe('0.8.354 — the two spells of a spellbook slot are one use at an engine seat', () => {
  it('both cards of a pair get one group; the other powers are untouched', () => {
    const cards: Card[] = [{ name: 'Magic Missile' }, { name: 'Sleep' }, { name: 'Flaming Sphere' }, { name: 'Shield' }, { name: 'Expeditious Retreat' }, { name: 'Burning Hands' }];
    const spans = [{ ids: ['mm'], from: 0 }, { ids: ['sleep'], from: 1 }, { ids: ['sphere'], from: 2 }, { ids: ['shield'], from: 3 }, { ids: ['retreat'], from: 4 }, { ids: ['bh'], from: 5 }];
    const done = applySpellbookGroups(cards, spans, PAIRS);
    assert.deepEqual(done.map(d => `${d.a}/${d.b}`), ['Sleep/Flaming Sphere', 'Shield/Expeditious Retreat']);
    assert.equal(cards[1].variantGroup, `${SPELLBOOK_GROUP}sleep|sphere`);
    assert.equal(cards[2].variantGroup, cards[1].variantGroup);
    assert.equal(cards[3].variantGroup, cards[4].variantGroup);
    assert.notEqual(cards[1].variantGroup, cards[3].variantGroup);
    assert.equal(cards[0].variantGroup, undefined);
    assert.equal(cards[5].variantGroup, undefined);
  });

  it('a spell seated as several cards (two sizes, two hands) brings all of them into the pair\'s group', () => {
    const cards: Card[] = [{ name: 'Sleep', variantGroup: 'variant:sleep' }, { name: 'Sleep (larger)', variantGroup: 'variant:sleep' }, { name: 'Flaming Sphere' }];
    applySpellbookGroups(cards, [{ ids: ['sleep'], from: 0 }, { ids: ['sphere'], from: 2 }], PAIRS);
    assert.deepEqual(cards.map(c => c.variantGroup), Array(3).fill(`${SPELLBOOK_GROUP}sleep|sphere`));
  });

  it('a pair found by its internal ids (a granted card) is grouped too', () => {
    const cards: Card[] = [{ name: 'Shield' }, { name: 'Expeditious Retreat' }];
    applySpellbookGroups(cards, [{ ids: ['ID_SHIELD'], from: 0 }, { ids: ['ID_RETREAT'], from: 1 }], PAIRS);
    assert.ok(cards[0].variantGroup?.startsWith(SPELLBOOK_GROUP));
    assert.equal(cards[0].variantGroup, cards[1].variantGroup);
  });

  it('a spell that seated no card (it would not compile, a poison slot) leaves its twin alone', () => {
    const cards: Card[] = [{ name: 'Sleep' }];
    assert.deepEqual(applySpellbookGroups(cards, [{ ids: ['sleep'], from: 0 }, { ids: ['sphere'], from: 1 }], PAIRS), []);
    assert.equal(cards[0].variantGroup, undefined);
  });

  it('cards seated after the sheet\'s powers (the `end` bound) are never swept into the last spell\'s span', () => {
    const cards: Card[] = [{ name: 'Sleep' }, { name: 'Flaming Sphere' }, { name: 'Second Wind' }];
    applySpellbookGroups(cards, [{ ids: ['sleep'], from: 0 }, { ids: ['sphere'], from: 1 }], PAIRS, 2);
    assert.equal(cards[2].variantGroup, undefined);
  });

  it('no pairs, nothing happens', () => {
    const cards: Card[] = [{ name: 'Sleep' }];
    assert.deepEqual(applySpellbookGroups(cards, [{ ids: ['sleep'], from: 0 }], undefined), []);
  });

  // Update 2 (W1-MAGE): each card says WHICH spell of the pair it is, so the engine can hold the day's choice across a
  // short rest (shared engine/groupChoice.ts; packages/shared/tests/combat/u2-group-choice.test.ts).
  it('Update 2: every card of a spell carries that spell as its choice — both sizes of one spell the same', () => {
    const cards: Card[] = [{ name: 'Sleep' }, { name: 'Sleep (larger)' }, { name: 'Flaming Sphere' }, { name: 'Magic Missile' }];
    applySpellbookGroups(cards, [{ ids: ['sleep'], from: 0 }, { ids: ['sphere'], from: 2 }, { ids: ['mm'], from: 3 }], PAIRS);
    assert.deepEqual(cards.map(c => c.groupChoice), ['sleep', 'sleep', 'sphere', undefined]);
  });

  it('Update 2: a pair found by its internal ids still names its choices by the pair’s own ids (what the table’s prepared mark uses)', () => {
    const cards: Card[] = [{ name: 'Shield' }, { name: 'Expeditious Retreat' }];
    applySpellbookGroups(cards, [{ ids: ['ID_SHIELD'], from: 0 }, { ids: ['ID_RETREAT'], from: 1 }], PAIRS);
    assert.deepEqual(cards.map(c => c.groupChoice), ['shield', 'retreat']);
  });
});
