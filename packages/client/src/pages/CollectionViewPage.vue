<script setup lang="ts">
/**
 * Shared collection view — what a link recipient sees: the list, the
 * curator's notes, and a "Save a copy" that forks it into their own
 * collections (open doors: lists travel between accounts).
 */
import { ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { getSharedCollection, type UserCollection } from '../firebaseCollections.js';
import { useCollections } from '../composables/useCollections.js';
import { useAuthStore } from '../stores/auth.js';

const route = useRoute();
const router = useRouter();
const collections = useCollections();
const auth = useAuthStore();

const col = ref<UserCollection | null>(null);
const loading = ref(true);
const saving = ref(false);

const isMine = computed(() => !!col.value && collections.myCollections.value.some(c => c.id === col.value!.id));

const grouped = computed(() => {
  if (!col.value) return [];
  const groups = new Map<string, typeof col.value.entries>();
  for (const e of col.value.entries) {
    if (!groups.has(e.category)) groups.set(e.category, []);
    groups.get(e.category)!.push(e);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
});

const monsterIds = computed(() => (col.value?.entries ?? []).filter(e => e.category === 'monster').map(e => e.id));

onMounted(async () => {
  col.value = await getSharedCollection(String(route.params.id));
  loading.value = false;
});

async function saveCopy() {
  if (!col.value || saving.value) return;
  if (!auth.isSignedIn) { auth.openAuthModal(); return; }
  saving.value = true;
  try {
    const id = await collections.create(`${col.value.name} (copy)`, col.value.entries, col.value.description);
    if (id) router.push('/collections');
  } finally { saving.value = false; }
}

function printMonsters() {
  if (!monsterIds.value.length) return;
  router.push({ path: '/print/statblocks', query: { ids: monsterIds.value.slice(0, 60).join(',') } });
}
</script>

<template>
  <div class="coll-view">
    <div v-if="loading" class="cv-note">Loading collection…</div>

    <div v-else-if="!col" class="cv-note">
      <h1>Collection not found</h1>
      <p>This collection is private or no longer exists. Ask whoever sent the link to share it again.</p>
      <router-link class="btn-ghost" to="/compendium">Browse the compendium</router-link>
    </div>

    <template v-else>
      <header class="cv-head">
        <h1 class="cv-name">{{ col.name }}</h1>
        <p class="cv-by">a collection by {{ col.ownerUsername }} · {{ col.entryCount }} {{ col.entryCount === 1 ? 'entry' : 'entries' }}</p>
        <p v-if="col.description" class="cv-desc">{{ col.description }}</p>
        <div class="cv-actions">
          <button v-if="!isMine" class="btn-primary" :disabled="saving" @click="saveCopy">
            {{ auth.isSignedIn ? (saving ? 'Saving…' : 'Save a copy to my collections') : 'Sign in to save a copy' }}
          </button>
          <router-link v-else class="btn-ghost" to="/collections">This is yours — manage it →</router-link>
          <button v-if="monsterIds.length" class="btn-ghost" @click="printMonsters">Print statblocks ({{ monsterIds.length }})</button>
        </div>
      </header>

      <section v-for="[cat, entries] in grouped" :key="cat" class="cv-group">
        <h2 class="cv-group-title">{{ collections.labelFor(cat) }}</h2>
        <ul class="cv-entries">
          <li v-for="e in entries" :key="e.id" class="cv-entry">
            <router-link class="cv-entry-name" :to="`/entry/${e.id}`">{{ e.name }}</router-link>
            <span v-if="e.level !== null" class="cv-entry-lvl">Lvl {{ e.level }}</span>
            <p v-if="e.note" class="cv-entry-note">{{ e.note }}</p>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>

<style scoped>
.coll-view { max-width: 720px; margin: 0 auto; padding: var(--space-4); }
.cv-note { color: var(--text-secondary); }
.cv-head { margin-bottom: var(--space-4); }
.cv-name { margin: 0; }
.cv-by { color: var(--text-muted); font-size: var(--text-sm); margin: var(--space-1) 0; }
.cv-desc { color: var(--text-secondary); font-size: var(--text-sm); }
.cv-actions { display: flex; gap: var(--space-2); flex-wrap: wrap; margin-top: var(--space-3); }

.cv-group { margin-bottom: var(--space-4); }
.cv-group-title {
  font-size: var(--text-sm);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
  border-bottom: 1px solid var(--border-subtle);
  padding-bottom: var(--space-1);
}
.cv-entries { list-style: none; margin: 0; padding: 0; }
.cv-entry { padding: var(--space-2) 0; border-bottom: 1px solid var(--border-subtle); }
.cv-entry-name { color: var(--text-primary); font-weight: 600; text-decoration: none; }
.cv-entry-name:hover { color: var(--accent-gold); }
.cv-entry-lvl { margin-left: var(--space-2); font-size: var(--text-xs); color: var(--text-muted); }
.cv-entry-note { margin: 2px 0 0; font-size: var(--text-xs); color: var(--text-secondary); font-style: italic; }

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
.btn-primary:disabled { opacity: 0.5; }
.btn-ghost {
  background: none;
  border: 1px solid var(--border-subtle);
  color: var(--text-primary);
  border-radius: var(--border-radius-sm);
  padding: 6px 10px;
  font-size: var(--text-sm);
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
}
.btn-ghost:hover { border-color: var(--accent-gold); }
</style>
