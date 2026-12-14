<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { collection, collectionGroup, query, where, orderBy, getCountFromServer } from 'firebase/firestore';
import { getDb } from '../firebase.js';
import PackBrowser from '../components/community/PackBrowser.vue';
import MonsterBrowser from '../components/community/MonsterBrowser.vue';
import CharacterBrowser from '../components/community/CharacterBrowser.vue';
import MapBrowser from '../components/community/MapBrowser.vue';
import GamesBrowser from '../components/community/GamesBrowser.vue';
import LfgBoard from '../components/community/LfgBoard.vue';
import TrendingPacks from '../components/community/TrendingPacks.vue';
import type { CommunitySortMode } from '@heroic4e/shared';
import { listFeaturedPacks, type FeaturedPackRow } from '../firebaseRatings.js';

type CommunityTab = 'characters' | 'homebrew' | 'maps' | 'monsters' | 'games';

const activeTab = ref<CommunityTab>('characters');
const sortMode = ref<CommunitySortMode>('popular');

const TABS: Array<{ id: CommunityTab; label: string; icon: string }> = [
  { id: 'characters', label: 'Characters', icon: '⚔' },
  { id: 'homebrew', label: 'Homebrew Packs', icon: '🧪' },
  { id: 'maps', label: 'Maps', icon: '🗺' },
  { id: 'monsters', label: 'Monsters', icon: '👹' },
  { id: 'games', label: 'Find a Game', icon: '🎲' },
];

const SORT_OPTIONS: Array<{ value: CommunitySortMode; label: string }> = [
  { value: 'popular', label: 'Most Popular' },
  { value: 'mostLiked', label: 'Most Liked' },
  { value: 'newest', label: 'Newest' },
  { value: 'recentlyUpdated', label: 'Recently Updated' },
  { value: 'oldest', label: 'Oldest' },
];

// Quick Stats — server-side counts, no doc reads
const publicCharCount = ref<number | null>(null);
const publicPackCount = ref<number | null>(null);
const publicMapCount = ref<number | null>(null);
const featuredPacks = ref<FeaturedPackRow[]>([]);
onMounted(async () => {
  try {
    featuredPacks.value = await listFeaturedPacks(6);
  } catch { /* section hides itself */ }
  try {
    const db = getDb();
    const [chars, packs] = await Promise.all([
      getCountFromServer(query(collection(db, 'characters'), where('visibility', '==', 'public'))),
      getCountFromServer(query(collection(db, 'homebrewPacks'), where('visibility', '==', 'public'))),
    ]);
    publicCharCount.value = chars.data().count;
    publicPackCount.value = packs.data().count;
  } catch { /* stats are decorative */ }
  try {
    // Shaped exactly like the browse query so it uses the composite
    // collection-group index (equality-only aggregation can't).
    const mapsCount = await getCountFromServer(
      query(
        collectionGroup(getDb(), 'editorMaps'),
        where('meta.visibility', '==', 'public'),
        orderBy('meta.updatedAt', 'desc'),
      ),
    );
    publicMapCount.value = mapsCount.data().count;
  } catch { /* index may still be building */ }
});
</script>

<template>
  <div class="community-page">
    <div class="community-layout">
      <!-- Main content -->
      <div class="community-main">
        <div class="community-header">
          <h1 class="page-title">Community</h1>
          <p class="page-subtitle">Discover characters, maps, monsters, and homebrew content created by the community</p>
        </div>

        <!-- Promo banner -->
        <div class="promo-banner">
          <div class="promo-icon"><UiGlyph name="sparkles" /></div>
          <div class="promo-text">
            <strong>Share your creations with the community!</strong>
            <p>Set your characters, maps, monsters, and homebrew packs to <em>Public</em> in their settings to showcase them here. Get likes, comments, and inspire other players.</p>
          </div>
        </div>

        <!-- Tabs -->
        <div class="tab-bar">
          <button
            v-for="tab in TABS"
            :key="tab.id"
            class="tab-btn"
            :class="{ 'tab-btn--active': activeTab === tab.id }"
            @click="activeTab = tab.id"
          >
            <span class="tab-icon"><UiGlyph :glyph="tab.icon" /></span>
            {{ tab.label }}
          </button>
        </div>

        <!-- Sort controls (listings are always newest-first) -->
        <div v-if="activeTab !== 'games'" class="sort-bar">
          <label class="sort-label">Sort by</label>
          <select v-model="sortMode" class="sort-select">
            <option v-for="opt in SORT_OPTIONS" :key="opt.value" :value="opt.value">
              {{ opt.label }}
            </option>
          </select>
        </div>

        <!-- Tab content -->
        <PackBrowser v-if="activeTab === 'homebrew'" />
        <CharacterBrowser v-if="activeTab === 'characters'" />

        <MapBrowser v-if="activeTab === 'maps'" />

        <template v-if="activeTab === 'games'">
          <h3 class="subsection-title">Recruiting campaigns</h3>
          <GamesBrowser />
          <LfgBoard />
        </template>

        <template v-if="activeTab === 'monsters'">
          <!-- Individual community monsters (cross-pack grid) -->
          <MonsterBrowser />
          <h3 class="subsection-title">Monster Packs</h3>
          <PackBrowser initial-category="monster" />
        </template>
      </div>

      <!-- Sidebar -->
      <aside class="community-sidebar">
        <div v-if="featuredPacks.length" class="sidebar-section">
          <h3 class="sidebar-title">★ Featured</h3>
          <router-link
            v-for="fp in featuredPacks" :key="fp.id"
            :to="`/pack/${fp.id}`"
            class="featured-row"
          >
            <span class="featured-name">{{ fp.name }}</span>
            <span class="featured-meta">@{{ fp.ownerUsername }} · {{ Math.max(0, (fp.entryCount ?? 0) - (fp.hiddenEntryCount ?? 0)) }} entries<template v-if="fp.endorseCount"> · <UiGlyph name="swords" /> {{ fp.endorseCount }}</template></span>
          </router-link>
        </div>

        <div class="sidebar-section">
          <h3 class="sidebar-title">Trending</h3>
          <TrendingPacks />
        </div>

        <div class="sidebar-section">
          <h3 class="sidebar-title">Quick Stats</h3>
          <div class="stat-row">
            <span class="stat-label">Public Characters</span>
            <span class="stat-value">{{ publicCharCount ?? '—' }}</span>
          </div>
          <div class="stat-row">
            <span class="stat-label">Homebrew Packs</span>
            <span class="stat-value">{{ publicPackCount ?? '—' }}</span>
          </div>
          <div class="stat-row">
            <span class="stat-label">Public Maps</span>
            <span class="stat-value">{{ publicMapCount ?? '—' }}</span>
          </div>
        </div>

        <div class="sidebar-section sidebar-section--cta">
          <h3 class="sidebar-title">Get Featured</h3>
          <p class="sidebar-text">
            High-quality content with lots of likes may be featured on the front page. Create something amazing!
          </p>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.subsection-title {
  margin: var(--space-5) 0 var(--space-2);
  font-size: var(--text-sm); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--text-muted);
}
.community-page {
  max-width: 1100px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
}

.community-layout {
  display: grid;
  grid-template-columns: 1fr 280px;
  gap: var(--space-6);
  align-items: start;
}

@media (max-width: 1023px) {
  .community-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  /* Update 2 (D5): the page first, its side column after it. (The side column was put first here: on a phone the
     trending list, the counts and the "get featured" card filled the first two screens before the page's own name.) */
  .community-sidebar { min-width: 0; }
}

.community-main { display: flex; flex-direction: column; gap: var(--space-4); }

.community-header { display: flex; flex-direction: column; gap: 4px; }
.page-title { font-size: var(--text-2xl); font-weight: 800; color: var(--text-primary); margin: 0; }
.page-subtitle { font-size: var(--text-sm); color: var(--text-muted); margin: 0; }

/* Promo banner */
.promo-banner {
  display: flex;
  gap: 14px;
  padding: 14px 18px;
  background: linear-gradient(135deg, color-mix(in srgb, var(--accent, #7b5ea7) 12%, transparent), color-mix(in srgb, var(--accent-blue, #4a8) 8%, transparent));
  border: 1px solid color-mix(in srgb, var(--accent, #7b5ea7) 25%, transparent);
  border-radius: var(--border-radius-md);
}
.promo-icon { font-size: var(--text-2xl); flex-shrink: 0; margin-top: 2px; }
.promo-text strong { font-size: var(--text-base); color: var(--text-primary); }
.promo-text p { margin: 4px 0 0; font-size: var(--text-sm); color: var(--text-secondary); line-height: 1.5; }
.promo-text em { color: var(--accent-light, #9e7fcb); font-style: normal; font-weight: 600; }

/* Tabs */
.tab-bar {
  display: flex;
  gap: 0;
  border-bottom: 1px solid var(--border-primary);
}
.tab-btn {
  display: flex; align-items: center; gap: 5px;
  background: none; border: none;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  padding: var(--space-2) var(--space-4);
  color: var(--text-muted);
  font-size: var(--text-sm); font-weight: 500;
  cursor: pointer; transition: color 0.15s;
}
.tab-btn:hover { color: var(--text-primary); }
.tab-btn--active { color: var(--text-primary); border-bottom-color: var(--accent, #7b5ea7); font-weight: 600; }
.tab-icon { font-size: var(--text-base); }

/* Sort bar */
.sort-bar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.sort-label {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-weight: 500;
}
.sort-select {
  padding: 4px 10px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-sm);
}

/* Coming soon placeholder */
.coming-soon {
  text-align: center;
  padding: 40px 20px;
  background: var(--bg-secondary);
  border: 1px dashed var(--border-primary);
  border-radius: var(--border-radius-md);
}
.coming-icon { font-size: 2.5rem; opacity: 0.5; margin-bottom: 8px; }
.coming-soon h3 { margin: 0 0 8px; font-size: var(--text-lg2); color: var(--text-primary); }
.coming-soon p { margin: 0 0 6px; font-size: var(--text-base); color: var(--text-secondary); line-height: 1.5; }
.coming-tag {
  display: inline-block;
  margin-top: 12px;
  padding: 4px 12px;
  background: color-mix(in srgb, var(--accent, #7b5ea7) 15%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent, #7b5ea7) 30%, transparent);
  border-radius: 20px;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--accent-light, #9e7fcb);
}

/* Sidebar */
.community-sidebar { display: flex; flex-direction: column; gap: var(--space-4); }
.sidebar-section {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-4);
}
.featured-row {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: var(--space-2) 0;
  text-decoration: none;
  border-bottom: 1px solid var(--border-subtle, rgba(255,255,255,0.06));
}
.featured-row:last-child { border-bottom: none; }
.featured-name { color: var(--text-primary); font-weight: 600; font-size: var(--text-base); }
.featured-row:hover .featured-name { color: var(--accent-gold, #c9a227); }
.featured-meta { color: var(--text-muted); font-size: var(--text-xs); }

.sidebar-section--cta {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 8%, var(--bg-secondary));
  border-color: color-mix(in srgb, var(--accent, #7b5ea7) 20%, transparent);
}
.sidebar-title {
  font-size: var(--text-sm);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  margin: 0 0 var(--space-3);
}
.sidebar-text {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  line-height: 1.5;
  margin: 0;
}
.stat-row {
  display: flex;
  justify-content: space-between;
  padding: 4px 0;
  font-size: var(--text-sm);
}
.stat-label { color: var(--text-secondary); }
.stat-value { color: var(--text-muted); font-weight: 600; }

/* ── Mobile ── */
@media (max-width: 767px) {
  .community-page {
    padding: var(--space-2);
  }

  .promo-banner {
    flex-direction: column;
    text-align: center;
  }

  .tab-bar {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    /* Fade the clipped edge so "more tabs this way" is visible */
    -webkit-mask-image: linear-gradient(90deg, #000 0, #000 calc(100% - 28px), transparent);
    mask-image: linear-gradient(90deg, #000 0, #000 calc(100% - 28px), transparent);
  }
  .tab-bar::-webkit-scrollbar { display: none; }

  .tab-btn {
    white-space: nowrap;
    flex-shrink: 0;
    min-height: 44px;
  }
}
</style>
