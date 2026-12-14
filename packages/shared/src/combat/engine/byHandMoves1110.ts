/**
 * 0.8.354 — Nov 9 (a party of four run from one seat).
 *
 *   GQ5gH05CsIbjCGvW7Mcg  "Trying to shift a character 'by hand' doesn't allow me to pick the place where they shift.
 *                         Engine moves them automatically."  The By hand panel's "shift N squares" is an ApplyEffect
 *                         command; its effect list could not pause, so nobody was asked and the engine's own square
 *                         (away from enemies) was taken — twice, in the reported record, before the player tried a push, a pull and a slide
 *                         to get their warlord where they wanted (those DO open a square picker). A move applied by hand now
 *                         opens the same picker, at the mover's seat, with "stay put" among the squares.
 *   2C31qrIHhJB8O8b1d9kH  "The ally shift on fighter's Covering Attack doesn't work."  Hit: "… and an ally of yours
 *                         adjacent to the target can shift up to 2 squares as a free action." The user's warlord stood behind
 *                         the fighter, two squares from the Id Fiend: no ally was adjacent to the target, so nobody
 *                         could shift — and the log said nothing, which read as the card not working. It says so now.
 *
 * RULES: RC p.204 (shift: a move of up to the stated distance; the creature moving chooses its squares). A by-hand
 * entry is the table's own ruling, applied through the engine — the square is the mover's seat's, as it is for any
 * granted move (plans/proving-grounds/lanes/BRIEF-COMMON-1106.md: "any move/shift a power grants to another creature
 * is offered to that creature's seat").
 */
import type { Effect } from '../types.js';

/** A by-hand command whose effect is a creature's own move: its seat aims it (the command's effect may pause on the pick). */
export function byHandMoveAims(effect: Effect): boolean {
  return effect.kind === 'shift' || effect.kind === 'move' || effect.kind === 'teleport';
}

/** A move applied by hand may be left untaken: the mover's own square is among the squares offered. Not when the seat
 *  handed the pick to the engine ("Engine picks"), and only for a creature a seat runs. */
export function byHandMoveMayStay(env: { where?: string; pausable?: boolean }, playerControlled: boolean, engineAnswer: boolean): boolean {
  return env.where === 'command' && !!env.pausable && playerControlled && !engineAnswer;
}

/**
 * The log line for a move whose mover is picked by position and nobody qualifies. Null for a subject that is not such
 * a pick (the user, the target, a named creature): those are never "nobody".
 */
export function noMoverNote(who: string | undefined, kind: 'shift' | 'move' | 'teleport', targetName: string | null, actorName: string): string | null {
  if (!who) return null;
  const verb = kind === 'shift' ? 'shifts' : kind === 'teleport' ? 'teleports' : 'moves';
  const m = /^(each|one)(Bloodied)?(Ally|Enemy|Creature|AllyOrSelf)Within(\d+)(OfTarget|OfCompanion|OfSelfOrTarget|OfConjuration)?$/.exec(who);
  if (m) {
    const side = m[3] === 'Ally' ? 'ally' : m[3] === 'Enemy' ? 'enemy' : m[3] === 'AllyOrSelf' ? 'ally' : 'creature';
    const n = parseInt(m[4], 10);
    const of = m[5] === 'OfTarget' ? (targetName ?? 'the target') : m[5] === 'OfCompanion' ? `${actorName}'s companion`
      : m[5] === 'OfSelfOrTarget' ? `${actorName} or ${targetName ?? 'the target'}` : m[5] === 'OfConjuration' ? 'the conjuration' : actorName;
    const where = n <= 1 ? `adjacent to ${of}` : `within ${n} squares of ${of}`;
    return `no ${m[2] ? 'bloodied ' : ''}${side} is ${where} — nobody ${verb}`;
  }
  if (who === 'ally' || who === 'eachAlly') return `no ally the card can move — nobody ${verb}`;
  if (who === 'oneAdjacentCreature' || who === 'oneAdjacentEnemy') return `no ${who === 'oneAdjacentEnemy' ? 'enemy' : 'creature'} is adjacent to ${actorName} — nobody ${verb}`;
  return null;
}
