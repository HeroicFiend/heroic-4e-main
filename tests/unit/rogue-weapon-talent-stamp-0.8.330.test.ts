/**
 * 0.8.330 (lane pn-damage-interrupts, owed by pn-sheet-lines): Rogue Weapon Talent's "+1 bonus to weapon attack rolls
 * with daggers". The class feature compiles a +1 scoped to the wielded weapon's name (featureOverrides
 * `rogueWeaponTalent`), and the builder stamps the same +1 as attack riders — the one resolved against the dagger in
 * hand at save time restores as "any weapon attack", so a rogue who swapped to a short sword in the delve kept the +1.
 * The seat drops a stamped rider whose bonus a compiled feature claims under the same stacking key.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const seat = { id: 'rogue', characterId: 'c-1', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
const RWT_TEXT = 'When you wield a shuriken, your weapon damage die increases by one size. In addition, you gain a +1 bonus to weapon attack rolls with daggers.';

function seatWith(riders: HeroStamp['attackRiders']) {
  const stamp: HeroStamp = {
    maxHp: 30, surgesPerDay: 6, surgeValue: 7, speed: 6,
    abilities: { Str: 12, Con: 12, Dex: 18, Int: 10, Wis: 12, Cha: 14 },
    defenses: { ac: 16, fortitude: 12, reflex: 16, will: 13 },
    attackRiders: riders,
  };
  return buildHeroSetup(
    { name: 'Rogue', level: 1, className: 'Rogue', payload: { version: 3, level: 1, selectedEquipment: [], selectedFeats: [] } },
    stamp, new Map(), seat,
    { features: [{ id: 'ID_FMP_CLASS_FEATURE_RWT', name: 'Rogue Weapon Talent', kind: 'classFeature' as const, text: RWT_TEXT, hasBuilderRules: true }], items: [] },
  );
}

describe('Rogue Weapon Talent: the stamped +1 does not outlive the dagger', () => {
  it('the compiled dagger-scoped +1 stands; the stamp\'s "any weapon attack" reading is not seated beside it', () => {
    const built = seatWith([
      { t: 'attack', v: 1, type: 'untyped', src: 'Rogue Weapon Talent', w: 'any', requires: 'weapon', tags: ['dagger'] },
      { t: 'attack', v: 1, type: 'untyped', src: 'Rogue Weapon Talent', w: 'weapon', requires: 'weapon' },
    ]);
    const rwt = built.setup.modifiers?.filter(m => /Rogue Weapon Talent/.test(m.source) && m.applies === 'attack') ?? [];
    assert.equal(rwt.length, 1, JSON.stringify(rwt));
    assert.deepEqual(rwt[0].predicate, { kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'weaponName', any: ['dagger', 'kukri', 'parrying dagger'] }] });
  });

  it('a stamped rider no compiled feature claims is still seated (Weapon Focus)', () => {
    const built = seatWith([{ t: 'damage', v: 1, type: 'feat', src: 'Weapon Focus (Light Blade)', w: 'weapon', requires: 'weapon', wg: ['light blade'] }]);
    assert.ok(built.setup.modifiers?.some(m => m.source === 'Weapon Focus (Light Blade)' && m.applies === 'damage'));
  });
});
