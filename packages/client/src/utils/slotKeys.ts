/**
 * Power picks are saved by slot: `selectedPowers["Encounter:2"]` is the third encounter slot the build earns, in the
 * order the Powers step lists them (by the level each slot is earned at). The key IS the slot.
 *
 * 0.8.349 (q3x1XcOywpW4uTX0gTuE — a Hybrid Blackguard|Warlord whose level-3 encounter slot was still
 * empty): every load renumbered each usage's picks 0, 1, 2… ("self-heal orphaned slot keys", for picks saved past
 * today's slot layout). With the level-3 slot empty, On My Mark — chosen for the level-7 slot, `Encounter:2` — came
 * back as `Encounter:1`, the level-3 slot, and the level-7 slot read empty. A gap is a slot the player has not filled
 * yet, not a hole to close.
 *
 * Now: a load keeps every pick where it was saved; once the build's slot schedule is known, only a pick saved PAST
 * the slots the build earns moves, into the first EMPTY earned slot of its usage (the old heal's purpose — Sariel's
 * Frigid Blade at At-Will:2 with two live slots). A pick inside the schedule never moves. With no empty slot to take
 * it the pick stays where it is (the builder's "a slot this build does not earn" advisory names it).
 * Pure — tested in tests/unit/slot-keys-1103.test.ts.
 */

const SLOT_USAGES = new Set(['At-Will', 'Encounter', 'Daily', 'Utility']);

function splitKey(key: string): { usage: string; index: number } | null {
  const sep = key.lastIndexOf(':');
  if (sep < 0) return null;
  const usage = key.slice(0, sep);
  const index = Number(key.slice(sep + 1));
  if (!SLOT_USAGES.has(usage) || !Number.isInteger(index) || index < 0) return null;
  return { usage, index };
}

/**
 * `earned` is the build's slot count per usage (the store's earnedPowerSlotCounts). A usage it does not mention is
 * left alone (its slots are not known — a Warlock's at-wills come from the pact, not a slot). Returns the input
 * object itself when nothing moves.
 */
export function relocateUnearnedSlotPicks<T>(
  picks: Record<string, T>,
  earned: Record<string, number> | null | undefined,
): Record<string, T> {
  if (!earned) return picks;
  const moves: Array<[string, string]> = [];
  const byUsage = new Map<string, number[]>();
  for (const key of Object.keys(picks)) {
    const k = splitKey(key);
    if (!k) continue;
    (byUsage.get(k.usage) ?? byUsage.set(k.usage, []).get(k.usage)!).push(k.index);
  }
  for (const [usage, indices] of byUsage) {
    if (!Object.prototype.hasOwnProperty.call(earned, usage)) continue;
    const count = earned[usage] ?? 0;
    const taken = new Set(indices.filter(i => i < count));
    const orphans = indices.filter(i => i >= count).sort((a, b) => a - b);
    for (const from of orphans) {
      let to = -1;
      for (let i = 0; i < count; i++) if (!taken.has(i)) { to = i; break; }
      if (to < 0) break;
      taken.add(to);
      moves.push([`${usage}:${from}`, `${usage}:${to}`]);
    }
  }
  if (moves.length === 0) return picks;
  const out: Record<string, T> = { ...picks };
  for (const [from] of moves) delete out[from];
  for (const [from, to] of moves) out[to] = picks[from];
  return out;
}
