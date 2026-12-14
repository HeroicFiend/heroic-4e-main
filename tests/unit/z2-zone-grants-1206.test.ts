/**
 * 0.8.365 (lane Z2): the by-hand table reads a zone's grants against where the attacker and the target stand and the
 * attack's kind (packages/client/src/utils/zoneGrants1206.ts). Printed texts from the compendium (local mirror, 2026-12-06).
 *
 * Run (the worktree has no node_modules of its own, so the shared package is mapped to its source):
 *   TSX_TSCONFIG_PATH=<a tsconfig mapping @heroic4e/shared/* to packages/shared/src/*> node --import tsx --test tests/unit/z2-zone-grants-1206.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { zoneActionEntries1206, zoneAttackTerms1206, type TokenAt1206, type ZoneOnMap1206 } from '../../packages/client/src/utils/zoneGrants1206.ts';

const zone = (description: string): ZoneOnMap1206 => ({ cells: ['5,5', '6,5', '5,6', '6,6'], description, label: 'Zone', ownerTokenId: 'hero', ownerPc: true });
const tok = (id: string, x: number, y: number, pc: boolean): TokenAt1206 => ({ id, cells: [`${x},${y}`], pc });
const hero = tok('hero', 1, 1, true);
const ally = tok('ally', 2, 1, true);
const orcIn = tok('orc', 5, 5, false);
const orcOut = tok('orc2', 9, 9, false);

test('"+2 power bonus to damage rolls against enemies in the zone": you and your allies, against an enemy inside only', () => {
  const z = [zone('The burst creates a zone that lasts until the end of the encounter. You and your allies gain a +2 power bonus to damage rolls against enemies in the zone.')];
  assert.equal(zoneAttackTerms1206(z, hero, orcIn, 'melee').damage, 2);
  assert.equal(zoneAttackTerms1206(z, ally, orcIn, 'ranged').damage, 2);
  assert.equal(zoneAttackTerms1206(z, hero, orcOut, 'melee').damage, 0);
  assert.equal(zoneAttackTerms1206(z, orcIn, hero, 'melee').damage, 0, 'not the enemies\' bonus');
});

test('"Your allies have concealment against enemies that are within the zone": an enemy inside takes -2 to melee and ranged attacks on your allies', () => {
  const z = [zone('The burst creates a zone that lasts until the end of your next turn. Your allies have concealment against enemies that are within the zone.')];
  assert.equal(zoneAttackTerms1206(z, orcIn, ally, 'melee').attack, -2);
  assert.equal(zoneAttackTerms1206(z, orcIn, ally, 'area').attack, 0, 'concealment does not touch an area attack');
  assert.equal(zoneAttackTerms1206(z, orcOut, ally, 'ranged').attack, 0, 'an enemy outside the zone');
});

test('"Whenever you hit a creature that is within the zone, that attack deals 1d6 extra radiant damage": your attacks only', () => {
  const z = [zone('The burst creates a zone that lasts until the end of your next turn. Whenever you hit a creature that is within the zone, that attack deals 1d6 extra radiant damage.')];
  assert.deepEqual(zoneAttackTerms1206(z, hero, orcIn, 'ranged').dice, ['1d6']);
  assert.deepEqual(zoneAttackTerms1206(z, ally, orcIn, 'ranged').dice, []);
});

test('item 6: the zone actions are power-bar entries while it stands — the owner gets its own, an occupant its own', () => {
  const z = [{ ...zone('The burst creates a zone that lasts until the end of your next turn. As a move action, you can move the zone 3 squares. While within the zone, you and your allies gain a +2 power bonus to AC and Reflex and can teleport 2 squares as a move action.'), id: 'z1' }];
  const own = zoneActionEntries1206(z, hero);
  assert.deepEqual(own.map(e => e.name), ['Zone: Zone — Move Action']);
  assert.match(own[0].text, /move the zone 3 squares/);
  const allyIn = zoneActionEntries1206(z, tok('ally', 6, 6, true));
  assert.equal(allyIn.length, 1);
  assert.match(allyIn[0].text, /teleport 2 squares/);
  assert.deepEqual(zoneActionEntries1206(z, ally), [], 'an ally outside the zone has none');
  assert.deepEqual(zoneActionEntries1206(z, orcIn), [], 'an enemy inside has none');
});

test('item 2 at the by-hand table: a tick for some creatures only says who it is for', async () => {
  const { zoneTimingOf } = await import('../../packages/client/src/utils/zoneTiming.ts');
  const t = zoneTimingOf('The burst creates a zone that lasts until the end of your next turn. Any undead creature that ends its turn in the zone takes 5 radiant damage.');
  assert.equal(t.ticks.length, 1);
  assert.equal(t.ticks[0].only, 'undead creatures');
});
