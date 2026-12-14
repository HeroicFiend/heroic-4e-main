/**
 * Feat selects with a category and no default — extra feats of a restricted kind (0.8.362; OK0qE0hH —
 * "Traveler's Harlequin doesn't grant a feat").
 *
 * The Character Builder writes three (combined.dnd40.xml, prod's entry bundles 2026-11-29):
 *   Master of Many Paths (Traveler's Harlequin 11)  select Feat number=1 Category="Class-Specific Multiclass"
 *                                                   — "You gain one additional feat, which must be a class-specific
 *                                                   multiclass feat."
 *   Multiclass Mastery (feat)                       select Feat number=2 Category="ID_INTERNAL_CATEGORY_MULTICLASS"
 *   Channel Divinity - Radiant Fist (monk)          select Feat number=1 Category="Divinity"
 * A categorized select WITH a default (Ritual Casting's Ritual Caster, Martial Training's Martial Artistry) fills itself
 * in the evaluator and never reaches the pending list. These three did reach it, and the feat-slot readers skip every
 * categorized select as "feature-bound" — so the feat they grant was never offered anywhere. Each is a feat slot here,
 * labelled with what it must hold. Since 0.8.362 the Feats step also narrows to that kind once only such slots are left
 * open, and refuses a feat outside it (utils/restrictedFeatFit.ts).
 */

export interface FeatSelectLike {
  selectionType: string;
  category?: string | null;
  count: number;
  sourceEntryId: string;
  sourceEntryName: string;
  defaultChoice?: string | null;
}

export interface RestrictedFeatSlot {
  slotLevel: number;
  sourceEntryId: string;
  sourceEntryName: string;
  /** What the feat must be, in words ("class-specific multiclass feat"). */
  restriction: string;
  /** The category as a feat's category_refs spell it ("ID_INTERNAL_CATEGORY_CLASS-SPECIFIC_MULTICLASS"). */
  categoryRef: string;
}

/** "Class-Specific Multiclass" → "ID_INTERNAL_CATEGORY_CLASS-SPECIFIC_MULTICLASS"; "Divinity" →
 *  "ID_INTERNAL_CATEGORY_DIVINITY"; an id stays as written (upper-cased). */
export function featCategoryRef(category: string): string {
  const c = String(category ?? '').trim();
  if (/^ID_/i.test(c)) return c.toUpperCase();
  return `ID_INTERNAL_CATEGORY_${c.toUpperCase().replace(/\s+/g, '_')}`;
}

/** "Class-Specific Multiclass" → "class-specific multiclass feat"; "ID_INTERNAL_CATEGORY_MULTICLASS" → "multiclass feat". */
export function restrictionLabel(category: string): string {
  const word = category.replace(/^ID_INTERNAL_CATEGORY_/i, '').replace(/_/g, ' ').trim().toLowerCase();
  return /\bfeat$/.test(word) ? word : `${word} feat`;
}

export function restrictedFeatSlots(selects: readonly FeatSelectLike[], characterLevel: number): RestrictedFeatSlot[] {
  const out: RestrictedFeatSlot[] = [];
  for (const s of selects) {
    if (s.selectionType !== 'Feat' || !s.category || s.defaultChoice) continue;
    for (let i = 0; i < Math.max(1, s.count || 1); i++) {
      out.push({ slotLevel: characterLevel, sourceEntryId: s.sourceEntryId, sourceEntryName: s.sourceEntryName, restriction: restrictionLabel(s.category), categoryRef: featCategoryRef(s.category) });
    }
  }
  return out;
}
