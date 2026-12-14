/**
 * "Counts As" for homebrew races and classes (0.8.347, a user on Discord — "how do you make a new class or race part
 * of the prerequisites for an existing one").
 *
 * The engine's own idiom: a Revenant's past life grants ID_INTERNAL_COUNTSASRACE_<RACE>, an Essentials subclass or a
 * multiclass feat grants ID_INTERNAL_COUNTSASCLASS_<CLASS>, and every prerequisite check — the client's printed-text
 * evaluator and the server's feat / path / destiny judgement — reads those grants back as names. A homebrew race or
 * class now writes the same grants from its "Counts As" field, so an official feat that requires Dragonborn, or a path
 * that requires Avenger, opens to the homebrew entry that says it counts as one.
 *
 * The official name map does not know a homebrew-minted id; the names registered here (and, failing that, the id's own
 * tail) stand in for it.
 */

const registered = new Map<string, string>();

/** The counts-as grant id for a name, in the engine's own spelling (upper case; spaces and apostrophes become _). */
export function countsAsId(kind: 'race' | 'class', name: string): string {
  const slug = name.trim().toUpperCase().replace(/[\s']+/g, '_');
  return `ID_INTERNAL_COUNTSAS${kind === 'race' ? 'RACE' : 'CLASS'}_${slug}`;
}

/** Remember the name a homebrew entry minted an id for, so the prerequisite checks can print and send it. */
export function registerCountsAsName(id: string, name: string): void {
  registered.set(id, name.trim());
}

/** The name behind a counts-as id: the official name map first, then a homebrew registration, then the id's tail
 *  ("ID_INTERNAL_COUNTSASCLASS_AVENGING_ASSASSIN" → "Avenging Assassin"). Null for an id of another kind. */
export function countsAsDisplayName(id: string, nameMap: Record<string, string> | null | undefined): string | null {
  const known = nameMap?.[id] ?? registered.get(id);
  if (known) return known;
  const m = id.match(/^ID_INTERNAL_COUNTSAS(?:RACE|CLASS)_(.+)$/);
  if (!m) return null;
  return m[1].split('_').filter(Boolean).map(w => w.charAt(0) + w.slice(1).toLowerCase()).join(' ');
}

/** "Dragonborn, Dwarf" / "Avenger; Assassin" → the names, trimmed. */
export function splitCountsAs(text: string | null | undefined): string[] {
  return (text ?? '').split(/[,;]|\band\b/i).map(s => s.trim()).filter(Boolean);
}
