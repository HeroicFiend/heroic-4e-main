/**
 * Build validator — checks a character build for rule violations.
 * Returns structured issues categorized as errors (blocking) or warnings (informational).
 */

import { getPool } from '../db.js';

export type IssueSeverity = 'error' | 'warning';
export type IssueCategory = 'multiclass' | 'powers' | 'feats' | 'equipment' | 'identity' | 'general';

export interface ValidationIssue {
  severity: IssueSeverity;
  category: IssueCategory;
  message: string;
  detail?: string;
  step?: string; // which builder step to navigate to
}

export interface BuildSnapshot {
  level: number;
  raceName?: string;
  className?: string;
  hybridClassNames?: string[];
  selectedFeatIds?: string[];
  selectedFeatNames?: string[];
  selectedPowerIds?: string[];
  multiclassTargets?: string[];
  abilities?: Record<string, number>;
  armorProficiencies?: string[];
  weaponProficiencies?: string[];
  equippedItemIds?: string[];
  paragonPathId?: string;
  epicDestinyId?: string;
}

// Known multiclass feats that enable extra multiclassing (Versatile Master etc.)
const VERSATILE_OVERRIDE_NAMES = new Set([
  'Versatile Master',
  'Pact Initiate',
]);

// Power slots by level — mirrors build-info.ts
function getExpectedPowerSlotCount(
  level: number,
  usage: 'At-Will' | 'Encounter' | 'Daily' | 'Utility',
  isHuman: boolean,
  isEssentials: boolean,
  isPsionic: boolean,
): number {
  if (isEssentials && usage === 'At-Will') return 0; // handled as class features
  if (isPsionic && usage === 'Encounter') return 0;  // no encounter slots for psionic

  if (usage === 'At-Will') {
    return isHuman ? 3 : 2;
  }
  if (usage === 'Encounter') {
    // slots at L1, 3, 7 = 3 base + replacements at L13,17,23,27
    let count = 0;
    if (level >= 1) count++;
    if (level >= 3) count++;
    if (level >= 7) count++;
    return count;
  }
  if (usage === 'Daily') {
    // slots at L1, 5, 9
    let count = 0;
    if (level >= 1) count++;
    if (level >= 5) count++;
    if (level >= 9) count++;
    return count;
  }
  if (usage === 'Utility') {
    // slots at L2, 6, 10, 16, 22
    let count = 0;
    if (level >= 2) count++;
    if (level >= 6) count++;
    if (level >= 10) count++;
    if (level >= 16) count++;
    if (level >= 22) count++;
    return count;
  }
  return 0;
}

export async function validateBuild(build: BuildSnapshot): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = [];
  const pool = getPool();

  // ── Identity checks ─────────────────────────────────────────
  if (!build.raceName) {
    issues.push({ severity: 'error', category: 'identity', message: 'No race selected', step: 'race' });
  }
  if (!build.className) {
    issues.push({ severity: 'error', category: 'identity', message: 'No class selected', step: 'class' });
  }

  // ── Multiclass checks ────────────────────────────────────────
  const mcTargets = build.multiclassTargets ?? [];
  const featNames = build.selectedFeatNames ?? [];
  const hasVersatileMaster = featNames.some(n => VERSATILE_OVERRIDE_NAMES.has(n));
  // Multiclass Versatility (PHB2 p.67): a bard's second multiclass is by the book.
  const isBard = (build.className ?? '').trim().toLowerCase() === 'bard';

  if (mcTargets.length > 1 && !hasVersatileMaster && !isBard) {
    issues.push({
      severity: 'warning',
      category: 'multiclass',
      message: `Multiple multiclass targets (${mcTargets.join(', ')}) detected`,
      detail: 'D&D 4e normally allows only one multiclass. This build may be using Versatile Master or similar feats.',
      step: 'feats',
    });
  }

  // ── Feat checks ──────────────────────────────────────────────
  const featIds = build.selectedFeatIds ?? [];
  if (featIds.length > 0) {
    const { rows: featRows } = await pool.query<{
      id: string; name: string; tier: string | null; prereqs: string | null;
    }>(
      `SELECT id, name, tier, fields->>'Prerequisites' as prereqs FROM entries WHERE id = ANY($1) AND category = 'feat'`,
      [featIds],
    );

    for (const feat of featRows) {
      // Tier vs level check
      if (feat.tier) {
        const tierLower = feat.tier.toLowerCase();
        if (tierLower === 'heroic' && build.level < 1) {
          issues.push({ severity: 'error', category: 'feats', message: `${feat.name} requires Heroic tier (level 1+)`, step: 'feats' });
        }
        if (tierLower === 'paragon' && build.level < 11) {
          issues.push({ severity: 'error', category: 'feats', message: `${feat.name} requires Paragon tier (level 11+)`, step: 'feats' });
        }
        if (tierLower === 'epic' && build.level < 21) {
          issues.push({ severity: 'error', category: 'feats', message: `${feat.name} requires Epic tier (level 21+)`, step: 'feats' });
        }
      }

      // Ability score prereq checks (simple pattern matching)
      if (feat.prereqs && build.abilities) {
        const prereqText = feat.prereqs.toLowerCase();
        const abilityMap: Record<string, string> = {
          'strength': 'Str', 'constitution': 'Con', 'dexterity': 'Dex',
          'intelligence': 'Int', 'wisdom': 'Wis', 'charisma': 'Cha',
          'str': 'Str', 'con': 'Con', 'dex': 'Dex', 'int': 'Int', 'wis': 'Wis', 'cha': 'Cha',
        };
        for (const [longName, key] of Object.entries(abilityMap)) {
          const match = prereqText.match(new RegExp(`${longName}\\s+(\\d+)`));
          if (match) {
            const required = parseInt(match[1], 10);
            const actual = build.abilities[key] ?? 10;
            if (actual < required) {
              issues.push({
                severity: 'warning',
                category: 'feats',
                message: `${feat.name} requires ${key} ${required} (current: ${actual})`,
                step: 'feats',
              });
            }
          }
        }
      }
    }

    // Check feat count vs expected feat slots
    const FEAT_LEVELS = [1,2,4,6,8,10,11,12,14,16,18,20,21,22,24,26,28,30];
    const expectedFeatCount = FEAT_LEVELS.filter(l => l <= build.level).length;
    const isHuman = build.raceName?.toLowerCase() === 'human';
    const bonusFeatCount = isHuman ? 1 : 0;
    const totalExpected = expectedFeatCount + bonusFeatCount;
    if (featIds.length > totalExpected) {
      issues.push({
        severity: 'warning',
        category: 'feats',
        message: `${featIds.length} feats selected, but level ${build.level} allows ${totalExpected}`,
        detail: 'Includes 1 bonus feat for Human race' + (isHuman ? '' : ''),
        step: 'feats',
      });
    }
  }

  // ── Power slot checks ────────────────────────────────────────
  const powerIds = build.selectedPowerIds ?? [];
  if (powerIds.length > 0 && build.className) {
    const { rows: powerRows } = await pool.query<{
      id: string; name: string; power_usage: string | null; level: number | null;
    }>(
      `SELECT id, name, power_usage, level FROM entries WHERE id = ANY($1) AND category = 'power'`,
      [powerIds],
    );

    const isHuman = build.raceName?.toLowerCase() === 'human';
    const classLower = build.className.toLowerCase();
    const ESSENTIALS_NAMES = new Set([
      'knight','slayer','sentinel','scout','mage','warpriest','hexblade','cavalier',
      'berserker','binder','blackguard','vampire','executioner','bladesinger','skald',
      'protector','elementalist','hunter',"sha'ir",'witch','thief',
    ]);
    const PSIONIC_NAMES = new Set(['ardent','battlemind','monk','psion']);
    const isEssentials = ESSENTIALS_NAMES.has(classLower);
    const isPsionic = PSIONIC_NAMES.has(classLower);

    const counts: Record<string, number> = {};
    for (const p of powerRows) {
      const usage = p.power_usage ?? 'Unknown';
      counts[usage] = (counts[usage] ?? 0) + 1;
    }

    const usages: Array<'At-Will' | 'Encounter' | 'Daily' | 'Utility'> = ['At-Will', 'Encounter', 'Daily', 'Utility'];
    for (const usage of usages) {
      const actual = counts[usage] ?? 0;
      const expected = getExpectedPowerSlotCount(build.level, usage, isHuman, isEssentials, isPsionic);
      if (expected > 0 && actual > expected) {
        issues.push({
          severity: 'warning',
          category: 'powers',
          message: `${actual} ${usage} powers selected, expected at most ${expected} for level ${build.level}`,
          step: 'powers',
        });
      }
    }
  }

  // ── Hybrid at-will balance (PHB3) ────────────────────────────
  // A hybrid character's at-will attack powers must include at least one
  // from each parent class (the human bonus at-will may come from either).
  const hybridNames = build.hybridClassNames ?? [];
  if (hybridNames.length >= 2 && powerIds.length > 0) {
    const { rows: hybridPowerRows } = await pool.query<{
      class_name: string | null; power_usage: string | null; power_type: string | null;
    }>(
      `SELECT class_name, power_usage, power_type FROM entries WHERE id = ANY($1) AND category = 'power'`,
      [powerIds],
    );
    const atWills = hybridPowerRows.filter(r => r.power_usage === 'At-Will' && r.power_type !== 'Utility');
    if (atWills.length >= 2) {
      const atWillClasses = new Set(
        atWills.map(r => r.class_name?.toLowerCase()).filter((c): c is string => !!c),
      );
      const missing = hybridNames.filter(n => !atWillClasses.has(n.toLowerCase()));
      if (missing.length > 0) {
        issues.push({
          severity: 'error',
          category: 'powers',
          message: `Hybrid characters must take at least one at-will attack power from each class`,
          detail: `Missing an at-will from: ${missing.join(', ')}.`,
          step: 'powers',
        });
      }
    }
  }

  return issues;
}
