/**
 * Flurry of Blows — the printed Target line as packets (0.8.301, schema 68; a user's sixth pass).
 *
 * The five PHB3/HotEC flurry cards share one shape: No Action, Melee 1 (Eternal Tide: Melee 2), "Trigger: You hit
 * with an attack during your turn", "Special: only once per round", and a level-gated Target line —
 *   One creature / Level 11: One or two creatures / Level 21: Each enemy adjacent to you
 *   (Eternal Tide: Level 21: One, two, or three creatures).
 * "One creature" at Melee 1 is ANY adjacent creature, not the one the attack hit; the not-targeted riders on each
 * card ("if the target wasn't targeted by the triggering attack…") only make sense because of that.
 *
 * Both producers of a flurry trigger — the source card compiled from its text (`compilePcPower`, what a delve
 * seat plays) and the class-feature override (`featureOverrides`, fixtures and feature-only intake) — build
 * their packets here, so the two cannot drift apart again (0.8.297's scaling reached only the override).
 *
 * The shape: one nested `choose` per creature the line allows, each carrying the card's per-creature riders
 * re-aimed at the chosen creature, the next pick nested inside the previous one's riders so a seat sees one
 * window at a time and the second pick skips whatever the first damaged. The first pick prefers the attack's own
 * target while it still stands adjacent (the engine's pick and the chooser's default), so the common case reads
 * as it always did and a target the attack just killed drops out of the list. "Each enemy adjacent" is one flat
 * packet per rider. Riders aimed at the monk itself ("you can then shift 1 square") run once, after the picks.
 */
import type { Effect, EffectWho } from './types.js';

export type FlurryCount = 'one' | 'two' | 'three' | 'each';

/** The Target line's tier by character level (the three PHB3 cards; Eternal Tide's 21st is read from its line). */
export function flurryCountForLevel(level: number): FlurryCount {
  return level >= 21 ? 'each' : level >= 11 ? 'two' : 'one';
}

/** Stone Fist's "increases by 2 (4 at 11th level and 6 at 21st level)" by character level. */
export function flurryNotTargetedBonus(level: number): number {
  return level >= 21 ? 6 : level >= 11 ? 4 : 2;
}

/** The count a Target line names once its level branch is chosen ("One or two creatures" → 'two'). */
export function flurryCountFromTargetText(text: string | null | undefined): FlurryCount {
  const s = (text ?? '').toLowerCase();
  if (/\b(?:each|all|every)\b/.test(s)) return 'each';
  if (/\bone,\s*two,?\s*(?:or\s*)?three\b|\bthree\b/.test(s)) return 'three';
  if (/\bone or two\b|\btwo\b/.test(s)) return 'two';
  return 'one';
}

const reaim = (e: Effect, who: EffectWho): Effect => ({ ...e, who } as Effect);
const aimedAtTarget = (e: Effect): boolean => {
  const who = (e as { who?: EffectWho }).who;
  return who == null || who === 'target';
};

/**
 * @param count   how many creatures the card's Target line allows at this level
 * @param riders  the card's per-creature effects as printed, aimed at 'target' (a `who` of 'self' stays the monk's)
 */
export function flurryPackets(count: FlurryCount, riders: Effect[]): Effect[] {
  const perCreature = riders.filter(aimedAtTarget);
  const own = riders.filter(e => !aimedAtTarget(e));
  if (count === 'each') return [...perCreature.map(e => reaim(e, 'eachAdjacentEnemy')), ...own];
  const picks = count === 'three' ? 3 : count === 'two' ? 2 : 1;
  const pick = (i: number): Effect => ({
    kind: 'choose', who: 'oneAdjacentEnemy',
    ...(i === 0 ? { prefer: 'target' as const } : { except: 'hitThisList' as const }),
    then: [...perCreature.map(e => reaim(e, 'target')), ...(i + 1 < picks ? [pick(i + 1)] : [])],
  });
  return [pick(0), ...own];
}
