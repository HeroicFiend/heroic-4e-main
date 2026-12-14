/**
 * Escaping for the HTML this server writes itself (character share cards, entry pages, homebrew entry pages).
 *
 * Every value in those pages that came from a database row or a user's document — names, descriptions, pack names,
 * portrait addresses — goes through one of these for the place it lands:
 *   - escapeHtml: element text and double- or single-quoted attribute values;
 *   - jsonForScript: JSON written inside a <script> element (structured data), where a raw "<" could end the element;
 *   - httpUrlOrNull: an address that must be an ordinary web link (an image for a link preview).
 */

/** Text for an element body or a quoted attribute value: the value stays words, never markup. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * JSON for the inside of a <script> element. JSON.stringify leaves "<", ">" and "&" as they are, so a value holding
 * "</script>" would close the element; the \u escapes keep the same JSON value without those characters. U+2028 and
 * U+2029 are escaped too, for readers that treat the content as JavaScript.
 */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value ?? null)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** The address when it is http(s), else null (javascript:, data:, relative paths, garbage). */
export function httpUrlOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const u = new URL(value.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * Replace `pattern` in `html` with `replacement` taken literally. String.prototype.replace reads "$&", "$'" and
 * "$`" in a replacement string as references to the surrounding text, so a stored name containing them would
 * splice pieces of the page into itself; a replacer function is never interpreted.
 */
export function replaceLiteral(html: string, pattern: RegExp | string, replacement: string): string {
  return html.replace(pattern, () => replacement);
}
