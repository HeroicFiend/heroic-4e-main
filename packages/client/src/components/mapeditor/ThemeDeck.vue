<script setup lang="ts">
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { ASSET_BASE } from '../../data/assetManifest.js';
import { THEMES, type MapTheme, type FurnishLevel } from '../../data/themes.js';
import { artPackInstalled } from '../../data/artPack.js';
import { resolveTileType } from '../../data/tileTypes.js';

const store = useMapEditorStore();

const FURNISH_LEVELS: Array<{ id: FurnishLevel; label: string; hint: string }> = [
  { id: 'empty',  label: 'Empty',  hint: 'Floor and walls only — dress it yourself' },
  { id: 'sparse', label: 'Sparse', hint: 'A few props, open battlefield for combat' },
  { id: 'full',   label: 'Full',   hint: 'Centerpiece, wall furniture, and clutter' },
];

/** Real floor-material thumbnail for a theme's card art. */
function floorThumb(theme: MapTheme): string {
  if (theme.floor.startsWith('pattern:')) {
    return `${ASSET_BASE}/patterns/normal/${theme.floor.slice(8)}`;
  }
  return `${ASSET_BASE}/terrain/${theme.floor.replace('custom:', '')}`;
}

/** The card art: the floor texture with the art pack, its plain floor colour without (no request for a missing file). */
function themeArtStyle(theme: MapTheme): Record<string, string> {
  if (artPackInstalled) return { backgroundImage: `url(${floorThumb(theme)})` };
  return { backgroundColor: resolveTileType(theme.floor)?.color ?? hex(theme.palette.floor) };
}

/** Convert a hex int (0xRRGGBB) to a CSS color. */
function hex(n: number): string {
  return `#${n.toString(16).padStart(6, '0')}`;
}

function selectTheme(id: string): void {
  store.activeThemeId = id;
}

function selectPlain(): void {
  store.activeThemeId = null;
}

function isActive(id: string): boolean {
  return store.activeThemeId === id;
}
</script>

<template>
  <div class="theme-deck">
    <div class="tool-section-label">Theme</div>
    <p class="theme-hint">Pick a theme, then draw a room — it dresses itself.</p>

    <div class="deck-grid">
      <!-- Plain: no auto-dressing, use the terrain palette below -->
      <button
        class="theme-card theme-card--plain"
        :class="{ active: store.activeThemeId === null }"
        title="No theme — draw with the selected terrain"
        @click="selectPlain"
      >
        <span class="plain-mark"><UiGlyph name="pencil" /></span>
        <span class="theme-name">Plain</span>
      </button>

      <button
        v-for="theme in THEMES"
        :key="theme.id"
        class="theme-card"
        :class="{ active: isActive(theme.id) }"
        :title="theme.description"
        @click="selectTheme(theme.id)"
      >
        <span
          class="theme-art"
          :style="themeArtStyle(theme)"
        >
          <span class="theme-accent" :style="{ background: hex(theme.palette.accent) }" />
        </span>
        <span class="theme-name">{{ theme.label }}</span>
      </button>
    </div>

    <div v-if="store.activeThemeId" class="tool-section-label furnish-label">Dressing</div>
    <div v-if="store.activeThemeId" class="furnish-row" role="radiogroup" aria-label="Dressing level">
      <button
        v-for="level in FURNISH_LEVELS"
        :key="level.id"
        class="furnish-btn"
        :class="{ active: store.furnishLevel === level.id }"
        role="radio"
        :aria-checked="store.furnishLevel === level.id"
        :title="level.hint"
        @click="store.furnishLevel = level.id"
      >
        {{ level.label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.theme-deck {
  padding: 8px 10px 12px;
}
.tool-section-label {
  font-size: var(--text-2xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-secondary, #cbcbc9);
  margin-bottom: 4px;
}
.theme-hint {
  margin: 2px 0 10px;
  font-size: var(--text-2xs);
  line-height: 1.4;
  color: var(--text-secondary, #cbcbc9);
}
/* One horizontal row: the deck used to be a 2-column grid tall enough to
   push the entire tool rail below the fold — tools were undiscoverable. */
.deck-grid {
  display: flex;
  overflow-x: auto;
  gap: 8px;
  padding-bottom: 6px;
  scrollbar-width: thin;
}
.deck-grid > .theme-card { flex: 0 0 88px; }
.furnish-label { margin-top: 10px; }
.theme-card {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  padding: 6px;
  border: 1px solid #b3a686;
  border-radius: var(--border-radius-md);
  background: linear-gradient(170deg, #d8cdb4 0%, #c9bb9c 100%);
  color: #3a3226;
  cursor: pointer;
  transition: transform 0.12s ease, box-shadow 0.12s ease;
}
.theme-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 6px 14px rgba(0, 0, 0, 0.4);
}
.theme-card.active {
  outline: 2px solid var(--accent-gold, #c4a35a);
  outline-offset: 1px;
}
.theme-card:focus-visible {
  outline: 2px solid var(--accent-gold, #c4a35a);
  outline-offset: 2px;
}
.theme-art {
  position: relative;
  display: block;
  height: 44px;
  border-radius: var(--border-radius);
  background-size: cover;
  background-position: center;
  box-shadow: inset 0 -10px 14px -8px rgba(0, 0, 0, 0.55);
}
.theme-accent {
  position: absolute;
  right: 4px;
  bottom: 4px;
  width: 12px;
  height: 12px;
  border-radius: var(--border-radius-sm);
  border: 1px solid rgba(0, 0, 0, 0.3);
}
.theme-name {
  font-family: Georgia, 'Palatino Linotype', serif;
  font-size: var(--text-xs);
  text-align: center;
  letter-spacing: 0.02em;
}
.theme-card--plain {
  align-items: center;
  justify-content: center;
  /* A fixed dark card (the bare map), in both themes — so its ink is fixed too (0.8.357: the theme's ink was dark
     on this dark card in the light theme). */
  background: #1c1c1c;
  color: #cbcbc9;
  border-color: #2e2e2e;
}
.theme-card--plain.active {
  color: var(--text-primary);
}
.plain-mark {
  font-size: var(--text-xl);
  line-height: 1;
}
.furnish-row {
  display: flex;
  gap: 4px;
  margin-top: 10px;
}
.furnish-btn {
  flex: 1;
  min-width: 0;
  padding: 6px 2px;
  font-size: var(--text-xs);
  border: 1px solid var(--border-primary, #3a3a3a);
  border-radius: var(--border-radius);
  background: transparent;
  color: var(--text-secondary, #cbcbc9);
  cursor: pointer;
  white-space: nowrap;
}
.furnish-btn:hover {
  border-color: var(--accent, #c4a35a);
}
.furnish-btn.active {
  background: color-mix(in srgb, var(--accent, #c4a35a) 18%, transparent);
  border-color: var(--accent, #c4a35a);
  color: var(--text-primary, #e8e6e1);
}
.furnish-btn:focus-visible {
  outline: 2px solid var(--accent, #c4a35a);
  outline-offset: 1px;
}
</style>
