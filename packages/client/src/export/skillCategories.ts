/**
 * What the .dnd4e layout needs from the API beyond the element bundles: the skills each Skill Training
 * select's Category allows (so `planTrainings` can put every trained skill in a slot that may hold it) and the
 * feat a feature's own feat select names as its default (Ritual Casting → Ritual Caster). Kept out of the
 * export composable so it can be tested without a store or a network.
 */
import type { BundleEntry } from './dnd4eLayout.js';

export interface SkillCategoryContext {
  /** `store.resolvedChoices` (hybrid halves, a background's class-skill benefit). */
  resolvedChoices: Record<string, unknown>;
  classInternalId: string | null;
  /** Skills a racial trait adds to the class list (Sly Words, Under-dweller): `store.universalClassSkills`. */
  universalClassSkills?: Iterable<string>;
  /** GET an API path as JSON; null (or a throw) when the read failed. */
  getJson: (path: string) => Promise<unknown>;
}

const SKILL_BY_ID: Record<string, string> = {
  ID_FMP_SKILL_1: 'Acrobatics', ID_FMP_SKILL_2: 'Arcana', ID_FMP_SKILL_27: 'Athletics', ID_FMP_SKILL_3: 'Bluff',
  ID_FMP_SKILL_6: 'Diplomacy', ID_FMP_SKILL_7: 'Dungeoneering', ID_FMP_SKILL_8: 'Endurance', ID_FMP_SKILL_9: 'Heal',
  ID_FMP_SKILL_11: 'History', ID_FMP_SKILL_13: 'Insight', ID_FMP_SKILL_14: 'Intimidate', ID_FMP_SKILL_16: 'Nature',
  ID_FMP_SKILL_17: 'Perception', ID_FMP_SKILL_18: 'Religion', ID_FMP_SKILL_20: 'Stealth', ID_FMP_SKILL_21: 'Streetwise',
  ID_FMP_SKILL_23: 'Thievery',
};

function skillName(id: string): string | null {
  if (SKILL_BY_ID[id]) return SKILL_BY_ID[id];
  const m = /^ID_INTERNAL_SKILL_TRAINING_(.+)$/.exec(id);
  return m ? m[1].replace(/_/g, ' ').toLowerCase().replace(/(?:^|\s)\w/g, c => c.toUpperCase()) : null;
}

async function readJson(ctx: SkillCategoryContext, path: string): Promise<unknown> {
  try { return await ctx.getJson(path); } catch { return null; }
}

/**
 * Each Skill Training select's Category as the skills it allows. A category that cannot be resolved (offline,
 * an unknown form, a class the compendium keeps no list for) is left out and counts as "any skill" — an empty
 * list would be a slot that takes nothing, and the skill trained through it would be written nowhere.
 */
export async function resolveSkillCategories(entries: Map<string, BundleEntry>, ctx: SkillCategoryContext): Promise<Record<string, string[] | null>> {
  const cats = new Set<string>();
  for (const e of entries.values()) {
    for (const r of e.rules ?? []) {
      const a = r.attrs ?? {};
      if (r.tag === 'select' && a.type === 'Skill Training') cats.add((a.Category ?? a.category ?? '').trim());
    }
  }
  const out: Record<string, string[] | null> = {};
  const classSkills = new Map<string, { options: string[] | null; pair: string[] | null }>();
  const readClass = async (classId: string): Promise<{ options: string[] | null; pair: string[] | null }> => {
    if (classSkills.has(classId)) return classSkills.get(classId)!;
    const data = await readJson(ctx, `/api/interpreter/skill-options/${encodeURIComponent(classId)}`) as { options?: unknown; mandatoryPair?: unknown } | null;
    const options = Array.isArray(data?.options)
      ? (data!.options as Array<{ name?: unknown }>).map(o => o?.name).filter((n): n is string => typeof n === 'string') : [];
    const pair = Array.isArray(data?.mandatoryPair) ? (data!.mandatoryPair as unknown[]).filter((n): n is string => typeof n === 'string') : [];
    const read = { options: options.length ? options : null, pair: pair.length ? pair : null };
    classSkills.set(classId, read);
    return read;
  };
  // The builder widens the character's own class list: a background's "class skill" benefit (the Details step's
  // `Background Skill:<skill>` = 'class') and a racial trait's (Sly Words, Under-dweller). A skill trained through
  // one of those sits in a class slot, so the slot must be allowed to hold it.
  const extraClassSkills = [
    ...Object.entries(ctx.resolvedChoices ?? {}).filter(([k, v]) => k.startsWith('Background Skill:') && v === 'class')
      .map(([k]) => k.slice('Background Skill:'.length).trim()),
    ...(ctx.universalClassSkills ?? []),
  ];
  const halves = Object.entries(ctx.resolvedChoices ?? {}).filter(([k]) => k.startsWith('Hybrid Class:')).map(([, v]) => String(v));
  const ownClasses = new Set([...(ctx.classInternalId ? [ctx.classInternalId] : []), ...halves]);
  /** A class list, widened when it is the character's own; null when any class in it is unknown. */
  const listOf = async (classIds: string[], own: boolean): Promise<string[] | null> => {
    const lists = await Promise.all(classIds.map(async id => (await readClass(id)).options));
    if (lists.length === 0 || !lists.every(Boolean)) return null;
    return [...new Set([...(lists.flat() as string[]), ...(own ? extraClassSkills : [])])];
  };
  let classList: Array<{ internalId?: unknown; name?: unknown }> | null = null;
  for (const cat of cats) {
    if (!cat) { out[cat] = null; continue; }
    // "ID_FMP_CLASS_5 Choice": the Ranger family's either-or ("Dungeoneering or Nature, your choice"). The data
    // tags those two skills with a category nothing else answers; the class's own read names the pair.
    const either = /^(ID_\S+)\s+Choice$/i.exec(cat);
    if (either) {
      const pair = (await readClass(either[1])).pair;
      if (pair) out[cat] = pair;
      continue;
    }
    if (/^ID_[^|]+(\|ID_[^|]+)*$/.test(cat)) {
      const ids = cat.split('|').map(t => t.trim());
      const names = ids.map(skillName).filter((n): n is string => !!n);
      if (names.length > 0) { out[cat] = names; continue; }
      if (ids.length === 1) { const n = await listOf(ids, ownClasses.has(ids[0])); if (n) out[cat] = n; }
      continue;
    }
    // $$HYBRID is the two halves' lists together; $$CLASS (a Human's Bonus Skill: "one additional skill from your
    // class skill list") is the character's own class list, a hybrid's being both halves'.
    if (cat === '$$HYBRID' || (cat === '$$CLASS' && halves.length > 0)) {
      const n = await listOf(halves, true);
      if (n) out[cat] = n;
      continue;
    }
    if (cat === '$$CLASS') {
      if (ctx.classInternalId) { const n = await listOf([ctx.classInternalId], true); if (n) out[cat] = n; }
      continue;
    }
    const byName = /^(.+?) class$/i.exec(cat);
    if (byName) {
      if (classList === null) {
        const data = await readJson(ctx, '/api/builder/classes');
        classList = Array.isArray(data) ? data as Array<{ internalId?: unknown; name?: unknown }> : [];
      }
      const wanted = byName[1].trim().toLowerCase();
      const cls = classList.find(c => typeof c?.name === 'string' && c.name.toLowerCase() === wanted && typeof c.internalId === 'string');
      if (cls) { const id = cls.internalId as string; const n = await listOf([id], ownClasses.has(id)); if (n) out[cat] = n; }
    }
  }
  return out;
}

/** The feat a feature's own feat select names as its default (Ritual Casting: `default="Ritual Caster"`), looked
 *  up by name and added to `entries` so the layout can write it where the builder does. Best effort: a name that
 *  cannot be found leaves the slot for the builder to fill. */
export async function addSelectDefaults(entries: Map<string, BundleEntry>, ctx: Pick<SkillCategoryContext, 'getJson'>): Promise<void> {
  const names = new Set<string>();
  for (const e of entries.values()) {
    for (const r of e.rules ?? []) {
      const a = r.attrs ?? {};
      if (r.tag === 'select' && a.type === 'Feat' && a.default?.trim()) names.add(a.default.trim());
    }
  }
  const known = new Set([...entries.values()].map(e => e.name.trim().toLowerCase()));
  for (const name of names) {
    if (known.has(name.toLowerCase())) continue;
    let data: unknown = null;
    try { data = await ctx.getJson(`/api/search?q=${encodeURIComponent(name)}&category=feat&limit=5`); } catch { data = null; }
    const items = Array.isArray((data as { items?: unknown } | null)?.items) ? (data as { items: Array<{ entry?: { internalId?: unknown; name?: unknown } }> }).items : [];
    const hit = items.map(i => i?.entry).find(e => typeof e?.name === 'string' && e.name.toLowerCase() === name.toLowerCase() && typeof e.internalId === 'string');
    if (hit) entries.set(hit.internalId as string, { internalId: hit.internalId as string, name: hit.name as string, elementType: 'Feat', rules: [] });
  }
}
