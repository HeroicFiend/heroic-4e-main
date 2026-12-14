import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { compileMonster } from '../../src/combat/compileMonster.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { parseCompendiumMonster } from '../../../client/src/utils/compendiumMonster.js';
import { arena, pc, monster, minion, power, runner } from './harness.js';
import type { EncounterSetup, MonsterSetup, TriggerDef } from '../../src/combat/types.js';

// Canonical trigger head only: Concordant Mind Flayer (monster115835), Shared Pain.
// The healing below is an instrumentation effect, NOT its printed dominated-target attack.
const observerHead = parseTriggerText('An ally within 5 squares of the mind flayer takes damage from an attack.', 'Concordant Mind Flayer');
assert.equal(observerHead?.when, 'takesDamage');
assert.equal(observerHead?.who, 'ally');
const observer: TriggerDef = {
  ...observerHead!, actionCost: 'immediateReaction', auto: true, label: 'Observer damage probe',
  then: { effects: [{ kind: 'heal', ofDamage: 'triggeringAttack', who: 'self' }] },
};
// Deliberately unqualified synthetic trigger for automatic damage; not Shared Pain.
const automaticObserver: TriggerDef = {
  when: 'takesDamage', who: 'ally', actionCost: 'immediateReaction', auto: true,
  label: observer.label, then: observer.then,
};
const selfReaction: TriggerDef = {
  when: 'takesDamage', who: 'self', actionCost: 'immediateReaction', auto: true,
  label: 'Dead minion must not react', then: { effects: [{ kind: 'heal', amount: 1, who: 'self' }] },
};
function fight({ amount = 6, natural = 15, extra = {} as Partial<MonsterSetup>, weak = false, automatic = false } = {}) {
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(20, 20),
    options: { mode: 'delve', exploration: false, autoPlayerReactions: true, autoRolls: { initiative: false } },
    combatants: [
      pc('hero', {
        initiativeBonus: 30, pos: { x: 3, y: 3, elev: 0 },
        conditions: weak ? [{ kind: 'weakened', duration: { kind: 'untilEndOfEncounter' } }] : [],
        triggers: [
          { when: 'selfKills', who: 'self', actionCost: 'none', auto: true, label: 'Kill probe', then: { effects: [{ kind: 'heal', tempHp: 2, who: 'self' }] } },
          { when: 'enemyDrops', actionCost: 'none', auto: true, label: 'Drop probe', then: { effects: [{ kind: 'heal', tempHp: 3, who: 'self' }] } },
        ],
        powers: [power({ id: 'strike', name: 'Strike', area: { kind: 'ranged', range: 10 }, attack: { kind: 'ranged', vs: 'ac', bonus: 20 },
          hit: [{ kind: 'damage', damage: { flat: amount, type: ['acid'] } }],
          miss: [{ kind: 'damage', damage: { flat: amount, type: ['acid'] } }],
        })],
      }),
      minion('foe', { initiativeBonus: 20, pos: { x: 6, y: 3, elev: 0 }, ...extra,
        passives: { ...extra.passives, triggers: [selfReaction] } }),
      monster('observer', { initiativeBonus: 10, maxHp: 100, hp: 50, pos: { x: 7, y: 3, elev: 0 }, passives: { triggers: [automatic ? automaticObserver : observer] } }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup))); r.start();
  if (automatic) r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'hero', targetId: 'foe', effect: { kind: 'damage', damage: { flat: amount, type: ['acid'] } } });
  else { r.d20(natural); r.do({ type: 'Attack', actorId: 'hero', powerId: 'strike', targetIds: ['foe'] }); }
  return { r, setup };
}
function replay({ r, setup }: ReturnType<typeof fight>) {
  const replayed = replayEvents(setup, r.log, r.state.rngLog);
  assert.deepEqual(replayed.rejected, []); assert.deepEqual(replayed.state, r.state);
}
function fired(r: ReturnType<typeof runner>) {
  return r.log.flatMap(e => e.body.type === 'TriggerFired' ? [e.body.label] : []);
}

for (const resistance of [0, 4]) test(`minion damage ${6 - resistance} reaches living ally reaction after death`, () => {
  const result = fight({ extra: { passives: { resist: [{ type: 'acid', value: resistance }] } } }); const { r } = result;
  assert.equal(r.at('observer').hp, 50 + 6 - resistance);
  assert.equal(r.at('foe').hp, 0); assert.equal(r.at('foe').status.dead, true);
  const damage = r.log.find(e => e.body.type === 'DamageApplied')!.body;
  assert.equal(damage.type, 'DamageApplied'); if (damage.type === 'DamageApplied') {
    assert.equal(damage.amount, 6 - resistance); // Preserve the existing minion event contract (not capped at 1).
    assert.equal(damage.damageTaken, 6 - resistance);
  }
  assert.deepEqual(fired(r), ['Kill probe', 'Drop probe', 'Observer damage probe']);
  const order = r.log.flatMap(e => e.body.type === 'DamageApplied' || e.body.type === 'Died' ? [e.body.type]
    : e.body.type === 'TriggerFired' ? [e.body.label] : []);
  assert.deepEqual(order, ['DamageApplied', 'Died', 'Kill probe', 'Drop probe', 'Observer damage probe']);
  assert.equal(r.at('observer').actions.immediateUsedRound, r.state.round);
  replay(result);
});

const boundaries: Array<[string, NonNullable<Parameters<typeof fight>[0]>]> = [
  ['zero damage', { amount: 0 }],
  ['fully resisted damage', { extra: { passives: { resist: [{ type: 'acid', value: 6 }] } } }],
  ['immune damage', { extra: { passives: { immune: ['acid'] } } }],
  ['weakened one-point hit', { amount: 1, weak: true }],
  ['explicit miss damage', { natural: 1 }],
];
for (const [name, options] of boundaries) test(`${name} does not fire minion damage or death reactions`, () => {
  const result = fight(options); const { r } = result;
  assert.equal(r.at('foe').status.dead, false); assert.equal(r.at('foe').hp, 1);
  assert.equal(r.at('observer').hp, 50); assert.deepEqual(fired(r), []);
  replay(result);
});

test('automatic damage also kills first and notifies a living observer once', () => {
  const result = fight({ automatic: true }); const { r } = result;
  assert.equal(r.at('observer').hp, 56); assert.equal(r.at('foe').status.dead, true);
  assert.deepEqual(fired(r), ['Kill probe', 'Drop probe', 'Observer damage probe']);
  r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'hero', targetId: 'foe', effect: { kind: 'damage', damage: { flat: 6, type: ['acid'] } } });
  assert.equal(r.at('observer').hp, 56); assert.equal(r.log.filter(e => e.body.type === 'Died').length, 1);
  replay(result);
});

for (const amount of [10, 11]) test(`canonical Wyrmling Vaporous Serpent acid intake ${amount} preserves observer boundaries`, () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/minion-resistance.json', import.meta.url), 'utf8'));
  const compiled = compileMonster(parseCompendiumMonster(fixture.source)!);
  assert.equal(compiled.setup.groupRole, 'minion');
  const result = fight({ amount, extra: { passives: compiled.passives } }); const { r } = result;
  assert.equal(r.at('foe').status.dead, amount > 10);
  assert.equal(r.at('observer').hp, amount > 10 ? 51 : 50);
  replay(result);
});
