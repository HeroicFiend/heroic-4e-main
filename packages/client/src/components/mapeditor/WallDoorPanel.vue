<script setup lang="ts">
import { ref, computed } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import type { WallType, DoorType } from '../../engine/types.js';
import { WALL_ASSETS, ASSET_BASE } from '../../data/assetManifest.js';
import { OBJECT_CATEGORY_FILES } from '../../data/assetFiles.js';
import { artPackInstalled } from '../../data/artPack.js';
import NoArtPackNote from './NoArtPackNote.vue';

const store = useMapEditorStore();

interface WallTypeOption {
  type: WallType;
  label: string;
  color: string;
  style: 'solid' | 'dashed';
  description: string;
}

interface DoorTypeOption {
  type: DoorType;
  label: string;
  icon: string;
  description: string;
}

const wallTypes: WallTypeOption[] = [
  {
    type: 'normal',
    label: 'Normal',
    color: '#daa520',
    style: 'solid',
    description: 'Blocks movement and vision',
  },
  {
    type: 'terrain',
    label: 'Terrain',
    color: '#40a040',
    style: 'solid',
    description: 'Blocks movement, allows vision',
  },
  {
    type: 'invisible',
    label: 'Invisible',
    color: '#4060d0',
    style: 'dashed',
    description: 'Blocks movement only',
  },
  {
    type: 'ethereal',
    label: 'Ethereal',
    color: '#a040d0',
    style: 'dashed',
    description: 'Blocks vision only',
  },
];

const doorTypes: DoorTypeOption[] = [
  {
    type: 'regular',
    label: 'Regular',
    icon: '🚪',
    description: 'Standard door, click to open/close',
  },
  {
    type: 'secret',
    label: 'Secret',
    icon: '🔒',
    description: 'Hidden from players until revealed',
  },
  {
    type: 'locked',
    label: 'Locked',
    icon: '🔑',
    description: 'Cannot be opened until unlocked',
  },
];

const isWallTool = computed(() => store.activeTool === 'wall');
const isDoorTool = computed(() => store.activeTool === 'door');

function selectWallType(type: WallType): void {
  store.activeWallType = type;
}

function selectDoorType(type: DoorType): void {
  store.activeDoorType = type;
}

// ── Wall style picker ────────────────────────────────────────────────────────

const showWallStyles = ref(false);

// Group wall assets by material prefix (basalt, brownstone, etc.)
const wallStyleGroups = computed(() => {
  const groups: Record<string, string[]> = {};
  for (const file of WALL_ASSETS) {
    // "wall_example_brick.webp" → "example"
    const parts = file.replace('wall_', '').split('_');
    const prefix = parts[0];
    if (!groups[prefix]) groups[prefix] = [];
    groups[prefix].push(file);
  }
  return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
});

function wallAssetUrl(filename: string): string {
  return `${ASSET_BASE}/walls/${filename}`;
}

function selectWallStyle(filename: string): void {
  store.activeWallStyle = store.activeWallStyle === filename ? null : filename;
}

// ── Door style picker ────────────────────────────────────────────────────────

const showDoorStyles = ref(false);
const doorAssets = computed(() => OBJECT_CATEGORY_FILES['structure-door']?.files ?? []);

function doorAssetUrl(filename: string): string {
  return `${ASSET_BASE}/objects/structure/structure-door/${filename}`;
}

function selectDoorStyle(filename: string): void {
  store.activeDoorStyle = store.activeDoorStyle === filename ? null : filename;
}

function assetLabel(filename: string): string {
  return filename.replace('.webp', '').split('_').map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' ');
}
</script>

<template>
  <div class="wall-door-panel">

    <!-- Wall types -->
    <div v-if="isWallTool" class="panel-section">
      <h4 class="section-title">Wall Type</h4>
      <div class="type-list">
        <button
          v-for="wt in wallTypes"
          :key="wt.type"
          class="type-btn"
          :class="{ active: store.activeWallType === wt.type }"
          :title="wt.description"
          @click="selectWallType(wt.type)"
        >
          <span
            class="color-swatch"
            :style="{
              borderColor: wt.color,
              borderStyle: wt.style,
            }"
          />
          <span class="type-label">{{ wt.label }}</span>
        </button>
      </div>

      <div class="legend">
        <div class="legend-title">Legend</div>
        <div v-for="wt in wallTypes" :key="wt.type" class="legend-item">
          <span
            class="legend-line"
            :style="{ borderTopColor: wt.color, borderTopStyle: wt.style }"
          />
          <span class="legend-text">{{ wt.description }}</span>
        </div>
      </div>

      <div class="usage-hint">
        <p>Click two points to draw a wall segment.</p>
        <p><kbd>Ctrl</kbd>+click to chain segments.</p>
        <p><kbd>Shift</kbd> to disable grid snap.</p>
        <p><kbd>Esc</kbd> or right-click to cancel.</p>
      </div>

      <!-- Wall style picker (art pack only; walls draw as lines either way) -->
      <NoArtPackNote v-if="!artPackInstalled" detail="Walls and doors draw as plain lines." />
      <div v-else class="asset-picker">
        <button class="picker-toggle" @click="showWallStyles = !showWallStyles">
          {{ showWallStyles ? '▾' : '▸' }} Wall Style
          <span class="picker-count">({{ WALL_ASSETS.length }})</span>
          <span v-if="store.activeWallStyle" class="picker-active">Active</span>
        </button>
        <div v-if="store.activeWallStyle" class="active-preview">
          <img :src="wallAssetUrl(store.activeWallStyle)" class="active-thumb" loading="lazy" />
          <span class="active-name">{{ assetLabel(store.activeWallStyle) }}</span>
          <button class="clear-btn" @click="store.activeWallStyle = null" title="Clear">✕</button>
        </div>
        <div v-if="showWallStyles" class="style-browser">
          <div v-for="[group, files] in wallStyleGroups" :key="group" class="style-group">
            <div class="style-group-label">{{ group }}</div>
            <div class="style-grid">
              <button
                v-for="file in files"
                :key="file"
                class="style-thumb-btn"
                :class="{ active: store.activeWallStyle === file }"
                :title="assetLabel(file)"
                @click="selectWallStyle(file)"
              >
                <img :src="wallAssetUrl(file)" class="style-thumb" loading="lazy" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Door types -->
    <div v-if="isDoorTool" class="panel-section">
      <h4 class="section-title">Door Type</h4>
      <div class="type-list">
        <button
          v-for="dt in doorTypes"
          :key="dt.type"
          class="type-btn"
          :class="{ active: store.activeDoorType === dt.type }"
          :title="dt.description"
          @click="selectDoorType(dt.type)"
        >
          <span class="type-icon"><UiGlyph :glyph="dt.icon" /></span>
          <span class="type-label">{{ dt.label }}</span>
        </button>
      </div>

      <div class="usage-hint">
        <p>Click on a wall to place a door.</p>
        <p>Click an existing door to toggle open/closed.</p>
      </div>

      <!-- Declarative trigger: trap on open -->
      <div class="trap-config">
        <label class="trap-toggle">
          <input type="checkbox" v-model="store.activeDoorTrap.enabled" />
          Trapped — springs when first opened in play mode
        </label>
        <template v-if="store.activeDoorTrap.enabled">
          <input
            v-model="store.activeDoorTrap.name"
            class="trap-input"
            placeholder="Trap name"
            aria-label="Trap name"
          />
          <textarea
            v-model="store.activeDoorTrap.note"
            class="trap-input trap-note"
            rows="3"
            placeholder="Read-aloud text and effect (shown to the table when it springs)"
            aria-label="Trap read-aloud text"
          />
          <p class="trap-hint">Applies to doors you place next. Hidden from players until sprung.</p>
        </template>
      </div>

      <!-- Door style picker -->
      <div v-if="doorAssets.length > 0" class="asset-picker">
        <button class="picker-toggle" @click="showDoorStyles = !showDoorStyles">
          {{ showDoorStyles ? '▾' : '▸' }} Door Style
          <span class="picker-count">({{ doorAssets.length }})</span>
        </button>
        <div v-if="store.activeDoorStyle" class="active-preview">
          <img :src="doorAssetUrl(store.activeDoorStyle)" class="active-thumb" loading="lazy" />
          <span class="active-name">{{ assetLabel(store.activeDoorStyle) }}</span>
          <button class="clear-btn" @click="store.activeDoorStyle = null" title="Clear">✕</button>
        </div>
        <div v-if="showDoorStyles" class="style-grid">
          <button
            v-for="file in doorAssets"
            :key="file"
            class="style-thumb-btn"
            :class="{ active: store.activeDoorStyle === file }"
            :title="assetLabel(file)"
            @click="selectDoorStyle(file)"
          >
            <img :src="doorAssetUrl(file)" class="style-thumb" loading="lazy" />
          </button>
        </div>
      </div>
    </div>

    <!-- Wall / door count -->
    <div class="info-bar">
      <span>{{ store.walls.length }} walls</span>
      <span>{{ store.doors.length }} doors</span>
    </div>

  </div>
</template>

<style scoped>
.wall-door-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 8px;
}

.section-title {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-secondary, #aaa);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin: 0 0 6px;
}

.type-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.type-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: var(--border-radius);
  background: transparent;
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-sm);
  cursor: pointer;
  text-align: left;
  transition: all 0.15s;
}
.type-btn:hover {
  background: var(--bg-hover, #252830);
}
.type-btn.active {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 15%, transparent);
  border-color: var(--accent, #7b5ea7);
}

.color-swatch {
  display: inline-block;
  width: 24px;
  height: 4px;
  border-top-width: 3px;
  flex-shrink: 0;
}

.type-icon {
  font-size: var(--text-lg);
  width: 24px;
  text-align: center;
  flex-shrink: 0;
}

.type-label {
  flex: 1;
}

.legend {
  margin-top: 8px;
  padding: 8px;
  background: var(--bg-surface, #191c22);
  border-radius: var(--border-radius);
}

.legend-title {
  font-size: var(--text-2xs);
  font-weight: 600;
  color: var(--text-muted, #666);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 6px;
}

.legend-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 0;
}

.legend-line {
  display: inline-block;
  width: 20px;
  height: 0;
  border-top-width: 3px;
  flex-shrink: 0;
}

.legend-text {
  font-size: var(--text-2xs);
  color: var(--text-secondary, #aaa);
}

.usage-hint {
  margin-top: 8px;
  padding: 8px;
  background: var(--bg-surface, #191c22);
  border-radius: var(--border-radius);
  font-size: var(--text-2xs);
  color: var(--text-muted, #666);
  line-height: 1.6;
}
.usage-hint p {
  margin: 1px 0;
}
.usage-hint kbd {
  display: inline-block;
  padding: 0 4px;
  font-size: var(--text-3xs);
  font-family: monospace;
  background: var(--bg-surface);
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
}

.info-bar {
  display: flex;
  gap: 12px;
  font-size: var(--text-2xs);
  color: var(--text-muted, #666);
  padding: 4px 8px;
  border-top: 1px solid var(--border-color, #2a2d35);
}

/* ── Asset picker ──────────────────────────────────────────────────────── */
.asset-picker {
  margin-top: 8px;
}
.picker-toggle {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  padding: 6px 8px;
  background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius);
  color: var(--text-secondary, #aaa);
  font-size: var(--text-2xs);
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}
.picker-toggle:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }
.picker-count { color: var(--text-muted, #666); font-weight: 400; }
.picker-active {
  margin-left: auto;
  padding: 1px 6px;
  background: var(--accent, #7b5ea7);
  border-radius: var(--border-radius-sm);
  color: #fff;
  font-size: var(--text-3xs);
  font-weight: 700;
}

.active-preview {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
  padding: 4px 6px;
  background: color-mix(in srgb, var(--accent, #7b5ea7) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent, #7b5ea7) 30%, transparent);
  border-radius: var(--border-radius);
}
.active-thumb { width: 32px; height: 32px; object-fit: contain; border-radius: var(--border-radius-sm); }
.active-name { flex: 1; font-size: var(--text-3xs); color: var(--text-secondary, #aaa); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.clear-btn {
  background: none; border: none; color: var(--text-muted, #666); cursor: pointer;
  font-size: var(--text-2xs); padding: 2px 4px; border-radius: var(--border-radius-sm);
}
.clear-btn:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }

.style-browser {
  max-height: 240px;
  overflow-y: auto;
  margin-top: 4px;
}
.style-group { margin-bottom: 6px; }
.style-group-label {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--text-muted, #555);
  padding: 2px 0; margin-bottom: 2px;
}
.style-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(40px, 1fr));
  gap: 2px;
}
.style-thumb-btn {
  aspect-ratio: 1;
  border: 2px solid transparent;
  border-radius: var(--border-radius-sm);
  background: var(--bg-surface, #191c22);
  cursor: pointer;
  padding: 1px;
  overflow: hidden;
  transition: border-color 0.12s;
}
.style-thumb-btn:hover { border-color: var(--text-muted, #555); }
.style-thumb-btn.active { border-color: var(--accent, #7b5ea7); }
.style-thumb { width: 100%; height: 100%; object-fit: contain; }

@media (pointer: coarse) {
  .type-btn { min-height: 44px; }
  .picker-toggle { min-height: 44px; }
  .clear-btn { min-height: 44px; }
}

/* Trap trigger config */
.trap-config {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border-color, #2a2d35);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.trap-toggle {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: var(--text-xs);
  color: var(--text-secondary, #cbcbc9);
  cursor: pointer;
  line-height: 1.35;
}
.trap-input {
  width: 100%;
  background: var(--bg-primary, #111);
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e6e1);
  padding: 5px 7px;
  font-size: var(--text-xs);
  font-family: inherit;
}
.trap-input:focus { border-color: var(--accent, #c4a35a); outline: none; }
.trap-note { resize: vertical; }
.trap-hint {
  margin: 0;
  font-size: var(--text-2xs);
  color: var(--text-muted, #a2a2a0);
}
</style>
