<script setup lang="ts">
/**
 * Rituals step — its own tab, shown only when the character can plausibly
 * use it (Ritual Casting / Alchemist / Martial Practice access, or rituals
 * already acquired e.g. via import). Pulled out of the Equipment step,
 * which it was cramping (the maintainer, 2026-07-23).
 */
import RitualsSection from '../equipment/RitualsSection.vue';

const emit = defineEmits<{ (e: 'preview', id: string, name: string): void }>();
</script>

<template>
  <div class="rituals-step">
    <RitualsSection @preview="(id, name) => emit('preview', id, name)" />
  </div>
</template>

<style scoped>
.rituals-step {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  height: 100%;
  overflow-y: auto;
  max-width: 760px;
}
</style>
