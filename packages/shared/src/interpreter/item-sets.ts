/**
 * Item Sets — compute active sets and evaluate their benefits.
 *
 * D&D 4e item sets (from Adventurer's Vault 2 and later) grant
 * bonuses when multiple pieces of the set are worn together. Each set
 * has one or more "Item Set Benefit" entries that require a minimum
 * piece count (2, 3, 4, 5, 6) to activate. The benefit entries carry
 * standard RuleNode rules (statadd, etc.) that the existing interpreter
 * already knows how to evaluate.
 *
 * Data shape (from the server's /api/interpreter/item-sets endpoint):
 * - membership: which equipped item → which set
 * - sets: the set's benefits, each with a pieceCount threshold and
 *   its own RuleNode rules
 *
 * Scaling: some benefits reference "ID_FMP_ITEM_SET_X Set Count" as a
 * variable in their rule values (e.g., Shadowdancer's Garb +N to skills).
 * We inject that stat into ctx.stats BEFORE evaluating the benefit entries
 * so the existing value-parser picks it up through the standard
 * `+StatName` variable reference path.
 */

import type { CharacterEvalContext, EntryWithRules } from './types.js';
import { evaluateEntry } from './evaluator.js';

/** A benefit entry as returned by the server — adds pieceCount to EntryWithRules. */
export interface ItemSetBenefit extends EntryWithRules {
  pieceCount: number;
}

/** A set and its benefit entries, as returned by the server. */
export interface ItemSetBundle {
  setInternalId: string;
  setName: string;
  setTier: string | null;
  benefits: ItemSetBenefit[];
}

/** Full server response shape. */
export interface ItemSetsData {
  /** Map of item internalId → set internalId. */
  membership: Record<string, string>;
  sets: ItemSetBundle[];
}

/** An active set the character is wearing at least 2 pieces of. */
export interface ActiveItemSet {
  setInternalId: string;
  setName: string;
  setTier: string | null;
  /** How many pieces the character has equipped. */
  pieces: number;
  /** Internal IDs of the equipped items belonging to this set. */
  equippedItemIds: string[];
  /** Benefits whose piece-count threshold is met. */
  activeBenefits: ItemSetBenefit[];
  /** Benefits NOT yet active (shown dimmed in the UI so players can plan). */
  inactiveBenefits: ItemSetBenefit[];
}

/**
 * Compute which sets are active given equipped item internal IDs.
 *
 * Returns one ActiveItemSet per set that has ≥1 equipped piece. The UI
 * can decide whether to hide 1-piece entries — the default is to hide
 * them since they have no activated benefits.
 */
export function computeActiveItemSets(
  equippedInternalIds: string[],
  data: ItemSetsData,
): ActiveItemSet[] {
  if (!data || !data.sets || data.sets.length === 0) return [];

  // Count pieces per set from the membership map.
  const pieceCountBySet = new Map<string, string[]>();
  for (const itemId of equippedInternalIds) {
    const setId = data.membership[itemId];
    if (!setId) continue;
    const existing = pieceCountBySet.get(setId);
    if (existing) existing.push(itemId);
    else pieceCountBySet.set(setId, [itemId]);
  }

  const active: ActiveItemSet[] = [];
  for (const set of data.sets) {
    const items = pieceCountBySet.get(set.setInternalId);
    if (!items || items.length === 0) continue;

    const pieces = items.length;
    const activeBenefits: ItemSetBenefit[] = [];
    const inactiveBenefits: ItemSetBenefit[] = [];
    for (const benefit of set.benefits) {
      if (pieces >= benefit.pieceCount) activeBenefits.push(benefit);
      else inactiveBenefits.push(benefit);
    }

    active.push({
      setInternalId: set.setInternalId,
      setName: set.setName,
      setTier: set.setTier,
      pieces,
      equippedItemIds: items,
      activeBenefits,
      inactiveBenefits,
    });
  }

  // Sort: most pieces first, then alphabetical.
  active.sort((a, b) => b.pieces - a.pieces || a.setName.localeCompare(b.setName));
  return active;
}

/**
 * Apply all active item set benefits to the eval context.
 *
 * For each active set:
 * 1. Inject the "Set Count" stat for that set (e.g., "ID_FMP_ITEM_SET_10 Set Count")
 *    so dynamic benefits like Shadowdancer's Garb can scale with pieces worn.
 * 2. Evaluate each activated benefit entry through the standard evaluator —
 *    it produces statadd / grant / etc. effects into the same context.
 *
 * Call this AFTER buildEquipmentState + applyEquipmentBonuses so that
 * equipment-dependent wearing checks on the benefits resolve correctly.
 */
export function applyActiveItemSets(
  ctx: CharacterEvalContext,
  activeSets: ActiveItemSet[],
): void {
  for (const set of activeSets) {
    // Inject the Set Count stat — dynamic benefits reference it as
    // "+ID_FMP_ITEM_SET_X Set Count" in their rule values.
    ctx.stats.set(`${set.setInternalId} Set Count`, set.pieces);

    for (const benefit of set.activeBenefits) {
      evaluateEntry(benefit, ctx);
    }
  }
}
