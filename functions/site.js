/**
 * The site's identity for the functions: its public address and its name, read from the environment.
 *
 *   SITE_ORIGIN  the public address, e.g. https://tabletop.example: scheme and host (and port) only, no path (a
 *                trailing slash is dropped).
 *   SITE_NAME    the name in Discord messages, webhook names and push titles. Unset: "Heroic 4e".
 *
 * Both come from functions/.env.<project id>, which the Firebase CLI loads into every function's environment at
 * deploy (and the emulator at start). They are read from process.env rather than declared with defineString: a
 * declared parameter with no value makes the emulator stop and prompt for one, which would hang the scripted emulator
 * checks. `node scripts/check-site-config.mjs --functions` is the deploy-time check that the file has them.
 *
 * With SITE_ORIGIN missing, `siteLink` logs an error and returns null: a message then goes out without its link rather
 * than with a link to another site's address. No Firebase imports, so the pure *Core.js files can use it.
 */

export const DEFAULT_SITE_NAME = 'Heroic 4e';

/** The origin without a trailing slash, or '' when the value is missing or not a plain http(s) address (a path, a
 *  query, a fragment or a sign-in part makes it unusable). The parsed origin is returned, never the raw text. */
function normalizeOrigin(raw) {
  const value = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    if (url.search || url.hash || url.username || url.password || (url.pathname !== '/' && url.pathname !== '')) return '';
    return url.origin;
  } catch {
    return '';
  }
}

/** { origin, host, name } from an environment object. origin and host are '' when SITE_ORIGIN is unusable. */
export function siteFromEnv(env = {}) {
  const origin = normalizeOrigin(env.SITE_ORIGIN);
  return {
    origin,
    host: origin ? new URL(origin).host : '',
    name: String(env.SITE_NAME ?? '').trim() || DEFAULT_SITE_NAME,
  };
}

/** The settings as this process sees them (read on every call: cheap, and tests can change process.env). */
export function site() {
  return siteFromEnv(process.env);
}

let warned = false;

/** `${origin}${path}`, or null (with one logged error per instance) when SITE_ORIGIN is not set. */
export function siteLink(path) {
  const { origin } = site();
  if (origin) return `${origin}${path}`;
  if (!warned) {
    warned = true;
    console.error('SITE_ORIGIN is not set for the functions (functions/.env.<project id>): messages go out without links to the site.');
  }
  return null;
}
