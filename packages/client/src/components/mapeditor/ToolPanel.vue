<script setup lang="ts">
import { ref, computed } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { getAllTools } from '../../engine/tools/ToolRegistry.js';
import { BrushHelper } from '../../engine/tools/BrushHelper.js';
import type { EditorToolId } from '../../engine/types.js';

const store = useMapEditorStore();
const tools = getAllTools();

const byIds = (ids: string[]) => tools.filter(t => ids.includes(t.id));
const EDIT_GROUPS = [
  { key: 'terrain',   label: 'Terrain',     tools: byIds(['paint','erase','rect','room','corridor','fill']) },
  { key: 'structure', label: 'Structure',   tools: byIds(['wall','door']) },
  { key: 'objects',   label: 'Objects',     tools: byIds(['object','scatter','stamp']) },
  { key: 'lightfog',  label: 'Light & Fog', tools: byIds(['light','fogReveal','fogHide']) },
  { key: 'combat',    label: '4e Combat',   tools: byIds(['template','terrainMarker','trap','elevation','measure','forcedMovement','token']) },
  { key: 'utility',   label: 'Utility',     tools: byIds(['select','pan','label']) },
];
// Play Mode runs the table, not the build: a tighter rail of the tools a
// DM reaches for mid-session (F8 — the mode used to change nothing but
// the topbar button's label).
const PLAY_GROUPS = [
  { key: 'table',    label: 'Run the Table', tools: byIds(['select','pan','measure']) },
  { key: 'doorfog',  label: 'Doors & Fog',   tools: byIds(['door','fogReveal','fogHide']) },
  { key: 'combat',   label: '4e Combat',     tools: byIds(['template','terrainMarker','forcedMovement','token']) },
  { key: 'notes',    label: 'Notes',         tools: byIds(['label']) },
];
const GROUPS = computed(() => store.editorMode === 'play' ? PLAY_GROUPS : EDIT_GROUPS);

// Collapsible groups: on short screens the full tool list crowds out the
// asset browser below it, so users can fold sections they don't use.
// Persisted per browser.
const COLLAPSE_KEY = 'heroic4e_toolpanel_collapsed';
function loadCollapsed(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '[]')); }
  catch { return new Set(); }
}
const collapsedGroups = ref<Set<string>>(loadCollapsed());
function toggleGroup(key: string): void {
  const next = new Set(collapsedGroups.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  collapsedGroups.value = next;
  try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...next])); } catch { /* fine */ }
}
// A collapsed group still shows its active tool: keyboard shortcuts switch
// tools regardless of collapse, and the panel must reflect reality.
function visibleTools(group: typeof EDIT_GROUPS[number]) {
  if (!collapsedGroups.value.has(group.key)) return group.tools;
  return group.tools.filter(t => t.id === store.activeTool);
}

const showBrush = computed(() => ['paint','erase'].includes(store.activeTool));

function selectTool(id: EditorToolId): void {
  store.activeTool = id;
}
</script>

<template>
  <div class="tool-panel" role="toolbar" aria-label="Map Editor Tools">
    <template v-for="(group, gi) in GROUPS" :key="`${store.editorMode}-${group.key}`">
      <div v-if="gi > 0" class="tool-sep" />
      <button
        class="tool-group-label tool-group-toggle"
        :aria-expanded="!collapsedGroups.has(group.key)"
        :title="collapsedGroups.has(group.key) ? `Expand ${group.label}` : `Collapse ${group.label}`"
        @click="toggleGroup(group.key)"
      >
        <span class="group-chevron">{{ collapsedGroups.has(group.key) ? '▸' : '▾' }}</span>
        {{ group.label }}
      </button>
      <div
        v-if="visibleTools(group).length > 0"
        class="tool-group"
        role="radiogroup"
        :aria-label="`${group.label} tools`"
      >
        <button
          v-for="tool in visibleTools(group)"
          :key="tool.id"
          class="tool-btn"
          role="radio"
          :class="{ active: store.activeTool === tool.id }"
          :aria-checked="store.activeTool === tool.id"
          :aria-label="`${tool.label} (${tool.shortcut.toUpperCase()})`"
          :title="`${tool.label} (${tool.shortcut.toUpperCase()})`"
          @click="selectTool(tool.id as EditorToolId)"
        >
          <span class="tool-icon"><UiGlyph :glyph="tool.icon" /></span>
          <span class="tool-name">{{ tool.label }}</span>
          <span class="shortcut-badge">{{ tool.shortcut.toUpperCase() }}</span>
        </button>
      </div>
    </template>

    <!-- Brush size (paint / erase only) -->
    <template v-if="showBrush">
      <div class="tool-sep" />
      <div class="brush-section">
        <label class="brush-label">Brush <span class="hint">[ ]</span></label>
        <div class="brush-sizes">
          <button
            v-for="size in BrushHelper.SIZES"
            :key="size"
            class="brush-btn"
            :class="{ active: store.brushSize === size }"
            :title="`Size ${size}`"
            @click="store.brushSize = size"
          >{{ size }}</button>
          <button
            class="brush-btn brush-btn--organic"
            :class="{ active: store.organicBrush }"
            title="Organic brush: blobby rounds with ragged edges — sculpt natural caverns (pairs with the Diagonals toggle)"
            @click="store.organicBrush = !store.organicBrush"
          >◉</button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.tool-panel {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 6px;
}

.tool-group-label {
  font-size: var(--text-2xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted, #555);
  padding: 0 2px;
  margin-bottom: 1px;
}

.tool-group-toggle {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  background: none;
  border: none;
  cursor: pointer;
  text-align: left;
  border-radius: var(--border-radius-sm);
  min-height: var(--editor-row-control, 24px);
}
.tool-group-toggle:hover { color: var(--text-secondary, #aaa); background: var(--bg-hover, #252830); }
.group-chevron { font-size: var(--text-3xs); opacity: 0.7; width: 10px; }

.tool-group {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
}

.tool-sep {
  height: 1px;
  background: var(--border-color, #2a2d35);
  margin: 4px 0;
}

.tool-btn {
  position: relative;
  flex: 1 1 46%;
  min-width: 46%;
  /* 0.8.358 (K2): a tool's name is read whole. In the two-column list "Area Template", "Terrain Marker",
     "Trap / Hazard", "Forced Movement" and "Fog Reveal" were cut to "Area Te...", "Terrain M..."; a long name takes a
     second line and its button grows with it. */
  min-height: 32px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
  padding: 3px 14px 3px 6px;
  border: 1px solid transparent;
  border-radius: var(--border-radius);
  background: transparent;
  color: var(--text-secondary, #aaa);
  font-size: var(--text-lg);
  cursor: pointer;
  transition: all 0.12s;
}

.tool-name {
  font-size: var(--text-xs);
  line-height: 1.2;
  text-align: left;
  min-width: 0;
}
.tool-btn:hover:not(:disabled) {
  background: var(--bg-hover, #252830);
  color: var(--text-primary, #e8e8e8);
}
.tool-btn.active {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 20%, transparent);
  border-color: var(--accent, #7b5ea7);
  color: var(--accent, #7b5ea7);
}
.tool-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

.tool-icon { line-height: 1; }

.shortcut-badge {
  position: absolute;
  bottom: 2px;
  right: 3px;
  font-size: var(--text-3xs);
  font-weight: 700;
  opacity: 0.4;
  line-height: 1;
}
.tool-btn.active .shortcut-badge { opacity: 0.6; }

/* Brush section */
.brush-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 2px 0;
}
.brush-label {
  font-size: var(--text-2xs);
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--text-muted, #666);
}
.hint {
  font-weight: 400;
  opacity: 0.6;
  text-transform: none;
  letter-spacing: 0;
}
.brush-sizes {
  display: flex;
  gap: 2px;
}
.brush-btn {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  background: transparent;
  color: var(--text-secondary, #aaa);
  font-size: var(--text-2xs);
  font-weight: 700;
  cursor: pointer;
  transition: all 0.1s;
}
.brush-btn:hover {
  background: var(--bg-hover, #252830);
  color: var(--text-primary, #e8e8e8);
}
.brush-btn.active {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 20%, transparent);
  border-color: var(--accent, #7b5ea7);
  color: var(--accent, #7b5ea7);
}

@media (pointer: coarse) {
  .tool-btn { width: 48px; height: 48px; font-size: var(--text-2xl); }
  .brush-btn { width: 36px; height: 36px; font-size: var(--text-sm); }
}
</style>
