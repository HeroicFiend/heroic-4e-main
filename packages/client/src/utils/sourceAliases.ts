/**
 * Source-book aliases. The compendium's source list carries two kinds of
 * rows: the books themselves ("Dungeon Master's Guide", bookType 'core',
 * abbreviation 'DMG') and ~160 bare shorthand names with no book type
 * ("DMG", "HoS", "Dra371", "H1") — the names monster, poison, trap and
 * other DM-side entries were imported under. With no book type those rows
 * all landed in the Sources modal's "Other" group, so the DMG poisons only
 * showed when "Other" was on (4e Discord 2026-09-22) and the
 * "Core books only" preset hid every DMG/PHB/MM monster.
 *
 * aliasTargets() ties each shorthand row to the book(s) it names so the
 * modal lists it under its book and the book's switch carries it. Pure.
 */

export interface SourceLike { name: string; abbreviation?: string | null; bookType?: string | null; isHomebrew?: boolean }

/** Shorthand that is not any book's abbreviation, checked against the
 *  loaded list (a target missing from the list is ignored). */
const KNOWN_ALIASES: Record<string, string[]> = {
  'dd': ['Dungeon Delve'],
  'dmk': ["Dungeon Master's Kit"],
  'dsh': ['Dungeon Survival Handbook'],
  'draco: chromatic': ['Draconomicon: Chromatic Dragons'],
  'draco: metallic': ['Draconomicon: Metallic Dragons'],
  'open grave': ['Open Grave: Secrets of the Undead'],
  'vor rukoth': ['Vor Rukoth: An Ancient Ruins Adventure Site'],
  'tpb': ['The Plane Below: Secrets of the Elemental Chaos'],
};

const hasType = (s: SourceLike) => !!s.bookType && s.bookType.toLowerCase() !== 'other';

/** alias name → the typed book names it belongs to (one or more — "HoS"
 *  is the abbreviation of both Heroes of Shadow and its Player Essentials
 *  printing). Only untyped, non-homebrew rows are aliased. */
export function aliasTargets(sources: readonly SourceLike[]): Map<string, string[]> {
  const typed = sources.filter(s => hasType(s) && !s.isHomebrew);
  const byName = new Map<string, string>();
  const byAbbr = new Map<string, string[]>();
  for (const s of typed) {
    byName.set(s.name.trim().toLowerCase(), s.name);
    const ab = s.abbreviation?.trim().toLowerCase();
    if (ab && ab !== s.name.trim().toLowerCase()) byAbbr.set(ab, [...(byAbbr.get(ab) ?? []), s.name]);
  }
  const out = new Map<string, string[]>();
  for (const s of sources) {
    if (hasType(s) || s.isHomebrew) continue;
    const key = s.name.trim().toLowerCase();
    if (byName.has(key)) { out.set(s.name, [byName.get(key)!]); continue; }
    let targets = byAbbr.get(key);
    if (!targets) {
      const known = (KNOWN_ALIASES[key] ?? []).filter(n => byName.has(n.toLowerCase())).map(n => byName.get(n.toLowerCase())!);
      if (known.length) targets = known;
    }
    if (!targets) {
      const mag = /^(dra|dun)(\d{3})$/.exec(key);
      if (mag) {
        const names = mag[1] === 'dra' ? [`dragon magazine ${mag[2]}`, `dragon ${mag[2]}`] : [`dungeon magazine ${mag[2]}`];
        const hit = names.map(n => byName.get(n)).filter((n): n is string => !!n);
        if (hit.length) targets = hit;
      }
    }
    if (!targets && /^[a-z]{1,3}\d{1,2}$/.test(key)) {
      // Adventure codes: "H1" → "H1 Keep on the Shadowfell", "FR1" → "FR1 Scepter Tower of Spellgard".
      const hit = typed.filter(t => t.name.toLowerCase().startsWith(key + ' ')).map(t => t.name);
      if (hit.length === 1) targets = hit;
    }
    if (targets?.length) out.set(s.name, targets);
  }
  return out;
}

/** book name → the alias rows that follow it. */
export function aliasesByBook(targets: ReadonlyMap<string, readonly string[]>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [alias, books] of targets) for (const b of books) out.set(b, [...(out.get(b) ?? []), alias]);
  return out;
}

/** The names to send as excludeSources: the disabled books, plus every
 *  alias whose books are ALL disabled (an alias shared by two printings
 *  stays while either is on), minus alias names the user switched off
 *  directly before aliases existed — those now follow their book. */
export function expandDisabledSources(disabled: readonly string[], targets: ReadonlyMap<string, readonly string[]>): string[] {
  const off = new Set(disabled);
  const out = disabled.filter(n => !targets.has(n));
  for (const [alias, books] of targets) {
    if (books.every(b => off.has(b))) out.push(alias);
  }
  return out;
}

/**
 * 0.8.323 (Discord): is an entry hidden by the Sources filter? The server's own rule, applied again on
 * the client to a list already in hand — an entry printed in several books ("Dragon Magazine Annual 2009,Dragon
 * Magazine 366") stays while ANY of them is on, and goes only when every one is off. A list that arrived before the
 * filter was known, or from a request the filter could not reach, never shows a switched-off book this way.
 */
export function sourceBookExcluded(sourceBook: string | null | undefined, excluded: ReadonlySet<string>): boolean {
  if (excluded.size === 0) return false;
  // 0.8.353 (B-HBW3): a homebrew pack's pseudo-source ("Homebrew: Tom, Dick and Harry") is one name, commas and all.
  const whole = String(sourceBook ?? '').trim();
  if (whole && excluded.has(whole)) return true;
  const parts = whole.split(',').map(s => s.trim()).filter(Boolean);
  return parts.length > 0 && parts.every(p => excluded.has(p));
}
