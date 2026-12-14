/**
 * Hybrid class rules engine.
 *
 * Hybrid characters use a DEDICATED rules engine, not a simple merge:
 * - HP: floor(average of both classes' base) + Con + floor(avg per-level) * (level - 1)
 * - Surges: floor(average of both classes' surge base) + Con mod
 * - Proficiencies (PHB3 p.135): WEAPONS and implements are combined (union);
 *   ARMOR (including shields — the book's fighter/rogue example keeps
 *   "cloth armor and leather armor only") is the INTERSECTION of both
 *   classes. Hybrid Talent armor options are how a hybrid gets the better
 *   class's armor back.
 * - Defense bonuses: take the BETTER bonus per defense (not additive)
 * - At-wills: 1 from each class (2 total, 3 for Human with +1 from either)
 * - Encounter/Daily/Utility: choose from EITHER class list, but with 2+
 *   powers in one category at least one must come from each class
 * - Hybrid talents: each class offers a reduced class feature via talent feat
 * - Some combinations are illegal
 */

import type {
  HybridClassInfo, HybridTalent, ValidationIssue, BuilderMode,
} from './types.js';
import { ILLEGAL_HYBRID_PAIRS } from './constants.js';
import { modifier } from './abilities.js';

// ── Combination Legality ───────────────────────────────────────

/**
 * Check if two classes can be combined as a hybrid.
 */
export function isLegalHybridCombination(
  class1: string,
  class2: string,
): { legal: boolean; reason?: string } {
  // Can't hybrid with yourself
  if (class1.toLowerCase() === class2.toLowerCase()) {
    return { legal: false, reason: 'Cannot hybrid a class with itself' };
  }

  // Check illegal pairs (both directions)
  for (const [a, b] of ILLEGAL_HYBRID_PAIRS) {
    if (
      (a.toLowerCase() === class1.toLowerCase() && b.toLowerCase() === class2.toLowerCase()) ||
      (a.toLowerCase() === class2.toLowerCase() && b.toLowerCase() === class1.toLowerCase())
    ) {
      return { legal: false, reason: `${class1} and ${class2} cannot be combined as a hybrid` };
    }
  }

  return { legal: true };
}

// ── HP and Surges ──────────────────────────────────────────────

/** Calculate hybrid HP (averaged base and per-level). */
export function calculateHybridHP(
  class1: { hpBase: number; hpPerLevel: number },
  class2: { hpBase: number; hpPerLevel: number },
  conScore: number,
  level: number,
): number {
  const avgBase = Math.floor((class1.hpBase + class2.hpBase) / 2);
  const avgPerLevel = Math.floor((class1.hpPerLevel + class2.hpPerLevel) / 2);
  return avgBase + conScore + (avgPerLevel * (level - 1));
}

/** Calculate hybrid surges (averaged surge base). */
export function calculateHybridSurges(
  class1SurgeBase: number,
  class2SurgeBase: number,
  conScore: number,
): number {
  const avgBase = Math.floor((class1SurgeBase + class2SurgeBase) / 2);
  return avgBase + modifier(conScore);
}

// ── Proficiencies ──────────────────────────────────────────────

/** Merge proficiencies from both classes: weapons/implements are the union,
 *  armor is the intersection (PHB3 p.135). */
export function getHybridProficiencies(
  class1: { armorProf: string[]; weaponProf: string[]; implements: string[] },
  class2: { armorProf: string[]; weaponProf: string[]; implements: string[] },
): { armor: string[]; weapons: string[]; implements: string[] } {
  const armor2 = new Set(class2.armorProf);
  return {
    armor: class1.armorProf.filter(a => armor2.has(a)),
    weapons: [...new Set([...class1.weaponProf, ...class2.weaponProf])],
    implements: [...new Set([...class1.implements, ...class2.implements])],
  };
}

/** Grant-target pattern for armor/shield proficiencies in the CB data —
 *  both the ID form (ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CLOTH))
 *  and the plain-name form ("Shield Proficiency (Light)"). */
const ARMOR_PROF_GRANT = /(_PROFICIENCY_(ARMOR|SHIELD)_PROFICIENCY_|^(Armor|Shield) Proficiency \()/;

/** Minimal entry shape the intersection walker needs. */
export interface HybridProfEntry {
  internalId: string;
  rules?: Array<{ tag: string; attrs?: Record<string, string | undefined> }>;
}

/**
 * PHB3 p.135: "You start with only the armor proficiencies that are
 * possessed by both of your classes." The CB data grants each hybrid class
 * entry its OWN full armor list (via its ID_INTERNAL_GRANTS_HYBRID_* chain),
 * which evaluated to the union. Call this right after both hybrid class
 * entries (and their chains) evaluate — BEFORE feats and Hybrid Talent
 * options, which legitimately re-grant the better armor — to strip armor
 * and shield proficiencies not shared by both classes.
 *
 * Used by all three pipelines (builder recompute, golden, parity) — the
 * finalize-order rule applies.
 */
export function applyHybridArmorIntersection(
  ctx: { grantedIds: Set<string>; grantedNames: Set<string> },
  hybridClassIds: string[],
  entryLookup: (id: string) => HybridProfEntry | undefined,
  resolveName?: (id: string) => string | undefined,
): void {
  if (hybridClassIds.length !== 2) return;

  const armorProfsOf = (rootId: string): Set<string> => {
    const out = new Set<string>();
    const visit = (id: string, depth: number): void => {
      if (depth > 4) return;
      const entry = entryLookup(id);
      for (const rule of entry?.rules ?? []) {
        if (rule.tag !== 'grant') continue;
        const target = rule.attrs?.name ?? '';
        if (ARMOR_PROF_GRANT.test(target)) out.add(target);
        else if (target.startsWith('ID_INTERNAL_GRANTS_')) visit(target, depth + 1);
      }
    };
    visit(rootId, 0);
    return out;
  };

  const [a, b] = hybridClassIds.map(armorProfsOf);
  for (const prof of new Set([...a, ...b])) {
    if (a.has(prof) && b.has(prof)) continue;
    ctx.grantedIds.delete(prof);
    ctx.grantedNames.delete(prof);
    const resolved = resolveName?.(prof);
    if (resolved) ctx.grantedNames.delete(resolved);
  }
}

// ── Defense Bonuses ────────────────────────────────────────────

/** Take the better defense bonus per defense (not additive). */
export function getHybridDefenseBonuses(
  class1Bonuses: Record<string, number>,
  class2Bonuses: Record<string, number>,
): Record<string, number> {
  const allKeys = new Set([...Object.keys(class1Bonuses), ...Object.keys(class2Bonuses)]);
  const result: Record<string, number> = {};
  for (const key of allKeys) {
    result[key] = Math.max(class1Bonuses[key] || 0, class2Bonuses[key] || 0);
  }
  return result;
}

// ── At-Will Distribution ───────────────────────────────────────

export interface HybridPowerInfo {
  id: string;
  className: string | null;
  powerUsage: string | null;
}

/**
 * Validate that at-will powers are distributed correctly across hybrid classes.
 * Rule: 1 at-will from each class. Human gets +1 from either.
 */
export function validateHybridAtWills(
  selectedAtWills: HybridPowerInfo[],
  class1Name: string,
  class2Name: string,
  isHuman: boolean,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  const fromClass1 = selectedAtWills.filter(
    p => p.className?.toLowerCase() === class1Name.toLowerCase()
  );
  const fromClass2 = selectedAtWills.filter(
    p => p.className?.toLowerCase() === class2Name.toLowerCase()
  );
  const fromOther = selectedAtWills.filter(
    p => p.className
      && p.className.toLowerCase() !== class1Name.toLowerCase()
      && p.className.toLowerCase() !== class2Name.toLowerCase()
  );

  const expectedTotal = isHuman ? 3 : 2;

  if (fromClass1.length < 1) {
    issues.push({
      id: 'hybrid-atwill-missing-class1',
      severity: 'error',
      category: 'hybrid',
      message: `Must select at least 1 at-will from ${class1Name}`,
      detail: `Hybrid characters must have exactly 1 at-will from each class.`,
      step: 'powers',
      overridable: false,
    });
  }

  if (fromClass2.length < 1) {
    issues.push({
      id: 'hybrid-atwill-missing-class2',
      severity: 'error',
      category: 'hybrid',
      message: `Must select at least 1 at-will from ${class2Name}`,
      detail: `Hybrid characters must have exactly 1 at-will from each class.`,
      step: 'powers',
      overridable: false,
    });
  }

  if (!isHuman && (fromClass1.length > 1 || fromClass2.length > 1)) {
    issues.push({
      id: 'hybrid-atwill-too-many-from-one-class',
      severity: 'error',
      category: 'hybrid',
      message: `Non-Human hybrids must have exactly 1 at-will from each class`,
      detail: `You have ${fromClass1.length} from ${class1Name} and ${fromClass2.length} from ${class2Name}. Non-Human hybrids get exactly 1 from each.`,
      step: 'powers',
      overridable: false,
    });
  }

  if (isHuman && selectedAtWills.length > expectedTotal) {
    issues.push({
      id: 'hybrid-atwill-human-excess',
      severity: 'error',
      category: 'hybrid',
      message: `Human hybrids get 3 at-wills total (1 each + 1 from either)`,
      step: 'powers',
      overridable: false,
    });
  }

  if (fromOther.length > 0) {
    issues.push({
      id: 'hybrid-atwill-wrong-class',
      severity: 'error',
      category: 'hybrid',
      message: `At-will powers must be from ${class1Name} or ${class2Name}`,
      detail: `Found at-will(s) from: ${fromOther.map(p => p.className).join(', ')}`,
      step: 'powers',
      overridable: false,
    });
  }

  return issues;
}

// ── Full Hybrid Power Distribution Validation ──────────────────

/**
 * Validate the entire power distribution for a hybrid character.
 * At-wills must be split; encounter/daily/utility can be from either class.
 * This runs after every power replacement or retrain to catch broken legality.
 */
export function validateHybridPowerDistribution(
  selectedPowers: HybridPowerInfo[],
  class1Name: string,
  class2Name: string,
  isHuman: boolean,
): ValidationIssue[] {
  // Only validate at-will distribution — encounter/daily/utility are free
  const atWills = selectedPowers.filter(p => p.powerUsage === 'At-Will');
  return validateHybridAtWills(atWills, class1Name, class2Name, isHuman);
}

// ── Soft Warnings ──────────────────────────────────────────────

/**
 * Generate soft warnings for legal but potentially confusing hybrid combos.
 * These are informational, not blocking.
 */
export function getHybridWarnings(
  class1Name: string,
  class2Name: string,
  mode: BuilderMode,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (mode === 'basic') {
    issues.push({
      id: 'hybrid-complexity-warning',
      severity: 'info',
      category: 'hybrid',
      message: `Hybrid ${class1Name}|${class2Name} is an advanced option`,
      detail: `Hybrid characters combine two classes and require careful power selection. Consider using a standard class build if you're new to 4e.`,
      step: 'class',
      overridable: false,
    });
  }

  return issues;
}

// ── Hybrid Talent Validation ───────────────────────────────────

/**
 * Validate that hybrid talents are from the character's hybrid classes.
 */
export function validateHybridTalents(
  selectedTalentNames: string[],
  class1Talents: HybridTalent[],
  class2Talents: HybridTalent[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const validNames = new Set([
    ...class1Talents.map(t => t.name),
    ...class2Talents.map(t => t.name),
  ]);

  for (const name of selectedTalentNames) {
    if (!validNames.has(name)) {
      issues.push({
        id: `hybrid-talent-invalid-${name}`,
        severity: 'error',
        category: 'hybrid',
        message: `"${name}" is not a valid hybrid talent for this combination`,
        step: 'feats',
        overridable: false,
      });
    }
  }

  return issues;
}
