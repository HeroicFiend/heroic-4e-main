/**
 * Named parts for the builder's vitals.
 *
 * "Why is this number what it is" should be a hover, not a bug report. The
 * stat-breakdown lane speaks one grammar — `BonusTerm` / `StatBreakdownData`
 * in `packages/shared/src/rules/statBreakdown.ts` — and its rule is that an
 * adapter never does the math: it relabels a producer's own terms. Max HP,
 * bloodied, surges and surge value had no terms to relabel, because the store
 * computed HP as a single expression, its 'Hit Points' pool is stale against
 * the final Constitution, and the ghost template halves the result afterwards.
 *
 * This module is the producer side of that contract: the addends of the very
 * expression the store already evaluates, each named. The types below are
 * declared structurally, exactly as `statBreakdown.ts` declares its inputs —
 * nothing is imported across the lane boundary in either direction.
 *
 * The invariant that matters is not tested, it is BUILT: the store's `hp` and
 * `surges` are the sums of these lists, so a breakdown cannot disagree with
 * the number it explains. Where a value genuinely cannot be decomposed, the
 * list is one honest term carrying the whole number rather than an invented
 * split.
 */

/** Structurally the breakdown lane's BonusTermType. */
export type StatPartType =
  | 'base' | 'ability' | 'halfLevel' | 'armor' | 'shield' | 'enhancement'
  | 'feat' | 'classFeature' | 'racial' | 'item' | 'power' | 'untyped'
  | 'penalty' | 'situational' | 'dice';

/** Structurally the breakdown lane's BonusTerm. */
export interface StatPart {
  label: string;
  value: number;
  type: StatPartType;
  source?: string;
  note?: string;
  stacksWith?: boolean;
  typeLabel?: string;
}

/** One entry of the interpreter's typed-bonus pool, narrowed to what a part needs. */
export interface PoolEntry { value: number; type?: string | null; source: string }

const KNOWN: ReadonlySet<string> = new Set<StatPartType>([
  'base', 'ability', 'halfLevel', 'armor', 'shield', 'enhancement',
  'feat', 'classFeature', 'racial', 'item', 'power', 'untyped',
  'penalty', 'situational', 'dice',
]);

/** The producer's own type word, mapped into the display taxonomy. A word
 *  outside it lands on 'untyped' and keeps its real spelling in `typeLabel`,
 *  so nothing is silently renamed. */
export function partType(raw: string | null | undefined): { type: StatPartType; typeLabel?: string } {
  const word = String(raw ?? '').trim();
  if (!word) return { type: 'untyped' };
  const lower = word.toLowerCase();
  if (KNOWN.has(lower)) return { type: lower as StatPartType };
  if (lower === 'class' || lower === 'class feature') return { type: 'classFeature', typeLabel: word };
  if (lower === 'race' || lower === 'racial') return { type: 'racial', typeLabel: word };
  return { type: 'untyped', typeLabel: word };
}

function fromPool(entry: PoolEntry): StatPart {
  const { type, typeLabel } = partType(entry.type);
  return {
    label: entry.source, value: entry.value, type, source: entry.source,
    ...(typeLabel ? { typeLabel } : {}), stacksWith: true,
  };
}

/**
 * The rounding the STAT does and a sum of parts does not.
 *
 * `getStat` floors, so a pool whose own entries are fractional still reads as
 * a whole number on the sheet: PHB3 p. 136 gives a hybrid the AVERAGE of its
 * two classes' healing surges, rounded down, and the pool that names the two
 * shares adds to 7.5 where the stat says 7. Summing the parts printed 7.5 and
 * disagreed with the sheet. The rounding is a term of its own instead, so the
 * list still adds to the number and the reason is on the card.
 */
function withRounding(parts: StatPart[], total: number, note: string): StatPart[] {
  const raw = sumParts(parts);
  if (raw === total) return parts;
  return [...parts, {
    label: 'rounded down', value: total - raw, type: 'base', note, stacksWith: true,
  }];
}

export interface HitPointInput {
  /** Display name of the class, for the base term's source. */
  className?: string | null;
  /** Class statadd `_LEVEL-ONE-HPS`. */
  base: number;
  /** Class statadd `_PER-LEVEL-HPS`. */
  perLevel: number;
  level: number;
  /** The score starting HP counts, already resolved. */
  conScore: number;
  /** Auspicious Birth / Born Under a Bad Sign: starting HP counts the HIGHEST
   *  ability instead of Constitution, and the background says so. */
  highestInsteadOfCon?: { ability: string; background: string } | null;
  /** The additive 'Hit Points Misc' bucket. */
  misc: number;
  /** Pool entries on 'Hit Points' that are NOT scaffolding (Toughness and kin). */
  extras: PoolEntry[];
  /** Ghost template (Dragon 420 p.32): max HP becomes the bloodied value. */
  ghost?: boolean;
}

/**
 * The addends of max HP, in reading order. Their sum IS max HP — the store
 * adds them up rather than computing the total a second way.
 */
export function hitPointParts(input: HitPointInput): StatPart[] {
  const parts: StatPart[] = [];
  parts.push({
    label: 'class base', value: input.base, type: 'base',
    ...(input.className ? { source: input.className } : {}), stacksWith: true,
  });
  const swap = input.highestInsteadOfCon ?? null;
  parts.push({
    label: swap ? `${swap.ability} score` : 'Constitution score',
    value: input.conScore, type: 'ability', stacksWith: true,
    ...(swap ? { source: swap.background, note: 'starting hit points count your highest ability score, not Constitution' } : {}),
  });
  const levels = Math.max(0, input.level - 1);
  if (levels > 0 || input.perLevel !== 0) {
    parts.push({
      label: `${input.perLevel} per level after 1st × ${levels}`,
      value: input.perLevel * levels, type: 'base',
      ...(input.className ? { source: input.className } : {}), stacksWith: true,
    });
  }
  for (const entry of input.extras) parts.push(fromPool(entry));
  if (input.misc !== 0) {
    parts.push({ label: 'other hit point bonuses', value: input.misc, type: 'untyped', stacksWith: true });
  }
  // Every scaffolding part is already whole (getStat floors each one); this is
  // the net under a pool entry that is not, so max HP is never half a point.
  const whole = withRounding(parts, Math.floor(sumParts(parts)), 'hit points are whole');
  if (input.ghost) {
    const before = sumParts(whole);
    whole.push({
      label: 'Ghost template', value: Math.floor(before / 2) - before, type: 'penalty',
      source: 'Ghost', note: 'your maximum hit points become your bloodied value',
      stacksWith: true,
    });
  }
  return whole;
}

export interface HealingSurgeInput {
  className?: string | null;
  /** The stat the class scaffolding wrote — Con is already folded into it. */
  surgeBase: number;
  /** Pool entries on 'Healing Surges'. Used only when they add up to
   *  `surgeBase`; otherwise the breakdown declines to split the number. */
  pool: PoolEntry[];
  ghost?: boolean;
}

/**
 * The addends of the healing-surge count. Their sum IS the count.
 *
 * The scaffolding writes Con into 'Healing Surges' as a deferred ability-mod
 * statadd that resolves against the FINAL score, so the pool — when it agrees
 * with the stat — already names the class share and the Constitution share
 * separately. When it does not agree, one term carries the whole number: an
 * honest refusal to decompose beats a split that could drift.
 *
 * "Agrees" means agrees after the stat's own flooring: a hybrid's two class
 * shares average to a half, so the pool reads 7.5 where the sheet reads 7 and
 * the rounding rides along as its own term.
 */
export function healingSurgeParts(input: HealingSurgeInput): StatPart[] {
  if (input.ghost) {
    return [{
      label: 'Ghost template', value: 2, type: 'base', source: 'Ghost',
      note: 'a ghost has two healing surges, whatever its Constitution',
      stacksWith: true,
    }];
  }
  const pooled = input.pool.reduce((sum, e) => sum + e.value, 0);
  if (input.pool.length > 0 && Math.floor(pooled) === input.surgeBase) {
    // A hybrid's two class shares average to a half (PHB3 p. 136) and the
    // stat floors it; the parts have to carry that rounding or the breakdown
    // prints half a surge and the total stops matching the sheet.
    return withRounding(input.pool.map(fromPool), input.surgeBase,
      'a hybrid averages its two classes and rounds down (PHB3 p. 136)');
  }
  return [{
    label: 'healing surges', value: input.surgeBase, type: 'base',
    ...(input.className ? { source: input.className } : {}), stacksWith: true,
  }];
}

export const sumParts = (parts: StatPart[]): number => parts.reduce((sum, p) => sum + p.value, 0);

/** "half your maximum hit points (29)" — the whole of the bloodied rule. */
export function bloodiedCaption(maxHp: number): string {
  return `half your maximum hit points (${maxHp})`;
}

/** "a quarter of your maximum hit points (29)", plus what is added on top. */
export function surgeValueCaption(maxHp: number, extra: number, sources: string[]): string {
  const quarter = `a quarter of your maximum hit points (${maxHp})`;
  if (!extra) return quarter;
  const named = [...new Set(sources.filter(Boolean))];
  const who = named.length ? ` from ${named.join(', ')}` : '';
  return `${quarter}, ${extra >= 0 ? '+' : ''}${extra}${who}`;
}
