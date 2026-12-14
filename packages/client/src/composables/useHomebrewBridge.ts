/**
 * useHomebrewBridge — Client-side merge of homebrew entries into builder results.
 *
 * Fetches subscribed homebrew pack entries from Firestore and converts them
 * to the same ListItem format the builder uses, so homebrew content appears
 * alongside official compendium content seamlessly.
 *
 * Uses Option B (client-side merge) from Plan 05 Phase 9.
 */

import { ref, computed, type Ref } from 'vue';
import type { HomebrewEntry, HomebrewCategory, FirestoreHomebrewEntry } from '@heroic4e/shared';
import { listHomebrewEntries } from '../firebaseHomebrew.js';
import { registerOverlayEntries, registerPartSources, beginPartSourcesLoad } from '../utils/homebrewResolve.js';
import { entryIsDmOnly, canViewHomebrewListItem, emptyVisibilityContext, type HomebrewVisibilityContext } from '../utils/homebrewVisibility.js';
import type { ListItem } from '../api/client.js';
import { homebrewWeaponListColumns } from '../utils/homebrewWeapon.js';
import { withOfficialWeaponTie } from '../utils/homebrewWeaponTie.js';

/** 0.8.349: what the bridge needs to know about a pack to decide who sees its items. */
export interface HomebrewPackMeta {
  ownerUid?: string | null;
  hiddenFromPlayers?: boolean | null;
}

/** Convert a HomebrewEntry to a ListItem for the builder. */
function homebrewToListItem(entry: FirestoreHomebrewEntry, packId: string, packName: string): ListItem {
  // Both id fields carry the homebrew: scheme — selections store either one,
  // and every consumer (bundle loader, detail views, sheet, VTT) must be able
  // to recognize the id as homebrew and route it away from the server API.
  const hbId = `homebrew:${packId}:${entry.id ?? entry.name}`;
  return {
    // Part-imported entries keep their CBLoader id so .dnd4e character
    // imports can resolve them (carried through the ListItem cast).
    ...(entry.sourceInternalId ? { sourceInternalId: entry.sourceInternalId } : {}),
    id: hbId,
    internalId: hbId,
    category: entry.category as string,
    name: entry.name,
    level: entry.level ?? null,
    tier: entry.tier ?? null,
    sourceBook: `Homebrew: ${packName}`,
    keywords: entry.keywords ?? [],
    actionType: entry.actionType ?? null,
    powerUsage: entry.powerUsage ?? null,
    powerType: entry.powerType ?? null,
    attackType: entry.attackType ?? null,
    className: entry.className ?? null,
    displayText: entry.displayText ?? null,
    magicItemType: entry.magicItemType ?? null,
    rarity: entry.rarity ?? null,
    itemSlot: entry.itemSlot ?? null,
    goldCost: entry.goldCost ?? null,
    shortDescription: entry.shortDescription ?? null,
    printPrereqs: entry.printPrereqs ?? null,
    flavor: entry.flavor ?? null,
    // Card body (Target/Attack/Hit/…) — the new builder's picker renders
    // full power cards when these exist (Pre-Errata Classics pack).
    fields: entry.fields && Object.keys(entry.fields).length ? entry.fields : null,
    // Race-row summary columns. The races endpoint projects these from the
    // compendium entry's fields; without them a homebrew race listed with an
    // empty ability column and was invisible to the step's ability search.
    // The editor writes 'Ability Bonuses'; compendium-derived entries carry
    // 'Ability Scores' — accept either, same as the bundle synthesizer.
    // 0.8.349 (p3tmNC7vh9SnjbH2VKCO): a mundane homebrew weapon (dice + group, no Magic Item Type of its own)
    // is listed as the official weapon rows are — category 'weapon', no magic item type, its group, category and dice
    // — so the Weapon filter, the base-weapon picker and the proficiency filter all read it as a plain weapon.
    ...homebrewWeaponListColumns(entry),
    ...(entry.category === 'race' ? {
      size: entry.fields?.Size ?? null,
      speed: entry.fields?.Speed ?? null,
      abilityScores: entry.fields?.['Ability Bonuses'] ?? entry.fields?.['Ability Scores'] ?? null,
    } : {}),
  };
}

/** Categories that the builder uses for each picker. */
const BUILDER_CATEGORIES: Record<string, HomebrewCategory[]> = {
  powers: ['power'],
  feats: ['feat'],
  equipment: ['item'],
  races: ['race'],
  classes: ['class'],
  paragonPaths: ['paragonPath'],
  epicDestinies: ['epicDestiny'],
  backgrounds: ['background'],
  themes: ['theme'],
  rituals: ['ritual'],
};

export function useHomebrewBridge(
  /** Pack IDs the user is subscribed to. */
  subscribedPackIds: Ref<string[]>,
  /** Pack names keyed by ID (for source display). */
  packNames: Ref<Map<string, string>>,
  /** 0.8.349: each pack's owner and its hidden-items default (absent = unknown owner, items shown). */
  packMeta?: Ref<Map<string, HomebrewPackMeta>>,
  /** 0.8.349: the viewer's visibility context (composables/homebrewVisibilityState.ts). */
  visibility?: Ref<HomebrewVisibilityContext>,
) {
  /** Every loaded entry, DM-only items included (stamped `dmOnly` / `packOwnerUid`). */
  const allHomebrewItems = ref<Map<string, ListItem[]>>(new Map());
  /** 0.8.349 (NdH8swQOtLS0NNu8FLss): what THIS viewer may see — DM-only items drop out unless the viewer
   *  owns the pack, runs a campaign it is attached to, plays in a campaign that reveals it, or was given it. */
  const homebrewItems = computed<Map<string, ListItem[]>>(() => {
    const ctx = visibility?.value ?? emptyVisibilityContext();
    const out = new Map<string, ListItem[]>();
    for (const [cat, items] of allHomebrewItems.value) {
      out.set(cat, items.some(i => (i as { dmOnly?: boolean }).dmOnly)
        ? items.filter(i => canViewHomebrewListItem(i as Parameters<typeof canViewHomebrewListItem>[0], ctx))
        : items);
    }
    return out;
  });
  // Part-imported entries indexed by their ORIGINAL CBLoader internal-id —
  // the .dnd4e character importer falls back to this when the official
  // compendium doesn't know an id (a user's own homebrew elements).
  const bySourceInternalId = ref<Map<string, ListItem>>(new Map());
  const loaded = ref(false);
  const loading = ref(false);

  /**
   * Load all homebrew entries from subscribed packs.
   * Call once on builder init.
   */
  async function loadHomebrewEntries(): Promise<void> {
    if (subscribedPackIds.value.length === 0) {
      beginPartSourcesLoad([])();
      allHomebrewItems.value = new Map();
      loaded.value = true;
      return;
    }

    loading.value = true;
    // 0.8.342: the resolver attaches elements one pack's grants name from another (a class split across .part files).
    const partSourcesLoaded = beginPartSourcesLoad(subscribedPackIds.value);
    try {
      const itemsByCategory = new Map<string, ListItem[]>();
      const sourceIndex = new Map<string, ListItem>();

      for (const packId of subscribedPackIds.value) {
        const packName = packNames.value.get(packId) ?? packId;
        try {
          const entries = await listHomebrewEntries(packId);
          // AppendNodes overlays merge into official bundles at load time —
          // they are never listed in pickers or the source-id index.
          registerOverlayEntries(packId, entries);
          registerPartSources(packId, packName, entries);
          // 0.8.342 (Discord #homebrew — "no pickable powers" for an imported Soulknife): a CBLoader power names its
          // class by the class's internal id ("ID_SRJ_CLASS_654"), and the Powers step matches a homebrew power on
          // the class NAME. Each id the pack itself defines (a class, paragon path, epic destiny or theme) is
          // replaced by that element's name.
          const ownerNameById = new Map<string, string>();
          for (const e of entries) {
            if (e.sourceInternalId && ['class', 'paragonPath', 'epicDestiny', 'theme', 'race'].includes(e.category)) {
              ownerNameById.set(e.sourceInternalId.toUpperCase(), e.name);
            }
          }
          const meta = packMeta?.value.get(packId);
          // 0.8.351 (B-HBW2): a plain custom weapon tied to the official weapon it is a kind of — by a Category
          // id, or by name when it has no Weapon Category — lists with that weapon's category for the proficiency
          // filter (utils/homebrewWeaponTie.ts). Only plain weapons are looked up; everything else passes straight on.
          const tied = await Promise.all(entries.map(e => withOfficialWeaponTie(e).catch(() => e)));
          for (const entry of tied) {
            if (entry.category === 'overlay') continue;
            const item = homebrewToListItem(entry, packId, packName);
            if (entryIsDmOnly(entry, meta)) {
              Object.assign(item, { dmOnly: true, packOwnerUid: meta?.ownerUid ?? null });
            }
            const ownerName = typeof item.className === 'string' && /^ID_/i.test(item.className)
              ? ownerNameById.get(item.className.toUpperCase()) : undefined;
            if (ownerName) item.className = ownerName;
            const category = entry.category;
            if (!itemsByCategory.has(category)) {
              itemsByCategory.set(category, []);
            }
            itemsByCategory.get(category)!.push(item);
            if (entry.sourceInternalId) sourceIndex.set(entry.sourceInternalId, item);
          }
        } catch (e) {
          // Skip packs that fail to load
          console.error(`Homebrew bridge: failed to load pack ${packId}:`, e);
        }
      }

      allHomebrewItems.value = itemsByCategory;
      bySourceInternalId.value = sourceIndex;
      loaded.value = true;
    } finally {
      partSourcesLoaded();
      loading.value = false;
    }
  }

  /** Look up a part-imported homebrew entry by its original CBLoader id. */
  function findBySourceInternalId(internalId: string): ListItem | null {
    return bySourceInternalId.value.get(internalId) ?? null;
  }

  /**
   * Merge official results with homebrew entries for a specific builder picker.
   * Call this after fetching official results from the API.
   */
  function mergeWithHomebrew(officialItems: ListItem[], pickerType: keyof typeof BUILDER_CATEGORIES): ListItem[] {
    if (!loaded.value) return officialItems;

    const categories = BUILDER_CATEGORIES[pickerType];
    if (!categories) return officialItems;

    const homebrewForPicker: ListItem[] = [];
    for (const cat of categories) {
      const items = homebrewItems.value.get(cat);
      if (items) homebrewForPicker.push(...items);
    }

    if (homebrewForPicker.length === 0) return officialItems;

    // Merge and sort by name
    return [...officialItems, ...homebrewForPicker].sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Get homebrew items for a specific category.
   */
  function getHomebrewByCategory(category: string): ListItem[] {
    return homebrewItems.value.get(category) ?? [];
  }

  const totalHomebrewEntries = computed(() => {
    let total = 0;
    for (const items of homebrewItems.value.values()) {
      total += items.length;
    }
    return total;
  });

  return {
    homebrewItems,
    allHomebrewItems,
    bySourceInternalId,
    loaded,
    loading,
    totalHomebrewEntries,
    loadHomebrewEntries,
    mergeWithHomebrew,
    getHomebrewByCategory,
    findBySourceInternalId,
  };
}
