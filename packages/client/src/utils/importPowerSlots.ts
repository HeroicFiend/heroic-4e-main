/**
 * Pure helpers for mapping imported .dnd4e powers onto builder power slots.
 * Kept free of browser/env globals so the node test runner can exercise them
 * directly (tests/unit/import-dnd4e.test.ts).
 */

export interface ResolvedImportPower {
  id: string;
  internalId: string;
  name: string;
  level: number | null;
  usage: string;
}

/** The character's grant sources, lower-cased: race and theme names; paragon path and epic destiny names. */
export interface GrantSources {
  raceTheme: ReadonlySet<string>;
  pathDestiny: ReadonlySet<string>;
  /** 0.8.285: internal ids of the powers the class entry grants through its own feature tree (the
   *  interpreter's entry bundle for the class — Warden's Fury and Warden's Grasp for a Warden). Optional:
   *  an import that could not fetch the bundle falls back to the rules above. */
  classGranted?: ReadonlySet<string>;
}

/**
 * 0.8.285 (Discord): a power GRANTED BY ANOTHER POWER — Form of the Relentless Panther (a Warden
 * daily) grants "Form of the Relentless Panther Attack", an Encounter attack with no class and no level. The
 * Character Builder tallies the sub-power as its own Power row, so the importer slotted it as the level-1
 * encounter PICK (unleveled rows sort first) and the real level-1 encounter fell into a slot the build has not
 * earned. Every real pick carries a class and a level; a row with neither is the parent power's card, drawn
 * from the parent (power-details' companion ids).
 */
export function isSubPower(entry: { className?: string | null; level?: number | null }): boolean {
  return !(entry.className ?? '').trim() && entry.level == null;
}

/**
 * A tallied Power the character HAS but never PICKED — the builder's replay of the race, theme, paragon
 * path or epic destiny grants it again, so slotting it draws the card twice and shifts every real pick one
 * slot down (tracker B4rmS8ppOOlYPmbL0QlL: eleven cards twice across two files; a user's Nature's
 * Mask before that). Read off the compendium row:
 *  - class name = the paragon path or epic destiny: every path/destiny power is granted (11/12/20, 26/30).
 *  - class name = the character's OWN race or theme ("Revenant", "Drow Racial" for a drow): granted when the
 *    row has no level, or is the theme's level-1 attack (Running Slash). A racial or theme UTILITY at level 2+
 *    replaces a class utility and IS a pick (Levitation [Drow]) — the earlier race/theme skip dropped those.
 *  Another race's power (a Revenant's Drow past life: Cloud of Darkness, Darkfire) stays a pick — whether the
 *  builder grants it depends on the feat that brought it, and a pick the replay ALSO grants draws one card
 *  through the sheet's dedupe (sheetPowerDedupe.ts), while a dropped pick nobody grants is simply lost.
 *  Class-feature powers (Power Type "Feature": Assassin's Shroud, Aegis of Shielding) stay picks for the same
 *  reason: 0.8.278 skipped them and lost Shade Form on the reporter's own Assassin, whose class entry does
 *  not grant that feature yet (verified on the live site). The sheet's dedupe draws the one card.
 */
export function isGrantedPower(
  entry: { internalId?: string | null; className?: string | null; powerType?: string | null; level?: number | null },
  sources: GrantSources,
): boolean {
  const lc = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
  // 0.8.285 (a user's Warden): a class-feature power the CLASS ITSELF grants (Warden's Fury, Warden's
  // Grasp — unleveled at-will features) is the replay's to draw; slotting it as a pick spent the two at-will
  // slots on features and left no room for the real at-wills. A feature power the class does NOT grant
  // (Shade Form, 0.8.279) is still kept as a pick — the bundle, not the Power Type, decides.
  if (entry.internalId && sources.classGranted?.has(entry.internalId) && entry.level == null) return true;
  const cn = lc(entry.className);
  if (!cn) return false;
  if (sources.pathDestiny.has(cn)) return true;
  const raceOrTheme = sources.raceTheme.has(cn) || sources.raceTheme.has(cn.replace(/\sracial$/, ''));
  if (!raceOrTheme) return false;
  return entry.level == null || entry.level <= 1;
}

/**
 * 0.8.332 (DZbvEU9eyNlES8zhtsmD — a sorcerer's two at-will slots held Prestidigitation and "Familiar:
 * Dragonling"): a card a FEAT puts on the sheet is never a numbered pick. The Character Builder tallies a familiar
 * (Arcane Familiar) and a cantrip taken through Fey Cantrip as Power rows, and the slotter spent the real at-will slots
 * on them. Two shapes are read off the row alone:
 *  - a familiar's card (its id is the familiar family's, or its name begins "Familiar:");
 *  - an unleveled "Feature" power of a class the character does NOT have (a wizard's cantrip on a sorcerer) — the
 *    class's own feature cards (Shade Form on an assassin) stay picks exactly as before, since 0.8.279.
 */
export function isFeatGrantedCard(
  entry: { internalId?: string | null; name?: string | null; className?: string | null; powerType?: string | null; level?: number | null },
  classNames: ReadonlySet<string>,
): boolean {
  const id = (entry.internalId ?? '').trim();
  if (id.startsWith('ID_TIV_FAMILIAR') || /^familiar:/i.test((entry.name ?? '').trim())) return true;
  if ((entry.powerType ?? '').trim().toLowerCase() !== 'feature' || entry.level != null) return false;
  const cn = (entry.className ?? '').trim().toLowerCase();
  if (!cn) return false;
  return !classNames.has(cn);
}

/**
 * Slot group for an imported power. Utility powers must be grouped by POWER
 * TYPE, not usage — class utilities and skill powers carry ordinary usages
 * ("Encounter", "At-Will"), so grouping by usage scattered them into attack
 * slots past the real slot count, where the builder never shows them
 * (a user's "didn't get any of the utility powers" imports).
 */
export function classifyPowerUsage(
  powerType: string | null | undefined,
  powerUsage: string | null | undefined,
): string {
  if ((powerType ?? '').trim().toLowerCase() === 'utility') return 'Utility';
  const u = (powerUsage ?? '').toLowerCase();
  if (u.startsWith('at-will')) return 'At-Will';
  if (u.startsWith('encounter')) return 'Encounter';
  if (u.startsWith('daily')) return 'Daily';
  return 'Utility';
}

/**
 * Assign resolved powers to "usage:index" slot keys. Slots are granted in
 * level order (utility 2/6/10/16/22, encounter 1/3/7/…), so within each
 * usage the lowest-level power fills slot 0. Sorting also makes the mapping
 * deterministic — previously it depended on fetch completion order.
 */
export function assignPowerSlots(
  powers: ResolvedImportPower[],
): Record<string, { id: string; internalId: string; name: string }> {
  const byUsage = new Map<string, ResolvedImportPower[]>();
  for (const p of powers) {
    const list = byUsage.get(p.usage);
    if (list) list.push(p);
    else byUsage.set(p.usage, [p]);
  }
  const out: Record<string, { id: string; internalId: string; name: string }> = {};
  for (const [usage, list] of byUsage) {
    list.sort((a, b) => (a.level ?? 0) - (b.level ?? 0));
    list.forEach((p, i) => {
      out[`${usage}:${i}`] = { id: p.id, internalId: p.internalId, name: p.name };
    });
  }
  return out;
}
