/**
 * Prerequisite evaluator — checks feat/power prerequisites against
 * the character's current state.
 *
 * Parses the `prereqs` field from entries and evaluates each clause
 * against the CharacterEvalContext. No hard-coded race/class name lists.
 *
 * Prereq format examples:
 *   "11th level, Dex 17"
 *   "Fighter, Combat Challenge class feature"
 *   "Trained in Stealth"
 *   "Any martial class"
 *   "Con 13 or human race"
 *   "21st level, warlock; Epic Tier"
 *   "ID_FMP_CLASS_FEATURE_395, !Warpriest"
 */

import type { CharacterEvalContext } from './types.js';
import { judgeParagonMulticlassClause } from '../rules/paragonMulticlassPrereq.js';

export interface PrereqResult {
  eligible: boolean;
  /** Individual clause results for UI display. */
  clauses: PrereqClause[];
}

export interface PrereqClause {
  text: string;
  met: boolean;
  /** 'unknown' if we can't evaluate this clause. */
  confidence: 'met' | 'unmet' | 'unknown';
}

const ABILITY_NAMES: Record<string, string> = {
  str: 'Str', strength: 'Str',
  con: 'Con', constitution: 'Con',
  dex: 'Dex', dexterity: 'Dex',
  int: 'Int', intelligence: 'Int',
  wis: 'Wis', wisdom: 'Wis',
  cha: 'Cha', charisma: 'Cha',
};

// Power source names for "any X class" prerequisites.
// Checked against ctx.grantedNames, which includes the Power Source entry name
// (e.g., "Martial", "Arcane") when the class grants it via its grants bundle.
// This is fully data-driven — a homebrew class that grants ID_FMP_POWER_SOURCE_1
// (or any custom power source) will be recognized automatically.
const POWER_SOURCE_NAMES = new Set([
  'martial', 'arcane', 'divine', 'primal', 'psionic', 'shadow',
]);

/**
 * Evaluate a prerequisite string against the character context.
 *
 * Returns eligibility and per-clause breakdown for the UI to show
 * which prerequisites are met and which aren't.
 */
export function evaluatePrereqs(
  prereqString: string | null | undefined,
  ctx: CharacterEvalContext,
): PrereqResult {
  if (!prereqString || prereqString.trim() === '') {
    return { eligible: true, clauses: [] };
  }

  // Split by semicolon first (major sections), then by comma (individual clauses)
  // Tier markers after semicolons are redundant with level checks — skip them
  const sections = prereqString.split(';').map(s => s.trim());
  const allClauses: PrereqClause[] = [];
  let eligible = true;

  for (const section of sections) {
    // Skip tier markers — already implied by level requirements
    if (/^(Heroic|Paragon|Epic)\s+Tier$/i.test(section)) continue;

    // Skip internal flags
    if (section.startsWith('~')) continue;

    // Handle "or" clauses: "Con 13 or human race" → at least one must be true
    if (section.toLowerCase().includes(' or ')) {
      const orResult = evaluateOrClause(section, ctx);
      allClauses.push(orResult);
      if (!orResult.met) eligible = false;
      continue;
    }

    // Split by comma for individual clauses
    const parts = section.split(',').map(s => s.trim()).filter(Boolean);
    for (const part of parts) {
      // Skip internal ID checks and negations for now
      if (part.startsWith('ID_') || part.startsWith('!')) continue;

      const clause = evaluateOneClause(part, ctx);
      allClauses.push(clause);
      if (!clause.met && clause.confidence !== 'unknown') {
        eligible = false;
      }
    }
  }

  return { eligible, clauses: allClauses };
}

function evaluateOrClause(text: string, ctx: CharacterEvalContext): PrereqClause {
  const parts = text.split(/\s+or\s+/i).map(s => s.trim());
  const results = parts.map(p => evaluateOneClause(p, ctx));
  const anyMet = results.some(r => r.met);
  return {
    text,
    met: anyMet,
    confidence: anyMet ? 'met' : results.every(r => r.confidence === 'unknown') ? 'unknown' : 'unmet',
  };
}

function evaluateOneClause(text: string, ctx: CharacterEvalContext): PrereqClause {
  const lower = text.toLowerCase().trim();

  // Level requirement: "11th level", "21st level"
  const levelMatch = lower.match(/^(\d+)(?:st|nd|rd|th)\s+level$/);
  if (levelMatch) {
    const reqLevel = parseInt(levelMatch[1], 10);
    return { text, met: ctx.level >= reqLevel, confidence: ctx.level >= reqLevel ? 'met' : 'unmet' };
  }

  // Ability score requirement: "Dex 17", "Con 13", "Strength 15"
  const abilityMatch = lower.match(/^(str|con|dex|int|wis|cha|strength|constitution|dexterity|intelligence|wisdom|charisma)\s+(\d+)$/);
  if (abilityMatch) {
    const key = ABILITY_NAMES[abilityMatch[1]];
    const required = parseInt(abilityMatch[2], 10);
    if (key) {
      const actual = ctx.abilities[key as keyof typeof ctx.abilities] ?? 10;
      return { text, met: actual >= required, confidence: actual >= required ? 'met' : 'unmet' };
    }
  }

  // Trained in skill: "Trained in Stealth"
  const trainedMatch = lower.match(/^trained in (.+)$/);
  if (trainedMatch) {
    const skill = trainedMatch[1].trim();
    // Check if any granted ID contains the skill training
    const skillId = `ID_INTERNAL_SKILL_TRAINING_${skill.toUpperCase().replace(/\s+/g, '_')}`;
    const met = ctx.grantedIds.has(skillId) || ctx.trainedSkills.has(skill);
    return { text, met, confidence: met ? 'met' : 'unmet' };
  }

  // 0.8.365: "paragon multiclassing as a <class>" / "in a <source> class" — the same reader the server's feat check
  // uses (rules/paragonMulticlassPrereq.ts). Not known → the old reading: a multiclass feat for that class (its
  // ID_INTERNAL_COUNTSASCLASS_<CLASS> marker) is met, anything else unknown — never blocks on its own.
  const pmcVerdict = judgeParagonMulticlassClause(lower.replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim(), {
    paragonMulticlass: ctx.paragonMulticlass,
    paragonMulticlassSource: ctx.paragonMulticlassSource,
    multiclassTargets: [...ctx.grantedIds]
      .filter(id => id.startsWith('ID_INTERNAL_COUNTSASCLASS_'))
      .map(id => id.slice('ID_INTERNAL_COUNTSASCLASS_'.length).replace(/_/g, ' ').toLowerCase()),
  });
  if (pmcVerdict) {
    if (pmcVerdict === 'met') return { text, met: true, confidence: 'met' };
    if (pmcVerdict === 'unchecked') return { text, met: false, confidence: 'unknown' };
    return { text, met: false, confidence: 'unmet' };
  }

  // "Any multiclass <class> feat" (Sorcerous Power: "Any multiclass sorcerer
  // feat, paragon multiclassing as a sorcerer"). Multiclass feats grant
  // ID_INTERNAL_COUNTSASCLASS_<CLASS>, so that marker IS the check — this
  // clause fail-closed before, which buried the feat behind the default
  // hide-ineligible filter (a user's level-30 sweep). Trailing "paragon
  // multiclassing" alternatives ride the same marker (paragon multiclass
  // grants CountsAsClass too).
  // 0.8.362 (zkYg1hhH): "Any multiclass encounter feat, Any multiclass daily feat, Any multiclass utility
  // feat" (Paragon Multiclassing, PHB p.209: the Novice, Acolyte and Adept Power feats) names a power-swap feat by the
  // usage it swaps, not a class — it was read as a class called "encounter" and never met. The swap feats' replace
  // rows carry that usage (`multiclass="Encounter"`), kept in ctx.replacements.
  const multiclassUsageMatch = lower.match(/any multiclass\s+(at-will|encounter|daily|utility)\s+feat/);
  if (multiclassUsageMatch) {
    const usage = multiclassUsageMatch[1];
    const met = (ctx.replacements ?? []).some(r => !r.retrain && String(r.multiclass ?? '').trim().toLowerCase() === usage);
    return { text, met, confidence: met ? 'met' : 'unmet' };
  }
  const multiclassFeatMatch = lower.match(/any multiclass\s+([\w' -]+?)\s+feat/);
  if (multiclassFeatMatch) {
    const cls = multiclassFeatMatch[1].trim().toUpperCase().replace(/[\s']+/g, '_');
    const met = ctx.grantedIds.has(`ID_INTERNAL_COUNTSASCLASS_${cls}`);
    return { text, met, confidence: met ? 'met' : 'unmet' };
  }

  // "Any [source] class": "any martial class", "any arcane class"
  // Data-driven: classes grant Power Source entries (e.g., "Martial") in their
  // grants bundle. A homebrew class granting the same Power Source entry works
  // automatically — no hard-coded class name lists needed.
  const anyClassMatch = lower.match(/^any\s+(\w+)\s+class$/);
  if (anyClassMatch) {
    const source = anyClassMatch[1];
    // Check if the character has this power source granted (case-insensitive)
    const sourceName = source.charAt(0).toUpperCase() + source.slice(1); // "martial" → "Martial"
    const met = ctx.grantedNames.has(sourceName);
    return { text, met, confidence: met ? 'met' : 'unmet' };
  }

  // Race check: "X race" pattern (e.g., "human race", "catfolk race").
  // No hard-coded race list — any homebrew race name matches automatically.
  const racePatternMatch = lower.match(/^(.+)\s+race$/);
  if (racePatternMatch) {
    const reqRace = racePatternMatch[1];
    const charRace = ctx.raceName?.toLowerCase() ?? '';
    // Subrace suffix rule: "Longtooth Shifter" IS a shifter (word-boundary
    // suffix, so Half-Elf never counts as Elf).
    const met = charRace === reqRace || charRace.endsWith(' ' + reqRace) ||
      ctx.grantedNames.has(reqRace.charAt(0).toUpperCase() + reqRace.slice(1));
    return { text, met, confidence: met ? 'met' : 'unmet' };
  }

  // Class check: if text exactly matches a known class or granted name
  if (ctx.className?.toLowerCase() === lower || ctx.grantedNames.has(text)) {
    return { text, met: true, confidence: 'met' };
  }

  // Check if it's a class feature reference: "Combat Challenge class feature"
  const featureMatch = lower.match(/^(.+)\s+class feature$/);
  if (featureMatch) {
    const featureName = featureMatch[1].trim();
    // Check if any granted name matches the feature
    const met = [...ctx.grantedNames].some(n =>
      n.toLowerCase() === featureName || n.toLowerCase() === text.toLowerCase()
    );
    return { text, met, confidence: met ? 'met' : 'unknown' };
  }

  // Role: "Leader role" (Spirit of Hestavar), "defender role" (Bloodknight). A class grants its Role entry
  // (ID_FMP_ROLE_*: "Defender", "Leader", "Striker", "Controller"), and a hybrid grants BOTH halves' roles, so the
  // granted names are the check — the second hybrid class's role counts as much as the first's (0.8.345, 
  // PgKT7q2vypFXucd6Ufid). 0.8.349: a multiclass feat's class role counts too — the Player's Strategy
  // Guide Multiclass and Hybrid FAQ answers "do I qualify as a character of that secondary role for the purpose of
  // meeting prerequisites?" with "Yes" — so ctx.multiclassRoles joins the granted roles.
  // A character with no role granted at all (an older homebrew class) stays 'unknown', as before.
  const roleMatch = lower.match(/^(defender|leader|striker|controller)\s+role$/);
  if (roleMatch) {
    const ROLE_NAMES = ['Defender', 'Leader', 'Striker', 'Controller'];
    const have = ROLE_NAMES.filter(r => ctx.grantedNames.has(r) || ctx.multiclassRoles?.has(r));
    if (have.length === 0) return { text, met: false, confidence: 'unknown' };
    const want = roleMatch[1].charAt(0).toUpperCase() + roleMatch[1].slice(1);
    const met = have.includes(want);
    return { text, met, confidence: met ? 'met' : 'unmet' };
  }

  // Check if it's a power reference: "X power" or "X racial power"
  const powerMatch = lower.match(/^(.+)\s+(racial\s+)?power$/);
  if (powerMatch) {
    // We can't easily check power ownership yet — mark as unknown
    return { text, met: false, confidence: 'unknown' };
  }

  // Check if it's a feat reference: "X feat"
  const featMatch = lower.match(/^(.+)\s+feat$/);
  if (featMatch) {
    const featName = featMatch[1].trim();
    const met = ctx.featNames.has(featName) || [...ctx.grantedNames].some(n =>
      n.toLowerCase() === featName
    );
    return { text, met, confidence: met ? 'met' : 'unknown' };
  }

  // Deity requirement: "must worship X"
  if (lower.startsWith('must worship')) {
    return { text, met: false, confidence: 'unknown' };
  }

  // If nothing matched, check grantedNames as a catch-all
  if (ctx.grantedNames.has(text)) {
    return { text, met: true, confidence: 'met' };
  }

  // Bare race name without the "race" suffix ("Prerequisite: Shifter" —
  // Wild Senses, Draw Out The Beast). Exact or subrace-suffix match only
  // ever CONFIRMS eligibility; a non-match still falls through to unknown.
  {
    const charRace = ctx.raceName?.toLowerCase() ?? '';
    if (charRace && (charRace === lower || charRace.endsWith(' ' + lower))) {
      return { text, met: true, confidence: 'met' };
    }
  }

  // Unknown — can't evaluate this clause
  return { text, met: false, confidence: 'unknown' };
}
