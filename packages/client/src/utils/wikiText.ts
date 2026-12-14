/**
 * Wiki text: the site's [[linked notes]] syntax, parsed to a SEGMENT tree
 * and rendered as real Vue nodes by WikiText.vue — never v-html, never a
 * sanitizer, no markdown dependency. Safe by construction (campaign-wiki
 * plan, a user's Obsidian ask).
 *
 * Supported syntax, deliberately tiny:
 *   [[Page Name]] / [[Page Name|shown text]]   wiki links
 *   **bold**  *italic*                          inline emphasis
 *   # Heading / ## Heading                      line-start headings
 *   - bullet / * bullet                         line-start bullets
 *   blank line                                  paragraph break
 */

export type WikiInline =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | {
      type: 'link'; target: string; label: string;
      /** Pre-resolved (compendium terms detected at save time) — the
       *  renderer uses this instead of asking the resolver. */
      fixed?: WikiLinkResolution;
      /** Injected by the auto-link pass, not typed by the author. */
      auto?: boolean;
    };

export type WikiBlock =
  | { type: 'paragraph'; inline: WikiInline[] }
  | { type: 'heading'; level: 1 | 2; inline: WikiInline[] }
  | { type: 'bullets'; items: WikiInline[][] };

/** Inline pass: [[links]], **bold**, *italic*. No nesting — first match
 *  wins, remainder re-scanned. Unterminated markers stay literal text. */
export function parseInline(text: string): WikiInline[] {
  const out: WikiInline[] = [];
  let rest = text;
  const RE = /\[\[([^\[\]|]{1,120})(?:\|([^\[\]]{1,120}))?\]\]|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*/;
  while (rest.length > 0) {
    const m = RE.exec(rest);
    if (!m) { out.push({ type: 'text', text: rest }); break; }
    if (m.index > 0) out.push({ type: 'text', text: rest.slice(0, m.index) });
    if (m[1] !== undefined) {
      const target = m[1].trim();
      out.push({ type: 'link', target, label: (m[2] ?? target).trim() || target });
    } else if (m[3] !== undefined) {
      out.push({ type: 'bold', text: m[3] });
    } else {
      out.push({ type: 'italic', text: m[4] });
    }
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

/** Block pass: line-oriented. Consecutive bullet lines fold into one
 *  bullets block; consecutive prose lines each stay their own paragraph
 *  (journal text today relies on line breaks; pre-wrap heritage). */
export function parseWikiText(text: string): WikiBlock[] {
  const blocks: WikiBlock[] = [];
  let bullets: WikiInline[][] | null = null;
  for (const rawLine of (text ?? '').split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      if (!bullets) { bullets = []; blocks.push({ type: 'bullets', items: bullets }); }
      bullets.push(parseInline(bullet[1]));
      continue;
    }
    bullets = null;
    if (!line.trim()) continue;
    const heading = line.match(/^(#{1,2})\s+(.*)$/);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length as 1 | 2, inline: parseInline(heading[2]) });
      continue;
    }
    blocks.push({ type: 'paragraph', inline: parseInline(line) });
  }
  return blocks;
}

/** A name the auto-link pass turns into a link when it appears as plain
 *  text. Wiki names match case-insensitively; compendium terms exact-case
 *  (precision guard — 'Sleep' the spell must not link 'went to sleep'). */
export interface AutoLinkRule {
  name: string;
  caseSensitive: boolean;
  /** Pre-resolved target (compendium term) — omitted for wiki names,
   *  which the surface resolver handles by target name. */
  fixed?: WikiLinkResolution;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isWordChar = (c: string | undefined) => !!c && /[A-Za-z0-9'']/.test(c);

/**
 * Auto-link pass: plain-text mentions of known names become link segments.
 * Longest name wins at any position; each name links at most ONCE per
 * text (first occurrence) to keep prose readable; explicit [[links]] and
 * emphasis segments are never touched.
 */
export function applyAutoLinks(blocks: WikiBlock[], rules: AutoLinkRule[]): WikiBlock[] {
  if (rules.length === 0) return blocks;
  const sorted = [...rules].sort((a, b) => b.name.length - a.name.length);
  const used = new Set<string>(); // rule name (lowercase) — once per text
  const linkedTargets = new Set<string>(); // explicit [[targets]] don't re-link
  for (const b of blocks) {
    const inls = b.type === 'bullets' ? b.items.flat() : b.inline;
    for (const seg of inls) {
      if (seg.type === 'link') linkedTargets.add(seg.target.toLowerCase());
    }
  }

  function linkify(segs: WikiInline[]): WikiInline[] {
    const out: WikiInline[] = [];
    for (const seg of segs) {
      if (seg.type !== 'text') { out.push(seg); continue; }
      let text = seg.text;
      while (text.length > 0) {
        let best: { idx: number; rule: AutoLinkRule; match: string } | null = null;
        for (const rule of sorted) {
          const key = rule.name.toLowerCase();
          if (used.has(key) || linkedTargets.has(key)) continue;
          const re = new RegExp(escapeRe(rule.name), rule.caseSensitive ? '' : 'i');
          const m = re.exec(text);
          if (!m) continue;
          // word boundaries (regex \b misbehaves around apostrophes)
          if (isWordChar(text[m.index - 1]) || isWordChar(text[m.index + m[0].length])) continue;
          if (!best || m.index < best.idx || (m.index === best.idx && m[0].length > best.match.length)) {
            best = { idx: m.index, rule, match: m[0] };
          }
        }
        if (!best) { out.push({ type: 'text', text }); break; }
        if (best.idx > 0) out.push({ type: 'text', text: text.slice(0, best.idx) });
        out.push({
          type: 'link', target: best.rule.name, label: best.match,
          fixed: best.rule.fixed, auto: true,
        });
        used.add(best.rule.name.toLowerCase());
        text = text.slice(best.idx + best.match.length);
      }
    }
    return out;
  }

  return blocks.map(b =>
    b.type === 'bullets'
      ? { ...b, items: b.items.map(linkify) }
      : { ...b, inline: linkify(b.inline) });
}

/** All [[link]] targets in a text, deduped case-insensitively (original
 *  casing of the first occurrence kept). Backlink computation uses this. */
export function extractWikiLinks(text: string): string[] {
  const seen = new Map<string, string>();
  for (const m of (text ?? '').matchAll(/\[\[([^\[\]|]{1,120})(?:\|[^\[\]]{1,120})?\]\]/g)) {
    const t = m[1].trim();
    if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  return [...seen.values()];
}

/** What a [[target]] resolves to; the renderer styles by kind and the
 *  host surface decides what a click does. */
export type WikiLinkResolution =
  | { kind: 'journal'; id: string }
  | { kind: 'character'; id: string }
  | { kind: 'compendium'; id: string }
  /** A subscribed homebrew-pack entry (classes, powers, items… — Firestore
   *  content the compendium detect pass can't see). Resolved client-side
   *  from the viewer's pack cache. */
  | { kind: 'homebrew'; packId: string; entryId: string }
  | { kind: 'stub' };

export type WikiResolver = (target: string) => WikiLinkResolution;

/** Default resolver for compendium-only surfaces: everything is a stub
 *  until the host looks it up (e.g. click-time typeahead). */
export const stubResolver: WikiResolver = () => ({ kind: 'stub' });
