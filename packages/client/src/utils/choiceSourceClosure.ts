/**
 * Which entries a builder step "owns" once its own picks are followed (0.8.362; wARkboLl — "Hybrid Bardic
 * Virtue does not let me select a sub option").
 *
 * A feat's pick can open a pick of its own: Hybrid Talent (`select Class Feature Category="$$HYBRID"`) answered with
 * Bardic Virtue (ID_FMP_CLASS_FEATURE_700, `select Class Feature Category="ID_FMP_CLASS_FEATURE_700"` — Virtue of
 * Cunning / Prescience / Valor). The Feats step listed only the selects of entries in the feat bundles, and the chosen
 * feature lives in the shared choice bundles, so the second pick was drawn nowhere a player could reach. The same holds
 * for a path's, a destiny's, a theme's or a background's pick.
 *
 * The closure: start from the step's own entries; add every entry a saved answer chose for a select whose source is
 * already in the set (`Type:source[:…]` → value), and every entry an added entry grants (`grant name=<id>`). Repeat.
 */

export interface ClosureEntry {
  internalId: string;
  rules?: Array<{ tag: string; attrs?: Record<string, string | undefined> }>;
}

/** The source id a resolved-choice key names: "Class Feature:ID_FMP_FEAT_1366" or "Feat:ID_X:1" → the second segment. */
export function choiceKeySource(key: string): string | null {
  const parts = key.split(':');
  return parts.length >= 2 && parts[1] ? parts[1] : null;
}

export function extendThroughChoices(
  seed: Iterable<string>,
  resolvedChoices: Record<string, unknown>,
  entryOf: (id: string) => ClosureEntry | undefined | null,
  maxRounds = 8,
): Set<string> {
  const out = new Set(seed);
  const queue: string[] = [];
  const add = (id: string) => { if (!out.has(id)) { out.add(id); queue.push(id); } };
  for (let round = 0; round < maxRounds; round++) {
    let grew = false;
    for (const [key, value] of Object.entries(resolvedChoices ?? {})) {
      if (typeof value !== 'string' || !/^(ID_|homebrew:)/.test(value)) continue;
      const src = choiceKeySource(key);
      if (src && out.has(src) && !out.has(value)) { add(value); grew = true; }
    }
    while (queue.length) {
      const id = queue.shift()!;
      for (const r of entryOf(id)?.rules ?? []) {
        const target = r.tag === 'grant' ? r.attrs?.name : undefined;
        if (target && /^(ID_|homebrew:)/.test(target) && !out.has(target)) { add(target); grew = true; }
      }
    }
    if (!grew) break;
  }
  return out;
}

/** A class-owned id (a class, a class feature, a hybrid class, the internal class rows) — never the race's. The race
 *  step's choice panel already drops these from the shared choice bundles (InlineChoices, 0.8.291). */
export function isClassOwnedId(id: string): boolean {
  return /^ID_[A-Z]+_(?:HYBRID_)?CLASS(?:_FEATURE)?_|^ID_INTERNAL_CLASS/.test(id);
}
