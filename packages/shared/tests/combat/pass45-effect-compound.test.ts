import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEffectText } from '../../src/combat/effectText.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { arena, pc, monster, power, runner } from './harness.js';
import type { EncounterSetup } from '../../src/combat/types.js';
const fixtures = JSON.parse(readFileSync(new URL('./pass45-effect-compound.fixtures.json', import.meta.url), 'utf8')) as Array<{ id: string; name: string; fields: Record<string,string> }>;
for (const f of fixtures) {
  test(`source compound remains whole and unexecuted: ${f.name}`, () => {
    const parsed = parseEffectText(f.fields.Effect, { who: 'effect', sourceLabel: f.name });
    assert.deepEqual(parsed.effects, []);
    assert.deepEqual(parsed.notAutomated, [f.fields.Effect.replace(/\.$/, '')]);
  });
  test(`full source compiler keeps hit but rejects compound effect: ${f.name}`, () => {
    const { def } = compilePcPower({ id: f.id, name: f.name, usage: 'encounter', actionType: 'Standard', attackType: 'Melee',
      rangeLine: f.fields['Attack Type'], keywords: ['martial','weapon'], className: f.fields.Class,
      target: f.fields.Target, attackLine: f.fields.Attack, hitLine: f.fields.Hit, missLine: null, effectLine: f.fields.Effect,
      computedAttackBonus: 8, computedDamageExpression: null, targetDefense: 'AC' },
      { level: 7, abilities: { str: 18, con: 12, dex: 14, int: 10, wis: 12, cha: 10 }, primaryAbility: 'str' });
    assert.deepEqual(def.effect, []); assert.ok(def.hit?.some(e => e.kind === 'damage'));
    assert.ok(def.notAutomated?.includes(f.fields.Effect.replace(/\.$/, '')));
    if (f.name === 'Martial Excitation') assert.ok(def.hit?.some(e => e.kind === 'shift' && e.squares === 'halfSpeed'));
    else assert.ok(def.hit?.some(e => e.kind === 'condition' && e.condition === 'slowed'));
  });
  test(`guarded source cannot move anyone or install a trigger and replays: ${f.name}`, () => {
    const parsed = parseEffectText(f.fields.Effect, { who: 'effect', sourceLabel: f.name });
    const def = power({ id: 'pass45-effect-compound', name: f.name, action: 'minor', kind: 'utility', area: { kind: 'personal' },
      targets: { count: 'one', filter: 'self' }, effect: parsed.effects, notAutomated: parsed.notAutomated });
    const setup: EncounterSetup = { seed: 42, battlefield: arena(), options: { mode: 'table', exploration: false, autoPlayerReactions: false, autoRolls: { initiative: false, saves: true } },
      combatants: [pc('hero', { initiativeBonus: 30, powers: [def], pos: { x: 3, y: 3, elev: 0 } }),
      pc('ally', { initiativeBonus: 10, pos: { x: 4, y: 3, elev: 0 } }), monster('foe', { initiativeBonus: -10, pos: { x: 8, y: 8, elev: 0 } })] };
    const r = runner(createEncounter(structuredClone(setup))); r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: def.id });
    assert.deepEqual(r.at('hero').pos, { x: 3, y: 3, elev: 0 }); assert.deepEqual(r.at('ally').pos, { x: 4, y: 3, elev: 0 });
    assert.deepEqual(r.at('hero').conditions, []); assert.equal(r.state.pendingDecisions.length, 0);
    assert.ok(r.log.some(e => e.body.type === 'NotAutomated'));
    const replay = replayEvents(setup, r.log, r.state.rngLog); assert.deepEqual(replay.rejected, []); assert.deepEqual(replay.state, r.state);
  });
}
test('standalone timing choice remains a supported shift', () => {
  const parsed = parseEffectText('Either before or after the attack, you shift one-half your speed.', { who: 'effect' });
  assert.deepEqual(parsed.effects, [{ kind: 'shift', squares: 'halfSpeed', who: 'self', timing: 'either' }]);
  assert.deepEqual(parsed.notAutomated, []);
});
test('unrelated adjacent sentence remains executable', () => {
  const parsed = parseEffectText(`${fixtures[1].fields.Effect} You gain 5 temporary hit points.`, { who: 'effect' });
  assert.deepEqual(parsed.effects, [{ kind: 'heal', tempHp: 5, who: 'self' }]);
  assert.equal(parsed.notAutomated.length, 1);
});
