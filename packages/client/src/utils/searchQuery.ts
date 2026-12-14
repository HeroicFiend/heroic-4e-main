/**
 * The builder's search-box grammar — one parser + matcher for every
 * builder step list (Powers, Feats, Race, Class, Paragon, Epic, Details,
 * retrain, inline choices). Pure: no DOM, no Vue.
 *
 * Grammar (Discord 2026-09-21):
 *   encounter end     every word must appear somewhere (AND), in any order,
 *                     in any field the list already searched
 *   "encounter end"   a quoted phrase matches as written
 *   -beast            leaves out entries that mention "beast" anywhere
 *   -"beast form"     leaves out a phrase
 *   fire OR cold      either word (OR in capitals, between two terms);
 *                     binds tighter than the AND: `fire OR cold burst`
 *                     = (fire or cold) and burst
 * Matching is case-insensitive substring matching, as before — `beast`
 * still matches "Beast Mastery" and "beasts".
 */

/** Tooltip for search boxes that use this grammar. */
export const SEARCH_SYNTAX_HINT =
  'Words match separately (in any order) · -word leaves out · "exact phrase" · fire OR cold';

export interface SearchTerm { text: string; phrase: boolean }

export interface ParsedSearch {
  /** Every group must match; a group matches when ANY of its terms does. */
  groups: SearchTerm[][];
  /** No excluded term may appear. */
  exclude: SearchTerm[];
}

interface RawToken { text: string; phrase: boolean; negate: boolean; isOr: boolean }

function tokenize(input: string): RawToken[] {
  const out: RawToken[] = [];
  let i = 0;
  const s = input;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    let negate = false;
    // "-2 penalty" and "-4" are numbers people search for, not exclusions.
    if (ch === '-' && i + 1 < s.length && !/[\s\d]/.test(s[i + 1])) { negate = true; i++; }
    if (s[i] === '"' || s[i] === '“' || s[i] === '”') {
      i++;
      let j = i;
      while (j < s.length && s[j] !== '"' && s[j] !== '“' && s[j] !== '”') j++;
      const text = s.slice(i, j).replace(/\s+/g, ' ').trim();
      i = j + 1; // unterminated quote: phrase runs to the end
      if (text) out.push({ text, phrase: true, negate, isOr: false });
      continue;
    }
    let j = i;
    while (j < s.length && !/\s/.test(s[j])) j++;
    const word = s.slice(i, j);
    i = j;
    if (!word) continue;
    out.push({ text: word, phrase: false, negate, isOr: !negate && word === 'OR' });
  }
  return out;
}

export function parseSearch(input: string): ParsedSearch {
  const tokens = tokenize(input ?? '');
  const groups: SearchTerm[][] = [];
  const exclude: SearchTerm[] = [];
  let joinNext = false;
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.isOr) {
      // OR only counts between two positive terms; anywhere else it is the
      // plain word "or".
      const prev = tokens[k - 1];
      const next = tokens[k + 1];
      const between = prev && !prev.negate && !prev.isOr && next && !next.negate && !next.isOr;
      if (between && groups.length > 0) { joinNext = true; continue; }
    }
    const term: SearchTerm = { text: t.text.toLowerCase(), phrase: t.phrase };
    if (t.negate) { exclude.push(term); joinNext = false; continue; }
    if (joinNext) groups[groups.length - 1].push(term);
    else groups.push([term]);
    joinNext = false;
  }
  return { groups, exclude };
}

export function isEmptySearch(p: ParsedSearch): boolean {
  return p.groups.length === 0 && p.exclude.length === 0;
}

type FieldValue = string | null | undefined | false | readonly (string | null | undefined)[];

/** Lower-case and fold whitespace runs (tags stripped to spaces, line
 *  breaks) so a quoted phrase matches across them. */
function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ');
}

/** Lower-cased haystacks, one per field. Fields are kept apart so a
 *  phrase never matches across the seam between two fields. */
function haystacks(fields: readonly FieldValue[]): string[] {
  const out: string[] = [];
  for (const f of fields) {
    if (!f) continue;
    if (Array.isArray(f)) { for (const x of f) if (x) out.push(norm(x)); }
    else out.push(norm(f as string));
  }
  return out;
}

/** Plain text of an HTML-ish rules field (tags dropped, entities left). */
export function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, ' ');
}

/** Does an entry whose searchable text is `fields` match the query?
 *  An empty query matches everything. */
export function matchesSearch(query: string | ParsedSearch, fields: readonly FieldValue[]): boolean {
  const p = typeof query === 'string' ? parseSearch(query) : query;
  if (isEmptySearch(p)) return true;
  const hs = haystacks(fields);
  const has = (t: SearchTerm) => hs.some(h => h.includes(t.text));
  for (const ex of p.exclude) if (has(ex)) return false;
  for (const g of p.groups) if (!g.some(has)) return false;
  return true;
}

/** The positive words/phrases to highlight in shown results, longest
 *  first so a longer phrase wins over a word inside it. */
export function highlightTerms(query: string | ParsedSearch): string[] {
  const p = typeof query === 'string' ? parseSearch(query) : query;
  const set = new Set<string>();
  for (const g of p.groups) for (const t of g) if (t.text.length >= 2) set.add(t.text);
  return [...set].sort((a, b) => b.length - a.length);
}

/** Most ranges one page paints — `new Highlight(...ranges)` spreads them as
 *  arguments, so an unbounded list could overflow the call stack. */
export const MAX_HIGHLIGHT_RANGES = 5000;

/** Character ranges [start, end) of every highlight term in `text`
 *  (case-insensitive, non-overlapping, left to right). */
export function findHighlightRanges(text: string, terms: readonly string[]): Array<[number, number]> {
  if (!text || terms.length === 0) return [];
  const lc = text.toLowerCase();
  const hits: Array<[number, number]> = [];
  for (const term of terms) {
    if (!term) continue;
    let from = 0;
    for (;;) {
      const at = lc.indexOf(term, from);
      if (at < 0) break;
      hits.push([at, at + term.length]);
      from = at + term.length;
    }
  }
  hits.sort((a, b) => a[0] - b[0] || (b[1] - b[0]) - (a[1] - a[0]));
  const out: Array<[number, number]> = [];
  for (const h of hits) {
    const last = out[out.length - 1];
    if (last && h[0] < last[1]) continue;
    out.push(h);
  }
  return out;
}
