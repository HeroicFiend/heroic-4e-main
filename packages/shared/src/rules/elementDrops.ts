/**
 * 0.8.351 (B-RULES3, 2rUtimNyqVmzBRgUIc8G): what a held element's `<drop name="…">` rules take away.
 *
 * Templar's Domain (ID_FMP_FEAT_3589) prints "You lose Healer's Lore and gain that 1st-level domain feature"; its
 * rules are `drop ID_FMP_CLASS_FEATURE_395` + a domain select. Born of Shadow (ID_FMP_FEAT_3559) — "Your origin
 * changes to shadow" — drops the Immortal and Fey Origin traits. Those are the only two named drops in the compendium
 * (table-wide, Nov 5). Until now the builder recorded the drop (`context.droppedIds`) and nothing removed the feature:
 * the sheet, the stamp and the delve seat kept Healer's Lore (and its +Wis healing).
 *
 * One reader for the builder (recompute), the delve seat (heroSetup) and the feats list's note. A drop gated on a
 * `requires` is not read here — none exists in the data, and this module has no state to test one against; it is
 * left to the interpreter's own drop handler (which records it, as before).
 */
import type { EntryWithRules } from '../interpreter/types.js';

/** The ids the `holderIds` elements drop by name (ungated `drop name="ID_…"` nodes only). */
export function droppedElementIds(entries: ReadonlyArray<EntryWithRules>, holderIds: Iterable<string>): Set<string> {
  const byId = new Map(entries.map(e => [e.internalId, e]));
  const out = new Set<string>();
  for (const id of holderIds) {
    for (const n of byId.get(id)?.rules ?? []) {
      if (n.tag !== 'drop') continue;
      const name = String(n.attrs?.name ?? '').trim();
      if (!name || !name.startsWith('ID_')) continue;
      if (n.attrs?.requires || n.attrs?.Requires) continue;
      out.add(name);
    }
  }
  return out;
}

/** Per holder: the ids it drops (only holders that drop something). */
export function dropsByHolder(entries: ReadonlyArray<EntryWithRules>, holderIds: Iterable<string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const id of holderIds) {
    const dropped = [...droppedElementIds(entries, [id])];
    if (dropped.length) out.set(id, dropped);
  }
  return out;
}

/** The feats list's line for a TAKEN feat that greys because its own drop removed what its prerequisite names. */
export function takenFeatDropNote(droppedNames: ReadonlyArray<string>): string {
  const names = droppedNames.filter(Boolean);
  const what = names.length ? names.join(' and ') : 'a feature';
  return `Taken — it replaced ${what}, which its prerequisite names, so it greys here; it stays on your character.`;
}
