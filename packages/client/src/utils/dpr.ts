/**
 * DPR estimate (roadmap D4 MVP) — "how hard does this power actually hit?"
 *
 * Model: expected damage of ONE use against a level-appropriate foe.
 *   target defense = level + 14 (AC) or level + 12 (Fort/Ref/Will) — the
 *   MM3-era monster defense formula the monster builder already uses.
 *   P(hit) = (21 - (defense - attackTotal)) / 20, clamped to [0.05, 0.95]
 *   (a natural 1 always misses, a natural 20 always hits).
 *   Crits ride the nat-20: 5% of hits maximize the dice.
 *   E[dmg] = P(hit)·avg + 0.05·(max − avg)
 *
 * Honest scope: single target, no riders, no vulnerability — the label
 * says "vs a level-N foe" and the tooltip spells the assumptions out.
 * CharOp math starts here; comparisons and defense presets come later.
 */

export interface DiceStats { avg: number; max: number }

/** Average/max of a dice expression: '1d8+5', '2d8+1d6+3', '12'. Returns
 *  null when the expression has anything we can't model (a wrong number
 *  is worse than no number). */
export function diceStats(expr: string): DiceStats | null {
  const cleaned = expr.trim().replace(/\s+/g, '');
  if (!/^[0-9dD+\-]+$/.test(cleaned) || cleaned.length === 0) return null;
  // Tokenize signed terms: +2d8, -1, +5 …
  const terms = cleaned.replace(/-/g, '+-').split('+').filter(Boolean);
  let avg = 0, max = 0;
  for (const t of terms) {
    const m = /^(-?)(\d*)d(\d+)$/i.exec(t);
    if (m) {
      const sign = m[1] === '-' ? -1 : 1;
      const n = m[2] ? parseInt(m[2], 10) : 1;
      const s = parseInt(m[3], 10);
      if (!n || !s || n > 100 || s > 1000) return null;
      avg += sign * n * (s + 1) / 2;
      max += sign * n * s;
    } else if (/^-?\d+$/.test(t)) {
      const v = parseInt(t, 10);
      avg += v; max += v;
    } else {
      return null;
    }
  }
  return { avg, max };
}

export interface DprEstimate {
  hitPct: number;          // 0-100, rounded — per ATTACK ROLL
  expected: number;        // expected damage per USE (all attacks), 1 decimal
  targetDefense: number;
  defense: string;
  level: number;
  /** Attack rolls per use (Twin Strike = 2). 1 for ordinary powers. */
  attacks: number;
  /** Expected damage from a SINGLE hit — the "per hit" number a
   *  multi-attack power's per-use total hides (qV2CA6t6). */
  expectedPerHit: number;
  /** Multi-attack only: chance (0-100, rounded) of landing exactly k hits,
   *  indexed by k — [none, once, twice, …]. */
  hitDistribution: number[];
}

export function dprEstimate(input: {
  attackTotal: number;
  defense: string;         // 'AC' | 'Fortitude' | 'Reflex' | 'Will' (others → null)
  damageExpr: string;
  level: number;
  /** Attack rolls this power makes per use — each rolls its own damage
   *  (4e RAW for "two attacks" powers). Defaults to 1. */
  attacks?: number;
}): DprEstimate | null {
  const def = input.defense.trim();
  const isAC = /^ac$/i.test(def);
  if (!isAC && !/^(fortitude|reflex|will)$/i.test(def)) return null;
  const level = Math.min(30, Math.max(1, Math.round(input.level) || 1));
  const dice = diceStats(input.damageExpr);
  if (!dice || dice.avg <= 0) return null;

  const targetDefense = level + (isAC ? 14 : 12);
  const raw = (21 - (targetDefense - input.attackTotal)) / 20;
  const pHit = Math.min(0.95, Math.max(0.05, raw));
  const perAttack = pHit * dice.avg + 0.05 * (dice.max - dice.avg);
  // Each attack rolls its own damage, so a use's expectation is just the
  // sum — the old single-attack number understated Twin Strike by half.
  const attacks = Math.max(1, Math.min(3, Math.round(input.attacks ?? 1)));
  const expected = perAttack * attacks;

  // Exactly-k-hits, binomial over independent rolls (the reporter's ask:
  // "chance to miss vs hit once vs hit twice").
  const choose = (n: number, k: number): number => {
    let r = 1;
    for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1);
    return r;
  };
  const hitDistribution = attacks > 1
    ? Array.from({ length: attacks + 1 }, (_, k) =>
        Math.round(choose(attacks, k) * Math.pow(pHit, k) * Math.pow(1 - pHit, attacks - k) * 100))
    : [];

  return {
    hitPct: Math.round(pHit * 100),
    expected: Math.round(expected * 10) / 10,
    targetDefense,
    defense: isAC ? 'AC' : def[0].toUpperCase() + def.slice(1).toLowerCase(),
    level,
    attacks,
    expectedPerHit: Math.round(dice.avg * 10) / 10,
    hitDistribution,
  };
}

const HIT_COUNT_WORDS = ['none', 'once', 'twice', 'three times'];

/** One muted card line: "vs level-7 foe: 65% hit · ~8.4 expected damage".
 *  Multi-attack powers say per USE and break out the hit spread, so the
 *  number can't be misread as per hit (qV2CA6t6). */
export function formatDprLine(e: DprEstimate, opts: { perTarget?: boolean } = {}): string {
  const head = `vs level-${e.level} foe`;
  if (e.attacks <= 1) {
    // 0.8.351 (P-PRINT2, the sheet half of P-PRINT item 9): an area or close attack rolls its damage once for every
    // creature it hits, so the number is per target — never a total for the burst.
    return `${head}: ${e.hitPct}% hit · ~${e.expected} expected damage${opts.perTarget ? ' per target' : ''}`;
  }
  const spread = e.hitDistribution
    .map((pct, k) => `${pct}% ${HIT_COUNT_WORDS[k] ?? `${k}×`}`)
    .reverse()
    .join(' · ');
  return `${head}: ${e.hitPct}% hit per attack · ~${e.expected} expected damage per use `
    + `(${e.attacks} attacks, ~${e.expectedPerHit} per hit) · ${spread}`;
}

/**
 * 0.8.351 (P-PRINT2): a close or area attack ("Close burst 1", "Area burst 2 within 10", "Close blast 3", "Area wall 8")
 * — one damage roll that every creature in it takes, so the sheet's numbers for it are per target.
 */
export function isAreaAttackType(attackType: string | null | undefined): boolean {
  return /\b(?:close|area)\s+(?:burst|blast|wall)\b/i.test(attackType ?? '');
}
