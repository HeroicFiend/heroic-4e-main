/**
 * Pure per-level delta enumeration for the guided level-up wizard.
 *
 * No Vue, no store, no I/O — so it's unit-testable directly. The wizard is a
 * lens over the builder's existing state: everything here derives from the
 * same pendingSelections / featSlots / powerSlots the steps render, filtered
 * to one level via `grantedAtLevel` (stamped by the interpreter on every
 * select that lives on a Level entry — evaluator.ts).
 *
 * Caveat honored here: paragon path (L11) and epic destiny (L21) are NOT
 * Level-entry selects, so they carry no grantedAtLevel — they're surfaced by
 * level threshold instead.
 */

/** A choice this level introduced that resolves inline (ability boost,
 *  class-feature pick, language) — rendered via InlineChoices. */
export interface LevelInlineChoice {
  key: string;            // `${selectionType}:${sourceEntryId}`
  selectionType: string;
  label: string;
  optional: boolean;
  resolved: boolean;
}

/** A choice this level introduced that needs a rich picker — routed to its
 *  builder step rather than resolved in the modal. */
export interface LevelRichSlot {
  kind: 'feat' | 'power' | 'power-swap' | 'ability' | 'paragon-path' | 'epic-destiny' | 'other';
  label: string;
  slotLevel: number;
  step: 'feats' | 'powers' | 'abilities' | 'paragon' | 'epic' | 'details' | 'skills';
  count: number;
  /** Purely elective (power swaps): surfaced so the level isn't silently
   *  "all set", but never blocks allResolved. */
  optional?: boolean;
}

export interface LevelUpSummary {
  level: number;
  inlineChoices: LevelInlineChoice[];
  richSlots: LevelRichSlot[];
  /** True when nothing this level introduced is still outstanding. */
  allResolved: boolean;
}

const RICH_FEAT_TYPES = new Set(['Feat']);
const RICH_POWER_TYPES = new Set(['Power']);
// Types InlineChoices renders inline with its DEFAULT selectionTypes — the
// modal embeds InlineChoices scoped to exactly these, so classification and
// rendering agree. Other choice types have bespoke step UIs and are routed.
const INLINE_TYPES = new Set(['Class Feature', 'Trait Package', 'Build']);
// Handled by dedicated steps' own grids, not surfaced by the wizard.
const SKIP_TYPES = new Set(['Skill Training']);
// Choice types with their own step UI → route there. Ability increases have a
// bespoke booster in AbilitiesStep; the rest fall through to Details.
function stepForOtherType(selectionType: string): LevelRichSlot['step'] {
  if (selectionType.startsWith('Ability Increase')) return 'abilities';
  if (selectionType === 'Language') return 'skills';
  return 'details';
}

export interface PendingLike {
  selectionType: string;
  name?: string;
  category?: string;
  optional: boolean;
  sourceEntryId: string;
  sourceEntryName: string;
  count: number;
  grantedAtLevel?: number;
}

export interface MilestoneState {
  hasParagonPath: boolean;
  hasEpicDestiny: boolean;
}

/** A power-swap the replacement schedule grants (Level entry replace node,
 *  parsed from powerswap "$$CLASS,encounter,13"). maxLevel doubles as the
 *  level that granted the swap — the PHB schedule offers each swap at the
 *  level whose powers it unlocks (13/17/23/27 encounter, 15/19/25/29 daily
 *  in the PHB core schedule; the data decides, not this list). */
export interface PowerSwapLike {
  usage: string;
  maxLevel: number;
}

export function summarizeLevelUp(
  level: number,
  pendingSelections: PendingLike[],
  resolvedChoices: Record<string, string>,
  totalFeatSlots: number,
  filledFeatCount: number,
  filledPowerCountByLevel: Record<number, number>,
  milestones: MilestoneState = { hasParagonPath: false, hasEpicDestiny: false },
  powerSwaps: PowerSwapLike[] = [],
): LevelUpSummary {
  const inlineChoices: LevelInlineChoice[] = [];
  const richSlots: LevelRichSlot[] = [];
  let featSlotsThisLevel = 0;
  const powerSlotsThisLevel: Record<number, number> = {};

  for (const sel of pendingSelections) {
    if ((sel.grantedAtLevel ?? 1) !== level) continue;
    if (SKIP_TYPES.has(sel.selectionType)) continue;

    if (RICH_FEAT_TYPES.has(sel.selectionType)) {
      featSlotsThisLevel += sel.count;
      continue;
    }
    if (RICH_POWER_TYPES.has(sel.selectionType)) {
      // Slot level comes from the category's 3rd part ($$CLASS,usage,N);
      // fall back to the character level when it isn't a leveled slot.
      const parts = (sel.category ?? '').split(',').map(s => s.trim());
      const slotLvl = parts.length >= 3 ? (parseInt(parts[2], 10) || level) : level;
      powerSlotsThisLevel[slotLvl] = (powerSlotsThisLevel[slotLvl] ?? 0) + sel.count;
      continue;
    }

    if (INLINE_TYPES.has(sel.selectionType)) {
      const key = `${sel.selectionType}:${sel.sourceEntryId}`;
      inlineChoices.push({
        key,
        selectionType: sel.selectionType,
        label: sel.name || sel.selectionType,
        optional: sel.optional,
        resolved: !!resolvedChoices[key],
      });
      continue;
    }

    // Bespoke-UI choice (ability increase, language, etc.) → route to its step,
    // but only if still unresolved. Multi-slot picks (ability boost: pick 2)
    // key per slot as `${type}:${source}:${i}`.
    let unresolved: number;
    if (sel.count > 1) {
      let filled = 0;
      for (let i = 0; i < sel.count; i++) {
        if (resolvedChoices[`${sel.selectionType}:${sel.sourceEntryId}:${i}`]) filled++;
      }
      unresolved = sel.count - filled;
    } else {
      unresolved = resolvedChoices[`${sel.selectionType}:${sel.sourceEntryId}`] ? 0 : 1;
    }
    if (unresolved > 0 && !sel.optional) {
      richSlots.push({
        kind: sel.selectionType.startsWith('Ability Increase') ? 'ability' : 'other',
        label: sel.name || sel.selectionType,
        slotLevel: level,
        step: stepForOtherType(sel.selectionType),
        count: unresolved,
      });
    }
  }

  // Paragon path @11 / epic destiny @21 — level-threshold milestones without
  // grantedAtLevel. Surface the pick if the milestone level is reached and the
  // choice hasn't been made.
  if (level >= 11 && !milestones.hasParagonPath) {
    richSlots.push({ kind: 'paragon-path', label: 'Choose your Paragon Path', slotLevel: 11, step: 'paragon', count: 1 });
  }
  if (level >= 21 && !milestones.hasEpicDestiny) {
    richSlots.push({ kind: 'epic-destiny', label: 'Choose your Epic Destiny', slotLevel: 21, step: 'epic', count: 1 });
  }

  // Feats are a flat pool (any feat fills any slot) — new slots this level are
  // capped by how many remain open globally.
  const globalUnfilledFeats = Math.max(0, totalFeatSlots - filledFeatCount);
  const unfilledFeats = Math.min(featSlotsThisLevel, globalUnfilledFeats);
  if (unfilledFeats > 0) {
    richSlots.push({
      kind: 'feat', label: unfilledFeats === 1 ? 'New feat' : `${unfilledFeats} new feats`,
      slotLevel: level, step: 'feats', count: unfilledFeats,
    });
  }

  // Optional power swaps this level granted (a user's paragon report:
  // L13 said "all set" while the PHB offers an encounter-power swap there).
  // Elective by rule, so they never block allResolved — they just make the
  // modal say the swap exists and route to Powers, where the schedule already
  // opens filled slots up to the swap level.
  for (const swap of powerSwaps) {
    if (swap.maxLevel !== level) continue;
    const usageLower = swap.usage.toLowerCase();
    const article = /^[aeiou]/.test(usageLower) ? 'an' : 'a';
    richSlots.push({
      kind: 'power-swap',
      label: `You may swap ${article} ${usageLower} power for one up to level ${level}`,
      slotLevel: level, step: 'powers', count: 1, optional: true,
    });
  }

  for (const [lvlStr, total] of Object.entries(powerSlotsThisLevel)) {
    const slotLevel = Number(lvlStr);
    const unfilled = Math.max(0, total - (filledPowerCountByLevel[slotLevel] ?? 0));
    if (unfilled > 0) {
      richSlots.push({
        kind: 'power',
        label: unfilled === 1 ? `New power (level ${slotLevel})` : `${unfilled} new powers (level ${slotLevel})`,
        slotLevel, step: 'powers', count: unfilled,
      });
    }
  }

  const requiredInlineUnresolved = inlineChoices.some(c => !c.optional && !c.resolved);
  const allResolved = !requiredInlineUnresolved && richSlots.every(s => s.optional);

  return { level, inlineChoices, richSlots, allResolved };
}
