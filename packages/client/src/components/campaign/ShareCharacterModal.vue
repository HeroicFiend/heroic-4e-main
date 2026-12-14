<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import type { FirestoreCharacter } from '../../firebase.js';
import type { FirestoreCampaignMember } from '@heroic4e/shared';
import { listCharacters, getDb } from '../../firebase.js';
import { updateMemberCharacters } from '../../firebaseCampaigns.js';
import { useAuthStore } from '../../stores/auth.js';
import { updateDoc, doc, arrayUnion, arrayRemove } from 'firebase/firestore';

const props = defineProps<{
  campaignId: string;
  member: FirestoreCampaignMember;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'updated'): void;
}>();

const auth = useAuthStore();
const characters = ref<FirestoreCharacter[]>([]);
const selected = ref<Set<string>>(new Set(props.member.characterIds));
const saving = ref(false);
const loading = ref(true);

onMounted(async () => {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  characters.value = await listCharacters(uid);
  loading.value = false;
});

function isSelected(charId: string): boolean {
  return selected.value.has(charId);
}

function toggleChar(charId: string) {
  if (selected.value.has(charId)) {
    selected.value.delete(charId);
  } else {
    selected.value.add(charId);
  }
}

async function save() {
  saving.value = true;
  try {
    const newIds = [...selected.value];
    const uid = auth.currentUser?.uid;
    if (!uid) return;

    // Update campaign member's characterIds
    await updateMemberCharacters(props.campaignId, uid, newIds);

    // Update each character's campaignIds
    const db = getDb();
    const prevIds = new Set(props.member.characterIds);
    const addedIds = newIds.filter(id => !prevIds.has(id));
    const removedIds = [...prevIds].filter(id => !selected.value.has(id));

    await Promise.all([
      ...addedIds.map(id =>
        updateDoc(doc(db, 'characters', id), {
          campaignIds: arrayUnion(props.campaignId),
          visibility: 'campaign',
        }),
      ),
      ...removedIds.map(id =>
        updateDoc(doc(db, 'characters', id), {
          campaignIds: arrayRemove(props.campaignId),
        }),
      ),
    ]);

    emit('updated');
    emit('close');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal">
      <div class="modal-header">
        <h3 class="modal-title">Share Characters</h3>
        <button class="modal-close" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <p class="modal-desc">
          Select which characters to share with this campaign. Shared characters will be visible to the DM and party members (based on campaign settings).
        </p>

        <div v-if="loading" class="modal-loading">Loading characters…</div>

        <div v-else-if="characters.length === 0" class="modal-empty">
          No saved characters found. Build and save a character first.
        </div>

        <div v-else class="char-list">
          <label
            v-for="char in characters"
            :key="char.id"
            class="char-item"
            :class="{ 'char-item--selected': isSelected(char.id) }"
          >
            <input
              type="checkbox"
              class="char-checkbox"
              :checked="isSelected(char.id)"
              @change="toggleChar(char.id)"
            />
            <div class="char-info">
              <span class="char-name">{{ char.name }}</span>
              <span class="char-meta">
                <span v-if="char.level">Lv{{ char.level }}</span>
                <span v-if="char.raceName">{{ char.raceName }}</span>
                <span v-if="char.className">{{ char.className }}</span>
              </span>
            </div>
          </label>
        </div>
      </div>

      <div class="modal-footer">
        <button class="btn btn--secondary" @click="emit('close')">Cancel</button>
        <button
          class="btn btn--primary"
          :disabled="saving || loading"
          @click="save"
        >
          {{ saving ? 'Saving…' : 'Save' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 200;
}
.modal {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  width: 420px;
  max-width: 95vw;
  max-height: 80vh;
  display: flex;
  flex-direction: column;
}
.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-4);
  border-bottom: 1px solid var(--border-primary);
}
.modal-title { font-size: var(--text-base); font-weight: 700; color: var(--text-primary); margin: 0; }
.modal-close { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-lg); }
.modal-body { flex: 1; overflow-y: auto; padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }
.modal-desc { font-size: var(--text-sm); color: var(--text-secondary); margin: 0; }
.modal-loading, .modal-empty { font-size: var(--text-sm); color: var(--text-muted); text-align: center; padding: var(--space-4); }

.char-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.char-item {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  cursor: pointer;
  transition: background 0.1s, border-color 0.1s;
}
.char-item:hover { background: var(--bg-hover); }
.char-item--selected {
  border-color: rgba(91,141,217,0.5);
  background: rgba(91,141,217,0.06);
}
.char-checkbox { width: 16px; height: 16px; cursor: pointer; accent-color: var(--accent-blue); flex-shrink: 0; }
.char-info { display: flex; flex-direction: column; gap: 2px; }
.char-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.char-meta { display: flex; gap: 6px; font-size: var(--text-2xs); color: var(--text-muted); }

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-4);
  border-top: 1px solid var(--border-primary);
}
/* .btn chrome comes from main.css (global family). */
</style>
