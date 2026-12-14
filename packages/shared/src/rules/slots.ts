/**
 * Power slot and feat slot calculations.
 *
 * Ported from:
 * - packages/server/src/services/build-info.ts (lines 74-140)
 * - packages/server/src/services/buildValidator.ts (lines 43-83)
 *
 * Handles all class types: full, essentials, psionic, hybrid.
 */

import type { ClassSupportLevel, PowerSlotSpec, FeatSlotSpec } from './types.js';
import {
  FEAT_LEVELS, POWER_SLOT_LEVELS, POWER_REPLACEMENT_LEVELS,
  PARAGON_PATH_SLOTS, EPIC_DESTINY_UTILITY_LEVEL, PSIONIC_PP_BY_LEVEL,
} from './constants.js';

// ── Feat Slots ─────────────────────────────────────────────────

/** Count feat slots at a given level. Humans get +1 bonus feat. */
export function getFeatSlotCount(level: number, raceName?: string): number {
  const base = FEAT_LEVELS.filter(l => l <= level).length;
  const isHuman = raceName?.toLowerCase() === 'human';
  return base + (isHuman ? 1 : 0);
}

/** Get individual feat slot specs with level and source. */
export function getFeatSlots(level: number, raceName?: string): FeatSlotSpec[] {
  const slots: FeatSlotSpec[] = FEAT_LEVELS
    .filter(l => l <= level)
    .map(l => ({ level: l, source: 'standard' as const }));

  if (raceName?.toLowerCase() === 'human') {
    slots.unshift({ level: 1, source: 'racial-bonus' });
  }

  return slots;
}

// ── Power Slots ────────────────────────────────────────────────

export interface PowerSlotOptions {
  raceName?: string;
  /** "PHB Human" grants bonus at-will; "Essentials Human" grants Heroic Effort instead. */
  raceVariant?: string;
  supportLevel: ClassSupportLevel;
  hasParagonPath: boolean;
  hasEpicDestiny: boolean;
  /** For hybrid psionic: first encounter power edge case. */
  isPsionicHybrid?: boolean;
}

/**
 * Get all power slots for a character at a given level.
 *
 * Handles class-specific slot rules:
 * - Full classes: standard at-will/encounter/daily/utility slots
 * - Essentials: no user-selectable at-will slots (class features instead)
 * - Psionic: no encounter attack slots (augmentable at-wills + PP instead)
 * - Hybrid: standard slots (at-will distribution enforced separately)
 *
 * KNOWN COARSENESS: 'essentials' still receives the standard Daily schedule,
 * but the daily-less Essentials martial classes (Slayer/Knight/Thief/Scout/
 * Hunter…) have no Daily attack powers at all — supportLevel can't tell them
 * apart from Essentials casters (Mage/Warpriest…) that do. The only remaining
 * consumer is validation's over-selection CEILING (advisory, overridable), so
 * a slightly-generous total is harmless there. Builder UI slots come from
 * Level-entry selection data in the interpreter context, which is per-class
 * correct — don't reintroduce this function as a UI slot source.
 */
export function getPowerSlots(level: number, opts: PowerSlotOptions): PowerSlotSpec[] {
  const slots: PowerSlotSpec[] = [];
  const isHuman = opts.raceName?.toLowerCase() === 'human';
  const isEssentialsHuman = opts.raceVariant === 'Essentials Human';
  const isEssentials = opts.supportLevel === 'essentials';
  const isPsionic = opts.supportLevel === 'psionic';

  // At-Will slots
  if (!isEssentials) {
    // Standard: 2 at-wills at L1, +1 for PHB Human
    if (level >= 1) {
      slots.push({ usage: 'At-Will', slotLevel: 1, source: 'class' });
      slots.push({ usage: 'At-Will', slotLevel: 1, source: 'class' });

      // PHB Human gets a bonus at-will; Essentials Human gets Heroic Effort instead
      if (isHuman && !isEssentialsHuman) {
        slots.push({ usage: 'At-Will', slotLevel: 1, source: 'class' });
      }
    }
  }
  // Essentials: at-wills are auto-granted class features, not slots

  // Encounter attack slots (not for psionic classes)
  if (!isPsionic) {
    for (const slotLevel of POWER_SLOT_LEVELS['Encounter']) {
      if (slotLevel <= level) {
        slots.push({ usage: 'Encounter', slotLevel, source: 'class' });
      }
    }
  }
  // Psionic: no encounter attack slots — use power points + augmentable at-wills

  // Daily attack slots (standard for all class types)
  for (const slotLevel of POWER_SLOT_LEVELS['Daily']) {
    if (slotLevel <= level) {
      slots.push({ usage: 'Daily', slotLevel, source: 'class' });
    }
  }

  // Utility slots (standard for all class types)
  for (const slotLevel of POWER_SLOT_LEVELS['Utility']) {
    if (slotLevel <= level) {
      slots.push({ usage: 'Utility', slotLevel, source: 'class' });
    }
  }

  // Paragon Path power slots (level 11+)
  if (opts.hasParagonPath) {
    if (level >= PARAGON_PATH_SLOTS.encounter) {
      slots.push({ usage: 'Encounter', slotLevel: PARAGON_PATH_SLOTS.encounter, source: 'paragon-path' });
    }
    if (level >= PARAGON_PATH_SLOTS.utility) {
      slots.push({ usage: 'Utility', slotLevel: PARAGON_PATH_SLOTS.utility, source: 'paragon-path' });
    }
    if (level >= PARAGON_PATH_SLOTS.daily) {
      slots.push({ usage: 'Daily', slotLevel: PARAGON_PATH_SLOTS.daily, source: 'paragon-path' });
    }
  }

  // Epic Destiny utility power (level 26+)
  if (opts.hasEpicDestiny && level >= EPIC_DESTINY_UTILITY_LEVEL) {
    slots.push({ usage: 'Utility', slotLevel: EPIC_DESTINY_UTILITY_LEVEL, source: 'epic-destiny' });
  }

  return slots;
}

/**
 * Get expected slot counts by usage type (for validation).
 */
export function getExpectedSlotsByUsage(
  level: number,
  opts: PowerSlotOptions,
): Record<string, number> {
  const slots = getPowerSlots(level, opts);
  const counts: Record<string, number> = {};
  for (const slot of slots) {
    counts[slot.usage] = (counts[slot.usage] || 0) + 1;
  }
  return counts;
}

// ── Power Replacement Schedule ─────────────────────────────────

export interface PowerReplacement {
  /** Level at which replacement occurs. */
  level: number;
  /** Which power usage type is being replaced. */
  usage: string;
  /** The level of the power being replaced. */
  replacesLevel: number;
}

/**
 * Get all power replacements that should have occurred by a given level.
 */
export function getPowerReplacements(
  level: number,
  supportLevel: ClassSupportLevel,
): PowerReplacement[] {
  // Psionic classes have no encounter replacements (they don't have encounter slots)
  const isPsionic = supportLevel === 'psionic';

  const replacements: PowerReplacement[] = [];

  for (const [lvlStr, info] of Object.entries(POWER_REPLACEMENT_LEVELS)) {
    const lvl = parseInt(lvlStr, 10);
    if (lvl > level) continue;
    if (isPsionic && info.usage === 'Encounter') continue;
    replacements.push({ level: lvl, usage: info.usage, replacesLevel: info.replacesLevel });
  }

  return replacements;
}

/**
 * Effective pick level for a power slot after the replacement schedule.
 *
 * A slot earned at level 1 (Encounter) is replaced at 13, and that one at 27:
 * an empty L1 encounter slot on a level-17 character picks level-13 powers,
 * on a level-27 character level-27 powers. Follows the chain until no
 * replacement at or below the character's level applies. Slots whose usage
 * has no schedule (At-Will, Utility) pass through unchanged.
 */
export function getEffectiveSlotLevel(
  usage: string,
  earnedLevel: number,
  characterLevel: number,
): number {
  let lvl = earnedLevel;
  let changed = true;
  while (changed) {
    changed = false;
    for (const [replacementLevelStr, info] of Object.entries(POWER_REPLACEMENT_LEVELS)) {
      const replacementLevel = parseInt(replacementLevelStr, 10);
      if (
        info.usage === usage &&
        info.replacesLevel === lvl &&
        characterLevel >= replacementLevel
      ) {
        lvl = replacementLevel;
        changed = true;
      }
    }
  }
  return lvl;
}

// ── Psionic Power Points ───────────────────────────────────────

/**
 * Get power point pool for a psionic class at a given level.
 * Includes optional theme bonus.
 */
export function getPsionicPowerPoints(
  level: number,
  opts?: { isHybridPsionic?: boolean; themeBonus?: number },
): number {
  const base = PSIONIC_PP_BY_LEVEL[level] ?? 0;
  const themeBonus = opts?.themeBonus ?? 0;
  // Hybrid psionic may have reduced PP (specific edge cases handled by caller)
  return base + themeBonus;
}

// ── Spellbook Slots ────────────────────────────────────────────

/**
 * Get spellbook capacity for spellbook classes (Wizard, Mage, etc.).
 *
 * Wizards learn 2 daily powers per daily slot level but prepare only 1 per slot.
 * Utility powers: learn 1 per utility slot level, prepare 1.
 * At higher levels, preparation capacity may increase.
 */
export function getSpellbookSlots(level: number, _className: string): {
  dailyLearned: number;
  dailyPrepared: number;
  utilityLearned: number;
  utilityPrepared: number;
} {
  // Count daily slot levels reached
  const dailySlotLevels = POWER_SLOT_LEVELS['Daily'].filter(l => l <= level);
  const utilitySlotLevels = POWER_SLOT_LEVELS['Utility'].filter(l => l <= level);

  // Wizards learn 2 daily powers per daily slot level (choose from spellbook at extended rest)
  const dailyLearned = dailySlotLevels.length * 2;
  const dailyPrepared = dailySlotLevels.length;

  const utilityLearned = utilitySlotLevels.length;
  const utilityPrepared = utilitySlotLevels.length;

  return { dailyLearned, dailyPrepared, utilityLearned, utilityPrepared };
}

// ── Schedule-driven replacement (Update 1 S11, E5) ─────────────
//
// The table above knows Encounter and Daily only. The psionic classes swap
// AT-WILLS instead (the "Augment Powers" element: a new at-will at 3, then
// "Power At-Will 7/13/17/23/27" replace nodes with powerswap="$$CLASS,at-will,N"),
// and the interpreter already reads every class's replace nodes into
// ctx.replacements — so the picker's slot level comes from THAT schedule, and
// the static table is only the fallback for a usage the data says nothing
// about. Nothing here names a class.

/** One offered swap, as the interpreter's replace nodes carry it. */
export interface PowerSwapOffer {
  /** "$$CLASS,at-will,7" — the usage word and the level of the powers offered. */
  powerswap: string;
  /** The replace node's Level attr (the character level the swap is gained at). */
  level?: number;
}

/** Parse "$$CLASS,encounter,13" → { usage: 'Encounter', level: 13 }. */
export function parsePowerswap(powerswap: string): { usage: string; level: number } | null {
  const parts = powerswap.split(',').map(s => s.trim());
  if (parts.length < 3) return null;
  const level = parseInt(parts[2], 10);
  if (isNaN(level)) return null;
  const raw = parts[1].toLowerCase();
  const usage = /at.?will/.test(raw) ? 'At-Will'
    : raw === 'encounter' ? 'Encounter'
    : raw === 'daily' ? 'Daily'
    : raw === 'utility' ? 'Utility'
    : parts[1].charAt(0).toUpperCase() + parts[1].slice(1);
  return { usage, level };
}

/**
 * The effective pick level of every slot of one usage, after the class's own
 * replacement schedule. `slots` are that usage's earned slot levels in
 * display order; `offers` are the interpreter's replace nodes (any usage —
 * the others are ignored). Each offer at or below the character's level is
 * applied in level order to the slot whose current level is lowest (ties: the
 * earlier slot) — the same reading the static table encodes for Encounter
 * (1→13, 3→17, 7→23, 13→27) and Daily (1→15, 5→19, 9→25, 15→29), and for a
 * psion's at-wills (1, 1, 3 → 17, 23, 27 at level 30). A usage with no offer
 * in the data falls back to the static table per slot.
 */
export function effectiveSlotLevelsFromSchedule(
  usage: string,
  slots: number[],
  offers: PowerSwapOffer[],
  characterLevel: number,
): number[] {
  const mine = offers
    .map(o => ({ parsed: parsePowerswap(o.powerswap), gainedAt: o.level }))
    .filter(o => o.parsed && o.parsed.usage.toLowerCase() === usage.toLowerCase())
    .map(o => ({ level: o.parsed!.level, gainedAt: o.gainedAt ?? o.parsed!.level }))
    .filter(o => o.gainedAt <= characterLevel)
    .sort((a, b) => a.level - b.level);
  if (mine.length === 0) return slots.map(s => getEffectiveSlotLevel(usage, s, characterLevel));
  const out = [...slots];
  // The same offer may be read twice (a class root and a build option both
  // carrying the Level entry) — one swap per distinct level.
  const seen = new Set<number>();
  for (const o of mine) {
    if (seen.has(o.level)) continue;
    seen.add(o.level);
    let idx = -1;
    for (let i = 0; i < out.length; i++) {
      if (out[i] >= o.level) continue;
      if (idx === -1 || out[i] < out[idx]) idx = i;
    }
    if (idx >= 0) out[idx] = o.level;
  }
  return out;
}

/** One slot's effective level from the schedule (see effectiveSlotLevelsFromSchedule). */
export function effectiveSlotLevelFromSchedule(
  usage: string,
  slots: number[],
  slotIndex: number,
  offers: PowerSwapOffer[],
  characterLevel: number,
): number {
  const levels = effectiveSlotLevelsFromSchedule(usage, slots, offers, characterLevel);
  return levels[slotIndex] ?? slots[slotIndex] ?? 1;
}
