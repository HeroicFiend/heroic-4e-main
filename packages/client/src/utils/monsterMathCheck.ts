/**
 * Monster math check (roadmap D5 MVP) — is this stat block pre-MM3?
 *
 * Early-4e monsters (MM1/MM2 era) famously ran tougher-but-weaker than
 * the revised "MM3 math" (2010) the rest of the site's tools use. This
 * compares a parsed compendium stat block against the monster builder's
 * formulas and reports CLEAR deviations only — the printed block isn't
 * "wrong", it's from an earlier edition of the math, and the panel says
 * exactly that. Never mutates data; modernizing goes through the
 * Monster Builder's customize flow as a labeled variant.
 */
import type { Monster } from '@heroic4e/shared';
import {
  calculateHP, calculateAC, calculateDefenses, calculateAttackBonus, abilityMod,
} from '../engine/monsterMath.js';

export interface MathFinding {
  stat: string;
  actual: number;
  expected: number;
  delta: number;
}

export interface MathCheckResult {
  findings: MathFinding[];
  /** True when the pattern of deviations suggests pre-MM3 math. */
  likelyPreMM3: boolean;
  expected: { hp: number; ac: number; fortitude: number; reflex: number; will: number; attackVsAC: number };
}

/** Tolerances: printed blocks legitimately vary a little around the
 *  formulas — only beyond-tolerance gaps become findings. */
const HP_TOLERANCE = 0.18;      // ±18%
const DEF_TOLERANCE = 2;        // ±2 points
const ATK_TOLERANCE = 2;

export function checkMonsterMath(m: Monster): MathCheckResult {
  const findings: MathFinding[] = [];
  const con = m.abilities?.con ?? 14;

  const expectedHp = calculateHP(m.level, m.role, m.groupRole, con);
  const expectedAc = calculateAC(m.level, m.role);
  const defs = calculateDefenses(m.level, m.role);
  const expectedAtk = calculateAttackBonus(m.level, m.role);

  if (m.groupRole !== 'minion' && m.hp > 0) {
    const ratio = m.hp / expectedHp;
    if (ratio > 1 + HP_TOLERANCE || ratio < 1 - HP_TOLERANCE) {
      findings.push({ stat: 'HP', actual: m.hp, expected: expectedHp, delta: m.hp - expectedHp });
    }
  }
  const defActuals: Array<[string, number, number]> = [
    ['AC', m.ac, expectedAc],
    ['Fortitude', m.fortitude, defs.fortitude],
    ['Reflex', m.reflex, defs.reflex],
    ['Will', m.will, defs.will],
  ];
  for (const [stat, actual, expected] of defActuals) {
    if (typeof actual === 'number' && actual > 0 && Math.abs(actual - expected) > DEF_TOLERANCE) {
      findings.push({ stat, actual, expected, delta: actual - expected });
    }
  }
  // Attack bonuses: check each parsed power's vs-AC attacks against the
  // formula (vs-NAD attacks run 2 lower by design — compare accordingly).
  for (const p of m.powers ?? []) {
    if (typeof p.attackBonus !== 'number' || !p.defense) continue;
    const expected = p.defense === 'AC' ? expectedAtk : expectedAtk - 2;
    if (Math.abs(p.attackBonus - expected) > ATK_TOLERANCE) {
      findings.push({ stat: `${p.name} attack`, actual: p.attackBonus, expected, delta: p.attackBonus - expected });
    }
  }

  // The classic pre-MM3 signature: inflated defenses/HP with soft attacks.
  // Two or more independent deviations = flag; one lone quirk stays quiet.
  return {
    findings,
    likelyPreMM3: findings.length >= 2,
    expected: { hp: expectedHp, ac: expectedAc, ...defs, attackVsAC: expectedAtk },
  };
}

/** Small helper for the panel: "+3" / "−4" with typographic minus. */
export function fmtDelta(d: number): string {
  return d >= 0 ? `+${d}` : `−${Math.abs(d)}`;
}

/** Ability modifier re-export for panel display parity with the builder. */
export { abilityMod };
