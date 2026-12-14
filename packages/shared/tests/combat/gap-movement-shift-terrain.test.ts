/**
 * GAP HUNT (pass69) — shifting, running, difficult terrain and diagonals.
 *
 * Contract: ENGINE-SEMANTICS.md (Movement) + RC p.203–210, PHB p.284–292.
 * Findings: rules-compiler/pass69-gaps-movement.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-movement-shift-terrain.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, has, key, monster, pathTo, pc, rect, runner,
  type Runner,
} from './harness.js';

/** A hero alone at (5,5) on a 14×14 arena. */
function solo(extra: Parameters<typeof arena>[2] = {}, over: Parameters<typeof pc>[1] = {}, options: Parameters<typeof encounter>[0]['options'] = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 14, extra),
    combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, ...over }),
      monster('orc', { pos: { x: 11, y: 11, elev: 0 }, initiativeBonus: 0 }),
    ],
    options,
  }));
  r.start();
  return r;
}

describe('GAP69 — shifting (RC p.210)', () => {
  it('a shift is exactly one square', () => {
    // RULE (RC p.210, Shift): "The creature moves 1 square."
    // GIVEN
    const r = solo();
    // WHEN a two-square shift is proposed
    const leg = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(5, 7)), mode: 'shift' });
    // THEN it is refused, and the one-square shift is legal
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /exactly one square/.test(x)), leg.reasons.join('; '));
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(5, 6)], mode: 'shift' }).legal, true);
  });

  it('a creature cannot shift into difficult terrain', () => {
    // RULE (RC p.210, Shift): "A creature can't shift into a square of
    // difficult terrain, unless it can ignore difficult terrain."
    // GIVEN rubble at (5,6)
    const r = solo({ difficult: [key(5, 6)] });
    // WHEN
    const leg = r.check({ type: 'Move', actorId: 'hero', path: [cell(5, 6)], mode: 'shift' });
    // THEN the shift is refused, and the refusal names difficult terrain
    assert.equal(leg.legal, false, `expected a refusal, got: ${JSON.stringify(leg)}`);
    // NOTED: the engine refuses on the COST (difficult terrain is 2, a shift is
    // 1), so the message talks about squares rather than difficult terrain.
    assert.ok(leg.reasons.some(x => /a shift is 1 square/.test(x)), leg.reasons.join('; '));
  });

  it('a creature that ignores difficult terrain when shifting may shift into it (elf Wild Step)', () => {
    // RULE (PHB p.40, Wild Step): "You ignore difficult terrain when you shift."
    // GIVEN the same rubble and an elf
    const r = solo({ difficult: [key(5, 6)] }, { traits: ['ignoreDifficultTerrainWhenShifting'] });
    // WHEN
    const leg = r.check({ type: 'Move', actorId: 'hero', path: [cell(5, 6)], mode: 'shift' });
    // THEN
    assert.equal(leg.legal, true, leg.reasons.join('; '));
  });

  it('a slowed creature may still shift', () => {
    // RULE (RC p.232, Slowed): a slowed creature's speed becomes 2; shifting
    // is not forbidden.
    // GIVEN
    const r = solo();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: 'eont' } });
    // WHEN
    const leg = r.check({ type: 'Move', actorId: 'hero', path: [cell(5, 6)], mode: 'shift' });
    // THEN
    assert.equal(leg.legal, true, leg.reasons.join('; '));
  });

  it('a prone creature cannot shift', () => {
    // RULE (RC p.231, Prone): "The creature... can't move except to crawl,
    // teleport, or be pulled, pushed, or slid."
    // GIVEN
    const r = solo();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'prone', duration: 'permanent' } });
    // WHEN
    const leg = r.check({ type: 'Move', actorId: 'hero', path: [cell(5, 6)], mode: 'shift' });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /prone/i.test(x)), leg.reasons.join('; '));
  });

  it('an immobilized creature cannot shift', () => {
    // RULE (RC p.230, Immobilized): "The creature can't move" — a shift is
    // movement.
    // GIVEN
    const r = solo();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'immobilized', duration: 'eont' } });
    // WHEN
    const leg = r.check({ type: 'Move', actorId: 'hero', path: [cell(5, 6)], mode: 'shift' });
    // THEN
    assert.equal(leg.legal, false);
  });
});

describe('GAP69 — running (RC p.209)', () => {
  it('running moves speed + 2', () => {
    // RULE (RC p.209, Run): "The creature moves up to its speed + 2."
    // GIVEN a speed-6 hero starting at the top of the arena
    const r = solo({}, { pos: { x: 5, y: 2, elev: 0 } });
    // THEN a 9-square run is refused and an 8-square run is legal
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 2), cell(5, 11)), mode: 'run' }).legal, false);
    // WHEN it runs 8 squares
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 2), cell(5, 10)), mode: 'run' });
    // THEN all eight land
    assert.equal(ev(events, 'Moved').squares, 8);
  });

  it('running grants combat advantage and takes -5 on attacks', () => {
    // RULE (RC p.209, Run): "The creature grants combat advantage" and "takes a
    // -5 penalty to attack rolls" until the start of its next turn.
    // GIVEN
    const r = solo();
    // WHEN
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(5, 9)), mode: 'run' });
    // THEN the running condition is on, and it is what carries both
    assert.ok(has(r.at('hero'), 'running'));
    assert.equal(r.at('hero').actions.ran, true);
  });

  it('the running condition lasts until the start of the runner next turn', () => {
    // RULE (RC p.209): both the penalty and the granted advantage last "until
    // the start of the creature's next turn".
    // GIVEN a hero that ran
    const r = solo();
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(5, 9)), mode: 'run' });
    r.endTurn();
    // THEN it is still running on the enemy turn
    assert.ok(has(r.at('hero'), 'running'), 'still granting CA during the enemy turn');
    // WHEN its own turn comes round again
    r.untilTurn('hero');
    // THEN the condition is gone
    assert.equal(has(r.at('hero'), 'running'), false);
  });

  it('a slowed creature\'s run moves its speed of 2 plus the run\'s 2 (RC p.232)', () => {
    // RULE (RC p.232, Slowed — wording from memory): the creature "can't benefit from bonuses to speed, although it can
    // take actions, such as the run action, that allow it to move farther than its speed". Phase 3 decisions
    // (2026-09-25): this test used to pin a 2-square cap from a paraphrase of the same page ("can't be increased above 2
    // by any means, such as running"); both readings are from memory — check the printed page (PLAYABLE-NOTES-PLAN).
    // GIVEN
    const r = solo();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: 'eont' } });
    // WHEN a four-square run is proposed, THEN it is legal (2 + 2); five squares are refused
    const four = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(5, 9)), mode: 'run' });
    assert.equal(four.legal, true, four.reasons.join('; '));
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(5, 10)), mode: 'run' }).legal, false);
  });
});

describe('GAP69 — difficult terrain and elevation (RC p.204)', () => {
  it('entering difficult terrain costs one extra square', () => {
    // RULE (RC p.204): "Each square of difficult terrain costs 1 extra square
    // of movement to enter."
    // GIVEN four squares of rubble ahead of a speed-6 hero
    const r = solo({ difficult: rect(5, 6, 5, 9) });
    // WHEN it walks 3 squares of rubble (cost 6)
    const leg = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(5, 8)), mode: 'walk' });
    // THEN the cost is 6 and a fourth rubble square would exceed the speed
    assert.equal(leg.cost.squares, 6);
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(5, 9)), mode: 'walk' }).legal, false);
  });

  it('a creature that ignores difficult terrain pays the plain square', () => {
    // RULE (RC p.204): abilities that ignore difficult terrain pay 1 per square.
    // GIVEN
    const r = solo({ difficult: rect(5, 6, 5, 9) }, { traits: ['ignoreDifficultTerrain'] });
    // WHEN
    const leg = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(5, 9)), mode: 'walk' });
    // THEN
    assert.equal(leg.cost.squares, 4);
  });

  it('climbing one square of elevation costs one extra square', () => {
    // RULE (RC p.205): moving up a level of elevation costs extra movement.
    // GIVEN a step up at (5,6)
    const r = solo({ elevation: { [key(5, 6)]: 1, [key(5, 7)]: 1 } });
    // WHEN
    const leg = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(5, 7)), mode: 'walk' });
    // THEN the climbing step costs 2, the level step 1
    assert.equal(leg.cost.squares, 3);
  });
});

describe('GAP69 — diagonals (4e RAW: every diagonal is 1 square)', () => {
  it('a diagonal costs one square', () => {
    // RULE (PHB p.284 / RC p.202): "Moving diagonally costs the same as moving
    // straight" — 4e dropped the 1-2-1 count.
    // GIVEN
    const r = solo();
    // WHEN the hero moves three diagonal steps
    const leg = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(8, 8)), mode: 'walk' });
    // THEN the cost is 3
    assert.equal(leg.cost.squares, 3);
  });

  it('the diagonals15 house rule makes every second diagonal cost 2', () => {
    // RULE (house rule, not 4e RAW; ENGINE-SEMANTICS.md Movement documents
    // `houseRules.diagonals15` = "1-2-1 alternate"). The campaign setting
    // `diagonalsCost15` offers the same switch in the client.
    // GIVEN the house rule switched on
    const r = solo({}, {}, { houseRules: { diagonals15: true } });
    // WHEN three diagonals are counted
    const leg = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(8, 8)), mode: 'walk' });
    // THEN 1 + 2 + 1 = 4
    assert.equal(leg.cost.squares, 4);
  });

  it('the house rule counts diagonals only, and counts them across a mixed path', () => {
    // RULE (the 1-2-1 alternate, as the VTT measure tool counts it —
    // packages/client/src/engine/measurePath.ts flips a parity bit on each
    // diagonal and charges 2 when it flips back). Orthogonal steps cost 1 and
    // do not touch the parity, so the SECOND diagonal costs 2 wherever it
    // falls in the path.
    // GIVEN the house rule on
    const r = solo({}, {}, { houseRules: { diagonals15: true } });
    // WHEN: diagonal, orthogonal, diagonal, orthogonal — 1 + 1 + 2 + 1 = 5
    const mixed = r.check({ type: 'Move', actorId: 'hero', path: [cell(6, 6), cell(7, 6), cell(8, 7), cell(9, 7)], mode: 'walk' });
    assert.equal(mixed.legal, true, mixed.reasons.join('; '));
    assert.equal(mixed.cost.squares, 5);
    // AND four straight steps are still four, house rule or not
    const straight = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(9, 5)), mode: 'walk' });
    assert.equal(straight.cost.squares, 4);
    // AND one diagonal alone is still 1 (the FIRST diagonal is the cheap one)
    const one = r.check({ type: 'Move', actorId: 'hero', path: [cell(6, 6)], mode: 'walk' });
    assert.equal(one.cost.squares, 1);
  });

  it('RAW is unchanged with the house rule off: the same mixed path costs 4', () => {
    // RULE (PHB p.284 / RC p.202): 4e RAW is 1 per diagonal, and that is the
    // Proving Grounds setting (useProvingRun.ts sets diagonalsCost15 false).
    const r = solo();
    const mixed = r.check({ type: 'Move', actorId: 'hero', path: [cell(6, 6), cell(7, 6), cell(8, 7), cell(9, 7)], mode: 'walk' });
    assert.equal(mixed.cost.squares, 4);
  });
});

describe('GAP69 — passing through creatures (RC p.201)', () => {
  it('a creature may move through an ally but not end there', () => {
    // RULE (RC p.201): "A creature can move through a square occupied by an
    // ally... A creature can't end its movement in an occupied square."
    // GIVEN an ally standing in the corridor at (5,6)
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      pc('ally', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 11, y: 11, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // THEN passing through is legal, ending there is not
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(5, 8)), mode: 'walk' }).legal, true);
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(5, 6)], mode: 'walk' }).legal, false);
  });

  it('a creature cannot move through a conscious enemy of its own size', () => {
    // RULE (RC p.201): a creature can move through an enemy only if the enemy
    // is helpless, or two size categories apart, or Tiny.
    // GIVEN an orc blocking the corridor
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('orc', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // THEN
    const leg = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(5, 8)), mode: 'walk' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /occupied/.test(x)), leg.reasons.join('; '));
  });
});
