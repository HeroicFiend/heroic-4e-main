/** Source contract promoted after startup, line-of-effect, and removal integration.
 * Full patched descriptions, not scanner verdicts, supply expected recipients/range/bonuses.
 * Synthetic runtime controls distinguish existing aura support from compiler automation.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { evaluateModifiers, defenseWithTerms } from '../../src/combat/modifiers.js';
import { buildTerrain } from '../../src/combat/geometry.js';
import { arena, pc, monster, runner } from './harness.js';
import type { AuraDef, EncounterSetup, ModifierApplies, ModifierType } from '../../src/combat/types.js';

type Fixture = { id: string; sourceHash: string; name: string; text: string;
  expected: { radius: number; owner: boolean; applies: ModifierApplies; value: number; type: ModifierType } };
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/pass46-ally-aura.fixtures.json', import.meta.url), 'utf8')) as Fixture[];
const ctx = { level: 11, abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 } };
const compile = (f: Fixture, text = f.text) => compileFeature({ id: f.id, name: f.name, kind: 'classFeature', text }, ctx);

function expectedAura(f: Fixture): AuraDef {
  const filter = f.expected.owner ? 'allyOrSelf' : 'ally';
  return { id: `pass46-control-${f.id}`, label: f.name, radius: f.expected.radius,
    effects: { filter, filters: { whileInside: filter }, whileInside: [{ kind: 'modifier',
      modifier: { source: f.name, applies: f.expected.applies, type: f.expected.type, value: f.expected.value }, duration: 'encounter' }] } };
}

function boundaryAndReplay(f: Fixture, auras: AuraDef[], duplicate = false, enterFirst = false) {
  const xInside = 5 + f.expected.radius, xOutside = xInside + 1;
  const setup: EncounterSetup = { seed: 42, battlefield: arena(20, 20),
    options: { mode: 'table', exploration: false, autoPlayerReactions: true, autoRolls: { initiative: false, saves: true } },
    combatants: [pc('owner', { initiativeBonus: 20, auras, pos: { x: 5, y: 5, elev: 0 } }),
      pc('ally', { initiativeBonus: 30, speed: 12, pos: { x: enterFirst ? xOutside : xInside, y: 5, elev: 0 } }),
      monster('enemy', { initiativeBonus: -10, pos: { x: 5, y: 6, elev: 0 } }),
      ...(duplicate ? [pc('otherOwner', { initiativeBonus: 10, auras: structuredClone(auras), pos: { x: 5, y: 4, elev: 0 } })] : [])] };
  const r = runner(createEncounter(structuredClone(setup))); r.start();
  const bonus = (id: string): number => {
    const actor = r.at(id);
    if (f.expected.applies === 'defense') return defenseWithTerms(actor, 'ac', []).value - actor.defenses.ac;
    return evaluateModifiers(f.expected.applies, { state: r.state, terrain: buildTerrain(setup.battlefield, r.state.zones),
      attacker: actor, target: null, power: null, attackKind: null, weapon: null,
      charging: false, isOpportunityAttack: false, ca: false, flanking: false, effectKeywords: ['slowed'] }, undefined).total;
  };
  if (enterFirst) {
    assert.equal(bonus('ally'), 0);
    r.do({ type: 'Move', actorId: 'ally', mode: 'walk', path: [{ x: xInside, y: 5 }] });
    r.endTurn(); r.untilTurn('ally');
  }
  assert.equal(bonus('ally'), f.expected.value, 'exact boundary included; overlapping same named bonus does not stack');
  assert.equal(bonus('enemy'), 0, 'enemy excluded inside radius');
  if (!duplicate) assert.equal(bonus('owner'), f.expected.owner ? f.expected.value : 0, 'self only when source includes you');
  r.do({ type: 'Move', actorId: 'ally', mode: 'walk', path: [{ x: xOutside, y: 5 }] });
  assert.equal(bonus('ally'), 0, 'bonus removed outside radius');
  r.endTurn(); r.untilTurn('ally');
  r.do({ type: 'Move', actorId: 'ally', mode: 'walk', path: [{ x: xInside, y: 5 }] });
  assert.equal(bonus('ally'), f.expected.value, 'bonus restored on entry');
  assert.equal(r.state.pendingDecisions.length, 0);
  const replay = replayEvents(setup, r.log, r.state.rngLog);
  assert.deepEqual(replay.rejected, []); assert.deepEqual(replay.state, r.state);
}

for (const f of fixtures) {
  test(`full source aura: ${f.name}`, () => {
    const result = compile(f);
    assert.deepEqual(result.notAutomated, []); assert.equal(result.verdict, 'automated');
    assert.equal(result.auras.length, 1); assert.equal(result.auras[0].radius, f.expected.radius);
    assert.equal(result.auras[0].effects.filter, f.expected.owner ? 'allyOrSelf' : 'ally');
    assert.deepEqual(result.modifiers, [], 'recipient bonus must not become an owner-only permanent modifier');
    assert.deepEqual(result.triggers, []);
    if (f.name === 'Indomitable Courage') assert.ok(result.immune?.includes('fear'), 'independent source immunity preserved');
  });
  for (const duplicate of [false, true]) test(`source runtime boundary/stacking/replay: ${f.name}, duplicate=${duplicate}`, () => {
    boundaryAndReplay(f, compile(f).auras, duplicate);
  });
  for (const duplicate of [false, true]) test(`source runtime after entry: ${f.name}, duplicate=${duplicate}`, () => {
    boundaryAndReplay(f, compile(f).auras, duplicate, true);
  });
  test(`runtime startup contract independent of compiler: ${f.name}`, () => boundaryAndReplay(f, [expectedAura(f)], true));
  test(`runtime entry control independent of compiler: ${f.name}`, () => boundaryAndReplay(f, [expectedAura(f)], true, true));
}

const base = fixtures.find(f => f.name === 'Bolstering Sigil')!;
for (const text of [
  'While you are bloodied, any allies adjacent to you gain a +2 power bonus to all defenses.',
  'Any allies adjacent to you gain a +2 power bonus to all defenses until the end of your next turn.',
  'Any allies adjacent to you gain a +2 power bonus to all defenses except against the nameless doom.',
  'Any allies adjacent to you who can see you gain a +2 power bonus to all defenses.',
  'When you are attacking with a spear, you gain the following benefit. Any allies adjacent to you gain a +2 power bonus to all defenses.',
]) test(`unsafe whole-source scope remains visible: ${text}`, () => {
  const result = compile(base, text);
  assert.deepEqual(result.auras, [], 'no unconditional aura from a restricted source');
  assert.ok(result.notAutomated.length > 0 || result.verdict === 'manual');
});

test('RED unrelated unknown source sentence stays visible alongside complete aura', () => {
  const result = compile(base, `${base.text} The moon sings your forgotten name.`);
  assert.equal(result.auras.length, 1);
  assert.ok(result.notAutomated.some(n => /moon sings/i.test(n)));
});
