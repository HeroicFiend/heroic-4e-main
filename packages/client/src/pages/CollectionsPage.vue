<script setup lang="ts">
import { FolderOpen as EmptyIcon } from 'lucide-vue-next';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
/**
 * Collections manager — every list you've filed entries into: rename,
 * annotate, reorder, share by link, export (Markdown for Discord, JSON
 * for portability), import, print monster statblocks, or send a
 * collection's monsters straight to the Encounter Builder.
 */
import { ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { useCollections } from '../composables/useCollections.js';
import { useAuthStore } from '../stores/auth.js';
import { confirmDialog } from '../composables/useConfirmDialog.js';
import type { UserCollection } from '../firebaseCollections.js';
import { copyText as copyToClipboard } from '../utils/clipboard.js';

const router = useRouter();
const collections = useCollections();
const auth = useAuthStore();

const expanded = ref<string | null>(null);
const newName = ref('');
const creating = ref(false);
const renamingId = ref<string | null>(null);
const renameDraft = ref('');
const noteDraft = ref<Record<string, string>>({});
const copiedId = ref<string | null>(null);
const importOpen = ref(false);
const importText = ref('');
const importError = ref(false);

const list = computed(() => collections.myCollections.value);

async function createNew() {
  const name = newName.value.trim();
  if (!name || creating.value) return;
  creating.value = true;
  try {
    const id = await collections.create(name);
    if (id) { newName.value = ''; expanded.value = id; }
  } finally { creating.value = false; }
}

function startRename(c: UserCollection) {
  renamingId.value = c.id;
  renameDraft.value = c.name;
}
async function commitRename() {
  if (renamingId.value && renameDraft.value.trim()) {
    await collections.rename(renamingId.value, renameDraft.value);
  }
  renamingId.value = null;
}

async function removeCollection(c: UserCollection) {
  if (!(await confirmDialog({
    title: `Delete "${c.name}"?`,
    message: 'The collection is removed for good. The entries themselves stay in the compendium, of course.',
    confirmLabel: 'Delete',
  }))) return;
  await collections.remove(c.id);
  if (expanded.value === c.id) expanded.value = null;
}

async function toggleShare(c: UserCollection) {
  await collections.setVisibility(c.id, c.visibility === 'unlisted' ? 'private' : 'unlisted');
}

function shareUrl(c: UserCollection): string {
  return `${window.location.origin}/collections/${c.id}`;
}

function copyLink(c: UserCollection) {
  // 0.8.351: utils/clipboard (timeout + fallback; a failure is a toast, never an unhandled rejection).
  void copyToClipboard(shareUrl(c)).then((ok) => {
    if (!ok) return;
    copiedId.value = c.id;
    setTimeout(() => { if (copiedId.value === c.id) copiedId.value = null; }, 1500);
  });
}

function downloadText(filename: string, text: string, mime: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'collection';
}

const exportMd = (c: UserCollection) => downloadText(`${slug(c.name)}.md`, collections.exportMarkdown(c), 'text/markdown');
const exportJson = (c: UserCollection) => downloadText(`${slug(c.name)}.json`, collections.exportJson(c), 'application/json');

async function copyMarkdown(c: UserCollection) {
  // 0.8.351: utils/clipboard (timeout + fallback; a failure is a toast, never an unhandled rejection).
  if (!(await copyToClipboard(collections.exportMarkdown(c)))) return;
  copiedId.value = 'md:' + c.id;
  setTimeout(() => { if (copiedId.value === 'md:' + c.id) copiedId.value = null; }, 1500);
}

async function doImport() {
  importError.value = false;
  const id = await collections.importJson(importText.value);
  if (id) {
    importText.value = '';
    importOpen.value = false;
    expanded.value = id;
  } else {
    importError.value = true;
  }
}

function monstersOf(c: UserCollection) {
  return c.entries.filter(e => e.category === 'monster');
}

function printMonsters(c: UserCollection) {
  const ids = monstersOf(c).map(e => e.id);
  if (!ids.length) return;
  router.push({ path: '/print/statblocks', query: { ids: ids.slice(0, 60).join(',') } });
}

function printAll(c: UserCollection) {
  if (!c.entries.length) return;
  router.push({ path: '/print/statblocks', query: { ids: c.entries.slice(0, 60).map(e => e.id).join(',') } });
}

function sendToEncounter(c: UserCollection) {
  const ids = monstersOf(c).map(e => e.id);
  if (!ids.length) return;
  router.push({ path: '/dm-tools/encounter-builder', query: { addMonster: ids.slice(0, 30).join(',') } });
}

function saveNote(collectionId: string, entryId: string) {
  const key = `${collectionId}:${entryId}`;
  void collections.setNote(collectionId, entryId, noteDraft.value[key] ?? '');
  delete noteDraft.value[key];
}

function noteKey(collectionId: string, entryId: string): string {
  return `${collectionId}:${entryId}`;
}
</script>

<template>
  <div class="collections-page">
    <header class="coll-head">
      <h1>Collections</h1>
      <p class="coll-tagline">
        File compendium entries into named lists — build guides, campaign prep, wishlists.
        Star entries with ⚐ anywhere in the compendium; pinned ★ entries float to the top
        of every builder list automatically.
      </p>
    </header>

    <div v-if="!collections.signedIn.value" class="coll-signin-card">
      <p>Collections live on your account so they follow you to any device and can be shared with your table.</p>
      <button class="btn-primary" @click="auth.openAuthModal()">Sign in to start collecting</button>
    </div>

    <template v-else>
      <div class="coll-create">
        <input
          v-model="newName"
          class="coll-input"
          type="text"
          maxlength="80"
          placeholder="New collection name (e.g. Undead night, Skald guide, Loot ideas)…"
          @keyup.enter="createNew"
        />
        <button class="btn-primary" :disabled="!newName.trim() || creating" @click="createNew">Create</button>
        <button class="btn-ghost" @click="importOpen = !importOpen">Import</button>
      </div>

      <div v-if="importOpen" class="coll-import">
        <textarea
          v-model="importText"
          class="coll-import-text"
          rows="4"
          placeholder='Paste a collection JSON export here ({"format":"heroic4e-collection", ...})'
        ></textarea>
        <div class="coll-import-row">
          <span v-if="importError" class="coll-import-err">That doesn't look like a collection export.</span>
          <button class="btn-primary" :disabled="!importText.trim()" @click="doImport">Import collection</button>
        </div>
      </div>

      <UiEmptyState
        v-if="collections.ready.value && list.length === 0" :icon="EmptyIcon" title="No collections yet"
        text="A collection is a named list of compendium entries: a build guide, a night's monsters, a wishlist. Name one above, or file an entry from its flag button anywhere in the compendium."
      >
        <router-link class="btn btn--primary" to="/compendium">Open the compendium</router-link>
      </UiEmptyState>

      <section v-for="c in list" :key="c.id" class="coll-card">
        <div class="coll-card-head" @click="expanded = expanded === c.id ? null : c.id">
          <template v-if="renamingId === c.id">
            <input
              v-model="renameDraft"
              class="coll-input coll-rename"
              maxlength="80"
              @click.stop
              @keyup.enter="commitRename"
              @blur="commitRename"
            />
          </template>
          <template v-else>
            <h2 class="coll-name">{{ c.name }}</h2>
          </template>
          <span class="coll-count">{{ c.entryCount }} {{ c.entryCount === 1 ? 'entry' : 'entries' }}</span>
          <span v-if="c.visibility === 'unlisted'" class="coll-shared-chip" title="Anyone with the link can view">shared</span>
          <span class="coll-chevron">{{ expanded === c.id ? '▾' : '▸' }}</span>
        </div>

        <div v-if="expanded === c.id" class="coll-body">
          <div class="coll-actions">
            <button class="btn-ghost" @click="startRename(c)">Rename</button>
            <button class="btn-ghost" @click="toggleShare(c)">
              {{ c.visibility === 'unlisted' ? 'Make private' : 'Share by link' }}
            </button>
            <button v-if="c.visibility === 'unlisted'" class="btn-ghost" @click="copyLink(c)">
              {{ copiedId === c.id ? 'Copied!' : 'Copy link' }}
            </button>
            <button class="btn-ghost" @click="copyMarkdown(c)" title="Markdown with links — pasteable into Discord">
              {{ copiedId === 'md:' + c.id ? 'Copied!' : 'Copy as text' }}
            </button>
            <button class="btn-ghost" @click="exportMd(c)">Export .md</button>
            <button class="btn-ghost" @click="exportJson(c)">Export .json</button>
            <button v-if="monstersOf(c).length" class="btn-ghost" @click="printMonsters(c)">
              Print statblocks ({{ monstersOf(c).length }})
            </button>
            <button v-else-if="c.entries.length" class="btn-ghost" @click="printAll(c)">Print entries</button>
            <button v-if="monstersOf(c).length" class="btn-ghost" @click="sendToEncounter(c)">
              → Encounter Builder
            </button>
            <button class="btn-danger" @click="removeCollection(c)">Delete</button>
          </div>

          <p v-if="c.visibility === 'unlisted'" class="coll-share-note">
            Anyone with the link can view this collection (it isn't listed anywhere).
          </p>

          <p v-if="c.entries.length === 0" class="coll-empty">Empty — file entries here with the ⚐ button anywhere in the compendium.</p>

          <ul class="coll-entries">
            <li v-for="(e, i) in c.entries" :key="e.id" class="coll-entry">
              <div class="coll-entry-row">
                <div class="coll-entry-move">
                  <button class="mv-btn" :disabled="i === 0" aria-label="Move up" @click="collections.moveEntry(c.id, e.id, -1)">▲</button>
                  <button class="mv-btn" :disabled="i === c.entries.length - 1" aria-label="Move down" @click="collections.moveEntry(c.id, e.id, 1)">▼</button>
                </div>
                <router-link class="coll-entry-name" :to="`/entry/${e.id}`">{{ e.name }}</router-link>
                <span class="coll-entry-meta">{{ collections.labelFor(e.category) }}{{ e.level !== null ? ` · Lvl ${e.level}` : '' }}</span>
                <button class="btn-ghost btn-sm" @click="noteDraft[noteKey(c.id, e.id)] = noteDraft[noteKey(c.id, e.id)] ?? e.note ?? ''">
                  {{ e.note ? 'Edit note' : 'Add note' }}
                </button>
                <button class="btn-ghost btn-sm" aria-label="Remove from collection" @click="collections.removeEntry(c.id, e.id)">✕</button>
              </div>
              <p v-if="e.note && noteDraft[noteKey(c.id, e.id)] === undefined" class="coll-entry-note">{{ e.note }}</p>
              <div v-if="noteDraft[noteKey(c.id, e.id)] !== undefined" class="coll-note-edit">
                <input
                  v-model="noteDraft[noteKey(c.id, e.id)]"
                  class="coll-input"
                  maxlength="500"
                  placeholder="Why is this here? (shows in shared views too)"
                  @keyup.enter="saveNote(c.id, e.id)"
                />
                <button class="btn-primary btn-sm" @click="saveNote(c.id, e.id)">Save</button>
              </div>
            </li>
          </ul>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.collections-page {
  max-width: 860px;
  margin: 0 auto;
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.coll-head h1 { margin: 0 0 var(--space-2); }
.coll-tagline { color: var(--text-secondary); font-size: var(--text-sm); margin: 0; max-width: 60ch; }

.coll-signin-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-md);
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  align-items: flex-start;
}

.coll-create { display: flex; gap: var(--space-2); flex-wrap: wrap; }
.coll-input {
  flex: 1;
  min-width: 220px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  padding: 8px 10px;
}

.coll-import {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.coll-import-text {
  width: 100%;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-xs);
  font-family: var(--font-mono);
  padding: 8px;
}
.coll-import-row { display: flex; align-items: center; gap: var(--space-3); justify-content: flex-end; }
.coll-import-err { color: var(--accent-red, #d95b5b); font-size: var(--text-sm); }

.coll-empty { color: var(--text-secondary); font-size: var(--text-sm); }

.coll-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-md);
  overflow: hidden;
}
.coll-card-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  cursor: pointer;
}
.coll-card-head:hover { background: var(--bg-hover); }
.coll-name { margin: 0; font-size: var(--text-base); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.coll-rename { flex: 1; }
.coll-count { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; }
.coll-shared-chip {
  font-size: var(--text-xs);
  color: var(--accent-gold);
  border: 1px solid var(--accent-gold);
  border-radius: 999px;
  padding: 0 8px;
}
.coll-chevron { color: var(--text-muted); }

.coll-body { padding: 0 var(--space-4) var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }
.coll-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.coll-share-note { font-size: var(--text-xs); color: var(--text-muted); margin: 0; }

.coll-entries { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.coll-entry { border-top: 1px solid var(--border-subtle); padding: var(--space-2) 0; }
.coll-entry-row { display: flex; align-items: center; gap: var(--space-2); }
.coll-entry-move { display: flex; flex-direction: column; }
.mv-btn {
  background: none; border: none; color: var(--text-muted);
  font-size: var(--text-3xs); line-height: 1.1; cursor: pointer; padding: 1px 4px;
}
.mv-btn:hover:not(:disabled) { color: var(--accent-gold); }
.mv-btn:disabled { opacity: 0.3; cursor: default; }
.coll-entry-name {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--text-primary); text-decoration: none; font-weight: 600; font-size: var(--text-sm);
}
.coll-entry-name:hover { color: var(--accent-gold); }
.coll-entry-meta { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; }
.coll-entry-note { margin: 2px 0 0 34px; font-size: var(--text-xs); color: var(--text-secondary); font-style: italic; }
.coll-note-edit { display: flex; gap: var(--space-2); margin: var(--space-2) 0 0 34px; }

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
.btn-primary:disabled { opacity: 0.5; cursor: default; }
.btn-ghost {
  background: none;
  border: 1px solid var(--border-subtle);
  color: var(--text-primary);
  border-radius: var(--border-radius-sm);
  padding: 6px 10px;
  font-size: var(--text-xs);
  cursor: pointer;
}
.btn-ghost:hover { border-color: var(--accent-gold); }
.btn-danger {
  background: none;
  border: 1px solid var(--accent-red, #d95b5b);
  color: var(--accent-red, #d95b5b);
  border-radius: var(--border-radius-sm);
  padding: 6px 10px;
  font-size: var(--text-xs);
  cursor: pointer;
}
.btn-sm { padding: 3px 8px; }

@media (max-width: 480px) {
  .coll-entry-meta { display: none; }
}
</style>
