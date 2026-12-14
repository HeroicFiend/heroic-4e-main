/**
 * Phase 3 correctness pass — forced movement (PLAYABLE-NOTES-PLAN)
 *
 * Adversarial checks of push, pull and slide — the geometry every shove measures, the terrain it can carry a
 * creature into, what it is not (a shift, a move of the creature's own) — looking for automation that fires WIDER or
 * EARLIER than its printed rule, or silently not at all (wrong automation is worse than none). Each case asserts the
 * rule as printed; one the engine still gets wrong stays a `todo` naming the defect. What earlier suites already pin
 * is cited, not re-tested:
 *   - a push goes farther, a pull closer, a slide anywhere; the distance is a cap; a wall, an occupied square or a
 *     closed door stops it short; a forced step cannot cut a wall's corner; difficult terrain costs nothing; no
 *     opportunity attack: forced-movement.test.ts, gap-movement-forced.test.ts, footprint-walls-forced-0924.test.ts
 *   - "up to" the printed distance — fewer squares, or none (the seat's decline); an enemy's push on a hero opens no
 *     window: fix-0.8.314-engine-riders.test.ts, probe-0.8.314-lane2-forced-move.test.ts
 *   - an immobilized creature can be pushed, a restrained one cannot, a prone one stays prone, a grabbed creature
 *     pushed out of the grabber's reach is released (slid within it, it stays held): gap-movement-forced.test.ts,
 *     conditions.test.ts, gap-conditions-dazed-stunned.test.ts
 *   - a Large target moves whole and stops where its space no longer fits: gap-movement-large.test.ts
 *   - pushed over a drop: 1d10 per 2 squares and prone; a flyer is not dropped: forced-movement.test.ts,
 *     gap-movement-forced.test.ts, conditions.test.ts
 *   - a slide may carry a creature through its ally's square, never end there: fix-0.8.318-engine-tickets.test.ts
 *   - a push is movement for a plain "moves" trigger, never "willingly", never a shift: fix-0.8.317-moves-forced.test.ts
 *   - Stand Your Ground takes a square off an enemy's push: sc1-seated-ranking.test.ts
 *   - NOTED-RULING: a close blast from a Large caster measures from the square of its space nearest the target
 *     (ENGINE-SEMANTICS, forced movement's measuring square): gap-movement-source-powers.test.ts
 *   - NOTED-RULING: "until the target moves" / "until you leave your current space" survive a push (ENGINE-SEMANTICS
 *     S6: "a move of the creature's own, never one it was pushed into"): s6-stances-conditions.test.ts
 *
 *   node --import tsx --test packages/shared/tests/combat/phase3-forced.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { footprintDistance } from '../../src/combat/geometry.js';
import { describeEvents } from '../../src/combat/index.js';
import { replayEvents } from '../../src/combat/replay.js';
import { createEncounter } from '../../src/combat/setup.js';
import type { Battlefield, Cell, Combatant, Effect, EncounterSetup } from '../../src/combat/types.js';
import {
  arena, encounter, ev, evs, has, key, mba, monster, pc, power, rect, runner,
  type Command, type EncounterEvent, type Runner,
} from './harness.js';

// ── helpers ───────────────────────────────────────────────────────────────

const at = (x: number, y: number) => ({ x, y, elev: 0 });
const xy = (c: { x: number; y: number }) => ({ x: c.x, y: c.y });

/** `sourceId`'s effect moves `targetId` (the source acts; a hero source in table mode is asked where it lands). */
const force = (targetId: string, sourceId: string, move: 'push' | 'pull' | 'slide', squares: number): Command =>
  ({ type: 'ApplyEffect', actorId: 'host', sourceId, targetId, effect: { kind: 'forcedMove', move, squares, who: 'target' } });

/** Distance between two creatures' SPACES — the nearest square of each (1 = adjacent). */
const gap = (a: Combatant, b: Combatant) => footprintDistance(a.pos, a.sizeCells, b.pos, b.sizeCells);

/** The table's log lines for these events, as the party reads them. */
const logText = (r: Runner, events: EncounterEvent[]): string[] => describeEvents(r.state, events, { side: 'party' }).map(l => l.text);

/** The squares the seat's `forcedMoveDestination` window offers. */
function offered(events: EncounterEvent[]): Cell[] {
  const d = ev(events, 'DecisionOpened').decision;
  assert.equal(d.kind, 'forcedMoveDestination');
  return d.kind === 'forcedMoveDestination' ? d.candidates.map(xy) : [];
}

// ── RC p.211: "farther from" / "closer to" the source ─────────────────────────

describe('Farther and closer are measured between SPACES (RC p.211 push/pull; distance counts to the nearest square of a space)', () => {
  it('a Large ogre\'s push moves the hero AWAY from its space — never along its side into the fire beside it', () => {
    // RULE: "each square of a push must move the target farther away from the source" (RC p.211, wording from
    // memory); the ogre is its whole 2×2 space, so a square still beside that space is not farther. Measured from its
    // top-left square, the ogre's push could slide the hero down its side — and the brain took that step into the
    // fire. Fixed (geometry.ts forcedStepCandidates, effects.ts forcedMoveOrigin).
    // GIVEN — the ogre fills (5,5)–(6,6); the hero stands west of its lower square; fire burns just south of the hero,
    // still beside the ogre's (5,6)
    const r = runner(encounter({
      battlefield: arena(12, 12, { hazard: [key(4, 7)], hazardDamage: { [key(4, 7)]: { amount: 5, type: 'fire' } } }),
      combatants: [
        pc('hero', { pos: at(4, 6), initiativeBonus: 10 }),
        monster('ogre', { pos: at(5, 5), size: 'large', initiativeBonus: 0, maxHp: 90 }),
      ],
    }));
    r.start();
    // WHEN — the ogre (the brain, which looks for a hazard to shove into) pushes the hero 1 square
    const events = r.do(force('hero', 'ogre', 'push', 1));
    // THEN — one square, and it left the ogre's side; the fire square was never a push
    assert.equal(ev(events, 'ForcedMoved').squares, 1);
    assert.equal(gap(r.at('hero'), r.at('ogre')), 2, `pushed to ${JSON.stringify(xy(r.at('hero').pos))}`);
    assert.equal(evs(events, 'HazardEntered').length, 0);
  });

  it('a Large pusher\'s seat is offered only squares farther from its space', () => {
    // GIVEN — a Large hero at (5,5)–(6,6) in table mode; an orc west of its lower square
    const r = runner(encounter({ combatants: [
      pc('giant', { pos: at(5, 5), size: 'large', initiativeBonus: 10 }),
      monster('orc', { pos: at(4, 6), initiativeBonus: 0 }),
    ], options: { mode: 'table' } }));
    r.start();
    // WHEN — it pushes the orc 1 square
    const squares = offered(r.do(force('orc', 'giant', 'push', 1)));
    // THEN — every square it may choose is 2 from its space: (3,5), (3,6), (3,7); (4,7) and (5,7) stay beside it
    const giant = r.at('giant');
    assert.deepEqual(squares.filter(c => footprintDistance(c, 1, giant.pos, 2) !== 2), [], 'squares still beside the pusher');
    assert.deepEqual(squares, [{ x: 3, y: 5 }, { x: 3, y: 6 }, { x: 3, y: 7 }]);
  });

  it('a Large puller\'s seat is offered only squares closer to its space', () => {
    // RULE: "each square of a pull must bring the target closer to the source" (RC p.211, wording from memory).
    // GIVEN — the Large hero at (5,5)–(6,6); the orc at (4,8), 2 squares from its (5,6)
    const r = runner(encounter({ combatants: [
      pc('giant', { pos: at(5, 5), size: 'large', initiativeBonus: 10 }),
      monster('orc', { pos: at(4, 8), initiativeBonus: 0 }),
    ], options: { mode: 'table' } }));
    r.start();
    // WHEN — it pulls the orc 1 square
    const squares = offered(r.do(force('orc', 'giant', 'pull', 1)));
    // THEN — only (4,7) and (5,7), 1 from its space; (3,7) is 2 away, as far as the orc started
    assert.deepEqual(squares, [{ x: 4, y: 7 }, { x: 5, y: 7 }]);
  });

  it('a Large TARGET is measured from its whole space too: the push straight away from the hero is offered', () => {
    // GIVEN — the hero in table mode at (4,7), beside the lower-left square of an ogre at (5,5)–(6,6)
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(4, 7), initiativeBonus: 10 }),
      monster('ogre', { pos: at(5, 5), size: 'large', initiativeBonus: 0, maxHp: 90 }),
    ], options: { mode: 'table' } }));
    r.start();
    // WHEN — the hero pushes the ogre 1 square
    const squares = offered(r.do(force('ogre', 'hero', 'push', 1)));
    // THEN — every landing leaves the ogre's space 2 from the hero, and due east (6,5) and south-east (6,6) — both
    // 2 away — are among them, beside the three to the north
    const hero = r.at('hero');
    assert.deepEqual(squares.filter(c => footprintDistance(c, 2, hero.pos, 1) !== 2), []);
    assert.deepEqual(squares, [{ x: 4, y: 4 }, { x: 5, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 5 }, { x: 6, y: 6 }]);
  });

  it('an area burst pushes away from its origin square, not from the caster', () => {
    // RULE: the source of an area power's forced movement is its origin square (ENGINE-SEMANTICS, forced movement's
    // measuring square: "an area burst, a wall and a zone keep measuring from their placed origin square").
    // GIVEN — the hero far to the south-west; an orc just east of the square the burst is centred on
    const quake = power({ id: 'pw-quake', name: 'Quake', area: { kind: 'areaBurst', size: 1, within: 10 },
      targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'fort', bonus: 20, kind: 'area' },
      hit: [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }] });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(2, 8), initiativeBonus: 10, powers: [quake] }),
      monster('orc', { pos: at(7, 5), initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN — the burst lands on (6,5)
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-quake', origin: { x: 6, y: 5 }, targetIds: ['orc'] });
    // THEN — due east of (6,5), not north-east away from the hero
    assert.deepEqual(xy(r.at('orc').pos), { x: 8, y: 5 });
  });
});

// ── PHB p.285 / RC p.211: hindering terrain ─────────────────────────────────────

describe('Hindering terrain (a pit, a fire) — forced movement that ENTERS it (PHB p.285 / RC p.211 "Catching Yourself")', () => {
  it('a push across a pit does not carry the creature to the far side: it falls in, or catches itself at the edge', () => {
    // RULE: a creature pushed into hindering terrain saves or enters it; entering a pit is falling into it — nothing
    // in the rule lets the push step it over (wording from memory). Only the last square of the path was read, so the
    // orc landed on the far side untouched. Fixed (effects.ts entersHindering: the move ends where it enters).
    // GIVEN — the hero beside an orc, a 4-square pit on the line behind the orc
    const r = runner(encounter({ battlefield: arena(12, 12, { fallDepth: { [key(6, 5)]: 4 } }), combatants: [
      pc('hero', { pos: at(4, 5), initiativeBonus: 10 }),
      monster('orc', { pos: at(5, 5), initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    // WHEN — the hero pushes it 3 squares straight on
    const events = r.do(force('orc', 'hero', 'push', 3));
    // THEN — never at (8,5): into the pit (a fall) or prone at its edge
    const orc = r.at('orc');
    assert.notDeepEqual(xy(orc.pos), { x: 8, y: 5 }, 'carried across the pit untouched');
    const fell = evs(events, 'Fell').length === 1 && orc.pos.x === 6;
    const caught = orc.pos.x === 5 && has(orc, 'prone');
    assert.ok(fell || caught, `ended at ${JSON.stringify(xy(orc.pos))}`);
  });

  it('a monster\'s shove through a fire square leaves the hero in the fire — it does not carry it out the far side', () => {
    // RULE: as above. The brain's shove stepped into the fire and, its second square straight on, out again — unburned.
    // Fixed with the same stop.
    // GIVEN — the orc (the brain, which shoves into a hazard when it can) west of the hero; one square of fire east of it
    const r = runner(encounter({
      battlefield: arena(12, 12, { hazard: [key(6, 5)], hazardDamage: { [key(6, 5)]: { amount: 5, type: 'fire' } } }),
      combatants: [
        pc('hero', { pos: at(5, 5), initiativeBonus: 10 }),
        monster('orc', { pos: at(2, 5), initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN — a push of 2
    const events = r.do(force('hero', 'orc', 'push', 2));
    // THEN — the fire was entered and it burned (or the hero caught itself prone short of it) — never (7,5) unburned
    const hero = r.at('hero');
    const burned = evs(events, 'HazardEntered').some(h => h.forced && h.cell.x === 6)
      && evs(events, 'DamageApplied').some(d => d.targetId === 'hero' && d.amount === 5);
    const caught = hero.pos.x === 5 && has(hero, 'prone');
    assert.ok(burned || caught, `ended at ${JSON.stringify(xy(hero.pos))} with no fire`);
  });

  it('a seat is not offered the squares beyond a pit that only a path across it reaches', () => {
    // RULE: as above — the window offered (8,5) and the orc was carried there. Fixed with the same stop.
    // GIVEN — a corridor one square high (row 5), the pit at (7,5); the hero in table mode pushes the orc from (4,5)
    const walls = [...rect(1, 4, 10, 4), ...rect(1, 6, 10, 6)];
    const r = runner(encounter({ battlefield: arena(12, 12, { blocked: walls, fallDepth: { [key(7, 5)]: 4 } }), combatants: [
      pc('hero', { pos: at(4, 5), initiativeBonus: 10 }),
      monster('orc', { pos: at(5, 5), initiativeBonus: 0, maxHp: 60 }),
    ], options: { mode: 'table' } }));
    r.start();
    // WHEN — a push of 3
    const squares = offered(r.do(force('orc', 'hero', 'push', 3)));
    // THEN — one short of the pit, or into it; (8,5) lies across it
    assert.deepEqual(squares, [{ x: 6, y: 5 }, { x: 7, y: 5 }]);
  });

  it('a square the seat picks past the pit\'s corner is reached around it, not through it', () => {
    // RULE: the creature doing the forcing chooses the path (RC p.211, wording from memory) — a square it can reach
    // without entering the pit is reached that way. The walk to a chosen square took the pit's corner, the first of
    // two equally near steps (with the stop above it would now fall there); it steps around. Fixed with the same stop.
    // GIVEN — open floor, the pit at (6,4), diagonally behind the orc
    const r = runner(encounter({ battlefield: arena(12, 12, { fallDepth: { [key(6, 4)]: 4 } }), combatants: [
      pc('hero', { pos: at(4, 5), initiativeBonus: 10 }),
      monster('orc', { pos: at(5, 5), initiativeBonus: 0, maxHp: 60 }),
    ], options: { mode: 'table' } }));
    r.start();
    // WHEN — a push of 2, and the seat picks (7,4): by (6,5), or through the pit
    const opened = ev(r.do(force('orc', 'hero', 'push', 2)), 'DecisionOpened').decision;
    assert.ok(opened.kind === 'forcedMoveDestination' && opened.candidates.some(c => c.x === 7 && c.y === 4));
    const events = r.do({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: opened.id, cell: { x: 7, y: 4 } });
    // THEN — it lands there by (6,5), never having fallen
    assert.deepEqual(xy(r.at('orc').pos), { x: 7, y: 4 });
    assert.deepEqual(ev(events, 'ForcedMoved').path.map(xy), [{ x: 6, y: 5 }, { x: 7, y: 4 }]);
    assert.equal(evs(events, 'Fell').length, 0);
  });

  it('a flyer pushed over a pit is carried across it (the pit does not hinder a creature in the air)', () => {
    // RULE: a flying creature does not fall into a pit it passes over (RC p.208, as conditions.test.ts pins for one
    // that ends there).
    // GIVEN — the airborne hero, the pit the first square of the push
    const r = runner(encounter({ battlefield: arena(12, 12, { fallDepth: { [key(6, 5)]: 4 } }), combatants: [
      pc('hero', { pos: at(5, 5), initiativeBonus: 10 }),
      monster('orc', { pos: at(4, 5), initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'flying', duration: 'encounter' } });
    // WHEN
    const events = r.do(force('hero', 'orc', 'push', 3));
    // THEN — all three squares, no fall, and nothing to catch itself from
    assert.deepEqual(xy(r.at('hero').pos), { x: 8, y: 5 });
    assert.equal(evs(events, 'Fell').length, 0);
    assert.equal(evs(events, 'SaveRolled').length, 0);
  });

  it('a creature forced into a pit gets a saving throw: on a save it falls prone at the edge instead', () => {
    // RULE: "Catching Yourself" — pulled, pushed or slid into hindering terrain, a creature can make a saving throw;
    // on a success it falls prone in the last square before the terrain (PHB p.285 / RC p.211, wording from memory).
    // forcedMove rolled no save (KNOWN, SOLO-PLAY-SPEC FM-3): a creature forced into a pit or a hazard always entered
    // it. Fixed (effects.ts catchesItself, turns.ts rollBareSave): every creature makes the save — it is always in its
    // interest — and the engine rolls it as it rolls any save. Both outcomes, and who is asked: the next describe.
    // GIVEN — the pit behind the orc
    const r = runner(encounter({ battlefield: arena(12, 12, { fallDepth: { [key(6, 5)]: 4 } }), combatants: [
      pc('hero', { pos: at(4, 5), initiativeBonus: 10 }),
      monster('orc', { pos: at(5, 5), initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    // WHEN — pushed toward it, the orc rolls a natural 20
    r.d20(20);
    const events = r.do(force('orc', 'hero', 'push', 3));
    // THEN — a save, no fall, prone at (5,5)
    assert.equal(evs(events, 'SaveRolled').filter(s => s.combatantId === 'orc').length, 1);
    assert.equal(evs(events, 'Fell').length, 0);
    assert.deepEqual(xy(r.at('orc').pos), { x: 5, y: 5 });
    assert.equal(has(r.at('orc'), 'prone'), true);
  });
});

// ── PHB p.285: Catching Yourself, both ways ─────────────────────────────────────

describe('Catching Yourself (PHB p.285) — the save decides: prone at the edge, or in', () => {
  // RULE: "When you're forced into hindering terrain (a pit, a cliff, a pool of lava…), you can make a saving throw.
  // If you succeed, you fall prone in the last square you occupied before you would have entered the hindering
  // terrain" (PHB p.285, wording from memory). A normal saving throw — 10 or better, the creature's save bonuses
  // apply — rolled by the engine for every creature (it is always worth making), wherever the square came from.

  /** The hero at (4,5) beside the orc at (5,5); a 4-square pit at (7,5), the second square of a push. */
  const pitField = (orc: Parameters<typeof monster>[1] = {}): Runner => {
    const r = runner(encounter({ battlefield: arena(12, 12, { fallDepth: { [key(7, 5)]: 4 } }), combatants: [
      pc('hero', { pos: at(4, 5), initiativeBonus: 10 }),
      monster('orc', { pos: at(5, 5), initiativeBonus: 0, maxHp: 60, ...orc }),
    ] }));
    r.start();
    return r;
  };

  it('a save: the orc stops prone in the last square before the pit, and the log reads "catches itself at the edge"', () => {
    // GIVEN
    const r = pitField();
    // WHEN — a push of 3 straight on; the orc rolls 15
    r.d20(15);
    const events = r.do(force('orc', 'hero', 'push', 3));
    // THEN — one square, to the pit's edge, and prone there; no fall
    assert.deepEqual(ev(events, 'ForcedMoved').path.map(xy), [{ x: 6, y: 5 }]);
    assert.deepEqual(xy(r.at('orc').pos), { x: 6, y: 5 });
    assert.equal(has(r.at('orc'), 'prone'), true);
    assert.equal(evs(events, 'Fell').length, 0);
    const save = ev(events, 'SaveRolled');
    assert.deepEqual([save.combatantId, save.natural, save.total, save.success, save.label, save.outcome],
      ['orc', 15, 15, true, 'Catching Yourself', 'catches itself at the edge']);
    assert.equal(evs(events, 'RollMade').filter(m => m.kind === 'save' && m.label === 'save to catch itself at the edge').length, 1);
    assert.ok(logText(r, events).includes('orc saves (Catching Yourself): 15 — catches itself at the edge'), logText(r, events).join('\n'));
  });

  it('a failed save: the orc falls in — its fall, its damage, prone — and the log reads "falls in"', () => {
    // GIVEN
    const r = pitField();
    // WHEN — it rolls 9, one short
    r.d20(9);
    r.die(10, 4, 4);
    const events = r.do(force('orc', 'hero', 'push', 3));
    // THEN — into the pit square and no farther: 4 squares down, 2d10
    assert.deepEqual(xy(r.at('orc').pos), { x: 7, y: 5 });
    const fell = ev(events, 'Fell');
    assert.deepEqual([fell.squares, fell.damage], [4, 8]);
    assert.equal(has(r.at('orc'), 'prone'), true);
    const save = ev(events, 'SaveRolled');
    assert.deepEqual([save.total, save.success, save.outcome], [9, false, 'falls in']);
    assert.ok(logText(r, events).includes('orc saves (Catching Yourself): 9 — falls in'), logText(r, events).join('\n'));
  });

  it('a normal saving throw: the creature\'s save bonus counts (+2 turns a natural 8 into a save)', () => {
    // GIVEN — the orc saves at +2
    const r = pitField({ saveBonus: 2 });
    // WHEN
    r.d20(8);
    const events = r.do(force('orc', 'hero', 'push', 3));
    // THEN
    const save = ev(events, 'SaveRolled');
    assert.deepEqual([save.natural, save.total, save.success], [8, 10, true]);
    assert.deepEqual(xy(r.at('orc').pos), { x: 6, y: 5 });
  });

  it('the brain\'s shove into fire: a save leaves the hero prone short of it and unburned; a failure burns it', () => {
    // GIVEN — the orc (the brain, which shoves into a hazard) west of the hero; fire the first square east of it
    const field = (): Runner => {
      const r = runner(encounter({
        battlefield: arena(12, 12, { hazard: [key(6, 5)], hazardDamage: { [key(6, 5)]: { amount: 5, type: 'fire' } } }),
        combatants: [pc('hero', { pos: at(5, 5), initiativeBonus: 10 }), monster('orc', { pos: at(2, 5), initiativeBonus: 0 })],
      }));
      r.start();
      return r;
    };
    // WHEN — a save
    const saved = field();
    saved.d20(12);
    const e1 = saved.do(force('hero', 'orc', 'push', 2));
    // THEN — the edge is the square it stood on: prone there, never in the fire
    assert.deepEqual(xy(saved.at('hero').pos), { x: 5, y: 5 });
    assert.equal(has(saved.at('hero'), 'prone'), true);
    assert.equal(evs(e1, 'HazardEntered').length, 0);
    assert.equal(saved.at('hero').hp, saved.at('hero').maxHp);
    // WHEN — a failure
    const failed = field();
    failed.d20(4);
    const e2 = failed.do(force('hero', 'orc', 'push', 2));
    // THEN — in the fire, burned, and on its feet (this fire knocks no one down)
    assert.deepEqual(xy(failed.at('hero').pos), { x: 6, y: 5 });
    assert.equal(evs(e2, 'DamageApplied').some(d => d.targetId === 'hero' && d.amount === 5), true);
    assert.equal(has(failed.at('hero'), 'prone'), false);
  });

  it('a seat that picks the pit square: the orc still saves — prone at the edge, or into the pit', () => {
    // GIVEN — table mode; the hero's push of 2 is offered the pit square (6,5)
    const field = (): { r: Runner; id: string } => {
      const r = runner(encounter({ battlefield: arena(12, 12, { fallDepth: { [key(6, 5)]: 4 } }), combatants: [
        pc('hero', { pos: at(4, 5), initiativeBonus: 10 }),
        monster('orc', { pos: at(5, 5), initiativeBonus: 0, maxHp: 60 }),
      ], options: { mode: 'table' } }));
      r.start();
      const d = ev(r.do(force('orc', 'hero', 'push', 2)), 'DecisionOpened').decision;
      assert.ok(d.kind === 'forcedMoveDestination' && d.candidates.some(c => c.x === 6 && c.y === 5), 'the pit square is offered');
      return { r, id: d.id };
    };
    const pick = (f: { r: Runner; id: string }) => f.r.do({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: f.id, cell: { x: 6, y: 5 } });
    // WHEN — the seat picks the pit and the orc saves
    const saved = field();
    saved.r.d20(20);
    const e1 = pick(saved);
    // THEN — prone where it stood, beside the pit
    assert.deepEqual(xy(saved.r.at('orc').pos), { x: 5, y: 5 });
    assert.equal(has(saved.r.at('orc'), 'prone'), true);
    assert.equal(evs(e1, 'Fell').length, 0);
    // WHEN — the same pick, and the save fails
    const failed = field();
    failed.r.d20(1);
    const e2 = pick(failed);
    // THEN — in
    assert.deepEqual(xy(failed.r.at('orc').pos), { x: 6, y: 5 });
    assert.equal(evs(e2, 'Fell').length, 1);
  });

  it('a push that enters nothing hindering rolls nothing: the die is drawn only at the edge of hindering terrain', () => {
    // GIVEN — open floor; a natural 20 waiting on the dice
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(4, 5), initiativeBonus: 10 }),
      monster('orc', { pos: at(5, 5), initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(20);
    // WHEN
    const events = r.do(force('orc', 'hero', 'push', 3));
    // THEN — pushed the whole way; no save, and the d20 is still waiting
    assert.deepEqual(xy(r.at('orc').pos), { x: 8, y: 5 });
    assert.equal(evs(events, 'SaveRolled').length, 0);
    assert.equal(r.rng.queued(), 1);
  });

  it('the save replays: its d20 is the engine\'s, drawn in order (replayEvents rebuilds the same state)', () => {
    // GIVEN — the pit field, from a setup a replay can rebuild
    const setup: EncounterSetup = {
      seed: 42, battlefield: arena(12, 12, { fallDepth: { [key(7, 5)]: 4 } }), objects: [],
      combatants: [pc('hero', { pos: at(4, 5), initiativeBonus: 10 }), monster('orc', { pos: at(5, 5), initiativeBonus: 0, maxHp: 60 })],
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false },
        knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    };
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    // WHEN — a push the orc catches itself from (prone at (6,5)), then another it fails (into the pit)
    r.d20(17);
    r.do(force('orc', 'hero', 'push', 3));
    r.d20(3);
    r.do(force('orc', 'hero', 'push', 1));
    assert.deepEqual(xy(r.at('orc').pos), { x: 7, y: 5 });
    // THEN
    const rep = replayEvents(setup, r.log, r.state.rngLog);
    assert.deepEqual(rep.rejected, []);
    assert.equal(rep.rolls.used, rep.rolls.recorded);
    assert.deepEqual(rep.state, r.state);
  });
});

// ── RC p.211 / p.216: the zones and auras on the way ────────────────────────────

describe('Zones and auras on the way — a forced move enters every square it passes (RC p.211 / p.216)', () => {
  // RULE: a creature that is pulled, pushed or slid into a zone's square enters the zone — forced movement is
  // movement square by square (RC p.211 / p.216, wording from memory), as a walk is (executeMove reads every step).

  const burn: Effect = { kind: 'damage', damage: { flat: 5, type: ['fire'] } };

  /** The hero at (2,5), the orc beside it at (3,5), and the hero's zone over (5,4)–(7,6): `onEnter` lands on an enemy
   *  that enters it. */
  const zoneField = (onEnter: Effect[], opts: { orc?: Parameters<typeof monster>[1]; battlefield?: Battlefield } = {}): Runner => {
    const zone = power({ id: 'pw-zone', name: 'Flame Field', usage: { kind: 'daily' }, keywords: ['zone', 'fire'],
      area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
      effect: [{ kind: 'zone', label: 'Flame Field', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'encounter',
        effects: { onEnter, filter: 'enemy' } }] });
    const r = runner(encounter({ ...(opts.battlefield ? { battlefield: opts.battlefield } : {}), combatants: [
      pc('hero', { pos: at(2, 5), initiativeBonus: 10, powers: [zone] }),
      monster('orc', { pos: at(3, 5), initiativeBonus: 0, maxHp: 60, ...opts.orc }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-zone', origin: { x: 6, y: 5 } });
    return r;
  };

  it('a push THROUGH a zone enters it on the way: the zone\'s "enters" effect lands though the push ends past it', () => {
    // RULE: as above. forcedMove set the creature on its last square and ran afterPositionChange once, so a zone it was
    // carried across was never entered (enterZonesAndAuras read the end square). Fixed (effects.ts forcedMove walks
    // the path: zonesAndAurasAfterStep, the walk's own zone step, on every square it passes).
    // GIVEN — control: a push of 3 that ends inside it burns
    const control = zoneField([burn]);
    control.do(force('orc', 'hero', 'push', 3));
    assert.equal(control.at('orc').hp, 55);
    // WHEN — a push of 5 carries the orc across it to (8,5)
    const r = zoneField([burn]);
    const events = r.do(force('orc', 'hero', 'push', 5));
    // THEN — it entered on the way, once
    assert.deepEqual(xy(r.at('orc').pos), { x: 8, y: 5 });
    assert.equal(evs(events, 'ZoneEntered').length, 1);
    assert.equal(r.at('orc').hp, 55);
  });

  it('an aura on the way: a push past a monster carries the hero into its aura', () => {
    // GIVEN — a brazier at (6,4) whose fire aura 1 burns an enemy that enters it (its squares reach row 5); the orc
    // west of the hero
    const fireAura = { id: 'au-fire', label: 'Fire Aura', radius: 1, effects: { onEnter: [burn], filter: 'enemy' as const } };
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(3, 5), initiativeBonus: 10 }),
      monster('orc', { pos: at(2, 5), initiativeBonus: 0 }),
      monster('brazier', { pos: at(6, 4), initiativeBonus: 0, passives: { auras: [fireAura] } }),
    ] }));
    r.start();
    // WHEN — the orc pushes the hero 5 squares, past the brazier to (8,5), outside the aura
    const events = r.do(force('hero', 'orc', 'push', 5));
    // THEN
    assert.deepEqual(xy(r.at('hero').pos), { x: 8, y: 5 });
    assert.equal(evs(events, 'AuraEntered').length, 1);
    assert.equal(r.at('hero').hp, r.at('hero').maxHp - 5);
  });

  it('an entry effect that RESTRAINS ends the push in the zone (RC Restrained: "can\'t move, even by a pull, a push, or a slide")', () => {
    // GIVEN — the zone restrains an enemy that enters it
    const r = zoneField([{ kind: 'condition', condition: 'restrained', duration: 'saveEnds' }]);
    // WHEN — a push of 5
    const events = r.do(force('orc', 'hero', 'push', 5));
    // THEN — held in the first zone square it reached
    assert.deepEqual(xy(r.at('orc').pos), { x: 5, y: 5 });
    assert.equal(has(r.at('orc'), 'restrained'), true);
    assert.deepEqual(ev(events, 'ForcedMoved').path.map(xy), [{ x: 4, y: 5 }, { x: 5, y: 5 }]);
  });

  it('an entry effect that immobilizes and knocks prone does NOT end it: both can still be pulled, pushed or slid', () => {
    // RULE: Immobilized — "can't move from your space, although you can teleport and can be forced to move by a pull,
    // a push, or a slide"; Prone likewise (RC, wording from memory; a push on an already immobilized or prone creature
    // moves it: gap-movement-forced.test.ts, forced-movement.test.ts). Unlike a walk, which they end.
    // GIVEN — the zone immobilizes an enemy that enters it and knocks it prone
    const r = zoneField([{ kind: 'condition', condition: 'immobilized', duration: 'saveEnds' }, { kind: 'knockProne' }]);
    // WHEN
    r.do(force('orc', 'hero', 'push', 5));
    // THEN — the whole push, and both conditions on it
    assert.deepEqual(xy(r.at('orc').pos), { x: 8, y: 5 });
    assert.equal(has(r.at('orc'), 'immobilized'), true);
    assert.equal(has(r.at('orc'), 'prone'), true);
  });

  it('an entry effect that KILLS ends the push where the creature died', () => {
    // GIVEN — a zone that burns for 30; the orc has 20 hit points
    const r = zoneField([{ kind: 'damage', damage: { flat: 30, type: ['fire'] } }], { orc: { maxHp: 20 } });
    // WHEN
    const events = r.do(force('orc', 'hero', 'push', 5));
    // THEN — dead in the zone's first square, not carried on to (8,5)
    assert.equal(r.at('orc').status.dead, true);
    assert.deepEqual(xy(r.at('orc').pos), { x: 5, y: 5 });
    assert.equal(ev(events, 'ForcedMoved').squares, 2);
  });

  it('through a burning zone to a pit: the zone burns on the way, then the save is made at the pit\'s edge', () => {
    // GIVEN — the burning zone (5,4)–(7,6) and a pit at (8,5) just past it
    const r = zoneField([burn], { battlefield: arena(12, 12, { fallDepth: { [key(8, 5)]: 4 } }) });
    // WHEN — a push of 6, and the orc saves
    r.d20(15);
    const events = r.do(force('orc', 'hero', 'push', 6));
    // THEN — burned, then caught prone at the edge, inside the zone at (7,5)
    const types = events.map(e => e.body.type);
    assert.ok(types.indexOf('ZoneEntered') < types.indexOf('SaveRolled'), types.join(', '));
    assert.equal(r.at('orc').hp, 55);
    assert.deepEqual(xy(r.at('orc').pos), { x: 7, y: 5 });
    assert.equal(has(r.at('orc'), 'prone'), true);
    assert.equal(evs(events, 'Fell').length, 0);
  });

  it('a zone that restrains short of a pit: the push ends in the zone, and no save is rolled for a pit it never reached', () => {
    // GIVEN — the restraining zone and a pit at (8,5) past it; a natural 20 waiting on the dice
    const r = zoneField([{ kind: 'condition', condition: 'restrained', duration: 'saveEnds' }],
      { battlefield: arena(12, 12, { fallDepth: { [key(8, 5)]: 4 } }) });
    r.d20(20);
    // WHEN — a push of 6
    const events = r.do(force('orc', 'hero', 'push', 6));
    // THEN — held at (5,5); no save, the d20 still waiting
    assert.deepEqual(xy(r.at('orc').pos), { x: 5, y: 5 });
    assert.equal(evs(events, 'SaveRolled').length, 0);
    assert.equal(r.rng.queued(), 1);
  });
});

// ── Not the creature's own move ─────────────────────────────────────────────────

describe('Forced movement is not a shift (PHB p.76 Combat Challenge: "adjacent to you and shifts")', () => {
  it('sliding the fighter\'s marked enemy away sets off no Combat Challenge and no opportunity attack', () => {
    // RULE: the interrupt answers a marked enemy beside the fighter that SHIFTS; a slide moves it without it shifting,
    // and forced movement provokes nothing (PHB p.76; RC p.211, wording from memory).
    // GIVEN — the fighter's Combat Challenge mark on the orc beside it; the rogue can slide it
    const d = classFeaturesFor('fighter', 1, ['Combat Challenge'], { abilities: { str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10 } });
    const r = runner(encounter({ combatants: [
      pc('ftr', { pos: at(3, 2), initiativeBonus: 10, className: 'fighter', ...(d.triggers ? { triggers: d.triggers } : {}),
        ...(d.features ? { features: d.features } : {}), powers: [mba(8, '1d8+3'), ...(d.powers ?? [])] }),
      pc('rogue', { pos: at(2, 2), initiativeBonus: 5, className: 'rogue' }),
      monster('orc', { pos: at(4, 2), initiativeBonus: 0, maxHp: 90 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', sourceId: 'ftr', label: 'combatChallenge',
      effect: { kind: 'mark', duration: 'eont', feature: 'combatChallenge', who: 'target' } });
    assert.equal(r.at('orc').marks.markedBy, 'ftr');
    // WHEN — the rogue slides it clear of the fighter
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'rogue', targetId: 'orc',
      effect: { kind: 'forcedMove', move: 'slide', squares: 2, chooser: 'engine', who: 'target' } });
    // THEN — it moved away without shifting: no interrupt, no opportunity attack, no swing from the fighter
    assert.deepEqual(xy(r.at('orc').pos), { x: 6, y: 2 }, 'slid 2 squares clear of the fighter');
    assert.equal(evs(events, 'TriggerFired').filter(t => /Combat Challenge|shifts/i.test(t.label)).length, 0);
    assert.equal(evs(events, 'OATaken').length, 0);
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'ftr').length, 0);
  });
});

// ── Grabs, size, several targets, whose squares ─────────────────────────────────

describe('Grabs, size and several movers', () => {
  it('pushing the GRABBER out of reach ends its grab too', () => {
    // RULE: a grab ends when the grabber and the grabbed creature are no longer within the grabber's reach — either
    // one moved by a pull, push or slide (RC p.243 / PHB p.290, wording from memory).
    // GIVEN — the orc grabs the hero; the wizard stands east of them
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(5, 5), initiativeBonus: 10 }),
      pc('wiz', { pos: at(7, 5), initiativeBonus: 5 }),
      monster('orc', { pos: at(4, 5), initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', sourceId: 'orc', effect: { kind: 'grab', who: 'target' } });
    assert.equal(has(r.at('hero'), 'grabbed'), true, 'the hero starts grabbed');
    // WHEN — the wizard pushes the ORC 2 squares west
    const events = r.do(force('orc', 'wiz', 'push', 2));
    // THEN — the grabber is 3 squares off: the hero is free
    assert.equal(ev(events, 'ForcedMoved').squares, 2);
    assert.equal(has(r.at('hero'), 'grabbed'), false);
    assert.deepEqual(r.at('orc').status.grabbing, []);
  });

  it('no size limit of its own: a Medium hero\'s push moves a Huge giant its full distance', () => {
    // RULE: RC p.211 sets no size limit on forced movement; a card that has one prints it ("if it is no larger than
    // one size category larger than you", Tide of Iron — compiled as that card's own predicate).
    // GIVEN — a Huge giant at (5,4)–(7,6), the hero beside it on the west
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: at(4, 5), initiativeBonus: 10 }),
      monster('giant', { pos: at(5, 4), size: 'huge', initiativeBonus: 0, maxHp: 120 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do(force('giant', 'hero', 'push', 2));
    // THEN — 2 squares, 3 from the hero now
    assert.equal(ev(events, 'ForcedMoved').squares, 2);
    assert.equal(gap(r.at('giant'), r.at('hero')), 3);
  });

  it('a burst that pushes two enemies moves each on its own: one pinned against the wall stays, the other goes', () => {
    // RULE: each target of an area or close power is resolved separately; a push that has no square farther away
    // simply moves the creature no farther (RC p.211, wording from memory).
    const heave = power({ id: 'pw-heave', name: 'Heave', area: { kind: 'closeBurst', size: 1 },
      targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'fort', bonus: 20, kind: 'close' },
      hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }, { kind: 'forcedMove', move: 'push', squares: 2, who: 'target' }] });
    // GIVEN — the hero at (2,5): one orc between it and the west wall, one to its east
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(2, 5), initiativeBonus: 10, powers: [heave] }),
      monster('walled', { pos: at(1, 5), initiativeBonus: 0 }),
      monster('free', { pos: at(3, 5), initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15, 15);
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-heave', targetIds: ['walled', 'free'] });
    // THEN — the attack stands, both were hit; the walled orc stayed, the other went 2
    assert.equal(res.legality.legal, true, res.legality.reasons.join('; '));
    assert.equal(evs(res.events, 'DamageApplied').filter(d => d.amount === 2).length, 2);
    assert.deepEqual(xy(r.at('walled').pos), { x: 1, y: 5 });
    assert.deepEqual(xy(r.at('free').pos), { x: 5, y: 5 });
  });

  it('a slide never carries a creature through its ENEMY\'s square (only an ally\'s, 0.8.318)', () => {
    // RULE: "Clear Path" — forced movement cannot move a target through a space it could not enter by walking, and a
    // creature does not walk through an enemy (RC p.211 / p.201, wording from memory).
    // GIVEN — a one-square corridor: the mage at (3,5), the orc at (5,5), the fighter blocking (6,5)
    const walls = [...rect(1, 4, 10, 4), ...rect(1, 6, 10, 6)];
    const r = runner(encounter({ battlefield: arena(12, 12, { blocked: walls }), combatants: [
      pc('mage', { pos: at(3, 5), initiativeBonus: 10 }),
      pc('ftr', { pos: at(6, 5), initiativeBonus: 5 }),
      monster('orc', { pos: at(5, 5), initiativeBonus: 0 }),
    ], options: { mode: 'table' } }));
    r.start();
    // WHEN — the mage slides the orc 2
    const squares = offered(r.do(force('orc', 'mage', 'slide', 2)));
    // THEN — only (4,5): past the fighter or the mage would be through a hero's square
    assert.deepEqual(squares, [{ x: 4, y: 5 }]);
  });
});
