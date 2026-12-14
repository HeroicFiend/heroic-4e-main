<script setup lang="ts">
import { ref, onMounted } from 'vue';
import type { DeepReadonly } from 'vue';
import type { FirestoreCampaign, FirestoreHomebrewPack } from '@heroic4e/shared';
import { listMyPacks } from '../../firebaseHomebrew.js';
import { listEditorMaps, type EditorMapMeta } from '../../api/editorMaps.js';
import { shareMonsterPack, unshareMonsterPack, shareMap, removeMapFromCampaign } from '../../firebaseCampaigns.js';
import { useFirebaseAuth } from '../../firebase.js';

const props = defineProps<{
  campaign: DeepReadonly<FirestoreCampaign>;
}>();

const emit = defineEmits<{ (e: 'close'): void; (e: 'updated'): void }>();

const { currentUser } = useFirebaseAuth();
const activeTab = ref<'packs' | 'maps'>('packs');
const saving = ref(false);
const status = ref('');

// ── Homebrew Packs ───────────────────────────────────────────────────────────

const myPacks = ref<FirestoreHomebrewPack[]>([]);
const loadingPacks = ref(false);

const sharedPackIds = ref(new Set(props.campaign.sharedMonsterPackIds ?? []));

onMounted(async () => {
  if (!currentUser.value) return;
  loadingPacks.value = true;
  try {
    const packs = await listMyPacks(currentUser.value.uid);
    myPacks.value = packs;
  } catch (err) {
    console.error('Failed to load packs:', err);
  } finally {
    loadingPacks.value = false;
  }
});

function togglePack(packId: string): void {
  if (sharedPackIds.value.has(packId)) {
    sharedPackIds.value.delete(packId);
  } else {
    sharedPackIds.value.add(packId);
  }
}

// ── Maps ─────────────────────────────────────────────────────────────────────

const myMaps = ref<(EditorMapMeta & { id: string })[]>([]);
const loadingMaps = ref(false);

const sharedMapIdSet = ref(new Set(props.campaign.sharedMapIds ?? []));

async function loadMaps(): Promise<void> {
  if (myMaps.value.length > 0) return;
  loadingMaps.value = true;
  try {
    myMaps.value = await listEditorMaps();
  } catch (err) {
    console.error('Failed to load maps:', err);
    status.value = 'Sign in to load saved maps.';
  } finally {
    loadingMaps.value = false;
  }
}

function toggleMap(mapId: string): void {
  if (sharedMapIdSet.value.has(mapId)) {
    sharedMapIdSet.value.delete(mapId);
  } else {
    sharedMapIdSet.value.add(mapId);
  }
}

function switchTab(tab: typeof activeTab.value): void {
  activeTab.value = tab;
  if (tab === 'maps') void loadMaps();
}

// ── Save ─────────────────────────────────────────────────────────────────────

async function save(): Promise<void> {
  saving.value = true;
  status.value = '';
  try {
    const currentPacks = new Set(props.campaign.sharedMonsterPackIds ?? []);
    const currentMaps = new Set(props.campaign.sharedMapIds ?? []);

    // Diff packs
    for (const id of sharedPackIds.value) {
      if (!currentPacks.has(id)) await shareMonsterPack(props.campaign.id, id);
    }
    for (const id of currentPacks) {
      if (!sharedPackIds.value.has(id)) await unshareMonsterPack(props.campaign.id, id);
    }

    // Diff maps
    for (const id of sharedMapIdSet.value) {
      if (!currentMaps.has(id)) await shareMap(props.campaign.id, id);
    }
    for (const id of currentMaps) {
      // lane F2: the one removal for every door (firebaseCampaigns.removeMapFromCampaign): the heroes on the map go to the
      // map the table lands on, its other tokens and their tracker rows go with it — an untick used to leave them waiting
      // on a map nobody could open.
      if (!sharedMapIdSet.value.has(id)) await removeMapFromCampaign(props.campaign.id, id);
    }

    status.value = 'Saved!';
    emit('updated');
    setTimeout(() => emit('close'), 500);
  } catch (err) {
    console.error('Failed to save:', err);
    status.value = 'Failed to save changes.';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="modal-backdrop" @click.self="$emit('close')">
      <div class="share-modal">
        <div class="modal-header">
          <h3>Share Content to {{ campaign.name }}</h3>
          <button class="modal-close" @click="$emit('close')">✕</button>
        </div>

        <div class="modal-tabs">
          <button class="tab" :class="{ active: activeTab === 'packs' }" @click="switchTab('packs')">
            Homebrew Packs
          </button>
          <button class="tab" :class="{ active: activeTab === 'maps' }" @click="switchTab('maps')">
            Maps
          </button>
        </div>

        <div class="modal-body">
          <!-- Packs tab -->
          <div v-if="activeTab === 'packs'">
            <p class="tab-desc">Select homebrew packs to share with this campaign. Monsters in shared packs will be available in the campaign's monster library.</p>
            <div v-if="loadingPacks" class="loading">Loading your packs...</div>
            <div v-else-if="myPacks.length === 0" class="loading">No homebrew packs found. Create one in the Homebrew section.</div>
            <div v-else class="item-list">
              <label v-for="pack in myPacks" :key="pack.id" class="share-item">
                <input type="checkbox" :checked="sharedPackIds.has(pack.id)" @change="togglePack(pack.id)" />
                <div class="item-info">
                  <span class="item-name">{{ pack.name }}</span>
                  <span class="item-meta">{{ pack.entryCount }} entries · {{ pack.visibility }}</span>
                </div>
              </label>
            </div>
          </div>

          <!-- Maps tab -->
          <div v-if="activeTab === 'maps'">
            <p class="tab-desc">Select maps to share with this campaign. Shared maps can be loaded into VTT sessions by the DM.</p>
            <div v-if="loadingMaps" class="loading">Loading your maps...</div>
            <div v-else-if="myMaps.length === 0" class="loading">No saved maps. Create and save a map in the Map Builder.</div>
            <div v-else class="item-list">
              <label v-for="map in myMaps" :key="map.id" class="share-item">
                <input type="checkbox" :checked="sharedMapIdSet.has(map.id)" @change="toggleMap(map.id)" />
                <div class="item-info">
                  <span class="item-name">{{ map.name || 'Untitled Map' }}</span>
                  <span class="item-meta">Updated {{ new Date(map.updatedAt).toLocaleDateString() }}</span>
                </div>
              </label>
            </div>
          </div>

          <div v-if="status" class="status-msg">{{ status }}</div>
        </div>

        <div class="modal-actions">
          <button class="action-btn" @click="$emit('close')">Cancel</button>
          <button class="action-btn action-btn--primary" :disabled="saving" @click="save">
            {{ saving ? 'Saving...' : 'Save Changes' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-backdrop {
  position: fixed; inset: 0; background: rgba(0,0,0,0.6);
  display: flex; align-items: center; justify-content: center; z-index: 2000;
}
.share-modal {
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-md);
  width: min(480px, 94vw);
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  box-shadow: 0 8px 32px rgba(0,0,0,0.5);
}
.modal-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 18px; border-bottom: 1px solid var(--border-color, #333);
  flex-shrink: 0;
}
.modal-header h3 { margin: 0; font-size: var(--text-lg); }
.modal-close {
  background: none; border: none; color: var(--text-muted, #888);
  cursor: pointer; font-size: var(--text-lg); padding: 2px 6px; border-radius: var(--border-radius-sm);
}
.modal-close:hover { background: var(--bg-hover, #2a2d35); }

.modal-tabs {
  display: flex; flex-shrink: 0;
  border-bottom: 1px solid var(--border-color, #333);
}
.tab {
  flex: 1; padding: 8px; background: none; border: none;
  border-bottom: 2px solid transparent;
  color: var(--text-muted, #888); font-size: var(--text-sm); cursor: pointer;
}
.tab:hover { color: var(--text-primary, #e8e8e8); }
.tab.active { color: var(--accent-light, #9e7fcb); border-bottom-color: var(--accent, #7b5ea7); }

.modal-body {
  padding: 14px 18px; overflow-y: auto; flex: 1;
}
.tab-desc {
  margin: 0 0 12px; font-size: var(--text-sm); color: var(--text-muted, #888); line-height: 1.4;
}
.loading {
  text-align: center; padding: 20px 0; color: var(--text-muted, #666); font-size: var(--text-sm);
}
.item-list {
  display: flex; flex-direction: column; gap: 4px;
}
.share-item {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 10px; border-radius: var(--border-radius); cursor: pointer;
  transition: background 0.1s;
}
.share-item:hover { background: var(--bg-hover, #252830); }
.share-item input { accent-color: var(--accent, #7b5ea7); }
.item-info { display: flex; flex-direction: column; gap: 1px; }
.item-name { font-size: var(--text-base); font-weight: 500; }
.item-meta { font-size: var(--text-2xs); color: var(--text-muted, #666); }

.status-msg {
  margin-top: 10px; padding: 8px 12px;
  background: rgba(123,94,167,0.12); border: 1px solid rgba(123,94,167,0.3);
  border-radius: var(--border-radius); font-size: var(--text-sm); color: var(--accent-light, #9e7fcb); text-align: center;
}
.modal-actions {
  display: flex; gap: 8px; padding: 12px 18px; justify-content: flex-end;
  border-top: 1px solid var(--border-color, #333); flex-shrink: 0;
}
.action-btn {
  padding: 6px 16px; border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); background: none; color: var(--text-secondary, #aaa);
  font-size: var(--text-sm); cursor: pointer;
}
.action-btn:hover { background: var(--bg-hover, #252830); }
.action-btn--primary { background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); color: #fff; }
.action-btn--primary:hover:not(:disabled) { background: var(--accent-light, #9e7fcb); }
.action-btn--primary:disabled { opacity: 0.5; }
</style>
