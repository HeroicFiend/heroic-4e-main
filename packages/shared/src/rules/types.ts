/**
 * Core type definitions for the D&D 4e rules engine.
 *
 * These types are used by both client and server to ensure consistent
 * rules calculations. They define the canonical vocabulary for the
 * entire character builder V2.
 *
 * Design principles:
 * - Pure data types — no Vue reactivity, no DB concerns
 * - Exhaustive enums — every legal 4e option has a type
 * - Structural dependencies — future impacts and replacement chains
 *   are modeled explicitly, never inferred from UI state
 */

// ── Primitives ─────────────────────────────────────────────────

export type AbilityKey = 'Str' | 'Con' | 'Dex' | 'Int' | 'Wis' | 'Cha';

export type DefenseKey = 'AC' | 'Fortitude' | 'Reflex' | 'Will';

export type Tier = 'heroic' | 'paragon' | 'epic';

export type PowerUsage = 'At-Will' | 'Encounter' | 'Daily';

export type PowerType = 'Attack' | 'Utility' | 'Feature';

export type ClassSupportLevel =
  | 'full'          // Standard PHB class (Fighter, Wizard, etc.)
  | 'essentials'    // Essentials class (Knight, Slayer, Mage, etc.)
  | 'psionic'       // Augment-based class (Ardent, Battlemind, Monk, Psion)
  | 'partial'       // Custom/incomplete support
  | 'hybrid'        // Hybrid class variant
  | 'unsupported';  // Generic role classes (Any Class, Defender, etc.)

export type BuilderMode = 'basic' | 'advanced' | 'essentials';

export type ScoringMethod = 'point-buy' | 'standard-array' | 'manual';

export type ShieldType = 'none' | 'light' | 'heavy';

// ── Ability Scores ─────────────────────────────────────────────

export interface AbilityScores {
  Str: number;
  Con: number;
  Dex: number;
  Int: number;
  Wis: number;
  Cha: number;
}

// ── Typed Bonus System ─────────────────────────────────────────
// D&D 4e typed bonuses: same-type bonuses do NOT stack (take highest).
// Only untyped bonuses always stack. This prevents inflated totals.

export type BonusType =
  | 'untyped'
  | 'enhancement'
  | 'feat'
  | 'item'
  | 'power'
  | 'racial'
  | 'proficiency'
  | 'shield'
  | 'armor'
  | 'implement'
  | 'morale'
  | 'insight'
  | 'circumstance'
  | 'ability';     // Defense ability mod: take higher of two (e.g., max(Str, Con) for Fort)

export interface TypedBonus {
  /** A resolved ongoing game effect's name, when repeated instances must not
   * stack. Raw/additive builder or feature contribution rows omit this key. */
  stackingKey?: string;
  /** Numeric bonus value (can be negative for penalties). */
  value: number;
  /** Bonus type — determines stacking behavior. */
  type: BonusType;
  /** Human-readable source: feat name, item name, racial trait, etc. */
  source: string;
  /** If set, bonus only applies when condition is met. Null = always active. */
  conditional: string | null;
  /** Short ability key ('Str'…) when this bonus IS an ability modifier
   *  (statadd value "+ABILITYMOD(x)") on a reconciled channel (defenses,
   *  Initiative). The eager capture goes stale when abilities rise after
   *  the writing entry evaluated — Level 11/21 +1-alls land after Level 1's
   *  defense reads (tracker m0E7kju47FFxet8uZkc6: every epic character's
   *  NADs ran low). refreshAbilityModBonuses rewrites tagged entries from
   *  final scores at finalize. */
  abilityRef?: string;
  /** The entry SUBTRACTS the modifier ("-ABILITYMOD(Constitution)" — the
   *  Vampire's surge cancel); the finalize rewrite keeps the minus. */
  abilityRefNegated?: boolean;
}

/**
 * Result of resolving a set of typed bonuses through stacking rules.
 * `active` bonuses contribute to the total; `suppressed` ones are
 * outranked by a higher bonus of the same type.
 */
export interface ResolvedBonuses {
  total: number;
  active: TypedBonus[];
  suppressed: TypedBonus[];
}

// ── Power Slots ────────────────────────────────────────────────

export interface PowerSlotSpec {
  /** Which usage category this slot belongs to. */
  usage: PowerUsage | 'Utility';
  /** The level at which this slot is gained. */
  slotLevel: number;
  /** Where the slot comes from. */
  source: 'class' | 'paragon-path' | 'epic-destiny';
  /** If this slot replaces a lower-level power (replacement schedule). */
  replacesLevel?: number;
}

export interface FeatSlotSpec {
  level: number;
  source: 'standard' | 'racial-bonus';
}

// ── Choice Packages ────────────────────────────────────────────
// Represents subclass/build choices that affect future options.
// Examples: Warlock Pacts, Warpriest Domains, Invoker Covenants,
// Ranger Fighting Style, Sorcerer Spell Source, etc.

export interface ChoicePackage {
  id: string;
  /** Display name: "Warpriest Domain", "Warlock Pact", etc. */
  name: string;
  /** Currently selected option, or null if not yet chosen. */
  chosenOption: string | null;
  /** Available options to choose from. */
  options: ChoiceOption[];
  /** Summary of downstream effects for UI preview. */
  futureImpacts: FutureImpact[];
}

export interface ChoiceOption {
  id: string;
  name: string;
  grants: GrantEffect[];
  replaces: ReplacementEffect[];
  futureUnlocks: FutureImpact[];
}

export interface GrantEffect {
  type: 'feature' | 'power' | 'proficiency' | 'skill' | 'language' | 'resistance' | 'resource';
  id?: string;
  name: string;
  description?: string;
}

export interface FutureImpact {
  /** Level at which this impact takes effect (null = immediate). */
  level?: number;
  type: 'power-list' | 'feat-access' | 'path-access' | 'resource' | 'feature' | 'proficiency';
  description: string;
}

// ── Feature Replacement Chains ─────────────────────────────────
// When a subclass or build choice replaces a class feature, this
// tracks what was replaced and what downstream options changed.
// e.g., Ranger Beast Mastery replaces baseline class features.

export interface ReplacementEffect {
  replacedFeatureId: string;
  replacedFeatureName: string;
  replacementFeatureId: string;
  replacementFeatureName: string;
  reason: string;
}

export interface ReplacementChain {
  original: ReplacementEffect;
  /** Downstream effects on power, feat, and equipment availability. */
  downstream: DownstreamEffect[];
}

export interface DownstreamEffect {
  type: 'power-filter' | 'feat-filter' | 'feature-grant' | 'feature-remove' | 'proficiency-change';
  description: string;
  affectedIds?: string[];
}

// ── Resource Pools ─────────────────────────────────────────────
// Custom resource tracking: Power Points (psionic), Infusions
// (artificer), or any class-specific pool.

export interface ResourcePool {
  name: string;
  max: number;
  current: number;
  refreshOn: 'short-rest' | 'extended-rest' | 'milestone' | 'manual';
  /** Special replenishment rules, e.g., "Spend a healing surge to regain 1 infusion". */
  special?: string;
}

// ── Form States ────────────────────────────────────────────────
// Tracks active transformation state (Druid beast form, etc.)
// and which powers are legal in each state.

export interface FormState {
  id: string;
  name: string;
  active: boolean;
  /** Power IDs that can ONLY be used in this form. */
  powersUsableInForm: string[];
  /** Power IDs that CANNOT be used while in this form. */
  powersNotUsableInForm: string[];
  /** Stat modifications while in this form. */
  statModifications: TypedBonus[];
}

// ── Companion States ───────────────────────────────────────────
// Beast companions (Ranger Beast Mastery, Sentinel), familiars, etc.

export interface CompanionState {
  type: string;
  name: string;
  active: boolean;
  grantedFeatures: string[];
  grantedPowers: string[];
}

// ── Source Provenance ───────────────────────────────────────────
// Track original source, errata, and versioning for entries.

export type SourcePolicy = 'latest-official' | 'original-print' | 'house-ruled';

export interface SourceProvenance {
  originalSource: string;
  compendiumVersion?: string;
  errataDate?: string;
  errataChanges?: string;
  sourcePolicy: SourcePolicy;
}

// ── Spellbook / Preparation ────────────────────────────────────
// Wizards, Mages, Bladesingers, Witches learn more powers than
// they can prepare. Tracks learned vs prepared state.

export interface SpellbookState {
  /** All power IDs currently in the spellbook (learned). */
  learnedPowers: string[];
  /** Subset of learned powers currently prepared. */
  preparedPowers: string[];
  /** Max powers that can be prepared per usage type. */
  maxPrepared: Partial<Record<PowerUsage, number>>;
  refreshOn: 'extended-rest';
}

// ── Multiclass State ───────────────────────────────────────────
// Models multiclassing as a dependency graph, not just a feat.

export interface MulticlassEntry {
  entryFeatId: string;
  entryFeatName: string;
  targetClass: string;
  grants: MulticlassGrants;
}

export interface MulticlassGrants {
  skillTraining?: string;
  encounterPowerUse?: string;
  implementProficiency?: string[];
  classFeatureAccess?: string[];
  classFeatAccess: boolean;
  paragonPathAccess: boolean;
  epicDestinyAccess: boolean;
}

export interface MulticlassState {
  primaryClass: string;
  entries: MulticlassEntry[];
  hasVersatileMaster: boolean;
  powerSwapChain: {
    novice: boolean;
    acolyte: boolean;
    adept: boolean;
  };
  swappedPowers: PowerSwap[];
}

export interface PowerSwap {
  originalPowerId: string;
  replacementPowerId: string;
  replacementClass: string;
  swapType: 'encounter' | 'utility' | 'daily';
}

// ── Hybrid State ───────────────────────────────────────────────

export interface HybridClassInfo {
  name: string;
  hpBase: number;
  hpPerLevel: number;
  surgeBase: number;
  defBonuses: Record<string, number>;
  armorProf: string[];
  weaponProf: string[];
  implements: string[];
  availableTalents: HybridTalent[];
  supportedSubclasses: string[];
}

export interface HybridTalent {
  name: string;
  description: string;
  grants: GrantEffect[];
  /** If true, this talent changes the AC calculation formula. */
  acOverride?: boolean;
}

// ── Psionic State ──────────────────────────────────────────────

export interface PsionicAugment {
  cost: number;
  effect: string;
}

export interface AugmentablePower {
  powerId: string;
  augment1: PsionicAugment | null;
  augment2: PsionicAugment | null;
}

export interface PsionicState {
  maxPowerPoints: number;
  currentPowerPoints: number;
  augmentablePowers: AugmentablePower[];
  themePointBonus: number;
}

// ── Validation ─────────────────────────────────────────────────

export interface ValidationIssue {
  /** Stable identifier for this issue type (e.g., "feat-count-exceeded"). */
  id: string;
  severity: 'error' | 'warning' | 'info';
  category:
    | 'identity'
    | 'abilities'
    | 'skills'
    | 'powers'
    | 'feats'
    | 'equipment'
    | 'multiclass'
    | 'hybrid'
    | 'retraining'
    | 'source'
    | 'general';
  /** Short message. */
  message: string;
  /** Full explanation of WHY this issue exists. Shown in UI tooltips. */
  detail?: string;
  /** Which builder step to navigate to for fixing this. */
  step?: string;
  /** Whether the user can acknowledge and override this issue. */
  overridable: boolean;
  /** Optional page/source reference for the rule. */
  ruleReference?: string;
}

export interface OverrideEntry {
  issueId: string;
  acknowledged: boolean;
  reason?: string;
}

// ── Dependency Graph ───────────────────────────────────────────
// Used by the retraining validator to prevent illegal removals.

export interface DependencyNode {
  id: string;
  name: string;
  type: 'feat' | 'power' | 'feature' | 'path' | 'class' | 'multiclass-entry' | 'skill';
  /** IDs of things this depends on (prerequisites). */
  dependsOn: string[];
  /** IDs of things that depend on this (would break if removed). */
  dependedOnBy: string[];
}

// ── Build Snapshot ─────────────────────────────────────────────
// Complete character state for validation. Passed to validateBuild().

export interface BuildSnapshot {
  level: number;
  mode: BuilderMode;
  raceName: string | null;
  /** "PHB Human" vs "Essentials Human" — affects at-will slots. */
  raceVariant?: string;
  className: string | null;
  hybridClassName: string | null;
  classSupportLevel: ClassSupportLevel;
  abilities: AbilityScores;
  trainedSkills: string[];
  selectedFeatIds: string[];
  selectedFeatNames: string[];
  selectedPowerIds: string[];
  multiclassState: MulticlassState | null;
  choicePackages: ChoicePackage[];
  replacements: ReplacementChain[];
  resources: ResourcePool[];
  formStates: FormState[];
  companions: CompanionState[];
  spellbook: SpellbookState | null;
  psionicState: PsionicState | null;
  overrides: OverrideEntry[];
  sourcePolicy: SourcePolicy;

  // Derived from selections — included for validation convenience
  paragonPathId: string | null;
  epicDestinyId: string | null;
  armorProficiencies: string[];
  weaponProficiencies: string[];
  implementProficiencies: string[];
  equippedItemIds: string[];
  deityName: string | null;
  backgroundName: string | null;
  themeName: string | null;
  alignment: string | null;
}
