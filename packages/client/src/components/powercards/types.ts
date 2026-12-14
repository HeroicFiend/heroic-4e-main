/**
 * Power Card data model + mapping helpers.
 *
 * A single card holds everything the 4e power-card layout needs. Every field
 * is optional except name/usage — the renderers only draw lines that have
 * content, matching how the books omit empty entries.
 */

import { SPLIT_AFTER_DOT_ANY_SPACE } from '@heroic4e/shared/rules/lookbehindFree.js';

export type PowerUsage = 'At-Will' | 'Encounter' | 'Daily' | 'Utility' | '';
export type CardStyle = 'classic' | 'modern';

export interface PowerCard {
  id: string;
  name: string;
  /** "Ranger Attack 1", "Wizard Utility 6", etc. — the display line. */
  typeLine?: string;
  level?: number | null;
  usage: PowerUsage;
  /** 'Attack' | 'Utility' — affects the small type tag, not the header colour. */
  powerType?: string;
  className?: string;
  keywords: string[];
  actionType?: string;   // 'Standard Action'
  attackType?: string;   // 'Melee or Ranged weapon'
  requirement?: string;
  trigger?: string;
  prerequisite?: string;
  target?: string;
  attack?: string;
  hit?: string;
  miss?: string;
  effect?: string;
  sustain?: string;
  /** The Sustain key the data actually used — "Sustain Minor", "Sustain
   *  Standard", "Sustain Move" — so the card prints the action the power
   *  costs to keep going instead of a bare "Sustain:" (tracker
   *  tVLRhmQCfNSO71EWf1Qj: Grab Attack files its line under "Sustain
   *  Minor"). Absent when the field is the plain "Sustain". */
  sustainLabel?: string;
  special?: string;
  /** Stat lines beyond the fixed set, in book order — secondary/tertiary
   *  attacks, Aftereffect, Failed Saving Throw, … The offline Character
   *  Builder silently DROPPED these from printed cards (Discord
   *  2026-07-29); we render every line. `key` is the original compendium
   *  field key (leading spaces intact) so homebrew round-trips exactly.
   *  `hidden` lines stay on the card data but don't render or export —
   *  book riders that don't apply to this character (Powerful Warning's
   *  Insightful Presence clause) can be switched off without
   *  losing the text. */
  extraLines?: Array<{ key: string; label: string; text: string; hidden?: boolean;
    /** Section band ("Augment 2") rather than a label: text row. */
    header?: boolean;
    /** Character-layer line (gear/feat/healing riders appended on import),
     *  not book text — renders below a divider, never exports to homebrew. */
    rider?: boolean;
    /** Rider whose condition is toggled ON — its numbers are already in
     *  the card's totals, so the label lights up instead of reading like
     *  one more inactive reminder. */
    applied?: boolean }>;
  flavor?: string;       // italic flavour quote
  /** 0.8.367 (RITQlUX3): where each stat row goes when the book prints the power in another order than the
   *  fixed one (see `slotBookOrder`); absent for most powers. */
  bodyOrder?: Record<string, number>;
  /** The target line's own label when the book prints another ("Primary Target"). */
  targetLabel?: string;
  sourceBook?: string;
  /** Per-card style override; falls back to the studio's global style. */
  style?: CardStyle;
  /** User opened Customize on this (official) card — auto-refresh and
   *  replace-on-import must never touch it again. */
  custom?: boolean;
}

/** Authentic-ish 4e header colours, keyed by power usage. Concrete hex (not
 *  theme vars) so a card always reads as the book, light or dark site theme,
 *  and serialises correctly to PNG. */
export const CLASSIC_USAGE_COLORS: Record<string, string> = {
  'at-will': '#4f7a2f',    // leaf green
  'encounter': '#8f2322',  // dark red
  'daily': '#2c2c2c',      // near-black
  'utility': '#4a5f6f',    // slate (fallback / pure utility)
  '': '#4a5f6f',
};

export function usageColor(usage: string | undefined): string {
  return CLASSIC_USAGE_COLORS[(usage || '').toLowerCase()] ?? CLASSIC_USAGE_COLORS[''];
}

/** Modern-face accents. The classic card is a book replica (book dailies
 *  ARE black), but the modern card speaks the SITE's power-color language —
 *  and site-wide daily is the --power-daily gray (0.8.363, FcZ2Nmr8: purple read
 *  too close to encounter red, and the table and the books were already gray).
 *  Concrete hex, the --power-daily-ink token value — the card is a light artifact. */
export const MODERN_USAGE_COLORS: Record<string, string> = {
  ...CLASSIC_USAGE_COLORS,
  'daily': '#4d5059',
};

export function modernUsageColor(usage: string | undefined): string {
  return MODERN_USAGE_COLORS[(usage || '').toLowerCase()] ?? MODERN_USAGE_COLORS[''];
}

let counter = 0;
export function newCardId(): string {
  counter += 1;
  return `card_${Date.now().toString(36)}_${counter}`;
}

/** Normalise a raw usage string to one of the known values. */
function normUsage(u: string | undefined | null): PowerUsage {
  const s = (u || '').toLowerCase();
  if (s.includes('at-will') || s.includes('at will')) return 'At-Will';
  if (s.includes('encounter')) return 'Encounter';
  if (s.includes('daily')) return 'Daily';
  if (s.includes('utility')) return 'Utility';
  return '';
}

/** Build a blank card for free-form creation. */
export function blankCard(): PowerCard {
  return {
    id: newCardId(),
    name: '',
    usage: 'At-Will',
    keywords: [],
    powerType: 'Attack',
  };
}

/** Shape of a compendium power entry (subset of /api/entries/:id → entry). */
export interface CompendiumEntryLike {
  id?: string;
  name?: string;
  level?: number | null;
  keywords?: string[] | null;
  actionType?: string | null;
  attackType?: string | null;
  /** Full range string ("Ranged 5", "Close burst 3") — preferred over the
   *  bare attackType, which loses the range. */
  attackTypeDetail?: string | null;
  powerUsage?: string | null;
  powerType?: string | null;
  className?: string | null;
  flavor?: string | null;
  sourceBook?: string | null;
  fields?: Record<string, string> | null;
  /** The stored printed order of the power's lines (migration 105), from the API beside `fields`. */
  fieldOrder?: string[] | null;
}

/**
 * The reverse mapping: a studio card becomes a homebrew POWER entry, ready
 * for `saveHomebrewEntry`. Cards created in the studio then flow into the
 * builder like any pack power (pickable when the pack + Homebrew toggle are
 * on). Utility-usage cards store powerType 'Utility' so the builder's
 * Utility tab claims them; usage stays for display.
 */
export function cardToHomebrewEntry(card: PowerCard): Record<string, unknown> {
  const fields: Record<string, string> = {};
  const put = (k: string, v: string | undefined) => { if (v && v.trim()) fields[k] = v.trim(); };
  put('Target', card.target);
  put('Attack', card.attack);
  put('Hit', card.hit);
  put('Miss', card.miss);
  put('Effect', card.effect);
  put('Trigger', card.trigger);
  put('Requirement', card.requirement);
  // The key the card came from, or the plain "Sustain" — NOT "Sustain Minor",
  // which would invent a minor action for a power whose data never named one
  // (0.8.314 review).
  put(card.sustainLabel || 'Sustain', card.sustain);
  put('Special', card.special);
  put('Prerequisite', card.prerequisite);
  // Secondary/tertiary sections round-trip under their ORIGINAL keys
  // (leading spaces intact) so cardFromEntry rebuilds them identically.
  // Hidden lines are the user's "doesn't apply to me" choice — they don't
  // export either. Rider lines are THIS character's gear/feat math, not
  // the power's rules — a homebrew power must stay character-neutral.
  for (const ln of card.extraLines ?? []) { if (!ln.hidden && !ln.rider) put(ln.key, ln.text); }

  const isUtility = card.usage === 'Utility' || (card.powerType ?? '').toLowerCase() === 'utility';
  return {
    name: card.name || 'Unnamed Power',
    category: 'power',
    level: card.level ?? null,
    tier: card.level != null ? (card.level >= 21 ? 'epic' : card.level >= 11 ? 'paragon' : 'heroic') : null,
    keywords: card.keywords ?? [],
    actionType: card.actionType ?? null,
    // 'Utility' is a power TYPE, not a usage — utility cards keep usage null
    // (the builder's Utility tab filters by powerType).
    powerUsage: card.usage && card.usage !== 'Utility' ? card.usage : null,
    powerType: isUtility ? 'Utility' : (card.powerType ?? 'Attack'),
    attackType: card.attackType ?? null,
    className: card.className ?? null,
    displayText: card.typeLine ?? null,
    magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
    shortDescription: null,
    printPrereqs: card.prerequisite ?? null,
    flavor: card.flavor ?? null,
    fields,
    description: '',
    rulesText: null,
  };
}

// ── Higher-level scaling text ────────────────────────────────────────────
// 4e power text embeds level-scaling as either a trailing clause ("Increase
// damage to 2d6 … at 21st level.") or a "Level N:" prefixed line. For a
// low-level one-shot these just confuse new players — the studio can hide
// them. We remove whole sentences that carry a level-scaling clause.

/** Matches the "at Nst/Nth level" (optionally "…and Mth level") scaling clause. */
const LEVEL_CLAUSE = /\bat (\d+)(?:st|nd|rd|th)(?:\s+and\s+\d+(?:st|nd|rd|th))?\s+levels?\b/i;
/** Matches a "Level N:" / "Level N." sentence prefix (standalone scaling line). */
const LEVEL_PREFIX = /^\s*Level\s+(\d+)\s*[:.]\s*/i;

/** Digit-insensitive token set for sentence similarity — "2 + Int modifier
 *  force damage" and "5 + Int modifier force damage" must compare equal. */
function levelTokens(s: string): Set<string> {
  return new Set(
    s.toLowerCase().replace(/\d+/g, '#').split(/[^a-z#]+/).filter(w => w.length > 1 || w === '#'),
  );
}

/** Remove higher-level scaling sentences from a mechanical text field.
 *
 *  Without a character level, every scaling sentence is dropped (base text
 *  stands — the low-level one-shot case). With one, the field shows the
 *  text AS IT READS AT THAT LEVEL: the highest applicable "Level N:" line
 *  replaces the base sentence it restates, higher tiers drop, and "at Nth
 *  level" clauses that already apply stay (a level-21 wizard's
 *  Magic Missile hid the 5-damage line and showed the level-1 text).
 *  Returns undefined when nothing survives (so the field hides entirely). */
export function stripLeveledText(text?: string, charLevel?: number | null): string | undefined {
  if (!text) return text;
  // Split into sentences, keeping each period attached (4e text often omits
  // the space after a period: "…damage.Level 11: …").
  const pieces = text.split(SPLIT_AFTER_DOT_ANY_SPACE).map(p => p.trim()).filter(Boolean);
  type Piece = { s: string; kind: 'base' | 'prefix' | 'clause'; n: number };
  const parsed: Piece[] = pieces.map(s => {
    const pm = s.match(LEVEL_PREFIX);
    if (pm) return { s, kind: 'prefix', n: Number(pm[1]) };
    const cm = s.match(LEVEL_CLAUSE);
    if (cm) return { s, kind: 'clause', n: Number(cm[1]) };
    return { s, kind: 'base', n: 0 };
  });

  let kept: string[];
  const lvl = charLevel ?? null;
  if (lvl == null) {
    kept = parsed.filter(p => p.kind === 'base').map(p => p.s);
  } else {
    const applicable = parsed.filter(p => p.kind === 'prefix' && p.n <= lvl);
    const best = applicable.length
      ? applicable.reduce((a, b) => (b.n > a.n ? b : a))
      : null;
    const replacement = best ? best.s.replace(LEVEL_PREFIX, '').trim() : null;
    // The Level line restates one base sentence (usually the damage line).
    // Find it by digit-insensitive similarity rather than position — "Hit:
    // 1d8 damage. The target is slowed. Level 21: 2d8 damage." must swap
    // the damage sentence, not the slow.
    let replaceIdx = -1;
    if (replacement) {
      const rt = levelTokens(replacement);
      let bestScore = 0;
      parsed.forEach((p, i) => {
        if (p.kind !== 'base' || rt.size === 0) return;
        const bt = levelTokens(p.s);
        let hits = 0;
        for (const w of rt) if (bt.has(w)) hits++;
        const score = hits / rt.size;
        if (score > bestScore) { bestScore = score; replaceIdx = i; }
      });
      if (bestScore < 0.5) replaceIdx = -1;
    }
    kept = [];
    let inserted = false;
    for (let i = 0; i < parsed.length; i++) {
      const p = parsed[i];
      if (p.kind === 'base') {
        if (i === replaceIdx && replacement) { kept.push(replacement); inserted = true; }
        else kept.push(p.s);
      } else if (p.kind === 'clause') {
        // An already-earned bump ("Increase damage to 2d8 at 21st level")
        // is a live rule for this character, not clutter — keep it.
        if (p.n <= lvl) kept.push(p.s);
      } else if (p.kind === 'prefix' && replacement && !inserted && replaceIdx === -1) {
        // No base sentence matched — show the applicable text where the
        // Level block sat instead of dropping it.
        if (p === best) { kept.push(replacement); inserted = true; }
      }
    }
  }
  const out = kept.join(' ').replace(/\s+/g, ' ').trim();
  return out.length ? out : undefined;
}

/** A copy of the card with level-scaling text resolved for `charLevel` (or
 *  stripped to base text without one) in every mechanical field
 *  (hit/effect/miss/special/sustain). Flavor and metadata are untouched. */
export function stripCardLevels(card: PowerCard, charLevel?: number | null): PowerCard {
  // Separate "Level N" FIELD lines: without a character level all drop;
  // with one, the highest applicable line stays (labeled, so it reads as
  // the earned tier) and the rest drop.
  const lvl = charLevel ?? null;
  const fieldLevel = (label: string): number | null => {
    const m = label.match(/^Level\s+(\d+)$/i);
    return m ? Number(m[1]) : null;
  };
  const levelFieldNs = (card.extraLines ?? [])
    .map(ln => fieldLevel(ln.label))
    .filter((n): n is number => n != null && lvl != null && n <= lvl);
  const keepN = levelFieldNs.length ? Math.max(...levelFieldNs) : null;
  return {
    ...card,
    hit: stripLeveledText(card.hit, lvl),
    effect: stripLeveledText(card.effect, lvl),
    miss: stripLeveledText(card.miss, lvl),
    special: stripLeveledText(card.special, lvl),
    sustain: stripLeveledText(card.sustain, lvl),
    extraLines: card.extraLines
      ?.filter(ln => { const n = fieldLevel(ln.label); return n == null || n === keepN; })
      .map(ln => ({ ...ln, text: stripLeveledText(ln.text, lvl) ?? '' }))
      .filter(ln => ln.text.length > 0 || !!ln.header),
  };
}

/** Field keys that are metadata, not card stat lines. */
const NON_LINE_KEYS = new Set([
  'Class', 'Level', 'Display', 'Keywords', 'Power Type', 'Action Type',
  'Attack Type', 'Power Usage', 'Tier', 'Short Description', 'Source',
  'SourceBook', 'Name', 'ID', 'Flavor Text',
]);

/** Collect stat lines beyond the fixed card fields, in book order.
 *
 * CB data conventions (observed): multi-attack powers use 'Primary Target' /
 * 'Primary Attack' for the first attack (mapped into the card's main
 * target/attack), and mark continuation-section keys with a LEADING SPACE —
 * ' Secondary Attack', ' Tertiary Target', and a second ' Hit' / ' Miss'
 * belonging to the later attack. JSONB storage loses original key order, so
 * we reconstruct the canonical stat-block order; anything unrecognized
 * (Aftereffect, Failed Saving Throw, …) is appended rather than dropped.
 */
/**
 * 0.8.332 (TmFJ5riJWXqk6sS4dAWU — the Mage's Spellbook on the printed sheet): a field whose value is a `<table>`
 * grid — tab-separated cells, one row per line, the compendium's only table — printed as its raw markup
 * ("<table>Level Encounter Daily Utility 1 1 1 0 …</table>"). Read as a grid: the first row names the columns, and each
 * row after it is said as "<first cell>: <the rest>" — "Encounter / Daily / Utility by level: 1: 1/1/0; 2: 1/1/1; …".
 * A value that is not such a grid comes back untouched.
 */
export function gridTableText(value: string): string {
  const m = /^\s*<table>([\s\S]*?)<\/table>\s*$/i.exec(value);
  if (!m) return value;
  const rows = m[1].split(/\r\n?|\n/).map(r => r.trim()).filter(Boolean)
    .map(r => r.split(/\t+|\s{2,}/).map(c => c.trim()).filter(Boolean));
  if (rows.length < 2) return m[1].replace(/\s+/g, ' ').trim();
  const [head, ...body] = rows;
  const cols = head.slice(1).join(' / ');
  const lines = body.map(r => `${r[0]}: ${r.slice(1).join('/')}`);
  return `${cols} by ${head[0].toLowerCase()}: ${lines.join('; ')}`;
}

export function collectExtraLines(f: Record<string, string>, consumed: Set<string>): PowerCard['extraLines'] {
  const out: NonNullable<PowerCard['extraLines']> = [];
  const used = new Set<string>(consumed);
  // Augmentable psionic powers fold the augmented version into the SAME
  // entry: an 'Augment' field carries the point cost and the leading-space
  // keys are that version's overridden lines ("Brutal Barrage is still
  // pretty low readability" — unlabeled duplicate Attack/Hit rows).
  const augment = (f['Augment'] ?? '').trim();
  if (augment) used.add('Augment');
  const labelFor = (key: string) =>
    augment && key.startsWith(' ') ? `${key.trim()} (Augment ${augment})` : key.trim();
  const take = (key: string, label?: string) => {
    if (used.has(key)) return;
    const v = f[key];
    if (v && v.trim()) {
      out.push({ key, label: label ?? labelFor(key), text: gridTableText(v.trim()) });
      used.add(key);
    }
  };
  // Callers that render these as fixed fields have already consumed them;
  // for callers that don't (the sheet card), they lead the extra block —
  // the book prints Prerequisite/Requirement ABOVE the effect, never below.
  take('Prerequisite');
  take('Prerequisites', 'Prerequisite');
  take('Requirement');
  take('Trigger');
  if (augment) {
    // Migrated shape (048): explicit "X (Augment N)" keys, one block per
    // augment number in ascending order — the flattened leading-space form
    // collapsed multi-augment powers (Wave of Fatigue's Augment 1 labeled
    // 2, Impetuous Ruin's Augment 1 lost). Each block opens with
    // an "Augment N" section band and its lines drop the suffix — the
    // repeated "(Augment 2)" notes read as noise, and range keys (Close/
    // Area/Ranged) weren't in the canonical order so "Close: burst 1"
    // sank to the bottom of the section.
    const AUGMENT_PARTS = ['Close', 'Area', 'Ranged', 'Melee', 'Attack Type', 'Target',
      'Attack', 'Hit', 'Miss', 'Effect', 'Requirement', 'Special'];
    for (const n of augment.split(/,\s*/).filter(Boolean)) {
      const hasAny = AUGMENT_PARTS.some(part => {
        const k = `${part} (Augment ${n})`;
        return !used.has(k) && f[k]?.trim();
      });
      if (hasAny) {
        out.push({ key: `augment-${n}-header`, label: `Augment ${n}`, text: '', header: true });
      }
      for (const part of AUGMENT_PARTS) {
        take(`${part} (Augment ${n})`, part);
      }
    }
    // Legacy flattened shape (unmigrated/homebrew imports): leading-space
    // override lines labeled with the (single) augment number.
    for (const part of ['Attack Type', 'Target', 'Attack', 'Hit', 'Miss', 'Effect']) {
      take(` ${part}`);
    }
  } else {
    // Tier blocks in BOOK order: each tier's Target/Attack is followed by
    // ITS OWN Hit/Effect (keyed by indent depth: one space = secondary,
    // two = tertiary) before the next tier begins. Taking both tiers'
    // attacks first put "Tertiary Attack" ahead of the secondary Hit
    // (Spinning Razor Strike read out of order).
    const tiers = [
      { section: 'Secondary', pad: ' ' },
      { section: 'Tertiary', pad: '  ' },
    ];
    for (const { section, pad } of tiers) {
      const hasTier = Object.keys(f).some(k => k.trim().startsWith(section));
      // A line that introduces this attack ("You can make the following secondary attack as a free action") goes
      // right before it. Specter of Doubt keeps that line under "Each Failed Saving Throw" and Feast of
      // Destruction under "Sustain Standard"; both sorted after the attack they introduce, so the card ended on
      // "the following secondary attack" with nothing following it (tJ5w8K3pmwH4uXucoe3B).
      if (hasTier) {
        const leadIn = new RegExp(`\\bfollowing ${section.toLowerCase()} attack`, 'i');
        for (const [k, v] of Object.entries(f)) {
          if (!used.has(k) && !NON_LINE_KEYS.has(k.trim()) && typeof v === 'string' && leadIn.test(v)) take(k);
        }
      }
      take(` ${section} Attack Type`);
      take(`${section} Attack Type`);
      take(` ${section} Target`);
      take(`${section} Target`);
      if (section === 'Secondary') {
        // Some multi-attack powers key the secondary attack's RANGE line
        // by its own text — Tsunami Throw carries ' Close burst 1':
        // 'centered on the primary target'. Book order puts it with the
        // secondary attack, not dumped at the card's bottom.
        for (const k of Object.keys(f)) {
          if (/^ (Close|Area|Melee|Ranged|Personal)\b/i.test(k)) take(k);
        }
      }
      take(` ${section} Attack`);
      take(`${section} Attack`);
      // 0.8.367 (RITQlUX3): a tier whose attack line is a plain indented "Attack" (Chain Lightning's
      // secondary, Divine Intervention's) printed it AFTER its own Hit — the indented Attack was only picked up by
      // the follow-up block below. The tier's Attack goes before its Hit.
      if (hasTier) take(`${pad}Attack`, 'Attack');
      take(` ${section} Hit`);
      take(`${section} Hit`);
      // The tier's own hit/miss/effect ride indent-depth keys — but only
      // when this tier exists: stance-attack powers (no Secondary fields)
      // keep their whole ' '-block for the follow-up handler below.
      if (hasTier) {
        take(`${pad}Hit`, 'Hit');
        take(`${pad}Miss`, 'Miss');
        take(`${pad}Effect`, 'Effect');
      }
    }
    // A bare leading-space block is a follow-up attack of its OWN — monk
    // stance attacks (Whirling Mantis Step: Effect sets the stance, the
    // spaced keys are the attack the stance grants). Take the whole block
    // in book order: before this, only ' Hit'/' Miss' were pulled, so the
    // card showed an orphaned Hit with its Attack/Target dumped at the
    // bottom in JSONB-random order ("stance attacks that aren't
    // actually described… stuff presented in the wrong order").
    for (const part of ['Attack Type', 'Requirement', 'Target', 'Attack']) {
      take(` ${part}`, part);
    }
    take(' Hit', 'Hit');
    take(' Miss', 'Miss');
    take(' Effect', 'Effect');
  }
  // Known tail lines in book order, then everything else — never silently
  // dropped (JSONB lost the original key order, so this is reconstruction).
  for (const key of ['Aftereffect', 'Failed Saving Throw', 'Sustain', 'Sustain Minor', 'Sustain Standard', 'Special']) {
    take(key);
  }
  for (const [key, v] of Object.entries(f)) {
    if (used.has(key) || NON_LINE_KEYS.has(key.trim())) continue;
    // 0.8.351 (P-PRINT2): the catch-all reads the grid too. The Mage's Spellbook power's one field ('Spellbook') is
    // no known line, so it came through here and the MM3 block printed "Spellbook: <table>Level Encounter …</table>"
    // — the 0.8.332 fix sat in `take()` only.
    if (v && String(v).trim()) out.push({ key, label: labelFor(key), text: gridTableText(String(v).trim()) });
  }
  return out.length > 0 ? out : undefined;
}

// 0.8.367 (RITQlUX3): the book order of a power's lines lives in shared, so the server's entry page reads it too.
import { bookOrderKind, inBookOrder, storedLineOrder, withStoredOrder } from '@heroic4e/shared/rules/powerLineOrder.js';
export { bookOrderKind, inBookOrder, withStoredOrder, type BookOrderKind } from '@heroic4e/shared/rules/powerLineOrder.js';
const hasLine = (f: Record<string, string>, k: string) => typeof f[k] === 'string' && f[k].trim().length > 0;

/** Ordered, labeled stat lines for a power's full fields block — entry
 *  pages use this instead of alphabetical key order, which sorted the
 *  leading-space keys FIRST and unlabeled (a user's readability report). */
export function orderedPowerStatLines(f: Record<string, string>): Array<{ key: string; label: string; text: string }> {
  const out: Array<{ key: string; label: string; text: string }> = [];
  const consumed = new Set<string>();
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      if (f[k] && f[k].trim()) {
        out.push({ key: k, label: k.trim(), text: f[k].trim() });
        consumed.add(k);
        return;
      }
    }
  };
  pick('Prerequisite', 'Prerequisites');
  pick('Requirement');
  pick('Trigger');
  pick('Target', 'Targets', 'Primary Target');
  pick('Attack', 'Primary Attack');
  pick('Hit');
  pick('Miss');
  pick('Effect');
  for (const ln of collectExtraLines(f, consumed) ?? []) out.push(ln);
  return inBookOrder(out, f);
}

/**
 * The slot cards (builder and sheet PowerCardV3, the studio card) draw fixed rows — target, attack, hit, miss,
 * effect — then the extra lines. For a power whose book order differs (see `inBookOrder`) this gives each row its
 * place: a map from row id ('target', 'attack', 'hit', 'miss', 'effect', or 'x:' + an extra line's key) to its
 * position, which the card applies as a CSS flex order. Undefined when the fixed layout is already the book's.
 */
export function slotBookOrder(
  f: Record<string, string>,
  slots: { target?: string | null; attack?: string | null },
  extraKeys: string[],
): Record<string, number> | undefined {
  if (!bookOrderKind(f) && !storedLineOrder(f)) return undefined;
  const rows: Array<{ key: string; id: string }> = [];
  const slot = (key: string | null | undefined, id: string) => { if (key && hasLine(f, key)) rows.push({ key, id }); };
  slot(slots.target, 'target');
  slot(slots.attack, 'attack');
  slot('Hit', 'hit');
  slot('Miss', 'miss');
  slot('Effect', 'effect');
  for (const k of extraKeys) rows.push({ key: k, id: `x:${k}` });
  const ordered = inBookOrder(rows, f);
  if (ordered === rows) return undefined;
  const pos: Record<string, number> = {};
  ordered.forEach((r, i) => { pos[r.id] = i + 1; });
  return pos;
}

/** Map a compendium power entry into a card. Reads the capitalised `fields`
 *  block (Hit/Attack/Targets/…) plus the flat top-level metadata. */
export function cardFromEntry(e: CompendiumEntryLike): PowerCard {
  const f = e.fields || {};
  const kw = e.keywords && e.keywords.length
    ? e.keywords
    : (f['Keywords'] ? f['Keywords'].split(',').map(s => s.trim()).filter(Boolean) : []);
  // Track which key each fixed field actually consumed — an unchosen variant
  // (a power with BOTH 'Sustain Minor' and 'Sustain Standard') falls through
  // to extraLines instead of vanishing.
  const consumed = new Set<string>();
  const pick = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      if (f[k] && f[k].trim()) { consumed.add(k); return f[k]; }
    }
    return undefined;
  };
  const requirement = pick('Requirement');
  const trigger = pick('Trigger');
  const prerequisite = pick('Prerequisite');
  const target = pick('Target', 'Targets', 'Primary Target');
  const attack = pick('Attack', 'Primary Attack');
  const hit = pick('Hit');
  const miss = pick('Miss');
  const effect = pick('Effect');
  // The Sustain family: the KEY carries the action ("Sustain Minor"), and
  // dropping it printed every sustained power as a bare "Sustain:" (
  // tVLRhmQCfNSO71EWf1Qj). Any "Sustain <action>" key the data prints is
  // taken, in the order the fields arrive, so a Move or Free variant needs no
  // new entry here.
  // Prefer the LABELLED key over a bare "Sustain" when a card carries both —
  // the labelled one is the one that says what the sustain costs, and picking
  // "Sustain" first left the labelled field to fall through to extraLines and
  // print the same text twice (0.8.314 review).
  const sustainKeys = ['Sustain Minor', 'Sustain Standard', 'Sustain Move', 'Sustain Free', 'Sustain'];
  const sustainKey = sustainKeys.find(k => f[k] && f[k].trim())
    ?? Object.keys(f).find(k => /^sustain(\s|$)/i.test(k) && f[k] && f[k].trim());
  // A sustain that introduces a secondary attack (Feast of Destruction) is printed with that attack, in the
  // extra lines, so the attack follows it (see collectExtraLines).
  const sustainLeadsIn = !!sustainKey && /\bfollowing (secondary|tertiary) attack/i.test(f[sustainKey] ?? '');
  const sustain = sustainKey && !sustainLeadsIn ? pick(sustainKey) : undefined;
  const sustainLabel = sustainKey && sustainKey !== 'Sustain' ? sustainKey : undefined;
  // A bare "Sustain" ALONGSIDE a labelled one is the same instruction with
  // its action left off, so it is consumed rather than printed a second time
  // in the extra stat lines. Two LABELLED variants (Minor + Standard) are
  // two different costs and keep the documented fallthrough — the unchosen
  // one still prints under its own key.
  if (sustainLabel && f['Sustain'] && f['Sustain'].trim()) consumed.add('Sustain');
  const special = pick('Special');
  const extraLines = collectExtraLines(f, consumed);
  const targetKey = ['Target', 'Targets', 'Primary Target'].find(k => consumed.has(k)) ?? null;
  const attackKey = ['Attack', 'Primary Attack'].find(k => consumed.has(k)) ?? null;
  const order = bookOrderSlots(withStoredOrder(f, e.fieldOrder), { target: targetKey, attack: attackKey }, extraLines);
  return {
    id: newCardId(),
    name: e.name || 'Unnamed Power',
    typeLine: f['Display'] || undefined,
    level: e.level ?? (f['Level'] ? Number(f['Level']) : null),
    usage: normUsage(e.powerUsage || f['Power Usage']),
    powerType: e.powerType || f['Power Type'] || undefined,
    className: e.className || undefined,
    keywords: kw,
    actionType: e.actionType || f['Action Type'] || undefined,
    // Range precedence: the bare top-level attackType ("Ranged") must never
    // shadow the full string ("Ranged 5") from detail/fields — tracker report
    // "Power cards lose ranged value in builder".
    attackType: e.attackTypeDetail || f['Attack Type'] || e.attackType || undefined,
    requirement,
    trigger,
    prerequisite,
    // Multi-attack powers label the first attack 'Primary Target'/'Primary
    // Attack' — without the fallbacks their cards had NO target or attack
    // line at all (Force Orb).
    target,
    attack,
    hit,
    miss,
    effect,
    sustain,
    ...(sustainLabel ? { sustainLabel } : {}),
    special,
    extraLines,
    ...(order.bodyOrder ? { bodyOrder: order.bodyOrder } : {}),
    ...(order.targetLabel ? { targetLabel: order.targetLabel } : {}),
    flavor: e.flavor || undefined,
    sourceBook: e.sourceBook || undefined,
  };
}

/** The two card props every slot card takes from the book order: `bodyOrder` (see `slotBookOrder`) and the
 *  target line's label ("Primary Target" where the book prints it). Spread into a PowerCardV3 data object. */
export function bookOrderSlots(
  f: Record<string, string>,
  slots: { target?: string | null; attack?: string | null },
  extraLines: Array<{ key: string }> | null | undefined,
): { bodyOrder: Record<string, number> | null; targetLabel: string | null } {
  return {
    bodyOrder: slotBookOrder(f, slots, (extraLines ?? []).map(l => l.key)) ?? null,
    targetLabel: slots.target === 'Primary Target' && hasLine(f, 'Primary Target') ? 'Primary Target' : null,
  };
}
