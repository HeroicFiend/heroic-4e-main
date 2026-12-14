<script setup lang="ts">
/**
 * SkeletonRows — shimmer placeholders while picker lists load (design
 * pass 2026-08-22: a lone spinner reads as "broken?"; skeletons read as
 * "coming"). Static blocks under prefers-reduced-motion.
 */
withDefaults(defineProps<{ rows?: number }>(), { rows: 8 });
</script>

<template>
  <div class="skel-list" role="status" aria-label="Loading options">
    <div v-for="i in rows" :key="i" class="skel-row" :style="{ animationDelay: `${i * 60}ms` }">
      <span class="skel-bar skel-bar--name" :style="{ width: `${34 + ((i * 13) % 28)}%` }"></span>
      <span class="skel-bar skel-bar--meta"></span>
      <span class="skel-bar skel-bar--chip"></span>
    </div>
  </div>
</template>

<style scoped>
.skel-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.skel-row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-3) var(--space-4);
  min-height: 54px;
  background: var(--bg-surface);
  animation: skel-pulse 1.4s ease-in-out infinite;
}
.skel-bar {
  height: 12px;
  border-radius: var(--border-radius);
  background: linear-gradient(90deg, var(--bg-hover, #26262a) 25%, var(--border-primary, #333) 50%, var(--bg-hover, #26262a) 75%);
  background-size: 200% 100%;
  animation: skel-shimmer 1.6s linear infinite;
}
.skel-bar--name { flex-shrink: 0; }
.skel-bar--meta { width: 18%; margin-left: auto; }
.skel-bar--chip { width: 60px; height: 18px; border-radius: var(--border-radius-md); }

@keyframes skel-shimmer {
  from { background-position: 200% 0; }
  to { background-position: -200% 0; }
}
@keyframes skel-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.75; }
}
@media (prefers-reduced-motion: reduce) {
  .skel-row, .skel-bar { animation: none; }
}
</style>
