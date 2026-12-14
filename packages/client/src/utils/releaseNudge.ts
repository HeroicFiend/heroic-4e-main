/**
 * "A new version is live — reload when you have a moment."
 *
 * Deploys carry prior releases' hashed chunks forward (scripts/merge-asset-archive.mjs), so a tab open
 * across a deploy keeps working instead of being reload-kicked mid-delve. The flip side is that a stale tab
 * lingers with no symptom at all: a user ran a pre-0.8.305 bundle long enough to report a missing export row
 * that had been shipped, and nothing in the app had told them.
 *
 * The nudge that was supposed to tell them was a 12-second toast, shown once, 60 seconds after load. This
 * replaces it with a bar that stays until it is acted on — Reload, or Dismiss. A dismissal is not final: the
 * bar comes back once, on the next route change, and then stops for that version. It never appears while the
 * player is at a table (the VTT or a delve board), because a reload prompt over a live encounter is exactly
 * the interruption the asset archive exists to prevent; it waits for them to navigate away.
 *
 * Everything but the DOM lives in `createReleaseNudge`, so the decision logic is testable without a browser:
 * feed it a version off a fake snapshot and it says what should appear and when.
 */

export interface ReleaseNudgeDeps {
  /** The version this tab is running (`__APP_VERSION__`). */
  currentVersion: string;
  /** True while the player is somewhere a reload prompt would interrupt — checked on every attempt. */
  isBusy: () => boolean;
  /** Put the bar on screen. */
  show: (version: string) => void;
  /** Take it off. */
  hide: () => void;
  /** Analytics. Called for every appearance, dismissal and reload, so "did the nudge fire" stops being a guess. */
  log: (action: 'shown' | 'dismissed' | 'reload' | 'deferred', version: string) => void;
  /** Reload the page. Injected so a test can watch for it. */
  reload: () => void;
}

export interface ReleaseNudge {
  /** A `meta/release` snapshot arrived. */
  onRelease: (version: string | null | undefined) => void;
  /** The router moved. Re-shows a dismissed bar once, and gives a deferred one its first chance. */
  onRouteChange: () => void;
  /** The user pressed Dismiss. */
  dismiss: () => void;
  /** The user pressed Reload. */
  reload: () => void;
  /** Visible right now — for tests and for the mount guard. */
  isVisible: () => boolean;
  /** The version being offered, or null when there is nothing pending. */
  pendingVersion: () => string | null;
}

/** How many times a dismissed bar comes back, per version, per session. */
const RESHOWS_PER_VERSION = 1;

export function createReleaseNudge(deps: ReleaseNudgeDeps): ReleaseNudge {
  /** Versions this session has already taken up — a second snapshot for the same version changes nothing. */
  const seen = new Set<string>([deps.currentVersion]);
  let pending: string | null = null;
  let visible = false;
  let reshowsLeft = 0;
  /** So a deferral is logged once per version rather than on every route change while at the table. */
  let deferredLogged = false;

  function attempt(): void {
    if (!pending || visible) return;
    if (deps.isBusy()) {
      if (!deferredLogged) { deferredLogged = true; deps.log('deferred', pending); }
      return;
    }
    visible = true;
    deps.show(pending);
    deps.log('shown', pending);
  }

  return {
    onRelease(version) {
      const v = (version ?? '').trim();
      if (!v || seen.has(v)) return;
      seen.add(v);
      pending = v;
      reshowsLeft = RESHOWS_PER_VERSION;
      deferredLogged = false;
      attempt();
    },

    onRouteChange() {
      if (!pending || visible) return;
      attempt();
    },

    dismiss() {
      if (!visible || !pending) return;
      visible = false;
      deps.hide();
      deps.log('dismissed', pending);
      if (reshowsLeft > 0) reshowsLeft -= 1;
      else pending = null;
    },

    reload() {
      const v = pending ?? deps.currentVersion;
      visible = false;
      deps.hide();
      deps.log('reload', v);
      pending = null;
      deps.reload();
    },

    isVisible: () => visible,
    pendingVersion: () => pending,
  };
}

// ── The bar ─────────────────────────────────────────────────────────────────
//
// Built straight onto document.body rather than as a component in App.vue: it has to outlive every route,
// it belongs to no page, and keeping it here means the app tree does not have to carry a slot for it.

const BAR_ID = 'h4e-release-bar';

/** Routes where a reload prompt would land on top of live play. */
const BUSY_ROUTES = [/\/vtt$/, /^\/proving-grounds\/board/];

/** True when the current route pattern is a table the player is sitting at. */
export function isAtTheTable(routePattern: string): boolean {
  return BUSY_ROUTES.some(re => re.test(routePattern));
}

export interface ReleaseBarHandlers {
  onReload: () => void;
  onDismiss: () => void;
}

/** Put the bar on screen. Idempotent — a second call replaces the first. `message` replaces the
 *  new-version line (the stale-chunk bar below). */
export function showReleaseBar(version: string, handlers: ReleaseBarHandlers, message?: string): void {
  hideReleaseBar();
  const bar = document.createElement('div');
  bar.id = BAR_ID;
  bar.setAttribute('role', 'status');
  bar.setAttribute('aria-live', 'polite');
  bar.style.cssText = [
    'position:fixed', 'left:0', 'right:0', 'bottom:0', 'z-index:2147483000',
    'display:flex', 'flex-wrap:wrap', 'align-items:center', 'justify-content:center',
    'gap:10px', 'padding:10px 16px',
    'padding-bottom:calc(10px + env(safe-area-inset-bottom, 0px))',
    'background:var(--bg-card, #1e2228)', 'color:var(--text-primary, #e8e8e8)',
    'border-top:2px solid var(--accent-gold, #d4a850)',
    'box-shadow:0 -4px 16px rgba(0,0,0,.35)',
    'font:inherit', 'font-size:0.92rem',
  ].join(';');

  const text = document.createElement('span');
  text.textContent = message ?? `Heroic 4e v${version} is live. Reload when you have a moment — this tab is still on the older build.`;
  text.style.cssText = 'flex:1 1 260px;min-width:0';

  const btn = (label: string, primary: boolean, onClick: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = [
      'flex:0 0 auto', 'cursor:pointer', 'border-radius:6px', 'padding:6px 14px',
      'font:inherit', 'font-weight:600',
      primary
        ? 'background:var(--accent-gold, #d4a850);color:#1a1a1a;border:1px solid var(--accent-gold, #d4a850)'
        : 'background:transparent;color:inherit;border:1px solid var(--border-color, #444)',
    ].join(';');
    b.addEventListener('click', onClick);
    return b;
  };

  bar.append(text, btn('Reload', true, handlers.onReload), btn('Not now', false, handlers.onDismiss));
  document.body.appendChild(bar);
}

/** Take the bar off screen. Safe to call when it is not there. */
export function hideReleaseBar(): void {
  document.getElementById(BAR_ID)?.remove();
}

// ── A chunk that will not load ──────────────────────────────────────────────
//
// 0.8.317 round 2. A tab open across deploys asks for a hashed chunk the site no longer serves (or the network
// drops the fetch): "Failed to fetch dynamically imported module …", "Unable to preload CSS …". The telemetry
// cluster was `…/assets/router-*.js`, unhandled, with no route — main.ts imported the router DYNAMICALLY for
// its own error handlers and web vitals, the build split a facade chunk for it, and in a stale tab that facade
// was the chunk that 404'd, inside the very handler meant to recover. main.ts now imports it statically, and
// every chunk failure takes this one path: a reload this page already started covers it; at a table (VTT,
// delve board) a surprise reload would land on live play, so the bar asks instead; anywhere else, one reload,
// guarded (router.recoverFromStaleChunk — once a minute); and if the guard refuses because a reload a moment
// ago did not cure it, the bar asks.

export type ChunkFailureOutcome = 'ignored' | 'reloading' | 'nudged';

export interface ChunkFailureDeps {
  /** A stale-chunk reload is already under way on this page. */
  reloadStarted: () => boolean;
  /** The player is at a table — never reload under them. */
  atTheTable: () => boolean;
  /** One guarded reload; false when the guard refuses. */
  tryReload: () => boolean;
  /** Put the "part of this page didn't load" bar up. */
  nudge: () => void;
}

export function handleChunkFailure(deps: ChunkFailureDeps): ChunkFailureOutcome {
  if (deps.reloadStarted()) return 'ignored';
  if (!deps.atTheTable() && deps.tryReload()) return 'reloading';
  deps.nudge();
  return 'nudged';
}

/** Worth an error report? Only a failure a reload did not cure — the guard refused away from the table, which
 *  reads as a build missing a chunk or a dead network rather than an old tab. A stale tab at a table is the
 *  expected case and the bar already says so. */
export function chunkFailureWorthReporting(outcome: ChunkFailureOutcome, atTheTable: boolean): boolean {
  return outcome === 'nudged' && !atTheTable;
}

export const STALE_CHUNK_MESSAGE =
  "Part of this page didn't load — this tab is probably on an older build of Heroic 4e. Reload when you have a moment.";

/** The same bar, worded for a chunk that would not load. Reload reloads; Not now takes it down. */
export function showStaleChunkBar(reload: () => void): void {
  showReleaseBar('', { onReload: reload, onDismiss: hideReleaseBar }, STALE_CHUNK_MESSAGE);
}
