<script setup lang="ts">
/**
 * Contributor badge chips for a user. Reads the world-readable
 * userBadges/{uid} doc (module-cached, so N chips for one uid = one read)
 * and renders nothing when the user has no badges — safe to drop next to
 * any name. Click/tap a chip to see its flavor line (hover title too).
 */
import { ref, watch } from 'vue';
import { fetchUserBadges, resolveBadges } from '../../composables/useBadges.js';
import type { BadgeDef } from '../../data/badges.js';

const props = defineProps<{
  uid?: string | null;
  /** Smaller chips, emoji-only until tapped (comment rows, tight metas). */
  compact?: boolean;
}>();

const badges = ref<BadgeDef[]>([]);
const activeId = ref<string | null>(null);

watch(() => props.uid, async (uid) => {
  badges.value = [];
  activeId.value = null;
  if (!uid) return;
  const state = await fetchUserBadges(uid);
  if (uid !== props.uid) return; // uid changed while loading
  badges.value = resolveBadges(state);
}, { immediate: true });

function toggle(id: string) {
  activeId.value = activeId.value === id ? null : id;
}
</script>

<template>
  <span v-if="badges.length" class="badge-chips" :class="{ compact }">
    <span v-for="b in badges" :key="b.id" class="badge-chip-wrap">
      <button
        class="badge-chip"
        :style="{ '--badge-color': b.color }"
        :title="`${b.label} — ${b.flavor}`"
        :aria-label="`Badge: ${b.label}`"
        type="button"
        @click.stop.prevent="toggle(b.id)"
      >
        <span class="badge-emoji"><UiGlyph :glyph="b.emoji" /></span>
        <span v-if="!compact" class="badge-label">{{ b.label }}</span>
      </button>
      <span v-if="activeId === b.id" class="badge-flavor" :style="{ '--badge-color': b.color }" @click.stop>
        <strong>{{ b.label }}</strong> · {{ b.flavor }}
      </span>
    </span>
  </span>
</template>

<style scoped>
.badge-chips {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
  vertical-align: middle;
}
.badge-chip-wrap { position: relative; display: inline-flex; }
.badge-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--badge-color) 55%, transparent);
  background: color-mix(in srgb, var(--badge-color) 12%, transparent);
  color: var(--badge-color);
  font-size: var(--text-2xs);
  font-weight: 600;
  line-height: 1.5;
  cursor: pointer;
  white-space: nowrap;
  font-family: inherit;
}
.badge-chip:hover {
  background: color-mix(in srgb, var(--badge-color) 22%, transparent);
}
.badge-emoji { font-size: var(--text-sm); line-height: 1; }
.compact .badge-chip { padding: 1px 5px; gap: 0; }
.badge-flavor {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 60;
  min-width: 200px;
  max-width: min(300px, 78vw);
  padding: 7px 10px;
  border-radius: var(--border-radius-md);
  border: 1px solid color-mix(in srgb, var(--badge-color) 45%, transparent);
  background: var(--bg-surface);
  color: var(--text-primary, #e6e9f0);
  font-size: var(--text-xs);
  line-height: 1.4;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
}
.badge-flavor strong { color: var(--badge-color); }
</style>
