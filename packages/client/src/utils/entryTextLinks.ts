/**
 * Link creature/option names inside an entry's rules text to their entries.
 *
 * Discord #site-help: the Fey Beast Tamer Starting Feature reads
 * "Choose one of the following creatures: blink dog, displacer beast, fey
 * panther, or young owlbear" and none of the four is a link, so you have to
 * go back to search to read what you are choosing between.
 *
 * The rule here is deliberately narrow. A phrase becomes a link ONLY when it
 * names an entry THIS entry is already related to — the grants, the choice
 * options, the features it belongs to. There is no global name scan: a
 * corpus-wide "link any phrase that matches any entry name" pass produced
 * wrong links (every "shield" in every power pointing at the Shield feat),
 * which is why the relationship set is the fence.
 *
 * An ambiguous phrase (two related entries answering to the same words)
 * links to neither — a wrong link is worse than no link.
 */

import { guarded, notBehind } from '@heroic4e/shared/rules/lookbehindFree.js';

/** `(?<![A-Za-z0-9'’])` — a phrase starts after no letter, digit or apostrophe. */
const LINK_LEADING_BOUNDARY = notBehind(/[A-Za-z0-9'’]$/i, 1);

export interface LinkableEntry {
  id: string;
  name: string;
  category: string;
}

export interface LinkTarget {
  id: string;
  name: string;
  category: string;
}

/** One run of text, optionally pointing at an entry. */
export interface TextSegment {
  text: string;
  target?: LinkTarget;
}

/** Phrase (lowercased) → the entry it names, or null when ambiguous. */
export type LinkIndex = Map<string, LinkTarget | null>;

/**
 * Words that are rules vocabulary before they are entry names. A related
 * entry called "Shield" or "Action Point" must not turn every occurrence of
 * the word into a link.
 */
const STOP_PHRASES = new Set([
  // General rules vocabulary
  'shield', 'action', 'actions', 'move', 'attack', 'attacks', 'power', 'powers',
  'damage', 'level', 'levels', 'will', 'reflex', 'fortitude', 'armor', 'armour',
  'speed', 'initiative', 'bloodied', 'healing surge', 'healing surges', 'surge',
  'defense', 'defenses', 'defence', 'defences', 'hit points', 'weapon', 'weapons',
  'implement', 'implements', 'feat', 'feats', 'skill', 'skills', 'ally', 'allies',
  'enemy', 'enemies', 'creature', 'creatures', 'target', 'targets', 'effect',
  'trigger', 'aura', 'basic attack', 'opportunity attack', 'saving throw',
  'strength', 'constitution', 'dexterity', 'intelligence', 'wisdom', 'charisma',
  // The 17 trained skills. These arrive as parentheticals on entries like
  // "Dog (Insight)" and "Animal Master Minion (Dog)", and every "Insight"
  // in every rules paragraph became a link to a dog.
  'acrobatics', 'arcana', 'athletics', 'bluff', 'diplomacy', 'dungeoneering',
  'endurance', 'heal', 'history', 'insight', 'intimidate', 'nature',
  'perception', 'religion', 'stealth', 'streetwise', 'thievery',
  // Damage and energy types ("Earth Elementalist (Fire)" linked every "fire")
  'acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic',
  'radiant', 'thunder',
  // Armor, shield and weapon categories ("Shield Proficiency (Heavy)",
  // "Armor Proficiency (Hide)")
  'cloth', 'leather', 'hide', 'chainmail', 'scale', 'plate', 'light', 'heavy',
  'light shield', 'heavy shield', 'simple', 'military', 'superior', 'improvised',
  'one-handed', 'two-handed', 'off-hand', 'melee', 'ranged', 'close', 'area',
  // Implement categories
  'wand', 'staff', 'orb', 'rod', 'totem', 'holy symbol', 'tome', 'ki focus',
  // Power sources and roles — common parentheticals on class-shaped entries
  'arcane', 'divine', 'martial', 'primal', 'psionic', 'shadow', 'elemental',
  'controller', 'defender', 'leader', 'striker',
  // Tiers and frequencies
  'heroic', 'paragon', 'epic', 'at-will', 'encounter', 'daily', 'utility',
]);

/** A derived phrase has to be at least this many words. */
const MIN_DERIVED_WORDS = 2;

function wordCount(phrase: string): number {
  return phrase.split(/\s+/).filter(Boolean).length;
}

/** Shortest phrase we will link. Below this the false-positive rate wins. */
const MIN_PHRASE = 4;

function normalize(phrase: string): string {
  return phrase
    .toLowerCase()
    .replace(/[’ʼ]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The phrases one related entry answers to.
 *
 * The corpus does not name the option the way the text does: the blink dog
 * option is the entry "Fey Beast Tamer Companion (Blink Dog)", and the
 * companion itself is "Fey Beast Companion: Blink Dog 1". Both reduce to
 * "blink dog", which is what the sentence actually says.
 */
export function phrasesFor(name: string, selfName?: string): string[] {
  const full = normalize(name);
  // The entry's own NAME may be a single word — that is the entry, not a
  // guess. Everything DERIVED from it must be at least two words: the
  // corpus is full of qualifiers that are bare rules vocabulary ("Dog
  // (Insight)", "Earth Elementalist (Fire)", "Shield Proficiency
  // (Heavy)", "Armor Proficiency (Hide)"), and a one-word derivation
  // linked every occurrence of that word in every paragraph. The four
  // creatures the feature exists for — blink dog, displacer beast, fey
  // panther, young owlbear — are all two words.
  const exact = new Set<string>();
  const derived = new Set<string>();
  if (full) exact.add(full);

  // "Fey Beast Tamer Companion (Blink Dog)" → "blink dog"
  const paren = /\(([^)]+)\)\s*$/.exec(name);
  if (paren) derived.add(normalize(paren[1]));

  // "Fey Beast Companion: Blink Dog 1" → "blink dog 1" → "blink dog"
  const colon = /:\s*(.+)$/.exec(name);
  if (colon) {
    const tail = normalize(colon[1]);
    derived.add(tail);
    derived.add(tail.replace(/\s+\d+$/, '').trim());
  }
  // A name that ends in a level number: "Blink Dog 12" → "blink dog".
  // Dropping a trailing number is not a new phrase, so it keeps the
  // name's own standing.
  const delevelled = full.replace(/\s+\d+$/, '').trim();
  if (delevelled !== full) exact.add(delevelled);

  const usable = (p: string) =>
    p.length >= MIN_PHRASE && /[a-z]/.test(p) && !STOP_PHRASES.has(p);

  // A qualifier that repeats the page's OWN name is a provenance tag, not
  // the name of an option: on the Avenger class page, "Heaven's Favor
  // (Avenger)" tags the power as an avenger power — it does not mean every
  // "avenger" in the text is that power. Same for "Trance (Drow)" on Drow
  // and "Hidden Reserves (Arena Champion)" on Arena Champion.
  const self = selfName ? normalize(selfName).replace(/\s+\d+$/, '').trim() : '';
  const isSelfTag = (p: string) => !!self && p === self;

  return [
    ...[...exact].filter(usable),
    ...[...derived].filter(p =>
      usable(p) && wordCount(p) >= MIN_DERIVED_WORDS && !isSelfTag(p)),
  ];
}

/**
 * Build the phrase index from an entry's relationships.
 *
 * `entries` is the related-entry list the detail page already holds; pass it
 * whole. A phrase claimed by two different entries is recorded as null and
 * never links.
 */
export function buildLinkIndex(
  entries: LinkableEntry[],
  selfId?: string,
  selfName?: string,
): LinkIndex {
  const index: LinkIndex = new Map();
  for (const e of entries) {
    if (!e?.id || !e.name || e.id === selfId) continue;
    const target: LinkTarget = { id: e.id, name: e.name, category: e.category };
    for (const phrase of phrasesFor(e.name, selfName)) {
      if (!index.has(phrase)) { index.set(phrase, target); continue; }
      const held = index.get(phrase);
      // Same entry claiming the phrase twice is fine; two entries is not.
      if (held && held.id !== e.id) index.set(phrase, null);
    }
  }
  return index;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Split `text` into segments, marking the FIRST occurrence of each indexed
 * phrase as a link. Later repeats stay plain — four "blink dog"s in one
 * paragraph all underlined reads worse than the run-on it replaced.
 */
export function linkText(text: string, index: LinkIndex): TextSegment[] {
  if (!text) return [];
  const phrases = [...index.keys()]
    .filter(p => index.get(p))
    .sort((a, b) => b.length - a.length);   // longest first: "young owlbear" before "owlbear"
  if (phrases.length === 0) return [{ text }];

  // Leading boundary keeps an apostrophe out (no partial match inside a
  // contraction); the trailing one is letters/digits only, so a possessive
  // still links — "fey panther's rival" names the fey panther.
  //
  // 0.8.351 (O-OPS-B): the leading boundary was a lookbehind, which Safari
  // 16.0–16.3 refuses (it fell back to \b there); it is a test now, the same
  // on every browser.
  const alternation = phrases.map(escapeRegExp).join('|');
  const pattern: RegExp = guarded(new RegExp(`(${alternation})(?![A-Za-z0-9])`, 'gi'), LINK_LEADING_BOUNDARY);

  const out: TextSegment[] = [];
  const used = new Set<string>();
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    const phrase = normalize(m[1]);
    const target = index.get(phrase);
    if (!target || used.has(target.id)) continue;
    used.add(target.id);
    if (m.index! > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: m[1], target });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out.length > 0 ? out : [{ text }];
}

/**
 * An entry's whole description, as paragraphs of segments.
 *
 * The export separates paragraphs with a bare CR (sometimes CR + tab), which
 * HTML collapses to a space — the same reason companion stat blocks came out
 * as one block. Splitting here gives the paragraphs back.
 */
export function linkDescription(
  description: string | null | undefined,
  index: LinkIndex,
): TextSegment[][] {
  if (!description) return [];
  return decodeEntities(description)
    .split(/\r\n|\r|\n/)
    .map(p => p.trim())
    .filter(Boolean)
    .map(p => linkText(p, index));
}

/**
 * The v-html path this replaces decoded entities for free; interpolated
 * text does not, so "&amp;" would have started printing literally.
 */
function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');   // last: never re-decode what the others produced
}

/** True when the description is plain export text rather than stored markup. */
export function isPlainTextDescription(description: string | null | undefined): boolean {
  return !!description && !/<[a-z!][^>]*>/i.test(description);
}
