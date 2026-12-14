/**
 * pass69 gap hunt — PART A.2: the defender's mark and its punishment.
 *
 * Printed rules:
 *  - Marked (RC p.216): "A creature marked by you takes a -2 penalty to attack
 *    rolls for any attack that doesn't include you as a target. ... A creature
 *    can be subject to only one mark at a time. A new mark supersedes the old."
 *  - Combat Challenge (PHB p.75, and the retained row this fixture compiled):
 *    "Whenever you attack an enemy, you can choose to mark that enemy ... the
 *    mark lasts until the end of your next turn." and "Whenever an enemy
 *    marked by you is adjacent to you and shifts or makes an attack that does
 *    not include you, you can make a melee basic attack against that enemy"
 *    (an immediate interrupt).
 *
 * The Fighter seat here is the compiled dwarf-fighter-1: `features:
 * ['combatSuperiority']`, three compiled Combat Challenge triggers
 * (`afterAttack` -> mark, `markedEnemyAttacksOther` -> $mba,
 * `markedEnemyShifts` -> $mba).
 *
 * Run: npx tsx --test packages/shared/tests/combat/gap-team-mark.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, arena, runner, evs, ev, type Runner } from './harness.js';
import { hero, pid, foeMelee } from './gap-team-party.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';

/** Fighter west of the foe, Rogue east of it — the classic "the monster turns
 *  on the squishy one" shape. */
function board(over: { fighterAt?: { x: number; y: number }; second?: boolean } = {}) {
  const combatants = [
    hero('fighter', { pos: { ...(over.fighterAt ?? { x: 7, y: 6 }), elev: 0 }, initiativeBonus: 30 }),
    hero('rogue', { pos: { x: 9, y: 6, elev: 0 }, initiativeBonus: 25 }),
    foeMelee('foe', { pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 10, maxHp: 200, hp: 200 }),
  ];
  if (over.second) combatants.splice(1, 0, hero('fighter', { id: 'fighter2', name: 'Fighter B', pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 28 }));
  return encounter({ battlefield: arena(16, 12), combatants });
}

/** Fighter marks the foe by hitting it with Cleave (the compiled
 *  `afterAttack` / `primaryTargetOnly` trigger). */
function markWithCleave(r: Runner, actor = 'fighter'): void {
  r.d20(19);           // the attack roll — a hit
  r.die(8, 4);         // 1[W]
  r.do({ type: 'Attack', actorId: actor, powerId: pid('fighter', 'Cleave'), targetIds: ['foe'] });
}

describe('gap-team A.2 — defender mark and punishment', () => {
  it('the Fighter marks with Cleave: MarkApplied names the Fighter and the combatChallenge feature', () => {
    const r = runner(board()); r.start();
    const events = (markWithCleave(r), r.log);
    const applied = ev(events, 'MarkApplied');
    assert.equal(applied.byId, 'fighter');
    assert.equal(applied.targetId, 'foe');
    assert.equal(applied.feature, 'combatChallenge');
    assert.equal(r.at('foe').marks.markedBy, 'fighter');
  });

  it('the mark costs the monster -2 on an attack that does not include the Fighter (RC p.216)', () => {
    const r = runner(board()); r.start();
    markWithCleave(r);
    r.endTurn(); r.untilTurn('foe');
    const p = r.check({ type: 'Attack', actorId: 'foe', powerId: r.at('foe').powers[0].def.id, targetIds: ['rogue'] });
    const t = p.preview?.perTarget?.[0];
    assert.ok(t, 'no preview');
    const penalty = t.terms.find(x => /marked by/i.test(x.label));
    assert.ok(penalty, `expected a "marked by" term, got ${JSON.stringify(t.terms)}`);
    assert.equal(penalty.value, -2);
  });

  it('NEGATIVE CONTROL: the same attack INCLUDING the Fighter carries no mark penalty', () => {
    const r = runner(board()); r.start();
    markWithCleave(r);
    r.endTurn(); r.untilTurn('foe');
    const p = r.check({ type: 'Attack', actorId: 'foe', powerId: r.at('foe').powers[0].def.id, targetIds: ['fighter'] });
    const t = p.preview?.perTarget?.[0];
    assert.ok(t);
    assert.equal(t.terms.some(x => /marked by/i.test(x.label)), false, `no penalty when the marker is the target: ${JSON.stringify(t.terms)}`);
  });

  it('the marked monster attacking the Rogue offers the Fighter the immediate interrupt basic attack', () => {
    const r = runner(board()); r.start();
    markWithCleave(r);
    r.endTurn(); r.untilTurn('foe');
    r.d20(2);            // the monster's attack: a miss, so the probe is only about the punishment
    r.die(8, 1);
    const events = r.do({ type: 'Attack', actorId: 'foe', powerId: r.at('foe').powers[0].def.id, targetIds: ['rogue'] });
    const punished = evs(events, 'MarkPunished');
    const windows = evs(events, 'ReactionWindow');
    const fighterAttacks = evs(events, 'AttackDeclared').filter(a => a.attackerId === 'fighter');
    assert.ok(punished.length > 0 || windows.length > 0 || fighterAttacks.length > 0,
      `expected Combat Challenge to fire; saw ${[...new Set(events.map(e => e.body.type))].join(', ')}`);
    assert.equal(fighterAttacks.length, 1, `exactly one interrupt basic attack; saw ${fighterAttacks.length}`);
  });

  it('the interrupt fires BEFORE the monster\'s attack resolves (it is an immediate interrupt)', () => {
    const r = runner(board()); r.start();
    markWithCleave(r);
    r.endTurn(); r.untilTurn('foe');
    r.d20(2); r.die(8, 1);
    const events = r.do({ type: 'Attack', actorId: 'foe', powerId: r.at('foe').powers[0].def.id, targetIds: ['rogue'] });
    const order = events.map(e => e.body);
    const fighterSwing = order.findIndex(b => b.type === 'AttackDeclared' && b.attackerId === 'fighter');
    const foeResolve = order.findIndex(b => b.type === 'AttackResolved' && b.attackerId === 'foe');
    assert.ok(fighterSwing >= 0, 'the Fighter swung');
    assert.ok(foeResolve >= 0, 'the monster resolved');
    assert.ok(fighterSwing < foeResolve, `interrupt (#${fighterSwing}) must precede the trigger's resolution (#${foeResolve})`);
  });

  it('NEGATIVE CONTROL: the Fighter three squares away is not adjacent — no punishment', () => {
    const r = runner(board({ fighterAt: { x: 5, y: 6 } })); r.start();
    // Reach the foe by moving in, marking, then stepping back out is an OA;
    // instead mark from range by moving adjacent, attacking, and moving away
    // is not possible in one turn without provoking, so mark via ApplyEffect
    // of the same mark the compiled trigger applies.
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'foe', effect: { kind: 'mark', duration: 'eont', feature: 'combatChallenge' } as never, sourceId: 'fighter' });
    assert.equal(r.at('foe').marks.markedBy, 'fighter', 'the mark is on');
    r.untilTurn('foe');
    r.d20(2); r.die(8, 1);
    const events = r.do({ type: 'Attack', actorId: 'foe', powerId: r.at('foe').powers[0].def.id, targetIds: ['rogue'] });
    const fighterAttacks = evs(events, 'AttackDeclared').filter(a => a.attackerId === 'fighter');
    assert.equal(fighterAttacks.length, 0, 'Combat Challenge needs the marked enemy adjacent');
  });

  it('the punishment is an immediate action: a second marked attack in the same round does not fire it again', () => {
    const r = runner(board()); r.start();
    markWithCleave(r);
    r.endTurn(); r.untilTurn('foe');
    r.d20(2); r.die(8, 1);
    const first = r.do({ type: 'Attack', actorId: 'foe', powerId: r.at('foe').powers[0].def.id, targetIds: ['rogue'] });
    assert.equal(evs(first, 'AttackDeclared').filter(a => a.attackerId === 'fighter').length, 1);
    // Hand the monster another standard action and let it swing again in the
    // SAME round: the Fighter's immediate action is spent.
    const s = r.state.combatants['foe']; s.actions.standard = 1; s.actions.charged = false;
    r.d20(2); r.die(8, 1);
    const second = r.do({ type: 'Attack', actorId: 'foe', powerId: r.at('foe').powers[0].def.id, targetIds: ['rogue'] });
    assert.equal(evs(second, 'AttackDeclared').filter(a => a.attackerId === 'fighter').length, 0,
      'one immediate action per round (RC p.194)');
  });

  it('a second marker supersedes the first — "a creature can be subject to only one mark at a time" (RC p.216)', () => {
    const r = runner(board({ second: true })); r.start();
    markWithCleave(r);
    assert.equal(r.at('foe').marks.markedBy, 'fighter');
    r.endTurn();
    assert.equal(r.turn(), 'fighter2', 'Fighter B is next');
    r.d20(19); r.die(8, 4);
    const events = r.do({ type: 'Attack', actorId: 'fighter2', powerId: pid('fighter', 'Cleave'), targetIds: ['foe'] });
    const applied = evs(events, 'MarkApplied').at(-1);
    assert.ok(applied, 'the second marker marked');
    assert.equal(applied.byId, 'fighter2');
    assert.equal(applied.superseded, 'fighter', 'the event names whose mark it displaced');
    assert.equal(r.at('foe').marks.markedBy, 'fighter2', 'only one mark stands');
  });

  it('after superseding, the FIRST fighter no longer punishes — only the standing marker does', () => {
    const r = runner(board({ second: true })); r.start();
    markWithCleave(r);
    r.endTurn();
    r.d20(19); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'fighter2', powerId: pid('fighter', 'Cleave'), targetIds: ['foe'] });
    r.untilTurn('foe');
    r.d20(2); r.die(8, 1);
    const events = r.do({ type: 'Attack', actorId: 'foe', powerId: r.at('foe').powers[0].def.id, targetIds: ['rogue'] });
    const swings = evs(events, 'AttackDeclared').filter(a => a.attackerId === 'fighter' || a.attackerId === 'fighter2');
    assert.deepEqual(swings.map(s => s.attackerId), ['fighter2'], 'only the standing mark punishes');
  });

  // GAP-1: the granted Combat Challenge POWER carries a trigger with an empty payload
  // (`when: 'enemyShiftsFrom'`, `filter: { adjacent: true }`, `then: { effects: [] }`,
  // `actionCost: 'immediateInterrupt'`). It fires first, spends the Fighter's immediate
  // action, does nothing, and so shadows the `markedEnemyShifts` feature trigger whose
  // `then` is `usePower: '$mba'`.
  it('the mark also punishes a SHIFT away from the Fighter (the compiled markedEnemyShifts trigger)', () => {
    const r = runner(board()); r.start();
    markWithCleave(r);
    r.endTurn(); r.untilTurn('foe');
    r.d20(19); r.die(8, 4);
    const events = r.do({ type: 'Move', actorId: 'foe', path: [{ x: 8, y: 7 }], mode: 'shift' });
    const fighterAttacks = evs(events, 'AttackDeclared').filter(a => a.attackerId === 'fighter');
    // observed: 0 attacks; events were CommandExecuted, ActionSpent(foe/move),
    // ActionSpent(fighter/immediate), TriggerFired(label 'Combat Challenge',
    // when 'enemyShiftsFrom'), MoveStep, Shifted, Moved.
    assert.equal(fighterAttacks.length, 1, `a marked enemy that shifts is punished; saw ${[...new Set(events.map(e => e.body.type))].join(', ')}`);
  });

  // GAP-1 (the wider half): the same empty trigger has no mark condition in its filter,
  // so an UNMARKED adjacent enemy shifting also burns the Fighter's one immediate action
  // for the round. Printed trigger: "An enemy MARKED BY YOU is adjacent to you and shifts".
  it('an UNMARKED adjacent enemy that shifts must not spend the Fighter\'s immediate action', () => {
    const r = runner(board()); r.start();
    r.endTurn(); r.untilTurn('foe');
    assert.equal(r.at('foe').marks.markedBy, null, 'nobody marked it');
    r.do({ type: 'Move', actorId: 'foe', path: [{ x: 8, y: 7 }], mode: 'shift' });
    // observed: immediateUsedRound === 1 (the round), i.e. the Fighter's immediate
    // action is gone with no attack made and no mark in play.
    assert.equal(r.at('fighter').actions.immediateUsedRound, null,
      'an unmarked shift must leave the immediate action unspent');
  });

  // GAP-1 (the seat-facing half): with `autoPlayerReactions: false` — the VTT
  // table shape — the empty trigger is not merely silent, it is OFFERED. The
  // Fighter's seat gets a window labelled "Combat Challenge" whose only option
  // costs its immediate action and produces nothing.
  it('a reaction window offered to the seat must do something when accepted', () => {
    const r = runner(encounter({
      options: { mode: 'table', autoPlayerReactions: false },
      battlefield: arena(16, 12),
      combatants: [
        hero('fighter', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 30, controller: 'player:alice' }),
        foeMelee('foe', { pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 10, maxHp: 200, hp: 200 }),
      ],
    }));
    r.start();
    markWithCleave(r);
    r.endTurn(); r.untilTurn('foe');
    const events = r.do({ type: 'Move', actorId: 'foe', path: [{ x: 8, y: 7 }], mode: 'shift' });
    // pass69 fix lane (expectation corrected, with the fix): the empty trigger that opened this window is gone,
    // so nothing is offered for nothing. What answers the shift is the class feature's own trigger, which the
    // override marks `auto` — the delve and the table both play it — and what it produces is the printed melee
    // basic attack, not an ActionSpent with no attack behind it.
    const emptyWindow = evs(events, 'ReactionWindow').find(w => /Combat Challenge/.test(String(w.label ?? '')));
    assert.equal(emptyWindow, undefined, 'no window is offered for a trigger that would do nothing');
    assert.ok(evs(events, 'AttackDeclared').some(a => a.attackerId === 'fighter'),
      `the punishment makes the printed melee basic attack; saw ${[...new Set(events.map(e => e.body.type))].join(', ')}`);
    // RESIDUAL, stated plainly: whether an OPTIONAL immediate interrupt ("you CAN make a melee basic attack")
    // should be offered to a seat rather than auto-played in table mode is a seat-policy question the override
    // answers with `auto: true`; this lane did not change that policy, only the empty trigger that shadowed it.
  });

  // The diagnostic this test recorded was the GAP's root, and it was written so a fix would break it on
  // purpose. It does: the granted card no longer carries a rival trigger at all, so the feature's own two
  // triggers — the only ones with the mark filter and the melee basic attack — are what answers the events.
  it('DIAGNOSTIC (GAP-1 root, fixed): the granted Combat Challenge power carries no rival trigger, and the feature\'s do the work', () => {
    const r = runner(board()); r.start();
    const cc = r.at('fighter').powers.find(p => p.def.name === 'Combat Challenge');
    assert.ok(cc, 'the seat carries the granted Combat Challenge power');
    assert.equal(cc.def.trigger, undefined,
      `the card's own trigger is not seated beside the feature's; observed ${JSON.stringify(cc.def.trigger)}`);
    const featureTriggers = (r.at('fighter').passives.triggers ?? []).filter(x => x.feature === 'combatChallenge');
    const shift = featureTriggers.find(x => x.when === 'markedEnemyShifts');
    assert.ok(shift, 'the feature trigger for a shift is there');
    assert.deepEqual(shift.then, { usePower: '$mba' }, 'and its response is the printed melee basic attack');
    assert.equal(shift.filter?.onlyIfMarkedByMe, true, 'scoped to an enemy THIS fighter marked');
    assert.equal(shift.filter?.adjacent, true, 'and adjacent, as the card prints');
    assert.ok(featureTriggers.some(x => x.when === 'markedEnemyAttacksOther'),
      'the "or makes an attack that does not include you" half is the sibling trigger');
  });

  // pass69 fix lane: the SENTENCE-level half of the same finding. The power card's own trigger line is read
  // correctly now even though the seat no longer needs it — a defender's mark punishment printed on any card
  // keeps its mark condition instead of answering every adjacent shift.
  it('the trigger grammar keeps "marked by you" on a shift, and leaves an unmarked shift alone', () => {
    // 0.8.354: the sentence is TWO events of the marked enemy — the attack that leaves the owner out, and the shift, which
    // rides `also` with the mark and the adjacency it always kept (it had read as the shift alone).
    assert.deepEqual(
      parseTriggerText('An enemy marked by you is adjacent to you and shifts or makes an attack that does not include you as a target.', 'you'),
      { when: 'enemyAttacksOther', who: 'enemy', filter: { adjacent: true, onlyIfMarkedByMe: true, onlyIfNotIncludingMe: true },
        also: [{ when: 'markedEnemyShifts', who: 'enemy', filter: { adjacent: true, onlyIfMarkedByMe: true } }] });
    assert.deepEqual(
      parseTriggerText('An adjacent enemy shifts', 'you'),
      { when: 'enemyShiftsFrom', who: 'enemy', filter: { adjacent: true } });
  });
});
