/**
 * 0.8.317 — the owed half of Delay's end-of-turn split (RC p.241, "Effects that Last Until the End of Your Turn").
 *
 * 0.8.315 ended the BENEFICIAL end-of-turn effects on the delaying creature itself and kept the harmful ones. What
 * the delayer had placed on OTHERS and clocked to the end of its own turn was left running: "allies gain +2 to
 * defenses until the end of your next turn" survived the delay and lasted through the delayed turn, a free
 * extension. Beneficial to its carrier now ends at the delay. 0.8.365: so does the delayer's daze or mark on an enemy
 * (RC p.241's own example); a harm on the delayer's own side still lasts until after the delayed turn.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-delay-others.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner, type Runner } from './harness.js';
import { addCondition } from '../../src/combat/engine/effects.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import type { Command, ConditionKind, Duration } from '../../src/combat/types.js';

function table(): Runner {
  return runner(encounter({ combatants: [
    pc('hero', { initiativeBonus: 10 }),
    pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 8 }),
    monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
  ] }));
}

const heroNextTurn: Duration = { kind: 'untilEndOfOwnerNextTurn', ownerId: 'hero' };

/** Lay a condition on `onId` from `sourceId`, on whatever turn it currently is. */
function lay(r: Runner, onId: string, sourceId: string, kind: ConditionKind, label: string, duration: Duration, value?: number): void {
  const ctx = new Ctx(r.state, () => 1, () => {});
  addCondition(ctx, ctx.c(onId), kind, duration, {
    sourceId, sourceLabel: label,
    ...(value != null ? { data: { modifiers: [{ applies: 'defense', value, source: label, predicate: { kind: 'always' } }], value } } : {}),
  });
}

const labels = (r: Runner, id: string): string[] => r.at(id).conditions.map(c => c.sourceLabel ?? c.kind);

/** Round 1 on the hero's own turn, lay the effects; then run round 1 out and stop at the hero in round 2. */
function toHeroRoundTwo(r: Runner, layOn: () => void): void {
  r.start();
  assert.equal(r.turn(), 'hero');
  layOn();
  r.endTurn();
  r.untilTurn('hero');
  assert.equal(r.turn(), 'hero');
}

describe("0.8.317 — Delay ends the delayer's beneficial end-of-turn effects on OTHERS too", () => {
  it("the hero's +2 on an ally \"until the end of your next turn\" ends the moment the hero delays", () => {
    const r = table();
    toHeroRoundTwo(r, () => lay(r, 'ally', 'hero', 'modifier', 'Shielding Word (+2)', heroNextTurn, 2));
    assert.deepEqual(labels(r, 'ally'), ['Shielding Word (+2)'], 'still running at the start of the hero\'s next turn');
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(labels(r, 'ally'), [], 'a beneficial effect keyed to the delayer\'s turn end is not extended by delaying');
  });

  // 0.8.365 (lane TA): RC p.241 — "effects that last until the end of the creature's turn now end if they are beneficial
  // to it and its allies … if the creature stunned an enemy until the end of its next turn, the stunned condition ends as
  // soon as the creature delays". Read from the DELAYER's side: its daze on the orc ends at the delay (0.8.317 kept it).
  it("the hero's daze on the orc ends the moment the hero delays (the book's own example)", () => {
    const r = table();
    toHeroRoundTwo(r, () => lay(r, 'orc', 'hero', 'dazed', 'Staggering Note (dazed)', heroNextTurn));
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(labels(r, 'orc'), [], 'harmful to the enemy, a help to the delayer: it ends now');
  });

  it("the hero's -2 on the orc (a penalty, not a harmful kind) ends the same way", () => {
    const r = table();
    toHeroRoundTwo(r, () => lay(r, 'orc', 'hero', 'modifier', 'Misdirected Mark (-2)', heroNextTurn, -2));
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(labels(r, 'orc'), []);
  });

  it("a penalty the hero's own card lays on an ally is harmful to it and waits", () => {
    const r = table();
    toHeroRoundTwo(r, () => lay(r, 'ally', 'hero', 'grantingAdvantage', 'Reckless Pact (grants CA)', heroNextTurn));
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(labels(r, 'ally'), ['Reckless Pact (grants CA)']);
  });

  it("the orc's -2 on the ally keyed to the hero's turn is the other side's and is left alone", () => {
    const r = table();
    toHeroRoundTwo(r, () => lay(r, 'ally', 'orc', 'modifier', 'Orc Curse (-2)', heroNextTurn, -2));
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(labels(r, 'ally'), ['Orc Curse (-2)']);
  });

  it("a buff clocked to the ALLY's own turn is not the hero's turn and is untouched", () => {
    const r = table();
    toHeroRoundTwo(r, () => lay(r, 'ally', 'hero', 'modifier', 'Ally clock (+1)', { kind: 'untilEndOfOwnerNextTurn', ownerId: 'ally' }, 1));
    const before = labels(r, 'ally');
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(labels(r, 'ally'), before);
  });

  it("the orc's buff on another orc is never swept by the hero's delay", () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orc2', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 4 }),
    ] }));
    toHeroRoundTwo(r, () => lay(r, 'orc2', 'orc', 'modifier', 'War Cry (+2)', heroNextTurn, 2));
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(labels(r, 'orc2'), ['War Cry (+2)']);
  });

  it("a turn-sharing companion's buff on an ally, clocked to the companion's turn, ends with the owner's delay", () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 8 }),
      monster('beast', { side: 'party', controller: 'host', ownerId: 'hero', companion: { kind: 'beast', acts: 'ownersTurn' } as never, pos: { x: 2, y: 3, elev: 0 } }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
    ] }));
    r.start();
    r.untilTurn('orc');                               // laid off the beast's turn, so the clock is armed
    lay(r, 'ally', 'beast', 'modifier', 'Guardian Howl (+1)', { kind: 'untilEndOfOwnerNextTurn', ownerId: 'beast' }, 1);
    r.untilTurn('hero');
    assert.deepEqual(labels(r, 'ally'), ['Guardian Howl (+1)']);
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(labels(r, 'ally'), [], "the companion's turn is the owner's turn");
  });

  it('a condition on an ally with no source at all is kept', () => {
    const r = table();
    toHeroRoundTwo(r, () => {
      const ctx = new Ctx(r.state, () => 1, () => {});
      addCondition(ctx, ctx.c('ally'), 'modifier', heroNextTurn, {
        sourceLabel: 'Blessed ground (+1)',
        data: { modifiers: [{ applies: 'defense', value: 1, source: 'Blessed ground', predicate: { kind: 'always' } }], value: 1 },
      });
    });
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(labels(r, 'ally'), ['Blessed ground (+1)'], 'unattributable: kept, as on the delayer');
  });

  it('a capped clock ("until you move, or the end of this turn") on an ally is read by its cap and ends', () => {
    const r = table();
    r.start();
    lay(r, 'ally', 'hero', 'modifier', 'Brace (+2)', { kind: 'untilEvent', event: 'moves', who: 'owner', ownerId: 'hero', subjectId: 'ally', also: { kind: 'untilEndOfThisTurn' } } as never, 2);
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(labels(r, 'ally'), []);
  });
});

describe('0.8.365 — "At the moment the creature delays, any effect that it has been sustaining ends" (RC p.241)', () => {
  it("the hero's sustained effect on the orc ends at the delay, not at the end of the delayed turn", () => {
    const r = table();
    const sustained: Duration = { kind: 'sustain', action: 'minor', ownerId: 'hero', lastSustainedRound: 1 };
    toHeroRoundTwo(r, () => lay(r, 'orc', 'hero', 'immobilized', 'Held Fast (sustain minor)', sustained));
    assert.deepEqual(labels(r, 'orc'), ['Held Fast (sustain minor)'], 'still running as round 2 reaches the hero');
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(labels(r, 'orc'), [], 'it cannot be sustained while the hero delays');
  });
});
