/**
 * 0.8.314 — report #6: "the fighter's (Glint) opportunity attack should have prevented the blackscale
 * bruiser's movement." (room 3 round 3: Glint's opportunity attack HIT for 8, and the
 * Blackscale Bruiser walked its four squares anyway; the log never carries the "stops … in its tracks" note.)
 *
 * Root cause: Combat Superiority's stop was only ever read on the OA the engine resolves ITSELF, inside
 * `executeMove`. A seated player answers an opportunity-attack WINDOW instead — the move suspends, the seat
 * sends TakeOA, and `resolveOpportunityDecision` called `takeOpportunityAttack` and threw its `{ stopped }`
 * away before calling `resumeMove`. Every delve runs with `autoPlayerReactions: false`, so the feature had
 * never stopped a thing at a real table.
 *
 * PHB (Fighter, Combat Superiority): "…the target's movement stops. If the target has any movement remaining,
 * it loses it." — so the unspent squares do not come back for a second try in the same action either.
 *
 * Contract: ENGINE-SEMANTICS.md (Opportunity attacks / Combat Superiority) — the stop now applies whoever
 * resolved the window.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.314-oa-stops-movement.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, ev, evs, monster, pathTo, pc, power, runner, type Runner } from './harness.js';
import type { TriggerDef } from '../../src/combat/types.js';

/** Glint, a seated fighter with Combat Superiority, beside a monster about to walk off. */
function seatedFighter(features: string[] = ['combatSuperiority']): Runner {
  const r = runner(encounter({
    combatants: [
      monster('bruiser', { name: 'Blackscale Bruiser', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6, maxHp: 90 }),
      pc('glint', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', features }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  return r;
}

const walkOff = pathTo(cell(3, 2), cell(6, 2));

describe("0.8.314 — a fighter's opportunity attack stops the move it interrupts (report #6)", () => {
  it('the seat carries the feature the sheet compiles', () => {
    assert.equal(seatedFighter().at('glint').passives.features.includes('combatSuperiority'), true);
  });

  it('a hit taken through the seat\'s window ends the walk where it stood', () => {
    // GIVEN a monster leaving the square next to Glint — the move suspends on Glint's window
    const r = seatedFighter();
    const opened = ev(r.do({ type: 'Move', actorId: 'bruiser', path: walkOff, mode: 'walk' }), 'DecisionOpened');
    assert.equal(r.state.suspended?.kind, 'move');
    // WHEN Glint takes the opportunity attack and hits
    r.d20(19);
    const events = r.do({ type: 'TakeOA', actorId: 'glint', decisionId: opened.decision.id });
    // THEN the move is over: the bruiser never reaches (6,2)
    assert.equal(ev(events, 'OATaken').attackerId, 'glint');
    assert.equal(ev(events, 'Moved').interrupted, true);
    assert.deepEqual(r.at('bruiser').pos, { x: 3, y: 2, elev: 0 }, 'stopped in the square it was leaving');
    // AND the squares it did not walk are lost, not banked for a second run at it this action
    assert.equal(r.at('bruiser').actions.moveInProgress, null);
  });

  it('a miss still lets the move run its course', () => {
    const r = seatedFighter();
    const opened = ev(r.do({ type: 'Move', actorId: 'bruiser', path: walkOff, mode: 'walk' }), 'DecisionOpened');
    r.d20(2);
    const events = r.do({ type: 'TakeOA', actorId: 'glint', decisionId: opened.decision.id });
    assert.equal(ev(events, 'Moved').interrupted ?? false, false);
    assert.deepEqual(r.at('bruiser').pos, { x: 6, y: 2, elev: 0 });
  });

  it('a seat without Combat Superiority hits and the move carries on, as it always has', () => {
    const r = seatedFighter([]);
    const opened = ev(r.do({ type: 'Move', actorId: 'bruiser', path: walkOff, mode: 'walk' }), 'DecisionOpened');
    r.d20(19);
    const events = r.do({ type: 'TakeOA', actorId: 'glint', decisionId: opened.decision.id });
    assert.equal(ev(events, 'Moved').interrupted ?? false, false);
    assert.deepEqual(r.at('bruiser').pos, { x: 6, y: 2, elev: 0 });
  });

  it('the window\'s default answer stops the move too — a seat that steps away is not a reprieve', () => {
    const r = seatedFighter();
    const opened = ev(r.do({ type: 'Move', actorId: 'bruiser', path: walkOff, mode: 'walk' }), 'DecisionOpened');
    r.d20(19);
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: opened.decision.id, choice: 'default' });
    assert.deepEqual(r.at('bruiser').pos, { x: 3, y: 2, elev: 0 });
  });

  it('declining the window leaves the move alone', () => {
    const r = seatedFighter();
    const opened = ev(r.do({ type: 'Move', actorId: 'bruiser', path: walkOff, mode: 'walk' }), 'DecisionOpened');
    const events = r.do({ type: 'DeclineOA', actorId: 'glint', decisionId: opened.decision.id });
    assert.equal(ev(events, 'Moved').interrupted ?? false, false);
    assert.deepEqual(r.at('bruiser').pos, { x: 6, y: 2, elev: 0 });
  });

  it('a charge is a walk: the same hit ends it before the charger arrives', () => {
    // The bruiser's report was a CHARGE ("Blackscale Bruiser charges Draemond!"), which moves and then swings.
    const r = runner(encounter({
      combatants: [
        monster('bruiser', { name: 'Blackscale Bruiser', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6, maxHp: 90 }),
        pc('glint', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', features: ['combatSuperiority'] }),
        pc('draemond', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u2', features: [] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    const opened = ev(r.do({ type: 'Charge', actorId: 'bruiser', targetId: 'draemond', path: pathTo(cell(3, 2), cell(7, 2)) }), 'DecisionOpened');
    r.d20(19);
    r.do({ type: 'TakeOA', actorId: 'glint', decisionId: opened.decision.id });
    assert.deepEqual(r.at('bruiser').pos, { x: 3, y: 2, elev: 0 }, 'the charger never crossed the room');
  });
});

// ── Review round: the opportunity attack that pauses for a window of its own ──

describe('0.8.314 — the verdict survives an opportunity attack that pauses (review round)', () => {
  /** Power Strike: the FIGHTER's own free action on a hit, which parks its opportunity attack mid-swing.
   *  (The mover's own interrupts cannot do it — nobody takes an immediate action on their own turn.) */
  const POWER_STRIKE: TriggerDef = {
    when: 'hit', who: 'self', actionCost: 'free', label: 'Power Strike', filter: { weaponOnly: true, oncePerRound: true },
    then: { extraDamage: { weaponDice: 1 } },
  };

  it('a ranged-provoked opportunity attack announces no stop — it interrupted no movement', () => {
    // Review round: the note fired on every window the seat answered, so a fighter who shot at an archer
    // standing next to it read "stops Archer in its tracks" while the archer had not moved a square.
    const r = runner(encounter({
      combatants: [
        pc('archer', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u2', side: 'enemy', defenses: { ac: 14, fort: 16, ref: 13, will: 12 }, features: [], powers: [power({ id: 'pw-shot', name: 'Longbow Shot', action: 'standard', usage: { kind: 'atWill' }, area: { kind: 'ranged', range: 20, long: 40 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 8, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { dice: '1d10+4', type: [] } }] })] }),
        pc('glint', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', features: ['combatSuperiority'] }),
        monster('target', { pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: -10, maxHp: 90 }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    const opened = evs(r.do({ type: 'Attack', actorId: 'archer', powerId: 'pw-shot', targetIds: ['target'] }), 'DecisionOpened')
      .map(e => e.decision).find(d => d.kind === 'opportunityAttack');
    assert.ok(opened, 'shooting beside an enemy provokes');
    assert.equal(opened.provokedBy, 'ranged');
    r.d20(19);
    const taken = r.do({ type: 'TakeOA', actorId: 'glint', decisionId: opened.id });
    const notes = taken.map(e => e.body).filter((b): b is Extract<typeof b, { type: 'Note' }> => b.type === 'Note');
    assert.equal(notes.some(n => /stops .* in its tracks/.test(n.text)), false,
      `nothing was moving: ${JSON.stringify(notes.map(n => n.text))}`);
    assert.deepEqual({ x: r.at('archer').pos.x, y: r.at('archer').pos.y }, { x: 3, y: 2 });
  });

  it('the move still ends when the opportunity attack finishes a command later', () => {
    // `takeOpportunityAttack` returns `paused` long before the roll lands, so it has no verdict to report and
    // `resumeAttack` used to resume the move as if nothing had hit it. The verdict rides the suspended move
    // frame now, and `resumeAttack` stamps it when the swing turns out to have been an opportunity attack.
    const r = runner(encounter({
      combatants: [
        pc('rogue', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u2', side: 'enemy', defenses: { ac: 14, fort: 16, ref: 13, will: 12 }, features: [] }),
        pc('glint', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', features: ['combatSuperiority'], triggers: [POWER_STRIKE] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    const oaWindow = ev(r.do({ type: 'Move', actorId: 'rogue', path: walkOff, mode: 'walk' }), 'DecisionOpened');
    assert.equal(oaWindow.decision.kind, 'opportunityAttack');
    r.d20(19);
    const taken = r.do({ type: 'TakeOA', actorId: 'glint', decisionId: oaWindow.decision.id });
    const window2 = evs(taken, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'attackHit');
    assert.ok(window2, `the swing parks behind its own window: ${JSON.stringify(taken.map(e => e.body.type))}`);
    assert.equal(r.state.suspended?.kind, 'attack', 'the move is parked behind the paused attack');
    assert.deepEqual({ x: r.at('rogue').pos.x, y: r.at('rogue').pos.y }, { x: 3, y: 2 }, 'nothing moved while the window stood open');
    // WHEN the fighter answers, the swing completes — and Combat Superiority ends the walk with it.
    r.do({ type: 'ResolveDecision', actorId: 'glint', decisionId: window2.id, choice: 'none' });
    assert.equal(r.state.suspended, null);
    assert.deepEqual({ x: r.at('rogue').pos.x, y: r.at('rogue').pos.y }, { x: 3, y: 2 },
      'the walk ended in the square it was leaving, not three squares down the corridor');
    assert.equal(r.at('rogue').actions.moveInProgress, null, 'and the squares it did not walk are lost');
  });
});
