/**
 * 0.8.359 — rules a KEYWORD carries, and what a card is for a rule that names a kind of attack.
 *
 * (tracker L5OJ49qVyExG7gEQensG): "Hammer Shock should give rattling to Grasping Claws when attacking with the
 * crusader's hammer." Two things were missing, neither of them the feat's:
 *
 *  1. The RATTLING keyword did nothing in play. 46 powers print it (33 of them the rogue's) and the builder has added
 *     it to a chosen power since 0.8.326 (Rattling Exploit), but no rule read it — unlike Invigorating, which the power
 *     compiler has applied since 0.8.262. Martial Power: "If you are trained in Intimidate and you deal damage with a
 *     power that has the rattling keyword, the target takes a -2 penalty to attack rolls until the end of your next
 *     turn. A creature that is immune to fear is not subject to this penalty."
 *  2. A card that "can be used as a melee basic attack" (Grasping Claws, Vampire Slam — `basicSubstitute.when 'any'`)
 *     was not a basic attack to any rule that names one ("whenever you hit with a melee basic attack", "+2 to damage
 *     rolls with basic attacks"): only the printed basic attacks and the cards that "count as" one were.
 *
 * No engine import: this file is read by the compilers and by the engine alike.
 */
import type { Effect, PowerDef } from './types.js';

/** The rattling keyword's rule, as one effect on the target of the damage. The training and the immunity are judged
 *  when it lands (`attackPenalty` in effects.ts), so a sheet that is not trained in Intimidate gets nothing. */
export const RATTLING_EFFECT: Extract<Effect, { kind: 'attackPenalty' }> = Object.freeze({
  kind: 'attackPenalty', value: -2, duration: 'eont', who: 'target', ifTrained: 'intimidate', unlessImmune: 'fear', label: 'Rattling',
}) as Extract<Effect, { kind: 'attackPenalty' }>;

/** A fresh copy (compiled cards are plain data; nothing shares an effect object). */
export const rattlingEffect = (): Effect => ({ ...RATTLING_EFFECT });

/** "the attack gains the rattling keyword" (Hammer Shock), "that power gains the rattling keyword", "the attack power you
 *  use is considered to have the Rattling keyword" — a body that says only this. */
export function isRattlingKeywordBody(body: string): boolean {
  return /^(?:then\s+)?(?:the|that|this)\s+(?:attack|power|attack power(?:\s+you\s+use)?)\s+(?:gains|has|is\s+considered\s+to\s+have)\s+the\s+rattling\s+keyword\s*\.?$/i.test(body.replace(/\s+/g, ' ').trim());
}

/**
 * The kind of basic attack a card IS, for a rule that names one: the printed basic attack, a card that "counts as" one
 * (`basic`), and a card that "can be used as a melee basic attack" wherever it is used (`basicSubstitute.when 'any'`).
 * A card that only stands in on a charge or an opportunity attack ("when charging, you can use this power in place of a
 * melee basic attack") is not one.
 */
export function basicKindOf(power: Pick<PowerDef, 'basic' | 'basicSubstitute'> | null | undefined): 'melee' | 'ranged' | null {
  if (!power) return null;
  if (power.basic) return power.basic;
  const s = power.basicSubstitute;
  return s && s.when === 'any' ? s.kind : null;
}
