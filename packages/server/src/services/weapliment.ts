/**
 * Weapliment declarations — "you can use this <thing> as an implement".
 *
 * Most weapliments are already machine-readable: 170 rows carry the
 * `_ImplementEquiv` specific ("Instrument" on the Songbow family), 154 carry a
 * `_ImplementForPower` modify node and 51 a `_ImplementForClass` one. But the
 * declaration also exists as free-text `Property` on rows the curation never
 * reached, and — the case tracker JHhqTb2p83JS511SnInX reported — a weapliment
 * composed on a BASE weapon through the enchant flow keeps only the
 * enchantment's `rawRules`: its `_ImplementEquiv` specific is dropped on the
 * floor by every client persistence path, so a bard's Harsh Songblade never
 * became the implement and every bard attack power lost its +N.
 *
 * This service reads the retained row's own Property sentence and NORMALISES
 * it into the marker shape the corpus already uses — a `modify name="this"
 * Field="_ImplementForPower"` node beside the authored rules. Those nodes ride
 * `rawRules`, which every client path persists (base item AND attached
 * enchantment), and which `resolveWeapliments` / `context.ts` already read. No
 * item is named here; the grammar is the sentence shape.
 *
 * FAIL CLOSED, like the property-bonus parser: emit a declaration only when
 * the sentence states it plainly. An unscoped sentence yields an implement
 * TYPE (which the character's implement proficiency still gates) and never a
 * class entitlement.
 */

import type { Pool } from 'pg';

/** A rule node as the equipment-details route ships it. */
export interface ItemRuleNode {
  tag: string;
  attrs?: Record<string, string>;
}

/** Marks a node this service synthesised, so readers that count AUTHORED
 *  rules (heroSetup's `hasBuilderRules`) can tell the two apart. */
export const DERIVED_RULE_ATTR = 'derivedFrom';

/** Implement types a Property sentence can name, as the corpus spells them.
 *  Longest first so "holy symbol" wins over "symbol". */
const IMPLEMENT_TYPE_WORDS: Array<[RegExp, string]> = [
  [/\bholy symbols?\b/i, 'Holy Symbol'],
  [/\bki focus(?:es)?\b/i, 'Ki Focus'],
  [/\binstruments?\b/i, 'Instrument'],
  [/\btotems?\b/i, 'Totem'],
  [/\bstaffs?\b|\bstaves\b/i, 'Staff'],
  [/\bwands?\b/i, 'Wand'],
  [/\btomes?\b/i, 'Tome'],
  [/\brods?\b/i, 'Rod'],
  [/\borbs?\b/i, 'Orb'],
  [/\bsymbols?\b/i, 'Symbol'],
];

export interface WeaplimentDeclaration {
  /** Implement type the sentence names, or null. */
  implementEquiv: string | null;
  /** Classes the sentence scopes the entitlement to (display names). */
  implementFor: string[];
  /** The sentence the declaration was read from (evidence, never a rule). */
  sentence: string | null;
  /** The printed field(s) that carried it, in the order they were read —
   *  `["Property"]`, `["Description"]`, or both. Rides the derived node's
   *  `derivedFrom` so a reader can see which text the entitlement came from. */
  sources: string[];
}

/**
 * The printed free-text fields of one row, label → text.
 *
 * Curation does not agree on where a weapliment sentence lives: most rows
 * print it as `Property`, and some print it in `description` instead. The
 * parser reads whichever fields it is handed, in the order given, with the
 * SAME sentence shapes and the SAME negation guard on each — the field is
 * where the sentence sits, never a different grammar.
 */
export type WeaplimentTexts = Readonly<Record<string, string | null | undefined>>;

/** The field a bare-string call is taken to have read. */
const DEFAULT_FIELD = 'Property';

/** Class display name → internal id, for writing the corpus's own marker value. */
export type ClassIndex = ReadonlyMap<string, string>;

/** Base class internal id → the Hybrid Class rows built on it. A hybrid
 *  character's payload stores the HALF's id ("ID_FMP_HYBRID_CLASS_441"), never
 *  the base class's, so a marker naming only the base is invisible to an
 *  id-based scope check on the sheet. All 26 Hybrid Class rows carry
 *  `_BaseClass`; the derived marker names both. */
export type HybridIndex = ReadonlyMap<string, string[]>;

const IMPLEMENT_MENTION = /\bas (?:an?|your|their) implements?\b|\bas implements?\b/i;

/** Words that turn "X can use this as an implement" into something other than
 *  a grant. FAIL CLOSED is this parser's rule, so any of them in the clause
 *  that leads up to the implement mention — or a conditional qualifier
 *  anywhere in the sentence — takes the sentence out of consideration rather
 *  than risking a grant the text denies. */
const NEGATION_BEFORE = /\b(?:cannot|can't|can not|do(?:es)? not|is not|are not|never|no longer|neither|nor|without|except)\b/i;
const CONDITIONAL_ANYWHERE = /\b(?:unless|except)\b/i;

/** Is this sentence's implement mention a denial or a condition, not a grant? */
export function isNegatedImplementSentence(sentence: string): boolean {
  const at = sentence.search(IMPLEMENT_MENTION);
  if (at < 0) return false;
  return NEGATION_BEFORE.test(sentence.slice(0, at)) || CONDITIONAL_ANYWHERE.test(sentence);
}

/** Sentences that carry an implement declaration, split on end punctuation. */
function implementSentences(text: string | null | undefined): string[] {
  if (!text) return [];
  // 0.8.353 (O-OPS-C): lookbehind-free, the same pieces as the old split (whitespace AFTER end punctuation, or a line
  // break): that whitespace becomes one line break, then split on line breaks. Checked identical (raw pieces) on all
  // 2.4M strings of up to 7 characters over a . ! ? space tab CR LF.
  return String(text)
    .replace(/([.!?])\s+/g, '$1\n')
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(s => IMPLEMENT_MENTION.test(s) && !isNegatedImplementSentence(s));
}

/** The classes one sentence scopes an implement entitlement to, added to
 *  `into`. Returns how many were NEW, so the caller can credit the field. */
function scanSentenceClasses(sentence: string, classIndex: ClassIndex, into: Set<string>): number {
  let added = 0;
  for (const [display] of classIndex) {
    const word = display.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const subject = new RegExp(`\\b${word}s?\\b[^.]{0,60}?\\bcan (?:use|be used|wield)`, 'i');
    const scope = new RegExp(`\\bas (?:an?|your|their) implements?\\b[^.]{0,80}?\\b${word}s?\\b[^.]{0,40}?\\bpowers?\\b`, 'i');
    if ((subject.test(sentence) || scope.test(sentence)) && !into.has(display)) { into.add(display); added++; }
  }
  return added;
}

/** The implement TYPE one sentence names, or null. */
function scanSentenceType(sentence: string): string | null {
  // Every position the corpus puts the implement TYPE in. Each is tried
  // in turn, because the first one to match is often the item's own noun
  // ("this spear") rather than the type ("Classes that use totems …").
  const nouns = [
    /\b(?:this|these|it|them)\s+([a-z][a-z ]{0,20}?)\s+as (?:an?|your|their) implements?\b/i,
    /\bas an? ([a-z][a-z ]{0,20}?) implements?\b/i,
    /\bclasses that (?:use|wield) ([a-z][a-z ]{0,20}?)\s+can\b/i,
  ].map(re => re.exec(sentence)?.[1]).filter((x): x is string => !!x);
  for (const noun of nouns) {
    for (const [re, canonical] of IMPLEMENT_TYPE_WORDS) {
      if (re.test(noun)) return canonical;
    }
  }
  return null;
}

/**
 * Read one row's implement declaration from its free text.
 *
 * `classIndex` supplies the display names this corpus actually has, so no
 * class list is hard-coded here: a word only counts as a class when the
 * compendium carries a class by that name AND the sentence uses it in one of
 * the two shapes the books print —
 *   "<Class>s can use this …"        (the subject)
 *   "… as an implement for <class> powers"  (the scope)
 *
 * `text` is either one field's text (read as `Property`) or a label → text
 * record of several. Every field is read with the same shapes and the same
 * negation guard; a row that states the sentence in more than one keeps the
 * UNION of what they say and records both fields in `sources`.
 */
export function parseWeaplimentProperty(
  text: string | null | undefined | WeaplimentTexts,
  classIndex: ClassIndex,
): WeaplimentDeclaration | null {
  const fields: Array<[string, string | null | undefined]> = text && typeof text === 'object'
    ? Object.entries(text)
    : [[DEFAULT_FIELD, text as string | null | undefined]];
  const names = new Set<string>();
  const sources: string[] = [];
  let implementEquiv: string | null = null;
  let evidence: string | null = null;

  for (const [field, value] of fields) {
    for (const sentence of implementSentences(value)) {
      let credited = scanSentenceClasses(sentence, classIndex, names) > 0;
      if (!implementEquiv) {
        const type = scanSentenceType(sentence);
        if (type) { implementEquiv = type; credited = true; }
      }
      if (!credited) continue;
      evidence ??= sentence;
      if (!sources.includes(field)) sources.push(field);
    }
  }
  if (names.size === 0 && implementEquiv === null) return null;
  return { implementEquiv, implementFor: [...names], sentence: evidence, sources };
}

/** Does this row already carry an authored class-scoped implement marker? */
export function hasAuthoredImplementMarker(rawRules: unknown): boolean {
  if (!Array.isArray(rawRules)) return false;
  return rawRules.some(n => {
    const node = n as ItemRuleNode | null;
    if (node?.tag !== 'modify') return false;
    const field = (node.attrs?.['Field'] ?? node.attrs?.['field'] ?? '').trim();
    return field === '_ImplementForPower' || field === '_ImplementForClass';
  });
}

/** The implement-scope fields whose value lists the classes entitled. */
const SCOPE_FIELDS = new Set(['_ImplementForPower', '_ImplementForClass']);

/**
 * One marker value with each named base class's hybrid rows beside it.
 *
 * The 205 authored `_ImplementForPower` / `_ImplementForClass` markers name
 * the BASE class and nothing else — 73 of them name a class that has Hybrid
 * Class rows, and most carry no `(Name)` segment either, so neither the
 * sheet's id match nor the interpreter's name match can reach a hybrid
 * holding one. The halves are appended beside the base exactly as the derived
 * node writes them, from the corpus's own `_BaseClass`; an empty (unscoped)
 * value and a value naming no hybrid-capable class come back untouched.
 */
export function widenImplementScopeValue(value: string, hybridIndex: HybridIndex): string {
  const v = value.trim();
  if (!v || hybridIndex.size === 0) return value;
  const segments = v.split(',');
  const present = new Set((v.match(/ID_[A-Z0-9_.-]+/g) ?? []));
  const placed = new Set<string>();
  const out: string[] = [];
  for (const seg of segments) {
    out.push(seg);
    const id = /ID_[A-Z0-9_.-]+/.exec(seg)?.[0];
    if (!id || placed.has(id)) continue;
    const halves = (hybridIndex.get(id) ?? []).filter(h => !present.has(h));
    if (halves.length === 0) continue;
    // "PP <id>" scopes PARAGON PATH powers. The halves belong beside the
    // plain class segment when the value has one, so a PP-only sighting
    // waits for it — that keeps the shape identical to the derived node's.
    if (/^\s*PP\b/.test(seg) && segments.some(s => !/^\s*PP\b/.test(s) && s.includes(id))) continue;
    placed.add(id);
    for (const h of halves) { out.push(h); present.add(h); }
  }
  return out.length === segments.length ? value : out.join(',');
}

/** This row's rules with every implement-scope marker widened to its base
 *  classes' hybrid rows. Returns the input array when nothing changed. */
export function withHybridImplementScopes(rawRules: unknown, hybridIndex: HybridIndex): ItemRuleNode[] {
  const nodes: ItemRuleNode[] = Array.isArray(rawRules) ? (rawRules as ItemRuleNode[]) : [];
  if (hybridIndex.size === 0 || nodes.length === 0) return nodes;
  let changed = false;
  const out = nodes.map(node => {
    if (node?.tag !== 'modify') return node;
    const field = (node.attrs?.['Field'] ?? node.attrs?.['field'] ?? '').trim();
    if (!SCOPE_FIELDS.has(field)) return node;
    const value = node.attrs?.['value'];
    if (typeof value !== 'string') return node;
    const widened = widenImplementScopeValue(value, hybridIndex);
    if (widened === value) return node;
    changed = true;
    return { ...node, attrs: { ...node.attrs, value: widened } };
  });
  return changed ? out : nodes;
}

/**
 * The rule nodes this row SHIPS plus the ones its Property implies.
 *
 * The derived node is written in the corpus's own shape and value grammar
 * ("ID_FMP_CLASS_104,PP ID_FMP_CLASS_104(Bard)") so that the client's existing
 * readers — `resolveWeapliments`, the raw-rule pass in `context.ts`, and the
 * sheet's implement resolver — need no new vocabulary, and so that a character
 * of another class holding the same blade still gains nothing.
 *
 * The row's OWN authored markers are widened the same way before anything is
 * appended: a hand-authored row naming only the base class was invisible to a
 * hybrid holding it.
 */
export function weaplimentRules(
  rawRules: unknown,
  declaration: WeaplimentDeclaration | null,
  classIndex: ClassIndex,
  hybridIndex: HybridIndex = new Map(),
): ItemRuleNode[] {
  const authored: ItemRuleNode[] = withHybridImplementScopes(rawRules, hybridIndex);
  if (!declaration || declaration.implementFor.length === 0) return authored;
  if (hasAuthoredImplementMarker(authored)) return authored;
  const value = declaration.implementFor
    .map(name => {
      const id = classIndex.get(name);
      if (!id) return `(${name})`;
      // The hybrid halves ride along so a Bard|Warlord hybrid — whose payload
      // stores "ID_FMP_HYBRID_CLASS_441", never "ID_FMP_CLASS_104" — matches
      // the same marker by id. The `(Name)` segment keeps the interpreter's
      // own name-based path working unchanged.
      return [id, ...(hybridIndex.get(id) ?? []), `PP ${id}(${name})`].join(',');
    })
    .join(',');
  return [...authored, {
    tag: 'modify',
    attrs: {
      name: 'this',
      Field: '_ImplementForPower',
      value,
      // The printed field the sentence was read from, so a reader can see
      // WHICH text this came from — and so `hasBuilderRules` keeps counting
      // it as derived rather than authored, whichever field it was.
      [DERIVED_RULE_ATTR]: declaration.sources.length ? declaration.sources.join('+') : DEFAULT_FIELD,
    },
  }];
}

// ── class index ───────────────────────────────────────────────────────────

let cached: { at: number; index: Map<string, string>; hybrids: Map<string, string[]> } | null = null;
const TTL_MS = 10 * 60 * 1000;

async function loadIndexes(pool: Pool): Promise<{ index: Map<string, string>; hybrids: Map<string, string[]> }> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached;
  const index = new Map<string, string>();
  const hybrids = new Map<string, string[]>();
  try {
    const { rows } = await pool.query<{ internal_id: string; name: string }>(
      `SELECT internal_id, name FROM entries
        WHERE category = 'class' AND internal_id IS NOT NULL AND name IS NOT NULL
        ORDER BY internal_id`,
    );
    for (const r of rows) {
      // One word, no punctuation: "Bard", "Swordmage". Compound rows
      // ("Hybrid Bard", "Bard (Essentials)") would make the sentence match
      // loose, and their entitlement rides the base class name anyway.
      if (!/^[A-Z][A-Za-z]{2,}$/.test(r.name)) continue;
      if (!index.has(r.name)) index.set(r.name, r.internal_id);
    }
  } catch {
    /* No class rows readable — weapliment class scoping simply stays empty. */
  }
  try {
    const { rows } = await pool.query<{ internal_id: string; base: string | null }>(
      `SELECT internal_id, specifics->>'_BaseClass' AS base
         FROM raw_elements
        WHERE element_type = 'Hybrid Class' AND COALESCE(specifics->>'_BaseClass', '') <> ''
        ORDER BY internal_id`,
    );
    for (const r of rows) {
      if (!r.base) continue;
      hybrids.set(r.base, [...(hybrids.get(r.base) ?? []), r.internal_id]);
    }
  } catch {
    /* No hybrid rows readable — the marker names the base class alone. */
  }
  cached = { at: Date.now(), index, hybrids };
  return cached;
}

/** Class display name → internal id, from the compendium itself (cached). */
export async function classIndex(pool: Pool): Promise<ClassIndex> {
  return (await loadIndexes(pool)).index;
}

/** Base class internal id → its Hybrid Class rows (cached beside the above). */
export async function hybridIndex(pool: Pool): Promise<HybridIndex> {
  return (await loadIndexes(pool)).hybrids;
}

/** Test seam: drop the memoised class index. */
export function resetClassIndexCache(): void {
  cached = null;
}
