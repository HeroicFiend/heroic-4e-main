/**
 * What Firestore refuses in a document, checked before a save. Pure — no SDK import — so the unit tests read it.
 */

/** Does this value hold an array directly inside an array, anywhere? Firestore refuses the whole document for one
 *  ("Nested arrays are not supported"). */
export function nestsArrays(value: unknown, inArray = false): boolean {
  if (Array.isArray(value)) return inArray || value.some(v => nestsArrays(v, true));
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.values(value as Record<string, unknown>).some(v => nestsArrays(v, false));
  }
  return false;
}

/** 0.8.332 (2g9DDpLsIlWVkqyIcONY): the cached stats are DERIVED — every save recomputes them — so a
 *  field of them that Firestore would refuse (an array nested in an array: the 0.8.327 power-rules stamp) is dropped
 *  from this save rather than costing the character its save. The payload is never touched here: it is the player's
 *  data, and a refusal there must surface. Returns the stats with the offending top-level fields removed, and their
 *  names. */
export function withoutUnsaveableStats<T extends Record<string, unknown>>(stats: T): { stats: T; dropped: string[] } {
  const dropped: string[] = [];
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(stats)) {
    if (nestsArrays(v)) dropped.push(k);
    else out[k] = v;
  }
  return { stats: out as T, dropped };
}

