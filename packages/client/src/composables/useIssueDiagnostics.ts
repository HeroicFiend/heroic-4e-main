/**
 * Auto-capture diagnostic context for issue reports.
 *
 * Grabs app version, browser info, viewport, route, and — when the
 * user is in the builder — the full character state including computed
 * stats, defenses, granted features, and the serialized payload that
 * lets us reproduce the exact character locally.
 *
 * Also maintains a rolling buffer of recent console errors and failed
 * fetch requests so they're available at report time.
 */

import { useRouter } from 'vue-router';
import type { IssueDiagnostics } from '../firebase.js';

declare const __APP_VERSION__: string;
declare const __BUILD_TIMESTAMP__: string;

// ── Error + request failure buffers ────────────────────────

const recentErrors: string[] = [];
const failedRequests: string[] = [];
const MAX_BUFFER = 10;

let buffersInstalled = false;

function installBuffers() {
  if (buffersInstalled) return;
  buffersInstalled = true;

  // Capture unhandled errors
  window.addEventListener('error', (e) => {
    const msg = `${e.message} @ ${e.filename}:${e.lineno}`;
    recentErrors.push(msg.slice(0, 300));
    if (recentErrors.length > MAX_BUFFER) recentErrors.shift();
  });

  window.addEventListener('unhandledrejection', (e) => {
    const msg = `Promise: ${String(e.reason).slice(0, 250)}`;
    recentErrors.push(msg);
    if (recentErrors.length > MAX_BUFFER) recentErrors.shift();
  });

  // Patch fetch to capture failures
  const originalFetch = window.fetch;
  window.fetch = async (...args) => {
    try {
      const res = await originalFetch(...args);
      if (!res.ok && res.status >= 400) {
        const url = typeof args[0] === 'string' ? args[0] : (args[0] as Request).url;
        failedRequests.push(`${res.status} ${url.slice(0, 200)}`);
        if (failedRequests.length > MAX_BUFFER) failedRequests.shift();
      }
      return res;
    } catch (err) {
      const url = typeof args[0] === 'string' ? args[0] : (args[0] as Request).url;
      failedRequests.push(`NETWORK ${url.slice(0, 200)}`);
      if (failedRequests.length > MAX_BUFFER) failedRequests.shift();
      throw err;
    }
  };
}

/**
 * Capture diagnostic context at the moment the user files an issue.
 * Call this right before creating the issue doc.
 */
export function useIssueDiagnostics() {
  installBuffers();

  const router = useRouter();

  function capture(): IssueDiagnostics {
    const diag: IssueDiagnostics = {
      appVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'unknown',
      buildTimestamp: typeof __BUILD_TIMESTAMP__ !== 'undefined' ? __BUILD_TIMESTAMP__ : 'unknown',
      userAgent: navigator.userAgent.slice(0, 300),
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      currentRoute: router.currentRoute.value.fullPath,
    };

    // Attach error / request buffers
    if (recentErrors.length > 0) diag.recentErrors = [...recentErrors];
    if (failedRequests.length > 0) diag.failedRequests = [...failedRequests];

    // Try to grab builder-v3 character state
    try {
      // Dynamic import to avoid circular deps — the store may not be active
      // if the user isn't on a builder page, which is fine.
      const pinia = (window as any).__pinia;
      if (pinia) {
        const builderStore = pinia._s?.get('builder-v3');
        if (builderStore && builderStore.context) {
          // Serialize the character payload (the user's choices)
          if (typeof builderStore.serializePayload === 'function') {
            diag.characterPayload = builderStore.serializePayload();
          }

          // Computed stats snapshot
          const ctx = builderStore.context;
          if (ctx.stats instanceof Map) {
            const statsObj: Record<string, number> = {};
            ctx.stats.forEach((v: number, k: string) => { statsObj[k] = v; });
            diag.computedStats = statsObj;
          }

          // Computed defenses
          if (typeof builderStore.defenses === 'object' && builderStore.defenses) {
            diag.computedDefenses = { ...builderStore.defenses };
          }

          // Granted names (the features the interpreter thinks are active)
          if (ctx.grantedNames instanceof Set) {
            diag.grantedNames = [...ctx.grantedNames].slice(0, 200);
          }

          // How many entries were evaluated
          if (Array.isArray(ctx.appliedEntries)) {
            diag.appliedEntriesCount = ctx.appliedEntries.length;
          }
        }
      }
    } catch {
      // Non-critical — diagnostics are best-effort
    }

    return diag;
  }

  return { capture };
}
