/**
 * MM3 math check (roadmap D5): the flag must fire on the classic
 * pre-MM3 signature and stay QUIET on modern-math blocks — a false
 * "early era" badge on a correct monster is worse than no badge.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { checkMonsterMath } from '../../packages/client/src/utils/monsterMathCheck.js';
import { calculateHP, calculateAC, calculateDefenses, calculateAttackBonus } from '../../packages/client/src/engine/monsterMath.js';
import type { Monster } from '../../packages/shared/src/monsterTypes.js';

function monster(over: Partial<Monster>): Monster {
  const level = over.level ?? 5;
  const role = over.role ?? 'skirmisher';
  const groupRole = over.groupRole ?? 'standard';
  const defs = calculateDefenses(level, role);
  return {
    id: 'm', name: 'Test', level, role, groupRole,
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 14, con: 14, dex: 14, int: 10, wis: 12, cha: 10 },
    hp: calculateHP(level, role, groupRole, 14),
    bloodiedValue: 0,
    ac: calculateAC(level, role),
    ...defs,
    powers: [],
    ...over,
  } as Monster;
}

test('modern-math block: zero findings, no flag', () => {
  const r = checkMonsterMath(monster({}));
  assert.equal(r.findings.length, 0, JSON.stringify(r.findings));
  assert.equal(r.likelyPreMM3, false);
});

test('pre-MM3 signature (inflated HP + defenses, soft attack) flags', () => {
  const base = monster({});
  const r = checkMonsterMath({
    ...base,
    hp: Math.round(base.hp * 1.35),
    ac: base.ac + 3,
    powers: [{ name: 'Claw', attackBonus: calculateAttackBonus(base.level, base.role) - 3, defense: 'AC' } as never],
  });
  assert.ok(r.findings.length >= 3, JSON.stringify(r.findings));
  assert.equal(r.likelyPreMM3, true);
});

test('single lone quirk reports but does not flag; minions skip HP', () => {
  const base = monster({});
  const one = checkMonsterMath({ ...base, will: base.will + 4 });
  assert.equal(one.findings.length, 1);
  assert.equal(one.likelyPreMM3, false, 'one quirk is not an era');
  const minion = checkMonsterMath(monster({ groupRole: 'minion', hp: 1 }));
  assert.ok(!minion.findings.some(f => f.stat === 'HP'), 'minion 1 HP is correct, never a finding');
});

test('vs-NAD attacks compare against attack-2, not the AC number', () => {
  const base = monster({});
  const atk = calculateAttackBonus(base.level, base.role);
  const ok = checkMonsterMath({
    ...base,
    powers: [{ name: 'Gaze', attackBonus: atk - 2, defense: 'Will' } as never],
  });
  assert.equal(ok.findings.length, 0, 'formula-correct NAD attack is quiet');
});
