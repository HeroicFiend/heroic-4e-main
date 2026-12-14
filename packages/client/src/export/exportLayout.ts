/**
 * What the .dnd4e export lays the construction tree out from (dnd4eLayout.ts, exportDnd4eXml.ts): the interpreter
 * bundles for the race, class, path, destiny, theme and background closures, every element a resolved choice points
 * at, the feats, and (0.8.318) the character's `<Level>` elements, whose rules decide each level's slots; plus the
 * names and ids of every element the character has, which a `requires` reads ("Sun Domain", "!No Level 3 Encounter
 * Power"). Moved out of composables/useExport.ts so the headless round trip and the tests run the same loader.
 * Best effort — with no API the exporter falls back to the hand-built shape.
 */
import type { ExportLayout } from './exportDnd4eXml.js';
import type { BundleEntry } from './dnd4eLayout.js';
import { addSelectDefaults, resolveSkillCategories } from './skillCategories.js';

/** What the loader reads of the builder store. */
export interface ExportLayoutStore {
  level?: number | null;
  resolvedChoices?: Record<string, string> | null;
  nameMap: Record<string, string>;
  grantedNames?: Iterable<string> | null;
  grantedIds?: Iterable<string> | null;
  universalClassSkills?: Iterable<string> | null;
  /** The power swaps a .dnd4e import carried (importDnd4e.ts PowerSwapRecord). */
  powerSwapHistory?: ExportLayout['swaps'] | null;
  /** 0.8.349: the store's answer per race bonus select key — its record, else the default the Feats and Skills steps
   *  show (builder-v3 raceBonusPicks; utils/raceBonusPicks.ts). */
  raceBonusPicks?: { feats?: Array<{ key: string; value: string | null }>; skills?: Array<{ key: string; value: string | null }> } | null;
}

/**
 * 0.8.349: the resolved choices with the store's race-bonus answers filled in where nothing is recorded — the export
 * then writes into a Human's Bonus Feat / Bonus Skill slot exactly what the Feats and Skills steps show, and an empty
 * slot (the builder asks) when they show nothing. `answered` is false when the store gave no bonus answers at all.
 */
export function choicesWithBonusPicks(
  resolved: Readonly<Record<string, string>>,
  picks: ExportLayoutStore['raceBonusPicks'],
): { choices: Record<string, string>; answered: boolean } {
  const choices: Record<string, string> = { ...resolved };
  if (!picks) return { choices, answered: false };
  for (const p of [...(picks.feats ?? []), ...(picks.skills ?? [])]) {
    if (p?.key && p.value && !(p.key in choices)) choices[p.key] = p.value;
  }
  return { choices, answered: true };
}
/** What the loader reads of the sheet. */
export interface ExportLayoutSheet {
  identity: { value: Record<string, unknown> };
  feats?: { value?: { items?: Array<{ id?: string; internalId?: string | null }> } | null };
  /** 0.8.349: the rows whose compendium text the export writes (loadCompendiumText). */
  equipment?: { value?: Array<{ id?: string | null; internalId?: string | null; enchantment?: { id?: string | null } | null; augment?: { id?: string | null } | null }> | null };
  rituals?: { value?: Array<{ internalId?: string | null }> | null };
  racialTraits?: { value?: { items?: Array<{ id?: string; internalId?: string | null }> } | null };
  classFeatures?: { value?: { items?: Array<{ id?: string; internalId?: string | null }> } | null };
}

/** An id that can have a compendium entry of its own. Scaffolding — levels, grants blocks, proficiencies, trainings,
 *  sizes, tiers — has none and is not asked for; an internal class feature ("Raven Guardian's Endurance (Dexterity)",
 *  ID_INTERNAL_CLASS_FEATURE_…) has, and the builder's tally carries its Short Description. */
const TEXT_ID = /^ID_(?!INTERNAL_(?:LEVEL|GRANTS|PROFICIENCY|SKILL_TRAINING|SIZE|VISION|TIER|RACE_ABILITY_BONUS|ABILITY_INCREASE|COUNTSAS|INTERNAL_|POWER_))[A-Z0-9_]/;

/**
 * 0.8.349: the ids whose compendium fields the .dnd4e export writes — every element of the layout's bundles (the race,
 * class, path, destiny, theme and background closures, the chosen options, the feats) and the sheet's own rows
 * (racial traits, class features, feats, gear with its enchantment and augment, rituals).
 */
export function compendiumTextIds(sheet: ExportLayoutSheet, entryIds: Iterable<string> = []): string[] {
  const ids = new Set<string>();
  const add = (v: unknown) => { if (typeof v === 'string' && TEXT_ID.test(v)) ids.add(v); };
  for (const id of entryIds) add(id);
  for (const s of [sheet.feats, sheet.racialTraits, sheet.classFeatures]) for (const r of s?.value?.items ?? []) { add(r.internalId); add(r.id); }
  for (const e of sheet.equipment?.value ?? []) { add(e.internalId); add(e.id); add(e.enchantment?.id); add(e.augment?.id); }
  for (const r of sheet.rituals?.value ?? []) add(r.internalId);
  return [...ids];
}

/**
 * 0.8.349: the compendium fields of these elements, by internal id, from /api/builder/entry-details (150 ids a request,
 * the endpoint's own cap). The builder's own saves carry the "Short Description" on the tally's races, classes,
 * traits, features and feats, and an item's whole card inside its LootTally element; the export writes the same rows
 * from this. Only string fields are kept. Best effort: a failed request leaves the rest out (the export then writes
 * those elements bare, as it always did).
 */
export async function loadCompendiumText(
  ids: readonly string[],
  postJson: (path: string, body: unknown) => Promise<unknown>,
): Promise<Map<string, Record<string, string>>> {
  const out = new Map<string, Record<string, string>>();
  for (let i = 0; i < ids.length; i += 150) {
    type Details = { entries?: Array<{ internalId?: string | null; fields?: Record<string, unknown> | null }> };
    // (`as typeof data` inside the try narrowed to `null`, so every later read was on `never` — vue-tsc with
    // tsconfig.app.json catches it; `-p packages/client` alone checks nothing.)
    let data: Details | null = null;
    try { data = await postJson('/api/builder/entry-details', { ids: ids.slice(i, i + 150) }) as Details; } catch { data = null; }
    for (const e of data?.entries ?? []) {
      if (!e?.internalId || !e.fields) continue;
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(e.fields)) if (typeof v === 'string' && v.trim()) fields[k] = v;
      out.set(e.internalId, fields);
    }
  }
  return out;
}

export async function loadExportLayout(opts: {
  store: ExportLayoutStore;
  sheet: ExportLayoutSheet;
  getJson: (path: string) => Promise<unknown>;
  postJson: (path: string, body: unknown) => Promise<unknown>;
}): Promise<ExportLayout | undefined> {
  const { store, sheet } = opts;
  const identity = sheet.identity.value;
  const ids = new Set<string>();
  for (const k of ['raceInternalId', 'classInternalId', 'paragonPathInternalId', 'epicDestinyInternalId', 'themeInternalId', 'backgroundInternalId']) {
    const v = identity[k];
    if (typeof v === 'string' && /^ID_/.test(v)) ids.add(v);
  }
  for (const v of Object.values(store.resolvedChoices ?? {})) if (typeof v === 'string' && /^ID_/.test(v)) ids.add(v);
  if (ids.size === 0) return undefined;
  // The feats too: a multiclass feat is laid out with its own skill select and grants.
  for (const f of sheet.feats?.value?.items ?? []) {
    const id = f.internalId ?? (typeof f.id === 'string' && /^ID_/.test(f.id) ? f.id : null);
    if (id && /^ID_/.test(id)) ids.add(id);
  }
  ids.add('ID_INTERNAL_INTERNAL_BACKGROUND_BENEFIT'); // laid out under the Level-1 Expansion1 scaffolding
  // 0.8.318: the Level elements — each level's children are its own rules' slots (dnd4eLayout.ts levelSlots).
  const level = Math.max(1, Math.min(30, Number(store.level ?? identity.level) || 1));
  for (let n = 1; n <= level; n++) ids.add(`ID_INTERNAL_LEVEL_${n}`);
  const entries = new Map<string, BundleEntry>();
  const list = [...ids];
  for (let i = 0; i < list.length; i += 20) {
    const data = await opts.postJson('/api/interpreter/entry-bundles', { ids: list.slice(i, i + 20) }) as { entries?: BundleEntry[] } | null;
    if (!data) return undefined;
    for (const e of data.entries ?? []) if (e?.internalId) entries.set(e.internalId, e);
  }
  await addSelectDefaults(entries, { getJson: opts.getJson });
  const skillCategories = await resolveSkillCategories(entries, {
    resolvedChoices: store.resolvedChoices ?? {},
    classInternalId: (identity.classInternalId as string | null | undefined) ?? null,
    universalClassSkills: store.universalClassSkills ?? undefined,
    getJson: opts.getJson,
  });
  // 0.8.349: the compendium text the tally and the LootTally carry (Short Description, item cards).
  let text: Map<string, Record<string, string>> | undefined;
  try { text = await loadCompendiumText(compendiumTextIds(sheet, entries.keys()), opts.postJson); } catch { text = undefined; }
  const bonus = choicesWithBonusPicks(store.resolvedChoices ?? {}, store.raceBonusPicks);
  return {
    entries,
    ...(text?.size ? { text } : {}),
    choices: bonus.choices,
    ...(bonus.answered ? { bonusPicksAnswered: true } : {}),
    nameOf: (id) => store.nameMap[id],
    skillCategories,
    ...(store.grantedNames ? { names: [...store.grantedNames] } : {}),
    ...(store.grantedIds ? { ids: [...store.grantedIds] } : {}),
    ...(store.powerSwapHistory?.length ? { swaps: store.powerSwapHistory.map(s => ({ ...s })) } : {}),
  };
}

/** An equipped row as the builder store keeps it, narrowed to the base fields its compendium read brings. */
export interface GearRowLike {
  name?: string | null;
  internalId?: string | null;
  equippedSlot?: string | null;
  weaponGroup?: unknown; armorBonus?: unknown; shieldBonus?: unknown; implementGroup?: unknown;
}

/**
 * 0.8.349: the worn armour and wielded items whose base never loaded — none of the four kind markers (weapon group,
 * armour bonus, shield bonus, implement group) after the store's equipment reads settled. The store heals such a row
 * from its compendium entry (builder-v3 refreshItemRawRules); a read that FAILED leaves it bare without a word, and an
 * export then misses that item's numbers (Dwrf_Axe: AC 15 where the Character Builder says 23, 0.8.317). The export
 * names them instead of going quiet. Only catalogue armour and weapons (an ARMOR or WEAPON internal id, which always
 * carry one of the four) are judged: a torch in hand or a homebrew item has none of them by nature.
 */
export function unhydratedGear(rows: readonly GearRowLike[]): string[] {
  const HELD = new Set(['armor', 'mainHand', 'offHand']);
  return rows
    .filter(e => !!e.equippedSlot && HELD.has(e.equippedSlot) && /^ID_[A-Z0-9]+_(ARMOR|WEAPON)_/.test(String(e.internalId ?? ''))
      && e.weaponGroup == null && e.armorBonus == null && e.shieldBonus == null && e.implementGroup == null)
    .map(e => String(e.name ?? 'an item'));
}

/**
 * 0.8.351 (E-EXPORT2, owed list item 37): before the export warns that held gear never loaded (unhydratedGear), it
 * reads those items again — up to `attempts` times, saying so each time ("Retrying the rules for Scale Armor…") — and
 * names only what is still missing after that. The 0.8.349 export warned on the first look; a read the API had
 * refused a moment earlier (rate limit) usually lands on a second try. Returns the names still missing.
 */
export async function retryUnhydratedGear(opts: {
  /** The held rows as the store has them now. */
  rows: () => readonly GearRowLike[];
  /** Read the equipped rows' rules again (builder-v3 retryEquipmentRules); absent = no retry, warn as before. */
  retry?: () => Promise<void>;
  /** Shown before each attempt. */
  onRetry?: (names: string[], attempt: number, of: number) => void;
  attempts?: number;
  /** Pause before each attempt after the first (ms). */
  pauseMs?: number;
  /** The longest one attempt is waited for (ms; default 15 s) — the read goes on, the export does not wait on it. */
  attemptMs?: number;
}): Promise<string[]> {
  const of = Math.max(0, opts.attempts ?? 2);
  let bare = unhydratedGear(opts.rows());
  for (let attempt = 1; bare.length && opts.retry && attempt <= of; attempt++) {
    opts.onRetry?.(bare, attempt, of);
    if (attempt > 1 && opts.pauseMs) await new Promise(r => setTimeout(r, opts.pauseMs));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([opts.retry(), new Promise<void>(r => { timer = setTimeout(r, opts.attemptMs ?? 15_000); })]);
    } catch { /* the next look says what is still missing */ } finally { clearTimeout(timer); }
    bare = unhydratedGear(opts.rows());
  }
  return bare;
}
