/**
 * Builder query service.
 *
 * Provides read-only queries shaped for the character builder:
 * - Option lists for each build step (race, class, etc.)
 * - Filtered pickers for powers, feats, equipment
 * - Basic prerequisite checking
 *
 * Design: all queries hit indexed columns. No JSONB extraction in WHERE.
 * The builder frontend sends partial build state; the backend returns
 * legal options for the next step.
 */

import { readFileSync } from 'node:fs';
import { getPool } from '../db.js';
import { pushSourceExclusion } from '../util/sourceExclusion.js';
import type { CompendiumListItem as ListItem } from '@heroic4e/shared';
import { matchesRaceName } from '@heroic4e/shared/rules/prereqText.js';
import { settingOf } from '@heroic4e/shared/rules/campaignSetting.js';
import { judgeParagonMulticlassClause as judgeParagonMulticlassShared, type ParagonMulticlassVerdict } from '@heroic4e/shared/rules/paragonMulticlassPrereq.js';
import { getClassSupportLevel } from './build-info.js';
import { PRINT_PREREQS_SQL } from './entries.js';
import { getBaseWeaponData } from './proficiency.js';
import { getEntryBundle } from './interpreter.js';
import { getNameMap } from './interpreter.js';
import { judgeRoleClause, roleNamedBy } from './roleClause.js';
import { nameTierSql } from './nameMatch.js';

// Race → creature-origin words ("natural", "fey", "immortal construct" …)
// generated from the IWS listing mirror — drives "<origin> humanoid" feat
// prereqs (psionic bloodlines).
let raceOrigins: Record<string, string> | null = null;
function raceOriginFor(raceName: string): string | undefined {
  if (!raceOrigins) {
    try {
      raceOrigins = JSON.parse(readFileSync(new URL('../data/race-origins.json', import.meta.url), 'utf8'));
    } catch { raceOrigins = {}; }
  }
  return raceOrigins![raceName.toLowerCase()];
}

// ── Shared mapper ────────────────────────────────────────────

function mapListItem(row: any): ListItem {
  return {
    id: row.id,
    internalId: row.internal_id,
    category: row.category,
    name: row.name,
    level: row.level,
    // Normalized: the CB data capitalizes a few dozen tiers ("Paragon");
    // clients key chips and filters on the lowercase form.
    tier: row.tier ? String(row.tier).toLowerCase() : row.tier,
    sourceBook: row.source_book ?? '',
    keywords: row.keywords ?? [],
    actionType: row.action_type,
    powerUsage: row.power_usage,
    powerType: row.power_type,
    attackType: row.attack_type_base ?? null,
    className: row.class_name,
    displayText: row.display_text,
    magicItemType: row.magic_item_type,
    rarity: row.rarity,
    itemSlot: row.item_slot,
    goldCost: row.gold_cost,
    shortDescription: row.short_description,
    printPrereqs: row.print_prereqs,
    flavor: row.flavor,
    isHomebrew: row.is_homebrew ?? false,
    homebrewSource: row.homebrew_source ?? null,
  };
}

const LIST_COLS = `
  e.id, e.internal_id, e.category, e.name, e.level, e.tier,
  e.source_book, e.keywords, e.action_type, e.power_usage,
  e.power_type, e.attack_type_base, e.class_name, e.display_text,
  e.magic_item_type, e.rarity, e.item_slot, e.gold_cost,
  e.short_description, ${PRINT_PREREQS_SQL}, e.flavor,
  e.is_homebrew, e.homebrew_source
`;

// Power-specific columns: also extract Attack + Hit from JSONB for picker chips
import { attachSubPowerFields } from './subPowers.js';

const POWER_LIST_COLS = LIST_COLS + `, e.fields->>'Attack' as attack_field, e.fields->>'Hit' as hit_field, e.fields->>'Attack Type' as full_attack_type,
  e.fields as power_fields, e.flavor as power_flavor,
  to_jsonb(e)->'field_order' as field_order`; // 0.8.367 (RITQlUX3): migration 105's stored line order; NULL before it

const ABILITY_ABBREV: Record<string, string> = {
  strength: 'Str', dexterity: 'Dex', constitution: 'Con',
  intelligence: 'Int', wisdom: 'Wis', charisma: 'Cha',
};

function parseAttackAbility(attackField: string | null): string | null {
  if (!attackField) return null;
  const lower = attackField.toLowerCase();
  const found: string[] = [];
  for (const [full, abbrev] of Object.entries(ABILITY_ABBREV)) {
    if (lower.includes(full) && !found.includes(abbrev)) found.push(abbrev);
  }
  return found.length > 0 ? found.join('/') : null;
}

function parseDamageDice(hitField: string | null): string | null {
  if (!hitField) return null;
  const m = hitField.match(/\d+d\d+/);
  return m ? m[0] : null;
}

function mapPowerListItem(row: any): ListItem & {
  attackAbility: string | null;
  damageDice: string | null;
  fullAttackType: string | null;
  fields: Record<string, string> | null;
  fieldOrder?: string[];
  flavor: string | null;
} {
  return {
    ...mapListItem(row),
    attackAbility: parseAttackAbility(row.attack_field ?? null),
    damageDice: parseDamageDice(row.hit_field ?? null),
    fullAttackType: row.full_attack_type ?? null,
    // Full card fields (Target/Attack/Hit/Effect/…) + flavor — the picker
    // renders complete mini power cards, no click-to-preview needed.
    fields: row.power_fields ?? null,
    ...(Array.isArray(row.field_order) && row.field_order.length ? { fieldOrder: row.field_order as string[] } : {}),
    flavor: row.power_flavor ?? null,
  };
}

// ── Build context (sent from frontend) ───────────────────────

export interface BuildContext {
  level: number;
  raceId?: string;
  classId?: string;
  className?: string;
  themeId?: string;
  backgroundId?: string;
  deityId?: string;
  raceName?: string;
  abilities?: Record<string, number>;
  trainedSkills?: string[];
  selectedFeatNames?: string[];
  grantedFeatNames?: string[];   // Feats already granted by class features, race, etc. — exclude from results
  classFeatureNames?: string[];
  racialPowerNames?: string[];   // Powers granted by racial traits
  grantedPowerNames?: string[];  // Powers granted by class features (healing word, wild shape, etc.)
  selectedPowerNames?: string[]; // Powers chosen by the user
  selectedPowerIds?: string[];   // Internal ids of chosen powers — for id-list prereqs (Archery Mastery)
  hybridClassIds?: string[];     // Internal ids of hybrid halves — for "!ID_FMP_HYBRID_CLASS_*" exclusions
  classPowerSource?: string;     // Martial, Arcane, Divine, Primal, Psionic, Shadow (comma-sep for hybrid)
  armorProficiencies?: string[]; // Cloth, leather, hide, chainmail, scale, plate, light shields, heavy shields
  weaponProficiencies?: string[]; // Simple melee, military melee, simple ranged, military ranged, etc.
  backgroundName?: string;       // e.g. "Aerenal", "Akanul regional"
  themeName?: string;            // e.g. "Gladiator", "Dune Trader"
  deityName?: string;
  multiclassTargets?: string[];  // Classes the character has multiclassed into via feats
  /** 0.8.362 (zkYg1hhH): the usages the character's multiclass power-swap feats swap ("encounter",
   *  "utility", "daily" — Novice / Acolyte / Adept Power), lowercase. Absent = not sent (unchecked). */
  multiclassSwapUsages?: string[];
  countsAsClasses?: string[];    // Essentials counts-as (Protector counts as Druid) — satisfies class prereqs
  /** 0.8.365: the class the character paragon multiclasses as (its paragon path makes picks from the multiclass class),
   *  '' when it does not, absent when the client did not say — "paragon multiclassing as a <class>" / "in a <source>
   *  class" are judged against it. */
  paragonMulticlass?: string;
  /** That class's power source, filled from the class list by withMulticlassPowerSources ('' = unknown). */
  paragonMulticlassSource?: string;
  countsAsRaces?: string[];      // Revenant past life / Mul dual heritage — satisfies race prereqs
  hybridClassNames?: string[];   // For hybrid builds: normalized names of all hybrid classes (e.g. ['Fighter','Wizard'])
  hybridClassFeatureNames?: string[]; // Class feature names from the second hybrid class
  racialTraitNames?: string[];   // Racial trait names (for "X racial trait" prereqs)
  implementProficiencies?: string[]; // Implements the class can use (Ki focus, Holy Symbol, Orb, etc.)
  classChoice?: string;          // Class build option key (e.g. "infernal pact", "artful dodger")
  classRole?: string;            // Class combat role: Defender, Leader, Striker, Controller
  alignment?: string;            // Character alignment: Lawful Good, Good, Unaligned, Evil, Chaotic Evil
}

// ── Race options ─────────────────────────────────────────────

export async function getRaceOptions(includeHomebrew = false, excludeSources?: string[]) {
  const homebrewFilter = includeHomebrew ? '' : 'AND (e.is_homebrew = false OR e.is_homebrew IS NULL)';
  const conds = [`e.category = 'race'`, `e.source_system = 'cb_xml'`];
  const vals: unknown[] = [];
  let idx = 1;
  if (!includeHomebrew) conds.push(`(e.is_homebrew = false OR e.is_homebrew IS NULL)`);
  idx = pushSourceExclusion(conds, vals, idx, excludeSources);
  const { rows } = await getPool().query(
    `SELECT ${LIST_COLS}, e.fields->>'Size' as size, e.fields->>'Speed' as speed,
       e.fields->>'Ability Scores' as ability_scores
     FROM entries e WHERE ${conds.join(' AND ')}
     ORDER BY e.name`,
    vals,
  );
  return rows.map(r => ({
    ...mapListItem(r),
    size: r.size,
    speed: r.speed,
    abilityScores: r.ability_scores,
  }));
}

// ── Class options ────────────────────────────────────────────

export async function getClassOptions(includeHomebrew = false, excludeSources?: string[]) {
  const conds = [`e.category = 'class'`, `e.source_system = 'cb_xml'`, `e.name NOT ILIKE '%pseudoclass%'`];
  const vals: unknown[] = [];
  let idx = 1;
  if (!includeHomebrew) conds.push(`(e.is_homebrew = false OR e.is_homebrew IS NULL)`);
  idx = pushSourceExclusion(conds, vals, idx, excludeSources);
  const { rows } = await getPool().query(
    `SELECT ${LIST_COLS}, e.prereqs,
       e.fields->>'Role' as role,
       e.fields->>'Power Source' as power_source,
       e.fields->>'Key Abilities' as key_abilities,
       e.fields->>'Hit Points at 1st Level' as hp_first_level,
       e.fields->>'Healing Surges' as healing_surges,
       (e.internal_id LIKE '%HYBRID%') as is_hybrid
     FROM entries e WHERE ${conds.join(' AND ')}
     ORDER BY e.name`,
    vals,
  );
  return rows.map(r => ({
    ...mapListItem(r),
    role: r.role?.split('.')[0]?.trim(),
    powerSource: r.power_source?.split('.')[0]?.trim(),
    keyAbilities: r.key_abilities,
    hpFirstLevel: r.hp_first_level,
    healingSurges: r.healing_surges,
    supportLevel: getClassSupportLevel(r.name),
    isHybrid: r.is_hybrid === true,
    prereqs: r.prereqs,
  }));
}

/**
 * Fold the power sources of the classes a character COUNTS AS (a class-
 * specific multiclass feat, an Essentials counts-as) into
 * `ctx.classPowerSource`. PHB multiclassing: the feat makes you a member of
 * that class for feat and paragon path prerequisites, so a warlord with Pact
 * Initiate has an arcane class ("any arcane class": Quickened Spellcasting,
 * Feyliege — ACel0FZi). Pure so it tests without a database.
 * Only widens a source the client already sent — with no base source the
 * clause stays unchecked rather than turning into a confident verdict.
 */
export function foldMulticlassPowerSources(
  ctx: BuildContext | undefined,
  classSources: ReadonlyMap<string, string>,
): BuildContext | undefined {
  if (!ctx?.classPowerSource) return ctx;
  const have = ctx.classPowerSource.split(',').map(s => s.trim()).filter(Boolean);
  const haveLower = new Set(have.map(s => s.toLowerCase()));
  const extra: string[] = [];
  for (const cls of [...(ctx.multiclassTargets ?? []), ...(ctx.countsAsClasses ?? [])]) {
    const src = classSources.get(cls.trim().toLowerCase());
    if (src && !haveLower.has(src.toLowerCase())) { haveLower.add(src.toLowerCase()); extra.push(src); }
  }
  if (extra.length === 0) return ctx;
  return { ...ctx, classPowerSource: [...have, ...extra].join(',') };
}

/**
 * 0.8.349 (PgKT7q2vypFXucd6Ufid): fold the ROLES of the classes a character multiclasses into (or counts
 * as) into `ctx.classRole`. The Player's Strategy Guide Multiclass and Hybrid FAQ: "Q: When my character takes a
 * multiclass feat for a class of a different role than my primary class, do I qualify as a character of that
 * secondary role for the purpose of meeting prerequisites? A: Yes." So a fighter with Initiate of the Faith (Multiclass
 * Cleric) meets "leader role" (Spirit of Hestavar, Warforged Lifeseeker). Like the power-source fold, it only widens a
 * role list the client already sent — with no base role the clause stays unchecked. Pure so it tests without a database.
 */
export function foldMulticlassRoles(
  ctx: BuildContext | undefined,
  classRoles: ReadonlyMap<string, string>,
): BuildContext | undefined {
  if (!ctx?.classRole) return ctx;
  const have = ctx.classRole.split(',').map(s => s.trim()).filter(Boolean);
  const haveLower = new Set(have.map(s => s.toLowerCase()));
  const extra: string[] = [];
  for (const cls of [...(ctx.multiclassTargets ?? []), ...(ctx.countsAsClasses ?? [])]) {
    const role = classRoles.get(cls.trim().toLowerCase());
    if (role && !haveLower.has(role.toLowerCase())) { haveLower.add(role.toLowerCase()); extra.push(role); }
  }
  if (extra.length === 0) return ctx;
  return { ...ctx, classRole: [...have, ...extra].join(',') };
}

interface ClassFacts { sources: Map<string, string>; roles: Map<string, string> }
let classFactsPromise: Promise<ClassFacts> | null = null;
/** Class name (lowercase) → power source and → role, read once from the compendium. */
function classFacts(): Promise<ClassFacts> {
  if (!classFactsPromise) {
    classFactsPromise = getClassOptions().then(rows => {
      const sources = new Map<string, string>();
      const roles = new Map<string, string>();
      for (const r of rows as Array<{ name: string; powerSource?: string; role?: string; isHybrid?: boolean }>) {
        if (r.isHybrid) continue;
        if (r.powerSource) sources.set(r.name.toLowerCase(), r.powerSource);
        if (r.role) roles.set(r.name.toLowerCase(), r.role);
      }
      // An empty list is a cold or broken compendium, not an answer —
      // don't keep it for the life of the process.
      if (sources.size === 0 && roles.size === 0) classFactsPromise = null;
      return { sources, roles };
    }).catch(err => { classFactsPromise = null; throw err; });
  }
  return classFactsPromise;
}

/** `foldMulticlassPowerSources` + `foldMulticlassRoles` against the live class list; a lookup
 *  failure leaves the context as sent. */
export async function withMulticlassPowerSources(ctx: BuildContext | undefined): Promise<BuildContext | undefined> {
  if (!ctx) return ctx;
  const fold = !!(ctx.classPowerSource || ctx.classRole) && !!(ctx.multiclassTargets?.length || ctx.countsAsClasses?.length);
  // 0.8.365: "paragon multiclassing in a martial class" needs the power source of the class paragon multiclassed as.
  const pmc = !!ctx.paragonMulticlass && ctx.paragonMulticlassSource === undefined;
  if (!fold && !pmc) return ctx;
  try {
    const facts = await classFacts();
    let out = fold ? foldMulticlassRoles(foldMulticlassPowerSources(ctx, facts.sources), facts.roles) : ctx;
    if (pmc && out) out = { ...out, paragonMulticlassSource: facts.sources.get(ctx.paragonMulticlass!.trim().toLowerCase()) ?? '' };
    return out;
  } catch { return ctx; }
}

/**
 * 0.8.365: "paragon multiclassing as a <class>" (Sorcerous Power, Agile Brawler and nine more multiclass feats; Darkened
 * Soul writes "as assassin") and "paragon multiclassing in a <source> class" (Martial Archetype and its four features).
 * The printed list is a list of requirements: the character must have taken Paragon Multiclassing, as that class or as a
 * class of that power source. Judged against ctx.paragonMulticlass when the client sent it; 'unchecked' when it did not
 * (or the class's power source is unknown); null when the clause is not this kind. The reader itself lives in shared
 * (rules/paragonMulticlassPrereq.ts) so the shared prerequisite evaluator reads the clause the same way.
 */
export function judgeParagonMulticlassClause(lower: string, ctx: BuildContext | undefined): ParagonMulticlassVerdict {
  return judgeParagonMulticlassShared(lower, ctx);
}

// ── Paragon Path / Epic Destiny options ───────────────────────

export async function getParagonPathOptions(classNames?: string[], ctx?: BuildContext, excludeSources?: string[]) {
  // 0.8.349: raw racial-trait / class-feature ids in a path prerequisite resolve here too.
  await ensureRacialTraitNames().catch(() => {});
  ctx = await withMulticlassPowerSources(ctx);
  const conds = [`e.category = 'paragon-path'`, `(e.is_homebrew = false OR e.is_homebrew IS NULL)`];
  const vals: unknown[] = [];
  let idx = 1;
  idx = pushSourceExclusion(conds, vals, idx, excludeSources);
  const { rows } = await getPool().query(
    `SELECT ${LIST_COLS}, e.prereqs FROM entries e WHERE ${conds.join(' AND ')} ORDER BY e.name`,
    vals,
  );
  return rows.map(r => {
    const matchesClass = classNames && classNames.length > 0
      ? classNames.some(n =>
          r.prereqs?.toLowerCase().includes(n.toLowerCase()) ||
          r.print_prereqs?.toLowerCase().includes(n.toLowerCase()),
        )
      : null;
    // Use prereq checker if we have build context; pass charLevel=11 since PPs require 11
    const elig = ctx
      ? checkFeatEligibility(r.prereqs, null, Math.max(ctx.level, 11), ctx)
      : { eligible: true as boolean, note: '', confidence: 'unchecked' as const };
    return {
      ...mapListItem(r),
      prereqs: r.prereqs,
      printPrereqs: r.print_prereqs,
      matchesClass,
      eligible: elig.eligible,
      eligibilityNote: elig.note,
      eligibilityConfidence: elig.confidence,
    };
  });
}

export async function getEpicDestinyOptions(ctx?: BuildContext, excludeSources?: string[]) {
  await ensureRacialTraitNames().catch(() => {});
  ctx = await withMulticlassPowerSources(ctx);
  const conds = [`e.category = 'epic-destiny'`, `(e.is_homebrew = false OR e.is_homebrew IS NULL)`];
  const vals: unknown[] = [];
  let idx = 1;
  idx = pushSourceExclusion(conds, vals, idx, excludeSources);
  const { rows } = await getPool().query(
    `SELECT ${LIST_COLS}, e.prereqs FROM entries e WHERE ${conds.join(' AND ')} ORDER BY e.name`,
    vals,
  );
  return rows.map(r => {
    const elig = ctx
      ? checkFeatEligibility(r.prereqs, null, Math.max(ctx.level, 21), ctx)
      : { eligible: true as boolean, note: '', confidence: 'unchecked' as const };
    return {
      ...mapListItem(r),
      prereqs: r.prereqs,
      printPrereqs: r.print_prereqs,
      eligible: elig.eligible,
      eligibilityNote: elig.note,
      eligibilityConfidence: elig.confidence,
    };
  });
}

export async function getPathFeatures(pathId: string) {
  const [grantedResult, pathResult, featGrantResult] = await Promise.all([
    getPool().query(
      `SELECT ${LIST_COLS}
       FROM entries e
       JOIN entry_relationships r ON r.to_entry_id = e.id
       WHERE r.from_entry_id = $1 AND r.relationship = 'grants'
       ORDER BY e.category, e.level NULLS FIRST, e.name`,
      [pathId],
    ),
    getPool().query(`SELECT fields FROM entries WHERE id = $1`, [pathId]),
    // Two-hop: path → class-feature → feat (bonus feats granted by path features)
    getPool().query(
      `SELECT DISTINCT ${LIST_COLS}
       FROM entries e
       JOIN entry_relationships r1 ON r1.to_entry_id = e.id AND r1.relationship = 'grants'
       JOIN entry_relationships r2 ON r2.to_entry_id = r1.from_entry_id AND r2.relationship = 'grants'
       WHERE r2.from_entry_id = $1 AND e.category = 'feat'`,
      [pathId],
    ),
  ]);

  const all = grantedResult.rows.map(mapListItem);

  // Extract defense bonuses from the path/destiny entry's own fields
  const defBonuses: Record<string, number> = {};
  const pf = pathResult.rows[0]?.fields ?? {};
  const defText = (pf['Bonus to Defense'] || pf['Bonuses to Defense'] || '') as string;
  for (const m of defText.matchAll(/\+(\d)\s+(Fortitude|Reflex|Will|AC)/gi)) {
    defBonuses[m[2]] = (defBonuses[m[2]] || 0) + parseInt(m[1], 10);
  }

  return {
    features: all.filter(e => e.category !== 'power'),
    powers: all.filter(e => e.category === 'power'),
    defBonuses,
    grantedFeats: featGrantResult.rows.map(mapListItem),
  };
}

// ── Theme / Background / Deity options ───────────────────────

export async function getThemeOptions(excludeSources?: string[], ctx?: BuildContext) {
  const conds = [`e.category = 'theme'`, `(e.is_homebrew = false OR e.is_homebrew IS NULL)`];
  const vals: unknown[] = [];
  let idx = 1;
  idx = pushSourceExclusion(conds, vals, idx, excludeSources);
  // 0.8.353 (B-RULES4): with a build context the theme list judges each theme's prerequisites the way the paragon and
  // epic lists do — 27 of 119 official themes print one (race, class, a class id, a subrace id, "trained in Diplomacy",
  // "Drow, any martial class or defender role"). Before, themes were listed with no context and never judged.
  if (ctx) {
    await ensureRacialTraitNames().catch(() => {});
    ctx = await withMulticlassPowerSources(ctx);
  }
  const { rows } = await getPool().query(
    `SELECT ${LIST_COLS}, e.prereqs, e.description AS setting_text FROM entries e WHERE ${conds.join(' AND ')} ORDER BY e.name`, vals,
  );
  // 0.8.326 (cBOm1MGLDPOHpLsToO6l): the world each theme
  // belongs to, so the Details step can narrow the list to the character's
  // campaign setting. The text is read here and never sent.
  return rows.map(r => ({
    ...mapListItem(r),
    setting: settingOf({ sourceBook: r.source_book, text: `${r.setting_text ?? ''} ${r.flavor ?? ''}` }),
    ...(ctx ? themeVerdict(r.prereqs, ctx) : {}),
  }));
}

/** 0.8.353 (B-RULES4): one theme's prerequisite verdict — the feats checker at the character's level (a theme is taken
 *  at 1st level and kept, so no level floor). Exported for the unit test. */
export function themeVerdict(prereqs: string | null, ctx: BuildContext): {
  prereqs: string | null; eligible: boolean; eligibilityNote: string; eligibilityConfidence: 'full' | 'partial' | 'unchecked';
} {
  if (!prereqs || !prereqs.trim()) return { prereqs: prereqs ?? null, eligible: true, eligibilityNote: '', eligibilityConfidence: 'full' };
  const elig = checkFeatEligibility(prereqs, null, Math.max(1, ctx.level || 1), ctx);
  return { prereqs, eligible: elig.eligible, eligibilityNote: elig.note ?? '', eligibilityConfidence: elig.confidence };
}

export async function getBackgroundOptions(excludeSources?: string[]) {
  const conds = [`e.category = 'background'`, `(e.is_homebrew = false OR e.is_homebrew IS NULL)`];
  const vals: unknown[] = [];
  let idx = 1;
  idx = pushSourceExclusion(conds, vals, idx, excludeSources);
  const { rows } = await getPool().query(
    `SELECT ${LIST_COLS}, e.fields->>'Campaign' as campaign, e.fields->>'Benefit' as benefit
     FROM entries e WHERE ${conds.join(' AND ')} ORDER BY e.name`, vals,
  );
  return rows.map(r => ({
    ...mapListItem(r), campaign: r.campaign, benefit: r.benefit,
    setting: settingOf({ campaign: r.campaign, sourceBook: r.source_book }),
  }));
}

export async function getDeityOptions(excludeSources?: string[]) {
  const conds = [`e.category = 'deity'`, `e.source_system = 'cb_xml'`, `(e.is_homebrew = false OR e.is_homebrew IS NULL)`];
  const vals: unknown[] = [];
  let idx = 1;
  idx = pushSourceExclusion(conds, vals, idx, excludeSources);
  const { rows } = await getPool().query(
    `SELECT ${LIST_COLS}, e.fields->>'Alignment' as alignment
     FROM entries e WHERE ${conds.join(' AND ')}
     ORDER BY e.name`, vals,
  );
  return rows.map(r => ({ ...mapListItem(r), alignment: r.alignment }));
}

// ── Ritual picker ────────────────────────────────────────────
// Rituals, Alchemical Formulas, and Martial Practices all live under
// category='ritual'; the JSONB `type` field distinguishes them. v1 shows all
// three (badged); acquisition + a ritual book on the sheet — no casting sim.

export interface RitualPickerParams {
  search?: string;
  maxLevel?: number;
  /** 'Ritual' | 'Alchemical Formula' | 'Martial Practice' — omit for all. */
  ritualType?: string;
  excludeSources?: string[];
  includeHomebrew?: boolean;
  limit?: number;
  offset?: number;
}

const RITUAL_LIST_COLS = LIST_COLS + `,
  COALESCE(e.fields->>'Type', e.fields->>'type') as ritual_type,
  e.fields->>'Component Cost' as component_cost,
  e.fields->>'Key Skill' as key_skill,
  e.fields->>'Time' as ritual_time,
  e.fields->>'Duration' as ritual_duration,
  e.fields->>'Market Price' as market_price,
  e.fields->>'Category' as ritual_category`;

export async function getAvailableRituals(params: RitualPickerParams) {
  const conds = [`e.category = 'ritual'`];
  const vals: unknown[] = [];
  let idx = 1;
  if (!params.includeHomebrew) conds.push(`(e.is_homebrew = false OR e.is_homebrew IS NULL)`);
  // SB1 (Discord): the search also reads a weapon's group and an armor's type — typing "light" finds
  // the Rapier (a light blade) and "heavy" the heavy shield, not only names that carry the word.
  if (params.search) { conds.push(`(translate(e.name, '''’- ', '') ILIKE '%' || translate($${idx}, '''’- ', '') || '%' OR COALESCE(e.fields->>'Group', '') ILIKE '%' || $${idx} || '%' OR COALESCE(e.fields->>'Armor Type', '') ILIKE '%' || $${idx} || '%')`); vals.push(params.search); idx++; }
  if (params.maxLevel != null) { conds.push(`(e.level IS NULL OR e.level <= $${idx})`); vals.push(params.maxLevel); idx++; }
  // Case-insensitive on the field KEY: the data carries both 'type' and
  // 'Type' across ritual entries (Change Self is capital-T — checking the
  // Ritual category made it vanish; tracker R4XhoBNh).
  if (params.ritualType) { conds.push(`COALESCE(e.fields->>'Type', e.fields->>'type') = $${idx}`); vals.push(params.ritualType); idx++; }
  idx = pushSourceExclusion(conds, vals, idx, params.excludeSources);

  const limit = Math.min(params.limit ?? 100, 200);
  const offset = params.offset ?? 0;
  // Peek one extra row to derive hasMore (same trick as getAvailableFeats).
  const { rows } = await getPool().query(
    `SELECT ${RITUAL_LIST_COLS} FROM entries e WHERE ${conds.join(' AND ')}
     ORDER BY e.level NULLS FIRST, e.name ASC LIMIT $${idx} OFFSET $${idx + 1}`,
    [...vals, limit + 1, offset],
  );
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit).map(r => ({
    ...mapListItem(r),
    ritualType: r.ritual_type ?? 'Ritual',
    componentCost: r.component_cost,
    keySkill: r.key_skill,
    time: r.ritual_time,
    duration: r.ritual_duration,
    marketPrice: r.market_price,
    ritualCategory: r.ritual_category,
  }));
  return { items, hasMore, nextOffset: offset + limit };
}

// ── Power picker ─────────────────────────────────────────────

export interface PowerPickerParams {
  className: string;
  level: number;
  powerUsage?: string;      // 'At-Will' | 'Encounter' | 'Daily'
  powerType?: string;       // 'Attack' | 'Utility'
  attackType?: string;      // 'Melee' | 'Ranged' | 'Close' | 'Area'
  keyword?: string;
  excludeSources?: string[];
  includeSources?: string[];
  includeUnleveled?: boolean; // Include powers with null level (158 unleveled utilities)
  exactLevel?: boolean;       // Require exact level match (excludes NULL and higher/lower levels)
  excludeSubvariants?: boolean; // Exclude (Augment N), (Archery Mastery), [Boon] sub-variants
  limit?: number;
  cursor?: string;
}

/** A power row an Essentials subclass HYBRID takes in place of a class power: its prerequisite names a hybrid half
 *  positively ("Hybrid Executioner", "Blackguard or Hybrid Blackguard") — never the "!Hybrid Blackguard" exclusion
 *  the parent class's own rows carry. SQL and JS spell the same test. */
const HYBRID_SUBCLASS_PICK_SQL = `COALESCE(e.prereqs, '') ~* '(^|[^!a-z])hybrid [a-z]'`;
export function isHybridSubclassPickPrereq(prereqs: string | null | undefined): boolean {
  return /(^|[^!a-z])hybrid [a-z]/i.test(prereqs ?? '');
}
/** 0.8.351 (B-HYB2): a subclass pick's "(Second Use)" row ("Dread Smite (Second Use)"). */
const HYBRID_SECOND_USE_SQL = `e.name ~* '\\(second use\\)\\s*$'`;

export async function getAvailablePowers(params: PowerPickerParams, ctx?: BuildContext) {
  ctx = await withMulticlassPowerSources(ctx);
  const conds = [`e.category = 'power'`,
    `(e.is_homebrew = false OR e.is_homebrew IS NULL)`,
    // CB's picker-suppression marker: sub-options and internal variants
    // carry prereqs "Unselectable" — never player-pickable (684 rows).
    `(e.prereqs IS NULL OR e.prereqs NOT LIKE '%Unselectable%')`];
  const vals: unknown[] = [];
  let idx = 1;

  // className is optional — when omitted, returns powers from all classes
  if (params.className) {
    // Essentials-subclass queries (character's true class differs from the
    // list's parent class — a Hexblade listing Warlock powers) also include
    // the parent's compound families: pact/variant powers are stored as
    // "Warlock (Star)", "Wizard (Witch)" etc., so exact-match hid every
    // pact daily (Dread Star) from the picker (tracker UgoCJCes). Base-class
    // characters keep exact-match — a plain Warlock must NOT see
    // hexblade-pact powers.
    const subclassQuery = !!ctx?.className && ctx.className !== params.className;
    if (subclassQuery) {
      conds.push(`(e.class_name = $${idx} OR e.class_name LIKE $${idx} || ' (%')`);
    } else {
      // 0.8.285 (tracker tk5U3cyTK9LcJjuHmiTT): a plain Warlock never saw Hunger of Hadar — the PHB
      // pact dailies file as "Warlock (Star)", "Warlock (Fey)", "Warlock (Infernal)", and the book lets any
      // warlock take them (the pact only shapes the at-will and the boon). A base-class query now admits the
      // parent's compound families too, EXCEPT where the parenthesised name is itself a class ("Warlock
      // (Hexblade)", "Wizard (Witch)"): those stay the Essentials subclass's own, per the branch above.
      conds.push(`(e.class_name = $${idx} OR (e.class_name LIKE $${idx} || ' (%' AND NOT EXISTS (
          SELECT 1 FROM entries sub WHERE sub.category = 'class'
            AND lower(sub.name) = lower(substring(e.class_name from '\\(([^)]*)\\)$')))))`);
    }
    vals.push(params.className); idx++;
  }

  // 0.8.351 (B-HYB2 — OWED-1105 item 26): a hybrid blackguard "can select the dread smite power whenever you have the
  // opportunity to gain or replace a class encounter attack power that has a level. If you already have dread smite, you
  // gain an additional use of the power if you select it again" (Dragon 400). The compendium files that second pick as
  // "Dread Smite (Second Use)" at level 7 (Holy Smite and Combined Attack likewise), so a slot of a lower level never
  // listed it. For a HYBRID character a subclass "(Second Use)" row passes the level filter at any slot level; the
  // picker offers it only once the first is held, and PHB3's one-encounter-power-from-each-class rule still applies.
  const hybridCtx = !!ctx?.hybridClassNames && ctx.hybridClassNames.filter(Boolean).length > 0;
  const secondUseAnyLevel = hybridCtx ? ` OR (${HYBRID_SECOND_USE_SQL} AND ${HYBRID_SUBCLASS_PICK_SQL})` : '';
  // Level filter
  if (params.exactLevel) {
    // Exact level match — excludes NULL levels and higher/lower levels
    // Used by Dilettante (level 1 at-wills only, no unleveled/higher)
    conds.push(`e.level = $${idx}`);
  } else if (params.includeUnleveled) {
    conds.push(`(e.level IS NULL OR e.level <= $${idx}${secondUseAnyLevel})`);
  } else {
    // Unleveled AT-WILL ATTACKS stay pickable: essentials-era class powers
    // (HotFK's Dual Weapon Attack for rangers) carry no level in the data
    // and vanished from every picker (a user's two-blade ranger). Scoped
    // to at-will attacks so unleveled granted utilities/features don't
    // flood the lists.
    conds.push(`(e.level <= $${idx} OR (e.level IS NULL AND e.power_usage = 'At-Will' AND e.power_type = 'Attack')${secondUseAnyLevel})`);
  }
  vals.push(params.level); idx++;

  if (params.powerUsage) { conds.push(`e.power_usage = $${idx}`); vals.push(params.powerUsage); idx++; }
  if (params.powerType) { conds.push(`e.power_type = $${idx}`); vals.push(params.powerType); idx++; }

  // Exclude sub-variant powers: augment levels, archery mastery, boon powers, etc.
  // These are sub-options of base powers granted by class features, not free-standing at-wills.
  if (params.excludeSubvariants) {
    conds.push(`e.name NOT LIKE '%(Augment %'`);
    conds.push(`e.name NOT LIKE '%(Archery Mastery)%'`);
    conds.push(`e.name NOT LIKE '[Boon]%'`);
    conds.push(`e.internal_id NOT LIKE 'ID_INTERNAL_POWER_%'`);
    // NOTE on class-feature-granted powers (Skald's Aura): no graph-based
    // exclusion is safe here — feature-only belongs_to also covers pickable
    // Essentials powers (Vine Rope), and grants-edges cover core picks
    // (Magic Missile via Blackstaff Apprentice). The CLIENT excludes powers
    // in the character's own grantedIds instead, which is always correct.
    //
    // 0.8.339 (2sPZXKNP): a pickable class power prints its level in its header — "Bard Utility 2",
    // "Wizard Attack 1". A header with NO number ("Bard Utility" — Skald's Aura; "Wizard Attack" — the Bladesinger's
    // Dancing Fire; "Vampire Attack" — Blood Drinker; the warlock pact pets' "Warlock Attack") is a power a class
    // FEATURE hands out, and those reach the character through the feature's grant, never the pick list. A header
    // the data left empty is kept (Servitude in Death).
    // Leveled rows only: an UNLEVELED at-will attack ("Dual Weapon Attack" — "Ranger Attack", no level) is the one
    // kind the level filter above lets through on purpose, and it stays.
    //
    // 0.8.349 (B-HYB — RFacxYZDQIPg6sgB6tak, q3x1XcOywpW4uTX0gTuE): EXCEPT the Essentials
    // subclass hybrids' own picks. Dragon 400 lets a hybrid blackguard take Dread Smite "whenever you have the
    // opportunity to gain or replace a class encounter attack power that has a level" (a blackguard is GRANTED it),
    // a hybrid executioner Assassin's Strike (Hybrid) the same way and a poison recipe in place of a daily; the
    // compendium files those as headerless rows gated by a positive "Hybrid <class>" prerequisite (Dread Smite and
    // its Second Use, Holy Smite, Combined Attack, Assassin's Strike (Hybrid), Hybrid Poison Use 5–29, Improved
    // Blood Drinker — 14 rows), while every parent-class encounter/daily row carries "!Hybrid Blackguard" etc. So a
    // hybrid half's slot listed nothing at all. They are admitted for a HYBRID character only; the prerequisite
    // check below then keeps each one to the hybrid that names it (hybridClassAtomMet).
    if (ctx?.hybridClassNames && ctx.hybridClassNames.filter(Boolean).length > 0) {
      conds.push(`(e.level IS NULL OR e.display_text IS NULL OR e.display_text ~ '[0-9]' OR ${HYBRID_SUBCLASS_PICK_SQL})`);
    } else {
      conds.push(`(e.level IS NULL OR e.display_text IS NULL OR e.display_text ~ '[0-9]')`);
    }
  }
  if (params.attackType) { conds.push(`e.attack_type_base = $${idx}`); vals.push(params.attackType); idx++; }
  if (params.keyword) { conds.push(`$${idx} = ANY(e.keywords)`); vals.push(params.keyword); idx++; }
  idx = pushSourceExclusion(conds, vals, idx, params.excludeSources);
  if (params.includeSources && params.includeSources.length > 0) { conds.push(`e.source_book = ANY($${idx})`); vals.push(params.includeSources); idx++; }

  const limit = Math.min(params.limit || 50, 2000);
  const where = `WHERE ${conds.join(' AND ')}`;

  const countResult = await getPool().query(
    `SELECT COUNT(*)::int as total FROM entries e ${where}`, vals,
  );

  const dataResult = await getPool().query(
    `SELECT ${POWER_LIST_COLS}, e.prereqs FROM entries e ${where}
     ORDER BY e.level ASC, e.name ASC LIMIT $${idx}`,
    [...vals, limit],
  );

  // Fold granted sub-powers (Full Discipline techniques, stance attacks)
  // into the parent's fields so the PICKER cards show the whole power —
  // the sheet path (power-details) does the same via the shared helper.
  const adapters = dataResult.rows.map((r: Record<string, unknown>) => ({
    id: r.id as string,
    name: r.name as string,
    keywords: (r.keywords as string[] | null),
    fields: (r.power_fields as Record<string, string> | null),
  }));
  await attachSubPowerFields(getPool(), adapters, { includeDailyFormPairs: true });
  dataResult.rows.forEach((r: Record<string, unknown>, i: number) => { r.power_fields = adapters[i].fields; });

  // Prerequisite eligibility (same checker as feats — the tested ground
  // truth): "Eladrin" powers for a dwarf, "!Sentinel" parent-class powers
  // for essentials builds, "You must be trained in X." (
  // Eldritch Tactics offered to a user's dwarf fighter). Only runs when the
  // client sent character context; full-confidence misses get
  // eligible:false so the picker can hide them.
  return {
    items: dataResult.rows.map((r: any) => {
      const base = mapPowerListItem(r);
      // The picker lists the ENCOUNTER ones at any slot level they qualify for ("a class encounter attack power that
      // has a level") rather than only at their own (Dread Smite is level 1; a hybrid blackguard may first take it at
      // 3) — utils/hybridSubclassPicks.ts passesExactSlotLevel.
      const item = isHybridSubclassPickPrereq(r.prereqs) ? { ...base, hybridSubclassPick: true } : base;
      if (ctx && r.prereqs && String(r.prereqs).trim() !== '') {
        const res = checkFeatEligibility(String(r.prereqs), null, ctx.level, ctx);
        return { ...item, eligible: res.eligible, eligibilityNote: res.note || undefined, eligibilityConfidence: res.confidence };
      }
      return item;
    }),
    total: countResult.rows[0].total,
  };
}

// ── Multiclass target extraction ─────────────────────────────

// Derives the class name a multiclass feat grants access to from the
// raw_elements category_refs array (e.g., 'ID_INTERNAL_CATEGORY_MULTICLASS_FIGHTER' → 'Fighter').
// MULTICLASS_<X> category suffixes that are NOT one-multiclass-rule targets:
// the power-swap feats (Acolyte/Novice/Adept Power) are categorized by the
// power type they swap, not a class. Treating "Utility" as an MC class made
// the swap feats conflict with the character's real multiclass ("Already
// multiclassing into Vampire" — 2026-07-30). Weapon/theme suffixes
// (SPIKED_CHAIN, BAHAMUT, SPELLSCARRED, …) stay: the CB data genuinely
// counts those toward the one-multiclass rule.
const NON_CLASS_MC_SUFFIXES = new Set(['UTILITY', 'ENCOUNTER', 'DAILY']);

export function extractMulticlassTarget(categoryRefs: string[] | null): string | undefined {
  if (!categoryRefs) return undefined;
  for (const ref of categoryRefs) {
    const m = ref.match(/^ID_INTERNAL_CATEGORY_MULTICLASS_([A-Z0-9_-]+)$/);
    if (m && m[1] !== '' && !NON_CLASS_MC_SUFFIXES.has(m[1])) {
      // Convert SCREAMING_SNAKE_CASE to Title Case, preserving apostrophes in sha'ir etc.
      const raw = m[1].replace(/-/g, "'").replace(/_/g, ' ');
      return raw.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    }
  }
  return undefined;
}

// ── Feat picker ──────────────────────────────────────────────

export interface FeatPickerParams {
  level: number;
  /** Level of the feat slot being filled. Prereqs are evaluated at this level
   *  (matches WotC's behavior — feats lock in based on character state at slot grant time).
   *  Defaults to `level` if omitted. */
  slotLevel?: number;
  tier?: string;
  keyword?: string;
  source?: string;
  excludeSources?: string[];
  includeSources?: string[];
  search?: string;  // name search
  /** A–Z letter-rail jump: only feats whose name starts with this letter. */
  prefix?: string;
  limit?: number;
  offset?: number;
  /** Annotation mode (compendium character lens): evaluate eligibility for
   *  exactly these entry ids. Skips the list-shaping exclusions (homebrew,
   *  dead parents, parametric-shell dedup) — the caller already has the rows
   *  and only wants a verdict per id, so a silently-missing id would read as
   *  "unchecked" rather than the exclusion it actually was. */
  ids?: string[];
}

// Racial-trait NAME set for bare-token prereqs ("Dusk Elf Stealth") —
// loaded once, ~600 rows. checkFeatEligibility is sync, so the async load
// happens here and the checker reads the module cache.
let knownRacialTraitNames: Set<string> | null = null;
let knownFeatNames: Set<string> | null = null;
let racialTraitIdToName: Map<string, { lower: string; display: string }> | null = null;
/** 0.8.342: each feat name's FAMILY (the data's `type` field — "Vampire Bloodline", "Vistani Bloodline"), spaces
 *  dropped and lowercased, for "<X> Bloodline feat" prerequisites (Scent of Blood). */
let featFamiliesByName: Map<string, Set<string>> | null = null;
const featFamilyKey = (t: string): string => t.replace(/\s+/g, '').toLowerCase();
/** Test seam: the feat-family map without a database (rows as [feat name, data `type`]). */
export function setFeatFamiliesForTest(rows: Array<[string, string]>): void {
  featFamiliesByName = new Map();
  for (const [name, family] of rows) {
    const set = featFamiliesByName.get(name.toLowerCase()) ?? new Set<string>();
    set.add(featFamilyKey(family));
    featFamiliesByName.set(name.toLowerCase(), set);
  }
}
async function ensureRacialTraitNames(): Promise<void> {
  if (knownRacialTraitNames && knownFeatNames && featFamiliesByName && classFeatureIdToName) return;
  const { rows } = await getPool().query(
    `SELECT DISTINCT LOWER(name) AS n, name AS display, LOWER(internal_id) AS iid, category, fields->>'type' AS family
     FROM entries WHERE category IN ('racial-trait', 'feat')`);
  featFamiliesByName = new Map();
  for (const r of rows as Array<{ n: string; category: string; family: string | null }>) {
    if (r.category !== 'feat' || !r.family) continue;
    const set = featFamiliesByName.get(r.n) ?? new Set<string>();
    set.add(featFamilyKey(r.family));
    featFamiliesByName.set(r.n, set);
  }
  knownRacialTraitNames = new Set(rows.filter((r: any) => r.category === 'racial-trait').map((r: any) => r.n));
  knownFeatNames = new Set(rows.filter((r: any) => r.category === 'feat').map((r: any) => r.n));
  // ID-form prereq atoms ("Goblin, ID_FMP_RACIAL_TRAIT_714" — Goblin
  // Feint): resolve the raw id to the trait's name.
  racialTraitIdToName = new Map(
    rows.filter((r: any) => r.category === 'racial-trait' && r.iid)
      .map((r: any) => [r.iid, { lower: r.n, display: r.display }]));
  // 0.8.349: the same for a raw CLASS-FEATURE id ("ID_FMP_CLASS_FEATURE_395", "!ID_FMP_CLASS_FEATURE_…").
  const cf = await getPool().query(
    `SELECT DISTINCT LOWER(name) AS n, name AS display, LOWER(internal_id) AS iid
     FROM entries WHERE category = 'class-feature' AND internal_id IS NOT NULL`);
  classFeatureIdToName = new Map((cf.rows as Array<{ n: string; display: string; iid: string }>)
    .map(r => [r.iid, { lower: r.n, display: r.display }]));
  // 0.8.353 (B-RULES4): class ids for a positive "ID_FMP_CLASS_<n>" prerequisite's note.
  const cl = await getPool().query(
    `SELECT DISTINCT name AS display, LOWER(internal_id) AS iid FROM entries WHERE category = 'class' AND internal_id IS NOT NULL`);
  classIdToName = new Map((cl.rows as Array<{ display: string; iid: string }>).map(r => [r.iid, r.display]));
}

/** 0.8.353 (B-RULES4): lowercase class id → class name (notes only; the verdict compares ids). */
let classIdToName: Map<string, string> | null = null;
/** Test seam: racial-trait / subrace ids and class ids without a database. */
export function setPrereqIdNamesForTest(traits: Array<[string, string]>, classes: Array<[string, string]> = []): void {
  racialTraitIdToName = new Map(traits.map(([id, name]) => [id.toLowerCase(), { lower: name.toLowerCase(), display: name }]));
  classIdToName = new Map(classes.map(([id, name]) => [id.toLowerCase(), name]));
}

/** 0.8.349 (from the data lane, after migration 088): raw class-feature ids in a prerequisite string, lowercase id →
 *  the feature's name. Filled with the racial-trait map (ensureRacialTraitNames). */
let classFeatureIdToName: Map<string, { lower: string; display: string }> | null = null;
/** Test seam: the class-feature id map without a database (rows as [internal id, feature name]). */
export function setClassFeatureIdsForTest(rows: Array<[string, string]>): void {
  classFeatureIdToName = new Map(rows.map(([id, name]) => [id.toLowerCase(), { lower: name.toLowerCase(), display: name }]));
}
const RAW_CLASS_FEATURE_ID = /^id_[a-z0-9]+_class_feature_[a-z0-9_-]+$/;

export async function getAvailableFeats(params: FeatPickerParams, ctx?: BuildContext) {
  await ensureRacialTraitNames();
  ctx = await withMulticlassPowerSources(ctx);
  const idsMode = !!(params.ids && params.ids.length > 0);
  const conds = [`e.category = 'feat'`];
  const vals: unknown[] = [];
  let idx = 1;

  if (idsMode) {
    conds.push(`e.id = ANY($${idx})`); vals.push(params.ids!.slice(0, 200)); idx++;
  } else {
    conds.push(`(e.is_homebrew = false OR e.is_homebrew IS NULL)`);
  }

  // "Dead parent" feats: the generic entry carries NO rules — the real,
  // functional picks are the per-parameter "(X)" variants right next to it
  // in the list (Superior Implement Training → 39 "(Accurate staff)"-style
  // feats). Taking the generic did nothing but burn a slot (Discord report
  // 2026-07-23). Static list derived from the data — regenerate with
  // scripts/survey-dead-parent-feats.mjs after data imports.
  const DEAD_PARENT_FEAT_IDS = [
    'ID_FMP_FEAT_734',  // Implement Expertise
    'ID_FMP_FEAT_3142', // Implement Focus
    'ID_FMP_FEAT_1016', // Melee Training
    'ID_FMP_FEAT_3568', // Past Soul
    'ID_FMP_FEAT_165',  // Skill Focus
    'ID_FMP_FEAT_166',  // Skill Training
    'ID_FMP_FEAT_2624', // Superior Implement Training
    'ID_FMP_FEAT_1032', // Weapon Expertise
    'ID_FMP_FEAT_233',  // Weapon Focus
    'ID_FMP_FEAT_178',  // Weapon Proficiency
  ];
  if (!idsMode) {
    conds.push(`e.internal_id != ALL($${idx})`); vals.push(DEAD_PARENT_FEAT_IDS); idx++;
  }

  // Level/tier filtering
  // Tier filter is INCLUSIVE: paragon characters can take heroic feats,
  // epic characters can take heroic + paragon feats. Match by character tier.
  if (params.tier) {
    const allowedTiers =
      params.tier === 'epic' ? ['heroic', 'paragon', 'epic'] :
      params.tier === 'paragon' ? ['heroic', 'paragon'] :
      ['heroic'];
    // LOWER(): 38 feats carry capitalized tiers in the CB data ("Paragon"
    // Sorcerous Power etc.) — an exact match hid them from every character
    // (Discord 2026-07-30). Data normalization is migration 027.
    conds.push(`LOWER(e.tier) = ANY($${idx})`); vals.push(allowedTiers); idx++;
  }

  if (params.keyword) {
    conds.push(`$${idx} = ANY(e.keywords)`); vals.push(params.keyword); idx++;
  }

  if (params.source) {
    conds.push(`e.source_book = $${idx}`); vals.push(params.source); idx++;
  }

  idx = pushSourceExclusion(conds, vals, idx, params.excludeSources);
  if (params.includeSources && params.includeSources.length > 0) {
    conds.push(`e.source_book = ANY($${idx})`); vals.push(params.includeSources); idx++;
  }

  let searchRank = '';
  const rankVals: unknown[] = [];
  if (params.prefix && /^[a-z]$/i.test(params.prefix)) {
    conds.push(`e.name ILIKE $${idx} || '%'`);
    vals.push(params.prefix);
    idx++;
  }
  if (params.search && params.search.length >= 2) {
    // translate() strips straight AND curly apostrophes from both sides so
    // "healers implement" (or an iPhone's smart-quote "Healer’s") finds
    // "Healer's Implement" (2026-08-04).
    // Text columns normalize hyphens to spaces on BOTH sides — "two handed"
    // must find prereqs that say "two-handed" (zero results
    // without the hyphen; names already normalize via translate).
    conds.push(`(
      e.name % $${idx}
      OR translate(e.name, '''’- ', '') ILIKE '%' || translate($${idx}, '''’- ', '') || '%'
      OR replace(e.prereqs, '-', ' ') ILIKE '%' || replace($${idx}, '-', ' ') || '%'
      OR replace(e.fields->>'Prerequisite', '-', ' ') ILIKE '%' || replace($${idx}, '-', ' ') || '%'
      OR replace(e.fields->>'Benefit', '-', ' ') ILIKE '%' || replace($${idx}, '-', ' ') || '%'
      OR replace(e.description, '-', ' ') ILIKE '%' || replace($${idx}, '-', ' ') || '%'
    )`); vals.push(params.search); idx++;
    // Rank name matches first: searching "Sorcerous Power" matched dozens
    // of feats on the word "power" in their text, sorted alphabetically,
    // and the exact-name feat never made the first page (the
    // same truncation family as the L27 power picker).
    // Rank params ride a SEPARATE array — the COUNT query shares `vals`
    // and would receive parameters its SQL never references.
    // Then a word inside the name, then anywhere in the name, before a
    // rules-text hit (1Dm8zXtV — the shared name tiers).
    searchRank = `(LOWER(translate(e.name, '''’- ', '')) = LOWER(translate($${idx}, '''’- ', ''))) DESC, (translate(e.name, '''’- ', '') ILIKE translate($${idx + 1}, '''’- ', '')) DESC, `
      + `(${nameTierSql('e.name', `$${idx}`).word}) DESC, (${nameTierSql('e.name', `$${idx}`).words}) DESC, (translate(e.name, '''’- ', '') ILIKE '%' || translate($${idx}, '''’- ', '') || '%') DESC, `;
    rankVals.push(params.search, `${params.search}%`); idx += 2;
  }

  const limit = Math.min(params.limit || 200, 1000);
  const offset = params.offset || 0;
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

  // Basic prerequisite filtering if context is provided
  // We do server-side exclusion of feats whose prereqs clearly don't match
  let prereqFilter = '';
  if (ctx?.raceName) {
    // Don't exclude feats with race prereqs — just annotate eligibility client-side
  }

  const countResult = await getPool().query(
    `SELECT COUNT(*)::int as total FROM entries e ${where}`, vals,
  );

  // Peek one extra row so pagination completeness is decided from the RAW
  // query, not the post-dedup item count. The parametric-shell dedup below
  // can drop rows from a page, so `items.length < limit` does NOT mean "last
  // page" — the client used to stop paginating after the first shortened page
  // (feat list stuck at A–B, tracker vFWvfyKTl3KfGzm5VQME).
  const dataResult = await getPool().query(
    `SELECT ${LIST_COLS}, e.prereqs, e.tier,
       re.category_refs, re.rules, e.fields->>'Associated Powers' AS associated_powers
     FROM entries e
     LEFT JOIN raw_elements re ON re.internal_id = e.internal_id
     ${where}
     ORDER BY ${searchRank} e.name ASC LIMIT $${idx} OFFSET $${idx + 1}`,
    [...vals, ...rankVals, limit + 1, offset],
  );
  const hasMore = dataResult.rows.length > limit;
  // Consume exactly `limit` raw rows this page; the client advances its offset
  // by the raw page size (nextOffset), never by the filtered count.
  const pageRows = dataResult.rows.slice(0, limit);

  // Pre-load weapon DB if character has weapon proficiencies (cached after first load)
  const weaponData = ctx?.weaponProficiencies?.length ? await getBaseWeaponData() : undefined;

  // Pre-load name map ONLY when context can produce redundancy hits.
  // Cached in interpreter.ts after first call — cheap on subsequent requests.
  const needsNameMap = !!(ctx?.trainedSkills?.length
    || ctx?.armorProficiencies?.length
    || ctx?.weaponProficiencies?.length);
  const nameMap = needsNameMap ? await getNameMap() : {};

  // Annotate each feat with basic eligibility and multiclass target.
  // Use slotLevel for prereq checking when provided — feat slots check prereqs
  // at the level the slot was granted, not the character's current level.
  const checkLevel = params.slotLevel ?? params.level;
  const itemsRaw = pageRows.map(row => {
    const item = mapListItem(row);
    const multiclassTarget = extractMulticlassTarget(row.category_refs);
    // Pass the MC target so the eligibility checker can block conflicting MC feats
    let eligible = checkFeatEligibility(row.prereqs, row.tier, checkLevel, ctx, multiclassTarget, weaponData);
    // The `prereqs` column and the PRINTED prerequisite are not the same
    // string: on the hand-curated rows the printed line carries atoms the
    // raw column dropped ("Genasi, acid surge racial power" prints, while
    // the column holds only "acid surge racial power"). The checker then saw
    // nothing it could block on, answered eligible/partial, and the client's
    // "Hide ineligible" filter — which drops only eligible:false — kept the
    // row: a user's Hobgoblin Warlock read Dragonborn, Genasi and Elf feats in
    // a list that says it shows only what the character qualifies for.
    //
    // So: when the raw column does not settle it, ask the printed line too.
    // Its verdict is adopted ONLY when the checker can say WHICH atom
    // refused — a bare race, class, level or ability score (`blockedBy`).
    // Adopting any full-confidence printed miss hid feats people can take:
    // "Any sorcerer multiclass feat" and "Wizard multiclass feat" (word
    // order sends them through the generic "X feat" branch), "Good or lawful
    // good alignment" (the alignment branch takes the whole OR phrase),
    // "Dragonborn, dragon breath racial trait" (the client sends only some
    // trait names), "Elf or Eladrin" for a Revenant, "any arcane class" for
    // a multiclassed fighter. All of those keep the column's answer.
    //
    // Skipped entirely without a ctx: with no character to check against,
    // the printed pass can only cost time.
    if (ctx && eligible.eligible && row.print_prereqs && row.print_prereqs !== row.prereqs) {
      eligible = adoptPrintedVerdict(eligible, checkFeatEligibility(
        row.print_prereqs, row.tier, checkLevel, ctx, multiclassTarget, weaponData));
    }
    const alreadySatisfied = needsNameMap
      ? checkAlreadySatisfied(row.rules || [], nameMap, ctx)
      : false;
    // (QmCJr3ng): the feat's printed "Associated Powers", so the list can mark the ones the character has.
    const associatedPowers = row.associated_powers
      ? String(row.associated_powers).split(',').map((s: string) => s.trim()).filter(Boolean)
      : null;
    // The feat's kinds (category_refs: "ID_INTERNAL_CATEGORY_CLASS-SPECIFIC_MULTICLASS", "…_DIVINITY"), so the client can
    // narrow a restricted feat slot (Master of Many Paths, Multiclass Mastery, the Radiant Fist) to its kind.
    const categoryRefs: string[] = Array.isArray(row.category_refs) ? row.category_refs : [];
    return { ...item, eligible: eligible.eligible, eligibilityNote: eligible.note, eligibilityConfidence: eligible.confidence, multiclassTarget, alreadySatisfied, categoryRefs, ...(associatedPowers?.length ? { associatedPowers } : {}) };
  });

  // Bug C dedup: hide parametric-shell feat generics (Skill Focus, Weapon
  // Focus, Armor/Shield/Weapon Proficiency, …) when their per-skill /
  // per-weapon / per-armor variants are present in the same result set. The
  // generic's interpreter bundle has empty rules — selecting it produces no
  // picker — so it's dead weight. The variant entries (e.g. "Skill Focus
  // (Athletics)", "Armor Proficiency: Hide") carry the actual grants and
  // their prereqs already gate visibility. Variants come in two naming
  // styles: synthesized paren entries (ID_INTERNAL_FEAT_) and original
  // compendium colon entries (ID_FMP_/ID_MMA_) — both count.
  const PARAMETRIC_SHELLS = new Set([
    'Skill Focus', 'Weapon Focus', 'Implement Focus',
    'Implement Expertise', 'Weapon Expertise',
    'Armor Proficiency', 'Shield Proficiency', 'Weapon Proficiency',
  ]);
  const variantBases = new Set<string>();
  for (const it of itemsRaw) {
    const m = it.name.match(/^(.+?) \([^)]+\)$/) || it.name.match(/^(.+?): .+$/);
    if (m && PARAMETRIC_SHELLS.has(m[1])) variantBases.add(m[1]);
  }
  const items = idsMode ? itemsRaw : itemsRaw.filter(it => {
    if (!PARAMETRIC_SHELLS.has(it.name)) return true;
    return !variantBases.has(it.name);
  });
  const total = countResult.rows[0].total - (itemsRaw.length - items.length);

  return { items, total, hasMore, nextOffset: offset + limit };
}

// ── Equipment picker ─────────────────────────────────────────

export interface EquipmentPickerParams {
  level: number;
  minLevel?: number;     // Minimum item level (default: 0/null = include mundane)
  maxLevel?: number;     // Maximum item level (for level-range browsing)
  magicItemType?: string;
  itemSlot?: string;
  rarity?: string;
  goldMax?: number;
  search?: string;
  nameExact?: string;   // exact case-insensitive name lookup (bypasses trigram)
  raceName?: string;     // Filter out race-restricted equipment (Warforged components, etc.)
  baseWeaponGroup?: string; // Filter magic weapons by base group (e.g., "Heavy Blade", "Bow", "Longsword")
  baseArmorType?: string;   // Filter magic armor by base type (e.g., "Plate", "Hide")
  /** Exact 'Armor Type' field match ("Shield", "Light", "Heavy") — the base
   *  armor rows' own type, NOT the magic-template compatibility list that
   *  baseArmorType matches. The shield slot browse needs exactly the Shield
   *  rows; without this it showed the whole armor category (
   *  tracker M8LJ9IRF). */
  armorType?: string;
  /** Exact 'Group' field match ("Staff") — the mundane weapon rows' own group. The implement browser asks
   *  for the weapon groups that are also implement types: a staff is also a quarterstaff (RC p.274), and the
   *  implement query never returns a mundane weapon (NS9wk21sBnRdVzBWfp3B). */
  weaponGroup?: string;
  /** Enchant mode: magic templates only (no mundane bases), level-ordered. */
  templatesOnly?: boolean;
  /** A shield's enchant list: the arms-slot rows (itemSlot 'Arms'; the picker keeps the shield ones) plus the
   *  magic ARMOR rows whose Armor field names shields — Shield of Turathi Defiance files as an armor template
   *  ("Heavy Shields, Light Shields") with no item slot, so the arms query never returned it. */
  shieldEnchantments?: boolean;
  excludeSources?: string[];
  includeSources?: string[];
  limit?: number;
  offset?: number;
}

// Conditional phrases that disqualify an apparent defense bonus from being applied statically
const CONDITIONAL_PHRASES = [
  'while bloodied', 'when bloodied', 'if bloodied',
  'first attack', 'first time', 'once per',
  'beast form', 'until the end', 'until the start',
  'during the first', 'on the first', 'for each',
  'whenever you', 'when you', 'if you',
];

/** Parse unconditional defense bonuses from an item Property text string. */
function parseItemDefBonuses(text: string | null | undefined): Record<string, number> | undefined {
  if (!text) return undefined;
  const lower = text.toLowerCase();
  // Skip if any conditional phrase is present anywhere in the text
  if (CONDITIONAL_PHRASES.some(p => lower.includes(p))) return undefined;

  const bonuses: Record<string, number> = {};
  // Match "+N [type] bonus to <DefenseName> defense[s]" or "+N bonus to <D1> defense and <D2> defense"
  const pattern = /\+(\d+)\s+(?:\w+\s+)?bonus\s+to\s+((?:(?:fortitude|reflex|will|ac|all\s+defenses)(?:\s+defense(?:s)?)?(?:\s+and\s+)?)+)/gi;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const val = parseInt(match[1], 10);
    const defenseStr = match[2].toLowerCase();
    const keys: string[] = [];
    if (defenseStr.includes('all defenses')) {
      keys.push('AC', 'Fortitude', 'Reflex', 'Will');
    } else {
      if (defenseStr.includes('fortitude')) keys.push('Fortitude');
      if (defenseStr.includes('reflex')) keys.push('Reflex');
      if (defenseStr.includes('will')) keys.push('Will');
      if (/\bac\b/.test(defenseStr)) keys.push('AC');
    }
    for (const k of keys) bonuses[k] = (bonuses[k] || 0) + val;
  }
  return Object.keys(bonuses).length > 0 ? bonuses : undefined;
}

/** A DM-section poison's price: the FIRST number of its printed Cost, thousands commas dropped ("6,250 GP" →
 *  6250, "50-100 gp" → 50), at most nine digits so it always fits an int. A Cost with no number — "", "—",
 *  "varies"; every assassin poison, which is prepared with Poison Use rather than bought — is NULL: no price
 *  listed, still takeable. NULL for every row that is not a poison, so it can sit last in a COALESCE. */
export const POISON_COST_SQL = `CASE WHEN e.category = 'poison'
  THEN substring(replace(COALESCE(e.fields->>'Cost', ''), ',', '') from '[0-9]{1,9}')::int END`;

/** The names a poison's own printing goes by as an ITEM row of the same level: the poison's name — Dragon 423's
 *  Umber Dust, Gibbering Grind, Grell Bile, Heart of Mimic Powder and Mind Flayer Tentacle Extract are Alchemical
 *  items too — or the name with its tier: every Heroes of Shadow assassin poison is also an Alchemical item named
 *  "Bloodroot Poison (heroic tier)", "Lich Dust (paragon tier)", "Dragon Bile (epic tier)". Four exact names rather
 *  than a LIKE pattern, so a poison's name is never read as a pattern; and compared as spelled, not through lower(),
 *  so the btree index on name answers each probe — lower() on both sides read every item of the poison's level, about
 *  30 ms more per browse with prod's 38 poisons (count + page, local DB). The compendium spells every pair alike
 *  (18 of 18). */
function poisonTwinNames(alias: string): string {
  const n = `${alias}.name`;
  return `${n}, ${n} || ' (heroic tier)', ${n} || ' (paragon tier)', ${n} || ' (epic tier)'`;
}

/** A poison the compendium ALSO carries as an item under one of those names is listed once, as the item (the item
 *  row carries the power card, and the importer's exact-name lookups must land on it). The same level is part of
 *  the match: the DMG's Insanity Mist (level 20) and Carrion Crawler Brain Juice (level 5) are other printings and
 *  stay. True for every row that is not a poison. */
export const POISON_TWIN_SQL = `CASE WHEN e.category = 'poison' THEN NOT EXISTS (
  SELECT 1 FROM entries i WHERE i.category = 'item' AND i.level = e.level AND i.name IN (${poisonTwinNames('e')})
    AND (i.is_homebrew = false OR i.is_homebrew IS NULL)) ELSE true END`;

/** The item rows listed in a hidden poison's place, so the picker's Poison type still lists every poison once and a
 *  row with no printed price says "no price listed" like the poison it stands for. Uncorrelated: Postgres builds the
 *  set once per query (about 1 ms) and probes it per row. */
export const POISON_TWIN_ITEM_IDS_SQL = `SELECT i.id FROM entries p JOIN entries i ON i.category = 'item' AND i.level = p.level
    AND i.name IN (${poisonTwinNames('p')}) AND (i.is_homebrew = false OR i.is_homebrew IS NULL)
  WHERE p.category = 'poison' AND (p.is_homebrew = false OR p.is_homebrew IS NULL)`;

/** 'assassin' (HoS / Dragon 423: "Assassin poison") or 'poison'; NULL off the
 *  poison category. */
export const POISON_KIND_SQL = `CASE WHEN e.category = 'poison'
  THEN CASE WHEN e.description ILIKE '%assassin poison%' THEN 'assassin' ELSE 'poison' END END`;

/** Picker-row extras for a DM-section poison: typed 'Poison' (the Gear list
 *  and the sheet show it; no slot infers from it, so it is carried and
 *  stacks like any consumable) and a one-line description where the row has
 *  none. Empty for every other row. */
export function poisonRowExtras(
  row: { category?: string | null; poison_kind?: string | null },
  item: { shortDescription?: string | null },
): Record<string, string> {
  if (row.category !== 'poison') return {};
  const out: Record<string, string> = { magicItemType: 'Poison' };
  if (!item.shortDescription) {
    out.shortDescription = row.poison_kind === 'assassin'
      ? 'Assassin poison (consumable) — no price listed: prepared with Poison Use, only its maker can use it (Heroes of Shadow)'
      : 'Poison (consumable; how poisons work: DMG p.50)';
  }
  return out;
}

/**
 * 0.8.363 (0xsHj4Ov: "a filter for mundane Adventuring Gear when using the Browse Gear button"): the
 * mundane rows (category 'gear') carry their printed kind in fields.Category — Gear, Component, Ammunition, Mount,
 * Transportation, Food, Drink, Lodging, Service, Musical Instrument, Building — and the browse could narrow only to
 * magic item types, so none of them had a filter. Each picker type below names the Category values it lists. A row
 * with no Category (Heroes of Shadow's Blessed Soil, MME's Traveler's Kit) is adventuring gear.
 * Ammunition also lists the magic ammunition (magic_item_type 'Ammunition'); Alchemical Items and Consumables are
 * item types the picker offered no way to reach except search.
 */
export const MUNDANE_GEAR_GROUPS: Readonly<Record<string, readonly string[]>> = {
  'Adventuring Gear': ['Gear', 'Component', ''],
  'Ammunition': ['Ammunition'],
  'Mounts and Vehicles': ['Mount', 'Transportation'],
  'Food, Drink and Lodging': ['Food', 'Drink', 'Lodging', 'Service'],
  'Musical Instruments': ['Musical Instrument'],
  'Buildings': ['Building'],
};
/** Item types the picker lists under one name. */
export const ITEM_TYPE_GROUPS: Readonly<Record<string, readonly string[]>> = {
  'Alchemical Items': ['Alchemical'],
  'Consumables': ['Potion', 'Elixir', 'Consumable', 'Other Consumable', 'Reagent', 'Whetstones'],
};

export async function getAvailableEquipment(params: EquipmentPickerParams) {
  // Include mundane weapons, armor, and gear alongside magic items.
  // superior-implement: Accurate dagger, Deadly wand, etc. — purchasable
  // implements whose properties feed the attack/damage math.
  // poison: the compendium's DM-section poisons (DMG pp.50-51, Heroes of
  // Shadow, Dragon, Dungeon) — "Poisons are consumable items (similar to
  // magic items)" (DMG p.50), but they sit in a category of their own and no
  // character could buy or take one.
  const categoryFilter = `e.category IN ('item', 'weapon', 'armor', 'gear', 'superior-implement', 'poison')`;
  const conds = [categoryFilter, `(e.is_homebrew = false OR e.is_homebrew IS NULL)`, POISON_TWIN_SQL];
  const vals: unknown[] = [];
  let idx = 1;
  // Exact-name lookups are deliberate (import pairing, enchant re-resolve) —
  // level-capping them silently broke pairing for any enchantment above the
  // default level 1 (a user's Duelist's Weapon, Discord 2026-07-29).
  // Name SEARCHES are equally deliberate — a level-9 character typing
  // "bloodthread" wants to see the +2 (item level 10); the hard cap at
  // character level hid it (Discord 2026-08-08). Browse lists
  // keep a soft cap of level+4 — the DMG treasure-parcel band, and
  // a user's recommended minimum — so level-1 lists aren't a wall of
  // epic gear. An explicit valid level bound defines the browse window and
  // therefore replaces this default cap.
  const hasExplicitLevelBounds =
    (params.minLevel !== undefined && params.minLevel > 0)
    || (params.maxLevel !== undefined && params.maxLevel > 0);
  if (!hasExplicitLevelBounds && !params.nameExact && !(params.search && params.search.length >= 2)) {
    conds.push(`(e.level IS NULL OR e.level <= $${idx})`);
    vals.push(params.level + 4);
    idx++;
  }

  if (params.magicItemType) {
    // Include both magic items of this type AND base items of the matching category
    // e.g., "Armor" should return magic armor (magic_item_type = 'Armor') AND base armor (category = 'armor')
    //
    // templatesOnly (enchant mode): magic TEMPLATES only — the base-category
    // OR plus level-NULLS-FIRST ordering floated ~100 mundane bases onto
    // page 1, so the enchant drawer offered nothing but the odd (Cursed)
    // row (a user's Bonemail, 2026-08-02).
    const mt = params.magicItemType;
    if (mt === 'Armor' || mt === 'Weapon') {
      if (params.templatesOnly) {
        conds.push(`e.magic_item_type = $${idx}`);
        vals.push(mt);
        idx++;
      } else {
        conds.push(`(e.magic_item_type = $${idx} OR e.category = $${idx + 1})`);
        vals.push(mt, mt.toLowerCase());
        idx += 2;
      }
    } else if (mt === 'Implement') {
      // Magic implement templates carry their SUBTYPE as magic_item_type
      // ("Holy Symbol", "Orb", "Staff" — never the literal 'Implement'), so
      // the old equality filter returned no magic templates at all and
      // superior implements could never be enchanted (Discord
      // 2026-07-25). Match every implement subtype plus the mundane bases.
      if (params.templatesOnly) {
        conds.push(`e.magic_item_type = ANY($${idx})`);
      } else {
        conds.push(`(e.magic_item_type = ANY($${idx}) OR e.category IN ('superior-implement', 'implement'))`);
      }
      vals.push(['Implement', 'Orb', 'Wand', 'Tome', 'Holy Symbol', 'Staff', 'Rod', 'Ki Focus', 'Totem', 'Tattoo']);
      idx++;
    } else if (mt === 'Poison') {
      // The picker's Poison type: the DM-section poisons (no magic_item_type
      // of their own), any item row typed Poison, and the Alchemical items a
      // hidden twin poison is listed as (POISON_TWIN_SQL) — as an id array,
      // so the primary key answers it and the list stays an index lookup.
      conds.push(`(e.category = 'poison' OR e.magic_item_type = $${idx} OR e.id = ANY(ARRAY(${POISON_TWIN_ITEM_IDS_SQL})))`);
      vals.push(mt);
      idx++;
    } else if (Object.prototype.hasOwnProperty.call(MUNDANE_GEAR_GROUPS, mt)) {
      // The mundane kinds (MUNDANE_GEAR_GROUPS above); Ammunition adds the magic ammunition.
      const magicAlso = mt === 'Ammunition' ? ` OR e.magic_item_type = 'Ammunition'` : '';
      conds.push(`((e.category = 'gear' AND COALESCE(e.fields->>'Category', '') = ANY($${idx}))${magicAlso})`);
      vals.push([...MUNDANE_GEAR_GROUPS[mt]]);
      idx++;
    } else if (Object.prototype.hasOwnProperty.call(ITEM_TYPE_GROUPS, mt)) {
      conds.push(`e.magic_item_type = ANY($${idx})`);
      vals.push([...ITEM_TYPE_GROUPS[mt]]);
      idx++;
    } else {
      conds.push(`e.magic_item_type = $${idx}`);
      vals.push(mt);
      idx++;
    }
  }
  if (params.itemSlot && params.shieldEnchantments) {
    // Plus any row whose Armor field names shields, whatever its type — Shield of Turathi Defiance is an Armor
    // template, Winged Shield an Arms Slot Item with no item slot — except an item for ANOTHER body slot (the
    // cursed Stone of Weight is a Neck Slot Item that happens to list shields).
    // (`fields ? 'Armor'` first: the GIN index on fields narrows the OR to rows that HAVE an Armor field — the
    // ILIKE alone scanned every item row and tripled the list's time.)
    conds.push(`(e.item_slot = $${idx} OR (e.fields ? 'Armor' AND e.fields->>'Armor' ILIKE '%shield%'
      AND (e.magic_item_type IS NULL OR e.magic_item_type NOT ILIKE '% slot item' OR e.magic_item_type = 'Arms Slot Item')))`);
    vals.push(params.itemSlot); idx++;
  } else if (params.itemSlot) { conds.push(`e.item_slot = $${idx}`); vals.push(params.itemSlot); idx++; }
  if (params.rarity) { conds.push(`e.rarity = $${idx}`); vals.push(params.rarity); idx++; }
  // A poison's price is its printed Cost ("6,250 GP"); gold_cost is empty. For
  // every other row POISON_COST_SQL is NULL and this is the old test.
  if (params.goldMax) { conds.push(`COALESCE(e.gold_cost, ${POISON_COST_SQL}) <= $${idx}`); vals.push(params.goldMax); idx++; }
  if (params.minLevel && params.minLevel > 0) { conds.push(`e.level >= $${idx}`); vals.push(params.minLevel); idx++; }
  if (params.maxLevel) { conds.push(`e.level <= $${idx}`); vals.push(params.maxLevel); idx++; }

  // Drill-down: filter magic weapons by base group/weapon name
  // Magic weapons have a 'Weapon' field like "Heavy Blade", "Heavy Blade, Light Blade",
  // "Any", "Any melee", "Any ranged", or specific names like "Longsword".
  // Match if the field contains the requested group OR is one of the wildcards.
  if (params.baseWeaponGroup) {
    conds.push(`(
      e.fields->>'Weapon' ILIKE '%' || $${idx} || '%'
      OR e.fields->>'Weapon' ILIKE 'any'
      OR e.fields->>'Weapon' ILIKE 'any melee'
      OR e.fields->>'Weapon' ILIKE 'any ranged'
      OR e.fields->>'Weapon' ILIKE 'any thrown'
    )`);
    vals.push(params.baseWeaponGroup); idx++;
  }

  // Exact base armor-type match (see the param comment — shields).
  if (params.armorType) {
    conds.push(`e.fields->>'Armor Type' = $${idx}`);
    vals.push(params.armorType); idx++;
  }

  // Exact weapon-group match (see the param comment — the implement browser's quarterstaff).
  if (params.weaponGroup) {
    conds.push(`e.fields->>'Group' = $${idx}`);
    vals.push(params.weaponGroup); idx++;
  }

  // Drill-down: filter magic armor by base type (Cloth, Leather, Hide, Chain, Scale, Plate)
  // Magic armor has an 'Armor' field with comma-separated types or "Any".
  if (params.baseArmorType) {
    conds.push(`(
      e.fields->>'Armor' ILIKE '%' || $${idx} || '%'
      OR e.fields->>'Armor' ILIKE 'any'
    )`);
    vals.push(params.baseArmorType); idx++;
  }

  // Name matches rank before trigram/description matches — searching
  // "staff of ruin" surfaced every staff-adjacent item ordered by level
  // and the actual Staff of Ruin line never reached the enchant drawer's
  // first pages (2026-07-30 — same truncation family as the
  // feat search). Rank params ride a SEPARATE array: the COUNT query
  // shares `vals` (see the feats query's rankVals note).
  if (params.nameExact) { conds.push(`LOWER(e.name) = LOWER($${idx})`); vals.push(params.nameExact); idx++; }
  else if (params.search && params.search.length >= 2) {
    // Apostrophe-insensitive both ways — "healers armor" and iPhone
    // smart-quote "Healer’s Armor" must find "Healer's Armor +6"; the
    // trigram alone misses these because the +N suffixes drag similarity
    // under the 0.3 threshold (2026-08-04).
    // 0.8.285: a magic item's text lives in its fields (Property, Power, Special) and its
    // description column is EMPTY, so "saving throw" found only the few mundane rows with a description.
    // The fields' text is searched too.
    conds.push(`(e.name % $${idx} OR translate(e.name, '''’- ', '') ILIKE '%' || translate($${idx}, '''’- ', '') || '%' OR e.description ILIKE '%' || $${idx} || '%' OR e.fields::text ILIKE '%' || $${idx} || '%')`);
    vals.push(params.search); idx++;
  }
  idx = pushSourceExclusion(conds, vals, idx, params.excludeSources);
  if (params.includeSources && params.includeSources.length > 0) { conds.push(`e.source_book = ANY($${idx})`); vals.push(params.includeSources); idx++; }

  // Race-restricted equipment filter: exclude items whose print_prereqs mention
  // a specific race the character doesn't match (Warforged components, etc.)
  if (params.raceName) {
    conds.push(`(e.print_prereqs IS NULL OR e.print_prereqs = '' OR e.print_prereqs ILIKE '%' || $${idx} || '%' OR e.print_prereqs NOT SIMILAR TO '%(Warforged|Shardmind|Revenant|Living Construct|Changeling|Kalashtar|Shifter|Wilden)%')`);
    vals.push(params.raceName); idx++;
  }

  // Name matches rank before trigram/description matches (
  // 2026-07-30 — same truncation family as the feat search). Rank params
  // ride a SEPARATE array the COUNT query never sees, and they MUST be
  // numbered here, after every filter above, so $-placeholders line up
  // with [...vals, ...equipRankVals, limit, offset]. Numbering them inside
  // the search branch left later filters (sources, race) pointing at the
  // wrong slots and 500'd every picker search (2026-07-31).
  let equipSearchRank = '';
  const equipRankVals: unknown[] = [];
  if (!params.nameExact && params.search && params.search.length >= 2) {
    // Prefix, then a word inside the name (1Dm8zXtV), then anywhere in it.
    equipSearchRank = `(translate(e.name, '''’- ', '') ILIKE translate($${idx}, '''’- ', '')) DESC, (${nameTierSql('e.name', `$${idx + 2}`).word}) DESC, (${nameTierSql('e.name', `$${idx + 2}`).words}) DESC,(translate(e.name, '''’- ', '') ILIKE translate($${idx + 1}, '''’- ', '')) DESC, `;
    equipRankVals.push(`${params.search}%`, `%${params.search}%`, params.search); idx += 3;
  }
  // An exact-name lookup (the importer's limit=1, compound-base resolution) prefers the item / weapon / armor /
  // gear row over a poison of the same name. No parameter: nothing to number.
  if (params.nameExact) equipSearchRank = `(e.category = 'poison') ASC, `;

  const limit = Math.min(params.limit || 50, 200);
  const offset = params.offset || 0;
  const where = `WHERE ${conds.join(' AND ')}`;

  const countResult = await getPool().query(
    `SELECT COUNT(*)::int as total FROM entries e ${where}`, vals,
  );

  // NOTE: the COALESCE fallback uses a CASE-WHEN regex guard rather than a bare
  // ::int cast. Some 4e source-book entries store non-numeric values in
  // fields->'Gold' (notably the em-dash literal " — " meaning "no cost"). A bare
  // (e.fields->>'Gold')::int crashes the entire query with Postgres 22P02
  // "invalid input syntax for type integer" whenever such a row is in the
  // result set, which manifested as Bug A: empty Equipment Browse drawer for
  // Armor/Weapon slots (where the WHERE clause was broad enough to include
  // the offending row). The regex guard returns NULL for non-numeric values
  // and lets the query succeed.
  const dataResult = await getPool().query(
    `SELECT ${LIST_COLS}, e.fields->>'Property' as property_field,
            e.fields->>'Armor Type' as armor_type,
            -- 0.8.304 (AEXp7Zhza5FsQAAbuh7F): the type is only the category word ("Heavy"); the
            -- CATEGORY ("Chain", "Banded Mail") is what names an armor proficiency, and the browse never had it.
            e.fields->>'Armor Category' as armor_category,
            e.fields->>'Weapon Category' as weapon_category,
            e.fields->>'Group' as weapon_group,
            e.fields->>'Enhancement' as enhancement,
            -- SB1 (Discord): mundane shields carry no 'Armor Bonus' field — their "+2" lives only in the
            -- description ("AC Bonus: +2") — so the browse chip showed nothing for a heavy or light shield.
            -- S11 (E9): a shield's bonus is the 'Shield Bonus' field (Light / Heavy / Barbed Shield carry
            -- no 'Armor Bonus' at all) — read it before falling back to the description.
            COALESCE(e.fields->>'Armor Bonus', e.fields->>'Shield Bonus', substring(e.description from 'AC Bonus: \+?(\d+)')) as armor_bonus,
            e.fields->>'Damage' as damage_field,
            COALESCE(
              e.gold_cost,
              CASE WHEN e.fields->>'Gold' ~ '^[0-9]+$'
                   THEN (e.fields->>'Gold')::int
              END,
              ${POISON_COST_SQL}
            ) as effective_gold_cost,
            ${POISON_KIND_SQL} as poison_kind${params.itemSlot ? '' : `,
            -- A poison's item printing (POISON_TWIN_ITEM_IDS_SQL). A slot's list (itemSlot) never holds one — they are
            -- slotless Alchemical consumables — so that list does not build the set.
            CASE WHEN e.category = 'item' THEN e.id IN (${POISON_TWIN_ITEM_IDS_SQL}) END as poison_twin`}${params.shieldEnchantments ? `,
            -- A shield's enchant list only: a row that says it goes on a shield where the list row cannot show it —
            -- an Armor field naming shields (Shield of Turathi Defiance, Winged Shield) or a Special that says the
            -- item can be one (Crest of Vigilance Eternal: "can be either bracers, a light shield, or a heavy
            -- shield"). The list keeps these beside the rows whose names say shield.
            (e.fields->>'Armor' ILIKE '%shield%' OR e.fields->>'Special' ~* 'can be[^.]*shield') as shield_item` : ''}
     FROM entries e ${where}
     -- e.id is the tiebreaker, not decoration: rank, level and name leave two
     -- rows that share an exact name AND level in whatever order the plan
     -- happens to produce, and the compound-item base resolution takes the
     -- FIRST nameExact hit. Without a unique final key the same character could
     -- resolve its base to a different row on a different day (pass69 review).
     ORDER BY ${equipSearchRank} e.level ${params.templatesOnly ? 'NULLS LAST' : 'NULLS FIRST'}, e.name ASC, e.id ASC LIMIT $${idx} OFFSET $${idx + 1}`,
    [...vals, ...equipRankVals, limit, offset],
  );

  return {
    items: dataResult.rows.map(row => {
      const item = mapListItem(row);
      const defBonus = parseItemDefBonuses(row.property_field);
      const extras: Record<string, any> = {};
      if (defBonus) extras.defBonus = defBonus;
      if (row.armor_type) extras.armorType = row.armor_type;
      if (row.armor_category) extras.armorCategory = row.armor_category;
      // The proficiency filter fails open without the category — every
      // weapon "assumed proficient" and the toggle no-opped (a user's
      // craghammer-filled list).
      if (row.weapon_category) extras.weaponCategory = row.weapon_category;
      if (row.weapon_group) extras.weaponGroup = row.weapon_group;
      if (row.enhancement) extras.enhancement = parseInt(row.enhancement, 10) || 0;
      // At-a-glance stats for the browse rows ("show the armor
      // bonus / the weapon's damage") — straight from the statblock fields.
      if (row.armor_bonus) extras.armorBonus = row.armor_bonus;
      if (row.damage_field) extras.damage = row.damage_field;
      // Use COALESCE'd gold cost (falls back to fields->>'Gold' when gold_cost is NULL)
      if (row.effective_gold_cost != null) extras.goldCost = row.effective_gold_cost;
      Object.assign(extras, poisonRowExtras(row, item));
      if (row.poison_twin === true) extras.poisonTwin = true;
      if (row.shield_item === true) extras.shieldItem = true;
      return Object.keys(extras).length > 0 ? { ...item, ...extras } : item;
    }),
    total: countResult.rows[0].total,
  };
}

// ── Class features for a chosen class ────────────────────────

export async function getClassFeatures(classIdOrInternalId: string) {
  const pool = getPool();

  // Accept either a UUID or an internal_id (e.g. ID_FMP_CLASS_53). The V3 builder
  // only knows the internal_id of the loaded class, so resolving here saves the
  // client an extra round-trip.
  let classId = classIdOrInternalId;
  if (classIdOrInternalId.startsWith('ID_')) {
    const r = await pool.query<{ id: string }>(
      'SELECT id FROM entries WHERE internal_id = $1 LIMIT 1',
      [classIdOrInternalId],
    );
    if (r.rows.length === 0) return [];
    classId = r.rows[0].id;
  }

  // 0.8.339 (2sPZXKNP): the features a subclass adds carry the PARENT class in their Class field —
  // Skald's Aura and Majestic Word (Hybrid) belong_to the Bard, the Bladesinger's to the Wizard — so the class
  // preview listed them as the base class's own. Only the features the class's own grant chain names are its.
  // The list is built FROM those grants when the class has them: most class features never got the belongs_to link
  // (the Wizard's Arcane Implement Mastery, Ritual Casting and Spellbook among ~5,100 — see 0.8.1xx's note), so the
  // linked rows alone showed one feature where the class has four. Grants gated by a `requires` (the Hexblade's
  // per-pact variants) are left out of the preview; the chosen one reaches the character through the build itself.
  let grantedByClass: string[] | null = null;
  if (classIdOrInternalId.startsWith('ID_')) {
    try {
      const bundle = await getEntryBundle(classIdOrInternalId);
      const seen = new Set<string>();
      const ordered: string[] = [];
      for (const entry of bundle) {
        for (const node of (entry.rules ?? []) as Array<{ tag?: string; attrs?: Record<string, string> }>) {
          if (node.tag !== 'grant' || !/^class feature$/i.test(node.attrs?.type ?? '') || !node.attrs?.name) continue;
          if (node.attrs.requires) continue;
          if (!seen.has(node.attrs.name)) { seen.add(node.attrs.name); ordered.push(node.attrs.name); }
        }
      }
      grantedByClass = ordered.length ? ordered : null;
    } catch { grantedByClass = null; }
  }
  if (grantedByClass) {
    const { rows } = await pool.query(
      `SELECT ${LIST_COLS} FROM entries e WHERE e.internal_id = ANY($1) AND e.category = 'class-feature'
       ORDER BY e.level NULLS FIRST, e.name`,
      [grantedByClass],
    );
    if (rows.length) return rows.map(mapListItem);
  }

  // Exclude features that are CHOICE OPTIONS of another class-feature
  // (e.g. Aegis of Assault is an option of "Swordmage Aegis"). These should
  // only appear in the summary after the user picks one — the existing
  // InlineChoices flow handles surfacing the chosen variant via
  // resolvedChoices. Without this filter, the V3 store's getClassFeatures
  // call would surface every option as if it were granted.
  // Signal: raw_elements.category_refs contains another CLASS_FEATURE id.
  const { rows } = await pool.query(
    `SELECT ${LIST_COLS}
     FROM entries e
     JOIN entry_relationships r ON r.from_entry_id = e.id
     LEFT JOIN raw_elements re ON re.internal_id = e.internal_id
     WHERE r.to_entry_id = $1
       AND r.relationship = 'belongs_to'
       AND e.category = 'class-feature'
       AND NOT (
         re.category_refs IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM unnest(re.category_refs) AS ref
           WHERE ref LIKE '%CLASS_FEATURE%'
         )
       )
     ORDER BY e.level NULLS FIRST, e.name`,
    [classId],
  );
  return rows.map(mapListItem);
}

// ── Racial traits for a chosen race ──────────────────────────

export async function getRacialTraits(raceId: string) {
  const { rows } = await getPool().query(
    `SELECT ${LIST_COLS}
     FROM entries e
     JOIN entry_relationships r ON r.from_entry_id = e.id
     WHERE r.to_entry_id = $1
       AND r.relationship = 'racial_trait_of'
     ORDER BY e.name`,
    [raceId],
  );
  return rows.map(mapListItem);
}

// ── Granted powers for an entry (racial trait, class feature) ─

export async function getGrantedEntries(entryId: string) {
  const { rows } = await getPool().query(
    `SELECT ${LIST_COLS}
     FROM entries e
     JOIN entry_relationships r ON r.to_entry_id = e.id
     WHERE r.from_entry_id = $1
       AND r.relationship = 'grants'
     ORDER BY e.name`,
    [entryId],
  );
  return rows.map(mapListItem);
}

// ── Prerequisite checking ─────────────────────────────────────
// Parses the machine-readable prereqs string from the XML.
//
// ENFORCED:
//   - level / tier
//   - race name
//   - class name
//   - ability scores (Str 13, Dex 15, etc.)
//   - trained skills ("trained in Stealth")
//   - class features by name ("Sneak Attack class feature")
//   - selected feats by name ("Weapon Expertise feat")
//   - deity worship ("must worship Bahamut")
//   - power source ("any martial class" / "any arcane class")
//   - racial powers ("fey step racial power" / "dragon breath racial power")
//   - armor proficiency ("proficiency with chainmail" / "proficiency with light shields")
//   - weapon proficiency ("proficiency with longsword" / "proficiency with greatbow or
//     longbow" / "proficient with a quarterstaff" / "proficiency with the dagger")
//
// NOT ENFORCED (shown as unchecked):
//   - specific non-racial power prereqs ("healing word power")
//   - multiclass feat chains
//   - or-style dual requirements ("fighter or rogue")
//   - free-text conditions
//   - negation/exclusion patterns

/** Race and class vocabularies for the printed-prerequisite grammar. Module
 *  scope: they are constant, and rebuilding them per feat row cost more than
 *  the checks they serve. */
const RACE_NAME_VOCABULARY: ReadonlySet<string> = new Set(['dragonborn', 'dwarf', 'eladrin', 'elf', 'halfling', 'half-elf', 'half-orc',
  'human', 'tiefling', 'genasi', 'goliath', 'deva', 'gnome', 'changeling', 'warforged',
  'shifter', 'kalashtar', 'minotaur', 'githzerai', 'shardmind', 'wilden', 'revenant',
  'shade', 'vryloka', 'pixie', 'satyr', 'hamadryad', 'drow', 'kobold', 'bugbear', 'goblin',
  'longtooth shifter', 'razorclaw shifter', 'mul', 'thri-kreen', 'bullywug', 'kenku',
  'bladeling', 'hobgoblin', 'orc', 'githyanki', 'duergar', 'gnoll',
  'shadar-kai', 'svirfneblin', 'tinker gnome', 'deep gnome',
  // Dragonlance draconian subraces (Dragon Magazine 421+)
  'bozak', 'kapak', 'baaz', 'aurak', 'sivak', 'draconian']);

const CLASS_NAME_VOCABULARY: ReadonlySet<string> = new Set(['fighter', 'wizard', 'cleric', 'rogue', 'ranger', 'paladin', 'warlock',
  'warlord', 'barbarian', 'bard', 'druid', 'sorcerer', 'avenger', 'invoker', 'shaman',
  'warden', 'ardent', 'battlemind', 'monk', 'psion', 'runepriest', 'seeker', 'artificer',
  'assassin', 'swordmage', 'vampire', 'blackguard', 'cavalier', 'hexblade', 'knight',
  'sentinel', 'scout', 'hunter', 'mage', 'warpriest', 'slayer', 'berserker', 'skald',
  'binder', 'executioner', 'bladesinger', "sha'ir"]);

/**
 * 0.8.349 (B-HYB — RFacxYZDQIPg6sgB6tak, q3x1XcOywpW4uTX0gTuE): a positive "Hybrid <class>" atom
 * — Dread Smite's "Blackguard or Hybrid Blackguard", Assassin's Strike (Hybrid)'s and the Hybrid Poison Use rows'
 * "Hybrid Executioner" (Dragon 400). It is met by a hybrid character one of whose halves is that class and by nobody
 * else, at full confidence. Before, a hybrid half read it through the "<feature> <class>" compound branch ("hybrid"
 * as a feature name — met only when some granted name happened to contain the word) and a plain class read it as
 * unchecked, so it could neither be relied on to open nor to close.
 *
 * `null` when the atom is not that shape (the caller goes on to its other branches); `undefined` when there is no
 * class in the context to judge by.
 */
function hybridClassAtomMet(lower: string, ctx: BuildContext | undefined): boolean | null | undefined {
  const m = lower.match(/^hybrid\s+(.+)$/);
  if (!m || !CLASS_NAME_VOCABULARY.has(m[1])) return null;
  const halves = (ctx?.hybridClassNames ?? []).map(h => h.toLowerCase().replace(/^hybrid\s+/, ''));
  if (halves.length > 0) return halves.includes(m[1]);
  if (!ctx?.className) return undefined;
  return false;
}

/** Legacy feature names feats reference but the data never grants: the
 *  character gets the chosen OPTION ("Two-handed Weapon Talent"), while
 *  PHB1-era feats require the parent ("Fighter Weapon Talent class
 *  feature") -- no entry by that name exists, so those feats could never
 *  light up (tracker ukybPtkk). Seeded whenever an option is
 *  present; every class-feature check site reads the resulting set. */
const FEATURE_NAME_ALIASES: ReadonlyArray<{ parent: string; options: string[] }> = [
  { parent: 'fighter weapon talent', options: ['one-handed weapon talent', 'two-handed weapon talent'] },
];

interface CtxDerivedSets {
  trainedSkillsLower: Set<string>;
  countsAsLower: Set<string>;
  classFeatureNamesLower: Set<string>;
  selectedFeatNamesLower: Set<string>;
  grantedFeatNamesLower: Set<string>;
}

const CTX_SETS_CACHE = new WeakMap<object, CtxDerivedSets>();
const EMPTY_CTX_SETS: CtxDerivedSets = {
  trainedSkillsLower: new Set(), countsAsLower: new Set(),
  classFeatureNamesLower: new Set(), selectedFeatNamesLower: new Set(),
  grantedFeatNamesLower: new Set(),
};

/** The lowercased lookup sets one build context implies. Cached on the ctx
 *  object -- a request builds its ctx once and never mutates it, so the whole
 *  feats page pays for this once instead of per row. */
function ctxDerivedSets(ctx?: BuildContext): CtxDerivedSets {
  if (!ctx) return EMPTY_CTX_SETS;
  const cached = CTX_SETS_CACHE.get(ctx as object);
  if (cached) return cached;
  const classFeatureNamesLower = new Set([
    ...(ctx.classFeatureNames ?? []),
    ...(ctx.hybridClassFeatureNames ?? []),
  ].map(s => s.toLowerCase()));
  for (const a of FEATURE_NAME_ALIASES) {
    if (a.options.some(o => [...classFeatureNamesLower].some(f => f.includes(o)))) {
      classFeatureNamesLower.add(a.parent);
    }
  }
  const built: CtxDerivedSets = {
    trainedSkillsLower: new Set((ctx.trainedSkills ?? []).map(s => s.toLowerCase())),
    countsAsLower: new Set((ctx.countsAsClasses ?? []).map(s => s.toLowerCase())),
    classFeatureNamesLower,
    selectedFeatNamesLower: new Set((ctx.selectedFeatNames ?? []).map(s => s.toLowerCase())),
    grantedFeatNamesLower: new Set((ctx.grantedFeatNames ?? []).map(s => s.toLowerCase())),
  };
  CTX_SETS_CACHE.set(ctx as object, built);
  return built;
}

/**
 * Which of the two readings of a feat's prerequisites the list publishes.
 *
 * `column` is the answer from the `prereqs` column, `printed` the answer from
 * the printed prerequisite. The printed one only overrules an eligible column
 * verdict when it is a confirmed miss AND the checker can name the kind of
 * atom that refused — see EligibilityResult.blockedBy for why anything looser
 * hides feats people can take.
 */
export function adoptPrintedVerdict(
  column: EligibilityResult, printed: EligibilityResult,
): EligibilityResult {
  if (!column.eligible) return column;
  if (printed.eligible) return column;
  if (printed.confidence !== 'full') return column;
  if (!printed.blockedBy) return column;
  return printed;
}

export interface EligibilityResult {
  eligible: boolean;
  note: string;
  confidence: 'full' | 'partial' | 'unchecked';
  /**
   * WHICH kind of atom refused the feat, on the few branches whose reading is
   * unambiguous: a bare race name, a bare class name, a printed level, a
   * printed ability score. Absent everywhere else — including every or-group,
   * alignment phrase, proficiency, deity, feature and "any X class" branch,
   * whose grammars are loose enough that a confident-looking miss is often
   * the parser and not the character.
   *
   * The feats list uses it to decide whether a verdict read off the PRINTED
   * prerequisite (which is not always the same string as the `prereqs`
   * column) may overrule an eligible verdict read off the column. Adopting
   * ANY full-confidence printed miss hid feats people can take: "Any sorcerer
   * multiclass feat", "Good or lawful good alignment", "Dragonborn, dragon
   * breath racial trait", "Elf or Eladrin" for a Revenant, "any arcane class"
   * for a multiclassed fighter.
   */
  blockedBy?: 'race' | 'class' | 'level' | 'ability';
}

/** Normalize a deity name/phrase for matching: lowercase, strip a leading
 *  article, collapse whitespace, fold accents. The data itself is
 *  inconsistent about diacritics — Eyes of Selune's prereq says "worship
 *  Selune" while the deity entry is "Selûne" (wave-2 P2), so both sides
 *  fold through NFKD before comparing. */
function normDeity(s: string): string {
  // Trim/collapse BEFORE stripping the article — a leading space (e.g. from a
  // ", The Raven Queen" CSV split) would otherwise leave "the" un-anchored.
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().trim().replace(/\s+/g, ' ').replace(/^(?:the|a|an)\s+/, '').trim();
}

/**
 * Does the character's deity CSV satisfy a required deity phrase?
 * Handles multi-word names ("the Raven Queen"), leading articles, and partial
 * names in the data (prereq "Berronar" vs deity "Berronar Truesilver").
 * Any one deity in the comma-joined list (primary + "also worships") counts.
 */
/** "erathis" → "Erathis", "the raven queen" → "the Raven Queen" (the note's spelling of a lowercased clause). */
function titleDeity(s: string): string {
  return s.replace(/\b([a-z])([a-z']*)/g, (w, a: string, b: string) => (/^(?:the|of|and|a|an)$/.test(w) ? w : a.toUpperCase() + b));
}

function deitySatisfies(deityCsv: string, wantRaw: string): boolean {
  const want = normDeity(wantRaw);
  if (!want) return false;
  const list = deityCsv.split(',').map(normDeity).filter(Boolean);
  return list.some(d => d === want || d.startsWith(want + ' ') || want.startsWith(d + ' '));
}

// The 17 skills — bare skill-name OR alternatives ("training in Acrobatics
// or Bluff") check against this before falling through as unknown.
const SKILL_NAMES_LOWER = new Set(['acrobatics', 'arcana', 'athletics', 'bluff',
  'diplomacy', 'dungeoneering', 'endurance', 'heal', 'history', 'insight',
  'intimidate', 'nature', 'perception', 'religion', 'stealth', 'streetwise', 'thievery']);

/**
 * A comma OR list of weapons prints its "proficiency with" once and its
 * property qualifier once: "proficiency with any two-handed axe, two-handed
 * hammer, or two-handed pick" (Moradin's Forge Student), "any axe, hammer, or
 * mace that has the versatile property" (Kulkor Battlearm Student). Split on
 * the commas, only the first alternative kept the words that make it a
 * proficiency check and only the last kept the property, so the others fell
 * out as unknown tokens and the group degraded to "Unchecked". Every
 * alternative gets both back.
 */
export function distributeProficiencyList(alts: string[]): string[] {
  const lead = alts[0]?.match(/^(proficien(?:cy|t) with)\s+/i);
  if (!lead || alts.length < 2) return alts;
  const prop = alts[alts.length - 1].match(/\s+((?:that\s+has|with)\s+the\s+.+?\s+property)$/i);
  return alts.map((alt, i) => {
    let out = i === 0 || /^proficien(?:cy|t) with\s/i.test(alt) ? alt : `${lead[1]} ${alt}`;
    if (prop && i < alts.length - 1 && !/\sproperty$/i.test(out)) out = `${out} ${prop[1]}`;
    return out;
  });
}

/**
 * Multiclass Versatility (PHB2 p.67): "You can take class-specific multiclass
 * feats for more than one class." The CB data grants it as a Bard class
 * feature (ID_FMP_CLASS_FEATURE_697) and the client sends every granted name
 * as classFeatureNames, so the feature is read first; every bard has it by
 * class, so the class name is the backstop for a lighter ctx. A hybrid bard
 * prints only Skill Versatility in the data, and gets no licence by name.
 */
export function hasMulticlassVersatility(ctx?: BuildContext): boolean {
  if (!ctx) return false;
  const names = ctxDerivedSets(ctx).classFeatureNamesLower;
  if (names.has('multiclass versatility')) return true;
  // 0.8.362 (OK0qE0hH): the licence itself is the element the feature grants — Multiclass Versatility and
  // Traveler's Harlequin's Master of Many Paths ("You can choose class-specific multiclass feats from more than one
  // class") both grant ID_INTERNAL_INTERNAL_UNLIMITED_MULTICLASS, named "Unlimited Multiclass", which the client sends
  // with every other granted name.
  if (names.has('unlimited multiclass') || names.has('master of many paths')) return true;
  return (ctx.className ?? '').trim().toLowerCase() === 'bard';
}

export function checkFeatEligibility(
  prereqs: string | null,
  tier: string | null,
  charLevel: number,
  ctx?: BuildContext,
  thisFeatMcTarget?: string,  // MC class this specific feat grants (if any) — used for conflict check
  weaponData?: Map<string, { category: string; group: string; properties?: string; hands?: string }>,
): EligibilityResult {
  // Enforce tier-based minimum level even if prereqs are empty
  if (tier) {
    const tierLower = tier.toLowerCase();
    if (tierLower === 'paragon' && charLevel < 11) {
      return { eligible: false, note: 'Requires level 11 (Paragon tier)', confidence: 'full', blockedBy: 'level' };
    }
    if (tierLower === 'epic' && charLevel < 21) {
      return { eligible: false, note: 'Requires level 21 (Epic tier)', confidence: 'full', blockedBy: 'level' };
    }
  }

  if (!prereqs || prereqs.trim() === '') {
    return { eligible: true, note: '', confidence: 'full' };
  }

  // Smart-apostrophe fold (wave-2 P2/P9): 9 prereq rows write "Warlock’s
  // Curse" (U+2019) while the element names use straight apostrophes —
  // every name comparison downstream missed them.
  prereqs = prereqs.replace(/[’‘]/g, "'");

  // MC conflict: 4e allows only one multiclass; block feats for a second MC class.
  // Multiclass Versatility (PHB2 p.67) is the bard's licence to take class-specific
  // multiclass feats for more than one class — (Discord 2026-09-26): a bard
  // multiclassed into Paladin saw Battle Awareness refused with "Already
  // multiclassing into Paladin".
  if (thisFeatMcTarget && ctx?.multiclassTargets && ctx.multiclassTargets.length > 0
      && !hasMulticlassVersatility(ctx)) {
    const alreadyThisClass = ctx.multiclassTargets.some(t => t.toLowerCase() === thisFeatMcTarget.toLowerCase());
    if (!alreadyThisClass) {
      return { eligible: false, confidence: 'full', note: `Already multiclassing into ${ctx.multiclassTargets[0]}` };
    }
  }

  // Oxford-comma OR lists ("elemental origin, Born of the Elements feat,
  // or any elemental power" — Emergent Primordial) must NOT flatten into
  // AND clauses: the plain [;,] split hard-blocked everyone on whichever
  // alternative they lacked (a user's Genasi). A section whose last
  // comma part starts with "or " is one group of alternatives.
  const parts: string[] = [];
  const orGroups: string[][] = [];
  for (const section of prereqs.split(';').map(s => s.trim()).filter(Boolean)) {
    const commaParts = section.split(',').map(s => s.trim()).filter(Boolean);
    if (commaParts.length > 1 && /^or\s+/i.test(commaParts[commaParts.length - 1])) {
      orGroups.push(distributeProficiencyList(commaParts.map(c => c.replace(/^or\s+/i, '').trim())));
    } else {
      for (const c of commaParts) {
        // Comma-less alternatives ("Fey origin or Fey Bond feat") are
        // or-groups too — flattened, the whole string became one unknown
        // token a later branch hard-blocked (a user's Fey Cantrip).
        // ONLY when every alternative is individually recognizable as a
        // feat/trait/origin: skill, weapon-group, and power or-lists have
        // their own downstream handling and must flow through untouched
        // (the first cut broke all three — unit net).
        const alts = /\s+or\s+/i.test(c) && !knownFeatNames?.has(c.toLowerCase())
          && !knownRacialTraitNames?.has(c.toLowerCase())
          ? c.split(/\s+or\s+/i).map(s => s.trim()).filter(Boolean)
          : null;
        const recognizable = alts?.every(a => {
          const al = a.toLowerCase().replace(/\s+feat$/, '');
          return knownFeatNames?.has(al) || knownRacialTraitNames?.has(al)
            || /^(natural|fey|shadow|immortal|elemental|aberrant)\s+origin$/.test(a.toLowerCase())
            // "Psionic Augmentation class feature or Psuedo Psionic
            // Augmentation class feature" (Psionic Celerity and the other
            // augment feats): unsplit, the class-feature branch read the
            // whole string as ONE feature name and hard-blocked every
            // Ardent, Battlemind and Psion (AY4JcHHi).
            || /\S\s+class feature$/.test(a.toLowerCase());
        });
        if (alts && recognizable) {
          orGroups.push(alts);
        } else {
          parts.push(c);
        }
      }
    }
  }
  const unchecked: string[] = [];

  // Evaluate each OR group: any fully-eligible alternative passes; any
  // partially-checkable alternative degrades to advisory; only when every
  // alternative is a confirmed miss does the group block.
  for (const group of orGroups) {
    const results = group.map(alt => checkFeatEligibility(alt, null, charLevel, ctx, undefined, weaponData));
    if (results.some(r => r.eligible && r.confidence === 'full')) continue;
    // Uncheckable alternatives ("any elemental power") come back as
    // partial — not a confirmed miss, so the group degrades to advisory.
    if (results.some(r => r.eligible || r.confidence === 'partial')) {
      unchecked.push(group.join(' or '));
      continue;
    }
    // Power-id alternative lists would print as raw ID soup — the list
    // row's printPrereqs already says it in English ("Any ranger at-will
    // attack power that has a level").
    if (group.every(alt => /^id_fmp_power_\d+$/i.test(alt.trim()))) {
      return { eligible: false, confidence: 'full', note: 'Requires one of its listed powers' };
    }
    return { eligible: false, confidence: 'full', note: `Requires one of: ${group.join('; ')}` };
  }

  const raceNames = RACE_NAME_VOCABULARY;
  const classNames = CLASS_NAME_VOCABULARY;

  // Per-context sets, built ONCE per request rather than once per feat row:
  // the feats list ran this block 200 times a page (about 7 ms of the 13 ms
  // the annotation pass cost), and every or-group alternative recursed into
  // it again. Keyed on the ctx object, which parseCtx builds fresh per
  // request and nothing mutates afterwards.
  const sets = ctxDerivedSets(ctx);
  const trainedSkillsLower = sets.trainedSkillsLower;
  const countsAsLower = sets.countsAsLower;
  const classFeatureNamesLower = sets.classFeatureNamesLower;
  const selectedFeatNamesLower = sets.selectedFeatNamesLower;
  const grantedFeatNamesLower = sets.grantedFeatNamesLower;

  for (const part of parts) {
    // Normalize: strip trailing punctuation, collapse interior whitespace
    const lower = part.toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim();

    // Negation/exclusion clauses. The data encodes "you can't multiclass
    // into your own class" as explicit id exclusions on every MC feat
    // ("!ID_FMP_CLASS_3" on Student of the Sword = not-fighter) and
    // essentials/power lists use name forms ("!Sentinel", "!Hybrid
    // Sentinel"). These were skipped wholesale, so a fighter saw fighter
    // multiclass feats as takeable.
    if (lower.startsWith('!')) {
      const negated = part.trim().slice(1).trim();
      const negLower = negated.toLowerCase();
      const idM = negLower.match(/^id_fmp_(?:hybrid_)?class_\d+$/);
      if (idM) {
        const negId = negated.toUpperCase();
        if (ctx?.classId?.toUpperCase() === negId
          || (ctx?.hybridClassIds ?? []).some(h => h.toUpperCase() === negId)) {
          return { eligible: false, confidence: 'full', note: `Not available to your class` };
        }
        continue;
      }
      // Name form: "!Mage", "!Sentinel", "!Hybrid Sentinel". Matches the
      // character's BASE class or hybrid halves only — NEVER counts-as:
      // an MC feat grants "Fighter CountsAsClass", and per the multiclass
      // rules that must not lock you out of the other Fighter multiclass
      // feats. Essentials subclasses are covered by their own
      // className ("Knight"), not the parent they count as.
      if (classNames.has(negLower.replace(/^hybrid\s+/, ''))) {
        const target = negLower.replace(/^hybrid\s+/, '');
        const isHybridForm = negLower.startsWith('hybrid ');
        const hybridLower = (ctx?.hybridClassNames ?? []).map(h => h.toLowerCase());
        const hit = isHybridForm
          ? hybridLower.includes(target)
          : ((ctx?.className ?? '').toLowerCase() === target
            || hybridLower.includes(target));
        if (hit) return { eligible: false, confidence: 'full', note: `Not available to your class` };
        continue;
      }
      // 0.8.349: "!ID_FMP_CLASS_FEATURE_<n>" — not available to a character who has that class feature.
      if (RAW_CLASS_FEATURE_ID.test(negLower)) {
        const feature = classFeatureIdToName?.get(negLower);
        if (feature && (classFeatureNamesLower.has(feature.lower)
          || (ctx?.grantedPowerNames ?? []).some(n => n.toLowerCase() === feature.lower))) {
          return { eligible: false, confidence: 'full', note: `Not available with ${feature.display}` };
        }
        continue;
      }
      // Other negations (bloodlines) — not evaluated.
      continue;
    }
    if (lower.startsWith('~')) continue;

    // Power-id prerequisite lists ("ID_FMP_POWER_917 or …" — Archery
    // Mastery requires a ranger at-will). The OR grouping above hands each
    // id here singly; match against the character's selected power ids so
    // the alternative resolves full-confidence either way (
    // greyed-but-not-hidden feats).
    if (/^id_fmp_power_\d+$/.test(lower)) {
      if (!ctx?.selectedPowerIds) { unchecked.push(part); continue; }
      if (ctx.selectedPowerIds.some(pid => pid.toLowerCase() === lower)) continue;
      return { eligible: false, confidence: 'full', note: 'Requires a specific power' };
    }

    // Racial-trait ID atoms ("Goblin, ID_FMP_RACIAL_TRAIT_714" — Goblin
    // Feint blocked every goblin and printed the raw id):
    // resolve to the trait's name and check what the character carries.
    // 0.8.353 (B-RULES4): a positive raw class id ("ID_FMP_CLASS_722" = Mage — Renegade Red Wizard's theme
    // prerequisite) is judged against the class id the context carries; without one it stays unchecked.
    if (/^id_fmp_(?:hybrid_)?class_\d+$/.test(lower)) {
      if (!ctx?.classId) { unchecked.push(part); continue; }
      const want = lower.toUpperCase();
      if (ctx.classId.toUpperCase() === want || (ctx.hybridClassIds ?? []).some(h => h.toUpperCase() === want)) continue;
      return { eligible: false, confidence: 'full', note: `Requires ${classIdToName?.get(lower) ?? 'a specific class'}` };
    }

    // 0.8.353 (B-RULES4): a subrace id ("ID_TIV_SUBRACE_DRAGON_405_1" = Llewyrr Elf (Eladrin), Knight of Synnoria's
    // theme prerequisite) is a racial-trait row like the ids below; it read as an unknown word before.
    if (/^id_fmp_racial_trait_\d+$/.test(lower) || /^id_[a-z0-9]+_subrace_[a-z0-9_-]+$/.test(lower)) {
      const trait = racialTraitIdToName?.get(lower);
      if (!trait) { unchecked.push(part); continue; }
      const has = ctx?.racialTraitNames?.some(t => t.toLowerCase() === trait.lower)
        || classFeatureNamesLower.has(trait.lower)
        || grantedFeatNamesLower.has(trait.lower)
        || (ctx?.grantedPowerNames ?? []).some(n => n.toLowerCase() === trait.lower);
      if (!has) {
        return { eligible: false, confidence: 'full', note: `Requires ${trait.display}` };
      }
      continue;
    }

    // 0.8.349 (from the data lane): a raw class-feature id ("ID_FMP_CLASS_FEATURE_395" — Templar's Domain carried one
    // until migration 088) used to fall to the final pass and come back "May require: ID_FMP_CLASS_FEATURE_395",
    // ineligible for every character. Resolved like the racial-trait ids above: the feature's name against the
    // character's class features (and granted powers, which the client sends the same list as).
    if (RAW_CLASS_FEATURE_ID.test(lower)) {
      const feature = classFeatureIdToName?.get(lower);
      if (!feature) { unchecked.push(part); continue; }
      const has = classFeatureNamesLower.has(feature.lower)
        || (ctx?.grantedPowerNames ?? []).some(n => n.toLowerCase() === feature.lower);
      if (!has) {
        if (!ctx?.classFeatureNames) { unchecked.push(part); continue; }
        return { eligible: false, confidence: 'full', note: `Requires ${feature.display}` };
      }
      continue;
    }

    // Level: "11th level" or "11th-level" (some entries use hyphenated form)
    const levelMatch = lower.match(/^(\d+)(?:st|nd|rd|th)[- ]level$/);
    if (levelMatch) {
      if (charLevel < parseInt(levelMatch[1], 10)) {
        return { eligible: false, confidence: 'full', note: `Requires level ${levelMatch[1]}`, blockedBy: 'level' };
      }
      continue;
    }

    // "Nth level or higher utility power" — requires a selected utility power at level N+
    const utilityLevelMatch = lower.match(/^(\d+)(?:st|nd|rd|th)[- ]level or higher utility power$/);
    if (utilityLevelMatch) {
      const minLevel = parseInt(utilityLevelMatch[1], 10);
      if (ctx?.selectedPowerNames && ctx.selectedPowerNames.length > 0) {
        // We only have names, not levels — mark as partial
        unchecked.push(part);
      } else {
        unchecked.push(part);
      }
      // Soft check: if character level is below the minimum utility power level, block
      if (charLevel < minLevel) {
        return { eligible: false, confidence: 'full', note: `Requires level ${minLevel} or higher utility power` };
      }
      continue;
    }

    // Tier
    if (/^(heroic|paragon|epic) tier$/.test(lower)) continue;

    // Trained in skill: "trained in X", "training in X", or "trained in X or Y [or Z...]"
    // (Bug #3: feats like Inner Compass and Poisoner have "Trained in Dungeoneering or Nature";
    // pre-fix, the "or"-list version fell through and produced eligible-with-warning.)
    // Powers phrase it as a sentence: "You must be trained in Acrobatics."
    const trainedMatch = lower.match(/^(?:you must (?:have|be) )?(?:trained|training) in (.+)$/);
    if (trainedMatch) {
      // Capture group is the full skill list — split on " or " to support OR-of-skills
      const requiredSkills = trainedMatch[1].split(/\s+or\s+/).map(s => s.trim()).filter(Boolean);
      // Strict check: if trainedSkills context is provided at all, enforce it.
      // (An empty array is valid context — the character has zero trained skills.)
      if (ctx?.trainedSkills !== undefined) {
        const satisfied = requiredSkills.some(s => trainedSkillsLower.has(s));
        if (!satisfied) {
          return {
            eligible: false,
            confidence: 'full',
            note: requiredSkills.length === 1
              ? `Requires trained in ${requiredSkills[0]}`
              : `Requires trained in ${requiredSkills.join(' or ')}`,
          };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Class feature: "Sneak Attack class feature" or "Combat Challenge class feature"
    const featureMatch = lower.match(/^(.+?)\s+class feature$/);
    if (featureMatch) {
      if (classFeatureNamesLower.size > 0) {
        // Check if any class feature name contains the referenced name
        const reqFeature = featureMatch[1];
        const hasFeature = [...classFeatureNamesLower].some(f => f.includes(reqFeature));
        if (!hasFeature) {
          return { eligible: false, confidence: 'full', note: `Requires ${part}` };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // "Any class-specific multiclass feat" (Acolyte/Novice/Adept Power) —
    // met by holding ANY multiclass feat (they're all class-specific).
    // Distinct phrasing from "any multiclass <class> feat" below (
    // second report after v0.6.141).
    if (/^any class-specific multiclass feat/.test(lower)) {
      if (ctx?.multiclassTargets !== undefined) {
        if (ctx.multiclassTargets.length === 0) {
          return { eligible: false, confidence: 'full', note: 'Requires a class-specific multiclass feat' };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Multiclass chain: "any multiclass feat". MUST run before the generic
    // "X feat" pattern below, which shadowed it (read it as a feat named
    // "any multiclass" — the branch further down was dead code).
    if (lower === 'any multiclass feat' || lower.startsWith('any multiclass feat')) {
      if (ctx?.multiclassTargets !== undefined) {
        if (ctx.multiclassTargets.length === 0) {
          return { eligible: false, confidence: 'full', note: 'Requires a multiclass feat' };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // 0.8.362 (zkYg1hhH): "Any multiclass encounter feat, Any multiclass daily feat, Any multiclass utility
    // feat" (Paragon Multiclassing, PHB p.209) names a power-swap feat by the usage it swaps — Novice Power swaps an
    // encounter power, Acolyte Power a utility, Adept Power a daily. The class clause below read "encounter" as a class
    // and refused the path for everyone. Judged against the usages the client says the build's swap feats swap.
    const mcUsageMatch = lower.match(/^any multiclass\s+(at-will|encounter|daily|utility)\s+feat$/);
    if (mcUsageMatch) {
      const usage = mcUsageMatch[1];
      if (ctx?.multiclassSwapUsages !== undefined) {
        if (!ctx.multiclassSwapUsages.some(u => u.trim().toLowerCase() === usage)) {
          return { eligible: false, confidence: 'full', note: `Requires a multiclass feat that swaps ${/^[ae]/.test(usage) ? 'an' : 'a'} ${usage} power` };
        }
        continue;
      }
      if (ctx?.multiclassTargets !== undefined && ctx.multiclassTargets.length === 0) {
        return { eligible: false, confidence: 'full', note: 'Requires a multiclass feat' };
      }
      unchecked.push(part);
      continue;
    }

    // Class-specific multiclass chain: "any multiclass sorcerer feat"
    // (Sorcerous Power). Same shadow: the "X feat" pattern read it as a
    // feat literally named "Any multiclass sorcerer" and blocked
    // (a user's level-30 sweep).
    const mcClassMatch = lower.match(/^any multiclass\s+([\w' -]+?)\s+feat/);
    if (mcClassMatch && mcClassMatch[1] !== 'feat') {
      if (ctx?.multiclassTargets !== undefined) {
        const want = mcClassMatch[1].trim();
        const has = ctx.multiclassTargets.some(t => t.toLowerCase() === want);
        if (!has) {
          return { eligible: false, confidence: 'full', note: `Requires a multiclass ${want} feat` };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // "paragon multiclassing as a <class>" / "in a <source> class": the character must have taken Paragon
    // Multiclassing (as that class, or one of that power source). 0.8.365: judged against the class the client says
    // the character paragon multiclasses as (judgeParagonMulticlassClause); before, the clause was never checked.
    const pmcVerdict = judgeParagonMulticlassClause(lower, ctx);
    if (pmcVerdict) {
      if (pmcVerdict === 'met') continue;
      if (pmcVerdict === 'unchecked') { unchecked.push(part); continue; }
      return { eligible: false, confidence: 'full', note: pmcVerdict.note };
    }

    // 0.8.342 (PAvgJySC4y6gJGlCremY): "<X> Bloodline feat" names a feat FAMILY, not a feat — Scent of
    // Blood's "Vampire Bloodline feat" is met by any feat of the vampire bloodline (Vampiric Heritage, Night's Sight,
    // Mist Form…). No feat is called "Vampire Bloodline", so the "X feat" test below refused everyone. The family is
    // the data's own `type` field on each feat (featFamiliesByName).
    const familyFeat = lower.match(/^(.+?\s+bloodline)\s+feat$/);
    if (familyFeat) {
      if (!featFamiliesByName || ctx?.selectedFeatNames === undefined) { unchecked.push(part); continue; }
      const want = featFamilyKey(familyFeat[1]);
      const has = [...selectedFeatNamesLower, ...grantedFeatNamesLower]
        .some(n => featFamiliesByName!.get(n)?.has(want));
      if (!has) return { eligible: false, confidence: 'full', note: `Requires a ${familyFeat[1].replace(/\b\w/g, c => c.toUpperCase())} feat` };
      continue;
    }

    // Specific feat: "X feat" pattern
    const featMatch = lower.match(/^(.+?)\s+feat$/);
    if (featMatch) {
      if (ctx?.selectedFeatNames !== undefined) {
        // We have feat context — always enforce the prereq. Granted feats
        // count too: Ritual Casting's defaulted "Ritual Caster" must satisfy
        // Expert Ritualist's prereq even though the user never picked it.
        // "<Name> multiclass feat" names the feat itself — strip the
        // trailing 'multiclass' before matching. Reading it as part of the
        // feat name hard-blocked Spellscarred Savant ("Student of the
        // Plague multiclass feat") and Borderlands Marshal ("Warrior of
        // the Wild multiclass feat") for characters who HAD the feat
        // (a user's spellscar thread, 2026-08-09).
        const wantFeat = featMatch[1].replace(/\s+multiclass$/, '');
        if (!selectedFeatNamesLower.has(wantFeat) && !grantedFeatNamesLower.has(wantFeat)) {
          return { eligible: false, confidence: 'full', note: `Requires ${part}` };
        }
      } else {
        unchecked.push(part);
      }
      continue;
    }

    // Spellscar (FRPG story condition — "You have a spellscar" / "Must
    // have at least one spellscar"). RAW it's DM-granted narrative state,
    // not a pick, so it can never hard-block. It passes as verified when
    // the character declared it (the Customize panel's Spellscarred
    // special condition arrives as a class-feature name) or already holds
    // Student of the Plague (whose own prereq is the spellscar);
    // otherwise it stays an advisory note, exactly as before.
    if (/\bspellscar\b/.test(lower)) {
      if (classFeatureNamesLower.has('spellscarred')
        || selectedFeatNamesLower.has('student of the plague')
        || grantedFeatNamesLower.has('student of the plague')) {
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Deity worship. Forms in the data:
    //   "must worship the Raven Queen"           — specific deity (often multi-word,
    //                                              sometimes partial: "berronar" ⊂
    //                                              "Berronar Truesilver")
    //   "must worship a deity of the Sea domain" — domain-gated (no domain data →
    //                                              unverifiable, so non-blocking)
    //   "must worship a deity" / "any deity"     — any deity
    // The old /\w+/ capture grabbed only the FIRST word ("the"/"a"), so every
    // multi-word or generic worship clause wrongly read ineligible for a real
    // worshipper. Match the whole phrase and normalize articles. (Bug #3: still
    // gate non-divine classes hard — they can never select a deity.)
    // "X or must worship Y" style clauses fall through to the OR handler below.
    const worshipMatch = lower.match(/^(?:you )?must worship (.+?)\.?$/);
    if (worshipMatch && !worshipMatch[1].includes(' or ')) {
      const wantPhrase = worshipMatch[1].trim();
      // Generic references ("a deity", "a deity of the X domain", "a good deity")
      // name no specific god — we can't verify the domain/alignment, so never
      // block a character who HAS a deity; only permanently-non-divine classes
      // are ruled out.
      const isGeneric = wantPhrase === '' || /\bdeit(?:y|ies)\b|\bgod\b/.test(wantPhrase);
      if (ctx?.deityName && ctx.deityName.trim()) {
        if (isGeneric) { unchecked.push(part); continue; }
        if (deitySatisfies(ctx.deityName, wantPhrase)) { continue; }
        return { eligible: false, confidence: 'full', note: `Requires worship of ${wantPhrase}` };
      }
      // 0.8.351 (B-RULES2, owed 27 — Spirit of Hestavar's "must worship Erathis"): no deity chosen. Any character can
      // worship a deity (the builder's Details step offers the picker to every class, "for feat prereqs"), so a
      // non-divine class is not "permanently ineligible" any more than a divine one: the clause is simply not met
      // yet, and the note says where to meet it. Before, a divine class (or a fighter whose multiclass feat folded
      // in the divine source) got the clause advisory — Spirit of Hestavar was offered to a leader who worshipped no
      // one — and a non-divine one got a refusal that read as final.
      // Only a client that sends role/power-source context is judged (a bare request stays advisory, as before).
      if (ctx?.classPowerSource || ctx?.classRole) {
        return {
          eligible: false, confidence: 'full',
          note: isGeneric
            ? `Requires worship of ${wantPhrase} — pick a deity on the Details step`
            : `Requires worship of ${titleDeity(wantPhrase)} — pick the deity on the Details step`,
        };
      }
      unchecked.push(part);
      continue;
    }
    if (lower === 'polytheist') { continue; } // Always allowed alongside worship check

    // Creature-type DESCRIPTOR clauses ("Living humanoid race", "Natural
    // humanoid", bare "Humanoid" — psionic bloodlines) are not race names —
    // matching them through the race branch hard-blocked every race
    // (a Deva denied Deva Heritage). Race origin comes from the
    // IWS listing mirror (race-origins.json); every playable race is a
    // humanoid, so the bare form always passes (Halfling denied
    // Elan/Foulborn). 'living' excludes only the undead Revenant
    // (Warforged are living constructs and qualify). Unknown (homebrew)
    // races degrade to advisory.
    // Bare "<origin> origin" clauses ("Fey origin" — Fey Cantrip's
    // alternative): same IWS origin data as the humanoid descriptors.
    const originOnly = lower.match(/^(natural|fey|shadow|immortal|elemental|aberrant)\s+origin$/);
    if (originOnly) {
      if (ctx?.raceName) {
        const origin = raceOriginFor(ctx.raceName);
        if (origin) {
          if (!origin.includes(originOnly[1])) {
            return { eligible: false, confidence: 'full', note: `Requires ${part}` };
          }
          continue;
        }
      }
      unchecked.push(part);
      continue;
    }

    const descriptorMatch = lower.match(/^(?:(living|natural|fey|shadow|immortal|elemental|aberrant)\s+)?humanoid(\s+race)?$/);
    if (descriptorMatch) {
      const wanted = descriptorMatch[1];
      if (!wanted) continue; // bare "Humanoid" — all playable races qualify
      if (wanted === 'living' && ctx?.raceName) {
        // 0.8.342 (PAvgJySC4y6gJGlCremY): a Revenant IS a living creature — the race's Undead trait
        // counts it as both living and undead — until it takes Death's Blessing ("You are no longer considered a
        // living creature", Dragon 376). Refusing every Revenant shut it out of Vampiric Heritage and the line
        // behind it.
        const tookDeathsBlessing = [...(ctx.selectedFeatNames ?? []), ...(ctx.grantedFeatNames ?? [])]
          .some(n => n.trim().toLowerCase() === "death's blessing");
        if (/revenant/i.test(ctx.raceName) && tookDeathsBlessing) {
          return { eligible: false, confidence: 'full', note: "Requires a living creature (Death's Blessing)" };
        }
        continue;
      }
      if (ctx?.raceName) {
        const origin = raceOriginFor(ctx.raceName);
        if (origin) {
          if (!origin.includes(wanted)) {
            return { eligible: false, confidence: 'full', note: `Requires a ${wanted} humanoid race` };
          }
          continue;
        }
      }
      unchecked.push(part);
      continue;
    }

    // Race — strip optional " race" suffix (e.g. "Thri-kreen race" → "thri-kreen")
    //
    // The allowlist above is OFFICIAL races only, so a prerequisite naming a
    // HOMEBREW race matched nothing, fell through as unchecked, and the feat
    // read as takeable by everyone (a user's "Upland Quillfolk" feats). Any race
    // the character actually HAS is a race name here too — the shared printed
    // prerequisite evaluator owns that matching (including the subrace-suffix
    // rule) so the client's homebrew rows and this branch agree.
    const raceLower = lower.replace(/\s+race$/, '');
    const charRaceNames = [ctx?.raceName ?? '', ...(ctx?.countsAsRaces ?? [])]
      .map(r => r.trim()).filter(Boolean);
    const namesARace = raceNames.has(raceLower) || matchesRaceName(charRaceNames, raceLower);
    if (namesARace) {
      if (ctx?.raceName) {
        const charRace = ctx.raceName.toLowerCase();
        // Subrace suffix rule: "Longtooth Shifter" IS a shifter for
        // "Prerequisite: Shifter" (PHB2 — both shifter subraces qualify;
        // tracker UDLfmd2C, first Reddit-wave report). Word-boundary
        // suffix only, so Half-Elf never counts as Elf.
        // CountsAsRace grants (Revenant's "choose a race in life", Mul's
        // Incredible Toughness choice) satisfy race prereqs — the data
        // grants ID_INTERNAL_COUNTSASRACE_* and the ctx carries the names
        // (tracker ghE3kByV).
        const countsAsRaceLower = (ctx?.countsAsRaces ?? []).map(r => r.toLowerCase());
        const raceMatches = charRace === raceLower
          || charRace.endsWith(' ' + raceLower)
          || countsAsRaceLower.includes(raceLower)
          || countsAsRaceLower.some(r => r.endsWith(' ' + raceLower));
        // Dual Heritage: if the character has a "heritage" racial trait and
        // their race is "Half-X", they can take feats from both parent races.
        // e.g., Half-Elf with Dual Heritage → eligible for human and elf feats.
        let heritageMatch = false;
        if (!raceMatches && ctx.racialTraitNames?.some(t => t.toLowerCase().includes('heritage'))) {
          const halfMatch = charRace.match(/^half-(.+)$/);
          if (halfMatch) {
            const parentRaces = ['human', halfMatch[1]];
            heritageMatch = parentRaces.includes(raceLower);
          }
        }
        if (!raceMatches && !heritageMatch) {
          return { eligible: false, confidence: 'full', note: `Requires ${part}`, blockedBy: 'race' };
        }
      }
      continue;
    }

    // "Hybrid <class>" — one of the character's hybrid halves (hybridClassAtomMet).
    {
      const met = hybridClassAtomMet(lower, ctx);
      if (met === false) return { eligible: false, confidence: 'full', note: `Requires ${part}`, blockedBy: 'class' };
      if (met === true) continue;
      if (met === undefined) { unchecked.push(part); continue; }
    }

    // Class — satisfied by primary class (stripped of "Hybrid " prefix), hybrid partners, or MC targets
    if (classNames.has(lower)) {
      if (ctx?.className) {
        const normalizedPrimary = ctx.className.replace(/^Hybrid /i, '').toLowerCase();
        const classMatch = normalizedPrimary === lower || countsAsLower.has(lower);
        const mcMatch = (ctx.multiclassTargets ?? []).some(t => t.toLowerCase() === lower);
        const hybridMatch = (ctx.hybridClassNames ?? []).some(n => n.toLowerCase() === lower);
        if (!classMatch && !mcMatch && !hybridMatch) {
          return { eligible: false, confidence: 'full', note: `Requires ${part}`, blockedBy: 'class' };
        }
      }
      continue;
    }

    // Compound "<feature> <class>" — e.g., "Dragon Magic sorcerer" (Ancient Soul) means
    // "Dragon Magic class feature/build, AND must be a sorcerer". Both must match.
    // (Bug #3.) The class is the LAST word(s); the feature is everything before it.
    const compoundClassMatch = lower.match(/^(.+?)\s+(\w+(?:'\w+)?)$/);
    // Skip OR-clauses ("Gladiator theme or fighter") — this branch swallowed
    // them as feature="gladiator theme or", starving the OR handler below
    // (prereq-grammar audit 2026-08-04).
    if (compoundClassMatch && classNames.has(compoundClassMatch[2]) && !/(^|\s)or(\s|$)/.test(compoundClassMatch[1])) {
      const reqFeature = compoundClassMatch[1];
      const reqClass = compoundClassMatch[2];
      if (ctx?.className) {
        const normalizedPrimary = ctx.className.replace(/^Hybrid /i, '').toLowerCase();
        const classOk = normalizedPrimary === reqClass
          || countsAsLower.has(reqClass)
          || (ctx.hybridClassNames ?? []).some(n => n.toLowerCase() === reqClass)
          || (ctx.multiclassTargets ?? []).some(t => t.toLowerCase() === reqClass);
        if (!classOk) {
          return { eligible: false, confidence: 'full', note: `Requires ${part}` };
        }
        // Class matches — also require the feature/build choice
        const featureOk = classFeatureNamesLower.size > 0
          && [...classFeatureNamesLower].some(f => f.includes(reqFeature));
        const choiceOk = ctx.classChoice && ctx.classChoice.toLowerCase().includes(reqFeature);
        if (!featureOk && !choiceOk) {
          // Don't hard-fail — class feature names may not be fully populated.
          // Mark partial so the user sees the prereq.
          unchecked.push(part);
          continue;
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Ability score: "Str 13" or full name "Strength 13", "Intelligence 13", etc.
    const abilityMatch = lower.match(/^(str(?:ength)?|dex(?:terity)?|con(?:stitution)?|int(?:elligence)?|wis(?:dom)?|cha(?:risma)?)\s+(\d+)$/);
    if (abilityMatch && ctx?.abilities) {
      const abilityMap: Record<string, string> = {
        str: 'Str', strength: 'Str',
        dex: 'Dex', dexterity: 'Dex',
        con: 'Con', constitution: 'Con',
        int: 'Int', intelligence: 'Int',
        wis: 'Wis', wisdom: 'Wis',
        cha: 'Cha', charisma: 'Cha',
      };
      const reqScore = parseInt(abilityMatch[2], 10);
      if ((ctx.abilities[abilityMap[abilityMatch[1]]] ?? 0) < reqScore) {
        return { eligible: false, confidence: 'full', note: `Requires ${abilityMap[abilityMatch[1]]} ${reqScore}`, blockedBy: 'ability' };
      }
      continue;
    }

    // Power source: "any martial class" / "multiclass martial class"
    const powerSourceMatch = lower.match(/^(?:any|multiclass) (martial|arcane|divine|primal|psionic|shadow) class$/);
    if (powerSourceMatch) {
      if (ctx?.classPowerSource) {
        const reqSource = powerSourceMatch[1];
        if (!ctx.classPowerSource.toLowerCase().includes(reqSource)) {
          return { eligible: false, confidence: 'full', note: `Requires any ${reqSource} class` };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Racial power: "fey step racial power", "dragon breath racial power"
    const racialPowerMatch = lower.match(/^(.+?)\s+racial power$/);
    if (racialPowerMatch) {
      if (ctx?.racialPowerNames && ctx.racialPowerNames.length > 0) {
        const reqPower = racialPowerMatch[1];
        const hasPower = ctx.racialPowerNames.some(p => p.toLowerCase().includes(reqPower));
        if (!hasPower) {
          return { eligible: false, confidence: 'full', note: `Requires ${part}` };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Racial trait: "Nature's Aspect racial trait", "Telepathy racial trait", "Ferocity racial trait"
    const racialTraitMatch = lower.match(/^(.+?)\s+racial trait$/);
    if (racialTraitMatch) {
      if (ctx?.racialTraitNames && ctx.racialTraitNames.length > 0) {
        const reqTrait = racialTraitMatch[1];
        if (!ctx.racialTraitNames.some(t => t.toLowerCase().includes(reqTrait))) {
          return { eligible: false, confidence: 'full', note: `Requires ${part}` };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Racial origin: "fey origin", "elemental origin", "shadow origin", etc.
    // Origins are racial traits in 4e — check against racialTraitNames
    const originMatch = lower.match(/^(fey|elemental|shadow|natural|immortal|aberrant) origin$/);
    if (originMatch) {
      if (ctx?.racialTraitNames && ctx.racialTraitNames.length > 0) {
        const reqOrigin = originMatch[1] + ' origin';
        if (!ctx.racialTraitNames.some(t => t.toLowerCase().includes(reqOrigin))) {
          return { eligible: false, confidence: 'full', note: `Requires ${part}` };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Role: "defender role", "leader role", "striker role", "controller role" — and "any defender class" (Ceaseless
    // Guardian), read by the one role resolver (roleClause.ts, 0.8.351).
    // 0.8.345 (PgKT7q2vypFXucd6Ufid): a hybrid has BOTH halves' roles — the client sends every role
    // granted, comma-joined, and any of them meets the clause. 0.8.349: withMulticlassPowerSources has
    // already folded in the roles of the classes a multiclass feat makes you a member of (PSG Multiclass and Hybrid
    // FAQ: yes, you qualify as that role).
    const roleVerdict = judgeRoleClause(lower, ctx?.classRole);
    if (roleVerdict) {
      if (roleVerdict === 'unmet') {
        return { eligible: false, confidence: 'full', note: `Requires ${roleNamedBy(lower)} role` };
      }
      if (roleVerdict === 'unknown') unchecked.push(part);
      continue;
    }

    // Alignment: "lawful good alignment", "good alignment", "any good alignment",
    //            "evil alignment", "any evil alignment", "chaotic evil alignment", "unaligned alignment"
    const alignMatch = lower.match(/^(?:any )?(.+?)\s+alignment$/);
    if (alignMatch) {
      const reqAlign = alignMatch[1].trim();
      if (reqAlign === 'any') { continue; }
      if (ctx?.alignment) {
        const charAlign = ctx.alignment.toLowerCase();
        let satisfied = false;
        if (reqAlign === 'lawful good') satisfied = charAlign === 'lawful good';
        else if (reqAlign === 'good') satisfied = charAlign === 'lawful good' || charAlign === 'good';
        else if (reqAlign === 'unaligned') satisfied = charAlign === 'unaligned';
        else if (reqAlign === 'evil') satisfied = charAlign === 'evil' || charAlign === 'chaotic evil';
        else if (reqAlign === 'chaotic evil') satisfied = charAlign === 'chaotic evil';
        else satisfied = charAlign === reqAlign; // exact match fallback
        if (!satisfied) {
          return { eligible: false, confidence: 'full', note: `Requires ${reqAlign} alignment` };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Proficiency: "proficiency with chainmail", "proficiency with light shields", "proficiency with longsword"
    // The rule as PRINTED also says it the other two ways — "proficient with a
    // quarterstaff" (Staff Fighting, Shield Fighting, Warding Shield Style) and
    // "proficiency with the dagger" (Thri-Kreen Thrower, the three Zadatl feats,
    // Arkhosian Fang Student) — and neither reached this branch. They fell out
    // as unknown tokens, which the final pass guesses to be a feat name, so
    // eleven feats were refused to EVERY character, proficient or not (ticket
    // QW3DLw6q41UiBRsop557: a Berserker, proficient with the quarterstaff by
    // its Simple Melee category, could not take Staff Fighting). The adjective
    // and the article are the only difference; the requirement they express is
    // the one this branch already checks.
    // 0.8.340 (hXEbAoilwVVigBZwxYvF — Armor Specialization (Chainmail) on a Hexblade): "training with chainmail" /
    // "trained with hide" is the same armor-proficiency requirement in the Armor Specialization line's own words; it
    // had fallen through as unchecked, and the pick-time check read it as a feat the character lacked.
    const profMatch = lower.match(/^proficien(?:cy|t) with (.+)$/)
      ?? lower.match(/^train(?:ing|ed) (?:with|in) ((?:cloth|leather|hide|chainmail|chain mail|scale|plate|ring mail|banded|splint|studded)(?: armor)?(?:\s+or\s+\S+)*|(?:light|heavy) shields?)$/);
    if (profMatch) {
      const reqProf = profMatch[1];
      // Determine if this is an armor/shield prereq or a weapon prereq
      // 0.8.349 (gPTwE3LqaW1sVqM0PUaw): "shields" — the printed plural ("proficiency with light shields",
      // Shield Proficiency: Heavy) — failed `shield\b`, so the clause went to the WEAPON branch and was refused.
      const isArmorPrereq = /\b(cloth|leather|hide|chainmail|chain mail|scale|plate|ring mail|banded|splint|studded|armor|shields?)\b/i.test(reqProf);

      if (isArmorPrereq) {
        // Armor/shield check — normalize both sides for robust matching.
        // Character profs look like "Shield Proficiency (Light)" or "Armor Proficiency (Hide)".
        // Prereqs look like "light shields", "heavy shields", "chainmail", "hide", etc.
        if (ctx?.armorProficiencies && ctx.armorProficiencies.length > 0) {
          const reqOptions = reqProf.split(/\s+or\s+/).map(s =>
            s.trim()
              .replace(/^(?:any|a|an|the)\s+/i, '')   // "proficient with A shield"
              .replace(/\s+armor$/, '')
              .replace(/\s+shields?$/, ' shield')   // singular
              .replace(/\s+$/, '')
          );
          // Normalize character proficiencies: extract the base type from parens if present.
          // "Shield Proficiency (Light)" → "light shield"
          // "Armor Proficiency (Chainmail)" → "chainmail"
          const normalizedProfs = ctx.armorProficiencies.map(p => {
            const m = p.match(/^(armor|shield)\s+proficiency\s*\(([^)]+)\)/i);
            if (m) {
              const kind = m[1].toLowerCase();
              const base = m[2].toLowerCase();
              return kind === 'shield' ? `${base} shield` : base;
            }
            return p.toLowerCase();
          });
          const hasProf = reqOptions.some(opt =>
            normalizedProfs.some(p => p === opt || p.includes(opt) || opt.includes(p))
          );
          if (!hasProf) {
            return { eligible: false, confidence: 'full', note: `Requires proficiency with ${reqProf}` };
          }
          continue;
        }
      } else {
        // Weapon proficiency check
        if (ctx?.weaponProficiencies && ctx.weaponProficiencies.length > 0) {
          const reqOptions = reqProf.split(/\s+or\s+/).map(s => s.trim().replace(/\s+weapons?$/, '').trim());
          const profLower = ctx.weaponProficiencies.map(p => p.toLowerCase().trim());
          // Is the character proficient with this one weapon? By its category
          // ("Military Melee"), by the per-weapon grant ("Weapon Proficiency
          // (War Pick)"), or by a taken Weapon Proficiency feat. The builder
          // sends only the per-weapon grants (its filter keeps names holding
          // "weapon"/"proficiency", so "Military Melee" never arrives), and the
          // category-only compare refused every hands- or property-qualified
          // style to real characters: a warlord could not take Ninth Legion
          // Student (Discord 2026-09-29), nor Longhand, Black
          // Hood, Desert Moon, Elsir Hammer, Nerathan High Blade, Ogremight,
          // Partisan Polearm, Reaving Axe or Steel Vanguard Student.
          const weaponCovered = (name: string, category: string) => {
            const wp = `weapon proficiency (${name})`;
            if (profLower.includes(wp) || selectedFeatNamesLower.has(wp)) return true;
            const catLower = category.toLowerCase();
            return !!catLower && profLower.some(p => catLower.includes(p) || p.includes(catLower));
          };
          const hasProf = reqOptions.some(opt => {
            let optLower = opt.toLowerCase();
            // Property-qualified group (MP2 fighting styles): "any heavy blade
            // that has the high crit property" — a warlord's Military Melee
            // covers scimitar/falchion, so the style must qualify.
            let requiredProp: string | null = null;
            const propM = optLower.match(/^(.*?)\s+(?:that\s+has|with)\s+the\s+(.+?)\s+property$/);
            if (propM) { optLower = propM[1].trim(); requiredProp = propM[2].trim(); }
            optLower = optLower.replace(/^(?:any|a|an|the)\s+/, '');
            // Hands-qualified group (MP2 fighting styles again): "two-handed
            // polearm" / "one-handed axe" — a fighter's Military Melee covers
            // halberds/glaives, so Longhand Student must qualify (one user's report,
            // and another's Moradin's Forge Student).
            let requiredHands: string | null = null;
            const handsM = optLower.match(/^(one|two)[- ]handed\s+(.+)$/);
            if (handsM) { requiredHands = handsM[1]; optLower = handsM[2].trim(); }
            const handsOk = (h?: string) => !requiredHands || (h ?? '').toLowerCase().startsWith(requiredHands);
            // Group exclusion: "any nonspear polearm" (Partisan Polearm
            // Student) — a polearm that is not also a spear (the longspear is
            // both).
            let excludedGroup: string | null = null;
            const nonM = optLower.match(/^non-?(spear|polearm|axe|hammer|pick|mace|flail|staff|heavy blade|light blade)\s+(.+)$/);
            if (nonM) { excludedGroup = nonM[1]; optLower = nonM[2].trim(); }
            // Prereqs pluralize weapon names ("proficiency with rapiers");
            // the DB and Weapon Proficiency feats are singular
            // (Flash of the Blade refused WP (Rapier)).
            const optSingular = optLower.replace(/s$/, '');
            // Direct category/name match: "military melee" ⊆ profLower
            if (!requiredProp && !requiredHands && !excludedGroup
                && profLower.some(p => p === optLower || p.includes(optLower) || optLower.includes(p))) return true;
            if (weaponData) {
              // Specific weapon name → DB category lookup: "longsword" → "Military Melee".
              // Superior weapons aren't covered by class categories — but a
              // taken/granted Weapon Proficiency for the weapon is.
              const wdName = weaponData.has(optLower) ? optLower : optSingular;
              const wd = weaponData.get(wdName);
              if (wd && (!requiredProp || (wd.properties ?? '').toLowerCase().includes(requiredProp))
                && handsOk(wd.hands) && weaponCovered(wdName, wd.category)) return true;
              // Weapon group pattern: "heavy blades" → any weapon of the group
              // (with the required property/hands, if any) the character is
              // proficient with. Groups span categories (Bastard sword is a
              // Superior heavy blade), so scan ALL group members — no break on first.
              const singular = optLower.replace(/s$/, '');
              for (const [name, data] of weaponData) {
                // Groups are comma-lists ("Axe, Polearm" — halberd): match
                // any member, not the joined string, or every multi-group
                // weapon is invisible to group prereqs (Longhand Student).
                const groups = (data.group || '').toLowerCase().split(',').map(g => g.trim());
                if (!groups.includes(optLower) && !groups.includes(singular)) continue;
                if (excludedGroup && groups.includes(excludedGroup)) continue;
                if (requiredProp && !(data.properties ?? '').toLowerCase().includes(requiredProp)) continue;
                if (!handsOk(data.hands)) continue;
                if (weaponCovered(name, data.category)) return true;
              }
            }
            // Feat-granted proficiency: "Weapon Proficiency (longsword)" feat selected
            if (!requiredProp && !requiredHands && (selectedFeatNamesLower.has(`weapon proficiency (${optLower})`)
              || selectedFeatNamesLower.has(`weapon proficiency (${optSingular})`))) return true;
            // A feat-granted weapon can satisfy a group(+property/hands)
            // phrase too: Weapon Proficiency (fullblade) covers "any heavy
            // blade with the high crit property".
            if (weaponData) {
              const singular = optLower.replace(/s$/, '');
              for (const fname of selectedFeatNamesLower) {
                const fm = fname.match(/^weapon proficiency \((.+)\)$/);
                if (!fm) continue;
                const wd = weaponData.get(fm[1].trim());
                if (!wd) continue;
                const groups = (wd.group || '').toLowerCase().split(',').map(g => g.trim());
                const nameMatches = fm[1].trim() === optLower || fm[1].trim() === optSingular;
                if (!nameMatches && !groups.includes(optLower) && !groups.includes(singular)) continue;
                if (excludedGroup && groups.includes(excludedGroup)) continue;
                if (requiredProp && !(wd.properties ?? '').toLowerCase().includes(requiredProp)) continue;
                if (!handsOk(wd.hands)) continue;
                return true;
              }
            }
            return false;
          });
          if (!hasProf) {
            return { eligible: false, confidence: 'full', note: `Requires proficiency with ${reqProf}` };
          }
          continue;
        }
      }
      unchecked.push(part);
      continue;
    }

    // Arcane defiling — Dark Sun capability granted by Defiler theme, Defiling Wizard
    // build, etc. Must be checked BEFORE the generic "X power" pattern below; otherwise
    // that pattern would interpret "arcane defiling power" as a power-name lookup that
    // never matches (it's not a 4e power, it's a class capability).
    // (Bug #3: covers Defiling Action and Theft of Courage from Dark Sun.)
    if (lower === 'arcane defiling power' || lower === 'arcane defiling') {
      const featureSignals = [
        ...(ctx?.classFeatureNames ?? []),
        ...(ctx?.hybridClassFeatureNames ?? []),
        ...(ctx?.racialTraitNames ?? []),
        ctx?.themeName ?? '',
        ctx?.classChoice ?? '',
      ];
      const defilingCapable = featureSignals.some(s => /defil/i.test(s));
      if (defilingCapable) { continue; }
      // If we have feature context, the absence of any defiling signal is decisive.
      if (ctx?.classFeatureNames !== undefined) {
        return { eligible: false, confidence: 'full', note: 'Requires arcane defiling capability' };
      }
      unchecked.push(part);
      continue;
    }

    // "X power" (non-racial): "healing word power", "wild shape power", etc.
    // These are class-feature-granted powers. Check against grantedPowerNames + selectedPowerNames.
    // Some entries phrase it as a full sentence — "You must have the wild
    // shape power." (Swarm Dispersal) — which made reqPower the whole
    // sentence and hard-failed every character (a user's tracker report).
    // Strip the sentence wrapper before the name match.
    // "You must know the magic missile at-will wizard power." (Wizard's
    // Fury, the corpus's one "know" phrasing) wore the same wrapper with a
    // different verb and a usage + class qualifier before "power" — the
    // whole sentence became the name, so every Mage lost the power (
    // tracker wgpvT9Lk). Strip the verb too; the qualifier comes off below.
    // A quantifier ("at least one Healing Infusion power" — Rapid Infusion; "any elemental attack power") is not
    // part of the name either: the whole clause was looked up and every artificer failed, though the class grants
    // two Healing Infusion powers at 1st level (h3PD0V1h). After the quantifier, a name matches any power
    // that contains it ("Healing Infusion: Curative Admixture"); a description by keyword and kind ("psionic daily
    // attack", "elemental attack") cannot be checked from names, so it stays unchecked instead of failing.
    const quantified = /^(?:you must (?:have|know) )?(?:at least one|one or more|any)\s+/.test(lower);
    const powerPhrase = lower.replace(/^you must (?:have|know) (?:the )?/, '').replace(/\.$/, '')
      .replace(/^(?:at least one|one or more|any)\s+/, '').trim();
    // Clauses with " or " are alternatives, not one power name — "warden's
    // fury or warden's grasp power" (Rapid Wild Defense) used to be looked
    // up verbatim as a single power and hard-failed. Let the OR handler
    // below split them.
    const powerMatch = powerPhrase.match(/^(.+?)\s+power$/);
    if (powerMatch && !racialPowerMatch && !lower.includes(' or ')) {
      const reqPower = powerMatch[1];
      // "magic missile at-will wizard" → "magic missile": a usage word and
      // an optional class word between the name and "power" are qualifiers,
      // not part of the name.
      const reqPowerCore = reqPower.replace(/\s+(?:at-will|encounter|daily|utility)(?:\s+[a-z']+)?$/, '');
      if (quantified && /\b(?:attack|utility)$/.test(reqPower)) { unchecked.push(part); continue; }
      const allPowers = [
        ...(ctx?.grantedPowerNames ?? []),
        ...(ctx?.selectedPowerNames ?? []),
        ...(ctx?.racialPowerNames ?? []),
      ];
      if (allPowers.length > 0) {
        const hasPower = allPowers.some(p => {
          const n = p.toLowerCase();
          return n.includes(reqPower) || n.includes(reqPowerCore);
        });
        if (!hasPower) {
          return { eligible: false, confidence: 'full', note: `Requires ${part}` };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // OR prereqs: "fighter or rogue", "Wis 13 or trained in Perception"
    // Handle the most common pattern: "X or Y" where X and Y are class/race names
    if (lower.includes(' or ')) {
      const orParts = lower.split(/\s+or\s+/).map(s => s.trim());
      // Check if any OR branch is satisfied
      let anyBranchSatisfied = false;
      let anyBranchCheckable = false;
      // Branches no pattern recognizes ("elemental origin"). If one exists,
      // a failed check of the OTHER branches must not hard-fail the feat —
      // the unrecognized branch might be satisfied ("Born of the
      // Elements" hard-failed for elemental-origin characters without
      // Arcana because "elemental origin" is uncheckable).
      let uncheckableBranches = 0;

      for (const branch of orParts) {
        // 0.8.351 (B-RULES2): a role branch ("any martial class or defender role" — Melee-Magthere Champion) is read by
        // the same role resolver as a role clause on its own.
        const roleBranch = judgeRoleClause(branch, ctx?.classRole);
        if (roleBranch === 'met') { anyBranchCheckable = true; anyBranchSatisfied = true; break; }
        if (roleBranch === 'unmet') { anyBranchCheckable = true; continue; }
        if (roleBranch === 'unknown') { uncheckableBranches++; continue; }
        // "Hybrid <class>" branch (hybridClassAtomMet) — "Blackguard or Hybrid Blackguard".
        const hybridMet = hybridClassAtomMet(branch, ctx);
        if (hybridMet === true) { anyBranchCheckable = true; anyBranchSatisfied = true; break; }
        if (hybridMet === false) { anyBranchCheckable = true; continue; }
        if (hybridMet === undefined) { uncheckableBranches++; continue; }
        // Compound race+class branch: "human fighter", "elf wizard", etc.
        // Both must match (Avenging Spirit: "human fighter or human warlord")
        const compoundMatch = branch.match(/^([a-z][a-z-']+)\s+([a-z][a-z- ]+)$/);
        if (compoundMatch && raceNames.has(compoundMatch[1]) && classNames.has(compoundMatch[2])) {
          anyBranchCheckable = true;
          const reqRace = compoundMatch[1];
          const reqClass = compoundMatch[2];
          const charRaceLower = ctx?.raceName?.toLowerCase() ?? '';
          const raceMatch = charRaceLower === reqRace
            || charRaceLower.endsWith(' ' + reqRace);
          const normalizedPrimary = ctx?.className?.replace(/^Hybrid /i, '').toLowerCase();
          const classMatch = normalizedPrimary === reqClass || countsAsLower.has(reqClass);
          const mcMatch = (ctx?.multiclassTargets ?? []).some(t => t.toLowerCase() === reqClass);
          const hybridMatch = (ctx?.hybridClassNames ?? []).some(n => n.toLowerCase() === reqClass);
          if (raceMatch && (classMatch || mcMatch || hybridMatch)) { anyBranchSatisfied = true; break; }
          continue;
        }
        // Class name branch — primary (normalized), hybrid partners, or MC targets
        if (classNames.has(branch)) {
          anyBranchCheckable = true;
          const normalizedPrimary = ctx?.className?.replace(/^Hybrid /i, '').toLowerCase();
          const classMatch = normalizedPrimary === branch || countsAsLower.has(branch);
          const mcMatch = (ctx?.multiclassTargets ?? []).some(t => t.toLowerCase() === branch);
          const hybridMatch = (ctx?.hybridClassNames ?? []).some(n => n.toLowerCase() === branch);
          if (classMatch || mcMatch || hybridMatch) { anyBranchSatisfied = true; break; }
          continue;
        }
        // Race name branch (subrace suffix rule applies here too:
        // "Con 13 or shifter" must accept a Longtooth Shifter).
        //
        // CountsAsRace grants and the Half-X dual-heritage rule are read here
        // exactly as the single-atom race branch reads them — without them a
        // Revenant whose race in life is Elf was refused "Elf or Eladrin",
        // and a Half-Elf with Dual Heritage was refused "human or elf"
        // (0.8.314 review).
        if (raceNames.has(branch)) {
          anyBranchCheckable = true;
          const charRaceLower = ctx?.raceName?.toLowerCase() ?? '';
          const countsAsRaceLower = (ctx?.countsAsRaces ?? []).map(r => r.toLowerCase());
          let hit = charRaceLower === branch
            || charRaceLower.endsWith(' ' + branch)
            || countsAsRaceLower.includes(branch)
            || countsAsRaceLower.some(r => r.endsWith(' ' + branch));
          if (!hit && ctx?.racialTraitNames?.some(t => t.toLowerCase().includes('heritage'))) {
            const halfMatch = charRaceLower.match(/^half-(.+)$/);
            if (halfMatch) hit = ['human', halfMatch[1]].includes(branch);
          }
          if (hit) { anyBranchSatisfied = true; break; }
          continue;
        }
        // Ability score branch: "Wis 13" or the full name "Wisdom 13"
        // ("Constitution 13 or Wisdom 13" fell through entirely on full
        // names — prereq-grammar audit 2026-08-04).
        const abMatch = branch.match(/^(str(?:ength)?|dex(?:terity)?|con(?:stitution)?|int(?:elligence)?|wis(?:dom)?|cha(?:risma)?)\s+(\d+)$/);
        if (abMatch && ctx?.abilities) {
          anyBranchCheckable = true;
          const abilityMap: Record<string, string> = {
            str: 'Str', strength: 'Str', dex: 'Dex', dexterity: 'Dex',
            con: 'Con', constitution: 'Con', int: 'Int', intelligence: 'Int',
            wis: 'Wis', wisdom: 'Wis', cha: 'Cha', charisma: 'Cha',
          };
          if ((ctx.abilities[abilityMap[abMatch[1]]] ?? 0) >= parseInt(abMatch[2], 10)) { anyBranchSatisfied = true; break; }
          continue;
        }
        // Trained skill branch: "trained in Perception" or "training in Perception"
        const trainedBranch = branch.match(/^(?:trained|training) in (\w+(?:\s+\w+)?)$/);
        if (trainedBranch && trainedSkillsLower.size > 0) {
          anyBranchCheckable = true;
          if (trainedSkillsLower.has(trainedBranch[1])) { anyBranchSatisfied = true; break; }
          continue;
        }
        // Bare skill-name branch: "training in Acrobatics or Bluff or Stealth"
        // splits into branches that are just skill names — same trained check
        // (prereq-grammar audit 2026-08-04).
        if (SKILL_NAMES_LOWER.has(branch) && ctx?.trainedSkills !== undefined) {
          anyBranchCheckable = true;
          if (trainedSkillsLower.has(branch)) { anyBranchSatisfied = true; break; }
          continue;
        }
        // Theme branch: "Primal Guardian theme", "Gladiator theme"
        const themeBranch = branch.match(/^(.+?)\s+theme$/);
        if (themeBranch && ctx?.themeName !== undefined) {
          anyBranchCheckable = true;
          if ((ctx.themeName ?? '').toLowerCase() === themeBranch[1]) { anyBranchSatisfied = true; break; }
          continue;
        }
        // "must worship X" branch — multi-word deity names + partial names,
        // any of the character's deities satisfying it (Bug 3).
        const worshipBranch = branch.match(/^(?:you )?must worship (.+?)\.?$/);
        if (worshipBranch && ctx?.deityName) {
          anyBranchCheckable = true;
          if (deitySatisfies(ctx.deityName, worshipBranch[1])) { anyBranchSatisfied = true; break; }
          continue;
        }
        // "polytheist" branch — always satisfied
        if (branch === 'polytheist') { anyBranchSatisfied = true; break; }
        // Class feature branch: "psionic augmentation class feature"
        const featureBranch = branch.match(/^(.+?)\s+class feature$/);
        if (featureBranch && classFeatureNamesLower.size > 0) {
          anyBranchCheckable = true;
          const reqFeat = featureBranch[1];
          if ([...classFeatureNamesLower].some(f => f.includes(reqFeat))) { anyBranchSatisfied = true; break; }
          continue;
        }
        // Racial power branch: "longtooth shifting racial power", "fey step racial power"
        const racialPowerBranch = branch.match(/^(.+?)\s+racial power$/);
        if (racialPowerBranch && ctx?.racialPowerNames && ctx.racialPowerNames.length > 0) {
          anyBranchCheckable = true;
          const reqPow = racialPowerBranch[1];
          if (ctx.racialPowerNames.some(p => p.toLowerCase().includes(reqPow))) { anyBranchSatisfied = true; break; }
          continue;
        }
        // Power branch: "warden's grasp power" — mirrors the top-level
        // "X power" check against granted + selected powers (Rapid Wild
        // Defense: "warden's fury or warden's grasp power"). Racial-power
        // branches are handled above; don't re-read them here with the
        // wrong name.
        const powerBranch = /racial power$/.test(branch) ? null : branch.match(/^(.+?)\s+power$/);
        if (powerBranch) {
          const allPowers = [
            ...(ctx?.grantedPowerNames ?? []),
            ...(ctx?.selectedPowerNames ?? []),
            ...(ctx?.racialPowerNames ?? []),
          ];
          if (allPowers.length > 0) {
            anyBranchCheckable = true;
            if (allPowers.some(p => p.toLowerCase().includes(powerBranch[1]))) { anyBranchSatisfied = true; break; }
            continue;
          }
        }
        // Power source branch: "any martial class", "any arcane class"
        const psBranch = branch.match(/^any (martial|arcane|divine|primal|psionic|shadow) class$/);
        if (psBranch && ctx?.classPowerSource) {
          anyBranchCheckable = true;
          if (ctx.classPowerSource.toLowerCase().includes(psBranch[1])) { anyBranchSatisfied = true; break; }
          continue;
        }
        // Proficiency branch: "proficiency with chainmail", "proficiency with longsword"
        const profOrBranch = branch.match(/^proficiency with (.+)$/);
        if (profOrBranch) {
          const reqProf = profOrBranch[1];
          const isArmor = /\b(cloth|leather|hide|chainmail|chain mail|scale|plate|armor|shields?)\b/i.test(reqProf);
          if (isArmor && ctx?.armorProficiencies?.length) {
            anyBranchCheckable = true;
            // 0.8.349: the same normal form as the single-clause branch — "light shields" ↔ "Shield Proficiency (Light)".
            const norm = (s: string) => {
              const m = s.match(/^(armor|shield)\s+proficiency\s*\(([^)]+)\)/i);
              if (m) return m[1].toLowerCase() === 'shield' ? `${m[2].toLowerCase().trim()} shield` : m[2].toLowerCase().trim();
              return s.toLowerCase().trim().replace(/^(?:any|a|an|the)\s+/, '').replace(/\s+armor$/, '').replace(/\s+shields?$/, ' shield');
            };
            const opts = reqProf.split(/\s+or\s+/).map(norm);
            const have = ctx.armorProficiencies.map(norm);
            if (opts.some(opt => have.some(p => p === opt || p.includes(opt) || opt.includes(p)))) {
              anyBranchSatisfied = true; break;
            }
            continue;
          }
          if (!isArmor && ctx?.weaponProficiencies?.length) {
            anyBranchCheckable = true;
            const opts = reqProf.split(/\s+or\s+/).map(s => s.trim().replace(/\s+weapons?$/, '').trim());
            const profLower = ctx.weaponProficiencies.map(p => p.toLowerCase().trim());
            const has = opts.some(opt => {
              const ol = opt.toLowerCase();
              if (profLower.some(p => p === ol || p.includes(ol) || ol.includes(p))) return true;
              if (selectedFeatNamesLower.has(`weapon proficiency (${ol})`)) return true;
              return false;
            });
            if (has) { anyBranchSatisfied = true; break; }
            continue;
          }
        }
        // Suffix distribution: in "warden's fury or warden's grasp power"
        // the trailing "power" applies to every branch — a branch no other
        // pattern claimed is a power name when the list ends that way.
        // "any X power" branches stay uncheckable (pattern, not a name).
        if (/\spower$/.test(orParts[orParts.length - 1]) && !branch.startsWith('any ')) {
          const allPowers = [
            ...(ctx?.grantedPowerNames ?? []),
            ...(ctx?.selectedPowerNames ?? []),
            ...(ctx?.racialPowerNames ?? []),
          ];
          if (allPowers.length > 0) {
            anyBranchCheckable = true;
            if (allPowers.some(p => p.toLowerCase().includes(branch))) { anyBranchSatisfied = true; break; }
            continue;
          }
        }
        // No pattern above recognized (or its context was missing) — this
        // branch can't be verified either way.
        uncheckableBranches++;
      }

      if (anyBranchCheckable) {
        if (!anyBranchSatisfied) {
          if (uncheckableBranches > 0) {
            // An unverifiable branch might be satisfied — degrade to
            // unchecked instead of blocking the feat.
            unchecked.push(part);
            continue;
          }
          return { eligible: false, confidence: 'full', note: `Requires ${part}` };
        }
        continue;
      }
      // If no branch was checkable, fall through to unchecked
    }


    // "Unselectable" — internal XML marker; feat is never player-selectable
    if (lower === 'unselectable') {
      return { eligible: false, confidence: 'full', note: 'Not a player-selectable feat' };
    }

    // Internal proficiency ID: "ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(PLATE)" etc.
    // Resolve to a readable "proficiency with X armor" check
    const internalProfMatch = lower.match(/^id_internal_proficiency_armor_proficiency_\((.+)\)$/);
    if (internalProfMatch) {
      const armorType = internalProfMatch[1].toLowerCase(); // "plate", "scale", etc.
      if (ctx?.armorProficiencies && ctx.armorProficiencies.length > 0) {
        const hasProf = ctx.armorProficiencies.some(p => p.toLowerCase().includes(armorType));
        if (!hasProf) {
          return { eligible: false, confidence: 'full', note: `Requires proficiency with ${armorType} armor` };
        }
        continue;
      }
      unchecked.push(`proficiency with ${armorType} armor`);
      continue;
    }

    // Implement: "Can use the Ki focuses implement", "Can use the Holy Symbol implement"
    const implementMatch = lower.match(/^can use the (.+?) implement$/);
    if (implementMatch) {
      if (ctx?.implementProficiencies && ctx.implementProficiencies.length > 0) {
        const reqImpl = implementMatch[1].toLowerCase().replace(/s$/, ''); // "ki focuses" → "ki focus"
        const hasImpl = ctx.implementProficiencies.some(i => {
          const iL = i.toLowerCase().replace(/s$/, '');
          return iL.includes(reqImpl) || reqImpl.includes(iL);
        });
        if (!hasImpl) {
          return { eligible: false, confidence: 'full', note: `Requires can use the ${implementMatch[1]} implement` };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Warlock pact: "infernal pact", "star pact", "fey pact", "dark pact", "sorcerer-king pact"
    if (lower.endsWith(' pact')) {
      if (ctx?.classChoice) {
        const pactType = lower.replace(/ pact$/, '');
        if (!ctx.classChoice.toLowerCase().includes(pactType)) {
          return { eligible: false, confidence: 'full', note: `Requires ${part}` };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Background prereq: "Aerenal background", "Akanul regional background"
    const bgMatch = lower.match(/^(.+?)\s+(?:regional\s+)?background$/);
    if (bgMatch) {
      if (ctx?.backgroundName) {
        const reqBg = bgMatch[1].toLowerCase();
        if (!ctx.backgroundName.toLowerCase().includes(reqBg)) {
          return { eligible: false, confidence: 'full', note: `Requires ${part}` };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Theme: "gladiator theme", "dune trader theme", "veiled alliance theme"
    const themeMatch = lower.match(/^(.+?)\s+theme$/);
    if (themeMatch) {
      if (ctx?.themeName) {
        const reqTheme = themeMatch[1];
        if (!ctx.themeName.toLowerCase().includes(reqTheme)) {
          return { eligible: false, confidence: 'full', note: `Requires ${part}` };
        }
        continue;
      }
      unchecked.push(part);
      continue;
    }

    // Plain feat name fallback — "Vistani Heritage", "Born of the Elements", etc.
    // Data sometimes writes "X feat" ("Fey Bond feat") — strip the suffix
    // so the name matches what the character actually carries.
    const lowerNoFeatSuffix = lower.replace(/\s+feat$/, '');
    if (selectedFeatNamesLower.has(lower) || grantedFeatNamesLower.has(lower)
        || selectedFeatNamesLower.has(lowerNoFeatSuffix) || grantedFeatNamesLower.has(lowerNoFeatSuffix)) {
      continue;
    }

    // Bare trait/feat name prereqs: "Dusk Elf Stealth" is a FEAT the data
    // requires by bare name — it gated five feats and fell through as an
    // unknown token, so anyone could take them (tracker GwufzuMu).
    // The preloaded name sets make bare tokens checkable: a known feat or
    // racial-trait name absent from everything the character carries is a
    // real miss, full confidence.
    if (knownRacialTraitNames?.has(lower) || knownFeatNames?.has(lower)
        || knownFeatNames?.has(lowerNoFeatSuffix)) {
      const want = knownFeatNames?.has(lowerNoFeatSuffix) && !knownFeatNames?.has(lower)
        ? lowerNoFeatSuffix : lower;
      const has = ctx?.racialTraitNames?.some(t => t.toLowerCase() === want)
        || classFeatureNamesLower.has(want)
        || selectedFeatNamesLower.has(want)
        || grantedFeatNamesLower.has(want)
        || (ctx?.grantedPowerNames ?? []).some(n => n.toLowerCase() === want);
      if (!has) {
        return { eligible: false, confidence: 'full', note: `Requires ${part}` };
      }
      continue;
    }

    unchecked.push(part);
  }

  // Final pass: try to match unchecked prereqs against known feat/feature names
  // Many prereqs are bare feat names without "feat" suffix (e.g., "Forgeborn Heritage")
  if (unchecked.length > 0 && (selectedFeatNamesLower.size > 0 || classFeatureNamesLower.size > 0 || grantedFeatNamesLower.size > 0)) {
    const stillUnchecked: string[] = [];
    for (const prereq of unchecked) {
      const lower = prereq.toLowerCase().replace(/[.!?]+$/, '').trim();
      // Check if it matches a selected or granted feat name
      if (selectedFeatNamesLower.has(lower) || grantedFeatNamesLower.has(lower)) continue;
      // Check if it matches a class feature name
      if ([...classFeatureNamesLower].some(f => f.includes(lower) || lower.includes(f))) continue;
      // Check if it could be a feat the character doesn't have
      // If we have feat context and this looks like it could be a feat name
      // (not a complex condition), mark as ineligible. Spellscar clauses
      // ("You have a spellscar") are DM-granted story state, not a feat —
      // guessing them as one marked every FRPG spellscar feat ineligible
      // for real characters (a user's spellscar thread). They stay
      // advisory.
      // Creature-descriptor clauses that stayed advisory (homebrew race, no
      // origin data) must not be guessed as feat names — that hard-blocked
      // every bloodline feat (a user's Halfling vs Foulborn).
      // 0.8.349: nor a raw internal id the reader could not resolve ("ID_FMP_CLASS_FEATURE_<n>" missing from the map) —
      // an id is never a feat name, and guessing it as one refused the feat to everyone.
      if (ctx?.selectedFeatNames !== undefined && lower.length > 3 && !lower.includes(' or ') && !lower.includes('must ') && !lower.includes('spellscar') && !lower.includes('humanoid') && !/^id_[a-z0-9]+_/.test(lower)) {
        return { eligible: false, confidence: 'partial', note: `May require: ${prereq}` };
      }
      stillUnchecked.push(prereq);
    }
    if (stillUnchecked.length > 0) {
      return { eligible: true, confidence: 'partial', note: `Unchecked: ${stillUnchecked.join(', ')}` };
    }
  } else if (unchecked.length > 0) {
    return { eligible: true, confidence: 'partial', note: `Unchecked: ${unchecked.join(', ')}` };
  }
  return { eligible: true, confidence: 'full', note: '' };
}

/**
 * Bug D/6 — does this feat ONLY grant Skill Training / Proficiency the
 * character already has? Used by getAvailableFeats to flag redundant picks
 * like "Skill Training (Athletics)" for a character already trained in
 * Athletics, or "Armor Proficiency (Chainmail)" for a Fighter who already
 * has chainmail proficiency.
 *
 * IMPORTANT — strict element_type allowlist (Skill Training | Proficiency).
 * Feats that grant Powers, Feat Bonuses, or Class Features (Weapon Focus,
 * Implement Expertise, Toughness, …) are NEVER flagged here. A feat that
 * grants BOTH a duplicate skill AND a novel power is also NOT flagged
 * (mixed-grant means it still gives the user something new).
 *
 * Returns false (don't claim redundancy) whenever ctx is missing the
 * relevant array — we never hide a feat without evidence.
 */
function checkAlreadySatisfied(
  rules: Array<{ tag: string; attrs: Record<string, string> }>,
  nameMap: Record<string, string>,
  ctx?: BuildContext,
): boolean {
  if (!ctx) return false;
  const REDUNDANCY_TYPES = new Set(['Skill Training', 'Proficiency']);
  const grants = rules.filter(r =>
    r.tag === 'grant' && r.attrs?.name && REDUNDANCY_TYPES.has(r.attrs.type)
  );
  if (grants.length === 0) return false;
  // A feat with ANY effect beyond its grants still does something new even
  // when every grant is duplicated — Moonbow Dedicate grants a shortbow
  // proficiency bards already have, but its statadds (+1 shortbow damage,
  // implement use) are the point of the feat.
  if (rules.some(r => r.tag !== 'grant')) return false;

  const trained = new Set((ctx.trainedSkills ?? []).map(s => s.toLowerCase().trim()));
  // Normalize armor profs: 'Armor Proficiency (Chainmail)' → 'chainmail',
  // 'Shield Proficiency (Light)' → 'light shield'. Matches the rest of the file.
  const armor = new Set((ctx.armorProficiencies ?? []).map(p => {
    const m = p.match(/^(armor|shield)\s+proficiency\s*\(([^)]+)\)/i);
    if (m) {
      const kind = m[1].toLowerCase();
      const base = m[2].toLowerCase().trim();
      return kind === 'shield' ? `${base} shield` : base;
    }
    return p.toLowerCase().trim();
  }));
  const weapons = new Set((ctx.weaponProficiencies ?? []).map(w => w.toLowerCase().trim()));

  for (const grant of grants) {
    const targetName = (nameMap[grant.attrs.name] || '').toLowerCase().trim();
    if (!targetName) return false; // unresolved name — be conservative
    const type = grant.attrs.type;

    if (type === 'Skill Training') {
      if (ctx.trainedSkills === undefined) return false;
      const skillName = targetName.replace(/^skill training[: ]+/, '').trim();
      if (!trained.has(skillName)) return false;
      continue;
    }

    // type === 'Proficiency'
    const isArmorOrShield = /^(armor|shield)\s+proficiency/i.test(targetName);
    if (isArmorOrShield) {
      if (ctx.armorProficiencies === undefined) return false;
      const m = targetName.match(/^(armor|shield)\s+proficiency\s*\(([^)]+)\)/i);
      const normalized = m
        ? (m[1].toLowerCase() === 'shield' ? `${m[2].toLowerCase().trim()} shield` : m[2].toLowerCase().trim())
        : targetName;
      if (!armor.has(normalized)) return false;
      continue;
    }

    // Weapon proficiency — char list can be category strings ('military melee')
    // OR per-weapon feat names ('weapon proficiency (longsword)'). Match either.
    if (ctx.weaponProficiencies === undefined) return false;
    const m = targetName.match(/^weapon\s+proficiency\s*\(([^)]+)\)/i);
    const weaponBase = (m ? m[1] : targetName).toLowerCase().trim();
    const weaponHit = weapons.has(weaponBase)
      || weapons.has(`weapon proficiency (${weaponBase})`)
      || [...weapons].some(p => p === weaponBase);
    if (!weaponHit) return false;
  }

  return true;
}
