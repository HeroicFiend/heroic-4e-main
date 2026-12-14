/**
 * Phase 3 correctness pass — readied actions (PLAYABLE-NOTES-PLAN)
 *
 * What the immediate-action lane (phase3-marks.test.ts) left open about a readied action, each case asserting the rule
 * as printed with a control beside it:
 *   1. PHB p.289, Ready an Action (quoted from memory): "If the trigger doesn't occur or you choose to ignore it, you
 *      can't use your readied action, and you take your next turn as normal." The readied action is lost at the start
 *      of the readier's next turn — it never expired, and outlived the fight it was readied in.
 *   2. A readied action is taken as an immediate action when its trigger occurs (phase3-marks), and PHB, Dazed (quoted
 *      from memory): "You can't take immediate actions or opportunity actions." A readier that cannot take one then —
 *      dazed, dominated, stunned, unconscious — lets the trigger pass and keeps the action readied. A dazed readier
 *      took it anyway; a stunned one had it thrown away, its immediate spent.
 *   3. PHB p.268, Immediate Actions (quoted from memory): "If you take an immediate action, you can't take another one
 *      until the start of your next turn." A creature that acts on its owner's turn (a beast, a summon) has the owner's
 *      turn for its own, so a delaying owner's beast gets its immediate back when the delayed turn is taken, as the
 *      owner does — it had it back at the owner's original initiative.
 * What earlier suites pin is cited, not re-tested:
 *   - the trigger vocabulary, and a trigger that has not happened leaving the action readied: verbs.test.ts,
 *     gap-team-turnorder.test.ts
 *   - the readier's move to just before the triggering creature: gap-team-turnorder.test.ts, fix-0.8.317-e2-review.test.ts
 *   - a readied action spends the immediate action, and is lost to one already spent: phase3-marks.test.ts
 *
 *   node --import tsx --test packages/shared/tests/combat/phase3-readied.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import {
  arena, cell, encounter, evs, key, monster, pathTo, pc, power, rect, runner,
  type Command, type EncounterEvent, type PowerDef, type Runner,
} from './harness.js';

// ── helpers ───────────────────────────────────────────────────────────────

const at = (x: number, y: number) => ({ x, y, elev: 0 });

/** The hero's readied card: a ranged shot at an enemy that does not provoke. */
const shot = (): PowerDef => power({
  id: 'pw-shot', name: 'Readied Shot', keywords: ['weapon'],
  area: { kind: 'ranged', range: 10, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
  hit: [{ kind: 'damage', damage: { dice: '1d10+3', type: [] } }],
  noProvoke: true,
});

const ready = (trigger: string, over: Partial<Extract<Command, { type: 'Ready' }>> = {}): Command =>
  ({ type: 'Ready', actorId: 'hero', trigger, powerId: 'pw-shot', ...over } as Command);

/** The hero and two orcs, far apart; `init` sets the order (default: the hero, then orcA, then orcB). */
function field(init: { hero?: number; orcA?: number; orcB?: number } = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: at(2, 2), initiativeBonus: init.hero ?? 10, powers: [shot()] }),
    monster('orcA', { pos: at(8, 2), initiativeBonus: init.orcA ?? 5, maxHp: 90 }),
    monster('orcB', { pos: at(8, 8), initiativeBonus: init.orcB ?? 0, maxHp: 90 }),
  ] }));
  r.start();
  return r;
}

/** A two-square walk that brings the orc no nearer the hero. */
const shuffle = (r: Runner, id: 'orcA' | 'orcB'): EncounterEvent[] => {
  const from = r.at(id).pos;
  r.d20(15); r.die(10, 5);
  return r.do({ type: 'Move', actorId: id, path: pathTo(cell(from.x, from.y), cell(from.x, from.y + 2)), mode: 'walk' });
};
const shotsBy = (events: EncounterEvent[], id: string) => evs(events, 'AttackDeclared').filter(a => a.attackerId === id);
const notes = (events: EncounterEvent[], re: RegExp) => evs(events, 'Note').filter(n => re.test(n.text));

// ── 1. PHB p.289: the readied action lasts until the readier's next turn ──────────────────────────────────────────────

describe('Ready an Action (PHB p.289: "If the trigger doesn\'t occur … you take your next turn as normal")', () => {
  it('a readied action whose trigger never comes is lost at the start of the readier\'s next turn, with a note', () => {
    // GIVEN — the hero readies a shot for an enemy's move; neither orc moves in round 1
    const r = field();
    r.do(ready('enemyMoves'));
    r.endTurn();
    // WHEN — its next turn comes
    const opening = r.untilTurn('hero');
    assert.equal(r.state.round, 2);
    // THEN — the readied action is gone, and the log says why
    assert.equal(r.at('hero').actions.readied, null);
    assert.equal(notes(opening, /Readied Shot is lost — its trigger did not come before hero's next turn/).length, 1);
    // … so the trigger that comes after it sets nothing off
    r.endTurn();
    const late = shuffle(r, 'orcA');
    assert.equal(evs(late, 'ReadiedTriggered').length, 0);
    assert.equal(shotsBy(late, 'hero').length, 0);
  });

  it('negative control: it is held across the round boundary until that turn — a trigger in the next round before it still fires', () => {
    // GIVEN — orcA acts before the hero, orcB after; the hero readies, and orcB does not move
    const r = field({ orcA: 20, hero: 10, orcB: 0 });
    r.untilTurn('hero');
    r.do(ready('enemyMoves'));
    r.untilTurn('orcA');
    assert.equal(r.state.round, 2, 'a new round, the hero\'s next turn not yet come');
    assert.ok(r.at('hero').actions.readied, 'still readied');
    // WHEN — orcA moves
    const events = shuffle(r, 'orcA');
    // THEN
    assert.equal(evs(events, 'ReadiedTriggered').length, 1);
    assert.equal(shotsBy(events, 'hero').length, 1);
    assert.equal(notes(r.log, /is lost/).length, 0);
  });

  it('a readied action does not outlive its fight: the door opened while exploring afterwards sets nothing off', () => {
    // GIVEN — a hall with a guard, and a lair behind a shut door; the hero readies a shot for a door opening
    const wall: string[] = [];
    for (let y = 1; y <= 10; y++) if (y !== 5) wall.push(key(6, y));
    const slay = power({
      id: 'pw-slay', name: 'Slay', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { flat: 40, type: [] } }],
    });
    const r = runner(encounter({
      battlefield: arena(12, 12, {
        blocked: wall,
        doors: [{ id: 'door-lair', cells: [{ x: 6, y: 5 }], state: 'closed', rooms: ['hall', 'lair'] }],
        rooms: [
          { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
          { id: 'lair', cells: rect(7, 1, 10, 10), status: 'held', members: [] },
        ],
      }),
      combatants: [
        pc('hero', { pos: at(2, 5), initiativeBonus: 20, roomId: 'hall', powers: [shot()] }),
        pc('ftr', { pos: at(4, 4), initiativeBonus: 15, roomId: 'hall', powers: [slay] }),
        monster('guard', { pos: at(4, 5), initiativeBonus: 0, maxHp: 30, roomId: 'hall', alerted: true }),
        monster('orc', { pos: at(8, 5), initiativeBonus: 0, maxHp: 80, roomId: 'lair', alerted: false }),
      ],
      options: { exploration: true },
    }));
    r.start();
    r.do(ready('doorOpens'));
    r.endTurn();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ftr', powerId: 'pw-slay', targetIds: ['guard'] });
    assert.equal(r.state.phase, 'exploration', 'the fight is over');
    // THEN — the readied action went with it …
    assert.equal(r.at('hero').actions.readied, null);
    // … and the door opened afterwards is not its trigger
    r.do({ type: 'Move', actorId: 'ftr', path: [cell(5, 5)], mode: 'walk' });
    r.d20(15, 15); r.die(10, 5, 5);
    const open = r.do({ type: 'OpenDoor', actorId: 'ftr', doorId: 'door-lair' });
    assert.equal(evs(open, 'DoorOpened').length, 1);
    assert.equal(evs(open, 'ReadiedTriggered').length, 0);
    assert.equal(shotsBy(open, 'hero').length, 0);
  });
});

// ── 2. A readied action is an immediate action: a readier that cannot take one lets the trigger pass ──────────────────

describe('a readied action is taken as an immediate action (PHB, Dazed: "You can\'t take immediate actions or opportunity actions")', () => {
  /** The hero readies its shot for an enemy's move; on orcA's turn the host puts `condition` on it. */
  function hampered(condition: 'dazed' | 'dominated' | 'stunned' | 'slowed', duration: 'thisTurn' | 'encounter' = 'thisTurn'): Runner {
    const r = field();
    r.do(ready('enemyMoves'));
    r.endTurn();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition, duration } });
    return r;
  }

  for (const condition of ['dazed', 'dominated'] as const) {
    it(`a ${condition} readier lets the trigger pass — nothing taken, no immediate spent — and the next trigger, once it recovers, sets it off`, () => {
      // GIVEN — the hero is ${condition} until the end of orcA's turn
      const r = hampered(condition);
      // WHEN — orcA moves
      const events = shuffle(r, 'orcA');
      // THEN — no readied action, and the log says why
      assert.equal(evs(events, 'ReadiedTriggered').length, 0);
      assert.equal(shotsBy(events, 'hero').length, 0);
      assert.equal(r.at('hero').actions.immediateUsedRound, null, 'no immediate action taken');
      assert.ok(r.at('hero').actions.readied, 'still readied');
      assert.equal(notes(events, new RegExp(`readied Readied Shot is not taken — hero is ${condition}; it stays readied`)).length, 1);
      // … and with the condition gone at the end of orcA's turn, orcB's move — before the hero's turn — sets it off
      r.endTurn();
      assert.equal(r.at('hero').conditions.length, 0, 'recovered');
      const later = shuffle(r, 'orcB');
      assert.equal(evs(later, 'ReadiedTriggered').length, 1);
      assert.equal(shotsBy(later, 'hero').length, 1);
      assert.equal(r.at('hero').actions.immediateUsedRound, r.state.round, 'taken as the immediate action');
    });
  }

  it('a stunned readier keeps the action readied — not thrown away with its immediate spent — until its next turn', () => {
    // GIVEN — the hero is stunned for the rest of the fight
    const r = hampered('stunned', 'encounter');
    // WHEN — both orcs move before the hero's next turn
    const first = shuffle(r, 'orcA');
    r.endTurn();
    const second = shuffle(r, 'orcB');
    // THEN — both triggers pass, and the immediate action is untouched …
    for (const events of [first, second]) {
      assert.equal(evs(events, 'ReadiedTriggered').length, 0);
      assert.equal(shotsBy(events, 'hero').length, 0);
      assert.equal(notes(events, /readied Readied Shot is not taken — hero is stunned and cannot act; it stays readied/).length, 1);
    }
    assert.equal(r.at('hero').actions.immediateUsedRound, null);
    assert.ok(r.at('hero').actions.readied, 'still readied');
    // … until the hero's next turn, where it is lost (PHB p.289)
    const opening = r.untilTurn('hero');
    assert.equal(r.at('hero').actions.readied, null);
    assert.equal(notes(opening, /Readied Shot is lost/).length, 1);
  });

  it('negative control: a readier that is only slowed still takes it — the gate is the immediate action\'s, not any condition', () => {
    const r = hampered('slowed');
    const events = shuffle(r, 'orcA');
    assert.equal(evs(events, 'ReadiedTriggered').length, 1);
    assert.equal(shotsBy(events, 'hero').length, 1);
    assert.equal(r.at('hero').actions.immediateUsedRound, r.state.round);
    assert.equal(notes(events, /is not taken/).length, 0);
  });

  it('a dazed readier\'s "an enemy comes into my reach" is not set off by the door that lets the enemy in either', () => {
    // GIVEN — the 0.8.319 doorway (fix-0.8.319-delve-hotfix.test.ts, whose undazed readier fires): Grabby readied beside
    // a shut door with the Kestrekel just beyond it, and dazed on the Kestrekel's turn
    const walls: Array<{ a: { x: number; y: number }; b: { x: number; y: number } }> = [];
    for (let y = 0; y < 12; y++) if (y !== 5) walls.push({ a: { x: 5, y }, b: { x: 6, y } });
    const r = runner(encounter({
      battlefield: arena(12, 12, { walls, doors: [{ id: 'door', cells: [], edge: { a: { x: 5, y: 5 }, b: { x: 6, y: 5 } }, state: 'closed' }] }),
      combatants: [
        pc('grabby', { pos: at(5, 5), initiativeBonus: 20, powers: [shot()] }),
        monster('kes', { pos: at(6, 5), initiativeBonus: 10, maxHp: 200 }),
      ],
    }));
    r.start();
    r.do({ type: 'Ready', actorId: 'grabby', trigger: 'enemyEntersReach', powerId: 'pw-shot' } as Command);
    r.endTurn();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'grabby', effect: { kind: 'condition', condition: 'dazed', duration: 'thisTurn' } });
    // WHEN — the Kestrekel opens the door
    r.d20(15); r.die(10, 5);
    const open = r.do({ type: 'OpenDoor', actorId: 'kes', doorId: 'door' });
    // THEN
    assert.equal(evs(open, 'DoorOpened').length, 1);
    assert.equal(evs(open, 'ReadiedTriggered').length, 0);
    assert.equal(shotsBy(open, 'grabby').length, 0);
    assert.ok(r.at('grabby').actions.readied, 'still readied');
    assert.equal(notes(open, /readied Readied Shot is not taken — grabby is dazed/).length, 1);
  });
});

// ── 3. PHB p.268: a companion's immediate comes back with its owner's turn — the one actually taken ───────────────────

describe('a creature that acts on its owner\'s turn gets its immediate back when that turn is taken, not when its initiative comes up (PHB p.268)', () => {
  /** An immediate reaction to an enemy's attack — "+1 temporary hit point" — the beast's spent-or-not probe. */
  const snap = (): PowerDef => power({
    id: 'pw-snap', name: 'Snap', kind: 'utility', action: 'immediateReaction', usage: { kind: 'atWill' },
    area: { kind: 'personal' } as never, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'heal', tempHp: 1, who: 'self' }],
    trigger: { when: 'attacked', who: 'enemy', then: { effects: [{ kind: 'heal', tempHp: 1, who: 'self' }] }, actionCost: 'immediateReaction', label: 'Snap', auto: true },
  });
  /** orcA acts before the ranger, orcB after, both beside the ranger's beast (which acts on the ranger's turn); a
   *  cleric, when asked for, acts last. */
  function kennel(withCleric = false): Runner {
    const r = runner(encounter({ combatants: [
      monster('orcA', { pos: at(4, 2), initiativeBonus: 20, maxHp: 90 }),
      pc('ranger', { pos: at(2, 5), initiativeBonus: 10 }),
      monster('beast', { side: 'party', controller: 'host', ownerId: 'ranger', companion: { kind: 'beast', acts: 'ownersTurn' } as never, pos: at(4, 3), maxHp: 60, powers: [snap()] }),
      monster('orcB', { pos: at(5, 3), initiativeBonus: 0, maxHp: 90 }),
      ...(withCleric ? [pc('cleric', { pos: at(2, 8), initiativeBonus: -5 })] : []),
    ] }));
    r.start();
    return r;
  }
  const bite = (r: Runner, orc: 'orcA' | 'orcB'): EncounterEvent[] => {
    r.d20(15); r.die(8, 4);
    return r.do({ type: 'Attack', actorId: orc, powerId: r.at(orc).powers[0].def.id, targetIds: ['beast'] });
  };
  const snaps = (events: EncounterEvent[]) => evs(events, 'TriggerFired').filter(t => t.label === 'Snap').length;

  it('the beast of a delaying ranger answers nothing more until the ranger takes the delayed turn', () => {
    // GIVEN — round 1: orcB's swing, after the ranger's turn, takes the beast's immediate
    const r = kennel();
    r.untilTurn('orcB');
    assert.equal(snaps(bite(r, 'orcB')), 1);
    // … round 2: the ranger's initiative comes up and it delays
    r.untilTurn('ranger');
    r.do({ type: 'Delay', actorId: 'ranger' });
    // WHEN — orcB swings at the beast while the ranger waits
    assert.equal(r.turn(), 'orcB');
    const waiting = bite(r, 'orcB');
    // THEN — still spent: the beast's turn is the ranger's, and it has not been taken …
    assert.equal(snaps(waiting), 0);
    assert.equal(r.at('beast').actions.immediateUsedRound, 1);
    // … and given back when the ranger steps in and takes it
    r.do({ type: 'ResumeDelayed', actorId: 'ranger' });
    assert.equal(r.turn(), 'ranger');
    assert.equal(r.at('beast').actions.immediateUsedRound, null);
  });

  it('negative control: without the delay the ranger\'s turn gives it back — orcB\'s round-2 swing is answered again', () => {
    const r = kennel();
    r.untilTurn('orcB');
    assert.equal(snaps(bite(r, 'orcB')), 1);
    r.untilTurn('orcA');
    assert.equal(snaps(bite(r, 'orcA')), 0, 'round 2, before the ranger\'s turn: still spent');
    r.untilTurn('orcB');
    assert.equal(snaps(bite(r, 'orcB')), 1);
  });

  it('negative control: a beast that has not spent its immediate keeps it while the ranger delays', () => {
    const r = kennel();
    r.untilTurn('ranger');
    r.do({ type: 'Delay', actorId: 'ranger' });
    assert.equal(r.turn(), 'orcB');
    assert.equal(snaps(bite(r, 'orcB')), 1);
  });

  it('the turn a resumed delayer steps in front of is put off for its beast too: the immediate waits for that turn', () => {
    // GIVEN — round 1: orcB's swing takes the beast's immediate; the cleric, last, delays into round 2
    const r = kennel(true);
    r.untilTurn('orcB');
    assert.equal(snaps(bite(r, 'orcB')), 1);
    r.untilTurn('cleric');
    r.do({ type: 'Delay', actorId: 'cleric' });
    r.untilTurn('ranger');
    assert.equal(r.at('beast').actions.immediateUsedRound, null, 'the ranger\'s turn came up');
    // WHEN — the cleric steps in before the ranger
    r.do({ type: 'ResumeDelayed', actorId: 'cleric' });
    // THEN — the ranger's turn is put off, and with it the beast's immediate …
    assert.equal(r.turn(), 'cleric');
    assert.equal(r.at('beast').actions.immediateUsedRound, 1);
    // … which comes back when the ranger's turn is taken, after the cleric's
    r.endTurn();
    assert.equal(r.turn(), 'ranger');
    assert.equal(r.at('beast').actions.immediateUsedRound, null);
  });
});
