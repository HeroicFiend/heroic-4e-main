/**
 * The HTML answer for a character share link (/c/:id): an Open Graph card for link previews, and a page that sends a
 * browser on to the public sheet.
 *
 * The title, description and picture come from a character document its owner wrote, so every one is escaped for
 * where it lands, and the picture must be an ordinary web address. The page has no inline script: the meta refresh
 * and a plain link do the forwarding, so the page needs nothing the site's script policy would have to allow.
 */
import { escapeHtml, httpUrlOrNull } from './htmlEscape.js';
import { site } from '../site.js';

/** The card picture when the character has none (public/portraits/og-default.png on the site). */
export function defaultShareImage(): string {
  return `${site().origin}/portraits/og-default.png`;
}

export interface CharacterSharePage {
  /** The character id from the request path (used in the page's own address). */
  id: string;
  title: string;
  description: string;
  /** A picture address from the character document; anything but http(s) falls back to the default card. */
  image?: string | null;
}

/** Where a share link forwards a browser: the public sheet, the id encoded as one path segment. */
export function characterSheetUrl(id: string): string {
  return `${site().origin}/character/${encodeURIComponent(id)}`;
}

export function characterSharePageHtml(p: CharacterSharePage): string {
  const { origin, name } = site();
  const spaUrl = characterSheetUrl(p.id);
  const image = httpUrlOrNull(p.image) ?? defaultShareImage();
  const pageUrl = `${origin}/c/${encodeURIComponent(p.id)}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(p.title)}</title>
<meta property="og:site_name" content="${escapeHtml(name)}">
<meta property="og:type" content="profile">
<meta property="og:title" content="${escapeHtml(p.title)}">
<meta property="og:description" content="${escapeHtml(p.description)}">
<meta property="og:image" content="${escapeHtml(image)}">
<meta property="og:url" content="${escapeHtml(pageUrl)}">
<meta name="twitter:card" content="summary">
<meta name="theme-color" content="#c9a227">
<meta http-equiv="refresh" content="0;url=${escapeHtml(spaUrl)}">
</head>
<body>
<p>Opening character sheet… <a href="${escapeHtml(spaUrl)}">Continue to ${escapeHtml(name)}</a></p>
</body>
</html>`;
}
