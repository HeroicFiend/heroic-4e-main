/**
 * Which of a feat's printed "Associated Powers" the character already has (QmCJr3ng: "it's hard to tell if
 * a feat that has 'associated powers' will actually benefit you … highlight any associated powers that you already
 * know"). 151 feats print the field (the Dark Sun "style" feats, Power of Poison, Greater Style feats …) as a comma
 * list of power names, some lower-cased ("Otherwind stride"); the match is by name, ignoring case, spacing and the
 * apostrophe's shape.
 */

export function normPowerName(name: string): string {
  return String(name ?? '').toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();
}

/** The field's names, in printed order ("A, B, C"). */
export function parseAssociatedPowers(raw: string | readonly string[] | null | undefined): string[] {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
  return (list as string[]).map(s => String(s).trim()).filter(Boolean);
}

export interface AssociatedPowerVerdict {
  /** Every associated power, printed order, each marked. */
  powers: Array<{ name: string; known: boolean }>;
  knownCount: number;
  /** One line for the feat's row: "You know 2 of 6: Eldritch Rain, Mire the Mind" / "You know none of its 6". */
  summary: string;
}

/** The powers the character has: the ones picked into slots plus every granted name (class, race, path and feat
 *  powers arrive as granted names — the feat list's eligibility check reads the same superset). */
export function characterPowerNames(store: {
  selectedPowerMap?: Record<string, { name?: string | null } | null | undefined> | null;
  grantedNames?: Iterable<string> | null;
}): string[] {
  const out: string[] = [];
  for (const p of Object.values(store.selectedPowerMap ?? {})) if (p?.name) out.push(p.name);
  for (const n of store.grantedNames ?? []) if (n) out.push(n);
  return out;
}

/** null when the feat prints no associated powers. */
export function associatedPowerVerdict(
  raw: string | readonly string[] | null | undefined,
  knownNames: Iterable<string>,
): AssociatedPowerVerdict | null {
  const names = parseAssociatedPowers(raw);
  if (!names.length) return null;
  const known = new Set<string>();
  for (const n of knownNames) if (n) known.add(normPowerName(n));
  const powers = names.map(name => ({ name, known: known.has(normPowerName(name)) }));
  const have = powers.filter(p => p.known);
  const summary = have.length
    ? `You know ${have.length} of its ${names.length} associated power${names.length === 1 ? '' : 's'}: ${have.map(p => p.name).join(', ')}`
    : `You know none of its ${names.length} associated power${names.length === 1 ? '' : 's'}`;
  return { powers, knownCount: have.length, summary };
}
