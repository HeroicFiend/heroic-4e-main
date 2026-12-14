/**
 * Phase 3 correctness pass — saving throws and ongoing damage (PLAYABLE-NOTES-PLAN)
 *
 * Adversarial checks of the saving-throw clock every fight touches — when a creature saves, who saves, what the roll
 * counts — looking for automation that fires WIDER or EARLIER than its printed rule, or silently not at all (wrong
 * automation is worse than none). Each case asserts the rule as printed; one the engine still gets wrong stays a
 * `todo` naming the defect. What earlier suites already pin is cited, not re-tested:
 *   - 10 or higher saves, 9 fails; elite +2, solo +5; a flat bonus adds; one save per effect; none at the end of
 *     somebody else's turn: durations-saves.test.ts
 *   - ongoing damage ticks at the start of the victim's turn, only the highest of a type, each type separately, until
 *     a save ends it; an aftereffect lands on the success, never on the failure: damage.test.ts,
 *     gap-conditions-durations.test.ts (which also pins it ticking on an unconscious victim)
 *   - "(save ends both/all)" is one save for the group, separate effects are separate saves, the lower ongoing of a
 *     type comes back when the higher is saved: shared-saves.test.ts
 *   - First/Second Failed Saving Throw stages, advanced by the end-of-turn save only: failed-save-stages.test.ts,
 *     granted-save-choice.test.ts; Each Failed Saving Throw: fix-0.8.318-engine-tickets.test.ts
 *   - death saves (1–9 a strike, 10–19 nothing, a natural 20 a surge or nothing without one, three strikes, stable,
 *     a hero that drops on its own turn saves at its end, a short rest wipes the strikes, healed before its end, no
 *     save; bonuses scoped to other effects stay off it): death-dying.test.ts, gap-healing-dying.test.ts,
 *     save-scopes-stacking.test.ts; a modifier scoped to charm reaches only a charm effect: session-e-rules.test.ts
 *   - a delaying creature's saves wait for its delayed turn: fix-0.8.315-delay-split.test.ts
 *   - NOTED-RULING: the saves come in application order, not in the order the creature picks (ENGINE-SEMANTICS,
 *     EndTurn step 1: "Player ordering of all end-of-turn saves remains a follow-up"): durations-saves.test.ts
 *
 *   node --import tsx --test packages/shared/tests/combat/phase3-saves.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import type { ConditionKind } from '../../src/combat/types.js';
import {
  encounter, ev, evs, has, monster, pc, power, runner,
  type Command, type Effect, type EncounterEvent, type Runner,
} from './harness.js';

// ── helpers ───────────────────────────────────────────────────────────────

const at = (x: number, y: number) => ({ x, y, elev: 0 });

/** The hero, the foe beside it, and a bystander far off that keeps the fight going when the foe dies. The hero acts
 *  first unless `foeFirst`. */
function field(foeOver: Parameters<typeof monster>[1] = {}, heroOver: Parameters<typeof pc>[1] = {}, foeFirst = false): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: at(2, 2), initiativeBonus: foeFirst ? 0 : 10, ...heroOver }),
    monster('foe', { pos: at(3, 2), initiativeBonus: foeFirst ? 10 : 5, maxHp: 100, ...foeOver }),
    monster('bystander', { pos: at(10, 10), initiativeBonus: 1, maxHp: 100 }),
  ] }));
  r.start();
  return r;
}

/** Lay `effect` on `targetId` as if `sourceId`'s power had. */
const apply = (targetId: string, effect: Effect, sourceId = 'hero'): Command =>
  ({ type: 'ApplyEffect', actorId: 'host', sourceId, targetId, effect });
const saveEnds = (condition: ConditionKind): Effect => ({ kind: 'condition', condition, duration: 'saveEnds' });
const savesOf = (events: EncounterEvent[], id: string) => evs(events, 'SaveRolled').filter(s => s.combatantId === id);

// ── RC p.227, Saving Throws: when ───────────────────────────────────────────

describe('When a creature saves (RC p.227: "at the end of each of its turns … against each effect on it that a save can end")', () => {
  it('an effect laid on a creature during its OWN turn is saved against at the end of that same turn', () => {
    // RULE: nothing in the rule waits a turn — the effect is on the creature when its turn ends (wording from memory).
    // GIVEN — on the foe's turn it is dazed and set on fire, both (save ends)
    const r = field();
    r.untilTurn('foe');
    r.do(apply('foe', saveEnds('dazed')));
    r.do(apply('foe', { kind: 'ongoing', amount: 5, type: 'fire' }));
    // WHEN — its turn ends on two natural 10s
    r.d20(10, 10);
    const events = r.endTurn();
    // THEN — both saved there, so the fire never burned (ongoing damage comes at the START of a turn)
    assert.deepEqual(savesOf(events, 'foe').map(s => [s.kind, s.success]), [['dazed', true], ['ongoing', true]]);
    assert.equal(r.at('foe').conditions.length, 0);
    assert.equal(evs(r.log, 'OngoingTicked').length, 0);
  });

  it('an aftereffect that a save can end is first saved against at the end of the creature\'s NEXT turn', () => {
    // RULE: MM2 p.216's glossary as ENGINE-SEMANTICS records it — "when multiple saving throws are rolled, their
    // aftereffects take effect after all those saves" — so the end of turn that ended the daze has no save left for
    // the slow it leaves behind.
    // GIVEN — dazed (save ends); Aftereffect: slowed (save ends)
    const r = field();
    r.do(apply('foe', { kind: 'condition', condition: 'dazed', duration: { kind: 'saveEnds', aftereffect: [saveEnds('slowed')] } }));
    r.untilTurn('foe');
    // WHEN — it shakes off the daze
    r.d20(20);
    const first = r.endTurn();
    // THEN — one save; the slow lands after it and waits
    assert.deepEqual(savesOf(first, 'foe').map(s => s.kind), ['dazed']);
    assert.equal(has(r.at('foe'), 'slowed'), true);
    // … for the end of the foe's next turn
    r.untilTurn('foe');
    r.d20(20);
    const next = r.endTurn();
    assert.deepEqual(savesOf(next, 'foe').map(s => [s.kind, s.success]), [['slowed', true]]);
    assert.equal(has(r.at('foe'), 'slowed'), false);
  });

  it('a fixed clock is never saved against: the save ends the (save ends) daze, the attacker\'s "until the end of your next turn" daze stays', () => {
    // RULE: only an effect "that a save can end" is saved against; two durations of one condition are tracked apart
    // (PHB p.278, overlapping durations — wording from memory).
    // GIVEN — the hero dazes the foe twice on its own turn: until the end of the HERO's next turn, and (save ends)
    const r = field();
    r.do(apply('foe', { kind: 'condition', condition: 'dazed', duration: { kind: 'untilEndOfOwnerNextTurn', ownerId: 'hero' } }));
    r.do(apply('foe', saveEnds('dazed')));
    r.untilTurn('foe');
    // WHEN — the foe saves at the end of its turn
    r.d20(15);
    const events = r.endTurn();
    // THEN — one save, against the one effect a save can end; the hero's clock still holds the daze
    assert.equal(savesOf(events, 'foe').length, 1);
    assert.deepEqual(r.at('foe').conditions.map(c => c.duration.kind), ['untilEndOfOwnerNextTurn']);
  });

  it('a saving-throw bonus that lasts "until the end of its next turn" still counts for that turn\'s save', () => {
    // RULE: the saves are the first thing the end of a turn does (ENGINE-SEMANTICS, EndTurn: 1. saves, 2. clocks) — a
    // "+5 to saving throws until the end of your next turn" is there for exactly that save.
    // GIVEN — on the foe's turn the hero is dazed (save ends) and gains +5 to saves until the end of its next turn
    const r = field();
    r.untilTurn('foe');
    r.do(apply('hero', saveEnds('dazed'), 'foe'));
    r.do(apply('hero', { kind: 'modifier', modifier: { source: 'Rallying word', applies: 'save', type: 'power', value: 5 }, duration: 'eotnt' }));
    r.untilTurn('hero');
    // WHEN — a natural 5
    r.d20(5);
    const events = r.endTurn();
    // THEN — 5 + 5 saves, and only then does the bonus run out
    const save = savesOf(events, 'hero')[0];
    assert.equal(save.total, 10);
    assert.equal(save.success, true);
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'modifier'), false, 'the bonus ended with that turn');
  });
});

// ── RC p.227: who ──────────────────────────────────────────────────────────

describe('Who saves', () => {
  it('a stunned, an unconscious and a removed-from-play creature still save at the end of their turns', () => {
    // RULE: RC p.227 names no exception — the save comes with the end of the turn and costs no action, so the
    // conditions that forbid actions do not forbid it (wording from memory).
    const removed: Effect = { kind: 'removeFromPlay', duration: 'saveEnds' };
    for (const effect of [saveEnds('stunned'), saveEnds('unconscious'), removed]) {
      // GIVEN
      const r = field();
      r.do(apply('foe', effect));
      r.untilTurn('foe');
      // WHEN
      r.d20(10);
      const events = r.endTurn();
      // THEN
      const saves = savesOf(events, 'foe');
      assert.equal(saves.length, 1, `${saves[0]?.kind ?? effect.kind}: one save`);
      assert.equal(saves[0].success, true);
      assert.equal(r.at('foe').conditions.some(c => c.duration.kind === 'saveEnds'), false);
    }
  });

  it('a dying hero makes its ordinary saves AND its death save at the end of its turn', () => {
    // RULE: the death save is one more saving throw at the end of its turn (PHB p.295); dying takes none of the others
    // away (RC p.227 names no exception).
    // GIVEN — the hero is down, dazed and burning, both (save ends)
    const r = field({}, {}, true);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    r.do(apply('hero', saveEnds('dazed'), 'foe'));
    r.do(apply('hero', { kind: 'ongoing', amount: 2, type: 'fire' }, 'foe'));
    r.untilTurn('hero');
    assert.equal(r.at('hero').hp, -2, 'the fire burned at the start of its turn');
    // WHEN — 12 against the daze, 4 against the fire, 11 on the death save
    r.d20(12, 4, 11);
    const events = r.endTurn();
    // THEN
    assert.deepEqual(savesOf(events, 'hero').map(s => [s.kind, s.success]), [['dazed', true], ['ongoing', false]]);
    assert.equal(ev(events, 'DeathSave').result, 'nothing');
  });

  it('a creature its ongoing damage killed at the start of its turn makes no saving throws when that turn is ended', () => {
    // RULE: the dead have no end of turn to save at. The host still sends EndTurn for a creature that died on its own
    // turn (useEncounterHost: a dead actor → EndTurn), and that end rolled a save against every (save ends) effect on
    // the corpse — the log lines, the save triggers, a failed-save stage or "Each Failed Saving Throw" rider made
    // against it. Fixed (turns.ts rollEndOfTurnSaves).
    // GIVEN — the foe is dazed and burning for more than it has left
    const r = field({ maxHp: 20 });
    r.do(apply('foe', saveEnds('dazed')));
    r.do(apply('foe', { kind: 'ongoing', amount: 25, type: 'fire' }));
    r.untilTurn('foe');
    assert.equal(r.at('foe').status.dead, true);
    // WHEN — the host ends the dead creature's turn
    r.d20(15, 15);
    const events = r.endTurn();
    // THEN — no save, no roll
    assert.equal(savesOf(events, 'foe').length, 0);
    assert.equal(evs(events, 'RollMade').some(x => x.combatantId === 'foe'), false);
  });

  it('a creature an "Each Failed Saving Throw" rider kills makes no further saves that turn', () => {
    // RULE: as above — once dead, the end of its turn has nothing left to save. Fixed with the same guard.
    // GIVEN — 8 hit points; dazed (save ends; each failed save, 10 psychic damage) and slowed (save ends)
    const r = field({ maxHp: 20, hp: 8 });
    r.do(apply('foe', { kind: 'condition', condition: 'dazed', duration: { kind: 'saveEnds', eachFailedSave: [{ kind: 'damage', damage: { flat: 10, type: ['psychic'] } }] } }));
    r.do(apply('foe', saveEnds('slowed')));
    r.untilTurn('foe');
    // WHEN — the daze save fails and its rider kills
    r.d20(1, 15);
    const events = r.endTurn();
    // THEN — the slow is never rolled for
    assert.deepEqual(savesOf(events, 'foe').map(s => [s.kind, s.success]), [['dazed', false]]);
    assert.equal(r.at('foe').status.dead, true);
  });
});

// ── RC p.227 / PHB p.295: the roll ──────────────────────────────────────────

describe('The roll', () => {
  it('a natural 1 is not an automatic failure: a solo with a +4 bonus saves on it', () => {
    // RULE: "10 or higher: success" (RC p.227) — the natural-1 miss is an attack-roll rule, a save has only its
    // threshold (so a natural 20 is no automatic success either; nothing prints the −11 it would take to show it).
    // GIVEN — solo +5, and a +4 trait
    const r = field({ groupRole: 'solo', passives: { saveBonuses: [{ value: 4 }] } });
    r.do(apply('foe', saveEnds('dazed')));
    r.untilTurn('foe');
    // WHEN
    r.d20(1);
    const save = savesOf(r.endTurn(), 'foe')[0];
    // THEN
    assert.equal(save.natural, 1);
    assert.equal(save.total, 10);
    assert.equal(save.success, true);
  });

  it('a printed "+4 to saving throws against charm effects" reaches the daze a CHARM power laid, not the same daze from another power; "+3 against ongoing damage" reaches only the ongoing', () => {
    // RULE: a bonus scoped to an effect type applies to saves against that type only (the keywords of the power that
    // laid the effect; ENGINE-SEMANTICS, "Save bonuses vs an effect type"). durations-saves.test.ts could test only
    // the unscoped trait ("CONTRACT GAP"); this is the scoped trait, with the keywords coming from a real power use.
    const gaze = (id: string, name: string, keywords: string[]) => power({
      id, name, action: 'free', keywords, area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      effect: [saveEnds('dazed')],
    });
    // GIVEN — the foe's traits; the hero's two gazes, and a fire burning it
    const r = field(
      { passives: { saveBonuses: [{ value: 4, vs: 'charm' }, { value: 3, vs: 'ongoing' }] } },
      { powers: [gaze('pw-charm', 'Beguiling Gaze', ['arcane', 'charm']), gaze('pw-plain', 'Stunning Glare', ['arcane'])] },
    );
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-charm', targetIds: ['foe'] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-plain', targetIds: ['foe'] });
    r.do(apply('foe', { kind: 'ongoing', amount: 2, type: 'fire' }));
    r.untilTurn('foe');
    // WHEN — three natural 7s
    r.d20(7, 7, 7);
    const saves = savesOf(r.endTurn(), 'foe');
    // THEN — 7 + 4, 7 + 0, 7 + 3
    assert.deepEqual(saves.map(s => [s.kind, s.total, s.success]), [['dazed', 11, true], ['dazed', 7, false], ['ongoing', 10, true]]);
  });

  it('a death save of "20 or higher" counts the save bonus: a natural 18 with +2 spends a surge', () => {
    // RULE: PHB p.295, "20 or higher: Spend a healing surge" — the total, not a natural 20 (wording from memory).
    // death-dying.test.ts pins the natural 20.
    // GIVEN — a +2 to saving throws
    const r = field({}, { saveBonus: 2 }, true);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    r.untilTurn('hero');
    // WHEN
    r.d20(18);
    const events = r.endTurn();
    // THEN
    const save = ev(events, 'DeathSave');
    assert.equal(save.total, 20);
    assert.equal(save.result, 'surge');
    assert.equal(r.at('hero').status.dying, false);
    assert.equal(r.at('hero').hp, 7);
  });

  it('the death-save strikes outlast healing: one strike, healed, dropped again, two more strikes and the hero dies', () => {
    // RULE: PHB p.295, "If you get this result three times before you take a short rest or an extended rest, you die"
    // — a heal ends dying, not the count.
    // GIVEN — one strike
    const r = field({}, {}, true);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    r.untilTurn('hero');
    r.d20(3);
    r.endTurn();
    // … a heal brings it up, and the next blow drops it again
    r.do(apply('hero', { kind: 'heal', amount: 5, allowUnconscious: true }, 'hero'));
    assert.equal(r.at('hero').status.dying, false);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    // WHEN — two more strikes
    r.untilTurn('hero');
    r.d20(3);
    r.endTurn();
    r.untilTurn('hero');
    r.d20(3);
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'DeathSave').failures, 3);
    assert.equal(ev(events, 'Died').reason, 'deathSaves');
  });
});

// ── what the engine accepts ─────────────────────────────────────────────────

describe('Noted, not changed', () => {
  it('NOTED: a bare RollSave (no pending decision) is legal off the creature\'s turn — one more save than RC p.227 gives', () => {
    // `RollSave` without a decision (the manual form) takes no turn check, and the host's `seatMayIssue` lets a seat
    // send one for its own hero. Nothing in the client sends one bare — VttPage and the brain send it only to answer a
    // save decision — so no player meets it through the UI; a crafted command would.
    // GIVEN — on the foe's turn, the hero is dazed (save ends)
    const r = field();
    r.untilTurn('foe');
    r.do(apply('hero', saveEnds('dazed'), 'foe'));
    // THEN — the hero may roll against it now, with no end of its turn in sight
    assert.equal(r.check({ type: 'RollSave', actorId: 'hero' }).legal, true);
  });
});
