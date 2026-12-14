/**
 * 0.8.353 (T-RULES2 item 4 — Leader's Instincts, Partners in Battle; found by T-WARLORD-C): the bonus a granted swing
 * carries belongs to the creature that SWINGS, never to the creature it swings at.
 *
 * Prod text (Nov 6):
 *  - Leader's Instincts (99dcb028-…), Hit: "… As a free action, one ally you can see can make a basic attack against the
 *    target with a +2 power bonus to the attack roll."
 *  - Partners in Battle (6ed44738-…), Miss: "As a free action, one ally you can see can make a basic attack against the
 *    target with a power bonus to the attack roll equal to your Intelligence modifier or Charisma modifier. …"
 *
 * The modifier rule reads the recipient back from the words before "with": with no "and" to cut at, the nearest noun is
 * "the target" — so both cards compiled a one-use +N attack bonus ON THE ENEMY (`who: 'target'`) and the ally swung
 * with nothing. The swing reader (effectText.ts, the "makes a basic attack" rule) already hands a `self`/unnamed bonus to
 * the swinger (`by`, Forced Opportunity); these predicates let it hand over the misread ones too.
 *
 * Only a one-use BONUS (value > 0, or an ability's) to the attack or damage roll is moved. A penalty, a timed bonus to
 * rolls in the plural, a defence or a condition stays with its subject.
 */
import type { Effect, EffectWho } from '../types.js';

function swingRollBonus(x: Effect): boolean {
  if (x.kind !== 'modifier') return false;
  if (!x.oneUse) return false;
  const m = x.modifier;
  if (m.applies !== 'attack' && m.applies !== 'damage') return false;
  return (typeof m.value === 'number' && m.value > 0) || !!x.ability;
}

/** The bonus was read as the creature the swing is made against (`who` equal to the swing's `at`: 'target' or
 *  'triggering'; a swing at a fresh creature names none). */
export function grantedSwingBonusOnTarget(x: Effect, at: 'target' | 'newTarget' | 'triggering' | null): boolean {
  if (!swingRollBonus(x)) return false;
  const swingAt = at ?? 'target';
  if (swingAt === 'newTarget') return false;
  return (x as { who?: EffectWho }).who === swingAt;
}

/** 0.8.353 (White Raven's Gambit: "one ally adjacent to the target can make a melee basic attack against the target with a
 *  power bonus to the damage roll equal to your Wisdom modifier"): the bonus was read as the swing's printed subject
 *  (`oneAllyWithin1OfTarget`) while the swing itself is made by `by` ('ally') — two resolutions, two creatures. */
export function grantedSwingBonusOnSubject(x: Effect, subjectWho: EffectWho | null, by: EffectWho): boolean {
  if (!swingRollBonus(x) || !subjectWho || subjectWho === 'self' || subjectWho === 'target') return false;
  const who = (x as { who?: EffectWho }).who;
  return who === subjectWho && who !== by;
}

/**
 * 0.8.353 (T-RULES2 item 4, the family sweep): a bonus whose subject is THE ATTACK a sentence before granted — "it makes a
 * melee basic attack as a free action against an enemy you choose. The attack gains a +2 power bonus to the attack roll"
 * (Anarchic Strike), "The basic attack gains a +2 power bonus to the damage roll" (Charm of Misplaced Wrath). "The attack"
 * reads as no creature, so the bonus fell to the USER. It belongs to whoever makes that attack: the swing's `by` (the
 * user when it has none). Returns null when the subject is not "the attack", or no attack precedes it in the line —
 * except "the basic / charge / opportunity attack" with none before it ("it charges a creature of your choice as a free
 * action. The charge attack gains a +4 power bonus …" — Mind of Rage, whose charge is itself a note): `who: null`, and the
 * caller reports the clause rather than hand the bonus to the user.
 */
export function attackSubjectSwinger(subject: string, effects: readonly Effect[]): { who: EffectWho | null } | null {
  if (!/^\s*(?:the|that|this)\s+(?:(?:melee|ranged)\s+)?(?:basic\s+|charge\s+|opportunity\s+|free\s+)?attack(?:\s+(?:also\s+)?(?:gains|has|takes|receives))?\s*$/i.test(subject)) return null;
  const named = /\b(?:basic|charge|opportunity)\s+attack\b/i.test(subject);
  const flat: Effect[] = [];
  const walk = (list: readonly Effect[]): void => {
    for (const e of list) {
      flat.push(e);
      for (const k of ['then', 'else', 'effects'] as const) {
        const sub = (e as unknown as Record<string, unknown>)[k];
        if (Array.isArray(sub)) walk(sub as Effect[]);
      }
      const opts = (e as { options?: Array<{ then?: Effect[] }> }).options;
      if (Array.isArray(opts)) for (const o of opts) if (Array.isArray(o.then)) walk(o.then);
    }
  };
  walk(effects);
  for (let i = flat.length - 1; i >= 0; i--) {
    const e = flat[i];
    if (e.kind === 'usePower' || e.kind === 'charge') return { who: (e as { by?: EffectWho }).by ?? 'self' };
  }
  return named ? { who: null } : null;
}
