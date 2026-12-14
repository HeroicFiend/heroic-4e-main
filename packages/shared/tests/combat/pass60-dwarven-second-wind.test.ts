import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { arena, monster, pc, power, runner } from './harness.js';

const resilience = power({
  id: 'dwarven-resilience',
  name: 'Dwarven Resilience',
  action: 'minor',
  usage: { kind: 'encounter' },
  kind: 'utility',
  area: { kind: 'personal' },
  targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'secondWind', mode: 'use', who: 'self' }],
});

function scene(secondWindAction?: 'minor' | 'free') {
  const setup = {
    seed: 60,
    battlefield: arena(),
    options: { mode: 'delve' as const, exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true },
    combatants: [
      pc('hero', {
        name: 'Dwarf', initiativeBonus: 30, maxHp: 36, hp: 27, surges: 12, surgeValue: 9,
        powers: [resilience], ...(secondWindAction ? { secondWindAction } : {}),
      }),
      monster('foe', { initiativeBonus: 0, pos: { x: 8, y: 8, elev: 0 }, powers: [] }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { setup, r };
}

function assertRejectedWithoutPayment(s: ReturnType<typeof scene>, cmd: Parameters<typeof s.r.tryDo>[0], reason: RegExp) {
  const before = structuredClone(s.r.at('hero'));
  const rng = structuredClone(s.r.state.rngLog);
  const out = s.r.tryDo(cmd);
  assert.equal(out.legality.legal, false);
  assert.match(out.legality.reasons.join(' '), reason);
  const after = s.r.at('hero');
  assert.deepEqual(after.actions, before.actions);
  assert.deepEqual(after.powers, before.powers);
  assert.equal(after.hp, before.hp);
  assert.equal(after.surges, before.surges);
  assert.equal(after.history.secondWindUsed, before.history.secondWindUsed);
  assert.deepEqual(s.r.state.rngLog, rng);
}

describe('pass60 — Dwarven Resilience and the public Second Wind share one resource', () => {
  it('the source-bound minor cost heals, spends a surge, and leaves the standard action', () => {
    const s = scene('minor');
    const leg = s.r.check({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.cost.action, 'minor');
    s.r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(s.r.at('hero').hp, 36);
    assert.equal(s.r.at('hero').surges, 11);
    assert.equal(s.r.at('hero').actions.standard, 1);
    assert.equal(s.r.at('hero').actions.minor, 0);
    assert.equal(s.r.at('hero').history.secondWindUsed, true);
    assert.ok(s.r.at('hero').conditions.some(c => c.kind === 'secondWindDefense'));
    const replay = replayEvents(s.setup, structuredClone(s.r.log), structuredClone(s.r.state.rngLog));
    assert.deepEqual(replay.state, s.r.state);
    assert.deepEqual(replay.rejected, []);
  });

  it('without a source-bound feature, the public command retains its standard cost', () => {
    const s = scene();
    assert.equal(s.r.check({ type: 'SecondWind', actorId: 'hero' }).cost.action, 'standard');
    s.r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(s.r.at('hero').actions.standard, 0);
    assert.equal(s.r.at('hero').actions.minor, 1);
  });

  it('the public command rejects when its actual cost has no legal payment', () => {
    const dwarf = scene('minor');
    dwarf.r.at('hero').actions.minor = 0;
    dwarf.r.at('hero').actions.move = 0;
    dwarf.r.at('hero').actions.standard = 0;
    assertRejectedWithoutPayment(dwarf, { type: 'SecondWind', actorId: 'hero' }, /minor action/i);
    const ordinary = scene();
    ordinary.r.at('hero').actions.standard = 0;
    assertRejectedWithoutPayment(ordinary, { type: 'SecondWind', actorId: 'hero' }, /standard action/i);
  });

  it('using the public command first rejects the racial card before its minor action or encounter use', () => {
    const s = scene('minor');
    s.r.do({ type: 'SecondWind', actorId: 'hero' });
    s.r.at('hero').actions.minor = 1;
    assertRejectedWithoutPayment(s, { type: 'UsePower', actorId: 'hero', powerId: resilience.id, targetIds: ['hero'] }, /already used/i);
  });

  it('using the racial card first consumes the shared use and blocks the public command', () => {
    const s = scene('minor');
    s.r.do({ type: 'UsePower', actorId: 'hero', powerId: resilience.id, targetIds: ['hero'] });
    assert.equal(s.r.at('hero').hp, 36);
    assert.equal(s.r.at('hero').surges, 11);
    assert.equal(s.r.at('hero').actions.minor, 0);
    assert.equal(s.r.at('hero').actions.standard, 1);
    assert.equal(s.r.at('hero').history.secondWindUsed, true);
    assert.equal(s.r.at('hero').powers.find(p => p.def.id === resilience.id)?.expended, true);
    assert.equal(s.r.check({ type: 'SecondWind', actorId: 'hero' }).legal, false);
  });

  it('the racial card rejects surge exhaustion before action, card use, healing, or RNG', () => {
    const s = scene('minor');
    s.r.at('hero').surges = 0;
    assertRejectedWithoutPayment(s, { type: 'UsePower', actorId: 'hero', powerId: resilience.id, targetIds: ['hero'] }, /no healing surges/i);
  });

  it('the racial card rejects when no minor-action substitution remains', () => {
    const s = scene('minor');
    s.r.at('hero').actions.minor = 0;
    s.r.at('hero').actions.move = 0;
    s.r.at('hero').actions.standard = 0;
    assertRejectedWithoutPayment(s, { type: 'UsePower', actorId: 'hero', powerId: resilience.id, targetIds: ['hero'] }, /minor action/i);
  });

  it('a Second Wind nested in a false conditional is not treated as an unconditional card prerequisite', () => {
    const conditional = power({
      id: 'conditional-second-wind', name: 'Conditional Recovery', action: 'minor', usage: { kind: 'atWill' },
      kind: 'utility', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'when', predicate: { kind: 'self.bloodied' }, then: [{ kind: 'secondWind', mode: 'use', who: 'self' }] }],
    });
    const s = scene('minor');
    s.r.at('hero').powers.push({ def: conditional, expended: false });
    s.r.at('hero').history.secondWindUsed = true;
    const leg = s.r.check({ type: 'UsePower', actorId: 'hero', powerId: conditional.id, targetIds: ['hero'] });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
  });
});
