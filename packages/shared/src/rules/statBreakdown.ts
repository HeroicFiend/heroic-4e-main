/**
 * One term model for every computed number a player sees.
 *
 * A Discord warlock asked whether their Curse damage was being added in the
 * VTT, because nothing on screen told them. The answer to "why is this number
 * what it is" should never be a bug report — it should be a hover or a tap.
 * This module is the single grammar those hovers speak: producers already
 * carry named parts (the builder's typed-bonus pool, powerMath's workup
 * terms, the engine's RollTerm arrays), and the adapters below RELABEL them.
 *
 * The one rule this file obeys: it never does the math. Every adapter takes
 * a producer's own terms and its own total and reshapes them. When a producer
 * carries no terms, the adapter returns noBreakdown() — an honest blank —
 * rather than inventing a decomposition that could drift from the real one.
 *
 * Inputs are structural, not imported: RollTerm (combat/types.ts), TypedBonus
 * (rules/types.ts) and WorkupTerm (powerMath.ts) all satisfy the narrow shapes
 * declared here, so this module pulls in nothing and stays trivially testable.
 */

/** Display taxonomy for a term's badge. Deliberately smaller than the rules
 *  layer's BonusType — readers care about "armor" and "feat", not about the
 *  difference between `insight` and `circumstance`. Producer type words that
 *  fall outside this set land on 'untyped' and keep their real word in
 *  `typeLabel`, so nothing is silently renamed. */
export type BonusTermType =
  | 'base'
  | 'ability'
  | 'halfLevel'
  | 'armor'
  | 'shield'
  | 'enhancement'
  | 'feat'
  | 'classFeature'
  | 'racial'
  | 'item'
  | 'power'
  | 'untyped'
  | 'penalty'
  | 'situational'
  | 'dice';

export interface BonusTerm {
  /** What the reader sees: "armor", "½ level", "Warlock's Curse". */
  label: string;
  /** Numeric contribution. Dice terms carry 0 here and put the expression
   *  in `dice` — a rolled 2d8 has no single value to add on a card. */
  value: number;
  type: BonusTermType;
  /** The named thing it came from: "Chainmail", "Armor Specialization". */
  source?: string;
  /** Why it is greyed, or any other aside. Suppressed terms get
   *  "does not stack with …". */
  note?: string;
  /** False when a same-type sibling would displace this one (4e typed
   *  stacking); true for untyped/base/dice terms that always add. */
  stacksWith?: boolean;
  /** Dice expression for a dice term ("2d8", "1d6", "2[W]"). */
  dice?: string;
  /** The producer's own type word when it is outside BonusTermType. */
  typeLabel?: string;
}

export interface StatBreakdownData {
  /** The number as the producer computed it. A string when the value is an
   *  expression rather than a sum ("2d8+7"). Never recomputed from terms. */
  total: number | string;
  terms: BonusTerm[];
  /** One line under the total: "before situational bonuses", "½ level 3". */
  caption?: string;
  /** Same-type bonuses that lost stacking — shown greyed so the reader
   *  learns why their second enhancement is not counting. */
  suppressed?: BonusTerm[];
}

/** Minimal shape of a rules-layer TypedBonus. */
export interface TypedBonusLike {
  value: number;
  type: string;
  source: string;
  conditional?: string | null;
}

/** Minimal shape of resolveTypedBonuses()' return. */
export interface ResolvedBonusesLike {
  total: number;
  active: TypedBonusLike[];
  suppressed: TypedBonusLike[];
}

/** Minimal shape of a combat RollTerm and of a powerMath WorkupTerm. */
export interface RollTermLike {
  label: string;
  value: number;
  type?: string;
}

/** A producer that carries only named parts, no types (initiativeParts). */
export interface NamedPart {
  label: string;
  value: number;
  type?: string;
  source?: string;
}

// ── Type mapping ────────────────────────────────────────────────────────────

/** Producer type words → the display taxonomy. Everything the rules layer's
 *  BonusType can be, everything the engine writes on a RollTerm, and the
 *  handful of labels the sheet invents, in one table. */
const TYPE_MAP: Record<string, BonusTermType> = {
  base: 'base',
  ability: 'ability',
  halflevel: 'halfLevel',
  'half-level': 'halfLevel',
  armor: 'armor',
  shield: 'shield',
  enhancement: 'enhancement',
  feat: 'feat',
  classfeature: 'classFeature',
  'class feature': 'classFeature',
  racial: 'racial',
  race: 'racial',
  item: 'item',
  power: 'power',
  untyped: 'untyped',
  penalty: 'penalty',
  situational: 'situational',
  condition: 'situational',
  dice: 'dice',
  flat: 'untyped',
};

/** The half-level row as the various producers spell it: "(½ level)"
 *  (powerMath, the sheet's initiativeParts), "half level", "½ level". */
const HALF_LEVEL_LABEL = /^\(?\s*(?:½|1\/2|half)[\s-]*level\s*\)?$/i;

/** A defence pool's scaffolding rows are written by the Level entries, whose
 *  `source` is the entry NAME — "1", "12", "1 (Level 1)". builder-v3 uses the
 *  same test to tell scaffolding from real extras. Without it the sheet showed
 *  the base 10 and the half-level as rows labelled "1". */
const LEVEL_ENTRY_SOURCE = /^\d+( \(.*\))?$/;

/** Types whose bonuses always add (4e: only untyped stacks; the scaffolding
 *  terms and dice are not bonuses at all, so they always count too). */
const ALWAYS_STACKS = new Set<BonusTermType>(['untyped', 'base', 'halfLevel', 'dice', 'situational', 'penalty']);

/** Map a producer's type word onto the display taxonomy, preserving the
 *  original word when it has no slot ('proficiency', 'insight', 'morale'). */
export function mapTermType(raw: string | null | undefined): { type: BonusTermType; typeLabel?: string } {
  const key = (raw ?? '').trim().toLowerCase();
  if (!key) return { type: 'untyped' };
  const mapped = TYPE_MAP[key];
  if (mapped) return { type: mapped };
  // A real rules type with no badge of its own — keep the word, not the lie.
  return { type: 'untyped', typeLabel: key };
}

/** True when a term's type never loses to a same-type sibling. */
export function alwaysStacks(type: BonusTermType): boolean {
  return ALWAYS_STACKS.has(type);
}

// ── Scaffolding relabelling ─────────────────────────────────────────────────

/** The defence pool's scaffolding rows (the base 10, the half-level) carry no
 *  source name in the rules data, so they render as bare "+10" / "+2" rows
 *  (SIP82tGn). Name the recognizable ones. `level` lets the
 *  half-level row be identified; omit it and the row stays untyped. */
export function labelScaffolding(
  bonus: { value: number; source?: string | null; type?: string | null },
  level?: number | null,
  /** A base row has already been named. At levels 20-21 the half-level is
   *  also 10, so without this both scaffolding rows would read "base". */
  baseTaken = false,
): { label: string; type: BonusTermType } | null {
  const hasSource = !!(bonus.source && bonus.source.trim());
  const typeWord = (bonus.type ?? '').toLowerCase();
  // Some producers DO name the half-level row — powerMath writes "(½ level)"
  // and types it 'base'. Give it the half-level badge either way.
  if (hasSource && HALF_LEVEL_LABEL.test(bonus.source!)) {
    return { label: '½ level', type: 'halfLevel' };
  }
  // A Level entry's name is not a source a reader can use.
  const scaffolding = !hasSource || LEVEL_ENTRY_SOURCE.test(bonus.source!.trim());
  if (!scaffolding) return null;
  if (!baseTaken && bonus.value === 10 && (typeWord === 'untyped' || !typeWord)) {
    return { label: 'base', type: 'base' };
  }
  // The half-level row is 0 at levels 1-2; naming it still answers "where is
  // my half level?", which a bare "+0 1" never did.
  if (level != null && level > 0 && bonus.value === Math.floor(level / 2)) {
    return { label: '½ level', type: 'halfLevel' };
  }
  return null;
}

// ── Adapters ────────────────────────────────────────────────────────────────

export interface BreakdownOptions {
  /** Character level — lets the half-level scaffolding row be named. */
  level?: number | null;
  caption?: string;
}

/**
 * (a) The builder's typed-bonus pool — the exact object
 * getStackedStatBreakdown()/resolveTypedBonuses() returns for a defence, a
 * skill misc bucket, or any stat. The total is the producer's; terms are its
 * active rows; suppressed rows are annotated with what displaced them.
 */
export function fromResolvedBonuses(
  resolved: ResolvedBonusesLike | null | undefined,
  opts: BreakdownOptions = {},
): StatBreakdownData {
  if (!resolved || (resolved.active.length === 0 && resolved.suppressed.length === 0)) {
    return noBreakdown(opts.caption);
  }
  let baseTaken = false;
  const term = (b: TypedBonusLike): BonusTerm => {
    const scaffold = labelScaffolding(b, opts.level, baseTaken);
    if (scaffold?.type === 'base') baseTaken = true;
    const mapped = scaffold ? { type: scaffold.type } : mapTermType(b.type);
    const out: BonusTerm = {
      label: scaffold ? scaffold.label : (b.source || mapped.type),
      value: b.value,
      type: mapped.type,
      stacksWith: alwaysStacks(mapped.type),
    };
    if (!scaffold && b.source) out.source = b.source;
    if ('typeLabel' in mapped && mapped.typeLabel) out.typeLabel = mapped.typeLabel;
    if (b.conditional) out.note = b.conditional;
    return out;
  };
  const terms = resolved.active.map(term);
  // Name the winner each suppressed row lost to, so "does not stack" is a
  // lesson rather than a shrug.
  const suppressed = resolved.suppressed.map(b => {
    const t = term(b);
    const winner = resolved.active.find(a => a.type === b.type && a.source !== b.source);
    t.note = winner
      ? `does not stack with ${winner.source || winner.type}`
      : `does not stack (${b.type})`;
    t.stacksWith = false;
    return t;
  });
  const data: StatBreakdownData = { total: resolved.total, terms };
  if (suppressed.length) data.suppressed = suppressed;
  if (opts.caption) data.caption = opts.caption;
  return reconcile(data);
}

/**
 * (b) A power card's attack or damage components — powerMath's WorkupTerm[]
 * (`{ label, value, type }`). `total` is the workup's own total or dice
 * expression; nothing here re-adds the terms.
 */
export function fromWorkupTerms(
  terms: readonly RollTermLike[] | null | undefined,
  total: number | string | null | undefined,
  opts: BreakdownOptions = {},
): StatBreakdownData {
  if (!terms || terms.length === 0) return noBreakdown(opts.caption);
  const out = [...terms]
    // Largest bonus first — fold order interleaved +6s and +1s.
    .sort((a, b) => b.value - a.value)
    .map(t => toTerm(t, opts.level));
  const data: StatBreakdownData = { total: total ?? sumOf(out), terms: out };
  if (opts.caption) data.caption = opts.caption;
  return reconcile(data);
}

/**
 * (c) An engine roll event's terms — RollMade.breakdown, AttackResolved.terms
 * or .defenseTerms, or a logged attackRoll.terms. Engine dice terms put the
 * die expression in the label ("2d8", "d20") and the rolled sum in the value;
 * they are split out as dice terms so the popover can show dice as dice.
 */
export function fromRollTerms(
  terms: readonly RollTermLike[] | null | undefined,
  total: number | string | null | undefined,
  opts: BreakdownOptions = {},
): StatBreakdownData {
  if (!terms || terms.length === 0) return noBreakdown(opts.caption);
  const out = terms.map(t => toTerm(t, opts.level));
  const data: StatBreakdownData = { total: total ?? sumOf(out), terms: out };
  if (opts.caption) data.caption = opts.caption;
  return reconcile(data);
}

/**
 * A producer that carries named parts but no types — the sheet's
 * initiativeParts, a skill's ability/training/racial rows. `total` stays the
 * producer's. When the parts do not account for it, a residual row says so
 * out loud instead of quietly leaving the reader to find the gap (the same
 * treatment useSheetData already gives Initiative Misc).
 */
export function fromNamedParts(
  parts: readonly NamedPart[] | null | undefined,
  total: number | string | null | undefined,
  opts: BreakdownOptions & { residualLabel?: string } = {},
): StatBreakdownData {
  if (!parts || parts.length === 0) return noBreakdown(opts.caption);
  const terms = parts.map(p => {
    const mapped = mapTermType(p.type);
    const out: BonusTerm = {
      label: p.label,
      value: p.value,
      type: mapped.type,
      stacksWith: alwaysStacks(mapped.type),
    };
    if (mapped.typeLabel) out.typeLabel = mapped.typeLabel;
    if (p.source) out.source = p.source;
    return out;
  });
  const data: StatBreakdownData = { total: total ?? sumOf(terms), terms };
  if (opts.caption) data.caption = opts.caption;
  return reconcile(data, { label: opts.residualLabel ?? 'other' });
}

/**
 * Guard against a producer drifting away from its own terms.
 *
 * A panel whose rows do not add up to the number above them is worse than no
 * panel: it teaches the reader the wrong arithmetic and they trust the next
 * one less. Every builder runs its result through this before returning.
 *
 * Skipped when the total is an expression, and when any row is a dice term —
 * a d20's rolled value lives in the total but not in the rows, which is by
 * design, not drift.
 *
 * When the gap is smaller than what the named rows do explain, it becomes its
 * own labelled row. When it is larger, the breakdown hides more than it
 * explains, so the honest blank replaces it.
 */
export function reconcile(
  data: StatBreakdownData,
  opts: { label?: string; note?: string } = {},
): StatBreakdownData {
  if (typeof data.total !== 'number') return data;
  if (data.terms.some(t => t.type === 'dice')) return data;
  const gap = residual(data);
  if (gap == null || gap === 0) return data;
  const accounted = Math.abs(sumOf(data.terms));
  if (Math.abs(gap) > accounted) {
    return noBreakdown(
      `The sources on record do not add up to ${data.total} — showing none rather than the wrong math.`,
    );
  }
  data.terms.push({
    label: opts.label ?? 'unaccounted',
    value: gap,
    type: 'untyped',
    stacksWith: true,
    note: opts.note ?? 'not attributed to a named source',
  });
  return data;
}

/** An honest blank: the producer carries no terms for this number. */
export function noBreakdown(caption?: string): StatBreakdownData {
  const data: StatBreakdownData = { total: '', terms: [] };
  if (caption) data.caption = caption;
  return data;
}

/** True when there is nothing to show — the component renders
 *  "no breakdown available" instead of an empty popover. */
export function isEmpty(data: StatBreakdownData | null | undefined): boolean {
  return !data || (data.terms.length === 0 && !(data.suppressed?.length));
}

// ── Formatting (shared by the component and its tests) ───────────────────────

export function signed(value: number): string {
  return value >= 0 ? `+${value}` : `${value}`;
}

/** The badge word for a term: the display type, or the producer's own word
 *  when it had no slot in the taxonomy. Base/half-level rows carry their
 *  meaning in the label already, so they get no badge. */
export function termBadge(term: BonusTerm): string | null {
  if (term.typeLabel) return term.typeLabel;
  if (term.type === 'base' || term.type === 'halfLevel' || term.type === 'dice') return null;
  if (term.type === 'untyped') return null;
  if (term.type === 'classFeature') return 'class feature';
  return term.type;
}

/**
 * The label column's text. A dice row already shows its expression in the
 * value column, so repeating it as the label printed "d20 d20" in the live
 * delve; the note ("rolled 14") still carries what it came to.
 */
export function termLabel(term: BonusTerm): string {
  return term.dice && term.dice === term.label ? '' : term.label;
}

/**
 * One line of the popover: "+4 armor (Chainmail)". The value first so the
 * numbers align, then the badge, then the named source in parentheses. Dice
 * terms print their expression in place of the value.
 */
export function formatTerm(term: BonusTerm): string {
  const head = term.dice ? term.dice : signed(term.value);
  const badge = termBadge(term);
  const parts = [head];
  if (badge && badge !== term.label.toLowerCase()) parts.push(badge);
  // The label doubles as the source name when no separate source was given.
  if (term.source && term.source !== term.label) {
    parts.push(term.label, `(${term.source})`);
  } else {
    parts.push(term.label);
  }
  return parts.join(' ');
}

/** Whole-breakdown text, for a title attribute or a plain-text export. */
export function formatBreakdown(data: StatBreakdownData): string {
  if (isEmpty(data)) return 'no breakdown available';
  const lines = data.terms.map(formatTerm);
  for (const s of data.suppressed ?? []) lines.push(`${formatTerm(s)} — ${s.note ?? 'does not stack'}`);
  return `${data.total} = ${lines.join(', ')}`;
}

/** Do the terms account for the producer's total? Numeric totals only.
 *  Returns null when the question does not apply (a dice expression). */
export function residual(data: StatBreakdownData): number | null {
  if (typeof data.total !== 'number') return null;
  return data.total - sumOf(data.terms);
}

// ── internals ───────────────────────────────────────────────────────────────

function sumOf(terms: readonly BonusTerm[]): number {
  return terms.reduce((n, t) => n + t.value, 0);
}

/** A dice term hides its arity in the label ("2d8", "-1d6", "d20"); the
 *  engine discards count/sides before the term is emitted, so the label is
 *  the only place left to read it from. */
const DICE_LABEL = /^-?\d*d\d+/i;

/**
 * The engine writes a base term's VALUE into its own label — "Cleave +6"
 * (attack.ts), "AC 18" (modifiers.ts) — which read as "+6 Cleave +6" once the
 * value had a column of its own. Drop the repeated number, keep the name.
 *
 * `expected` is what the caller KNOWS the label is built from: the defence
 * key, or the power's name. Without it nothing is stripped, because no rule
 * over the string alone can tell the engine's "AC 18" from an item called
 * "Amulet of Protection +2" — both are a name followed by their own value,
 * and guessing would quietly rename a player's magic item. So this matches
 * the two shapes the engine actually emits, exactly, or leaves the label be.
 */
export function stripRepeatedValue(
  label: string,
  value: number,
  expected: string | null | undefined,
): string {
  const trimmed = label.trim();
  const name = (expected ?? '').trim();
  if (!name) return trimmed;
  for (const written of [`${value}`, `+${value}`]) {
    if (trimmed.toLowerCase() === `${name} ${written}`.toLowerCase()) return name;
  }
  return trimmed;
}

function toTerm(t: RollTermLike, level?: number | null): BonusTerm {
  const scaffold = labelScaffolding({ value: t.value, source: t.label, type: t.type }, level);
  const mapped = mapTermType(t.type);
  const looksLikeDice = mapped.type === 'dice' || DICE_LABEL.test(t.label.trim());
  const out: BonusTerm = {
    label: scaffold ? scaffold.label : t.label,
    value: looksLikeDice ? 0 : t.value,
    type: looksLikeDice ? 'dice' : (scaffold ? scaffold.type : mapped.type),
    stacksWith: alwaysStacks(looksLikeDice ? 'dice' : mapped.type),
  };
  if (looksLikeDice) {
    const m = t.label.trim().match(DICE_LABEL);
    out.dice = m ? m[0] : t.label.trim();
    // The engine carries the rolled sum on a dice term; say what it came to.
    if (t.value !== 0) out.note = `rolled ${t.value}`;
  }
  if (!looksLikeDice && mapped.typeLabel) out.typeLabel = mapped.typeLabel;
  return out;
}
