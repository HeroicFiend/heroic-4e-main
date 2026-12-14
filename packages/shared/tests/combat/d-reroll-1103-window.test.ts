/**
 * 0.8.348 (lane D-REROLL) — the roll reveal's missing offers: an ALLY's answer to a missed attack roll, a reroll's own
 * bonus, the damage roll's reroll, and the replay of all three.
 *
 * The two-stage reveal (roll → stage-one window → judge → the defender's hit window) has existed since S1; these tests
 * pin what this lane added on top of it (`engine/rerollWindow.ts`):
 *   - `allyMisses` is fired at the roll's stage one beside the roller's own `madeAttackRoll` / `missed`, so an ally's
 *     "the ally rerolls the attack" is made BEFORE the roll is judged (it used to fire only after the attack resolved);
 *   - `Effect rerollAttack.bonus` rides the new roll only;
 *   - `Effect rerollDamage` is answered in the attacker's own hit window, before the damage lands.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-reroll-1103-window.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, encounter, ev, evs, mba, monster, noEv, pc, power, runner, type Runner,
} from './harness.js';
import { createEncounter, replay } from '../../src/combat/index.js';
import type { Command, EncounterSetup, PowerDef, TriggerDef } from '../../src/combat/types.js';
import { averageOfDice, brainTakesDamageReroll, rerollWindow, standingDamageRollTwice } from '../../src/combat/engine/rerollWindow.js';
import { combatLogFromEvents, holdOpenAttacks } from '../../src/combat/logEntries.js';
import type { EncounterEvent } from '../../src/combat/types.js';

// ── Fixtures ──────────────────────────────────────────────────────────────

/** Death for Death as the compiler shapes it now: the ally rerolls with +3 and loses a surge. */
function deathForDeath(): PowerDef {
  return power({
    id: 'pw-dfd', name: 'Death for Death', action: 'immediateInterrupt', usage: { kind: 'daily' }, kind: 'utility',
    area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'ally' },
    trigger: {
      when: 'allyMisses', who: 'ally', actionCost: 'immediateInterrupt', interruptEffect: 'rerollAttack', label: 'Death for Death',
      then: { effects: [{ kind: 'rerollAttack', bonus: 3 }, { kind: 'loseSurge', who: 'ally' }] },
    },
  });
}

/** Elven Accuracy with a reroll bonus (Fluttering Leaf Style's +2 written onto the card for the test). */
function elvenAccuracyPlus(bonus: number): PowerDef {
  return power({
    id: 'pw-ea', name: 'Elven Accuracy', action: 'free', usage: { kind: 'encounter' }, kind: 'utility',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    trigger: { when: 'madeAttackRoll', who: 'self', actionCost: 'free', interruptEffect: 'rerollAttack', then: { effects: [{ kind: 'rerollAttack', bonus }] }, label: 'Elven Accuracy' },
  });
}

/** Rageblood Armor's / Demonic Bargain's shape: "You make a damage roll and dislike the result. Effect: reroll the damage". */
function damageReroll(keep: 'second' | 'higher', label = keep === 'higher' ? 'Rageblood Armor' : 'Demonic Bargain'): TriggerDef {
  return { when: 'hit', who: 'self', actionCost: 'free', label, then: { effects: [{ kind: 'rerollDamage', keep }] } };
}

/** Two heroes beside an orc (AC 17): `hero` swings (+7 vs AC, 1d8+4), `cleric` watches. */
function table(opts: { cleric?: Parameters<typeof pc>[1]; hero?: Parameters<typeof pc>[1] } = {}): Runner {
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', powers: [mba(7, '1d8+4')], ...opts.hero }),
      pc('cleric', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10, controller: 'player:u2', powers: [mba(5, '1d8+2')], ...opts.cleric }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  return r;
}
const swing = (r: Runner, actorId = 'hero'): EncounterEventsOf => r.do({ type: 'Attack', actorId, powerId: r.at(actorId).powers[0].def.id, targetIds: ['orc'] });
type EncounterEventsOf = ReturnType<Runner['do']>;

// ── The ally's answer at stage one ────────────────────────────────────────

describe('D-REROLL — an ally answers the missed roll before it is judged (allyMisses at stage one)', () => {
  it('the window opens on the ALLY\'s seat with the roller\'s roll, and only when the roll would miss', () => {
    const r = table({ cleric: { powers: [mba(5, '1d8+2'), deathForDeath()] } });
    // A hit opens nothing.
    r.d20(15);
    const hit = swing(r);
    noEv(hit, 'DecisionOpened');
    assert.equal(ev(hit, 'AttackResolved').outcome, 'hit');
    r.endTurn(); r.untilTurn('hero');
    // 5 + 7 = 12 vs AC 17: a miss as it stands.
    r.d20(5);
    const events = swing(r);
    const d = ev(events, 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackRoll');
    if (d.kind !== 'attackRoll') return;
    assert.equal(d.forId, 'cleric');
    assert.equal(d.subjectId, 'hero', 'the roll is the hero\'s');
    assert.equal(d.natural, 5);
    assert.equal(d.total, 12);
    assert.deepEqual(d.options.map(o => o.powerId), ['pw-dfd']);
    assert.deepEqual(d.options[0].answer, { reroll: true, add: 3 }, 'the button says reroll +3');
    noEv(events, 'AttackResolved');
  });

  it('the reroll replaces the d20, adds its +3, re-judges; the ally pays the surge; the card is spent', () => {
    const r = table({ cleric: { powers: [mba(5, '1d8+2'), deathForDeath()] } });
    r.d20(5);
    const d = ev(swing(r), 'DecisionOpened').decision;
    const surges = r.at('hero').surges;
    r.d20(8); // 8 + 7 + 3 = 18 vs AC 17
    const events = r.do({ type: 'Interrupt', actorId: 'cleric', decisionId: d.id, powerId: 'pw-dfd' });
    const res = ev(events, 'AttackResolved');
    assert.equal(res.natural, 8);
    assert.equal(res.total, 18);
    assert.equal(res.outcome, 'hit');
    assert.equal(res.rerolled, true);
    const rerollRoll = evs(events, 'RollMade').find(m => /\(reroll\)/.test(m.label ?? ''));
    assert.ok(rerollRoll, 'the reroll is its own roll');
    assert.ok(rerollRoll!.breakdown.some(t => t.label === 'Death for Death' && t.value === 3), 'the +3 is named on it');
    assert.equal(r.at('hero').surges, surges - 1, 'the ally (the roller) loses the surge');
    assert.equal(r.at('cleric').powers[1].expended, true);
    assert.equal(evs(events, 'DamageApplied').length, 1);
  });

  it('keeping the roll judges the first die and spends nothing; the reaction pass after the miss does not offer it again', () => {
    const r = table({ cleric: { powers: [mba(5, '1d8+2'), deathForDeath()] } });
    r.d20(5);
    const d = ev(swing(r), 'DecisionOpened').decision;
    const events = r.do({ type: 'DeclineReaction', actorId: 'cleric', decisionId: d.id });
    const res = ev(events, 'AttackResolved');
    assert.equal(res.natural, 5);
    assert.equal(res.outcome, 'miss');
    noEv(events, 'DecisionOpened');
    assert.equal(r.at('cleric').powers[1].expended, false);
  });

  it('the brain\'s rule: a brain-run ally rerolls a miss inline, and never a hit', () => {
    const r = table({ cleric: { controller: 'brain', powers: [mba(5, '1d8+2'), deathForDeath()] } });
    r.d20(15);
    const hit = swing(r);
    assert.ok(!evs(hit, 'TriggerFired').some(t => t.label === 'Death for Death'));
    r.endTurn(); r.untilTurn('hero');
    r.d20(5, 9); // the miss, then the reroll: 9 + 7 + 3 = 19
    const events = swing(r);
    noEv(events, 'DecisionOpened');
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Death for Death' && t.when === 'allyMisses'));
    const res = ev(events, 'AttackResolved');
    assert.equal(res.natural, 9);
    assert.equal(res.total, 19);
    assert.equal(res.outcome, 'hit');
  });

  it('an immediate REACTION to the miss that rerolls it (Unintended Feint) is offered in the same window', () => {
    const uf = power({
      id: 'pw-uf', name: 'Unintended Feint', action: 'immediateReaction', usage: { kind: 'daily' }, kind: 'utility',
      area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'ally' },
      trigger: { when: 'allyMisses', who: 'ally', actionCost: 'immediateReaction', interruptEffect: 'rerollAttack', label: 'Unintended Feint', filter: { range: 5 }, then: { effects: [{ kind: 'rerollAttack' }] } },
    });
    const r = table({ cleric: { powers: [mba(5, '1d8+2'), uf] } });
    r.d20(5);
    const d = ev(swing(r), 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackRoll');
    assert.equal(d.forId, 'cleric');
    r.d20(14);
    const events = r.do({ type: 'Interrupt', actorId: 'cleric', decisionId: d.id, powerId: 'pw-uf' });
    assert.deepEqual([ev(events, 'AttackResolved').natural, ev(events, 'AttackResolved').outcome], [14, 'hit']);
  });

  it('an ally out of the card\'s range is not offered', () => {
    const far = { ...deathForDeath() };
    far.trigger = { ...far.trigger!, filter: { range: 5 } };
    const r = table({ cleric: { pos: { x: 10, y: 10, elev: 0 }, powers: [mba(5, '1d8+2'), far] } });
    r.d20(5);
    const events = swing(r);
    noEv(events, 'DecisionOpened');
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
  });
});

// ── A reroll's own bonus ──────────────────────────────────────────────────

describe('D-REROLL — a reroll\'s own bonus rides the new roll only', () => {
  it('Elven Accuracy +2: 3 misses, the reroll 9 + 7 + 2 = 18 hits; the bonus is kept for a later re-judge', () => {
    const r = table({ hero: { powers: [mba(7, '1d8+4'), elvenAccuracyPlus(2)] } });
    r.d20(3);
    const d = ev(swing(r), 'DecisionOpened').decision;
    if (d.kind !== 'attackRoll') throw new Error('expected attackRoll');
    assert.deepEqual(d.options[0].answer, { reroll: true, add: 2 });
    r.d20(9);
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'pw-ea' });
    const res = ev(events, 'AttackResolved');
    assert.equal(res.natural, 9);
    assert.equal(res.total, 18);
    assert.equal(res.outcome, 'hit');
    // One reroll line and no separate "+bonus" line for a reroll that carries its own bonus.
    assert.equal(evs(events, 'RollMade').filter(m => m.kind === 'd20').length, 1);
  });

  it('the bonus does not land on the first die: 9 + 7 + 0 = 16 would be the roll as made', () => {
    const r = table({ hero: { powers: [mba(7, '1d8+4'), elvenAccuracyPlus(2)] } });
    r.d20(9);
    const events = swing(r);
    const d = ev(events, 'DecisionOpened').decision;
    if (d.kind !== 'attackRoll') throw new Error('expected attackRoll');
    assert.equal(d.total, 16);
    r.d20(2);
    const after = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'pw-ea' });
    assert.equal(ev(after, 'AttackResolved').total, 11, '2 + 7 + 2, the second roll used even if lower');
    assert.equal(ev(after, 'AttackResolved').outcome, 'miss');
  });
});

// ── The damage roll's reveal ──────────────────────────────────────────────

describe('D-REROLL — the damage roll is rerolled in the attacker\'s own hit window', () => {
  it('a seat is offered the reroll with the damage shown; "second" uses the new roll', () => {
    const r = table({ hero: { triggers: [damageReroll('second')] } });
    r.d20(15).die(8, 1);
    const events = swing(r);
    const d = ev(events, 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackHit');
    if (d.kind !== 'attackHit') return;
    assert.equal(d.side, 'attacker');
    assert.equal(d.damage, 5, '1 + 4 as rolled');
    assert.deepEqual(d.options[0].answer, { rerollDamage: 'second' });
    noEv(events, 'DamageApplied');
    r.die(8, 7);
    const after = r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: 'Demonic Bargain' });
    const dmg = ev(after, 'DamageApplied');
    assert.equal(dmg.amount, 11, '7 + 4');
    assert.ok(evs(after, 'Note').some(n => /rerolled 5 → 11/.test(n.text)));
  });

  it('"second" keeps a lower reroll; "higher" keeps the better of the two', () => {
    const lower = table({ hero: { triggers: [damageReroll('second')] } });
    lower.d20(15).die(8, 6);
    const d1 = ev(swing(lower), 'DecisionOpened').decision;
    lower.die(8, 2);
    assert.equal(ev(lower.do({ type: 'React', actorId: 'hero', decisionId: d1.id, powerId: 'Demonic Bargain' }), 'DamageApplied').amount, 6, '2 + 4');

    const better = table({ hero: { triggers: [damageReroll('higher')] } });
    better.d20(15).die(8, 6);
    const d2 = ev(swing(better), 'DecisionOpened').decision;
    better.die(8, 2);
    assert.equal(ev(better.do({ type: 'React', actorId: 'hero', decisionId: d2.id, powerId: 'Rageblood Armor' }), 'DamageApplied').amount, 10, 'the first roll, 6 + 4, is kept');
  });

  it('declining lands the damage as rolled', () => {
    const r = table({ hero: { triggers: [damageReroll('second')] } });
    r.d20(15).die(8, 3);
    const d = ev(swing(r), 'DecisionOpened').decision;
    const after = r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    assert.equal(ev(after, 'DamageApplied').amount, 7);
  });

  it('not offered on a critical hit (the dice are at their maximum)', () => {
    const r = table({ hero: { triggers: [damageReroll('higher')] } });
    r.d20(20);
    const events = swing(r);
    noEv(events, 'DecisionOpened');
    assert.equal(ev(events, 'DamageApplied').amount, 12, '8 + 4, maximized');
  });

  it('the brain\'s rule: "higher" always; "second" only on dice under their average', () => {
    assert.equal(brainTakesDamageReroll('higher', 8, 4.5), true);
    assert.equal(brainTakesDamageReroll('second', 2, 4.5), true);
    assert.equal(brainTakesDamageReroll('second', 6, 4.5), false);
    assert.equal(averageOfDice('2d6+1d8+4'), 11.5);
    // A brain-run hero with "second": a 6 on the d8 stands, a 2 is rerolled.
    const keep = table({ hero: { controller: 'brain', triggers: [damageReroll('second')] } });
    keep.d20(15).die(8, 6);
    const kept = swing(keep);
    assert.ok(!evs(kept, 'TriggerFired').some(t => t.label === 'Demonic Bargain'));
    assert.equal(ev(kept, 'DamageApplied').amount, 10);
    const reroll = table({ hero: { controller: 'brain', triggers: [damageReroll('second')] } });
    reroll.d20(15).die(8, 2, 5);
    const rerolled = swing(reroll);
    assert.ok(evs(rerolled, 'TriggerFired').some(t => t.label === 'Demonic Bargain'));
    assert.equal(ev(rerolled, 'DamageApplied').amount, 9, '5 + 4');
  });

  it('the D-ITEMS hook: a standing "roll the damage twice and use either result" is made on every hit, unasked', () => {
    assert.deepEqual(rerollWindow('attack', { bonus: 2 }), { kind: 'rerollAttack', bonus: 2 });
    assert.deepEqual(rerollWindow('save'), { kind: 'rerollSave' });
    assert.deepEqual(rerollWindow('damage', { keep: 'higher' }), { kind: 'rerollDamage', keep: 'higher' });
    const r = table({ hero: { triggers: [standingDamageRollTwice('Ring of the Radiant Storm')] } });
    r.d20(15).die(8, 1, 6);
    const events = swing(r);
    noEv(events, 'DecisionOpened');
    assert.equal(ev(events, 'DamageApplied').amount, 10, 'the better roll, 6 + 4');
  });
});

// ── Replay ────────────────────────────────────────────────────────────────

describe('D-REROLL — replay: the rng stream is consumed in the same order', () => {
  function setupOf(): EncounterSetup {
    return {
      seed: 42,
      battlefield: arena(),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', powers: [mba(7, '1d8+4')], triggers: [damageReroll('higher')] }),
        pc('cleric', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10, controller: 'player:u2', powers: [mba(5, '1d8+2'), deathForDeath()] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      ],
      objects: [],
      options: {
        mode: 'delve', exploration: false,
        autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false },
        knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false,
      },
    };
  }
  it('a record with an ally\'s reroll and a damage reroll replays bit for bit', () => {
    const setup = setupOf();
    const r = runner(createEncounter(setup));
    const cmds: Command[] = [];
    const push = (c: Command): void => { cmds.push(c); r.do(c); };
    push({ type: 'StartEncounter', actorId: 'host' });
    r.d20(4);
    push({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    const d1 = r.state.pendingDecisions[0];
    assert.equal(d1.kind, 'attackRoll');
    r.d20(16).die(8, 2, 7);
    push({ type: 'Interrupt', actorId: 'cleric', decisionId: d1.id, powerId: 'pw-dfd' });
    const d2 = r.state.pendingDecisions[0];
    assert.equal(d2.kind, 'attackHit');
    push({ type: 'React', actorId: 'hero', decisionId: d2.id, powerId: 'Rageblood Armor' });
    push({ type: 'EndTurn', actorId: 'hero' });
    const replayed = replay(setup, cmds, r.state.rngLog);
    assert.deepEqual(replayed.rejected, []);
    assert.deepStrictEqual(replayed.state, r.state);
    assert.equal(replayed.rolls.used, replayed.rolls.recorded);
    // d20 4 (the miss) → d20 16 (the ally's reroll) → d8 2 (damage) → d8 7 (the damage reroll): one stream, in order.
    const dice = r.log.filter(e => e.body.type === 'RollMade').map(e => (e.body as { dice?: number[] }).dice ?? []);
    assert.deepEqual(dice.slice(0, 4).map(x => x[0]), [4, 16, 2, 7]);
  });
});

// ── The log: one row per swing, the reroll inside it ─────────────────────

describe('D-REROLL — the log shows one row for the swing with "rerolled 4 → 17" inside it', () => {
  it('an attack paused on the ally\'s reroll is held and written once, carrying the reroll', () => {
    const r = table({ cleric: { powers: [mba(5, '1d8+2'), deathForDeath()] } });
    const held: EncounterEvent[] = [];
    const rows: ReturnType<typeof combatLogFromEvents> = [];
    const project = (events: EncounterEvent[]): void => { rows.push(...combatLogFromEvents(r.state, holdOpenAttacks(r.state, events, held), { side: 'party' })); };
    r.d20(4);
    project(swing(r));
    assert.equal(rows.filter(d => d.entry.kind === 'power').length, 0, 'nothing written while the window is open');
    const d = r.state.pendingDecisions[0];
    r.d20(17);
    project(r.do({ type: 'Interrupt', actorId: 'cleric', decisionId: d.id, powerId: 'pw-dfd' }));
    const attacks = rows.filter(x => x.entry.kind === 'power' && x.entry.power?.name === 'Melee Basic Attack');
    assert.equal(attacks.length, 1, JSON.stringify(rows.map(x => x.entry.power?.name ?? x.entry.note)));
    const t = attacks[0].entry.targets?.[0];
    assert.equal(t?.outcome, 'hit');
    assert.equal(t?.reroll, 'rerolled 4 → 17');
  });
});
