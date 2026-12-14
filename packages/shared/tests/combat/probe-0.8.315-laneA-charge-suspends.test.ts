/**
 * Lane A adversarial probes, 0.8.315 item 2 — a charge that suspends with its move (`chargePending`,
 * `finishCharge`). Extends fix-0.8.315-charge-suspends.test.ts, which already covers: the parked charge while
 * a seat's OA window is open, the OA missing (charge completes), the OA being declined (charge completes),
 * Combat Superiority stopping it outright, and an uninterrupted charge. This file probes what that file does
 * not: the charge's TARGET going out of reach mid-window (not the charger being stopped), the charger being
 * dazed mid-window, and an illegal charge never parking anything for a later ordinary move to trip over.
 *
 * Run: npx tsx --test packages/shared/tests/combat/probe-0.8.315-laneA-charge-suspends.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, ev, evs, monster, pathTo, pc, runner, type Runner } from './harness.js';
import { addCondition } from '../../src/combat/engine/effects.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import type { Command } from '../../src/combat/types.js';

function table(features: string[] = []): Runner {
  const r = runner(encounter({
    combatants: [
      monster('bruiser', { name: 'Blackscale Bruiser', pos: cell(3, 2), initiativeBonus: 10, speed: 6, maxHp: 90 }),
      pc('glint', { name: 'Glint', pos: cell(2, 2), initiativeBonus: 0, controller: 'player:u1', features }),
      pc('draemond', { name: 'Draemond', pos: cell(8, 2), initiativeBonus: 0, controller: 'player:u2', features: [] }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  return r;
}

function at(r: Runner, id: string): { x: number; y: number } {
  const p = r.at(id).pos;
  return { x: p.x, y: p.y };
}

const charge: Command = { type: 'Charge', actorId: 'bruiser', targetId: 'draemond', path: pathTo(cell(3, 2), cell(7, 2)) };

describe('0.8.315 probe — the TARGET (not the charger) is put out of reach mid-window', () => {
  it('the charge still arrives and announces Charged, but the attack is withheld (and now explains why)', () => {
    const r = table();
    const opened = ev(r.do(charge), 'DecisionOpened');
    assert.equal(r.state.suspended?.kind, 'move', 'the charge is parked on the OA window');
    // Craft: something moves Draemond out of the charge's reach WHILE the seat is still being asked — direct
    // state mutation stands in for whatever interrupt or forced move would do this at the table (the harness
    // has no ready-made "push the charge's target" card; `r.state` is the same plain mutable object every
    // other probe in this suite pokes directly, e.g. the lane file's `barulg.reach = 2`).
    r.state.combatants['draemond'].pos = { x: 12, y: 2, elev: 0 };
    r.d20(18); // the opportunity attack misses; the charger completes its move
    const events = r.do({ type: 'DeclineOA', actorId: 'glint', decisionId: opened.decision.id } as Command);
    assert.deepEqual(at(r, 'bruiser'), { x: 7, y: 2 }, 'the charger still walked the whole planned path');
    const charged = evs(events, 'Charged');
    assert.equal(charged.length, 1, 'Charged is announced unconditionally, before the reach check');
    assert.ok(!evs(events, 'AttackDeclared').some(x => x.attackerId === 'bruiser'), 'no swing was made — the target is out of reach from the arrival square');
    assert.equal(r.at('bruiser').actions.charged, true, 'the charge still closes out (the standard is spent either way)');
    assert.equal(r.at('bruiser').actions.chargePending ?? null, null, 'nothing is left parked');
    // FINDING, then a fix landed under this probe: at the start of this session `finishCharge`'s only explicit
    // `ctx.note(...)` was gated on `pending.stopped` (Combat Superiority) — a charge landing short of its
    // target for any OTHER reason (out of reach, no chargeable power, the charger unable to act) fell through
    // the same `else if` with no `else`, silently. Partway through this probe session `movement.ts` picked up
    // a "review round" patch (uncommitted in this worktree while this lane ran) that adds exactly the missing
    // `else` branches, including one for this case: "`${c.name}'s charge ends with no attack — ${target.name}
    // is out of reach from the square the charge ended in`". Asserting the fix holds, not the old silence.
    const notes = evs(events, 'Note').map(n => n.text);
    assert.ok(notes.some(t => /charge ends with no attack.*out of reach/i.test(t)),
      `expected the now-present explanatory note (notes seen: ${JSON.stringify(notes)})`);
  });
});

describe('0.8.315 probe — the charger is DAZED by an interrupt during the suspended window', () => {
  it('dazed does not block canAct, so the charge attack still lands once the move resumes', () => {
    const r = table();
    const opened = ev(r.do(charge), 'DecisionOpened');
    assert.equal(r.state.suspended?.kind, 'move');
    // Craft: an interrupt somewhere in the chain (Dazing Strike-style) lands the dazed condition on the
    // charger while its move is parked. Same direct-state approach the delay-split lane file uses for
    // `Ctx`/`addCondition` outside a compiled power.
    const ctx = new Ctx(r.state, () => 1, () => {});
    addCondition(ctx, ctx.c('bruiser'), 'dazed', 'sont', { sourceId: 'glint', sourceLabel: 'Dazing Strike' });
    assert.ok(r.at('bruiser').conditions.some(c => c.kind === 'dazed'), 'the charger is now dazed');
    r.d20(18); // declining the OA costs no roll; this is consumed by the charge attack itself
    const events = r.do({ type: 'DeclineOA', actorId: 'glint', decisionId: opened.decision.id } as Command);
    assert.deepEqual(at(r, 'bruiser'), { x: 7, y: 2 }, 'the move still finished');
    assert.equal(evs(events, 'Charged').length, 1);
    // RC: dazed limits a creature to ONE action a turn and denies opportunity actions and immediates — it does
    // NOT stop the creature from acting at all (`canAct` in conditions.ts checks stunned/unconscious/etc, not
    // dazed). The charge is already the one action this turn is spending, so the attack should still land.
    const swing = evs(events, 'AttackDeclared').find(x => x.attackerId === 'bruiser');
    assert.ok(swing, `expected the charge attack to still be made despite dazed: ${JSON.stringify(evs(events, 'AttackDeclared'))}`);
    assert.ok(r.at('draemond').hp < r.at('draemond').maxHp, 'and it can still hit');
  });
});

describe('0.8.315 probe — a charge refused at LEGALITY never parks anything', () => {
  it('an illegal charge (does not close the distance) sets no chargePending, and an ordinary Move right after is clean', () => {
    const r = table();
    // A "charge" that does not bring the charger closer with every square is refused by `chargeLegality`
    // before `executeCharge` (which is the only place `chargePending` is ever set) is even reached.
    const sidewaysPath = [cell(3, 3), cell(3, 4), cell(3, 5)]; // perpendicular to draemond at (8,2) — never closes the distance
    const illegal: Command = { type: 'Charge', actorId: 'bruiser', targetId: 'draemond', path: sidewaysPath };
    const res = r.tryDo(illegal);
    assert.equal(res.legality.legal, false, `expected the charge to be refused: ${JSON.stringify(res.legality)}`);
    assert.equal(r.at('bruiser').actions.chargePending ?? null, null, 'a refused charge never parks anything');
    assert.deepEqual(at(r, 'bruiser'), { x: 3, y: 2 }, 'and the bruiser never moved');
    // An ordinary Move right after should be entirely unaffected — no stale chargePending, no phantom Charged.
    // (It still provokes glint's own OA same as any move leaving a threatened square — nothing to do with the
    // aborted charge — so the window is answered here too, same as every other probe in this suite.)
    r.d20(2);
    const moveOpen = r.do({ type: 'Move', actorId: 'bruiser', path: [cell(4, 2), cell(5, 2)], mode: 'walk' } as Command);
    const dOpened = evs(moveOpen, 'DecisionOpened').map(x => x.decision)[0];
    const events = dOpened ? r.do({ type: 'DeclineOA', actorId: 'glint', decisionId: dOpened.id } as Command) : moveOpen;
    assert.equal(evs([...moveOpen, ...events], 'Charged').length, 0, 'no phantom Charged from the illegal attempt');
    assert.equal(r.at('bruiser').actions.chargePending ?? null, null);
    assert.equal(r.at('bruiser').actions.charged ?? false, false, 'an ordinary move never sets the charge-closed flag');
    assert.deepEqual(at(r, 'bruiser'), { x: 5, y: 2 });
  });
});
