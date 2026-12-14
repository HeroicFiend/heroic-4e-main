/**
 * Rules battery — damage: weapon dice and modifiers, criticals, damage
 * types, resistance/vulnerability/immunity, temporary hit points,
 * ongoing damage, minions and the bloodied threshold.
 * Contract: ENGINE-SEMANTICS.md (Damage intake, HP, death) + RC p.222–228.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  encounter, ev, evs, greataxe, has, longsword, minion, monster, noEv, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';
import type { WeaponInfo } from '../../src/combat/index.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

const magicLongsword: WeaponInfo = { ...longsword, name: 'Magic Longsword +1', enhancement: 1, critDieExpr: '1d6' };
const plainMagicSword: WeaponInfo = { ...longsword, name: 'Magic Longsword +1', enhancement: 1 };
const brutalAxe: WeaponInfo = { name: 'Execution Axe', dieExpr: '1d12', groups: ['axe'], properties: ['brutal 1'], brutal: 1, twoHanded: true };

function weaponAtk(id: string, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name: 'Weapon Strike', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
    ...extra,
  });
}

/** Hero acts first; orc at (3,2). */
function duel(powers: PowerDef[], heroOver: Parameters<typeof pc>[1] = {}, orcOver: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers, ...heroOver }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcOver }),
  ] }));
  r.start();
  return r;
}

describe('Damage expressions (RC p.222)', () => {
  it('2[W] with a longsword rolls 2d8', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-2w', { hit: [{ kind: 'damage', damage: { weaponDice: 2, type: [] } }] })]);
    // WHEN
    r.d20(15); r.die(8, 4, 3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-2w', targetIds: ['orc'] });
    // THEN
    const roll = evs(events, 'RollMade').filter(x => x.kind === 'damage')[0];
    assert.ok(roll, 'a damage roll was made');
    assert.match(roll.expr, /2d8/);
    assert.equal(ev(events, 'DamageApplied').amount, 7);
  });

  it('an ability modifier is added to the damage', () => {
    // GIVEN — Strength 18 gives +4
    const r = duel([weaponAtk('pw-str', { hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }] })]);
    // WHEN
    r.d20(15); r.die(8, 5);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-str', targetIds: ['orc'] });
    // THEN
    const roll = evs(events, 'RollMade').filter(x => x.kind === 'damage')[0];
    assert.ok(roll);
    assert.equal(roll.breakdown.some(t => t.value === 4), true);
    assert.equal(ev(events, 'DamageApplied').amount, 9);
  });

  it('flat damage needs no roll', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-flat', { hit: [{ kind: 'damage', damage: { flat: 7, type: [] } }] })]);
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-flat', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'DamageApplied').amount, 7);
  });

  it('a +1 weapon adds its enhancement bonus to the damage', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-enh')], { weapon: plainMagicSword });
    // WHEN
    r.d20(15); r.die(8, 4);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-enh', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });

  it('the damage carries the types named in the power', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-firedmg', { hit: [{ kind: 'damage', damage: { flat: 6, type: ['fire'] } }] })]);
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-firedmg', targetIds: ['orc'] });
    // THEN
    assert.deepEqual(ev(events, 'DamageApplied').damageType, ['fire']);
  });
});

describe('Critical hits (RC p.226)', () => {
  it('a critical hit maximises the damage dice', () => {
    // GIVEN — 1[W] + Str with a longsword: 8 + 4
    const r = duel([weaponAtk('pw-crit', { hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }] })]);
    // WHEN
    r.d20(20);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-crit', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'crit');
    assert.equal(ev(events, 'DamageApplied').amount, 12);
  });

  it('an enchanted weapon rolls its critical dice on a crit', () => {
    // GIVEN — +1 longsword with 1d6 crit dice: 8 max + 4 Str + 1 enhancement + 1d6
    const r = duel([weaponAtk('pw-crit2', { hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }] })], { weapon: magicLongsword });
    // WHEN
    r.d20(20); r.die(6, 5);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-crit2', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'RollMade').some(x => x.kind === 'critDice'), true);
    assert.equal(ev(events, 'DamageApplied').amount, 18);
  });

  it('a high crit weapon adds an extra weapon die on a crit at heroic tier', () => {
    // GIVEN — greataxe 1d12: 12 maximised + 1d12 rolled + 4 Str
    const r = duel([weaponAtk('pw-highcrit', { hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }] })], { weapon: greataxe });
    // WHEN
    r.d20(20); r.die(12, 7);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-highcrit', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'DamageApplied').amount, 23);
  });

  it('a brutal 1 weapon rerolls a damage die that comes up 1', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-brutal')], { weapon: brutalAxe });
    // WHEN — the first d12 is a 1 and gets rerolled into a 5
    r.d20(15); r.die(12, 1, 5);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-brutal', targetIds: ['orc'] });
    // THEN
    const amount = ev(events, 'DamageApplied').amount;
    assert.ok(amount >= 2, 'a brutal die is never kept at 1');
    assert.equal(amount, 5);
  });
});

describe('Damage intake (RC p.227)', () => {
  it('resist 5 fire removes 5 from fire damage', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-fire10', { hit: [{ kind: 'damage', damage: { flat: 10, type: ['fire'] } }] })], {}, {
      passives: { resist: [{ type: 'fire', value: 5 }] },
    });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fire10', targetIds: ['orc'] });
    // THEN
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.amount, 5);
    assert.equal(dmg.intake.resisted, 5);
  });

  it('resist 5 fire does nothing against untyped damage', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-untyped10', { hit: [{ kind: 'damage', damage: { flat: 10, type: [] } }] })], {}, {
      passives: { resist: [{ type: 'fire', value: 5 }] },
    });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-untyped10', targetIds: ['orc'] });
    // THEN
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.amount, 10);
    assert.equal(dmg.intake.resisted, 0);
  });

  it('vulnerable 5 fire adds 5 to fire damage', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-fire10b', { hit: [{ kind: 'damage', damage: { flat: 10, type: ['fire'] } }] })], {}, {
      passives: { vulnerable: [{ type: 'fire', value: 5 }] },
    });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fire10b', targetIds: ['orc'] });
    // THEN
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.amount, 15);
    assert.equal(dmg.intake.vulnerable, 5);
  });

  it('vulnerability is applied before resistance', () => {
    // GIVEN — 10 fire, vulnerable 5, resist 5
    const r = duel([weaponAtk('pw-fire10c', { hit: [{ kind: 'damage', damage: { flat: 10, type: ['fire'] } }] })], {}, {
      passives: { vulnerable: [{ type: 'fire', value: 5 }], resist: [{ type: 'fire', value: 5 }] },
    });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fire10c', targetIds: ['orc'] });
    // THEN
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.amount, 10);
    assert.equal(dmg.intake.vulnerable, 5);
    assert.equal(dmg.intake.resisted, 5);
  });

  it('only the highest resistance applies, never the sum (RC p.227)', () => {
    // GIVEN — resist 5 fire and resist 10 all against 20 fire damage
    const r = duel([weaponAtk('pw-fire20', { hit: [{ kind: 'damage', damage: { flat: 20, type: ['fire'] } }] })], {}, {
      passives: { resist: [{ type: 'fire', value: 5 }, { type: 'all', value: 10 }] },
    });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fire20', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'DamageApplied').intake.resisted, 10);
    assert.equal(ev(events, 'DamageApplied').amount, 10);
  });

  it('the resistAllStacks house rule sums resist all with typed resistance', () => {
    // GIVEN
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [weaponAtk('pw-fire20b', { hit: [{ kind: 'damage', damage: { flat: 20, type: ['fire'] } }] })] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, passives: { resist: [{ type: 'fire', value: 5 }, { type: 'all', value: 10 }] } }),
      ],
      options: { houseRules: { resistAllStacks: true } },
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fire20b', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'DamageApplied').intake.resisted, 15);
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });

  it('immunity reduces the damage to nothing', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-fire10d', { hit: [{ kind: 'damage', damage: { flat: 10, type: ['fire'] } }] })], {}, {
      passives: { immune: ['fire'] },
    });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fire10d', targetIds: ['orc'] });
    // THEN
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.amount, 0);
    assert.equal(dmg.intake.immune, true);
    assert.equal(r.at('orc').hp, 30);
  });

  it('an insubstantial creature takes half damage (RC p.231)', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-ins', { hit: [{ kind: 'damage', damage: { flat: 10, type: [] } }] })], {}, {
      passives: { traits: ['insubstantial'] },
    });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-ins', targetIds: ['orc'] });
    // THEN
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.amount, 5);
    assert.equal(dmg.intake.halved, 5);
  });

  it('temporary hit points absorb damage first (RC p.228)', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-temp', { hit: [{ kind: 'damage', damage: { flat: 8, type: [] } }] })]);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'orc', hp: 30, tempHp: 5 });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-temp', targetIds: ['orc'] });
    // THEN
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.intake.tempAbsorbed, 5);
    assert.equal(dmg.tempAfter, 0);
    assert.equal(dmg.hpAfter, 27);
  });

  it('temporary hit points do not stack: the highest grant wins (RC p.228)', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-temp2')]);
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', tempHp: 5 } });
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', tempHp: 3 } });
    // THEN
    assert.equal(r.at('hero').tempHp, 5);
    assert.equal(ev(events, 'TempHpGranted').tempAfter, 5);
  });

  it('a larger later grant of temporary hit points replaces a smaller one', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-temp3')]);
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', tempHp: 3 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', tempHp: 5 } });
    // THEN
    assert.equal(r.at('hero').tempHp, 5);
  });

  it('the encounter history records the damage dealt', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-hist', { hit: [{ kind: 'damage', damage: { flat: 10, type: [] } }] })]);
    // WHEN
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-hist', targetIds: ['orc'] });
    // THEN
    assert.equal(r.state.history.thisEncounter.damage, 10);
  });
});

describe('Ongoing damage (RC p.231)', () => {
  it('ongoing damage ticks at the start of the victim turn', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-ongoing')]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'ongoing', amount: 5, type: 'fire' } });
    // WHEN
    r.d20(15);
    const events = r.endTurn();
    // THEN
    const tick = ev(events, 'OngoingTicked');
    assert.equal(tick.amount, 5);
    assert.equal(tick.damageType, 'fire');
    assert.equal(evs(events, 'DamageApplied').some(d => d.amount === 5 && d.targetId === 'orc'), true);
    assert.equal(r.at('orc').hp, 25);
  });

  it('two ongoing effects of the same type tick only the highest', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-ongoing2')]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'ongoing', amount: 5, type: 'fire' } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'ongoing', amount: 10, type: 'fire' } });
    // WHEN
    r.d20(15, 15);
    const events = r.endTurn();
    // THEN
    const ticks = evs(events, 'OngoingTicked');
    assert.equal(ticks.length, 1);
    assert.equal(ticks[0].amount, 10);
    assert.equal(r.at('orc').hp, 20);
  });

  it('ongoing effects of different types both tick', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-ongoing3')]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'ongoing', amount: 5, type: 'fire' } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'ongoing', amount: 3, type: 'cold' } });
    // WHEN
    r.d20(15, 15);
    const events = r.endTurn();
    // THEN
    assert.equal(evs(events, 'OngoingTicked').length, 2);
    assert.equal(r.at('orc').hp, 22);
  });

  it('ongoing damage ends on a successful save at the end of the turn', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-ongoing4')]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'ongoing', amount: 5, type: 'fire' } });
    r.endTurn();                          // the orc's turn starts and it takes the tick
    // WHEN — a natural 10 saves
    r.d20(10);
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'SaveRolled').success, true);
    assert.equal(has(r.at('orc'), 'ongoing'), false);
  });

  it('ongoing damage survives a failed save', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-ongoing5')]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'ongoing', amount: 5, type: 'fire' } });
    r.endTurn();
    // WHEN — a natural 9 fails
    r.d20(9);
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'SaveRolled').success, false);
    assert.equal(has(r.at('orc'), 'ongoing'), true);
  });

  it('an aftereffect lands when the save succeeds', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-after')]);
    r.do({
      type: 'ApplyEffect', actorId: 'host', targetId: 'orc',
      effect: { kind: 'condition', condition: 'dazed', duration: { kind: 'saveEnds', aftereffect: [{ kind: 'condition', condition: 'slowed', duration: 'eont' }] } },
    });
    r.endTurn();
    // WHEN
    r.d20(14);
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'SaveRolled').success, true);
    assert.equal(has(r.at('orc'), 'dazed'), false);
    assert.equal(has(r.at('orc'), 'slowed'), true);
  });
});

describe('Minions (RC p.283)', () => {
  it('any hit kills a minion', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [weaponAtk('pw-min')] }),
      minion('rat', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15); r.die(8, 1);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-min', targetIds: ['rat'] });
    // THEN
    assert.equal(ev(events, 'Died').reason, 'minion');
    assert.equal(r.at('rat').status.dead, true);
  });

  it('a miss never damages a minion', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [weaponAtk('pw-min2')] }),
      minion('rat', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(1);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-min2', targetIds: ['rat'] });
    // THEN
    noEv(events, 'DamageApplied');
    assert.equal(r.at('rat').status.dead, false);
  });

  it('an ongoing damage tick kills a minion', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [weaponAtk('pw-min3')] }),
      minion('rat', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'rat', effect: { kind: 'ongoing', amount: 5, type: 'fire' } });
    // WHEN
    const events = r.endTurn();
    // THEN
    assert.equal(evs(events, 'Died').some(d => d.combatantId === 'rat'), true);
  });

  it('automatic aura damage kills a minion', () => {
    // GIVEN — the hero radiates a damaging aura
    const r = runner(encounter({ combatants: [
      pc('hero', {
        pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [weaponAtk('pw-min4')],
        auras: [{ id: 'au-flame', label: 'Flame Cloak', radius: 1, effects: { onStartTurn: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' } }],
      }),
      minion('rat', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'AuraTicked').combatantId, 'rat');
    assert.equal(evs(events, 'Died').some(d => d.combatantId === 'rat'), true);
  });
});

describe('Bloodied and dropping (RC p.228)', () => {
  it('a creature is bloodied at half its maximum hit points', () => {
    // GIVEN — orc 30 HP, bloodied at 15
    const r = duel([weaponAtk('pw-bl', { hit: [{ kind: 'damage', damage: { flat: 16, type: [] } }] })]);
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bl', targetIds: ['orc'] });
    // THEN
    const bloodied = ev(events, 'Bloodied');
    assert.equal(bloodied.combatantId, 'orc');
    assert.equal(bloodied.first, true);
    assert.equal(ev(events, 'DamageApplied').bloodied, true);
    assert.equal(r.at('orc').hp, 14);
  });

  it('a rechargeWhenBloodied power recharges when its owner is bloodied', () => {
    // GIVEN
    const breath = power({
      id: 'pw-breath', name: 'Bloodied Breath', usage: { kind: 'rechargeWhenBloodied' },
      area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 6, kind: 'close' },
      hit: [{ kind: 'damage', damage: { dice: '2d6', type: ['acid'] } }],
    });
    const r = duel([weaponAtk('pw-bl2', { hit: [{ kind: 'damage', damage: { flat: 16, type: [] } }] })], {}, {
      powers: [power({ id: 'pw-slam', name: 'Slam', basic: 'melee', attack: { vs: 'ac', bonus: 6, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }] }), breath],
      expendedPowerIds: ['pw-breath'],
    });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bl2', targetIds: ['orc'] });
    // THEN
    const recharged = ev(events, 'PowerRecharged');
    assert.equal(recharged.powerId, 'pw-breath');
    assert.equal(recharged.reason, 'bloodied');
    assert.equal(r.at('orc').powers[1].expended, false);
  });

  it('a firstBloodied trigger fires only the first time', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-bl3', { hit: [{ kind: 'damage', damage: { flat: 8, type: [] } }] })], {}, {
      passives: {
        triggers: [{
          when: 'firstBloodied', who: 'self', actionCost: 'free', auto: true, label: 'Blood Frenzy',
          then: { effects: [{ kind: 'condition', condition: 'grantingAdvantage', duration: 'encounter', who: 'self' }] },
        }],
      },
    });
    // WHEN — two hits of 8: the first takes the orc to 22, the second to 14
    r.d20(15, 15);
    const first = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bl3', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    const second = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bl3', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(first, 'TriggerFired').length, 0);
    assert.equal(evs(second, 'TriggerFired').length, 1);
  });

  it('damage that takes a creature to zero reports dropped', () => {
    // GIVEN
    const r = duel([weaponAtk('pw-drop', { hit: [{ kind: 'damage', damage: { flat: 30, type: [] } }] })]);
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-drop', targetIds: ['orc'] });
    // THEN
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.dropped, true);
    assert.equal(dmg.hpAfter, 0);
  });
});
