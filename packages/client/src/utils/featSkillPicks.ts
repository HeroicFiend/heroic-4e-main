/**
 * Skill picks a feat (or any non-class entry) asks for, answered where the feat is taken (0.8.362; 
 * H7cvmyZ4 — "Binding Initiate does not allow selection of all relevant skills").
 *
 * Binding Initiate (ID_FMP_FEAT_3633): `select type="Skill Training" number="1" Category="ID_FMP_CLASS_821"` — "You
 * gain training in one skill from the binder warlock's class skills list." Battle Berserker (ID_FMP_FEAT_3645) is the
 * same shape with the barbarian. The Feats step draws the pick and saves it (`Skill Training:ID_FMP_FEAT_3633` →
 * ID_INTERNAL_SKILL_TRAINING_RELIGION), and the interpreter trains the skill; the Skills step did not read that answer,
 * so it showed Religion untrained, counted the pick as still open, and — the category being a class id, not a list of
 * skills — offered only the character's own class skills for it, so Religion could not be picked there either.
 *
 * Read here: which of those selects the saved answers fill (InlineChoices' keys: `Type:source`, `Type:source:i` for a
 * several-pick select, `Type:source:category` when one entry asks twice), and which skills they train.
 */

export interface SkillSelect {
  selectionType: string;
  sourceEntryId: string;
  category?: string | null;
  count: number;
}

const SKILL_TRAINING_PREFIX = 'ID_INTERNAL_SKILL_TRAINING_';

/** "ID_INTERNAL_SKILL_TRAINING_RELIGION" → "Religion" (name map first). */
export function skillNameOfTraining(id: string, nameOf?: (id: string) => string | undefined | null): string | null {
  const named = nameOf?.(id);
  if (named) return named;
  if (!id.startsWith(SKILL_TRAINING_PREFIX)) return null;
  return id.slice(SKILL_TRAINING_PREFIX.length).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}

/** The saved answers to one select, as skill names. */
export function answersFor(sel: SkillSelect, resolvedChoices: Record<string, unknown>, nameOf?: (id: string) => string | undefined | null): string[] {
  const base = `${sel.selectionType}:${sel.sourceEntryId}`;
  const keys = sel.count > 1 ? Array.from({ length: sel.count }, (_, i) => `${base}:${i}`) : [base, ...(sel.category ? [`${base}:${sel.category}`] : [])];
  const out: string[] = [];
  for (const k of keys) {
    const v = resolvedChoices?.[k];
    if (typeof v !== 'string' || !v.startsWith(SKILL_TRAINING_PREFIX)) continue;
    const n = skillNameOfTraining(v, nameOf);
    if (n && !out.includes(n)) out.push(n);
    if (sel.count <= 1) break;
  }
  return out;
}

/**
 * For every select except the class's own (`primary`): the skills its saved answers train, and the selects with what
 * is still open on each (count less the answers). The Skills step treats the answered skills as already trained.
 */
export function splitAnsweredSkillPicks<T extends SkillSelect>(
  selects: readonly T[],
  primary: T | null | undefined,
  resolvedChoices: Record<string, unknown>,
  nameOf?: (id: string) => string | undefined | null,
): { answeredSkills: Set<string>; open: T[] } {
  const answeredSkills = new Set<string>();
  const open: T[] = [];
  for (const s of selects) {
    if (s === primary) { open.push(s); continue; }
    const got = answersFor(s, resolvedChoices, nameOf);
    for (const n of got) answeredSkills.add(n);
    const left = s.count - got.length;
    if (left > 0) open.push(got.length ? { ...s, count: left } : s);
  }
  return { answeredSkills, open };
}

/** The class's own skill select (SkillsStep's rule): the hybrid's merged `$$HYBRID` list, else the id-category select
 *  with the most picks that is not a "… Choice" either-or. */
export function primarySkillSelect<T extends SkillSelect>(selects: readonly T[]): T | null {
  const hybrid = selects.find(s => s.category === '$$HYBRID');
  if (hybrid) return hybrid;
  return [...selects].filter(s => s.category?.startsWith('ID_') && !s.category.includes(' Choice'))
    .sort((a, b) => b.count - a.count)[0] ?? null;
}

/** How many skill picks are still to be made on the Skills step, and the skills the saved feat answers train. */
export function openSkillPicks<T extends SkillSelect>(
  selects: readonly T[], resolvedChoices: Record<string, unknown>, nameOf?: (id: string) => string | undefined | null,
): { total: number; answeredSkills: Set<string> } {
  const { open, answeredSkills } = splitAnsweredSkillPicks(selects, primarySkillSelect(selects), resolvedChoices, nameOf);
  return { total: open.reduce((n, s) => n + (s.count || 1), 0), answeredSkills };
}

/** A skill select whose category is a class id (or a pipe of them): the pick comes from that class's skill list. */
export function classIdsOfSkillCategory(category: string | null | undefined): string[] {
  const toks = String(category ?? '').split('|').map(t => t.trim()).filter(Boolean);
  if (!toks.length || !toks.every(t => /^ID_[A-Z0-9]+_(?:HYBRID_)?CLASS_\d+$/i.test(t))) return [];
  return toks;
}
