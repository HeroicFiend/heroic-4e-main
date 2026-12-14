/**
 * The site's identity in the browser — its public address, its name, its community Discord and whether the bug
 * tracker is offered — from the build's environment, so a copy of the site built by someone else never points at
 * another site.
 *
 *   VITE_SITE_ORIGIN          the public address, e.g. https://tabletop.example. Unset: the address the page was
 *                             loaded from (window.location.origin).
 *   VITE_SITE_NAME            the name in page titles and exports. Unset: "Heroic 4e".
 *   VITE_SITE_DISCORD_INVITE  invite link to the community Discord server. Unset: every "join our Discord" link is hidden.
 *   VITE_SITE_TRACKER         "off" hides the in-app bug tracker (/bugs and its navigation links). Unset: on.
 *   VITE_SITE_GA_PROPERTY     the numeric id of the site's own Google Analytics (GA4) property, for the visitor
 *                             numbers on the admin Overview. Unset: the page asks the admin for one.
 *
 * index.html, robots.txt and manifest.webmanifest are written from the same settings at build time (vite.config.ts).
 *
 * Each value is read when asked for. Outside Vite — the unit tests run these modules under Node, where import.meta.env
 * does not exist — the same names are read from process.env, so a test can set them.
 */

type Env = Record<string, string | undefined>;

const nodeEnv = (): Env => (globalThis as { process?: { env?: Env } }).process?.env ?? {};

/** The build's value when Vite supplied one, else the Node environment's (tests), trimmed; '' when neither has it. */
function setting(fromBuild: unknown, name: string): string {
  const value = fromBuild ?? nodeEnv()[name];
  return typeof value === 'string' ? value.trim() : '';
}

export const DEFAULT_SITE_NAME = 'Heroic 4e';

/** The value as a web address, or null when it is not a plain http(s) one. */
function httpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

/** The site's public address without a trailing slash: the configured one (its scheme and host; a value that is not
 *  an http(s) address counts as unset), else the page's own; '' outside a browser with nothing configured. */
export function siteOrigin(): string {
  const configured = httpUrl(setting(import.meta.env?.VITE_SITE_ORIGIN, 'VITE_SITE_ORIGIN'))?.origin;
  if (configured) return configured;
  return typeof location !== 'undefined' && location.origin && location.origin !== 'null' ? location.origin : '';
}

/** The origin's host for text that shows the bare address ("tabletop.example"); '' when there is no origin. */
export function siteHost(): string {
  const origin = siteOrigin();
  try {
    return origin ? new URL(origin).host : '';
  } catch {
    return '';
  }
}

/** How exports and printouts name where they came from: the host, else the name. */
export function siteLabel(): string {
  return siteHost() || siteName();
}

export function siteName(): string {
  return setting(import.meta.env?.VITE_SITE_NAME, 'VITE_SITE_NAME') || DEFAULT_SITE_NAME;
}

/** The community Discord invite, or '' when none is configured (callers hide the link). It becomes a link's address,
 *  so anything but an http(s) address counts as unset. */
export function siteDiscordInvite(): string {
  const value = setting(import.meta.env?.VITE_SITE_DISCORD_INVITE, 'VITE_SITE_DISCORD_INVITE');
  return httpUrl(value) ? value : '';
}

/** Whether the in-app bug tracker (/bugs) is offered. */
export function siteTrackerOn(): boolean {
  return setting(import.meta.env?.VITE_SITE_TRACKER, 'VITE_SITE_TRACKER').toLowerCase() !== 'off';
}

/** The site's own Google Analytics (GA4) property id for the admin Overview, or '' when none is configured (the page
 *  then asks for one). A property id is 5 to 15 digits, the form the API accepts; anything else counts as unset. */
export function siteAnalyticsProperty(): string {
  const value = setting(import.meta.env?.VITE_SITE_GA_PROPERTY, 'VITE_SITE_GA_PROPERTY');
  return /^\d{5,15}$/.test(value) ? value : '';
}
