/**
 * Gap hunt pass69 — probes 1 and 2: dazed, stunned, weakened, slowed,
 * immobilized, restrained and prone, against the printed condition entries.
 *
 * Setup kinds are named in each test:
 *   [source]  the power is a real compendium card pulled from the read-only
 *             product API and compiled by `compilePcPower` (the compiler and
 *             the engine are both under test).
 *   [direct]  a direct `PcSetup`/`ApplyEffect` scenario, for a pure engine
 *             rule that no level 1–11 PHB card delivers (stunned, restrained).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-conditions-dazed-stunned.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  cell, dagger, encounter, ev, evs, has, mba, monster, pathTo, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';
import { alwaysHits, compileSourcePower, printed } from './gap-conditions-source.js';

const ABIL = { str: 18, con: 14, dex: 16, int: 20, wis: 12, cha: 18 };

/** Hero first at (2,2), orc adjacent at (3,2). */
function duel(powers: PowerDef[], heroOver: Parameters<typeof pc>[1] = {}, orcOver: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, speed: 6, abilities: ABIL, powers, ...heroOver }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, ...orcOver }),
  ] }));
  r.start();
  return r;
}

/** Apply a condition straight onto a combatant (engine-only probes). */
function give(r: Runner, id: string, condition: string): void {
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'condition', condition: condition as never, duration: 'encounter' } });
}

// ── 1. Dazed ──────────────────────────────────────────────────────────────

describe('probe 1 — dazed (RC p.229: "one action of any kind, no immediate actions or opportunity actions, grants combat advantage, cannot flank")', () => {
  it('[source] Dazing Strike\'s printed daze lands and cuts the target to one action next turn', () => {
    // GIVEN — Rogue Attack 1 (encounter): "Hit: 1[W] + Dexterity modifier damage,
    // and the target is dazed until the end of your next turn."
    assert.match(printed('ID_FMP_POWER_1382', 'Hit'), /the target is dazed until the end of your next turn/i);
    const card = compileSourcePower('ID_FMP_POWER_1382', { attackBonus: 60, weaponDieExpr: '1d4', abilities: ABIL });
    assert.deepEqual(card.notAutomated, [], 'the card compiles with no refused clause');
    // The card prints "Requirement: You must be wielding a light blade", so the
    // seat wields a dagger; the engine enforces the requirement either way.
    const r = duel([alwaysHits(card.def)], { weapon: dagger });
    // WHEN
    r.d20(15); r.die(4, 3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: card.def.id, targetIds: ['orc'] });
    // THEN — the condition lands, and the orc's own turn opens with one action.
    assert.equal(ev(events, 'ConditionApplied').kind, 'dazed');
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    assert.deepEqual(
      { standard: r.at('orc').actions.standard, move: r.at('orc').actions.move, minor: r.at('orc').actions.minor },
      { standard: 1, move: 0, minor: 0 },
    );
  });

  it('[direct] a dazed creature still takes free actions (RC p.229: "it can also take free actions")', () => {
    // GIVEN
    const freebie = power({
      name: 'Battle Cry', action: 'free', kind: 'utility', area: { kind: 'personal' }, targets: { count: 'self', filter: 'self' },
      effect: [{ kind: 'condition', condition: 'attackBonus', duration: 'thisTurn', data: { value: 1, bonusType: 'power' }, who: 'self' }],
    });
    const r = duel([mba(60, '1d8+4'), freebie]);
    give(r, 'hero', 'dazed');
    r.endTurn(); r.untilTurn('hero');
    // WHEN / THEN — the free action is legal; the one standard is still there.
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: freebie.id, targetIds: ['hero'] }).legal, true);
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] }).legal, true);
  });

  it('[direct] a dazed creature takes no immediate interrupt (RC p.229: "cannot take immediate actions")', () => {
    const ward = {
      when: 'attacked' as const, who: 'enemy' as const, actionCost: 'immediateInterrupt' as const, auto: true,
      label: 'Ward', interruptEffect: 'none' as const,
      then: { effects: [{ kind: 'damage' as const, damage: { flat: 3, type: [] }, who: 'triggering' as const }] },
    };
    const build = (dazed: boolean): number => {
      const r = runner(encounter({ combatants: [
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, triggers: [ward] } as never),
      ] }));
      r.start();
      if (dazed) give(r, 'hero', 'dazed');
      r.d20(3);
      return evs(r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] }), 'TriggerFired').length;
    };
    assert.equal(build(false), 1, 'the control fires');
    assert.equal(build(true), 0, 'dazed blocks the immediate');
  });

  it('[direct] ADJUDICATION — a dazed creature may spend an action point, and the engine grants a second action', () => {
    // RC p.229 limits a dazed creature to "either a standard action, a move
    // action, or a minor action on its turn"; RC p.235 says an action point
    // buys "an extra action". Print does not settle which wins. Recorded here
    // as the engine's choice, not as a gap: the AP is legal and the budget
    // becomes TWO standard actions.
    const r = duel([mba(60, '1d8+4')], { actionPoints: 1 } as never);
    give(r, 'hero', 'dazed');
    r.endTurn(); r.untilTurn('hero');
    assert.equal(r.check({ type: 'SpendActionPoint', actorId: 'hero' }).legal, true);
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.deepEqual(
      { standard: r.at('hero').actions.standard, move: r.at('hero').actions.move, minor: r.at('hero').actions.minor },
      { standard: 2, move: 0, minor: 0 },
    );
  });

  it('[direct] a creature dazed after spending its standard has no action left this turn (RC p.229)', () => {
    // GIVEN — the hero attacks, then a monster rider dazes it on the hero's own turn.
    const r = duel([mba(60, '1d8+4')]);
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }, sourceId: 'orc' });
    // THEN — RC p.229: a dazed creature takes ONE action on its turn. The
    // standard is spent, so nothing is left.
    // Observed: legal === true; actions = { standard: 0, move: 1, minor: 1 }.
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' }).legal, false);
    assert.equal(r.at('hero').actions.move, 0);
  });

  it('[direct] CONTROL — stunned that lands mid-turn does stop the rest of the turn (RC p.232)', () => {
    const r = duel([mba(60, '1d8+4')]);
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'condition', condition: 'stunned', duration: 'eont', who: 'target' }, sourceId: 'orc' });
    const legality = r.check({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' });
    assert.equal(legality.legal, false);
    assert.match(legality.reasons.join(' '), /stunned/);
  });
});

// ── 2a. Weakened ──────────────────────────────────────────────────────────

describe('probe 2 — weakened (RC p.233: "the creature\'s attacks deal half damage; ongoing damage is unaffected")', () => {
  it('[source] Ray of Enfeeblement\'s printed weaken halves the target\'s next attack, rounding down', () => {
    // GIVEN — Wizard Attack 1 (encounter): "Hit: 1d10 + Intelligence modifier
    // necrotic damage, and the target is weakened until the end of your next turn."
    assert.match(printed('ID_FMP_POWER_416', 'Hit'), /the target is weakened until the end of your next turn/i);
    const card = compileSourcePower('ID_FMP_POWER_416', { attackBonus: 60, abilities: ABIL });
    assert.deepEqual(card.notAutomated, []);
    const r = runner(encounter({ combatants: [
      pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: ABIL, powers: [alwaysHits(card.def)] }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, powers: [power({
        name: 'Odd Slam', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 60, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 13, type: [] } }],
      })] }),
      pc('bait', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 200 }),
    ] }));
    r.start();
    // WHEN — the wizard weakens the orc, then the orc swings for 13.
    r.d20(15); r.die(10, 4);
    r.do({ type: 'Attack', actorId: 'wiz', powerId: card.def.id, targetIds: ['orc'] });
    assert.equal(has(r.at('orc'), 'weakened'), true);
    r.endTurn(); r.endTurn();
    assert.equal(r.turn(), 'orc');
    r.d20(15);
    const swing = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['bait'] });
    // THEN — 13 halved and rounded down is 6.
    assert.equal(ev(swing, 'DamageApplied').amount, 6);
  });

  it('[source] weakened halves a rider the attack deals to a second creature (Cleave)', () => {
    // GIVEN — Fighter Attack 1 (at-will): "Hit: 1[W] + Strength modifier damage,
    // and an enemy adjacent to you other than the target takes damage equal to
    // your Strength modifier." Both halves are damage dealt by the attack.
    assert.match(printed('ID_FMP_POWER_992', 'Hit'), /an enemy adjacent to you other than the target takes damage equal to your Strength modifier/i);
    const card = compileSourcePower('ID_FMP_POWER_992', { attackBonus: 60, weaponDieExpr: '1d8', abilities: ABIL });
    const build = (weak: boolean) => {
      const r = runner(encounter({ combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: ABIL, powers: [alwaysHits(card.def)] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
        monster('orc2', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      ] }));
      r.start();
      if (weak) give(r, 'hero', 'weakened');
      r.d20(15); r.die(8, 8);
      return evs(r.do({ type: 'Attack', actorId: 'hero', powerId: card.def.id, targetIds: ['orc'] }), 'DamageApplied')
        .map(d => ({ id: d.targetId, amount: d.amount }));
    };
    // THEN
    assert.deepEqual(build(false), [{ id: 'orc', amount: 12 }, { id: 'orc2', amount: 4 }]);
    assert.deepEqual(build(true), [{ id: 'orc', amount: 6 }, { id: 'orc2', amount: 2 }]);
  });

  it('[direct] weakened does not halve the ongoing damage the creature inflicts (RC p.233)', () => {
    const r = duel([mba(60, '1d8+4')]);
    give(r, 'hero', 'weakened');
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'ongoing', amount: 5, type: 'fire', who: 'target' }, sourceId: 'hero' });
    const events = r.endTurn();
    assert.equal(ev(events, 'OngoingTicked').amount, 5);
    assert.equal(evs(events, 'DamageApplied')[0].amount, 5);
  });
});

// ── 2b. Slowed, immobilized, restrained, prone ────────────────────────────

describe('probe 2 — slowed (RC p.232: "speed becomes 2; it cannot increase its speed above 2")', () => {
  it('[source] Ray of Frost\'s printed slow caps the target at two squares and still lets it shift', () => {
    // GIVEN — Wizard Attack 1 (at-will): "Hit: 1d6 + Intelligence modifier cold
    // damage, and the target is slowed until the end of your next turn."
    assert.match(printed('ID_FMP_POWER_1167', 'Hit'), /the target is slowed until the end of your next turn/i);
    const card = compileSourcePower('ID_FMP_POWER_1167', { attackBonus: 60, abilities: ABIL });
    assert.deepEqual(card.notAutomated, []);
    const r = runner(encounter({ combatants: [
      pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: ABIL, powers: [alwaysHits(card.def)] }),
      monster('orc', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 200, speed: 6 }),
    ] }));
    r.start();
    r.d20(15); r.die(6, 4);
    r.do({ type: 'Attack', actorId: 'wiz', powerId: card.def.id, targetIds: ['orc'] });
    r.endTurn();
    // THEN
    assert.equal(r.check({ type: 'Move', actorId: 'orc', path: pathTo(cell(6, 6), cell(6, 8)), mode: 'walk' }).legal, true);
    assert.equal(r.check({ type: 'Move', actorId: 'orc', path: pathTo(cell(6, 6), cell(6, 9)), mode: 'walk' }).legal, false);
    assert.equal(r.check({ type: 'Move', actorId: 'orc', path: [cell(6, 7)], mode: 'shift' }).legal, true);
  });

  it('[direct] a slowed creature\'s run moves its speed of 2 plus the run\'s 2 (RC p.232)', () => {
    // Phase 3 decisions (2026-09-25): the Rules Compendium's Slowed (wording from memory) — the creature "can't benefit
    // from bonuses to speed, although it can take actions, such as the run action, that allow it to move farther than
    // its speed". This test used to pin a 2-square cap from a paraphrase of the same page; both readings are from
    // memory — check the printed page (PLAYABLE-NOTES-PLAN, "verify against the book").
    const r = duel([mba(60, '1d8+4')]);
    give(r, 'hero', 'slowed');
    const four = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 6)), mode: 'run' });
    assert.equal(four.legal, true, four.reasons.join('; '));
    const five = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 7)), mode: 'run' });
    assert.equal(five.legal, false);
  });
});

describe('probe 2 — immobilized (RC p.231: "cannot move, unless it teleports or is pulled, pushed, or slid")', () => {
  it('[source] Icy Rays\' printed immobilize stops a walk and a shift but not a teleport or a push', () => {
    // GIVEN — Wizard Attack 3 (encounter): "Hit: 1d10 + Intelligence modifier
    // cold damage, and the target is immobilized until the end of your next turn."
    assert.match(printed('ID_FMP_POWER_435', 'Hit'), /the target is immobilized until the end of your next turn/i);
    const card = compileSourcePower('ID_FMP_POWER_435', { attackBonus: 60, abilities: ABIL, level: 3 });
    assert.deepEqual(card.notAutomated, []);
    const r = runner(encounter({ combatants: [
      pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: ABIL, powers: [alwaysHits(card.def)] }),
      monster('orc', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 200, speed: 6 }),
    ] }));
    r.start();
    r.d20(15); r.die(10, 4);
    r.do({ type: 'Attack', actorId: 'wiz', powerId: card.def.id, targetIds: ['orc'] });
    assert.equal(has(r.at('orc'), 'immobilized'), true);
    r.endTurn();
    // THEN
    assert.equal(r.check({ type: 'Move', actorId: 'orc', path: [cell(6, 7)], mode: 'walk' }).legal, false);
    assert.equal(r.check({ type: 'Move', actorId: 'orc', path: [cell(6, 7)], mode: 'shift' }).legal, false);
    assert.equal(r.check({ type: 'Move', actorId: 'orc', path: [cell(6, 8)], mode: 'teleport' }).legal, true);
  });

  it('[direct] forced movement still moves an immobilized creature (RC p.231)', () => {
    const r = duel([mba(60, '1d8+4')], {}, { pos: { x: 6, y: 2, elev: 0 } });
    give(r, 'hero', 'immobilized');
    const events = r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'forcedMove', mode: 'push', squares: 2 }, sourceId: 'orc' });
    assert.equal(evs(events, 'ForcedMoved').length, 1);
    assert.deepEqual(r.at('hero').pos, { x: 4, y: 2, elev: 0 });
  });
});

describe('probe 2 — restrained (RC p.233: "immobilized, grants combat advantage, −2 to attack rolls, cannot be pulled, pushed, or slid")', () => {
  it('[direct] a restrained creature takes −2, grants combat advantage and resists forced movement', () => {
    // No PHB level 1–11 PC card prints "restrained", so this is a direct setup.
    const r = duel([mba(5, '1d8+4')], {}, { pos: { x: 3, y: 2, elev: 0 } });
    give(r, 'orc', 'restrained');
    r.d20(10);
    const swing = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(ev(swing, 'AttackResolved').ca, true, 'restrained grants combat advantage');
    const push = r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'forcedMove', mode: 'push', squares: 2 }, sourceId: 'hero' });
    assert.equal(evs(push, 'ForcedMoved').length, 0, 'restrained cannot be pushed');
    assert.deepEqual(r.at('orc').pos, { x: 3, y: 2, elev: 0 });
    assert.equal(r.check({ type: 'Move', actorId: 'orc', path: [cell(3, 3)], mode: 'shift' }).legal, false);
  });

  it('[direct] a restrained or immobilized creature may still stand up (RC p.232: standing up is not movement)', () => {
    for (const kind of ['immobilized', 'restrained'] as const) {
      const r = duel([mba(60, '1d8+4')]);
      give(r, 'hero', 'prone');
      give(r, 'hero', kind);
      assert.equal(r.check({ type: 'StandUp', actorId: 'hero' }).legal, true, `${kind} should not block standing up`);
    }
  });
});

describe('probe 2 — prone (RC p.232: "−2 to attack rolls; grants combat advantage to enemies making melee attacks; +2 to all defenses against ranged attacks from nonadjacent creatures; can crawl or stand up")', () => {
  it('[source] Spinning Sweep\'s printed knockdown leaves the target prone with the whole prone package', () => {
    // GIVEN — Fighter Attack 1 (encounter): "Hit: 1[W] + Strength modifier
    // damage, and you knock the target prone."
    assert.match(printed('ID_FMP_POWER_1004', 'Hit'), /you knock the target prone/i);
    const card = compileSourcePower('ID_FMP_POWER_1004', { attackBonus: 60, weaponDieExpr: '1d8', abilities: ABIL });
    assert.deepEqual(card.notAutomated, []);
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: ABIL, powers: [
        alwaysHits(card.def),
        power({ name: 'Bow', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 5, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }] }),
        power({ name: 'Reach', area: { kind: 'melee', reach: 2 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }] }),
      ] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15); r.die(8, 4);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: card.def.id, targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'ConditionApplied').some(c => c.kind === 'prone'), true);
    assert.equal(has(r.at('orc'), 'prone'), true);
  });

  it('[direct] prone grants combat advantage to a reach melee attacker two squares away, and never to a ranged one', () => {
    // RC p.232 attaches the grant to "enemies making melee attacks", with no
    // adjacency clause; the +2 defence is the ranged half.
    const mk = (index: number, orcAt: { x: number; y: number; elev: number }) => {
      const r = runner(encounter({ combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [
          power({ name: 'Bow', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 5, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }] }),
          power({ name: 'Reach', area: { kind: 'melee', reach: 2 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }] }),
        ] }),
        monster('orc', { pos: orcAt, initiativeBonus: 0, maxHp: 200 }),
      ] }));
      r.start();
      give(r, 'orc', 'prone');
      r.d20(10);
      return ev(r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[index].def.id, targetIds: ['orc'] }), 'AttackResolved');
    };
    const ranged = mk(0, { x: 4, y: 2, elev: 0 });
    assert.equal(ranged.ca, false, 'a ranged attack gets no advantage from prone');
    assert.equal(ranged.defenseTerms.some(t => t.label === 'prone vs ranged' && t.value === 2), true);
    const reach = mk(1, { x: 4, y: 2, elev: 0 });
    assert.equal(reach.ca, true, 'a reach melee attack two squares away still gets it');
    assert.equal(reach.defenseTerms.some(t => t.label === 'prone vs ranged'), false);
  });

  it('[direct] a prone creature crawls at half speed and stands up for a move action (RC p.232)', () => {
    const r = duel([mba(60, '1d8+4')], { speed: 6 });
    give(r, 'hero', 'prone');
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'crawl' }).legal, true, 'crawl 3 of speed 6');
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 6)), mode: 'crawl' }).legal, false, 'crawl 4 is past half speed');
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' }).legal, false);
    const stand = r.do({ type: 'StandUp', actorId: 'hero' });
    assert.equal(ev(stand, 'ActionSpent').action, 'move');
    assert.equal(has(r.at('hero'), 'prone'), false);
  });
});

// ── 2c. Stunned ───────────────────────────────────────────────────────────

describe('probe 2 — stunned (RC p.232: "cannot take actions, grants combat advantage, cannot flank")', () => {
  it('[direct] a stunned creature has no actions, grants combat advantage and cannot flank', () => {
    // No PHB level 1–11 PC card prints "stunned", so this is a direct setup.
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(5, '1d8+4')] }),
      pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    give(r, 'ally', 'stunned');
    r.d20(10);
    const noFlank = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] }), 'AttackResolved');
    assert.equal(noFlank.ca, false, 'a stunned ally does not flank');
    r.endTurn(); r.endTurn();
    assert.equal(r.turn(), 'orc');
    give(r, 'orc', 'stunned');
    const legality = r.check({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    assert.equal(legality.legal, false);
    assert.match(legality.reasons.join(' '), /stunned/);
  });

  it('[direct] a stunned creature still rolls its end-of-turn saving throw (RC p.227: a save is not an action)', () => {
    const r = duel([mba(60, '1d8+4')]);
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'condition', condition: 'stunned', duration: 'saveEnds', who: 'target' }, sourceId: 'hero' });
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    r.d20(15);
    const events = r.endTurn();
    assert.equal(ev(events, 'SaveRolled').success, true);
    assert.equal(has(r.at('orc'), 'stunned'), false);
  });
});
