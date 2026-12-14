<script setup lang="ts">
import { ref, computed } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';
import { useFirebaseAuth } from '../../firebase.js';
import {
  MONSTER_TEMPLATES, buildFromTemplate, filterTemplates,
  type MonsterTemplate,
} from '../../data/monsterTemplates.js';
import { MONSTER_ROLE_LABELS, type MonsterRole } from '@heroic4e/shared';

const emit = defineEmits<{
  (e: 'template-selected'): void;
  (e: 'build-from-scratch'): void;
}>();

const store = useMonsterBuilderStore();
const { currentUser } = useFirebaseAuth();

const searchQuery = ref('');
const filterRole = ref<MonsterRole | ''>('');
const filterTier = ref<'heroic' | 'paragon' | 'epic' | ''>('');

const filteredTemplates = computed(() => filterTemplates({
  role: filterRole.value || undefined,
  tier: filterTier.value || undefined,
  search: searchQuery.value || undefined,
}));

const ROLE_OPTIONS = Object.entries(MONSTER_ROLE_LABELS) as [MonsterRole, string][];

const TIER_COLORS: Record<string, string> = {
  heroic: '#4a8040',
  paragon: '#c08020',
  epic: '#a040d0',
};

function selectTemplate(template: MonsterTemplate): void {
  const monster = buildFromTemplate(template, currentUser.value?.uid ?? '');
  store.loadMonster(monster);
  emit('template-selected');
}

// ── Book templates & themes in the same search ───────
// Typing "Topiary" here used to say "no templates match" while the banner
// above advertised 67 of them. Matching functional templates/themes now
// surface as their own group — picking one stages it in the sidebar panel
// (via the same pending mechanism the compendium deep links use) and you
// still choose a starting monster first.
// 0.8.369: both lists are site content, loaded from the server; the banner says when they are not there.
import { useFunctionalTemplates } from '../../data/monsterFunctionalTemplates.js';
import { useMonsterThemes } from '../../data/monsterThemes.js';
import { siteContentNotice } from '../../data/siteContent.js';

const { data: templateData, state: templatesState } = useFunctionalTemplates();
const { data: themeData, state: themesState } = useMonsterThemes();
const templateCount = computed(() => templateData.value?.length ?? 0);
const themeCount = computed(() => themeData.value?.length ?? 0);
/** One line when either list is not ready (the worse state wins: loading, then not installed, then the rest). */
const bookContentNotice = computed(() => {
  const states = [templatesState.value, themesState.value];
  if (states.every(s => s === 'ready')) return '';
  if (states.includes('loading')) return siteContentNotice('loading', 'Book templates and themes');
  if (states.every(s => s === 'missing')) return siteContentNotice('missing', 'Book templates and monster themes');
  if (templatesState.value !== 'ready') return siteContentNotice(templatesState.value, 'Book templates');
  return siteContentNotice(themesState.value, 'Monster themes');
});

/** Browse-all mode: the search-gated list meant you had to already KNOW a
 *  template's name to ever see it (round 2). The banner's toggle
 *  opens the complete list, no typing required. */
const showAllBook = ref(false);

const allBookContent = computed(() => [
  ...(templateData.value ?? []).map(t => ({
    kind: 'template' as const, id: t.id, name: t.name, meta: t.roleLine,
    blurb: t.summary,
  })),
  ...(themeData.value ?? []).map(t => ({
    kind: 'theme' as const, id: t.id, name: t.name, meta: 'Monster theme',
    blurb: t.summary,
  })),
]);

const bookContentMatches = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (q.length < 2) return showAllBook.value ? allBookContent.value : [];
  return allBookContent.value
    .filter(m => m.name.toLowerCase().includes(q) || m.blurb.toLowerCase().includes(q))
    .slice(0, 8);
});

const stagedContent = ref<{ kind: 'template' | 'theme'; name: string } | null>(null);

function stageBookContent(m: { kind: 'template' | 'theme'; id: string; name: string }): void {
  if (m.kind === 'template') { store.pendingTemplateId = m.id; store.pendingThemeId = null; }
  else { store.pendingThemeId = m.id; store.pendingTemplateId = null; }
  stagedContent.value = { kind: m.kind, name: m.name };
}

// ── Import from compendium ─────────────────────────────────────
// Search the full monster compendium and prefill the builder with any
// pre-built monster — customize a goblin instead of rebuilding one.
// Runs automatically as you type (the old explicit "import"
// button made the 18 samples look like the whole universe).
import { watch } from 'vue';
import type { Monster } from '@heroic4e/shared';
const compendiumResults = ref<Monster[]>([]);
const compendiumSearching = ref(false);
const compendiumSearched = ref('');
let compendiumTimer: ReturnType<typeof setTimeout> | null = null;

watch(searchQuery, () => {
  if (compendiumTimer) clearTimeout(compendiumTimer);
  const q = searchQuery.value.trim();
  if (q.length < 2) { compendiumResults.value = []; compendiumSearched.value = ''; return; }
  compendiumTimer = setTimeout(() => void searchCompendium(), 350);
});

async function searchCompendium(): Promise<void> {
  const q = searchQuery.value.trim();
  if (!q || compendiumSearching.value) return;
  compendiumSearching.value = true;
  try {
    const { searchCompendiumMonsters } = await import('../../utils/compendiumMonster.js');
    compendiumResults.value = await searchCompendiumMonsters(q, 12);
    compendiumSearched.value = q;
  } catch (e) {
    console.warn('Compendium search failed:', e);
  } finally {
    compendiumSearching.value = false;
  }
}

function importCompendiumMonster(m: Monster): void {
  store.loadMonster({
    ...m,
    id: crypto.randomUUID(),
    name: m.name,
    createdBy: currentUser.value?.uid ?? '',
  } as Monster);
  emit('template-selected');
}
</script>

<template>
  <div class="template-selector">
    <div class="selector-header">
      <h2>Choose a Starting Point</h2>
      <p>Pick a template to customize, or start from scratch.</p>
    </div>

    <div class="selector-actions">
      <button class="scratch-btn" @click="$emit('build-from-scratch')">
        Build from Scratch
      </button>
    </div>

    <!-- Templates & themes are one step away — say so up front -->
    <div v-if="bookContentNotice && templatesState !== 'loading' && themesState !== 'loading'" class="content-banner" data-testid="book-content-notice">
      <span class="content-banner-icon">✦</span>
      <span>{{ bookContentNotice }} Everything else in the monster builder works as usual.</span>
    </div>
    <div v-else class="content-banner">
      <span class="content-banner-icon">✦</span>
      <span>
        Once you pick a starting point, the builder sidebar offers
        <b>{{ templateCount || 'the' }} book templates</b> (Bodyguard, Lich, Shade…) and <b>{{ themeCount || 'the' }} monster themes</b>
        (Demogorgon Cultist, Sunwarped…) — each with a full preview before anything is applied.
        You can also <router-link class="content-banner-link" to="/compendium/monster-template">browse them in the compendium</router-link>,
        or
        <button type="button" class="content-banner-toggle" @click="showAllBook = !showAllBook">
          {{ showAllBook ? 'hide the full list ▴' : 'browse the full list here ▾' }}
        </button>
      </span>
    </div>

    <!-- Staged template/theme chip -->
    <div v-if="stagedContent" class="staged-content">
      ✦ <b>{{ stagedContent.name }}</b> is staged in the {{ stagedContent.kind === 'template' ? 'template' : 'theme' }} panel —
      now pick a starting monster below (or build from scratch) and apply it from the sidebar.
    </div>

    <!-- Book templates & themes matching the search -->
    <div v-if="bookContentMatches.length" class="compendium-import">
      <div class="compendium-group-label">Book templates &amp; themes</div>
      <div class="compendium-results">
        <button
          v-for="m in bookContentMatches"
          :key="m.kind + m.id"
          class="compendium-item"
          :title="`Stage ${m.name} — pick a starting monster, then apply it in the sidebar`"
          @click="stageBookContent(m)"
        >
          <span>{{ m.name }}</span>
          <span class="compendium-meta">{{ m.meta }} · applies to a monster you pick</span>
        </button>
      </div>
    </div>

    <!-- Compendium search — results appear as you type -->
    <div v-if="searchQuery.trim().length >= 2" class="compendium-import">
      <div v-if="compendiumSearching && compendiumResults.length === 0" class="compendium-hint">Searching the compendium…</div>
      <div v-else-if="compendiumResults.length === 0 && compendiumSearched === searchQuery.trim()" class="compendium-hint">No compendium monsters match “{{ searchQuery.trim() }}”.</div>
      <div v-if="compendiumResults.length > 0" class="compendium-results">
        <button
          v-for="m in compendiumResults"
          :key="m.id"
          class="compendium-item"
          :title="`Prefill the builder with ${m.name}`"
          @click="importCompendiumMonster(m)"
        >
          <span>{{ m.name }}</span>
          <span class="compendium-meta">L{{ m.level }} {{ m.role }}{{ m.groupRole !== 'standard' ? ` (${m.groupRole})` : '' }} · HP {{ m.hp }} · AC {{ m.ac }}</span>
        </button>
      </div>
    </div>

    <!-- Filters -->
    <div class="filter-row">
      <input v-model="searchQuery" class="filter-search" placeholder="Search templates..." />
      <select v-model="filterRole" class="filter-select">
        <option value="">All Roles</option>
        <option v-for="[id, label] in ROLE_OPTIONS" :key="id" :value="id">{{ label }}</option>
      </select>
      <select v-model="filterTier" class="filter-select">
        <option value="">All Tiers</option>
        <option value="heroic">Heroic (1-10)</option>
        <option value="paragon">Paragon (11-20)</option>
        <option value="epic">Epic (21-30)</option>
      </select>
    </div>

    <!-- Template grid -->
    <div class="template-grid">
      <button
        v-for="t in filteredTemplates"
        :key="t.id"
        class="template-card"
        @click="selectTemplate(t)"
      >
        <div class="card-top">
          <span class="card-name">{{ t.name }}</span>
          <span class="tier-badge" :style="{ background: TIER_COLORS[t.tier] ?? '#666' }">
            {{ t.tier }}
          </span>
        </div>
        <div class="card-meta">
          Level {{ t.level }} · {{ MONSTER_ROLE_LABELS[t.role] }}
          <span v-if="t.groupRole !== 'standard'" class="group-badge">{{ t.groupRole }}</span>
        </div>
        <div class="card-desc">{{ t.description }}</div>
        <div class="card-theme">{{ t.theme }}</div>
      </button>
    </div>

    <div v-if="filteredTemplates.length === 0" class="no-results">
      No templates match your filters. Try adjusting or <button class="link-btn" @click="$emit('build-from-scratch')">build from scratch</button>.
    </div>
  </div>
</template>

<style scoped>
.template-selector { }

.selector-header { margin-bottom: 16px; }
.selector-header h2 { margin: 0 0 4px; font-size: var(--text-lg2); }
.selector-header p { margin: 0; color: var(--text-muted, #888); font-size: var(--text-base); }

.content-banner {
  display: flex; gap: 10px; align-items: flex-start;
  margin: 10px 0; padding: 10px 12px;
  border: 1px solid var(--border-color, #2a2d35);
  border-left: 3px solid var(--accent-gold, #c4a35a);
  border-radius: var(--border-radius);
  font-size: var(--text-xs); line-height: 1.5;
  color: var(--text-secondary, #aaa);
}
.content-banner-icon { color: var(--accent-gold, #c4a35a); flex-shrink: 0; }
.content-banner b { color: var(--text-primary, #ddd); }
.content-banner-link { color: var(--accent-gold, #c4a35a); }
.content-banner-toggle {
  background: none; border: none; padding: 0; cursor: pointer;
  color: var(--accent-gold, #c4a35a); font-size: inherit; font-family: inherit;
  text-decoration: underline;
}
.content-banner-toggle:hover { filter: brightness(1.15); }
.compendium-hint { font-size: var(--text-xs); color: var(--text-muted, #777); padding: 4px 0; }
.compendium-group-label {
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--accent-gold, #c4a35a); margin-bottom: 4px;
}
.staged-content {
  margin: 10px 0; padding: 8px 12px;
  border: 1px solid var(--accent-gold, #c4a35a); border-radius: var(--border-radius);
  font-size: var(--text-xs); line-height: 1.5; color: var(--text-secondary, #aaa);
}
.staged-content b { color: var(--accent-gold, #c4a35a); }
.compendium-import { margin: 10px 0; }
.compendium-btn {
  display: block; width: 100%;
  padding: 8px 10px;
  background: none;
  border: 1px dashed var(--accent, #c4a35a);
  border-radius: var(--border-radius-md);
  color: var(--accent, #c4a35a);
  font-size: var(--text-base); cursor: pointer;
}
.compendium-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--accent, #c4a35a) 10%, transparent); }
.compendium-btn:disabled { opacity: 0.6; }
.compendium-results { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; }
.compendium-item {
  display: flex; justify-content: space-between; align-items: center; gap: 8px;
  padding: 7px 10px;
  background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius);
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-sm); cursor: pointer; text-align: left;
}
.compendium-item:hover { border-color: var(--accent, #c4a35a); }
.compendium-meta { font-size: var(--text-2xs); color: var(--text-muted, #888); flex-shrink: 0; }

.selector-actions { margin-bottom: 16px; }
.scratch-btn {
  padding: 8px 20px;
  background: none; border: 2px dashed var(--accent, #7b5ea7);
  border-radius: var(--border-radius-md); color: var(--accent-light, #9e7fcb);
  font-size: var(--text-base); font-weight: 600; cursor: pointer;
}
.scratch-btn:hover { background: color-mix(in srgb, var(--accent, #7b5ea7) 12%, transparent); }

.filter-row { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
/* Update 2 (D5): on a phone the search takes the row and the two pickers share the next (they ran off the right edge). */
@media (max-width: 640px) { .filter-row .filter-search { flex: 1 1 100%; min-height: 40px; } .filter-row .filter-select { flex: 1 1 0; min-width: 0; min-height: 40px; } }
.filter-search {
  flex: 1; background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); padding: 6px 10px; font-size: var(--text-base);
}
.filter-select {
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); padding: 6px 8px; font-size: var(--text-sm);
}

.template-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px;
}
.template-card {
  display: flex; flex-direction: column; gap: 4px;
  padding: 12px 14px; text-align: left;
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-md); cursor: pointer; transition: all 0.12s;
}
.template-card:hover { border-color: var(--accent, #7b5ea7); transform: translateY(-1px); }

.card-top { display: flex; align-items: center; justify-content: space-between; }
.card-name { font-weight: 700; font-size: var(--text-base); color: var(--text-primary, #e8e8e8); }
.tier-badge {
  padding: 1px 8px; border-radius: var(--border-radius-sm); font-size: var(--text-3xs);
  font-weight: 700; color: #fff; text-transform: uppercase;
}
.card-meta { font-size: var(--text-xs); color: var(--text-secondary, #aaa); }
.group-badge {
  margin-left: 4px; padding: 0 5px; background: var(--bg-hover, #252830);
  border-radius: var(--border-radius-sm); font-size: var(--text-3xs); font-weight: 600; text-transform: uppercase;
}
.card-desc { font-size: var(--text-xs); color: var(--text-muted, #888); line-height: 1.4; }
.card-theme {
  font-size: var(--text-3xs); color: var(--accent-light, #9e7fcb);
  text-transform: capitalize; margin-top: 2px;
}

.no-results { text-align: center; padding: 30px; color: var(--text-muted, #666); font-size: var(--text-base); }
.link-btn { background: none; border: none; color: var(--accent-light, #9e7fcb); cursor: pointer; text-decoration: underline; font-size: inherit; }
</style>
