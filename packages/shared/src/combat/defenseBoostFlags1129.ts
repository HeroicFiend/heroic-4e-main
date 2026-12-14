/**
 * Lane E1 (UtnQLLbf item 1 — "warding wind should give a defense bonus, with mark of warding it should be +3
 * instead of +2"). Mark of Warding (ID_FMP_FEAT_1398, a dragonmark feat):
 *   "Whenever one of your powers grants a bonus to a defense, increase that bonus by 1. Whenever you mark an enemy, that
 *    enemy takes a -3 penalty to attack rolls for attacks that don't target you instead of the normal -2 penalty. …"
 * Both sentences were notes ("trigger not understood"), so Warding Wind's +2 power bonus to all defenses stayed +2 and a
 * creature the hero marked took the ordinary -2. Each is a standing flag on the hero the engine reads where the number is
 * made: the bonus a power of the owner's grants (`defenseBonus` effects, engine/effects.ts) and the marked creature's
 * attack penalty (engine/attack.ts).
 */

/** "powerDefenseBonusUp:N" — a defense bonus one of the owner's powers grants is N higher. */
export const POWER_DEFENSE_BONUS_UP = 'powerDefenseBonusUp:';
/** "markPenalty:N" — a creature the owner marks takes -N (not -2) on attacks that do not include the owner. */
export const MARK_PENALTY = 'markPenalty:';

const BONUS_UP = /^whenever (?:one of )?your powers? grants? (?:you |a creature |an ally |anyone )?a bonus to (?:a |any |one or more )?defenses?,\s*increase that bonus by (\d+)\.?$/i;
const MARK_DEEPER = /^whenever you mark an? (?:enemy|creature|target),\s*(?:that|the) (?:enemy|creature|target) takes an? [-–](\d+) penalty to attack rolls for attacks that (?:don't|do not) (?:target|include) you(?: as a target)? instead of the normal [-–]2 penalty\.?$/i;

/** The standing flag one printed sentence is, or null. */
export function defenseBoostFlag(sentence: string): string | null {
  const s = sentence.replace(/\s+/g, ' ').trim();
  const up = BONUS_UP.exec(s);
  if (up) return `${POWER_DEFENSE_BONUS_UP}${parseInt(up[1], 10)}`;
  const mark = MARK_DEEPER.exec(s);
  if (mark && parseInt(mark[1], 10) > 0) return `${MARK_PENALTY}${parseInt(mark[1], 10)}`;
  return null;
}

/** The largest N among a creature's flags of one kind (0 when it has none). */
export function flagNumber(features: readonly string[] | undefined, prefix: string): number {
  let best = 0;
  for (const f of features ?? []) if (f.startsWith(prefix)) best = Math.max(best, parseInt(f.slice(prefix.length), 10) || 0);
  return best;
}

/** 0.8.366 (Enr252Ol — the campaign table's pop-up still said -2): the penalty a creature marked by the owner of
 *  these standing flags takes on attacks that do not include the owner — the printed 2 unless a flag deepens it. One
 *  reader for the engine's attack term, the view, the table's words and the by-hand roll. */
export function markPenaltyOf(features: readonly string[] | undefined): number {
  return flagNumber(features, MARK_PENALTY) || 2;
}
