<script setup lang="ts">
/**
 * Tiny "✓ Saved just now / 2m ago" status chip for editors that autosave.
 * Renders nothing until the first save lands; re-ticks every 10s.
 */
import { ref, computed, onMounted, onUnmounted } from 'vue';

const props = defineProps<{ savedAt: number | null }>();

const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;
onMounted(() => { timer = setInterval(() => { now.value = Date.now(); }, 10_000); });
onUnmounted(() => { if (timer) clearInterval(timer); });

const label = computed(() => {
  if (!props.savedAt) return '';
  const secs = Math.floor((now.value - props.savedAt) / 1000);
  if (secs < 15) return 'Saved just now';
  if (secs < 60) return `Saved ${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `Saved ${mins}m ago`;
  return `Saved ${Math.floor(mins / 60)}h ago`;
});
</script>

<template>
  <span
    v-if="savedAt"
    class="saved-chip"
    :title="`Last autosave: ${new Date(savedAt).toLocaleTimeString()}`"
  >✓ {{ label }}</span>
</template>

<style scoped>
.saved-chip {
  font-size: var(--text-2xs);
  color: var(--text-muted);
  white-space: nowrap;
  user-select: none;
}
</style>
