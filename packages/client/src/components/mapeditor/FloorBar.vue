<script setup lang="ts">
import { confirmDialog, promptDialog } from '../../composables/useConfirmDialog.js';
/**
 * FloorBar — compact multi-floor switcher for the map editor topbar.
 * Switching stashes the live floor and loads the target (store.switchFloor);
 * the host page rebuilds the engine on 'switched'.
 */
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { useToast } from '../../composables/useToast.js';

const store = useMapEditorStore();
const toast = useToast();
const emit = defineEmits<{ switched: [] }>();

function onSwitch(id: number): void {
  if (id === store.currentFloor) return;
  store.switchFloor(id);
  emit('switched');
}

async function onAdd(): Promise<void> {
  const name = await promptDialog({ title: 'New floor', message: 'Its name.', input: { initial: `Floor ${store.floors.length + 1}` }, confirmLabel: 'Add floor' });
  if (name === null) return;
  const id = store.addFloor(name);
  store.switchFloor(id);
  emit('switched');
  toast.success(`"${name || 'New floor'}" added`, {
    label: 'Undo',
    handler: () => {
      // Only undo if the floor still exists and is still empty-ish new —
      // removeFloor handles switching away when it's the current floor.
      if (!store.floors.some(f => f.id === id)) return;
      if (store.removeFloor(id)) emit('switched');
    },
  });
}

async function onRename(id: number): Promise<void> {
  const f = store.floors.find(x => x.id === id);
  const name = await promptDialog({ title: 'Rename floor', message: 'Its new name.', input: { initial: f?.name ?? '' }, confirmLabel: 'Rename' });
  if (name?.trim()) store.renameFloor(id, name);
}

async function onRemove(id: number): Promise<void> {
  const f = store.floors.find(x => x.id === id);
  if (!f) return;
  if (!(await confirmDialog({ title: `Delete ${f.name}?`, message: 'The floor and everything on it are removed from this map.', confirmLabel: 'Delete floor' }))) return;
  if (store.removeFloor(id)) emit('switched');
}
</script>

<template>
  <div class="floor-bar" role="group" aria-label="Floors">
    <button
      v-for="f in store.floors"
      :key="f.id"
      class="floor-chip"
      :class="{ 'floor-chip--active': f.id === store.currentFloor }"
      :title="`${f.name} — click to switch, double-click to rename`"
      @click="onSwitch(f.id)"
      @dblclick="onRename(f.id)"
    >
      {{ f.name }}
      <span
        v-if="store.floors.length > 1"
        class="floor-chip-x"
        title="Delete floor"
        @click.stop="onRemove(f.id)"
      >×</span>
    </button>
    <button class="floor-add" title="Add floor" @click="onAdd">+ Floor</button>
  </div>
</template>

<style scoped>
.floor-bar {
  display: flex; align-items: center; gap: 4px; flex-wrap: nowrap;
  overflow-x: auto; max-width: 340px;
}
.floor-chip {
  display: inline-flex; align-items: center; gap: 4px;
  min-height: var(--editor-control-h, 28px); box-sizing: border-box;
  padding: 3px 8px; border-radius: var(--border-radius); font-size: var(--text-xs); white-space: nowrap;
  background: var(--bg-surface, #1a1d24); color: var(--text-secondary, #bbb);
  border: 1px solid var(--border-color, #333); cursor: pointer;
}
.floor-chip--active {
  color: var(--accent-gold, #c9a227); border-color: var(--accent-gold, #c9a227);
  font-weight: 600;
}
.floor-chip-x {
  opacity: 0.5; font-weight: 700; padding: 0 2px;
}
.floor-chip-x:hover { opacity: 1; color: var(--accent-red, #d95b5b); }
.floor-add {
  min-height: var(--editor-control-h, 28px); box-sizing: border-box;
  padding: 3px 8px; border-radius: var(--border-radius); font-size: var(--text-xs); white-space: nowrap;
  background: transparent; color: var(--text-secondary, #bbb);
  border: 1px dashed var(--border-color, #444); cursor: pointer;
}
.floor-add:hover { color: var(--accent-gold, #c9a227); border-color: var(--accent-gold, #c9a227); }
</style>
