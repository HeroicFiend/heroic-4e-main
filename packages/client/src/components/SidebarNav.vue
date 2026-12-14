<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, type CategoryInfo } from '../api/client.js';
import { useSourceFilter, sourcesReady } from '../composables/useSourceFilter.js';
import { usePreferencesStore } from '../stores/preferences.js';
import { useAnalytics } from '../composables/useAnalytics.js';
import { siteTrackerOn } from '../site.js';

const props = withDefaults(defineProps<{
  showMobileExtras?: boolean;
  hideCategories?: boolean;
}>(), {
  showMobileExtras: false,
  hideCategories: false,
});
const emit = defineEmits<{ navigate: [] }>();
/** The bug tracker's link shows only where the site offers it (site.ts). */
const trackerOn = siteTrackerOn();
const route = useRoute();
const router = useRouter();
const categories = ref<CategoryInfo[]>([]);
const loading = ref(true);
const { excludeSourcesParam, showModal: showSourceModal, disabledCount: disabledSourceCount } = useSourceFilter();
const prefs = usePreferencesStore();
const { trackHomebrewToggled } = useAnalytics();

function toggleHomebrew() {
  prefs.showHomebrew = !prefs.showHomebrew;
  trackHomebrewToggled(prefs.showHomebrew);
}

/** SVG path data for category icons (Lucide-style, 24x24 viewBox, stroke). */
const CATEGORY_SVG: Record<string, string> = {
  race:           '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  background:     '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 1-4 4v14a3 3 0 0 0 3-3h7z"/>',
  theme:          '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1"/>',
  class:          '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  'paragon-path': '<polyline points="17 11 12 6 7 11"/><polyline points="17 18 12 13 7 18"/>',
  'epic-destiny': '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  feat:           '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  power:          '<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>',
  ritual:         '<path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-2H10v2a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2h12v12"/>',
  item:           '<path d="M6 3h12l4 6-10 13L2 9z"/><path d="M2 9h20"/><path d="M12 22V9"/>',
  gear:           '<path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  weapon:         '<path d="M14.5 17.5L3 6V3h3l11.5 11.5"/><path d="M13 19l6-6"/><path d="M16 16l4 4"/>',
  armor:          '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
  companion:      '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
  familiar:       '<path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"/><line x1="16" y1="8" x2="2" y2="22"/><line x1="17.5" y1="15" x2="9" y2="15"/>',
  deity:          '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
  monster:        '<path d="M12 12c2-2.96 0-7-1-8 0 3.038-1.773 4.741-3 6-1.226 1.26-2 3.24-2 5a6 6 0 1 0 12 0c0-1.532-1.056-3.94-2-5-1.786 3-2.791 3-4 2z"/>',
  'monster-template': '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 8v8M8 12h8"/>',
  'monster-theme':    '<circle cx="12" cy="12" r="9"/><path d="M12 3v18M3 12h18" transform="rotate(45 12 12)"/>',
  trap:           '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  poison:         '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>',
  disease:        '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  glossary:       '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
};

// Glossary lives under Player: it's the rules vocabulary every newcomer
// needs, and it was buried at the bottom of the DM section (persona audit).
const playerCategories = ['race','background','theme','class','paragon-path','epic-destiny','feat','power','ritual','item','gear','weapon','armor','companion','familiar','deity','glossary'];
const dmCategories = ['monster','monster-template','monster-theme','trap','poison','disease'];

async function fetchCategories() {
  try {
    await sourcesReady(); // the saved Sources list is expanded once /api/sources lands (sourceAliases.ts)
    categories.value = await api.getCategories({
      excludeSources: excludeSourcesParam.value,
      includeHomebrew: prefs.showHomebrew,
    });
  } catch {
    // 0.8.361 (telemetry): a category count lost to the network leaves the list as it was; the next visit asks again.
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  if (!props.hideCategories) fetchCategories();
  else loading.value = false;
});

// Re-fetch counts when source filter or homebrew toggle changes
watch([excludeSourcesParam, () => prefs.showHomebrew], () => {
  if (!props.hideCategories) fetchCategories();
});

function isActive(slug: string) {
  return route.params.category === slug;
}

function countFor(slug: string) {
  return categories.value.find(c => c.slug === slug)?.count ?? 0;
}

function labelFor(slug: string) {
  return categories.value.find(c => c.slug === slug)?.label ?? slug;
}
</script>

<template>
  <nav class="sidebar-nav" v-if="!loading">
    <!-- Mobile: site-wide navigation + extras (passed from AppLayout on mobile) -->
    <template v-if="props.showMobileExtras">
      <!-- Site-wide navigation (mobile only) -->
      <nav class="sidebar-site-nav" aria-label="Site navigation">
        <router-link to="/compendium" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
          </svg>
          <span>Compendium</span>
        </router-link>
        <router-link to="/collections" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1z"/>
          </svg>
          <span>Collections</span>
        </router-link>
        <router-link to="/builder" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>
          </svg>
          <span>Character Builder</span>
        </router-link>
        <!-- Characters (saved list) — the drawer skipped straight from the
             builder to DM tools, so mobile had no path to your characters.
             Matches the desktop header link. -->
        <router-link to="/characters" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
          </svg>
          <span>Characters</span>
        </router-link>
        <router-link to="/dm-tools/map-editor" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/>
          </svg>
          <span>Map Builder</span>
        </router-link>
        <router-link to="/monster-builder" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 12c2-2.96 0-7-1-8 0 3.038-1.773 4.741-3 6-1.226 1.26-2 3.24-2 5a6 6 0 1 0 12 0c0-1.532-1.056-3.94-2-5-1.786 3-2.791 3-4 2z"/>
          </svg>
          <span>Monster Builder</span>
        </router-link>
        <router-link to="/dm-tools/encounter-builder" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14.5 3.5l6 6L9 21H3v-6L14.5 3.5z"/><path d="M12 6l6 6"/>
          </svg>
          <span>Encounter Builder</span>
        </router-link>
        <router-link to="/dm-tools/encounter-tracker" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M9 2h6"/>
          </svg>
          <span>Encounter Tracker</span>
        </router-link>
        <router-link to="/homebrew" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M9 3h6v3H9V3zM6 9l-1 13h14L18 9H6z"/><path d="M9 6v3M15 6v3M9 15c1.5 1 4.5 1 6 0"/>
          </svg>
          <span>Homebrew</span>
        </router-link>
        <router-link to="/community" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
          </svg>
          <span>Community</span>
        </router-link>
        <router-link to="/campaigns" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>
          </svg>
          <span>Campaigns</span>
        </router-link>
        <router-link to="/proving-grounds" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M6 3h12l2 4-8 14L4 7l2-4z"/><path d="M4 7h16M12 21L8 7M12 21l4-14"/>
          </svg>
          <span>Proving Grounds</span>
        </router-link>
        <router-link v-if="trackerOn" to="/bugs" class="site-nav-link" @click="emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
          <span>Bugs</span>
        </router-link>

        <!-- Content controls: full-width rows instead of buttons crammed
             beside the drawer title. Same shared state as the header. -->
        <button class="site-nav-link site-nav-action" @click="showSourceModal = true; emit('navigate')">
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
          </svg>
          <span>Sources</span>
          <span v-if="disabledSourceCount > 0" class="site-nav-badge">{{ disabledSourceCount }}</span>
        </button>
        <button
          class="site-nav-link site-nav-action"
          role="switch"
          :aria-checked="prefs.showHomebrew"
          @click="toggleHomebrew"
        >
          <svg class="site-nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M8.5 2.5h7M10 2.5v6L6 18a2.5 2.5 0 0 0 2.3 3.5h7.4A2.5 2.5 0 0 0 18 18L14 8.5v-6"/>
            <path d="M7.8 15.5h8.4"/>
          </svg>
          <span>Homebrew content</span>
          <span class="site-nav-state" :class="{ on: prefs.showHomebrew }">{{ prefs.showHomebrew ? 'On' : 'Off' }}</span>
        </button>
      </nav>
    </template>

    <div class="nav-section" v-if="!props.hideCategories">
      <router-link
        to="/compendium"
        class="nav-item"
        :class="{ active: !route.params.category }"
        @click="emit('navigate')"
      >
        <svg class="nav-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>
        </svg>
        <span class="nav-label">All Categories</span>
      </router-link>
    </div>

    <div class="nav-section" v-if="!props.hideCategories">
      <div class="nav-section-title">Player</div>
      <router-link
        v-for="slug in playerCategories"
        :key="slug"
        :to="`/compendium/${slug}`"
        class="nav-item"
        :class="{ active: isActive(slug) }"
        @click="emit('navigate')"
      >
        <svg class="nav-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" v-html="CATEGORY_SVG[slug] || ''"></svg>
        <span class="nav-label">{{ labelFor(slug) }}</span>
        <span class="nav-count">{{ countFor(slug).toLocaleString() }}</span>
      </router-link>
    </div>

    <div class="nav-section" v-if="!props.hideCategories">
      <div class="nav-section-title">DM</div>
      <router-link
        v-for="slug in dmCategories"
        :key="slug"
        :to="`/compendium/${slug}`"
        class="nav-item"
        :class="{ active: isActive(slug) }"
        @click="emit('navigate')"
      >
        <svg class="nav-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" v-html="CATEGORY_SVG[slug] || ''"></svg>
        <span class="nav-label">{{ labelFor(slug) }}</span>
        <span class="nav-count">{{ countFor(slug).toLocaleString() }}</span>
      </router-link>
    </div>
  </nav>
</template>

<style scoped>
.sidebar-nav { padding: 0; }

.nav-section { margin-bottom: var(--space-4); }

.nav-section-title {
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}

.nav-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  text-decoration: none;
  font-size: var(--text-sm);
  transition: background 0.1s, color 0.1s;
}
.nav-item:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
  text-decoration: none;
}
.nav-item.active {
  background: var(--bg-active);
  color: var(--text-primary);
}

.nav-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  opacity: 0.65;
}
.nav-item:hover .nav-icon,
.nav-item.active .nav-icon {
  opacity: 1;
}
.nav-label { flex: 1; }
.nav-count {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

/* Site-wide navigation (mobile) */
.sidebar-site-nav {
  padding: 0 0 var(--space-1);
  border-bottom: 1px solid var(--border-subtle);
  margin-bottom: var(--space-1);
}

.site-nav-link {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 6px var(--space-2);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  text-decoration: none;
  font-size: var(--text-sm);
  min-height: 36px;
}

.site-nav-link:hover,
.site-nav-link.router-link-active {
  background: var(--bg-hover);
  color: var(--accent-gold);
  text-decoration: none;
}

.site-nav-icon {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  opacity: 0.7;
}

.site-nav-link:hover .site-nav-icon,
.site-nav-link.router-link-active .site-nav-icon {
  opacity: 1;
}

/* Content-control rows (Sources / Homebrew) — same row language as nav
   links; buttons need the link chrome reset. */
.site-nav-action {
  width: 100%;
  background: none;
  border: none;
  font-family: inherit;
  cursor: pointer;
  text-align: left;
}
.site-nav-badge {
  margin-left: auto;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: var(--border-radius-md);
  background: var(--accent-gold);
  color: var(--accent-ink);
  font-size: var(--text-2xs);
  font-weight: 700;
  line-height: 18px;
  text-align: center;
}
.site-nav-state {
  margin-left: auto;
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--text-muted);
}
.site-nav-state.on { color: var(--accent-gold); }

.sources-toggle {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  border: 1px solid rgba(196, 163, 90, 0.25);
  border-radius: var(--border-radius-sm);
  background: transparent;
  color: var(--accent-gold);
  font-size: var(--text-xs);
  cursor: pointer;
  transition: all 0.15s;
}
.sources-toggle:hover {
  background: rgba(196, 163, 90, 0.12);
  border-color: rgba(196, 163, 90, 0.5);
}
.sources-toggle--active {
  border-color: var(--accent-gold);
  color: var(--accent-gold);
  background: rgba(196, 163, 90, 0.12);
}
.sources-icon {
  flex-shrink: 0;
  opacity: 0.8;
}
.sources-toggle:hover .sources-icon {
  opacity: 1;
}
.sources-badge {
  background: var(--accent-gold);
  color: var(--accent-ink);
  border-radius: 999px;
  padding: 0 var(--space-1);
  font-size: var(--text-xs);
  font-weight: 600;
}

.homebrew-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: var(--space-1) var(--space-2);
  border: 1px solid rgba(196, 163, 90, 0.25);
  border-radius: var(--border-radius-sm);
  background: transparent;
  color: var(--text-muted);
  font-size: var(--text-xs);
  cursor: pointer;
  transition: all 0.15s;
}
.homebrew-toggle:hover {
  background: rgba(196, 163, 90, 0.12);
  border-color: rgba(196, 163, 90, 0.5);
}
.homebrew-toggle.active {
  border-color: var(--accent-gold);
  color: var(--accent-gold);
  background: rgba(196, 163, 90, 0.12);
}

/* Inline toggle switch track */
.toggle-track {
  position: relative;
  width: 24px;
  height: 14px;
  background: rgba(255, 255, 255, 0.15);
  border-radius: var(--border-radius);
  flex-shrink: 0;
  transition: background 0.2s;
}
.homebrew-toggle.active .toggle-track {
  background: var(--accent-gold);
}

/* Toggle switch thumb */
.toggle-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 10px;
  height: 10px;
  background: var(--text-muted);
  border-radius: 50%;
  transition: transform 0.2s, background 0.2s;
}
.homebrew-toggle.active .toggle-thumb {
  transform: translateX(10px);
  background: var(--bg-primary);
}
</style>