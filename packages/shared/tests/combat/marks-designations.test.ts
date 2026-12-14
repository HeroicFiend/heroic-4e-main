/**
 * Rules battery — marks, designations and the class-feature trigger
 * framework: Hunter's Quarry, Warlock's Curse, Sneak Attack, Combat
 * Challenge, Divine Challenge, Aegis of Shielding, Power Strike, a
 * crit-triggered free attack, and the leader healing-word shape.
 * Contract: ENGINE-SEMANTICS.md (Marks, designations, triggers).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  before, cell, dagger, encounter, ev, evs, has, longsword, monster, noEv, pathTo, pc, power, runner,
  type PowerDef, type Runner, type TriggerDef,
} from './harness.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

function meleeAtk(id: string, name: string, flat: number, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name, keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat, type: [] } }],
    ...extra,
  });
}

describe('Generic marks (RC p.230)', () => {
  it('a mark records the feature that applied it', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter', feature: 'combatChallenge' }, sourceId: 'hero' });
    // THEN
    assert.equal(ev(events, 'MarkApplied').feature, 'combatChallenge');
    assert.equal(r.at('orc').marks.markedBy, 'hero');
    assert.equal(r.at('orc').marks.feature, 'combatChallenge');
  });

  it('a mark ends when the marker falls unconscious', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter' }, sourceId: 'hero' });
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
    // THEN
    assert.equal(ev(events, 'MarkEnded').reason, 'sourceDown');
    assert.equal(r.at('orc').marks.markedBy, null);
  });
});

describe("Hunter's Quarry (PHB p.104)", () => {
  const quarryPower = () => power({
    id: 'pw-quarry', name: "Hunter's Quarry", action: 'minor', usage: { kind: 'atWill' },
    area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'enemy' },
    effect: [{ kind: 'designate', which: 'quarry', who: 'target' }],
  });

  function ranger(level = 1): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, level, className: 'ranger', role: 'striker', powers: [meleeAtk('pw-shot', 'Careful Strike', 5), quarryPower()] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    return r;
  }

  it('designating a quarry marks the target as the hunter quarry', () => {
    // GIVEN
    const r = ranger();
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-quarry', targetIds: ['orc'] });
    // THEN
    const designated = ev(events, 'DesignationApplied');
    assert.equal(designated.which, 'quarry');
    assert.equal(designated.targetId, 'orc');
    assert.equal(r.at('orc').designations.quarryOf, 'hero');
  });

  it('the first hit on the quarry each round adds 1d6 at heroic tier', () => {
    // GIVEN
    const r = ranger();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-quarry', targetIds: ['orc'] });
    // WHEN
    r.d20(15); r.die(6, 4);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] });
    // THEN
    const dice = ev(events, 'DesignationDice');
    assert.equal(dice.which, 'quarry');
    assert.match(dice.expr, /1d6/);
    assert.equal(dice.value, 4);
    assert.equal(ev(events, 'DamageApplied').amount, 9);
  });

  it('a second hit on the quarry in the same round adds nothing', () => {
    // GIVEN
    const r = ranger();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-quarry', targetIds: ['orc'] });
    r.d20(15, 15); r.die(6, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    // WHEN
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] });
    // THEN
    noEv(events, 'DesignationDice');
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });

  it('the quarry damage comes back the next round', () => {
    // GIVEN
    const r = ranger();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-quarry', targetIds: ['orc'] });
    r.d20(15); r.die(6, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] });
    r.endTurn();
    r.untilTurn('hero');
    // WHEN
    r.d20(15); r.die(6, 6);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'DesignationDice').value, 6);
  });

  it('a paragon-tier hunter rolls 2d6 of quarry damage', () => {
    // GIVEN
    const r = ranger(11);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-quarry', targetIds: ['orc'] });
    // WHEN
    r.d20(15); r.die(6, 4, 5);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] });
    // THEN
    const dice = ev(events, 'DesignationDice');
    assert.match(dice.expr, /2d6/);
    assert.equal(dice.value, 9);
  });
});

describe("Warlock's Curse (PHB p.129)", () => {
  it('the curse damage rides only the first hit each turn', () => {
    // GIVEN
    const cursePower = power({
      id: 'pw-curse', name: "Warlock's Curse", action: 'minor', usage: { kind: 'atWill' },
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      effect: [{ kind: 'designate', which: 'curse', who: 'target' }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'warlock', powers: [meleeAtk('pw-eldritch', 'Eldritch Blast', 5), cursePower] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-curse', targetIds: ['orc'] });
    // WHEN
    r.d20(15, 15); r.die(6, 3);
    const first = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-eldritch', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    const second = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-eldritch', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(first, 'DesignationDice').length, 1);
    assert.equal(evs(second, 'DesignationDice').length, 0);
  });
});

describe('Sneak Attack (PHB p.117)', () => {
  const sneak: TriggerDef = {
    when: 'hit', who: 'self', actionCost: 'none', auto: true, label: 'Sneak Attack', feature: 'sneakAttack',
    filter: { requiresCA: true, weaponGroups: ['light blade'], oncePerRound: true },
    then: { extraDamage: { dice: '2d6', perTier: true } },
  };

  function rogue(weapon = dagger): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'rogue', triggers: [sneak], weapon, powers: [meleeAtk('pw-sly', 'Sly Flourish', 5)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    return r;
  }

  it('sneak attack fires on a hit with combat advantage and a light blade', () => {
    // GIVEN
    const r = rogue();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    // WHEN
    r.d20(15); r.die(6, 3, 4);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sly', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Sneak Attack'), true);
    assert.equal(ev(events, 'DamageApplied').amount, 12);
  });

  it('sneak attack does not fire without combat advantage', () => {
    // GIVEN
    const r = rogue();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sly', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Sneak Attack'), false);
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });

  it('sneak attack does not fire with the wrong weapon group', () => {
    // GIVEN — a longsword is a heavy blade
    const r = rogue(longsword);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sly', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Sneak Attack'), false);
  });

  it('sneak attack fires only once per round', () => {
    // GIVEN
    const r = rogue();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    r.d20(15, 15); r.die(6, 3, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sly', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    // WHEN
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sly', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Sneak Attack'), false);
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });
});

describe('Combat Challenge (PHB p.76)', () => {
  const combatChallenge: TriggerDef = {
    when: 'markedEnemyShifts', who: 'marked', actionCost: 'immediateInterrupt', auto: true,
    label: 'Combat Challenge', feature: 'combatChallenge',
    filter: { adjacent: true, oncePerRound: true },
    then: { usePower: '$mba' },
  };

  function fighter(orcPos = { x: 3, y: 2, elev: 0 }): Runner {
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: orcPos, initiativeBonus: 10, speed: 6 }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, className: 'fighter', triggers: [combatChallenge] }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter', feature: 'combatChallenge' }, sourceId: 'hero' });
    return r;
  }

  it('an adjacent marked enemy that shifts eats a melee basic attack', () => {
    // GIVEN
    const r = fighter();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(4, 2)], mode: 'shift' });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Combat Challenge'), true);
    assert.equal(evs(events, 'AttackDeclared').some(a => a.powerName === 'Melee Basic Attack' && a.attackerId === 'hero'), true);
  });

  it('the interrupt attack resolves before the shift completes', () => {
    // GIVEN
    const r = fighter();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(4, 2)], mode: 'shift' });
    // THEN
    before(events, 'AttackDeclared', 'Shifted');
  });

  it('a marked enemy that attacks the fighter does not trigger the shift response', () => {
    // GIVEN
    const r = fighter();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Combat Challenge'), false);
  });

  it('a marked enemy that is not adjacent does not trigger it', () => {
    // GIVEN — the orc starts three squares away
    const r = fighter({ x: 5, y: 2, elev: 0 });
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(6, 2)], mode: 'shift' });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Combat Challenge'), false);
  });

  it('the immediate interrupt fires only once per round', () => {
    // GIVEN
    const r = fighter();
    r.d20(15);
    r.do({ type: 'Move', actorId: 'orc', path: [cell(3, 3)], mode: 'shift' });
    // WHEN — a second shift in the same turn (the standard downgraded to a move)
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(3, 2)], mode: 'shift' });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Combat Challenge'), false);
  });
});

describe('Divine Challenge (PHB p.92)', () => {
  const divineChallenge: TriggerDef = {
    when: 'markedEnemyAttacksOther', who: 'marked', actionCost: 'none', auto: true,
    label: 'Divine Challenge', feature: 'divineChallenge',
    filter: { oncePerTurn: true, onlyIfNotIncludingMe: true },
    then: { effects: [{ kind: 'damage', damage: { flat: 5, type: ['radiant'] }, who: 'triggering' }] },
  };

  function paladin(): Runner {
    const bite = meleeAtk('pw-bite', 'Bite', 4, { action: 'minor' });
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 200, powers: [meleeAtk('pw-orcslam', 'Slam', 4), bite] }),
      pc('pal', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 5, className: 'paladin', triggers: [divineChallenge] }),
      pc('ally', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter', feature: 'divineChallenge' }, sourceId: 'pal' });
    return r;
  }

  it('a marked enemy that attacks someone else takes radiant damage', () => {
    // GIVEN
    const r = paladin();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orcslam', targetIds: ['ally'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Divine Challenge'), true);
    const punish = evs(events, 'DamageApplied').find(d => d.targetId === 'orc');
    assert.ok(punish, 'the orc took the challenge damage');
    assert.equal(punish.amount, 5);
    assert.deepEqual(punish.damageType, ['radiant']);
  });

  it('the punishment lands only once per turn', () => {
    // GIVEN
    const r = paladin();
    r.d20(3, 3);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orcslam', targetIds: ['ally'] });
    // WHEN — a second attack on the ally in the same turn
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-bite', targetIds: ['ally'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Divine Challenge'), false);
  });

  it('there is no punishment when the paladin is among the targets', () => {
    // GIVEN
    const r = paladin();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orcslam', targetIds: ['pal'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Divine Challenge'), false);
  });
});

describe('Aegis of Shielding (PHB:FR p.28)', () => {
  it('the swordmage interrupt reduces the damage its marked enemy deals to an ally', () => {
    // GIVEN
    const aegis: TriggerDef = {
      when: 'allyHit', who: 'ally', actionCost: 'immediateInterrupt', auto: true,
      label: 'Aegis of Shielding', feature: 'aegisShielding',
      filter: { onlyIfMarkedByMe: true, range: 2 },
      then: { reduceDamage: 5 },
    };
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-orcslam2', 'Slam', 8)] }),
      pc('mage', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 5, className: 'swordmage', triggers: [aegis] }),
      pc('ally', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter', feature: 'aegisShielding' }, sourceId: 'mage' });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orcslam2', targetIds: ['ally'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Aegis of Shielding'), true);
    const dmg = evs(events, 'DamageApplied').find(d => d.targetId === 'ally');
    assert.ok(dmg);
    assert.equal(dmg.amount, 3);
  });
});

describe('Power Strike (PHB p.79)', () => {
  const powerStrike: TriggerDef = {
    when: 'hit', who: 'self', actionCost: 'free', auto: true, label: 'Power Strike', feature: 'powerStrike',
    filter: { attackKind: ['melee'], weaponOnly: true, oncePerEncounter: true },
    then: { extraDamage: { weaponDice: 1 } },
  };

  it('power strike adds one weapon die to a melee weapon hit', () => {
    // GIVEN — a longsword, so the extra die is 1d8
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, triggers: [powerStrike], powers: [meleeAtk('pw-ps', 'Reaping Strike', 5)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15); r.die(8, 6);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-ps', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Power Strike'), true);
    assert.equal(ev(events, 'DamageApplied').amount, 11);
  });

  it('power strike fires only once per encounter', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, triggers: [powerStrike], powers: [meleeAtk('pw-ps2', 'Reaping Strike', 5)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15, 15); r.die(8, 6);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-ps2', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    // WHEN
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-ps2', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Power Strike'), false);
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });
});

describe('A crit-triggered free attack (rampage shape)', () => {
  it('a critical hit grants a free melee basic attack', () => {
    // GIVEN
    const rampage: TriggerDef = {
      when: 'crit', who: 'self', actionCost: 'free', auto: true, label: 'Rampage',
      filter: { oncePerRound: true }, then: { usePower: '$mba' },
    };
    const r = runner(encounter({ combatants: [
      monster('orc', {
        pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10,
        powers: [meleeAtk('pw-orcaxe', 'Greataxe', 6, { basic: 'melee' })],
        passives: { triggers: [rampage] },
      }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    // WHEN
    r.d20(20, 12);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orcaxe', targetIds: ['hero'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Rampage'), true);
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'orc').length, 2);
  });
});

describe('Leader healing word (PHB p.62)', () => {
  const healingWord = () => power({
    id: 'pw-hw', name: 'Healing Word', action: 'minor', usage: { kind: 'encounter', uses: 2 },
    area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf' },
    effect: [{ kind: 'heal', surge: true, dice: '1d6', who: 'target', allowUnconscious: true }],
    oncePerRound: true,
  });

  function cleric(): Runner {
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'cleric', powers: [healingWord()] }),
      pc('hero', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5, maxHp: 31, hp: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    return r;
  }

  it('a healing word spends a surge and heals the surge value plus its die', () => {
    // GIVEN — surge value 7
    const r = cleric();
    // WHEN
    r.die(6, 4);
    const events = r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-hw', targetIds: ['hero'] });
    // THEN
    const healed = ev(events, 'Healed');
    assert.equal(healed.surgeSpent, true);
    assert.equal(healed.amount, 11);
    assert.equal(r.at('hero').hp, 16);
    assert.equal(r.at('hero').surges, 10);
  });

  it('a healing word may be used only once per round', () => {
    // GIVEN
    const r = cleric();
    r.die(6, 4);
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-hw', targetIds: ['hero'] });
    // WHEN
    const res = r.tryDo({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-hw', targetIds: ['hero'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /round|once/i);
  });

  it('a healing word runs out after its two encounter uses', () => {
    // GIVEN
    const r = cleric();
    r.die(6, 4, 4);
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-hw', targetIds: ['hero'] });
    r.endTurn(); r.untilTurn('cleric');
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-hw', targetIds: ['hero'] });
    r.endTurn(); r.untilTurn('cleric');
    // WHEN
    const res = r.tryDo({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-hw', targetIds: ['hero'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /expended|uses/i);
  });
});

describe('Initiative modifiers (Combat Leader shape)', () => {
  it('an initiative modifier changes the take-10 order', () => {
    // GIVEN — hero bonus 5 with a +2 initiative modifier beats an orc on 6
    const r = runner(encounter({ combatants: [
      pc('hero', {
        pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 5,
        modifiers: [{ id: 'mod-cl', source: 'Combat Leader', applies: 'initiative', type: 'untyped', value: 2, predicate: { kind: 'always' } }],
      }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 6 }),
    ] }));
    // WHEN
    const events = r.start();
    // THEN
    assert.equal(r.state.initiative['hero'], 17);
    assert.deepEqual(ev(events, 'OrderSet').order, ['hero', 'orc']);
  });
});
