/**
 * The feats whose prerequisite names a class choice (GYJHeDpA, reopened: "Feats with a subfeature as a
 * prerequisite should also be listed in a similar way. Such as how 'Harrying Step' requires 'persistent harrier'").
 * Shown under the 0.8.360 "Powers this changes" list in the builder's sidebar (EntryDetailDrawer).
 *
 * No new endpoint: the feat picker's existing `search` already matches a feat's prerequisite text, so the drawer asks
 * it for the choice's name and keeps here only the rows whose PRINTED prerequisite names the choice as a whole phrase
 * ("persistent harrier power" names Persistent Harrier; a feat that only mentions it in its benefit does not).
 */
export interface FeatPrereqSource {
  id: string;
  name: string;
  tier?: string | null;
  printPrereqs?: string | null;
}

export interface FeatPrereqRow {
  id: string;
  name: string;
  tier: string | null;
  prereqs: string;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The name the prerequisites would print for a choice: its trailing "(…)" and its hybrid marking dropped. */
export function choicePrereqName(choiceName: string): string {
  return String(choiceName ?? '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/^hybrid\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Does this printed prerequisite name the choice, as a whole phrase (case, spacing and apostrophes ignored)? */
export function prereqNamesChoice(prereqs: string | null | undefined, choiceName: string): boolean {
  const want = choicePrereqName(choiceName).toLowerCase().replace(/[’‘]/g, "'");
  if (want.length < 3 || !prereqs) return false;
  const text = String(prereqs).toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
  const re = new RegExp(`(^|[^a-z0-9'])${escapeRe(want).replace(/ /g, '\\s+')}($|[^a-z0-9])`);
  return re.test(text);
}

/** The feats (from a feat-picker answer) whose printed prerequisite names the choice, by name, without repeats. */
export function featsNamingChoice(choiceName: string, feats: readonly FeatPrereqSource[]): FeatPrereqRow[] {
  const seen = new Set<string>();
  const rows: FeatPrereqRow[] = [];
  for (const f of feats) {
    if (!f?.id || seen.has(f.id) || !prereqNamesChoice(f.printPrereqs, choiceName)) continue;
    seen.add(f.id);
    rows.push({ id: f.id, name: f.name, tier: f.tier ?? null, prereqs: String(f.printPrereqs) });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}
