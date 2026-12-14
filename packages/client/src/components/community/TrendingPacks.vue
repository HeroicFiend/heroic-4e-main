<script setup lang="ts">
import { ref, onMounted } from 'vue';
import type { FirestoreHomebrewPack } from '@heroic4e/shared';
import { listPublicPacks } from '../../firebaseHomebrew.js';
import { useHomebrew } from '../../composables/useHomebrew.js';
import { useAuthStore } from '../../stores/auth.js';

const auth = useAuthStore();
const homebrew = useHomebrew();
const { subscribe, unsubscribe, subscribedPacks, loadSubscribedPacks } = homebrew;

/** Sync subscribed check against loaded subscription state (same pattern as HomebrewPage). */
function isSubbed(packId: string): boolean {
  return subscribedPacks.value.some(p => p.id === packId);
}

const packs = ref<FirestoreHomebrewPack[]>([]);
const loading = ref(true);

onMounted(async () => {
  void loadSubscribedPacks();
  packs.value = (await listPublicPacks('subscribers', 6));
  loading.value = false;
});

async function toggleSubscribe(pack: FirestoreHomebrewPack) {
  if (!auth.currentUser) return;
  if (isSubbed(pack.id)) {
    await unsubscribe(pack.id);
  } else {
    await subscribe(pack.id);
  }
}
</script>

<template>
  <div class="trending">
    <div v-if="loading" class="trending-loading"><UiLoading :rows="4" /></div>
    <div v-else-if="packs.length === 0" class="trending-empty">No packs yet.</div>
    <div v-else class="trending-list">
      <div v-for="pack in packs" :key="pack.id" class="trending-item">
        <div class="trending-item-left">
          <router-link
            :to="{ name: 'homebrew-pack', params: { packId: pack.id } }"
            class="trending-name"
          >{{ pack.name }}</router-link>
          <span class="trending-by">
            by
            <router-link :to="{ name: 'user-profile', params: { username: pack.ownerUsername } }" class="trending-author">
              @{{ pack.ownerUsername }}
            </router-link>
          </span>
        </div>
        <div class="trending-item-right">
          <span class="trending-count">{{ pack.subscriberCount }} ↑</span>
          <button
            v-if="auth.isSignedIn"
            class="sub-btn"
            :class="{ 'sub-btn--active': isSubbed(pack.id) }"
            @click="toggleSubscribe(pack)"
          >
            {{ isSubbed(pack.id) ? '✓' : '+' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.trending-loading, .trending-empty { font-size: var(--text-sm); color: var(--text-muted); text-align: center; padding: var(--space-4); }

.trending-list { display: flex; flex-direction: column; }

.trending-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--border-subtle, var(--border-primary));
}
.trending-item:last-child { border-bottom: none; }

.trending-item-left { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.trending-name {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
  text-decoration: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.trending-name:hover { color: var(--accent-blue); }
.trending-by { font-size: var(--text-2xs); color: var(--text-muted); }
.trending-author { color: var(--accent-blue); text-decoration: none; }
.trending-author:hover { text-decoration: underline; }

.trending-item-right { display: flex; align-items: center; gap: var(--space-2); flex-shrink: 0; }
.trending-count { font-size: var(--text-2xs); color: var(--text-muted); }

.sub-btn {
  width: 24px; height: 24px;
  border-radius: 50%;
  border: 1px solid rgba(91,141,217,0.4);
  background: none;
  color: var(--accent-blue);
  font-size: var(--text-base);
  font-weight: 700;
  cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: all 0.1s;
}
.sub-btn:hover { background: rgba(91,141,217,0.1); }
.sub-btn--active { background: var(--accent-blue); color: #fff; border-color: transparent; }
</style>
