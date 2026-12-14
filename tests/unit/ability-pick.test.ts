import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePowerWorkup, type PowerMathInput, type PowerInfo } from '../../packages/shared/src/powerMath.js';

/** Choose-at-creation ability locks (Razor Storm — 2026-08-29). */

function input(picks?: Record<string, string>): PowerMathInput {
  return {
    level: 1,
    abilityMods: { str: 1, con: 4, dex: 2, int: 0, wis: 0, cha: 0 },
    statBonuses: new Map(),
    stats: new Map(),
    weapon: null,
    implement: null,
    abilityPicks: picks,
  };
}

const RAZOR_STORM: PowerInfo = {
  id: 'p-razor',
  name: 'Razor Storm',
  keywords: [],
  attackLine: 'Strength + 2, Constitution + 2, or Dexterity + 2 vs. Reflex.',
  hitLine: '1d6 + Strength, Constitution, or Dexterity modifier damage.',
  attackType: 'close',
};

test('no pick: best-of stands (Con wins) with the best-of note', () => {
  const wu = computePowerWorkup(input(), RAZOR_STORM);
  assert.equal(wu.attack?.ability, 'Con');
  assert.match(wu.attack?.abilityChoiceNote ?? '', /best of/);
  assert.deepEqual(wu.attack?.candidates, ['str', 'con', 'dex']);
});

test('locked pick wins over best-of and says so', () => {
  const wu = computePowerWorkup(input({ 'p-razor': 'str' }), RAZOR_STORM);
  assert.equal(wu.attack?.ability, 'Str');
  assert.match(wu.attack?.abilityChoiceNote ?? '', /your locked pick/);
  assert.match(wu.attack?.terms[0].label ?? '', /\(your pick\)/);
});

test('a pick that is not a candidate is ignored (fail open)', () => {
  const wu = computePowerWorkup(input({ 'p-razor': 'wis' }), RAZOR_STORM);
  assert.equal(wu.attack?.ability, 'Con');
  assert.match(wu.attack?.abilityChoiceNote ?? '', /best of/);
});

test('picks keyed to other powers never leak in', () => {
  const wu = computePowerWorkup(input({ 'p-other': 'str' }), RAZOR_STORM);
  assert.equal(wu.attack?.ability, 'Con');
});
