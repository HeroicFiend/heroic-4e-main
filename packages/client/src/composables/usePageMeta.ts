/**
 * Per-page SEO meta — title, description, canonical, and Open Graph tags,
 * managed imperatively (no head library). Google renders JS, so meta set
 * here indexes; non-JS crawlers (Discord et al.) see index.html's defaults
 * until server-side injection lands for entry pages.
 *
 * Call on page load / when the page's subject resolves. The router's
 * afterEach owns the default title; pages with richer subjects (compendium
 * entries, category lists) call setPageMeta after their data arrives.
 */

import { siteOrigin } from '../site.js';

function upsertMeta(attr: 'name' | 'property', key: string, content: string | null) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (content == null) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string | null) {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (href == null) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

/** Trim arbitrary text into a search-snippet-sized description. */
export function metaDescription(text: string | null | undefined, fallback: string): string {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;
  return clean.length > 155 ? `${clean.slice(0, 152).trimEnd()}…` : clean;
}

/** Baseline canonical + og:url for a route (router afterEach). Pages with
 *  richer subjects overwrite via setPageMeta once their data resolves. */
export function setCanonical(path: string): void {
  const url = `${siteOrigin()}${path}`;
  upsertCanonical(url);
  upsertMeta('property', 'og:url', url);
}

export function setPageMeta(opts: {
  title: string;
  description?: string;
  /** Path only (e.g. "/entry/abc") — origin is prepended. */
  canonicalPath?: string;
}): void {
  document.title = opts.title;
  upsertMeta('property', 'og:title', opts.title);
  if (opts.description !== undefined) {
    upsertMeta('name', 'description', opts.description);
    upsertMeta('property', 'og:description', opts.description);
  }
  if (opts.canonicalPath !== undefined) {
    const url = `${siteOrigin()}${opts.canonicalPath}`;
    upsertCanonical(url);
    upsertMeta('property', 'og:url', url);
  }
}
