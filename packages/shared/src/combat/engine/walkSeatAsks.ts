/**
 * 0.8.353 (lane T-LOE2 — O-SIGHT-OA's by-hand item, plan decision 10): a seat that lets a move's interrupt window go is not
 * asked again during that move unless it ticks "ask me again this move".
 *
 * A walk asks the seats holding an interrupt on it at each of its moments (movement.ts `walkInterrupts`: before the first
 * step, before each step out of a square, as each step lands; moveEnds.ts: as it ends). "An enemy moves adjacent to you"
 * is a moment at EVERY square that lands beside the holder, so a seat that declined the first was asked again at the next,
 * and the next — a window per square. Now the seat's "no" holds for the rest of that creature's move
 * (`Combatant.history.walkSeatAsks.declined`); the window offers a box, "ask me again this move" (`DeclineReaction.askAgain`),
 * and a seat that ticks it is asked at every moment of the move, the box starting ticked (`askAgain` on the window). A
 * window that lapses is a "no". A move begins clean (`beginMoveSeatAsks`): the Move command's first step, a power's walk.
 * Opportunity attacks keep their own rule (one ask per move — movement.ts `StepWalk.decided`).
 */
import type { Combatant, CombatantId, Decision } from '../types.js';
import type { Ctx } from './ctx.js';

/** A new move: no seat has been asked yet. */
export function beginMoveSeatAsks(mover: Combatant): void {
  if (mover.history.walkSeatAsks) delete mover.history.walkSeatAsks;
}

/** What a move's interrupt pass tells `fireTriggers` about the seats asked so far in this move. */
export function walkPassPayload(mover: Combatant): { walkPass: true; declinedSeats?: CombatantId[]; askAgainSeats?: CombatantId[] } {
  const asks = mover.history.walkSeatAsks;
  return {
    walkPass: true,
    ...(asks?.declined.length ? { declinedSeats: [...asks.declined] } : {}),
    ...(asks?.askAgain.length ? { askAgainSeats: [...asks.askAgain] } : {}),
  };
}

/** A seat answered a move's interrupt window with "no" (or let it lapse): remember it for the rest of the move — or, ticked
 *  "ask me again this move", keep asking it. */
export function recordWalkDecline(ctx: Ctx, d: Decision, askAgain: boolean): void {
  if (d.kind !== 'reaction' || !d.walkPass) return;
  const mover = ctx.maybe(d.subjectId ?? '');
  if (!mover) return;
  const asks = mover.history.walkSeatAsks ??= { declined: [], askAgain: [] };
  if (askAgain) {
    if (!asks.askAgain.includes(d.forId)) asks.askAgain.push(d.forId);
    asks.declined = asks.declined.filter(id => id !== d.forId);
    return;
  }
  if (asks.askAgain.includes(d.forId)) return;
  if (!asks.declined.includes(d.forId)) {
    asks.declined.push(d.forId);
    ctx.note(`${ctx.maybe(d.forId)?.name ?? 'That seat'} is not asked again during ${mover.name}'s move (tick "ask me again this move" to be asked at every square)`, 'info');
  }
}
