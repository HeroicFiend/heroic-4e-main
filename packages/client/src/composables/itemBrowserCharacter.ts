/**
 * 0.8.353 (B-HBW3; H-GIFT2's not-reached line — "the item-browser drawer reads the builder store for the proficiency
 * filter and the level soft cap; at the table the store holds whatever character was last opened, or none, and the cap
 * then reads level 1 + 4"): WHO the item browser is browsing for.
 *
 * In the builder that is the character being built (the builder store, as before). At the campaign table and in the
 * delve (components/vtt/TableItemBrowser.vue) it is the character picked in the browser's "Browsing for" list: its
 * saved level, the proficiencies its stamp carries (cachedStats.proficiencies, what the sheet resolved), race, size
 * and feats. The table provides it with `provide(ITEM_BROWSER_CHARACTER, ref)`; the Gear step's composables read it
 * through `useItemBrowserSubject()` and fall back to the store when nothing is provided. A table browser with no
 * character picked browses with no level cap and no proficiencies (the DM looking for anything).
 */
import { computed, getCurrentInstance, inject, type ComputedRef, type InjectionKey, type Ref } from 'vue';
import { useBuilderV3Store } from '../stores/builder-v3.js';

export interface ItemBrowserCharacter {
  id: string;
  name: string;
  level: number;
  proficiencies: string[];
  raceName: string | null;
  size: string | null;
  featNames: string[];
}

/** What the browse filters read. `name` is null in the builder (it is "your" character) and for a table browser with
 *  nobody picked. */
export interface ItemBrowserSubject {
  level: number;
  proficiencies: string[];
  raceName: string | null;
  size: string | null;
  featNames: string[];
  name: string | null;
  /** True at the table / in the delve (a provided character, or none picked). */
  atTable: boolean;
}

export const ITEM_BROWSER_CHARACTER: InjectionKey<Ref<ItemBrowserCharacter | null>> = Symbol('itemBrowserCharacter');

/** The level a table browser with nobody picked browses at: the server soft-caps at level + 4, so this lists all. */
export const NO_CHARACTER_LEVEL = 30;

const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []);

/** A saved character document (or a run clone) as the browser reads it. Pure. */
export function itemBrowserCharacterFromDoc(doc: {
  id: string; name?: string | null; level?: number | null; raceName?: string | null;
  cachedStats?: unknown; payload?: unknown;
}): ItemBrowserCharacter {
  const cs = (doc.cachedStats && typeof doc.cachedStats === 'object' ? doc.cachedStats : {}) as Record<string, unknown>;
  const payload = (doc.payload && typeof doc.payload === 'object' ? doc.payload : {}) as Record<string, unknown>;
  const lvl = Number(doc.level ?? payload.level);
  const feats = Array.isArray(payload.selectedFeats)
    ? (payload.selectedFeats as unknown[]).map(f => (f && typeof f === 'object' ? (f as { name?: unknown }).name : null)).filter((n): n is string => typeof n === 'string' && !!n)
    : [];
  return {
    id: doc.id,
    name: String(doc.name ?? 'Character'),
    level: Number.isFinite(lvl) && lvl >= 1 ? Math.min(30, Math.floor(lvl)) : 1,
    proficiencies: strList(cs.proficiencies),
    raceName: typeof doc.raceName === 'string' && doc.raceName ? doc.raceName : null,
    size: typeof cs.size === 'string' && cs.size ? cs.size : null,
    featNames: feats,
  };
}

/** The subject for a provided table character (null = nobody picked). Pure. */
export function tableSubject(c: ItemBrowserCharacter | null): ItemBrowserSubject {
  if (!c) return { level: NO_CHARACTER_LEVEL, proficiencies: [], raceName: null, size: null, featNames: [], name: null, atTable: true };
  return { level: c.level, proficiencies: c.proficiencies, raceName: c.raceName, size: c.size, featNames: c.featNames, name: c.name, atTable: true };
}

/** Who the item browser in this component tree browses for: the table's provided character, else the builder store. */
export function useItemBrowserSubject(): ComputedRef<ItemBrowserSubject> {
  const store = useBuilderV3Store();
  const provided = getCurrentInstance() ? inject(ITEM_BROWSER_CHARACTER, null) : null;
  return computed<ItemBrowserSubject>(() => {
    if (provided) return tableSubject(provided.value);
    return {
      level: Number(store.level ?? 1) || 1,
      proficiencies: store.proficiencies,
      raceName: store.raceName ?? null,
      size: store.size ?? null,
      featNames: [
        ...store.selectedFeatList.map(f => f.name),
        ...(store.grantedNames instanceof Set ? store.grantedNames : []),
      ],
      name: null,
      atTable: false,
    };
  });
}
