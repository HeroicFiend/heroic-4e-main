<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { Package, Rss, SearchX } from 'lucide-vue-next';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { useHomebrew } from '../composables/useHomebrew.js';
import PackCard from '../components/homebrew/PackCard.vue';
import HomebrewConflictsPanel from '../components/homebrew/HomebrewConflictsPanel.vue';
import type { HomebrewPack } from '@heroic4e/shared';
import { useToast } from '../composables/useToast.js';

const router = useRouter();
const auth = useAuthStore();
const homebrew = useHomebrew();
const toast = useToast();

// Own + subscribed packs, deduped — the conflict scan's input universe.
const allMyPacks = computed(() => {
  const seen = new Set<string>();
  const out = [] as typeof homebrew.myPacks.value;
  for (const p of [...homebrew.myPacks.value, ...homebrew.subscribedPacks.value]) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
});

type Tab = 'mine' | 'subscribed' | 'browse';
const activeTab = ref<Tab>('mine');
const myPackSearch = ref('');
const filteredMyPacks = computed(() => {
  const q = myPackSearch.value.toLowerCase().trim();
  if (!q) return homebrew.myPacks.value;
  return homebrew.myPacks.value.filter(p =>
    p.name.toLowerCase().includes(q)
    || p.description?.toLowerCase().includes(q)
    || p.tags?.some(t => t.toLowerCase().includes(q)));
});
const showCreateModal = ref(false);
const confirmDeleteId = ref<string | null>(null);
const browseSortBy = ref<'subscribers' | 'recent'>('recent');

// Create form state
const createForm = ref({
  name: '',
  description: '',
  visibility: 'private' as HomebrewPack['visibility'],
  tagsInput: '',
});
const createError = ref('');

onMounted(async () => {
  if (auth.isSignedIn) {
    homebrew.loadMyPacks();
    // Subscribed packs load eagerly too: the conflicts panel's scan universe
    // (allMyPacks) must include them even before the Subscribed tab is opened.
    homebrew.loadSubscribedPacks();
  }
});

// On a hard page load Firebase auth resolves AFTER mount — without this
// watcher "My Packs" stayed permanently empty until the user navigated
// away and back (same bug class as the characters list).
watch(() => auth.isSignedIn, (signedIn) => {
  if (signedIn && homebrew.myPacks.value.length === 0) {
    homebrew.loadMyPacks();
    homebrew.loadSubscribedPacks();
  }
});

async function onTabChange(tab: Tab) {
  activeTab.value = tab;
  if (tab === 'subscribed' && homebrew.subscribedPacks.value.length === 0) {
    await homebrew.loadSubscribedPacks();
  } else if (tab === 'browse' && homebrew.publicPacks.value.length === 0) {
    await homebrew.loadPublicPacks(browseSortBy.value);
  }
}

async function onBrowseSortChange() {
  await homebrew.loadPublicPacks(browseSortBy.value);
}

async function submitCreate() {
  if (!createForm.value.name.trim()) {
    createError.value = 'Pack name is required.';
    return;
  }
  createError.value = '';
  const tags = createForm.value.tagsInput
    .split(',')
    .map(t => t.trim().toLowerCase())
    .filter(Boolean);
  const id = await homebrew.createPack({
    name: createForm.value.name.trim(),
    description: createForm.value.description.trim(),
    visibility: createForm.value.visibility,
    tags,
  });
  if (id) {
    showCreateModal.value = false;
    createForm.value = { name: '', description: '', visibility: 'private', tagsInput: '' };
    router.push(`/homebrew/${id}`);
  } else {
    createError.value = homebrew.error.value ?? 'Failed to create pack.';
  }
}

async function onDelete(packId: string) {
  if (confirmDeleteId.value !== packId) {
    confirmDeleteId.value = packId;
    return;
  }
  confirmDeleteId.value = null;
  await homebrew.removePack(packId);
}

function onEdit(packId: string) {
  router.push(`/homebrew/${packId}?edit=1`);
}

// Awaited and caught: these ran bare, so any refusal became an unhandled
// rejection with no word to the player (telemetry, /homebrew — the pack's
// subscriber count, refused for every pack but your own until 0.8.317).
async function onSubscribe(packId: string) {
  try { await homebrew.subscribe(packId); }
  catch (e) { console.warn('[homebrew] subscribe failed', e); toast.error("Couldn't subscribe to that pack — check your connection and try again."); }
}

async function onUnsubscribe(packId: string) {
  try { await homebrew.unsubscribe(packId); }
  catch (e) { console.warn('[homebrew] unsubscribe failed', e); toast.error("Couldn't unsubscribe from that pack — check your connection and try again."); }
}

const isOwner = (packId: string) => {
  return homebrew.myPacks.value.some(p => p.id === packId);
};

function isSubbed(packId: string): boolean {
  return homebrew.subscribedPacks.value.some(p => p.id === packId);
}

// ── Pack file import (.h4e-pack.json + CBLoader .part) ────────
const importInput = ref<HTMLInputElement | null>(null);
const importing = ref(false);
const importError = ref('');

const API_BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

// .part review state — parse + conflict-check first, import after the user
// confirms what's inside.
const partReview = ref<{
  fileName: string;
  plan: import('../utils/partFile.js').PartImportPlanItem[];
  /** internal-id → owning pack name, for ids claimed by another pack */
  packFor: Record<string, string>;
  unsupported: Record<string, number>;
  warnings: string[];
  /** 0.8.351 (H-GIFT2): the file's pack-wide "hide items from players" default (a heroic4e .part export). */
  hiddenFromPlayers?: boolean;
} | null>(null);
const partImporting = ref(false);
/** 0.8.342: "Imported 400 of 900…" while a large file is written. */
const importProgress = ref('');
/** A .part this large is a game-data dump, not a pack (a user's 661-element Forgotten Heroes file is under 1 MB). */
const MAX_IMPORT_BYTES = 15 * 1024 * 1024;

async function onImportFile(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0];
  (ev.target as HTMLInputElement).value = '';
  if (!file) return;
  importing.value = true;
  importError.value = '';
  try {
    if (file.size > MAX_IMPORT_BYTES) {
      throw new Error(`This file is ${(file.size / 1024 / 1024).toFixed(1)} MB, and imports are limited to 15 MB. A file this size is usually a full game-data file; a homebrew .part is normally well under 2 MB.`);
    }
    const text = await file.text();
    if (/\.(part|xml)$/i.test(file.name) || text.trimStart().startsWith('<')) {
      await startPartImport(file.name, text);
      return;
    }
    const { parsePackExport } = await import('../utils/homebrewPackTransfer.js');
    const data = parsePackExport(text);
    const packId = await homebrew.createPack({
      name: data.pack.name,
      description: data.pack.description,
      visibility: 'private',
      tags: data.pack.tags,
    });
    if (!packId) throw new Error(homebrew.error.value ?? 'Could not create the pack.');
    const { saveHomebrewEntriesBulk, updateHomebrewPack } = await import('../firebaseHomebrew.js');
    // 0.8.351 (H-GIFT2): the pack's default first, so the entries that follow it are written hidden.
    if (data.pack.hiddenFromPlayers === true) await updateHomebrewPack(packId, { hiddenFromPlayers: true });
    await saveHomebrewEntriesBulk(packId, data.entries as Parameters<typeof saveHomebrewEntriesBulk>[1],
      (done, total) => { importProgress.value = `Imported ${done} of ${total}…`; });
    await refreshPacksEverywhere();
    router.push(`/homebrew/${packId}`);
  } catch (e) {
    importError.value = e instanceof Error ? e.message : 'Import failed.';
  } finally {
    importing.value = false;
    importProgress.value = '';
  }
}

async function startPartImport(fileName: string, xml: string) {
  const { parsePartFileXml, buildImportPlan, checkImportGuardrails } = await import('../utils/partFile.js');
  const parsed = parsePartFileXml(xml);
  if (parsed.elements.length === 0) {
    const unsup = Object.keys(parsed.unsupported);
    throw new Error(unsup.length > 0
      ? `This file only modifies official content (${unsup.join(', ')}) — that isn't supported yet.`
      : 'No rules elements found in this file.');
  }
  // Conflict check against official data. The guardrails below depend on it,
  // so a failed check blocks the import rather than skipping the check.
  const res = await fetch(`${API_BASE}/api/entries/exists`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ internalIds: parsed.elements.map(e => e.internalId) }),
  });
  if (!res.ok) throw new Error('Could not verify the file against the compendium — try again in a moment.');
  const officialIds = new Set<string>((await res.json()).existing ?? []);

  // Abuse guardrail: refuse files that are mostly official game data.
  // Overlays target official ids by design — they don't count as shadowed.
  const shadowed = parsed.elements.filter(e => !e.overlayTargetId && officialIds.has(e.internalId)).length;
  const blocked = checkImportGuardrails(parsed.elements.length, shadowed);
  if (blocked) throw new Error(blocked);

  // Cross-pack collisions: ids already claimed by another subscribed pack
  // still import (load-time precedence resolves them) — the review flags them.
  let claimedBy = new Map<string, string>();
  try {
    const { useBuilderHomebrew } = await import('../composables/useBuilderHomebrew.js');
    const builderHomebrew = useBuilderHomebrew();
    await builderHomebrew.init();
    claimedBy = builderHomebrew.getClaimedSourceIds();
  } catch { /* signed out or packs unreadable — no collision info */ }

  partReview.value = {
    fileName,
    plan: buildImportPlan(parsed.elements, officialIds, new Set(claimedBy.keys())),
    packFor: Object.fromEntries(claimedBy),
    unsupported: parsed.unsupported,
    warnings: parsed.warnings,
    ...(parsed.hiddenFromPlayers ? { hiddenFromPlayers: true } : {}),
  };
}

async function confirmPartImport() {
  const review = partReview.value;
  if (!review) return;
  partImporting.value = true;
  importError.value = '';
  try {
    const packName = review.fileName.replace(/\.(part|xml)$/i, '');
    const packId = await homebrew.createPack({
      name: packName,
      description: `Imported from ${review.fileName} (CBLoader part file).`,
      visibility: 'private',
      tags: ['part-import'],
    });
    if (!packId) throw new Error(homebrew.error.value ?? 'Could not create the pack.');
    const { saveHomebrewEntriesBulk, updateHomebrewPack } = await import('../firebaseHomebrew.js');
    if (review.hiddenFromPlayers) await updateHomebrewPack(packId, { hiddenFromPlayers: true });
    const drafts = review.plan
      .filter(item => item.status !== 'duplicate-in-file') // last definition won
      // 0.8.336: a campaign pack's copies of official elements stay out — the compendium has them (partFile.ts).
      .filter(item => item.status !== 'skipped-official')
      .map(item => item.draft as Parameters<typeof saveHomebrewEntriesBulk>[1][number]);
    // 0.8.353 (E-EXPORT3): each plain weapon saves the official weapon it is tied to (utils/weaponTieSave.ts) — the
    // pack's own .part export then carries it as the weapon's <Category>. Bounded; offline the file imports as authored.
    try {
      const { entriesWithWeaponTies } = await import('../utils/weaponTieSave.js');
      const tied = await Promise.race([entriesWithWeaponTies(drafts), new Promise<null>(res => setTimeout(() => res(null), 8000))]);
      if (tied) drafts.splice(0, drafts.length, ...tied);
    } catch { /* imported as authored */ }
    // 0.8.342: one batched write per few hundred elements instead of one write (and one full re-read of the pack)
    // per element — large files timed out or hit Firestore's write limits partway through.
    await saveHomebrewEntriesBulk(packId, drafts,
      (done, total) => { importProgress.value = `Imported ${done} of ${total}…`; });
    await refreshPacksEverywhere();
    partReview.value = null;
    router.push(`/homebrew/${packId}`);
  } catch (e) {
    importError.value = e instanceof Error ? e.message : 'Import failed.';
  } finally {
    partImporting.value = false;
    importProgress.value = '';
  }
}

/** A just-imported pack must show up in builder pickers and the Sources
 *  list immediately — the homebrew singleton otherwise caches the pack
 *  list from page load. */
async function refreshPacksEverywhere(): Promise<void> {
  try {
    const { useBuilderHomebrew } = await import('../composables/useBuilderHomebrew.js');
    await useBuilderHomebrew().reloadPacks();
  } catch { /* signed out or offline — pickers refresh on next reload */ }
}

const partPlanCounts = computed(() => {
  const plan = partReview.value?.plan ?? [];
  return {
    importable: plan.filter(p => p.status !== 'duplicate-in-file' && p.status !== 'skipped-official').length,
    shadows: plan.filter(p => p.status === 'shadows-official').length,
    skippedOfficial: plan.filter(p => p.status === 'skipped-official').length,
    dupes: plan.filter(p => p.status === 'duplicate-in-file').length,
    overlays: plan.filter(p => p.kind === 'overlay').length,
    collisions: plan.filter(p => p.status === 'collides-with-pack').length,
  };
});

function collidingPackName(item: import('../utils/partFile.js').PartImportPlanItem): string | null {
  const id = item.draft.sourceInternalId;
  return (id && partReview.value?.packFor[id]) || null;
}
</script>

<template>
  <div class="hb-page">
    <div class="hb-header">
      <h1 class="hb-title">Homebrew</h1>
      <div v-if="auth.isSignedIn" class="hb-header-actions">
        <button class="hb-import-btn" :disabled="importing" @click="importInput?.click()">
          {{ importing ? 'Importing…' : '⤒ Import Pack' }}
        </button>
        <button class="hb-create-btn" @click="showCreateModal = true">+ New Pack</button>
        <input ref="importInput" type="file" accept=".json,.h4e-pack.json,.part,.xml" class="hb-import-input" @change="onImportFile" />
      </div>
    </div>
    <p v-if="importError" class="hb-import-error">{{ importError }}</p>

    <!-- Sign-in prompt -->
    <div v-if="!auth.isSignedIn" class="hb-signin-prompt">
      <p>Build custom races, classes, powers, feats, items, and monsters — then use them in the character builder and VTT, and share packs with your table.</p>
      <button class="btn btn--primary" @click="auth.openAuthModal()">Sign In</button>
    </div>

    <!-- Tabs -->
    <div v-else class="hb-tabs">
      <button
        v-for="tab in (['mine', 'subscribed', 'browse'] as const)"
        :key="tab"
        class="hb-tab"
        :class="{ 'hb-tab--active': activeTab === tab }"
        @click="onTabChange(tab)"
      >
        <span v-if="tab === 'mine'">My Packs</span>
        <span v-else-if="tab === 'subscribed'">Subscribed</span>
        <span v-else>Browse</span>
      </button>
    </div>

    <!-- My Packs -->
    <div v-if="auth.isSignedIn && activeTab === 'mine'" class="hb-section">
      <!-- Cross-pack conflict diagnostics (renders only with 2+ packs) -->
      <HomebrewConflictsPanel :packs="allMyPacks" />
      <input
        v-if="homebrew.myPacks.value.length > 5"
        v-model="myPackSearch"
        type="search"
        class="hb-search"
        placeholder="Filter your packs…"
        aria-label="Filter your packs"
      />
      <div v-if="homebrew.loading.value" class="hb-loading"><UiLoading :rows="3" /></div>
      <UiEmptyState
        v-else-if="homebrew.myPacks.value.length === 0"
        compact
        :icon="Package"
        title="No packs yet"
        text="A pack holds your own monsters, powers, feats and items. Anything in it can be used in the builder and at the table."
      >
        <button type="button" class="btn btn--primary" @click="showCreateModal = true">Make a pack</button>
      </UiEmptyState>
      <div v-else class="hb-list">
        <PackCard
          v-for="pack in filteredMyPacks"
          :key="pack.id"
          :pack="pack"
          :is-owner="true"
          @click="router.push(`/homebrew/${pack.id}`)"
          @edit="onEdit(pack.id)"
          @delete="onDelete(pack.id)"
        />
      </div>
    </div>

    <!-- Subscribed -->
    <div v-else-if="auth.isSignedIn && activeTab === 'subscribed'" class="hb-section">
      <div v-if="homebrew.loading.value" class="hb-loading"><UiLoading :rows="3" /></div>
      <UiEmptyState
        v-else-if="homebrew.subscribedPacks.value.length === 0"
        compact
        :icon="Rss"
        title="No subscriptions yet"
        text="Subscribe to a public pack and its content shows up in your builder and compendium."
      >
        <button type="button" class="btn btn--secondary" @click="activeTab = 'browse'">Browse public packs</button>
      </UiEmptyState>
      <div v-else class="hb-list">
        <PackCard
          v-for="pack in homebrew.subscribedPacks.value"
          :key="pack.id"
          :pack="pack"
          :is-owner="false"
          :is-subscribed="true"
          @click="router.push(`/homebrew/${pack.id}`)"
          @unsubscribe="onUnsubscribe(pack.id)"
        />
      </div>
    </div>

    <!-- Browse Public -->
    <div v-else-if="auth.isSignedIn && activeTab === 'browse'" class="hb-section">
      <div class="hb-browse-controls">
        <label class="hb-sort-label">Sort by</label>
        <select class="hb-sort-select" v-model="browseSortBy" @change="onBrowseSortChange">
          <option value="recent">Most Recent</option>
          <option value="subscribers">Most Subscribers</option>
        </select>
      </div>
      <div v-if="homebrew.loading.value" class="hb-loading"><UiLoading :rows="3" /></div>
      <UiEmptyState
        v-else-if="homebrew.publicPacks.value.length === 0"
        compact
        :icon="SearchX"
        title="No public packs found"
        text="Nothing public matches yet. A pack you publish yourself will be listed here."
      />
      <div v-else class="hb-list">
        <PackCard
          v-for="pack in homebrew.publicPacks.value"
          :key="pack.id"
          :pack="pack"
          :is-owner="isOwner(pack.id)"
          :is-subscribed="isSubbed(pack.id)"
          @click="router.push(`/homebrew/${pack.id}`)"
          @edit="onEdit(pack.id)"
          @subscribe="onSubscribe(pack.id)"
          @unsubscribe="onUnsubscribe(pack.id)"
        />
      </div>
    </div>

    <!-- Create Pack Modal -->
    <Teleport to="body">
      <div v-if="showCreateModal" class="modal-overlay" @click.self="showCreateModal = false">
        <div class="modal">
          <div class="modal-header">
            <h3>New Homebrew Pack</h3>
            <button class="modal-close" aria-label="Close modal" @click="showCreateModal = false">×</button>
          </div>
          <div class="modal-body">
            <div class="form-field">
              <label class="form-label">Pack Name *</label>
              <input
                v-model="createForm.name"
                class="form-input"
                placeholder="e.g. Custom Ranger Powers"
                maxlength="80"
                @keydown.enter="submitCreate"
              />
            </div>
            <div class="form-field">
              <label class="form-label">Description</label>
              <textarea
                v-model="createForm.description"
                class="form-textarea"
                placeholder="What's in this pack?"
                rows="3"
                maxlength="500"
              />
            </div>
            <div class="form-field">
              <label class="form-label">Visibility</label>
              <select v-model="createForm.visibility" class="form-select">
                <option value="private">Private (only me)</option>
                <option value="unlisted">Unlisted (anyone with the link)</option>
                <option value="public">Public (anyone can find and subscribe)</option>
              </select>
            </div>
            <div class="form-field">
              <label class="form-label">Tags <span class="form-hint">(comma-separated)</span></label>
              <input
                v-model="createForm.tagsInput"
                class="form-input"
                placeholder="e.g. ranger, martial, dark-sun"
              />
            </div>
            <p v-if="createError" class="form-error">{{ createError }}</p>
          </div>
          <div class="modal-footer">
            <button class="modal-btn modal-btn--cancel" @click="showCreateModal = false">Cancel</button>
            <button
              class="modal-btn modal-btn--confirm"
              :disabled="homebrew.saving.value"
              @click="submitCreate"
            >
              {{ homebrew.saving.value ? 'Creating…' : 'Create Pack' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- .part file import review -->
    <Teleport to="body">
      <div v-if="partReview" class="modal-overlay" @click.self="partReview = null">
        <div class="modal part-review-modal">
          <h2 class="modal-title">Import {{ partReview.fileName }}</h2>
          <div class="modal-body">
            <p class="part-summary">
              <strong>{{ partPlanCounts.importable }}</strong> element{{ partPlanCounts.importable === 1 ? '' : 's' }} will import into a new pack.
              <span v-if="partPlanCounts.shadows > 0" class="part-flag part-flag--shadow">
                {{ partPlanCounts.shadows }} shadow official content (imported pack-local only)
              </span>
              <span v-if="partPlanCounts.overlays > 0" class="part-flag part-flag--overlay">
                {{ partPlanCounts.overlays }} {{ partPlanCounts.overlays === 1 ? 'modifies an official element' : 'modify official elements' }} (applied while homebrew is enabled)
              </span>
              <span v-if="partPlanCounts.collisions > 0" class="part-flag part-flag--shadow">
                {{ partPlanCounts.collisions }} id{{ partPlanCounts.collisions === 1 ? ' is' : 's are' }} already provided by another of your packs
              </span>
              <span v-if="partPlanCounts.dupes > 0" class="part-flag">
                {{ partPlanCounts.dupes }} duplicate id{{ partPlanCounts.dupes === 1 ? '' : 's' }} in the file (last definition wins)
              </span>
            </p>
            <p v-if="Object.keys(partReview.unsupported).length > 0" class="part-flag part-flag--shadow">
              Skipped directives that modify official content (not supported yet):
              {{ Object.entries(partReview.unsupported).map(([t, n]) => `${t}×${n}`).join(', ') }}
            </p>
            <p v-for="w in partReview.warnings" :key="w" class="part-flag">{{ w }}</p>
            <div class="part-list">
              <div v-for="(item, i) in partReview.plan" :key="i" class="part-row" :class="{ 'part-row--skip': item.status === 'duplicate-in-file' || item.status === 'skipped-official' }">
                <span class="part-row-name">{{ item.draft.name }}</span>
                <span class="part-row-type">{{ item.draft.fields['Element Type'] ?? item.draft.category }}</span>
                <span v-if="item.kind === 'overlay'" class="part-badge part-badge--overlay" title="Appends rules to an official element (CBLoader AppendNodes) — applied whenever homebrew is enabled">modifies official</span>
                <span v-else-if="item.status === 'shadows-official'" class="part-badge part-badge--shadow" title="An official element has this id — your version REPLACES it in your view (CBLoader-style override; toggle off any time under Sources)">overrides official</span>
                <span v-else-if="item.status === 'duplicate-in-file'" class="part-badge" title="Defined more than once in the file — the last definition is imported">duplicate</span>
                <span v-else-if="item.status === 'skipped-official'" class="part-badge" title="A copy of an official element the compendium already has — left out of the import (this file carries more such copies than the override allowance)">official copy — skipped</span>
                <span v-else-if="item.status === 'collides-with-pack'" class="part-badge part-badge--collide" title="Another pack you subscribe to already provides this id — both import; the last-loaded pack wins at build time">{{ collidingPackName(item) ? `conflicts with pack ${collidingPackName(item)}` : 'conflicts with another pack' }}</span>
              </div>
            </div>
            <p class="part-policy">Uploads must be your own homebrew or content permitted under the Fan Content Policy.</p>
          </div>
          <div class="modal-footer">
            <button class="modal-btn modal-btn--cancel" @click="partReview = null">Cancel</button>
            <button class="modal-btn modal-btn--confirm" :disabled="partImporting" @click="confirmPartImport">
              {{ partImporting ? (importProgress || 'Importing…') : `Import ${partPlanCounts.importable} Elements` }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.hb-page {
  max-width: 760px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.hb-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.hb-title {
  font-size: var(--text-2xl);
  font-weight: 700;
  margin: 0;
}

.hb-header-actions { display: flex; gap: 8px; align-items: center; }
.hb-import-input { display: none; }

/* ── .part review modal ── */
.part-review-modal { max-width: 560px; width: 92vw; }
.part-summary { font-size: var(--text-base); margin-bottom: 8px; }
.part-flag {
  display: block;
  font-size: var(--text-sm);
  color: var(--text-muted);
  margin: 4px 0;
}
.part-flag--shadow { color: var(--accent-gold, #c9a227); }
.part-list {
  max-height: 40vh;
  overflow-y: auto;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  margin: 8px 0;
}
.part-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  font-size: var(--text-sm);
  border-bottom: 1px solid var(--border-subtle);
}
.part-row:last-child { border-bottom: none; }
.part-row--skip { opacity: 0.45; }
.part-row-name { font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.part-row-type { color: var(--text-muted); font-size: var(--text-xs); white-space: nowrap; }
.part-badge {
  font-size: var(--text-2xs);
  font-weight: 700;
  padding: 1px 6px;
  border-radius: var(--border-radius-md);
  border: 1px solid var(--border-primary);
  color: var(--text-muted);
  white-space: nowrap;
}
.part-badge--shadow { border-color: var(--accent-gold, #c9a227); color: var(--accent-gold, #c9a227); }
.part-badge--overlay { border-color: var(--accent-blue, #5b8dd9); color: var(--accent-blue, #5b8dd9); }
.part-badge--collide { border-color: var(--accent-red); color: var(--accent-red); }
.part-flag--overlay { color: var(--accent-blue, #5b8dd9); }
.part-policy { font-size: var(--text-2xs); color: var(--text-muted); margin-top: 6px; }
.hb-import-error { margin: 6px 0 0; font-size: var(--text-sm); color: var(--accent-red); }
.hb-import-btn {
  padding: 7px 14px;
  background: none;
  border: 1px solid var(--border-primary, #333);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary, #bbb);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
}
.hb-import-btn:hover { border-color: var(--accent-gold, #c9a227); color: var(--accent-gold, #c9a227); }

.hb-create-btn {
  padding: 7px 18px;
  background: color-mix(in srgb, var(--accent-gold, #c9a227) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent-gold, #c9a227) 40%, transparent);
  border-radius: var(--border-radius-sm);
  color: var(--accent-gold, #c9a227);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
}
.hb-create-btn:hover { background: color-mix(in srgb, var(--accent-gold, #c9a227) 24%, transparent); }

.hb-signin-prompt {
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
.hb-signin-prompt p { color: var(--text-secondary); font-size: var(--text-sm); margin: 0; max-width: 460px; }

.hb-tabs {
  display: flex;
  gap: 2px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: 4px;
}
.hb-tab {
  flex: 1;
  padding: 6px 12px;
  border-radius: var(--border-radius);
  font-size: var(--text-sm);
  font-weight: 500;
  background: transparent;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
}
.hb-tab:hover { background: var(--bg-hover); color: var(--text-primary); }
.hb-tab--active { background: var(--bg-active); color: var(--text-primary); font-weight: 600; }

.hb-search {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  padding: 7px 12px;
  width: 100%;
  box-sizing: border-box;
  margin-bottom: var(--space-3);
}
.hb-search:focus { outline: none; border-color: var(--accent-gold); }

.hb-section { display: flex; flex-direction: column; gap: var(--space-3); }

.hb-loading, .hb-empty {
  text-align: center;
  color: var(--text-muted);
  font-size: var(--text-sm);
  padding: 32px 0;
}

.hb-list { display: flex; flex-direction: column; gap: var(--space-3); }

.hb-browse-controls {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.hb-sort-label { font-size: var(--text-sm); color: var(--text-secondary); }
.hb-sort-select {
  padding: 4px 8px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  cursor: pointer;
}

/* Modal */
.modal-overlay {
  position: fixed; inset: 0; background: rgba(0,0,0,0.6);
  z-index: 1000; display: flex; align-items: center; justify-content: center;
}
.modal {
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md); width: 440px; max-width: 95vw;
}
.modal-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border-subtle);
}
.modal-header h3 { margin: 0; font-size: var(--text-base); }
.modal-close { background: none; border: none; font-size: var(--text-xl); color: var(--text-muted); cursor: pointer; }
.modal-body { padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }
.modal-footer {
  display: flex; gap: var(--space-2); justify-content: flex-end;
  padding: var(--space-3) var(--space-4); border-top: 1px solid var(--border-subtle);
}
.modal-btn {
  padding: 6px 16px; border-radius: var(--border-radius); font-size: var(--text-sm); font-weight: 600;
  cursor: pointer; border: 1px solid;
}
.modal-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.modal-btn--cancel { border-color: var(--border-primary); color: var(--text-secondary); background: transparent; }
.modal-btn--cancel:hover { background: var(--bg-hover); }
.modal-btn--confirm { border-color: var(--accent-purple); color: var(--accent-purple); background: transparent; }
.modal-btn--confirm:hover:not(:disabled) { background: rgba(155,109,217,0.12); }

.form-field { display: flex; flex-direction: column; gap: 4px; }
.form-label { font-size: var(--text-xs); font-weight: 600; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.05em; }
.form-hint { font-weight: 400; text-transform: none; letter-spacing: 0; color: var(--text-muted); }
.form-input, .form-textarea, .form-select {
  padding: 7px 10px;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-family: inherit;
  width: 100%;
  box-sizing: border-box;
}
.form-input:focus, .form-textarea:focus, .form-select:focus {
 
  border-color: var(--accent-purple);
}
.form-textarea { resize: vertical; }
.form-error { font-size: var(--text-xs); color: var(--accent-red); margin: 0; }

@media (max-width: 767px) {
  .hb-page { padding: var(--space-4) var(--space-2); }
  .hb-header { flex-direction: column; align-items: flex-start; gap: var(--space-2); }
  .hb-create-btn { width: 100%; text-align: center; min-height: 44px; }
  .modal-close { min-width: 44px; min-height: 44px; display: flex; align-items: center; justify-content: center; }
}
</style>
