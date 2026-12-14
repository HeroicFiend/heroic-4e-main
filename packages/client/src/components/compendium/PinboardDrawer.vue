<script setup lang="ts">
/** Pinboard drawer: the shortlist collected while browsing. */
import { compendiumCategoryLabel } from '../../utils/compendiumCategoryLabel.js';
import { ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { usePins } from '../../composables/usePins.js';
import { useCollections } from '../../composables/useCollections.js';
import { copyText as copyToClipboard } from '../../utils/clipboard.js';

const emit = defineEmits<{ close: [] }>();
const router = useRouter();
const { pins, count, byCategory, remove, clear, exportText } = usePins();
const collections = useCollections();

/** The killer combo: pin monsters while browsing, send the whole group to
 *  the encounter builder in one tap (?addMonster= consumes the id list). */
function sendToEncounter(ids: string[]) {
  emit('close');
  router.push({ path: '/dm-tools/encounter-builder', query: { addMonster: ids.slice(0, 30).join(',') } });
}

/** Print every pinned monster's statblock in one compact run. */
const pinnedMonsterIds = computed(() =>
  pins.value.filter(p => p.category === 'monster').map(p => p.id));
function printMonsters() {
  emit('close');
  router.push({ path: '/print/statblocks', query: { ids: pinnedMonsterIds.value.slice(0, 60).join(',') } });
}

/** File the whole pinboard into a collection (existing or new). */
const fileOpen = ref(false);
const fileNewName = ref('');
const filedMsg = ref('');
function pinEntries() {
  return pins.value.map(p => ({ id: p.id, name: p.name, category: p.category, level: p.level }));
}
async function fileInto(collectionId: string, name: string) {
  const added = await collections.addEntries(collectionId, pinEntries());
  filedMsg.value = added > 0 ? `${added} filed into ${name}` : `Already all in ${name}`;
  setTimeout(() => { filedMsg.value = ''; }, 2500);
  fileOpen.value = false;
}
async function fileIntoNew() {
  const name = fileNewName.value.trim();
  if (!name) return;
  const id = await collections.create(name, pinEntries());
  if (id) {
    filedMsg.value = `${count.value} filed into ${name}`;
    setTimeout(() => { filedMsg.value = ''; }, 2500);
    fileNewName.value = '';
    fileOpen.value = false;
  }
}

const copied = ref(false);
async function copyAll() {
  // 0.8.351: utils/clipboard — a failed copy is a toast, never an unhandled rejection.
  if (!(await copyToClipboard(exportText()))) return;
  copied.value = true;
  setTimeout(() => { copied.value = false; }, 1500);
}

/** The compendium's own category names ("Magic Items", not "Item"). */
const catLabel = compendiumCategoryLabel;
</script>

<template>
  <div class="pin-backdrop" @click.self="emit('close')">
    <aside class="pin-drawer" role="dialog" aria-label="Pinned entries">
      <header class="pin-header">
        <h2 class="pin-title">★ Pinned <span class="pin-count">{{ count }}</span></h2>
        <button class="pin-close" aria-label="Close" @click="emit('close')">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
      </header>

      <p v-if="count === 0" class="pin-empty">
        Nothing pinned yet. Tap the ★ on any entry to collect it here —
        encounter drafts, loot parcels, feat shortlists.
      </p>

      <div v-else class="pin-body">
        <div v-for="[cat, list] in byCategory" :key="cat" class="pin-group">
          <h3 class="pin-group-title">
            {{ catLabel(cat) }} <span class="pin-group-count">{{ list.length }}</span>
            <button
              v-if="cat === 'monster'"
              class="pin-group-action"
              :title="`Add ${list.length === 1 ? 'this monster' : `these ${list.length} monsters`} to the encounter builder`"
              @click="sendToEncounter(list.map(p => p.id))"
            ><UiGlyph name="swords" /> To encounter</button>
            <button
              v-if="cat === 'monster'"
              class="pin-group-action"
              :title="`Print ${list.length === 1 ? 'this statblock' : `all ${list.length} statblocks`} on as few pages as possible`"
              @click="printMonsters"
            >⎙ Print</button>
          </h3>
          <div v-for="p in list" :key="p.id" class="pin-row">
            <router-link :to="`/entry/${p.id}`" class="pin-link" @click="emit('close')">
              {{ p.name }}<span v-if="p.level !== null" class="pin-level">Lvl {{ p.level }}</span>
            </router-link>
            <button class="pin-remove" :aria-label="`Unpin ${p.name}`" @click="remove(p.id)">
              <svg width="12" height="12" viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
            </button>
          </div>
        </div>
      </div>

      <footer v-if="count > 0" class="pin-footer pin-footer--stack">
        <div v-if="filedMsg" class="pin-filed-msg">{{ filedMsg }}</div>
        <div v-if="fileOpen && collections.signedIn.value" class="pin-file-panel">
          <button
            v-for="c in collections.myCollections.value"
            :key="c.id"
            class="pin-file-row"
            @click="fileInto(c.id, c.name)"
          >{{ c.name }} <span class="pin-file-count">{{ c.entryCount }}</span></button>
          <form class="pin-file-new" @submit.prevent="fileIntoNew">
            <input v-model="fileNewName" class="pin-file-input" maxlength="80" placeholder="New collection…" />
            <button class="pin-action" type="submit" :disabled="!fileNewName.trim()">Create</button>
          </form>
        </div>
        <div class="pin-footer-row">
          <button
            class="pin-action"
            :title="collections.signedIn.value ? 'Copy the pinboard into one of your collections' : 'Sign in to use collections'"
            :disabled="!collections.signedIn.value"
            @click="fileOpen = !fileOpen"
          >⚑ File into collection</button>
          <button class="pin-action" @click="copyAll">{{ copied ? 'Copied!' : 'Copy as text' }}</button>
          <button class="pin-action pin-action--danger" @click="clear">Clear all</button>
        </div>
      </footer>
    </aside>
  </div>
</template>

<style scoped>
.pin-backdrop {
  position: fixed;
  inset: 0;
  z-index: 200;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  justify-content: flex-end;
}
.pin-drawer {
  width: 380px;
  max-width: 94vw;
  height: 100%;
  background: var(--bg-secondary);
  border-left: 1px solid var(--border-primary);
  display: flex;
  flex-direction: column;
}
.pin-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border-primary);
}
.pin-title { font-size: var(--text-lg); font-weight: 700; }
.pin-count { color: var(--accent-gold); font-size: var(--text-sm); }
.pin-close {
  display: flex; align-items: center; justify-content: center;
  width: 36px; height: 36px;
  background: none; border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  color: var(--text-secondary); cursor: pointer;
}
.pin-close:hover { color: var(--text-primary); border-color: var(--accent-gold); }

.pin-empty { padding: var(--space-4); color: var(--text-muted); font-size: var(--text-sm); line-height: 1.5; }
.pin-body { flex: 1; overflow-y: auto; padding: var(--space-2) var(--space-3); }
.pin-group { margin-bottom: var(--space-3); }
.pin-group-title {
  font-size: var(--text-xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--text-muted);
  padding-bottom: 4px; border-bottom: 1px solid var(--border-subtle);
  margin-bottom: 4px;
}
.pin-group-count { color: var(--accent-gold); }
.pin-group-action {
  float: right;
  background: none;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-xs);
  font-family: inherit;
  padding: 2px 8px;
  cursor: pointer;
  text-transform: none;
  letter-spacing: normal;
}
.pin-group-action:hover { border-color: var(--accent-gold); color: var(--accent-gold); }
@media (pointer: coarse) { .pin-group-action { min-height: 36px; } }
.pin-row { display: flex; align-items: center; gap: var(--space-2); min-height: 36px; }
@media (pointer: coarse) { .pin-row { min-height: 44px; } }
.pin-link {
  flex: 1; min-width: 0;
  color: var(--text-primary); text-decoration: none;
  font-size: var(--text-sm);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.pin-link:hover { color: var(--accent-gold); text-decoration: none; }
.pin-level { margin-left: 6px; font-size: var(--text-xs); color: var(--text-muted); }
.pin-remove {
  display: flex; align-items: center; justify-content: center;
  width: 32px; height: 32px; flex-shrink: 0;
  background: none; border: none; border-radius: var(--border-radius-sm);
  color: var(--text-muted); cursor: pointer;
}
.pin-remove:hover { color: var(--accent-red, #d95b5b); background: var(--bg-hover); }
@media (pointer: coarse) { .pin-remove { width: 44px; height: 44px; } }

.pin-footer {
  display: flex; gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--border-primary);
}
.pin-footer--stack { flex-direction: column; }
.pin-footer-row { display: flex; gap: var(--space-2); }
.pin-filed-msg { font-size: var(--text-xs); color: var(--accent-gold); }
.pin-file-panel {
  display: flex; flex-direction: column; gap: 4px;
  max-height: 180px; overflow-y: auto;
  border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm);
  padding: var(--space-2);
}
.pin-file-row {
  display: flex; justify-content: space-between; gap: var(--space-2);
  background: none; border: none; text-align: left;
  color: var(--text-primary); font-size: var(--text-sm);
  padding: 6px 8px; border-radius: var(--border-radius-sm); cursor: pointer;
}
.pin-file-row:hover { background: var(--bg-hover); color: var(--accent-gold); }
.pin-file-count { color: var(--text-muted); font-size: var(--text-xs); }
.pin-file-new { display: flex; gap: var(--space-2); margin-top: 4px; }
.pin-file-input {
  flex: 1; min-width: 0;
  background: var(--bg-surface); border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary); font-size: var(--text-sm); padding: 6px 8px;
}
.pin-action {
  flex: 1; min-height: 40px;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary); font-size: var(--text-sm); font-family: inherit;
  cursor: pointer;
}
.pin-action:hover { border-color: var(--accent-gold); color: var(--text-primary); }
.pin-action--danger:hover { border-color: var(--accent-red, #d95b5b); color: var(--accent-red, #d95b5b); }
@media (pointer: coarse) { .pin-action { min-height: 44px; } }
</style>
