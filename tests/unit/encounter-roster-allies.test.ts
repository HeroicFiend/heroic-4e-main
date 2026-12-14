/**
 * G9HYolsS6ytjAaeA4bUm: custom companions and NPCs in encounters.
 *
 * A saved encounter row from a homebrew pack carries the builder's whole stat block
 * (`monsterData`); the resolver used to ignore it and look the monster up by NAME —
 * so a builder monster sharing a name with a compendium entry came back as the
 * compendium's, and a companion (no compendium entry at all) became a generated
 * brute. Rows flagged `ally` (companions, NPCs on the party's side) resolve to the
 * same block, are worth no XP against the budget, and carry the flag through so the
 * VTT spawns them on the party's side.
 *
 * Run: node --import tsx --test tests/unit/encounter-roster-allies.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveEncounterRoster } from '../../packages/client/src/utils/resolveEncounterRoster.ts';

const splug = {
  id: 'splug', name: 'Splug', level: 3, role: 'skirmisher', groupRole: 'standard', hp: 38, bloodiedValue: 19,
  isCompanion: true, healingSurges: 6, surgeValue: 9,
  powers: [{ id: 'p1', name: 'Shortsword', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], attackType: 'melee', range: 'Melee 1', attackBonus: 8, defense: 'AC', hitDamage: '1d6 + 3 damage', isBasicAttack: true, sortOrder: 0 }],
  traits: [], abilities: { str: 14, con: 12, dex: 17, int: 10, wis: 12, cha: 10 },
};

test('an ally row resolves to its own stat block, worth no XP, and keeps the ally flag', async () => {
  const [row] = await resolveEncounterRoster(
    [{ name: 'Splug', level: 3, groupRole: 'standard', role: 'skirmisher', xp: 150, qty: 1, monsterData: JSON.stringify(splug), ally: true }],
    [],
  );
  assert.equal(row.monster.name, 'Splug');
  assert.equal(row.monster.hp, 38, 'the block came from monsterData, not a generated stand-in');
  assert.equal(row.monster.powers[0]?.name, 'Shortsword');
  assert.equal(row.xpEach, 0, 'a companion adds nothing to the encounter budget');
  assert.equal(row.ally, true);
});

test('a homebrew monster row reads its own block before any lookup by name', async () => {
  const library = [{ ...splug, id: 'other', name: 'Splug', hp: 999, isCompanion: false }];
  const [row] = await resolveEncounterRoster(
    [{ name: 'Splug', level: 3, groupRole: 'standard', xp: 150, qty: 2, monsterData: JSON.stringify({ ...splug, isCompanion: false }) }],
    library as never,
  );
  assert.equal(row.monster.hp, 38, 'the row\'s own block wins over the same-named library monster');
  assert.equal(row.count, 2);
  assert.equal(row.xpEach, 150);
  assert.equal(row.ally, undefined);
});

test('a row without a block still resolves through the library by name', async () => {
  const [row] = await resolveEncounterRoster(
    [{ name: 'Splug', level: 3, groupRole: 'standard', qty: 1 }],
    [splug as never],
  );
  assert.equal(row.monster.hp, 38);
  assert.equal(row.xpEach > 0, true, 'a monster row keeps its XP');
});
