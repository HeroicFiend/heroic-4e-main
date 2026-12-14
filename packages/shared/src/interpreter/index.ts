/**
 * RuleNode Interpreter — data-driven D&D 4e rules engine.
 *
 * Replaces all hard-coded class sets, regex text parsing, and lookup
 * tables with a single data-driven pipeline. Official content and
 * homebrew use the same execution path.
 *
 * Usage:
 *   const ctx = createContext(level, abilities);
 *   evaluateEntry(raceEntry, ctx);       // Apply race rules
 *   evaluateEntry(raceGrantsBundle, ctx); // Apply grants chain
 *   evaluateEntry(classEntry, ctx);      // Apply class rules
 *   // ... evaluate level entries, features, etc.
 *   const stats = getStat(ctx, '_LEVEL-ONE-HPS'); // Read accumulated values
 */

export { createContext, getStat, getStackedStat, getStackedStatBreakdown, computeDefenses, hasGrant, isDropped, getSelections, getGrantsByType, getPowerSelectionsFromContext, getFeatSlotCountFromContext, getFeatSlotsFromContext, getPowerReplacementsFromContext, applyAbilityBonuses, applyEquipmentBonuses, resolveWeapliments, revalidateWearingConditions, resolveDeferredStatRefs, restackSkillMisc, refreshAbilityModBonuses, pushTypedStatBonus, syncAbilityModifierStats, getSkillAbilityMod, isNarrativeConditional } from './context.js';
export type { PowerSlotKeywordFilter } from './context.js';
export type { ComputedDefenses } from './context.js';
export { evaluateRuleNodes, evaluateEntry } from './evaluator.js';
export { restackResistances, resistanceBreakdown } from './resistStacking.js';
export type { ResistanceLine } from './resistStacking.js';
export { parseValueExpression, resolveValue } from './value-parser.js';
export { checkRequires, checkRequiresWith, checkWearing, checkNotWearing } from './requires-checker.js';
export { evaluatePrereqs } from './prereqs.js';
export type { PrereqResult, PrereqClause } from './prereqs.js';
export { computeActiveItemSets, applyActiveItemSets } from './item-sets.js';
export type { ItemSetsData, ItemSetBundle, ItemSetBenefit, ActiveItemSet } from './item-sets.js';
export { evaluateEquippedItemRules, evaluateAllEquippedItems, synthesizeDoubleWeaponGrants, seedEquipmentCategoryGrants, evaluateAugmentRules, normalizeAugmentStatName } from './equipment-rules.js';
export { gateItemRulesByProperty, itemRuleStampedDefense } from './equipment-rules.js';
export type { PropertyEquipCondition } from './equipment-rules.js';
export { backgroundBenefitRules, ownBenefitOption, readBenefitOption, BACKGROUND_BENEFIT_KEY, BACKGROUND_BENEFIT_CATEGORY, type BenefitOption } from './background-benefit.js';

export type {
  CharacterEvalContext,
  EvaluatedEffect,
  StatBonusEffect,
  GrantEffect,
  SelectionEffect,
  ModifyEffect,
  ReplaceEffect,
  DropEffect,
  TextEffect,
  SkippedEffect,
  PendingSelection,
  ResolvedSelection,
  PendingReplacement,
  Modification,
  AppliedEntry,
  EntryWithRules,
  EntryResolver,
  AsyncEntryResolver,
  ValueExpression,
  EquippedItem,
  EquipmentState,
} from './types.js';
