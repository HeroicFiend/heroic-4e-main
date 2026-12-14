/**
 * 0.8.353 (lane T-MONSTER-TRIG — tracker 9f8eAwcBLb0J1AOV6Jnr): a MONSTER's trigger head whose subject is the
 * monster itself and whose verb is its OWN attack — read with that subject, never as the monster being attacked.
 *
 *   "when the fell taint lasher makes an opportunity attack"  (Flowing Tendrils, free)   → attackMade, self, opportunity
 *   "the iron defender makes an opportunity attack"            (Pursue and Attack trait)  → attackMade, self, opportunity
 *   "when the banesworn iron bulwark hits with an opportunity attack" (Brutal Intercept)  → hit, self, opportunity
 *   "the X misses (an enemy) with an opportunity attack"                                   → missed, self, opportunity
 *   "the X makes an attack / a melee attack / a melee basic attack (against an enemy)"     → attackMade, self (kind / basic)
 *   "the X makes a charge attack"                                                          → charged, self
 *   "the X attacks (an enemy)" / "it attacks"                                              → attackMade, self
 *   "the pegasus uses flyby attack" (a named power with "attack" in its name)              → refused (null)
 *
 * Before this reader these heads fell to the trigger grammar's catch-all — any word "attack(s)" read as "an enemy attacks
 * the owner" (`attacked`, who enemy) — so the Fell Taint Lasher shifted every time a hero swung at it and never after its
 * own opportunity attack, the one moment the card names. `attackMade` (who self) is the owner's own attack, fired ONCE
 * after the attack has resolved (attack.ts, the use's tail), and `filter.opportunity` holds it to an opportunity attack
 * (the attack frame's `isOpportunityAttack`, carried on the payload since 0.8.342).
 *
 * A head of these shapes with a word no filter checks ("makes an attack against a prone enemy", "attacks an enemy marked
 * by …", "makes an opportunity attack against an ally of …") is REFUSED (null — the power stays noted) rather than left to
 * the catch-all's opposite reading. Undefined = not a head of these shapes (the rest of the grammar reads it): "the X makes
 * an attack roll" (madeAttackRoll), "the X hits with a melee attack" (the monster-name reader), "the X charges" and the
 * movement heads (lane O-MOVE-HEADS), "the X is hit/attacked/missed" (the acted-upon readers).
 *
 * `s` is the grammar's own normalised, lower-cased head; `isOwner` says whether a phrase names the monster ("the lasher",
 * "Fell Taint Lasher", "it").
 */

import type { AttackKind, TriggerDef, TriggerWhen } from '../types.js';

type Head = { when: TriggerWhen; who: TriggerDef['who']; filter: NonNullable<TriggerDef['filter']> };

const KIND = '(?:melee|ranged|close|area)';
/** "against an enemy", "against a creature", "against one target" — the generic object, nothing to check. */
const PLAIN_OBJECT = /^(?:against |on )?(?:an?|any|one|the) (?:enemy|creature|target|foe|opponent)$/;

function kindsOf(phrase: string | undefined): AttackKind[] {
  return phrase ? (['melee', 'ranged', 'close', 'area'] as AttackKind[]).filter(k => new RegExp(`\\b${k}\\b`).test(phrase)) : [];
}

/**
 * What an answer to the monster's OWN attack cannot do — the reason it stays noted, or null when it can be answered. Held
 * to the heads this reader makes (`attackMade` who self, or a self head held to an opportunity attack); a charge's own
 * answers, read since 0.8.318 ("The goblin hits with a charge attack" → `charged`, on a hit), are left as they were:
 *
 *  - an answer that is itself an attack by the monster (a power of its own, "makes a melee basic attack") would be another
 *    of its own attacks and answer itself again: Snaketongue Beastlord's Kindred Ferocity ("when the beastlord makes a
 *    melee attack: one giant lizard adjacent to that target can make a melee basic attack", the lizard's attack read as
 *    the beastlord's) swung 109 times in one turn in a probe;
 *  - damage to the target is a rider on the attack being made ("When it attacks, the bug deals 1 extra damage …" —
 *    Conniption Bug), which the use's tail — after every roll, a miss included — cannot be.
 *
 * Shifts, conditions on the monster, a mark and the like are what these heads answer (Flowing Tendrils' shift, the Iron
 * Defender's, the Helmed Horror's Tactical Step, Brutal Intercept's prone).
 */
type HeadLike = { when: TriggerWhen; who?: TriggerDef['who']; filter?: TriggerDef['filter'] };

/** A head this reader makes: the monster's own attack (`attackMade` who self) or a self head held to an opportunity attack. */
export function isOwnAttackHead1106(t: HeadLike | null | undefined): boolean {
  return !!t && (!t.who || t.who === 'self') && (t.when === 'attackMade' || !!t.filter?.opportunity);
}

/**
 * The answer's body as read for one of these heads, with what it cannot do taken out: an effect timed BEFORE the attack
 * ("it shifts 1 square before and after the attack" — the Iron Defender's Pursue and Attack) has no moment once the attack
 * has been made, and is dropped with a note rather than made after it.
 */
export function ownAttackBody1106<E extends { kind: string }>(t: HeadLike | null | undefined, effects: E[]): { effects: E[]; dropped: E[] } {
  if (!isOwnAttackHead1106(t)) return { effects, dropped: [] };
  const before = (e: E): boolean => (e as { timing?: string }).timing === 'before';
  return { effects: effects.filter(e => !before(e)), dropped: effects.filter(before) };
}

export function ownAttackAnswerRefusal1106(
  t: HeadLike,
  then: { power?: unknown; usePower?: unknown; effects?: ReadonlyArray<{ kind: string; who?: unknown; by?: unknown }> },
): string | null {
  if (!isOwnAttackHead1106(t)) return null;
  const effects = then.effects ?? [];
  if (then.power || then.usePower || effects.some(e => e.kind === 'usePower' && (e.by == null || e.by === 'self')))
    return 'the answer to its own attack is another attack of its own (it would answer itself again)';
  if (t.when !== 'hit' && !t.filter?.onlyOnHit && effects.some(e => e.kind === 'damage' && (e.who == null || e.who === 'target' || e.who === 'triggering')))
    return 'damage to the target is a rider on the attack itself, which an answer after the attack cannot add';
  return null;
}

export function monsterOwnActHead1106(s: string, isOwner: (phrase: string) => boolean): Head | null | undefined {
  const t = s.replace(/[.\s]+$/, '').trim();
  const m = /^(?:(?:when(?:ever)?|if|after|each time|every time)\s+)?(.+?)\s+(makes|hits or misses|hits|misses|attacks|uses)\b\s*(.*)$/.exec(t);
  if (!m) return undefined;
  const [, subj, verb, rest0] = m;
  // The subject must be the monster itself — "an enemy makes …", "the guardian's master hits …" are other creatures.
  if (/^(?:an?|any|one|each|every|some)\s/.test(subj) || !isOwner(subj)) return undefined;
  const rest = rest0.trim();

  // "When the pegasus uses flyby attack", "the skeletal steed uses mobile melee attack" (mount traits): the use of a power
  // the monster names, whose name holds the word "attack". The catch-all read the word as an enemy attacking the mount; a
  // named use the stat block's own powers back is the monster compiler's (`ownPowers`), so here it is refused. "uses a
  // cold power", "uses an encounter power" are the power-use grammar's.
  if (verb === 'uses') return /\battacks?\b/.test(rest) && !/^(?:an?|any|one) /.test(rest) ? null : undefined;

  if (verb === 'makes') {
    // "makes an attack roll" is the roll's own event (madeAttackRoll), read elsewhere; "makes a saving throw", "makes a
    // Bluff check" are not attacks.
    if (/^an? (?:attack|damage) roll\b/.test(rest) || !/\battack\b/.test(rest)) return undefined;
    const a = new RegExp(`^(?:an?|one) (?:(${KIND}(?:,? or (?:an? )?${KIND})*) )?(?:(basic|opportunity|charge) )?attack\\b\\s*(.*)$`).exec(rest);
    if (!a) return null;
    const [, kindWords, sort, tail] = a;
    if (tail && !PLAIN_OBJECT.test(tail.trim())) return null;
    const kinds = kindsOf(kindWords);
    if (sort === 'opportunity') return kinds.length && !kinds.includes('melee') ? null : { when: 'attackMade', who: 'self', filter: { opportunity: true } };
    if (sort === 'charge') return kinds.length ? null : { when: 'charged', who: 'self', filter: {} };
    if (sort === 'basic') {
      if (kinds.length > 1) return null;
      return { when: 'attackMade', who: 'self', filter: { basic: kinds[0] === 'melee' || kinds[0] === 'ranged' ? kinds[0] : 'any' } };
    }
    return { when: 'attackMade', who: 'self', filter: kinds.length ? { attackKind: kinds } : {} };
  }

  if (verb === 'attacks') {
    // "the ogre attacks", "it attacks an enemy" — its own attack, whoever it targets.
    if (!rest || PLAIN_OBJECT.test(rest)) return { when: 'attackMade', who: 'self', filter: {} };
    return null;
  }

  // hits / misses / hits or misses — only the opportunity-attack instrument is this reader's; every other instrument the
  // monster-name reader takes (triggerText.ts monsterNamedHead).
  const oa = /^(?:(?:an?|any|one|the) (?:enemy|creature|target|foe) )?with an opportunity attack$/.exec(rest);
  if (!oa) return /\bopportunity attacks?\b/.test(rest) ? null : undefined;
  const when: TriggerWhen = verb === 'hits' ? 'hit' : verb === 'misses' ? 'missed' : 'afterAttack';
  return { when, who: 'self', filter: { opportunity: true } };
}
