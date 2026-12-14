/**
 * 0.8.353 (lane T-LOE2) — T-LOE's and O-SIGHT-OA's / O-CONJ-C's leftovers (OWED-0.8.351-after.md):
 *
 *  1. A walk after an interrupt re-checks the squares still ahead (T-LOE's side finding, a user's run QVAdTFMA: the Drow
 *     Scout's opportunity attack shifted it INTO Battlebrain's planned path, and the walk went through its square — RC p.201).
 *  2. Combat Agility's own shift: offered when a square of it lets the attack follow, refused with the card's reason when none.
 *  3. Melee line of effect on corner lines like sight (RC: from any corner of the attacker's space to any part of the
 *     target's): a user's 2SBds7wn geometry, the thin-wall cases.
 *  4. Windows: a seat's window on a stand-up and on a teleport's departure parks it; a declined seat is asked once per move
 *     unless it ticks "ask me again this move".
 *  5. "Teleports into or out of" (Rust Monster Nightmare) — answered on the departure as well as the arrival (O-CONJ-C's
 *     o-conj-c-1105-heads rows), and a SEAT's departure head parks the teleport (item 4 rows below).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-loe2-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, mba, monster, monsterAttack, pc, power, runner, type Runner } from './harness.js';
import type { Battlefield, Command, Decision, PowerDef, TriggerDef } from '../../src/combat/index.js';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { buildTerrain, combatantsSee, hasLineOfEffect } from '../../src/combat/geometry.js';
import { meleeCentreLine, meleeLineOfEffect, meleeOnlyAroundCorner } from '../../src/combat/meleeLine.js';
import { recheckSteps } from '../../src/combat/engine/walkRecheck.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { propose } from '../../src/combat/engine.js';

const FIGHTER = { str: 18, con: 12, dex: 12, int: 10, wis: 12, cha: 8 };

/** Combat Agility as the compendium prints it (prod entry af84e350-…, ID_FMP_POWER_10469, re-read 2026-11-06). */
const CA_FIELDS: Record<string, string> = {
  ' Hit': '1[W] + Strength modifier damage, and you knock the target prone.\rLevel 21: 2[W] + Strength modifier damage.',
  'Effect': 'After the triggering enemy completes the action, you shift a number of squares equal to your Dexterity modifier. You must end the shift closer to the target than you were when you began the shift. Then make the following attack.',
  ' Attack': 'Strength vs. AC',
  ' Target': 'The triggering enemy',
  'Trigger': 'An enemy adjacent to you takes an action that provokes an opportunity attack',
};
function combatAgility(abilities = FIGHTER): PowerDef {
  const input = {
    id: 'pw-ca', name: 'Combat Agility', usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Opportunity Action',
    attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'], className: 'Fighter', level: 1,
    target: null, attackLine: null, hitLine: null, missLine: null, effectLine: CA_FIELDS['Effect'], triggerLine: CA_FIELDS['Trigger'],
    specialLine: null, requirementLine: null, sustainLine: null,
    computedAttackBonus: 8, computedDamageExpression: null, targetDefense: null, type: 'Attack',
    ...stageLinesFrom(CA_FIELDS),
  } as PcPowerInput;
  return { ...compilePcPower(input, { level: 1, abilities, weaponDieExpr: '1d8' }).def, id: 'pw-ca' };
}

// ── The reported room (T-LOE's, from the seed's map in x 29–36, y 26–31, shifted by (-27, -24)) ─────────────────────
type Wall = { a: { x: number; y: number }; b: { x: number; y: number } };
const w = (ax: number, ay: number, bx: number, by: number): Wall => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
const ROOM_WALLS: Wall[] = [
  w(5, 2, 5, 3), w(4, 3, 4, 4), w(3, 4, 3, 5), w(2, 5, 2, 6), w(6, 6, 6, 7), w(7, 6, 7, 7), w(9, 6, 9, 7), w(2, 5, 3, 5),
  w(3, 4, 4, 4), w(4, 3, 5, 3), w(5, 2, 6, 2), w(5, 7, 6, 7), w(7, 7, 8, 7), w(8, 7, 9, 7), w(2, 7, 3, 7), w(2, 6, 2, 7),
  w(5, 5, 5, 6), w(6, 5, 6, 6), w(5, 4, 5, 5), w(6, 3, 6, 4), w(6, 4, 6, 5), w(6, 4, 7, 4), w(5, 3, 6, 3), w(7, 5, 7, 6),
  w(7, 6, 8, 6),
];
const ROOM_BLOCKED = ['2,2', '3,2', '4,2', '5,2', '2,3', '3,3', '4,3', '2,4', '3,4', '2,5', '6,7', '7,7', '9,7'];
const ROOM_DOOR = { id: 'door-8y', cells: [], edge: { a: { x: 4, y: 5 }, b: { x: 5, y: 5 } }, state: 'open', lockDc: 20, forceDc: 20, rooms: [] };
const FIGHTER_SQ = { x: 5, y: 4 }, WORKER_SQ = { x: 6, y: 5 }, ENTERTAINER_SQ = { x: 4, y: 4 };
const room = (walls: Wall[] = ROOM_WALLS): Battlefield => arena(12, 10, { blocked: ROOM_BLOCKED, walls, doors: [ROOM_DOOR] } as Partial<Battlefield>);

function wallTable(first: 'worker' | 'fighter'): Runner {
  const r = runner(encounter({
    battlefield: room(),
    combatants: [
      monster('worker', { name: 'Hive Worker', pos: { ...WORKER_SQ, elev: 0 }, initiativeBonus: first === 'worker' ? 20 : 2, maxHp: 40, speed: 6, defenses: { ac: 14, fort: 13, ref: 12, will: 11 } }),
      monster('entertainer', { name: 'Human Street Entertainer', pos: { ...ENTERTAINER_SQ, elev: 0 }, initiativeBonus: 1, maxHp: 60, speed: 6 }),
      pc('fighter', {
        name: 'Boring Fighter', pos: { ...FIGHTER_SQ, elev: 0 }, initiativeBonus: first === 'fighter' ? 30 : 0, controller: 'player:u1', speed: 5, abilities: FIGHTER,
        powers: [mba(9, '1d10+4', { id: 'pw-mba' }), combatAgility()],
      }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  assert.equal(r.turn(), first);
  return r;
}
/** The Worker's walk from the run, shifted: 32,29 → 31,30 → 30,31. */
const WORKER_WALK: Command = { type: 'Move', actorId: 'worker', path: [cell(5, 5), cell(4, 6), cell(3, 7)], mode: 'walk' };

describe('T-LOE2 3 — melee line of effect by the corner rule (2SBds7wn geometry)', () => {
  it('the geometry: no centre line, but a corner line around the wall\'s west end — the swing reaches, around the corner', () => {
    const t = buildTerrain(room());
    const r = wallTable('worker');
    assert.equal(combatantsSee(t, r.at('fighter'), r.at('worker')), true, 'sight: the corner rule (unchanged)');
    assert.equal(hasLineOfEffect(t, FIGHTER_SQ, WORKER_SQ, 1), false, 'no centre line (T-LOE)');
    assert.equal(meleeCentreLine(t, FIGHTER_SQ, 1, WORKER_SQ, 1), false);
    assert.equal(meleeLineOfEffect(t, FIGHTER_SQ, 1, WORKER_SQ, 1), true, 'a corner line from the wall\'s end reaches the Worker');
    assert.equal(meleeOnlyAroundCorner(t, FIGHTER_SQ, 1, WORKER_SQ, 1), true);
    assert.equal(meleeLineOfEffect(t, FIGHTER_SQ, 1, ENTERTAINER_SQ, 1), true, 'the Entertainer beside him, nothing between');
    assert.equal(meleeOnlyAroundCorner(t, FIGHTER_SQ, 1, ENTERTAINER_SQ, 1), false, 'a centre line reaches it');
  });

  it('the Worker walking away now provokes him (superseding T-LOE\'s "provokes nothing"): the window offers his basic attack and Combat Agility', () => {
    const r = wallTable('worker');
    const preview = propose(r.state, WORKER_WALK);
    assert.ok(preview.provokes.some(p => p.by === 'fighter'), 'the move preview names him');
    const events = r.do(WORKER_WALK);
    assert.ok(evs(events, 'OAProvoked').some(e => e.byId === 'fighter' && e.moverId === 'worker'));
    const d = ev(events, 'DecisionOpened').decision as Extract<Decision, { kind: 'opportunityAttack' }>;
    assert.equal(d.kind, 'opportunityAttack');
    assert.ok((d.options ?? []).some(o => o.powerId === 'pw-ca'), 'Combat Agility rides the window');
    // His basic attack, swung around the wall's end: the Worker has cover from it (−2), the wall's corner lines.
    r.d20(15);
    const taken = r.do({ type: 'TakeOA', actorId: 'fighter', decisionId: d.id } as Command);
    const roll = evs(taken, 'RollMade').find(x => x.kind === 'd20' && x.combatantId === 'fighter');
    assert.ok(roll, 'the basic attack is rolled (it used to be refused: "cannot make its melee basic attack here")');
    assert.ok(roll!.breakdown.some(b => b.label === 'cover' && b.value === -2), `cover −2 in ${JSON.stringify(roll!.breakdown)}`);
  });

  it('on his own turn he can swing at the Worker around the wall\'s end (with cover); the attack used to be refused', () => {
    const r = wallTable('fighter');
    r.d20(15);
    const res = r.tryDo({ type: 'Attack', actorId: 'fighter', powerId: 'pw-mba', targetIds: ['worker'] } as Command);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('; '));
    const roll = evs(res.events, 'RollMade').find(x => x.kind === 'd20');
    assert.ok(roll!.breakdown.some(b => b.label === 'cover' && b.value === -2));
  });

  it('the middle of a thin wall still stops every line: neighbours across it neither swing nor provoke', () => {
    // A long wall along y = 4 from x 1 to 9 (between rows 3 and 4); the fighter at (5,3), the orc right below at (5,4).
    const walls: Wall[] = []; for (let x = 1; x <= 9; x++) walls.push(w(x, 3, x, 4));
    const bf = arena(12, 8, { walls } as Partial<Battlefield>);
    const t = buildTerrain(bf);
    assert.equal(meleeLineOfEffect(t, { x: 5, y: 3 }, 1, { x: 5, y: 4 }, 1), false, 'orthogonal, across the wall\'s middle');
    assert.equal(meleeLineOfEffect(t, { x: 5, y: 3 }, 1, { x: 6, y: 4 }, 1), false, 'diagonal, across the wall\'s middle');
    const r = runner(encounter({ battlefield: bf, combatants: [
      monster('orc', { name: 'Orc', pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, speed: 6 }),
      pc('fighter', { name: 'Fighter', pos: { x: 5, y: 3, elev: 0 }, controller: 'player:u1' }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(5, 5), cell(5, 6)], mode: 'walk' } as Command);
    assert.equal(evs(events, 'OAProvoked').length, 0, 'no swing through the middle of a wall');
  });

  it('the corner of an L of walls: the outside diagonal has no line (no squeezing through the point); an arm\'s END can be leaned around', () => {
    // An L: a wall along y = 3 from x 1 to 3 and along x = 3 from y 1 to 3, meeting at the point (3,3). The attacker at (2,2)
    // inside the L, the target at (3,3) diagonally outside its vertex.
    const L = [w(1, 2, 1, 3), w(2, 2, 2, 3), w(2, 1, 3, 1), w(2, 2, 3, 2)];
    const t = buildTerrain(arena(8, 8, { walls: L } as Partial<Battlefield>));
    assert.equal(meleeLineOfEffect(t, { x: 2, y: 2 }, 1, { x: 3, y: 3 }, 1), false);
    assert.equal(meleeLineOfEffect(t, { x: 3, y: 3 }, 1, { x: 2, y: 2 }, 1), false, 'and back');
    // With the L's south arm one square shorter (its end at (2,3), the attacker's own corner) the swing leans around it.
    const short = buildTerrain(arena(8, 8, { walls: [w(2, 2, 2, 3), w(2, 1, 3, 1), w(2, 2, 3, 2)] } as Partial<Battlefield>));
    assert.equal(meleeLineOfEffect(short, { x: 2, y: 2 }, 1, { x: 3, y: 3 }, 1), true);
  });

  it('a wall END around the corner of a pillar reaches (the corner of a solid square may be grazed) — sight agrees', () => {
    // One solid square at (3,2); the attacker at (2,2), the target diagonally at (3,3): one leg solid, one open.
    const t = buildTerrain(arena(8, 8, { blocked: ['3,2'] }));
    assert.equal(meleeLineOfEffect(t, { x: 2, y: 2 }, 1, { x: 3, y: 3 }, 1), true);
  });
});

// ── 1. The walk after an interrupt ───────────────────────────────────────────────────────────────────────────────────
/** A corridor along y = 2 (x 1–8) with one alcove above it at (3,1). */
const CORRIDOR = arena(10, 5, { blocked: ['1,1', '2,1', '4,1', '5,1', '6,1', '7,1', '8,1', '1,3', '2,3', '3,3', '4,3', '5,3', '6,3', '7,3', '8,3'] });
/** The Drow Scout in the alcove: its Longsword hit lets it shift 2 squares (its brain aims it away from the hero — along
 *  the corridor to (4,2), the square the hero's walk was drawn through). */
const DROW = (over: Record<string, unknown> = {}) => monster('drow', {
  name: 'Drow Scout', pos: { x: 3, y: 1, elev: 0 }, initiativeBonus: 5,
  powers: [monsterAttack('Longsword', 30, 'ac', '1d4', { basic: 'melee', hit: [{ kind: 'shift', squares: 2, who: 'self' } as never] })], ...over,
});

describe('T-LOE2 1 — the rest of a walk is judged again after an interrupt (run QVAdTFMA)', () => {
  it('the Move command: the drow\'s opportunity attack shifts it into the path; the walk stops at the last legal square, the rest of the move kept', () => {
    const r = runner(encounter({ battlefield: CORRIDOR, combatants: [
      pc('hero', { name: 'Battlebrain', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', speed: 5 }),
      DROW(),
    ], options: { autoPlayerReactions: true } }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2), cell(4, 2), cell(5, 2)], mode: 'walk' } as Command);
    assert.deepEqual([r.at('drow').pos.x, r.at('drow').pos.y], [4, 2], 'the drow shifted into the hero\'s path');
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [3, 2], 'the hero stops at the last legal square before it');
    assert.ok(!evs(events, 'MoveStep').some(e => e.combatantId === 'hero' && e.to.x === 4), 'never through the drow\'s square (RC p.201)');
    const moved = ev(events, 'Moved');
    assert.equal(moved.interrupted, true);
    assert.ok(evs(events, 'Note').some(n => /way through \(4,2\) is closed now/.test(n.text) && /4 squares of the move left/.test(n.text)));
    assert.equal(r.at('hero').actions.moveInProgress?.remaining, 4, 'the squares it did not walk stay its own');
    // The destination pick is the seat's again: a Move with the squares left is paid by the move in progress.
    const again = propose(r.state, { type: 'Move', actorId: 'hero', path: [cell(2, 2)], mode: 'walk' } as Command);
    assert.equal(again.legal, true, again.reasons.join('; '));
    assert.equal(again.cost.action, 'none', 'no second move action');
  });

  it('control: the drow misses, stays in its alcove, and the walk goes on as drawn', () => {
    const r = runner(encounter({ battlefield: CORRIDOR, combatants: [
      pc('hero', { name: 'Battlebrain', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', speed: 5 }),
      DROW(),
    ], options: { autoPlayerReactions: true } }));
    r.start();
    r.d20(1);
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2), cell(4, 2), cell(5, 2)], mode: 'walk' } as Command);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [5, 2]);
    assert.equal(ev(events, 'Moved').interrupted, undefined);
    assert.ok(!evs(events, 'Note').some(n => /is closed now/.test(n.text)));
  });

  it('a walk resumed after a seat\'s window: the fighter\'s opportunity attack shifts it into the orc\'s path; the orc stops short, its squares kept', () => {
    const r = runner(encounter({ battlefield: CORRIDOR, combatants: [
      monster('orc', { name: 'Orc', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, speed: 6 }),
      pc('fighter', { name: 'Fighter', pos: { x: 3, y: 1, elev: 0 }, initiativeBonus: 0, controller: 'player:u1',
        powers: [mba(30, '1d4', { id: 'pw-mba', hit: [{ kind: 'damage', damage: { dice: '1d4', type: [] } }, { kind: 'shift', squares: 2, who: 'self' } as never] })] }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.do({ type: 'Move', actorId: 'orc', path: [cell(3, 2), cell(4, 2), cell(5, 2)], mode: 'walk' } as Command);
    const oa = r.state.pendingDecisions[0];
    assert.equal(oa?.kind, 'opportunityAttack');
    r.d20(15);
    r.do({ type: 'TakeOA', actorId: 'fighter', decisionId: oa.id } as Command);
    const pick = r.state.pendingDecisions[0] as Extract<Decision, { kind: 'moveDestination' }>;
    assert.equal(pick?.kind, 'moveDestination', 'the fighter aims its own shift');
    const after = r.do({ type: 'ChooseMoveDestination', actorId: 'fighter', decisionId: pick.id, cell: cell(4, 2) } as Command);
    assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [3, 2]);
    assert.ok(!evs(after, 'MoveStep').some(e => e.combatantId === 'orc' && e.to.x >= 4));
    assert.equal(ev(after, 'Moved').interrupted, true);
    assert.equal(r.at('orc').actions.moveInProgress?.remaining, 5, 'the two squares it could not take come back whole (they were lost before)');
    assert.equal(r.state.suspended, null);
  });

  it('a power\'s walk stopped short re-opens the destination pick for the squares left (Speed of Thought in the reported run)', () => {
    const run: PowerDef = power({ name: 'Swift Run', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' } as never,
      effect: [{ kind: 'move', squares: 5, who: 'self' } as never] });
    const r = runner(encounter({ battlefield: CORRIDOR, combatants: [
      pc('hero', { name: 'Battlebrain', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', speed: 5, powers: [mba(8), run] }),
      DROW(),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: run.id, targetIds: ['hero'] } as Command);
    const first = r.state.pendingDecisions.find(d => d.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }>;
    assert.ok(first, 'the seat aims the move');
    r.d20(15);
    const walked = r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: first.id, cell: cell(6, 2), path: [cell(3, 2), cell(4, 2), cell(5, 2), cell(6, 2)] } as Command);
    assert.deepEqual([r.at('drow').pos.x, r.at('drow').pos.y], [4, 2]);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [3, 2], 'stopped at the last legal square');
    const again = r.state.pendingDecisions.find(d => d.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }>;
    assert.ok(again, `the destination pick is offered again: ${evs(walked, 'Note').map(n => n.text).join(' | ')}`);
    assert.equal(again.squares, 4, 'the squares the power gave it that it did not walk');
    assert.ok(again.candidates.some(c => c.x === 3 && c.y === 2), 'staying put is among them');
    assert.ok(!again.candidates.some(c => c.x === 4 && c.y === 2), 'the drow\'s square is not');
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: again.id, cell: cell(3, 2) } as Command);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [3, 2]);
  });

  it('recheckSteps: the last legal square backs off past an ally\'s square the walk was only passing through', () => {
    const r = runner(encounter({ battlefield: arena(10, 5), combatants: [
      pc('hero', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 20 }),
      pc('ally', { pos: { x: 3, y: 2, elev: 0 } }),
      monster('orc', { pos: { x: 4, y: 2, elev: 0 } }),
    ] }));
    r.start();
    const ctx = new Ctx(r.state, r.rng as never);
    const steps = [2, 3, 4, 5].map(x => ({ cell: { x, y: 2 }, cost: 1, difficult: false, hazard: false }));
    const res = recheckSteps(ctx, r.state.combatants['hero'], steps, 0, 'walk', false);
    assert.ok(res);
    assert.equal(res!.index, 2, 'the orc\'s square is the first closed');
    assert.equal(res!.limit, 1, 'stop at (2,2): (3,2) is the ally\'s, the hero may not end there');
  });
});

// ── 2. Combat Agility's own shift ─────────────────────────────────────────────────────────────────────────────────────
function agilityBoard(dex: number, orcPath: Array<[number, number]>, blocked: string[] = [], orcAt = { x: 5, y: 5 }): { r: Runner; events: ReturnType<Runner['do']> } {
  const ab = { ...FIGHTER, dex };
  const r = runner(encounter({ battlefield: arena(12, 12, { blocked }), combatants: [
    monster('orc', { name: 'Orc', pos: { ...orcAt, elev: 0 }, initiativeBonus: 20, maxHp: 50, speed: 6 }),
    pc('fighter', { name: 'Fighter', pos: { x: 5, y: 4, elev: 0 }, controller: 'player:u1', speed: 5, abilities: ab, powers: [mba(9, '1d10+4', { id: 'pw-mba' }), combatAgility(ab)] }),
  ], options: { autoPlayerReactions: false } }));
  r.start();
  r.do({ type: 'Move', actorId: 'orc', path: orcPath.map(([x, y]) => cell(x, y)), mode: 'walk' } as Command);
  const d = r.state.pendingDecisions[0] as Extract<Decision, { kind: 'opportunityAttack' }>;
  assert.equal(d?.kind, 'opportunityAttack');
  const events = r.do({ type: 'TakeOA', actorId: 'fighter', decisionId: d.id, powerId: 'pw-ca' } as Command);
  return { r, events };
}

describe('T-LOE2 2 — Combat Agility\'s own shift (T-LOE\'s not-reached item)', () => {
  it('offered when a square of the shift lets the attack follow: the seat gets the closer squares', () => {
    const { r, events } = agilityBoard(14, [[5, 6], [5, 7]]);
    const pick = r.state.pendingDecisions.find(d => d.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }>;
    assert.ok(pick, 'the shift is offered');
    assert.equal(pick.forId, 'fighter');
    assert.equal(pick.mode, 'shift');
    assert.ok(evs(events, 'PowerUsed').some(e => e.powerId === 'pw-ca'));
  });

  it('refused with the card\'s reason when no square of the shift reaches: nothing is used', () => {
    const { events } = agilityBoard(12, [[5, 6], [5, 7]]);
    assert.ok(!evs(events, 'PowerUsed').some(e => e.powerId === 'pw-ca'), 'not used');
    assert.ok(evs(events, 'Note').some(n => /^Combat Agility: no square Fighter can shift to \(1 square, ending closer\) puts Orc within reach — it is 3 squares away/.test(n.text)),
      evs(events, 'Note').map(n => n.text).join(' | '));
  });

  it('refused when the shift\'s closer squares are all closed (the reach alone would have let it start)', () => {
    // The orc diagonally below-left walks one square down; the only closer square is walled off by a pillar's corner.
    const { events } = agilityBoard(12, [[4, 6]], ['5,5'], { x: 4, y: 5 });
    assert.ok(!evs(events, 'PowerUsed').some(e => e.powerId === 'pw-ca'), 'not used (it was: "has nowhere to shift", attack lost)');
    assert.ok(evs(events, 'Note').some(n => /^Combat Agility: no square Fighter can shift to/.test(n.text)));
  });
});
