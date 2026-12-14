/**
 * Source filter composable.
 *
 * Loads the source book list and provides:
 * - Grouped sources by book type
 * - excludeSourcesParam: comma-joined string of disabled source names for API calls
 * - Modal open/close state
 */

import { ref, computed, onMounted, watch } from 'vue';
import { api, type SourceBook } from '../api/client.js';
import { usePreferencesStore } from '../stores/preferences.js';
import { useAnalytics } from './useAnalytics.js';
import { homebrewSourceNames, ensureHomebrewPacksLoaded } from './useBuilderHomebrew.js';
import { aliasTargets, aliasesByBook, expandDisabledSources, sourceBookExcluded } from '../utils/sourceAliases.js';

export const BOOK_TYPE_GROUPS: Array<{ key: string; label: string }> = [
  { key: 'core', label: 'Core Rulebooks' },
  { key: 'supplement', label: 'Supplements' },
  { key: 'setting', label: 'Campaign Settings' },
  { key: 'magazine', label: 'Dragon & Dungeon Magazines' },
  { key: 'other', label: 'Other (no category)' },
];

/** What the "Other" group holds (a user asked, 4e Discord 2026-09-22). */
export const OTHER_GROUP_HINT =
  'Books the compendium lists with no category: mostly monster books, adventures and Dungeon issues ' +
  '(Elder Evils, MM3, RC, Dungeon 157…) whose monsters and traps were imported under ' +
  'a short name. Short names that match a book (DMG, PHB, HoS, MM, Dra371…) are not here; they follow that book.';

export interface SourceGroup {
  key: string;
  label: string;
  /** Helper text for the group header (the "Other" group says what it holds). */
  hint?: string;
  sources: SourceBook[];
  allDisabled: boolean;
  someDisabled: boolean;
}

// Module-level state shared across all composable instances
const cachedSources = ref<SourceBook[]>([]);
const sharedShowModal = ref(false);
const collapsedGroups = ref<Set<string>>(new Set());
let fetchPromise: Promise<void> | null = null;

async function ensureSourcesLoaded() {
  if (cachedSources.value.length > 0) return;
  if (!fetchPromise) {
    fetchPromise = api.getSources().then(data => { cachedSources.value = data; });
  }
  return fetchPromise;
}

/** Resolves once the source list has loaded (or failed, or 4 s passed). A fetch that sends excludeSources awaits
 *  this first: until the list lands, the saved Sources choices cannot be expanded to the shorthand rows that
 *  follow each book (utils/sourceAliases.ts), and a first fetch with the raw list could race the refetch the
 *  expansion triggers. */
export async function sourcesReady(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      ensureSourcesLoaded(),
      new Promise<void>(resolve => { timer = setTimeout(resolve, 4000); }),
    ]);
  } catch { /* offline or the API is down: send what we have */ }
  finally { if (timer) clearTimeout(timer); }
}

export function useSourceFilter() {
  const prefs = usePreferencesStore();
  const sources = cachedSources;
  const showModal = sharedShowModal;

  onMounted(() => {
    ensureSourcesLoaded().catch(() => {
      // API server may be down (e.g. compendium not running in dev). Non-fatal.
    });
    if (prefs.showHomebrew) {
      ensureHomebrewPacksLoaded().catch(() => { /* signed out or offline */ });
    }
  });

  // Flipping the homebrew toggle ON mid-session must also load the pack
  // list — otherwise the Sources modal shows no "Homebrew: <pack>" rows
  // until a full reload (the exact flow the pack-page hint walks users
  // through: turn on Homebrew, then open Sources).
  watch(() => prefs.showHomebrew, (on) => {
    if (on) ensureHomebrewPacksLoaded().catch(() => { /* signed out or offline */ });
  });

  // Shorthand source rows ("DMG", "HoS", "Dra371") → the book(s) they name. They follow their book's switch
  // instead of sitting in "Other" (utils/sourceAliases.ts).
  const aliasMap = computed(() => aliasTargets(sources.value));
  const aliasesOfBook = computed(() => aliasesByBook(aliasMap.value));
  function aliasesFor(bookName: string): string[] { return aliasesOfBook.value.get(bookName) ?? []; }
  /** The book(s) a shorthand row follows ("HoS" → both Heroes of Shadow printings). */
  function aliasBooks(alias: string): readonly string[] { return aliasMap.value.get(alias) ?? []; }

  // Group sources by bookType; homebrew sources only show in their own group when homebrew is on
  const sourceGroups = computed((): SourceGroup[] => {
    const groups: SourceGroup[] = BOOK_TYPE_GROUPS.map(g => {
      const groupSources = sources.value.filter(s => {
        if (s.isHomebrew) return false; // homebrew sources handled separately
        if (aliasMap.value.has(s.name)) return false; // listed under its book
        const t = s.bookType?.toLowerCase() ?? 'other';
        if (g.key === 'other') return !['core', 'supplement', 'setting', 'magazine'].includes(t);
        return t === g.key;
      });
      return {
        key: g.key,
        label: g.label,
        ...(g.key === 'other' ? { hint: OTHER_GROUP_HINT } : {}),
        sources: groupSources,
        allDisabled: groupSources.length > 0 && groupSources.every(s => prefs.disabledSources.includes(s.name)),
        someDisabled: groupSources.some(s => prefs.disabledSources.includes(s.name)),
      };
    }).filter(g => g.sources.length > 0);

    // Homebrew group — only visible when homebrew is enabled. Two kinds:
    // curated homebrew that lives in the compendium database (a user's
    // Martial Power III etc.), plus the user's own/subscribed homebrew packs
    // as "Homebrew: <pack>" pseudo-sources, each toggleable per pack.
    if (prefs.showHomebrew) {
      const homebrewSources = sources.value.filter(s => s.isHomebrew);
      const packSources: SourceBook[] = homebrewSourceNames.value.map(name => ({
        id: name,
        name,
        abbreviation: null,
        bookType: 'homebrew',
        isHomebrew: true,
      }));
      const all = [...homebrewSources, ...packSources];
      if (all.length > 0) {
        groups.push({
          key: 'homebrew',
          label: 'Homebrew',
          sources: all,
          allDisabled: all.every(s => prefs.disabledSources.includes(s.name)),
          someDisabled: all.some(s => prefs.disabledSources.includes(s.name)),
        });
      }
    }

    return groups;
  });

  // Comma-joined string of disabled source names for API calls.
  // The API clients auto-switch to POST when this string is too long for a URL.
  // A disabled book also sends its shorthand rows; a shorthand row switched off directly (before 0.8.317 it had
  // its own box under "Other") now follows its book instead.
  const excludeSourcesParam = computed((): string | undefined => {
    const names = expandDisabledSources(prefs.disabledSources, aliasMap.value);
    return names.length > 0 ? names.join(',') : undefined;
  });

  /** 0.8.323: the same exclusion as a set, for judging a list already in hand (`isSourceBookExcluded`). */
  const excludedSourceSet = computed((): ReadonlySet<string> => new Set(expandDisabledSources(prefs.disabledSources, aliasMap.value)));
  function isSourceBookExcluded(sourceBook: string | null | undefined): boolean {
    return sourceBookExcluded(sourceBook, excludedSourceSet.value);
  }

  const disabledCount = computed(() => prefs.disabledSources.filter(n => !aliasMap.value.has(n)).length);

  function isSourceDisabled(name: string) {
    return prefs.disabledSources.includes(name);
  }

  function toggleSource(name: string) {
    const idx = prefs.disabledSources.indexOf(name);
    if (idx >= 0) {
      prefs.disabledSources.splice(idx, 1);
    } else {
      prefs.disabledSources.push(name);
    }
  }

  function toggleGroup(groupKey: string, disable: boolean) {
    const group = sourceGroups.value.find(g => g.key === groupKey);
    if (!group) return;
    for (const source of group.sources) {
      const idx = prefs.disabledSources.indexOf(source.name);
      if (disable && idx < 0) {
        prefs.disabledSources.push(source.name);
      } else if (!disable && idx >= 0) {
        prefs.disabledSources.splice(idx, 1);
      }
    }
    const { trackSourceFilterGroupToggled, trackSourceFilterChanged } = useAnalytics();
    trackSourceFilterGroupToggled(groupKey, disable);
    trackSourceFilterChanged(prefs.disabledSources.length, sources.value.length);
  }

  function enableAll() {
    prefs.disabledSources.splice(0, prefs.disabledSources.length);
    const { trackSourceFilterChanged } = useAnalytics();
    trackSourceFilterChanged(0, sources.value.length);
  }

  /** Disable every source — the "start from nothing, enable a few books"
   *  workflow (Essentials-only tables asked; corpus: "why is there no
   *  toggle all?"). */
  function disableAll() {
    prefs.disabledSources.splice(0, prefs.disabledSources.length,
      ...sources.value.filter(s => !aliasMap.value.has(s.name)).map(s => s.name));
    const { trackSourceFilterChanged } = useAnalytics();
    trackSourceFilterChanged(prefs.disabledSources.length, sources.value.length);
  }

  /** One-tap table profiles. 'core' keeps only the Core Rulebooks group;
   *  'no-magazines' hides the Dragon/Dungeon group and keeps the rest.
   *  Both are complete states (they replace the current selection). */
  function applyPreset(preset: 'all' | 'core' | 'no-magazines') {
    const disabled =
      preset === 'all' ? []
      : preset === 'core' ? sources.value.filter(s => s.bookType !== 'core' && !aliasMap.value.has(s.name)).map(s => s.name)
      : sources.value.filter(s => s.bookType === 'magazine').map(s => s.name);
    prefs.disabledSources.splice(0, prefs.disabledSources.length, ...disabled);
    const { trackSourceFilterChanged } = useAnalytics();
    trackSourceFilterChanged(disabled.length, sources.value.length);
  }

  function isGroupCollapsed(key: string) {
    return collapsedGroups.value.has(key);
  }

  function toggleGroupCollapse(key: string) {
    if (collapsedGroups.value.has(key)) {
      collapsedGroups.value.delete(key);
    } else {
      collapsedGroups.value.add(key);
    }
    // Trigger reactivity — replace the set
    collapsedGroups.value = new Set(collapsedGroups.value);
  }

  return {
    sources,
    sourceGroups,
    aliasesFor,
    aliasBooks,
    excludeSourcesParam,
    excludedSourceSet,
    isSourceBookExcluded,
    disabledCount,
    showModal,
    isSourceDisabled,
    toggleSource,
    toggleGroup,
    enableAll,
    disableAll,
    applyPreset,
    isGroupCollapsed,
    toggleGroupCollapse,
  };
}
