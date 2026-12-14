/**
 * Skill total calculations with typed bonus stacking.
 *
 * Ported from:
 * - packages/client/src/components/builder/BuilderSkills.vue (lines 19-43)
 * - packages/client/src/stores/builder.ts (lines 401-445)
 *
 * Formula: ability mod + half-level + (trained ? 5 : 0) + typed bonuses
 */

import type { AbilityScores, TypedBonus, ResolvedBonuses } from './types.js';
import { SKILL_ABILITY_MAP, SKILL_TRAINING_BONUS, ALL_SKILLS } from './constants.js';
import { modifier, halfLevel } from './abilities.js';
import { resolveTypedBonuses } from './bonusStacking.js';

export interface SkillTotalResult {
  /** Final skill modifier. */
  total: number;
  /** Human-readable breakdown. */
  breakdown: string;
  /** Bonus resolution details for advanced display. */
  resolved: ResolvedBonuses;
}

/**
 * Calculate the total modifier for a single skill.
 */
export function calculateSkillTotal(params: {
  skill: string;
  abilities: AbilityScores;
  level: number;
  trained: boolean;
  /** All typed bonuses for this skill (racial, background, feat, item, etc.). */
  bonuses?: TypedBonus[];
}): SkillTotalResult {
  const { skill, abilities, level, trained, bonuses = [] } = params;

  const abilityKey = SKILL_ABILITY_MAP[skill];
  if (!abilityKey) {
    return { total: 0, breakdown: `Unknown skill: ${skill}`, resolved: { total: 0, active: [], suppressed: [] } };
  }

  const abilityMod = modifier(abilities[abilityKey]);
  const hl = halfLevel(level);
  const trainedBonus = trained ? SKILL_TRAINING_BONUS : 0;

  const resolved = resolveTypedBonuses(bonuses);

  const total = abilityMod + hl + trainedBonus + resolved.total;

  // Build breakdown string
  const parts = [`${abilityMod} ${abilityKey}`, `+${hl} half-level`];
  if (trained) parts.push(`+${SKILL_TRAINING_BONUS} trained`);
  if (resolved.total !== 0) {
    for (const b of resolved.active) {
      const sign = b.value >= 0 ? '+' : '';
      parts.push(`${sign}${b.value} ${b.source}`);
    }
  }

  return {
    total,
    breakdown: parts.join(', '),
    resolved,
  };
}

/**
 * Calculate all 17 skill totals at once.
 */
export function calculateAllSkills(params: {
  abilities: AbilityScores;
  level: number;
  trainedSkills: Set<string>;
  /** Bonuses keyed by skill name. */
  bonusesBySkill?: Record<string, TypedBonus[]>;
}): Record<string, SkillTotalResult> {
  const results: Record<string, SkillTotalResult> = {};
  for (const skill of ALL_SKILLS) {
    results[skill] = calculateSkillTotal({
      skill,
      abilities: params.abilities,
      level: params.level,
      trained: params.trainedSkills.has(skill),
      bonuses: params.bonusesBySkill?.[skill],
    });
  }
  return results;
}

/**
 * Compile the full set of trained skills from all sources.
 */
export function getAllTrainedSkills(params: {
  /** Auto-trained by class (e.g., Rogue always gets Stealth + Thievery). */
  autoTrained: string[];
  /** Trained via background benefit. */
  backgroundTrained: string[];
  /** Player-chosen trained skills. */
  userChosen: string[];
  /** Trained via feat (e.g., Skill Training feat). */
  featGranted: string[];
  /** Trained via theme features. */
  themeGranted?: string[];
}): string[] {
  const all = new Set<string>();
  for (const s of params.autoTrained) all.add(s);
  for (const s of params.backgroundTrained) all.add(s);
  for (const s of params.userChosen) all.add(s);
  for (const s of params.featGranted) all.add(s);
  if (params.themeGranted) {
    for (const s of params.themeGranted) all.add(s);
  }
  return Array.from(all);
}

/**
 * Check if a skill is a class skill for the given class.
 */
export function isClassSkill(skill: string, classSkills: string[]): boolean {
  return classSkills.includes(skill);
}

/**
 * Get the governing ability for a skill.
 */
export function getSkillAbility(skill: string): string | undefined {
  return SKILL_ABILITY_MAP[skill];
}

// ── Armor check penalty (PHB 212) ───────────────────────────
// Armor and shields with a Check value penalize STR-, DEX-, and CON-based
// skill checks. Penalties are untyped and stack (armor + shield).

const ACP_ABILITIES = new Set(['Str', 'Dex', 'Con']);

/** Whether a skill's checks take armor check penalty. */
export function skillTakesArmorPenalty(skill: string): boolean {
  const ability = SKILL_ABILITY_MAP[skill];
  return !!ability && ACP_ABILITIES.has(ability);
}

/** Total armor check penalty from equipped items (≤ 0). Sums the Check
 *  values of everything worn that has one — armor plus shield. */
export function totalArmorCheckPenalty(
  items: Array<{ equippedSlot?: string; checkPenalty?: number; armorCategory?: string; armorType?: string; name?: string }>,
  /** 0.8.339 (l5KIqZfT — Armor Finesse: "You ignore the check penalty for wearing armor"): the armor types
   *  whose penalty a feat zeroes, lowercase ("hide", "chain", "scale", "plate") — the feat's `Armor Penalty` statadds
   *  carry the type as the bonus type with value 0 (`armorFinesseTypes`). The shield's penalty is never armor's. */
  zeroedArmorTypes?: ReadonlySet<string>,
): number {
  let total = 0;
  for (const it of items) {
    if (!it.equippedSlot || typeof it.checkPenalty !== 'number') continue;
    if (it.equippedSlot === 'armor' && zeroedArmorTypes?.size && zeroedArmorTypes.has(armorTypeWordOf(it))) continue;
    if (it.equippedSlot === 'armor' || it.equippedSlot === 'shield') total += it.checkPenalty;
  }
  return Math.min(0, total);
}

/** The armor's type word, lowercase: its category ("Plate"), its type, or the word in its name ("Battleforged Plate Armor"). */
function armorTypeWordOf(it: { armorCategory?: string; armorType?: string; name?: string }): string {
  const known = ['cloth', 'leather', 'hide', 'chain', 'chainmail', 'scale', 'plate'];
  for (const raw of [it.armorCategory, it.armorType]) {
    const w = (raw ?? '').trim().toLowerCase();
    if (w === 'chainmail') return 'chain';
    if (known.includes(w)) return w;
  }
  const inName = known.find(k => new RegExp(`\\b${k}\\b`, 'i').test(it.name ?? ''));
  return inName === 'chainmail' ? 'chain' : inName ?? '';
}

/** 0.8.339: the armor types a feat's `Armor Penalty` statadds zero (Armor Finesse's four), from the context's typed bonuses. */
export function armorFinesseTypes(bonuses: ReadonlyArray<{ value: number; type: string }> | undefined): Set<string> {
  const out = new Set<string>();
  for (const b of bonuses ?? []) if (b.value === 0 && typeof b.type === 'string') { const t = b.type.toLowerCase(); out.add(t === 'chainmail' ? 'chain' : t); }
  return out;
}

/** Total armor speed penalty from equipped armor (≤ 0). */
export function totalArmorSpeedPenalty(
  items: Array<{ equippedSlot?: string; speedPenalty?: number }>,
): number {
  let total = 0;
  for (const it of items) {
    if (it.equippedSlot === 'armor' && typeof it.speedPenalty === 'number') total += it.speedPenalty;
  }
  return Math.min(0, total);
}

/** Resolve the armor speed penalty against Armor-typed Speed bonuses.
 *  CB models penalty-negating feats (Heavy Armor Agility) as an Armor-typed
 *  Speed statadd of 0 gated on wearing:armor:heavy — same-slot stacking
 *  takes the better value, so the 0 supersedes the armor's −1. Callers pass
 *  the post-revalidation Speed bonus pool (failed wearing conditions are
 *  already stripped). */
export function armorSpeedPenaltyWithOverride(
  penalty: number,
  speedBonuses: Array<{ type?: string | null; value: number }> | undefined | null,
): number {
  if (!speedBonuses || penalty >= 0) return penalty;
  let best: number | null = null;
  for (const b of speedBonuses) {
    if ((b.type ?? '').toLowerCase() !== 'armor') continue;
    if (best === null || b.value > best) best = b.value;
  }
  return best === null ? penalty : Math.max(penalty, Math.min(0, best));
}
