/**
 * Free-ritual budget parsing — extracted from RitualsSection so the
 * per-class rules are unit-testable (the hardcoded "two picks" bug
 * shipped precisely because this logic lived inside a component).
 *
 * Parses the class's own "Free Rituals" textstring:
 *   Wizard:   "…entitled to three 1st-level rituals… At 5th, 11th, 15th,
 *              21st, and 25th level you gain two more free rituals of that
 *              level or lower."
 *   Cleric:   "…contains two free 1st–level rituals…"  (en-dash!)
 *   Druid:    "…an additional free 1st-level ritual…"
 *   Artificer: names its four granted rituals — no choice picks.
 */

export interface FreeRitualBucket { maxLevel: number; count: number }

const WORD_NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };

/** Buckets of free picks for a character level. Empty text → caller decides
 *  the fallback (the section keeps the legacy two-pick default). */
export function parseFreeRitualBuckets(text: string, characterLevel: number): FreeRitualBucket[] {
  const out: FreeRitualBucket[] = [];
  if (!text) return out;
  // Base picks: the number word within a few words of "1st-level ritual"
  // (a long gap would let "As a cleric …" count as one).
  const base = text.match(/\b(a|an|one|two|three|four|five)\b(?:\s+\w+){0,3}\s+1st[-–][-]?level ritual/i);
  if (base) out.push({ maxLevel: 1, count: WORD_NUM[base[1].toLowerCase()] ?? 1 });
  // Wizard-style level-gated extras, each capped at its own level.
  const extra = text.match(/At ([^.]*?) level you gain (a|an|one|two|three|four) more free ritual/i);
  if (extra) {
    const n = WORD_NUM[extra[2].toLowerCase()] ?? 1;
    for (const m of extra[1].matchAll(/(\d+)/g)) {
      const lv = parseInt(m[1], 10);
      if (lv <= characterLevel) out.push({ maxLevel: lv, count: n });
    }
  }
  return out;
}

/** 0.8.342 (Practiced Study, migration 086): the free martial practices a FEAT hands over, read off its own
 *  `Free Martial Practices` line — "You learn one martial practice of your level or lower." One bucket per sentence
 *  that names a count of practices; "of your level or lower" caps it at the character's level (a sentence that
 *  prints no cap is read the same way — a practice is never learned above your level). Empty text → no picks. */
export function parseFreePracticeBuckets(text: string, characterLevel: number): FreeRitualBucket[] {
  const out: FreeRitualBucket[] = [];
  if (!text) return out;
  for (const m of text.matchAll(/\b(a|an|one|two|three|four|five)\s+(?:free\s+)?martial practices?\b/gi)) {
    out.push({ maxLevel: Math.max(1, characterLevel), count: WORD_NUM[m[1].toLowerCase()] ?? 1 });
  }
  return out;
}

/** Allocate acquired ritual levels to buckets (smallest cap first) and
 *  report what's left. Rituals above every cap stay unallocated — they
 *  were bought, not free. */
export function remainingFreePicks(
  buckets: FreeRitualBucket[],
  acquiredRitualLevels: number[],
): { totalLeft: number; maxEligibleLevel: number } {
  const pools = buckets
    .map(b => ({ ...b, left: b.count }))
    .sort((a, b) => a.maxLevel - b.maxLevel);
  for (const lv of [...acquiredRitualLevels].sort((a, b) => a - b)) {
    const pool = pools.find(p => p.left > 0 && lv <= p.maxLevel);
    if (pool) pool.left--;
  }
  const capsLeft = pools.filter(p => p.left > 0).map(p => p.maxLevel);
  return {
    totalLeft: pools.reduce((s, p) => s + p.left, 0),
    maxEligibleLevel: capsLeft.length ? Math.max(...capsLeft) : 0,
  };
}
