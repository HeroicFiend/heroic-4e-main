/**
 * 0.8.367 (RITQlUX3 — Thundering Armor): THE PRIMARY TARGET THAT IS NOT ATTACKED.
 *
 * A card that prints a "Primary Target" with no attack of its own, an Effect for that creature, and then a Secondary
 * Target with the attack:
 *
 *   Primary Target: You or one ally in burst
 *   Effect: The primary target gains a +1 power bonus to AC until the end of your next turn. Make an attack.
 *     Secondary Target: One creature adjacent to the primary target in burst
 *     Attack: Intelligence vs. Fortitude
 *     Hit: 1d8 + Intelligence modifier thunder damage, and you push the secondary target 1 square …
 *
 * The compendium keys Thundering Armor's and Earth's Embrace's attack under the plain "Attack" / "Hit" keys, so the
 * compiler read them as the card's own attack against its own target: the delve attacked every enemy in the burst
 * (the seat passed no target line) and gave the +1 AC to each creature it attacked. The other cards of the kind print
 * the attack under the indented keys and were promoted as a lone stage, with their Effect applied AFTER the attack and
 * "the primary target" read as the creature attacked.
 *
 * The kind (the card prints "Primary Target", no "Primary Attack", a Secondary Target, and an attack that is not the
 * primary target's — the plain "Attack" with no "Secondary Attack" beside it, or only an indented one):
 *  - the attack is the secondary target's: the plain Attack / Hit / Miss become the stage the Effect hands off to, so
 *    `promoteLoneStage` makes it the card's attack against the SECONDARY target line;
 *  - an Effect sentence whose subject is "the primary target" is said of the creature the Primary Target line names
 *    ("You or one ally in burst" → "you or one ally within 10 squares of you"), which the grammar reads as a pick;
 *  - the Effect happens BEFORE the attack, as the book prints it (`effectBeforeAttack`: the compiled Effect list goes to
 *    `PowerDef.before`), so the AC bonus is on before any attack-triggered reaction is rolled.
 * What is not enforced is said: the secondary target's tie to the primary one ("adjacent to the primary target").
 */
import type { PcPowerInput } from '../compilePcPower.js';

const VS_DEFENSE = /\bvs\.?\s+(?:AC|Fortitude|Reflex|Will)\b/i;

/** The reach the Primary Target line measures in: the card's own burst, blast or range ("Close burst 10" → 10). */
function reachOf(rangeLine: string | null | undefined): number | null {
  const m = /\b(?:burst|blast|ranged|melee|reach|within)\s+(\d+)/i.exec(rangeLine ?? '');
  if (m) return parseInt(m[1], 10);
  return /\bmelee\b/i.test(rangeLine ?? '') ? 1 : null;
}

/** "The primary target" said as the creature the Primary Target line names, or null when the line is not one the
 *  grammar can pick ("One creature", a conjuration …). */
function subjectFor(primary: string, rangeLine: string | null | undefined): string | null {
  const t = primary.trim().replace(/\.$/, '');
  if (/^the triggering ally$/i.test(t)) return 'the triggering ally';
  if (/^you$/i.test(t)) return 'you';
  const n = reachOf(rangeLine);
  if (n == null) return null;
  if (/^you or (?:one|an) ally\b/i.test(t)) return `you or one ally within ${n} squares of you`;
  if (/^one (?:willing )?ally\b/i.test(t)) return `one ally within ${n} squares of you`;
  return null;
}

export interface UnattackedPrimaryTarget {
  input: PcPowerInput;
  /** The Effect is the book's first step: compiled into `PowerDef.before`. */
  effectBeforeAttack: true;
  notes: string[];
}

export function readUnattackedPrimaryTarget(p: PcPowerInput): UnattackedPrimaryTarget | null {
  const primary = p.primaryTargetLine?.trim();
  if (!primary || !p.secondaryTargetLine?.trim()) return null;
  let q: PcPowerInput = p;
  // Thundering Armor / Earth's Embrace: the plain Attack is the secondary target's when no Secondary Attack is printed.
  if (q.attackLine && !q.secondaryAttackLine && VS_DEFENSE.test(q.attackLine)) {
    q = {
      ...q,
      secondaryAttackLine: q.attackLine,
      secondaryHitLine: q.secondaryHitLine ?? q.hitLine ?? null,
      secondaryMissLine: q.secondaryMissLine ?? q.missLine ?? null,
      attackLine: null, hitLine: null, missLine: null,
    };
  }
  // The primary target is attacked after all (its own Attack beside a Secondary Attack): not this kind.
  if (q.attackLine || q.hitLine || !q.secondaryAttackLine) return null;
  const notes: string[] = [];
  const subject = subjectFor(primary, q.rangeLine ?? q.attackType);
  let effectLine = q.effectLine ?? null;
  if (effectLine && subject) {
    // Only a sentence that OPENS on "the primary target" is said again of its creature; a mention inside a sentence
    // ("you teleport yourself and the primary target") is left as printed.
    effectLine = effectLine.replace(/(^|[.!]\s+)The primary target\b/g, (_m, lead: string) => `${lead}${subject.charAt(0).toUpperCase()}${subject.slice(1)}`);
  }
  if (effectLine && /\bthe primary target\b/i.test(effectLine)) {
    notes.push(`the primary target (${primary}) is not the creature attacked — the Effect's lines about it land on the creature attacked; check them by hand`);
  }
  if (/\b(?:adjacent to|within \d+ squares? of) the primary target\b/i.test(q.secondaryTargetLine ?? '')) {
    notes.push(`the attack's target must be ${/adjacent/i.test(q.secondaryTargetLine ?? '') ? 'adjacent to' : 'near'} the primary target (${q.secondaryTargetLine!.trim()}) — pick it so`);
  }
  return { input: { ...q, effectLine }, effectBeforeAttack: true, notes };
}
