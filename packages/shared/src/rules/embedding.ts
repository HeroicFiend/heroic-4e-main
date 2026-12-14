/**
 * Embedded weapon components (Eberron Player's Guide, p.—"Warforged
 * Components"): a living construct can store weapons INSIDE its forearms.
 *
 * The rules, verbatim from the book:
 *  - Two-handed weapons cannot be attached or embedded.
 *  - A one-handed weapon with the off-hand or light thrown property can be
 *    embedded. Embedded weapons are retractable, stored in the forearm, and
 *    do not occupy a hand while stored. Draw/retract is a minor action.
 *  - One embedded weapon per arm — EXCEPT shurikens: up to five in one arm.
 *
 * This module is the single legality authority, shared by the builder UI,
 * importers, and any future VTT draw/retract action. The slot COUNT is
 * data-driven: the engine stat 'Embedded Weapon Slots' (granted by the
 * Warforged racial trait in migration 044) — homebrew races, items, or
 * feats can grant the same stat through the rule editor and get working
 * slots with no code changes.
 */

/** The engine stat that grants embedded slots (value = number of arms). */
export const EMBEDDED_SLOTS_STAT = 'Embedded Weapon Slots';

/** CB's own component-user flag — the Living Construct racial trait grants
 *  this in the base data, so official Warforged need no data changes. */
export const CAN_USE_COMPONENTS_GRANT = 'ID_INTERNAL_INTERNAL_CAN_USE_COMPONENTS';

/** How many embedded-weapon slots does this character have?
 *  Priority: an explicit 'Embedded Weapon Slots' stat (homebrew hook —
 *  any race/feat/item can grant it via the rule editor); otherwise the
 *  component-user grant gives the book's two arms. */
export function embeddedSlotCount(
  stats: { get(name: string): number | undefined },
  grantedIds: { has(id: string): boolean },
): number {
  const explicit = Math.floor(stats.get(EMBEDDED_SLOTS_STAT) ?? 0);
  if (explicit > 0) return explicit;
  return grantedIds.has(CAN_USE_COMPONENTS_GRANT) ? 2 : 0;
}

/** Store-slot ids are 'embedded1'..'embeddedN'. */
export const EMBEDDED_SLOT_PREFIX = 'embedded';

/** Shurikens stack — up to five in one arm. */
export const SHURIKEN_MAX_PER_SLOT = 5;

export function isEmbeddedSlot(slot: string | undefined | null): boolean {
  return !!slot && slot.startsWith(EMBEDDED_SLOT_PREFIX);
}

export function embeddedSlotIds(count: number): string[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => `${EMBEDDED_SLOT_PREFIX}${i + 1}`);
}

export function isShuriken(name: string | undefined | null): boolean {
  return /shuriken/i.test(name ?? '');
}

export interface EmbedCandidate {
  name?: string | null;
  /** "One-handed" / "Two-handed" / "One-Handed" — from the entry's
   *  Hands Required field or the stored item. */
  handsRequired?: string | null;
  /** Comma-separated or pre-split weapon properties ("Off-Hand, Light Thrown"). */
  weaponProperties?: string | string[] | null;
  /** Weapon group — presence marks the item as a weapon at all. */
  weaponGroup?: string | null;
}

/** Can this weapon be EMBEDDED in an arm? Returns a human-readable reason
 *  when it can't — the builder shows it verbatim. */
export function canEmbedWeapon(item: EmbedCandidate): { ok: boolean; reason?: string } {
  if (!item.weaponGroup) {
    return { ok: false, reason: 'Only weapons can be embedded.' };
  }
  if (/two/i.test(item.handsRequired ?? '')) {
    return { ok: false, reason: 'Two-handed weapons cannot be embedded (Eberron Player’s Guide).' };
  }
  const props = (Array.isArray(item.weaponProperties)
    ? item.weaponProperties
    : String(item.weaponProperties ?? '').split(','))
    .map(p => p.trim().toLowerCase()).filter(Boolean);
  const qualifies = props.some(p => p === 'off-hand' || p === 'off hand' || p === 'light thrown');
  if (!qualifies) {
    return {
      ok: false,
      reason: 'Only one-handed weapons with the Off-Hand or Light Thrown property can be embedded (Eberron Player’s Guide).',
    };
  }
  return { ok: true };
}
