/**
 * Monster themes — DMG2 Chapter 4 "Monster Themes" (p.104–123).
 *
 * A theme is a menu, not a stat overlay: the book's procedure (p.104) is to
 * pick ONE attack power and ONE utility power from the theme's suite (plus
 * optional skill modifications) and jot them onto an existing stat block.
 * Themes never promote the monster (unlike templates); a leader power adds
 * the Leader role by rule, which we surface as a note.
 *
 * 0.8.369: the themes themselves are site content (key `monster-themes`, loaded
 * with data/siteContent.ts), not source code; what each option does is a list
 * of steps read by data/monsterContentOps.ts. Tier-scaled numbers are computed
 * at apply time from the monster's level. Everything stays editable after
 * applying — same philosophy as templates.
 */
import type { Monster } from '@heroic4e/shared';
import { contentProblems, renderText, runOps, type GrantStyle, type MonsterOp } from './monsterContentOps.js';
import { loadSiteContent, useSiteContent, type SiteContentReader } from './siteContent.js';

/** The site content key the theme list is stored under. */
export const MONSTER_THEMES_KEY = 'monster-themes';

export interface ThemeOption {
  id: string;
  name: string;
  kind: 'attack' | 'utility';
  /** The book's DM guidance — which roles/situations this option suits. */
  guidance: string;
  /** Marks options that grant the Leader role when taken. */
  leader?: boolean;
  /** Full rules text for display; `{{ … }}` placeholders resolve at the monster's level (themeOptionText). */
  text: string;
  /** What taking the option does: pushes the power or trait. */
  ops: MonsterOp[];
}

export interface MonsterTheme {
  id: string;
  name: string;
  source: string;
  summary: string;
  /** Story/flavor intro, compressed from the book. */
  lore: string;
  /** "Brutes, controllers, and skirmishers make the best …" */
  bestFor?: string;
  /** Optional origin/keyword change (Feywild Denizen → fey). */
  originChange?: string;
  skillMods?: { text: string; ops: MonsterOp[] };
  /** Overrides the default "one attack + one utility" advisory for themes
   *  that don't follow the standard menu (attack-only themes, pact boons). */
  pickRule?: string;
  /** Unconditional changes the theme always makes (Moilian Dead's undead
   *  subtype + resist/vulnerable package), applied on every Apply. */
  baseline?: { text: string; ops: MonsterOp[] };
  options: ThemeOption[];
}

/** Accepts the stored content when it has the shape this page reads. */
export function isMonsterThemeList(c: unknown): c is MonsterTheme[] {
  return Array.isArray(c) && c.every(t => t && typeof t.id === 'string' && typeof t.name === 'string' && Array.isArray(t.options));
}

/** How the theme list is read from site content (format 1). */
export const MONSTER_THEMES_READER: SiteContentReader<MonsterTheme[]> = {
  formats: [1],
  accept: isMonsterThemeList,
  problems: c => contentProblems('monster-themes', c),
};

/** The theme list for a component: `{ data, state }` (see siteContent.ts). */
export function useMonsterThemes() {
  return useSiteContent(MONSTER_THEMES_KEY, MONSTER_THEMES_READER);
}

export function loadMonsterThemes() {
  return loadSiteContent(MONSTER_THEMES_KEY, MONSTER_THEMES_READER);
}

let themeSort = 700; // theme-granted powers sort after template grants
const THEME_GRANTS: GrantStyle = { prefix: 'thm', nextSort: () => themeSort++ };

/** An option's rules text at this monster's level. Text that cannot be filled is shown as stored. */
export function themeOptionText(o: ThemeOption, m: Monster): string {
  try {
    return renderText(o.text, m);
  } catch {
    return o.text;
  }
}

/** Apply selected theme options (+ optional skill mods) to the monster.
 *  Follows DMG2 p.104: role is unchanged, except a leader option adds the
 *  Leader role; origin changes (Feywild → fey) surface as a keyword. */
export function applyMonsterTheme(
  m: Monster,
  theme: MonsterTheme,
  optionIds: string[],
  includeSkillMods: boolean,
): void {
  for (const id of optionIds) {
    const opt = theme.options.find(o => o.id === id);
    if (opt) runOps(m, opt.ops, THEME_GRANTS);
  }
  if (includeSkillMods && theme.skillMods) runOps(m, theme.skillMods.ops, THEME_GRANTS);
  if (theme.baseline) runOps(m, theme.baseline.ops, THEME_GRANTS);
  const origin = theme.originChange && !/optional/i.test(theme.originChange)
    ? /(?:becomes|changes to) (\w+)/i.exec(theme.originChange)?.[1]?.toLowerCase()
    : undefined;
  if (origin && !m.keywords.includes(origin)) m.keywords.push(origin);
  const tag = `${theme.name} (theme)`;
  if (!m.tags.includes(tag)) m.tags.push(tag);
}
