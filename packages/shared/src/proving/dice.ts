/**
 * Proving Grounds — dice math for the HEADLESS battery and the verify
 * script. This is a semantics mirror of the client's parseDiceExpression
 * (client/composables/useDice.ts) with an injected RNG; the live VTT keeps
 * rolling through its own untouched path. If the client parser's semantics
 * change (they haven't since 0.8.08x), update this mirror in the same
 * commit — net-proving-sim asserts the shared cases below.
 *
 * Supports: XdY, XdYkhZ / XdYklZ, +/- chains, flat modifiers.
 */

import type { Rng } from './rng.js';
import { rollDie } from './rng.js';

export interface SimRollResult {
  expression: string;
  total: number;
  /** Kept (non-dropped) die values in roll order. */
  results: number[];
  /** Natural 20 / natural 1 on the FIRST d20 group (client convention). */
  isCritical: boolean;
  isFumble: boolean;
}

interface ParsedGroup { sign: 1 | -1; count: number; sides: number; keep: { dir: 'h' | 'l'; n: number } | null }
interface ParsedExpr { groups: ParsedGroup[]; flat: number }

function parse(expr: string): ParsedExpr {
  const normalized = expr.replace(/\s+/g, '').toLowerCase();
  const parts = normalized.replace(/^([^+-])/, '+$1').match(/[+-][^+-]*/g) ?? [];
  const groups: ParsedGroup[] = [];
  let flat = 0;
  for (const part of parts) {
    const sign: 1 | -1 = part[0] === '-' ? -1 : 1;
    const body = part.slice(1);
    const m = body.match(/^(\d*)d(\d+)(?:k([hl])(\d+))?$/);
    if (m) {
      const count = Math.min(parseInt(m[1] || '1', 10), 100);
      const sides = Math.min(parseInt(m[2], 10), 10000);
      const keep = m[3] ? { dir: m[3] as 'h' | 'l', n: Math.min(parseInt(m[4], 10), count) } : null;
      groups.push({ sign, count, sides, keep });
    } else {
      const n = parseInt(body, 10);
      if (!isNaN(n)) flat += sign * n;
    }
  }
  return { groups, flat };
}

export function rollExpression(expr: string, rng: Rng): SimRollResult {
  const { groups, flat } = parse(expr);
  const results: number[] = [];
  let total = flat;
  let firstD20: number | null = null;
  for (const g of groups) {
    const dice = Array.from({ length: g.count }, () => rollDie(rng, g.sides));
    let kept = dice;
    if (g.keep) {
      const sorted = [...dice].sort((a, b) => (g.keep!.dir === 'h' ? b - a : a - b));
      const cut = new Map<number, number>();
      for (const v of sorted.slice(0, g.keep.n)) cut.set(v, (cut.get(v) ?? 0) + 1);
      kept = dice.filter(v => {
        const left = cut.get(v) ?? 0;
        if (left > 0) { cut.set(v, left - 1); return true; }
        return false;
      });
    }
    if (g.sides === 20 && firstD20 === null && kept.length > 0) firstD20 = kept[0];
    results.push(...kept);
    total += g.sign * kept.reduce((s, v) => s + v, 0);
  }
  return {
    expression: expr,
    total,
    results,
    isCritical: firstD20 === 20,
    isFumble: firstD20 === 1,
  };
}

/** Expected value — decision scoring ("how hard does this hit on average"). */
export function averageOfExpression(expr: string): number {
  const { groups, flat } = parse(expr);
  let avg = flat;
  for (const g of groups) {
    const per = (g.sides + 1) / 2;
    const n = g.keep ? g.keep.n : g.count; // keep-highest raises EV; close enough for ranking
    avg += g.sign * per * n;
  }
  return avg;
}

/** Crit = maximized dice plus modifiers (4e RAW, client convention). */
export function maxOfExpression(expr: string): number {
  const { groups, flat } = parse(expr);
  let max = flat;
  for (const g of groups) {
    const n = g.keep ? g.keep.n : g.count;
    max += g.sign * g.sides * n;
  }
  return max;
}

/** Pull the leading damage expression out of a MonsterPower.hitDamage line
 *  ("2d8 + 5 damage" → "2d8+5"; "10 damage" → "10"). null when absent. */
export function damageExpressionFrom(hitDamage: string | null | undefined): string | null {
  if (!hitDamage) return null;
  const m = hitDamage.match(/(\d+\s*d\s*\d+(?:\s*[+-]\s*\d+)?|\d+)/i);
  return m ? m[1].replace(/\s+/g, '') : null;
}
