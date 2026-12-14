import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ref } from 'vue';
import { buildHeroSetup, type HeroStamp } from '../../../client/src/proving/heroSetup.js';
import { usePowerUsage } from '../../../client/src/composables/usePowerUsage.js';
import { createEncounter } from '../../src/combat/setup.js';
import { arena, monster, runner } from './harness.js';

const TALENT = { t: 'attack', v: 1, type: 'untyped', src: 'One-handed Weapon Talent', w: 'weapon', requires: 'weapon' } as const;
const details = new Map([
  ['mba', { fields: { 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.' } }],
  ['cleave', { fields: { 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.' } }],
]);
const seat = { id: 'hero', characterId: 'saved-fighter', ownerUid: 'review', controller: 'host' as const, pos: { x: 2, y: 2, elev: 0 } };

function saved(enhancement = 0, attackRiders: any[] = [TALENT]) {
  const payload: any = { version: 3, level: 1, className: 'Fighter', selectedPowers: { atwill: { id: 'cleave', name: 'Cleave' } }, selectedEquipment: [{ id: 'sword', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', enhancement }], trainedSkills: [] };
  const stamp: HeroStamp = { maxHp: 36, surgesPerDay: 12, surgeValue: 9, speed: 5, abilities: { Str: 18, Con: 14, Dex: 12, Int: 10, Wis: 12, Cha: 8 }, trainedSkills: [], initiative: 0, grantedPowers: [{ id: 'mba', name: 'Melee Basic Attack' }], defenses: { ac: 18, fortitude: 16, reflex: 12, will: 11 }, attackRiders };
  const sources = { features: [{ id: 'ID_FMP_CLASS_FEATURE_401', name: 'Combat Superiority', kind: 'classFeature' as const, text: 'You gain a bonus to opportunity attacks equal to your Wisdom modifier.', hasBuilderRules: true }], items: [] };
  const built = buildHeroSetup({ name: 'Saved Fighter', level: 1, className: 'Fighter', payload }, stamp, details, seat, sources);
  const usage = usePowerUsage(ref(payload), ref(details), ref(stamp.abilities), ref(stamp.grantedPowers), ref({ attackRiders: stamp.attackRiders, proficiencies: stamp.proficiencies }));
  return { payload, stamp, built, usage };
}

function preview(built: ReturnType<typeof saved>['built'], name: string, options?: any) {
  const setup: any = { seed: 61, battlefield: arena(), options: { mode: 'delve', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true }, combatants: [{ ...built.setup, initiativeBonus: 30 }, monster('foe', { initiativeBonus: 0, pos: { x: 3, y: 2, elev: 0 }, maxHp: 100, hp: 100 })] };
  const r = runner(createEncounter(structuredClone(setup))); r.start();
  const p = built.setup.powers.find(x => x.name === name)!;
  const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: p.id, targetIds: ['foe'], ...(options ? { options } : {}) });
  return { r, p, per: leg.preview!.perTarget![0] };
}

describe('pass61 review — saved attack-rider carrier', () => {
  it('normal and basic Longsword attacks carry talent exactly once, with enhancement exactly once', () => {
    for (const [enh, total] of [[0, 8], [1, 9]] as const) {
      const x = saved(enh);
      for (const name of ['Cleave', 'Melee Basic Attack']) {
        assert.equal(x.usage.powers.value.find(p => p.name === name)?.computedAttackBonus, total);
        const q = preview(x.built, name);
        assert.equal(q.p.attack?.bonus, total - 1);
        assert.equal(q.per.attackBonus, total);
        assert.equal(q.per.terms.filter(t => /one-handed weapon talent/i.test(t.label)).reduce((n, t) => n + t.value, 0), 1);
      }
    }
  });

  it('an actual opportunity attack adds Combat Superiority Wisdom only at OA time', () => {
    const x = saved(1);
    const setup: any = { seed: 61, battlefield: arena(), options: { mode: 'delve', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true }, combatants: [monster('foe', { initiativeBonus: 30, pos: { x: 3, y: 2, elev: 0 }, speed: 6, maxHp: 100, hp: 100 }), { ...x.built.setup, initiativeBonus: 0 }] };
    const r = runner(createEncounter(structuredClone(setup))); r.start();
    r.d20(10).die(8, 4);
    r.do({ type: 'Move', actorId: 'foe', mode: 'walk', path: [{ x: 4, y: 2 }] });
    const resolved: any = r.log.map(e => e.body).find((e: any) => e.type === 'AttackResolved' && e.attackerId === 'hero');
    assert.ok(resolved, 'OA resolved');
    assert.equal(resolved.total, 20, 'natural 10 + enhanced attack 9 + Wisdom 1');
  });

  it('typed stacking subtracts and restores only the winning term', () => {
    const x = saved(0, [{ t: 'attack', v: 1, type: 'feat', src: 'Lesser', w: 'weapon' }, { t: 'attack', v: 2, type: 'feat', src: 'Greater', w: 'weapon' }]);
    const q = preview(x.built, 'Cleave');
    assert.equal(q.p.attack?.bonus, 7);
    assert.equal(q.per.attackBonus, 9);
    assert.equal(q.per.terms.filter(t => /lesser|greater/i.test(t.label)).reduce((n, t) => n + t.value, 0), 2);
  });

  it('a sheet-baked unsupported predicate cannot be added a second time by its manual runtime toggle', () => {
    const x = saved(0, [{ t: 'attack', v: 2, type: 'item', src: 'Hit-line control', w: 'weapon', hitAbilities: ['strength'] }]);
    const base = preview(x.built, 'Cleave');
    assert.equal(base.p.attack?.bonus, 9);
    assert.equal(base.per.attackBonus, 9);
    const toggled = preview(x.built, 'Cleave', { manualOverrides: { 'rider:0:attack': 'on' } });
    assert.equal(toggled.per.attackBonus, 9, 'the saved +2 is already baked into the base');
  });

  // pass69 review: the DAMAGE side of the same rule. A rider the sheet bakes but the engine cannot restore on
  // its own (a `hitAbilities` scope — Tactician's Armor's "the Hit line uses Strength and Charisma") reaches the
  // seat as a general modifier behind a manual toggle. `bakedManualRiderPowers` was populated only from
  // `bakedAttackRiders` and the exclusion matched only `rider:N:attack`, so turning that toggle on for the very
  // power the number is already baked into paid it twice.
  it('the same rule on the DAMAGE roll: a sheet-baked damage rider is not paid twice by its manual toggle', () => {
    const x = saved(0, [{ t: 'damage', v: 2, type: 'item', src: "Tactician's Armor", w: 'weapon', hitAbilities: ['strength'] }]);
    // The SHEET bakes it: 1[W] + Str (4) + the rider (2) — and so does the compiled card's base expression.
    assert.equal(x.usage.powers.value.find(p => p.name === 'Cleave')?.computedDamageExpression, '1d8+6');
    const cleave = x.built.setup.powers.find(p => p.name === 'Cleave')!;
    assert.equal((cleave.hit[0] as { damage: { dice?: string } }).damage.dice, '1d8+6',
      'the engine base already carries the baked rider');
    // The modifier still reaches the seat — it is SCOPED away from the powers it was baked into, not deleted,
    // so a card that did not bake it can still be given the bonus by its toggle.
    const m = x.built.setup.modifiers?.find(mod => mod.id === 'rider:0:damage');
    assert.ok(m, 'the rider still reaches the seat');
    const excluded = JSON.stringify(m!.predicate);
    assert.match(excluded, /"not"/, `expected an exclusion; observed ${excluded}`);
    for (const name of ['Cleave', 'Melee Basic Attack']) {
      assert.ok(excluded.includes(name), `${name} baked the rider, so its manual toggle must not pay it again`);
    }
    // And the roll proves it: the same swing with the toggle ON deals the same damage.
    const roll = (options?: Record<string, unknown>): number => {
      const q = preview(x.built, 'Cleave', options);
      q.r.d20(19).die(8, 5);   // a hit, not a crit — a crit would maximise the die and hide the flat terms
      q.r.do({ type: 'Attack', actorId: 'hero', powerId: q.p.id, targetIds: ['foe'], ...(options ? { options } : {}) });
      const applied = q.r.log.map(e => e.body as { type: string; amount?: number }).find(b => b.type === 'DamageApplied');
      return applied?.amount ?? -1;
    };
    const off = roll();
    assert.equal(off, 11, 'die 5 + Strength 4 + the baked rider 2');
    assert.equal(roll({ manualOverrides: { 'rider:0:damage': 'on' } }), off,
      "turning the toggle on must not pay Tactician's Armor a second time");
  });
});
