/**
 * 0.8.351 (lane O-CONJ-C — O-SIGHT-OA's leftovers): two interrupt moments the engine did not have.
 *
 *  - THE STAND-UP. RC p.268: an immediate interrupt acts before its trigger resolves. "When an adjacent enemy uses the
 *    stand up action" (Aspect of Moradin's Bonecrusher Strike: "… the target is knocked prone, and cannot stand (save
 *    ends)") had no pass to answer, so `withMoveTiming` refused the head. The pass runs as the creature begins to stand,
 *    before it does; an answer that leaves it unable to stand (dead, "cannot stand up", stunned) leaves it on the floor
 *    with the move action spent. A seat's interrupt has nothing to park on (the stand-up is one step) — it is told to use
 *    it by hand, as on a walk that cannot park.
 *  - A TELEPORT'S DEPARTURE. RC p.148: the creature leaves its square and appears in the new one. "When an enemy teleports
 *    into or out of a square adjacent to the rust monster nightmare … the teleport fails" answers before the creature
 *    leaves (`TriggerPayload.teleportDeparture`, `toPos` = where it would arrive; only heads with
 *    `filter.teleportDeparture` answer it — engine/moveHeadFilters.ts). An answer that stops the movement (the trigger's
 *    `interruptEffect: 'stopMovement'`, on a hit for an attack) makes the teleport fail: the creature stays where it was.
 *    A seat's interrupt here is told to use it by hand too. A teleport INTO a square beside the owner is answered as it
 *    arrives (where the owner's attack reaches it); failing there puts it back where it began (`teleportFailsOnArrival`).
 */
import type { Cell, Combatant, CombatantId } from '../types.js';
import type { Ctx } from './ctx.js';
import { fireTriggers, type TriggerOutcome } from './triggers.js';
import { teleportTo } from './effects.js';
import { teleportProvokes1106 } from './provokingActs1106.js';
import { canAct, dyingOut } from '../conditions.js';

/** The interrupts on a stand-up. True = the creature can still stand. */
export function standUpInterrupts(ctx: Ctx, c: Combatant): boolean {
  if (ctx.s.phase === 'exploration') return true;
  fireTriggers(ctx, { when: 'enemyStandsAdjacent', subjectId: c.id, otherId: null, phase: 'interrupt', onlyImmediateInterrupts: true, noSeatWindow: true });
  if (c.status.dead || dyingOut(c) || !canAct(c)) return false;
  const barred = c.conditions.some(x => x.kind === 'restricted' && (x.data?.forbids ?? []).includes('standUp'));
  if (barred) { ctx.note(`${c.name} cannot stand up now`, 'info'); return false; }
  return true;
}

/** The interrupts on a teleport's departure from `from` toward `to`. True = the teleport fails (the creature stays). */
export function teleportDepartureFails(ctx: Ctx, mover: Combatant, from: Cell, to: Cell, movedBy?: CombatantId | null): boolean {
  if (ctx.s.phase === 'exploration' || mover.status.dead) return false;
  // 0.8.353 (O-MOVE-HEADS — Disorienting Strike: "… provoke opportunity attacks from you when shifting or teleporting"): the
  // creature's own teleport provokes from the square it leaves, before it goes; dropped or stopped, it does not go.
  if (teleportProvokes1106(ctx, mover, movedBy)) { ctx.note(`${mover.name}'s teleport does not happen`, 'warn'); return true; }
  const outs = fireTriggers(ctx, {
    when: 'moved', subjectId: mover.id, otherId: null, phase: 'interrupt', onlyImmediateInterrupts: true, noSeatWindow: true,
    fromPos: { x: from.x, y: from.y }, toPos: { x: to.x, y: to.y }, moveMode: 'teleport', teleportDeparture: true,
    ...(movedBy && movedBy !== mover.id ? { movedBy } : {}),
  });
  if (!outs.length) return false;
  const fails = outs.some(o => o.stopMovement) || mover.status.dead || dyingOut(mover);
  if (fails) ctx.note(`${mover.name}'s teleport fails`, 'warn');
  return fails;
}

/** An answer to a teleport's ARRIVAL that stops the movement ("the teleport fails" on a teleport INTO a square beside the
 *  owner): the creature goes back to the square it left. True when it did. */
export function teleportFailsOnArrival(ctx: Ctx, mover: Combatant, from: Cell, outs: readonly TriggerOutcome[]): boolean {
  if (!outs.some(o => o.stopMovement) || mover.status.dead || mover.status.removed) return false;
  if (mover.pos.x === from.x && mover.pos.y === from.y) return false;
  teleportTo(ctx, mover, { x: from.x, y: from.y });
  ctx.note(`${mover.name}'s teleport fails — it is back where it began`, 'warn');
  return true;
}
