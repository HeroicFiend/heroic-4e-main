/**
 * 0.8.342 (Discord #homebrew): "Start from an existing class" must give a class that works.
 *
 * Copying the Warlock into a homebrew pack gave a class with no skills and no powers in the builder: the copy took
 * only the compendium's text fields, and under the compendium's names ("Hit Points at 1st Level", "Trained Skills"),
 * while the editor and the class synthesis read their own ("HP at 1st Level", "Skill Choices"); the class's rules —
 * its features, its build and at-will picks — were not copied at all; and a class named "Warlock (copy)" matches no
 * power list.
 *
 * A copy of an official class now:
 * - fills the editor's fields from the compendium's (hit points, surges, defenses, class skills and how many to pick);
 * - keeps the official class's own rules EXCEPT the rows those fields now produce (the hit-point and surge statadds,
 *   the class defense bonus, the class-skill pick and the _CLASSNAME marker), so editing a field changes the class;
 * - records the official class as `_ParentClass`, the same field Essentials subclasses use: the builder lists the
 *   parent's powers and builds for it (a Hexblade picks from the Warlock list the same way).
 */
import type { RuleNode } from '@heroic4e/shared';

const FIELD_DERIVED_STATS = new Set(['_LEVEL-ONE-HPS', '_PER-LEVEL-HPS', 'Healing Surges']);

/** The official class's rule nodes a copy keeps: everything but what the editor's fields produce. */
export function forkedClassRules(rules: ReadonlyArray<RuleNode>, officialClassId: string): RuleNode[] {
  return rules.filter(n => {
    const a = (n.attrs ?? {}) as Record<string, string>;
    if (n.tag === 'textstring' && a.name === '_CLASSNAME') return false;
    if (n.tag === 'statadd' && (FIELD_DERIVED_STATS.has(a.name) || /Defense Class Bonus$/i.test(a.name ?? ''))) return false;
    if (n.tag === 'select' && a.type === 'Skill Training' && String(a.Category ?? '').trim() === officialClassId) return false;
    return true;
  }).map(n => ({ ...n, attrs: { ...(n.attrs ?? {}) } }) as RuleNode);
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
};

/** "From the class skills list below, choose 4 more trained skills at 1st level." → 4 ("three" → 3). */
export function skillChoiceCountFromText(text: string): number | null {
  const m = /choose\s+(\d+|one|two|three|four|five|six|seven|eight)\b/i.exec(text ?? '');
  if (!m) return null;
  const raw = m[1].toLowerCase();
  return /^\d+$/.test(raw) ? parseInt(raw, 10) : (NUMBER_WORDS[raw] ?? null);
}

/** The first word of a compendium line like "Striker. You dart in to attack…". */
function leadWord(text: string | undefined): string {
  return (text ?? '').trim().split(/[.\s]/)[0] ?? '';
}

export interface ForkedClassFields {
  role: string;
  powerSource: string;
  keyAbilities: string;
  hpAtFirst: string;
  hpPerLevel: string;
  healingSurges: string;
  defenseBonuses: string;
  classSkills: string;
  skillChoices: string;
}

/** The editor's class fields, read from an official class's compendium fields. */
export function forkedClassFields(fields: Record<string, string | undefined>): ForkedClassFields {
  const n = skillChoiceCountFromText(fields['Trained Skills'] ?? '');
  return {
    role: leadWord(fields['Role']),
    powerSource: leadWord(fields['Power Source']),
    keyAbilities: fields['Key Abilities'] ?? '',
    hpAtFirst: fields['Hit Points at 1st Level'] ?? '',
    hpPerLevel: fields['Hit Points per Level Gained'] ?? '',
    healingSurges: fields['Healing Surges'] ?? '',
    defenseBonuses: fields['Bonus to Defense'] ?? '',
    classSkills: fields['Class Skills'] ?? '',
    skillChoices: n != null ? String(n) : '',
  };
}
