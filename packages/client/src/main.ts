import { createApp } from 'vue';
import UiGlyph from './components/ui/UiGlyph.vue';
import UiLoading from './components/ui/UiLoading.vue';
import { createPinia } from 'pinia';
// STATIC imports on purpose (0.8.317 round 2): these helpers used to be
// `await import('./router/index.js')`'d from the error handlers and web vitals
// below. The router is already in the entry chunk, so the build split a
// facade chunk (`assets/router-*.js`) just for those dynamic imports — fetched
// late, and in a tab open across deploys it 404'd inside the very handler that
// was meant to recover, filing "Failed to fetch dynamically imported module
// …/router-*.js" with no route. Same for releaseNudge: its bar has to be on
// hand when a chunk fails, not fetched then.
import router, {
  currentRoutePattern, routeTrail, isChunkLoadError, recoverFromStaleChunk, isStaleReloadStarted,
} from './router/index.js';
import {
  handleChunkFailure, chunkFailureWorthReporting, showStaleChunkBar, isAtTheTable,
  createReleaseNudge, showReleaseBar, hideReleaseBar, type ChunkFailureOutcome,
} from './utils/releaseNudge.js';
import { isReporterNoise } from './utils/reporterNoise.js';
import { trackInteraction, chunkReportLooksAutomated } from './utils/chunkReportGate.js';
import App from './App.vue';
import './styles/main.css';
import './styles/breakpoints.css';
import { initFirebaseClient, onBeforeSignOut } from './firebase.js';
import { forgetPushOnSignOut } from './firebasePush.js';
import { isSafeInAppLink } from './utils/pushNotifications.js';
import { cspViolationReport, MAX_CSP_REPORTS_PER_PAGE } from './utils/cspReports.js';
import { installNumberStepper } from './utils/numberStepper.js';

// Init Firebase before app mount (non-blocking if not configured)
initFirebaseClient();

/** Set by index.html's browser-floor check (no regex lookbehind: Safari before 16.4). Such a browser fails to
 *  parse most route chunks by design; its notice already says so. Those failures are neither stale chunks to
 *  reload for nor bugs to report. */
const unsupportedBrowser = (window as Window & { __h4eUnsupportedBrowser?: boolean }).__h4eUnsupportedBrowser === true;

// Stale-chunk recovery: every deploy renames hashed chunks, so a tab opened
// before a deploy that lazy-loads a route afterwards gets index.html where
// a .js file used to be ("'text/html' is not a valid JavaScript MIME type"
// — 9 mobile hits during the 4-deploy day). One reload picks up the new
// build; the once-a-minute guard keeps a genuinely broken build from
// reload-looping.
//
// 0.8.317 round 2: ONE path and ONE guard for every failed dynamic import
// (utils/releaseNudge.ts handleChunkFailure, router recoverFromStaleChunk):
// a reload already under way covers it; at a table the bar asks instead of
// reloading under live play; elsewhere one guarded reload; and a failure the
// reload did not cure gets the bar. vite:preloadError no longer calls
// preventDefault — that made the import resolve to `undefined` and every
// caller then threw its own follow-on error ("Couldn't resolve component",
// destructuring undefined) into the report queue. It also waits a tick, so a
// failed ROUTE is recovered by router.onError first, which reloads onto the
// page the player was going to rather than the one they were leaving.
// 0.8.351 (decision 22): a person touching the page, remembered for the tab session so the guarded reload keeps it.
// A chunk failure the reload did not cure is still reported, unless nobody touched the page AND nobody is signed in
// (utils/chunkReportGate.ts — the 58-report automated-renderer cluster).
const hasInteracted = trackInteraction(document, (() => { try { return window.sessionStorage; } catch { return null; } })());
/** Firebase Auth has restored a signed-in user (waits up to 3 s for the restore; false when it can't tell). */
async function signedInNow(): Promise<boolean> {
  try {
    const { getAuth } = await import('firebase/auth');
    const auth = getAuth();
    await Promise.race([auth.authStateReady(), new Promise((r) => setTimeout(r, 3000))]);
    return !!auth.currentUser;
  } catch { return false; }
}
async function reportChunkFailure(err: Error): Promise<void> {
  if (chunkReportLooksAutomated({ interacted: hasInteracted(), signedIn: await signedInNow() })) return;
  await reportError(err.message, 'vite:preloadError', err.stack, undefined, err.name);
}

let lastChunkRecoveryLogAt = 0;
function recoverChunkFailure(): ChunkFailureOutcome {
  const atTable = isAtTheTable(currentRoutePattern());
  const outcome = handleChunkFailure({
    reloadStarted: isStaleReloadStarted,
    atTheTable: () => atTable,
    tryReload: () => recoverFromStaleChunk(),
    nudge: () => showStaleChunkBar(() => window.location.reload()),
  });
  // One failure reaches several handlers (the event, then the rejection); log it once.
  if (outcome !== 'ignored' && Date.now() - lastChunkRecoveryLogAt > 5000) {
    lastChunkRecoveryLogAt = Date.now();
    void import('./firebase.js')
      .then(({ logAnalyticsEvent }) => logAnalyticsEvent('chunk_recovery', { action: outcome, route: currentRoutePattern() }))
      .catch(() => { /* analytics unavailable */ });
  }
  return outcome;
}
// Every failed dynamic import in the build passes through Vite's preload
// helper, which raises this event with the original error — so this is the
// ONE place a chunk failure is reported, and only when a reload did not cure
// it away from a table (chunkFailureWorthReporting). The error handlers
// below only recover.
window.addEventListener('vite:preloadError', (event) => {
  const payload = (event as Event & { payload?: unknown }).payload;
  setTimeout(() => {
    if (unsupportedBrowser || isStaleReloadStarted()) return;
    const atTable = isAtTheTable(currentRoutePattern());
    if (!chunkFailureWorthReporting(recoverChunkFailure(), atTable)) return;
    const err = payload instanceof Error ? payload : new Error(String(payload));
    void reportChunkFailure(err);
  }, 0);
});

// Drag-release guard for modal backdrops (8kfEvwN9): a
// text-selection drag that starts INSIDE a dialog and releases over the
// backdrop fires `click` on the backdrop (the browser targets the common
// ancestor of down/up), so every `@click.self` overlay handler dismissed
// the modal mid-use. Suppress in the capture phase, before Vue's bubble
// handlers — but ONLY when the click landed on something that looks like
// a full-screen backdrop. A press/release drifting across two children of
// an ordinary row also click-targets their common ancestor (browser
// behavior, not text-selection-specific), and an unscoped guard swallowed
// those real clicks (pre-ship review, 2026-09-01).
function looksLikeBackdrop(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < window.innerWidth * 0.9 || r.height < window.innerHeight * 0.9) return false;
  return getComputedStyle(el).position === 'fixed';
}
let lastPointerDown: { target: EventTarget | null; x: number; y: number } = { target: null, x: 0, y: 0 };
document.addEventListener('pointerdown', (e) => {
  lastPointerDown = { target: e.target, x: e.clientX, y: e.clientY };
}, true);
document.addEventListener('click', (e) => {
  const down = lastPointerDown;
  if (!down.target || down.target === e.target) return;
  if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8) return;
  if (e.target instanceof Element && down.target instanceof Node
    && e.target.contains(down.target) && looksLikeBackdrop(e.target)) {
    e.stopPropagation();
  }
}, true);

const app = createApp(App);
// Update 2 (D6): the one small-icon element, usable from every template without an import (components/ui/glyphs.ts).
app.component('UiGlyph', UiGlyph);
// Update 2 (D7): "this is loading", said one way (a line with a spinner, or the shape of the list on its way).
app.component('UiLoading', UiLoading);
const pinia = createPinia();
app.use(pinia);
app.use(router);

// Expose pinia globally so diagnostic capture can access store state
// without circular imports (useIssueDiagnostics reads builder-v3 context).
(window as any).__pinia = pinia;

// ── Automatic error collection ──────────────────────────────
// Catches unhandled Vue errors and JS errors, sends to Firestore error_reports
// (separate from the human-submitted bug_reports collection so crash telemetry
// doesn't drown out user reports). Rate-limited to 5 errors per session.
declare const __APP_VERSION__: string;
let errorCount = 0;
const MAX_ERRORS_PER_SESSION = 5;
// Random per-page-load id — groups the errors of ONE session in triage
// without any persistent identifier. Dies with the tab.
const telemetrySessionId = (() => {
  try { return crypto.randomUUID().slice(0, 8); }
  catch { return Math.random().toString(36).slice(2, 10); }
})();
// One report per distinct error per session: a render-loop error used to
// eat all 5 slots with copies and drown whatever else broke.
const seenErrorKeys = new Set<string>();

/** Environment snapshot attached to every report — the "what were they on"
 *  half of triage (screen class + exact dimensions, route pattern, network,
 *  memory). All fields best-effort; never throws. */
function captureEnvironment(): Record<string, unknown> {
  try {
    const w = window.innerWidth, h = window.innerHeight;
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const nav = navigator as Navigator & { connection?: { effectiveType?: string } };
    const mem = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory;
    return {
      viewport: `${w}x${h}`,
      screen: `${window.screen?.width ?? 0}x${window.screen?.height ?? 0}`,
      dpr: Math.round((window.devicePixelRatio || 1) * 100) / 100,
      deviceClass: coarse && w < 768 ? 'Mobile' : coarse ? 'Tablet' : 'Desktop',
      online: navigator.onLine,
      connection: nav.connection?.effectiveType ?? null,
      memMb: mem?.usedJSHeapSize ? Math.round(mem.usedJSHeapSize / 1048576) : null,
    };
  } catch { return {}; }
}

if (unsupportedBrowser) {
  void import('./firebase.js')
    .then(({ logAnalyticsEvent }) => logAnalyticsEvent('unsupported_browser', { ua: navigator.userAgent.slice(0, 100) }))
    .catch(() => { /* analytics unavailable */ });
}

/** What a browser below the floor fails on by design: a chunk that will not parse (Safari: "SyntaxError:
 *  Invalid regular expression: invalid group specifier name") or will not load. Anything else it throws is
 *  still a report. */
function isFloorFailure(message: string, errorName?: string): boolean {
  return errorName === 'SyntaxError' || /invalid regular expression|invalid group specifier/i.test(message)
    || isChunkLoadError(message);
}

async function reportError(message: string, source: string, stack?: string, component?: string, errorName?: string): Promise<void> {
  if (unsupportedBrowser && isFloorFailure(message, errorName)) return;
  // Benign navigation noise: fetches cancelled by page changes ("The user
  // aborted a request", AbortError) — 15 of the last 47 prod reports, none
  // actionable. Not worth a report slot or triage attention.
  // Judged by the error's NAME too: "signal is aborted without reason" is
  // Chrome's AbortError message and says nothing about our code (6 noise
  // reports in the two days after 0.8.284).
  if (errorName === 'AbortError' || /aborted a request|AbortError|signal is aborted/i.test(message)) return;
  // Firebase Auth's token refresh while the device is offline: "Firebase: Error (auth/network-request-failed)"
  // surfaces as an unhandled rejection in every open tab at the same second (5 of 48 prod reports, Oct 24–25);
  // nothing of ours is on the stack and the next online refresh succeeds. Not a report.
  if (/auth\/network-request-failed/.test(message)) return;
  // Firebase Installations "app offline" — a user without a connection;
  // nothing actionable, and it was 25 of the last 52 digest reports.
  if (/installations\/app-offline/i.test(message)) return;
  // Browser-extension internals (password managers probing forms, content
  // scripts referencing the chrome.* API) — not our code; neither
  // 'standardSelectors' nor a bare `chrome` global appears in this codebase.
  if (/standardSelectors|Can't find variable: chrome/.test(message)) return;
  // O-OPS (Nov 3, the 30-day review): extension-only stacks, content-script and storage-wipe messages — each
  // signature and its counts in utils/reporterNoise.ts.
  if (isReporterNoise(message, stack, window.location.origin)) return;
  // A strict-policy trial row (the securitypolicyviolation listener below) is not a crash: it takes none of the
  // session's crash slots (its own cap is MAX_CSP_REPORTS_PER_PAGE), is not counted as an app error in Analytics,
  // and the crash alert leaves it out (functions/crashAlertCore.js isPolicyReport).
  const policyRow = errorName === 'SecurityPolicyViolation';
  const dedupeKey = `${source}|${String(message).slice(0, 120)}`;
  if (seenErrorKeys.has(dedupeKey)) return;
  if (!policyRow && errorCount >= MAX_ERRORS_PER_SESSION) return;
  seenErrorKeys.add(dedupeKey);
  if (!policyRow) errorCount++;
  const env = captureEnvironment();
  // Route as its matcher PATTERN plus the trail of pages that led here —
  // id-free, and "how did they get to the broken state" stops being a guess.
  let routePattern: string | null = null;
  let trail: string[] = [];
  try {
    routePattern = currentRoutePattern();
    trail = routeTrail.slice(-8);
  } catch { /* router unavailable during early boot */ }
  // Mirror into GA so error rates show up per page/version/device in
  // Analytics reports (the full detail still lives in Firestore).
  if (!policyRow) {
    try {
      const { logAnalyticsEvent } = await import('./firebase.js');
      logAnalyticsEvent('app_error', {
        route: routePattern ?? (window.location.pathname.split('/').slice(0, 3).join('/') || '/'),
        source: String(source).slice(0, 60),
        app_version: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'unknown',
        device_class: String(env.deviceClass ?? ''),
        viewport: String(env.viewport ?? ''),
      });
    } catch { /* analytics unavailable */ }
  }
  try {
    const { getDb } = await import('./firebase.js');
    const { addDoc, collection, serverTimestamp } = await import('firebase/firestore');
    const db = getDb();
    if (!db) return;
    await addDoc(collection(db, 'error_reports'), {
      type: 'auto',
      message: String(message).slice(0, 500),
      source: String(source).slice(0, 200),
      stack: stack?.slice(0, 1000) ?? null,
      url: window.location.href.slice(0, 500),
      userAgent: navigator.userAgent.slice(0, 200),
      appVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'unknown',
      // Which component's handler/render threw, and who was signed in —
      // without these, permission-denied clusters (2026-08 triage) are
      // untraceable: same message from every button on a page.
      component: component?.slice(0, 100) ?? null,
      uid: await (async () => {
        try {
          const { getAuth } = await import('firebase/auth');
          return getAuth().currentUser?.uid ?? null;
        } catch { return null; }
      })(),
      errorName: errorName?.slice(0, 60) ?? null,
      route: routePattern,
      trail,
      sessionId: telemetrySessionId,
      ...env,
      timestamp: serverTimestamp(),
    });
  } catch {
    // Silent — error reporting itself shouldn't crash
  }
}

// Unhandled Firestore permission-denied (a click the signed-in role can't
// perform, or a link into someone else's campaign): the raw crash toast-less
// experience read as "the site is broken" and produced rage-click clusters
// (campaign UXB2fu…, ×8 in one evening). Tell the person what happened in
// plain words. The report still files — component+uid enrichment is what
// eventually pins which button was reachable that shouldn't have been.
let lastDeniedToastAt = 0;
function surfacePermissionDenied(message: string): void {
  if (!/insufficient permissions/i.test(message)) return;
  const now = Date.now();
  if (now - lastDeniedToastAt < 5000) return; // rage-clicks → one toast
  lastDeniedToastAt = now;
  void (async () => {
    try {
      const { useToast } = await import('./composables/useToast.js');
      const onCampaign = window.location.pathname.startsWith('/campaign');
      useToast().warn(onCampaign
        ? "You don't have permission for that here — if this is your table, ask the DM for access (or an invite link if you haven't joined)."
        : "You don't have permission to do that — it may belong to another account.");
    } catch { /* toast unavailable during early boot */ }
  })();
}

/** A failed chunk that reached an error handler: recover it (see recoverChunkFailure). Never reported from
 *  here — the vite:preloadError listener reports the ones a reload did not cure, once. */
function recoverChunkErrorFromHandler(): void {
  if (!unsupportedBrowser && !isStaleReloadStarted()) recoverChunkFailure();
}

app.config.errorHandler = (err, instance, info) => {
  console.error(err);
  const e = err instanceof Error ? err : new Error(String(err));
  const comp = (instance?.$?.type as { __name?: string; name?: string } | undefined);
  // A click handler's lazy import in a stale tab ("Failed to fetch dynamically imported module …/firebaseCampaigns-*.js")
  if (isChunkLoadError(e.message)) { recoverChunkErrorFromHandler(); return; }
  surfacePermissionDenied(e.message);
  void reportError(e.message, `vue:${info}`, e.stack, comp?.__name ?? comp?.name, e.name);
};

window.addEventListener('unhandledrejection', (event) => {
  const msg = event.reason instanceof Error ? event.reason.message : String(event.reason);
  const stack = event.reason instanceof Error ? event.reason.stack : undefined;
  // Stale-chunk failures after a deploy (top prod telemetry cluster): recover
  // with a one-shot reload (or the bar) instead of reporting — non-route
  // dynamic imports reject here rather than in router.onError.
  if (isChunkLoadError(msg)) { recoverChunkErrorFromHandler(); return; }
  surfacePermissionDenied(msg);
  void reportError(msg, 'unhandledrejection', stack, undefined,
    event.reason instanceof Error ? event.reason.name : undefined);
});

// Content-Security-Policy violations (utils/cspReports.ts): the first few per page load, deduplicated, stored as
// error_reports rows named SecurityPolicyViolation — how a page that still needs something the strict report-only
// policy refuses gets noticed before that policy is enforced. They are triage rows, not crashes: reportError gives
// them no crash slot and no Analytics error, and the crash alert skips them.
const seenCspKeys = new Set<string>();
document.addEventListener('securitypolicyviolation', (event) => {
  const r = cspViolationReport(event);
  if (!r || seenCspKeys.has(r.key) || seenCspKeys.size >= MAX_CSP_REPORTS_PER_PAGE) return;
  seenCspKeys.add(r.key);
  void reportError(r.message, r.source, r.stack ?? undefined, undefined, 'SecurityPolicyViolation');
});

installNumberStepper();
app.mount('#app');

// Service worker v2 (0.8.0): the v1 SW (0.3.025) was removed in 0.3.027
// after caching cold-start garbage forever; v2 (public/sw.js) fixes that
// with response validation, a 7-day TTL, versioned caches, and a scope
// that never touches Firebase or homebrew-merged responses. It makes the
// app installable and cuts repeat API traffic to zero on warm clients —
// the API bill scales with hits (the maintainer, 2026-08-08). Dev is excluded:
// the SW would mask live server changes under vite.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* non-fatal */ });
  });
}

// Web push for campaign messages (0.8.349): a click on a message alert, with a tab of the site already open,
// routes that tab to the conversation in place (sw.js posts the link) instead of reloading a table in progress.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data = event.data as { type?: unknown; link?: unknown } | null;
    if (data?.type === 'h4e:open-link' && isSafeInAppLink(data.link)) void router.push(data.link).catch(() => { /* same route */ });
  });
}
// Signing out stops this device alerting that account (the token doc is deleted while the rules still allow it).
onBeforeSignOut(forgetPushOnSignOut);

// ── Release nudge (OPS-1 companion) ─────────────────────────
// Deploys now carry prior releases' hashed chunks (scripts/merge-asset-
// archive.mjs), so an open tab keeps working through a deploy instead of
// being reload-kicked mid-delve. The flip side: stale tabs linger. Every
// deploy stamps meta/release (public-read); when it moves past the running
// version, say so.
//
// It used to say so in a 12-second toast, once. A user ran a pre-0.8.305
// bundle long enough to report an export row that had already shipped, and
// nobody could tell afterwards whether the toast had ever appeared — it
// logged nothing. The bar now stays until it is acted on, comes back once
// after a dismissal, waits while the player is at a table, and logs every
// appearance so the question is answerable next time. Logic and markup in
// utils/releaseNudge.ts.
if (import.meta.env.PROD) {
  window.addEventListener('load', () => {
    // 60s grace: the snapshot stream is a persistent connection, which
    // holds pages away from network-idle (it broke the deploy smoke's
    // networkidle waits) — and a tab that bounces in under a minute never
    // needed a nudge anyway.
    setTimeout(() => {
      void (async () => {
        try {
          const { getDb, logAnalyticsEvent } = await import('./firebase.js');
          const { doc, onSnapshot } = await import('firebase/firestore');

          const nudge = createReleaseNudge({
            currentVersion: __APP_VERSION__,
            // A reload prompt over a live encounter is the interruption the asset archive exists to
            // prevent. There is no app-wide "in combat" signal to read from here, so the route stands in
            // for it: the VTT and the delve board are the two places play happens.
            isBusy: () => isAtTheTable(currentRoutePattern()),
            show: (version) => showReleaseBar(version, {
              onReload: () => nudge.reload(),
              onDismiss: () => nudge.dismiss(),
            }),
            hide: hideReleaseBar,
            log: (action, version) => logAnalyticsEvent('release_nudge', {
              action, version, from_version: __APP_VERSION__, route: currentRoutePattern(),
            }),
            reload: () => window.location.reload(),
          });

          router.afterEach(() => nudge.onRouteChange());
          onSnapshot(
            doc(getDb(), 'meta', 'release'),
            (snap) => nudge.onRelease(snap.data()?.version as string | undefined),
            () => { /* listener error — nudge is best-effort */ },
          );
        } catch { /* firebase unavailable — nudge is best-effort */ }
      })();
    }, 60_000);
  });
}

// ── Web vitals → GA ─────────────────────────────────────────
// Real-user LCP/CLS/INP per route pattern, so "the compendium feels slow
// on phones" becomes a number instead of a vibe. Loaded lazily after
// mount (~1.5KB), observers only — zero cost to the user. Prod only:
// dev numbers measure vite, not the site.
if (import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void import('web-vitals').then(({ onLCP, onCLS, onINP }) => {
      // CLS/INP report on page hide — exactly when a days-old tab is closed. The router import that used to sit
      // here had no catch, and in such a tab its chunk was gone: the "…/router-*.js" cluster.
      const send = (m: { name: string; value: number; rating: string }) => {
        void import('./firebase.js').then(({ logAnalyticsEvent }) => {
          logAnalyticsEvent('web_vital', {
            metric: m.name,
            // CLS is a unitless ~0-1 score; ship ×1000 so GA keeps precision.
            value: Math.round(m.name === 'CLS' ? m.value * 1000 : m.value),
            rating: m.rating,
            route: currentRoutePattern(),
          });
        }).catch(() => { /* analytics unavailable */ });
      };
      onLCP(send); onCLS(send); onINP(send);
    }).catch(() => { /* non-fatal */ });
  });
}
