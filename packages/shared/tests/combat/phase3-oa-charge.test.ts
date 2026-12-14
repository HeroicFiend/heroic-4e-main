/**
 * Phase 3 correctness pass — opportunity attacks and charges (PLAYABLE-NOTES-PLAN)
 *
 * Adversarial checks of the two mechanics every fight touches, looking for automation that fires WIDER or EARLIER
 * than its printed rule, or silently not at all (wrong automation is worse than none). Each case asserts the rule
 * as printed; one the engine still gets wrong stays a `todo` naming the defect. What earlier suites already pin is
 * cited, not re-tested:
 *   - leaving an adjacent square provokes once, before the step lands; the OA is the melee basic attack; a shift, a
 *     teleport and forced movement never provoke: opportunity-attacks.test.ts, movement.test.ts
 *   - ranged and area attacks provoke, close and melee attacks do not: opportunity-attacks.test.ts, gap-team-oa.test.ts
 *   - one opportunity action per turn, each adjacent enemy its own: opportunity-attacks.test.ts,
 *     gap-movement-opportunity.test.ts, gap-team-oa.test.ts
 *   - dazed, stunned, cannot see, no melee basic attack → no OA; reach threatens only with Threatening Reach:
 *     gap-movement-opportunity.test.ts, oa-sight-and-staff.test.ts
 *   - an OA that drops the mover, or a Combat Superiority hit, ends the move: opportunity-attacks.test.ts,
 *     fix-0.8.314-oa-stops-movement.test.ts; climbing out of reach provokes: fix-0.8.317-altitude.test.ts
 *   - the charge path (2 squares, each closer, ends where the attack reaches, difficult terrain paid, prone refused),
 *     the +1, the melee basic attack, no further actions, the action point: gap-movement-charge.test.ts, movement.test.ts
 *   - a charge provokes like a move; its "movement does not provoke" riders; a charge stopped short:
 *     gap-movement-charge.test.ts, fix-0.8.317-charge-only.test.ts, fix-0.8.315-charge-suspends.test.ts
 *
 * The movement pass (lane pn-movement) turned two of this file's todos into cases: a power's own walk now goes square
 * by square through the Move command's step machinery (movement.ts `walkSteps`), so it provokes where it passes an
 * enemy and stops where it is stopped, and a creature slowed mid-move stops once 2 squares are behind it.
 *
 *   node --import tsx --test packages/shared/tests/combat/phase3-oa-charge.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import type { ConditionKind, WeaponInfo } from '../../src/combat/types.js';
import {
  arena, cell, encounter, ev, evs, has, longbow, mba, monster, monsterAttack, pathTo, pc, power, runner,
  type Command, type EncounterEvent, type PowerDef, type Runner,
} from './harness.js';

// ── helpers ───────────────────────────────────────────────────────────────

const at = (x: number, y: number) => ({ x, y, elev: 0 });
type MonsterOver = NonNullable<Parameters<typeof monster>[1]>;
type PcOver = NonNullable<Parameters<typeof pc>[1]>;

/** The host lays a condition on a combatant (for the encounter unless said otherwise). */
const cond = (targetId: string, condition: ConditionKind, duration: 'encounter' | 'permanent' = 'encounter'): Command => ({
  type: 'ApplyEffect', actorId: 'host', targetId, effect: { kind: 'condition', condition, duration },
});

const oasBy = (events: EncounterEvent[], id: string) => evs(events, 'OATaken').filter(o => o.attackerId === id);
const swingsBy = (events: EncounterEvent[], id: string) => evs(events, 'AttackDeclared').filter(a => a.attackerId === id);

/** A monster melee basic attack that lands a condition on a hit ("… and the target falls prone"). */
const riderSwing = (condition: ConditionKind): PowerDef => monsterAttack('Hooking Slam', 8, 'ac', '1d4', {
  id: 'pw-hook', basic: 'melee',
  hit: [{ kind: 'condition', condition, duration: condition === 'prone' ? 'permanent' : 'saveEnds', who: 'target' }],
});

/** A PHB longbow shot — a ranged basic attack. */
const bowShot = (): PowerDef => power({
  id: 'pw-bow', name: 'Longbow Shot', keywords: ['weapon'], basic: 'ranged',
  area: { kind: 'ranged', range: 20, long: 40, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
  hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }],
});

/** A power whose effect line walks its user ("You move 3 squares"), optionally without provoking. */
const walkCard = (squares: number, noProvoke = false): PowerDef => power({
  id: 'pw-stride', name: 'Battle Stride', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'move', squares, who: 'self', ...(noProvoke ? { noProvoke: true } : {}) }],
});

/** A longspear: melee reach 2 (PHB p.219); `heroSetup` puts the reach on the weapon and on the power's area. */
const longspear: WeaponInfo = { name: 'Longspear', dieExpr: '1d10', groups: ['spear'], properties: ['reach'], reach: 2, enhancement: 0 };

/** A card whose effect line moves its user by `kind` ("You shift 6 squares", "You teleport 6 squares"). */
const selfMoveCard = (id: string, kind: 'shift' | 'teleport', squares: number): PowerDef => power({
  id, name: kind === 'shift' ? 'Slip Past' : 'Fey Step', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind, squares, who: 'self' }],
});

/** A two-row corridor (floor y 1..2): the orc at (5,1) stands beside every route from the hero's (2,2) to (8,2), three
 *  squares from where the hero starts. The seat aims its own cards (`autoPlayerReactions: false`); the orc is a brain. */
function corridor(cards: PowerDef[], orc: MonsterOver = {}): Runner {
  const r = runner(encounter({ battlefield: arena(14, 4), options: { autoPlayerReactions: false }, combatants: [
    pc('hero', { pos: at(2, 2), initiativeBonus: 10, speed: 6, maxHp: 60, powers: [mba(8), ...cards] }),
    monster('orc', { pos: at(5, 1), initiativeBonus: 0, ...orc }),
  ] }));
  r.start();
  return r;
}

/** The seat uses its card and aims the move at `to`; the events of the answer (where the move is made). */
function aimTo(r: Runner, powerId: string, to: { x: number; y: number }): EncounterEvent[] {
  r.do({ type: 'UsePower', actorId: 'hero', powerId, targetIds: ['hero'] });
  const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination');
  assert.ok(d && d.kind === 'moveDestination', 'the seat aims its own move');
  return r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, cell: cell(to.x, to.y) });
}

// ── RC p.246 and the conditions: who may take an opportunity attack ────────

describe('Who may take an opportunity attack (RC p.246: an enemy leaving a square adjacent to it)', () => {
  /** The hero at (2,2) walks three squares south, away from the orc beside it at (3,2); the hero acts first. */
  function walkAway(orcCondition: ConditionKind | null, orc: MonsterOver = {}): { r: Runner; events: EncounterEvent[] } {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(2, 2), initiativeBonus: 10, speed: 6, maxHp: 60 }),
      monster('orc', { pos: at(3, 2), initiativeBonus: 0, ...orc }),
    ] }));
    r.start();
    if (orcCondition) r.do(cond('orc', orcCondition));
    r.d20(15); r.die(8, 4);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    return { r, events };
  }

  it('a DOMINATED enemy takes none (Dominated: "can\'t take actions voluntarily"; wording from memory)', () => {
    const { r, events } = walkAway('dominated');
    assert.equal(oasBy(events, 'orc').length, 0);
    assert.deepEqual(r.at('hero').pos, at(2, 5));
  });

  it('an UNCONSCIOUS enemy takes none (Unconscious: "can\'t take actions"; wording from memory)', () => {
    const { events } = walkAway('unconscious');
    assert.equal(oasBy(events, 'orc').length, 0);
  });

  it('a SURPRISED enemy takes none (Surprised: "can\'t take actions, not even free actions"; wording from memory)', () => {
    const { events } = walkAway('surprised');
    assert.equal(oasBy(events, 'orc').length, 0);
  });

  it('a PRONE enemy still swings, at −2 — prone limits its movement and its roll, not its actions', () => {
    const { events } = walkAway('prone');
    assert.equal(oasBy(events, 'orc').length, 1);
    const roll = evs(events, 'AttackResolved').find(a => a.attackerId === 'orc');
    assert.ok(roll?.terms.some(t => t.label === 'prone' && t.value === -2), 'the prone attacker takes −2');
  });

  it('an IMMOBILIZED or RESTRAINED enemy still swings — neither condition takes its actions away', () => {
    for (const c of ['immobilized', 'restrained'] as const) {
      const { events } = walkAway(c);
      assert.equal(oasBy(events, 'orc').length, 1, c);
    }
  });
});

// ── RC p.246: one opportunity action per combatant's turn ─────────────────

describe('How often (RC p.246: one opportunity action per combatant\'s turn, any number per round)', () => {
  it('the same fighter takes one on orcA\'s turn and another on orcB\'s turn in the same round', () => {
    // GIVEN — the fighter stands between two orcs, each beside it; they act after it
    const r = runner(encounter({ combatants: [
      pc('ftr', { pos: at(5, 5), initiativeBonus: 10 }),
      monster('orcA', { pos: at(4, 4), initiativeBonus: 5, maxHp: 90 }),
      monster('orcB', { pos: at(6, 6), initiativeBonus: 1, maxHp: 90 }),
    ] }));
    r.start();
    // WHEN — each walks away on its own turn
    r.untilTurn('orcA');
    r.d20(15); r.die(8, 4);
    const first = r.do({ type: 'Move', actorId: 'orcA', path: [cell(3, 3), cell(2, 2)], mode: 'walk' });
    r.untilTurn('orcB');
    r.d20(15); r.die(8, 4);
    const second = r.do({ type: 'Move', actorId: 'orcB', path: [cell(7, 7), cell(8, 8)], mode: 'walk' });
    // THEN — the allowance is per turn: one each, both in round 1
    assert.equal(r.state.round, 1);
    assert.equal(oasBy(first, 'ftr').length, 1);
    assert.equal(oasBy(second, 'ftr').length, 1);
  });

  it('a shot and then a walk on the same turn draw ONE opportunity attack from the same orc', () => {
    // GIVEN — the archer stands beside the orc
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(2, 2), initiativeBonus: 10, speed: 6, maxHp: 60, powers: [bowShot()], weapon: longbow }),
      monster('orc', { pos: at(3, 2), initiativeBonus: 5 }),
      monster('far', { pos: at(8, 2), initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN — it shoots the far orc (the adjacent orc's attack misses, so does the shot) and then walks away
    r.d20(3, 3);
    const shot = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bow', targetIds: ['far'] });
    const walk = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN — the shot spent the orc's one opportunity action for this turn
    assert.equal(oasBy(shot, 'orc').length, 1);
    assert.equal(evs(walk, 'OAProvoked').length, 0);
    assert.equal(oasBy(walk, 'orc').length, 0);
  });
});

// ── RC p.246: what provokes ─────────────────────────────────────────────────

describe('What provokes (RC p.246: moving out of an adjacent square, or a ranged or area attack while adjacent)', () => {
  function beside(heroOver: PcOver = {}, extra: Array<ReturnType<typeof monster> | ReturnType<typeof pc>> = []): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(2, 2), initiativeBonus: 10, speed: 6, maxHp: 60, ...heroOver }),
      monster('orc', { pos: at(3, 2), initiativeBonus: 0 }),
      ...extra,
    ] }));
    r.start();
    return r;
  }

  it('standing up beside an enemy provokes nothing — it leaves no square (the walk after it does)', () => {
    // GIVEN — the hero lies prone beside the orc
    const r = beside();
    r.do(cond('hero', 'prone', 'permanent'));
    // WHEN
    const stand = r.do({ type: 'StandUp', actorId: 'hero' });
    // THEN
    assert.equal(has(r.at('hero'), 'prone'), false);
    assert.equal(evs(stand, 'OAProvoked').length, 0);
    // control: the walk that follows (its standard action taken as a move) provokes as usual
    r.d20(3);
    const walk = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    assert.equal(oasBy(walk, 'orc').length, 1);
  });

  it('a power\'s own "you move 3 squares" out of an adjacent square provokes (it is neither a shift nor a teleport)', () => {
    const r = beside({ powers: [mba(8), walkCard(3)] });
    r.d20(3);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stride', targetIds: ['hero'] });
    assert.notDeepEqual(r.at('hero').pos, at(2, 2), 'the hero moved');
    assert.equal(oasBy(events, 'orc').length, 1);
  });

  it('the same move printed "this movement doesn\'t provoke opportunity attacks" provokes nothing', () => {
    const r = beside({ powers: [mba(8), walkCard(3, true)] });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stride', targetIds: ['hero'] });
    assert.notDeepEqual(r.at('hero').pos, at(2, 2), 'the hero moved');
    assert.equal(evs(events, 'OAProvoked').length, 0);
  });

  it('a power\'s walk that passes an enemy mid-route provokes from it (PHB p.290: each square left beside an enemy)', () => {
    // Was a todo (WRONG, silent): the walk provoked only from the enemies beside its START square and then landed on
    // its destination. The movement pass walks it square by square (effects.ts `walkEffectMove`).
    // GIVEN — a two-row corridor (floor y 1..2); the orc stands at (5,1), so every route from (2,2) to (8,2)
    // passes squares beside it; the hero starts three squares away from it
    const r = runner(encounter({ battlefield: arena(14, 4), options: { autoPlayerReactions: false }, combatants: [
      pc('hero', { pos: at(2, 2), initiativeBonus: 10, speed: 6, maxHp: 60, powers: [mba(8), walkCard(6)] }),
      monster('orc', { pos: at(5, 1), initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN — the seat aims the walk at (8,2)
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stride', targetIds: ['hero'] });
    const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination');
    assert.ok(d && d.kind === 'moveDestination', 'the seat aims its own walk');
    r.d20(3);
    const events = r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, cell: cell(8, 2) });
    // THEN — it left squares adjacent to the orc
    assert.deepEqual(r.at('hero').pos, at(8, 2));
    assert.equal(oasBy(events, 'orc').length, 1);
  });

  it('the attack a power\'s walk draws mid-route knocks it PRONE: the walk ends on the square it was leaving', () => {
    // GIVEN — the orc's basic attack trips; the hero aims its walk past it
    const r = corridor([walkCard(6)], { powers: [riderSwing('prone')] });
    // WHEN — the attack lands as the hero leaves its second square, the first beside the orc
    r.d20(19); r.die(4, 2);
    const events = aimTo(r, 'pw-stride', { x: 8, y: 2 });
    // THEN
    assert.equal(oasBy(events, 'orc').length, 1);
    assert.ok(has(r.at('hero'), 'prone'));
    assert.equal(r.at('hero').pos.x, 4, 'down beside the orc, two squares along');
    assert.equal(ev(events, 'Moved').interrupted, true);
    assert.equal(ev(events, 'Moved').squares, 2);
  });

  it('negative control: the same route walked by a move printed "this movement doesn\'t provoke" draws nothing', () => {
    const r = corridor([walkCard(6, true)]);
    const events = aimTo(r, 'pw-stride', { x: 8, y: 2 });
    assert.deepEqual(r.at('hero').pos, at(8, 2));
    assert.equal(evs(events, 'OAProvoked').length, 0);
  });

  it('negative control: a TELEPORT past the orc enters no square between and provokes nothing', () => {
    const r = corridor([selfMoveCard('pw-blink', 'teleport', 6)]);
    const events = aimTo(r, 'pw-blink', { x: 8, y: 2 });
    assert.deepEqual(r.at('hero').pos, at(8, 2));
    assert.equal(evs(events, 'OAProvoked').length, 0);
    assert.equal(evs(events, 'MoveStep').length, 0);
  });

  it('negative control: a power\'s SHIFT down the same route leaves squares beside the orc and provokes nothing', () => {
    const r = corridor([selfMoveCard('pw-slip', 'shift', 6)]);
    const events = aimTo(r, 'pw-slip', { x: 8, y: 2 });
    assert.deepEqual(r.at('hero').pos, at(8, 2));
    assert.equal(evs(events, 'OAProvoked').length, 0);
    assert.equal(ev(events, 'Shifted').squares, 6, 'square by square, all six');
  });

  it('a RANGED power that is not an attack (no attack roll) provokes nothing (RC p.246 says "attack"; PHB p.290 printed "power")', () => {
    // RULE: RC p.246 provokes on a ranged or area ATTACK; the PHB p.290 header read "Ranged and Area Powers Provoke"
    // (wording from memory). A power with no attack roll is not an attack, so the engine follows the RC.
    // GIVEN — the hero beside the orc can mend an ally five squares away
    const mend = power({ id: 'pw-mend', name: 'Mending Word', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'ally' },
      effect: [{ kind: 'heal', amount: 5, who: 'target' }] });
    const r = beside({ powers: [mba(8), mend] }, [pc('ally', { pos: at(7, 2), initiativeBonus: 1, maxHp: 30 })]);
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mend', targetIds: ['ally'] });
    // THEN
    assert.equal(evs(events, 'OAProvoked').length, 0);
  });

  it('a flyer 2 squares up leaving the square above-beside an orc is out of its reach — no OA', () => {
    // GIVEN — the hero climbs 2 squares where nobody is beside it
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(3, 3), initiativeBonus: 20, speeds: { fly: 6 }, maxHp: 60 }),
      monster('orc', { pos: at(6, 3), initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ChangeAltitude', actorId: 'hero', altitude: 2 } as Command);
    // WHEN — it flies over (5,3), horizontally beside the orc, and on to (4,4)
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(4, 3), cell(5, 3), cell(4, 4)], mode: 'fly' });
    // THEN
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 4, y: 4 });
    assert.equal(evs(events, 'OAProvoked').length, 0);
    // control: the same path on the ground provokes
    const ground = runner(encounter({ combatants: [
      pc('hero', { pos: at(3, 3), initiativeBonus: 20, maxHp: 60 }),
      monster('orc', { pos: at(6, 3), initiativeBonus: 0 }),
    ] }));
    ground.start();
    ground.d20(3);
    const walked = ground.do({ type: 'Move', actorId: 'hero', path: [cell(4, 3), cell(5, 3), cell(4, 4)], mode: 'walk' });
    assert.equal(oasBy(walked, 'orc').length, 1);
  });
});

// ── RC p.246: the opportunity attack interrupts ────────────────────────────

describe('The opportunity attack interrupts the action that provoked it (RC p.246)', () => {
  function walker(orcPowers: PowerDef[], orcPos = at(3, 2), heroOver: PcOver = {}): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(2, 2), initiativeBonus: 10, speed: 6, maxHp: 60, ...heroOver }),
      monster('orc', { pos: orcPos, initiativeBonus: 5, powers: orcPowers }),
      monster('far', { pos: at(9, 2), initiativeBonus: 0 }),
    ] }));
    r.start();
    return r;
  }

  it('an opportunity attack that knocks the walker PRONE ends the walk — a prone creature moves only by crawling', () => {
    // RULE (Prone, wording from memory): "can't move from its space, although it can teleport, crawl, or be forced to move"
    // GIVEN
    const r = walker([riderSwing('prone')]);
    // WHEN — the hero walks four squares away; the orc's hook hits as it leaves
    r.d20(19); r.die(4, 2);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 6)), mode: 'walk' });
    // THEN — it is down where the attack caught it, and the walk is over
    assert.ok(has(r.at('hero'), 'prone'));
    assert.deepEqual(r.at('hero').pos, at(2, 2));
    assert.equal(ev(events, 'Moved').interrupted, true);
  });

  it('the same knock-down taken through a SEAT\'s window ends the walk when the move resumes', () => {
    // GIVEN — a seated hero whose basic attack trips; the orc beside it walks off and the move waits on the seat
    const trip = mba(8, '1d8+4', { hit: [{ kind: 'damage', damage: { dice: '1d8+4', type: [] } }, { kind: 'condition', condition: 'prone', duration: 'permanent', who: 'target' }] });
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      monster('orc', { pos: at(3, 2), initiativeBonus: 10, speed: 6, maxHp: 90 }),
      pc('seat', { pos: at(2, 2), initiativeBonus: 0, controller: 'player:u1', powers: [trip] }),
    ] }));
    r.start();
    const opened = ev(r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(6, 2)), mode: 'walk' }), 'DecisionOpened');
    // WHEN — the seat takes the attack and hits
    r.d20(19); r.die(8, 4);
    const events = r.do({ type: 'TakeOA', actorId: 'seat', decisionId: opened.decision.id });
    // THEN
    assert.ok(has(r.at('orc'), 'prone'));
    assert.deepEqual(r.at('orc').pos, at(3, 2));
    assert.equal(ev(events, 'Moved').interrupted, true);
  });

  it('a power\'s walk whose opportunity attack knocks the walker prone never lands', () => {
    const r = walker([riderSwing('prone')], at(3, 2), { powers: [mba(8), walkCard(3)] });
    r.d20(19); r.die(4, 2);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stride', targetIds: ['hero'] });
    assert.equal(oasBy(events, 'orc').length, 1);
    assert.ok(has(r.at('hero'), 'prone'));
    assert.deepEqual(r.at('hero').pos, at(2, 2));
  });

  /** The ogre's card walks it beside the far hero, then steels it (5 temporary hit points); the seated guard stands
   *  beside its route. Both heroes are seats (`autoPlayerReactions: false`), so the guard answers its own window. */
  function ogreWalk(guardPowers?: PowerDef[]): Runner {
    const lope = power({ id: 'pw-lope', name: 'Loping Rush', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      effect: [{ kind: 'move', squares: 6, who: 'self', destination: 'adjacentToTarget' }, { kind: 'heal', tempHp: 5, who: 'self' }] });
    const r = runner(encounter({ battlefield: arena(14, 4), options: { autoPlayerReactions: false }, combatants: [
      monster('ogre', { pos: at(2, 2), initiativeBonus: 10, maxHp: 90, powers: [monsterAttack('Slam', 6, 'ac', '1d8+3', { id: 'pw-slam', basic: 'melee' }), lope] }),
      pc('guard', { pos: at(5, 1), initiativeBonus: 5, controller: 'player:u1', ...(guardPowers ? { powers: guardPowers } : {}) }),
      pc('far', { pos: at(9, 2), initiativeBonus: 0, controller: 'player:u2' }),
    ] }));
    r.start();
    return r;
  }
  const beside = (r: Runner, a: string, b: string): boolean =>
    Math.max(Math.abs(r.at(a).pos.x - r.at(b).pos.x), Math.abs(r.at(a).pos.y - r.at(b).pos.y)) === 1;

  it('a monster\'s power walk past a SEAT waits on the seat\'s window mid-route, then goes on and finishes its card', () => {
    // GIVEN / WHEN — the ogre rushes the far hero down the corridor, past the guard
    const r = ogreWalk();
    const used = r.do({ type: 'UsePower', actorId: 'ogre', powerId: 'pw-lope', targetIds: ['far'] });
    // THEN — the guard's window opens as the ogre leaves the first square beside it; the card waits with the walk
    const opened = evs(used, 'DecisionOpened').map(x => x.decision).find(x => x.kind === 'opportunityAttack');
    assert.ok(opened && opened.kind === 'opportunityAttack');
    assert.equal(opened.forId, 'guard');
    assert.equal(r.at('ogre').pos.x, 4, 'it stands on the square it is leaving');
    assert.equal(r.at('ogre').tempHp, 0, 'nothing printed after the walk has run');
    // WHEN — the guard takes its attack and misses
    r.d20(2);
    const answered = r.do({ type: 'TakeOA', actorId: 'guard', decisionId: opened.id });
    // THEN — the walk goes on to the far hero, then the rest of the card, and nothing is left waiting
    assert.equal(oasBy(answered, 'guard').length, 1);
    assert.ok(beside(r, 'ogre', 'far'), 'the walk reached the far hero');
    assert.equal(r.at('ogre').tempHp, 5);
    assert.equal(r.state.suspended, null);
    assert.equal(r.state.pendingDecisions.length, 0);
  });

  it('the seat that DECLINES its window lets the walk go on unanswered — and is not asked again on the same walk', () => {
    const r = ogreWalk();
    const used = r.do({ type: 'UsePower', actorId: 'ogre', powerId: 'pw-lope', targetIds: ['far'] });
    const opened = evs(used, 'DecisionOpened').map(x => x.decision).find(x => x.kind === 'opportunityAttack');
    assert.ok(opened);
    const answered = r.do({ type: 'DeclineOA', actorId: 'guard', decisionId: opened.id });
    assert.equal(evs(answered, 'OATaken').length, 0);
    assert.equal(evs(answered, 'DecisionOpened').length, 0, 'leaving the next square beside the guard opens nothing');
    assert.ok(beside(r, 'ogre', 'far'));
    assert.equal(r.at('ogre').tempHp, 5);
    assert.equal(r.state.suspended, null);
  });

  it('the seat\'s attack that knocks the walker PRONE ends the walk there; the rest of its card still runs', () => {
    // GIVEN — the guard's basic attack trips
    const trip = mba(8, '1d8+4', { hit: [{ kind: 'damage', damage: { dice: '1d8+4', type: [] } }, { kind: 'condition', condition: 'prone', duration: 'permanent', who: 'target' }] });
    const r = ogreWalk([trip]);
    const used = r.do({ type: 'UsePower', actorId: 'ogre', powerId: 'pw-lope', targetIds: ['far'] });
    const opened = evs(used, 'DecisionOpened').map(x => x.decision).find(x => x.kind === 'opportunityAttack');
    assert.ok(opened);
    // WHEN — the trip hits
    r.d20(19); r.die(8, 4);
    const answered = r.do({ type: 'TakeOA', actorId: 'guard', decisionId: opened.id });
    // THEN — down where it was caught, the walk over; the card's own rider still lands
    assert.ok(has(r.at('ogre'), 'prone'));
    assert.equal(r.at('ogre').pos.x, 4);
    assert.equal(ev(answered, 'Moved').interrupted, true);
    assert.equal(r.at('ogre').tempHp, 5);
    assert.equal(r.state.suspended, null);
  });

  it('a power walk that cannot wait (it moves two creatures) takes the seat\'s opportunity attack for it, and says so', () => {
    // GIVEN — the ogre's card sends each ally beside it down the corridor to the far hero, past the seated guard
    const rally = power({ id: 'pw-rally', name: 'Rally Forward', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      effect: [{ kind: 'move', squares: 8, who: 'eachAdjacentAlly', destination: 'adjacentToTarget' }] });
    const r = runner(encounter({ battlefield: arena(14, 4), options: { autoPlayerReactions: false }, combatants: [
      monster('ogre', { pos: at(1, 1), initiativeBonus: 10, maxHp: 90, powers: [monsterAttack('Slam', 6, 'ac', '1d8+3', { id: 'pw-slam', basic: 'melee' }), rally] }),
      monster('gobA', { pos: at(2, 1), initiativeBonus: 1 }),
      monster('gobB', { pos: at(1, 2), initiativeBonus: 1 }),
      pc('guard', { pos: at(5, 1), initiativeBonus: 5, controller: 'player:u1' }),
      pc('far', { pos: at(10, 2), initiativeBonus: 0, controller: 'player:u2' }),
    ] }));
    r.start();
    // WHEN — the guard's attack (taken for it) misses
    r.d20(2);
    const events = r.do({ type: 'UsePower', actorId: 'ogre', powerId: 'pw-rally', targetIds: ['far'] });
    // THEN — no window was left open that could never land; the attack was made, the walks finished
    assert.equal(evs(events, 'DecisionOpened').filter(x => x.decision.kind === 'opportunityAttack').length, 0);
    assert.equal(oasBy(events, 'guard').length, 1);
    assert.ok(evs(events, 'Note').some(n => /opportunity attack is taken for it/.test(n.text)));
    assert.ok(beside(r, 'gobA', 'far') || beside(r, 'gobB', 'far'), 'the goblins went on to the far hero');
    assert.equal(r.state.pendingDecisions.length, 0);
  });

  it('an opportunity attack that IMMOBILIZES the walker ends the walk', () => {
    const r = walker([riderSwing('immobilized')]);
    r.d20(19); r.die(4, 2);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 6)), mode: 'walk' });
    assert.deepEqual(r.at('hero').pos, at(2, 2));
    assert.equal(ev(events, 'Moved').interrupted, true);
  });

  it('an opportunity attack that SLOWS a walker already 2 squares along stops it there', () => {
    // RULE — RC Slowed (wording from memory): "If the creature is slowed while it is moving, it stops moving if it has
    // already moved 2 or more squares". Was a todo (WRONG, wider): the move went on to the end of its path. The move
    // counts its squares now (`MoveTally`) and knows whether it began slowed.
    // GIVEN — the orc at (5,3) is beside (4,2), the hero's second square
    const r = walker([riderSwing('slowed')], at(5, 3));
    // WHEN — the hero walks (3,2)…(7,2); the orc's attack lands as it leaves (4,2)
    r.d20(19); r.die(4, 2);
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(7, 2)), mode: 'walk' });
    // THEN — slowed with 2 squares behind it: it stops
    assert.ok(has(r.at('hero'), 'slowed'));
    assert.deepEqual(r.at('hero').pos, at(4, 2));
  });

  it('slowed ONE square along, the walker has a second square left: it takes it and stops (its speed is now 2)', () => {
    // GIVEN — the orc at (4,3) is beside (3,2), the hero's first square
    const r = walker([riderSwing('slowed')], at(4, 3));
    // WHEN — the attack lands as the hero leaves (3,2)
    r.d20(19); r.die(4, 2);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(7, 2)), mode: 'walk' });
    // THEN — 2 squares in all
    assert.deepEqual(r.at('hero').pos, at(4, 2));
    assert.equal(ev(events, 'Moved').interrupted, true);
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(5, 2)], mode: 'walk' }).cost?.action, 'standard', 'nothing is left of this move action');
  });

  it('a power\'s walk slowed by the attack it draws 2 squares along stops there too (the same step machinery)', () => {
    const r = corridor([walkCard(6)], { powers: [riderSwing('slowed')] });
    r.d20(19); r.die(4, 2);
    const events = aimTo(r, 'pw-stride', { x: 8, y: 2 });
    assert.ok(has(r.at('hero'), 'slowed'));
    assert.equal(r.at('hero').pos.x, 4);
    assert.equal(ev(events, 'Moved').interrupted, true);
  });

  it('an immediate REACTION that slows the walker as it arrives 2 squares along stops the walk, as the attack would', () => {
    // GIVEN — the orc at (5,3) lashes (immediate reaction) at an enemy that moves beside it; the lash slows
    const lash = power({
      id: 'pw-lash', name: 'Snaring Lash', kind: 'utility', action: 'immediateReaction', usage: { kind: 'atWill' },
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
      trigger: { when: 'enemyMovesAdjacent', who: 'enemy', actionCost: 'immediateReaction', label: 'Snaring Lash', auto: true, then: { usePower: 'Hooking Slam' } },
    });
    const r = walker([riderSwing('slowed'), lash], at(5, 3));
    // WHEN — the hero walks (3,2)…(7,2); it arrives beside the orc on its second square
    r.d20(19); r.die(4, 2);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(7, 2)), mode: 'walk' });
    // THEN — lashed and slowed on arriving, with 2 squares behind it: it goes no farther (and so leaves nothing)
    assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Snaring Lash').length, 1);
    assert.ok(has(r.at('hero'), 'slowed'));
    assert.deepEqual(r.at('hero').pos, at(4, 2));
    assert.equal(evs(events, 'OATaken').length, 0);
  });

  it('negative control: a walker already slowed when it sets out double-moves 2 + 2 unstopped (the rule is for a slow mid-move)', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(2, 2), initiativeBonus: 10, speed: 6, maxHp: 60 }),
      monster('orc', { pos: at(9, 9), initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do(cond('hero', 'slowed'));
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(6, 2)), mode: 'walk', allowDoubleMove: true });
    assert.deepEqual(r.at('hero').pos, at(6, 2));
    assert.equal(ev(events, 'Moved').interrupted, undefined);
  });

  it('a walker slowed BETWEEN two parts of one move action has only its second square left of it', () => {
    // GIVEN — speed 6: one square walked, the move action still open with 5 more
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(2, 2), initiativeBonus: 10, speed: 6, maxHp: 60 }),
      monster('orc', { pos: at(9, 9), initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    // WHEN — slowed before it walks on
    r.do(cond('hero', 'slowed'));
    // THEN — the same move goes one more square (2 in all), not three
    const three = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(3, 2), cell(6, 2)), mode: 'walk' });
    assert.equal(three.legal, false, 'four squares in all would be past the slowed speed');
    const one = r.check({ type: 'Move', actorId: 'hero', path: [cell(4, 2)], mode: 'walk' });
    assert.equal(one.legal, true, one.reasons.join('; '));
    assert.equal(one.cost?.action, 'none', 'the same move action, not a new one');
  });

  it('a SLOWED creature runs 4 squares — its speed of 2 plus the run\'s 2 — never 5 (Rules Compendium Slowed)', () => {
    // RULE — Rules Compendium, Slowed (wording from memory): the creature "can't benefit from bonuses to speed, although
    // it can take actions, such as the run action, that allow it to move farther than its speed". The PHB's "you can't
    // increase your speed above 2", read without that sentence, capped the run at 2; the Phase 3 decisions follow the
    // Compendium, the reading the 4e community plays (ENGINE-SEMANTICS, Movement).
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(2, 2), initiativeBonus: 10, speed: 6, maxHp: 60 }),
      monster('orc', { pos: at(9, 9), initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do(cond('hero', 'slowed'));
    const four = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(6, 2)), mode: 'run' });
    assert.equal(four.legal, true, four.reasons.join('; '));
    const five = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(7, 2)), mode: 'run' });
    assert.equal(five.legal, false, 'the run\'s 2 rides on the slowed speed of 2, not on the unslowed 6');
    // …and a WALK stays at the slowed 2.
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(5, 2)), mode: 'walk' }).legal, false);
  });

  it('an opportunity attack that drops a RANGED attacker cuts its shot off — the shot is never made', () => {
    // GIVEN — a frail archer beside the orc
    const r = walker([monsterAttack('Slam', 8, 'ac', '1d8+3', { id: 'pw-slam', basic: 'melee' })], at(3, 2),
      { maxHp: 5, powers: [bowShot()], weapon: longbow });
    // WHEN — it shoots the far orc; the adjacent orc's attack hits first for 11
    r.d20(19); r.die(8, 8);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bow', targetIds: ['far'] });
    // THEN
    assert.equal(oasBy(events, 'orc').length, 1);
    assert.equal(swingsBy(events, 'hero').length, 0, 'the archer never declares its shot');
    assert.equal(evs(events, 'AttackResolved').filter(a => a.targetId === 'far').length, 0);
  });
});

// ── RC p.240: the charge ─────────────────────────────────────────────────────

describe('Charge (RC p.240: a standard action — move up to your speed, each square closer, then the attack at +1)', () => {
  /** The hero at `from` (default (2,5)), the orc at (8,5), fourteen-square room. */
  function chargeField(heroOver: PcOver = {}, orcAt = at(8, 5)): Runner {
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('hero', { pos: at(2, 5), initiativeBonus: 10, speed: 6, maxHp: 60, ...heroOver }),
      monster('orc', { pos: orcAt, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    return r;
  }
  const charge = (r: Runner, from: { x: number; y: number }, to: { x: number; y: number }): Command =>
    ({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(from.x, from.y), cell(to.x, to.y)) });

  it('an IMMOBILIZED creature cannot charge (the charge is movement)', () => {
    const r = chargeField();
    r.do(cond('hero', 'immobilized'));
    const leg = r.check(charge(r, at(2, 5), at(7, 5)));
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /immobilized/.test(x)), leg.reasons.join('; '));
  });

  it('a SLOWED creature charges 2 squares (speed 2 still meets "at least 2"), never 3', () => {
    const r = chargeField({ pos: at(5, 5) });
    r.do(cond('hero', 'slowed'));
    const two = r.check(charge(r, at(5, 5), at(7, 5)));
    assert.equal(two.legal, true, two.reasons.join('; '));
    const far = chargeField({ pos: at(4, 5) });
    far.do(cond('hero', 'slowed'));
    const three = far.check(charge(far, at(4, 5), at(7, 5)));
    assert.equal(three.legal, false);
    assert.ok(three.reasons.some(x => /up to your speed/.test(x)), three.reasons.join('; '));
  });

  it('a charge longer than the charger\'s speed is refused (the run\'s +2 is not a charge\'s)', () => {
    // GIVEN — speed 6, the orc 8 squares away: the charge would walk 7
    const r = chargeField({}, at(10, 5));
    const leg = r.check(charge(r, at(2, 5), at(9, 5)));
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /up to your speed \(6\)/.test(x)), leg.reasons.join('; '));
  });

  it('a DAZED creature can charge — the charge is the one action it gets — and nothing follows it', () => {
    // GIVEN — dazed going into its turn (RC p.229: a standard, a move or a minor action on its turn)
    const r = chargeField();
    r.do(cond('hero', 'dazed'));
    r.endTurn();
    r.untilTurn('hero');
    // WHEN
    r.d20(12);
    const events = r.do(charge(r, at(2, 5), at(7, 5)));
    // THEN
    assert.equal(evs(events, 'Charged').length, 1);
    assert.equal(swingsBy(events, 'hero').length, 1);
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(7, 6)], mode: 'walk' }).legal, false);
  });

  it('a creature that already took its move action can still charge (the charge is its standard action)', () => {
    const r = chargeField();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 5)], mode: 'walk' });
    r.d20(12);
    const events = r.do(charge(r, at(3, 5), at(7, 5)));
    assert.equal(evs(events, 'Charged').length, 1);
    assert.equal(swingsBy(events, 'hero').length, 1);
  });

  it('after the charge a MINOR action is refused; on the enemy\'s turn the charger still takes its OA, without the +1', () => {
    // GIVEN — the hero carries a minor-action card
    const cry = power({ id: 'pw-cry', name: 'Battle Cry', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'condition', condition: 'grantingAdvantage', duration: 'eont', who: 'self' }] });
    const r = chargeField({ powers: [mba(8), cry] });
    r.d20(12);
    r.do(charge(r, at(2, 5), at(7, 5)));
    // THEN — "no further actions" this turn: the minor action is gone with the rest
    const minor = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cry', targetIds: ['hero'] });
    assert.equal(minor.legal, false);
    assert.ok(minor.reasons.some(x => /charg/.test(x)), minor.reasons.join('; '));
    // WHEN — on its own turn the orc walks away from the charger
    r.untilTurn('orc');
    r.d20(15); r.die(8, 4);
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(9, 5), cell(10, 5)], mode: 'walk' });
    // THEN — the opportunity action is the enemy turn's, and the charge's +1 stayed with the charge
    assert.equal(oasBy(events, 'hero').length, 1);
    const roll = evs(events, 'AttackResolved').find(a => a.attackerId === 'hero');
    assert.ok(roll && !roll.terms.some(t => t.label === 'charge'), 'no charge bonus on the opportunity attack');
  });

  it('NOTED-RULING: a longspear charger may close past the square 2 away to an adjacent one (RC p.240 "each square closer"; the first-printing PHB p.287 read "the nearest square from which you can attack")', () => {
    // RULE: RC p.240, "Each square of movement must bring the creature closer to the target" — the engine's documented
    // reading (ENGINE-SEMANTICS, Charge). The first printing's "nearest square" (wording from memory) would stop it at 2.
    // GIVEN — reach 2 on the weapon and on the charge attack's area, as `heroSetup` builds it
    const r = chargeField({ weapon: longspear, powers: [mba(8, '1d10+4', { area: { kind: 'melee', reach: 2, weapon: true } })] });
    // WHEN — it charges past (6,5), where the attack would already reach, to (7,5)
    const leg = r.check(charge(r, at(2, 5), at(7, 5)));
    // THEN — every square brought it closer, so the RC charge allows it
    assert.equal(leg.legal, true, leg.reasons.join('; '));
  });

  it('NOTED: a charge cannot end in a bull rush (RC p.240: "a melee basic attack against the target or uses bull rush against it")', () => {
    // The Charge command carries no bull-rush choice, and the BullRush verb after the charge is refused as a further
    // action — so the RC's second charge attack is not offered at all (a missing option, not a wrong result).
    const r = chargeField();
    r.d20(12);
    r.do(charge(r, at(2, 5), at(7, 5)));
    const rush = r.check({ type: 'BullRush', actorId: 'hero', targetId: 'orc' });
    assert.equal(rush.legal, false);
  });
});
