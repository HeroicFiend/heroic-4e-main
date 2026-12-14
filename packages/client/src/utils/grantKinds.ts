/**
 * What a granted id IS, for the sheet's "granted feats" list.
 *
 * 0.8.317 (bT8RJh1XBBVZHnZ1gs15, Grunk the Wilden Skald with Fey Beast Tamer): the sheet told a granted
 * feat by a substring of its INTERNAL ID (`_FEAT_`). The Fey Beast Tamer's chosen creature grants one level marker
 * per level —
 *
 *   Grant: ID_TIV_FEAT_FEY_BEAST_COMPANION-2 (Companion) → "Fey Beast Companion: Displacer Beast 2"
 *
 * — whose ids have `_FEAT_` in them, so the sheet listed them as granted feats (the reporter's two gold cards). The grant node
 * says what it grants, and the interpreter keeps that on each applied entry's effects. In the compendium XML every
 * `_FEAT_` grant is typed either `(Feat)` (48) or `(Companion)` (1808, all level markers). The id test stays as the
 * fallback for an id no grant node typed (a selection, an equipment marker).
 */

interface AppliedLike {
  effects: ReadonlyArray<{ type: string; targetId?: string; targetType?: string }>;
}

/** Every type the build's own grant nodes gave each granted id, lowercased ("power", "companion", "feat"). */
export function grantTypesById(applied: ReadonlyArray<AppliedLike> | undefined): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const entry of applied ?? []) {
    for (const e of entry.effects ?? []) {
      if (e.type !== 'grant' || !e.targetId || !e.targetType) continue;
      const t = e.targetType.trim().toLowerCase();
      if (!t) continue;
      const set = out.get(e.targetId) ?? new Set<string>();
      set.add(t);
      out.set(e.targetId, set);
    }
  }
  return out;
}

/** A granted id that is a feat: the id says so AND no grant node typed it as something else only. */
export function isGrantedFeatId(id: string, types: ReadonlyMap<string, ReadonlySet<string>>): boolean {
  if (typeof id !== 'string' || !id.includes('_FEAT_') || id.startsWith('ID_INTERNAL_FEAT_')) return false;
  const t = types.get(id);
  return !t || t.has('feat');
}

/**
 * A granted id that is a power card. The build's own grant node says so — the Fey Beast Tamer's chosen creature is
 * `Grant: ID_TIV_FEY_BEAST_COMPANION-1 (Power)`, "Trained Displacer Beast", whose id has no `POWER_` in it, so the
 * sheet and the Discord statblock never listed it (round 2 of 0.8.317). The id test stays for an id no grant node
 * typed, so nothing that showed before drops out. Power-source scaffolding (ID_…_POWER_SOURCE_…) is never a power.
 */
export function isGrantedPowerId(id: string, types: ReadonlyMap<string, ReadonlySet<string>>): boolean {
  if (typeof id !== 'string' || id.includes('POWER_SOURCE')) return false;
  if (types.get(id)?.has('power')) return true;
  return id.includes('_POWER_') || id.includes('POWER_');
}
