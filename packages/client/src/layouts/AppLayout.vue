<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import SidebarNav from '../components/SidebarNav.vue';
import SearchBar from '../components/SearchBar.vue';
import NotificationBell from '../components/NotificationBell.vue';
import MessagesHeaderButton from '../components/messaging/MessagesHeaderButton.vue';
import DrawerBase from '../components/ui/DrawerBase.vue';
import AuthModal from '../components/AuthModal.vue';
import UsernameModal from '../components/UsernameModal.vue';
import BugReportModal from '../components/BugReportModal.vue';
import SourceFilterModal from '../components/SourceFilterModal.vue';
import { getOverrideSummary, overridesRegistryVersion } from '../utils/homebrewResolve.js';
import AppFooter from '../components/AppFooter.vue';
import TutorialOverlay from '../components/tutorial/TutorialOverlay.vue';
import ToastContainer from '../components/ToastContainer.vue';
import RouteProgress from '../components/ui/RouteProgress.vue';
import ConfirmDialog from '../components/ui/ConfirmDialog.vue';
import ShortcutOverlay from '../components/common/ShortcutOverlay.vue';
import { useAuthStore } from '../stores/auth.js';
import { useThemeStore } from '../stores/theme.js';
import { usePreferencesStore } from '../stores/preferences.js';
import { useAnalytics } from '../composables/useAnalytics.js';
import { useSourceFilter } from '../composables/useSourceFilter.js';
import { useBreakpoints } from '../composables/useBreakpoints.js';
import { useTutorial } from '../composables/useTutorial.js';
import { TUTORIALS } from '../data/tutorials.js';
import { siteDiscordInvite, siteTrackerOn } from '../site.js';

declare const __APP_VERSION__: string;
const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';

const router = useRouter();
const route = useRoute();
const bp = useBreakpoints();
const sidebarOpen = ref(false);
const searchExpanded = ref(false);
const showBugReport = ref(false);
/** The community Discord and the bug tracker, as the site's settings give them (site.ts). */
const discordInvite = siteDiscordInvite();
const trackerOn = siteTrackerOn();

// Google sign-in never had a username step, so 28 of the wave's 35 signups
// had none — and every username-gated feature (homebrew packs, community)
// failed with a generic error (a user's tracker report). Nudge once per
// session; the modal is skippable and also lives in Profile.
const showUsernamePrompt = ref(false);
// Only show the compendium sidebar on /compendium routes
const hideSidebar = computed(() => !route.path.startsWith('/compendium'));
// V3 is the primary (and only) builder at /builder
const isBuilderV3 = computed(() => route.path.startsWith('/builder'));
const isBuilderAny = isBuilderV3;
const isMapEditor = computed(() => route.path.startsWith('/dm-tools/map-editor'));
/** Update 2 (D6): the footer ends every page but the full-height tool surfaces (and the owner's admin page). */
const showFooter = computed(() => route.name !== 'admin-bug-reports' && route.name !== 'messages' && route.name !== 'vtt');
const authStore = useAuthStore();
const themeStore = useThemeStore();

watch(() => authStore.userProfile, (p) => {
  if (!p || p.username) return;
  if (sessionStorage.getItem('h4e-username-nudged')) return;
  sessionStorage.setItem('h4e-username-nudged', '1');
  showUsernamePrompt.value = true;
}, { immediate: true });
const prefs = usePreferencesStore();
const { trackThemeToggled, trackHomebrewToggled } = useAnalytics();
const { showModal: showSourceModal, disabledCount: disabledSourceCount } = useSourceFilter();
// Warning state for the Sources button: destructive homebrew overrides
// (RemoveNodes/DeleteElement/Obsolete) are installed AND currently applied.
const overridesActiveWarning = computed(() => {
  void overridesRegistryVersion.value;
  return prefs.overridesEnabled !== false && getOverrideSummary().destructive > 0;
});
const { startTutorial } = useTutorial();
const showHelpMenu = ref(false);
const showBuildersMenu = ref(false);
const showUserMenu = ref(false);

function toggleTheme() {
  themeStore.toggle();
  trackThemeToggled(themeStore.mode as 'light' | 'dark');
}

function toggleHomebrew() {
  prefs.showHomebrew = !prefs.showHomebrew;
  trackHomebrewToggled(prefs.showHomebrew);
}

function handleSearch(query: string) {
  router.push({ name: 'compendium', query: { q: query } });
  sidebarOpen.value = false;
}

// Site-wide "?" shortcut overlay. The map editor binds its own richer
// "?" modal — skip there so two dialogs don't stack.
const showShortcuts = ref(false);
function onGlobalKey(e: KeyboardEvent) {
  if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if ((e.target as HTMLElement)?.isContentEditable) return;
  if (isMapEditor.value) return;
  e.preventDefault();
  showShortcuts.value = !showShortcuts.value;
}
onMounted(() => window.addEventListener('keydown', onGlobalKey));
// 0.8.349 (NdH8swQOtLS0NNu8FLss): the gift inbox (a toast when the DM gives one of your characters an item)
// and the homebrew visibility context the item browsers filter DM-only items with. Loaded after first paint.
onMounted(() => { void import('../composables/useGiftInbox.js').then(m => m.useGiftInboxAutostart()).catch(() => {}); });
// 0.8.262 (Discord 9/6): the Builders menu used to open over an invisible full-screen backdrop that closed it on
// a click; while it stood, every link on the page was dead, and a browser that kept it standing (Firefox, Edge)
// left the page "seized" until a refresh. The menu now closes from a document click outside it, on Escape, and on
// any route change — nothing covers the page while it is open.
// 0.8.317: "outside" is a pointerdown, not a click — iOS/iPadOS WebKit sends no click to the document for a tap on
// plain content, so on an iPad the menu never closed from a tap elsewhere.
function onDocClickForBuilders(e: Event) {
  if (!showBuildersMenu.value) return;
  const t = e.target as HTMLElement | null;
  if (t && t.closest && t.closest('.nav-dropdown-wrap')) return;
  showBuildersMenu.value = false;
}
function onEscForBuilders(e: KeyboardEvent) { if (e.key === 'Escape' && showBuildersMenu.value) showBuildersMenu.value = false; }
// A user (iPad, 4e Discord): below 1440px the header nav is overflow:hidden (so it shrinks instead of pushing the
// page sideways), and that clipped the absolutely-placed Builders menu to nothing — the tap opened it, but no item
// could be seen or reached (iPad portrait and landscape, and every laptop 1024–1439). The menu is now placed
// position:fixed under its trigger, which the nav's overflow does not clip.
const buildersTrigger = ref<HTMLElement | null>(null);
const buildersMenuPos = ref<{ top: number; left: number } | null>(null);
function toggleBuildersMenu() {
  if (showBuildersMenu.value) { showBuildersMenu.value = false; return; }
  const r = buildersTrigger.value?.getBoundingClientRect();
  buildersMenuPos.value = r ? { top: Math.round(r.bottom + 4), left: Math.round(Math.max(8, Math.min(r.left, window.innerWidth - 208))) } : null;
  showBuildersMenu.value = true;
}
function onResizeForBuilders() { if (showBuildersMenu.value) showBuildersMenu.value = false; }
onMounted(() => { document.addEventListener('pointerdown', onDocClickForBuilders, true); window.addEventListener('keydown', onEscForBuilders); window.addEventListener('resize', onResizeForBuilders); });
onUnmounted(() => { document.removeEventListener('pointerdown', onDocClickForBuilders, true); window.removeEventListener('keydown', onEscForBuilders); window.removeEventListener('resize', onResizeForBuilders); });
watch(() => route.path, () => { showBuildersMenu.value = false; });
onUnmounted(() => window.removeEventListener('keydown', onGlobalKey));

// ── Mobile bottom tab bar ────────────────────────────────────
// The hamburger drawer is the desktop nav folded up; phones get a 4-tab
// bar for the core loop (persona-audit sprint). Whitelisted to BROWSE
// destinations — tool surfaces (builder, sheet, map editor, VTT, studio)
// own their bottom edge with their own bars/HUDs.
const TAB_BAR_PREFIXES = ['/compendium', '/entry', '/characters', '/campaigns', '/proving-grounds', '/homebrew', '/community', '/new-to-4e', '/rules-primer', '/changelog', '/bugs', '/user', '/character/', '/pack', '/my-content', '/profile', '/collections'];
const showTabBar = computed(() => {
  const path = route.path;
  if (path === '/') return true;
  if (/^\/campaign\/[^/]+\/vtt/.test(path)) return false;
  if (path.startsWith('/campaign/')) return true;
  return TAB_BAR_PREFIXES.some(p => path === p || path.startsWith(p + '/') || path.startsWith(p + '?') || path.startsWith(p));
});
const TABS = [
  { to: '/characters', label: 'Characters', icon: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2|M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z' },
  { to: '/compendium', label: 'Compendium', icon: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20|M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z' },
  { to: '/campaigns', label: 'Campaigns', icon: 'M3 21h18|M5 21V7l7-4 7 4v14|M9 21v-6h6v6' },
];
function tabActive(to: string): boolean {
  if (to === '/compendium') return route.path.startsWith('/compendium') || route.path.startsWith('/entry');
  if (to === '/campaigns') return route.path.startsWith('/campaign');
  return route.path.startsWith(to);
}

// Close the mobile drawer on any route change (covers footer links, back/forward, etc.)
watch(() => route.fullPath, () => { sidebarOpen.value = false; });
</script>

<template>
  <div class="app-layout" :class="{ 'no-sidebar': hideSidebar, 'is-builder': isBuilderAny, 'is-builder-v3': isBuilderV3, 'is-map-editor': isMapEditor }">
    <a href="#main-content" class="skip-link">Skip to main content</a>
    <!-- Header -->
    <header class="app-header">
      <button v-if="!hideSidebar || bp.isMobile.value" class="hdr-btn hdr-btn--icon sidebar-toggle" @click="sidebarOpen = !sidebarOpen" aria-label="Toggle menu">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
          <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
      </button>
      <!-- Logo goes HOME — it pointed at /compendium, leaving mobile users
           no way back to the homepage without editing the URL. -->
      <router-link to="/" class="app-logo">
        <span class="logo-text">Heroic</span>
        <span class="logo-edition">4e</span>
      </router-link>
      <nav class="header-nav" aria-label="Main navigation">
        <router-link to="/compendium" class="header-nav-link" active-class="active">Compendium</router-link>
        <!-- Collections deliberately has NO header link: a seventh link
             overflows the nav at 1024/1440 (0.8.171 sweep). It lives in
             the user menu, the mobile drawer, and every ⚐ popover. -->

        <!-- Builders dropdown -->
        <div class="nav-dropdown-wrap">
          <button
            class="header-nav-link nav-dropdown-trigger"
            :class="{ active: route.path.startsWith('/builder') || route.path.startsWith('/dm-tools') }"
            ref="buildersTrigger"
            :aria-expanded="showBuildersMenu"
            aria-haspopup="true"
            @click="toggleBuildersMenu"
          >
            Builders <span class="dropdown-arrow">›</span>
          </button>
          <div
            v-if="showBuildersMenu"
            class="nav-dropdown"
            :style="buildersMenuPos ? { position: 'fixed', top: buildersMenuPos.top + 'px', left: buildersMenuPos.left + 'px', marginTop: '0' } : undefined"
            @click.stop
          >
            <router-link to="/builder" class="nav-dropdown-item" @click="showBuildersMenu = false">
              <svg class="nav-dropdown-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>
              </svg>
              Character Builder
            </router-link>
            <router-link to="/dm-tools/map-editor" class="nav-dropdown-item" @click="showBuildersMenu = false">
              <svg class="nav-dropdown-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/>
              </svg>
              Map Builder
            </router-link>
            <router-link to="/monster-builder" class="nav-dropdown-item" @click="showBuildersMenu = false">
              <svg class="nav-dropdown-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 12c2-2.96 0-7-1-8 0 3.038-1.773 4.741-3 6-1.226 1.26-2 3.24-2 5a6 6 0 1 0 12 0c0-1.532-1.056-3.94-2-5-1.786 3-2.791 3-4 2z"/>
              </svg>
              Monster Builder
            </router-link>
            <router-link to="/power-cards" class="nav-dropdown-item" @click="showBuildersMenu = false">
              <svg class="nav-dropdown-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <rect x="4" y="3" width="12" height="16" rx="1.5"/><rect x="8" y="6" width="12" height="16" rx="1.5" fill="var(--bg-primary, #fff)"/>
              </svg>
              Power Card Maker
            </router-link>
            <router-link to="/dm-tools/encounter-builder" class="nav-dropdown-item" @click="showBuildersMenu = false">
              <svg class="nav-dropdown-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M14.5 3.5l6 6L9 21H3v-6L14.5 3.5z"/><path d="M12 6l6 6"/>
              </svg>
              Encounter Builder
            </router-link>
            <router-link to="/dm-tools/encounter-tracker" class="nav-dropdown-item" @click="showBuildersMenu = false">
              <svg class="nav-dropdown-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M9 2h6"/>
              </svg>
              Encounter Tracker
            </router-link>
            <router-link to="/dm-tools/dm-screen" class="nav-dropdown-item" @click="showBuildersMenu = false">
              <svg class="nav-dropdown-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 9h18"/>
              </svg>
              DM Screen
            </router-link>
          </div>
        </div>

        <router-link to="/characters" class="header-nav-link" active-class="active">Characters</router-link>
        <router-link to="/campaigns" class="header-nav-link" active-class="active">Campaigns</router-link>
        <router-link to="/proving-grounds" class="header-nav-link" active-class="active" title="DM-less dungeon runs and the Weekly Gauntlet">Proving Grounds</router-link>
        <router-link to="/homebrew" class="header-nav-link" active-class="active">Homebrew</router-link>
        <router-link to="/community" class="header-nav-link" active-class="active">Community</router-link>
        <!-- Bugs is a destination, not an action — it lives with the nav
             links instead of shouting from the action cluster. -->
        <router-link v-if="trackerOn" to="/bugs" class="header-nav-link" active-class="active" title="Report bugs and track issues">Bugs</router-link>
      </nav>
      <!-- Spacer pushes everything after it to the right -->
      <div class="header-spacer"></div>
      <!-- Help / Tutorials menu (hidden — needs rework after V3 changes) -->
      <!--
      <div class="help-menu-wrap">
        <button class="help-btn" @click="showHelpMenu = !showHelpMenu" :class="{ active: showHelpMenu }" title="Tutorials">
          ? Help
        </button>
        <div v-if="showHelpMenu" class="help-menu" @click.stop>
          <div class="help-menu-title">Tutorials</div>
          <button
            v-for="(tut, key) in TUTORIALS"
            :key="key"
            class="help-menu-item"
            @click="startTutorial(tut, true); showHelpMenu = false"
          >
            {{ tut.name }}
          </button>
        </div>
        <div v-if="showHelpMenu" class="help-menu-backdrop" @click="showHelpMenu = false"></div>
      </div>
      -->

      <div class="header-search">
        <SearchBar @search="handleSearch" />
      </div>
      <button class="hdr-btn hdr-btn--icon search-expand-btn" @click="searchExpanded = true" title="Search" aria-label="Search">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
          <circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2"/>
          <path d="M16.5 16.5L21 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        </svg>
      </button>
      <button
        class="hdr-btn sources-toggle"
        :class="{ 'hdr-btn--on': disabledSourceCount > 0 }"
        @click="showSourceModal = true"
        :title="disabledSourceCount > 0 ? `${disabledSourceCount} book${disabledSourceCount === 1 ? '' : 's'} hidden — click to manage` : 'Filter which source books are included'"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
        </svg>
        <span class="hdr-btn-label">Sources</span>
        <span v-if="disabledSourceCount > 0" class="hdr-badge">{{ disabledSourceCount }}</span>
        <span
          v-if="overridesActiveWarning"
          class="sources-override-warn"
          title="Homebrew overrides are modifying official content in your view — open Sources to review or switch off"
        ><UiGlyph name="triangle-alert" /></span>
      </button>
      <button
        class="hdr-btn homebrew-toggle"
        :class="{ 'hdr-btn--on': prefs.showHomebrew }"
        @click="toggleHomebrew"
        :title="prefs.showHomebrew ? 'Homebrew content included — click to hide' : 'Homebrew content hidden — click to show'"
        role="switch"
        :aria-checked="prefs.showHomebrew"
      >
        <!-- One stateful control: gold-lit flask = homebrew on. The old
             icon+track+thumb+label stack was four elements for one boolean. -->
        <svg width="16" height="16" viewBox="0 0 24 24" :fill="prefs.showHomebrew ? 'currentColor' : 'none'" :fill-opacity="prefs.showHomebrew ? 0.25 : 0" aria-hidden="true">
          <path d="M8.5 2.5h7M10 2.5v6L6 18a2.5 2.5 0 0 0 2.3 3.5h7.4A2.5 2.5 0 0 0 18 18L14 8.5v-6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M7.8 15.5h8.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
        </svg>
        <span class="hdr-btn-label">Homebrew</span>
        <span class="hdr-state-dot" :class="{ on: prefs.showHomebrew }" aria-hidden="true"></span>
      </button>
      <!-- Campaign messaging: envelope + unread total, beside the bell -->
      <MessagesHeaderButton />
      <NotificationBell />
      <button class="hdr-btn hdr-btn--icon theme-toggle" @click="toggleTheme" :title="themeStore.mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'" aria-label="Toggle theme">
        <!-- Real SVGs — the old emoji glyphs rendered platform-dependent. -->
        <svg v-if="themeStore.mode === 'dark'" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4.5"/>
          <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5 5l1.6 1.6M17.4 17.4L19 19M19 5l-1.6 1.6M6.6 17.4L5 19"/>
        </svg>
        <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>
        </svg>
      </button>
      <div class="header-auth" v-if="authStore.isAuthEnabled && authStore.isAuthReady">
        <template v-if="authStore.isSignedIn">
          <div class="user-menu-wrap">
            <button
              class="user-menu-trigger"
              :class="{ active: showUserMenu }"
              @click="showUserMenu = !showUserMenu"
            >
              <span class="user-avatar">{{ (authStore.userProfile?.displayName || authStore.userProfile?.username || authStore.currentUser?.email || 'U')[0].toUpperCase() }}</span>
              <span class="user-name">{{ authStore.userProfile?.displayName || authStore.userProfile?.username || authStore.currentUser?.email || 'User' }}</span>
              <span class="user-menu-arrow">›</span>
            </button>
            <div v-if="showUserMenu" class="user-menu" @click.stop>
              <router-link to="/profile" class="user-menu-item" @click="showUserMenu = false">
                <svg class="user-menu-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
                </svg>
                Profile
              </router-link>
              <router-link to="/characters" class="user-menu-item" @click="showUserMenu = false">
                <svg class="user-menu-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
                </svg>
                My Characters
              </router-link>
              <router-link to="/collections" class="user-menu-item" @click="showUserMenu = false">
                <svg class="user-menu-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1z"/>
                </svg>
                My Collections
              </router-link>
              <router-link to="/my-content" class="user-menu-item" @click="showUserMenu = false">
                <svg class="user-menu-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>
                </svg>
                My Content
              </router-link>
              <router-link to="/campaigns" class="user-menu-item" @click="showUserMenu = false">
                <svg class="user-menu-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                </svg>
                My Games
              </router-link>
              <div class="user-menu-divider" />
              <button class="user-menu-item user-menu-item--danger" @click="authStore.logout(); showUserMenu = false">
                <svg class="user-menu-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>
                </svg>
                Sign Out
              </button>
            </div>
            <div v-if="showUserMenu" class="user-menu-backdrop" @click="showUserMenu = false" />
          </div>
        </template>
        <button v-else class="auth-btn auth-btn--primary" @click="authStore.openAuthModal()">Sign In</button>
      </div>
      <!-- Expanded search overlay (tablet) -->
      <div v-if="searchExpanded" class="search-overlay">
        <SearchBar @search="(q: string) => { handleSearch(q); searchExpanded = false }" />
        <button class="search-overlay-close" @click="searchExpanded = false" aria-label="Close search">&times;</button>
      </div>
    </header>

    <!-- Tutorial Overlay (global) -->
    <TutorialOverlay />

    <!-- Auth Modal -->
    <AuthModal v-if="authStore.showAuthModal" @close="authStore.closeAuthModal()" />
    <UsernameModal v-if="showUsernamePrompt" @close="showUsernamePrompt = false" />
    <!-- Bug Report Modal -->
    <BugReportModal v-if="showBugReport" @close="showBugReport = false" />
    <!-- Source Filter Modal -->
    <SourceFilterModal v-if="showSourceModal" @close="showSourceModal = false" />

    <!-- Desktop sidebar (compendium routes, non-mobile) -->
    <aside v-if="!hideSidebar && !bp.isMobile.value" class="app-sidebar">
      <SidebarNav @navigate="sidebarOpen = false" :show-mobile-extras="false" />
    </aside>

    <!-- Mobile sidebar drawer (always available on mobile) -->
    <DrawerBase
      v-if="bp.isMobile.value"
      v-model:open="sidebarOpen"
      side="left"
      width="var(--sidebar-width)"
      title="Navigation"
    >
      <div class="drawer-search">
        <SearchBar @search="(q: string) => { handleSearch(q); sidebarOpen = false }" />
      </div>
      <SidebarNav
        @navigate="sidebarOpen = false"
        :show-mobile-extras="true"
        :hide-categories="hideSidebar"
      />
      <template #footer>
        <!-- Slim drawer footer — the full site footer used to render in
             here, burying the nav under legal text. -->
        <div class="drawer-foot">
          <span class="drawer-foot-version">v{{ appVersion }}</span>
          <router-link to="/changelog" @click="sidebarOpen = false">Changelog</router-link>
          <router-link to="/privacy" @click="sidebarOpen = false">Privacy</router-link>
          <a v-if="discordInvite" :href="discordInvite" target="_blank" rel="noopener noreferrer">Discord</a>
        </div>
      </template>
    </DrawerBase>

    <!-- Main content -->
    <main id="main-content" class="app-main" :class="{ 'has-tabbar': showTabBar }">
      <div class="page-content">
        <!-- keep-alive for the compendium list so back-nav from a compendium
             entry doesn't re-fetch the entries / re-render / lose scroll
             position. Only the COMPENDIUM list is kept; entry detail pages
             unmount as normal (each one is different). Match by component
             name (set via defineOptions in the page itself). -->
        <!-- VTT pages are keyed per campaign: vue-router REUSES a component
             instance on param-only navigation (/campaign/A/vtt →
             /campaign/B/vtt), and VttPage captures campaignId once at setup —
             a direct campaign→delve hop kept every token subscription and
             host writer bound to the OLD campaign, bleeding its party tokens
             into the delve's token collection (vPa8vjTH). The
             key forces a full teardown + remount per campaign; other routes
             keep the default (undefined key = old behavior). -->
        <router-view v-slot="{ Component }">
          <keep-alive :include="['CompendiumPage']">
            <component
              :is="Component"
              :key="route.name === 'vtt' ? `vtt:${String(route.params.campaignId)}` : undefined"
            />
          </keep-alive>
        </router-view>
        <!-- Update 2 (D6): the footer is the END of the page — inside the scrolling column, after the page. It was a
             band pinned under every page: 100 to 130 pixels of a laptop's 554 to 720 that never left the screen.
             A page shorter than the screen still has it at the bottom (the spacer grows); a full-height page (the
             tracker, the encounter builder) has the whole screen and the footer below it.
             Owner-only admin page skips the public footer; so does /messages, a full-height app surface. -->
        <template v-if="showFooter">
          <div class="page-end" aria-hidden="true"></div>
          <AppFooter />
        </template>
      </div>
    </main>

    <!-- Live region for dynamic status announcements (screen readers) -->
    <div aria-live="polite" role="status" class="sr-only" id="live-announcements"></div>

    <ToastContainer />
    <!-- Update 2 (the kit): a thin line across the top while a page change is still loading. -->
    <RouteProgress />
    <ConfirmDialog />
    <ShortcutOverlay v-model="showShortcuts" />

    <!-- Mobile bottom tabs (browse destinations only) -->
    <nav v-if="showTabBar" class="mobile-tabbar" aria-label="Primary">
      <router-link
        v-for="t in TABS"
        :key="t.to"
        :to="t.to"
        class="mtab"
        :class="{ active: tabActive(t.to) }"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path v-for="(d, i) in t.icon.split('|')" :key="i" :d="d" />
        </svg>
        <span>{{ t.label }}</span>
      </router-link>
      <button class="mtab" :class="{ active: sidebarOpen }" @click="sidebarOpen = true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
        <span>More</span>
      </button>
    </nav>
  </div>
</template>

<style scoped>
.app-layout {
  display: grid;
  grid-template-rows: var(--header-height) 1fr;
  grid-template-columns: var(--sidebar-width) 1fr;
  grid-template-areas:
    "header header"
    "sidebar main";
  min-height: 100vh;
  /* ~9-17px scrollWidth overflow at desktop widths (search box vs the
     scrollbar) let the page pan horizontally — clip it here, at the root,
     where nothing hangs below the box; the header itself must stay
     overflow-visible so its dropdowns can extend past it. */
  max-width: 100vw;
  overflow-x: clip;
}

/* Builder / full-width routes: drop the sidebar column */
.app-layout.no-sidebar {
  grid-template-columns: 1fr;
  grid-template-areas:
    "header"
    "main";
}

.app-header {
  grid-area: header;
  display: flex;
  align-items: center;
  /* The horizontal clip that used to live here (search box vs scrollbar
     overflow, 0.8.178) moved to .app-layout: Safari applies overflow-x: clip
     to BOTH axes (WebKit bug, still in 18.3), which cut the Builders and
     account dropdowns off at the header's bottom edge (0.8.287).
     The max-width stays: without it the grid track sizes the header to its
     content (1590px at a 1440px viewport) and the account button leaves
     the screen. */
  max-width: 100vw;
  gap: var(--space-3);
  padding: 0 var(--space-4);
  background: var(--bg-secondary);
  border-bottom: 1px solid var(--border-primary);
  position: sticky;
  top: 0;
  z-index: 100;
}

.header-nav {
  display: flex;
  gap: var(--space-1);
  margin-left: var(--space-2);
}
.header-nav-link {
  padding: var(--space-1) var(--space-3);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--text-secondary);
  text-decoration: none;
  transition: all 0.15s;
  /* Two-word labels (Proving Grounds) must never fold to two lines. */
  white-space: nowrap;
}
.header-nav-link:hover { color: var(--text-primary); text-decoration: none; }
.header-nav-link.active { color: var(--accent-gold); }

/* Builders dropdown */
.nav-dropdown-wrap { position: relative; display: flex; align-items: center; }
.nav-dropdown-trigger {
  background: none;
  border: none;
  cursor: pointer;
  font-family: inherit;
  /* Match the exact same sizing as .header-nav-link <a> tags */
  line-height: inherit;
  letter-spacing: inherit;
}
.dropdown-arrow {
  display: inline-block;
  font-size: 0.7em;
  opacity: 0.5;
  transform: rotate(90deg);
  margin-left: 2px;
}
.nav-dropdown {
  position: absolute;
  top: 100%;
  left: 0;
  margin-top: 4px;
  min-width: 200px;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  box-shadow: 0 8px 24px rgba(0,0,0,0.4);
  z-index: 100;
  padding: 4px;
  display: flex;
  flex-direction: column;
}
.nav-dropdown-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--border-radius);
  font-size: var(--text-base);
  color: var(--text-primary);
  text-decoration: none;
  cursor: pointer;
  transition: background 0.12s;
}
.nav-dropdown-item:hover { background: rgba(196, 163, 90, 0.1); color: var(--accent-gold); text-decoration: none; }
.nav-dropdown-item--disabled {
  color: var(--text-muted);
  cursor: default;
  pointer-events: none;
}
.nav-dropdown-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  opacity: 0.7;
}
.nav-dropdown-item:hover .nav-dropdown-icon {
  opacity: 1;
}
.wip-badge {
  margin-left: auto;
  padding: 1px 6px;
  font-size: var(--text-3xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  background: var(--bg-hover, #252830);
  border: 1px solid var(--border-primary, #333);
  border-radius: var(--border-radius-sm);
  color: var(--text-muted, #666);
}
.nav-dropdown-backdrop {
  position: fixed;
  inset: 0;
  z-index: 99;
}

.sidebar-toggle { display: none; }

.app-logo {
  display: flex;
  align-items: baseline;
  gap: 4px;
  text-decoration: none;
  flex-shrink: 0;
}
.logo-text {
  font-size: var(--text-lg);
  font-weight: 700;
  color: var(--text-primary);
}
.logo-edition {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--accent-gold);
}

.header-spacer { flex: 1; }

/* ── Help / Tutorial menu ─────────────────────────────────────────────────── */
.help-menu-wrap {
  position: relative;
  flex-shrink: 0;
}
.help-btn {
  padding: 3px 10px;
  background: rgba(196, 163, 90, 0.1);
  border: 1px solid rgba(196, 163, 90, 0.3);
  border-radius: var(--border-radius-sm);
  color: var(--accent-gold);
  font-size: var(--text-2xs);
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s;
}
.help-btn:hover,
.help-btn.active {
  background: rgba(196, 163, 90, 0.2);
  border-color: rgba(196, 163, 90, 0.55);
  color: var(--accent-gold);
}
.help-menu-backdrop {
  position: fixed;
  inset: 0;
  z-index: 199;
}
.help-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  background: var(--bg-surface);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-md);
  box-shadow: 0 6px 24px rgba(0,0,0,0.5);
  min-width: 200px;
  z-index: 200;
  padding: 6px;
}
.help-menu-title {
  font-size: var(--text-2xs);
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-muted, #888);
  padding: 4px 8px 2px;
}
.help-menu-item {
  display: block;
  width: 100%;
  text-align: left;
  padding: 7px 10px;
  background: none;
  border: none;
  border-radius: var(--border-radius);
  color: var(--text-secondary, #aaa);
  font-size: var(--text-base);
  cursor: pointer;
  text-decoration: none;
  transition: background 0.1s, color 0.1s;
}
.help-menu-item:hover {
  background: var(--bg-hover, #2a2d35);
  color: var(--text-primary, #e8e8e8);
  text-decoration: none;
}
.help-menu-divider {
  height: 1px;
  background: var(--border-color, #333);
  margin: 4px 6px;
}

/* ── Bug report ───────────────────────────────────────────────────────────── */
/* ── Header action primitive: ONE chrome for every control ──────────────
   Quiet by default (transparent, neutral text); gold is reserved for STATE
   (`--on`), badges, and the identity pill. 34px rail on fine pointers,
   42px on touch. The old design boxed all seven controls in gold outlines
   at three different heights — nothing read as primary. */
.hdr-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  min-width: 34px;
  padding: 0 10px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--border-radius);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  position: relative;
  flex-shrink: 0;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.hdr-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.hdr-btn--icon { padding: 0; width: 34px; }
.hdr-btn--on {
  color: var(--accent-gold);
  background: rgba(196, 163, 90, 0.1);
  border-color: rgba(196, 163, 90, 0.3);
}
.hdr-btn--on:hover { background: rgba(196, 163, 90, 0.16); color: var(--accent-gold); }
.hdr-btn-label { line-height: 1; }
.hdr-badge {
  position: absolute;
  top: 1px;
  right: 1px;
  min-width: 15px;
  height: 15px;
  padding: 0 4px;
  border-radius: var(--border-radius-md);
  background: var(--accent-gold);
  color: var(--accent-ink);
  font-size: var(--text-3xs);
  font-weight: 700;
  line-height: 15px;
  text-align: center;
}
.hdr-state-dot {
  width: 5px; height: 5px; border-radius: 50%;
  background: var(--border-primary);
  transition: background 0.15s;
}
.hdr-state-dot.on { background: var(--accent-gold); }
@media (pointer: coarse) {
  .hdr-btn { height: 42px; min-width: 42px; }
  .hdr-btn--icon { width: 42px; }
}

.header-search {
  /* Flexible, never overflow-forcing: at 1440–1503px the fixed 360px
   * search pushed the header's min-content past the viewport and the
   * whole site scrolled sideways (same class as the 1024px bug below —
   * shrinkable basis fixes every band at once). */
  flex: 0 1 360px;
  min-width: 140px;
}

.header-auth {
  display: flex; align-items: center; gap: var(--space-2); flex-shrink: 0;
}
/* User menu dropdown */
.user-menu-wrap { position: relative; display: flex; align-items: center; }
/* Identity pill — the one control that keeps quiet gold chrome at rest. */
.user-menu-trigger {
  display: flex; align-items: center; gap: 6px;
  height: 34px; padding: 0 10px;
  background: rgba(196, 163, 90, 0.08); border: 1px solid rgba(196, 163, 90, 0.25);
  border-radius: var(--border-radius);
  color: var(--accent-gold); font-size: var(--text-sm); font-weight: 600;
  cursor: pointer; white-space: nowrap; flex-shrink: 0; transition: all 0.15s;
}
.user-menu-trigger:hover,
.user-menu-trigger.active {
  background: rgba(196, 163, 90, 0.18);
  border-color: rgba(196, 163, 90, 0.5);
}
.user-menu-arrow {
  display: inline-block; font-size: 0.7em; opacity: 0.6;
  transform: rotate(90deg); margin-left: 2px; flex-shrink: 0;
}
.user-menu {
  position: absolute; top: 100%; right: 0; margin-top: 4px;
  min-width: 180px;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  box-shadow: 0 8px 24px rgba(0,0,0,0.4);
  z-index: 100; padding: 4px;
  display: flex; flex-direction: column;
}
.user-menu-item {
  display: flex; align-items: center; gap: 8px;
  padding: 8px 12px; border-radius: var(--border-radius);
  font-size: var(--text-base); color: var(--text-primary);
  text-decoration: none; cursor: pointer;
  background: none; border: none; width: 100%; text-align: left;
  font-family: inherit;
  transition: background 0.12s;
}
.user-menu-item:hover { background: rgba(196, 163, 90, 0.1); color: var(--accent-gold); text-decoration: none; }
.user-menu-item--danger { color: var(--accent-red); }
.user-menu-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  opacity: 0.7;
}
.user-menu-item:hover .user-menu-icon {
  opacity: 1;
}
.user-menu-divider { height: 1px; background: var(--border-primary); margin: 4px 6px; }
.user-menu-backdrop { position: fixed; inset: 0; z-index: 99; }

.auth-btn {
  height: 34px; padding: 0 var(--space-4);
  display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: var(--border-radius);
  font-size: var(--text-sm); font-weight: 600; font-family: inherit;
  cursor: pointer; flex-shrink: 0; transition: filter 0.15s;
}
/* Sign In is the ONE solid-gold call to action in the header. */
.auth-btn--primary { background: var(--accent-gold); color: var(--accent-ink); }
.auth-btn--primary:hover { filter: brightness(1.1); }
@media (pointer: coarse) { .auth-btn { height: 42px; } }

.sources-override-warn {
  font-size: var(--text-2xs);
  line-height: 1;
  filter: drop-shadow(0 0 2px rgba(196,163,90,0.6));
}

/* ── Drawer ── */
.drawer-search {
  margin-bottom: var(--space-2);
}
.drawer-search :deep(.search-bar),
.drawer-search :deep(input) {
  min-height: 44px;
}

/* Slim drawer footer: version + three links, not the full site footer. */
.drawer-foot {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-xs);
  color: var(--text-muted);
  border-top: 1px solid var(--border-primary);
}
.drawer-foot a { color: var(--text-secondary); text-decoration: none; }
.drawer-foot a:hover { color: var(--accent-gold); }
.drawer-foot-version { margin-right: auto; }

/* Short/full label switching for auth buttons */
.auth-btn-short { display: none; }

/* User avatar — always rendered, visible on tablet/mobile */
.user-avatar {
  display: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: rgba(196, 163, 90, 0.2);
  color: var(--accent-gold);
  font-size: var(--text-xs);
  font-weight: 700;
  flex-shrink: 0;
}

/* Search expand button — hidden by default, shown at tablet */
.search-expand-btn { display: none; }

/* Search overlay — full-width bar over header */
.search-overlay {
  position: absolute;
  inset: 0;
  background: var(--bg-secondary);
  display: flex;
  align-items: center;
  padding: 0 var(--space-4);
  gap: var(--space-2);
  z-index: 101;
}
.search-overlay :deep(form),
.search-overlay :deep(.search-bar) { flex: 1; }
.search-overlay-close {
  background: none;
  border: none;
  color: var(--text-secondary);
  font-size: var(--text-2xl);
  cursor: pointer;
  padding: 4px 8px;
  line-height: 1;
  flex-shrink: 0;
}
.search-overlay-close:hover { color: var(--text-primary); }

.app-sidebar {
  grid-area: sidebar;
  background: var(--bg-secondary);
  border-right: 1px solid var(--border-primary);
  overflow-y: auto;
  padding: var(--space-4) 0;
  position: sticky;
  top: var(--header-height);
  height: calc(100vh - var(--header-height));
}

.app-main {
  grid-area: main;
  overflow: hidden;
  min-width: 0;
  height: calc(100vh - var(--header-height));
  display: flex;
  flex-direction: column;
}

.page-content {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  --page-pad: var(--space-6);
  padding: var(--page-pad);
  /* Update 2 (D6): a column — the page, a spacer that grows, the footer (see the template). */
  display: flex;
  flex-direction: column;
}
/* The page keeps a block's width inside the column: a centred page (max-width with auto side margins) would
   otherwise shrink to its content. */
.page-content > :deep(*) { flex: 0 0 auto; width: 100%; min-width: 0; }
.page-content > .page-end { flex: 1 0 var(--page-pad); width: auto; }
.page-content > :deep(.app-footer) {
  width: auto;
  margin: 0 calc(-1 * var(--page-pad)) calc(-1 * var(--page-pad));
}
/* A page that sets the column's padding to nothing itself (the custom print sheet). */
.page-content:has(.cps-sheet) { --page-pad: 0px; }

/* Builder: fill the viewport, no outer padding */
.is-builder-v3 .page-content {
  display: block;
  overflow: hidden;
  padding: 0;
}

/* Map editor: full-bleed, no padding, no footer, no scroll */
.is-map-editor .page-content {
  display: block;
  overflow: hidden;
  padding: 0;
}
/* Update 2 (W1-EDITOR): the comment above always said "no footer", but the footer only went away on very short
   screens — at 1280x554 (the most common size among sessions with trouble) the site's three-line footer sat under
   the editor and the canvas had 297 of the 554 pixels. The editor is a tool surface, like the table: no footer.
   Update 2 (D6): the builder too, at every size (it had none on a phone, a tablet or a short screen already). */
.is-map-editor .app-footer, .is-map-editor .page-end,
.is-builder-v3 .app-footer, .is-builder-v3 .page-end { display: none; }

/* ── Laptop (1024–1439): search collapses to its icon, compact labels ── */
@media (min-width: 1024px) and (max-width: 1439px) {
  /* Proving Grounds added a ninth (two-word) nav item: the inline search
   * box no longer fits the band's pixel budget. Same collapse the tablet
   * band uses — search stays one click away on the expand icon. */
  .header-search { display: none; }
  .search-expand-btn { display: inline-flex; }
  .header-nav {
    gap: 0;
    /* Backstop from the tablet band: the nav shrinks and clips inside the
       header rather than pushing the whole page sideways. */
    flex-shrink: 1;
    min-width: 0;
    overflow: hidden;
  }
  .header-nav-link {
    padding: var(--space-1) var(--space-1);
    font-size: var(--text-xs);
  }
  .sources-toggle .hdr-btn-label, .homebrew-toggle .hdr-btn-label { display: none; }
  .sources-toggle, .homebrew-toggle { padding: 0; min-width: 34px; }
  .app-header { gap: var(--space-2); }
}

/* ── Tablet (768–1023): compact text nav, collapsed search, avatar-only user ── */
@media (min-width: 768px) and (max-width: 1023px) {
  /* Keep .header-nav visible but make it tighter. Every px is accounted
   * for: at 768 the uncompressed header needed 881px and every page
   * scrolled sideways on tablet-portrait. */
  .header-nav {
    gap: 0;
    margin-left: 0;
    /* Shrink guard: the nav's min-content forced the whole page to 771px
       at a 768 viewport — an 11px sideways wiggle on every page (persona
       audit). Let the nav shrink and clip inside the header instead. */
    flex-shrink: 1;
    min-width: 0;
    overflow: hidden;
  }
  .header-nav-link {
    padding: var(--space-1) 2px;
    font-size: var(--text-2xs);
  }
  /* This band's budget was tuned to the pixel before Proving Grounds
   * existed (881px at 768) — the link hides here and tablet users reach
   * the page through the Campaigns page card instead. */
  .header-nav-link[href="/proving-grounds"] { display: none; }
  .auth-btn { padding: 0 var(--space-2); }
  /* Signed-in adds bell + avatar: 5 icon buttons shrink 34→30 and the
   * avatar trigger 44→38 so the header still fits 768. */
  .hdr-btn { min-width: 30px; }
  .hdr-btn--icon { width: 30px; }
  .user-menu-trigger { min-width: 38px; min-height: 38px; }
  .header-search { display: none; }
  .help-menu-wrap { display: none; }
  .search-expand-btn { display: inline-flex; }

  /* Hide labels, show icons only */
  .sources-toggle .hdr-btn-label, .homebrew-toggle .hdr-btn-label { display: none; }
  .sources-toggle, .homebrew-toggle { padding: 0; min-width: 30px; }

  /* Avatar-only user menu */
  .user-avatar { display: flex; }
  .user-name { display: none; }
  .user-menu-arrow { display: none; }
  .user-menu-trigger { padding: var(--space-1); background: none; border-color: transparent; min-width: 38px; min-height: 38px; display: flex; align-items: center; justify-content: center; }
  .user-menu-trigger:hover,
  .user-menu-trigger.active { background: rgba(196, 163, 90, 0.1); border-color: rgba(196, 163, 90, 0.25); }

  .app-header { gap: var(--space-1); padding: 0 var(--space-2); }
}

.mobile-tabbar { display: none; }

@media (max-width: 767px) {
  .mobile-tabbar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 90;
    display: flex;
    background: var(--bg-secondary);
    border-top: 1px solid var(--border-primary);
    padding: 4px 4px calc(4px + env(safe-area-inset-bottom, 0px));
  }
  .mtab {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-height: 50px;
    background: none;
    border: none;
    border-radius: var(--border-radius-md);
    color: var(--text-muted);
    font-size: var(--text-3xs);
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
  }
  .mtab.active { color: var(--accent-gold); background: var(--bg-active); }
  .mtab:hover { text-decoration: none; }
  /* Content clears the fixed bar */
  .app-main.has-tabbar { padding-bottom: calc(58px + env(safe-area-inset-bottom, 0px)); }
}

/* ── Mobile (<768): hamburger + logo + avatar only ── *//* ── Mobile (<768): hamburger + logo + avatar only ── */
@media (max-width: 767px) {
  .app-layout {
    grid-template-columns: 1fr;
    grid-template-areas:
      "header"
      "main";
  }

  .sidebar-toggle { display: inline-flex; }

  /* Hide everything except hamburger, logo, bell, theme, avatar */
  .header-nav { display: none; }
  .header-search { display: none; }
  .search-expand-btn { display: none; }
  .help-menu-wrap { display: none; }
  .sources-toggle { display: none; }
  .homebrew-toggle { display: none; }

  /* Avatar-only user menu */
  .user-avatar { display: flex; }
  .user-name { display: none; }
  .user-menu-arrow { display: none; }
  .user-menu-trigger { padding: var(--space-1); background: none; border-color: transparent; min-width: 44px; min-height: 44px; display: flex; align-items: center; justify-content: center; }
  .user-menu-trigger:hover,
  .user-menu-trigger.active { background: rgba(196, 163, 90, 0.1); border-color: rgba(196, 163, 90, 0.25); }

  .app-header { gap: var(--space-1); padding: 0 var(--space-2); }

  .page-content { --page-pad: var(--space-3); }

  /* Un-sticky the footer: let it scroll with page content */
  .app-main { overflow-y: auto; }
  .page-content { overflow-y: visible; flex: 0 0 auto; min-height: calc(100dvh - var(--header-height) - 58px - env(safe-area-inset-bottom, 0px)); }

  /* V3 builder stays viewport-locked on mobile — the global "un-sticky footer"
     above breaks the builder's internal sticky .action-bar by letting .page-content
     grow to its natural content height. For the builder, we want the internal
     .step-content to scroll and the .action-bar to stay pinned at the bottom. */
  .is-builder-v3 .app-main {
    overflow: hidden;
    height: calc(100dvh - var(--header-height));
  }
  .is-builder-v3 .page-content {
    flex: 1;
    min-height: 0;
  }

  /* Footer content is in the nav drawer on mobile — hide the standalone
     footer inside the builder to reclaim ~80px of vertical space.
     Non-builder pages still show the normal footer by scrolling. */
  .is-builder-v3 .app-footer {
    display: none;
  }

  :root {
    --header-height: 46px;
  }
  .page-content { --page-pad: var(--space-2); }
  .app-logo .logo-text { font-size: var(--text-base); }
}

/* ── Short viewports (phone landscape ≤520px tall) ─────────────────────
 * The viewport-locked builder shell left a ~150px content sliver with the
 * footer eating half the screen. Let the shell scroll as a normal page;
 * the builder page + steps switch to flowing layout at the same breakpoint
 * (BuilderPageV3/PowersStep/FeatsStep short-viewport rules). */
@media (max-height: 520px) {
  .is-builder-v3 .app-main {
    overflow-y: auto;
    height: calc(100dvh - var(--header-height));
  }
  .is-builder-v3 .page-content {
    overflow: visible;
    flex: 0 0 auto;
    min-height: 0;
  }
  .is-builder-v3 .app-footer { display: none; }
  /* Map editor same treatment: its canvas needs a real minimum height, so
   * the shell scrolls instead of crushing it (canvas was 80px tall). */
  .is-map-editor .app-main {
    overflow-y: auto;
    height: calc(100dvh - var(--header-height));
  }
  .is-map-editor .page-content {
    overflow: visible;
    flex: 0 0 auto;
    min-height: 0;
  }
  .is-map-editor .app-footer { display: none; }
}

/* Short viewports (landscape phones): the footer block is ~230px tall and
 * lives inside the viewport below the scroll area, leaving ~100px for
 * actual content. Hide it — crawlers never render at these heights, and
 * portrait/desktop keep the full footer. */
@media (max-height: 520px) {
  .app-footer { display: none; }
}

</style>
