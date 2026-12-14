/**
 * 0.8.319 (IeWqW2A9CkdMkO2xfczP): "I switched to a sling, but I couldn't make an
 * attack because it said ranged basic attack isn't on my card." The seat synthesized a Ranged Basic Attack only when
 * the weapon in hand AT START had a ranged mode, so a longsword Brawler who drew a sling in round 1 had no card: the
 * bar showed the sheet's card and the engine had nothing under its id. Every hero is seated with one now, under the
 * sheet's own synthesized id, bound to the hands (`weaponBound`).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const seat = { id: 'hero', characterId: 'c-1', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };

const stamp: HeroStamp = {
  maxHp: 30, surgesPerDay: 10, surgeValue: 7, speed: 5,
  abilities: { Str: 18, Con: 14, Dex: 14, Int: 10, Wis: 12, Cha: 8 },
  defenses: { ac: 17, fortitude: 16, reflex: 12, will: 11 },
  attackRiders: [],
  proficiencies: ['Weapon Proficiency (Simple Melee)', 'Weapon Proficiency (Military Melee)', 'Weapon Proficiency (Simple Ranged)', 'Weapon Proficiency (Military Ranged)'],
};

const LONGSWORD = { id: 'eq-ls', internalId: 'ID_FMP_WEAPON_LS', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', rawRules: [] };
const SLING = { id: 'eq-sling', internalId: 'ID_FMP_WEAPON_SLING', name: 'Sling', equippedSlot: 'mainHand', weaponGroup: 'Sling', rawRules: [] };
const longswordFields = { Group: 'Heavy Blade', Damage: '1d8', 'Hands Required': 'One-Handed', 'Weapon Category': 'Military Melee', 'Proficiency Bonus': '3', Properties: 'Versatile' };
const slingFields = { Group: 'Sling', Damage: '1d6', 'Hands Required': 'One-Handed', 'Weapon Category': 'Simple Ranged', 'Proficiency Bonus': '2', Range: '10/20', Properties: 'Load Free' };

function fighterWith(item: Record<string, unknown>, fields: Record<string, string>) {
  return buildHeroSetup(
    { name: 'Grabby', level: 1, className: 'Fighter', payload: { version: 3, level: 1, selectedEquipment: [item], selectedFeats: [] } },
    stamp, new Map(), seat,
    { features: [], items: [{ id: String(item.id), name: String(item.name), slot: 'mainHand', fields, enhancement: 0, level: null, category: 'weapon', hasBuilderRules: false }] },
  );
}

describe('0.8.319 #1 — a Ranged Basic Attack whatever is in hand at Start', () => {
  it('a longsword at Start: the card is seated under the sheet\'s id, bound, and waits for a ranged weapon', () => {
    const built = fighterWith(LONGSWORD, longswordFields);
    const rba = built.setup.powers.find(p => p.basic === 'ranged');
    assert.ok(rba, `expected a ranged basic; saw ${JSON.stringify(built.setup.powers.map(p => p.name))}`);
    assert.equal(rba.id, 'synth-rba', 'the id the bar\'s synthesized card carries');
    assert.deepEqual(rba.weaponBound, { base: 0 }, 'half of level 1');
    assert.equal(built.warnings.some(w => /Ranged Basic Attack/.test(w)), false, 'no re-save nag for a card that waits on the hands');
  });

  it('a sling at Start: the sheet\'s number is kept and the damage follows the weapon', () => {
    const built = fighterWith(SLING, slingFields);
    const rba = built.setup.powers.find(p => p.basic === 'ranged')!;
    assert.equal(rba.id, 'synth-rba');
    assert.deepEqual(rba.area, { kind: 'ranged', range: 10, long: 20, weapon: true });
    // The sheet resolved +4 (Dex 14 (+2) + sling proficiency 2 at 1st level); the base is that less the sling's part.
    assert.equal(rba.attack!.bonus, 4);
    assert.deepEqual(rba.weaponBound, { base: 0 });
    const hit = rba.hit.find(e => e.kind === 'damage');
    assert.equal(hit?.kind === 'damage' ? hit.damage.weaponDice : null, 1, 'the sling\'s die is read from the hand, not frozen into the number');
    assert.equal(hit?.kind === 'damage' ? hit.damage.ability : null, 'dex');
    assert.equal(hit?.kind === 'damage' ? hit.damage.dice : null, undefined);
  });
});
