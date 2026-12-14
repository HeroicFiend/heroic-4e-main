/**
 * Singleton wrapper for useHomebrewBridge in the V3 builder.
 *
 * Loads the user's subscribed packs on first call, then provides
 * mergeWithHomebrew() for any builder step to use.
 */

import { ref, computed } from 'vue';
import { useAuthStore } from '../stores/auth.js';
import { usePreferencesStore } from '../stores/preferences.js';
import { getSubscribedPackIds, listMyPacks, listSubscribedPacks } from '../firebaseHomebrew.js';
import { useHomebrewBridge, type HomebrewPackMeta } from './useHomebrewBridge.js';
import { homebrewVisibilityContext, setHomebrewVisibilityContext } from './homebrewVisibilityState.js';
import { isElementSuppressed, getHomebrewEntryDetail } from '../utils/homebrewResolve.js';
import { onHomebrewPackChanged } from '../utils/homebrewInvalidate.js';
import type { ListItem } from '../api/client.js';
import { packChoiceOption, packHybridHalfOptions } from '../utils/packChoiceOptions.js';

// Module-level singleton state
const subscribedPackIds = ref<string[]>([]);
const packNames = ref<Map<string, string>>(new Map());
/** Bumps whenever a pack load/reload completes. Pickers fetch-and-merge on
 *  mount, so one that mounts BEFORE the bridge finishes its first load
 *  showed official content only until something re-triggered its fetch
 *  (homebrew race missing until the flask was toggled).
 *  Watch this alongside showHomebrew to re-merge when entries land. */
export const homebrewLoadVersion = ref(0);
let initialized = false;
let initPromise: Promise<void> | null = null;
/** Counts pack writes seen since the last completed load. A non-zero value
 *  means the singleton is serving entries that are known to be out of date,
 *  so init() reloads instead of short-circuiting on `initialized`. */
let writeGeneration = 0;
let loadedGeneration = 0;

/** 0.8.349: each loaded pack's owner and hidden-items default — the bridge hides DM-only items with it. */
const packMeta = ref<Map<string, HomebrewPackMeta>>(new Map());

const bridge = useHomebrewBridge(subscribedPackIds, packNames, packMeta, homebrewVisibilityContext);

/** Any write to any pack (entry added, edited, copied, moved, deleted, or a
 *  whole pack deleted) marks the singleton stale and — if the builder is
 *  already up — refreshes it in place, which bumps homebrewLoadVersion and
 *  re-runs every picker's watcher. Before this, the pack was read once per
 *  SPA session: deleting a race left it in the Race step and adding one did
 *  nothing until a hard reload (a user's races pack). */
onHomebrewPackChanged(() => {
  writeGeneration++;
  if (initialized) void reloadPacksInternal();
});

/** One load per write-generation: a burst of writes (a .part import saves
 *  entries in a loop) collapses into a single refresh, and two pickers
 *  mounting at once share it. */
let inFlightGeneration = -1;

async function reloadPacksInternal(): Promise<void> {
  if (initPromise && inFlightGeneration === writeGeneration) return initPromise;
  inFlightGeneration = writeGeneration;
  initialized = false;
  initPromise = doInit();
  await initPromise;
}

async function doInit(): Promise<void> {
  const startedAt = writeGeneration;
  const auth = useAuthStore();
  // On hard page loads Firebase auth resolves after mount — wait for it,
  // otherwise an early init() would permanently no-op the singleton and
  // homebrew would silently vanish from pickers and the Sources modal.
  if (!auth.isAuthReady) {
    await new Promise<void>((resolve) => {
      const started = Date.now();
      const timer = setInterval(() => {
        if (auth.isAuthReady || Date.now() - started > 8000) {
          clearInterval(timer);
          resolve();
        }
      }, 150);
    });
  }
  if (!auth.isSignedIn || !auth.currentUser?.uid) {
    // Signed out — allow a later retry (e.g. after the user signs in).
    initPromise = null;
    return;
  }

  try {
    // 0.8.349: the owner of a pack sees its DM-only items before the campaign context has loaded.
    if (homebrewVisibilityContext.value.viewerUid !== auth.currentUser.uid) {
      setHomebrewVisibilityContext({ ...homebrewVisibilityContext.value, viewerUid: auth.currentUser.uid });
    }
    // Load subscribed pack IDs from user profile
    const ids = await getSubscribedPackIds(auth.currentUser.uid);

    // Also include user's own packs
    const ownPacks = await listMyPacks(auth.currentUser.uid);
    const ownIds = ownPacks.map(p => p.id);
    const allIds = [...new Set([...ids, ...ownIds])];

    // Build pack name map — real names for subscribed packs too, since these
    // labels double as per-pack source toggles in the Sources modal.
    const nameMap = new Map<string, string>();
    const metaMap = new Map<string, HomebrewPackMeta>();
    for (const p of ownPacks) {
      nameMap.set(p.id, p.name);
      metaMap.set(p.id, { ownerUid: p.ownerUid, hiddenFromPlayers: p.hiddenFromPlayers === true });
    }
    const subscribedOnly = ids.filter(id => !nameMap.has(id));
    if (subscribedOnly.length > 0) {
      try {
        for (const p of await listSubscribedPacks(subscribedOnly)) {
          nameMap.set(p.id, p.name);
          metaMap.set(p.id, { ownerUid: p.ownerUid, hiddenFromPlayers: p.hiddenFromPlayers === true });
        }
      } catch { /* unreadable packs keep their id as label */ }
      for (const id of subscribedOnly) {
        if (!nameMap.has(id)) nameMap.set(id, id);
      }
    }

    subscribedPackIds.value = allIds;
    packNames.value = nameMap;
    packMeta.value = metaMap;

    if (allIds.length > 0) {
      await bridge.loadHomebrewEntries();
    }
  } catch (e) {
    console.error('Failed to load homebrew packs:', e);
  }

  initialized = true;
  // Writes that landed while this load was in flight keep the singleton
  // stale, so the next init() reloads rather than serving the half-old list.
  loadedGeneration = startedAt;
  homebrewLoadVersion.value++;
  // Writes that arrived mid-load were swallowed by the in-flight guard —
  // catch up once so an import loop settles on fresh entries.
  if (writeGeneration !== loadedGeneration) void reloadPacksInternal();
}

/** 0.8.342: a homebrew class entry that is a hybrid's half — the importer marks it (`Element Type`); packs imported
 *  before that are known by the name every hybrid half carries ("Hybrid …") on a part-imported class. */
export function isHomebrewHybridHalf(item: { internalId?: unknown; name?: string; category?: unknown; fields?: Record<string, string> | null; sourceInternalId?: string }): boolean {
  if (typeof item.internalId !== 'string' || !item.internalId.startsWith('homebrew:')) return false;
  if (item.fields?.['Element Type'] === 'Hybrid Class') return true;
  return !!item.sourceInternalId && /^Hybrid /.test(item.name ?? '') && /HYBRID/i.test(item.sourceInternalId);
}

export function useBuilderHomebrew() {
  const prefs = usePreferencesStore();

  /** Initialize homebrew loading (idempotent, call from builder init).
   *  Re-loads instead of short-circuiting when a pack was written since the
   *  last load — this is the "builder refetches on open" half of the fix. */
  async function init(): Promise<void> {
    if (initialized && writeGeneration === loadedGeneration) return;
    if (initPromise && !initialized) return initPromise;
    return reloadPacksInternal();
  }

  /** Force a fresh pack + entry load — call after creating/importing a pack
   *  so it appears in pickers and Sources without a page reload. */
  async function reloadPacks(): Promise<void> {
    await reloadPacksInternal();
  }

  /**
   * Merge official API results with homebrew entries.
   * Returns original items if homebrew is disabled or not loaded.
   */
  function mergeHomebrew<T extends { id?: string; name: string }>(
    officialItems: T[],
    pickerType: 'powers' | 'feats' | 'equipment' | 'races' | 'classes'
      | 'paragonPaths' | 'epicDestinies' | 'backgrounds' | 'themes' | 'rituals',
  ): T[] {
    // Gate on the BRIDGE's loaded state, not the reload flag: reloadPacks
    // zeroes `initialized` while it refreshes, and any picker mounting in
    // that window silently dropped homebrew (toggle the flask → open a
    // picker = race; builder-steps probe catch, 2026-08-04). The bridge
    // keeps serving the previous entries mid-reload, which is correct.
    if (!prefs.showHomebrew) return officialItems;
    // The bridge merges ListItems — cast since the shapes are compatible
    let merged = bridge.mergeWithHomebrew(officialItems as any, pickerType) as any[];
    // 0.8.342: a homebrew hybrid half ("Hybrid Deathwarden") is picked inside the Hybrid class, never on its own.
    if (pickerType === 'classes') merged = merged.filter(i => !isHomebrewHybridHalf(i));
    // DeleteElement/Obsolete overrides hide their official targets from
    // pickers (own-view only; gated by prefs.overridesEnabled inside
    // isElementSuppressed via the resolve layer's master gate).
    merged = merged.filter(i =>
      typeof i.internalId !== 'string' || !isElementSuppressed(i.internalId));
    // Packs toggled off in the Sources modal are filtered here (homebrew
    // never reaches the server, so excludeSources can't do it).
    if (prefs.disabledSources.length > 0) {
      const disabled = new Set(prefs.disabledSources);
      return merged.filter(i =>
        typeof i.sourceBook !== 'string' ||
        !i.sourceBook.startsWith('Homebrew: ') ||
        !disabled.has(i.sourceBook)
      ) as T[];
    }
    return merged as T[];
  }

  /** Free-text name search across ALL cached homebrew entries (optionally
   *  narrowed to one category, e.g. 'power'). Builder pickers merge by
   *  category via mergeHomebrew(); search bars OUTSIDE the builder (Power
   *  Card Studio's find-powers, the homebrew grant editor) got only official
   *  /api/search results and could never find the user's own homebrew
   *  (tracker 7B5PnJxB). Does not gate on the homebrew display toggle —
   *  these surfaces ask for homebrew explicitly. */
  function searchHomebrewByName(q: string, category?: string): ListItem[] {
    const needle = q.trim().toLowerCase();
    if (!needle) return [];
    const out: ListItem[] = [];
    for (const [cat, items] of bridge.homebrewItems.value) {
      if (category && cat !== category) continue;
      for (const it of items) {
        if (!it.name?.toLowerCase().includes(needle)) continue;
        if (typeof it.internalId === 'string' && isElementSuppressed(it.internalId)) continue;
        out.push(it);
      }
    }
    return out;
  }

  /** Subscribed/own homebrew entries of one ENTRY category ('power',
   *  'monster', 'ritual', …) as full ListItems — compendium browse.
   *  Suppression-filtered; pack (source) toggles are the caller's job. */
  function homebrewForCategory(category: string): ListItem[] {
    const out: ListItem[] = [];
    for (const it of bridge.homebrewItems.value.get(category) ?? []) {
      if (typeof it.internalId === 'string' && isElementSuppressed(it.internalId)) continue;
      out.push(it);
    }
    return out;
  }

  /** Every subscribed/own homebrew entry as { name, id, category } — the
   *  campaign wiki's [[link]] resolver and autocomplete read this so pack
   *  content (classes, powers, items…) is linkable like compendium terms. */
  function listAllHomebrew(): Array<{ name: string; id: string; category: string }> {
    const out: Array<{ name: string; id: string; category: string }> = [];
    for (const [cat, items] of bridge.homebrewItems.value) {
      for (const it of items) {
        if (!it.name) continue;
        if (typeof it.internalId === 'string' && isElementSuppressed(it.internalId)) continue;
        out.push({ name: it.name, id: String(it.id ?? it.internalId), category: cat });
      }
    }
    return out;
  }

  /** The pack vocabulary a printed-prerequisite check needs: the names of
   *  homebrew races, classes, paths and nameable entries the user actually
   *  has loaded. Without it a clause naming a homebrew race ("Upland
   *  Quillfolk") is an unreadable clause on a dwarf instead of a real miss —
   *  the feat would stay takeable. Official names are added by the evaluator
   *  itself; this is only the homebrew half. */
  function homebrewVocabulary(): {
    races: string[]; classes: string[]; paths: string[]; features: string[];
  } {
    const names = (cat: string) => homebrewForCategory(cat).map(i => i.name).filter(Boolean);
    return {
      races: names('race'),
      classes: names('class'),
      paths: [...names('paragonPath'), ...names('epicDestiny')],
      features: [
        ...names('feat'), ...names('power'), ...names('theme'), ...names('background'),
        ...names('component'),
        // Part-imported entries' ORIGINAL CBLoader ids — a .part's `<Prereqs>`
        // names them, and an id this vocabulary knows makes a miss legible
        // instead of unreadable.
        ...[...bridge.bySourceInternalId.value.keys()],
      ],
    };
  }

  /** Part-imported internal-ids already claimed by the user's subscribed/own
   *  packs, mapped to the pack name they came from — the .part import review
   *  uses this to flag cross-pack collisions. */
  function getClaimedSourceIds(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [id, item] of bridge.bySourceInternalId.value) {
      out.set(id, (item.sourceBook ?? '').replace(/^Homebrew: /, ''));
    }
    return out;
  }


  /** 0.8.338 (Discord #homebrew-workshop): the options of a homebrew select whose category is one of the
   *  pack's own ids — a class feature's "choose one of these forms". The server's category-options knows official data
   *  only, so the pick came back empty. A pack entry belongs to the category when its Category field (comma-separated,
   *  as CBLoader writes it) names the select's category id. `type` narrows to the select's element type. Reads each
   *  candidate's stored fields (cached per entry); packs are small. */
  const TYPE_CATEGORY: Record<string, string> = { Build: 'build', 'Class Feature': 'class-feature', 'Racial Trait': 'racial-trait', Power: 'power', Feat: 'feat', 'Paragon Path': 'paragon-path', Theme: 'theme', Background: 'background' };
  const categoryFieldCache = new Map<string, string[]>();
  async function homebrewOptionsInCategory(categoryId: string, type?: string): Promise<Array<{ internalId: string; name: string; elementType?: string; sourceBook: string | null }>> {
    const want = categoryId.trim();
    if (!want) return [];
    const cat = type ? TYPE_CATEGORY[type] : undefined;
    const out: Array<{ internalId: string; name: string; elementType?: string; sourceBook: string | null }> = [];
    for (const [c, items] of bridge.homebrewItems.value) {
      // 0.8.342 (the Soulknife's build pick): a .part import files class features, builds and the like as
      // 'component' entries tagged with their original element type — they answer a typed select too.
      const viaComponent = !!cat && c !== cat;
      if (viaComponent && c !== 'component') continue;
      for (const it of items) {
        const internalId = typeof it.internalId === 'string' ? it.internalId : null;
        if (!internalId || internalId === want || isElementSuppressed(internalId)) continue;
        const itFields = (it as { fields?: Record<string, string> | null }).fields ?? null;
        if (viaComponent && itFields?.['Element Type'] !== type) continue;
        const key = (it as { id?: string }).id ?? internalId;
        let refs = categoryFieldCache.get(key);
        if (!refs && typeof itFields?.Category === 'string') {
          refs = itFields.Category.split(',').map(x => x.trim()).filter(Boolean);
          categoryFieldCache.set(key, refs);
        }
        if (!refs) {
          try {
            const { entry } = await getHomebrewEntryDetail(key);
            const f = ((entry as { fields?: Record<string, unknown> }).fields ?? {}) as Record<string, unknown>;
            const raw = [f.Category, f.category, (entry as { categoryRefs?: unknown }).categoryRefs].flat().filter((x): x is string => typeof x === 'string');
            refs = raw.flatMap(x => x.split(',')).map(x => x.trim()).filter(Boolean);
          } catch { refs = []; }
          categoryFieldCache.set(key, refs);
        }
        // 0.8.342: a part-imported option answers by its ORIGINAL id (a Soulknife build, ID_SRJ_CLASS_FEATURE_6) —
        // the pack's own requires/grants are written against it, and the class bundle carries the entry under it.
        // 0.8.353 (B-HBW3): with its pack's "Homebrew: <pack>" book, so the picker's Sources filter narrows it.
        if (refs.includes(want)) out.push(packChoiceOption(it as Parameters<typeof packChoiceOption>[0], internalId, type));
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** 0.8.342: the pack hybrid halves the Hybrid class's two picks offer, beside the official ones (a verified
   *  prerequisite of null unless the entry prints one — the pairing check refuses options with no metadata). */
  function homebrewHybridClassOptions(): Array<{ internalId: string; name: string; prereqs: string | null; sourceBook: string | null }> {
    if (!prefs.showHomebrew) return [];
    // 0.8.353 (B-HBW3): a half from a pack switched off in Sources is no longer dropped here — it carries its book and
    // the picker's Sources filter hides it with the count and "Show them" (kept when it is already the pick).
    return packHybridHalfOptions(bridge.homebrewItems.value.get('class') ?? [], it => isHomebrewHybridHalf(it as never), isElementSuppressed);
  }

  return {
    init, reloadPacks, mergeHomebrew, searchHomebrewByName, homebrewOptionsInCategory, homebrewHybridClassOptions, homebrewForCategory, listAllHomebrew, getClaimedSourceIds, homebrewVocabulary,
    findBySourceInternalId: bridge.findBySourceInternalId,
    loading: bridge.loading, totalEntries: bridge.totalHomebrewEntries,
  };
}

/**
 * Pack labels for the Sources modal — each subscribed/own pack becomes a
 * toggleable pseudo-source named "Homebrew: <pack>". Reactive; empty until
 * init() resolves (call ensureHomebrewPacksLoaded from non-builder pages).
 */
export const homebrewSourceNames = computed(() =>
  [...new Set([...packNames.value.values()])].map(n => `Homebrew: ${n}`).sort(),
);

/** Kick off pack loading outside the builder (Sources modal on any page). */
export async function ensureHomebrewPacksLoaded(): Promise<void> {
  await useBuilderHomebrew().init();
}
