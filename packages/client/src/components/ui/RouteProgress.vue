<script setup lang="ts">
/**
 * Update 2 (the kit): a thin line across the top of the page while a page change is still loading (a route's code
 * arriving over a slow connection used to look like a dead click). It waits a moment before showing, so a page that
 * changes at once shows nothing; it fills and fades when the page has arrived. Timing in utils/routeProgress.ts.
 */
import { onBeforeUnmount, ref } from 'vue';
import { useRouter } from 'vue-router';
import { createRouteProgress, type RouteProgressState } from '../../utils/routeProgress.js';

const router = useRouter();
const state = ref<RouteProgressState>('idle');
const progress = createRouteProgress((s) => { state.value = s; });

const off = [
  router.beforeEach((to, from) => { if (to.path !== from.path) progress.start(); }),
  router.afterEach(() => progress.finish()),
  router.onError(() => progress.finish()),
];
onBeforeUnmount(() => { for (const f of off) f(); progress.dispose(); });
</script>

<template>
  <div
    v-if="state !== 'idle'"
    class="route-progress"
    :class="`route-progress--${state}`"
    role="progressbar"
    aria-label="Loading the page"
  ></div>
</template>

<style scoped>
.route-progress {
  position: fixed; top: 0; left: 0; right: 0; height: 2px; z-index: 5000;
  background: var(--accent-gold); transform-origin: left center; pointer-events: none;
}
.route-progress--loading { animation: route-progress-fill 8s var(--ease-out) forwards; }
.route-progress--done { transform: scaleX(1); opacity: 0; transition: opacity 220ms ease-out; }
@keyframes route-progress-fill { from { transform: scaleX(0); } 10% { transform: scaleX(0.35); } to { transform: scaleX(0.9); } }
@media (prefers-reduced-motion: reduce) {
  .route-progress--loading { animation: none; transform: scaleX(1); opacity: 0.6; }
  .route-progress--done { transition: none; }
}
</style>
