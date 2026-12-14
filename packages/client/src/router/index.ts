import { createRouter, createWebHistory } from 'vue-router';
import { logAnalyticsEvent } from '../firebase.js';
import { SHOW_SHEET_COVERAGE_LINE } from '../components/proving/engineUi.js';
import { siteName, siteTrackerOn } from '../site.js';

/** The bug tracker's pages answer only where the site offers the tracker (VITE_SITE_TRACKER, site.ts). */
const trackerGuard = () => (siteTrackerOn() ? true : { path: '/' });

// Per-route scroll positions for the .app-main and .page-content containers
// (window.scrollTo handled by Vue Router's savedPosition; internal containers
// are not, so we track them ourselves). The values stored here are used as a
// FALLBACK only — kept-alive routes preserve their DOM (and therefore scroll)
// naturally, which is the primary mechanism for restoring the compendium
// list. This map covers routes that are NOT kept-alive (e.g. builder pages,
// future routes), where coming back triggers a fresh mount and we need to
// restore scroll explicitly. Capped to 50 entries to avoid unbounded growth.
const containerScrollMap = new Map<string, { appMain: number; pageContent: number }>();
const SCROLL_MAP_CAP = 50;

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'landing',
      component: () => import('../pages/LandingPage.vue'),
    },
    {
      // IWS link compat: iws.mx/dnd/?view=power6965 works with a domain
      // swap — a decade of shared compendium links resolve to our entries.
      path: '/dnd',
      name: 'iws-compat',
      component: () => import('../pages/IwsRedirectPage.vue'),
    },
    {
      path: '/compendium',
      name: 'compendium',
      component: () => import('../pages/CompendiumPage.vue'),
    },
    {
      path: '/compendium/:category',
      name: 'compendium-category',
      component: () => import('../pages/CompendiumPage.vue'),
    },
    // Collections (0.8.171): named shareable lists of compendium entries.
    {
      path: '/collections',
      name: 'collections',
      component: () => import('../pages/CollectionsPage.vue'),
    },
    {
      path: '/collections/:id',
      name: 'collection-view',
      component: () => import('../pages/CollectionViewPage.vue'),
    },
    // Print-optimized statblocks (entry pages, pinboard, collections,
    // encounter builder all funnel here).
    {
      path: '/print/statblocks',
      name: 'print-statblocks',
      component: () => import('../pages/PrintStatblocksPage.vue'),
    },
    // The power-card builder — promoted from /builder-test after the
    // community poll went unanimously its way (2026-07-29). The classic
    // V3 builder page is retired; same store, so saves are unaffected.
    {
      path: '/builder',
      name: 'builder',
      component: () => import('../pages/BuilderPage.vue'),
    },
    {
      path: '/builder/:step',
      name: 'builder-step',
      component: () => import('../pages/BuilderPage.vue'),
    },
    // Preview-era bookmarks land on the promoted builder.
    {
      path: '/builder-test',
      redirect: '/builder',
    },
    {
      path: '/builder-test/:step',
      redirect: to => `/builder/${to.params.step}`,
    },
    // Class hubs: the whole class on one page (all powers by level, paths,
    // feats). URL by name slug — /class/wizard.
    {
      path: '/class/:name',
      name: 'class-hub',
      component: () => import('../pages/ClassHubPage.vue'),
    },
    // Keep /builder-v3 as an alias for bookmarks
    {
      path: '/builder-v3',
      redirect: '/builder',
    },
    {
      path: '/builder-v3/:step',
      redirect: to => `/builder/${to.params.step}`,
    },
    // Legacy builders retired — old bookmarks land on the current builder.
    // Legacy saved payloads still load fine (normalizeBuild + v3 migration).
    {
      path: '/builder-legacy',
      redirect: '/builder',
    },
    {
      path: '/builder-v2/:step?',
      redirect: '/builder',
    },
    {
      path: '/sheet/print',
      name: 'sheet-print',
      component: () => import('../pages/SheetPrintPage.vue'),
    },
    {
      path: '/sheet/statblock',
      name: 'sheet-statblock',
      component: () => import('../pages/SheetStatBlockPage.vue'),
    },
    // 0.8.317 (4e Discord #feature-ideas): the offline CB's customizable printout — a stat band across the top,
    // then the sections the player picks, in their order, at their detail.
    {
      path: '/sheet/custom',
      name: 'sheet-custom',
      component: () => import('../pages/SheetCustomPrintPage.vue'),
    },
    {
      path: '/sheet',
      name: 'sheet',
      component: () => import('../pages/SheetPage.vue'),
    },
    {
      path: '/entry/:id',
      name: 'entry-detail',
      component: () => import('../pages/EntryDetailPage.vue'),
    },
    // The entry modal's "Open in Compendium" link shipped with this
    // (nonexistent) path for a while — keep old bookmarks working.
    {
      path: '/compendium/entry/:id',
      redirect: to => `/entry/${to.params.id}`,
    },
    {
      path: '/profile',
      name: 'profile',
      component: () => import('../pages/ProfilePage.vue'),
    },
    {
      path: '/characters',
      name: 'characters',
      component: () => import('../pages/CharactersPage.vue'),
    },
    {
      path: '/my-content',
      name: 'my-content',
      component: () => import('../pages/MyContentPage.vue'),
    },
    {
      path: '/changelog',
      name: 'changelog',
      component: () => import('../pages/ChangelogPage.vue'),
    },
    {
      path: '/about',
      name: 'about',
      component: () => import('../pages/AboutPage.vue'),
    },
    {
      path: '/bugs',
      name: 'issues',
      beforeEnter: trackerGuard,
      component: () => import('../pages/IssueListPage.vue'),
    },
    {
      path: '/bugs/new',
      name: 'issue-new',
      beforeEnter: trackerGuard,
      component: () => import('../pages/IssueSubmitPage.vue'),
    },
    {
      path: '/bugs/:id',
      name: 'issue-detail',
      beforeEnter: trackerGuard,
      component: () => import('../pages/IssueDetailPage.vue'),
    },
    {
      path: '/content-policy',
      name: 'content-policy',
      component: () => import('../pages/ContentPolicyPage.vue'),
    },
    {
      path: '/privacy',
      name: 'privacy',
      component: () => import('../pages/PrivacyPage.vue'),
    },
    {
      path: '/monster-builder',
      name: 'monster-builder',
      component: () => import('../pages/MonsterBuilderPage.vue'),
    },
    {
      path: '/power-cards',
      name: 'power-cards',
      component: () => import('../pages/PowerCardStudioPage.vue'),
    },
    {
      path: '/homebrew',
      name: 'homebrew',
      component: () => import('../pages/HomebrewPage.vue'),
    },
    {
      path: '/homebrew/:packId',
      name: 'homebrew-pack',
      component: () => import('../pages/HomebrewPackPage.vue'),
    },
    {
      path: '/pack/:packId',
      name: 'pack-detail',
      component: () => import('../pages/HomebrewPackDetailPage.vue'),
    },
    {
      path: '/homebrew/:packId/new/:category',
      name: 'homebrew-new-entry',
      component: () => import('../pages/HomebrewEditorPage.vue'),
    },
    {
      path: '/homebrew/:packId/edit/:entryId',
      name: 'homebrew-edit-entry',
      component: () => import('../pages/HomebrewEditorPage.vue'),
    },
    {
      path: '/homebrew/:packId/entry/:entryId',
      name: 'homebrew-view-entry',
      component: () => import('../pages/HomebrewEntryViewPage.vue'),
    },
    {
      path: '/community',
      name: 'community',
      component: () => import('../pages/CommunityPage.vue'),
    },
    {
      path: '/user/:username',
      name: 'user-profile',
      component: () => import('../pages/UserProfilePublicPage.vue'),
    },
    {
      path: '/character/:charId',
      name: 'character-public',
      component: () => import('../pages/CharacterPublicPage.vue'),
    },
    {
      path: '/campaigns',
      name: 'campaigns',
      component: () => import('../pages/CampaignsPage.vue'),
    },
    {
      path: '/campaign/:campaignId',
      name: 'campaign-dashboard',
      component: () => import('../pages/CampaignDashboardPage.vue'),
    },
    {
      path: '/join/:code',
      name: 'campaign-join',
      component: () => import('../pages/CampaignJoinPage.vue'),
    },
    {
      path: '/play/:campaignId',
      name: 'campaign-listing',
      component: () => import('../pages/CampaignListingPage.vue'),
    },
    {
      path: '/campaign/:campaignId/vtt',
      name: 'vtt',
      component: () => import('../pages/VttPage.vue'),
    },
    // Campaign messaging (plans/messaging/MESSAGING-PLAN.md): every conversation across your campaigns.
    // ?c=<campaignId>&t=<threadId> opens one. Signed-out visitors get the page's sign-in prompt, as the
    // campaign pages do.
    {
      path: '/messages',
      name: 'messages',
      component: () => import('../pages/MessagesPage.vue'),
    },
    {
      path: '/proving-grounds',
      name: 'proving-grounds',
      component: () => import('../pages/ProvingGroundsPage.vue'),
    },
    {
      path: '/proving-grounds/board',
      name: 'gauntlet-board',
      component: () => import('../pages/GauntletBoardPage.vue'),
    },
    // Update 1 (Phase 8, S8b): the residual — every line of sheet text the delve leaves to the player, with
    // its rule, by class, race, theme, path, destiny, feat and item; linked from the Start summary.
    // Hidden behind SHOW_SHEET_COVERAGE_LINE (hotfix/hide-coverage-20260912, the maintainer, 2026-09-12): players
    // found the page confusing. The page component, the published residual data and the audit scripts are
    // untouched — flipping the flag in components/proving/engineUi.ts restores this route.
    SHOW_SHEET_COVERAGE_LINE
      ? {
          path: '/proving-grounds/coverage',
          name: 'proving-coverage',
          component: () => import('../pages/ProvingCoveragePage.vue'),
        }
      : {
          path: '/proving-grounds/coverage',
          redirect: '/proving-grounds',
        },
    {
      // Plain-language rules primer, linked from the Glossary (0.8.317). Not under /compendium: the
      // kept-alive CompendiumPage refetches (and retitles) on any /compendium/* path.
      path: '/rules-primer',
      name: 'rules-primer',
      component: () => import('../pages/RulesPrimerPage.vue'),
    },
    {
      path: '/new-to-4e',
      name: 'new-to-4e',
      component: () => import('../pages/NewTo4ePage.vue'),
    },
    {
      path: '/guide',
      name: 'guide',
      component: () => import('../pages/GuidePage.vue'),
    },
    {
      path: '/dm-tools/map-editor',
      name: 'map-editor',
      component: () => import('../pages/MapEditorPage.vue'),
    },
    {
      path: '/dm-tools/encounter-builder',
      name: 'encounter-builder',
      component: () => import('../pages/EncounterBuilderPage.vue'),
    },
    {
      path: '/dm-tools/dm-screen',
      name: 'dm-screen',
      component: () => import('../pages/DmScreenPage.vue'),
    },
    {
      // Standalone initiative/condition tracker for tables playing off a
      // physical map (R9uOfKAMtPQZpVBfTsZS) — no session, no sign-in.
      path: '/dm-tools/encounter-tracker',
      name: 'encounter-tracker',
      component: () => import('../pages/EncounterTrackerPage.vue'),
    },
    {
      path: '/admin',
      name: 'admin-bug-reports',
      component: () => import('../pages/AdminBugReportsPage.vue'),
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('../pages/NotFoundPage.vue'),
    },
  ],
  scrollBehavior(to, from, savedPosition) {
    // Split-pane selection rewrites only the `entry` query param on the same
    // path — the list underneath hasn't changed, so resetting the scroll
    // containers would throw the user back to the top on every row click
    // (a user's compendium audit).
    if (to.path === from.path
      && JSON.stringify({ ...to.query, entry: undefined }) === JSON.stringify({ ...from.query, entry: undefined })) {
      return false;
    }
    // Reset internal scroll containers (.app-main on mobile, .page-content on
    // desktop) on forward navigations so a new route doesn't render at the
    // prior route's scroll Y. Restores from the per-route map for any route
    // we've stored a position for.
    //
    // NOTE: kept-alive routes (currently CompendiumPage) handle their own
    // scroll restoration in onActivated, because the rAF here fires BEFORE
    // Vue swaps the kept-alive DOM back into .page-content — scrollHeight is
    // still the previous page's, so setting scrollTop to a deep position
    // clamps to 0. Setting to 0 here is harmless when onActivated overrides.
    const stored = containerScrollMap.get(to.fullPath);
    requestAnimationFrame(() => {
      const appMain = document.querySelector('.app-main') as HTMLElement | null;
      const pageContent = document.querySelector('.page-content') as HTMLElement | null;
      if (appMain) appMain.scrollTop = stored?.appMain ?? 0;
      if (pageContent) pageContent.scrollTop = stored?.pageContent ?? 0;
    });
    return savedPosition ?? { top: 0 };
  },
});

// IWS-style ids on the ROOT path (someone swaps the domain on
// iws.mx/?view=… without the /dnd segment) forward into the compat route.
// Only the landing page — no other route uses a `view` query param.
router.beforeEach((to) => {
  if (to.path === '/' && typeof to.query.view === 'string' && /^[a-z]+\d+$/i.test(to.query.view)) {
    return { path: '/dnd', query: { view: to.query.view }, replace: true };
  }
});

// Capture container scroll positions of the page we're leaving, so the
// scrollBehavior above can restore them when the user navigates back (via
// browser back, breadcrumb, or any link back to this route).
router.beforeEach((_to, from) => {
  if (!from.fullPath || from.fullPath === '/') return;
  const appMain = document.querySelector('.app-main');
  const pageContent = document.querySelector('.page-content');
  containerScrollMap.set(from.fullPath, {
    appMain: appMain?.scrollTop ?? 0,
    pageContent: pageContent?.scrollTop ?? 0,
  });
  // Cap map size: drop the oldest entry once we exceed the cap.
  if (containerScrollMap.size > SCROLL_MAP_CAP) {
    const oldest = containerScrollMap.keys().next().value;
    if (oldest) containerScrollMap.delete(oldest);
  }
});

// Tab titles per route. The landing page keeps the full SEO title from
// index.html; everything else gets a short "Tool · Heroic 4e".
const ROUTE_TITLES: Record<string, string> = {
  compendium: 'Compendium',
  'compendium-category': 'Compendium',
  builder: 'Character Builder',
  'builder-step': 'Character Builder',
  sheet: 'Character Sheet',
  characters: 'My Characters',
  campaigns: 'Campaigns',
  'map-editor': 'Map Builder',
  'monster-builder': 'Monster Builder',
  'encounter-builder': 'Encounter Builder',
  'encounter-tracker': 'Encounter Tracker',
  'rules-primer': 'Rules Primer',
  'power-cards': 'Power Card Maker',
  vtt: 'Virtual Tabletop',
  'campaign-dashboard': 'Campaign',
  messages: 'Messages',
  changelog: 'Changelog',
  issues: 'Bug Reports & Feedback',
  'issue-detail': 'Bug Reports & Feedback',
};

/** Last routes visited this session as PATTERNS (/campaign/:campaignId/vtt,
 *  never raw ids) — crash telemetry attaches this trail so "how did they
 *  get here" stops being a guess. Ring buffer, newest last. */
export const routeTrail: string[] = [];

/** The active route as its matcher pattern — id-free, safe for telemetry. */
export function currentRoutePattern(): string {
  const r = router.currentRoute.value;
  return r.matched.length ? r.matched[r.matched.length - 1].path : r.path;
}

router.afterEach((to) => {
  const label = ROUTE_TITLES[to.name as string];
  document.title = to.name === 'landing' || !label
    ? `D&D 4e Character Builder, Compendium & VTT — ${siteName()}`
    : `${label} · ${siteName()}`;
  const pattern = to.matched.length ? to.matched[to.matched.length - 1].path : to.path;
  routeTrail.push(pattern);
  if (routeTrail.length > 10) routeTrail.shift();
  // Baseline canonical (query-stripped); subject pages (entries, categories)
  // overwrite with their own once data loads.
  void import('../composables/usePageMeta.js').then(({ setCanonical }) => setCanonical(to.path));
  logAnalyticsEvent('page_view', {
    page_path: to.path,
    page_name: to.name as string ?? to.path,
  });
});

// When a lazy-loaded chunk fails to load (stale deploy / new build), a hard
// reload fetches the fresh index.html + new chunk hashes. Telemetry (2026-07
// triage) showed the old matcher leaked: Firefox phrases it "error loading
// dynamically imported module" (×11 reports), and non-route dynamic imports
// reject outside router.onError entirely — main.ts routes those here too.
// "Couldn't resolve component" is vue-router's wrapper when a route's lazy
// import resolves to nothing usable — seen in prod (2026-08) as the stale-
// deploy variant that slips past the raw import-failure phrasings below.
const CHUNK_ERROR_RE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|Couldn't resolve component/i;

export function isChunkLoadError(message: string | undefined | null): boolean {
  return CHUNK_ERROR_RE.test(message ?? '');
}

/** Set once this page has started a stale-chunk reload: every chunk error
 *  after that is the same failure, already being handled (0.8.317 round 2). */
let staleReloadStarted = false;
export function isStaleReloadStarted(): boolean {
  return staleReloadStarted;
}

/** One-shot stale-chunk recovery: hard-reload so the browser picks up the new
 *  deploy. Time-guarded (60s) so a genuinely broken chunk can't reload-loop.
 *  Returns true when a reload was initiated. The ONE guard for every path —
 *  router.onError, main.ts's vite:preloadError / unhandledrejection / Vue
 *  error handlers. */
export function recoverFromStaleChunk(targetPath?: string): boolean {
  if (staleReloadStarted) return false;
  const KEY = 'h4e-chunk-reload-at';
  try {
    const last = Number(sessionStorage.getItem(KEY) ?? 0);
    if (Date.now() - last < 60_000) return false; // already tried recently
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch { /* storage unavailable — still attempt one reload */ }
  staleReloadStarted = true;
  window.location.href = targetPath ?? window.location.href;
  return true;
}

router.onError((err, to) => {
  if (isChunkLoadError((err as Error | undefined)?.message)) {
    recoverFromStaleChunk(to.fullPath);
  }
});

export default router;
