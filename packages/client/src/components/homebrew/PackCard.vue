<script setup lang="ts">
import type { FirestoreHomebrewPack } from '@heroic4e/shared';
import { formatDateRelative } from '../../utils/formatDate.js';

import { computed } from 'vue';

const props = defineProps<{
  pack: FirestoreHomebrewPack;
  isOwner?: boolean;
  isSubscribed?: boolean;
}>();

/** 0.8.351 (H-GIFT2): a reader's count leaves out the owner's DM-only entries (the rules do not serve them). */
const shownCount = computed(() => props.isOwner
  ? props.pack.entryCount
  : Math.max(0, (props.pack.entryCount ?? 0) - (props.pack.hiddenEntryCount ?? 0)));

const emit = defineEmits<{
  (e: 'click'): void;
  (e: 'subscribe'): void;
  (e: 'unsubscribe'): void;
  (e: 'edit'): void;
  (e: 'delete'): void;
}>();

const CATEGORY_LABELS: Record<string, string> = {
  power: 'Powers',
  feat: 'Feats',
  item: 'Items',
  monster: 'Monsters',
  race: 'Races',
  class: 'Classes',
};

const VISIBILITY_LABELS: Record<string, string> = {
  private: 'Private',
  friends: 'Friends',
  public: 'Public',
};
</script>

<template>
  <div class="pack-card" @click="emit('click')">
    <div class="pack-card-main">
      <div class="pack-header">
        <span class="pack-name">{{ pack.name }}</span>
        <span class="pack-vis" :class="`pack-vis--${pack.visibility}`">
          {{ VISIBILITY_LABELS[pack.visibility] }}
        </span>
      </div>

      <p v-if="pack.description" class="pack-desc">{{ pack.description }}</p>

      <div class="pack-meta">
        <span class="pack-author">by {{ pack.ownerUsername }}</span>
        <span class="pack-count">{{ shownCount }} {{ shownCount === 1 ? 'entry' : 'entries' }}<template v-if="isOwner && pack.hiddenEntryCount"> ({{ pack.hiddenEntryCount }} DM only)</template></span>
        <span v-if="pack.visibility === 'public'" class="pack-subs">
          {{ pack.subscriberCount }} {{ pack.subscriberCount === 1 ? 'subscriber' : 'subscribers' }}
        </span>
        <span v-if="pack.updatedAt" class="pack-count">updated {{ formatDateRelative(pack.updatedAt) }}</span>
      </div>

      <div v-if="pack.categories.length > 0" class="pack-categories">
        <span v-for="cat in pack.categories" :key="cat" class="pack-cat">{{ CATEGORY_LABELS[cat] ?? cat }}</span>
      </div>

      <div v-if="pack.tags.length > 0" class="pack-tags">
        <span v-for="tag in pack.tags" :key="tag" class="pack-tag">#{{ tag }}</span>
      </div>
    </div>

    <div class="pack-actions" @click.stop>
      <template v-if="isOwner">
        <button class="pack-btn pack-btn--edit" @click="emit('edit')">Edit</button>
        <button class="pack-btn pack-btn--delete" @click="emit('delete')">Delete</button>
      </template>
      <template v-else>
        <button v-if="isSubscribed" class="pack-btn pack-btn--subscribed" @click="emit('unsubscribe')">
          Subscribed
        </button>
        <button v-else class="pack-btn pack-btn--subscribe" @click="emit('subscribe')">
          Subscribe
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.pack-card {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-4);
  cursor: pointer;
  display: flex;
  align-items: flex-start;
  gap: var(--space-4);
  transition: background 0.1s, border-color 0.1s;
}
.pack-card:hover { background: var(--bg-hover); border-color: var(--border-subtle); }

.pack-card-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--space-2); }

.pack-header { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }

.pack-name {
  font-size: var(--text-base);
  font-weight: 600;
  color: var(--text-primary);
}

.pack-vis {
  font-size: var(--text-3xs);
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  padding: 1px 6px;
  border-radius: var(--border-radius-sm);
  border: 1px solid;
}
.pack-vis--private { color: var(--text-muted); border-color: var(--border-primary); background: var(--bg-active); }
.pack-vis--friends { color: var(--accent-blue); border-color: rgba(91,141,217,0.35); background: rgba(91,141,217,0.08); }
.pack-vis--public { color: var(--power-at-will); border-color: rgba(91,189,114,0.35); background: rgba(91,189,114,0.08); }

.pack-desc {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  margin: 0;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.pack-meta {
  display: flex;
  gap: var(--space-3);
  font-size: var(--text-2xs);
  color: var(--text-muted);
  flex-wrap: wrap;
}

.pack-categories { display: flex; flex-wrap: wrap; gap: var(--space-1); }
.pack-cat {
  font-size: var(--text-3xs);
  font-weight: 600;
  padding: 1px 6px;
  border-radius: var(--border-radius-sm);
  background: rgba(155,109,217,0.1);
  border: 1px solid rgba(155,109,217,0.25);
  color: var(--accent-purple);
}

.pack-tags { display: flex; flex-wrap: wrap; gap: 4px; }
.pack-tag { font-size: var(--text-3xs); color: var(--text-muted); }

.pack-actions { display: flex; flex-direction: column; gap: var(--space-1); flex-shrink: 0; }
.pack-btn {
  padding: 5px 14px;
  border-radius: var(--border-radius-sm);
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  border: 1px solid var(--border-primary);
  background: var(--bg-active);
  color: var(--text-secondary);
  white-space: nowrap;
}
.pack-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.pack-btn--edit { color: var(--accent-blue); border-color: rgba(91,141,217,0.3); background: rgba(91,141,217,0.08); }
.pack-btn--edit:hover { background: rgba(91,141,217,0.18); }
.pack-btn--delete { color: var(--accent-red); border-color: rgba(200,50,50,0.3); background: rgba(200,50,50,0.06); }
.pack-btn--delete:hover { background: rgba(200,50,50,0.14); }
.pack-btn--subscribe { color: var(--accent-purple); border-color: rgba(155,109,217,0.35); background: rgba(155,109,217,0.08); }
.pack-btn--subscribe:hover { background: rgba(155,109,217,0.18); }
.pack-btn--subscribed { color: var(--power-at-will); border-color: rgba(91,189,114,0.35); background: rgba(91,189,114,0.08); }
.pack-btn--subscribed:hover { background: rgba(200,50,50,0.08); border-color: rgba(200,50,50,0.3); color: var(--accent-red); }
</style>
