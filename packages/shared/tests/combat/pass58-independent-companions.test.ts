import assert from 'node:assert/strict';
import test from 'node:test';
import { createEncounter } from '../../src/combat/index.js';
import { replayEvents } from '../../src/combat/replay.js';
import { nextCommand } from '../../src/proving/brain.js';
import { mulberry32 } from '../../src/proving/rng.js';
import type { Command, EncounterSetup, PowerDef } from '../../src/combat/types.js';
import { arena, mba, monster, pc, runner } from './harness.js';

type Family = 'ranger-beast' | 'sentinel-animal';
const minor: PowerDef = { id: 'minor', name: 'Minor', kind: 'utility', action: 'minor', usage: { kind: 'atWill' }, keywords: [], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, hit: [], miss: [], effect: [] };
function scene(family: Family, independent = true) {
  const setup: EncounterSetup = {
    seed: 58, battlefield: arena(40, 16),
    options: { mode: 'delve', exploration: false, autoPlayerReactions: true, autoRolls: { saves: false } },
    combatants: [
      pc('owner', { initiativeBonus: 100, pos: { x: independent && family === 'sentinel-animal' ? 30 : 3, y: 3, elev: 0 } }),
      monster('pet', { side: 'party', controller: 'host', initiativeBonus: 50, ownerId: 'owner', companion: { kind: family === 'ranger-beast' ? 'beast' : 'animal', acts: 'ownersTurn', sharedMovement: family }, pos: { x: 5, y: 3, elev: 0 }, speed: 3, powers: [mba(30, '1', { id: 'bite' }), minor] }),
      monster('foe', { initiativeBonus: -50, pos: { x: 6, y: 3, elev: 0 }, maxHp: 500, powers: [] }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  if (independent && family === 'ranger-beast') r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'owner', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
  return { r, setup };
}
const bite: Command = { type: 'Attack', actorId: 'pet', powerId: 'bite', targetIds: ['foe'] };
function replay(s: ReturnType<typeof scene>) {
  const result = replayEvents(structuredClone(s.setup), JSON.parse(JSON.stringify(s.r.log)), JSON.parse(JSON.stringify(s.r.state.rngLog)));
  assert.deepEqual(result.state, s.r.state);
  assert.deepEqual(result.rejected, []);
  assert.equal(result.rolls.used, result.rolls.recorded);
}
function rejects(s: ReturnType<typeof scene>, cmd: Command) {
  const before = structuredClone(s.r.state);
  assert.equal(s.r.check(cmd).legal, false);
  assert.deepEqual(s.r.state, before);
}

for (const family of ['ranger-beast', 'sentinel-animal'] as const) {
  test(family + ' independent attack pays creature once without owner debit; exact replay', () => {
    const s = scene(family);
    const owner = structuredClone(s.r.at('owner').actions);
    s.r.d20(10);
    const events = s.r.do(bite);
    assert.ok(events.some(e => e.body.type === 'AttackResolved' && e.body.attackerId === 'pet'));
    assert.deepEqual(s.r.at('owner').actions, owner);
    assert.equal(s.r.at('pet').actions.standard, 0);
    rejects(s, bite);
    replay(s);
  });
}

test('Ranger has standard, move and minor while Sentinel has only one normal action', () => {
  const ranger = scene('ranger-beast');
  ranger.r.d20(10); ranger.r.do(bite);
  ranger.r.do({ type: 'Move', actorId: 'pet', mode: 'walk', path: [{ x: 4, y: 3 }] });
  ranger.r.do({ type: 'UsePower', actorId: 'pet', powerId: 'minor' });
  assert.equal(ranger.r.at('pet').actions.standard, 0);
  assert.equal(ranger.r.at('pet').actions.move, 0);
  assert.equal(ranger.r.at('pet').actions.minor, 0);
  replay(ranger);
  for (const first of ['attack', 'move', 'minor']) {
    const s = scene('sentinel-animal');
    s.r.do(first === 'attack' ? bite : first === 'minor' ? { type: 'UsePower', actorId: 'pet', powerId: 'minor' } : { type: 'Move', actorId: 'pet', mode: 'walk', path: [{ x: 5, y: 4 }, { x: 5, y: 5 }, { x: 5, y: 6 }] });
    rejects(s, bite);
    rejects(s, { type: 'UsePower', actorId: 'pet', powerId: 'minor' });
    rejects(s, { type: 'Move', actorId: 'pet', mode: 'shift', path: [{ x: 4, y: s.r.at('pet').pos.y }] });
    replay(s);
  }
});

test('independent Sentinel expenditure survives range toggles; commanded owner AP remains legal', () => {
  const s = scene('sentinel-animal');
  s.r.do(bite);
  s.r.at('owner').pos.x = 3;
  s.r.do(bite);
  s.r.do({ type: 'SpendActionPoint', actorId: 'owner' });
  s.r.do(bite);
  assert.equal(s.r.at('owner').actions.standard, 0);
  s.r.at('owner').pos.x = 30;
  rejects(s, bite);
  assert.equal(s.r.at('pet').actions.standard, 0);
});

test('independent budget refreshes once at next owner participation and adds no companion turn', () => {
  const s = scene('sentinel-animal');
  s.r.do(bite);
  s.r.endTurn();
  assert.equal(s.r.turn(), 'foe');
  s.r.endTurn();
  assert.equal(s.r.turn(), 'owner');
  assert.equal(s.r.at('pet').actions.standard, 1);
  s.r.do(bite);
  replay(s);
});

test('dead owner Ranger fallback never grants a second activation in the same round', () => {
  const s = scene('ranger-beast');
  s.r.do(bite);
  s.r.do({ type: 'SetHp', actorId: 'host', targetId: 'owner', hp: -100 });
  s.r.do({ type: 'Move', actorId: 'pet', mode: 'walk', path: [{ x: 4, y: 3 }] });
  s.r.endTurn();
  assert.equal(s.r.turn(), 'foe');
  s.r.endTurn();
  assert.equal(s.r.turn(), 'pet');
  assert.equal(s.r.at('pet').actions.standard, 1);
  s.r.do({ type: 'TotalDefense', actorId: 'pet' });
  assert.equal(s.r.at('pet').actions.standard, 0);
  assert.equal(s.r.at('pet').ownerId, 'owner');
  assert.equal(s.r.at('pet').companion?.acts, 'ownersTurn');
  replay(s);
});

test('Sentinel disappears on owner death or own zero HP without granting independence', () => {
  for (const targetId of ['owner', 'pet']) {
    const s = scene('sentinel-animal');
    const events = s.r.do({ type: 'SetHp', actorId: 'host', targetId, hp: -100 });
    assert.equal(s.r.at('pet').status.removed, true);
    assert.ok(events.some(e => e.body.type === 'CombatantRemoved' && e.body.combatantId === 'pet'));
    rejects(s, bite);
    replay(s);
  }
});

test('unknown Ranger communication rejects normal attack without mutation or RNG', () => {
  const s = scene('ranger-beast', false);
  s.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'pet', effect: { kind: 'condition', condition: 'blinded', duration: 'encounter' } });
  rejects(s, bite);
});

test('brain can use an independent animal while owner has no standard action', () => {
  const s = scene('sentinel-animal');
  s.r.do({ type: 'TotalDefense', actorId: 'owner' });
  const next = nextCommand(s.r.state, 'owner', mulberry32(58));
  assert.ok(next);
  assert.equal(next.command.actorId, 'pet');
  assert.equal(s.r.check(next.command).legal, true);
});


test('orphan activation cannot be reused at a revived owner later slot; independent clocks and budgets stay closed', () => {
  const setup = scene('ranger-beast', false).setup;
  setup.combatants[0].initiativeBonus = -100;
  setup.combatants[1].pos = { x: 4, y: 3, elev: 0 };
  setup.combatants[2].pos = { x: 5, y: 3, elev: 0 };
  setup.combatants.push(pc('ally', { initiativeBonus: 200, pos: { x: 12, y: 8, elev: 0 } }));
  const s = { setup, r: runner(createEncounter(structuredClone(setup))) };
  s.r.start();
  assert.equal(s.r.turn(), 'ally');
  s.r.do({ type: 'SetHp', actorId: 'host', targetId: 'owner', hp: -100 });
  s.r.endTurn();
  assert.equal(s.r.turn(), 'pet');
  s.r.do({ type: 'UsePower', actorId: 'pet', powerId: 'minor' });
  const activation = structuredClone(s.r.at('pet').actions.companionActivation);
  s.r.endTurn();
  assert.equal(s.r.turn(), 'foe');
  // The engine has no resurrection command. Inject only that external revival boundary, not budgets/order.
  s.r.at('owner').status.dead = false;
  s.r.at('owner').status.dying = false;
  s.r.at('owner').hp = s.r.at('owner').maxHp;
  s.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'owner', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
  s.r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'pet', targetId: 'pet',
    effect: { kind: 'condition', condition: 'slowed', duration: { kind: 'untilEndOfOwnerNextTurn', ownerId: 'pet' } } });
  const clock = s.r.at('pet').conditions.find(c => c.kind === 'slowed')!;
  const armedBefore = !!clock.armed;
  const pool = structuredClone(s.r.at('pet').actions);
  const history = structuredClone(s.r.at('pet').history);
  s.r.endTurn();
  assert.equal(s.r.turn(), 'owner', JSON.stringify({phase:s.r.state.phase, pending:s.r.state.pendingDecisions, order:s.r.state.order, events:s.r.log.slice(-5)}));
  assert.deepEqual(s.r.at('pet').actions, pool);
  assert.deepEqual(s.r.at('pet').history, history);
  assert.deepEqual(s.r.at('pet').actions.companionActivation, activation);
  assert.equal(s.r.at('pet').actions.standard, 1, 'unspent standard exists; the activation gate must refuse it');
  rejects(s, bite);
  assert.equal(!!s.r.at('pet').conditions.find(c => c.id === clock.id)?.armed, armedBefore);
  s.r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'pet', targetId: 'foe', effect: { kind: 'usePower', power: 'bite', who: 'target' } });
  assert.equal(s.r.at('pet').actions.standard, 1, 'granted attack bypasses the closed independent activation');
  s.r.endTurn();
  assert.ok(s.r.at('pet').conditions.some(c => c.id === clock.id), 'later owner slot cannot expire orphan clocks');
});

test('Ranger allows equal-safe protective routes and refuses premature owner EndTurn', () => {
  for (const y of [2, 4]) {
    const s = scene('ranger-beast');
    rejects(s, { type: 'EndTurn', actorId: 'owner' });
    s.r.do({ type: 'Move', actorId: 'pet', mode: 'walk', path: [{ x: 4, y }] });
    assert.equal(s.r.at('pet').pos.y, y);
    s.r.endTurn();
    replay(s);
  }
});

test('mixed-danger protective route remains an explicit no-RNG adjudication diagnostic', () => {
  const setup = scene('ranger-beast', false).setup;
  setup.battlefield.hazard = ['4,2', '4,3', '4,4', '5,2', '5,4', '6,2', '6,3', '6,4'];
  const s = { setup, r: runner(createEncounter(structuredClone(setup))) };
  s.r.start();
  s.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'owner', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
  const before = structuredClone(s.r.at('pet').actions);
  const rolls = s.r.state.rngLog.length;
  rejects(s, { type: 'Move', actorId: 'pet', mode: 'walk', acceptHazard: true, path: [{ x: 4, y: 3 }] });
  const events = s.r.endTurn();
  assert.ok(events.some(e => e.body.type === 'NotAutomated' && /protective route needs adjudication/.test(e.body.text)));
  assert.deepEqual(s.r.at('pet').actions, before);
  assert.equal(s.r.state.rngLog.length, rolls);
  replay(s);
});

test('owner death inside a compound independent attack does not end or reschedule its paused continuation', () => {
  const setup = scene('ranger-beast', false).setup;
  setup.options!.autoPlayerReactions = false;
  setup.combatants[0].pos = { x: 4, y: 3, elev: 0 };
  const owner = setup.combatants[0];
  if (owner.kind !== 'monster' && owner.kind !== 'object') owner.conditions = [{ kind: 'unconscious', duration: { kind: 'permanent' } }];
  const pet = setup.combatants[1];
  const compound = structuredClone(pet.powers![0]);
  compound.targets = { ...compound.targets, attacksPerTarget: 2 };
  compound.hit.push({ kind: 'damage', damage: { flat: 1000, type: [] }, who: 'owner' });
  const reroll: PowerDef = { ...minor, id: 'reroll', name: 'Reroll', action: 'free', usage: { kind: 'encounter' },
    trigger: { when: 'madeAttackRoll', who: 'self', actionCost: 'free', interruptEffect: 'rerollAttack', then: { effects: [{ kind: 'rerollAttack' }] }, label: 'Reroll' } };
  pet.powers = [compound, reroll];
  const s = { setup, r: runner(createEncounter(structuredClone(setup))) };
  s.r.start(); s.r.d20(10, 1);
  s.r.do(bite);
  assert.equal(s.r.at('owner').status.dead, true);
  assert.equal(s.r.turn(), 'owner');
  assert.ok(s.r.state.suspended);
  assert.deepEqual(s.r.at('pet').actions.companionActivation, { round: 1, turnId: 'owner' });
  const decision = s.r.state.pendingDecisions.find(d => d.kind === 'attackRoll');
  assert.ok(decision);
  rejects(s, { type: 'EndTurn', actorId: 'owner' });
  s.r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: decision.id, choice: 'default' });
  assert.equal(s.r.state.suspended, null);
  assert.equal(s.r.turn(), 'owner');
  assert.equal(s.r.log.filter(e => e.body.type === 'AttackResolved' && e.body.attackerId === 'pet').length, 2);
  assert.equal(s.r.log.filter(e => e.body.type === 'ActionSpent' && e.body.combatantId === 'pet' && e.body.action === 'standard').length, 1);
  s.r.endTurn();
  assert.equal(s.r.turn(), 'foe', 'native slot is skipped after owner-window participation');
  replay(s);
});

test('brain chooses a legal one-square protective shift when threatened far from owner', () => {
  const setup = scene('ranger-beast', false).setup;
  setup.combatants[0].pos = { x: 2, y: 3, elev: 0 };
  setup.combatants[1].pos = { x: 8, y: 3, elev: 0 };
  setup.combatants[2].pos = { x: 9, y: 3, elev: 0 };
  setup.combatants[2].powers = structuredClone(setup.combatants[1].powers);
  setup.combatants[2].basicMeleePowerId = 'bite';
  const s = { setup, r: runner(createEncounter(structuredClone(setup))) };
  s.r.start();
  s.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'owner', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
  const next = nextCommand(s.r.state, 'owner', mulberry32(58));
  assert.ok(next);
  assert.equal(next.command.type, 'Move');
  if (next.command.type !== 'Move') return;
  assert.equal(next.command.mode, 'shift');
  assert.equal(next.command.path.length, 1);
  s.r.do(next.command);
  assert.equal(s.r.at('pet').pos.x, 7);
  replay(s);
});

test('brain protects an incapacitated Ranger before trying independent offense', () => {
  const s = scene('ranger-beast');
  const next = nextCommand(s.r.state, 'owner', mulberry32(58));
  assert.ok(next);
  assert.equal(next.command.type, 'Move');
  assert.equal(next.command.actorId, 'pet');
  s.r.do(next.command);
  assert.equal(s.r.at('pet').pos.x, 4);
});
