/**
 * Interpreter types — the data-driven rules engine.
 *
 * The interpreter evaluates RuleNode arrays from raw_elements
 * against a CharacterEvalContext, producing EvaluatedEffects.
 * This replaces all hard-coded class sets, regex parsing,
 * and lookup tables with a single data-driven pipeline.
 *
 * Official content and homebrew use the same execution path.
 */

import type { RuleNode } from '../types.js';
import type { TypedBonus, BonusType, AbilityScores } from '../rules/types.js';

// ── Value Expression AST ──────────────────────────────────────

export type ValueExpression =
  | { kind: 'literal'; value: number }
  | { kind: 'stat_ref'; statName: string }
  | { kind: 'ability_mod'; ability: string }
  | { kind: 'ability_score'; ability: string }
  | { kind: 'half_ability_mod'; ability: string }
  | { kind: 'min_one_mod'; ability: string }
  | { kind: 'half_level' }
  | { kind: 'level' };

// ── Evaluated Effects ─────────────────────────────────────────
// What evaluating a single rule node produces.

export interface StatBonusEffect {
  type: 'stat_bonus';
  stat: string;
  bonus: TypedBonus;
  /** Set when the value was a plain named-stat reference ("+Great Fortitude").
   *  Such values are resolved EAGERLY at evaluation time, which goes stale if
   *  later nodes bump the referenced stat (tier-scaling defense feats put the
   *  Paragon/Epic +1s AFTER the reference). resolveDeferredStatRefs re-reads
   *  these at finalize and applies the delta. */
  statRefName?: string;
  /** If set, bonus only applies when this level requirement is met. */
  levelReq?: number;
  /** Equipment condition (e.g., "armor:light"). */
  wearingReq?: string;
  /** Negative equipment condition (e.g., "armor:heavy", "SLOT:off hand"). */
  notWearingReq?: string;
}

export interface GrantEffect {
  type: 'grant';
  targetId: string;
  targetType: string;
  levelReq?: number;
}

export interface SelectionEffect {
  type: 'selection';
  selectionType: string;
  name?: string;
  count: number;
  category?: string;
  optional: boolean;
  levelReq?: number;
  /** Wizard spellbook: which class "prepares" these powers (54 rules) */
  prepare?: string;
  /** Wizard spellbook: links to a specific spellbook slot (49 rules) */
  spellbook?: string;
  /** "Choose from already-selected powers" flag (33 rules) */
  existing?: boolean;
  /** Pre-selected default choice (10 rules) */
  defaultChoice?: string;
  /** Auto-grant a feat/entry when this selection is resolved (1 rule) */
  autoGrant?: string;
}

export interface ModifyEffect {
  type: 'modify';
  targetName: string;
  targetType?: string;
  field: string;
  value: string;
  listAddition?: string;
  /** Target a specific select node by name (48 rules) */
  selectTarget?: string;
  /** Equipment condition for this modification (22 rules) */
  wearing?: string;
  /** Weapon damage die increase step (7 rules) */
  dieIncrease?: string;
}

export interface ReplaceEffect {
  type: 'replace';
  name?: string;
  levelReq?: number;
  optional: boolean;
  retrain?: boolean;
  powerswap?: string;
  /** Named power replacement: "PowerName:usage,level+" (111 rules) */
  powerReplace?: string;
  multiclass?: string;
}

export interface DropEffect {
  type: 'drop';
  targetName?: string;
  targetType?: string;
  selectId?: string;
}

export interface TextEffect {
  type: 'text';
  key: string;
  value: string;
  /** Conditional description for display (128 rules) */
  condition?: string;
}

export interface SkippedEffect {
  type: 'skipped';
  reason: string;
  node: RuleNode;
}

export type EvaluatedEffect =
  | StatBonusEffect
  | GrantEffect
  | SelectionEffect
  | ModifyEffect
  | ReplaceEffect
  | DropEffect
  | TextEffect
  | SkippedEffect;

// ── Character Eval Context ────────────────────────────────────
// The accumulated character state the interpreter operates on.

export interface CharacterEvalContext {
  level: number;
  raceName: string | null;
  className: string | null;
  hybridClassName: string | null;

  /** Accumulated stat values — stat name → accumulated numeric value.
   *  Used for variable references in statadd (e.g., "+Human Defense Bonuses"). */
  stats: Map<string, number>;

  /** Stat-ref-valued bonuses awaiting finalize re-resolution (see
   *  StatBonusEffect.statRefName). Populated by applyOneEffect; consumed by
   *  resolveDeferredStatRefs. `bonus` is the SAME object that sits in the
   *  statBonuses pool, so adjusting its value updates the pool in place. */
  _deferredStatRefs?: Array<{
    stat: string;
    bonus: TypedBonus;
    refName: string;
    snapshot: number;
  }>;

  /** 0.8.342: each stat's value as it stood when the entry now being evaluated began — what a statadd's
   *  `zero="true"` / `non-zero="true"` gate reads. The data pairs them inside one element ("resist 10 fire; if you
   *  already have fire resistance, +5 instead" is a zero row FOLLOWED by a non-zero row), so reading the running
   *  value let the zero row's own +10 open the non-zero row as well. Filled by applyOneEffect on a stat's first
   *  change within the entry; evaluateEntry resets it. */
  _entryGateBase?: Map<string, number>;

  /** 0.8.345 (IZdJpQNqP3IjXe9gHflw): under the inherent-bonus campaign option, the defense track's value —
   *  the enhancement the worn suit's masterwork rung is read from when the suit's own is lower (PHB p.212 ties the
   *  rung to the enhancement bonus the option stands in for). Absent or 0 when the option is off. Set by the builder
   *  before `applyEquipmentBonuses`. */
  inherentArmorEnhancement?: number;

  /** All typed bonuses accumulated, grouped by stat name.
   *  Fed into resolveTypedBonuses() for final totals. */
  statBonuses: Map<string, TypedBonus[]>;

  /** Granted internal IDs (entries, flags, proficiencies).
   *  Used for `requires` checks — if an ID is in this set, it's "active". */
  grantedIds: Set<string>;

  /** Granted entry names (for human-readable requires checks). */
  grantedNames: Set<string>;

  /** 0.8.349 (PgKT7q2vypFXucd6Ufid): roles ("Leader", …) of the classes a multiclass feat makes the
   *  character a member of — the PSG Multiclass and Hybrid FAQ says they meet "<role> role" prerequisites. Optional;
   *  the server's foldMulticlassRoles is the live path, this lets the shared evaluator agree when a caller knows them. */
  multiclassRoles?: Set<string>;

  /** 0.8.365: the class the character paragon multiclasses as ('' = it does not; undefined = not known) and that
   *  class's power source — "paragon multiclassing as a <class>" / "in a <source> class". Optional, like
   *  multiclassRoles: the server's judgeParagonMulticlassClause is the live path; the shared evaluator reads the same. */
  paragonMulticlass?: string;
  paragonMulticlassSource?: string;

  /** 0.8.349: proficiencies the player added by hand on the builder (customProficiencies), by name — they are not
   *  grants, so grantedIds/grantedNames miss them; the non-proficiency rules (rules/equipmentProficiency) read them. */
  extraProficiencyNames?: string[];

  /** Entry IDs/names the player CHOSE in resolved selections (subclass
   *  features, specialties, seasons). Seeded before evaluation so
   *  `requires` conditions keyed on a chosen feature fire regardless of
   *  evaluation order (Elementalist's Escalating Elements grants the
   *  escalation power `requires` the chosen element specialty, which is
   *  evaluated AFTER the class chain). Kept separate from grantedIds so
   *  display surfaces don't double-list chosen features. */
  resolvedChoiceIds?: Set<string>;
  resolvedChoiceNames?: Set<string>;

  /** Names of FEATS the character owns without choosing them — defaulted
   *  feature-bound Feat selects (Ritual Casting → "Ritual Caster"). The
   *  feat picker needs these to honor "X feat" prereqs and to stop
   *  offering an already-owned feat; plain grantedNames can't be used for
   *  that (it mixes features/traits, which must not satisfy feat prereqs). */
  grantedFeatNames: Set<string>;

  /** Pending player choices from select nodes. */
  pendingSelections: PendingSelection[];

  /** Resolved player choices. */
  resolvedSelections: ResolvedSelection[];

  /** Text properties from textstring nodes (Size, Speed, etc.). */
  textProperties: Map<string, string>;

  /** Every ':key ability' textstring channel seen during evaluation, with
   *  its source — ability-substitution rules for basic attacks (Weapon
   *  Finesse, Intelligent Blademaster, Serene Archery, Melee Training,
   *  Striking Staff…). Kept as a list because several sources can feed the
   *  same channel key and item-sourced channels need per-item scoping. */
  keyAbilityChannels: Array<{
    key: string; value: string;
    sourceId: string; sourceName: string; sourceType: string;
  }>;

  /** Dropped/excluded items (from drop nodes). */
  droppedIds: Set<string>;
  droppedSelects: Set<string>;

  /** Replacement offers (from replace nodes). */
  replacements: PendingReplacement[];

  /** Modifications applied (from modify nodes). */
  modifications: Modification[];

  /** Ability scores (base + racial + level boosts). */
  abilities: AbilityScores;

  /** Equipped items — drives wearing/not-wearing condition evaluation. */
  equipment: EquipmentState;

  /** Trained skills. */
  trainedSkills: Set<string>;

  /** Selected feat names. */
  featNames: Set<string>;

  /** Applied entries audit trail. */
  appliedEntries: AppliedEntry[];
}

// ── Equipment State ─────────────────────────────────────────

export interface EquippedItem {
  internalId: string;
  name: string;
  /** Slot: 'Armor', 'Shield', 'Weapon', 'Implement', 'Neck', 'Head', etc. */
  itemSlot: string;
  /** Enhancement bonus value (+1 through +6). */
  enhancementBonus?: number;
  /** Armor category: 'cloth', 'leather', 'hide', 'chain', 'scale', 'plate'. */
  armorType?: string;
  /** Base armor AC bonus (e.g., Scale Armor = 7). */
  armorBonus?: number;
  /** Base shield AC bonus (Light=1, Heavy=2). */
  shieldBonus?: number;
  /** Weapon groups: 'heavy blade', 'light blade', 'axe', 'polearm', etc. */
  weaponGroups?: string[];
  /** Weapon properties: 'defensive', 'versatile', etc. */
  weaponProperties?: string[];
  /** Implement type: 'staff', 'rod', 'wand', 'orb', 'holy symbol', 'tome', etc. */
  implementType?: string;
  /** ALL implement types this item satisfies (weapliment _ImplementEquiv can
   *  list several: "Rod, Staff, Wand"). implementType keeps only the first —
   *  typed conditional buckets ("wand implement:attack") need the full list. */
  implementTypes?: string[];
  /** Standard weapon group this implement can be WIELDED AS (WeaponEquiv
   *  modify, e.g. Battle-Pact Rod = 'mace'): the reverse of a weapliment. */
  weaponEquiv?: string;
  /** True if equipped in the off-hand slot. */
  isOffHand?: boolean;
  /** True if a two-handed weapon. */
  isTwoHanded?: boolean;
  /** Alternate slot this item can be equipped in (from _AlternateSlot modify node).
   *  E.g., Dantrag's Bracers can be in Arms or Feet. */
  alternateSlot?: string;
  /** Raw rule nodes from the item's raw_elements entry. Used by
   *  evaluateEquippedItemRules to fire grant nodes (WearingOffHand*, etc.)
   *  so feats/features that check those categories work correctly. */
  rawRules?: RuleNode[];
  /** True if this is a double weapon primary. When set, buildEquipmentState
   *  auto-equips the companion secondary-end entry into the off-hand slot. */
  isDoubleWeapon?: boolean;
  /** Attached dragonshard augment (Eberron: one shard affixed to a weapon
   *  or implement). Its rules are evaluated through evaluateAugmentRules —
   *  a dedicated channel that normalizes the parenthesized bucket names
   *  the augment data uses. */
  augment?: {
    internalId: string;
    name: string;
    rawRules?: RuleNode[];
  } | null;
  /** The attached magic enchantment's own id when this is a composed item
   *  ("Parrying dagger" + "Rhythm Blade +4" → ID_FMP_MAGIC_ITEM_6988), so a
   *  `wearing="offhand-magic item:<id>"` gate finds the magic item in the
   *  hand that holds it. */
  enchantmentInternalId?: string;
  /** The attached enchantment's own name ("Hyrsam Fiddlestick +1"): `name` is the composed display name
   *  ("Hyrsam Fiddlestick Dagger +1"), which a `weapon:<NAME>` gate naming the enchantment never matched. */
  enchantmentName?: string;
  /** 0.8.349: the BASE row's own name ("Parrying dagger") — what a weapon proficiency names; `name` may be the composed
   *  display name. Absent on older callers, which fall back to `name`. */
  baseName?: string;
  /** 0.8.349: the base row's Weapon Category ("Superior Melee") — the other thing a weapon proficiency can name. */
  weaponCategory?: string;
}

export interface EquipmentState {
  armor?: EquippedItem;
  shield?: EquippedItem;
  mainHand?: EquippedItem;
  offHand?: EquippedItem;
  implement?: EquippedItem;
  neck?: EquippedItem;
  head?: EquippedItem;
  arms?: EquippedItem;
  hands?: EquippedItem;
  waist?: EquippedItem;
  feet?: EquippedItem;
  ring1?: EquippedItem;
  ring2?: EquippedItem;
  /** STORED weapons (Warforged embedded components — shared/rules/embedding).
   *  Deliberately inert: no wield math, no enhancement, no rule evaluation
   *  while stored; drawing one moves it to a hand slot. */
  embedded?: EquippedItem[];
  /** 0.8.341: items never in a slot and always on while carried — boons, wondrous items, grandmaster training, psionic
   *  talents (`isAlwaysActiveItemKind`). Their rules are evaluated like a worn item's (`evaluateAllEquippedItems`). */
  alwaysOn?: EquippedItem[];
}

export interface PendingSelection {
  selectionType: string;
  name?: string;
  count: number;
  category?: string;
  optional: boolean;
  sourceEntryId: string;
  sourceEntryName: string;
  /** Wizard spellbook: which class prepares these powers */
  prepare?: string;
  /** Wizard spellbook: links to a spellbook slot */
  spellbook?: string;
  /** Choose from already-selected powers only */
  existing?: boolean;
  /** Pre-selected default choice */
  defaultChoice?: string;
  /** Auto-grant entry when selection is resolved */
  autoGrant?: string;
  /** Character level at which this selection was granted (for feat slot prereq checking).
   *  Set when the source entry is a Level entry — the level is parsed from the entry name. */
  grantedAtLevel?: number;
}

export interface ResolvedSelection {
  selectionType: string;
  name?: string;
  chosenIds: string[];
  sourceEntryId: string;
}

export interface PendingReplacement {
  name?: string;
  level?: number;
  optional: boolean;
  retrain?: boolean;
  powerswap?: string;
  powerReplace?: string;
  multiclass?: string;
  sourceEntryId: string;
}

export interface Modification {
  targetName: string;
  targetType?: string;
  field: string;
  value: string;
  listAddition?: string;
  selectTarget?: string;
  wearing?: string;
  dieIncrease?: string;
  sourceEntryId: string;
}

export interface AppliedEntry {
  entryId: string;
  entryName: string;
  effects: EvaluatedEffect[];
}

// ── Entry with Rules ──────────────────────────────────────────
// Minimal shape needed to evaluate an entry's rules.

export interface EntryWithRules {
  internalId: string;
  name: string;
  elementType?: string;
  rules: RuleNode[];
  /** Build entries include specifics with Suggested powers/feats/skills text. */
  specifics?: Record<string, string>;
}

/**
 * Resolves an internal ID to entry metadata.
 * The interpreter calls this when processing grant nodes
 * to look up the granted entry's name (needed for `requires` checks).
 */
export type EntryResolver = (internalId: string) => EntryWithRules | null;

/**
 * Async version for server-side use (DB lookups).
 */
export type AsyncEntryResolver = (internalId: string) => Promise<EntryWithRules | null>;
