<script setup lang="ts">
/** StampsPanel — library of reusable map chunks for the Stamp tool. */
import { onMounted } from 'vue';
import { useMapStamps } from '../../composables/useMapStamps.js';

const api = useMapStamps();
onMounted(() => { void api.load(); });

function arm(id: string | undefined): void {
  const s = api.stamps.value.find(x => x.id === id) ?? null;
  api.armed.value = s;
  if (s) api.mode.value = 'paste';
}
</script>

<template>
  <div class="stamps-panel">
    <div class="sp-modes">
      <button class="sp-mode" :class="{ active: api.mode.value === 'capture' }" @click="api.mode.value = 'capture'">
        ▣ Capture
      </button>
      <button
        class="sp-mode"
        :class="{ active: api.mode.value === 'paste' }"
        :disabled="!api.armed.value"
        @click="api.mode.value = 'paste'"
      >
        ⧉ Place
      </button>
    </div>
    <p class="sp-hint">
      {{ api.mode.value === 'capture'
        ? 'Drag a rectangle on the map to save it as a stamp.'
        : api.armed.value ? `Click the map to place “${api.armed.value.name}”.` : 'Pick a stamp below.' }}
    </p>
    <div v-if="api.stamps.value.length === 0" class="sp-empty">
      No stamps yet — capture a room, corridor, or trap setup once and
      reuse it on every map.
    </div>
    <div v-for="s in api.stamps.value" :key="s.id" class="sp-row" :class="{ armed: api.armed.value?.id === s.id }">
      <button class="sp-name" :title="`${s.w}×${s.h} cells`" @click="arm(s.id)">
        {{ s.name }} <span class="sp-dims">{{ s.w }}×{{ s.h }}</span>
      </button>
      <button class="sp-del" title="Delete stamp" @click="s.id && api.remove(s.id)">✕</button>
    </div>
  </div>
</template>

<style scoped>
.stamps-panel { display: flex; flex-direction: column; gap: 6px; padding: 8px 6px; }
.sp-modes { display: flex; gap: 4px; }
.sp-mode {
  flex: 1; padding: 5px 8px; border-radius: var(--border-radius); font-size: var(--text-xs);
  background: var(--bg-surface, #1a1d24); color: var(--text-secondary, #bbb);
  border: 1px solid var(--border-color, #333); cursor: pointer;
}
.sp-mode.active { color: var(--accent-gold, #c9a227); border-color: var(--accent-gold, #c9a227); }
.sp-mode:disabled { opacity: 0.4; cursor: default; }
.sp-hint { font-size: var(--text-2xs); color: var(--text-muted, #777); margin: 0; }
.sp-empty { font-size: var(--text-2xs); color: var(--text-muted, #777); padding: 6px 2px; }
.sp-row { display: flex; align-items: center; gap: 4px; }
.sp-row.armed .sp-name { color: var(--accent-gold, #c9a227); border-color: var(--accent-gold, #c9a227); }
.sp-name {
  flex: 1; text-align: left; padding: 5px 8px; border-radius: var(--border-radius); font-size: var(--text-xs);
  background: transparent; color: var(--text-secondary, #bbb);
  border: 1px solid var(--border-color, #2a2d35); cursor: pointer;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sp-dims { opacity: 0.55; font-size: var(--text-3xs); }
.sp-del {
  padding: 4px 7px; border-radius: var(--border-radius); background: transparent;
  color: var(--text-muted, #666); border: none; cursor: pointer;
}
.sp-del:hover { color: var(--accent-red, #d95b5b); }
</style>
