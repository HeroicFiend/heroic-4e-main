/**
 * 0.8.354 (tracker uUt8YDIxS3ympd1nXFv1 — "The wizard gets two daily powers"): the spellbook's pairs
 * (packages/shared/src/rules/spellbookPairs.ts). PHB p.158: two daily (or utility) spells known per slot, one of them
 * prepared after an extended rest.
 *
 * Run: node --import tsx --test tests/unit/r354-spellbook-pairs.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { hasSpellbookFeature, isSpellbookSlot, preparedMark, spellbookPairOf, spellbookPairsOf, stampSpellbookPairs, unpreparedSpells } from '../../packages/shared/src/rules/spellbookPairs.js';

// The tester's "Matrix Wizard" (level 5, PHB Wizard) as the store lists it on 2026-11-11: the BOOK's slots first, the
// class's own after them, named by their level.
const REAL_WIZARD = [
  { usage: 'Daily', slotLevel: 1, source: 'Spellbook' }, { usage: 'Daily', slotLevel: 5, source: 'Spellbook' },
  { usage: 'Utility', slotLevel: 2, source: 'Spellbook' },
  { usage: 'Daily', slotLevel: 1, source: '1' }, { usage: 'Utility', slotLevel: 2, source: '2' }, { usage: 'Daily', slotLevel: 5, source: '5' },
];
const REAL_WIZARD_PICKS = {
  'Daily:0': { id: 'acid-arrow', name: 'Acid Arrow' }, 'Daily:1': { id: 'acid-mire', name: 'Acid Mire' },
  'Utility:0': { id: 'arcane-insight', name: 'Arcane Insight' },
  'Daily:2': { id: 'arcane-whirlwind', name: 'Arcane Whirlwind' }, 'Utility:1': { id: 'charm', name: 'Charm of Protection' },
  'Daily:3': { id: 'icy-grasp', name: "Bigby's Icy Grasp" },
};
// The tester's "Matrix Mage" (level 5, Essentials): each level entry grants its pick twice, the feature "Mage's
// Spellbook" names no slot of its own.
const REAL_MAGE = [
  { usage: 'At-Will', slotLevel: 1, source: 'Level 1 Mage At-Will Powers' }, { usage: 'At-Will', slotLevel: 1, source: 'Level 1 Mage At-Will Powers' },
  { usage: 'Encounter', slotLevel: 1, source: 'Level 1 Mage Encounter Powers' }, { usage: 'Encounter', slotLevel: 1, source: 'Level 1 Mage Encounter Powers' },
  { usage: 'Daily', slotLevel: 1, source: 'Level 1 Mage Daily Powers' }, { usage: 'Daily', slotLevel: 1, source: 'Level 1 Mage Daily Powers' },
  { usage: 'Utility', slotLevel: 2, source: 'Level 2 Mage Utility Powers' }, { usage: 'Utility', slotLevel: 2, source: 'Level 2 Mage Utility Powers' },
  { usage: 'Encounter', slotLevel: 3, source: 'Level 3 Mage Encounter Powers' }, { usage: 'Encounter', slotLevel: 3, source: 'Level 3 Mage Encounter Powers' },
  { usage: 'Daily', slotLevel: 5, source: 'Level 5 Mage Daily Powers' }, { usage: 'Daily', slotLevel: 5, source: 'Level 5 Mage Daily Powers' },
];
const REAL_MAGE_PICKS = {
  'At-Will:0': { id: 'mm', name: 'Magic Missile' }, 'At-Will:1': { id: 'ab', name: 'Arc Lightning' },
  'Encounter:0': { id: 'astral-wasp', name: 'Astral Wasp' }, 'Encounter:1': { id: 'burning-hands', name: 'Burning Hands' },
  'Daily:0': { id: 'acid-arrow', name: 'Acid Arrow' }, 'Daily:1': { id: 'arcane-whirlwind', name: 'Arcane Whirlwind' },
  'Utility:0': { id: 'arcane-insight', name: 'Arcane Insight' }, 'Utility:1': { id: 'charm', name: 'Charm of Protection' },
  'Encounter:2': { id: 'arcane-bolt', name: 'Arcane Bolt' }, 'Encounter:3': { id: 'blissful', name: 'Blissful Ignorance' },
  'Daily:2': { id: 'acid-mire', name: 'Acid Mire' }, 'Daily:3': { id: 'icy-grasp', name: "Bigby's Icy Grasp" },
};

describe('0.8.354 — the two shapes the compendium seats a spellbook in', () => {
  it('the PHB Wizard as saved: book slots first, class slots named by level — three pairs by usage and level', () => {
    assert.deepEqual(spellbookPairsOf(REAL_WIZARD, REAL_WIZARD_PICKS).map(p => [p.usage, p.level, p.a.name, p.b.name]), [
      ['Daily', 1, 'Arcane Whirlwind', 'Acid Arrow'],
      ['Daily', 5, "Bigby's Icy Grasp", 'Acid Mire'],
      ['Utility', 2, 'Charm of Protection', 'Arcane Insight'],
    ]);
  });

  it('the Essentials Mage: the level entry grants the pick twice — encounter, daily and utility pairs, never the at-wills', () => {
    const pairs = spellbookPairsOf(REAL_MAGE, REAL_MAGE_PICKS, true);
    assert.deepEqual(pairs.map(p => `${p.usage} ${p.level}: ${p.a.name} / ${p.b.name}`), [
      'Encounter 1: Astral Wasp / Burning Hands',
      'Daily 1: Acid Arrow / Arcane Whirlwind',
      'Utility 2: Arcane Insight / Charm of Protection',
      'Encounter 3: Arcane Bolt / Blissful Ignorance',
      "Daily 5: Acid Mire / Bigby's Icy Grasp",
    ]);
  });

  it('the same doubled slots WITHOUT a spellbook feature are two powers the class has', () => {
    assert.deepEqual(spellbookPairsOf(REAL_MAGE, REAL_MAGE_PICKS, false), []);
    assert.deepEqual(spellbookPairsOf(REAL_MAGE, REAL_MAGE_PICKS), []);
  });

  it('three slots of one source at a level are not a pair (fail closed)', () => {
    const three = [...REAL_MAGE, { usage: 'Daily', slotLevel: 5, source: 'Level 5 Mage Daily Powers' }];
    assert.ok(!spellbookPairsOf(three, { ...REAL_MAGE_PICKS, 'Daily:4': { id: 'z', name: 'Z' } }, true).some(p => p.usage === 'Daily' && p.level === 5));
  });

  it('the feature is named by what the rules granted', () => {
    assert.equal(hasSpellbookFeature(['Arcane Implement Mastery', "Mage's Spellbook"]), true);
    assert.equal(hasSpellbookFeature(new Set(['Spellbook', 'Cantrips'])), true);
    assert.equal(hasSpellbookFeature(['Ritual Caster', 'Cantrips']), false);
  });
});

describe('0.8.354 — the prepared ENCOUNTER spell of a Mage stays the choice of the day across a short rest', () => {
  const stamped = stampSpellbookPairs(spellbookPairsOf(REAL_MAGE, REAL_MAGE_PICKS, true));

  it('cast Burning Hands: Astral Wasp is not prepared', () => {
    assert.equal(unpreparedSpells(stamped, id => id === 'burning-hands').get('astral-wasp'), 'Burning Hands');
  });

  it('after the short rest Burning Hands is back (not used) — the mark keeps Astral Wasp unprepared', () => {
    const prepared = new Set([preparedMark('burning-hands')]);
    const u = unpreparedSpells(stamped, () => false, id => prepared.has(preparedMark(id)));
    assert.equal(u.get('astral-wasp'), 'Burning Hands');
    assert.equal(u.has('burning-hands'), false);
  });

  it('the mark wins over what happens to be used (a table that allowed the other spell once)', () => {
    const prepared = new Set([preparedMark('burning-hands')]);
    const u = unpreparedSpells(stamped, id => id === 'astral-wasp', id => prepared.has(preparedMark(id)));
    assert.equal(u.get('astral-wasp'), 'Burning Hands');
  });

  it('finds the pair a power is in by its id', () => {
    assert.deepEqual(spellbookPairOf(stamped, 'astral-wasp')?.names, ['Astral Wasp', 'Burning Hands']);
    assert.equal(spellbookPairOf(stamped, 'mm'), null);
  });
});

// A level-5 wizard as the store lists it (class slots, then the book's copies — the order the pick keys follow).
const SLOTS = [
  { usage: 'At-Will', slotLevel: 1, source: 'Wizard' }, { usage: 'At-Will', slotLevel: 1, source: 'Wizard' },
  { usage: 'Encounter', slotLevel: 1, source: 'Wizard' }, { usage: 'Encounter', slotLevel: 3, source: 'Wizard' },
  { usage: 'Daily', slotLevel: 1, source: 'Wizard' }, { usage: 'Daily', slotLevel: 5, source: 'Wizard' },
  { usage: 'Utility', slotLevel: 2, source: 'Wizard' },
  { usage: 'Daily', slotLevel: 1, source: 'Spellbook' }, { usage: 'Daily', slotLevel: 5, source: 'Spellbook' },
  { usage: 'Utility', slotLevel: 2, source: 'Spellbook' },
];
const PICKS = {
  'Daily:0': { id: 'sleep', name: 'Sleep', internalId: 'ID_FMP_POWER_1' },
  'Daily:1': { id: 'fireball', name: 'Fireball' },
  'Daily:2': { id: 'flaming-sphere', name: 'Flaming Sphere', internalId: 'ID_FMP_POWER_2' },
  'Daily:3': { id: 'web', name: 'Web' },
  'Utility:0': { id: 'shield', name: 'Shield' },
  'Utility:1': { id: 'expeditious', name: 'Expeditious Retreat' },
  'Encounter:0': { id: 'burning-hands', name: 'Burning Hands' },
};

describe('0.8.354 — a spellbook\'s pairs', () => {
  it('each book copy pairs with the class slot of its usage and level', () => {
    const pairs = spellbookPairsOf(SLOTS, PICKS);
    assert.deepEqual(pairs.map(p => [p.usage, p.level, p.a.name, p.b.name]), [
      ['Daily', 1, 'Sleep', 'Flaming Sphere'],
      ['Daily', 5, 'Fireball', 'Web'],
      ['Utility', 2, 'Shield', 'Expeditious Retreat'],
    ]);
  });

  it('a class with no spellbook has none; a copy whose twin is unpicked, or the same spell twice, is no pair', () => {
    assert.deepEqual(spellbookPairsOf(SLOTS.filter(s => s.source !== 'Spellbook'), PICKS), []);
    assert.deepEqual(spellbookPairsOf(SLOTS, { ...PICKS, 'Daily:2': null }).map(p => p.a.name), ['Fireball', 'Shield']);
    assert.deepEqual(spellbookPairsOf(SLOTS, { ...PICKS, 'Daily:2': { id: 'sleep', name: 'Sleep' } }).map(p => p.a.name), ['Fireball', 'Shield']);
  });

  it('a copy at a level with no class slot of its usage pairs with nothing (fail closed)', () => {
    const odd = [...SLOTS, { usage: 'Daily', slotLevel: 9, source: 'Remembered Wizardry' }];
    assert.equal(spellbookPairsOf(odd, { ...PICKS, 'Daily:4': { id: 'x', name: 'X' } }).length, 3);
  });

  it('reads the features the builder badges as book copies', () => {
    for (const source of ['Spellbook', "Mage's Spellbook", 'Sword Magic', 'Remembered Wizardry', 'Aerenal Arcanist']) assert.equal(isSpellbookSlot({ usage: 'Daily', slotLevel: 1, source }), true, source);
    for (const source of ['Wizard', 'House Rule', '', null]) assert.equal(isSpellbookSlot({ usage: 'Daily', slotLevel: 1, source }), false, String(source));
  });
});

describe('0.8.354 — one of each pair is the day\'s prepared spell', () => {
  const stamped = stampSpellbookPairs(spellbookPairsOf(SLOTS, PICKS));

  it('the stamp carries ids (and internal ids where the build has them) and names', () => {
    assert.deepEqual(stamped[0], { usage: 'Daily', level: 1, ids: ['sleep', 'flaming-sphere'], names: ['Sleep', 'Flaming Sphere'], internalIds: ['ID_FMP_POWER_1', 'ID_FMP_POWER_2'] });
    assert.deepEqual(stamped[1], { usage: 'Daily', level: 5, ids: ['fireball', 'web'], names: ['Fireball', 'Web'] });
  });

  it('nothing used: both spells of every pair are open', () => {
    assert.equal(unpreparedSpells(stamped, () => false).size, 0);
  });

  it('the report: Sleep cast — Flaming Sphere is not prepared today (by either of its ids); the other pairs are untouched', () => {
    const u = unpreparedSpells(stamped, id => id === 'sleep');
    assert.deepEqual([...u.entries()], [['flaming-sphere', 'Sleep'], ['ID_FMP_POWER_2', 'Sleep']]);
  });

  it('used under its internal id (a granted or engine card) counts the same', () => {
    assert.deepEqual([...unpreparedSpells(stamped, id => id === 'ID_FMP_POWER_2').keys()], ['sleep', 'ID_FMP_POWER_1']);
  });

  it('both used (the table allowed it): nothing more is locked; after the extended rest (nothing used) both are open again', () => {
    assert.equal(unpreparedSpells(stamped, id => id === 'sleep' || id === 'flaming-sphere').size, 0);
    assert.equal(unpreparedSpells(stamped, () => false).size, 0);
    assert.equal(unpreparedSpells(null, () => true).size, 0);
  });
});
