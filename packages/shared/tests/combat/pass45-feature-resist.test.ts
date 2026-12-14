import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { arena, pc, monster, runner } from './harness.js';
import type { EncounterSetup } from '../../src/combat/types.js';
const fixtures = JSON.parse(readFileSync(new URL('./pass45-feature-resist.fixtures.json', import.meta.url), 'utf8')) as Array<{ id: string; name: string; text: string }>;
const ctx = { level: 11, abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 } };
const compile = (text: string, name = 'Joint benefit') => compileFeature({ id: 'pass45-feature-joint', name, kind: 'feat', text }, ctx);
for (const f of fixtures) test(`source joint benefit: ${f.name}`, () => {
  const def = compile(f.text, f.name);
  assert.deepEqual(def.notAutomated, []); assert.equal(def.verdict, 'automated');
  const type = /resist \d+ (\w+)/.exec(f.text)![1];
  assert.deepEqual(def.resist, [{ type, value: type === 'psychic' ? 10 : 5 }]);
  assert.equal(def.modifiers.length, 1); assert.equal(def.modifiers[0].value, 2);
});
for (const text of [
  'You gain resist 5 poison and a +2 feat bonus to Will while you are bloodied.',
  'While you are bloodied, you gain resist 5 poison and a +2 feat bonus to Will.',
  'You gain resist 5 poison and a +2 feat bonus to Will until the end of your next turn.',
  'You gain resist 5 poison and a +2 feat bonus to Will while singing the secret anthem.',
]) test(`joint benefit is not unconditional: ${text}`, () => {
  const def = compile(text);
  assert.equal(def.resist.length, 0);
  assert.ok(def.notAutomated.length || def.verdict === 'manual');
});
for (const [damageType, ongoing] of [['necrotic', true], ['fire', true], ['necrotic', false]] as const) test(`source resistance and scoped save runtime/replay: ${damageType}, ongoing=${ongoing}`, () => {
  const f = fixtures.find(f => f.name === 'Benighted Birthright')!;
  const def = compile(f.text, f.name);
  const setup: EncounterSetup = { seed: 42, battlefield: arena(), options: { mode: 'table', exploration: false, autoRolls: { initiative: false, saves: false } },
    combatants: [pc('hero', { initiativeBonus: 30, maxHp: 50, hp: 50, modifiers: def.modifiers, resist: def.resist }), monster('foe', { initiativeBonus: -10 })] };
  const r = runner(createEncounter(structuredClone(setup))); r.start();
  r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'foe', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 10, type: [damageType] } } });
  assert.equal(r.at('hero').hp, damageType === 'necrotic' ? 45 : 40);
  r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'foe', targetId: 'hero', effect: ongoing ? { kind: 'ongoing', amount: 5, type: damageType } : { kind: 'condition', condition: 'slowed', duration: 'saveEnds', data: { keywords: [damageType] } } });
  const effectId = r.at('hero').conditions.find(c => c.kind === (ongoing ? 'ongoing' : 'slowed'))!.id;
  r.d20(8); r.do({ type: 'RollSave', actorId: 'hero', effectId });
  assert.equal(r.at('hero').conditions.some(c => c.id === effectId), damageType !== 'necrotic' || !ongoing);
  const replay = replayEvents(setup, r.log, r.state.rngLog);
  assert.deepEqual(replay.rejected, []); assert.deepEqual(replay.state, r.state);
});

test('held-out numeric/type combination binds without a source ID', () => {
  const def = compile('You gain resist 7 lightning and a +3 racial bonus to saving throws against ongoing lightning damage.');
  assert.deepEqual(def.resist, [{ type: 'lightning', value: 7 }]);
  assert.equal(def.modifiers[0].value, 3); assert.equal(def.modifiers[0].type, 'racial');
  assert.deepEqual(def.modifiers[0].predicate, { kind: 'and', all: [{ kind: 'keyword', any: ['ongoing'] }, { kind: 'keyword', any: ['lightning'] }] });
  assert.deepEqual(def.notAutomated, []);
});
