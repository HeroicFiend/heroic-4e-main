<script setup lang="ts">
import { ref, computed } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { TILE_TYPES } from '../../data/tileTypes.js';
import { TERRAIN_ASSETS, ASSET_BASE } from '../../data/assetManifest.js';
import { artPackInstalled } from '../../data/artPack.js';
import NoArtPackNote from './NoArtPackNote.vue';

const store = useMapEditorStore();
const showBrowser = ref(false);

// Quick-access presets (the 10 named tile types)
const presets = computed(() =>
  Object.entries(TILE_TYPES).map(([id, info]) => ({ id, ...info }))
);

// Full terrain browser grouped by material prefix
const categories = computed(() => {
  const cats: Record<string, string[]> = {};
  for (const file of TERRAIN_ASSETS) {
    // e.g. "granite_example_tiles.webp" → "granite"
    const prefix = file.split('_')[0];
    if (!cats[prefix]) cats[prefix] = [];
    cats[prefix].push(file);
  }
  return Object.entries(cats).sort(([a], [b]) => a.localeCompare(b));
});

function terrainUrl(filename: string): string {
  return `${ASSET_BASE}/terrain/${filename}`;
}

function selectPreset(id: string): void {
  store.activeTerrainType = id;
}

function selectCustom(filename: string): void {
  // Custom terrains use the full path as their type key
  store.activeTerrainType = `custom:${filename}`;
}

function isActive(id: string): boolean {
  return store.activeTerrainType === id;
}

function isActiveCustom(filename: string): boolean {
  return store.activeTerrainType === `custom:${filename}`;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function tileName(filename: string): string {
  // "granite_example_tiles.webp" → "Granite Example Tiles"
  return filename
    .replace('.webp', '')
    .split('_')
    .map(s => capitalize(s))
    .join(' ');
}
</script>

<template>
  <div class="terrain-palette">
    <div class="tool-section-label">Terrain</div>

    <!-- Quick presets -->
    <div class="preset-grid">
      <button
        v-for="preset in presets"
        :key="preset.id"
        class="preset-btn"
        :class="{ active: isActive(preset.id) }"
        :title="preset.label"
        :style="{
          backgroundImage: preset.texture ? `url(${preset.texture})` : 'none',
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          // 0.8.357: the textures are part see-through; under them goes the map's own dark floor, as on the canvas —
          // on a light page they had shown the white panel through and looked washed out.
          backgroundColor: preset.texture ? '#14161b' : preset.color,
        }"
        @click="selectPreset(preset.id)"
      >
        <span v-if="!preset.texture" class="preset-color-swatch" />
        <span class="preset-label">{{ preset.label }}</span>
        <span v-if="preset.id === 'void'" class="void-x">✕</span>
      </button>
    </div>

    <!-- Toggle full browser (art-pack textures; a copy without the pack paints the plain presets above) -->
    <button v-if="artPackInstalled" class="browser-toggle" @click="showBrowser = !showBrowser">
      {{ showBrowser ? '▲ Hide' : '▼ All Textures' }} ({{ TERRAIN_ASSETS.length }})
    </button>
    <NoArtPackNote v-else detail="Terrain paints in plain colours." />

    <!-- People hunting "trees" look here first — terrain is ground only;
         props live in the Object tool. Point them there. -->
    <div class="props-hint">
      Trees, furniture &amp; props: <button class="props-hint-link" @click="store.activeTool = 'object'">Objects (B)</button>
    </div>

    <!-- Full 104-texture browser -->
    <template v-if="artPackInstalled && showBrowser">
      <div
        v-for="[cat, files] in categories"
        :key="cat"
        class="cat-group"
      >
        <div class="cat-label">{{ capitalize(cat) }} ({{ files.length }})</div>
        <div class="cat-grid">
          <button
            v-for="file in files"
            :key="file"
            class="tex-btn"
            :class="{ active: isActiveCustom(file) }"
            :title="tileName(file)"
            :style="{
              backgroundImage: `url(${terrainUrl(file)})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }"
            @click="selectCustom(file)"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.props-hint {
  font-size: var(--text-2xs);
  color: var(--text-muted, #777);
  padding: 4px 2px 0;
}
.props-hint-link {
  background: none;
  border: none;
  padding: 0;
  font-size: inherit;
  color: var(--accent-light, #9e7fcb);
  cursor: pointer;
  text-decoration: underline;
}
.props-hint-link:hover { filter: brightness(1.2); }

.terrain-palette {
  padding: 0 8px 8px;
}

.tool-section-label {
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-muted, #666);
  margin-bottom: 6px;
  padding-top: 8px;
}

/* ── Quick presets ──────────────────────────────────────────────────────── */
.preset-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 3px;
  margin-bottom: 6px;
}

.preset-btn {
  position: relative;
  height: 40px;
  border-radius: var(--border-radius-sm);
  border: 2px solid transparent;
  cursor: pointer;
  overflow: hidden;
  transition: border-color 0.12s;
  display: flex;
  align-items: flex-end;
  padding: 0;
}
.preset-btn:hover {
  border-color: rgba(255,255,255,0.3);
}
.preset-btn.active {
  border-color: var(--accent, #7b5ea7);
  box-shadow: 0 0 0 1px var(--accent, #7b5ea7);
}

.preset-label {
  display: block;
  width: 100%;
  text-align: center;
  font-size: var(--text-2xs);
  font-weight: 600;
  color: #fff;
  text-shadow: 0 1px 3px rgba(0,0,0,0.9), 0 0 6px rgba(0,0,0,0.7);
  padding: 2px 0;
  background: linear-gradient(transparent, rgba(0,0,0,0.5));
}

.void-x {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -60%);
  font-size: var(--text-lg2);
  color: rgba(255,255,255,0.2);
}

/* ── Browser toggle ─────────────────────────────────────────────────────── */
.browser-toggle {
  width: 100%;
  min-height: var(--editor-control-h, 28px);
  box-sizing: border-box;
  padding: 4px 6px;
  background: none;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  color: var(--text-muted, #888);
  font-size: var(--text-xs);
  cursor: pointer;
  text-align: left;
  transition: all 0.12s;
}
.browser-toggle:hover {
  background: var(--bg-hover, #252830);
  color: var(--text-primary, #e8e8e8);
}

/* ── Full texture browser ───────────────────────────────────────────────── */
.cat-group {
  margin-top: 8px;
}
.cat-label {
  font-size: var(--text-2xs);
  font-weight: 600;
  color: var(--text-muted, #666);
  text-transform: capitalize;
  margin-bottom: 4px;
}
.cat-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 2px;
}
.tex-btn {
  aspect-ratio: 1;
  border-radius: var(--border-radius-sm);
  border: 1px solid transparent;
  cursor: pointer;
  transition: border-color 0.1s;
}
.tex-btn:hover {
  border-color: rgba(255,255,255,0.35);
}
.tex-btn.active {
  border-color: var(--accent, #7b5ea7);
  box-shadow: 0 0 0 1px var(--accent, #7b5ea7);
}
</style>
