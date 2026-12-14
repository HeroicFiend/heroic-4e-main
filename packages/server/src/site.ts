/**
 * The site's identity — its public address, its name and its Firebase project — read from the environment, so that
 * a copy of this server run by someone else never points at another site.
 *
 *   SITE_ORIGIN          the public address, e.g. https://tabletop.example: scheme and host (and port) only, no path
 *                        (a trailing slash is dropped). Unset:
 *                        http://localhost:5173 in local development; on Cloud Run (K_SERVICE set) or with
 *                        NODE_ENV=production the server refuses to start.
 *   SITE_NAME            the name in page titles, link previews and Discord messages. Unset: "Heroic 4e".
 *   FIREBASE_PROJECT_ID  the Firebase project (firebase.ts reads the same setting to start the Admin SDK); falls back
 *                        to GOOGLE_CLOUD_PROJECT / GCLOUD_PROJECT. Unset: empty, and the map-image proxy refuses every
 *                        address (it only fetches from this project's storage bucket).
 *
 * `siteFromEnv` is pure so tests can pass their own environment; `site()` is the one cached copy the app reads.
 */

export interface Site {
  /** Scheme and host (and port), no trailing slash: `https://tabletop.example`. */
  origin: string;
  /** The origin's host, for text that shows the bare address: `tabletop.example`. */
  host: string;
  name: string;
  /** Empty when no project is configured. */
  firebaseProjectId: string;
}

export type SiteEnv = Record<string, string | undefined>;

export const DEFAULT_SITE_NAME = 'Heroic 4e';
export const DEV_SITE_ORIGIN = 'http://localhost:5173';

/** True where a wrong address would reach real users: Cloud Run sets K_SERVICE. */
export function isProductionEnv(env: SiteEnv): boolean {
  return !!env.K_SERVICE || env.NODE_ENV === 'production';
}

function normalizeOrigin(raw: string): string {
  const value = raw.trim().replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`SITE_ORIGIN is not an address: set it to the site's public address, e.g. https://tabletop.example`);
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.search || url.hash || url.username || url.password
    || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('SITE_ORIGIN must be a plain http(s) address without a path, such as https://tabletop.example');
  }
  // The parsed origin, never the raw text: it goes into pages and messages as written here.
  return url.origin;
}

export function siteFromEnv(env: SiteEnv): Site {
  const raw = (env.SITE_ORIGIN ?? '').trim();
  if (!raw && isProductionEnv(env)) {
    throw new Error(
      'SITE_ORIGIN is not set. Set it to the site\'s public address (e.g. https://tabletop.example) on the service; '
      + 'the server will not start in production without it.',
    );
  }
  const origin = raw ? normalizeOrigin(raw) : DEV_SITE_ORIGIN;
  return {
    origin,
    host: new URL(origin).host,
    name: (env.SITE_NAME ?? '').trim() || DEFAULT_SITE_NAME,
    firebaseProjectId: [env.FIREBASE_PROJECT_ID, env.GOOGLE_CLOUD_PROJECT, env.GCLOUD_PROJECT].map(v => (v ?? '').trim()).find(Boolean) ?? '',
  };
}

let cached: Site | null = null;

/** The app's settings, read from process.env on first use. server.ts calls it at start-up, so a missing SITE_ORIGIN
 *  in production stops the server before it takes traffic. */
export function site(): Site {
  cached ??= siteFromEnv(process.env);
  return cached;
}

/** Tests that change process.env call this so the next `site()` reads it again. */
export function resetSiteForTests(): void {
  cached = null;
}
