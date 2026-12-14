/**
 * Lane A adversarial probes, 0.8.315 item 3 — Delay's printed end-of-turn split (RC p.241),
 * `expireBeneficialOnDelay`. Extends fix-0.8.315-delay-split.test.ts, which already covers: a self buff ending
 * on delay, an ally's buff ending too, an enemy's harmful clock surviving through the delay, both at once, a
 * non-end-of-turn clock being untouched, an unattributed clock being kept, and the ongoing-damage/save half of
 * the pipeline still waiting. This file probes the two items that file does not: an "until the end of your
 * NEXT turn" effect the delayer lays on itself THIS turn (armed=false — must not be touched), and a mark the
 * delayer places on an ENEMY with the same duration (lives on a different creature's conditions entirely).
 *
 * Run: npx tsx --test packages/shared/tests/combat/probe-0.8.315-laneA-delay-split.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner, type Runner } from './harness.js';
import { addCondition, applyMark } from '../../src/combat/engine/effects.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import type { Command, Duration } from '../../src/combat/types.js';

function table(): Runner {
  return runner(encounter({ combatants: [
    pc('hero', { initiativeBonus: 10 }),
    pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 8 }),
    monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
  ] }));
}

function hang(r: Runner, sourceId: string, value: number, label: string, duration: Duration): void {
  const ctx = new Ctx(r.state, () => 1, () => {});
  addCondition(ctx, ctx.c('hero'), 'modifier', duration, {
    sourceId, sourceLabel: label,
    data: { modifiers: [{ applies: 'attack', value, source: label, predicate: { kind: 'always' } }], value },
  });
}

const heroNextTurn: Duration = { kind: 'untilEndOfOwnerNextTurn', ownerId: 'hero' };

function mods(r: Runner): string[] {
  return r.at('hero').conditions.map(c => c.sourceLabel ?? c.kind);
}

describe('0.8.315 probe — an "until end of your NEXT turn" self-buff laid THIS turn is unarmed, and delay must not touch it', () => {
  it('the buff survives the delay — it is not an end-of-THIS-turn effect at all yet', () => {
    const r = table();
    r.start();
    assert.equal(r.turn(), 'hero');
    // Laid on hero's OWN current turn: `startsArmed` returns false for `untilEndOfOwnerNextTurn` when
    // `currentTurnId === ownerId`, so this starts UNARMED — it will not end until the end of hero's turn
    // AFTER this one, exactly like the lane file's harmful enemy example, just on the delayer's own side.
    hang(r, 'hero', 2, 'Fresh Resolve (+2)', heroNextTurn);
    const inst = r.at('hero').conditions.find(c => c.sourceLabel === 'Fresh Resolve (+2)');
    assert.ok(inst, 'the condition landed');
    assert.equal(inst!.armed, false, 'and it is unarmed — laid on the owner\'s own turn');
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(mods(r), ['Fresh Resolve (+2)'],
      'a beneficial clock that has not even armed yet must survive the delay — it is not due to end this turn');
  });
});

describe('0.8.315 probe — a MARK the delayer placed on an ENEMY, same duration shape', () => {
  function marked(r: Runner): boolean {
    return r.at('orc').conditions.some(c => c.kind === 'marked');
  }
  function armed(r: Runner): boolean | undefined {
    return r.at('orc').conditions.find(c => c.kind === 'marked')?.armed;
  }

  it('the mark is untouched by the delay itself — expireBeneficialOnDelay only reads the DELAYER\'s own conditions', () => {
    const r = table();
    r.start();
    assert.equal(r.turn(), 'hero');
    const ctx = new Ctx(r.state, () => 1, () => {});
    applyMark(ctx, ctx.c('orc'), ctx.c('hero'), heroNextTurn, 'Combat Challenge');
    assert.ok(marked(r), 'the mark landed on the orc');
    assert.equal(armed(r), false, 'unarmed — laid on the marker\'s own current turn, same as the self-buff case');
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    // `expireBeneficialOnDelay(ctx, c)` iterates `c.conditions` — the DELAYER's own list. A mark the delayer
    // placed on someone else lives on THAT creature's conditions array and is never visited at all, whatever
    // its armed/beneficial status. The delay leaves it exactly alone.
    assert.ok(marked(r), 'CONFIRMED: the mark on the orc is untouched by the delay (it is not on hero\'s own list)');
  });

  it('report: does the mark still end at the RIGHT time once the delayed turn actually happens?', () => {
    const r = table();
    r.start();
    const ctx = new Ctx(r.state, () => 1, () => {});
    applyMark(ctx, ctx.c('orc'), ctx.c('hero'), heroNextTurn, 'Combat Challenge');
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    r.endTurn(); // ally's turn goes by
    assert.equal(r.turn(), 'orc');
    // The mark has still not armed (arming is keyed to HERO's turn starting, not the orc's own turn, per
    // `armsAtStartOfTurn`'s `d.ownerId === id` check) — so it should still be sitting there, unarmed, through
    // the orc's own turn.
    assert.ok(marked(r), 'still marked going into the orc\'s turn');
    assert.equal(armed(r), false, 'still unarmed — arming is keyed to HERO\'s turn starting, not the orc\'s');
    // Only 3 combatants are in this table (hero, ally, orc), so hero's own initiative slot comes back around
    // the moment orc's turn ends — the delay LAPSES here automatically (`endDelay(ctx, c, 'lapsed')`) rather
    // than needing an explicit `ResumeDelayed`; a table with a 4th combatant between orc and hero's slot would
    // need that command instead. Calling `ResumeDelayed` here is refused ("hero is not delaying") because the
    // lapse already put hero's turn live.
    r.endTurn(); // orc's turn ends; hero's slot comes back around and the delay lapses into it
    assert.equal(r.turn(), 'hero', 'hero\'s delayed turn is now live (lapsed, not resumed — only 3 combatants here)');
    // This is the moment hero's turn STARTS for the first time since the mark was laid — `armsAtStartOfTurn`
    // should now flip it on, the same as it would have on an un-delayed table one round earlier.
    assert.ok(marked(r), 'the mark is still there at the start of the resumed turn');
    assert.equal(armed(r), true, 'the mark arms the moment hero\'s (lapsed) turn starts');
    r.endTurn(); // hero's resumed (delayed) turn ends
    // RESULT (not the gap the lane's commentary flagged, on THIS shape at least): via the auto-LAPSE path
    // the mark ends exactly where RC p.241 puts it — at the end of the turn hero actually takes. `endDelay`'s
    // 'lapsed' route folds hero's turn back into the normal TurnStarted/TurnEnded pipeline, which is what
    // arms and later ends an `untilEndOfOwnerNextTurn` condition, so nothing here is left mistimed.
    assert.ok(!marked(r), 'the mark correctly ends with hero\'s own resumed turn — no leftover mark on the orc');
  });

  it('the same shape through an EXPLICIT ResumeDelayed (a bigger table, so the delay does not just lapse straight back)', () => {
    // Four combatants this time, so hero's own initiative slot does NOT come back around on the very next
    // endTurn after the ally — there is a real gap for `ResumeDelayed` to fill, rather than the engine just
    // lapsing hero's turn into place automatically (the previous test's shape).
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 8 }),
      monster('orc1', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orc2', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 3 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'hero');
    const ctx = new Ctx(r.state, () => 1, () => {});
    applyMark(ctx, ctx.c('orc1'), ctx.c('hero'), heroNextTurn, 'Combat Challenge');
    r.do({ type: 'Delay', actorId: 'hero' } as Command); // advances to ally
    r.endTurn(); // ally -> orc1
    r.endTurn(); // orc1 -> orc2
    assert.equal(r.turn(), 'orc2', 'hero has NOT been folded back in yet — there is room for an explicit resume');
    assert.ok(r.at('orc1').conditions.some(c => c.kind === 'marked'), 'the mark is still sitting there, unarmed, well past its casting turn');
    r.do({ type: 'ResumeDelayed', actorId: 'hero' } as Command);
    assert.equal(r.turn(), 'hero', 'the explicit resume works (unlike calling it after an auto-lapse already happened)');
    const inst = r.at('orc1').conditions.find(c => c.kind === 'marked');
    assert.ok(inst, 'still marked at the start of the explicitly-resumed turn');
    // INVERTED — FIXED in the 0.8.315 review round. This probe originally pinned the bug it had traced:
    // `startTurn`'s guard `if (c.history.turnStartedRound === ctx.s.round) { ...; return; }` — "a turn
    // displaced by a delayer/readier stepping in resumes without re-running the start-of-turn pipeline",
    // there to stop the action BUDGET being reset twice — also skipped the ARMING SWEEP, and hero's first
    // TurnStarted this round (before it delayed) had already stamped `turnStartedRound = round`. An explicit
    // resume in that same round tripped the guard, so the mark never armed and outlived the very turn that
    // was supposed to free it; the LAPSE path above was fine only because a lapse crosses a round boundary.
    // The sweep is now its own function (`armTurnRelativeEffects`) and runs on BOTH routes, while everything
    // else the guard protects still runs once per turn rather than once per re-entry.
    assert.equal(inst!.armed, true,
      'the mark arms on an explicitly-resumed turn too, exactly as it does on the lapse path');
    r.endTurn(); // hero's resumed turn ends
    // And having armed, `endsAtEndOfTurn` now returns true: the mark ends with the turn hero actually took,
    // which is where RC p.241 puts it — the same answer both routes to a delayed turn give.
    assert.ok(!r.at('orc1').conditions.some(c => c.kind === 'marked'),
      'the mark ends with hero\'s explicitly-resumed turn — the two resume routes agree now');
  });
});
