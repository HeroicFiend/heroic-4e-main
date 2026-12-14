// 0.8.327 (schema 85): PowerDef.variantGroup — one power offered as several cards. The delve seats a Power of
// Poison / Widow of Arach-Tinilith character's "(Poison)" card and a daily's larger area this way; spending any
// version spends them all, on every kind of use budget, and rests restore them by the budget's own rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { view } from '../../src/combat/view.js';
import { arena, pc, monster, runner, power } from './harness.js';
import type { EncounterSetup, PowerDef } from '../../src/combat/types.js';

function scene(usage: PowerDef['usage'], group: string | undefined) {
  // The harness's power() keeps only the fields it knows; the group is set on the def it returns.
  const printed: PowerDef = { ...power({ id: 'brand', name: 'Righteous Brand', action: 'minor', area: { kind: 'personal' }, usage }), ...(group ? { variantGroup: group } : {}) };
  const poison: PowerDef = { ...power({ id: 'brand:poison', name: 'Righteous Brand (Poison)', action: 'minor', area: { kind: 'personal' }, usage }), ...(group ? { variantGroup: group } : {}) };
  const other = power({ id: 'other', name: 'Other daily', action: 'minor', area: { kind: 'personal' }, usage: { kind: 'daily' } });
  const setup: EncounterSetup = {
    seed: 327, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true },
    combatants: [
      pc('hero', { initiativeBonus: 30, powers: [printed, poison, other] }),
      monster('foe', { initiativeBonus: 0, pos: { x: 4, y: 2, elev: 0 }, maxHp: 100, powers: [] }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { setup, r };
}
type Scene = ReturnType<typeof scene>;
const use = (s: Scene, id: string) => s.r.do({ type: 'UsePower', actorId: 'hero', powerId: id });
/** Why the hero may not use the card now (null = legal), without executing. */
const refusal = (s: Scene, id: string): string[] | null => {
  const l = s.r.check({ type: 'UsePower', actorId: 'hero', powerId: id });
  return l.legal ? null : l.reasons;
};
const expendedInView = (s: Scene, id: string) => view(s.r.state, 'party').combatants.find(c => c.id === 'hero')?.powers?.find(p => p.id === id)?.expended;
function replay(s: Scene) {
  const rep = replayEvents(s.setup, s.r.log, s.r.state.rngLog);
  assert.deepEqual(rep.state, s.r.state);
}
const ended = new WeakSet<Scene>();
function rest(s: Scene, kind: 'ShortRest' | 'ExtendedRest') {
  if (!ended.has(s)) { s.r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' }); ended.add(s); }
  s.r.do({ type: kind, actorId: 'host' });
}

for (const usage of [{ kind: 'daily' }, { kind: 'encounter' }] as PowerDef['usage'][]) {
  test(`${usage.kind}: spending the poison card spends the printed one, and the view says so`, () => {
    const s = scene(usage, 'variant:brand');
    use(s, 'brand:poison');
    const why = refusal(s, 'brand');
    assert.ok(why, 'the printed card is refused');
    assert.ok(why!.some(r => r === 'Righteous Brand is expended (used as Righteous Brand (Poison))'), JSON.stringify(why));
    assert.equal(expendedInView(s, 'brand'), true);
    assert.equal(expendedInView(s, 'brand:poison'), true);
    // A power outside the group is untouched.
    assert.equal(expendedInView(s, 'other'), false);
    replay(s);
  });
}

test('daily: a short rest restores neither version; an extended rest restores both', () => {
  const s = scene({ kind: 'daily' }, 'variant:brand');
  use(s, 'brand');
  rest(s, 'ShortRest');
  assert.equal(expendedInView(s, 'brand:poison'), true, 'still spent after a short rest');
  rest(s, 'ExtendedRest');
  assert.equal(expendedInView(s, 'brand'), false);
  assert.equal(expendedInView(s, 'brand:poison'), false);
  replay(s);
});

test('encounter: a short rest restores both versions', () => {
  const s = scene({ kind: 'encounter' }, 'variant:brand');
  use(s, 'brand:poison');
  rest(s, 'ShortRest');
  assert.equal(expendedInView(s, 'brand'), false);
  assert.equal(expendedInView(s, 'brand:poison'), false);
  replay(s);
});

test('no group: the two cards are two powers (the schema-84 behaviour)', () => {
  const s = scene({ kind: 'daily' }, undefined);
  use(s, 'brand:poison');
  assert.equal(refusal(s, 'brand'), null);
  replay(s);
});
