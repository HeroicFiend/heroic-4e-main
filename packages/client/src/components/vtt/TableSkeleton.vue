<script setup lang="ts">
/**
 * Update 2 (A7): the table's frame, drawn at once while the campaign and its map are still arriving — the bars, the
 * map's place and the panel column in their real positions, so nothing jumps when the table appears. It replaced a
 * spinner on an empty screen ("Loading VTT…").
 */
import UiSkeleton from '../ui/UiSkeleton.vue';

defineProps<{ label?: string }>();
</script>

<template>
  <div class="tskel" role="status" aria-busy="true" :aria-label="label || 'Setting up the table'">
    <div class="tskel__bar">
      <span class="kit-skeleton tskel__chip" style="width: 28px"></span>
      <span class="kit-skeleton tskel__chip" style="width: 160px"></span>
      <span class="kit-skeleton tskel__chip" style="width: 84px"></span>
      <span class="tskel__grow"></span>
      <span class="kit-skeleton tskel__chip" style="width: 92px"></span>
      <span class="kit-skeleton tskel__chip" style="width: 70px"></span>
      <span class="kit-skeleton tskel__chip" style="width: 70px"></span>
    </div>
    <div class="tskel__bar tskel__bar--tools">
      <span class="kit-skeleton tskel__chip" style="width: 78px"></span>
      <span class="kit-skeleton tskel__chip" style="width: 90px"></span>
      <span class="kit-skeleton tskel__chip" style="width: 64px"></span>
    </div>
    <div class="tskel__body">
      <div class="tskel__map">
        <p class="tskel__words"><span class="btn__spinner" aria-hidden="true"></span> {{ label || 'Setting up the table…' }}</p>
      </div>
      <div class="tskel__side">
        <span class="kit-skeleton" style="height: 18px; width: 50%"></span>
        <UiSkeleton :lines="4" />
        <span class="kit-skeleton" style="height: 64px"></span>
        <UiSkeleton :lines="3" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.tskel { position: absolute; inset: 0; display: flex; flex-direction: column; background: var(--bg-primary); }
.tskel__bar {
  flex: none; display: flex; align-items: center; gap: 10px; height: 40px; padding: 0 10px;
  background: var(--bg-card); border-bottom: 1px solid var(--border-color);
}
.tskel__chip { height: 22px; flex: none; }
.tskel__grow { flex: 1; }
.tskel__body { flex: 1; min-height: 0; display: flex; }
.tskel__map { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: center; }
.tskel__words { margin: 0; display: inline-flex; align-items: center; gap: 10px; color: var(--text-secondary); font-size: var(--text-base); }
.tskel__side {
  flex: none; width: 280px; padding: 14px 12px; display: flex; flex-direction: column; gap: 14px;
  background: var(--bg-card); border-left: 1px solid var(--border-color);
}
@media (max-width: 767px) { .tskel__side, .tskel__bar--tools { display: none; } }
</style>
