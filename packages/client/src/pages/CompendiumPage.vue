<script lang="ts">
// Explicit script block (separate from <script setup>) for the component
// name. defineOptions inside <script setup> CAN set this in Vue 3.3+, but a
// classic default-export name is the most reliable way to match keep-alive's
// include="CompendiumPage" filter — and we need that working for back-nav
// from entry detail pages to be instant + scroll-preserved.
export default { name: 'CompendiumPage' };
</script>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, onActivated, nextTick } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { api, type ListItem, type CategoryInfo, type FacetCounts } from '../api/client.js';
import { useDebounceFn, useMediaQuery } from '@vueuse/core';
import { pageScroller } from '../utils/pageScroller.js';
import EntryCard from '../components/EntryCard.vue';
import FacetChips, { type FacetGroup } from '../components/compendium/FacetChips.vue';
import MonsterMatrix from '../components/compendium/MonsterMatrix.vue';
import EntryDetailModal from '../components/common/EntryDetailModal.vue';
import PinboardDrawer from '../components/compendium/PinboardDrawer.vue';
import WishlistDrawer from '../components/compendium/WishlistDrawer.vue';
import { useWishlist } from '../composables/useWishlist.js';
import { usePins } from '../composables/usePins.js';
import { getRecentEntries, pushRecentEntry, type RecentEntry } from '../utils/recentEntries.js';
import { useCharacterLens } from '../composables/useCharacterLens.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { useAuthStore } from '../stores/auth.js';
import { listCharacters, type FirestoreCharacter } from '../firebase.js';
import { saveBrowseContext } from '../utils/browseContext.js';
import { FACETABLE, FACET_LABELS, facetsForCategory } from '../utils/compendiumFacets.js';
import { usePreferencesStore } from '../stores/preferences.js';
import { useAnalytics } from '../composables/useAnalytics.js';
import { useSourceFilter, sourcesReady } from '../composables/useSourceFilter.js';
import { setPageMeta } from '../composables/usePageMeta.js';
import { siteName } from '../site.js';
import { confirmDialog } from '../composables/useConfirmDialog.js';
import { useBuilderHomebrew } from '../composables/useBuilderHomebrew.js';
import { escapeHtml, safeHtml } from '../utils/safeHtml.js';

// Bug #12: preserve scroll position across keep-alive deactivate/reactivate.
//
// onBeforeRouteLeave fires while the component is still rendered (DOM intact,
// scrollTop accurate). onDeactivated would fire too late — by then Vue has
// already removed the kept-alive DOM from .page-content, so scrollTop is 0.
//
// onActivated then restores. We poll for scrollHeight to be sufficient before
// setting scrollTop (a single rAF isn't enough — Vue may need another tick to
// fully re-insert the kept-alive content into the layout, and the browser
// will clamp scrollTop = 7000 on an 800-tall container down to 0).
let savedScrollTop = 0;
onBeforeRouteLeave(() => {
  // Update 2 (D4): whichever element scrolls the page — on a phone that is not `.page-content` (utils/pageScroller).
  const c = pageScroller();
  if (c) savedScrollTop = c.scrollTop;
});
onActivated(() => {
  if (savedScrollTop === 0) return;
  const target = savedScrollTop;
  const start = performance.now();
  function tryRestore() {
    const c = pageScroller();
    if (!c) return;
    // Only set when scrollHeight can support the target; otherwise wait.
    // Stops as soon as the target is achievable (single set, no ongoing loop).
    if (c.scrollHeight >= target + c.clientHeight) {
      c.scrollTop = target;
      return;
    }
    if (performance.now() - start > 1500) {
      // Give up — set to whatever's reachable.
      c.scrollTop = target;
      return;
    }
    requestAnimationFrame(tryRestore);
  }
  requestAnimationFrame(tryRestore);
});

const { trackCompendiumSearch, trackCompendiumCategoryBrowse, trackSearchNoResults } = useAnalytics();

const prefs = usePreferencesStore();
const { excludeSourcesParam, disabledCount: disabledSourceCount, showModal: showSourceModal } = useSourceFilter();

const route = useRoute();
const router = useRouter();
const searchInput = ref<HTMLInputElement | null>(null);
const suggestionsEl = ref<HTMLElement | null>(null);

/** ArrowDown from the search input enters the suggestion dropdown —
 *  it was mouse-only (a11y audit #1). */
function focusFirstSuggestion(): void {
  const first = suggestionsEl.value?.querySelector<HTMLButtonElement>('button');
  first?.focus();
}

/** Screen-reader result announcement (a11y audit #2) — updated when a
 *  search completes so the count is spoken without moving focus. */
const resultAnnouncement = computed(() => {
  if (!isSearchMode.value) return '';
  return `${total.value.toLocaleString()} result${total.value === 1 ? '' : 's'} for ${searchQuery.value}`;
});

const category = computed(() => (route.params.category as string) || '');
const entries = ref<ListItem[]>([]);
/** "No entries found" is only true AFTER a fetch has completed — before
 *  the first response there was a one-frame window where the empty state
 *  (and a "0 entries" count) could flash and get screenshotted as "the
 *  site can't find Orcus" (skeptic gauntlet, 2026-08-23). */
const hasLoadedOnce = ref(false);
/** entryId → sanitized ts_headline snippet ("…the <mark>repeat</mark> the attack…"). */
const searchHighlights = ref<Map<string, string>>(new Map());
const total = ref(0);
const cursor = ref<string | null>(null);
const loading = ref(false);
const loadingMore = ref(false);
const loadError = ref(false);
const categories = ref<CategoryInfo[]>([]);
const showFilters = ref(false);

// ── URL-synced state ─────────────────────────────────────────
// All filter/search state lives in route.query so that
// back/forward navigation and sharing/bookmarking work.

const searchQuery = computed({
  get: () => (route.query.q as string) || '',
  set: (val: string) => pushQuery({ q: val || undefined }),
});

// Tri-state facets: includes live under the bare facet key, comma-joined
// ("className=Wizard,Cleric" — none of the facet values contain commas);
// excludes under "not_<key>". Old single-value filter links parse unchanged.
// EVERY key used in CATEGORY_FACETS must be listed here — the chips write
// the URL, but only keys in THIS list are read back into the fetch body.
// 'hands', 'creatureType', and 'creatureSize' were added to the chip UI
// without being added here, so those filters styled themselves gold and
// silently did nothing (a user's Reddit report; probe-confirmed the
// weapon Hands filter had the same dead wiring).
// (the list itself lives in utils/compendiumFacets so a unit test can hold
// it against the chip groups — see FACETABLE there.)
const NUMERIC_KEYS = ['level_min', 'level_max', 'goldMax'] as const;

function parseList(v: unknown): string[] {
  return typeof v === 'string' && v ? v.split(',').filter(Boolean) : [];
}

const facetIncludes = computed<Record<string, string[]>>(() => {
  const out: Record<string, string[]> = {};
  for (const k of FACETABLE) {
    const vals = parseList(route.query[k]);
    if (vals.length > 0) out[k] = vals;
  }
  return out;
});

const facetExcludes = computed<Record<string, string[]>>(() => {
  const out: Record<string, string[]> = {};
  for (const k of FACETABLE) {
    const vals = parseList(route.query[`not_${k}`]);
    if (vals.length > 0) out[k] = vals;
  }
  return out;
});

const numericFilters = computed<Record<string, number>>(() => {
  const out: Record<string, number> = {};
  for (const k of NUMERIC_KEYS) {
    const n = parseInt((route.query[k] as string) || '', 10);
    if (!isNaN(n)) out[k] = n;
  }
  return out;
});

/** Matrix cell filter: base role that also matches Leader composites. */
const combatRoleBase = computed(() => (route.query.combatRoleBase as string) || undefined);

const activeFilterCount = computed(() =>
  Object.values(facetIncludes.value).reduce((n, v) => n + v.length, 0)
  + Object.values(facetExcludes.value).reduce((n, v) => n + v.length, 0)
  + Object.keys(numericFilters.value).length
  + (combatRoleBase.value ? 1 : 0));

/** off → include → exclude → off */
function cycleFacet(key: string, value: string) {
  const inc = new Set(facetIncludes.value[key] ?? []);
  const exc = new Set(facetExcludes.value[key] ?? []);
  if (inc.has(value)) { inc.delete(value); exc.add(value); }
  else if (exc.has(value)) { exc.delete(value); }
  else { inc.add(value); }
  pushQuery({
    [key]: [...inc].join(',') || undefined,
    [`not_${key}`]: [...exc].join(',') || undefined,
  });
}

function removeFacetValue(kind: 'include' | 'exclude', key: string, value: string) {
  const map = kind === 'include' ? facetIncludes.value : facetExcludes.value;
  const next = (map[key] ?? []).filter(v => v !== value);
  pushQuery({ [kind === 'include' ? key : `not_${key}`]: next.join(',') || undefined });
}

function setNumericFilter(key: string, raw: string) {
  const n = parseInt(raw, 10);
  pushQuery({ [key]: isNaN(n) ? undefined : String(n) });
}

function clearAllFilters() {
  const updates: Record<string, undefined> = {};
  for (const k of FACETABLE) { updates[k] = undefined; updates[`not_${k}`] = undefined; }
  for (const k of NUMERIC_KEYS) updates[k] = undefined;
  updates.combatRoleBase = undefined;
  pushQuery(updates);
}

/** Shared filter shape for both the list and facet-count fetches. */
function filterBody(): Record<string, unknown> {
  const body: Record<string, unknown> = {
    category: category.value || undefined,
    includeHomebrew: prefs.showHomebrew || undefined,
    excludeSources: excludeSourcesParam.value || undefined,
    include: Object.keys(facetIncludes.value).length > 0 ? { ...facetIncludes.value } : undefined,
    exclude: Object.keys(facetExcludes.value).length > 0 ? facetExcludes.value : undefined,
    combatRoleBase: combatRoleBase.value,
    ...numericFilters.value,
  };
  // Character lens: layer the character-derived constraints over the URL
  // filters. Lens wins per facet key (a manual className include would
  // otherwise OR with the character's class and break the lens promise);
  // numeric bounds take the tighter of the two.
  if (lensActive.value) {
    const lf = lens.filtersFor(category.value);
    if (lf.include) {
      body.include = { ...(body.include as Record<string, string[]> | undefined ?? {}), ...lf.include };
    }
    if (lf.level_max != null) {
      const cur = body.level_max as number | undefined;
      body.level_max = cur != null ? Math.min(cur, lf.level_max) : lf.level_max;
    }
    if (lf.goldMax != null) {
      const cur = body.goldMax as number | undefined;
      body.goldMax = cur != null ? Math.min(cur, lf.goldMax) : lf.goldMax;
    }
  }
  return body;
}

const isSearchMode = computed(() => searchQuery.value.length >= 2);

// Typed-URL slips ("/compendium/powers") land on the right category
// instead of an empty page with a raw-slug heading (QoL pass 2026-08-07).
const SLUG_ALIASES: Record<string, string> = {
  powers: 'power', feats: 'feat', items: 'item', monsters: 'monster',
  races: 'race', classes: 'class', rituals: 'ritual', weapons: 'weapon',
  armors: 'armor', backgrounds: 'background', themes: 'theme',
  companions: 'companion', deities: 'deity',
};
watch(category, (c) => {
  if (c && SLUG_ALIASES[c]) {
    void router.replace({ params: { ...route.params, category: SLUG_ALIASES[c] }, query: route.query });
  }
}, { immediate: true });

/** Category param that matches nothing we know — show a friendly state
 *  instead of a lowercase raw slug over "No entries found". */
const categoryUnknown = computed(() =>
  !!category.value && categories.value.length > 0
  && !SLUG_ALIASES[category.value]
  && !categories.value.some(c => c.slug === category.value));

const pageTitle = computed(() => {
  if (!category.value) return 'All Entries';
  const label = categories.value.find(c => c.slug === category.value)?.label;
  if (label) return label;
  // Unknown slug: title-case it rather than echoing raw ("powers" → "Powers").
  return category.value.replace(/\b\w/g, ch => ch.toUpperCase());
});

// ── Route change → reload ────────────────────────────────────

function pushQuery(updates: Record<string, string | undefined>) {
  const query = { ...route.query };
  for (const [k, v] of Object.entries(updates)) {
    if (v) (query as any)[k] = v;
    else delete (query as any)[k];
  }
  router.replace({ query });
}

// React to route changes — watch specific values instead of deep-watching the whole route object.
//
// Bug #12: this watcher used to fire on EVERY route param/query change,
// including transitions like /compendium/monster → /entry/X. When the user
// navigated to an entry detail, route.params.category went from "monster"
// to undefined, the watcher fired, and entries.value was wiped — even
// though the page is kept-alive and the data should persist. The two
// guards below skip those non-compendium and undefined→cat transitions
// so back-nav lands on the kept-alive list with its full data + scroll.
//
// The full query JSON is watched (not a hand-picked key list) so every
// facet include/exclude and numeric filter refetches — the old key list
// silently missed className &co.
// What the list content depends on: path + query MINUS the `entry` param.
// `entry` is the split-pane SELECTION, not a filter — a row click rewrites
// only that param, and refetching for it cleared the list and threw the
// user back to the top ("incredibly annoying", and they were right).
// The getter below returns a fresh array every run, so Vue fires this watch
// on EVERY route change regardless of values — dedupe must happen here.
const listSignature = () => route.path + '|' + JSON.stringify({ ...route.query, entry: undefined });
let fetchedSignature = '';

watch(
  () => [route.path, route.params.category] as const,
  ([path, cat], [oldPath, oldCat]) => {
    // (a) Only act when we're actually ON a compendium route. Navigating
    //     AWAY (e.g. to /entry/X) fires this watch but route.path no longer
    //     starts with /compendium — skip to keep our data intact for return.
    if (!path.startsWith('/compendium')) return;
    // (b) Returning to the compendium FROM a non-compendium route (e.g. back
    //     from /entry/X): keep-alive already holds the list + scroll, so skip
    //     the clear+refetch. Distinguish by the previous PATH — not oldCat,
    //     which is also undefined on the first click from "All Entries"
    //     (/compendium) into a category (/compendium/race), a real navigation
    //     that MUST refetch. (Bug: that first click left stale rows.)
    //     ONLY valid when the target category is the one the kept-alive data
    //     was fetched for — arriving from elsewhere at a DIFFERENT category
    //     (sidebar link from /dm-tools) showed the old category's rows under
    //     the new title.
    if (oldPath !== undefined && !oldPath.startsWith('/compendium')
      && (cat ?? '') === fetchedForCategory) return;

    // (c) Same list we already fetched (only the pane selection changed):
    //     keep the list DOM — and its scroll position — exactly as it is.
    if (listSignature() === fetchedSignature) return;

    if (cat !== oldCat) {
      trackCompendiumCategoryBrowse(category.value || 'all');
    }
    applyCategoryMeta();
    fetchedSignature = listSignature();
    entries.value = [];
    cursor.value = null;
    fetchData().then(() => {
      setupScrollObserver();
      void fetchFacets(); // after data — search facets need the resolved mode
    });
  },
);

/** Naive "+s" made "Glossarys" and "Armors" (persona audit) — proper
 *  plural per slug, falling back to +s only where that's correct. */
const CATEGORY_PLURALS: Record<string, string> = {
  glossary: 'Glossary', armor: 'Armor', gear: 'Gear', class: 'Classes',
  deity: 'Deities', 'epic-destiny': 'Epic Destinies', theme: 'Themes',
  'monster-theme': 'Monster Themes', poison: 'Poisons',
  'trap-hazard': 'Traps & Hazards', disease: 'Diseases',
};

/** Per-category SEO meta — each category list indexes as its own page. */
function applyCategoryMeta() {
  const cat = category.value;
  const label = cat
    ? cat.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
    : '';
  const plural = cat ? (CATEGORY_PLURALS[cat] ?? `${label}s`) : '';
  setPageMeta(cat
    ? {
      title: `D&D 4e ${plural} — Compendium | ${siteName()}`,
      description: `Browse every ${label.toLowerCase()} in the D&D 4th Edition compendium — searchable, filterable by source, with full rules text. Free on ${siteName()}.`,
      canonicalPath: `/compendium/${cat}`,
    }
    : {
      title: `D&D 4e Compendium — powers, feats, items, monsters | ${siteName()}`,
      description: 'The searchable D&D 4th Edition compendium: 36,000+ powers, feats, magic items, monsters, rituals, and more — full rules text, free and ad-free.',
      canonicalPath: '/compendium',
    });
}

// Refetch when homebrew toggle or source filter changes. The sent list also
// moves when the source list loads (shorthand rows like "DMG" follow their
// book — utils/sourceAliases.ts), so watch what is sent, not just the prefs.
watch([() => prefs.showHomebrew, () => prefs.disabledSources.join(','), () => excludeSourcesParam.value ?? ''], () => {
  entries.value = [];
  cursor.value = null;
  fetchData().then(() => {
    setupScrollObserver();
    void fetchFacets();
  });
});

let scrollContainer: HTMLElement | null = null;

onMounted(async () => {
  applyCategoryMeta();
  try {
    categories.value = await api.getCategories();
  } catch {
    loadError.value = true; // fetchData below will also fail and keep the flag
  }
  fetchedSignature = listSignature();
  await fetchData();
  setupScrollObserver();
  void fetchFacets();
  bindScrollContainer();
});
/** Update 2 (D4): listen to the element that scrolls now (it is another one once the window crosses the phone
 *  breakpoint), and watch the end of the list against it. */
function bindScrollContainer(): void {
  const next = pageScroller();
  if (next === scrollContainer) return;
  if (scrollContainer) scrollContainer.removeEventListener('scroll', checkScroll);
  scrollContainer = next;
  if (scrollContainer) scrollContainer.addEventListener('scroll', checkScroll, { passive: true });
  setupScrollObserver();
}
const phoneLayout = useMediaQuery('(max-width: 767px)');
watch(phoneLayout, () => { void nextTick(bindScrollContainer); });
onUnmounted(() => {
  scrollObserver?.disconnect();
  if (scrollContainer) scrollContainer.removeEventListener('scroll', checkScroll);
});

// ── Browse loop: selection, split pane, keyboard ─────────────

// Desktop split pane: the list keeps its place while the entry renders
// beside it. Below the breakpoint, cards navigate to the full entry page
// (which carries the prev/next browse bar).
const splitCapable = useMediaQuery('(min-width: 1200px)');

// Recently-viewed chips (index page) — recorded here for split-pane views
// and by EntryDetailPage for full-page views.
const recentEntries = ref<RecentEntry[]>(getRecentEntries());
watch(() => route.fullPath, () => { recentEntries.value = getRecentEntries(); });
function recordRecent(id: string | null): void {
  if (!id) return;
  const e = entries.value.find(x => String(x.id) === String(id));
  if (e && !String(e.id).startsWith('homebrew:')) {
    pushRecentEntry({ id: String(e.id), name: e.name, category: (e as { category?: string }).category ?? null });
    recentEntries.value = getRecentEntries();
  }
}

const selectedEntryId = computed<string | null>({
  get: () => (route.query.entry as string) || null,
  set: (id) => { recordRecent(id); pushQuery({ entry: id || undefined }); },
});
const paneOpen = computed(() => splitCapable.value && !!selectedEntryId.value && !isHomeMode.value);

function writeBrowseContext() {
  saveBrowseContext({
    ids: entries.value.map(e => e.id),
    total: total.value,
    listPath: route.fullPath,
    body: { ...filterBody(), limit: 50, sort: effectiveSort.value },
    cursor: cursor.value,
    highlightQuery: isSearchMode.value ? searchQuery.value : undefined,
  });
}

function onCardClick(e: MouseEvent, entry: ListItem) {
  // Capture-phase listener fires BEFORE the row's buttons (pin ★, flag ⚐)
  // can .stop it — a pin click also opened the split-pane detail (0.8.171
  // sweep). Buttons own their clicks; the card owns the rest.
  if ((e.target as HTMLElement | null)?.closest?.('button')) return;
  // The entry page reads this to offer prev/next through this result set.
  writeBrowseContext();
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; // new-tab intents pass through
  // Classes go to their hub — the one-page overview beats the raw entry.
  if (entry.category === 'class' && !entry.isHomebrew) {
    e.preventDefault();
    router.push(`/class/${entry.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`);
    return;
  }
  // Homebrew rows always hard-navigate: the split pane's detail modal
  // fetches from the server API, which doesn't know homebrew ids.
  if (String(entry.id).startsWith('homebrew:')) return;
  if (!splitCapable.value) return; // let the router-link navigate
  e.preventDefault();
  const wasOpen = paneOpen.value;
  selectedEntryId.value = entry.id;
  if (!wasOpen) {
    // First selection reflows the page into split layout — the list becomes
    // its own scroller and the clicked row can end up outside it.
    nextTick(() => requestAnimationFrame(() => {
      document.querySelector('.card-wrap--selected')?.scrollIntoView({ block: 'nearest' });
    }));
  }
}

// j/k row cursor (5e.tools-style). Enter opens; Esc closes pane, then
// clears search.
const cursorIdx = ref(-1);
watch(() => entries.value, () => { cursorIdx.value = -1; });

function moveCursor(delta: number) {
  if (entries.value.length === 0) return;
  cursorIdx.value = Math.min(entries.value.length - 1, Math.max(0, cursorIdx.value + delta));
  nextTick(() => {
    document.querySelector('.card-wrap--cursor')?.scrollIntoView({ block: 'nearest' });
  });
  // With the pane open, the cursor drives it live — scan without clicking.
  // (Homebrew rows excluded: the pane's server fetch can't load them.)
  const cur = entries.value[cursorIdx.value];
  if (paneOpen.value && !String(cur?.id ?? '').startsWith('homebrew:')) {
    selectedEntryId.value = cur?.id ?? null;
  }
}

function openCursorEntry() {
  const entry = entries.value[cursorIdx.value];
  if (!entry) return;
  writeBrowseContext();
  const id = String(entry.id);
  if (id.startsWith('homebrew:')) {
    const [, packId, ...rest] = id.split(':');
    router.push({ name: 'homebrew-view-entry', params: { packId, entryId: rest.join(':') } });
    return;
  }
  if (splitCapable.value) selectedEntryId.value = entry.id;
  else router.push(`/entry/${entry.id}`);
}

// ── Monster matrix (level × role pivot) ──────────────────────
const showMatrix = ref(false);
/** Matrix body: current filters MINUS level + role — the grid spans them. */
const matrixBody = computed(() => {
  const body = filterBody();
  delete body.level_min;
  delete body.level_max;
  delete body.combatRoleBase;
  const inc = { ...(body.include as Record<string, string[]> | undefined ?? {}) };
  const exc = { ...(body.exclude as Record<string, string[]> | undefined ?? {}) };
  delete inc.combatRole; delete inc.groupRole;
  delete exc.combatRole; delete exc.groupRole;
  body.include = Object.keys(inc).length > 0 ? inc : undefined;
  body.exclude = Object.keys(exc).length > 0 ? exc : undefined;
  return body;
});
function onMatrixPick(level: number, role: string) {
  showMatrix.value = false;
  pushQuery({
    level_min: String(level),
    level_max: String(level),
    // Base-role param: matches 'X, Leader'/'Leader, X' composites too, so
    // the list is exactly what the cell counted.
    combatRoleBase: role,
    combatRole: undefined,
    not_combatRole: undefined,
  });
}

// ── Pinboard + random pick ───────────────────────────────────
const { count: pinCount } = usePins();
const showPinboard = ref(false);
// 0.8.363 (KEHaSnwt): the player's own wishlist, in one place (its own gift glyph, not the pins' star).
const wishlist = useWishlist();
const showWishlist = ref(false);

const rolling = ref(false);
/** Roll on the filtered table: one random entry under the current filters. */
async function surpriseMe() {
  if (rolling.value) return;
  rolling.value = true;
  try {
    const data = await api.getEntries({ ...filterBody(), random: true });
    const hit = data.items[0];
    if (!hit) return;
    if (splitCapable.value && !isHomeMode.value) selectedEntryId.value = hit.id;
    else router.push(`/entry/${hit.id}`);
  } catch { /* transient — button stays for retry */ }
  finally { rolling.value = false; }
}

// ── Character lens ───────────────────────────────────────────
// "For: <character>" — filters/annotates the list by what the builder's
// current character qualifies for. Filter categories (powers/items/rituals)
// derive existing list filters; feats get per-row eligibility verdicts from
// the SAME server checker the builder's feats step uses.
const lens = useCharacterLens();
const builderStore = useBuilderV3Store();
const auth = useAuthStore();
const lensHasCharacter = lens.hasCharacter;
const lensLabel = lens.label;

const lensSupported = computed(() =>
  !!category.value && lens.supportsCategory(category.value) && !isSearchMode.value);
const lensActive = computed(() =>
  lens.on.value && lensSupported.value && lensHasCharacter.value);

function toggleLens() { lens.on.value = !lens.on.value; }

/** Lens is actually narrowing this list (feats are annotated, not filtered —
 *  no "X of X" receipt noise for them). */
const lensNarrows = computed(() =>
  lensActive.value && Object.keys(lens.filtersFor(category.value)).length > 0);

// Saved-character picker (signed in): choosing one loads it into the
// builder store — the site-wide "active character" — then lenses on it.
const savedChars = ref<FirestoreCharacter[]>([]);
const loadingChar = ref(false);
async function fetchSavedChars() {
  if (!auth.isSignedIn || !auth.currentUser) { savedChars.value = []; return; }
  try { savedChars.value = await listCharacters(auth.currentUser.uid); }
  catch (e) { console.error('Failed to load character list:', e); savedChars.value = []; }
}
onMounted(fetchSavedChars);
watch(() => auth.isSignedIn, v => { if (v) fetchSavedChars(); else savedChars.value = []; });

async function onPickCharacter(e: Event) {
  const sel = e.target as HTMLSelectElement;
  const id = sel.value;
  // Explicit "no character" browse — the ⛊ chip toggles the lens too,
  // but nobody found it on mobile ("I cannot choose just to
  // search without the search being framed for a character").
  if (id === '__none') {
    lens.on.value = false;
    sel.value = builderStore.charId ?? '';
    return;
  }
  if (!id || id === builderStore.charId) return;
  // An unsaved in-progress character in the builder would be replaced.
  if (!builderStore.charId && builderStore.classInternalId
    && !(await confirmDialog({ title: 'Replace the unsaved character?', message: 'The builder holds an unsaved character — loading a saved one replaces it.', confirmLabel: 'Load' }))) {
    sel.value = builderStore.charId ?? '';
    return;
  }
  loadingChar.value = true;
  try {
    const ok = await builderStore.load(id);
    if (ok) lens.on.value = true;
    else sel.value = builderStore.charId ?? '';
  } finally { loadingChar.value = false; }
}

// Lens flips or the character itself changes → the list is stale.
watch([lensActive, () => lens.charKey.value], ([act], [oldAct]) => {
  if (!route.path.startsWith('/compendium')) return;
  if (!act && !oldAct) return; // character edited while lens off — nothing shown depends on it
  if (isHomeMode.value) return;
  entries.value = [];
  cursor.value = null;
  fetchData().then(() => {
    setupScrollObserver();
    void fetchFacets();
  });
});

// Feat verdicts: annotate whatever rows are on screen, including each
// load-more page (length is the mutation signal — loadMore pushes in place).
watch([() => entries.value.length, lensActive], () => {
  if (!lensActive.value || category.value !== 'feat') return;
  const ids = entries.value.filter(en => !en.isHomebrew).map(en => en.id);
  if (ids.length > 0) void lens.annotateFeats(ids);
});

const lensAnnotationFor = lens.annotationFor;

function handleKeydown(e: KeyboardEvent) {
  const tag = (e.target as HTMLElement)?.tagName;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
    // Esc in the search box clears it (standard type-to-filter behavior).
    if (e.key === 'Escape' && localSearch.value) { clearSearch(); (e.target as HTMLElement).blur(); }
    return;
  }
  if (e.key === '/') {
    e.preventDefault();
    searchInput.value?.focus();
  } else if (e.key === 'j') {
    moveCursor(1);
  } else if (e.key === 'k') {
    moveCursor(-1);
  } else if (e.key === 'Enter' && cursorIdx.value >= 0) {
    e.preventDefault();
    openCursorEntry();
  } else if (e.key === 'Escape') {
    if (selectedEntryId.value) selectedEntryId.value = null;
    else if (localSearch.value) clearSearch();
  }
}
onMounted(() => document.addEventListener('keydown', handleKeydown));
onUnmounted(() => document.removeEventListener('keydown', handleKeydown));

// ── Data fetching ────────────────────────────────────────────

/** Category the current entries[] belongs to — watcher guard (b) uses it
 *  to tell "back to the same list" from "arrived at a different one". */
let fetchedForCategory: string | undefined;

/** Each fetchData() takes a number; a response that comes back after a newer
 *  fetch started is dropped, so a slow first page (sent before the Sources
 *  list expanded — sourceAliases.ts) can never overwrite the right one. */
let fetchSeq = 0;

async function fetchData() {
  const seq = ++fetchSeq;
  fetchedForCategory = category.value || '';
  loadError.value = false;
  try {
    await sourcesReady();
    if (seq !== fetchSeq) return;
    const q = (route.query.q as string) || '';
    if (q.length >= 2) {
      await fetchSearch(q, false, seq);
    } else if (isHomeMode.value) {
      // Home renders the category tiles — no 26k-row list fetch needed.
      entries.value = [];
      total.value = 0;
      cursor.value = null;
      loading.value = false;
    } else {
      await fetchEntries(seq);
    }
    if (seq !== fetchSeq) return;
    hasLoadedOnce.value = true;
  } catch {
    if (seq !== fetchSeq) return;
    // Distinguish "failed to load" from a genuine zero-result response —
    // the template shows a retry panel instead of "No entries found".
    loadError.value = true;
    entries.value = [];
    total.value = 0;
    cursor.value = null;
  }
}

async function retryLoad() {
  if (categories.value.length === 0) {
    try { categories.value = await api.getCategories(); } catch { /* entries retry below still proceeds */ }
  }
  await fetchData();
}

// Monsters sort by level (most useful for encounter building), everything else by name
const defaultSort = computed(() => category.value === 'monster' ? 'level' : 'name');
// User sort override — browsing/searching powers "or by level".
// 'default' keeps the per-category behavior above; applies to browse AND
// search (search keeps relevance as the tiebreak under level).
// 'source' groups by book (D&D 4e Discord: "sort via source
// instead of alphabetical would be perfect").
const sortMode = ref<'default' | 'level' | 'name' | 'source'>('default');

// Operator cheatsheet popover ("those notes as a tooltip next to
// the search bar") — click-toggled so it works on touch.
const showSearchHelp = ref(false);
const effectiveSort = computed(() => sortMode.value === 'default' ? defaultSort.value : sortMode.value);
watch(sortMode, () => { void fetchData(); });

// ── Homebrew in the compendium ───────────────────────────────
// Subscribed-pack entries surface alongside official content (flask
// toggle governs; Sources-modal pack toggles respected). Facet filters
// don't apply to homebrew rows — packs are small, badges are loud.
const hb = useBuilderHomebrew();
// Packs finish loading after the page's first fetch on hard loads —
// refresh once so homebrew rows appear without user interaction.
void hb.init().then(() => {
  if (prefs.showHomebrew && category.value && homebrewBrowseItems().length > 0
      && !entries.value.some(e => (e as ListItem & { isHomebrew?: boolean }).isHomebrew)) {
    void fetchData();
  }
});

/** Count of homebrew rows LEADING the list (browse mode prepends them). */
const leadingHomebrewCount = computed(() => {
  let n = 0;
  for (const e of entries.value) {
    if ((e as ListItem & { isHomebrew?: boolean }).isHomebrew) n++;
    else break;
  }
  return n;
});

function homebrewBrowseItems(): ListItem[] {
  if (!prefs.showHomebrew || !category.value) return [];
  const disabled = new Set(prefs.disabledSources);
  return hb.homebrewForCategory(category.value)
    .filter(i => !i.sourceBook || !disabled.has(i.sourceBook))
    .map(i => ({ ...i, isHomebrew: true }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function fetchEntries(seq?: number) {
  const stale = () => seq != null && seq !== fetchSeq;
  loading.value = true;
  searchHighlights.value = new Map(); // browse mode: no match snippets
  try {
    const data = await api.getEntries({
      ...filterBody(),
      limit: 50,
      sort: effectiveSort.value,
    });
    if (stale()) return;
    const brew = homebrewBrowseItems();
    entries.value = [...brew, ...data.items];
    total.value = data.total + brew.length;
    cursor.value = data.cursor;
  } finally {
    if (!stale()) loading.value = false;
  }
}

/** Which search mode produced the current results — facet counts MUST use
 *  the same one or they disagree with the list (the set_limit lesson). */
const lastSearchMode = ref<'typeahead' | 'full'>('typeahead');

let nextSearchOffset = 0;
async function fetchSearch(q: string, append = false, seq?: number) {
  const stale = () => seq != null && seq !== fetchSeq;
  loading.value = true;
  try {
    // Faceted filters apply inside the search result set — search and
    // browse share one filter language.
    const filterOpts = {
      include: Object.keys(facetIncludes.value).length > 0 ? facetIncludes.value : undefined,
      exclude: Object.keys(facetExcludes.value).length > 0 ? facetExcludes.value : undefined,
      excludeSources: excludeSourcesParam.value || undefined,
      ...numericFilters.value,
    };
    // Use typeahead (trigram similarity) for name-based search — handles partial
    // matches like "raksa" → "Rakshasa". Full-text (tsvector) requires complete words.
    // Try typeahead first; fall back to full-text if no results (for content search).
    if (!append) lastSearchMode.value = 'typeahead';
    const searchSort = (sortMode.value === 'level' || sortMode.value === 'source' || sortMode.value === 'name')
      ? { sort: sortMode.value as 'level' | 'source' | 'name' } : {};
    let data = await api.search(q, {
      mode: lastSearchMode.value,
      offset: append ? nextSearchOffset : 0,
      category: category.value || undefined,
      limit: 100,
      ...filterOpts,
      ...searchSort,
    });
    if (!append && data.total === 0) {
      lastSearchMode.value = 'full';
      data = await api.search(q, {
        mode: 'full',
        category: category.value || undefined,
        limit: 100,
        ...filterOpts,
        ...searchSort,
      });
    }
    if (stale()) return;
    const brewHits = prefs.showHomebrew
      ? hb.searchHomebrewByName(q, category.value || undefined).map(i => ({ ...i, isHomebrew: true }))
      : [];
    const rows = data.items.map(r => r.entry);
    if (append) entries.value.push(...rows);
    else entries.value = [...rows, ...brewHits];
    nextSearchOffset = (append ? nextSearchOffset : 0) + rows.length;
    // Match snippets: escape everything, then re-enable ONLY the <mark>
    // pairs ts_headline inserted — entry text must never render as HTML.
    searchHighlights.value = new Map([
      ...(append ? searchHighlights.value.entries() : []),
      ...data.items
        .filter(r => r.highlight && /<mark>/.test(r.highlight))
        .map(r => [r.entry.id, `…${escapeHtml(r.highlight!)
          .replace(/&lt;mark&gt;/g, '<mark>')
          .replace(/&lt;\/mark&gt;/g, '</mark>')}…`] as [string, string]),
    ]);
    if (!append) total.value = data.total + brewHits.length;
    cursor.value = data.items.length > 0 && nextSearchOffset < data.total ? 'search-next' : null;
    searchCategoryCounts.value = data.categoryCounts ?? null;
    trackCompendiumSearch({ queryLength: q.length, category: category.value || 'all', resultCount: data.total });
    if (data.total === 0) trackSearchNoResults(q, category.value || 'all');
  } finally {
    if (!stale()) loading.value = false;
  }
}

async function loadMore() {
  if (!cursor.value || loadingMore.value) return;
  loadingMore.value = true;
  loadCooldown = true;
  try {
    if (isSearchMode.value) {
      await fetchSearch(searchQuery.value, true);
      return;
    }
    // Same sort as the first page — the cursor encodes the sort value, so a
    // mismatched sort here silently broke paging (monsters paged by name
    // against level-ordered cursors).
    const data = await api.getEntries({
      ...filterBody(),
      limit: 50,
      sort: effectiveSort.value,
      cursor: cursor.value,
    });
    entries.value.push(...data.items);
    cursor.value = data.cursor;
  } finally {
    loadingMore.value = false;
    nextTick(() => {
      if (loadMoreSentinel.value && scrollObserver) scrollObserver.observe(loadMoreSentinel.value);
      // Release cooldown after DOM settles to prevent chain-loading
      setTimeout(() => { loadCooldown = false; }, 500);
    });
  }
}

// ── Infinite scroll ───────────────────────────────────────────
const loadMoreSentinel = ref<HTMLElement | null>(null);
let scrollObserver: IntersectionObserver | null = null;
let loadCooldown = false;

function setupScrollObserver() {
  if (scrollObserver) scrollObserver.disconnect();
  loadCooldown = false;

  // The element that actually scrolls: `.page-content` on a desktop, its parent on a phone (utils/pageScroller).
  // Watching `.page-content` by name on a phone watched a box as tall as the whole list: the sentinel was always
  // "in view", the watcher fired once and never again, and the list stopped at its first hundred entries.
  const scrollRoot = pageScroller();

  scrollObserver = new IntersectionObserver((entries) => {
    if (entries[0]?.isIntersecting && cursor.value && !loadingMore.value && !loadCooldown) loadMore();
  }, {
    root: scrollRoot || null,
    rootMargin: '300px',
  });
  nextTick(() => {
    if (loadMoreSentinel.value) scrollObserver!.observe(loadMoreSentinel.value);
  });
}

// ── Back to top ───────────────────────────────────────────────
const showBackToTop = ref(false);
function checkScroll() { showBackToTop.value = (scrollContainer?.scrollTop ?? 0) > 400; }
function scrollToTop() { scrollContainer?.scrollTo({ top: 0, behavior: 'smooth' }); }

// ── Search input (debounced URL update) ──────────────────────
const localSearch = ref((route.query.q as string) || '');

watch(() => route.query.q, (q) => { localSearch.value = (q as string) || ''; });

const debouncedSearchPush = useDebounceFn((val: string) => {
  pushQuery({ q: val || undefined });
}, 300);

function handleSearchInput(e: Event) {
  const val = (e.target as HTMLInputElement).value;
  localSearch.value = val;
  debouncedSearchPush(val);
}

function clearSearch() {
  localSearch.value = '';
  pushQuery({ q: undefined });
}

// ── Filter helpers ───────────────────────────────────────────

const filterLabels = FACET_LABELS;

// ── Facet groups + counts ────────────────────────────────────

const activeFacetDefs = computed(() => facetsForCategory(category.value));

const facetCountsData = ref<FacetCounts | null>(null);
const facetsLoading = ref(false);

let facetSeq = 0;
async function fetchFacets() {
  if (isHomeMode.value) return;
  const seq = ++facetSeq;
  facetsLoading.value = true;
  try {
    await sourcesReady();
    const counts = await api.getFacetCounts({
      ...filterBody(),
      // Search mode: counts computed over the search result set, in the
      // SAME mode the list used (call this after fetchData so the mode is
      // known — counts must never disagree with results).
      ...(isSearchMode.value ? { q: searchQuery.value, searchMode: lastSearchMode.value } : {}),
      facets: activeFacetDefs.value.map(g => g.key),
    });
    if (seq === facetSeq) facetCountsData.value = counts;
  } catch {
    if (seq === facetSeq) facetCountsData.value = null; // panel simply hides counts; chips still render from last data
  } finally {
    if (seq === facetSeq) facetsLoading.value = false;
  }
}

const facetGroups = computed<FacetGroup[]>(() =>
  activeFacetDefs.value.map(def => {
    const raw = facetCountsData.value?.counts?.[def.key] ?? {};
    // Merge case-variant values ("At-Will" vs "At-will" in unpatched data)
    // into one chip under the more common casing.
    const merged = new Map<string, { value: string; count: number }>();
    for (const [value, count] of Object.entries(raw)) {
      const lc = value.toLowerCase();
      const cur = merged.get(lc);
      if (cur) {
        if (count > cur.count) cur.value = value;
        cur.count += count;
      } else {
        merged.set(lc, { value, count });
      }
    }
    const options = [...merged.values()]
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
    return { key: def.key, label: def.label, options };
  }));

/** Receipt: Y in "X of Y" (X is `total` from the list fetch). */
const categoryTotal = computed(() => facetCountsData.value?.categoryTotal ?? null);

// ── Category home (browse mode) ──────────────────────────────
// /compendium with nothing active is a category TILE GRID, not a 26k-row
// dump — "hard to just browse to get ideas" was the core
// complaint. Any search, category, or filter switches back to list mode.
const isHomeMode = computed(() =>
  !category.value && !isSearchMode.value && activeFilterCount.value === 0);

// Tile personality: family accent + one-line hook, so the landing reads as
// a place to explore rather than a duplicate of the sidebar list.
const TILE_META: Record<string, { family: string; blurb: string }> = {
  race: { family: 'hero', blurb: 'Origins, traits, racial powers' },
  class: { family: 'hero', blurb: 'Roles, power sources, builds' },
  power: { family: 'hero', blurb: 'At-wills to dailies, every class' },
  feat: { family: 'hero', blurb: 'Heroic through epic tier' },
  'paragon-path': { family: 'story', blurb: 'Your levels 11–20 identity' },
  'epic-destiny': { family: 'story', blurb: 'How your legend ends' },
  background: { family: 'story', blurb: 'Where your character came from' },
  theme: { family: 'story', blurb: 'A second story hook with powers' },
  deity: { family: 'story', blurb: 'Faiths, domains, channel divinity' },
  ritual: { family: 'item', blurb: 'Magic beyond combat' },
  item: { family: 'item', blurb: 'Enchanted arms and wondrous gear' },
  gear: { family: 'item', blurb: 'Mundane kit and adventuring tools' },
  weapon: { family: 'item', blurb: 'Every group, simple to superior' },
  armor: { family: 'item', blurb: 'Cloth to plate, with masterwork' },
  implement: { family: 'item', blurb: 'Wands, staffs, orbs, and more' },
  companion: { family: 'hero', blurb: 'Familiars, mounts, and allies' },
  familiar: { family: 'hero', blurb: 'Small allies with big uses' },
  monster: { family: 'dm', blurb: 'Stat blocks by level and role' },
  'monster-template': { family: 'dm', blurb: 'Ready-made monster upgrades' },
  'monster-theme': { family: 'dm', blurb: 'Flavor packs for any monster' },
  'trap-hazard': { family: 'dm', blurb: 'Dangers that fight back' },
  poison: { family: 'dm', blurb: 'Toxins for blades and drinks' },
  disease: { family: 'dm', blurb: 'Afflictions and their stages' },
  glossary: { family: 'story', blurb: 'Rules terms, defined' },
};
function tileMeta(slug: string) {
  return TILE_META[slug] ?? { family: 'hero', blurb: '' };
}

// ── Search: per-category hit counts + vocabulary suggestions ─

/** From the search response: hits per category, unscoped. */
const searchCategoryCounts = ref<Record<string, number> | null>(null);

const searchCategoryChips = computed(() => {
  const counts = searchCategoryCounts.value;
  if (!counts) return [];
  return categories.value
    .map(c => ({ slug: c.slug, label: c.label, count: counts[c.slug] ?? 0 }))
    .filter(c => c.count > 0 && c.slug !== category.value)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
});

function scopeSearchTo(slug: string) {
  router.push({ path: `/compendium/${slug}`, query: { q: route.query.q } });
}

// Global vocabulary for "typed words become filters" (the Showdown lesson,
// surfaced as visible labeled chips instead of hidden syntax). Fetched once;
// counts are corpus-global — good enough for ranking suggestions.
const vocabCounts = ref<Record<string, Record<string, number>> | null>(null);
onMounted(async () => {
  try {
    const data = await api.getFacetCounts({ facets: ['className', 'powerUsage', 'keyword', 'source'] });
    vocabCounts.value = (data.counts ?? {}) as Record<string, Record<string, number>>;
  } catch { vocabCounts.value = null; }
});

const SUGGESTION_LABELS: Record<string, string> = {
  className: 'Class', powerUsage: 'Usage', keyword: 'Keyword', source: 'Source',
};

interface SearchSuggestion { facet: string; facetLabel: string; value: string; count: number }

const searchSuggestions = computed((): SearchSuggestion[] => {
  const q = localSearch.value.trim().toLowerCase();
  if (q.length < 2 || !vocabCounts.value) return [];
  const out: SearchSuggestion[] = [];
  const lvl = q.match(/^(?:level|lvl|l)\s*(\d{1,2})$/);
  if (lvl && Number(lvl[1]) >= 1 && Number(lvl[1]) <= 30) {
    out.push({ facet: '__level', facetLabel: 'Level', value: lvl[1], count: -1 });
  }
  for (const [facet, values] of Object.entries(vocabCounts.value)) {
    for (const [value, count] of Object.entries(values)) {
      const vlc = value.toLowerCase();
      if (vlc === q || vlc.startsWith(q) || (q.length >= 3 && vlc.includes(q))) {
        out.push({ facet, facetLabel: SUGGESTION_LABELS[facet] ?? facet, value, count });
      }
    }
  }
  out.sort((a, b) => {
    const ap = a.value.toLowerCase().startsWith(q) ? 0 : 1;
    const bp = b.value.toLowerCase().startsWith(q) ? 0 : 1;
    return ap - bp || b.count - a.count;
  });
  return out.slice(0, 6);
});

function applySuggestion(s: SearchSuggestion) {
  localSearch.value = '';
  if (s.facet === '__level') {
    pushQuery({ q: undefined, level_min: s.value, level_max: s.value });
    return;
  }
  const inc = new Set(facetIncludes.value[s.facet] ?? []);
  inc.add(s.value);
  showFilters.value = true; // reveal where the filter landed
  pushQuery({ q: undefined, [s.facet]: [...inc].join(',') });
}
</script>

<template>
  <div class="compendium-page">
    <!-- Header -->
    <div class="page-header">
      <div class="page-header-top">
        <h1 class="page-title">{{ pageTitle }}</h1>
        <!-- The receipt: with filters active, always show what the list is
             a slice OF — silent filtering reads as missing content. -->
        <span class="page-count" v-if="hasLoadedOnce && !loading && !isHomeMode && (activeFilterCount > 0 || lensNarrows) && categoryTotal !== null">
          <b class="count-filtered">{{ total.toLocaleString() }}</b> of {{ categoryTotal.toLocaleString() }} entries
        </span>
        <span class="page-count" v-else-if="hasLoadedOnce && !loading && !isHomeMode">{{ total.toLocaleString() }} entries</span>
      </div>
      <!-- (0.8.317): the glossary defines terms one at a time; new players asked for the whole picture. -->
      <router-link v-if="category === 'glossary'" to="/rules-primer" class="glossary-primer-link">
        <strong>New to 4e?</strong> Read the rules primer: how a turn, powers, attacks, healing surges and rests work, in plain words. ›
      </router-link>
    </div>

    <!-- Search -->
    <div class="page-search" :class="{ active: isSearchMode }">
      <svg class="search-icon" width="16" height="16" viewBox="0 0 16 16" fill="none">
        <circle cx="7" cy="7" r="5.5" stroke="currentColor" stroke-width="1.5"/>
        <path d="M11 11l3.5 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
      </svg>
      <input
        id="compendium-search"
        ref="searchInput"
        type="text"
        name="q"
        class="page-search-input"
        :placeholder="`Search ${pageTitle.toLowerCase()}...  (/)`"
        :aria-label="`Search ${pageTitle.toLowerCase()}`"
        :value="localSearch"
        @input="handleSearchInput"
        @keydown.down.prevent="focusFirstSuggestion"
      />
      <button v-if="localSearch" class="page-search-clear" @click="clearSearch" title="Clear search">
        <svg width="14" height="14" viewBox="0 0 14 14"><path d="M4 4l6 6M10 4l-6 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
      </button>
      <!-- Operator cheatsheet — click/tap toggle, not title-hover, so it
           works on mobile too (a user asked for exactly this). -->
      <button
        class="page-search-help"
        :class="{ open: showSearchHelp }"
        title="Search tips"
        aria-label="Search tips"
        :aria-expanded="showSearchHelp"
        @click.stop="showSearchHelp = !showSearchHelp"
      >?</button>
      <div v-if="showSearchHelp" class="search-help-backdrop" @click="showSearchHelp = false"></div>
      <div v-if="showSearchHelp" class="search-help-pop" @click.stop>
        <div class="search-help-title">Search tips</div>
        <dl class="search-help-list">
          <dt><code>fire cold</code></dt>
          <dd>space — all words must match</dd>
          <dt><code>teleport OR fly</code></dt>
          <dd>uppercase OR — either side matches</dd>
          <dt><code>undead -zombie</code></dt>
          <dd>minus — must not mention it</dd>
          <dt><code>"1 hit point"</code></dt>
          <dd>quotes — exact phrase</dd>
        </dl>
        <div class="search-help-foot">Searches names and full rules text. Operators combine: <code>"ongoing damage" fire -implement</code></div>
      </div>
    </div>

    <!-- Typed words become filters: "cold" offers Keyword: Cold, "wizard"
         offers Class: Wizard — visible labeled chips, not hidden syntax. -->
    <!-- Screen-reader result announcements (audit: the live region never
         fired anywhere). aria-live on an always-present node. -->
    <div class="sr-only" aria-live="polite">{{ resultAnnouncement }}</div>
    <div v-if="searchSuggestions.length > 0" class="search-suggestions" ref="suggestionsEl">
      <button
        v-for="s in searchSuggestions"
        :key="s.facet + ':' + s.value"
        class="suggestion-chip"
        @click="applySuggestion(s)"
      >
        <span class="suggestion-kind">{{ s.facetLabel }}</span>
        <span class="suggestion-value">{{ s.value }}</span>
        <span v-if="s.count > 0" class="suggestion-count">{{ s.count.toLocaleString() }}</span>
      </button>
    </div>

    <!-- Search mode: hits per category, tap to scope (IWS's best idea) -->
    <div v-if="isSearchMode && searchCategoryChips.length > 0" class="search-cat-chips">
      <span class="search-cat-label">{{ category ? 'Also in:' : 'In:' }}</span>
      <button
        v-for="c in searchCategoryChips"
        :key="c.slug"
        class="search-cat-chip"
        @click="scopeSearchTo(c.slug)"
      >
        {{ c.label }} <b>{{ c.count.toLocaleString() }}</b>
      </button>
    </div>

    <!-- Filter bar -->
    <div class="filter-bar">
      <button class="filter-toggle source-filter-btn" @click="showSourceModal = true">
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
          <path d="M2 2h10M2 5h7M2 8h4M2 11h6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
        Sources
        <span v-if="disabledSourceCount > 0" class="filter-badge filter-badge--warn">{{ disabledSourceCount }} hidden</span>
      </button>
      <button v-if="!isHomeMode" class="filter-toggle" :aria-expanded="showFilters" @click="showFilters = !showFilters">
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
          <path d="M1 3h12M3 7h8M5 11h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
        Filters
        <span v-if="activeFilterCount > 0" class="filter-badge">{{ activeFilterCount }}</span>
      </button>
      <label v-if="!isHomeMode" class="sort-select-wrap" title="Order the list (search keeps relevance as the tiebreak)">
        <span class="sort-select-label">Sort</span>
        <select v-model="sortMode" class="sort-select">
          <option value="default">Default</option>
          <option value="level">Level</option>
          <option value="name">Name</option>
          <option value="source">Source</option>
        </select>
      </label>
      <button
        v-if="!isHomeMode && !isSearchMode"
        class="filter-toggle"
        :disabled="rolling"
        title="Open one random entry matching your current filters"
        @click="surpriseMe"
      >
        <UiGlyph name="dices" /> Random
      </button>
      <button
        v-if="category === 'monster' && !isSearchMode"
        class="filter-toggle"
        :class="{ 'lens-toggle--on': showMatrix }"
        :aria-expanded="showMatrix"
        title="Level × role grid — every cell links to that filtered list"
        @click="showMatrix = !showMatrix"
      >
        ⊞ Grid
      </button>
      <button class="filter-toggle" :aria-expanded="showPinboard" @click="showPinboard = true">
        ★ Pins
        <span v-if="pinCount > 0" class="filter-badge">{{ pinCount }}</span>
      </button>
      <button
        v-if="wishlist.signedIn.value"
        class="filter-toggle"
        :aria-expanded="showWishlist"
        title="Your wishlist: the items you have asked for (your DM sees the party's lists)"
        @click="showWishlist = true"
      >
        <UiGlyph name="gift" /> Wishlist
        <span v-if="wishlist.count.value > 0" class="filter-badge">{{ wishlist.count.value }}</span>
      </button>

      <!-- Character lens: filter/annotate this list for a character. Only
           this site can do this — the rules engine behind the builder. -->
      <template v-if="lensSupported && (lensHasCharacter || savedChars.length > 0)">
        <button
          v-if="lensHasCharacter"
          class="filter-toggle lens-toggle"
          :class="{ 'lens-toggle--on': lensActive }"
          :aria-pressed="lensActive"
          :title="lensActive ? 'Showing options for this character — tap to show everything' : 'Filter and annotate this list for your character'"
          @click="toggleLens"
        >
          ⛊ For: {{ lensLabel }}
        </button>
        <label v-if="savedChars.length > 0" class="lens-picker">
          <select
            class="lens-picker-select"
            :value="builderStore.charId ?? ''"
            :disabled="loadingChar"
            aria-label="Choose a character for the lens"
            @change="onPickCharacter"
          >
            <option value="" disabled>{{ lensHasCharacter ? 'Switch character…' : 'Use a character…' }}</option>
            <option v-if="lensHasCharacter && lensActive" value="__none">Browse everything — no character</option>
            <option v-for="c in savedChars" :key="c.id" :value="c.id">
              {{ c.name }} — L{{ c.level }} {{ c.className || '?' }}
            </option>
          </select>
        </label>
      </template>

      <!-- Active filter pills: gold = include, red = exclude, each removable -->
      <div v-if="activeFilterCount > 0" class="active-filters">
        <template v-for="(values, key) in facetIncludes" :key="'inc-' + key">
          <button
            v-for="value in values"
            :key="value"
            class="filter-pill filter-pill--include"
            :title="`Remove ${filterLabels[key] || key}: ${value}`"
            @click="removeFacetValue('include', key as string, value)"
          >
            <span class="pill-value">{{ value }}</span>
            <svg width="10" height="10" viewBox="0 0 10 10"><path d="M3 3l4 4M7 3l-4 4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
          </button>
        </template>
        <template v-for="(values, key) in facetExcludes" :key="'exc-' + key">
          <button
            v-for="value in values"
            :key="value"
            class="filter-pill filter-pill--exclude"
            :title="`Stop excluding ${filterLabels[key] || key}: ${value}`"
            @click="removeFacetValue('exclude', key as string, value)"
          >
            <span class="pill-not">not</span>
            <span class="pill-value">{{ value }}</span>
            <svg width="10" height="10" viewBox="0 0 10 10"><path d="M3 3l4 4M7 3l-4 4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
          </button>
        </template>
        <button
          v-if="combatRoleBase"
          class="filter-pill filter-pill--include"
          :title="`Remove role filter (includes Leader variants)`"
          @click="pushQuery({ combatRoleBase: undefined })"
        >
          <span class="pill-label">Role:</span>
          <span class="pill-value">{{ combatRoleBase }}</span>
          <svg width="10" height="10" viewBox="0 0 10 10"><path d="M3 3l4 4M7 3l-4 4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
        </button>
        <button
          v-for="(value, key) in numericFilters"
          :key="'num-' + key"
          class="filter-pill"
          :title="`Remove ${filterLabels[key] || key} filter`"
          @click="setNumericFilter(key as string, '')"
        >
          <span class="pill-label">{{ filterLabels[key] || key }}:</span>
          <span class="pill-value">{{ value }}</span>
          <svg width="10" height="10" viewBox="0 0 10 10"><path d="M3 3l4 4M7 3l-4 4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
        </button>
        <button class="filter-clear-all" @click="clearAllFilters">Clear all</button>
      </div>
    </div>

    <!-- Expandable facet panel (works in browse AND search mode) -->
    <template v-if="showFilters && !isHomeMode">
      <div class="numeric-filter-row">
        <label class="numeric-filter">
          <span>Level</span>
          <input type="number" inputmode="numeric" min="1" max="30" placeholder="min"
            :value="numericFilters.level_min ?? ''"
            @change="setNumericFilter('level_min', ($event.target as HTMLInputElement).value)" />
          <span class="numeric-dash">–</span>
          <input type="number" inputmode="numeric" min="1" max="30" placeholder="max"
            :value="numericFilters.level_max ?? ''"
            @change="setNumericFilter('level_max', ($event.target as HTMLInputElement).value)" />
        </label>
        <label v-if="['item', 'weapon', 'armor', 'implement'].includes(category)" class="numeric-filter">
          <span>Max gold</span>
          <input type="number" inputmode="numeric" min="0" placeholder="any"
            :value="numericFilters.goldMax ?? ''"
            @change="setNumericFilter('goldMax', ($event.target as HTMLInputElement).value)" />
        </label>
      </div>
      <FacetChips
        :groups="facetGroups"
        :includes="facetIncludes"
        :excludes="facetExcludes"
        :loading="facetsLoading"
        @cycle="cycleFacet"
      />
    </template>

    <!-- Monster matrix: level × role pivot, cells filter the list below -->
    <MonsterMatrix
      v-if="showMatrix && category === 'monster' && !isSearchMode && !isHomeMode"
      :body="matrixBody"
      @pick="onMatrixPick"
    />

    <!-- Category home: tile grid with live counts -->
    <!-- Recently viewed: mid-session lookups repeat — one tap back. -->
    <div v-if="isHomeMode && recentEntries.length > 0" class="recent-row">
      <span class="recent-label">Recent:</span>
      <router-link
        v-for="r in recentEntries"
        :key="r.id"
        :to="{ name: 'entry-detail', params: { id: r.id } }"
        class="recent-chip"
      >{{ r.name }}</router-link>
    </div>

    <div v-if="isHomeMode" class="category-tiles">
      <router-link
        v-for="c in categories.filter(c => c.count > 0)"
        :key="c.slug"
        :to="`/compendium/${c.slug}`"
        class="category-tile"
        :class="`category-tile--${tileMeta(c.slug).family}`"
      >
        <span class="tile-top">
          <span class="tile-label">{{ c.label }}</span>
          <span class="tile-count">{{ c.count.toLocaleString() }}</span>
        </span>
        <span v-if="tileMeta(c.slug).blurb" class="tile-blurb">{{ tileMeta(c.slug).blurb }}</span>
      </router-link>
      <p class="tiles-hint">Pick a category to browse with filters, or search everything above.</p>
    </div>

    <!-- Results -->
    <div v-else-if="loading && entries.length === 0" class="skeleton-list">
      <div v-for="i in 8" :key="i" class="skeleton-card">
        <div class="skeleton-line skeleton-name"></div>
        <div class="skeleton-line skeleton-meta"></div>
        <div class="skeleton-line skeleton-source"></div>
      </div>
    </div>

    <div v-else-if="loadError && !loading" class="empty-state load-error" role="alert">
      <p class="empty-title">Couldn't load the compendium</p>
      <p class="empty-hint">The connection failed or timed out.</p>
      <button class="retry-btn" @click="retryLoad">Retry</button>
    </div>

    <div v-else-if="categoryUnknown" class="empty-state">
      <p class="empty-title">No such category</p>
      <p class="empty-hint">
        “{{ category }}” isn’t a compendium category —
        <router-link class="inline-link" to="/compendium">browse the index</router-link>.
      </p>
    </div>

    <div v-else-if="entries.length === 0 && !loading && hasLoadedOnce" class="empty-state">
      <div class="empty-icon">
        <svg width="48" height="48" viewBox="0 0 48 48" fill="none">
          <circle cx="24" cy="20" r="14" stroke="currentColor" stroke-width="2"/>
          <path d="M34 34l8 8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        </svg>
      </div>
      <p class="empty-title">No entries found</p>
      <p v-if="isSearchMode" class="empty-hint">Try a different search term.</p>
      <p v-else-if="activeFilterCount > 0" class="empty-hint">
        Try <button class="inline-link" @click="clearAllFilters">clearing your filters</button>.
      </p>
    </div>

    <div v-else class="browse-layout" :class="{ 'browse-layout--split': paneOpen }">
      <div class="entry-list">
        <div v-if="lensActive && category === 'feat'" class="lens-legend">
          <span class="lens-legend-item lens-yes">✓ qualifies</span>
          <span class="lens-legend-item lens-no">✗ prereqs not met</span>
          <span class="lens-legend-item lens-maybe">? can't fully verify</span>
        </div>
        <template v-for="(entry, i) in entries" :key="entry.id">
          <!-- Homebrew rows deliberately lead the list; label the groups so
               it reads as a section, not broken sorting (persona audit). -->
          <div v-if="i === 0 && leadingHomebrewCount > 0" class="list-divider">Your homebrew</div>
          <div v-else-if="i === leadingHomebrewCount && leadingHomebrewCount > 0" class="list-divider">Official content</div>
          <div
            class="card-wrap"
            :class="{ 'card-wrap--cursor': i === cursorIdx, 'card-wrap--selected': entry.id === selectedEntryId }"
            @click.capture="onCardClick($event, entry)"
          >
            <EntryCard
              :entry="entry"
              :eligibility="lensActive && category === 'feat' ? lensAnnotationFor(entry) : undefined"
            />
            <!-- Where the search term actually matched (results
                 with no visible connection to the query read as wrong). -->
            <div
              v-if="searchHighlights.get(entry.id)"
              class="search-snippet"
              v-html="safeHtml(searchHighlights.get(entry.id))"
            />
          </div>
        </template>

        <div v-if="loadingMore" class="load-more-status">
          <span class="spinner"></span> <UiLoading />
        </div>
        <div v-if="cursor && !loadingMore" ref="loadMoreSentinel" class="load-more-status load-more-sentinel">
          {{ entries.length }} of {{ total.toLocaleString() }} entries
        </div>
      </div>

      <!-- Split pane: entry renders beside the list, selection in the URL -->
      <aside v-if="paneOpen" class="entry-pane">
        <EntryDetailModal
          embed
          :entry-id="selectedEntryId"
          :highlight-query="isSearchMode ? searchQuery : ''"
          @close="selectedEntryId = null"
          @navigate="id => selectedEntryId = id"
        />
      </aside>
    </div>

    <button v-if="showBackToTop" class="back-to-top" @click="scrollToTop">&uarr; Back to top</button>

    <PinboardDrawer v-if="showPinboard" @close="showPinboard = false" />
    <WishlistDrawer v-if="showWishlist" @close="showWishlist = false" />
  </div>
</template>

<style scoped>
.compendium-page { max-width: var(--max-content-width); }

/* Header */
.page-header { margin-bottom: var(--space-4); }
.page-header-top { display: flex; align-items: baseline; gap: var(--space-3); }
.page-title { font-size: var(--text-2xl); font-weight: 700; }
.page-count { font-size: var(--text-sm); color: var(--text-muted); }

/* Search */
.page-search {
  position: relative; /* anchors the search-help popover */
  display: flex;
  align-items: center;
  margin-bottom: var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: 0 var(--space-3);
  transition: border-color 0.15s, box-shadow 0.15s;
}
.page-search:focus-within {
  border-color: var(--accent-blue);
  box-shadow: 0 0 0 2px rgba(91,141,217,0.15);
}
.page-search.active { border-color: var(--accent-blue); }

.search-icon { color: var(--text-muted); flex-shrink: 0; }

.page-search-input {
  flex: 1;
  border: none;
  background: none;
  color: var(--text-primary);
  padding: 10px var(--space-2);
 
  font-size: var(--text-base);
}
.page-search-input::placeholder { color: var(--text-muted); }

.page-search-help {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  margin-right: 4px;
  border: 1px solid var(--border-subtle, rgba(255,255,255,0.18));
  border-radius: 50%;
  background: none;
  color: var(--text-muted);
  font-size: var(--text-xs);
  font-weight: 700;
  cursor: pointer;
}
.page-search-help:hover, .page-search-help.open {
  color: var(--accent-gold, #d4af37);
  border-color: var(--accent-gold, #d4af37);
}
.search-help-backdrop { position: fixed; inset: 0; z-index: 89; }
.search-help-pop {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 90;
  width: min(340px, calc(100vw - 24px));
  padding: var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle, rgba(255,255,255,0.14));
  border-radius: var(--border-radius-md);
  box-shadow: 0 8px 28px rgba(0,0,0,0.45);
  text-align: left;
}
.search-help-title { font-weight: 700; margin-bottom: var(--space-2); color: var(--text-primary); }
.search-help-list { display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; margin: 0; }
.search-help-list dt { margin: 0; }
.search-help-list dd { margin: 0; color: var(--text-muted); font-size: var(--text-sm); align-self: center; }
.search-help-list code, .search-help-foot code {
  background: rgba(255,255,255,0.07);
  padding: 1px 5px;
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  white-space: nowrap;
}
.search-help-foot {
  margin-top: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--border-subtle, rgba(255,255,255,0.1));
  color: var(--text-muted);
  font-size: var(--text-sm);
}

.page-search-clear {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  background: var(--bg-active);
  border: none;
  border-radius: 50%;
  color: var(--text-muted);
  cursor: pointer;
}
.page-search-clear:hover { color: var(--text-primary); background: var(--bg-hover); }

.count-filtered { color: var(--accent-gold); }

/* ── Category home tiles ─────────────────────────────────── */
.category-tiles {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: var(--space-2);
}
@media (min-width: 640px) { .category-tiles { grid-template-columns: repeat(3, 1fr); } }
@media (min-width: 1024px) { .category-tiles { grid-template-columns: repeat(4, 1fr); } }

.category-tile {
  --tile-accent: var(--accent-gold);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 3px;
  min-height: 64px;
  padding: var(--space-3) var(--space-4);
  background: color-mix(in srgb, var(--tile-accent) 5%, var(--bg-surface));
  border: 1px solid var(--border-primary);
  border-left: 3px solid color-mix(in srgb, var(--tile-accent) 55%, transparent);
  border-radius: var(--border-radius);
  text-decoration: none;
  transition: border-color 0.12s, transform 0.12s, background 0.12s;
}
.category-tile:hover {
  border-color: var(--tile-accent);
  background: color-mix(in srgb, var(--tile-accent) 10%, var(--bg-surface));
  transform: translateY(-1px);
  text-decoration: none;
}
/* Family accents: hero options gold, story blue, items green, DM red —
 * the palette the app already speaks. */
.category-tile--hero { --tile-accent: var(--accent-gold); }
.category-tile--story { --tile-accent: var(--accent-blue, #5b8dd9); }
.category-tile--item { --tile-accent: var(--accent-green, #5bbd72); }
.category-tile--dm { --tile-accent: var(--accent-red, #d95b5b); }

.tile-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}
.tile-label {
  font-weight: 700;
  font-size: var(--text-base);
  color: var(--text-primary);
}
.tile-count {
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: color-mix(in srgb, var(--tile-accent) 70%, var(--text-muted));
}
.tile-blurb {
  font-size: var(--text-xs);
  color: var(--text-muted);
  line-height: 1.35;
}
.tiles-hint {
  grid-column: 1 / -1;
  margin-top: var(--space-2);
  font-size: var(--text-sm);
  color: var(--text-muted);
  text-align: center;
}

/* ── Search suggestion chips (typed words → filters) ──────── */
.search-suggestions,
.search-cat-chips {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-bottom: var(--space-3);
}
.suggestion-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 3px 10px;
  background: color-mix(in srgb, var(--accent-gold) 8%, var(--bg-surface));
  border: 1px dashed color-mix(in srgb, var(--accent-gold) 50%, transparent);
  border-radius: 16px;
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-family: inherit;
  cursor: pointer;
}
.suggestion-chip:hover { border-style: solid; border-color: var(--accent-gold); }
.suggestion-kind {
  font-size: var(--text-3xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--accent-gold);
}
.suggestion-count { font-size: var(--text-xs); color: var(--text-muted); font-variant-numeric: tabular-nums; }

.search-cat-label { font-size: var(--text-xs); color: var(--text-muted); }
.search-cat-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 32px;
  padding: 3px 10px;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: 16px;
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-family: inherit;
  cursor: pointer;
}
.search-cat-chip:hover { border-color: var(--accent-gold); color: var(--text-primary); }
.search-cat-chip b { color: var(--accent-gold); font-variant-numeric: tabular-nums; }

@media (pointer: coarse) {
  .suggestion-chip, .search-cat-chip { min-height: 44px; padding: 6px 14px; }
  .category-tile { min-height: 72px; }
}

/* Numeric filters (level range, gold cap) */
.numeric-filter-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin-bottom: var(--space-2);
}
.numeric-filter {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
  color: var(--text-muted);
}
.numeric-filter input {
  width: 64px;
  min-height: 32px;
  padding: 4px 8px;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
}
.numeric-filter input:focus { border-color: var(--accent-gold); }
@media (pointer: coarse) {
  .numeric-filter input { min-height: 44px; width: 72px; }
}
.numeric-dash { color: var(--text-muted); }

/* Filter bar */
.filter-bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-3);
  flex-wrap: wrap;
}

.filter-toggle {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  cursor: pointer;
  flex-shrink: 0;
}
.filter-toggle:hover { background: var(--bg-hover); color: var(--text-primary); }

.sort-select-wrap {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  flex-shrink: 0;
  color: var(--text-secondary);
  font-size: var(--text-sm);
}
.sort-select-label { opacity: 0.8; }
.sort-select {
  padding: var(--space-1) var(--space-2);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  cursor: pointer;
}
.sort-select:hover { background: var(--bg-hover); color: var(--text-primary); }

.filter-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  border-radius: var(--border-radius-md);
  background: var(--accent-blue);
  color: #fff;
  font-size: var(--text-2xs);
  font-weight: 600;
  padding: 0 5px;
}
.filter-badge--warn {
  background: var(--accent-amber);
  min-width: fit-content;
}

/* Character lens: gold = "seen through your character", same language as
   include chips. The picker is a native select dressed as a chip. */
.lens-toggle {
  max-width: 260px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  display: inline-block;
  line-height: 1.6;
}
.lens-toggle--on {
  background: color-mix(in srgb, var(--accent-gold) 14%, transparent);
  border-color: color-mix(in srgb, var(--accent-gold) 45%, transparent);
  color: var(--accent-gold);
}
.lens-toggle--on:hover { background: color-mix(in srgb, var(--accent-gold) 22%, transparent); }
.lens-picker { display: inline-flex; flex-shrink: 0; }
.lens-picker-select {
  padding: var(--space-1) var(--space-2);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  cursor: pointer;
  max-width: 170px;
}
.lens-picker-select:disabled { opacity: 0.6; cursor: wait; }

.lens-legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  padding: var(--space-1) var(--space-4);
  font-size: var(--text-xs);
  color: var(--text-muted);
  border-bottom: 1px solid var(--border-subtle);
}
.lens-yes { color: var(--accent-green, #3fa860); }
.lens-no { color: var(--accent-red, #d95b5b); }
.lens-maybe { color: var(--accent-amber); }

@media (pointer: coarse) {
  .filter-toggle, .lens-picker-select { min-height: 44px; }
  .lens-toggle { line-height: 2.2; }
}

.active-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
}

.filter-pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 6px 2px 8px;
  background: rgba(91,141,217,0.12);
  border: 1px solid rgba(91,141,217,0.25);
  border-radius: var(--border-radius-lg);
  color: var(--accent-blue);
  font-size: var(--text-xs);
  cursor: pointer;
  white-space: nowrap;
}
.filter-pill:hover { background: rgba(91,141,217,0.2); }
.pill-label { color: var(--text-muted); }
.pill-value { font-weight: 500; }

/* Tri-state pills: gold include, red exclude — same language as the chips */
.filter-pill--include {
  background: color-mix(in srgb, var(--accent-gold) 14%, transparent);
  border-color: color-mix(in srgb, var(--accent-gold) 45%, transparent);
  color: var(--accent-gold);
}
.filter-pill--include:hover { background: color-mix(in srgb, var(--accent-gold) 24%, transparent); }
.filter-pill--exclude {
  background: color-mix(in srgb, var(--accent-red, #d95b5b) 12%, transparent);
  border-color: color-mix(in srgb, var(--accent-red, #d95b5b) 40%, transparent);
  color: var(--accent-red, #d95b5b);
}
.filter-pill--exclude:hover { background: color-mix(in srgb, var(--accent-red, #d95b5b) 22%, transparent); }
.pill-not {
  font-size: var(--text-3xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}
/* Pills are tap targets too. */
@media (pointer: coarse) {
  .filter-pill { min-height: 38px; padding: 4px 10px; }
  .filter-clear-all { min-height: 38px; }
}

.filter-clear-all {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: var(--text-xs);
  cursor: pointer;
  padding: 2px 6px;
}
.filter-clear-all:hover { color: var(--accent-red); }

/* ── Browse layout: list, or list + entry pane side by side ── */
.browse-layout--split {
  display: grid;
  grid-template-columns: minmax(360px, 42%) 1fr;
  gap: var(--space-3);
  align-items: start;
}
.browse-layout--split .entry-list {
  max-height: calc(100vh - 220px);
  overflow-y: auto;
}
.entry-pane {
  position: sticky;
  top: var(--space-2);
  max-height: calc(100vh - 120px);
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* Search match snippet under a result card — shows WHERE the term hit. */
.search-snippet {
  margin: -2px 0 6px; padding: 3px 12px 3px 14px;
  font-size: var(--text-xs); line-height: 1.45; color: var(--text-muted, #999);
  border-left: 3px solid color-mix(in srgb, var(--accent, #7b5ea7) 40%, transparent);
}
.search-snippet :deep(mark) {
  background: color-mix(in srgb, var(--accent-gold, #c4a35a) 30%, transparent);
  color: var(--text-primary, #e8e8e8); border-radius: 2px; padding: 0 1px;
}

/* Row cursor (j/k) + selected-in-pane highlights — the card's own 3px
   left border carries the accent (builder row language). */
.card-wrap--cursor > .entry-card {
  border-left-color: var(--accent-gold);
  background: var(--bg-hover);
}
.card-wrap--selected > .entry-card {
  border-left-color: var(--accent-gold);
  background: color-mix(in srgb, var(--accent-gold) 8%, transparent);
}

.recent-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
  margin-bottom: var(--space-3);
}
/* Phones: one scrollable row — the wrapped stack shoved the category
   tiles below the fold. */
@media (max-width: 767px) {
  .recent-row {
    flex-wrap: nowrap;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
  }
  .recent-row::-webkit-scrollbar { display: none; }
}
.recent-label {
  font-size: var(--text-xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}
.recent-chip {
  padding: 4px 12px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: 999px;
  color: var(--text-secondary);
  font-size: var(--text-xs);
  text-decoration: none;
  white-space: nowrap;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.recent-chip:hover { color: var(--accent-gold); border-color: var(--accent-gold); text-decoration: none; }

.list-divider {
  padding: 6px var(--space-4) 4px;
  font-size: var(--text-3xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
  background: var(--bg-secondary);
  border-bottom: 1px solid var(--border-subtle);
}

/* Entry list */
.entry-list {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}

/* Load more */
.load-more-status {
  padding: var(--space-3) var(--space-4);
  text-align: center;
  border-top: 1px solid var(--border-subtle);
  font-size: var(--text-xs);
  color: var(--text-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
}
.load-more-sentinel { min-height: 40px; }

.load-more-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-6);
  background: var(--bg-active);
  color: var(--text-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  cursor: pointer;
  font-size: var(--text-sm);
}
.load-more-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.load-more-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.load-more-count { color: var(--text-muted); }

/* Spinner */
.spinner {
  display: inline-block;
  width: 14px;
  height: 14px;
  border: 2px solid var(--border-primary);
  border-top-color: var(--accent-blue);
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

/* Skeleton loading */
.skeleton-list {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}
.skeleton-card {
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.skeleton-line {
  height: 12px;
  background: var(--bg-active);
  border-radius: var(--border-radius-sm);
  animation: shimmer 1.5s ease-in-out infinite;
}
.skeleton-name { width: 45%; height: 14px; }
.skeleton-meta { width: 65%; }
.skeleton-source { width: 25%; }
@keyframes shimmer {
  0%, 100% { opacity: 0.4; }
  50% { opacity: 0.7; }
}

/* Empty state */
.empty-state {
  padding: var(--space-8) var(--space-4);
  text-align: center;
}
.empty-icon { color: var(--text-muted); margin-bottom: var(--space-4); opacity: 0.4; }
.empty-title { color: var(--text-secondary); font-weight: 500; margin-bottom: var(--space-1); }
.empty-hint { color: var(--text-muted); font-size: var(--text-sm); }
.retry-btn {
  margin-top: var(--space-4);
  padding: var(--space-2) var(--space-5);
  background: var(--accent-gold);
  color: var(--accent-ink);
  border: none;
  border-radius: var(--border-radius-sm);
  font-weight: 600;
  cursor: pointer;
}
.retry-btn:hover { filter: brightness(1.1); }
.inline-link {
  background: none;
  border: none;
  color: var(--accent-blue);
  cursor: pointer;
  font: inherit;
  text-decoration: underline;
}

.back-to-top {
  position: sticky; bottom: 20px;
  display: block; width: fit-content;
  margin: var(--space-3) auto 0;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: 20px; color: var(--text-muted);
  padding: 6px 16px; font-size: var(--text-xs); cursor: pointer; white-space: nowrap;
  z-index: 5; opacity: 0.65; transition: opacity 0.2s, background 0.2s, color 0.2s;
  box-shadow: 0 2px 8px rgba(0,0,0,0.3);
}
.back-to-top:hover {
  opacity: 1; background: var(--accent-blue, #5b8dd9); color: white;
  border-color: var(--accent-blue, #5b8dd9);
}

/* ── Tablet ── */
@media (min-width: 768px) and (max-width: 1023px) {
  .compendium-page {
    padding: var(--space-3);
  }
}

/* ── Mobile ── */
@media (max-width: 767px) {
  .compendium-page {
    padding: var(--space-2);
  }

  .page-header h1 {
    font-size: var(--text-lg);
  }

  .filter-bar {
    gap: var(--space-1);
  }

  .filter-bar button {
    font-size: var(--text-xs);
    padding: var(--space-1) var(--space-2);
    min-height: 36px;
  }

  .active-filters {
    gap: var(--space-1);
  }
}
.glossary-primer-link {
  display: block;
  margin-top: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-left: 3px solid var(--accent-gold);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  text-decoration: none;
}
.glossary-primer-link strong { color: var(--accent-gold); }
.glossary-primer-link:hover { color: var(--text-primary); text-decoration: none; }
</style>
