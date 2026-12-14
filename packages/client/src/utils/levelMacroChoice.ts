/**
 * Power picks whose category starts with the `$$LEVEL` macro — "a power of your level or lower" (0.8.362; 
 * tracker n7dAxGbC "Skill Power Feat choice unselectable").
 *
 * The Character Builder writes six of them:
 *   Skill Power (PHB3), Skill Swap (Dragon 383)      `$$LEVEL,Skill Power`              — "a skill power of your level or
 *                                                     lower from a skill in which you are trained"
 *   Tome of Readiness (wizard)                       `$$LEVEL,ID_FMP_CLASS_9,encounter`  — "a wizard encounter attack power
 *                                                     of your level or lower"
 *   Monastic Perfection (monk), Martial Cross-Training (knight / slayer), Scoundrel Training (thief): the same shape.
 *
 * The choice panel sent the whole string to the option lookup, which knows no category called `$$LEVEL`, so every one
 * of them showed "No options are available". The macro is read here: the rest of the category is what to look up (a
 * class id plus a usage word becomes the class's list intersected with that usage category, the shape the option
 * endpoint answers), and the character's level caps the option's Level.
 */

export interface LevelMacroCategory {
  /** What to ask the option endpoint for. */
  lookup: string;
  /** "Skill Power": only skills the character is trained in. */
  skillPower: boolean;
  /** A class list (the class-feature shape): attack powers only, as each of those features prints. */
  attackOnly: boolean;
}

const USAGE_CATEGORY: Record<string, string> = {
  'at-will': 'ID_INTERNAL_CATEGORY_AT-WILL',
  'encounter': 'ID_INTERNAL_CATEGORY_ENCOUNTER',
  'daily': 'ID_INTERNAL_CATEGORY_DAILY',
  'utility': 'ID_INTERNAL_CATEGORY_UTILITY',
};

/** Null when the category does not start with `$$LEVEL`. */
export function parseLevelMacroCategory(category: string | null | undefined): LevelMacroCategory | null {
  const parts = String(category ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (parts.length < 2 || parts[0].toUpperCase() !== '$$LEVEL') return null;
  const rest = parts.slice(1);
  const usageWord = rest.find(t => USAGE_CATEGORY[t.toLowerCase()]);
  const lookup = rest.map(t => USAGE_CATEGORY[t.toLowerCase()] ?? t).join(',');
  const skillPower = rest.length === 1 && /^skill power$/i.test(rest[0]);
  const attackOnly = rest.some(t => /^ID_[A-Z_]*CLASS_\d+$/i.test(t)) && !!usageWord && usageWord.toLowerCase() !== 'utility';
  return { lookup, skillPower, attackOnly };
}

/** The skill a skill power belongs to: its Display ("Acrobatics Utility 2"), else its "trained in X" prerequisite. */
export function skillOfSkillPower(fields: Record<string, unknown> | null | undefined): string | null {
  const display = String(fields?.Display ?? '').trim();
  const m = /^(.+?)\s+Utility\s+\d+$/i.exec(display);
  if (m) return m[1].trim();
  const p = /trained in ([A-Za-z ]+?)\s*\.?$/i.exec(String(fields?.Prerequisite ?? '').trim());
  return p ? p[1].trim() : null;
}

export interface LevelMacroOption {
  internalId: string;
  name: string;
  fields?: Record<string, unknown> | null;
}

/**
 * The options a `$$LEVEL` pick offers: Level at most the character's, attack powers only for a class list, and for a
 * skill power only skills the character is trained in. The pick already made always stays listed.
 */
export function filterLevelMacroOptions<T extends LevelMacroOption>(
  options: T[],
  macro: LevelMacroCategory,
  ctx: { level: number; isTrained: (skill: string) => boolean; selectedId?: string | null },
): T[] {
  return options.filter(o => {
    if (ctx.selectedId && o.internalId === ctx.selectedId) return true;
    const lv = parseInt(String(o.fields?.Level ?? ''), 10);
    if (Number.isFinite(lv) && lv > ctx.level) return false;
    if (macro.attackOnly) {
      const type = String(o.fields?.['Power Type'] ?? '');
      if (type && !/attack/i.test(type)) return false;
    }
    if (macro.skillPower) {
      const skill = skillOfSkillPower(o.fields);
      if (skill && !ctx.isTrained(skill)) return false;
    }
    return true;
  });
}
