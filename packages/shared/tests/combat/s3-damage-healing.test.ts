/**
 * Rules battery — Update 1, Session S3 (Phase 3): damage, healing, defences
 * and critical dice in the engine.
 *
 * Each row: one phrase family reaching the board — extra damage folded into
 * the attack it rides, the ability spellings in the damage roll, per-count
 * scaling, unreducible damage, resistance and immunity, ongoing damage with
 * an ability and a later change, healing (capped, as temp hp, equal to the
 * damage dealt), second wind at a lower cost and given back, the crit rules
 * (a vicious weapon, a defender's crit range, an implement's Critical line)
 * and the attack-roll scopes (ignore cover, a defence bonus against one kind
 * of attack). Contract: ENGINE-SEMANTICS.md + the S3 stage 1/2 contract.
 *
 * Run: npx tsx --test packages/shared/tests/combat/s3-damage-healing.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, encounter, ev, evs, key, longsword, monster, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';
import type { Battlefield, Modifier, PcSetup, TriggerDef, WeaponInfo } from '../../src/combat/index.js';

const AB = { str: 18, con: 16, dex: 13, int: 10, wis: 12, cha: 20 };

/** Hero at (2,2) acting first, orc at (3,2). */
function duel(powers: PowerDef[], heroOver: Partial<PcSetup> = {}, orcOver: Partial<ReturnType<typeof monster>> = {}, field?: Battlefield): Runner {
  const r = runner(encounter({
    ...(field ? { battlefield: field } : {}),
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, abilities: AB, powers, ...heroOver }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, ...orcOver }),
    ],
  }));
  r.start();
  return r;
}

/** A melee weapon attack that always hits (bonus +20 against AC 10). */
function strike(id: string, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name: extra.name ?? 'Strike', keywords: extra.keywords ?? ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
    ...extra,
  });
}

/** A minor-action utility that applies its effect to the user. */
function selfUtility(id: string, name: string, effect: PowerDef['effect']): PowerDef {
  return power({ id, name, kind: 'utility', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect });
}

const damageRolls = (events: ReturnType<Runner['do']>) => evs(events, 'RollMade').filter(x => x.kind === 'damage');

// ── Critical dice ────────────────────────────────────────────────────────

describe('S3 — the item Critical line on a critical hit', () => {
  it('a +3 vicious weapon rolls 3d12 on top of the maximized weapon damage', () => {
    // GIVEN a Vicious Weapon +3: "Critical: +1d12 damage per plus".
    const vicious: WeaponInfo = { ...longsword, name: 'Vicious Longsword +3', enhancement: 3, critDieExpr: '3d12' };
    const r = duel([strike('pw-vicious')], { weapon: vicious });
    // WHEN the natural 20 lands.
    r.d20(20); r.die(12, 11, 9, 7);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-vicious', targetIds: ['orc'] });
    // THEN 1d8 maximized (8) + the +3 enhancement + 3d12 of critical dice.
    assert.equal(ev(events, 'AttackResolved').outcome, 'crit');
    const crit = evs(events, 'RollMade').find(x => x.kind === 'critDice');
    assert.ok(crit, 'the enchantment rolled its critical dice');
    assert.equal(crit!.expr, '3d12');
    assert.equal(crit!.value, 27);
    assert.equal(ev(events, 'DamageApplied').amount, 8 + 3 + 27);
  });

  it('an implement power crits off the equipped implement, with the type and the rider its line names', () => {
    // GIVEN a staff whose Critical line is "+1d10 fire damage per plus, and the target is dazed".
    const staff: WeaponInfo = {
      name: 'Staff of Ruin +2', dieExpr: '', groups: [], properties: [], enhancement: 2,
      critDieExpr: '2d10', critDieType: ['fire'],
      critRiders: [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }],
    };
    const bolt = power({
      id: 'pw-bolt', name: 'Force Bolt', keywords: ['implement', 'arcane'],
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 20, kind: 'ranged', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '3d6', type: ['force'] } }],
    });
    const r = duel([bolt], { implement: staff }, { pos: { x: 6, y: 2, elev: 0 } });
    // WHEN it crits (from out of reach: an adjacent ranged attack would provoke first).
    r.d20(20); r.die(10, 6, 4);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bolt', targetIds: ['orc'] });
    // THEN the staff's dice ride the maximized 3d6, and the crit rider lands.
    const crit = evs(events, 'RollMade').find(x => x.kind === 'critDice');
    assert.equal(crit?.expr, '2d10');
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.amount, 18 + 10);
    assert.deepEqual(dmg.damageType, ['force', 'fire']);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'dazed'), 'the Critical line dazed the target');
  });

  it('the defender\'s critRangeVsMe widens the crit range for attacks against it, and only then', () => {
    // GIVEN a foe that "can be scored a critical hit against on a roll of 19-20".
    const fragile: Modifier = { source: 'Cracked Carapace', applies: 'critRangeVsMe', type: 'untyped', value: 19, predicate: { kind: 'always' } };
    const r = duel([strike('pw-cr')], {}, { modifiers: [fragile] });
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cr', targetIds: ['orc'] });
    assert.equal(ev(events, 'AttackResolved').outcome, 'crit');
    // WHEN the same 19 is rolled at a foe without it.
    const plain = duel([strike('pw-cr2')]);
    plain.d20(19); plain.die(8, 5);
    const e2 = plain.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cr2', targetIds: ['orc'] });
    assert.equal(ev(e2, 'AttackResolved').outcome, 'hit');
  });
});

// ── The damage roll ──────────────────────────────────────────────────────

describe('S3 — extra damage rides the attack it is printed on', () => {
  it('"the target takes 2d6 extra fire damage" is one intake with the weapon damage', () => {
    const p = strike('pw-extra', {
      hit: [
        { kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } },
        { kind: 'damage', damage: { dice: '2d6', type: ['fire'], extra: true } },
      ],
    });
    const r = duel([p]);
    r.d20(15); r.die(8, 5); r.die(6, 3, 4);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-extra', targetIds: ['orc'] });
    const applied = evs(events, 'DamageApplied');
    assert.equal(applied.length, 1, 'one packet, not two');
    assert.equal(applied[0].amount, 5 + 4 + 3 + 4);
    assert.deepEqual(applied[0].damageType, ['fire']);
  });

  it('on a critical hit the extra dice are maximized with the rest', () => {
    const p = strike('pw-extra-crit', {
      hit: [
        { kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } },
        { kind: 'damage', damage: { dice: '2d6', type: ['fire'], extra: true } },
      ],
    });
    const r = duel([p]);
    r.d20(20);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-extra-crit', targetIds: ['orc'] });
    assert.equal(ev(events, 'AttackResolved').outcome, 'crit');
    assert.equal(ev(events, 'DamageApplied').amount, 8 + 4 + 12);
  });

  it('with no attack in flight the same extra damage is a packet of its own', () => {
    // GIVEN a feature that deals extra damage when the hero spends an action point — no attack to ride.
    const t: TriggerDef = {
      when: 'spendActionPoint', who: 'self', actionCost: 'none', auto: true, label: 'Searing Action', feature: 'searingAction',
      then: { effects: [{ kind: 'damage', damage: { dice: '1d6', type: ['fire'], extra: true }, who: 'eachAdjacentEnemy' }] },
    };
    const r = duel([strike('pw-ap')], { triggers: [t] });
    r.die(6, 4);
    const events = r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    const applied = evs(events, 'DamageApplied');
    assert.equal(applied.length, 1);
    assert.equal(applied[0].amount, 4);
    assert.deepEqual(applied[0].damageType, ['fire']);
  });
});

describe('S3 — the ability spellings in the damage expression', () => {
  it('"Charisma or Constitution modifier" adds the higher of the two', () => {
    // GIVEN Cha 20 (+5) and Con 16 (+3).
    const p = strike('pw-either', { hit: [{ kind: 'damage', damage: { dice: '1d10', ability: 'con', abilityAny: ['con', 'cha'], type: [] } }] });
    const r = duel([p]);
    r.d20(15); r.die(10, 6);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-either', targetIds: ['orc'] });
    assert.equal(ev(events, 'DamageApplied').amount, 6 + 5);
  });

  it('"half your Strength modifier" rounds down and "twice" doubles', () => {
    const half = strike('pw-half', { hit: [{ kind: 'damage', damage: { flat: 0, ability: 'str', abilityFactor: 0.5, type: [] } }] });
    const twice = strike('pw-twice', { hit: [{ kind: 'damage', damage: { flat: 0, ability: 'str', abilityFactor: 2, type: [] } }] });
    const r = duel([half, twice]);
    r.d20(15);
    // Str 18 = +4: half is 2, twice is 8.
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-half', targetIds: ['orc'] }), 'DamageApplied').amount, 2);
    r.endTurn(); r.untilTurn('hero');
    r.d20(15);
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-twice', targetIds: ['orc'] }), 'DamageApplied').amount, 8);
  });

  it('"for each ally within 2 squares of you" counts the expression again, up to its maximum', () => {
    // GIVEN three allies within 2 squares and "(maximum 2d6 extra damage)".
    const p = strike('pw-per', { hit: [{ kind: 'damage', damage: { dice: '1d6', type: [], per: { of: 'allyWithin', within: 2, max: 2 } } }] });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [p] }),
      pc('a1', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 1 }),
      pc('a2', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 1 }),
      pc('a3', { pos: { x: 1, y: 3, elev: 0 }, initiativeBonus: 1 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.d20(15); r.die(6, 5, 6, 1);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-per', targetIds: ['orc'] });
    // THEN the 1d6 rolls twice (the maximum), not three times.
    assert.equal(damageRolls(events).length, 2);
    assert.equal(ev(events, 'DamageApplied').amount, 11);
  });

  it('a [W] in a standing damage rider is the wielded weapon\'s die', () => {
    // GIVEN "you deal 1[W] extra damage until the end of your next turn" as a timed modifier.
    const rider: Modifier = { source: 'Memorable Action', applies: 'damage', type: 'untyped', value: 0, dice: '1[W]', predicate: { kind: 'always' } };
    const r = duel([strike('pw-w')], { modifiers: [rider] });
    r.d20(15); r.die(8, 5, 7);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-w', targetIds: ['orc'] });
    const rolled = damageRolls(events).map(x => x.expr);
    assert.deepEqual(rolled, ['1d8', '1d8'], 'the rider rolled a longsword die, not a literal "1[W]"');
    assert.equal(ev(events, 'DamageApplied').amount, 12);
  });

  it('a damageDieMin modifier rerolls a low damage die, brutal-style', () => {
    const brutal: Modifier = { source: 'Weapon Expertise', applies: 'damageDieMin', type: 'feat', value: 2, predicate: { kind: 'always' } };
    const r = duel([strike('pw-min')], { modifiers: [brutal] });
    r.d20(15); r.die(8, 1, 7);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-min', targetIds: ['orc'] });
    assert.equal(ev(events, 'DamageApplied').amount, 7, 'the 1 was rerolled');
  });
});

// ── Intake ───────────────────────────────────────────────────────────────

describe('S3 — resistance, immunity and damage that cannot be reduced', () => {
  it('"resistance to all damage equal to 3 + your Wisdom modifier" resists every type', () => {
    // GIVEN Wis 12 (+1): resist 4 all until the end of the hero's next turn.
    const guard = selfUtility('pw-guard', 'Battle Resilience', [{ kind: 'resist', value: 3, type: 'all', ability: 'wis', duration: 'eont', who: 'self' }]);
    const slam = power({
      id: 'pw-slam', name: 'Slam', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 12, type: ['fire'] } }],
    });
    const r = duel([guard], {}, { powers: [slam] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-guard' });
    assert.equal(r.at('hero').conditions.find(c => c.kind === 'resist')?.data?.value, 4);
    r.endTurn();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-slam', targetIds: ['hero'] });
    assert.equal(ev(events, 'DamageApplied').amount, 8);
  });

  it('immunity to one type stops that damage and nothing else; immunity to all stops everything', () => {
    const ward = selfUtility('pw-ward', 'Fire Ward', [{ kind: 'immune', type: 'fire', duration: 'eont', who: 'self' }]);
    const fire = power({ id: 'pw-f', name: 'Fire Slam', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 20, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 12, type: ['fire'] } }] });
    const cold = power({ id: 'pw-c', name: 'Cold Slam', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 20, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 12, type: ['cold'] } }] });
    const r = duel([ward], {}, { powers: [fire, cold] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-ward' });
    r.endTurn();
    r.d20(15);
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-f', targetIds: ['hero'] }), 'DamageApplied').amount, 0);
    r.endTurn(); r.untilTurn('orc');
    r.d20(15);
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-c', targetIds: ['hero'] }), 'DamageApplied').amount, 12);

    // "immune to all damage" answers every type.
    const all = selfUtility('pw-all', 'Untouchable', [{ kind: 'immune', type: 'all', duration: 'eont', who: 'self' }]);
    const r2 = duel([all], {}, { powers: [cold] });
    r2.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-all' });
    r2.endTurn();
    r2.d20(15);
    assert.equal(ev(r2.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-c', targetIds: ['hero'] }), 'DamageApplied').amount, 0);
  });

  it('damage that "can\'t be reduced in any way" passes resistance and a damage-reducing interrupt', () => {
    // GIVEN a hero with resist 10 all and Stone's Endurance (an immediate interrupt: reduce the damage by 5).
    const stone: TriggerDef = { when: 'hit', who: 'enemy', actionCost: 'immediateInterrupt', label: "Stone's Endurance", then: { effects: [{ kind: 'reduceDamage', amount: 5 }] } };
    const crush = power({
      id: 'pw-crush', name: 'Crush', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 20, type: [], unreducible: true } }],
    });
    const r = duel([strike('pw-idle')], { maxHp: 80, resist: [{ type: 'all', value: 10 }], triggers: [stone] }, { powers: [crush] });
    r.endTurn();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-crush', targetIds: ['hero'] });
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.intake.resisted, 0, 'resistance did not apply');
    assert.equal(dmg.amount, 20, 'the interrupt did not reduce it either');
  });
});

// ── Ongoing damage ───────────────────────────────────────────────────────

describe('S3 — ongoing damage with an ability, and a later change to it', () => {
  it('"ongoing damage equal to 5 + your Strength modifier" lands at 9, and "increases by 5" makes it 14', () => {
    const cut = strike('pw-cut', { hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }, { kind: 'ongoing', amount: 5, type: '', ability: 'str', who: 'target' }] });
    const worsen = strike('pw-worse', { name: 'Twist the Blade', hit: [{ kind: 'ongoingChange', by: 5, who: 'target' }] });
    const r = duel([cut, worsen]);
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cut', targetIds: ['orc'] });
    const ongoing = () => r.at('orc').conditions.find(c => c.kind === 'ongoing');
    assert.equal(ongoing()?.data?.amount, 9, 'Str 18 = +4 on top of the printed 5');
    r.endTurn(); r.untilTurn('hero');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-worse', targetIds: ['orc'] });
    assert.equal(ongoing()?.data?.amount, 14);
  });
});

// ── Healing ──────────────────────────────────────────────────────────────

describe('S3 — healing', () => {
  it('healing never carries a creature past its maximum hit points', () => {
    const cure = selfUtility('pw-cure', 'Cure Light Wounds', [{ kind: 'heal', amount: 100, who: 'self' }]);
    const r = duel([cure], { maxHp: 31, hp: 10 });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cure' });
    assert.equal(ev(events, 'Healed').amount, 21);
    assert.equal(r.at('hero').hp, 31);
  });

  it('"temporary hit points equal to the damage it deals" reads the triggering attack\'s damage', () => {
    const leech: TriggerDef = {
      when: 'hit', who: 'self', actionCost: 'none', auto: true, label: 'Psychic Leech', feature: 'psychicLeech',
      then: { effects: [{ kind: 'heal', asTempHp: true, ofDamage: 'triggeringAttack', who: 'self' }] },
    };
    const p = strike('pw-leech', { hit: [{ kind: 'damage', damage: { flat: 7, type: ['psychic'] } }] });
    const r = duel([p], { triggers: [leech] });
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-leech', targetIds: ['orc'] });
    assert.equal(ev(events, 'TempHpGranted').amount, 7);
    assert.equal(r.at('hero').tempHp, 7);
  });

  it('"regains hit points as if it had spent a healing surge" heals the value and spends no surge', () => {
    const word = selfUtility('pw-word', 'Healing Word', [{ kind: 'heal', surge: true, noSurgeSpent: true, who: 'self' }]);
    const r = duel([word], { maxHp: 31, hp: 10, surges: 11, surgeValue: 7 });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-word' });
    assert.equal(ev(events, 'Healed').amount, 7);
    assert.equal(ev(events, 'Healed').surgeSpent, false);
    assert.equal(r.at('hero').surges, 11);
  });

  it('a creature that "cannot regain hit points" is healed for nothing', () => {
    const cure = selfUtility('pw-cure2', 'Cure Light Wounds', [{ kind: 'heal', amount: 20, who: 'self' }]);
    const r = duel([cure], { maxHp: 31, hp: 10, triggers: [] });
    r.state.combatants['hero'].conditions.push({ id: 'nh1', kind: 'noHealing', sourceId: null, sourceLabel: 'wound', duration: { kind: 'saveEnds' } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cure2' });
    assert.equal(r.at('hero').hp, 10);
  });
});

// ── Second wind ──────────────────────────────────────────────────────────

describe('S3 — second wind: a lower cost, and getting it back', () => {
  it('a feature that makes second wind a minor action leaves the standard action free', () => {
    const r = duel([strike('pw-sw')], { secondWindAction: 'minor', maxHp: 40, hp: 20 });
    const leg = r.check({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(leg.legal, true, leg.reasons.join('|'));
    assert.equal(leg.cost.action, 'minor');
    r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(r.at('hero').actions.standard, 1, 'the standard action is still there');
    assert.equal(r.at('hero').actions.minor, 0);
    assert.equal(r.at('hero').history.secondWindUsed, true);
  });

  it('"you regain the use of your second wind" hands it back', () => {
    const regain = selfUtility('pw-regain', 'Persistence of Life', [{ kind: 'secondWind', mode: 'regain', who: 'self' }]);
    const r = duel([regain], { secondWindAction: 'minor', maxHp: 40, hp: 20 });
    r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(r.check({ type: 'SecondWind', actorId: 'hero' }).legal, false);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-regain' });
    assert.equal(r.at('hero').history.secondWindUsed, false);
    assert.equal(r.check({ type: 'SecondWind', actorId: 'hero' }).legal, true);
  });

  it('"an ally can use second wind as a free action" spends no action of theirs', () => {
    const smite = selfUtility('pw-smite', 'Platinum Blood Smite', [{ kind: 'secondWind', mode: 'use', asAction: 'free', who: 'ally' }]);
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [smite] }),
      pc('buddy', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 40, hp: 10, surges: 6, surgeValue: 10 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-smite' });
    assert.equal(ev(events, 'SecondWind').combatantId, 'buddy');
    assert.equal(r.at('buddy').hp, 20);
    assert.equal(r.at('buddy').surges, 5);
    assert.equal(r.at('buddy').history.secondWindUsed, true);
  });
});

// ── Defences and the attack roll ─────────────────────────────────────────

describe('S3 — a bonus scoped to one kind of attack, and ignoring cover', () => {
  it('"+4 to AC against melee attacks" answers the melee swing and not the ranged one', () => {
    const stance = selfUtility('pw-stance', 'Nimble Reaction', [{ kind: 'defenseBonus', value: 4, which: ['ac'], duration: 'eont', who: 'self', against: { attackType: ['melee'] } }]);
    const melee = power({ id: 'pw-m', name: 'Claw', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 8, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }] });
    const ranged = power({ id: 'pw-r', name: 'Spit', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 8, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }] });
    const r = duel([stance], { defenses: { ac: 18, fort: 16, ref: 13, will: 12 } }, { powers: [melee, ranged] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stance' });
    r.endTurn();
    // 10 + 8 = 18 hits AC 18 normally; the scoped +4 makes AC 22 against the melee attack only.
    r.d20(10);
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-m', targetIds: ['hero'] }), 'AttackResolved').outcome, 'miss');
    r.endTurn(); r.untilTurn('orc');
    r.d20(10);
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-r', targetIds: ['hero'] }), 'AttackResolved').outcome, 'hit');
  });

  it('"this attack ignores cover" drops the cover penalty a covered target would give', () => {
    const shot = power({ id: 'pw-shot', name: 'Arrow', keywords: ['weapon'], area: { kind: 'ranged', range: 10, weapon: true }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 20, kind: 'ranged', weapon: true }, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }] });
    const field = arena(12, 12, { cover: [key(5, 2)] });
    const covered = duel([shot], {}, { pos: { x: 5, y: 2, elev: 0 } }, field);
    covered.d20(15);
    const e1 = covered.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] });
    assert.ok(ev(e1, 'AttackResolved').terms.some(t => t.label === 'cover' && t.value === -2), 'cover costs −2');

    const ignores: Modifier = { source: 'Argent Arrow', applies: 'ignoreCover', type: 'untyped', value: 1, predicate: { kind: 'always' } };
    const clear = duel([shot], { modifiers: [ignores] }, { pos: { x: 5, y: 2, elev: 0 } }, field);
    clear.d20(15);
    const e2 = clear.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] });
    assert.ok(!ev(e2, 'AttackResolved').terms.some(t => t.label === 'cover'), 'the attack ignores it');
  });
});

// ── S3 fix stage ─────────────────────────────────────────────────────────

describe('S3 (fix) — brutal is the weapon die\'s rule, not the whole expression\'s', () => {
  it('a brutal 2 weapon rerolls its own die and leaves a 2d6 extra rider alone', () => {
    const swing = strike('pw-brutal', {
      hit: [
        { kind: 'damage', damage: { weaponDice: 1, type: [] } },
        { kind: 'damage', damage: { dice: '2d6', type: ['fire'], extra: true, auto: true }, who: 'target' },
      ],
    });
    const r = duel([swing], { weapon: { ...longsword, brutal: 2 } });
    r.d20(15);
    r.die(8, 1, 6);   // the weapon die: the 1 is under the brutal floor and is rerolled to 6
    r.die(6, 1, 5);   // the rider's dice: the 1 is NOT the weapon's die and stands
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-brutal', targetIds: ['orc'] });
    const rolled = damageRolls(events);
    assert.deepEqual(rolled.map(x => x.expr), ['1d8', '2d6']);
    assert.deepEqual(rolled[0].dice, [6], 'the weapon die was under the brutal floor and was rerolled');
    assert.deepEqual(rolled[1].dice, [1, 5], 'the rider is not a weapon die: its 1 stands');
    assert.equal(ev(events, 'DamageApplied').amount, 12);
  });

  it('a damageDieMin modifier is the wider rule and DOES reach the extra dice', () => {
    const minimum: Modifier = { source: 'Vestige Pact', applies: 'damageDieMin', type: 'feat', value: 2, predicate: { kind: 'always' } };
    const swing = strike('pw-min2', {
      hit: [
        { kind: 'damage', damage: { weaponDice: 1, type: [] } },
        { kind: 'damage', damage: { dice: '2d6', type: ['fire'], extra: true, auto: true }, who: 'target' },
      ],
    });
    const r = duel([swing], { modifiers: [minimum] });
    r.d20(15);
    r.die(8, 5);
    r.die(6, 1, 4, 5);   // the 1 is rerolled to 4
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-min2', targetIds: ['orc'] });
    const rolled = damageRolls(events);
    assert.deepEqual(rolled[0].dice, [5]);
    assert.deepEqual(rolled[1].dice, [4, 5], 'the modifier reaches every damage die, the rider included');
    assert.equal(ev(events, 'DamageApplied').amount, 14);
  });
});

describe('S3 (fix) — concealmentDenied, and a save skipped by ongoingChange', () => {
  it('"gains no benefit from concealment" zeroes the concealment penalty the target would give', () => {
    const shot = power({
      id: 'pw-shot2', name: 'Arrow', keywords: ['weapon'], area: { kind: 'ranged', range: 10, weapon: true },
      targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 20, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
    });
    const hidden = duel([shot], {}, { pos: { x: 6, y: 2, elev: 0 } });
    hidden.state.combatants['orc'].conditions.push({ id: 'cc1', kind: 'concealed', sourceId: null, sourceLabel: 'mist', duration: { kind: 'permanent' } });
    hidden.d20(15);
    const e1 = hidden.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot2', targetIds: ['orc'] });
    assert.ok(ev(e1, 'AttackResolved').terms.some(t => t.label === 'concealment' && t.value === -2), 'concealment costs −2');

    const denied = duel([shot], {}, { pos: { x: 6, y: 2, elev: 0 } });
    denied.state.combatants['orc'].conditions.push(
      { id: 'cc2', kind: 'concealed', sourceId: null, sourceLabel: 'mist', duration: { kind: 'permanent' } },
      { id: 'cd1', kind: 'concealmentDenied', sourceId: null, sourceLabel: 'Faerie Fire', duration: { kind: 'saveEnds' } },
    );
    denied.d20(15);
    const e2 = denied.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot2', targetIds: ['orc'] });
    assert.ok(!ev(e2, 'AttackResolved').terms.some(t => t.label === 'concealment'), 'the concealment grants nothing');
  });

  it('an ongoingChange with `noSave` costs the subject exactly one saving throw', () => {
    const cut = strike('pw-cut2', {
      hit: [
        { kind: 'ongoing', amount: 5, type: '', who: 'target' },
        { kind: 'ongoingChange', noSave: true, who: 'target' },
      ],
    });
    const r = duel([cut]);
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cut2', targetIds: ['orc'] });
    const ongoing = () => r.at('orc').conditions.find(c => c.kind === 'ongoing');
    assert.equal(ongoing()?.data?.noSave, true);
    // The orc's turn: a natural 20 would end it, but this turn it cannot save at all.
    r.endTurn();
    r.d20(20);
    r.endTurn();
    assert.ok(ongoing(), 'the save was skipped, not rolled');
    assert.equal(ongoing()?.data?.noSave, false, 'the flag is spent');
    // Next round the same 20 ends it.
    r.untilTurn('orc');
    r.d20(20);
    r.endTurn();
    assert.equal(r.at('orc').conditions.find(c => c.kind === 'ongoing'), undefined);
  });
});

describe('S3 (fix) — healing: a count of surge values, and a ceiling in surge values', () => {
  it('"as if it had spent two healing surges" heals the value twice and spends none', () => {
    const cure = selfUtility('pw-cure3', 'Cure Serious Wounds', [{ kind: 'heal', surge: true, noSurgeSpent: true, surgeCount: 2, who: 'self' }]);
    const r = duel([cure], { maxHp: 60, hp: 5, surges: 9, surgeValue: 15 });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cure3' });
    assert.equal(ev(events, 'Healed').amount, 30);
    assert.equal(ev(events, 'Healed').surgeSpent, false);
    assert.equal(r.at('hero').surges, 9);
  });

  it('"up to twice your healing surge value" caps the amount at two surge values (Mantle of Faith)', () => {
    const mantle = selfUtility('pw-mantle', 'Mantle of Faith', [{ kind: 'heal', amount: 40, maxSurges: 2, who: 'self' }]);
    const r = duel([mantle], { maxHp: 80, hp: 20, surgeValue: 10 });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mantle' });
    assert.equal(ev(events, 'Healed').amount, 20, 'the damage taken would restore 40; the ceiling is 2 x 10');
    assert.equal(r.at('hero').hp, 40);
  });

  it('the same heal under the ceiling is untouched', () => {
    const mantle = selfUtility('pw-mantle2', 'Mantle of Faith', [{ kind: 'heal', amount: 12, maxSurges: 2, who: 'self' }]);
    const r = duel([mantle], { maxHp: 80, hp: 20, surgeValue: 10 });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mantle2' });
    assert.equal(ev(events, 'Healed').amount, 12);
  });
});
