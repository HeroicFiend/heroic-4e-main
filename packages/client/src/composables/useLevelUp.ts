/**
 * useLevelUp — a guided lens over the builder's existing per-level state.
 *
 * The V3 builder is free-edit; this adds a "what did this level give me"
 * summary WITHOUT owning any state. Delta logic is the pure summarizeLevelUp
 * (levelUpSummary.ts); this wrapper just feeds it the store's derived arrays.
 * The wizard resolves choices through the store's normal mutations, so it can
 * never desync.
 */

import { computed } from 'vue';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { summarizeLevelUp, type LevelUpSummary, type PendingLike } from './levelUpSummary.js';

export type { LevelUpSummary, LevelInlineChoice, LevelRichSlot } from './levelUpSummary.js';

export function useLevelUp() {
  const store = useBuilderV3Store();

  const summary = computed<LevelUpSummary>(() => {
    const filledFeatCount = store.selectedFeatList.length;

    // Power slots are keyed `${usage}:${index}` in selectedPowerMap, indexed
    // within each usage group (PowersStep.slotKey). Map filled slots back to
    // their slot level to count how many at each level are taken. (Filled
    // slots stay in pendingSelections — selectedPowerMap never flows into the
    // interpreter context — so unfilled = total − filled.)
    const filledPowerCountByLevel: Record<number, number> = {};
    const byUsage: Record<string, Array<{ slotLevel: number }>> = {};
    for (const slot of store.powerSlots) (byUsage[slot.usage] ??= []).push(slot);
    for (const [usage, slots] of Object.entries(byUsage)) {
      slots.forEach((slot, i) => {
        if (store.selectedPowerMap[`${usage}:${i}`]) {
          filledPowerCountByLevel[slot.slotLevel] = (filledPowerCountByLevel[slot.slotLevel] ?? 0) + 1;
        }
      });
    }

    // Replacement-schedule swaps ("$$CLASS,encounter,13") — same parse as
    // PowersStep's replacements computed. The third part is both the swap's
    // max power level and the level that granted it.
    const powerSwaps = store.powerReplacements.map(r => {
      const parts = r.powerswap.split(',');
      return {
        usage: (parts[1] ?? '').trim(),
        maxLevel: parts[2] ? parseInt(parts[2], 10) || 0 : 0,
      };
    }).filter(s => s.usage && s.maxLevel > 0);

    return summarizeLevelUp(
      store.level,
      store.pendingSelections as PendingLike[],
      store.resolvedChoices,
      store.featSlots.length,
      filledFeatCount,
      filledPowerCountByLevel,
      {
        hasParagonPath: !!store.paragonPathInternalId,
        hasEpicDestiny: !!store.epicDestinyInternalId,
      },
      powerSwaps,
    );
  });

  return { summary };
}
