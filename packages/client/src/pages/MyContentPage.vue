<script setup lang="ts">
/**
 * MyContentPage — the signed-in home base (0.8.172 account-pages pass).
 *
 * Was: a plainer duplicate of /characters and /homebrew with raw-emoji
 * status icons. Now: a dashboard — one tile per thing you own (counts +
 * deep links, compendium tile language), the canonical MAPS manager
 * (maps have no other home), and a merged recent-activity feed.
 */
import { ref, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { listCharacters, listPrepDocs, type FirestoreCharacter, type SavedPrepDoc } from '../firebase.js';
import { listEditorMaps, deleteEditorMap, setEditorMapVisibility, type EditorMapMeta } from '../api/editorMaps.js';
import { nextMapVisibility, mapVisibilityLabel } from '../utils/mapVisibility.js';
import { useToast } from '../composables/useToast.js';
import { listMyCampaigns } from '../firebaseCampaigns.js';
import { listMyPacks } from '../firebaseHomebrew.js';
import { useCollections } from '../composables/useCollections.js';
import type { FirestoreCampaign, FirestoreHomebrewPack } from '@heroic4e/shared';
import { confirmDialog } from '../composables/useConfirmDialog.js';
import { formatDateRelative } from '../utils/formatDate.js';

const router = useRouter();
const auth = useAuthStore();
const toast = useToast();
const collections = useCollections();

const characters = ref<FirestoreCharacter[]>([]);
const maps = ref<(EditorMapMeta & { id: string })[]>([]);
const campaigns = ref<FirestoreCampaign[]>([]);
const packs = ref<FirestoreHomebrewPack[]>([]);
const encounters = ref<SavedPrepDoc[]>([]);
const loading = ref(true);

async function loadContent(uid: string): Promise<void> {
  loading.value = true;
  try {
    const [chars, mapsList, campsList, packList, encList] = await Promise.all([
      listCharacters(uid).catch(() => []),
      listEditorMaps().catch(() => []),
      listMyCampaigns(uid).catch(() => []),
      listMyPacks(uid).catch(() => []),
      listPrepDocs(uid, 'encounter').catch(() => []),
    ]);
    characters.value = chars;
    maps.value = mapsList;
    campaigns.value = campsList;
    packs.value = packList;
    encounters.value = encList;
  } finally {
    loading.value = false;
  }
}

watch(() => [auth.isAuthReady, auth.currentUser] as const, ([ready, user]) => {
  if (user?.uid) void loadContent(user.uid);
  else if (ready) loading.value = false;
}, { immediate: true });

// ── Tiles ────────────────────────────────────────────────────

const tiles = computed(() => [
  { label: 'Characters', count: characters.value.length, note: 'Builder saves, ready for the table', accent: 'gold', to: '/characters' },
  { label: 'Campaigns', count: campaigns.value.length, note: 'Tables you play at or run', accent: 'blue', to: '/campaigns' },
  { label: 'Homebrew Packs', count: packs.value.length, note: 'Your own monsters, items, and powers', accent: 'purple', to: '/homebrew' },
  { label: 'Collections', count: collections.myCollections.value.length, note: 'Curated compendium lists', accent: 'green', to: '/collections' },
  { label: 'Maps', count: maps.value.length, note: 'Map Builder scenes — managed below', accent: 'teal', to: '#maps' },
  { label: 'Saved Encounters', count: encounters.value.length, note: 'Prep docs from the Encounter Builder', accent: 'red', to: '/dm-tools/encounter-builder' },
]);

function openTile(to: string) {
  if (to === '#maps') {
    document.getElementById('maps-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else {
    router.push(to);
  }
}

// ── Maps manager (canonical home) ────────────────────────────

const mapSearch = ref('');
const filteredMaps = computed(() => {
  const q = mapSearch.value.toLowerCase().trim();
  return q ? maps.value.filter(m => m.name.toLowerCase().includes(q)) : maps.value;
});

async function onDeleteMap(mapId: string): Promise<void> {
  if (!(await confirmDialog({ title: 'Delete map?', message: 'This cannot be undone.', confirmLabel: 'Delete' }))) return;
  await deleteEditorMap(mapId);
  maps.value = maps.value.filter(m => m.id !== mapId);
}

/** 0.8.351 (V-PERM-B): the toggle writes `meta.visibility` (setEditorMapVisibility) — the field the rules and the
 *  community browse read. It wrote a top-level `visibility` before, so it never published a map. Leaving Public keeps a
 *  campaign share ('shared'), see utils/mapVisibility. */
async function onToggleMapVisibility(m: EditorMapMeta & { id: string }): Promise<void> {
  const next = nextMapVisibility(m);
  try {
    await setEditorMapVisibility(m.id, next);
    m.visibility = next;
  } catch (err) {
    console.warn('Map visibility change failed:', err);
    toast.error('Could not change the map\'s visibility — try again.');
  }
}

// ── Recent activity ──────────────────────────────────────────

interface ActivityRow { type: string; accent: string; name: string; when: number; to: string }

function toMillis(v: unknown): number {
  if (typeof v === 'number') return v;
  const t = (v as { toMillis?: () => number } | null | undefined)?.toMillis?.();
  return typeof t === 'number' ? t : 0;
}

const recent = computed<ActivityRow[]>(() => {
  const rows: ActivityRow[] = [
    ...characters.value.map(c => ({
      type: 'Character', accent: 'gold', name: c.name || 'Unnamed Character',
      when: toMillis(c.updatedAt), to: '/characters',
    })),
    ...maps.value.map(m => ({
      type: 'Map', accent: 'teal', name: m.name,
      when: toMillis(m.updatedAt), to: '#maps',
    })),
    ...packs.value.map(p => ({
      type: 'Homebrew', accent: 'purple', name: p.name,
      when: toMillis((p as { updatedAt?: unknown }).updatedAt), to: `/homebrew/${p.id}`,
    })),
    ...encounters.value.map(e => ({
      type: 'Encounter', accent: 'red', name: e.name,
      when: toMillis(e.updatedAt), to: '/dm-tools/encounter-builder',
    })),
  ];
  return rows.filter(r => r.when > 0).sort((a, b) => b.when - a.when).slice(0, 8);
});

</script>

<template>
  <div class="mc-page">
    <header class="mc-head">
      <h1>My Content</h1>
      <p class="mc-tagline">Everything you've made on Heroic 4e, in one place.</p>
    </header>

    <div v-if="!auth.isSignedIn && auth.isAuthReady" class="mc-signin">
      <p>Sign in to see your characters, maps, campaigns, homebrew, and collections.</p>
      <button class="btn-primary" @click="auth.openAuthModal()">Sign In</button>
    </div>

    <template v-else>
      <!-- Tiles -->
      <div class="mc-tiles">
        <button
          v-for="t in tiles"
          :key="t.label"
          class="mc-tile"
          :class="`mc-tile--${t.accent}`"
          @click="openTile(t.to)"
        >
          <span class="mc-tile-row">
            <span class="mc-tile-label">{{ t.label }}</span>
            <span class="mc-tile-count">{{ loading ? '…' : t.count }}</span>
          </span>
          <span class="mc-tile-note">{{ t.note }}</span>
        </button>
      </div>

      <!-- Recent activity -->
      <section v-if="recent.length" class="mc-section">
        <h2 class="mc-section-title">Recent activity</h2>
        <div class="mc-activity">
          <component
            :is="r.to.startsWith('#') ? 'button' : 'router-link'"
            v-for="(r, i) in recent"
            :key="i"
            :to="r.to.startsWith('#') ? undefined : r.to"
            class="mc-activity-row"
            @click="r.to.startsWith('#') ? openTile(r.to) : undefined"
          >
            <span class="mc-chip" :class="`mc-chip--${r.accent}`">{{ r.type }}</span>
            <span class="mc-activity-name">{{ r.name }}</span>
            <span class="mc-activity-when">{{ formatDateRelative(r.when) }}</span>
          </component>
        </div>
      </section>

      <!-- Maps manager -->
      <section id="maps-section" class="mc-section">
        <div class="mc-section-head">
          <h2 class="mc-section-title">Maps</h2>
          <input
            v-if="maps.length > 5"
            v-model="mapSearch"
            type="search"
            class="mc-search"
            placeholder="Filter maps…"
            aria-label="Filter maps"
          />
          <router-link class="btn-ghost" to="/dm-tools/map-editor">Open Map Builder</router-link>
        </div>

        <div v-if="loading" class="mc-empty"><UiLoading :rows="5" /></div>
        <div v-else-if="maps.length === 0" class="mc-empty">
          No maps yet — build battle maps in the
          <router-link to="/dm-tools/map-editor" class="mc-link">Map Builder</router-link>,
          or drop an image straight onto the VTT.
        </div>
        <div v-else class="mc-list">
          <div v-for="m in filteredMaps" :key="m.id" class="mc-row">
            <div class="mc-row-main">
              <span class="mc-row-name">{{ m.name }}</span>
              <span class="mc-row-meta">{{ formatDateRelative(m.updatedAt) }}</span>
            </div>
            <button
              class="mc-chip mc-chip--toggle"
              :class="mapVisibilityLabel(m) === 'Public' ? 'mc-chip--green' : ''"
              :title="mapVisibilityLabel(m) === 'Public'
                ? `Anyone can view — click to make ${nextMapVisibility(m) === 'shared' ? 'it shared with your campaigns and people only' : 'private'}`
                : mapVisibilityLabel(m) === 'Shared' ? 'Shared with your campaigns or people — click to make public' : 'Only you — click to make public'"
              @click="onToggleMapVisibility(m)"
            >{{ mapVisibilityLabel(m) }}</button>
            <div class="mc-row-actions">
              <button class="btn-ghost btn-sm" @click="router.push({ name: 'map-editor', query: { loadMap: m.id } })">Open</button>
              <button class="btn-danger btn-sm" @click="onDeleteMap(m.id)">Delete</button>
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.mc-page {
  max-width: 960px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.mc-head h1 { margin: 0 0 4px; }
.mc-tagline { margin: 0; color: var(--text-secondary); font-size: var(--text-sm); }

.mc-signin {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: 28px 24px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
.mc-signin p { margin: 0; color: var(--text-secondary); font-size: var(--text-sm); }

/* Tile grid — the compendium category-card language. */
.mc-tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: var(--space-3);
}

.mc-tile {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  padding: var(--space-3) var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-left-width: 3px;
  border-radius: var(--border-radius-md);
  cursor: pointer;
  color: inherit;
  font: inherit;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.mc-tile:hover { background: var(--bg-hover); }

.mc-tile--gold   { border-left-color: var(--accent-gold); }
.mc-tile--blue   { border-left-color: var(--accent-blue); }
.mc-tile--purple { border-left-color: #9d6fd0; }
.mc-tile--green  { border-left-color: #3fa860; }
.mc-tile--teal   { border-left-color: #3aa8a0; }
.mc-tile--red    { border-left-color: var(--accent-red); }

.mc-tile-row { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); }
.mc-tile-label { font-weight: 700; color: var(--text-primary); font-size: var(--text-base); }
.mc-tile-count { font-weight: 700; font-variant-numeric: tabular-nums; color: var(--text-secondary); }
.mc-tile-note { font-size: var(--text-xs); color: var(--text-muted); }

.mc-section { display: flex; flex-direction: column; gap: var(--space-3); }
.mc-section-head { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
.mc-section-title {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  flex: 1;
}
.mc-search {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  padding: 6px 10px;
  min-width: 180px;
}

.mc-activity, .mc-list {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.mc-activity-row, .mc-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-subtle);
  text-decoration: none;
  color: inherit;
  background: none;
  border-left: none;
  border-right: none;
  border-top: none;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.mc-activity-row:last-child, .mc-row:last-child { border-bottom: none; }
.mc-activity-row:hover, .mc-row:hover { background: var(--bg-hover); }
.mc-row { cursor: default; }

.mc-activity-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  font-size: var(--text-sm);
  color: var(--text-primary);
}
.mc-activity-when { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; }

.mc-chip {
  font-size: var(--text-3xs);
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-primary);
  color: var(--text-secondary);
  white-space: nowrap;
  background: none;
}
.mc-chip--gold   { border-color: color-mix(in srgb, var(--accent-gold) 50%, transparent); color: var(--accent-gold); }
.mc-chip--blue   { border-color: color-mix(in srgb, var(--accent-blue) 50%, transparent); color: var(--accent-blue); }
.mc-chip--purple { border-color: color-mix(in srgb, #9d6fd0 50%, transparent); color: #9d6fd0; }
.mc-chip--green  { border-color: color-mix(in srgb, #3fa860 50%, transparent); color: #3fa860; }
.mc-chip--teal   { border-color: color-mix(in srgb, #3aa8a0 50%, transparent); color: #3aa8a0; }
.mc-chip--red    { border-color: color-mix(in srgb, var(--accent-red) 50%, transparent); color: var(--accent-red); }
.mc-chip--toggle { cursor: pointer; font: inherit; font-size: var(--text-3xs); font-weight: 700; }
/* :not(.mc-chip--green) so hovering a Public chip keeps its green border */
.mc-chip--toggle:hover:not(.mc-chip--green) { border-color: var(--accent-gold); }

.mc-row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.mc-row-name {
  font-weight: 600;
  font-size: var(--text-sm);
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mc-row-meta { font-size: var(--text-xs); color: var(--text-muted); }
.mc-row-actions { display: flex; gap: var(--space-2); flex-shrink: 0; }

.mc-empty { color: var(--text-muted); font-size: var(--text-sm); padding: 18px; text-align: center; }
.mc-link { color: var(--accent-gold); text-decoration: none; }
.mc-link:hover { text-decoration: underline; }

.btn-primary {
  background: var(--accent-gold);
  border: 1px solid var(--accent-gold);
  color: var(--bg-primary);
  border-radius: var(--border-radius-sm);
  padding: 8px 14px;
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
}
.btn-ghost {
  background: none;
  border: 1px solid var(--border-primary);
  color: var(--text-primary);
  border-radius: var(--border-radius-sm);
  padding: 6px 10px;
  font-size: var(--text-xs);
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
}
.btn-ghost:hover { border-color: var(--accent-gold); }
.btn-danger {
  background: none;
  border: 1px solid color-mix(in srgb, var(--accent-red) 40%, transparent);
  color: var(--accent-red);
  border-radius: var(--border-radius-sm);
  padding: 6px 10px;
  font-size: var(--text-xs);
  cursor: pointer;
}
.btn-sm { padding: 4px 10px; }

@media (max-width: 480px) {
  .mc-page { padding: var(--space-3) var(--space-2); }
  .mc-tiles { grid-template-columns: 1fr 1fr; }
  .mc-activity-when { display: none; }
}
</style>
