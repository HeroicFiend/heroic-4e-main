/**
 * 0.8.365: the shared prerequisite evaluator (interpreter/prereqs.ts) reads "paragon multiclassing as a <class>" and
 * "paragon multiclassing in a <source> class" with the same reader as the server's feat check (459b64c97): both call
 * rules/paragonMulticlassPrereq.ts. Before, the shared evaluator left the clause unknown whatever the character had.
 *
 * Run: node --import tsx --test tests/unit/paragon-multiclass-shared-1206.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePrereqs } from '../../packages/shared/src/interpreter/prereqs.ts';
import type { CharacterEvalContext } from '../../packages/shared/src/interpreter/types.ts';

const ctx = (over: Partial<CharacterEvalContext>): CharacterEvalContext => ({
  level: 21, raceName: 'Human', className: 'Fighter', abilities: { Str: 16, Con: 13, Dex: 13, Int: 10, Wis: 10, Cha: 10 },
  grantedIds: new Set(['ID_INTERNAL_COUNTSASCLASS_SORCERER']), grantedNames: new Set(['Martial']), trainedSkills: new Set(),
  featNames: new Set(), replacements: [], ...over,
} as unknown as CharacterEvalContext);

const clause = (prereq: string, c: CharacterEvalContext) => evaluatePrereqs(prereq, c).clauses.find(x => /paragon multiclassing/i.test(x.text));

test('the shared evaluator judges "paragon multiclassing as / in" like the server', () => {
  const SORC = 'Any multiclass sorcerer feat, paragon multiclassing as a sorcerer';
  assert.equal(evaluatePrereqs(SORC, ctx({ paragonMulticlass: 'Sorcerer' })).eligible, true);
  assert.equal(evaluatePrereqs(SORC, ctx({ paragonMulticlass: '' })).eligible, false);
  assert.equal(clause(SORC, ctx({ paragonMulticlass: 'Wizard' }))?.confidence, 'unmet');
  // not known: the old reading — the multiclass feat's marker is met, never blocks on its own
  assert.equal(clause(SORC, ctx({}))?.confidence, 'met');
  assert.equal(clause('paragon multiclassing as a fighter', ctx({}))?.confidence, 'unknown');
  // Darkened Soul: bare class name, trailing period
  assert.equal(clause('11th level, paragon multiclassing as assassin.', ctx({ paragonMulticlass: 'Assassin' }))?.confidence, 'met');
  const ARCH = '21st level, any martial class, paragon multiclassing in a martial class';
  assert.equal(evaluatePrereqs(ARCH, ctx({ paragonMulticlass: 'Rogue', paragonMulticlassSource: 'Martial' })).eligible, true);
  assert.equal(evaluatePrereqs(ARCH, ctx({ paragonMulticlass: 'Wizard', paragonMulticlassSource: 'Arcane' })).eligible, false);
  assert.equal(clause(ARCH, ctx({ paragonMulticlass: 'Homebrewer', paragonMulticlassSource: '' }))?.confidence, 'unknown');
});
