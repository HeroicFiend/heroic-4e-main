/**
 * 0.8.315 lane A, item 3 — Delay's printed end-of-turn split (RC p.241).
 *
 * "Effects that Last Until the End of Your Turn": an effect that is BENEFICIAL to the delaying creature and
 * would end at the end of its turn ends the moment it delays; one that is HARMFUL to it lasts until after it
 * takes its delayed turn. 0.8.314 left this "still not modelled" — `endTurnQuiet` skipped the end-of-turn
 * pipeline wholesale, so delaying kept every self-buff running through the rest of the round for free while
 * the enemy's penalty ran out on the delayed turn anyway. The player got both halves.
 *
 * Beneficial/harmful is read from the effect's source SIDE (see `expireBeneficialOnDelay` in turns.ts).
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.315-delay-split.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner, type Runner } from './harness.js';
import { addCondition } from '../../src/combat/engine/effects.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import type { Command, Duration } from '../../src/combat/types.js';

function table(): Runner {
  return runner(encounter({ combatants: [
    pc('hero', { initiativeBonus: 10 }),
    pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 8 }),
    monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
  ] }));
}

/** Hang an attack modifier on the hero from `sourceId`, on whatever turn it currently is. */
function hang(r: Runner, sourceId: string, value: number, label: string, duration: Duration): void {
  const ctx = new Ctx(r.state, () => 1, () => {});
  addCondition(ctx, ctx.c('hero'), 'modifier', duration, {
    sourceId, sourceLabel: label,
    data: { modifiers: [{ applies: 'attack', value, source: label, predicate: { kind: 'always' } }], value },
  });
}

const thisTurn: Duration = { kind: 'untilEndOfThisTurn' };
/** "…until the end of your next turn", laid on the hero by someone else's turn, so it is already armed. */
const heroNextTurn: Duration = { kind: 'untilEndOfOwnerNextTurn', ownerId: 'hero' };

function mods(r: Runner): string[] {
  return r.at('hero').conditions.map(c => c.sourceLabel ?? c.kind);
}

describe("0.8.315 — Delay ends the delayer's own beneficial end-of-turn effects and keeps the harmful ones", () => {
  it('a self buff clocked to the end of the hero\'s turn ends the moment it delays', () => {
    const r = table();
    r.start();
    hang(r, 'hero', 2, 'Lucky Start (+2)', thisTurn);
    assert.deepEqual(mods(r), ['Lucky Start (+2)']);
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(mods(r), [], "the delayer's own buff went with the delay");
  });

  it("an ALLY's buff on the hero ends too — the side the effect came from is the heuristic", () => {
    const r = table();
    r.start();
    hang(r, 'ally', 2, "Ally's Blessing (+2)", thisTurn);
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(mods(r), []);
  });

  it("an enemy's -2 persists through the delay and ends after the delayed turn", () => {
    const r = table();
    r.start();
    // The orc lays it on in round 1, on its own turn, so the clock is armed against the hero's next turn.
    r.untilTurn('orc');
    hang(r, 'orc', -2, "Orc's Jeer (-2)", heroNextTurn);
    r.endTurn();                                   // round 2, the hero is up
    assert.equal(r.turn(), 'hero');
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(mods(r), ["Orc's Jeer (-2)"], 'the harmful clock keeps running while the hero waits');
    r.endTurn();                                   // the ally's turn goes by
    assert.deepEqual(mods(r), ["Orc's Jeer (-2)"]);
    r.do({ type: 'ResumeDelayed', actorId: 'hero' } as Command);
    assert.equal(r.turn(), 'hero');
    assert.deepEqual(mods(r), ["Orc's Jeer (-2)"], 'still there during the delayed turn');
    r.endTurn();
    assert.deepEqual(mods(r), [], 'and gone at the end of it');
  });

  it('both at once: the delay takes the buff and leaves the penalty', () => {
    const r = table();
    r.start();
    r.untilTurn('orc');
    hang(r, 'orc', -2, 'Enemy (-2)', heroNextTurn);
    r.endTurn();
    hang(r, 'hero', 2, 'Self (+2)', thisTurn);
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(mods(r), ['Enemy (-2)']);
  });

  it("a clock that does NOT end at the end of the hero's turn is untouched by the delay", () => {
    const r = table();
    r.start();
    hang(r, 'hero', 1, 'Encounter buff', { kind: 'untilEndOfEncounter' });
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(mods(r), ['Encounter buff'], 'an encounter-long buff is not an end-of-turn effect');
  });

  it('an unattributed clock is kept — keeping it one turn too long is the smaller lie', () => {
    const r = table();
    r.start();
    const ctx = new Ctx(r.state, () => 1, () => {});
    addCondition(ctx, ctx.c('hero'), 'modifier', thisTurn, {
      sourceLabel: 'Shifting ground (-1)',
      data: { modifiers: [{ applies: 'attack', value: -1, source: 'Shifting ground', predicate: { kind: 'always' } }], value: -1 },
    });
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(mods(r), ['Shifting ground (-1)']);
  });

  it('the rest of the end-of-turn pipeline still waits for the delayed turn (no saves, no ongoing damage)', () => {
    const r = table();
    r.start();
    const ctx = new Ctx(r.state, () => 1, () => {});
    addCondition(ctx, ctx.c('hero'), 'ongoing', { kind: 'saveEnds' }, { sourceId: 'orc', sourceLabel: 'Ongoing 5 fire', data: { amount: 5, damageType: 'fire' } });
    const hp = r.at('hero').hp;
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.equal(r.at('hero').hp, hp, 'no ongoing damage was taken on the delay');
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'ongoing'), 'and no save was rolled against it');
  });
});

// ── review round (0.8.315): a harmful effect is harmful whoever laid it on ────────────────────────────────

describe('0.8.315 review round — a self-inflicted HARMFUL effect survives the delay', () => {
  it('"you are dazed until the end of your next turn" from your own stance is not a buff to be cashed in', () => {
    const r = table();
    r.start();
    r.untilTurn('orc');                              // so the clock arms against the hero's next turn
    const ctx = new Ctx(r.state, () => 1, () => {});
    addCondition(ctx, ctx.c('hero'), 'dazed', heroNextTurn, { sourceId: 'hero', sourceLabel: 'Blade Cascade (dazed)' });
    r.endTurn();
    assert.equal(r.turn(), 'hero');
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(mods(r), ['Blade Cascade (dazed)'], 'the price of your own card is still owed');
    r.do({ type: 'ResumeDelayed', actorId: 'hero' } as Command);
    r.endTurn();
    assert.deepEqual(mods(r), [], 'and it runs out at the end of the delayed turn, as printed');
  });

  it('a PENALTY the delayer hung on itself is kept too (negative modifier, own source)', () => {
    const r = table();
    r.start();
    hang(r, 'hero', -2, 'Reckless Stance (-2 AC)', thisTurn);
    hang(r, 'hero', 2, 'Reckless Stance (+2 damage)', thisTurn);
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(mods(r), ['Reckless Stance (-2 AC)'], 'the bonus goes, the penalty stays');
  });

  it("an ally's ongoing damage on the delayer is harmful too, and waits", () => {
    const r = table();
    r.start();
    const ctx = new Ctx(r.state, () => 1, () => {});
    addCondition(ctx, ctx.c('hero'), 'ongoing', thisTurn, { sourceId: 'ally', sourceLabel: 'Friendly fire (ongoing 5)', data: { amount: 5, damageType: 'fire' } });
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(mods(r), ['Friendly fire (ongoing 5)']);
  });
});

// ── review round (0.8.315): a delayed turn ARMS its clocks whichever way it comes back ────────────────────

describe('0.8.315 review round — the two routes back from a delay arm the same clocks', () => {
  /** A hero who lays an "until the end of your next turn" clock on itself and then delays. */
  function delayedWithClock(extra: string[] = []) {
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 8 }),
      ...extra.map((id, i) => monster(id, { pos: { x: 6 + i, y: 2, elev: 0 }, initiativeBonus: 5 - i })),
    ] }));
    r.start();
    hang(r, 'hero', 2, 'Own clock (+2)', heroNextTurn);   // laid on its own turn, so it starts UNARMED
    assert.equal(r.at('hero').conditions[0].armed ?? false, false);
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(mods(r), ['Own clock (+2)'], 'an unarmed clock is not due this turn, so the delay leaves it');
    return r;
  }

  it('the LAPSE route: the clock arms when the delayed turn starts and ends with it', () => {
    const r = delayedWithClock(['orc']);
    r.endTurn(); // ally
    r.endTurn(); // orc -> hero's slot comes round, the delay lapses into it
    assert.equal(r.turn(), 'hero');
    assert.equal(r.at('hero').conditions[0]?.armed, true, 'armed at the start of the lapsed turn');
    r.endTurn();
    assert.deepEqual(mods(r), [], 'and gone at the end of it');
  });

  it('the EXPLICIT ResumeDelayed route, in the SAME round, arms it too', () => {
    // Two monsters, so hero's own slot does not come straight back round: there is room to resume by hand,
    // in the round hero delayed in. That is the case `startTurn`'s same-round guard used to skip entirely.
    const r = delayedWithClock(['orc1', 'orc2']);
    r.endTurn(); // ally -> orc1
    r.endTurn(); // orc1 -> orc2
    assert.equal(r.turn(), 'orc2', 'hero has not been folded back in on its own');
    r.do({ type: 'ResumeDelayed', actorId: 'hero' } as Command);
    assert.equal(r.turn(), 'hero');
    assert.equal(r.at('hero').conditions[0]?.armed, true, 'armed on the resumed turn, exactly as on the lapsed one');
    r.endTurn();
    assert.deepEqual(mods(r), [], 'and it ends with the turn hero actually took');
  });

  it('the resumed turn does NOT get a second action budget out of the arming sweep', () => {
    const r = delayedWithClock(['orc1', 'orc2']);
    r.endTurn(); r.endTurn();
    r.do({ type: 'ResumeDelayed', actorId: 'hero' } as Command);
    const hero = r.at('hero');
    assert.equal(hero.actions.standard, 1, 'one standard — the delayed turn is a whole turn, not two');
    assert.equal(hero.actions.move, 1);
    assert.equal(hero.actions.minor, 1);
  });
});
