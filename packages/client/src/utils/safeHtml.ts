/**
 * The one way stored markup reaches the page.
 *
 * Compendium descriptions are markup (monster stat blocks, power blocks, rituals), and homebrew entries — written
 * by any user, stored in documents their owner controls — reach the same views. Every `v-html` in the client goes
 * through `safeHtml`, which keeps text formatting and drops everything that could run code, load another page,
 * restyle the site or collect input. A unit test (tests/unit/safe-html-sinks.test.ts) fails the build if a new
 * `v-html` skips it.
 *
 * The allow-list is the markup the official compendium actually uses (measured over every official description,
 * see scripts/check-safe-html.mjs) plus plain formatting a homebrew author might reasonably write: emphasis, lists,
 * tables, headings, line breaks, links and pictures. Nothing else survives:
 *   - no scripts, no event-handler attributes, no `style` attributes or elements;
 *   - no forms, inputs or buttons; no frames, objects or embeds; no SVG or MathML;
 *   - links only to http(s) addresses or paths on this site; pictures only from https, this site, or a raster
 *     `data:` image (utils/safeUrl.ts decides);
 *   - class names only from the compendium's own set, so stored text cannot borrow the site's layout classes to
 *     cover or imitate the page; no ids except the one the compendium uses.
 * Links that leave the site get rel="noopener noreferrer".
 *
 * Where there is no DOM (unit tests, a server import) the input comes back escaped as text: never unchecked.
 */
import DOMPurify, { type Config, type DOMPurify as Purifier } from 'dompurify';
import { isExternalUrl, safeImageUrl, safeLinkUrl } from './safeUrl.js';

/** Elements that may appear. `rule` is the compendium export's own wrapper for a skill's rule box. */
export const SAFE_HTML_TAGS: readonly string[] = [
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'div', 'dl',
  'dt', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre',
  'q', 'rule', 's', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th',
  'thead', 'tr', 'u', 'ul',
];

/** Attributes that may appear (on any allowed element; `href`/`src` are then checked per element below). */
export const SAFE_HTML_ATTRS: readonly string[] = [
  'class', 'id', 'href', 'src', 'alt', 'title', 'target', 'rel', 'colspan', 'rowspan', 'width', 'height',
];

/**
 * Class names the official compendium markup uses — exactly the set measured over every official description
 * (power, monster, trap, poison and item blocks); any other class is removed from the attribute.
 */
export const SAFE_HTML_CLASSES: ReadonlySet<string> = new Set([
  'alt', 'atwillpower', 'bodytable', 'dm', 'encounterpower', 'flavor', 'flavorIndent', 'indent', 'indent1', 'indent2',
  'level', 'mihead', 'miflavor', 'milevel', 'mistat', 'monster', 'player', 'poison', 'powerstat', 'publishedIn',
  'rightalign', 'tbod', 'th2', 'thBody', 'thHead', 'thInit', 'thLevel', 'thStat', 'thSubHead', 'thXP', 'trap',
  'trapblockbody', 'trapblocktitle', 'traplead', 'type', 'xp',
]);

/** The one id official markup carries (the level line of a poison block); no other id survives. */
const SAFE_HTML_IDS: ReadonlySet<string> = new Set(['headerlevel']);

const CONFIG: Config = {
  ALLOWED_TAGS: [...SAFE_HTML_TAGS],
  ALLOWED_ATTR: [...SAFE_HTML_ATTRS],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  ALLOW_UNKNOWN_PROTOCOLS: false,
  ALLOW_SELF_CLOSE_IN_ATTR: false,
  // Ids are checked against SAFE_HTML_IDS below; DOMPurify's own name-clobbering guard stays on as well.
  SANITIZE_DOM: true,
  KEEP_CONTENT: true,
  WHOLE_DOCUMENT: false,
  RETURN_TRUSTED_TYPE: false,
};

/** Escape text for an element body or a double-quoted attribute: the data stays words, never markup. */
export function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let purifier: Purifier | null | undefined;

function getPurifier(): Purifier | null {
  if (purifier !== undefined) return purifier;
  if (typeof window === 'undefined' || typeof document === 'undefined') return (purifier = null);
  const p = DOMPurify(window);
  if (!p.isSupported) return (purifier = null);
  p.addHook('afterSanitizeAttributes', (node) => {
    const el = node as Element;
    if (typeof el.getAttribute !== 'function') return;
    const tag = el.nodeName.toLowerCase();

    // Addresses: links on <a> only, pictures on <img> only, each checked by the site's one address rule.
    if (el.hasAttribute('href')) {
      const href = tag === 'a' ? safeLinkUrl(el.getAttribute('href')) : null;
      if (href) el.setAttribute('href', href);
      else el.removeAttribute('href');
    }
    if (el.hasAttribute('src')) {
      const src = tag === 'img' ? safeImageUrl(el.getAttribute('src')) : null;
      // A stored picture may not point at a file this browser opened: only the uploader's own tab has it.
      if (src && !/^blob:/i.test(src)) el.setAttribute('src', src);
      else el.removeAttribute('src');
    }
    if (tag === 'img' && !el.hasAttribute('src')) {
      el.remove();
      return;
    }

    // A link may open a new tab, never a named window or frame; anything leaving the site is cut off from us.
    // (Old compendium links say target="_new", which browsers treat as "a new window": kept as a new tab.)
    if (el.hasAttribute('target')) {
      const target = el.getAttribute('target');
      if (tag === 'a' && (target === '_blank' || target === '_new')) el.setAttribute('target', '_blank');
      else el.removeAttribute('target');
    }
    if (tag === 'a') {
      const href = el.getAttribute('href');
      if ((href && isExternalUrl(href)) || el.getAttribute('target') === '_blank') {
        el.setAttribute('rel', 'noopener noreferrer');
      } else {
        el.removeAttribute('rel');
      }
    } else {
      el.removeAttribute('rel');
    }

    if (el.hasAttribute('id') && !SAFE_HTML_IDS.has(el.getAttribute('id') ?? '')) el.removeAttribute('id');

    // Class names from the compendium's own set only.
    if (el.hasAttribute('class')) {
      const kept = (el.getAttribute('class') ?? '').split(/\s+/).filter(c => SAFE_HTML_CLASSES.has(c));
      if (kept.length) el.setAttribute('class', kept.join(' '));
      else el.removeAttribute('class');
    }

    // Sizes are numbers (table spans, picture size); anything else is dropped.
    for (const attr of ['colspan', 'rowspan', 'width', 'height']) {
      const v = el.getAttribute(attr);
      if (v != null && !/^\d{1,4}%?$/.test(v.trim())) el.removeAttribute(attr);
    }
  });
  return (purifier = p);
}

// Descriptions re-render often (the same monster block on every keystroke of a filter): remember recent answers.
const MEMO_LIMIT = 200;
const MEMO_MAX_LENGTH = 200_000;
const memo = new Map<string, string>();

/**
 * Cleaned markup for a string of stored HTML (or plain text). Safe to hand to `v-html`; anything that is not text
 * formatting is gone. null/undefined give ''.
 */
export function safeHtml(dirty: string | null | undefined): string {
  if (dirty == null || dirty === '') return '';
  const input = String(dirty);
  const hit = memo.get(input);
  if (hit !== undefined) return hit;
  const p = getPurifier();
  const out = p ? String(p.sanitize(input, CONFIG)) : escapeHtml(input);
  if (input.length <= MEMO_MAX_LENGTH) {
    if (memo.size >= MEMO_LIMIT) memo.delete(memo.keys().next().value as string);
    memo.set(input, out);
  }
  return out;
}
