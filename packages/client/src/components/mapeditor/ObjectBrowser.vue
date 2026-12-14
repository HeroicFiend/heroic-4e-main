<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { OBJECT_CATEGORIES, ASSET_BASE, type AssetCategory } from '../../data/assetManifest.js';
import { OBJECT_CATEGORY_FILES } from '../../data/assetFiles.js';
import { artPackInstalled } from '../../data/artPack.js';
import { WEATHER_THUMBS } from '@site-art/weatherArt.js';
import NoArtPackNote from './NoArtPackNote.vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';

const store = useMapEditorStore();

// ── Search ──────────────────────────────────────────────────────────────────
const searchQuery = ref('');
const expandedCategories = ref<Set<string>>(new Set());

// ── Group categories by parent folder ────────────────────────────────────
const PARENT_GROUPS: Record<string, string> = {
  creature:  'Creatures',
  foliage:   'Foliage',
  furniture: 'Furniture',
  sfx:       'SFX',
  structure:  'Structures',
};

interface CategoryGroup {
  label: string;
  categories: AssetCategory[];
}

const categoryGroups = computed<CategoryGroup[]>(() => {
  const groups = new Map<string, AssetCategory[]>();
  const ungrouped: AssetCategory[] = [];

  for (const cat of OBJECT_CATEGORIES) {
    const pathParts = cat.path.split('/');
    const parent = pathParts.length > 2 ? pathParts[1] : null;

    if (parent && PARENT_GROUPS[parent]) {
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent)!.push(cat);
    } else {
      ungrouped.push(cat);
    }
  }

  const result: CategoryGroup[] = [];

  for (const [key, label] of Object.entries(PARENT_GROUPS)) {
    const cats = groups.get(key);
    if (cats && cats.length > 0) result.push({ label, categories: cats });
  }

  for (const cat of ungrouped) {
    result.push({ label: cat.label, categories: [cat] });
  }

  return result;
});

// ── Filtered groups ──────────────────────────────────────────────────────
// Each category carries the file lists the grid should show. On a search,
// a category whose label (or group label) matches shows everything; a
// category that matches only through filenames shows just those files —
// previously one stray filename hit displayed the whole category, so
// searching "tree" buried the 119 real trees under 64 bushes.
type BrowseCategory = AssetCategory & { visibleFiles: string[]; visibleColorable: string[]; labelHit: boolean };

const filteredGroups = computed(() => {
  const q = searchQuery.value.toLowerCase().trim();

  return categoryGroups.value
    .map(group => {
      const groupHit = q !== '' && group.label.toLowerCase().includes(q);
      const categories = group.categories
        .map((cat): BrowseCategory | null => {
          const all = OBJECT_CATEGORY_FILES[cat.id] ?? { files: [], colorableFiles: [] };
          if (!q) return { ...cat, visibleFiles: all.files, visibleColorable: all.colorableFiles, labelHit: false };
          const labelHit = groupHit || cat.label.toLowerCase().includes(q);
          if (labelHit) return { ...cat, visibleFiles: all.files, visibleColorable: all.colorableFiles, labelHit: true };
          const match = (f: string) => f.replace('.webp', '').replaceAll('_', ' ').includes(q);
          const visibleFiles = all.files.filter(match);
          const visibleColorable = all.colorableFiles.filter(match);
          if (visibleFiles.length + visibleColorable.length === 0) return null;
          return { ...cat, visibleFiles, visibleColorable, labelHit: false };
        })
        .filter((c): c is BrowseCategory => c !== null)
        // Categories named like the query outrank incidental filename hits
        .sort((a, b) => Number(b.labelHit) - Number(a.labelHit));
      return { ...group, categories };
    })
    .filter(g => g.categories.length > 0);
});

// ── URL helpers ──────────────────────────────────────────────────────────
function thumbUrl(category: AssetCategory, filename: string): string {
  return `${ASSET_BASE}/${category.path}/${filename}`;
}
function colorableThumbUrl(category: AssetCategory, filename: string): string {
  return `${ASSET_BASE}/${category.path}/colorable/${filename}`;
}
function assetPathForFile(category: AssetCategory, filename: string, colorable: boolean): string {
  return colorable
    ? `${category.path}/colorable/${filename}`
    : `${category.path}/${filename}`;
}

// ── Category expand/collapse ─────────────────────────────────────────────
function toggleCategory(catId: string): void {
  if (expandedCategories.value.has(catId)) {
    expandedCategories.value.delete(catId);
  } else {
    expandedCategories.value.add(catId);
  }
}

// ── Select asset ─────────────────────────────────────────────────────────
function selectAsset(category: AssetCategory, filename: string, colorable: boolean): void {
  store.selectedAssetPath = assetPathForFile(category, filename, colorable);
  store.activeTool = 'object';
}

// ── Ambient effects (weather/particle regions) ───────────────────────────
// Placed as invisible emitter rects; the art the particles use IS the
// DnDungeon pack (fog wisps, clouds, dry leaves, ravens…), so tiles show
// the real asset where one exists and an emoji chip for drawn particles.
const WEATHER_EFFECTS: Array<{ type: string; label: string; thumb?: string; emoji?: string }> = [
  { type: 'rain', label: 'Rain', emoji: '🌧️' },
  { type: 'snow', label: 'Snow', emoji: '❄️' },
  { type: 'ash', label: 'Ash', emoji: '🌋' },
  { type: 'fog', label: 'Fog', thumb: WEATHER_THUMBS.fog },
  { type: 'smoke', label: 'Smoke', thumb: WEATHER_THUMBS.smoke },
  { type: 'clouds', label: 'Clouds', thumb: WEATHER_THUMBS.clouds },
  { type: 'leaves', label: 'Falling Leaves', thumb: WEATHER_THUMBS.leaves },
  { type: 'embers', label: 'Embers', emoji: '🔥' },
  { type: 'fireflies', label: 'Fireflies', emoji: '🌟' },
  { type: 'sparkles', label: 'Arcane Sparkles', thumb: WEATHER_THUMBS.sparkles },
  { type: 'wisps', label: 'Spirit Wisps', thumb: WEATHER_THUMBS.wisps },
  { type: 'dust', label: 'Dust Motes', thumb: WEATHER_THUMBS.dust },
  { type: 'birds', label: 'Birds', thumb: WEATHER_THUMBS.birds },
  { type: 'lightning', label: 'Storm Flashes', emoji: '⚡' },
  { type: 'water', label: 'Flowing Water', emoji: '🌊' },
];
// Without the art pack only the drawn effects work — the art ones (the tiles that
// carry a thumbnail with the pack) would place an emitter with nothing to draw.
const ART_WEATHER = new Set(['fog', 'smoke', 'clouds', 'leaves', 'sparkles', 'wisps', 'dust', 'birds']);
const availableWeather = artPackInstalled ? WEATHER_EFFECTS : WEATHER_EFFECTS.filter(w => !ART_WEATHER.has(w.type));
const visibleWeather = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return availableWeather;
  return availableWeather.filter(w => w.label.toLowerCase().includes(q) || 'weather ambient effects'.includes(q));
});
function selectWeather(type: string): void {
  store.selectedAssetPath = `weather:${type}`;
  store.activeTool = 'object';
}

// ── Drag-from-browser ────────────────────────────────────────────────────
function onDragStart(event: DragEvent, category: AssetCategory, filename: string, colorable: boolean): void {
  event.dataTransfer?.setData(
    'application/x-map-asset',
    assetPathForFile(category, filename, colorable),
  );
}

// Auto-expand categories that match search
watch(searchQuery, (q) => {
  if (q.trim()) {
    for (const group of filteredGroups.value) {
      for (const cat of group.categories) {
        expandedCategories.value.add(cat.id);
      }
    }
  }
});
</script>

<template>
  <div class="object-browser">
    <!-- Search bar -->
    <div class="search-bar">
      <input
        v-model="searchQuery"
        type="text"
        placeholder="Search objects..."
        class="search-input"
      />
    </div>

    <!-- Ambient effects: animated particle regions (rain, fog, birds…) -->
    <div v-if="visibleWeather.length" class="weather-section">
      <div class="group-label">Ambient Effects</div>
      <div class="weather-grid">
        <button
          v-for="w in visibleWeather"
          :key="w.type"
          class="weather-tile"
          :class="{ selected: store.selectedAssetPath === `weather:${w.type}` }"
          :title="`${w.label} — click, then click the map to place a region. Drag its corners to size it; density, particle size, wind, and color live in Properties.`"
          @click="selectWeather(w.type)"
        >
          <img v-if="w.thumb" :src="`${ASSET_BASE}/${w.thumb}`" loading="lazy" :alt="w.label" class="weather-thumb" />
          <span v-else class="weather-emoji"><UiGlyph :glyph="w.emoji" /></span>
          <span class="weather-label">{{ w.label }}</span>
        </button>
      </div>
    </div>

    <!-- Category list -->
    <div v-if="!artPackInstalled" class="category-list no-art-pack-wrap">
      <NoArtPackNote detail="Objects and props come from the art pack. Ambient effects above still work, and walls, doors, lights and terrain draw plainly." />
    </div>
    <div v-else class="category-list">
      <div v-for="group in filteredGroups" :key="group.label" class="category-group">
        <div class="group-label">{{ group.label }}</div>

        <div v-for="cat in group.categories" :key="cat.id" class="category">
          <button
            class="category-header"
            :class="{ expanded: expandedCategories.has(cat.id) }"
            @click="toggleCategory(cat.id)"
          >
            <span class="chevron"><UiGlyph :name="expandedCategories.has(cat.id) ? 'chevron-down' : 'chevron-right'" /></span>
            <span class="cat-label">{{ cat.label }}</span>
            <span class="cat-count">
              {{ cat.visibleFiles.length + cat.visibleColorable.length }}
            </span>
          </button>

          <!-- Thumbnail grid (lazy — only rendered when expanded) -->
          <div v-if="expandedCategories.has(cat.id)" class="thumbnail-grid">
            <div
              v-for="file in cat.visibleFiles"
              :key="file"
              class="thumbnail"
              :class="{ selected: store.selectedAssetPath === `${cat.path}/${file}` }"
              :title="file.replace('.webp', '').replaceAll('_', ' ')"
              draggable="true"
              @click="selectAsset(cat, file, false)"
              @dragstart="onDragStart($event, cat, file, false)"
            >
              <img
                :src="thumbUrl(cat, file)"
                loading="lazy"
                :alt="file"
                class="thumb-img"
              />
            </div>

            <!-- Colorable variants -->
            <div
              v-for="file in cat.visibleColorable"
              :key="`c-${file}`"
              class="thumbnail colorable"
              :class="{ selected: store.selectedAssetPath === `${cat.path}/colorable/${file}` }"
              :title="`${file.replace('.webp', '').replaceAll('_', ' ')} (colorable)`"
              draggable="true"
              @click="selectAsset(cat, file, true)"
              @dragstart="onDragStart($event, cat, file, true)"
            >
              <img
                :src="colorableThumbUrl(cat, file)"
                loading="lazy"
                :alt="file"
                class="thumb-img"
              />
              <div class="colorable-badge">C</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.object-browser {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.search-bar {
  padding: 8px;
  border-bottom: 1px solid var(--border-color, #2a2d35);
  flex-shrink: 0;
}

.search-input {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 10px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  background: var(--bg-surface, #191c22);
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-xs);
}
.search-input::placeholder { color: var(--text-muted, #666); }

.category-list {
  flex: 1;
  overflow-y: auto;
  /* min-height:0 is what makes a flex child actually SCROLL instead of
     forcing its content height onto the parent — without it, sharing the
     sidebar with the Scatter panel clipped the grid after ~1.5 rows and
     wheel-scroll did nothing (live DOM inspection confirmed
     scrollHeight 434 vs clientHeight 167 with no working scrollbar). */
  min-height: 0;
  padding: 4px 0;
}

.group-label {
  padding: 6px 10px 2px;
  font-size: var(--text-3xs);
  font-weight: 700;
  text-transform: uppercase;
  color: var(--text-muted, #666);
  letter-spacing: 0.5px;
}

.category-header {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 4px 10px;
  background: none;
  border: none;
  color: var(--text-secondary, #aaa);
  font-size: var(--text-xs);
  cursor: pointer;
  text-align: left;
  gap: 6px;
}
.category-header:hover { background: var(--bg-hover, #252830); }

.chevron { font-size: var(--text-3xs); width: 10px; flex-shrink: 0; }

.cat-label { flex: 1; }

.cat-count {
  font-size: var(--text-3xs);
  color: var(--text-muted, #555);
}

.thumbnail-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, 48px);
  gap: 4px;
  padding: 4px 10px 8px;
}

.thumbnail {
  width: 48px;
  height: 48px;
  border: 2px solid transparent;
  border-radius: var(--border-radius-sm);
  overflow: hidden;
  cursor: pointer;
  background: var(--bg-surface, #191c22);
  position: relative;
  flex-shrink: 0;
}
.thumbnail:hover { border-color: var(--accent, #7b5ea7); }
.thumbnail.selected {
  border-color: var(--accent, #7b5ea7);
  box-shadow: 0 0 6px color-mix(in srgb, var(--accent, #7b5ea7) 40%, transparent);
}

.thumb-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.colorable-badge {
  position: absolute;
  top: 1px;
  right: 1px;
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: var(--accent-amber);
  color: #000;
  font-size: var(--text-3xs);
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}

.no-art-pack-wrap { padding: 4px 10px; }
.weather-section { border-bottom: 1px solid var(--border-subtle, #2a2e36); padding-bottom: 6px; }
.weather-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  gap: 4px;
  padding: 4px 10px 6px;
}
.weather-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 6px 2px 4px;
  border: 2px solid transparent;
  border-radius: var(--border-radius-sm);
  background: var(--bg-surface, #191c22);
  cursor: pointer;
  color: var(--text-secondary, #aab);
}
.weather-tile:hover { border-color: var(--accent, #7b5ea7); }
.weather-tile.selected {
  border-color: var(--accent, #7b5ea7);
  box-shadow: 0 0 6px color-mix(in srgb, var(--accent, #7b5ea7) 40%, transparent);
}
.weather-thumb { width: 34px; height: 34px; object-fit: contain; }
.weather-emoji { font-size: var(--text-2xl); line-height: 34px; }
.weather-label { font-size: var(--text-3xs); text-align: center; line-height: 1.15; }

@media (pointer: coarse) {
  .thumbnail { width: 56px; height: 56px; }
  .category-header { min-height: 44px; }
  .weather-tile { min-height: 64px; }
}
</style>
