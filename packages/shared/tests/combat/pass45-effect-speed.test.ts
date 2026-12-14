import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEffectText } from '../../src/combat/effectText.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { arena, pc, monster, power, runner } from './harness.js';
import type { EncounterSetup } from '../../src/combat/types.js';

// Exact clause excerpts from patched source, pinned before grammar changes. These
// certify the movement clause only, not the whole card or its triggering wrapper.
const fixtures = JSON.parse(readFileSync(new URL('./pass45-effect-speed.fixtures.json', import.meta.url), 'utf8')) as Array<{
  id: string; name: string; sourceHash: string; clause: string; timing: 'before' | null; actorName: string | null;
}>;
// 0.8.309: a shift the clause PERMITS ("…he or she CAN shift up to one-half his or her speed as a free action"
// — Martial Excitation) is the mover's to decline and carries `optional`; one the clause INSTRUCTS ("You shift
// half your speed") does not. The fixtures hold both spellings, so the expectation reads the permission word
// from the clause exactly as the grammar does, instead of pinning one answer for all of them.
const permits = (clause: string): boolean => /\b(?:can|may)\s+shift\b/i.test(clause);
for (const f of fixtures) test(`source movement: ${f.name}`, () => {
  const parsed = parseEffectText(f.clause, { who: 'effect', actorName: f.actorName ?? undefined });
  assert.deepEqual(parsed.effects, [{ kind: 'shift', squares: 'halfSpeed', ...(permits(f.clause) ? { optional: true } : {}), who: 'self', ...(f.timing ? { timing: f.timing } : {}) }]);
  assert.deepEqual(parsed.notAutomated, []);
});

// 0.8.331 (lane items-owed-1003 — Expeditious Retreat, Sonic Burst): "twice your speed" is read now (`times: 2`).
test('twice the speed is the speed times two', () => {
  const parsed = parseEffectText('You shift twice your speed.', { who: 'effect' });
  assert.deepEqual(parsed.effects, [{ kind: 'shift', squares: 'speed', times: 2, who: 'self' }]);
  assert.deepEqual(parsed.notAutomated, []);
});
for (const clause of ['You shift one-third your speed.', 'You shift half your fly speed.']) {
  test(`unsupported distance stays unresolved: ${clause}`, () => {
    const parsed = parseEffectText(clause, { who: 'effect' });
    assert.deepEqual(parsed.effects, []);
    assert.ok(parsed.notAutomated.length);
  });
}
test('unknown movement suffix stays visible', () => {
  const parsed = parseEffectText('You shift one-half your speed through enemy spaces.', { who: 'effect' });
  assert.deepEqual(parsed.effects, [{ kind: 'shift', squares: 'halfSpeed', who: 'self' }]);
  assert.match(parsed.notAutomated.join(' '), /through enemy spaces/i);
});
test('held-out feminine spelling preserves mover and distance', () => {
  assert.deepEqual(parseEffectText('The target shifts up to half her speed.', { who: 'effect' }), {
    effects: [{ kind: 'shift', squares: 'halfSpeed', who: 'target' }], notAutomated: [],
  });
});

for (const speed of [5, 6]) test(`source clause reaches legal destination and replays at speed ${speed}`, () => {
  const parsed = parseEffectText(fixtures[2].clause, { who: 'effect' });
  const def = power({ id: 'pass45-effect-shift', name: 'Source movement clause', kind: 'utility', action: 'move',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: parsed.effects });
  const setup: EncounterSetup = { seed: 42, battlefield: arena(12, 12),
    options: { mode: 'table', exploration: false, autoPlayerReactions: false, autoRolls: { initiative: false, saves: true } },
    combatants: [pc('hero', { controller: 'player:u1', initiativeBonus: 30, speed, powers: [def], pos: { x: 3, y: 3, elev: 0 } }),
      monster('foe', { initiativeBonus: -10, pos: { x: 10, y: 10, elev: 0 } })] };
  const r = runner(createEncounter(structuredClone(setup))); r.start();
  r.do({ type: 'UsePower', actorId: 'hero', powerId: def.id });
  const d = r.state.pendingDecisions.find(d => d.kind === 'moveDestination');
  assert.ok(d && d.kind === 'moveDestination');
  const distance = Math.floor(speed / 2);
  assert.equal(d.squares, distance); assert.equal(d.mode, 'shift'); assert.equal(d.forId, 'hero');
  assert.ok(d.candidates.every(c => Math.max(Math.abs(c.x - 3), Math.abs(c.y - 3)) <= distance));
  assert.equal(r.check({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, cell: { x: 3 + distance + 1, y: 3 } }).legal, false);
  const cell = d.candidates.find(c => c.x === 3 + distance && c.y === 3); assert.ok(cell);
  r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, cell });
  assert.deepEqual(r.at('hero').pos, { ...cell, elev: 0 }); assert.equal(r.state.pendingDecisions.length, 0); assert.equal(r.state.suspended, null);
  const replay = replayEvents(setup, r.log, r.state.rngLog);
  assert.deepEqual(replay.rejected, []); assert.deepEqual(replay.state, r.state);
});

// Held-out patched source: Barel, Gnome Shadowdancer, monster5923, Shadowdance Effect.
// sourceHash c497a2de95a0bbd21486d46d3e11b7cf52fe953a35409d2de817025d612a01c6.
// Distance is expressible; the disjunctive placement restriction is not certified.
test('source restriction remains visible after a possessive full-speed teleport', () => {
  const parsed = parseEffectText('Barel teleports up to his speed, but he must begin or end this movement adjacent to a creature or at least 3 squares from a light source.', { who: 'effect', actorName: 'Barel, Gnome Shadowdancer' });
  assert.ok(parsed.effects.some(e => e.kind === 'teleport' && e.squares === 'speed' && e.who === 'self'));
  assert.match(parsed.notAutomated.join(' '), /light source/i);
});
