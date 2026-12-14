<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted, computed, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { parseCompendiumMonster } from '../utils/compendiumMonster.js';
import { checkMonsterMath, fmtDelta } from '../utils/monsterMathCheck.js';
import { provenanceFor } from '../data/dataProvenance.js';

import { copyText as copyToClipboard } from '../utils/clipboard.js';
// 0.8.351: utils/clipboard — a failed copy is a toast, never an unhandled rejection.
function copyLink() { void copyToClipboard(window.location.href, { success: 'Link copied.' }); }
import { api, type EntryDetail, type RelatedEntry } from '../api/client.js';
import { useAnalytics } from '../composables/useAnalytics.js';
import { setPageMeta, metaDescription } from '../composables/usePageMeta.js';
import { siteName } from '../site.js';
import { useAuthStore } from '../stores/auth.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { loadBrowseContext, saveBrowseContext, type BrowseContext } from '../utils/browseContext.js';
import { applyKeywordHighlights } from '../utils/keywordHighlight.js';
import { copyEntryText } from '../utils/entryClipboard.js';
import { usePins } from '../composables/usePins.js';
import { useWishlist } from '../composables/useWishlist.js';
import { useMonsterExport } from '../composables/useMonsterExport.js';
import CollectionMenu from '../components/CollectionMenu.vue';
import MonsterStatBlock from '../components/monster/MonsterStatBlock.vue';
import CompanionStatBlock from '../components/compendium/CompanionStatBlock.vue';
import { parseCompanionBlock, companionBlockToText } from '../utils/companionBlock.js';
import {
  buildLinkIndex, linkDescription, isPlainTextDescription,
} from '../utils/entryTextLinks.js';
import { orderedPowerStatLines, withStoredOrder } from '../components/powercards/types.js';
import GrantedContent from '../components/common/GrantedContent.vue';
import HomebrewOverrideModal from '../components/homebrew/HomebrewOverrideModal.vue';
import { fixRunOnText } from '../utils/textFix.js';
import { grantedByFor } from '../utils/grantedBy.js';
import { pushRecentEntry } from '../utils/recentEntries.js';
import { safeHtml } from '../utils/safeHtml.js';

const { isPinned, toggle } = usePins();

// Pre-MM3 monster blocks (Dungeon-era flat format: p.flavor lines, no
// bodytable) render normalized through the shared statblock component,
// with the original printed text one toggle away (a user's Orc
// Archer vs Orc Freak report — data stays faithful, display evens out).
const showOriginalStatblock = ref(false);
const legacyMonster = computed(() => {
  const e = entry.value;
  if (!e || e.category !== 'monster' || !e.description) return null;
  if (/class=["']?bodytable/i.test(e.description)) return null;   // already MM3
  if (!/<h1 class=["']?monster/i.test(e.description)) return null;
  try {
    const m = parseCompendiumMonster({
      id: e.id, internalId: (e as { internalId?: string }).internalId,
      name: e.name, level: e.level, fields: e.fields, description: e.description,
    });
    // Parse must yield real substance or the original text stays primary.
    if (!m || (!m.hp && !(m.powers ?? []).length)) return null;
    return m;
  } catch { return null; }
});

// Companion / summoned-creature blocks (Discord #site-help): the
// export carries CR line breaks, HTML collapses a bare CR to a space, and
// "Air Archon Grunt" came out as one paragraph on a phone. Parsed into
// sections where the grammar holds; anything the parser can't vouch for
// keeps rendering as the original text.
const STATBLOCK_TEXT_CATEGORIES = new Set(['companion', 'familiar']);
const companionBlock = computed(() => {
  const e = entry.value;
  if (!e || !STATBLOCK_TEXT_CATEGORIES.has(e.category)) return null;
  try {
    return parseCompanionBlock(e.name, e.description);
  } catch {
    return null;
  }
});

const { trackCompendiumEntryView } = useAnalytics();
const auth = useAuthStore();

const route = useRoute();
const router = useRouter();
const entry = ref<EntryDetail | null>(null);
/** Focus lands on the title once an entry loads (a11y audit #7) — screen
 *  readers otherwise stayed wherever focus was before navigation. */
const titleEl = ref<HTMLElement | null>(null);

// Copy-as-text (corpus ask: people screenshot statblocks for notes/chat)
const copied = ref(false);
async function copyStatblock() {
  if (!entry.value) return;
  // A companion block that parsed copies as the STRUCTURED text — the raw
  // description is the CR-separated run-on that started all this.
  const ok = companionBlock.value
    ? await copyText(companionBlockToText(companionBlock.value))
    : await copyEntryText(entry.value);
  if (ok) {
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1500);
  }
}

async function copyText(text: string): Promise<boolean> {
  return copyToClipboard(text);
}
const relationships = ref<RelatedEntry[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);

// Bug #11: equippable categories show an "Add to Character" button that
// deep-links into the builder. Powers/feats/classes etc. are NOT equippable.
const EQUIPPABLE_CATEGORIES = new Set(['weapon', 'armor', 'gear', 'item', 'magic-item']);
const canAddToBuilder = computed(() =>
  entry.value && EQUIPPABLE_CATEGORIES.has(entry.value.category),
);
function addToBuilder() {
  if (!entry.value) return;
  router.push({ path: '/builder', query: { addEquip: entry.value.id } });
}

// Wishlist (roadmap A3): players wish for items; the DM's campaign dashboard aggregates the party's lists for
// treasure planning. 0.8.363 (KEHaSnwt): the shared list (composables/useWishlist) — its own gift glyph, the
// same state as the compendium rows' button and the Wishlist drawer.
const wishlist = useWishlist();
const wishlisted = computed(() => !!entry.value && wishlist.isWishlisted(entry.value.id));
const wishBusy = computed(() => !!entry.value && wishlist.busy.value.has(entry.value.id));
async function toggleWishlist(): Promise<void> {
  if (!entry.value) return;
  await wishlist.toggle({
    id: entry.value.id,
    internalId: entry.value.internalId ?? entry.value.id,
    name: entry.value.name,
    category: entry.value.category,
    level: entry.value.level ?? null,
    goldCost: entry.value.goldCost ?? null,
  });
}

// Feats: hand off to the builder's Feats step with the search prefilled —
// the step's own prereq checking decides eligibility. Only offered while
// a character is actually in progress this session (warm builder store).
const v3Store = useBuilderV3Store();
const canAddFeat = computed(() =>
  entry.value?.category === 'feat' && !!v3Store.classInternalId);
function addFeatToBuilder() {
  if (!entry.value) return;
  router.push({ path: '/builder/feats', query: { featSearch: entry.value.name } });
}

// Monsters open in the Monster Builder pre-filled — "search for something
// and add it to the monster builder if you want to customize it" (tracker).
const isMonster = computed(() => entry.value?.category === 'monster');
const isPower = computed(() => entry.value?.category === 'power');

// MM3 math check (roadmap D5): parse the printed block, compare against
// the monster builder's formulas, and flag pre-MM3-era statistics. The
// print isn't "wrong" — it's earlier math; the panel says exactly that.
// Data provenance badge (roadmap D3): served data deviates from the raw
// CB export ONLY for curated, documented reasons — the badge says which.
const provenance = computed(() => provenanceFor(entry.value?.internalId));

/** The printed block read into the shared Monster shape — the math panel's input, and the Roll20 export's.
 *  Unlike `legacyMonster` this does NOT gate on the pre-MM3 dialect: the parser handles both, and only the
 *  RENDERING of an MM3 block prefers the original HTML. */
const parsedMonster = computed(() => {
  if (!isMonster.value || !entry.value) return null;
  try {
    return parseCompendiumMonster(entry.value as never);
  } catch {
    return null; // unparseable block → no claims, no export
  }
});

const mathCheck = computed(() => {
  const parsed = parsedMonster.value;
  if (!parsed) return null;
  try {
    return checkMonsterMath(parsed);
  } catch {
    return null; // unparseable block → no claims, no panel
  }
});

// Roll20 macros for a monster (a user, D&D Discord): one Ability per power plus the statblock as text.
const { copyLabel: monsterCopyLabel, copyRoll20Macros, downloadRoll20Macros } = useMonsterExport();
function openInMonsterBuilder() {
  if (!entry.value) return;
  router.push({ path: '/monster-builder', query: { compendium: entry.value.id } });
}
function addToEncounter() {
  if (!entry.value) return;
  router.push({ path: '/dm-tools/encounter-builder', query: { addMonster: entry.value.id } });
}

// Monster templates/themes deep-link into the builder with the panel
// preselected (?template= / ?theme=) — pick a starting monster, then apply.
const isBuilderContent = computed(() =>
  entry.value?.category === 'monster-template' || entry.value?.category === 'monster-theme');
function openBuilderContent() {
  const e = entry.value;
  if (!e) return;
  const builderId = (e as { fields?: { builderId?: string } }).fields?.builderId;
  if (!builderId) { router.push({ path: '/monster-builder' }); return; }
  const key = e.category === 'monster-template' ? 'template' : 'theme';
  router.push({ path: '/monster-builder', query: { [key]: builderId } });
}

// ── Subraces (race pages) ─────────────────────────────────────
// The Neverwinter/Dragon-magazine variants (Gold Dwarf, Moon Elf, Bozak
// Draconian…) live as subrace CHOICES on the base race, not standalone
// race entries — IWS lists them as races, so people searched our Race
// list and thought they were missing. Surface them here.
const subraces = ref<Array<{ name: string; entryId: string | null }>>([]);
async function loadSubraces(raceName: string): Promise<void> {
  subraces.value = [];
  try {
    const oUrl = `/api/interpreter/category-options/${encodeURIComponent(`${raceName} Subrace`)}?type=${encodeURIComponent('Racial Trait')}`;
    const res = await fetch(oUrl);
    if (!res.ok) return;
    const data = await res.json();
    const opts = (data.options ?? []).filter((o: { name: string }) => !/^Standard /.test(o.name));
    if (opts.length === 0) return;
    subraces.value = await Promise.all(opts.map(async (o: { internalId: string; name: string }) => {
      try {
        const r = await fetch(`/api/interpreter/resolve-id/${encodeURIComponent(o.internalId)}`);
        const d = r.ok ? await r.json() : { id: null };
        return { name: o.name, entryId: d.id ?? null };
      } catch { return { name: o.name, entryId: null }; }
    }));
  } catch { /* section is a bonus — page renders without it */ }
}

async function load(id: string) {
  loading.value = true;
  error.value = null;
  try {
    const data = await api.getEntry(id);
    entry.value = data.entry;
    relationships.value = data.relationships;
    if (data.entry.category === 'race') void loadSubraces(data.entry.name);
    else subraces.value = [];
    pushRecentEntry({ id: data.entry.id, name: data.entry.name, category: data.entry.category ?? null });
    trackCompendiumEntryView(data.entry.category ?? 'unknown');
    // Per-entry SEO: unique title + description + canonical (every entry
    // shared one generic title before — invisible to search).
    const e = data.entry;
    const catLabel = String(e.category ?? '').split('-')
      .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    setPageMeta({
      title: `${e.name} — D&D 4e ${catLabel} | ${siteName()}`,
      description: metaDescription(
        e.displayText || e.flavor || e.shortDescription,
        `${e.name}: D&D 4th Edition ${catLabel.toLowerCase()} — full rules text, source, and related entries on ${siteName()}.`),
      canonicalPath: `/entry/${e.id}`,
    });
  } catch (e: any) {
    error.value = e.status === 404 ? 'Entry not found.' : 'Failed to load entry.';
  } finally {
    loading.value = false;
    void nextTick(() => titleEl.value?.focus());
  }
}

onMounted(() => load(route.params.id as string));
watch(() => route.params.id, (id) => { if (id) load(id as string); });

// ── Browse loop: prev/next through the filtered result set ──────────────
// Context is written by the compendium list on card click. Only shown when
// this entry is actually part of that set (direct links show no bar).
const browseCtx = ref<BrowseContext | null>(null);
onMounted(() => { browseCtx.value = loadBrowseContext(); });

// Search-term highlighting (parity with the split-pane modal — 
// mobile opens entries as this page and got no highlights). The query rides
// in on the browse context written by the compendium list. Root-level ref
// with nav/controls excluded so only rules text lights up.
const bodyEl = ref<HTMLElement | null>(null);
watch([entry, browseCtx], async () => {
  const q = browseCtx.value?.highlightQuery ?? '';
  if (!entry.value || !q) return;
  await nextTick();
  if (bodyEl.value) {
    applyKeywordHighlights(bodyEl.value, q, {
      excludeSelector: '.browse-bar, .breadcrumb, button, nav, .hub-banner, h1',
    });
  }
});

const browseIdx = computed(() => {
  const ctx = browseCtx.value;
  if (!ctx) return -1;
  return ctx.ids.indexOf(route.params.id as string);
});
const hasBrowseBar = computed(() => browseIdx.value >= 0);
const hasPrev = computed(() => browseIdx.value > 0);
const hasNext = computed(() => {
  const ctx = browseCtx.value;
  return !!ctx && (browseIdx.value < ctx.ids.length - 1 || !!ctx.cursor);
});
const browseLoading = ref(false);

function goPrev() {
  if (!hasPrev.value || !browseCtx.value) return;
  // replace, not push — Back always returns to the LIST, not a chain of
  // every entry stepped through.
  router.replace(`/entry/${browseCtx.value.ids[browseIdx.value - 1]}`);
}

async function goNext() {
  const ctx = browseCtx.value;
  if (!ctx || !hasNext.value || browseLoading.value) return;
  let idx = browseIdx.value;
  if (idx >= ctx.ids.length - 1) {
    // Stepped past the loaded pages — fetch the next one with the same
    // filters the list used, and extend the shared context.
    browseLoading.value = true;
    try {
      const data = await api.getEntries({ ...ctx.body, cursor: ctx.cursor });
      ctx.ids.push(...data.items.map(i => i.id));
      ctx.cursor = data.cursor;
      saveBrowseContext(ctx);
    } catch {
      return; // network hiccup — stay put, button stays enabled for retry
    } finally {
      browseLoading.value = false;
    }
    if (idx >= ctx.ids.length - 1) return; // nothing new arrived
  }
  router.replace(`/entry/${ctx.ids[idx + 1]}`);
}

function onBrowseKeydown(e: KeyboardEvent) {
  if (!hasBrowseBar.value) return;
  const tag = (e.target as HTMLElement)?.tagName;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); goPrev(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); void goNext(); }
}
onMounted(() => document.addEventListener('keydown', onBrowseKeydown));
onUnmounted(() => document.removeEventListener('keydown', onBrowseKeydown));

// Group and sort relationships
const groupedRelationships = computed(() => {
  const groups: Record<string, RelatedEntry[]> = {};
  for (const rel of relationships.value) {
    const label = relLabel(rel.relationship, rel.direction);
    if (!groups[label]) groups[label] = [];
    groups[label].push(rel);
  }
  // Sort groups by the order array
  const sorted: [string, RelatedEntry[]][] = [];
  for (const [label, rels] of Object.entries(groups)) {
    sorted.push([label, rels]);
  }
  return sorted;
});

const hasRelationships = computed(() => relationships.value.length > 0);

// ── Personal overrides (#homebrew-workshop) ───────
// "a personal over-ride of ones the compendium has … adjustments to classes
// like adding a feature to the Warlord … a full rewrite of the Monk class".
// The .part importer already made REPLACE and APPEND overlays; these two
// actions are the same thing without the XML. Needs an internal id — the
// overlay layer indexes on it — and a signed-in user to own the pack.
const overrideMode = ref<'replace' | 'append' | null>(null);
const canOverride = computed(() =>
  !!auth.currentUser && !!entry.value?.internalId && entry.value.category !== 'monster');

// ── Options this entry hands you, and links in its own text ──
// (Discord #site-help): the Fey Beast Tamer Starting Feature says
// "Choose one of the following creatures: blink dog, displacer beast, fey
// panther, or young owlbear" with nothing to click. Two halves: the options
// listed structurally right under the text, and the phrases in the text
// linked — but ONLY to entries this entry is already related to. A
// corpus-wide name scan put wrong links everywhere last time.

/** Grants and choice options, capped so a class's 40 features stay in Related. */
const MAX_INLINE_OPTIONS = 12;
const inlineOptions = computed(() => {
  const rels = relationships.value.filter(r =>
    (r.relationship === 'grants' && r.direction === 'from')
    || (r.relationship === 'class_feature_of' && r.direction === 'to'));
  // De-dup by id (a feature can arrive on both edges).
  const seen = new Set<string>();
  const out = rels.map(r => r.entry).filter(e => {
    if (!e?.id || seen.has(e.id)) return false;
    seen.add(e.id);
    return true;
  });
  return out.length > 0 && out.length <= MAX_INLINE_OPTIONS ? out : [];
});

const linkIndex = computed(() =>
  buildLinkIndex(relationships.value.map(r => r.entry), entry.value?.id, entry.value?.name));

/** Plain-text descriptions render as linked paragraphs; markup keeps v-html. */
const linkedDescription = computed(() => {
  const e = entry.value;
  if (!e || companionBlock.value || legacyMonster.value) return null;
  if (!isPlainTextDescription(e.description)) return null;
  const paras = linkDescription(e.description, linkIndex.value);
  return paras.length > 0 ? paras : null;
});

/** "Granted by …" — a pact spell or racial power is handed to you, not picked
 *  (see utils/grantedBy for why both edges are needed). */
const grantedBy = computed(() => grantedByFor(entry.value?.category, relationships.value, entry.value?.name));

function relLabel(rel: string, dir: string): string {
  const m: Record<string, string> = {
    'grants:from': 'Grants', 'grants:to': 'Granted by',
    'belongs_to:from': 'Belongs to', 'belongs_to:to': 'Contains',
    'class_feature_of:from': 'Feature of', 'class_feature_of:to': 'Class Features',
    'racial_trait_of:from': 'Trait of', 'racial_trait_of:to': 'Racial Traits',
    'part_of_set:from': 'Part of set', 'part_of_set:to': 'Set items',
    'augments:from': 'Augments', 'augments:to': 'Augmented by',
  };
  return m[`${rel}:${dir}`] || rel;
}

function catLabel(cat: string): string {
  const m: Record<string, string> = {
    power: 'Power', feat: 'Feat', item: 'Item', class: 'Class', race: 'Race',
    monster: 'Monster', trap: 'Trap', glossary: 'Glossary', weapon: 'Weapon',
    armor: 'Armor', ritual: 'Ritual', deity: 'Deity', background: 'Background',
    companion: 'Companion', familiar: 'Familiar', theme: 'Theme',
    'paragon-path': 'Paragon Path', 'epic-destiny': 'Epic Destiny',
    'class-feature': 'Feature', 'racial-trait': 'Trait',
    'monster-template': 'Monster Template', 'monster-theme': 'Monster Theme',
    disease: 'Disease', poison: 'Poison', gear: 'Gear',
    'trait-package': 'Trait Package', 'pseudo-class': 'Pseudo Class',
    'item-set': 'Item Set', domain: 'Domain', skill: 'Skill',
  };
  return m[cat] || cat;
}

function tierClass(t: string | null) { return t ? `tier-${t}` : ''; }
function usageClass(u: string | null) {
  if (!u) return 'chip';
  if (u.startsWith('At-Will')) return 'chip chip--green';
  if (u.startsWith('Encounter')) return 'chip chip--red';
  if (u.startsWith('Daily')) return 'chip chip--daily';
  return 'chip';
}

function goBack() {
  if (window.history.length > 1) router.back();
  else router.push(entry.value ? `/compendium/${entry.value.category}` : '/compendium');
}

// Filtered fields: hide empty/internal ones
const displayFields = computed(() => {
  if (!entry.value) return [];
  const skip = new Set(['Level', 'Short Description', 'Tier', 'Power Usage', 'Power Type',
    'Action Type', 'Attack Type', 'Keywords', 'Keyword', 'Class', 'Display', 'Gold',
    'Rarity', 'Magic Item Type', 'Item Slot', 'Name', 'ID', 'SourceBook',
    'CombatRole', 'GroupRole', 'Size', 'CreatureType']);
  // Values that are nothing but internal id lists (paragon paths carry
  // "Powers: ID_FMP_POWER_6965,…") read as errors to users (
  // Discord 2026-07-29) — the Related section already shows these resolved.
  const isInternalIdList = (v: unknown) =>
    typeof v === 'string' && /^\s*ID_[A-Z0-9_]+(\s*,\s*ID_[A-Z0-9_]+)*\s*$/.test(v);
  // Powers get BOOK-ordered, labeled stat lines. Alphabetical key order put
  // the leading-space keys (augment overrides / secondary attacks) FIRST
  // and indistinguishable from the base lines — Brutal Barrage read as two
  // scrambled Attack/Hit pairs.
  if (entry.value.category === 'power') {
    return orderedPowerStatLines(withStoredOrder(entry.value.fields, entry.value.fieldOrder))
      .filter(ln => !skip.has(ln.key.trim()) && !isInternalIdList(ln.text))
      .map(ln => [ln.label, ln.text] as [string, string]);
  }
  return Object.entries(entry.value.fields)
    .filter(([k, v]) => v && !skip.has(k) && !isInternalIdList(v))
    // Fused subheadings ("Living the DestinyAlthough…") get their lost
    // paragraph breaks back (a user's ED audit).
    .map(([k, v]) => [k, fixRunOnText(v)] as [string, string])
    .sort(([a], [b]) => a.localeCompare(b));
});

// Same leak in the Rules dump: "Grant: ID_FMP_… (Power);" lines duplicate
// the resolved Grants list below — strip them; hide the section if that
// was all it said.
const displayRules = computed(() => {
  const t = entry.value?.rulesText;
  if (!t) return '';
  return t.replace(/Grant:\s*ID_[A-Z0-9_]+\s*(\([^)]*\))?\s*;?\s*/g, '').trim();
});
</script>

<template>
  <div ref="bodyEl" class="detail-page">
    <!-- Loading skeleton -->
    <div v-if="loading" class="detail-skeleton">
      <div class="skeleton-line" style="width:30%;height:16px;margin-bottom:12px"></div>
      <div class="skeleton-line" style="width:60%;height:28px;margin-bottom:8px"></div>
      <div class="skeleton-line" style="width:45%;height:14px;margin-bottom:20px"></div>
      <div class="skeleton-line" style="width:100%;height:200px"></div>
    </div>

    <!-- Error -->
    <div v-else-if="error" class="error-state">
      <p>{{ error }}</p>
      <button class="back-btn" @click="goBack">Go back</button>
    </div>

    <template v-else-if="entry">
      <!-- Browse loop: step through the filtered result set (←/→ too) -->
      <nav v-if="hasBrowseBar && browseCtx" class="browse-bar" aria-label="Browse results">
        <button class="browse-btn" :disabled="!hasPrev" @click="goPrev" aria-label="Previous result">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M9 2L4 7l5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
          Prev
        </button>
        <router-link :to="browseCtx.listPath" class="browse-pos" title="Back to your filtered list">
          {{ browseIdx + 1 }} of {{ browseCtx.total.toLocaleString() }}
        </router-link>
        <button class="browse-btn" :disabled="!hasNext || browseLoading" @click="goNext" aria-label="Next result">
          Next
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M5 2l5 5-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
      </nav>

      <!-- Breadcrumb -->
      <nav class="breadcrumb">
        <router-link to="/compendium">Compendium</router-link>
        <span class="breadcrumb-sep">/</span>
        <router-link :to="`/compendium/${entry.category}`">{{ catLabel(entry.category) }}</router-link>
        <span class="breadcrumb-sep">/</span>
        <span class="breadcrumb-current">{{ entry.name }}</span>
      </nav>

      <!-- Classes have a hub: the one-page overview with every power -->
      <router-link
        v-if="entry.category === 'class' && !entry.isHomebrew"
        :to="`/class/${entry.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`"
        class="hub-banner"
      >
        View the full {{ entry.name }} class hub — every power by level, paragon paths, and feats →
      </router-link>

      <!-- Header card -->
      <header class="detail-header">
        <!-- Update 2 (D4): the name is the heading; its tools sit beside it in one row. (They were inside the <h1>: a
             screen reader read four buttons as the entry's title, and on a narrow screen they fell one under the
             other.) -->
        <div class="detail-titlebar">
          <h1 ref="titleEl" class="detail-name entry-title" tabindex="-1">{{ entry.name }}</h1>
          <div class="detail-tools">
            <button
              class="detail-pin"
              :class="{ 'detail-pin--on': isPinned(entry.id) }"
              :aria-pressed="isPinned(entry.id)"
              :aria-label="isPinned(entry.id) ? 'Unpin from shortlist' : 'Pin to shortlist'"
              :title="isPinned(entry.id) ? 'Unpin' : 'Pin to your shortlist'"
              @click="toggle(entry)"
            ><UiGlyph name="star" :size="17" /></button>
            <button
              class="detail-pin"
              :title="copied ? 'Copied!' : 'Copy statblock as text'"
              :aria-label="'Copy statblock as text'"
              @click="copyStatblock"
            ><UiGlyph :name="copied ? 'check' : 'copy'" :size="17" /></button>
            <CollectionMenu :entry="{ id: entry.id, name: entry.name, category: entry.category ?? 'other', level: entry.level }" />
            <router-link
              class="detail-pin"
              :to="{ path: '/print/statblocks', query: { ids: entry.id } }"
              :title="entry.category === 'monster' ? 'Print statblock' : 'Print entry'"
              aria-label="Print"
            ><UiGlyph name="printer" :size="17" /></router-link>
          </div>
        </div>

        <div class="detail-chips">
          <span class="chip chip--gold">{{ catLabel(entry.category) }}</span>
          <span v-if="entry.level !== null" class="chip" :class="tierClass(entry.tier)">Lvl {{ entry.level }}</span>
          <span v-if="entry.tier" class="chip" :class="tierClass(entry.tier)">{{ entry.tier }}</span>
          <span v-if="entry.powerUsage" :class="usageClass(entry.powerUsage)">{{ entry.powerUsage }}</span>
          <span v-if="entry.attackType" class="chip">{{ entry.attackType }}</span>
          <span v-if="entry.rarity" class="chip">{{ entry.rarity }}</span>
          <span v-if="entry.magicItemType" class="chip">{{ entry.magicItemType }}</span>
          <span v-if="entry.itemSlot" class="chip">{{ entry.itemSlot }}</span>
          <span v-if="entry.goldCost" class="chip chip--gold">{{ entry.goldCost.toLocaleString() }} gp</span>
        </div>

        <p v-if="entry.displayText" class="detail-subtitle">{{ entry.displayText }}</p>

        <!-- A pact spell or racial power is GRANTED, not picked — the card
             read like a level-1 choice without this line. -->
        <p v-if="grantedBy" class="detail-granted-by">
          Granted by
          <template v-for="(f, i) in grantedBy.features" :key="f.id">
            <span v-if="i > 0">{{ i === grantedBy.features.length - 1 ? ' and ' : ', ' }}</span>
            <router-link :to="{ name: 'entry-detail', params: { id: f.id } }">{{ f.name }}</router-link>
          </template>
          <template v-if="grantedBy.owner"> — {{ grantedBy.owner }} {{ grantedBy.noun }}.</template>
          <template v-else> — {{ grantedBy.features.length > 1 ? '' : 'a ' }}{{ grantedBy.noun }}.</template>
        </p>

        <div v-if="entry.attackTypeDetail && entry.attackTypeDetail !== entry.attackType" class="detail-attack-info">
          {{ entry.attackTypeDetail }}
        </div>

        <!-- Bug #11: equippable categories get an "Add to Character" deep-link
             into the builder. Hidden when not equippable; sign-in nudge when
             not authenticated (the builder requires save). -->
        <div v-if="canAddToBuilder" class="detail-actions">
          <button
            v-if="auth.isSignedIn"
            class="add-to-builder-btn"
            @click="addToBuilder"
            :title="`Add ${entry.name} to your active character`"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
            Add to Character
          </button>
          <button
            v-else
            class="add-to-builder-btn add-to-builder-btn--disabled"
            @click="auth.openAuthModal()"
            title="Sign in to add to your character"
          >Sign in to add to character</button>
          <button
            v-if="auth.isSignedIn"
            class="add-to-builder-btn"
            :class="{ 'wish-btn--on': wishlisted }"
            :disabled="wishBusy"
            :aria-pressed="wishlisted"
            :title="wishlisted ? 'On your wishlist: your DM can see the party\'s lists. Click to take it off' : 'Add to your wishlist: your DM sees the party\'s lists when planning treasure'"
            @click="toggleWishlist"
          >
            <UiGlyph name="gift" /> {{ wishlisted ? 'On wishlist' : 'Wishlist' }}
          </button>
        </div>

        <!-- Feats: jump to the builder's Feats step with this feat searched
             (its prereq engine is the eligibility authority). Only shown
             while a character build is in progress. -->
        <div v-if="canAddFeat" class="detail-actions">
          <button
            class="add-to-builder-btn"
            :title="`Open the Feats step with ${entry.name} ready to take`"
            @click="addFeatToBuilder"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
            Add to current character
          </button>
        </div>

        <!-- Data provenance (D3): honest badges only — every note traces
             to a documented erratum or a book-checked correction. -->
        <div v-if="provenance" class="provenance" :class="`provenance--${provenance.kind}`">
          <div class="provenance-head">
            {{ provenance.kind === 'errata' ? '✓ Reflects official errata' : '✎ Corrected from the original data export' }}
          </div>
          <p class="provenance-note">{{ provenance.note }}</p>
          <p class="provenance-src">{{ provenance.source }}</p>
        </div>

        <!-- MM3 math check (D5): early-4e blocks ran tougher-but-weaker
             than the 2010 revision the site's tools use. Findings only on
             clear deviations; quiet when the block matches. -->
        <div v-if="mathCheck && mathCheck.findings.length > 0" class="math-check" :class="{ 'math-check--flag': mathCheck.likelyPreMM3 }">
          <div class="math-check-head">
            <UiGlyph name="scale" /> {{ mathCheck.likelyPreMM3 ? 'Differs from modern monster math' : 'Math check' }}
          </div>
          <p class="math-check-sub">
            {{ mathCheck.likelyPreMM3
              ? 'This block does not match the revised 2010 (MM3) guidelines used by the Monster Builder — common for early printings. As printed, it may play noticeably tougher or softer than modern monsters of its level.'
              : 'One stat sits outside the modern guidelines — worth a look, might be deliberate.' }}
          </p>
          <ul class="math-check-list">
            <li v-for="f in mathCheck.findings" :key="f.stat">
              <b>{{ f.stat }}</b>: {{ f.actual }} printed · {{ f.expected }} by modern math ({{ fmtDelta(f.delta) }})
            </li>
          </ul>
          <p class="math-check-sub">Open it in the Monster Builder below to make a modernized copy — the printed entry stays untouched.</p>
        </div>

        <!-- Personal overrides: clone into a pack as a REPLACE
             overlay, or hang an APPEND on top. Own view only. -->
        <div v-if="canOverride" class="detail-actions detail-actions--homebrew">
          <!-- Update 2 (D4): quiet buttons — they were the two loudest things on every entry, above its own text. -->
          <span class="detail-hb-label">Homebrew</span>
          <button
            class="btn btn--secondary btn--sm"
            :title="`Copy ${entry.name} into one of your homebrew packs and edit your own version — yours replaces the official one for your characters only`"
            @click="overrideMode = 'replace'"
          ><UiGlyph name="copy" /> Override in my pack…</button>
          <button
            class="btn btn--secondary btn--sm"
            :title="`Add something to ${entry.name} — a class feature, a bonus — while the official entry stays as it is`"
            @click="overrideMode = 'append'"
          ><UiGlyph name="plus" /> Add to this entry…</button>
        </div>

        <!-- Monsters: customize a pre-built statblock instead of starting
             from scratch. Works signed-out (saving needs sign-in later). -->
        <div v-if="isMonster" class="detail-actions">
          <button
            class="add-to-builder-btn"
            @click="openInMonsterBuilder"
            :title="`Open ${entry.name} in the Monster Builder to customize`"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>
            </svg>
            Open in Monster Builder
          </button>
          <button
            class="add-to-builder-btn"
            @click="addToEncounter"
            :title="`Add ${entry.name} to the encounter you're building in DM Prep Tools`"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14"/>
            </svg>
            Add to Encounter
          </button>
          <!-- Roll20 macros (a user, D&D Discord): "I have a DM that'd love that. They spend so long
               having to program everything." One Ability per power, statblock text for Bio & Info.
               Only offered when the printed block actually parsed — no empty export. -->
          <button
            v-if="parsedMonster"
            class="add-to-builder-btn"
            @click="copyRoll20Macros(parsedMonster)"
            :title="`Copy ${entry.name} as Roll20 chat macros plus a stat block for the Bio & Info tab (free games — no API script)`"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="9" y="9" width="11" height="11" rx="2"/>
              <path d="M5 15V5a2 2 0 0 1 2-2h10"/>
            </svg>
            {{ monsterCopyLabel() }}
          </button>
          <button
            v-if="parsedMonster"
            class="add-to-builder-btn"
            @click="downloadRoll20Macros(parsedMonster)"
            title="Download the same macros as a text file (use this if your browser blocks the clipboard)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>
            </svg>
            Download
          </button>
        </div>

        <!-- Powers: straight into the Card Studio with this power on the
             board (skeptic gauntlet: power pages were dead ends while the
             character→cards path existed). Works signed out. -->
        <div v-if="isPower" class="detail-actions">
          <router-link
            class="add-to-builder-btn"
            :to="`/power-cards?addPower=${encodeURIComponent(entry.id)}`"
            :title="`Open the Power Card Studio with ${entry.name} as a print-ready card`"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="4" y="3" width="13" height="18" rx="2"/>
              <path d="M20 7v13a1 1 0 0 1-1 1h-9"/>
            </svg>
            Make a card
          </router-link>
        </div>

        <!-- Monster templates/themes: open the builder with this template or
             theme preselected in the sidebar panel. -->
        <div v-if="isBuilderContent" class="detail-actions">
          <button
            class="add-to-builder-btn"
            @click="openBuilderContent"
            :title="`Open the Monster Builder with ${entry.name} preselected — pick a monster, preview, apply`"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>
            </svg>
            Apply in Monster Builder
          </button>
        </div>
      </header>

      <hr class="gold-rule" aria-hidden="true" />

      <!-- Keywords -->
      <div v-if="entry.keywords?.length" class="detail-keywords">
        <span v-for="kw in entry.keywords" :key="kw" class="chip chip--blue">{{ kw }}</span>
      </div>

      <!-- Flavor -->
      <blockquote v-if="entry.flavor" class="detail-flavor">{{ entry.flavor }}</blockquote>

      <!-- Prerequisites -->
      <section v-if="entry.printPrereqs" class="detail-section">
        <h2 class="section-heading">Prerequisites</h2>
        <p class="detail-prereqs">{{ entry.printPrereqs }}</p>
      </section>

      <!-- Fields -->
      <section v-if="displayFields.length > 0" class="detail-section">
        <h2 class="section-heading">Details</h2>
        <dl class="detail-fields">
          <template v-for="[key, value] in displayFields" :key="key">
            <dt>{{ key }}</dt>
            <dd>{{ value }}</dd>
          </template>
        </dl>
      </section>

      <!-- HTML Content (for iws-sourced DM entries) -->
      <section v-if="entry.description" class="detail-section">
        <h2 class="section-heading">Content</h2>
        <template v-if="legacyMonster && !showOriginalStatblock">
          <MonsterStatBlock :monster="legacyMonster" />
          <button class="legacy-toggle" @click="showOriginalStatblock = true">View original printed text</button>
        </template>
        <template v-else-if="legacyMonster">
          <div class="detail-content" v-html="safeHtml(entry.description)"></div>
          <button class="legacy-toggle" @click="showOriginalStatblock = false">View normalized statblock</button>
        </template>
        <template v-else-if="companionBlock && !showOriginalStatblock">
          <CompanionStatBlock :block="companionBlock" />
          <button class="legacy-toggle" @click="showOriginalStatblock = true">View original printed text</button>
        </template>
        <template v-else-if="companionBlock">
          <pre class="detail-raw-text">{{ entry.description }}</pre>
          <button class="legacy-toggle" @click="showOriginalStatblock = false">View normalized statblock</button>
        </template>
        <template v-else-if="linkedDescription">
          <div class="detail-content">
            <p v-for="(para, pi) in linkedDescription" :key="'para' + pi" class="detail-para">
              <template v-for="(seg, si) in para" :key="'seg' + pi + '-' + si">
                <router-link
                  v-if="seg.target"
                  :to="{ name: 'entry-detail', params: { id: seg.target.id } }"
                  class="text-entry-link"
                  :title="seg.target.name"
                >{{ seg.text }}</router-link>
                <template v-else>{{ seg.text }}</template>
              </template>
            </p>
          </div>
        </template>
        <div v-else class="detail-content" v-html="safeHtml(entry.description)"></div>

        <!-- The options the text is asking you to choose between, as links
             even when the wording doesn't match an entry name. -->
        <div v-if="inlineOptions.length > 0" class="entry-options">
          <span class="entry-options-label">Options &amp; grants</span>
          <router-link
            v-for="opt in inlineOptions"
            :key="opt.id"
            :to="{ name: 'entry-detail', params: { id: opt.id } }"
            class="entry-option"
          >{{ opt.name }}</router-link>
        </div>
      </section>

      <!-- Subraces & variants (race pages): the Neverwinter/Dragon variant
           options pickable in the builder's race step -->
      <section v-if="subraces.length > 0" class="detail-section">
        <h2 class="section-heading">Subraces &amp; Variants</h2>
        <p class="subrace-hint">Pickable in the builder after choosing this race — each swaps specific racial traits for its own.</p>
        <ul class="subrace-list">
          <li v-for="s in subraces" :key="s.name">
            <router-link v-if="s.entryId" :to="{ name: 'entry-detail', params: { id: s.entryId } }">{{ s.name }}</router-link>
            <span v-else>{{ s.name }}</span>
          </li>
        </ul>
      </section>

      <!-- Granted features & powers, inline (paths/destinies/themes) -->
      <GrantedContent :entry-id="entry.id" :category="entry.category" />

      <!-- Rules -->
      <section v-if="displayRules" class="detail-section">
        <h2 class="section-heading">Rules</h2>
        <p class="detail-rules">{{ displayRules }}</p>
      </section>

      <!-- Source -->
      <div class="detail-source-bar">
        <span>{{ entry.sourceBook }}</span>
        <button class="copy-link-btn" @click="copyLink()" title="Copy link">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <rect x="4" y="4" width="8" height="8" rx="1.5" stroke="currentColor" stroke-width="1.3"/>
            <path d="M10 4V2.5A1.5 1.5 0 008.5 1H2.5A1.5 1.5 0 001 2.5v6A1.5 1.5 0 002.5 10H4" stroke="currentColor" stroke-width="1.3"/>
          </svg>
          Copy link
        </button>
      </div>

      <!-- Related entries -->
      <section v-if="hasRelationships" class="detail-section detail-related">
        <h2 class="section-heading">Related</h2>
        <div v-for="[label, rels] in groupedRelationships" :key="label" class="rel-group">
          <h3 class="rel-heading">{{ label }}</h3>
          <div class="rel-list">
            <router-link
              v-for="rel in rels.slice(0, 25)"
              :key="rel.entry.id"
              :to="{ name: 'entry-detail', params: { id: rel.entry.id } }"
              class="rel-item"
            >
              <span class="rel-name">{{ rel.entry.name }}</span>
              <span class="rel-meta">
                <span v-if="rel.entry.level !== null" class="rel-level" :class="tierClass(rel.entry.tier)">{{ rel.entry.level }}</span>
                <span class="chip">{{ catLabel(rel.entry.category) }}</span>
              </span>
            </router-link>
            <div v-if="rels.length > 25" class="rel-more">
              +{{ rels.length - 25 }} more
            </div>
          </div>
        </div>
      </section>
    </template>

    <HomebrewOverrideModal
      v-if="overrideMode && entry?.internalId"
      :kind="overrideMode"
      :entry-name="entry.name"
      :internal-id="entry.internalId"
      :category="catLabel(entry.category)"
      :description="entry.description"
      :flavor="entry.flavor"
      @close="overrideMode = null"
    />
  </div>
</template>

<style scoped>
/* Widened from 800px — on desktop monitors the old column left two-thirds
   of the screen empty ("formatted for a mobile screen"). */
.detail-page { max-width: 1080px; }
.detail-page :deep(mark.kw-hl) {
  background: rgba(255, 200, 80, 0.32);
  color: inherit;
  padding: 0 1px;
  border-radius: 2px;
}

/* Browse loop bar — sticky so Prev/Next stay under the thumb while
 * reading long entries. */
.browse-bar {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
  padding: var(--space-1) 0;
  background: var(--bg-primary);
}
.browse-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 4px 14px;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-family: inherit;
  cursor: pointer;
}
.browse-btn:hover:not(:disabled) { border-color: var(--accent-gold); color: var(--text-primary); }
.browse-btn:disabled { opacity: 0.35; cursor: default; }
.browse-pos {
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  color: var(--accent-gold);
  text-decoration: none;
}
.browse-pos:hover { text-decoration: underline; }
@media (pointer: coarse) {
  .browse-btn { min-height: 44px; padding: 6px 18px; }
}

.hub-banner {
  display: block;
  padding: var(--space-3) var(--space-4);
  margin-bottom: var(--space-3);
  background: color-mix(in srgb, var(--accent-gold) 8%, var(--bg-surface));
  border: 1px solid color-mix(in srgb, var(--accent-gold) 45%, transparent);
  border-radius: var(--border-radius);
  color: var(--accent-gold);
  font-size: var(--text-sm);
  font-weight: 600;
  text-decoration: none;
}
.hub-banner:hover {
  background: color-mix(in srgb, var(--accent-gold) 14%, var(--bg-surface));
  text-decoration: none;
}

.detail-titlebar { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--space-2) var(--space-3); margin-bottom: var(--space-2); }
.detail-titlebar .detail-name { flex: 1 1 auto; min-width: 0; margin-bottom: 0; }
/* The heading takes focus after a navigation (for a screen reader); it is not a control and shows no ring. */
.detail-name:focus { outline: none; }
.detail-tools { display: flex; align-items: center; gap: var(--space-1); flex: none; }
/* The collection button is its own component: here it wears the same box as its neighbours. */
.detail-tools :deep(.coll-trigger) {
  width: 36px; height: 36px; margin: 0;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  font-size: var(--text-lg);
}
.detail-tools :deep(.coll-trigger:hover) { border-color: var(--accent-gold); background: none; }
@media (pointer: coarse) { .detail-tools :deep(.coll-trigger) { width: 44px; height: 44px; } }
.detail-pin {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px;
  height: 36px;
  background: none;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-muted);
  font-size: var(--text-lg);
  cursor: pointer;
  transition: color var(--motion-base), border-color var(--motion-base), background var(--motion-base);
}
.detail-pin:hover { color: var(--accent-gold); border-color: var(--accent-gold); text-decoration: none; }
.detail-pin:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.detail-pin--on :deep(svg) { fill: currentColor; }
.detail-actions--homebrew { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.detail-hb-label { font-size: var(--text-xs); font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-muted); }
.detail-pin--on { color: var(--accent-gold); border-color: color-mix(in srgb, var(--accent-gold) 50%, transparent); }
@media (pointer: coarse) { .detail-pin { width: 44px; height: 44px; } }

/* Breadcrumb */
.breadcrumb {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin-bottom: var(--space-4);
  flex-wrap: wrap;
}
.breadcrumb a { color: var(--text-muted); }
.breadcrumb a:hover { color: var(--accent-blue); }
.breadcrumb-sep { opacity: 0.4; }
.breadcrumb-current { color: var(--text-secondary); }

/* Header */
.detail-header {
  margin-bottom: var(--space-4);
  padding-bottom: var(--space-4);
  border-bottom: 1px solid var(--border-subtle);
}

.detail-name {
  font-size: var(--text-2xl);
  font-weight: 700;
  margin-bottom: var(--space-2);
  line-height: 1.2;
}

.detail-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  margin-bottom: var(--space-2);
}

.detail-subtitle {
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.detail-attack-info {
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin-top: var(--space-1);
}
.detail-granted-by {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  margin-top: var(--space-1);
}
.detail-granted-by a { color: var(--accent-gold); text-decoration: none; }
.detail-granted-by a:hover { text-decoration: underline; }

/* Bug #11: "Add to Character" button */
.provenance {
  margin: 12px 0;
  padding: 10px 14px;
  border: 1px solid var(--border-primary);
  border-left: 3px solid var(--accent-green);
  border-radius: var(--border-radius);
  font-size: var(--text-sm);
}

.provenance--correction { border-left-color: var(--accent); }

.provenance-head { font-weight: 700; margin-bottom: 4px; }
.provenance-note { margin: 4px 0; color: var(--text-secondary); font-size: var(--text-sm); }
.provenance-src { margin: 2px 0 0; color: var(--text-muted, #888); font-size: var(--text-2xs); }

.math-check {
  margin: 12px 0;
  padding: 10px 14px;
  border: 1px solid var(--border-primary);
  border-left: 3px solid var(--text-muted, #888);
  border-radius: var(--border-radius);
  font-size: var(--text-sm);
}

.math-check--flag { border-left-color: var(--accent-amber); }

.math-check-head { font-weight: 700; margin-bottom: 4px; }

.math-check-sub { margin: 4px 0; color: var(--text-secondary); font-size: var(--text-xs); }

.math-check-list { margin: 6px 0; padding-left: 1.1rem; display: flex; flex-direction: column; gap: 2px; }

.detail-actions {
  margin-top: var(--space-3);
}

.wish-btn--on { color: var(--accent-blue); border-color: var(--accent-blue); }

.add-to-builder-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-4);
  min-height: 44px;
  background: var(--accent-gold);
  color: var(--accent-ink);
  border: none;
  border-radius: var(--border-radius);
  font-weight: 600;
  font-size: var(--text-sm);
  cursor: pointer;
  transition: filter 0.15s ease;
}
.add-to-builder-btn:hover { filter: brightness(1.1); }

.add-to-builder-btn--disabled {
  background: var(--bg-surface);
  color: var(--text-muted);
  border: 1px solid var(--border-primary);
}
.add-to-builder-btn--disabled:hover {
  filter: none;
  color: var(--text-primary);
  border-color: var(--accent-gold);
}

/* Keywords */
.detail-keywords {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  margin-bottom: var(--space-4);
}

/* Flavor */
.detail-flavor {
  border-left: 3px solid var(--accent-gold);
  padding: var(--space-2) var(--space-4);
  margin: 0 0 var(--space-5);
  color: var(--text-secondary);
  font-style: italic;
  font-size: var(--text-sm);
  line-height: 1.6;
}

/* Sections */
.detail-section { margin-bottom: var(--space-5); }

.subrace-hint {
  margin: 0 0 var(--space-2);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}
.subrace-list {
  margin: 0;
  padding-left: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.subrace-list a { color: var(--accent-gold, #c9a227); text-decoration: none; }
.subrace-list a:hover { text-decoration: underline; }

.section-heading {
  font-size: var(--text-2xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text-muted);
  margin-bottom: var(--space-2);
  padding-bottom: var(--space-1);
  border-bottom: 1px solid var(--border-subtle);
}

.detail-prereqs { font-size: var(--text-sm); color: var(--text-secondary); }

/* Fields grid */
.detail-fields {
  display: grid;
  /* Label column capped, not auto: divine boons carry power-card headings
     as field KEYS ("Utility Power (Illusion, Teleportation * Encounter)"),
     and an auto track sized to that label crushed every value column to
     one character on phones (Lolth's Fickle Favor). Long labels
     wrap instead. */
  /* NOTE: fit-content() is NOT a valid minmax() argument — wrapping it
     made the whole declaration invalid and the grid collapsed to one
     column (verify pass). Bare fit-content() track is correct. */
  grid-template-columns: fit-content(min(16rem, 45%)) 1fr;
  gap: var(--space-1) var(--space-4);
  font-size: var(--text-sm);
}
.detail-fields dt { color: var(--text-muted); font-weight: 500; overflow-wrap: break-word; min-width: 0; }
.detail-fields dd { color: var(--text-primary); word-break: break-word; white-space: pre-line; }

/* HTML content */
.legacy-toggle {
  margin-top: 8px;
  background: none;
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-xs);
  padding: 4px 10px;
  cursor: pointer;
}
.legacy-toggle:hover { border-color: var(--accent-gold); }

/* Plain-text descriptions: paragraphs the CR separators asked for, and
   in-text links to the entries this entry actually relates to. */
.detail-para { margin: 0 0 var(--space-3); }
.detail-para:last-child { margin-bottom: 0; }
.text-entry-link {
  color: var(--accent-gold);
  text-decoration: underline;
  text-decoration-style: dotted;
  text-underline-offset: 2px;
}
.text-entry-link:hover { text-decoration-style: solid; }

.entry-options {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  margin-top: var(--space-4);
}
.entry-options-label {
  font-size: var(--text-xs);
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-secondary);
  margin-right: 2px;
}
.entry-option {
  font-size: var(--text-xs);
  padding: 4px 9px;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  color: var(--text-primary);
  /* 44px targets are a phone requirement, not a nicety — these sit under a
     paragraph people are reading on a phone. */
  min-height: 30px;
  display: inline-flex;
  align-items: center;
}
.entry-option:hover { border-color: var(--accent-gold); color: var(--accent-gold); }

/* The companion export's own text, CR breaks and all — the "show me what
   the book actually printed" escape hatch behind the parsed block. */
.detail-raw-text {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: var(--text-xs);
  line-height: 1.6;
  color: var(--text-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 0;
}

.detail-content {
  font-size: var(--text-sm);
  line-height: 1.7;
  color: var(--text-primary);
}
.detail-content :deep(h1) {
  font-size: var(--text-lg);
  font-weight: 600;
  margin: var(--space-4) 0 var(--space-2);
  color: var(--text-accent);
}
/* Statblock headers carry the level/type in a trailing <span class=level>
   ("Bodyguard[Monster Template]") — unstyled it mashed straight into the
   name. Right-align it on the band, 4e power-card style. */
.detail-content :deep(h1 .level) {
  float: right;
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--text-muted);
  margin-left: var(--space-2);
  line-height: 2;
}
.detail-content :deep(b) { color: var(--text-accent); }
.detail-content :deep(i) { color: var(--text-secondary); }
.detail-content :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: var(--space-2) 0;
  font-size: var(--text-xs);
}
.detail-content :deep(td), .detail-content :deep(th) {
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--border-subtle);
  text-align: left;
}
.detail-content :deep(p) { margin: var(--space-1) 0; }

.detail-rules {
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: pre-wrap;
  font-family: var(--font-mono);
  background: var(--bg-surface);
  padding: var(--space-3);
  border-radius: var(--border-radius-sm);
}

/* Source bar */
.detail-source-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--text-xs);
  color: var(--text-muted);
  padding: var(--space-3) 0;
  border-top: 1px solid var(--border-subtle);
  border-bottom: 1px solid var(--border-subtle);
  margin: var(--space-4) 0;
}

.copy-link-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: var(--text-xs);
  cursor: pointer;
  padding: 2px 6px;
  border-radius: var(--border-radius-sm);
}
.copy-link-btn:hover { color: var(--accent-blue); background: var(--bg-hover); }

/* Related entries */
.detail-related { margin-top: var(--space-6); }

.rel-group { margin-bottom: var(--space-4); }
.rel-heading {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--text-secondary);
  margin-bottom: var(--space-2);
}

.rel-list {
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}

.rel-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px var(--space-3);
  color: var(--text-primary);
  text-decoration: none;
  font-size: var(--text-sm);
  border-bottom: 1px solid var(--border-subtle);
}
.rel-item:last-child { border-bottom: none; }
.rel-item:hover { background: var(--bg-hover); }

.rel-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rel-meta { display: flex; align-items: center; gap: var(--space-2); flex-shrink: 0; margin-left: var(--space-2); }
.rel-level { font-size: var(--text-xs); font-weight: 600; }
.rel-more { padding: 6px var(--space-3); font-size: var(--text-xs); color: var(--text-muted); }

/* Skeleton */
.detail-skeleton { padding: var(--space-4) 0; }
.skeleton-line {
  background: var(--bg-active);
  border-radius: var(--border-radius-sm);
  animation: shimmer 1.5s ease-in-out infinite;
}
@keyframes shimmer { 0%,100% { opacity: 0.4; } 50% { opacity: 0.7; } }

/* Error */
.error-state { padding: var(--space-8); text-align: center; color: var(--text-muted); }
.back-btn {
  margin-top: var(--space-4);
  padding: var(--space-2) var(--space-4);
  background: var(--bg-active);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-secondary);
  cursor: pointer;
}
.back-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
</style>
