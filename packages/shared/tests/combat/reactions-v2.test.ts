/**
 * Rules battery — Update 1, Phase 1 (Session S1): the reaction model v2,
 * the two-stage roll reveal.
 *
 * A top-level power use is a resumable frame. Stage one: after the d20 is
 * rolled and before it is judged, the ATTACKER's seat sees its roll and,
 * when the roll would miss, is offered its rerolls (`attackRoll`). Stage
 * two: after the outcome and the damage roll are known and before damage is
 * applied, the DEFENDER's seat (and a protecting ally's) is offered its
 * hit-to-miss and damage-reducing interrupts, then the ATTACKER's seat its
 * on-hit free actions (`attackHit`). Both are decisions recorded as commands,
 * so a replay is exact. Brain seats and `auto` triggers resolve inline.
 * Contract: ENGINE-SEMANTICS.md (Session S1).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, mba, monster, noEv, pathTo, pc, power, runner,
  type Runner,
} from './harness.js';
import { createEncounter, replay, view } from '../../src/combat/index.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import type { Command, EncounterSetup, PowerDef, TriggerDef } from '../../src/combat/types.js';

const powerIdOf = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

// ── Fixtures ──────────────────────────────────────────────────────────────

/** Elven Accuracy as the compiler shapes it: a free-action reroll of the owner's own roll. */
function elvenAccuracy(): PowerDef {
  return power({
    id: 'pw-elven-accuracy', name: 'Elven Accuracy', action: 'free', usage: { kind: 'encounter' }, kind: 'utility',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    trigger: { when: 'madeAttackRoll', who: 'self', actionCost: 'free', interruptEffect: 'rerollAttack', then: { effects: [{ kind: 'rerollAttack' }] }, label: 'Elven Accuracy' },
  });
}

/** Shield: an immediate interrupt on being hit, +4 AC and Reflex for the turn. */
const SHIELD: TriggerDef = {
  when: 'hit', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Shield', interruptEffect: 'none',
  then: { effects: [{ kind: 'defenseBonus', value: 4, which: ['ac', 'ref'], duration: 'eont', who: 'self' }] },
};
/** Second Chance: the attacker rerolls and keeps the second result. */
const SECOND_CHANCE: TriggerDef = {
  when: 'hit', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Second Chance', interruptEffect: 'rerollAttack', then: { effects: [{ kind: 'rerollAttack' }] },
};
/** Power Strike: a free action on a weapon hit, +1[W]. */
const POWER_STRIKE: TriggerDef = {
  when: 'hit', who: 'self', actionCost: 'free', label: 'Power Strike', filter: { weaponOnly: true, oncePerRound: true },
  then: { extraDamage: { weaponDice: 1 } },
};

/** A seated hero (+7 vs AC, 1d8+4) facing an orc (AC 17, +6 vs AC, 1d8+3). */
function table(heroOver: Parameters<typeof pc>[1] = {}, orcOver: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', powers: [mba(7, '1d8+4')], ...heroOver }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 40, ...orcOver }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  return r;
}

// ── Stage one: the attacker's roll ────────────────────────────────────────

describe('S1 stage one — the attacker sees its roll and may reroll (attackRoll)', () => {
  it('a would-be miss opens an attackRoll window with the natural, the bonus and the total; nothing is judged yet', () => {
    // GIVEN — an elf with Elven Accuracy
    const r = table({ powers: [mba(7, '1d8+4'), elvenAccuracy()] });
    // WHEN — 5 + 7 = 12 vs AC 17 would miss
    r.d20(5);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] });
    // THEN
    const d = ev(events, 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackRoll');
    if (d.kind !== 'attackRoll') return;
    assert.equal(d.forId, 'hero');
    assert.equal(d.otherId, 'orc');
    assert.equal(d.natural, 5);
    assert.equal(d.bonus, 7);
    assert.equal(d.total, 12);
    assert.equal(d.vs, 'ac');
    assert.deepEqual(d.options.map(o => o.powerId), ['pw-elven-accuracy']);
    noEv(events, 'AttackResolved');
    assert.equal(ev(events, 'AttackPaused').stage, 'roll');
    assert.equal(r.state.suspended?.kind, 'attack');
    assert.equal(r.state.pendingDecisions.length, 1);
  });

  it('the reroll is taken: the second die is judged, the roll reads rerolled, the encounter power is spent', () => {
    // GIVEN
    const r = table({ powers: [mba(7, '1d8+4'), elvenAccuracy()] });
    r.d20(5);
    const d = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] }), 'DecisionOpened').decision;
    // WHEN — the reroll comes up 18
    r.d20(18);
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'pw-elven-accuracy' });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.natural, 18);
    assert.equal(res.total, 25);
    assert.equal(res.outcome, 'hit');
    assert.equal(res.rerolled, true);
    assert.ok(evs(events, 'DamageApplied').length === 1, 'the hit lands in the same command');
    assert.equal(r.at('hero').powers[1].expended, true);
    assert.equal(r.state.suspended, null);
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(ev(events, 'AttackResumed').stage, 'roll');
  });

  it('keeping the roll (DeclineReaction) judges the first die and spends nothing', () => {
    // GIVEN
    const r = table({ powers: [mba(7, '1d8+4'), elvenAccuracy()] });
    r.d20(5);
    const d = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] }), 'DecisionOpened').decision;
    // WHEN
    const events = r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    // THEN
    assert.equal(ev(events, 'DecisionResolved').choice, 'keep');
    const res = ev(events, 'AttackResolved');
    assert.equal(res.natural, 5);
    assert.equal(res.outcome, 'miss');
    assert.equal(res.rerolled, undefined);
    assert.equal(r.at('hero').powers[1].expended, false);
    assert.equal(r.state.suspended, null);
  });

  it('a roll that hits as it stands opens no window: the attack resolves in one command', () => {
    // GIVEN
    const r = table({ powers: [mba(7, '1d8+4'), elvenAccuracy()] });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] });
    // THEN
    noEv(events, 'DecisionOpened');
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(r.state.suspended, null);
  });

  it('a natural 1 can be rerolled too', () => {
    // GIVEN
    const r = table({ powers: [mba(7, '1d8+4'), elvenAccuracy()] });
    r.d20(1);
    const d = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] }), 'DecisionOpened').decision;
    // WHEN
    r.d20(12);
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'pw-elven-accuracy' });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
  });

  it('a "+2 to the roll after seeing it" trigger re-totals the same die', () => {
    // GIVEN — a free-action bonus on the owner's own roll
    const lucky: TriggerDef = { when: 'madeAttackRoll', who: 'self', actionCost: 'free', label: 'Lucky Strike', then: { effects: [{ kind: 'attackBonus', value: 2, duration: 'thisTurn', who: 'self' }] } };
    const r = table({ triggers: [lucky] });
    r.d20(9); // 9 + 7 = 16 vs AC 17 misses by one
    const d = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] }), 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackRoll');
    if (d.kind !== 'attackRoll') return;
    assert.equal(d.total, 16);
    // WHEN
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Lucky Strike' });
    // THEN — the same natural, two more on the total
    const res = ev(events, 'AttackResolved');
    assert.equal(res.natural, d.natural);
    assert.equal(res.total, d.total + 2);
    assert.equal(res.rerolled, undefined);
  });

  it('a brain attacker with an automatic reroll rerolls inline: two dice, no window', () => {
    // GIVEN — an orc whose reroll is automatic
    const auto: TriggerDef = { when: 'madeAttackRoll', who: 'self', actionCost: 'free', auto: true, label: 'Orcish Luck', then: { effects: [{ kind: 'rerollAttack' }] } };
    const r = table({}, { initiativeBonus: 20, passives: { triggers: [auto] } });
    // WHEN — the orc misses with 3, rerolls a 19
    r.d20(3, 19);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] });
    // THEN
    noEv(events, 'DecisionOpened');
    const rolls = evs(events, 'RollMade').filter(x => x.kind === 'd20');
    assert.equal(rolls.length, 2);
    const res = ev(events, 'AttackResolved');
    assert.equal(res.natural, 19);
    assert.equal(res.rerolled, true);
  });

  it('one reroll per roll: two free-action rerolls open two windows, the attack waits for both, and only one reroll happens', () => {
    // GIVEN — two rerolls on the same seat (free actions are not exclusive, so each keeps its own window)
    const twice: TriggerDef = { when: 'madeAttackRoll', who: 'self', actionCost: 'free', label: 'Second Wind of Luck', then: { effects: [{ kind: 'rerollAttack' }] } };
    const r = table({ powers: [mba(7, '1d8+4'), elvenAccuracy()], triggers: [twice] });
    r.d20(4);
    const opened = evs(r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] }), 'DecisionOpened');
    assert.equal(opened.length, 2);
    assert.ok(opened.every(o => o.decision.kind === 'attackRoll'));
    const [a, b] = opened.map(o => o.decision);
    // WHEN — the first is taken (the reroll still misses); the attack waits for the second
    r.d20(6);
    const mid = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: a.id, powerId: a.options[0].powerId });
    noEv(mid, 'AttackResolved');
    assert.equal(r.state.suspended?.kind, 'attack');
    const events = r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: b.id });
    // THEN — one reroll only; the second die stands
    const rolls = evs([...mid, ...events], 'RollMade').filter(x => x.kind === 'd20');
    assert.equal(rolls.length, 1);
    assert.equal(ev(events, 'AttackResolved').natural, 6);
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(r.state.suspended, null);
  });

  it('a standing rollTwice modifier rolls two dice and keeps the higher, marked rerolled', () => {
    // GIVEN
    const r = table({ modifiers: [{ source: 'Lucky Feat', applies: 'rollTwice', type: 'untyped', value: 1, predicate: { kind: 'always' } }] });
    // WHEN
    r.d20(4, 16);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] });
    // THEN
    noEv(events, 'DecisionOpened');
    const res = ev(events, 'AttackResolved');
    assert.equal(res.natural, 16);
    assert.equal(res.rerolled, true);
    assert.equal(res.outcome, 'hit');
  });
});

// ── Stage two: the defender's interrupts ──────────────────────────────────

describe('S1 stage two — the defender decides before the damage lands (attackHit, defender)', () => {
  /** The orc (initiative first) swings at a seated Shield-bearer with AC 18. */
  function shieldTable(extra: Parameters<typeof pc>[1] = {}): Runner {
    return table({ defenses: { ac: 18, fort: 16, ref: 13, will: 12 }, triggers: [SHIELD], ...extra }, { initiativeBonus: 20 });
  }

  it('a hit opens an attackHit window that carries the hit, the defense and the damage rolled; nothing is applied yet', () => {
    // GIVEN
    const r = shieldTable();
    // WHEN — 13 + 6 = 19 vs AC 18 hits
    r.d20(13);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] });
    // THEN
    const d = ev(events, 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackHit');
    if (d.kind !== 'attackHit') return;
    assert.equal(d.side, 'defender');
    assert.equal(d.forId, 'hero');
    assert.equal(d.attackerId, 'orc');
    assert.equal(d.targetId, 'hero');
    assert.equal(d.otherId, 'orc');
    assert.equal(d.natural, 13);
    assert.equal(d.total, 19);
    assert.equal(d.defense, 18);
    assert.equal(d.outcome, 'hit');
    const dmgRoll = evs(events, 'RollMade').find(x => x.kind === 'damage');
    assert.ok(dmgRoll, 'the damage is rolled before the window');
    assert.equal(d.damage, dmgRoll!.value);
    assert.deepEqual(d.options.map(o => o.powerId), ['Shield']);
    noEv(events, 'AttackResolved');
    noEv(events, 'DamageApplied');
    assert.equal(ev(events, 'AttackPaused').stage, 'hit');
    assert.equal(r.at('hero').hp, 31);
  });

  it('Shield turns the hit into a miss: no damage is ever applied, the immediate is spent', () => {
    // GIVEN
    const r = shieldTable();
    r.d20(13);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    // WHEN
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Shield' });
    // THEN
    assert.equal(evs(events, 'TriggerFired').length, 1);
    const res = ev(events, 'AttackResolved');
    assert.equal(res.outcome, 'miss');
    assert.equal(res.defenseValue, 22);
    noEv(events, 'DamageApplied');
    assert.equal(r.at('hero').hp, 31);
    assert.equal(r.at('hero').actions.immediateUsedRound, r.state.round);
    assert.equal(r.state.suspended, null);
  });

  it('taking the hit (DeclineReaction) applies exactly the damage the window showed', () => {
    // GIVEN
    const r = shieldTable();
    r.d20(13);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    // WHEN
    const events = r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(ev(events, 'DamageApplied').amount, d.kind === 'attackHit' ? d.damage : -1);
    assert.equal(r.at('hero').actions.immediateUsedRound, null);
  });

  it('a hit that Shield cannot turn (a 20 + bonus over the raised AC) still lands, on the shown damage', () => {
    // GIVEN
    const r = shieldTable();
    r.d20(19); // 19 + 6 = 25 vs 18, and 25 ≥ 22 after Shield
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    // WHEN
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Shield' });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(ev(events, 'DamageApplied').amount, d.kind === 'attackHit' ? d.damage : -1);
  });

  it('a damage-reducing interrupt takes its amount off the shown damage', () => {
    // GIVEN — "reduce the damage you take by 5"
    const stone: TriggerDef = { when: 'hit', who: 'enemy', actionCost: 'immediateInterrupt', label: "Stone's Endurance", then: { effects: [{ kind: 'reduceDamage', amount: 5 }] } };
    const r = table({ triggers: [stone] }, { initiativeBonus: 20 });
    r.d20(15);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    // WHEN
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: "Stone's Endurance" });
    // THEN
    const shown = d.kind === 'attackHit' ? d.damage : -1;
    assert.equal(ev(events, 'DamageApplied').amount, Math.max(0, shown - 5));
  });

  it('a half-damage interrupt halves the shown damage', () => {
    // GIVEN — "you take half damage from the triggering attack"
    const ward: TriggerDef = { when: 'hit', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Warding', then: { effects: [{ kind: 'reduceDamage', half: true }] } };
    const r = table({ triggers: [ward] }, { initiativeBonus: 20 });
    r.d20(15);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    // WHEN
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Warding' });
    // THEN
    const shown = d.kind === 'attackHit' ? d.damage : -1;
    assert.equal(ev(events, 'DamageApplied').amount, Math.floor(shown / 2));
  });

  it("the wizard's Staff of Defense, compiled from its card, decides after the damage total and re-judges the roll", () => {
    // GIVEN — the real card (no Trigger line); Con 16 → +3 to defense against one attack
    const compiled = compilePcPower({
      id: 'sod', name: 'Staff of Defense', actionType: 'Immediate Interrupt', usage: 'encounter', usageRaw: 'Encounter',
      keywords: ['implement'], rangeLine: 'Personal', className: 'Wizard', attackType: 'Personal', target: null, type: 'Utility', level: 1,
      attackLine: null, hitLine: null, missLine: null, specialLine: null, triggerLine: null,
      effectLine: 'You gain a bonus to defense equal to your Constitution modifier against one attack. You can declare the bonus after the Dungeon Master has already told you the damage total.',
      computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
    }, { level: 1, abilities: { str: 10, con: 16, dex: 12, int: 18, wis: 12, cha: 10 }, weaponDieExpr: '1d8' });
    assert.deepEqual(compiled.notAutomated, []);
    const r = table({ abilities: { str: 10, con: 16, dex: 12, int: 18, wis: 12, cha: 10 }, defenses: { ac: 15, fort: 13, ref: 14, will: 16 }, powers: [mba(7, '1d8+4'), compiled.def] }, { initiativeBonus: 20 });
    // WHEN — 10 + 6 = 16 vs AC 15 hits by one
    r.d20(10);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackHit');
    assert.ok(d.kind === 'attackHit' && d.damage > 0, 'the damage total is known when the window opens');
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'sod' });
    // THEN — AC 18 now; 16 misses
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    noEv(events, 'DamageApplied');
    assert.equal(r.at('hero').powers[1].expended, true);
  });

  it('Second Chance from the defender: the attacker rerolls at stage two and the second die is judged', () => {
    // GIVEN — a halfling seat
    const r = table({ triggers: [SECOND_CHANCE] }, { initiativeBonus: 20 });
    r.d20(18);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackHit');
    // WHEN — the reroll is a 2
    r.d20(2);
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Second Chance' });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.rerolled, true);
    assert.equal(res.natural, 2);
    assert.equal(res.outcome, 'miss');
    noEv(events, 'DamageApplied');
  });

  it('Second Chance that turns a critical into a plain hit rolls the damage again, unmaximized', () => {
    // GIVEN — a halfling seat; the orc rolls a natural 20 (1d8+3 maximized = 11)
    const r = table({ triggers: [SECOND_CHANCE] }, { initiativeBonus: 20 });
    r.d20(20);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    assert.equal(d.kind === 'attackHit' && d.outcome, 'crit');
    assert.equal(d.kind === 'attackHit' && d.damage, 11);
    // WHEN — the reroll is a 15 (a plain hit); the new damage die is a 2
    r.d20(15); r.die(8, 2);
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Second Chance' });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });

  it('Second Chance that turns a plain hit into a natural 20 rolls the damage again, maximized', () => {
    // GIVEN — the orc hits with a 15; the damage die is a 2 (5 damage)
    const r = table({ triggers: [SECOND_CHANCE] }, { initiativeBonus: 20 });
    r.d20(15); r.die(8, 2);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    assert.equal(d.kind === 'attackHit' && d.damage, 5);
    // WHEN — the reroll is a natural 20
    r.d20(20);
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Second Chance' });
    // THEN — maximized: 8 + 3
    assert.equal(ev(events, 'AttackResolved').outcome, 'crit');
    assert.equal(ev(events, 'DamageApplied').amount, 11);
  });

  it('a hit-to-miss interrupt cancels the secondary attack', () => {
    // GIVEN — an orc power with a secondary attack, a Shield seat
    const secondary = power({ id: 'pw-orc-second', name: 'Follow-up', attack: { vs: 'ac', bonus: 20, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 3, type: [] } }], action: 'none' });
    const primary = power({ id: 'pw-orc-double', name: 'Double Strike', attack: { vs: 'ac', bonus: 6, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }], secondary });
    const r = shieldTable();
    r.state.combatants.orc.powers.push({ def: primary, expended: false, usesLeft: null } as never);
    r.d20(13);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc-double', targetIds: ['hero'] }), 'DecisionOpened').decision;
    // WHEN
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Shield' });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(evs(events, 'PowerUsed').some(p => p.powerId === 'pw-orc-second'), false);
    noEv(events, 'DamageApplied');
  });

  it('an interrupt that turns the hit into a miss applies its "if the attack misses" riders', () => {
    // GIVEN — Shield with an onMiss rider (temp hp)
    const shieldPlus: TriggerDef = { ...SHIELD, label: 'Warded Shield', then: { ...SHIELD.then, onMiss: [{ kind: 'heal', tempHp: 5, who: 'self' }] } };
    const r = table({ defenses: { ac: 18, fort: 16, ref: 13, will: 12 }, triggers: [shieldPlus] }, { initiativeBonus: 20 });
    r.d20(13);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    // WHEN
    r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Warded Shield' });
    // THEN
    assert.equal(r.at('hero').tempHp, 5);
  });

  it('a hit turned into a miss on a half-on-miss power deals half of the damage already rolled', () => {
    // GIVEN
    const halfMiss = power({ id: 'pw-orc-half', name: 'Crushing Blow', attack: { vs: 'ac', bonus: 6, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '2d8+4', type: [], halfOnMiss: true } }] });
    const r = shieldTable();
    r.state.combatants.orc.powers.push({ def: halfMiss, expended: false, usesLeft: null } as never);
    r.d20(13);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc-half', targetIds: ['hero'] }), 'DecisionOpened').decision;
    const shown = d.kind === 'attackHit' ? d.damage : -1;
    // WHEN
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Shield' });
    // THEN — no second damage roll; half of the shown amount
    assert.equal(evs(events, 'RollMade').filter(x => x.kind === 'damage').length, 0);
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(ev(events, 'DamageApplied').amount, Math.floor(shown / 2));
  });

  it("a protecting ally's interrupt (allyHit) opens ITS window, naming the hit ally, and reduces the damage", () => {
    // GIVEN — a swordmage seat with Aegis of Shielding next to the hero
    const aegis: TriggerDef = { when: 'allyHit', who: 'ally', actionCost: 'immediateInterrupt', label: 'Aegis of Shielding', filter: { range: 10 }, then: { reduceDamage: 5 } };
    const r = runner(encounter({
      combatants: [
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 40 }),
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1' }),
        pc('mage', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 5, controller: 'player:u2', triggers: [aegis] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] });
    const d = ev(events, 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackHit');
    if (d.kind !== 'attackHit') return;
    assert.equal(d.forId, 'mage');
    assert.equal(d.triggeringAllyId, 'hero');
    assert.equal(d.otherId, 'orc');
    assert.equal(d.targetId, 'hero');
    // WHEN
    const after = r.do({ type: 'Interrupt', actorId: 'mage', decisionId: d.id, powerId: 'Aegis of Shielding' });
    // THEN
    assert.equal(ev(after, 'DamageApplied').amount, Math.max(0, d.damage - 5));
    assert.equal(r.at('mage').actions.immediateUsedRound, r.state.round);
  });

  it('the one-immediate-per-round rule: once Shield answers the first swing, the second swing of the same use opens no window', () => {
    // GIVEN — an orc that swings twice per use (Double Attack); Shield answers the first swing
    const double = power({ id: 'pw-orc-double-attack', name: 'Double Attack', targets: { count: 'one', filter: 'creature', attacksPerTarget: 2 }, attack: { vs: 'ac', bonus: 6, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }] });
    const r = shieldTable();
    r.state.combatants.orc.powers.push({ def: double, expended: false, usesLeft: null } as never);
    r.d20(13, 18); // first swing 19 vs 18 (Shield turns it, AC 22); second swing 24 vs 22 hits
    const d1 = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc-double-attack', targetIds: ['hero'] }), 'DecisionOpened').decision;
    // WHEN
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d1.id, powerId: 'Shield' });
    // THEN — the first swing became a miss; the second resolved without a window
    noEv(events, 'DecisionOpened');
    const resolved = evs(events, 'AttackResolved');
    assert.deepEqual(resolved.map(x => x.outcome), ['miss', 'hit']);
    assert.equal(evs(events, 'DamageApplied').length, 1);
    assert.equal(r.state.suspended, null);
  });

  it('the defender view carries the window; the attacker view does not', () => {
    // GIVEN
    const r = shieldTable();
    r.d20(13);
    r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] });
    // THEN
    assert.equal(view(r.state, 'u1').decisions.length, 1);
    assert.equal(view(r.state, 'enemy').decisions.length, 0);
  });
});

// ── Stage two: the attacker's on-hit free actions ─────────────────────────

describe('S1 stage two — the attacker adds its on-hit free actions inside the pause (attackHit, attacker)', () => {
  it('Power Strike is offered on a weapon hit with the damage shown, and adds once', () => {
    // GIVEN
    const r = table({ triggers: [POWER_STRIKE] });
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] });
    const d = ev(events, 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackHit');
    if (d.kind !== 'attackHit') return;
    assert.equal(d.side, 'attacker');
    assert.equal(d.forId, 'hero');
    assert.equal(d.targetId, 'orc');
    assert.ok(d.damage > 0);
    noEv(events, 'DamageApplied');
    // WHEN
    const after = r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: 'Power Strike' });
    // THEN — one extra [W] (1d8) on top of the shown damage
    const extra = evs(after, 'RollMade').find(x => x.label === 'Power Strike');
    assert.ok(extra, 'the extra dice are rolled');
    assert.equal(ev(after, 'DamageApplied').amount, d.damage + extra!.value);
    assert.equal(evs(after, 'TriggerFired').filter(t => t.label === 'Power Strike').length, 1);
  });

  it('declining the on-hit window applies the shown damage', () => {
    // GIVEN
    const r = table({ triggers: [POWER_STRIKE] });
    r.d20(15);
    const d = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] }), 'DecisionOpened').decision;
    // WHEN
    const after = r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    // THEN
    assert.equal(ev(after, 'DamageApplied').amount, d.kind === 'attackHit' ? d.damage : -1);
  });

  it('the defender decides first, then the attacker: two windows in one attack, in that order', () => {
    // GIVEN — a Power Strike seat attacks a Shield seat (a duel between two player seats)
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', powers: [mba(7, '1d8+4')], triggers: [POWER_STRIKE] }),
        pc('foe', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u2', side: 'enemy', defenses: { ac: 18, fort: 16, ref: 13, will: 12 }, triggers: [SHIELD] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.d20(13); // 13 + 7 = 20 vs 18 hits; 20 < 22 after Shield
    const first = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['foe'] }), 'DecisionOpened').decision;
    assert.equal(first.kind === 'attackHit' && first.side, 'defender');
    // WHEN — the defender takes it
    const second = ev(r.do({ type: 'DeclineReaction', actorId: 'foe', decisionId: first.id }), 'DecisionOpened').decision;
    // THEN — the attacker's turn to add
    assert.equal(second.kind === 'attackHit' && second.side, 'attacker');
    assert.equal(second.forId, 'hero');
    const after = r.do({ type: 'React', actorId: 'hero', decisionId: second.id, powerId: 'Power Strike' });
    assert.ok(ev(after, 'DamageApplied').amount > 0);
  });

  it('when Shield turns the hit into a miss, the attacker is never asked', () => {
    // GIVEN
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', powers: [mba(7, '1d8+4')], triggers: [POWER_STRIKE] }),
        pc('foe', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u2', side: 'enemy', defenses: { ac: 18, fort: 16, ref: 13, will: 12 }, triggers: [SHIELD] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.d20(13);
    const first = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['foe'] }), 'DecisionOpened').decision;
    // WHEN
    const events = r.do({ type: 'Interrupt', actorId: 'foe', decisionId: first.id, powerId: 'Shield' });
    // THEN
    noEv(events, 'DecisionOpened');
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(r.state.suspended, null);
  });
});

// ── Around the pause ──────────────────────────────────────────────────────

describe('S1 — around the pause', () => {
  it('nothing else is legal while the attack waits; a host default answers it', () => {
    // GIVEN
    const r = table({ powers: [mba(7, '1d8+4'), elvenAccuracy()] });
    r.d20(5);
    const d = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] }), 'DecisionOpened').decision;
    // WHEN
    const refused = r.tryDo({ type: 'EndTurn', actorId: 'hero' });
    // THEN
    assert.equal(refused.legality.legal, false);
    assert.match(refused.legality.reasons.join(' '), /decision is pending/);
    const events = r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    assert.equal(ev(events, 'DecisionResolved').byTimeout, true);
    assert.equal(ev(events, 'AttackResolved').natural, 5);
    assert.equal(r.state.suspended, null);
  });

  it('a stale reaction window elsewhere is not swept away by an answer to the paused attack', () => {
    // GIVEN — a Shield seat is hit; a second, unrelated pending window would be resolved by default on any other command
    const r = table({ defenses: { ac: 18, fort: 16, ref: 13, will: 12 }, triggers: [SHIELD] }, { initiativeBonus: 20 });
    r.d20(13);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    // WHEN
    r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    // THEN
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(r.state.suspended, null);
  });

  it('a nested secondary reroll pauses and resumes its paid primary exactly once', () => {
    // GIVEN — an elf whose power has a secondary attack
    const secondary = power({ id: 'pw-sec', name: 'Follow-through', attack: { vs: 'ac', bonus: 7, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }], action: 'none', keywords: ['weapon'] });
    const primary = power({ id: 'pw-two', name: 'Twin Cut', keywords: ['weapon'], attack: { vs: 'ac', bonus: 7, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1d8+4', type: [] } }], secondary });
    const r = table({ powers: [primary, elvenAccuracy()] });
    // WHEN — the primary hits, the secondary misses
    r.d20(15, 3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-two', targetIds: ['orc'] });
    // THEN — only the primary has resolved; the secondary's own reroll is offered.
    const d = ev(events, 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackRoll');
    assert.equal(evs(events, 'AttackResolved').length, 1);
    const hpAfterPrimary = r.at('orc').hp;
    assert.equal(r.tryDo({ type: 'Interrupt', actorId: 'orc', decisionId: d.id, powerId: 'pw-elven-accuracy' }).legality.legal, false);
    assert.equal(r.state.pendingDecisions.length, 1);
    r.state = JSON.parse(JSON.stringify(r.state));
    r.d20(18);
    const resumed = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'pw-elven-accuracy' });
    assert.equal(evs(resumed, 'AttackResolved').length, 1);
    assert.equal(ev(resumed, 'AttackResolved').natural, 18);
    assert.equal(ev(resumed, 'AttackResolved').rerolled, true);
    assert.equal(r.at('orc').hp, hpAfterPrimary - 2);
    assert.equal(r.at('hero').powers.find(p => p.def.id === 'pw-elven-accuracy')!.expended, true);
    assert.equal(r.log.filter(e => e.body.type === 'PowerUsed' && e.body.powerId === 'pw-two').length, 1);
    assert.equal(r.log.filter(e => e.body.type === 'ActionSpent' && e.body.combatantId === 'hero' && e.body.action === 'standard').length, 1);
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(r.state.suspended, null);
  });

  it("a seat's opportunity attack inside an enemy's move can reroll: the OA pauses, the move is its parent and completes after", () => {
    // GIVEN — an elf seat with Elven Accuracy; the orc (acting first) walks away from it
    const r = table({ powers: [mba(7, '1d8+4'), elvenAccuracy()] }, { initiativeBonus: 20 });
    const opened = ev(r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(6, 2)), mode: 'walk' }), 'DecisionOpened').decision;
    assert.equal(opened.kind, 'opportunityAttack');
    assert.equal(r.state.suspended?.kind, 'move');
    // WHEN — the seat takes the OA and misses
    r.d20(3);
    const events = r.do({ type: 'TakeOA', actorId: 'hero', decisionId: opened.id });
    const d = ev(events, 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackRoll');
    assert.equal(r.state.suspended?.kind, 'attack');
    assert.equal(r.state.suspended?.kind === 'attack' && r.state.suspended.parent?.kind, 'move');
    noEv(events, 'Moved');
    // and rerolls into a hit
    r.d20(18);
    const after = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'pw-elven-accuracy' });
    // THEN — the OA lands, then the orc's walk finishes
    assert.equal(ev(after, 'AttackResolved').outcome, 'hit');
    assert.equal(ev(after, 'AttackResolved').rerolled, true);
    const moved = ev(after, 'Moved');
    assert.deepEqual({ x: moved.to.x, y: moved.to.y }, { x: 6, y: 2 });
    assert.equal(r.state.suspended, null);
    assert.equal(r.at('orc').pos.x, 6);
  });

  it("a charge whose attack pauses finishes the charge's bookkeeping when it resumes", () => {
    // GIVEN — an elf charges from three squares away
    const r = table({ pos: { x: 2, y: 2, elev: 0 }, powers: [mba(7, '1d8+4'), elvenAccuracy()], speed: 6 }, { pos: { x: 6, y: 2, elev: 0 } });
    r.d20(4);
    const events = r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 2), cell(5, 2)) });
    const d = ev(events, 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackRoll');
    assert.equal(r.at('hero').actions.charged, false, 'the charge is not finished while its attack waits');
    // WHEN
    r.d20(17);
    const after = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'pw-elven-accuracy' });
    // THEN
    assert.equal(ev(after, 'AttackResolved').outcome, 'hit');
    assert.equal(r.at('hero').actions.charged, true);
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'charging'), false);
  });

  it('autoPlayerReactions resolves every seat window inline (no pause)', () => {
    // GIVEN
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', powers: [mba(7, '1d8+4'), elvenAccuracy()] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
      options: { autoPlayerReactions: true },
    }));
    r.start();
    // WHEN
    r.d20(5, 18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] });
    // THEN
    noEv(events, 'DecisionOpened');
    assert.equal(ev(events, 'AttackResolved').rerolled, true);
    assert.equal(ev(events, 'AttackResolved').natural, 18);
  });

  it('a brain-controlled hero with Shield interrupts inline, before the damage', () => {
    // GIVEN
    const r = runner(encounter({
      combatants: [
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20 }),
        pc('bot', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'brain', defenses: { ac: 18, fort: 16, ref: 13, will: 12 }, triggers: [SHIELD] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    // WHEN
    r.d20(13);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['bot'] });
    // THEN
    noEv(events, 'DecisionOpened');
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    noEv(events, 'DamageApplied');
  });

  it('a granted trigger (an elixir) offers its interrupt for the encounter and is spent once', () => {
    // GIVEN — "Once during this encounter, you can use an immediate interrupt action when you would be hit by an attack to gain a Fortitude defense of 25 against a single attack"
    const elixir = power({
      id: 'pw-elixir', name: 'Elixir of Fortitude', action: 'minor', usage: { kind: 'consumable' } as never, kind: 'utility', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'grantTrigger', duration: 'encounter', who: 'self', trigger: { when: 'hit', who: 'enemy', actionCost: 'immediateInterrupt', filter: { oncePerEncounter: true }, then: { effects: [{ kind: 'defenseFloor', which: 'fort', value: 25, duration: 'thisTurn', who: 'self' }] }, auto: false, label: 'Elixir of Fortitude', feature: 'elixirOfFortitude' } }],
    });
    const fortAttack = power({ id: 'pw-orc-fort', name: 'Gut Punch', attack: { vs: 'fort', bonus: 6, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }] });
    const r = table({ powers: [mba(7, '1d8+4'), elixir] }, { powers: [fortAttack] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-elixir', targetIds: ['hero'] });
    r.endTurn();
    // WHEN — 18 + 6 = 24 vs Fortitude 16 hits; the elixir raises it to 25
    r.d20(18);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc-fort', targetIds: ['hero'] }), 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackHit');
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'elixirOfFortitude' });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(ev(events, 'AttackResolved').defenseValue, 25);
    noEv(events, 'DamageApplied');
    // and once only this encounter
    r.do({ type: 'EndTurn', actorId: 'orc' });
    r.endTurn();
    r.d20(18);
    const again = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc-fort', targetIds: ['hero'] });
    noEv(again, 'DecisionOpened');
  });
});

// ── Replay parity over both stages ────────────────────────────────────────

describe('S1 — replay parity on a record with both stages', () => {
  function setupOf(): EncounterSetup {
    return {
      seed: 42,
      battlefield: arena(),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', powers: [mba(7, '1d8+4'), elvenAccuracy()], triggers: [POWER_STRIKE, SHIELD], defenses: { ac: 18, fort: 16, ref: 13, will: 12 } }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
      ],
      objects: [],
      options: {
        mode: 'delve', exploration: false,
        autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false },
        knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false,
      },
    };
  }
  function play(r: Runner): Command[] {
    const cmds: Command[] = [];
    const push = (c: Command): void => { cmds.push(c); r.do(c); };
    push({ type: 'StartEncounter', actorId: 'host' });
    // Stage one: a miss, rerolled into a hit; then the attacker's Power Strike window.
    r.d20(4);
    push({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    const d1 = r.state.pendingDecisions[0];
    r.d20(17);
    push({ type: 'Interrupt', actorId: 'hero', decisionId: d1.id, powerId: 'pw-elven-accuracy' });
    const d2 = r.state.pendingDecisions[0];
    push({ type: 'React', actorId: 'hero', decisionId: d2.id, powerId: 'Power Strike' });
    push({ type: 'EndTurn', actorId: 'hero' });
    // Stage two: the orc hits; Shield turns it.
    r.d20(13);
    push({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    const d3 = r.state.pendingDecisions[0];
    push({ type: 'Interrupt', actorId: 'hero', decisionId: d3.id, powerId: 'Shield' });
    push({ type: 'EndTurn', actorId: 'orc' });
    return cmds;
  }

  it('a replay of the command and die logs reproduces the state exactly', () => {
    // GIVEN
    const setup = setupOf();
    const r = runner(createEncounter(setup));
    // WHEN
    const commands = play(r);
    const replayed = replay(setup, commands, r.state.rngLog);
    // THEN
    assert.deepEqual(replayed.rejected, []);
    assert.deepStrictEqual(replayed.state, r.state);
    assert.equal(replayed.rolls.used, replayed.rolls.recorded);
    const kinds = evs(r.log, 'DecisionOpened').map(e => e.decision.kind);
    assert.deepEqual(kinds, ['attackRoll', 'attackHit', 'attackHit']);
  });
});
