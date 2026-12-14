/**
 * 0.8.353 (lane O-MOVE-HEADS item 2 — O-CONJ-C's "shifts do not set off 'moves away from it' heads"): a SHIFT step fires the
 * walk's step events too.
 *
 * RC p.314 (glossary "move"; PHB3 p.222): "Any instance of movement, whether it is done willingly or unwillingly. Whenever a
 * creature, an object, or an effect leaves a square to enter another, it is moving. Shifting, teleporting, and being pushed
 * are all examples of moves." A walked step fires `enemyLeavesAdjacent` and `markedEnemyMoves` (an interrupt pass before the
 * step, then the reactions); a shift fired only `enemyShiftsFrom` / `markedEnemyShifts`, so "An enemy marked by the juvenile
 * … moves away from it" (Braxat Juvenile), "An enemy adjacent to the blackguard moves or shifts away from it", "an enemy
 * leaves a square adjacent to you" let a shift by. The step events now fire on a shift with `TriggerPayload.shiftStep`;
 * which heads answer is engine/moveHeadFilters1106.ts `shiftStepAnswers` (never an opportunity action — RC p.249, Shift: "No
 * Opportunity Actions Triggered: Unless the description of an effect says otherwise, shifting doesn't trigger opportunity
 * actions"; never a "without shifting" head; never a card that answers the shift on its own shift head).
 *
 * The interrupt pass asks no seat window (a shift step has no parking of its own here — the seat is told to use it by hand,
 * as the stand-up's pass does); the reactions run as the walk's do, before the step lands.
 */
import type { Cell, Combatant } from '../types.js';
import type { Ctx } from './ctx.js';
import { fireTriggers } from './triggers.js';
import { canAct, dyingOut } from '../conditions.js';

/** Fire the step events for one shift step from `at` to `to`. True = the shift must end here (an answer stopped it, moved
 *  the shifter, or left it unable to go on). */
export function shiftStepAsMove(ctx: Ctx, mover: Combatant, at: Cell, to: Cell): boolean {
  if (ctx.s.phase === 'exploration') return false;
  const stood = { x: mover.pos.x, y: mover.pos.y };
  const base = { subjectId: mover.id, otherId: null, fromPos: { x: at.x, y: at.y }, toPos: { x: to.x, y: to.y }, shiftStep: true as const };
  const interrupts = [
    ...fireTriggers(ctx, { ...base, when: 'enemyLeavesAdjacent', phase: 'interrupt', onlyImmediateInterrupts: true, noSeatWindow: true }),
    ...(mover.marks.markedBy ? fireTriggers(ctx, { ...base, when: 'markedEnemyMoves', otherId: mover.marks.markedBy, phase: 'interrupt', onlyImmediateInterrupts: true, noSeatWindow: true }) : []),
  ];
  const ended = (): boolean => mover.status.dead || dyingOut(mover) || !canAct(mover) || mover.pos.x !== stood.x || mover.pos.y !== stood.y;
  if (interrupts.some(o => o.stopMovement) || ended()) return true;
  fireTriggers(ctx, { ...base, when: 'enemyLeavesAdjacent', phase: 'reaction' });
  if (mover.marks.markedBy) fireTriggers(ctx, { ...base, when: 'markedEnemyMoves', otherId: mover.marks.markedBy, phase: 'reaction' });
  return ended();
}
