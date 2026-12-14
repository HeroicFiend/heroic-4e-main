/**
 * The one place that decides whether an address written by a user may be used as a link, an image or a place to
 * send the browser.
 *
 * Addresses reach the page from documents other people wrote (homebrew entries, issue screenshots, campaign
 * materials, portraits, token art, reports, session settings). A link or a `window.open` call must never be handed
 * an address the browser would run as code, and the site must never forward someone to another site because a
 * query string or a stored field said so. Every check here resolves the address with the same URL parser the
 * browser uses, so spacing, letter case and control characters cannot make an address look different to us than
 * it does to the browser.
 */

/** Only used to resolve relative paths; the result is compared by protocol and shape, never fetched. */
const BASE = 'https://heroic4e.invalid';

/** Raster image types a `data:` image address may carry. SVG is left out: it is a document, not a picture. */
const DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,[a-z0-9+/=\s]*$/i;

function parse(value: string, base?: string): URL | null {
  try {
    return base ? new URL(value, base) : new URL(value);
  } catch {
    return null;
  }
}

/** True for a path on this site: "/compendium", "/entry/x?y#z" — never "//host" or "/\host", which leave it. */
export function isSameSitePath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const v = value;
  if (!v.startsWith('/') || v.startsWith('//') || v.includes('\\')) return false;
  // Tabs and line breaks are dropped by the URL parser, so "/\t/host" would read as "//host".
  if (/[\u0000-\u001f\u007f]/.test(v)) return false;
  const u = parse(v, BASE);
  return !!u && u.origin === BASE;
}

/**
 * A link a page may open: the address as given when it is http(s), null for anything else (javascript:, data:,
 * a relative path, garbage). Kept for the handout and share cards that only ever link out.
 */
export function httpUrlOrNull(url: unknown): string | null {
  if (typeof url !== 'string' || !url.trim()) return null;
  const u = parse(url.trim());
  return u && (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : null;
}

/**
 * A link target: an http(s) address, a path on this site, or a fragment ("#section"). Anything else — another
 * scheme, a protocol-relative "//host", an unparseable value — is null, and the caller shows plain text instead.
 */
export function safeLinkUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const v = url.trim();
  if (!v) return null;
  if (v.startsWith('#')) return /[\u0000-\u001f\u007f]/.test(v) ? null : v;
  if (isSameSitePath(v)) return v;
  return httpUrlOrNull(v);
}

/** True when a link target (already accepted by safeLinkUrl) points off this site. */
export function isExternalUrl(url: string): boolean {
  return /^https?:/i.test(url.trim());
}

/**
 * An image source: an https address, a path on this site, a `data:` picture of a raster type, or a `blob:`
 * address (a file this page itself just opened, for a preview). Anything else is null and the picture is not shown.
 */
export function safeImageUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const v = url.trim();
  if (!v) return null;
  if (isSameSitePath(v)) return v;
  if (/^data:/i.test(v)) return DATA_IMAGE_RE.test(v) ? v : null;
  const u = parse(v);
  if (!u) return null;
  if (u.protocol === 'https:') return u.href;
  if (u.protocol === 'blob:') return v;
  return null;
}

/**
 * Pictures from a stored list (issue and comment screenshots): each one that passes safeImageUrl, with the link
 * to open it full size when that address is also a plain web link. Anything else is left out.
 */
export function safePictureLinks(list: unknown): Array<{ src: string; href: string | null }> {
  if (!Array.isArray(list)) return [];
  const out: Array<{ src: string; href: string | null }> = [];
  for (const item of list) {
    const src = safeImageUrl(item);
    if (src && !/^blob:/i.test(src)) out.push({ src, href: httpUrlOrNull(src) });
  }
  return out;
}

/**
 * Where to send the browser after an action (sign-in, a notification, a reload): a path on this site, or the
 * fallback. A value from a query string or a stored document can never send someone to another site.
 */
export function safeRedirectPath(value: unknown, fallback = '/'): string {
  const v = typeof value === 'string' ? value.trim() : value;
  return isSameSitePath(v) ? v : fallback;
}
