/**
 * D&D 4e Monster Math Engine
 *
 * Auto-calculates monster stats using MM3-updated formulas.
 * All functions are pure — no side effects, no store dependencies.
 *
 * Primary references:
 * - DMG p.184-185 (original monster math)
 * - MM3 / Dark Sun / DMG2 (updated "new math" damage values)
 * - Sly Flourish's monster math tables
 */

import type {
  MonsterRole, MonsterGroupRole, MonsterPowerUsage,
} from '@heroic4e/shared';

// ── Ability Modifier ────────────────────────────────────────────────────────

export function abilityMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

/**
 * The number a monster statblock prints beside an ability score: the modifier PLUS
 * half the monster's level, because that is what its checks roll. The compendium's
 * own Ogre Savage (level 8) reads "Str 21 (+9)" and "Int 4 (+1)"; the bare modifier
 * (+5, −3) is a character sheet's number, not the book's.
 */
export function statblockAbilityMod(score: number, level: number): number {
  const half = Number.isFinite(level) && level > 0 ? Math.floor(level / 2) : 0;
  return abilityMod(score) + half;
}

// ── Hit Points ──────────────────────────────────────────────────────────────

/**
 * Calculate monster HP using MM3-updated formulas.
 * HP = base + (level * perLevel) + Con score
 * Elite = 2x, Solo = 4x (5x at level 1)
 */
export function calculateHP(
  level: number,
  role: MonsterRole,
  groupRole: MonsterGroupRole,
  con: number,
): number {
  if (groupRole === 'minion') return 1; // Minions always have 1 HP

  // 0.8.362 (telemetry): a compendium monster printed with "No Role" (Human Gang Member, FRCG) has none of the six
  // roles. It is given the middle numbers (a skirmisher's 8 a level), never NaN.
  const perLevel = HP_PER_LEVEL[role] ?? HP_PER_LEVEL.skirmisher;
  const base = HP_BASE[role] ?? HP_BASE.skirmisher;
  let hp = base + (level * perLevel) + con;

  switch (groupRole) {
    case 'elite': hp = Math.floor(hp * 2); break;
    case 'solo':  hp = Math.floor(hp * (level === 1 ? 5 : 4)); break;
  }

  return hp;
}

const HP_BASE: Record<MonsterRole, number> = {
  brute: 10,
  soldier: 8,
  skirmisher: 8,
  controller: 8,
  lurker: 8,
  artillery: 6,
};

const HP_PER_LEVEL: Record<MonsterRole, number> = {
  brute: 10,
  soldier: 8,
  skirmisher: 8,
  controller: 8,
  lurker: 8,
  artillery: 6,
};

// ── Armor Class ─────────────────────────────────────────────────────────────

/**
 * Calculate AC. Base = 14 + level.
 * Soldier/Brute: +2, Artillery: -2
 */
export function calculateAC(level: number, role: MonsterRole): number {
  let ac = 14 + level;
  switch (role) {
    case 'soldier': ac += 2; break;
    case 'brute':   ac += 0; break; // Brutes have normal AC but more HP
    case 'artillery': ac -= 2; break;
  }
  return ac;
}

// ── NADs (Non-AC Defenses) ──────────────────────────────────────────────────

/**
 * Calculate a NAD (Fortitude, Reflex, or Will).
 * Base = 12 + level. Primary defense: +2, Tertiary: -2
 */
export function calculateNAD(level: number, tier: 'primary' | 'secondary' | 'tertiary'): number {
  let defense = 12 + level;
  switch (tier) {
    case 'primary':   defense += 2; break;
    case 'secondary': defense += 0; break;
    case 'tertiary':  defense -= 2; break;
  }
  return defense;
}

/** Get recommended defense tiers by role. Returns [Fort tier, Ref tier, Will tier]. */
export function getDefenseTiers(role: MonsterRole): ['primary' | 'secondary' | 'tertiary', 'primary' | 'secondary' | 'tertiary', 'primary' | 'secondary' | 'tertiary'] {
  switch (role) {
    case 'brute':      return ['primary', 'tertiary', 'secondary'];
    case 'soldier':    return ['primary', 'secondary', 'tertiary'];
    case 'artillery':  return ['tertiary', 'secondary', 'primary'];
    case 'controller': return ['secondary', 'tertiary', 'primary'];
    case 'lurker':     return ['secondary', 'primary', 'tertiary'];
    case 'skirmisher': return ['secondary', 'primary', 'tertiary'];
    // 0.8.362 (telemetry — "l is not a function or its return value is not iterable", six reports from the Monster
    // Builder on 0.8.361): a monster printed with "No Role" fell through this switch, the caller destructured
    // `undefined`, and the preview crashed. No role: no defense is favoured.
    default:           return ['secondary', 'secondary', 'secondary'];
  }
}

export function calculateDefenses(level: number, role: MonsterRole): {
  fortitude: number; reflex: number; will: number;
} {
  const [fortTier, refTier, willTier] = getDefenseTiers(role);
  return {
    fortitude: calculateNAD(level, fortTier),
    reflex:    calculateNAD(level, refTier),
    will:      calculateNAD(level, willTier),
  };
}

// ── Attack Bonus ────────────────────────────────────────────────────────────

/**
 * Calculate attack bonus. Base = level + 5.
 * Brute: +2 to-hit (lower damage), Artillery: -1 (higher damage)
 */
export function calculateAttackBonus(level: number, role: MonsterRole): number {
  let bonus = level + 5;
  switch (role) {
    case 'brute':     bonus += 2; break;
    case 'artillery': bonus -= 1; break;
  }
  return bonus;
}

// ── Damage ──────────────────────────────────────────────────────────────────

/**
 * Get recommended damage expression for a power at the given level.
 * Uses MM3 "new math" damage tables.
 */
export function calculateDamage(
  level: number,
  role: MonsterRole,
  usage: MonsterPowerUsage,
): string {
  const clampedLevel = Math.max(1, Math.min(40, level));
  const entry = DAMAGE_BY_LEVEL[clampedLevel];
  if (!entry) return '1d6';

  // Role adjustments
  let tier: 'low' | 'medium' | 'high' = 'medium';
  switch (role) {
    case 'brute':     tier = 'high'; break;
    case 'artillery': tier = 'high'; break;
    case 'soldier':   tier = 'low'; break;
    case 'controller': tier = 'low'; break;
    default:          tier = 'medium'; break;
  }

  const baseDamage = entry[tier];

  // Usage multiplier (applied as text hint, not math — DM decides)
  switch (usage) {
    case 'encounter': return `${baseDamage} (encounter: ~1.5x)`;
    case 'recharge':  return `${baseDamage} (recharge: ~1.25x)`;
    case 'daily':     return `${baseDamage} (daily: ~2x)`;
    default:          return baseDamage;
  }
}

/** Fixed MM3 damage for a minion's attack: 4 at level 1, +1 per two levels. */
export function calculateMinionDamage(level: number): string {
  return String(4 + Math.floor(level / 2));
}

/**
 * MM3-updated damage expressions by level.
 * Low = soldier/controller, Medium = skirmisher/lurker, High = brute/artillery
 */
export const DAMAGE_BY_LEVEL: Record<number, { low: string; medium: string; high: string }> = {
  1:  { low: '1d6 + 3',  medium: '1d8 + 3',  high: '1d10 + 3' },
  2:  { low: '1d6 + 4',  medium: '1d8 + 4',  high: '1d10 + 4' },
  3:  { low: '1d6 + 4',  medium: '1d8 + 5',  high: '1d12 + 4' },
  4:  { low: '1d8 + 4',  medium: '1d10 + 4', high: '2d6 + 4' },
  5:  { low: '1d8 + 5',  medium: '1d10 + 5', high: '2d6 + 5' },
  6:  { low: '1d8 + 5',  medium: '1d10 + 6', high: '2d8 + 4' },
  7:  { low: '1d10 + 5', medium: '2d6 + 5',  high: '2d8 + 5' },
  8:  { low: '1d10 + 6', medium: '2d6 + 6',  high: '2d8 + 6' },
  9:  { low: '1d10 + 6', medium: '2d8 + 4',  high: '2d10 + 5' },
  10: { low: '2d6 + 5',  medium: '2d8 + 5',  high: '2d10 + 6' },
  11: { low: '2d6 + 6',  medium: '2d8 + 6',  high: '3d8 + 5' },
  12: { low: '2d6 + 7',  medium: '2d8 + 7',  high: '3d8 + 6' },
  13: { low: '2d8 + 5',  medium: '2d10 + 5', high: '3d8 + 7' },
  14: { low: '2d8 + 6',  medium: '2d10 + 6', high: '3d10 + 5' },
  15: { low: '2d8 + 7',  medium: '2d10 + 7', high: '3d10 + 6' },
  16: { low: '2d8 + 7',  medium: '3d8 + 5',  high: '3d10 + 7' },
  17: { low: '2d10 + 6', medium: '3d8 + 6',  high: '4d8 + 6' },
  18: { low: '2d10 + 7', medium: '3d8 + 7',  high: '4d8 + 7' },
  19: { low: '2d10 + 7', medium: '3d8 + 8',  high: '4d8 + 8' },
  20: { low: '3d8 + 6',  medium: '3d10 + 5', high: '4d10 + 5' },
  21: { low: '3d8 + 7',  medium: '3d10 + 6', high: '4d10 + 6' },
  22: { low: '3d8 + 8',  medium: '3d10 + 7', high: '4d10 + 7' },
  23: { low: '3d8 + 8',  medium: '3d10 + 8', high: '4d10 + 8' },
  24: { low: '3d10 + 6', medium: '4d8 + 6',  high: '4d12 + 6' },
  25: { low: '3d10 + 7', medium: '4d8 + 7',  high: '4d12 + 7' },
  26: { low: '3d10 + 8', medium: '4d8 + 8',  high: '5d10 + 6' },
  27: { low: '3d10 + 8', medium: '4d8 + 9',  high: '5d10 + 7' },
  28: { low: '4d8 + 7',  medium: '4d10 + 6', high: '5d10 + 8' },
  29: { low: '4d8 + 8',  medium: '4d10 + 7', high: '5d10 + 9' },
  30: { low: '4d8 + 9',  medium: '4d10 + 8', high: '5d12 + 7' },
  31: { low: '4d8 + 9',  medium: '4d10 + 9', high: '5d12 + 8' },
  32: { low: '4d10 + 7', medium: '4d12 + 6', high: '6d10 + 7' },
  33: { low: '4d10 + 8', medium: '4d12 + 7', high: '6d10 + 8' },
  34: { low: '4d10 + 9', medium: '4d12 + 8', high: '6d10 + 9' },
  35: { low: '4d10 + 9', medium: '5d10 + 7', high: '6d10 + 10' },
  36: { low: '4d12 + 7', medium: '5d10 + 8', high: '6d12 + 7' },
  37: { low: '4d12 + 8', medium: '5d10 + 9', high: '6d12 + 8' },
  38: { low: '4d12 + 9', medium: '5d10 + 10', high: '6d12 + 9' },
  39: { low: '5d10 + 8', medium: '5d12 + 7', high: '7d10 + 9' },
  40: { low: '5d10 + 9', medium: '5d12 + 8', high: '7d10 + 10' },
};

// ── Initiative ──────────────────────────────────────────────────────────────

export function calculateInitiative(level: number, dexMod: number): number {
  return Math.floor(level / 2) + dexMod;
}

// ── Saving Throws ───────────────────────────────────────────────────────────

export function calculateSavingThrows(groupRole: MonsterGroupRole): number {
  switch (groupRole) {
    case 'elite': return 2;
    case 'solo':  return 5;
    default:      return 0;
  }
}

// ── Action Points ───────────────────────────────────────────────────────────

export function calculateActionPoints(groupRole: MonsterGroupRole): number {
  switch (groupRole) {
    case 'elite': return 1;
    case 'solo':  return 2;
    default:      return 0;
  }
}

// ── XP ──────────────────────────────────────────────────────────────────────

/**
 * XP by level and group role (DMG p.120, updated).
 */
export function calculateXP(level: number, groupRole: MonsterGroupRole): number {
  const clampedLevel = Math.max(1, Math.min(40, level));
  const base = XP_BY_LEVEL[clampedLevel];
  if (!base) return 0;

  switch (groupRole) {
    case 'minion':   return Math.round(base / 4);
    case 'standard': return base;
    case 'elite':    return base * 2;
    case 'solo':     return base * 5;
  }
}

/** XP for a standard monster at each level. */
export const XP_BY_LEVEL: Record<number, number> = {
  1: 100,   2: 125,   3: 150,   4: 175,   5: 200,
  6: 250,   7: 300,   8: 350,   9: 400,   10: 500,
  11: 600,  12: 700,  13: 800,  14: 1000,  15: 1200,
  16: 1400, 17: 1600, 18: 2000, 19: 2400,  20: 2800,
  21: 3200, 22: 4150, 23: 5100, 24: 6050,  25: 7000,
  26: 9000, 27: 11000, 28: 13000, 29: 15000, 30: 19000,
  31: 23000, 32: 27000, 33: 31000, 34: 35000, 35: 41000,
  36: 47000, 37: 53000, 38: 59000, 39: 65000, 40: 71000,
};

// ── Perception ──────────────────────────────────────────────────────────────

export function calculatePerception(level: number, wisMod: number): number {
  return 10 + Math.floor(level / 2) + wisMod;
}

// ── Complete Auto-Calculation ────────────────────────────────────────────────

/**
 * Calculate all auto-generated stats for a monster.
 * Returns the values that would fill in the Monster interface.
 */
export function autoCalculateStats(
  level: number,
  role: MonsterRole,
  groupRole: MonsterGroupRole,
  abilities: import('@heroic4e/shared').MonsterAbilityScores,
): {
  hp: number;
  bloodiedValue: number;
  ac: number;
  fortitude: number;
  reflex: number;
  will: number;
  initiative: number;
  actionPoints: number;
  savingThrows: number;
  xp: number;
  perception: number;
} {
  const hp = calculateHP(level, role, groupRole, abilities.con);
  const defenses = calculateDefenses(level, role);
  return {
    hp,
    bloodiedValue: Math.floor(hp / 2),
    ac: calculateAC(level, role),
    fortitude: defenses.fortitude,
    reflex: defenses.reflex,
    will: defenses.will,
    initiative: calculateInitiative(level, abilityMod(abilities.dex)),
    actionPoints: calculateActionPoints(groupRole),
    savingThrows: calculateSavingThrows(groupRole),
    xp: calculateXP(level, groupRole),
    perception: calculatePerception(level, abilityMod(abilities.wis)),
  };
}
