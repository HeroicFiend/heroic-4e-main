/**
 * Functional monster templates — "select a goblin and make him a Bodyguard".
 *
 * The DMG's Customizing Monsters chapter (functional templates, p.176–182):
 * - Applying a template makes a standard monster ELITE: +2 saving throws,
 *   +1 action point, and the template's hit point bonus (+N per level plus
 *   the monster's Constitution score).
 * - Applying a template to an already-elite monster (or a second template)
 *   makes it SOLO: no additional HP bonus — total hit points double, and
 *   the saving throw bonus rises to +5 ("Multiple Templates").
 * - Defenses, immunities, resistances, vulnerabilities, and powers are
 *   per template, with tier-scaled values computed at the monster's level.
 *
 * 0.8.369: the templates themselves are site content (key
 * `monster-functional-templates`, loaded with data/siteContent.ts), not source
 * code; what each one grants is a list of steps read by
 * data/monsterContentOps.ts. This file keeps the promotion rules.
 *
 * Everything stays editable in the builder after applying.
 */
import type { Monster, MonsterGroupRole } from '@heroic4e/shared';
import { calculateXP } from '../engine/monsterMath.js';
import { checkCondition, contentProblems, monsterScope, renderTemplate, runOps, type GrantStyle, type MonsterOp } from './monsterContentOps.js';
import { loadSiteContent, useSiteContent, type SiteContentReader } from './siteContent.js';

/** The site content key the template list is stored under. */
export const FUNCTIONAL_TEMPLATES_KEY = 'monster-functional-templates';

export interface FunctionalTemplate {
  id: string;
  name: string;
  /** Picker optgroup — templates with the same group render together. */
  group?: string;
  /** One-line pitch shown in the picker. */
  summary: string;
  /** Stat-block header, e.g. "Elite Soldier (Leader)". */
  roleLine: string;
  /** Prerequisite text from the book ("Humanoid", "Level 11", …). */
  prerequisite: string;
  /** Soft check for the prerequisite, as an expression (monsterContentOps.ts);
   *  unmet shows a warning, never blocks. Absent: always met. */
  prereq?: string;
  /** Keyword the template adds (undead, fey, elemental, demon, shadow). */
  keyword?: string;
  /** Flat defense bonuses. */
  defenses: Partial<Record<'ac' | 'fortitude' | 'reflex' | 'will', number>>;
  /** HP bonus per level (Constitution score is always added on top). A
   *  `{{ … }}` text when it depends on the monster (the Shade's role-based HP). */
  hpPerLevel: number | string;
  /** Replaces the standard promotion (Elite Dragon DEMOTES a solo to elite
   *  with its own HP formula): sets the group role and hit points, and leaves
   *  defenses alone. Keyword, grants and tag still apply after. */
  promotion?: { groupRole: MonsterGroupRole; hp: number | string };
  /** Conversion template: does NOT promote to elite or change HP — the
   *  monster keeps its role and just gains the listed traits/powers
   *  (Neverwinter's werewolf/wererat, Dungeon's wyrd/dracohar). */
  noElite?: boolean;
  /** What the template grants. */
  ops: MonsterOp[];
}

/** Accepts the stored content when it has the shape this page reads. */
export function isFunctionalTemplateList(c: unknown): c is FunctionalTemplate[] {
  return Array.isArray(c) && c.every(t => t && typeof t.id === 'string' && typeof t.name === 'string'
    && t.defenses && typeof t.defenses === 'object' && Array.isArray(t.ops));
}

/** How the template list is read from site content (format 1). */
export const FUNCTIONAL_TEMPLATES_READER: SiteContentReader<FunctionalTemplate[]> = {
  formats: [1],
  accept: isFunctionalTemplateList,
  problems: c => contentProblems('monster-functional-templates', c),
};

/** The template list for a component: `{ data, state }` (see siteContent.ts). */
export function useFunctionalTemplates() {
  return useSiteContent(FUNCTIONAL_TEMPLATES_KEY, FUNCTIONAL_TEMPLATES_READER);
}

export function loadFunctionalTemplates() {
  return loadSiteContent(FUNCTIONAL_TEMPLATES_KEY, FUNCTIONAL_TEMPLATES_READER);
}

let grantSort = 500; // granted powers sort after existing ones
const TEMPLATE_GRANTS: GrantStyle = { prefix: 'tpl', nextSort: () => grantSort++ };

/** The soft prerequisite check. A check that cannot be read warns nobody. */
export function meetsPrereq(t: FunctionalTemplate, m: Monster): boolean {
  try {
    return checkCondition(t.prereq, m);
  } catch {
    return true;
  }
}

function numberFor(v: number | string, m: Monster): number {
  return typeof v === 'number' ? v : Number(renderTemplate(v, monsterScope(m)));
}

function addKeyword(m: Monster, kw?: string): void {
  if (kw && !m.keywords.includes(kw)) m.keywords.push(kw);
}

/** The monster's current EFFECTIVE stats (override ?? auto) — the builder
 *  recomputes hp/defenses from level/role/groupRole, so templates must
 *  write override fields based on what the stat block currently shows. */
export interface EffectiveBase {
  hp: number; ac: number; fortitude: number; reflex: number; will: number;
}

/**
 * Apply a template to the monster draft (mutates), following the DMG's
 * rules: one template on a standard monster → elite (+2 saves, +1 AP —
 * the builder derives those from groupRole — and the template's HP bonus:
 * +N per level plus Constitution score); a template on an elite (or a
 * second template) → solo (double HP, saves +5, no extra HP bonus).
 * `catalog` is the full template list, for the class-template stacking rule.
 */
export function applyFunctionalTemplate(
  m: Monster,
  t: FunctionalTemplate,
  base: EffectiveBase,
  catalog: readonly FunctionalTemplate[],
): void {
  if (m.tags.includes(t.name)) return;

  if (t.noElite) {
    // Conversion template — role, HP, and XP stay untouched; only the
    // listed defenses (if any) and grants land on the monster.
    if (t.defenses.ac) m.acOverride = base.ac + t.defenses.ac;
    if (t.defenses.fortitude) m.fortOverride = base.fortitude + t.defenses.fortitude;
    if (t.defenses.reflex) m.refOverride = base.reflex + t.defenses.reflex;
    if (t.defenses.will) m.willOverride = base.will + t.defenses.will;
    addKeyword(m, t.keyword);
    runOps(m, t.ops, TEMPLATE_GRANTS);
    m.tags.push(t.name);
    if (!m.name.toLowerCase().includes(t.name.toLowerCase())) {
      m.name = `${m.name} ${t.name}`.trim();
    }
    return;
  }

  if (t.promotion) {
    m.groupRole = t.promotion.groupRole;
    m.hpOverride = numberFor(t.promotion.hp, m);
    m.hp = m.hpOverride ?? m.hp;
    m.bloodiedValue = Math.floor((m.hpOverride ?? m.hp) / 2);
    m.xp = calculateXP(m.level, m.groupRole);
    addKeyword(m, t.keyword);
    runOps(m, t.ops, TEMPLATE_GRANTS);
    m.tags.push(t.name);
    if (!m.name.toLowerCase().includes(t.name.toLowerCase())) {
      m.name = `${m.name} ${t.name}`.trim();
    }
    return;
  }

  if (m.groupRole === 'standard' || m.groupRole === 'minion') {
    m.groupRole = 'elite';
    m.hpOverride = base.hp + numberFor(t.hpPerLevel, m) * m.level + m.abilities.con;
  } else {
    // Multiple Templates rule: elite + template = solo. +5 saves and 2 AP
    // come from groupRole; HP doubles — or ×2.5 at 11th+ (DMG2 p.124
    // refinement over the DMG's flat ×2).
    if (m.groupRole === 'elite') m.groupRole = 'solo';
    m.hpOverride = m.level >= 11 ? Math.floor(base.hp * 2.5) : base.hp * 2;
  }
  m.hp = m.hpOverride;
  m.bloodiedValue = Math.floor(m.hpOverride / 2);
  m.xp = calculateXP(m.level, m.groupRole);

  // Defenses ride on top of what the block currently shows — EXCEPT when
  // stacking a second CLASS template: DMG2 p.124 says apply only the higher
  // class-template bonus to each defense, not the sum. Compute the highest
  // bonus already applied by class templates on this monster and add only
  // the excess.
  const isClassTemplate = (x: FunctionalTemplate) => (x.group ?? '').startsWith('Class Templates');
  const priorClassMax: Record<'ac' | 'fortitude' | 'reflex' | 'will', number> =
    { ac: 0, fortitude: 0, reflex: 0, will: 0 };
  if (isClassTemplate(t)) {
    for (const priorName of m.tags) {
      const prior = catalog.find(x => x.name === priorName && isClassTemplate(x));
      if (!prior) continue;
      for (const k of ['ac', 'fortitude', 'reflex', 'will'] as const) {
        priorClassMax[k] = Math.max(priorClassMax[k], prior.defenses[k] ?? 0);
      }
    }
  }
  const defDelta = (k: 'ac' | 'fortitude' | 'reflex' | 'will'): number => {
    const v = t.defenses[k] ?? 0;
    if (!v) return 0;
    return isClassTemplate(t) ? Math.max(0, v - priorClassMax[k]) : v;
  };
  if (defDelta('ac')) m.acOverride = base.ac + defDelta('ac');
  if (defDelta('fortitude')) m.fortOverride = base.fortitude + defDelta('fortitude');
  if (defDelta('reflex')) m.refOverride = base.reflex + defDelta('reflex');
  if (defDelta('will')) m.willOverride = base.will + defDelta('will');

  addKeyword(m, t.keyword);
  runOps(m, t.ops, TEMPLATE_GRANTS);

  m.tags.push(t.name);
  if (!m.name.toLowerCase().includes(t.name.toLowerCase())) {
    m.name = `${m.name} ${t.name}`.trim();
  }
}
