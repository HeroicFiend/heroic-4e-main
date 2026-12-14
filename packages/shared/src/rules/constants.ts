/**
 * All D&D 4e game constants for the rules engine.
 *
 * Consolidated from scattered locations across the codebase:
 * - packages/server/src/services/build-info.ts
 * - packages/client/src/stores/builder.ts
 * - packages/client/src/components/builder/BuilderAbilities.vue
 * - packages/client/src/components/builder/BuilderEquipment.vue
 * - packages/client/src/components/builder/BuilderSkills.vue
 *
 * This is now the single source of truth — all other files should
 * import from here rather than defining their own copies.
 */

import type { AbilityKey } from './types.js';

// ── Tiers ──────────────────────────────────────────────────────

export const TIER_BOUNDARIES = {
  heroic:  { min: 1,  max: 10 },
  paragon: { min: 11, max: 20 },
  epic:    { min: 21, max: 30 },
} as const;

export const MAX_LEVEL = 30;

// ── Ability Scores ─────────────────────────────────────────────

export const ABILITY_KEYS: readonly AbilityKey[] = ['Str', 'Con', 'Dex', 'Int', 'Wis', 'Cha'] as const;

export const ABILITY_FULL_NAMES: Record<AbilityKey, string> = {
  Str: 'Strength',
  Con: 'Constitution',
  Dex: 'Dexterity',
  Int: 'Intelligence',
  Wis: 'Wisdom',
  Cha: 'Charisma',
};

/** Levels at which characters gain +1 to two ability scores. */
export const ABILITY_BOOST_LEVELS = [4, 8, 14, 18, 24, 28] as const;

/** Standard array option: assign these 6 values to abilities. */
export const STANDARD_ARRAY = [16, 14, 13, 12, 11, 10] as const;

// 4e PHB Point Buy: 22-point budget, two cost tables.
// One ability is the "low" score (baseline 8); all others baseline 10.

export const POINT_BUY_BUDGET = 22;

/** Cost table for the one designated "low" score (starts at 8). */
export const PB_COST_LOW: Record<number, number> = {
  8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9, 16: 11, 17: 14, 18: 18,
};

/** Cost table for all other scores (start at 10). */
export const PB_COST_NORMAL: Record<number, number> = {
  10: 0, 11: 1, 12: 2, 13: 3, 14: 5, 15: 7, 16: 9, 17: 12, 18: 16,
};

/** Score range limits for point buy. */
export const PB_SCORE_MIN_LOW = 8;
export const PB_SCORE_MIN_NORMAL = 10;
export const PB_SCORE_MAX = 18;

// ── Feats ──────────────────────────────────────────────────────

/** Levels at which feat slots are gained. 18 slots by level 30. */
export const FEAT_LEVELS = [1, 2, 4, 6, 8, 10, 11, 12, 14, 16, 18, 20, 21, 22, 24, 26, 28, 30] as const;

// ── Power Slots ────────────────────────────────────────────────

/**
 * Standard class power acquisition levels by usage type.
 * At-Will: 2 at L1 (3 for Humans via racial trait).
 * Encounter/Daily/Utility: gained at listed levels.
 */
export const POWER_SLOT_LEVELS: Record<string, readonly number[]> = {
  'At-Will':   [1],
  'Encounter': [1, 3, 7],
  'Daily':     [1, 5, 9],
  'Utility':   [2, 6, 10, 16, 22],
} as const;

/**
 * Power replacement schedule: at certain levels, a prior power
 * of matching usage must be swapped for a higher-level one.
 *
 * Both usages replace the OLDEST power still known (FIFO — the one gained 3
 * steps earlier), keeping a rolling window of 3 known attack powers per usage.
 * Encounter: L13 replaces L1, L17 replaces L3, L23 replaces L7, L27 replaces L13.
 * Daily:     L15 replaces L1, L19 replaces L5, L25 replaces L9, L29 replaces L15.
 */
export const POWER_REPLACEMENT_LEVELS: Record<number, { usage: string; replacesLevel: number }> = {
  13: { usage: 'Encounter', replacesLevel: 1 },
  17: { usage: 'Encounter', replacesLevel: 3 },
  23: { usage: 'Encounter', replacesLevel: 7 },
  27: { usage: 'Encounter', replacesLevel: 13 },
  15: { usage: 'Daily',     replacesLevel: 1 },
  19: { usage: 'Daily',     replacesLevel: 5 },
  25: { usage: 'Daily',     replacesLevel: 9 },
  29: { usage: 'Daily',     replacesLevel: 15 },
};

/** Paragon path power slot levels. */
export const PARAGON_PATH_SLOTS = {
  encounter: 11,
  utility: 12,
  daily: 20,
} as const;

/** Epic destiny utility power level. */
export const EPIC_DESTINY_UTILITY_LEVEL = 26;

// ── Psionic Power Points ───────────────────────────────────────
// Psionic classes use augmentable at-wills + power points instead
// of encounter attack powers.

/**
 * Power point pool by level. Mirrors encounter slot acquisition:
 * 2 PP at L1, +2 at L3, +2 at L7, etc.
 */
export const PSIONIC_PP_BY_LEVEL: Record<number, number> = {
  1: 2, 2: 2, 3: 4, 4: 4, 5: 4, 6: 4, 7: 6, 8: 6, 9: 6, 10: 6,
  11: 8, 12: 8, 13: 10, 14: 10, 15: 10, 16: 10, 17: 12, 18: 12,
  19: 12, 20: 12, 21: 14, 22: 14, 23: 16, 24: 16, 25: 16, 26: 16,
  27: 18, 28: 18, 29: 18, 30: 18,
};

// ── Class Categories ───────────────────────────────────────────

/** Essentials classes: at-will attacks are class features, not selectable power slots. */
export const ESSENTIALS_CLASSES = new Set([
  'Knight', 'Slayer', 'Sentinel', 'Scout', 'Mage', 'Warpriest', 'Hexblade',
  'Cavalier', 'Berserker', 'Binder', 'Blackguard', 'Vampire', 'Executioner',
  'Bladesinger', 'Skald', 'Protector', 'Elementalist', 'Hunter', "Sha'ir",
  'Witch', 'Thief',
]);

/** Psionic augment classes: replace encounter attacks with augmentable at-wills + PP. */
export const PSIONIC_AUGMENT_CLASSES = new Set([
  'Ardent', 'Battlemind', 'Monk', 'Psion',
]);

/** Generic role classes that can't actually be built. */
export const GENERIC_ROLE_CLASSES = new Set([
  'Any Class', 'Controller', 'Defender', 'Leader', 'Striker',
]);

/** Spellbook classes: learn more powers than they prepare. */
export const SPELLBOOK_CLASSES = new Set([
  'Wizard', 'Mage', 'Bladesinger', 'Witch', "Sha'ir",
]);

/** Classes with beast companion features. */
export const BEAST_COMPANION_CLASSES = new Set([
  'Sentinel',
  // Ranger Beast Mastery is a build option, not a separate class name.
  // Detected via choice package, not class name.
]);

/** Classes with beast form / wild shape. */
export const BEAST_FORM_CLASSES = new Set([
  'Druid',
]);

/** Classes with custom resource pools (e.g., infusions). */
export const ARTIFICER_CLASSES = new Set([
  'Artificer',
]);

// ── Armor ──────────────────────────────────────────────────────

/** Base armor AC values and whether armor counts as heavy (suppresses Dex/Int to AC). */
export const BASE_ARMOR_AC: Record<string, { ac: number; heavy: boolean }> = {
  cloth:     { ac: 0, heavy: false },
  leather:   { ac: 2, heavy: false },
  hide:      { ac: 3, heavy: false },
  chain:     { ac: 6, heavy: true },
  chainmail: { ac: 6, heavy: true },
  scale:     { ac: 7, heavy: true },
  plate:     { ac: 8, heavy: true },
};

/** Shield AC bonus values. */
export const SHIELD_AC_BONUS: Record<string, number> = {
  none: 0,
  light: 1,
  heavy: 2,
};

// ── Skills ─────────────────────────────────────────────────────

export const ALL_SKILLS = [
  'Acrobatics', 'Arcana', 'Athletics', 'Bluff', 'Diplomacy',
  'Dungeoneering', 'Endurance', 'Heal', 'History', 'Insight',
  'Intimidate', 'Nature', 'Perception', 'Religion', 'Stealth',
  'Streetwise', 'Thievery',
] as const;

/** Map each skill to its governing ability. */
export const SKILL_ABILITY_MAP: Record<string, AbilityKey> = {
  Acrobatics: 'Dex',
  Arcana: 'Int',
  Athletics: 'Str',
  Bluff: 'Cha',
  Diplomacy: 'Cha',
  Dungeoneering: 'Wis',
  Endurance: 'Con',
  Heal: 'Wis',
  History: 'Int',
  Insight: 'Wis',
  Intimidate: 'Cha',
  Nature: 'Wis',
  Perception: 'Wis',
  Religion: 'Int',
  Stealth: 'Dex',
  Streetwise: 'Cha',
  Thievery: 'Dex',
};

/** Training bonus: +5 to trained skills. */
export const SKILL_TRAINING_BONUS = 5;

// ── Languages ──────────────────────────────────────────────────

export const FOUR_E_LANGUAGES = [
  'Common', 'Abyssal', 'Deep Speech', 'Draconic', 'Dwarven',
  'Elven', 'Giant', 'Goblin', 'Primordial', 'Supernal',
] as const;

// ── Gold Budget ────────────────────────────────────────────────
// Starting gold budget by level for equipment purchases.

/**
 * Calculate starting gold budget for a given level — the SITE-STANDARD
 * smooth curve. This is a homegrown default (kept gentle so low-op tables
 * aren't handed a fortune), NOT a book value; the book-true alternative
 * is getDmg1StartingBudget below. Level 10 here is 820 gp vs DMG1's
 * 4,200 — surfaced by a user, so the UI now labels both honestly.
 * Heroic:  100 + (level - 1) * 80
 * Paragon: 900 + (level - 11) * 175
 * Epic:    2650 + (level - 21) * 350
 */
export function getStartingGoldBudget(level: number): number {
  if (level <= 10) return 100 + (level - 1) * 80;
  if (level <= 20) return 900 + (level - 11) * 175;
  return 2650 + (level - 21) * 350;
}

/** Magic item market price by item level (PHB p.223 / DMG p.143 table —
 *  the standard 4e price ladder, ×5 every five levels). Index by level,
 *  1-based; level 0 unused. */
export const MAGIC_ITEM_PRICE_BY_LEVEL: readonly number[] = [
  0,
  360, 520, 680, 840, 1000,
  1800, 2600, 3400, 4200, 5000,
  9000, 13000, 17000, 21000, 25000,
  45000, 65000, 85000, 105000, 125000,
  225000, 325000, 425000, 525000, 625000,
  1125000, 1625000, 2125000, 2625000, 3125000,
];

export interface Dmg1StartingBudget {
  /** The three magic items DMG1 grants: levels CL+1, CL, CL-1 (CL+1 capped at 30). */
  itemLevels: number[];
  /** Combined market price of those three items. */
  itemsValue: number;
  /** Loose gold: market price of one CL-1 item. */
  gold: number;
  /** itemsValue + gold — the budget the builder tracks against. */
  total: number;
}

/**
 * DMG p.143 "starting at higher level" package: one magic item each of
 * levels CL+1, CL, and CL-1, plus gold equal to the market price of a
 * CL-1 item. The builder can't hand out the items themselves, so the
 * budget bar tracks the package's TOTAL value and shows the intended
 * split as guidance. Level 1 is the plain PHB 100 gp.
 */
export function getDmg1StartingBudget(level: number): Dmg1StartingBudget {
  if (level <= 1) return { itemLevels: [], itemsValue: 0, gold: 100, total: 100 };
  const price = (l: number) => MAGIC_ITEM_PRICE_BY_LEVEL[Math.max(1, Math.min(30, l))];
  const itemLevels = [Math.min(30, level + 1), level, level - 1];
  const itemsValue = itemLevels.reduce((sum, l) => sum + price(l), 0);
  const gold = price(level - 1);
  return { itemLevels, itemsValue, gold, total: itemsValue + gold };
}

// ── Bonus Stacking Rules ───────────────────────────────────────
// In D&D 4e, typed bonuses of the same type do NOT stack — only
// the highest applies. Untyped bonuses always stack.

/** Bonus types that stack with themselves (only untyped). */
export const STACKING_BONUS_TYPES = new Set<string>(['untyped']);

// ── Illegal Hybrid Combinations ────────────────────────────────
// Certain class pairs cannot be combined as hybrids.
// Also, a class cannot be hybridized with itself.

export const ILLEGAL_HYBRID_PAIRS: Array<[string, string]> = [
  // Essentials classes generally can't be hybridized
  // (they lack standard at-will power slots to split)
  // This list will be extended as specific pairs are identified in data
];

// ── Power Sources ──────────────────────────────────────────────

export const POWER_SOURCES = [
  'Martial', 'Arcane', 'Divine', 'Primal', 'Psionic', 'Shadow',
] as const;

// ── Roles ──────────────────────────────────────────────────────

export const CLASS_ROLES = ['Controller', 'Defender', 'Leader', 'Striker'] as const;

// ── Item Slots ─────────────────────────────────────────────────

export const ITEM_SLOTS = [
  'Head', 'Neck', 'Arms', 'Hands', 'Waist', 'Feet', 'Ring',
] as const;

/** Slots that allow only a single item. Ring allows 2 (at L11+). */
export const SINGLE_ITEM_SLOTS = new Set(['Head', 'Neck', 'Arms', 'Hands', 'Waist', 'Feet']);

/** Level at which a second ring slot opens. */
export const SECOND_RING_LEVEL = 11;
