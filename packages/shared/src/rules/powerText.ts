/**
 * Inline math annotation for power RULES TEXT (tracker ZCBJn9ws).
 *
 * Attack and damage lines get full workups from powerMath; everything else
 * ("regains 10 + one-half your level hit points", "+ your Wisdom modifier
 * to the next roll") stayed book-text. This annotates those phrases with
 * the character's actual numbers.
 *
 * Deliberately display-only and additive: the book text is never replaced,
 * the computed value is APPENDED in parentheses — "10 + one-half your
 * level (17)". Fail-closed: unrecognized phrasing stays untouched, and a
 * phrase already followed by a parenthesized number is left alone (don't
 * double-annotate homebrew that hand-wrote its numbers).
 */

import { guarded, notBehind } from './lookbehindFree.js';

export interface PowerTextMathContext {
  level: number;
  /** FINAL ability modifiers (post-racial, post-level). */
  abilityMods: Record<'Str' | 'Con' | 'Dex' | 'Int' | 'Wis' | 'Cha', number>;
  /** Healing surge value, when known. */
  surgeValue?: number | null;
}

const ABILITY_ABBR: Record<string, 'Str' | 'Con' | 'Dex' | 'Int' | 'Wis' | 'Cha'> = {
  strength: 'Str', constitution: 'Con', dexterity: 'Dex',
  intelligence: 'Int', wisdom: 'Wis', charisma: 'Cha',
};

const ABILITY_NAMES = 'Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma';

/** "already annotated" guard: the phrase is directly followed by "(…num…)". */
const NOT_ALREADY = String.raw`(?!\s*\([+\-−]?\d)`;

// Each rule matches one phrase family and computes its value. Rules run in
// order; combined "N + …" forms come before their bare fallbacks so the
// bare rule never fires inside an already-annotated combined match.
interface Rule {
  re: RegExp;
  value: (m: RegExpExecArray, ctx: PowerTextMathContext) => number | null;
  /** 'total' renders "(17)", 'signed' renders "(+4)"/"(−1)". */
  style: 'total' | 'signed';
}

const HALF_LEVEL = String.raw`(?:one-half|one half|half|1\/2)\s+(?:of\s+)?your\s+level`;
const ABILITY_MOD = String.raw`your\s+(${ABILITY_NAMES})\s+modifier`;
const SURGE_VALUE = String.raw`your\s+healing\s+surge\s+value`;
/** A flat number, never the tail of a dice term: "1d6 + your Charisma
 *  modifier" must not read as "6 + your Charisma modifier" (Pacifist Healer
 *  showed "(10)" for a +4 Charisma). A dice term falls through
 *  to the bare-modifier rule, which annotates the modifier alone.
 *  0.8.351 (O-OPS-B, Safari 16.0–16.3): was `(?<![\dd])(\d+)`; the "not after a digit or d" lookbehind is
 *  `NOT_AFTER_DIE`, a test the rules below carry (Safari before 16.4 cannot parse a lookbehind). */
const FLAT_NUMBER = String.raw`(\d+)`;
const NOT_AFTER_DIE = notBehind(/[\dd]$/i, 1);

const RULES: Rule[] = [
  // "10 + one-half your level"
  {
    re: guarded(new RegExp(String.raw`${FLAT_NUMBER}\s*\+\s*${HALF_LEVEL}${NOT_ALREADY}`, 'gi'), NOT_AFTER_DIE),
    value: (m, ctx) => Number(m[1]) + Math.floor(ctx.level / 2),
    style: 'total',
  },
  // "one-half your level"
  {
    re: new RegExp(`${HALF_LEVEL}${NOT_ALREADY}`, 'gi'),
    value: (_m, ctx) => Math.floor(ctx.level / 2),
    style: 'total',
  },
  // "5 + your Wisdom modifier"
  {
    re: guarded(new RegExp(String.raw`${FLAT_NUMBER}\s*\+\s*${ABILITY_MOD}${NOT_ALREADY}`, 'gi'), NOT_AFTER_DIE),
    value: (m, ctx) => {
      const mod = ctx.abilityMods[ABILITY_ABBR[m[2].toLowerCase()]];
      return mod === undefined ? null : Number(m[1]) + mod;
    },
    style: 'total',
  },
  // "twice your Strength modifier"
  {
    re: new RegExp(String.raw`twice\s+${ABILITY_MOD}${NOT_ALREADY}`, 'gi'),
    value: (m, ctx) => {
      const mod = ctx.abilityMods[ABILITY_ABBR[m[1].toLowerCase()]];
      return mod === undefined ? null : mod * 2;
    },
    style: 'total',
  },
  // "your Wisdom modifier" (bare — signed, it's almost always a bonus)
  {
    re: new RegExp(`${ABILITY_MOD}${NOT_ALREADY}`, 'gi'),
    value: (m, ctx) => {
      const mod = ctx.abilityMods[ABILITY_ABBR[m[1].toLowerCase()]];
      return mod === undefined ? null : mod;
    },
    style: 'signed',
  },
  // "10 + your healing surge value" / bare "your healing surge value"
  {
    re: guarded(new RegExp(String.raw`${FLAT_NUMBER}\s*\+\s*${SURGE_VALUE}${NOT_ALREADY}`, 'gi'), NOT_AFTER_DIE),
    value: (m, ctx) => (ctx.surgeValue == null ? null : Number(m[1]) + ctx.surgeValue),
    style: 'total',
  },
  {
    re: new RegExp(`${SURGE_VALUE}${NOT_ALREADY}`, 'gi'),
    value: (_m, ctx) => (ctx.surgeValue == null ? null : ctx.surgeValue),
    style: 'total',
  },
];

function fmt(n: number, style: 'total' | 'signed'): string {
  if (style === 'signed') return n >= 0 ? `(+${n})` : `(−${Math.abs(n)})`;
  return `(${n})`;
}

/**
 * Append computed values after recognized math phrases. Returns the input
 * unchanged when nothing matches (or ctx can't supply a value).
 */
export function annotatePowerText(text: string, ctx: PowerTextMathContext): string {
  if (!text) return text;
  let out = text;
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    out = out.replace(rule.re, (match, ...rest) => {
      // Rebuild an exec-style array for the value fn (replace gives groups
      // as leading rest args; the last two are offset + full string).
      const groups = rest.slice(0, -2) as string[];
      const m = [match, ...groups] as unknown as RegExpExecArray;
      const v = rule.value(m, ctx);
      if (v === null || Number.isNaN(v)) return match;
      return `${match} ${fmt(v, rule.style)}`;
    });
  }
  return out;
}
