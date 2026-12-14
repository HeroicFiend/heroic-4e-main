/**
 * Frozen pass58 source oracles: retained Martial Power pp41-42, Sentinel
 * Animal Companion transcription in pass49-companion-public.json, pass52 packet.
 * Normal actions use public commands; no action-budget or turn-index injection.
 * Transition timing is an explicit engine convention, not additional book text:
 * living-owner activation; absent/dead Ranger native slot; independent spending
 * persists across mode flips, without limiting extra owner-paid commands.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { arena, pc, monster, power, runner, evs } from './harness.js';
import { createEncounter, replayEvents } from '../../src/combat/index.js';
import { distanceBetween } from '../../src/combat/geometry.js';
import type { Command, EncounterSetup, PowerDef, TriggerDef } from '../../src/combat/types.js';

type Family = 'ranger-beast' | 'sentinel-animal' | 'hired' | 'summon';
const bite = power({ id: 'review58-bite', name: 'Review bite', basic: 'melee',
  area: { kind: 'melee', reach: 1, weapon: true }, attack: { kind: 'melee', vs: 'ac', bonus: 30, weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }] });
const minor = power({ id: 'review58-minor', name: 'Review minor action', action: 'minor', kind: 'utility',
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'heal', tempHp: 1, who: 'self' }] });
const free = power({ ...minor, id: 'review58-free', name: 'Review free action', action: 'free' });

function scene(family: Family, opts: { ownerX?: number; petX?: number; y?: number; foeX?: number;
  unconscious?: boolean; removed?: boolean; dead?: boolean; hazard?: boolean; triggers?: TriggerDef[] } = {}) {
  const y = opts.y ?? 3;
  const petX = opts.petX ?? 4;
  const setup: EncounterSetup = {
    seed: 58, battlefield: arena(36, 12, opts.hazard ? { hazard: ['7,3'], hazardDamage: { '7,3': { amount: 10, type: 'fire' } } } : {}),
    options: { mode: 'delve', exploration: false, autoPlayerReactions: true, knockOutPolicy: 'kill',
      autoRolls: { initiative: false, saves: true, deathSaves: true } },
    combatants: [
      pc('owner', { controller: 'host', initiativeBonus: 100, pos: { x: opts.ownerX ?? 3, y, elev: 0 }, maxHp: 100,
        speed: 3, actionPoints: 1, ...(opts.unconscious ? { conditions: [{ kind: 'unconscious' as const, duration: { kind: 'permanent' as const } }] } : {}) }),
      monster('pet', { side: 'party', controller: 'host', ownerId: 'owner', initiativeBonus: 80,
        companion: { kind: family === 'ranger-beast' ? 'beast' : family === 'sentinel-animal' ? 'animal' : family === 'hired' ? 'character' : 'summon',
          acts: family === 'hired' ? 'ownTurn' : 'ownersTurn',
          ...(family === 'ranger-beast' || family === 'sentinel-animal' ? { sharedMovement: family } : {}) },
        pos: { x: petX, y, elev: 0 }, maxHp: 100, speed: 3, powers: [bite, minor, free],
        passives: { triggers: opts.triggers ?? [] } }),
      pc('ally', { controller: 'host', initiativeBonus: 40, pos: { x: 30, y: 8, elev: 0 }, maxHp: 100 }),
      monster('foe', { initiativeBonus: 0, pos: { x: opts.foeX ?? petX + 1, y, elev: 0 }, maxHp: 500, powers: [bite] }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  if (opts.removed) r.do({ type: 'RemoveCombatant', actorId: 'host', combatantId: 'owner', reason: 'absent from encounter' });
  if (opts.dead) r.do({ type: 'SetHp', actorId: 'host', targetId: 'owner', hp: -100 });
  r.start();
  r.d20(...Array(30).fill(10));
  return { setup, r };
}
type Scene = ReturnType<typeof scene>;
const attack = (): Command => ({ type: 'Attack', actorId: 'pet', powerId: bite.id, targetIds: ['foe'] });
const utility = (p: PowerDef): Command => ({ type: 'UsePower', actorId: 'pet', powerId: p.id });
function replay(s: Scene) {
  const result = replayEvents(s.setup, JSON.parse(JSON.stringify(s.r.log)), s.r.state.rngLog);
  assert.deepEqual(result.rejected, []);
  assert.equal(result.rolls.used, result.rolls.recorded);
  assert.deepEqual(result.state, s.r.state);
}
function normalPool(s: Scene, id = 'owner') {
  const a = s.r.at(id).actions;
  return { standard: a.standard, move: a.move, minor: a.minor };
}
function refuse(s: Scene, cmd: Command) {
  const before = structuredClone(s.r.state);
  assert.equal(s.r.check(cmd).legal, false);
  assert.deepEqual(s.r.state, before);
}
function applyUnconscious(s: Scene) {
  s.r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'ally', targetId: 'owner',
    effect: { kind: 'condition', condition: 'unconscious', duration: 'permanent' } });
}
function recover(s: Scene) {
  for (const c of [...s.r.at('owner').conditions].filter(c => c.kind === 'unconscious')) {
    s.r.do({ type: 'RemoveCondition', actorId: 'host', targetId: 'owner', effectId: c.id });
  }
}

test('Ranger with an unconscious adjacent owner uses its own standard, move and minor on the owner activation; replay', () => {
  const s = scene('ranger-beast', { unconscious: true });
  assert.equal(s.r.turn(), 'owner');
  const ownerBefore = normalPool(s);
  s.r.do(attack());
  s.r.do({ type: 'Move', actorId: 'pet', mode: 'shift', path: [{ x: 4, y: 4 }] });
  s.r.do(utility(minor));
  assert.deepEqual(normalPool(s, 'pet'), { standard: 0, move: 0, minor: 0 });
  assert.deepEqual(normalPool(s), ownerBefore);
  refuse(s, attack());
  assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'pet' && e.outcome === 'hit').length, 1);
  replay(s);
});

for (const state of ['dead', 'removed'] as const) test(`Ranger ${state} owner gets a native activation once per round without owner payment; replay`, () => {
  const s = scene('ranger-beast', { [state]: true });
  s.r.untilTurn('pet');
  const firstRound = s.r.state.round;
  const ownerBefore = normalPool(s);
  s.r.do(attack());
  s.r.do({ type: 'Move', actorId: 'pet', mode: 'shift', path: [{ x: 4, y: 4 }] });
  s.r.do(utility(minor));
  assert.deepEqual(normalPool(s), ownerBefore);
  refuse(s, attack());
  s.r.endTurn();
  s.r.untilTurn('pet');
  assert.ok(s.r.state.round > firstRound, 'no second fallback activation in the same round');
  s.r.do(attack());
  assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'pet').length, 2);
  replay(s);
});

test('Sentinel unconscious owner grants one independent normal action at the owner activation; replay', () => {
  const s = scene('sentinel-animal', { unconscious: true });
  assert.equal(s.r.turn(), 'owner');
  const ownerBefore = normalPool(s);
  s.r.do(attack());
  assert.deepEqual(normalPool(s), ownerBefore);
  refuse(s, utility(minor));
  refuse(s, { type: 'Move', actorId: 'pet', mode: 'shift', path: [{ x: 4, y: 4 }] });
  replay(s);
});

for (const choice of ['standard', 'move', 'minor'] as const) test(`Sentinel at21 chooses ${choice} as its one independent normal action; replay`, () => {
  const s = scene('sentinel-animal', { ownerX: 1, petX: 22 });
  assert.equal(distanceBetween(s.r.at('owner'), s.r.at('pet')), 21);
  const ownerBefore = normalPool(s);
  if (choice === 'standard') s.r.do(attack());
  else if (choice === 'minor') s.r.do(utility(minor));
  else s.r.do({ type: 'Move', actorId: 'pet', mode: 'shift', path: [{ x: 22, y: 4 }] });
  assert.deepEqual(normalPool(s), ownerBefore);
  refuse(s, attack());
  refuse(s, utility(minor));
  refuse(s, { type: 'Move', actorId: 'pet', mode: 'shift', path: [{ x: 21, y: 4 }] });
  s.r.do(utility(free));
  assert.deepEqual(normalPool(s), ownerBefore);
  replay(s);
});

test('commanded family actions still debit owner at range20 and owner AP buys an extra command; replay', () => {
  for (const family of ['ranger-beast', 'sentinel-animal'] as const) {
    const s = scene(family, { ownerX: 2, petX: 22 });
    assert.equal(distanceBetween(s.r.at('owner'), s.r.at('pet')), 20);
    s.r.do(attack());
    assert.equal(s.r.at('owner').actions.standard, 0);
    s.r.do({ type: 'SpendActionPoint', actorId: 'owner' });
    s.r.do(attack());
    assert.equal(s.r.at('owner').actions.standard, 0);
    assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'pet').length, 2);
    replay(s);
  }
});

test('Sentinel range flips retain independent expenditure but permit owner-paid and AP commands; replay', () => {
  const s = scene('sentinel-animal', { ownerX: 1, petX: 22 });
  s.r.do(attack()); // Independent standard.
  assert.equal(s.r.at('owner').actions.standard, 1);
  s.r.do({ type: 'Move', actorId: 'owner', mode: 'walk', path: [{ x: 2, y: 3 }] });
  s.r.do(attack()); // Owner standard: no creature-pool cap.
  s.r.do({ type: 'SpendActionPoint', actorId: 'owner' });
  s.r.do(attack()); // A second purchased command must still work.
  // ENGINE_SCHEMA 62: the owner's one move action was spent on the walk above and the attacks ended it — the
  // second square used to ride the leftover of that move (the 5e split move); it is refused now, and the
  // independence check below never depended on it.
  refuse(s, { type: 'Move', actorId: 'owner', mode: 'walk', path: [{ x: 1, y: 3 }] });
  refuse(s, attack()); // The prior independent allowance was not refilled.
  const round = s.r.state.round;
  while (s.r.state.round === round) {
    s.r.endTurn();
    if (s.r.state.round === round) refuse(s, attack());
  }
  assert.equal(s.r.turn(), 'owner');
  s.r.do(attack()); // Exactly the next owner activation restores independence.
  assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'pet').length, 4);
  replay(s);
});

test('Ranger recovery and relapse do not refill independent actions; owner AP commands remain available; replay', () => {
  const s = scene('ranger-beast', { unconscious: true });
  s.r.do(attack());
  recover(s);
  s.r.do(attack());
  s.r.do({ type: 'SpendActionPoint', actorId: 'owner' });
  s.r.do(attack());
  applyUnconscious(s);
  refuse(s, attack());
  assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'pet').length, 3);
  replay(s);
});

test('Ranger owner removal after independent action does not grant a fallback refill in the same round; replay', () => {
  const s = scene('ranger-beast', { unconscious: true });
  s.r.do(attack());
  const round = s.r.state.round;
  s.r.do({ type: 'RemoveCombatant', actorId: 'host', combatantId: 'owner', reason: 'leaves encounter mid-activation' });
  for (let i = 0; i < 8 && s.r.state.round === round; i++) {
    if (s.r.turn() === 'pet') refuse(s, attack());
    s.r.endTurn();
  }
  assert.ok(s.r.state.round > round);
  s.r.untilTurn('pet');
  s.r.do(attack());
  assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'pet').length, 2);
  replay(s);
});

test('free/granted actions do not spend Sentinel independent allowance or owner commands; replay', () => {
  const s = scene('sentinel-animal', { ownerX: 1, petX: 22 });
  const ownerBefore = normalPool(s);
  const petBefore = normalPool(s, 'pet');
  s.r.do(utility(free));
  s.r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'pet', targetId: 'foe',
    effect: { kind: 'usePower', power: bite.id, who: 'target' } });
  assert.deepEqual(normalPool(s), ownerBefore);
  assert.deepEqual(normalPool(s, 'pet'), petBefore);
  assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'pet').length, 1);
  s.r.do(attack());
  refuse(s, attack());
  assert.deepEqual(normalPool(s), ownerBefore);
  replay(s);
});

test('independent Sentinel forbids immediate responses but allows free responses; ordinary summon immediate is unchanged', () => {
  const triggers: TriggerDef[] = ['immediateReaction', 'free'].map(actionCost => ({
    when: 'attacked', who: 'enemy', actionCost: actionCost as 'immediateReaction' | 'free', auto: true,
    label: `review58-${actionCost}`, then: { effects: [{ kind: 'heal', tempHp: 1, who: 'self' }] },
  }));
  for (const family of ['sentinel-animal', 'summon'] as const) {
    const s = scene(family, { ownerX: 1, petX: 22, triggers });
    s.r.untilTurn('foe');
    const events = s.r.do({ type: 'Attack', actorId: 'foe', powerId: bite.id, targetIds: ['pet'] });
    const labels = evs(events, 'TriggerFired').filter(e => e.ownerId === 'pet').map(e => e.label);
    assert.ok(labels.includes('review58-free'));
    assert.equal(labels.includes('review58-immediateReaction'), family === 'summon');
    replay(s);
  }
});

test('Ranger protective movement takes safe progress toward incapacitated owner rather than hazard or retreat; replay', () => {
  const s = scene('ranger-beast', { unconscious: true, ownerX: 2, petX: 8, foeX: 22, hazard: true });
  const ownerBefore = normalPool(s);
  if (s.r.at('pet').pos.x === 8) {
    refuse(s, { type: 'Move', actorId: 'pet', mode: 'walk', path: [{ x: 9, y: 3 }] });
    refuse(s, { type: 'Move', actorId: 'pet', mode: 'walk', acceptHazard: true,
      path: [{ x: 7, y: 3 }, { x: 6, y: 3 }, { x: 5, y: 3 }] });
    s.r.do({ type: 'Move', actorId: 'pet', mode: 'walk', path: [{ x: 7, y: 2 }, { x: 6, y: 2 }, { x: 5, y: 2 }] });
  }
  assert.ok(distanceBetween(s.r.at('pet'), s.r.at('owner')) <= 3, 'full speed safe progress is available');
  assert.equal(s.r.at('pet').hp, 100);
  assert.deepEqual(normalPool(s), ownerBefore);
  assert.equal(s.r.at('owner').actions.sharedMoves, undefined);
  replay(s);
});

test('Sentinel owner death removes animal rather than creating an independent character turn; replay', () => {
  const s = scene('sentinel-animal');
  s.r.do({ type: 'SetHp', actorId: 'host', targetId: 'owner', hp: -100 });
  assert.equal(s.r.at('owner').status.dead, true);
  assert.equal(s.r.at('pet').status.removed, true);
  refuse(s, attack());
  replay(s);
});

test('hired companion pays on its own turn; unmarked summon keeps owner payment and no independent slot; replay', () => {
  for (const family of ['hired', 'summon'] as const) {
    const s = scene(family);
    if (family === 'hired') s.r.untilTurn('pet');
    s.r.do(attack());
    assert.equal(s.r.at('owner').actions.standard, family === 'hired' ? 1 : 0);
    if (family === 'hired') assert.equal(s.r.at('pet').actions.standard, 0);
    else {
      const round = s.r.state.round;
      while (s.r.state.round === round) {
        s.r.endTurn();
        assert.notEqual(s.r.turn(), 'pet');
      }
    }
    replay(s);
  }
});

test('returning owner later in the same round cannot reopen an orphan Ranger activation or clocks, but paid AP commands work; replay', () => {
  // Public AddCombatant models an absent owner joining. No resurrection command,
  // action-budget injection, or initiative manipulation is needed for this edge.
  const setup: EncounterSetup = {
    seed: 58, battlefield: arena(16, 12),
    options: { mode: 'delve', exploration: false, autoPlayerReactions: true, autoRolls: { initiative: false } },
    combatants: [
      monster('pet', { side: 'party', controller: 'host', ownerId: 'owner', initiativeBonus: 100,
        companion: { kind: 'beast', acts: 'ownersTurn', sharedMovement: 'ranger-beast' },
        pos: { x: 4, y: 3, elev: 0 }, maxHp: 100, powers: [bite, minor, free] }),
      pc('ally', { initiativeBonus: 80, pos: { x: 10, y: 8, elev: 0 } }),
      monster('foe', { initiativeBonus: 0, pos: { x: 5, y: 3, elev: 0 }, maxHp: 500, powers: [] }),
    ],
  };
  const s = { setup, r: runner(createEncounter(structuredClone(setup))) };
  s.r.start();
  s.r.d20(10, 10, 10);
  assert.equal(s.r.turn(), 'pet');
  s.r.do(utility(minor)); // Leave a standard and move unspent: budget exhaustion cannot mask the window bug.
  s.r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'pet', targetId: 'pet',
    effect: { kind: 'condition', condition: 'slowed', duration: 'eont' } });
  const clockId = s.r.at('pet').conditions.find(c => c.kind === 'slowed')!.id;
  assert.equal(!!s.r.at('pet').conditions.find(c => c.id === clockId)?.armed, false);
  s.r.endTurn();
  assert.equal(s.r.turn(), 'ally');
  const petPool = normalPool(s, 'pet');
  assert.equal(petPool.standard, 1);
  s.r.do({ type: 'AddCombatant', actorId: 'host', setup: pc('owner', {
    controller: 'host', initiativeBonus: 60, pos: { x: 3, y: 3, elev: 0 }, maxHp: 100, actionPoints: 1,
  }) });
  applyUnconscious(s); // AddCombatant does not install setup conditions; apply the state through its public command.
  assert.ok(s.r.at('owner').conditions.some(c => c.kind === 'unconscious'));
  s.r.endTurn();
  assert.equal(s.r.turn(), 'owner');
  assert.equal(s.r.state.round, 1);
  assert.deepEqual(normalPool(s, 'pet'), petPool);
  refuse(s, attack());
  assert.equal(!!s.r.at('pet').conditions.find(c => c.id === clockId)?.armed, false, 'later owner slot does not arm a second companion turn');
  recover(s);
  s.r.do(attack());
  s.r.do({ type: 'SpendActionPoint', actorId: 'owner' });
  s.r.do(attack());
  assert.deepEqual(normalPool(s, 'pet'), petPool, 'paid commands do not consume the closed independent allowance');
  applyUnconscious(s);
  refuse(s, attack());
  s.r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'pet', targetId: 'foe',
    effect: { kind: 'usePower', power: bite.id, who: 'target' } });
  assert.deepEqual(normalPool(s, 'pet'), petPool, 'explicit granted attack bypasses the independent activation without spending it');
  s.r.endTurn();
  assert.ok(s.r.at('pet').conditions.some(c => c.id === clockId), 'later owner end does not expire the orphan clock');
  assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'pet').length, 3);
  replay(s);
});

test('an independent Ranger clock created on the owner activation expires on its next native activation after owner departure; replay', () => {
  const s = scene('ranger-beast', { unconscious: true });
  s.r.do(utility(minor));
  s.r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'pet', targetId: 'pet',
    effect: { kind: 'condition', condition: 'slowed', duration: 'eont' } });
  const clockId = s.r.at('pet').conditions.find(c => c.kind === 'slowed')!.id;
  const initialRound = s.r.state.round;
  s.r.do({ type: 'RemoveCombatant', actorId: 'host', combatantId: 'owner', reason: 'leaves while companion clock is active' });
  s.r.endTurn();
  assert.ok(s.r.at('pet').conditions.some(c => c.id === clockId), 'next-turn effect does not end at its creation activation');
  s.r.untilTurn('pet');
  assert.ok(s.r.state.round > initialRound);
  assert.ok(s.r.at('pet').conditions.some(c => c.id === clockId), 'next-turn effect remains until the native companion turn ends');
  s.r.endTurn();
  assert.equal(s.r.at('pet').conditions.some(c => c.id === clockId), false, 'the companion next-turn clock follows its native fallback, not a removed owner');
  replay(s);
});
