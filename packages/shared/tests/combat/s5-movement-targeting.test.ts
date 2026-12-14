/**
 * Rules battery — Update 1, Session S5 (Phase 5): movement and targeting, in
 * the engine.
 *
 * Each row: one phrase family reaching the board — a seat's own destination
 * pick (the window, its answer, the engine's default), a move made BEFORE the
 * attack that brings a far target into reach (and one that does not), a
 * "before or after" move the seat defers, a half-speed and an ability-count
 * shift, a destination that must not end beside an enemy, a teleport that
 * lands the target beside the caster, a swap, a fly speed and a climb speed
 * under a clock, difficult terrain ignored, a teleport and a push refused by
 * their conditions, movement that does not provoke from the target, a
 * conditional third swing (Rain of Blows), an "if both attacks hit" rider, a
 * shift between swings, a secondary that must aim elsewhere, a pick with what
 * hangs on it, a charge the card requires, "make the attack one more time"
 * and an ally's opportunity attack.
 *
 * Contract: ENGINE-SEMANTICS.md §3.9 + the S5 section, and the S5 stage 1
 * contract in plans/proving-grounds/coverage/s5-notes.md.
 *
 * Run: npx tsx --test packages/shared/tests/combat/s5-movement-targeting.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, key, monster, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';
import type { Decision, Effect, PcSetup } from '../../src/combat/index.js';

const AB = { str: 18, con: 16, dex: 16, int: 10, wis: 14, cha: 20 };

/** A duel: the hero at (2,2) acting first, an orc where the row puts it. `seat` makes the hero a player's creature
 *  whose reactions are NOT automatic — the delve's own setting — so the S5 windows open for it. */
function duel(powers: PowerDef[], opts: { orcAt?: { x: number; y: number }; seat?: boolean; hero?: Partial<PcSetup>; extra?: Parameters<typeof encounter>[0]['combatants']; battlefield?: ReturnType<typeof arena>; dice?: number[] } = {}): Runner {
  const r = runner(encounter({
    ...(opts.battlefield ? { battlefield: opts.battlefield } : {}),
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, abilities: AB, powers, ...(opts.seat ? { controller: 'player:u1' } : {}), ...opts.hero }),
      monster('orc', { pos: { ...(opts.orcAt ?? { x: 3, y: 2 }), elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ...(opts.extra ?? []),
    ],
    ...(opts.seat ? { options: { autoPlayerReactions: false } } : {}),
  }));
  r.start();
  // The scripted die's first face for this seed is a 1; the rows that care about a miss queue their own.
  r.d20(...(opts.dice ?? [15, 15, 15, 15, 15, 15]));
  return r;
}

/** A melee weapon attack that always hits (bonus +20 against AC 10). */
function strike(id: string, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name: extra.name ?? 'Strike', keywords: extra.keywords ?? ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
    ...extra,
  });
}

/** A move-action utility that applies its effects to the user. */
function utility(id: string, name: string, effect: Effect[], extra: Partial<PowerDef> = {}): PowerDef {
  return power({ id, name, kind: 'utility', action: 'move', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect, ...extra });
}

const pos = (r: Runner, id: string) => ({ x: r.at(id).pos.x, y: r.at(id).pos.y });
const decisionOf = (events: ReturnType<Runner['do']>): Decision => ev(events, 'DecisionOpened').decision;

// ── The seat's destination window ────────────────────────────────────────

describe('S5 — moveDestination: the seat aims its own teleport; the engine picks when nobody asks', () => {
  it('Fey Step: "Teleport up to 5 squares" opens a window listing every legal square; the answer lands there', () => {
    // GIVEN a player's hero whose reactions are not automatic.
    const r = duel([utility('pw-fey', 'Fey Step', [{ kind: 'teleport', squares: 5, who: 'self' }]), strike('pw-swing')], { seat: true, orcAt: { x: 6, y: 6 } });
    // WHEN the power is used.
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-fey' });
    // THEN a moveDestination window opens for the hero with its candidates, and the hero has not moved yet.
    const d = decisionOf(events);
    assert.equal(d.kind, 'moveDestination');
    if (d.kind !== 'moveDestination') return;
    assert.equal(d.forId, 'hero');
    assert.equal(d.mode, 'teleport');
    assert.equal(d.squares, 5);
    assert.ok(d.candidates.length > 10, `${d.candidates.length} candidates`);
    assert.ok(d.candidates.every(c => Math.max(Math.abs(c.x - 2), Math.abs(c.y - 2)) <= 5));
    assert.deepEqual(pos(r, 'hero'), { x: 2, y: 2 });
    assert.equal(r.state.suspended?.kind, 'attack');
    // WHEN the seat answers with a candidate.
    const target = d.candidates.find(c => c.x === 5 && c.y === 5)!;
    const after = r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, cell: target });
    // THEN the hero teleported there, the window closed and the use finished.
    assert.deepEqual(ev(after, 'Teleported').to, { x: 5, y: 5, elev: 0 });
    assert.deepEqual(pos(r, 'hero'), { x: 5, y: 5 });
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(r.state.suspended, null);
  });

  it('a square outside the window is refused; the engine\'s default answer moves the hero by its own heuristic', () => {
    const r = duel([utility('pw-fey', 'Fey Step', [{ kind: 'teleport', squares: 5, who: 'self' }])], { seat: true, orcAt: { x: 3, y: 2 } });
    const d = decisionOf(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-fey' }));
    if (d.kind !== 'moveDestination') return assert.fail('no window');
    assert.equal(r.check({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, cell: cell(9, 9) }).legal, false);
    r.do({ type: 'ResolveDecision', actorId: 'hero', decisionId: d.id, choice: 'default' });
    // The heuristic teleports away from the adjacent orc.
    const p = pos(r, 'hero');
    assert.ok(Math.max(Math.abs(p.x - 3), Math.abs(p.y - 2)) > 1, `hero at ${p.x},${p.y}`);
    assert.equal(r.state.suspended, null);
  });

  it('with player reactions automatic (the battery\'s default) no window opens: the engine picks at once', () => {
    const r = duel([utility('pw-fey', 'Fey Step', [{ kind: 'teleport', squares: 5, who: 'self' }])], { orcAt: { x: 3, y: 2 } });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-fey' });
    assert.equal(evs(events, 'DecisionOpened').length, 0);
    assert.equal(evs(events, 'Teleported').length, 1);
  });

  it('the effects queued after the move run from the new square (a shift, then a swing at the orc beside the landing)', () => {
    // GIVEN a shift-then-attack card and an orc two squares off.
    const card = utility('pw-lunge', 'Lunge', [{ kind: 'shift', squares: 2, who: 'self' }, { kind: 'usePower', power: '$mba', who: 'target' }], { action: 'standard', area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'enemy' } });
    const mba = strike('pw-mba', { name: 'Melee Basic Attack', basic: 'melee' });
    const r = duel([card, mba], { seat: true, orcAt: { x: 5, y: 2 } });
    const d = decisionOf(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-lunge', targetIds: ['orc'] }));
    if (d.kind !== 'moveDestination') return assert.fail('no window');
    assert.equal(d.mode, 'shift');
    // WHEN the seat shifts beside the orc.
    const after = r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, cell: cell(4, 2) });
    // THEN the basic attack queued after the shift lands from the new square.
    assert.deepEqual(pos(r, 'hero'), { x: 4, y: 2 });
    assert.ok(evs(after, 'AttackDeclared').some(a => a.powerId === 'pw-mba'), 'the queued swing was made');
  });
});

// ── Before the attack ────────────────────────────────────────────────────

describe('S5 — a move before the attack: the target may start that far away', () => {
  it('Relentless Stride shape: a teleport beside the target BEFORE the attack makes a far target legal, and the attack lands', () => {
    const card = strike('pw-stride', { name: 'Relentless Stride', before: [{ kind: 'teleport', squares: 'any', destination: 'adjacentToTarget', who: 'self', timing: 'before' }] });
    const r = duel([card], { orcAt: { x: 7, y: 2 } });
    // The orc is five squares off; the legality reaches through the before-move.
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-stride', targetIds: ['orc'] }).legal, true);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-stride', targetIds: ['orc'] });
    assert.equal(evs(events, 'Teleported').length, 1);
    assert.equal(Math.max(Math.abs(pos(r, 'hero').x - 7), Math.abs(pos(r, 'hero').y - 2)), 1);
    assert.equal(evs(events, 'DamageApplied').length, 1);
    assert.ok(events.findIndex(e => e.body.type === 'Teleported') < events.findIndex(e => e.body.type === 'AttackDeclared'), 'the teleport precedes the declare');
  });

  it('a before-move that cannot reach the target loses the attack (the action stays spent)', () => {
    const card = strike('pw-lunge', { name: 'Lunging Strike', before: [{ kind: 'shift', squares: 1, who: 'self', timing: 'before' }] });
    const r = duel([card], { orcAt: { x: 6, y: 2 } });
    // Legal at reach 1 + 1 square? No: the orc is four squares off.
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-lunge', targetIds: ['orc'] }).legal, false);
    // Two squares off: legal through the shift; the shift lands beside it and the swing follows.
    const r2 = duel([card], { orcAt: { x: 4, y: 2 } });
    const events = r2.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-lunge', targetIds: ['orc'] });
    assert.equal(evs(events, 'Shifted').length, 1);
    assert.equal(evs(events, 'DamageApplied').length, 1);
  });

  it('Angelic Alacrity shape: a mandatory before-attack shift while already adjacent keeps the hero beside the target and opens the seat\'s window (the matrix\'s finding)', () => {
    const card = strike('pw-alacrity', { name: 'Angelic Alacrity', before: [{ kind: 'shift', squares: 2, who: 'self', timing: 'before' }] });
    const r = duel([card], { seat: true, orcAt: { x: 3, y: 2 } });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-alacrity', targetIds: ['orc'] });
    const d = decisionOf(events);
    if (d.kind !== 'moveDestination') return assert.fail('no window');
    // The card prints no destination: the window lists EVERY square the shift reaches (the third review), beside
    // the orc and away from it alike; the engine's own answer stays beside the orc and the attack still lands.
    assert.ok(d.candidates.length > 8, `${d.candidates.length} candidates`);
    assert.ok(d.candidates.some(c => Math.max(Math.abs(c.x - 3), Math.abs(c.y - 2)) === 1), 'a square beside the orc');
    assert.ok(d.candidates.some(c => Math.max(Math.abs(c.x - 3), Math.abs(c.y - 2)) > 1), 'a square away from it');
    assert.ok(d.candidates.some(c => c.x === 2 && c.y === 2), '"up to 2 squares" includes staying put');
    r.do({ type: 'ResolveDecision', actorId: 'hero', decisionId: d.id, choice: 'default' });
    assert.equal(evs(r.log, 'Shifted').length, 1);
    assert.equal(Math.max(Math.abs(pos(r, 'hero').x - 3), Math.abs(pos(r, 'hero').y - 2)), 1, 'the engine keeps the orc in reach');
    assert.equal(evs(r.log, 'DamageApplied').length, 1);
    // A seat that picks its own square moves nothing and the attack still lands; one that picks a square out of
    // reach loses the attack (RC p.236) and the record says so.
    const r3 = duel([card], { seat: true, orcAt: { x: 3, y: 2 } });
    const d3 = decisionOf(r3.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-alacrity', targetIds: ['orc'] }));
    if (d3.kind !== 'moveDestination') return assert.fail('no window');
    const stay = r3.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d3.id, cell: cell(2, 2) });
    assert.equal(evs(stay, 'Shifted').length, 0);
    assert.equal(evs(stay, 'DamageApplied').length, 1);
    const r4 = duel([card], { seat: true, orcAt: { x: 3, y: 2 } });
    const d4 = decisionOf(r4.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-alacrity', targetIds: ['orc'] }));
    if (d4.kind !== 'moveDestination') return assert.fail('no window');
    const far = d4.candidates.find(c => Math.max(Math.abs(c.x - 3), Math.abs(c.y - 2)) > 1)!;
    const lost = r4.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d4.id, cell: far });
    assert.equal(evs(lost, 'AttackLost').length, 1);
    assert.equal(evs(lost, 'DamageApplied').length, 0);
    assert.equal(r4.state.suspended, null);
    // The brain (no seat) does the same without a window.
    const r2 = duel([card], { orcAt: { x: 3, y: 2 } });
    const events2 = r2.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-alacrity', targetIds: ['orc'] });
    assert.equal(evs(events2, 'Shifted').length, 1);
    assert.equal(evs(events2, 'DamageApplied').length, 1);
  });

  it('Nimble Strike shape: a "before or after" shift asks the seat, who may defer it to after the attack', () => {
    const card = strike('pw-nimble', { name: 'Nimble Strike', area: { kind: 'ranged', range: 10, weapon: true }, attack: { vs: 'ac', bonus: 20, kind: 'ranged', weapon: true }, effect: [{ kind: 'shift', squares: 1, who: 'self', timing: 'either' }] });
    const r = duel([card], { seat: true, orcAt: { x: 6, y: 2 } });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-nimble', targetIds: ['orc'] });
    const d = decisionOf(events);
    if (d.kind !== 'moveDestination') return assert.fail('no window');
    assert.equal(d.canDefer, true);
    assert.equal(evs(events, 'AttackDeclared').length, 0, 'the attack waits');
    // WHEN the seat defers.
    const after = r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, defer: true });
    // THEN the attack resolves, and the shift is offered again after it (the effect stage's window).
    assert.equal(evs(after, 'AttackDeclared').length, 1);
    assert.equal(evs(after, 'DamageApplied').length, 1);
    const d2 = decisionOf(after);
    assert.equal(d2.kind, 'moveDestination');
    if (d2.kind !== 'moveDestination') return;
    assert.equal(d2.canDefer, undefined);
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d2.id, cell: d2.candidates[0] });
    assert.deepEqual(pos(r, 'hero'), d2.candidates[0]);
    assert.equal(r.state.suspended, null);
  });

  it('the brain\'s heuristic for "before or after": it moves first only when the target is out of reach', () => {
    const card = strike('pw-nimble', { name: 'Nimble Strike', effect: [{ kind: 'shift', squares: 1, who: 'self', timing: 'either' }] });
    // Adjacent already: the shift waits until after the attack.
    const r = duel([card], { orcAt: { x: 3, y: 2 } });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-nimble', targetIds: ['orc'] });
    assert.ok(events.findIndex(e => e.body.type === 'AttackDeclared') < events.findIndex(e => e.body.type === 'Shifted'), 'attack, then shift');
    // Two squares off: the shift comes first and the attack lands.
    const r2 = duel([card], { orcAt: { x: 4, y: 2 } });
    const events2 = r2.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-nimble', targetIds: ['orc'] });
    assert.ok(events2.findIndex(e => e.body.type === 'Shifted') < events2.findIndex(e => e.body.type === 'AttackDeclared'), 'shift, then attack');
    assert.equal(evs(events2, 'DamageApplied').length, 1);
  });
});

// ── Distances and destinations ───────────────────────────────────────────

describe('S5 — half a speed, an ability count, and a destination that must not end beside an enemy', () => {
  it('"shift up to half your speed" reaches floor(speed / 2); "a number of squares equal to your Wisdom modifier" reaches the modifier', () => {
    // The seat's window says how far the move reaches (the engine's own pick may stop short of it).
    const r = duel([utility('pw-dodge', 'Timely Dodge', [{ kind: 'shift', squares: 'halfSpeed', who: 'self' }])], { seat: true, orcAt: { x: 3, y: 2 }, hero: { speed: 6 } });
    const d = decisionOf(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-dodge' }));
    assert.equal(d.kind === 'moveDestination' ? d.squares : -1, 3);
    const r2 = duel([utility('pw-stride', 'Invigorating Stride', [{ kind: 'shift', squares: 0, ability: 'wis', who: 'self' }])], { seat: true, orcAt: { x: 3, y: 2 } });
    const d2 = decisionOf(r2.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stride' }));
    // Wisdom 14 → +2.
    assert.equal(d2.kind === 'moveDestination' ? d2.squares : -1, 2);
  });

  it('"must not end the shift adjacent to any enemy": the landing square is never beside one', () => {
    const r = duel([utility('pw-stride', 'Invigorating Stride', [{ kind: 'shift', squares: 3, destination: 'notAdjacentToEnemies', who: 'self' }])], { orcAt: { x: 3, y: 2 }, extra: [monster('orc2', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: -5 })] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stride' });
    const p = pos(r, 'hero');
    for (const id of ['orc', 'orc2']) assert.ok(Math.max(Math.abs(p.x - r.at(id).pos.x), Math.abs(p.y - r.at(id).pos.y)) > 1, `hero at ${p.x},${p.y} is beside ${id}`);
  });

  it('Recall Ally shape: "You teleport the target to a square adjacent to you" lands the ally beside the caster', () => {
    const recall = power({ id: 'pw-recall', name: 'Recall Ally', kind: 'utility', action: 'move', area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'ally' }, effect: [{ kind: 'teleport', squares: 'any', destination: 'adjacentToSelf', who: 'target' }] });
    const r = duel([recall], { orcAt: { x: 9, y: 9 }, extra: [pc('ally', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: -5, abilities: AB })] });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-recall', targetIds: ['ally'] });
    assert.equal(ev(events, 'Teleported').combatantId, 'ally');
    assert.equal(Math.max(Math.abs(pos(r, 'ally').x - 2), Math.abs(pos(r, 'ally').y - 2)), 1);
  });

  it('Dimension Swap shape: a teleport swap exchanges the two squares and provokes nothing', () => {
    const swap = power({ id: 'pw-swap', name: 'Dimension Swap', kind: 'utility', action: 'move', area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'ally' }, effect: [{ kind: 'swapPlaces', mode: 'teleport' }] });
    const r = duel([swap], { orcAt: { x: 3, y: 2 }, extra: [pc('ally', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: -5, abilities: AB })] });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-swap', targetIds: ['ally'] });
    assert.deepEqual(pos(r, 'hero'), { x: 5, y: 5 });
    assert.deepEqual(pos(r, 'ally'), { x: 2, y: 2 });
    assert.equal(evs(events, 'Teleported').length, 2);
    assert.equal(evs(events, 'OAProvoked').length, 0);
  });
});

// ── Speeds, modes and the denials ────────────────────────────────────────

describe('S5 — speeds and modes under a clock, and the conditions that refuse a move', () => {
  it('Fly: "a fly speed of 8 until the end of your next turn" is a flying condition with the value, and a fly move reaches it', () => {
    const r = duel([utility('pw-fly', 'Fly', [{ kind: 'moveMode', mode: 'fly', value: 8, duration: 'eont', who: 'self' }], { action: 'standard' })], { orcAt: { x: 9, y: 9 }, hero: { speed: 5 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-fly' });
    const fly = r.at('hero').conditions.find(c => c.kind === 'flying');
    assert.ok(fly, 'flying');
    assert.equal(fly!.data?.value, 8);
    // Eight squares of flight in one move action (the walking speed is 5).
    const path = Array.from({ length: 8 }, (_, i) => cell(2 + i + 1 <= 10 ? 3 + i : 10, 2));
    const leg = r.check({ type: 'Move', actorId: 'hero', path, mode: 'fly' });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
  });

  it('a climb speed granted under a clock is the climb mode\'s speed; ignoring difficult terrain makes it cost one', () => {
    const r = duel([utility('pw-climb', 'Spider Scuttle', [{ kind: 'moveMode', mode: 'climb', value: 'speed', duration: 'eont', who: 'self' }, { kind: 'moveMode', mode: 'ignoreDifficultTerrain', duration: 'eont', who: 'self' }])],
      { orcAt: { x: 9, y: 9 }, hero: { speed: 6 }, battlefield: arena(12, 12, { difficult: [key(3, 2), key(4, 2), key(5, 2)] }) });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-climb' });
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'moveSpeed' && c.data?.moveMode === 'climb' && c.data?.value === 6));
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'ignoreDifficultTerrain'));
    // Six squares through three difficult ones: cost 6, not 9.
    const leg = r.check({ type: 'Move', actorId: 'hero', path: [cell(3, 2), cell(4, 2), cell(5, 2), cell(6, 2), cell(7, 2), cell(8, 2)], mode: 'walk' });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.cost.squares, 6);
  });

  it('"cannot teleport" refuses a teleport; "cannot be pulled, pushed, or slid" refuses a push', () => {
    const r = duel([utility('pw-fey', 'Fey Step', [{ kind: 'teleport', squares: 5, who: 'self' }])], { orcAt: { x: 3, y: 2 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'cannotTeleport', duration: 'eont', who: 'self' } });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-fey' });
    assert.equal(evs(events, 'Teleported').length, 0);
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(5, 5)], mode: 'teleport' }).legal, false);
    const r2 = duel([strike('pw-shove', { hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }, { kind: 'forcedMove', move: 'push', squares: 2, who: 'target' }] })], { orcAt: { x: 3, y: 2 } });
    r2.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'noForcedMove', duration: 'eont', who: 'target' } });
    const events2 = r2.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shove', targetIds: ['orc'] });
    assert.equal(evs(events2, 'ForcedMoved').length, 0);
    assert.deepEqual(pos(r2, 'orc'), { x: 3, y: 2 });
  });

  it('a pull "to a square adjacent to you" with no count lands the target beside the puller', () => {
    const pull = power({ id: 'pw-pull', name: 'Stroke of Doom', area: { kind: 'ranged', range: 10, weapon: true }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'fort', bonus: 20, kind: 'ranged', weapon: true }, hit: [{ kind: 'forcedMove', move: 'pull', squares: 'any', destination: 'adjacentToSelf', who: 'target' }], keywords: ['weapon'] });
    const r = duel([pull], { orcAt: { x: 7, y: 2 } });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-pull', targetIds: ['orc'] });
    assert.equal(ev(events, 'ForcedMoved').move, 'pull');
    assert.equal(Math.max(Math.abs(pos(r, 'orc').x - 2), Math.abs(pos(r, 'orc').y - 2)), 1);
  });
});

// ── Opportunity attacks and the move ─────────────────────────────────────

describe('S5 — movement that does not provoke from the target', () => {
  it('Battering Ram shape: a move with noProvoke \'target\' provokes from a second adjacent enemy but not from the target', () => {
    const card = strike('pw-ram', { name: 'Battering Ram', effect: [{ kind: 'move', squares: 3, who: 'self', noProvoke: 'target', destination: 'awayFromEnemies' }] });
    const r = duel([card], { orcAt: { x: 3, y: 2 }, extra: [monster('orc2', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: -5, maxHp: 200 })] });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-ram', targetIds: ['orc'] });
    const provoked = evs(events, 'OAProvoked').map(o => o.byId);
    assert.ok(!provoked.includes('orc'), 'the target never provoked');
    assert.ok(provoked.includes('orc2'), 'the other enemy did');
  });

  it('a standalone "this movement does not provoke" lands as the turn\'s no-provoke condition, and a walk then provokes nobody', () => {
    const r = duel([utility('pw-free', 'Spirit Walk', [{ kind: 'noProvoke', scope: 'move' }], { action: 'minor' })], { orcAt: { x: 3, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-free' });
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'noProvokeMove'));
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3), cell(2, 4), cell(2, 5)], mode: 'walk' });
    assert.equal(evs(events, 'OAProvoked').length, 0);
  });
});

// ── Multi-hit ────────────────────────────────────────────────────────────

describe('S5 — the conditional third swing, the "if both attacks hit" rider and the shift between swings', () => {
  it('Rain of Blows: two swings, a third when wielding a spear with Dexterity 15+, and none extra with a longsword', () => {
    const rain = strike('pw-rain', { name: 'Rain of Blows', targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2, extraAttacks: [{ count: 1, predicate: { kind: 'and', all: [{ kind: 'weaponGroup', any: ['flail', 'light blade', 'spear'] }, { kind: 'self.ability', ability: 'dex', min: 15 }] } }] } });
    const spear = { name: 'Longspear', groups: ['spear', 'polearm'], damageDie: '1d10', proficiencyBonus: 2, enhancement: 0, twoHanded: true, reach: 2 };
    const r = duel([rain], { orcAt: { x: 3, y: 2 }, hero: { weapon: spear } });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-rain', targetIds: ['orc'] });
    assert.equal(evs(events, 'AttackResolved').length, 3);
    const r2 = duel([rain], { orcAt: { x: 3, y: 2 } });
    const events2 = r2.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-rain', targetIds: ['orc'] });
    assert.equal(evs(events2, 'AttackResolved').length, 2);
  });

  it('Stunning Steel shape: "if both attacks hit" fires once both have; "if one attack hits" fires on the first', () => {
    const both: Effect = { kind: 'when', predicate: { kind: 'attackHits', count: 'both' }, then: [{ kind: 'condition', condition: 'stunned', duration: 'saveEnds', who: 'target' }] };
    const one: Effect = { kind: 'when', predicate: { kind: 'attackHits', count: 'atLeastOne' }, then: [{ kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' }] };
    const steel = strike('pw-steel', { name: 'Stunning Steel', targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2 }, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }, one, both] });
    // Both hit (bonus +20).
    const r = duel([steel], { orcAt: { x: 3, y: 2 } });
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-steel', targetIds: ['orc'] });
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'stunned'));
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'immobilized'));
    // The first hits, the second rolls a natural 1: immobilized only.
    const r2 = duel([steel], { orcAt: { x: 3, y: 2 }, dice: [15, 1] });
    r2.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-steel', targetIds: ['orc'] });
    assert.ok(r2.at('orc').conditions.some(c => c.kind === 'immobilized'));
    assert.ok(!r2.at('orc').conditions.some(c => c.kind === 'stunned'));
  });

  it('Darting Grace Strike shape: a shift between the swings of one use, none after the last', () => {
    const card = strike('pw-dart', { name: 'Darting Grace Strike', targets: { count: 'one', filter: 'enemy', attacksPerTarget: 3 }, betweenAttacks: [{ kind: 'shift', squares: 1, who: 'self', timing: 'afterEachAttack', destination: 'adjacentToTarget' }] });
    const r = duel([card], { orcAt: { x: 3, y: 2 } });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-dart', targetIds: ['orc'] });
    assert.equal(evs(events, 'AttackResolved').length, 3);
    assert.equal(evs(events, 'Shifted').length, 2);
  });
});

// ── Targeting ────────────────────────────────────────────────────────────

describe('S5 — the secondary that aims elsewhere, the pick, the repeat and the ally\'s opportunity attack', () => {
  it('Hack and Hew shape: "one creature other than the primary target" swings at the other orc, never the first', () => {
    const secondary = strike('pw-hew-2', { name: 'Hack and Hew (secondary)', targets: { count: 'one', filter: 'creature', exclude: 'primaryTarget' } });
    const card = strike('pw-hew', { name: 'Hack and Hew', secondary, secondaryAlways: true });
    const r = duel([card], { orcAt: { x: 3, y: 2 }, extra: [monster('orc2', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: -5, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } })] });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-hew', targetIds: ['orc'] });
    const declared = evs(events, 'AttackDeclared');
    assert.deepEqual(declared.map(d => [d.powerId, d.targetIds[0]]), [['pw-hew', 'orc'], ['pw-hew-2', 'orc2']]);
  });

  it('Divine Bodyguard shape: "Choose an ally within 5 squares" asks the seat, and what follows lands on the pick', () => {
    const card = utility('pw-guard', 'Divine Bodyguard', [{ kind: 'choose', who: 'oneAllyWithin5', then: [{ kind: 'defenseBonus', value: 2, which: 'all', duration: 'eont', who: 'ally' }] }], { action: 'minor' });
    const r = duel([card], { seat: true, orcAt: { x: 9, y: 9 }, extra: [pc('ally1', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: -5, abilities: AB }), pc('ally2', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: -6, abilities: AB })] });
    const d = decisionOf(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-guard' }));
    assert.equal(d.kind, 'chooseTarget');
    if (d.kind !== 'chooseTarget') return;
    assert.deepEqual([...d.candidates].sort(), ['ally1', 'ally2']);
    r.do({ type: 'ChooseTarget', actorId: 'hero', decisionId: d.id, targetId: 'ally2' });
    assert.ok(r.at('ally2').conditions.some(c => c.kind === 'defenseBonus'));
    assert.ok(!r.at('ally1').conditions.some(c => c.kind === 'defenseBonus'));
  });

  it('Twin Panthers shape: "make the attack one more time against the same target or a different one" repeats this power at the same target', () => {
    const card = strike('pw-twin', { name: 'Twin Panthers', area: { kind: 'ranged', range: 5 }, attack: { vs: 'ref', bonus: 20, kind: 'ranged' }, keywords: ['implement'], effect: [{ kind: 'usePower', power: '$this', times: 1, who: 'targetOrNew' }] });
    const r = duel([card], { orcAt: { x: 4, y: 2 } });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-twin', targetIds: ['orc'] });
    assert.equal(evs(events, 'AttackDeclared').filter(d => d.powerId === 'pw-twin').length, 2);
    assert.equal(evs(events, 'DamageApplied').length, 2);
  });

  it('Forced Opportunity shape: an ally adjacent to the target makes an opportunity attack against it', () => {
    const mba = strike('pw-mba', { name: 'Melee Basic Attack', basic: 'melee' });
    const card = strike('pw-forced', { name: 'Forced Opportunity', area: { kind: 'ranged', range: 10 }, attack: { vs: 'will', bonus: 20, kind: 'ranged' }, keywords: ['implement'], hit: [{ kind: 'usePower', power: '$mba', who: 'target', by: 'ally', opportunity: true }] });
    const r = duel([card], { orcAt: { x: 5, y: 2 }, extra: [pc('ally', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: -5, abilities: AB, powers: [mba] })] });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-forced', targetIds: ['orc'] });
    const swing = evs(events, 'AttackDeclared').find(d => d.attackerId === 'ally');
    assert.ok(swing, 'the ally swung');
    assert.equal(swing!.targetIds[0], 'orc');
  });

  it('"One ally within 5 squares of you can shift 1 square" on a two-target power moves the ally ONCE (the review\'s finding)', () => {
    const card = strike('pw-rally', { name: 'Rallying Strike', area: { kind: 'closeBurst', size: 2 }, targets: { count: 'two', filter: 'enemy' }, attack: { vs: 'ac', bonus: 20, kind: 'close' }, effect: [{ kind: 'shift', squares: 1, who: 'oneAllyWithin5' }] });
    const r = duel([card], { orcAt: { x: 3, y: 2 }, extra: [monster('orc2', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: -5, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }), pc('ally', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: -6, abilities: AB })] });
    // 0.8.353 (T-ALLYSHIFT): the engine's square for a granted shift is defensive — the ally stands beside orc2 so it steps
    // away (an ally with no enemy beside it now stays put, which would not show the once-only rule).
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-rally', targetIds: ['orc', 'orc2'] });
    assert.equal(evs(events, 'AttackResolved').length, 2);
    assert.equal(evs(events, 'Shifted').filter(s => s.combatantId === 'ally').length, 1);
  });

  it('Goring Charge shape: Attack with a card whose use is a charge charges along the engine\'s path, and is refused when adjacent', () => {
    const card = strike('pw-gore', { name: 'Goring Charge', charge: 'required', chargeable: true, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }, { kind: 'knockProne', who: 'target' }] });
    const r = duel([card], { orcAt: { x: 6, y: 2 } });
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-gore', targetIds: ['orc'] }).legal, true);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-gore', targetIds: ['orc'] });
    assert.equal(evs(events, 'Charged').length, 1);
    assert.equal(evs(events, 'DamageApplied').length, 1);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'prone'));
    assert.equal(r.at('hero').actions.standard, 0);
    const r2 = duel([card], { orcAt: { x: 3, y: 2 } });
    const leg = r2.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-gore', targetIds: ['orc'] });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /charg/i.test(x)), leg.reasons.join('|'));
  });

  it('"make a charge attack against a different target" as an effect: the swinger charges the other enemy with its basic attack', () => {
    const mba = strike('pw-mba', { name: 'Melee Basic Attack', basic: 'melee' });
    const card = strike('pw-murder', { name: 'Murderous Assault', effect: [{ kind: 'charge', who: 'newTarget' }] });
    const r = duel([card, mba], { orcAt: { x: 3, y: 2 }, extra: [monster('orc2', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: -5, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } })] });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-murder', targetIds: ['orc'] });
    const charge = ev(events, 'Charged');
    assert.equal(charge.targetId, 'orc2');
    assert.ok(evs(events, 'AttackDeclared').some(d => d.powerId === 'pw-mba' && d.targetIds[0] === 'orc2'));
  });
});
