/**
 * 0.8.319 (JHJZx3oLKbH6ALC9KO4W): "It appears my Urgrosh was dealing d8s instead
 * of d12s." The delve read a weapon's die from a table of names, and the table had no urgrosh: every weapon power
 * rolled the 1d8 default (Resounding Smite 3d8+14), and the double weapon's other end took the card's OTHER printed
 * die — the axe head's d12 went to the spear end. The seat reads the item's own printed Damage now (the table stays
 * the fallback for a card that did not load, and knows the urgrosh, the double flail and the double scimitar).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const seat = { id: 'hero', characterId: 'c-1', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };

const stamp: HeroStamp = {
  maxHp: 192, surgesPerDay: 14, surgeValue: 48, speed: 5,
  abilities: { Str: 26, Con: 18, Dex: 14, Int: 10, Wis: 20, Cha: 12 },
  defenses: { ac: 40, fortitude: 38, reflex: 32, will: 36 },
  attackRiders: [],
  proficiencies: ['Weapon Proficiency (Urgrosh)', 'Weapon Proficiency (Simple Melee)', 'Weapon Proficiency (Military Melee)'],
};

const URGROSH_ROW = {
  id: '186d004d-77fd-4df5-bd29-2046a7a3320c', internalId: 'ID_FMP_WEAPON_69', name: 'Urgrosh', equippedSlot: 'mainHand',
  weaponGroup: 'Axe', weaponProperties: 'Defensive, Stout', weaponCategory: 'Superior Melee', isDoubleWeapon: true, rawRules: [],
  doubleSecondary: { id: 'f2c3c3a0', name: 'Urgrosh - Secondary end', damage: '1d6', weaponGroup: 'Spear', weaponProperties: 'Off-hand', internalId: 'ID_FMP_WEAPON_90', rawRules: [] },
};
/** The prod card (ID_FMP_WEAPON_69), trimmed to what the seat reads. */
const URGROSH_FIELDS = {
  Group: 'Axe', Damage: '1d12', 'Hands Required': 'One-Handed', 'Weapon Category': 'Superior Melee', 'Proficiency Bonus': '2',
  Properties: 'Defensive, Stout', 'Item Slot': 'Two-Hands',
  'Full Text': 'Urgrosh\rSuperior double melee weapon\rDamage: 1d12\r\rOriginally of dwarven make, this weapon has a heavy axe head at one end (dealing d12 damage) and a sharp spear point at the base of the haft (dealing d6 damage).',
};

function paladin(withCard: boolean) {
  return buildHeroSetup(
    { name: 'Mor Diggums', level: 25, className: 'Paladin', payload: { version: 3, level: 25, selectedEquipment: [URGROSH_ROW], selectedFeats: [] } },
    stamp, new Map(), seat,
    { features: [], items: withCard ? [{ id: URGROSH_ROW.id, name: 'Urgrosh', slot: 'mainHand', fields: URGROSH_FIELDS, enhancement: 0, level: null, category: 'weapon', hasBuilderRules: false }] : [] },
  );
}

describe('0.8.319 #3.2 — the urgrosh swings its axe head', () => {
  it('the axe head is the d12 and the spear end the d6 the compendium prints', () => {
    const built = paladin(true);
    assert.equal(built.setup.weapon?.dieExpr, '1d12');
    assert.equal(built.setup.offHand?.dieExpr, '1d6', 'the spear point at the base of the haft');
    const mba = built.setup.powers.find(p => p.basic === 'melee');
    const hit = mba?.hit.find(e => e.kind === 'damage');
    const dice = hit?.kind === 'damage' ? (hit.damage.dice ?? `${hit.damage.weaponDice}[W]`) : '';
    assert.match(String(dice), /^2d12\b|^2\[W\]$|^1d12\b|^1\[W\]$/, `the melee basic rolls the d12: ${dice}`);
    assert.doesNotMatch(String(dice), /d8/);
  });

  it('a seat whose card did not load still knows the urgrosh by name', () => {
    const built = paladin(false);
    assert.equal(built.setup.weapon?.dieExpr, '1d12');
  });
});
