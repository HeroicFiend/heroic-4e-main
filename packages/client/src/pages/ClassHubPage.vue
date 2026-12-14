<script setup lang="ts">
/**
 * Class Hub — the whole class on one page.
 *
 * The most-cited limitation of every 4e database since DDI died: "great
 * for looking up individual powers, but hard to get an overview over a
 * class as a whole" (ENWorld). This is the pivot view that answers it:
 * identity header, core features, EVERY power grouped by level and usage,
 * paragon paths, and class feats — one URL per class.
 *
 * Data: one entry-detail request carries the header fields, core class
 * features, and all powers/features via belongs_to relationships; paths
 * and feats come from the prereq-contains filter.
 */
import { ref, computed, watch, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, type ListItem, type EntryDetail, type RelatedEntry } from '../api/client.js';
import EntryCard from '../components/EntryCard.vue';
import { setPageMeta, metaDescription } from '../composables/usePageMeta.js';
import { siteName } from '../site.js';
import { saveBrowseContext } from '../utils/browseContext.js';

const route = useRoute();
const router = useRouter();

const loading = ref(true);
const error = ref<string | null>(null);
const detail = ref<EntryDetail | null>(null);
const coreFeatures = ref<Array<{ internalId: string; name: string; level: number | null; shortDescription: string | null }>>([]);
const powers = ref<ListItem[]>([]);
const variantFeatures = ref<ListItem[]>([]);
const paths = ref<ListItem[]>([]);
const epics = ref<ListItem[]>([]);
const feats = ref<ListItem[]>([]);
const featsTotal = ref(0);
const pathsLoading = ref(true);

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

const USAGE_ORDER: Record<string, number> = { 'At-Will': 0, 'Encounter': 1, 'Daily': 2 };
function usageRank(p: ListItem): number {
  const u = p.powerUsage ?? '';
  for (const [k, v] of Object.entries(USAGE_ORDER)) if (u.startsWith(k)) return v;
  return 3;
}
function usageChipClass(usage: string | null): string {
  if (!usage) return 'chip';
  if (usage.startsWith('At-Will')) return 'chip chip--green';
  if (usage.startsWith('Encounter')) return 'chip chip--red';
  if (usage.startsWith('Daily')) return 'chip chip--daily';
  return 'chip chip--blue';
}

async function load() {
  loading.value = true;
  error.value = null;
  try {
    const slug = route.params.name as string;
    const list = await api.getEntries({ category: 'class', limit: 100 });
    const cls = list.items.find(c => slugify(c.name) === slug);
    if (!cls) { error.value = 'Class not found.'; return; }

    const data = await api.getEntry(cls.id) as {
      entry: EntryDetail;
      relationships: RelatedEntry[];
      coreClassFeatures?: typeof coreFeatures.value;
    };
    detail.value = data.entry;
    coreFeatures.value = data.coreClassFeatures ?? [];

    const rels = data.relationships ?? [];
    // Powers come from TWO sources, unioned:
    // 1. belongs_to relationships — rich for classic classes (Wizard: 464)
    //    but polluted with cross-references (Vampire's rels were Vryloka
    //    and Shade RACIAL powers) and empty for Essentials classes,
    //    so only same-class rows are trusted.
    // 2. The class_name column query — authoritative, and the only source
    //    for Essentials classes whose powers arrive via class features.
    const clsLower = cls.name.toLowerCase();
    const byId = new Map<string, ListItem>();
    for (const r of rels) {
      if (r.entry.category !== 'power') continue;
      if ((r.entry.className ?? '').toLowerCase() !== clsLower) continue;
      // Psionic augment sub-entries quadrupled every augmentable power.
      // The list endpoint filters these server-side; the rels
      // union needs the same guard or Psion/Battlemind hubs re-admit them.
      if (/\(Augment \d+\)$/.test(r.entry.name)) continue;
      byId.set(r.entry.id, r.entry);
    }
    let powerCursor: string | null | undefined = undefined;
    for (let page = 0; page < 6 && powerCursor !== null; page++) {
      const resp = await api.getEntries({
        category: 'power', className: cls.name, limit: 200, sort: 'level',
        ...(powerCursor ? { cursor: powerCursor } : {}),
      });
      for (const item of resp.items) byId.set(item.id, item);
      powerCursor = resp.cursor;
    }
    powers.value = [...byId.values()]
      .sort((a, b) => (a.level ?? 0) - (b.level ?? 0) || usageRank(a) - usageRank(b) || a.name.localeCompare(b.name));
    const coreIds = new Set(coreFeatures.value.map(f => f.internalId));
    variantFeatures.value = rels
      .filter(r => r.entry.category === 'class-feature' && !coreIds.has(r.entry.internalId))
      .map(r => r.entry)
      .sort((a, b) => a.name.localeCompare(b.name));

    setPageMeta({
      title: `${cls.name} — D&D 4e Class Guide, All Powers & Paths | ${siteName()}`,
      description: metaDescription(
        data.entry.flavor,
        `The complete D&D 4e ${cls.name}: every power by level, class features, paragon paths, and feats — one page on ${siteName()}.`),
      canonicalPath: `/class/${slug}`,
    });

    // Paths + feats load after the main view renders (non-blocking).
    pathsLoading.value = true;
    void Promise.all([
      api.getEntries({ category: 'paragon-path', prereq: cls.name, limit: 200, sort: 'name' })
        .then(r => { paths.value = r.items; }),
      api.getEntries({ category: 'epic-destiny', prereq: cls.name, limit: 200, sort: 'name' })
        .then(r => { epics.value = r.items; }),
      api.getEntries({ category: 'feat', prereq: cls.name, limit: 200, sort: 'name' })
        .then(r => { feats.value = r.items; featsTotal.value = r.total; }),
    ]).finally(() => { pathsLoading.value = false; });
  } catch {
    error.value = 'Failed to load class.';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
watch(() => route.params.name, load);

// ── Header derivations ───────────────────────────────────────
const f = computed(() => detail.value?.fields ?? {});
const roleWord = computed(() => (f.value['Role'] ?? '').split(/[.:]/)[0].trim());
const sourceWord = computed(() => (f.value['Power Source'] ?? '').split(/[.:]/)[0].trim());
const keyAbilities = computed(() => f.value['Key Abilities'] ?? '');
const classSkills = computed(() => f.value['Class Skills'] ?? '');
const implementsLine = computed(() => f.value['Implements'] ?? '');
const buildOptions = computed(() => f.value['Build Options'] ?? '');

// ── Powers pivot ─────────────────────────────────────────────
const usageCounts = computed(() => {
  const counts: Record<string, number> = {};
  for (const p of powers.value) {
    const u = p.powerUsage?.startsWith('At-Will') ? 'At-Will'
      : p.powerUsage?.startsWith('Encounter') ? 'Encounter'
      : p.powerUsage?.startsWith('Daily') ? 'Daily' : 'Other';
    counts[u] = (counts[u] ?? 0) + 1;
  }
  return counts;
});

const powersByLevel = computed(() => {
  const groups = new Map<number, ListItem[]>();
  for (const p of powers.value) {
    const lvl = p.level ?? 0;
    if (!groups.has(lvl)) groups.set(lvl, []);
    groups.get(lvl)!.push(p);
  }
  // Level-less powers (cantrips, sub-powers granted by other powers) are
  // the appendix, not the opener — the 1..30 progression is the story.
  return [...groups.entries()].sort((a, b) =>
    (a[0] === 0 ? Infinity : a[0]) - (b[0] === 0 ? Infinity : b[0]));
});

/** Every power link hands the full ordered set to the entry page's
 *  prev/next bar — the hub IS a filtered list. */
function writePowersCtx() {
  saveBrowseContext({
    ids: powers.value.map(p => p.id),
    total: powers.value.length,
    listPath: route.fullPath,
    body: {},
    cursor: null,
  });
}
function writeListCtx(list: ListItem[]) {
  saveBrowseContext({
    ids: list.map(p => p.id),
    total: list.length,
    listPath: route.fullPath,
    body: {},
    cursor: null,
  });
}

const showAllFeats = ref(false);
const shownFeats = computed(() => showAllFeats.value ? feats.value : feats.value.slice(0, 20));

// Level groups collapse by default — "so you don't have to scroll past the
// massive list in order to see the feats and Paragon classes".
// The collapsed headers double as a level index.
const openLevels = ref(new Set<number>());
const allExpanded = ref(false);
function toggleLevel(lvl: number) {
  const next = new Set(openLevels.value);
  if (next.has(lvl)) next.delete(lvl); else next.add(lvl);
  openLevels.value = next;
}
function isLevelOpen(lvl: number): boolean {
  return allExpanded.value || openLevels.value.has(lvl);
}
function toggleAll() {
  allExpanded.value = !allExpanded.value;
  if (!allExpanded.value) openLevels.value = new Set();
}

// ── Inline power expansion ───────────────────────────────────
// Clicking a power row expands its full text IN PLACE — navigating away to
// /entry/:id and back for every power made browsing a class miserable.
// Modifier clicks (ctrl/cmd/shift/middle) still open the page,
// and each expanded box carries a full-page link.
interface HubPowerDetail {
  loading: boolean;
  flavor: string | null;
  lines: Array<{ label: string; text: string }>;
}
const expandedPowers = ref(new Set<string>());
const powerDetails = ref<Record<string, HubPowerDetail>>({});

async function togglePower(e: MouseEvent, p: ListItem) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; // new-tab intents pass through
  e.preventDefault();
  const next = new Set(expandedPowers.value);
  if (next.has(p.id)) {
    next.delete(p.id);
    expandedPowers.value = next;
    return;
  }
  next.add(p.id);
  expandedPowers.value = next;
  if (!powerDetails.value[p.id]) {
    powerDetails.value[p.id] = { loading: true, flavor: null, lines: [] };
    try {
      const { orderedPowerStatLines, withStoredOrder } = await import('../components/powercards/types.js');
      const d = await api.getEntry(p.id);
      const entry = d.entry as { fields?: Record<string, string>; fieldOrder?: string[] | null; flavor?: string | null };
      powerDetails.value[p.id] = {
        loading: false,
        flavor: entry.flavor ?? null,
        lines: orderedPowerStatLines(withStoredOrder(entry.fields ?? {}, entry.fieldOrder)).map(l => ({ label: l.label, text: l.text })),
      };
    } catch {
      powerDetails.value[p.id] = { loading: false, flavor: null, lines: [{ label: 'Error', text: 'Could not load this power — try the full page link.' }] };
    }
  }
}

function scrollToSection(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
</script>

<template>
  <div class="class-hub">
    <div v-if="loading" class="hub-state">
      <div class="skeleton-line" style="width:40%;height:32px;margin-bottom:12px"></div>
      <div class="skeleton-line" style="width:100%;height:120px"></div>
    </div>
    <div v-else-if="error" class="hub-state">
      <p>{{ error }}</p>
      <router-link to="/compendium/class">Browse all classes</router-link>
    </div>

    <template v-else-if="detail">
      <!-- Identity header -->
      <nav class="breadcrumb">
        <router-link to="/compendium">Compendium</router-link>
        <span class="crumb-sep">/</span>
        <router-link to="/compendium/class">Classes</router-link>
        <span class="crumb-sep">/</span>
        <span>{{ detail.name }}</span>
      </nav>

      <header class="hub-header">
        <h1 class="hub-title">{{ detail.name }}</h1>
        <blockquote v-if="detail.flavor" class="hub-flavor">{{ detail.flavor }}</blockquote>
        <div class="hub-chips">
          <span v-if="roleWord" class="chip chip--gold">{{ roleWord }}</span>
          <span v-if="sourceWord" class="chip chip--blue">{{ sourceWord }}</span>
          <span v-if="detail.sourceBook" class="chip">{{ detail.sourceBook }}</span>
        </div>
        <dl class="hub-facts">
          <div v-if="keyAbilities" class="fact"><dt>Key abilities</dt><dd>{{ keyAbilities }}</dd></div>
          <div v-if="implementsLine" class="fact"><dt>Implements</dt><dd>{{ implementsLine }}</dd></div>
          <div v-if="classSkills" class="fact"><dt>Class skills</dt><dd>{{ classSkills }}</dd></div>
          <div v-if="buildOptions" class="fact"><dt>Builds</dt><dd>{{ buildOptions }}</dd></div>
        </dl>
        <router-link :to="`/entry/${detail.id}`" class="hub-full-entry">Full class rules text →</router-link>
      </header>

      <!-- Section nav (sticky) -->
      <nav class="hub-nav">
        <button @click="scrollToSection('features')">Features</button>
        <button @click="scrollToSection('powers')">Powers <span class="nav-count">{{ powers.length }}</span></button>
        <button @click="scrollToSection('paths')">Paths <span class="nav-count">{{ paths.length }}</span></button>
        <button @click="scrollToSection('epics')">Epics <span class="nav-count">{{ epics.length }}</span></button>
        <button @click="scrollToSection('feats')">Feats <span class="nav-count">{{ featsTotal }}</span></button>
      </nav>

      <!-- Features -->
      <section id="features" class="hub-section">
        <h2 class="section-heading">Class Features</h2>
        <div class="feature-grid">
          <router-link
            v-for="cf in coreFeatures"
            :key="cf.internalId"
            :to="`/entry/${cf.internalId}`"
            class="feature-card"
          >
            <span class="feature-name">{{ cf.name }}</span>
            <span v-if="cf.shortDescription" class="feature-desc">{{ cf.shortDescription }}</span>
          </router-link>
        </div>
        <details v-if="variantFeatures.length > 0" class="variant-features">
          <summary>Build &amp; variant features ({{ variantFeatures.length }})</summary>
          <div class="chip-row">
            <router-link v-for="vf in variantFeatures" :key="vf.id" :to="`/entry/${vf.id}`" class="chip chip--link">{{ vf.name }}</router-link>
          </div>
        </details>
      </section>

      <!-- Powers pivot -->
      <section id="powers" class="hub-section">
        <h2 class="section-heading">All Powers <span class="heading-count">{{ powers.length }}</span></h2>
        <div class="usage-summary">
          <span v-if="usageCounts['At-Will']" class="chip chip--green">At-Will {{ usageCounts['At-Will'] }}</span>
          <span v-if="usageCounts['Encounter']" class="chip chip--red">Encounter {{ usageCounts['Encounter'] }}</span>
          <span v-if="usageCounts['Daily']" class="chip chip--daily">Daily {{ usageCounts['Daily'] }}</span>
          <button class="expand-all-btn" @click="toggleAll">{{ allExpanded ? 'Collapse all' : 'Expand all' }}</button>
        </div>
        <div v-for="[lvl, list] in powersByLevel" :key="lvl" class="level-group">
          <button
            class="level-heading level-heading--btn"
            :aria-expanded="isLevelOpen(lvl)"
            @click="toggleLevel(lvl)"
          >
            <span class="level-arrow">{{ isLevelOpen(lvl) ? '▾' : '▸' }}</span>
            {{ lvl === 0 ? 'Granted & sub-powers' : `Level ${lvl}` }} <span class="level-count">{{ list.length }}</span>
          </button>
          <div v-show="isLevelOpen(lvl)" class="power-rows">
            <template v-for="p in list" :key="p.id">
              <a
                :href="`/entry/${p.id}`"
                class="power-row"
                :class="{ 'power-row--open': expandedPowers.has(p.id) }"
                :aria-expanded="expandedPowers.has(p.id)"
                @click="writePowersCtx(); togglePower($event, p)"
              >
                <span class="power-arrow">{{ expandedPowers.has(p.id) ? '▾' : '▸' }}</span>
                <span class="power-name">{{ p.name }}</span>
                <span v-if="p.powerUsage" :class="usageChipClass(p.powerUsage)">{{ p.powerUsage }}</span>
                <span v-if="p.actionType" class="power-action">{{ p.actionType }}</span>
                <span class="power-keywords">{{ (p.keywords ?? []).slice(0, 4).join(' · ') }}</span>
              </a>
              <div v-if="expandedPowers.has(p.id)" class="power-inline">
                <p v-if="powerDetails[p.id]?.loading" class="power-inline-loading"><UiLoading /></p>
                <template v-else>
                  <p v-if="powerDetails[p.id]?.flavor" class="power-inline-flavor">{{ powerDetails[p.id].flavor }}</p>
                  <div v-for="(ln, i) in powerDetails[p.id]?.lines ?? []" :key="i" class="power-inline-line">
                    <strong>{{ ln.label }}:</strong> {{ ln.text }}
                  </div>
                  <router-link :to="`/entry/${p.id}`" class="power-inline-full" @click="writePowersCtx">Full page →</router-link>
                </template>
              </div>
            </template>
          </div>
        </div>
      </section>

      <!-- Paragon paths -->
      <section id="paths" class="hub-section">
        <h2 class="section-heading">Paragon Paths <span class="heading-count">{{ paths.length }}</span></h2>
        <p v-if="pathsLoading" class="section-note"><UiLoading /></p>
        <p v-else-if="paths.length === 0" class="section-note">No paths list this class as a prerequisite.</p>
        <div v-else class="entry-list-box" @click.capture="writeListCtx(paths)">
          <EntryCard v-for="p in paths" :key="p.id" :entry="p" />
        </div>
      </section>

      <!-- Epic destinies -->
      <section id="epics" class="hub-section">
        <h2 class="section-heading">Epic Destinies <span class="heading-count">{{ epics.length }}</span></h2>
        <p v-if="pathsLoading" class="section-note"><UiLoading /></p>
        <template v-else-if="epics.length === 0">
          <p class="section-note">
            No destinies name this class specifically — most epic destinies are open to any class.
            <router-link to="/compendium/epic-destiny">Browse all epic destinies</router-link>.
          </p>
        </template>
        <div v-else class="entry-list-box" @click.capture="writeListCtx(epics)">
          <EntryCard v-for="e in epics" :key="e.id" :entry="e" />
        </div>
      </section>

      <!-- Feats -->
      <section id="feats" class="hub-section">
        <h2 class="section-heading">Class Feats <span class="heading-count">{{ featsTotal }}</span></h2>
        <p class="section-note">Feats whose prerequisites mention {{ detail.name }}.</p>
        <div v-if="feats.length > 0" class="entry-list-box" @click.capture="writeListCtx(feats)">
          <EntryCard v-for="ft in shownFeats" :key="ft.id" :entry="ft" />
        </div>
        <button v-if="feats.length > 20 && !showAllFeats" class="show-more-btn" @click="showAllFeats = true">
          Show all {{ feats.length }} feats
        </button>
        <p v-if="featsTotal > 200" class="section-note">
          Showing the first 200 —
          <router-link to="/compendium/feat">browse every feat with filters</router-link>.
        </p>
      </section>
    </template>
  </div>
</template>

<style scoped>
/* Match the entry pages' desktop width (a user's monitor complaint). */
.class-hub { max-width: 1080px; }
.hub-state { padding: var(--space-6) 0; color: var(--text-muted); }

.breadcrumb {
  display: flex; gap: var(--space-2); align-items: center;
  font-size: var(--text-sm); color: var(--text-muted);
  margin-bottom: var(--space-3);
}
.breadcrumb a { color: var(--text-secondary); }
.crumb-sep { opacity: 0.5; }

/* Header */
.hub-header {
  padding: var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-left: 3px solid var(--accent-gold);
  border-radius: var(--border-radius);
  margin-bottom: var(--space-3);
}
.hub-title {
  font-size: var(--text-3xl);
  font-weight: 700;
  margin-bottom: var(--space-2);
}
.hub-flavor {
  font-style: italic;
  color: var(--text-secondary);
  border-left: 2px solid var(--border-primary);
  padding-left: var(--space-3);
  margin-bottom: var(--space-3);
}
.hub-chips { display: flex; flex-wrap: wrap; gap: var(--space-1); margin-bottom: var(--space-3); }
.hub-facts { display: grid; gap: var(--space-1); }
.fact { display: flex; gap: var(--space-2); font-size: var(--text-sm); }
.fact dt { color: var(--text-muted); flex: 0 0 110px; }
.fact dd { color: var(--text-primary); margin: 0; }
.hub-full-entry {
  display: inline-block;
  margin-top: var(--space-3);
  font-size: var(--text-sm);
  color: var(--accent-gold);
}

/* Sticky section nav */
.hub-nav {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  gap: var(--space-2);
  padding: var(--space-2) 0;
  background: var(--bg-primary);
  margin-bottom: var(--space-2);
  overflow-x: auto;
}
.hub-nav button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 4px 14px;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: 16px;
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
}
.hub-nav button:hover { border-color: var(--accent-gold); color: var(--text-primary); }
.nav-count { color: var(--accent-gold); font-variant-numeric: tabular-nums; font-size: var(--text-xs); }
@media (pointer: coarse) { .hub-nav button { min-height: 44px; } }

/* Sections */
.hub-section { margin-bottom: var(--space-5); }
.section-heading {
  font-size: var(--text-xl);
  font-weight: 700;
  margin-bottom: var(--space-2);
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
}
.heading-count { font-size: var(--text-sm); color: var(--accent-gold); font-variant-numeric: tabular-nums; }
.section-note { font-size: var(--text-sm); color: var(--text-muted); margin-bottom: var(--space-2); }

/* Features */
.feature-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: var(--space-2);
}
.feature-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  text-decoration: none;
  min-height: 56px;
}
.feature-card:hover { border-color: var(--accent-gold); text-decoration: none; }
.feature-name { font-weight: 600; color: var(--text-primary); }
.feature-desc { font-size: var(--text-xs); color: var(--text-secondary); }
.variant-features { margin-top: var(--space-2); font-size: var(--text-sm); color: var(--text-muted); }
.variant-features summary { cursor: pointer; min-height: 32px; display: flex; align-items: center; }
.chip-row { display: flex; flex-wrap: wrap; gap: var(--space-1); padding-top: var(--space-2); }
.chip--link { text-decoration: none; }
.chip--link:hover { filter: brightness(1.25); text-decoration: none; }

/* Powers pivot */
.usage-summary { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-3); }
.level-group { margin-bottom: var(--space-3); }
.level-heading {
  font-size: var(--text-sm);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
  padding: var(--space-1) 0;
  border-bottom: 1px solid var(--border-subtle);
  margin-bottom: var(--space-1);
}
.level-heading--btn {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: 36px;
  background: none;
  border: none;
  border-bottom: 1px solid var(--border-subtle);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}
.level-heading--btn:hover { color: var(--text-primary); }
.level-arrow { color: var(--accent-gold); width: 12px; }
@media (pointer: coarse) { .level-heading--btn { min-height: 44px; } }
.expand-all-btn {
  margin-left: auto;
  min-height: 32px;
  padding: 3px 12px;
  background: var(--bg-surface);
  border: 1px dashed var(--border-primary);
  border-radius: 16px;
  color: var(--text-secondary);
  font-size: var(--text-xs);
  font-family: inherit;
  cursor: pointer;
}
.expand-all-btn:hover { border-color: var(--accent-gold); color: var(--text-primary); }
@media (pointer: coarse) { .expand-all-btn { min-height: 44px; } }
.level-count { color: var(--accent-gold); margin-left: 6px; }
.power-rows { display: flex; flex-direction: column; }
.power-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 36px;
  padding: 4px var(--space-2);
  border-radius: var(--border-radius-sm);
  text-decoration: none;
}
.power-row:hover { background: var(--bg-hover); text-decoration: none; }
@media (pointer: coarse) { .power-row { min-height: 44px; } }
.power-arrow { color: var(--text-muted); font-size: var(--text-2xs); width: 12px; flex-shrink: 0; }
.power-row--open { background: var(--bg-hover); }
.power-inline {
  margin: 0 var(--space-2) var(--space-2) calc(12px + var(--space-3));
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  background: var(--bg-secondary);
}
.power-inline-loading { color: var(--text-muted); font-size: var(--text-sm); margin: 0; }
.power-inline-flavor { color: var(--text-secondary); font-style: italic; font-size: var(--text-sm); margin: 0 0 6px; }
.power-inline-line { color: var(--text-secondary); font-size: var(--text-sm); margin: 2px 0; white-space: pre-line; }
.power-inline-line strong { color: var(--text-primary); }
.power-inline-full {
  display: inline-block; margin-top: 6px;
  font-size: var(--text-xs); color: var(--text-accent); text-decoration: none;
}
.power-inline-full:hover { text-decoration: underline; }
.power-name {
  font-weight: 600;
  color: var(--text-primary);
  flex-shrink: 0;
  max-width: 45%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.power-action { font-size: var(--text-xs); color: var(--text-secondary); white-space: nowrap; }
.power-keywords {
  font-size: var(--text-xs);
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-left: auto;
  text-align: right;
}
@media (max-width: 640px) {
  .power-keywords { display: none; }
  .power-name { max-width: 60%; }
}

/* Paths / feats lists reuse EntryCard inside a bordered box */
.entry-list-box {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}
.show-more-btn {
  margin-top: var(--space-2);
  min-height: 40px;
  width: 100%;
  background: var(--bg-surface);
  border: 1px dashed var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-family: inherit;
  cursor: pointer;
}
.show-more-btn:hover { border-color: var(--accent-gold); color: var(--text-primary); }
</style>
