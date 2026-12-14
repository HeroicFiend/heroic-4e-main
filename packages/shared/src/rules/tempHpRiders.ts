/**
 * Temporary hit points a power's Hit or Effect line gives (0.8.347, a user's table — wFuGRZ1YbbocHOM0tLNW).
 *
 * The campaign table applied the damage half of a card and left every "gains temporary hit points" clause to the
 * players: Strike of Hope's ally never got them, a warlock's Vampiric Embrace never fed its caster. This reads the
 * corpus's phrasings into grants the table can land on tokens:
 *
 *   "you gain 5 temporary hit points"                                       → self, 5
 *   "you gain temporary hit points equal to your Charisma modifier"         → self, Cha modifier
 *   "One ally within 5 squares of you gains temporary hit points equal to your Charisma modifier. If the ally is
 *    bloodied, the temporary hit points increase by 5."                     → one ally, within 5, +5 when bloodied
 *   "you and each ally within 3 squares of you gain 5 temporary hit points" → the caster and every ally within 3
 *   "the target gains temporary hit points equal to 5 + your Wisdom modifier" → the card's target (a utility on an ally)
 *
 * FAIL CLOSED, like hitEffects: an amount that cannot be put in numbers ("temporary hit points equal to the damage
 * dealt") comes back with `amount: null` so the table can say so instead of guessing. A "Level N:" scaling sentence
 * counts only at or above that level.
 */

import { afterChar, LookbehindFree, notBehind } from './lookbehindFree.js';

export type TempHpRecipient = 'self' | 'ally' | 'allies' | 'selfAndAlly' | 'selfAndAllies' | 'target';

export interface TempHpGrant {
  who: TempHpRecipient;
  /** The number, or null when the phrase could not be reduced to one. */
  amount: number | null;
  /** The clause's own words for the amount ("your Charisma modifier"). */
  amountText: string;
  /** "within N squares" — null when the clause names no distance. */
  range: number | null;
  /** "If the ally is bloodied, the temporary hit points increase by N." */
  bloodiedBonus: number;
  /** 0.8.354 (Sacred Flame): "one ally … chooses EITHER TO MAKE A SAVING THROW OR to gain temporary hit points …" — the
   *  temporary hit points are one of two things the ally may take, so they are never landed without the pick. */
  orSave?: boolean;
  /** The matched clause (audit trail / toast). */
  text: string;
}

export interface TempHpContext {
  level: number;
  /** Ability scores keyed by full name ("Charisma") or three-letter key ("Cha"). */
  abilities?: Record<string, number>;
}

const ABILITY_SHORT: Record<string, string> = {
  strength: 'Str', constitution: 'Con', dexterity: 'Dex', intelligence: 'Int', wisdom: 'Wis', charisma: 'Cha',
};

function abilityModifier(ctx: TempHpContext, nameLower: string): number | null {
  const short = ABILITY_SHORT[nameLower];
  if (!short) return null;
  const ab = ctx.abilities ?? {};
  const full = nameLower.charAt(0).toUpperCase() + nameLower.slice(1);
  const score = ab[full] ?? ab[short] ?? ab[short.toLowerCase()] ?? ab[nameLower];
  if (typeof score !== 'number') return null;
  return Math.floor((score - 10) / 2);
}

/** "5" / "your Charisma modifier" / "5 + your Constitution modifier" / "one-half your level" / "your level" → a number,
 *  or null when the words are not one of those shapes. */
export function tempHpAmount(phrase: string, ctx: TempHpContext): number | null {
  const s = phrase.trim().toLowerCase().replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').replace(/\.$/, '');
  // 0.8.354 (25U2YC6U — Sacred Flame: "your Charisma modifier + one–half your level", printed with an en
  // dash): a sum of the shapes below, each term read on its own; one term that is none of them and the sum is not a
  // number (null — the table says so).
  if (s.includes(' + ')) {
    let sum = 0;
    for (const term of s.split(' + ')) {
      const n = tempHpAmount(term, ctx);
      if (n == null) return null;
      sum += n;
    }
    return sum;
  }
  let m = s.match(/^(\d+)$/);
  if (m) return parseInt(m[1], 10);
  m = s.match(/^(?:(\d+) \+ )?your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier(?: \+ (\d+))?$/);
  if (m) {
    const mod = abilityModifier(ctx, m[2]);
    if (mod == null) return null;
    return (m[1] ? parseInt(m[1], 10) : 0) + mod + (m[3] ? parseInt(m[3], 10) : 0);
  }
  m = s.match(/^(?:(\d+) \+ )?(?:one-half|half) your level$/);
  if (m) return (m[1] ? parseInt(m[1], 10) : 0) + Math.floor(ctx.level / 2);
  m = s.match(/^(?:(\d+) \+ )?your level$/);
  if (m) return (m[1] ? parseInt(m[1], 10) : 0) + ctx.level;
  return null;
}

const SUBJECT_RE = /^(?:(?:if|when|on|also|in addition|and)\b[^,]*,\s*)*(you and (?:each|all|every) all(?:y|ies)|you and (?:one|an) ally|you or (?:one|an) ally|(?:each|all|every) all(?:y|ies)|(?:one|an) ally|(?:the|each) target|you)\b/i;

function recipientOf(subject: string): TempHpRecipient | null {
  const s = subject.toLowerCase();
  if (/^you and (?:each|all|every)/.test(s)) return 'selfAndAllies';
  if (/^you (?:and|or) (?:one|an) ally/.test(s)) return 'selfAndAlly';
  if (/^(?:each|all|every)/.test(s)) return 'allies';
  if (/^(?:one|an) ally/.test(s)) return 'ally';
  if (/target/.test(s)) return 'target';
  if (s === 'you') return 'self';
  return null;
}

/** Split a line into clauses: sentences, plus "…, and you gain…" / "… and the target gains…" joins. "You and each
 *  ally …" is one joint subject, never a join. */
function clausesOf(text: string): string[] {
  return text
    .replace(/\r/g, ' ')
    .split(CLAUSE_SPLIT)
    .map(s => s.trim())
    .filter(Boolean);
}
/** 0.8.351 (O-OPS-B, Safari 16.0–16.3): was one regex, `(?<=[.;])\s+|\n|\t|,\s+and\s+(?=…)|(?<!\byou)\s+and\s+(?=…)`
 *  with /i; its two lookbehinds are tests now, the alternatives tried in the same order. */
const CLAUSE_SPLIT = new LookbehindFree([
  [/\s+/i, afterChar(/[.;]/)],
  [/\n/i],
  [/\t/i],
  [/,\s+and\s+(?=(?:you|one ally|an ally|each ally|all allies|every ally|the target|each target)\b)/i],
  [/\s+and\s+(?=(?:you|the target|each target)\b)/i, notBehind(/\byou$/i, 4)],
]);

/** The temporary-hit-point grants a Hit or Effect line states, in the order written. */
export function parseTempHpGrants(text: string | null | undefined, ctx: TempHpContext): TempHpGrant[] {
  if (!text || !/temporary hit point/i.test(text)) return [];
  const out: TempHpGrant[] = [];
  const bloodied = text.match(/if the (?:ally|target|creature) is bloodied, (?:the|these|those|its|their) temporary hit points increase by (\d+)/i);
  const bloodiedBonus = bloodied ? parseInt(bloodied[1], 10) : 0;
  let levelGate = 0;
  for (const raw of clausesOf(text)) {
    let clause = raw;
    const lvl = clause.match(/^level (\d+):\s*/i);
    if (lvl) { levelGate = parseInt(lvl[1], 10); clause = clause.slice(lvl[0].length); }
    if (levelGate > ctx.level) continue;
    if (!/temporary hit point/i.test(clause)) continue;
    // 0.8.363 (L7QZ06ei — Warforged Resolve): "You gain A NUMBER OF temporary hit points equal to 3 + one-half your
    // level and can make a saving throw …" (five powers print "a number of") was not read, so the card gave no temporary
    // hit points at the table and only its bloodied heal landed — as hit points.
    const amountMatch = clause.match(/\b(?:gains?|regains?)(?: a total of)?\s+(?:(\d+) temporary hit points?|(?:a number of )?temporary hit points? equal to ([^.;]+?))(?=\s*(?:[.,;]|$|\band\b|\buntil\b|\bthat\b))/i);
    if (!amountMatch) continue;
    const subject = clause.slice(0, amountMatch.index).trim().match(SUBJECT_RE)?.[1];
    const who = subject ? recipientOf(subject) : null;
    if (!who) continue;
    const amountText = amountMatch[1] ?? amountMatch[2] ?? '';
    const rangeMatch = clause.match(/within (\d+) squares?/i);
    out.push({
      who,
      amount: amountMatch[1] ? parseInt(amountMatch[1], 10) : tempHpAmount(amountMatch[2] ?? '', ctx),
      amountText: amountText.trim(),
      range: rangeMatch ? parseInt(rangeMatch[1], 10) : null,
      bloodiedBonus: who === 'self' ? 0 : bloodiedBonus,
      ...(/\bchooses? either to make a saving throw or to gain\b/i.test(clause) ? { orSave: true } : {}),
      text: clause,
    });
  }
  return out;
}
