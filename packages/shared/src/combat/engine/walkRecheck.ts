/**
 * 0.8.353 (lane T-LOE2 — T-LOE's side finding, a user's run): THE REST OF A WALK, RE-CHECKED AFTER AN
 * INTERRUPT.
 *
 * A walk's squares are judged when the move is planned (movement.ts `planMove`, effects.ts `walkEffectMove`). What answers
 * the walk on the way — an opportunity attack whose rider lets the attacker shift ("the drow can shift 1 square"), an
 * interrupt that slides someone, a zone or a wall conjured mid-walk, a door shut — can change the squares still ahead.
 * Battlebrain's Speed of Thought was planned through 13,6; the Drow Scout's opportunity attack shifted the drow INTO 13,6,
 * and the walk went on through the drow's square (RC p.201: a creature cannot move through an enemy's space).
 *
 * Now, whenever the board may have changed since the squares were judged (`boardStamp` — another creature moved, died or
 * appeared, a zone, a conjuration or a door changed), the steps still to take are judged again from where the mover stands,
 * with the same step test the plan used (`checkStep`: walls, doors, occupancy, the corner rule) plus what the plan priced:
 * a square that has become difficult terrain or hazardous since is a changed path too (a flight's own climbs and dives
 * are not compared — the mover's height changes what is difficult under it). At the first square the walk can no longer
 * take, the walk stops at the LAST LEGAL SQUARE before it: the latest square of the way still open where the mover may end
 * its move (`canOccupy` — not an ally's square it was only passing through), else where it stands. The squares it did not
 * walk stay its own (the Move command's in-progress budget; a power's walk re-opens its destination pick for the rest).
 */
import type { Cell, Combatant, MoveMode } from '../types.js';
import type { Ctx } from './ctx.js';
import type { MovePlan } from './movement.js';
import { canOccupy, chebyshev, checkStep } from '../geometry.js';
import { canEndSqueeze } from '../squeezeEnd1106.js';
import { narrowBody } from '../squeezeSpace1110.js';

/** Where a walk was stopped by a changed path: the square it could not enter, why, and where it stopped. */
export interface WalkBlock { cell: Cell; reason: string; stoppedAt: Cell; index: number }

/** What the walk's squares were judged against: the other creatures' places, the zones, the conjurations, the doors. */
export function boardStamp(ctx: Ctx, moverId: string): string {
  const parts: string[] = [];
  for (const c of Object.values(ctx.s.combatants)) {
    if (c.id === moverId) continue;
    parts.push(`${c.id}@${c.pos.x},${c.pos.y}${c.status.dead ? 'd' : ''}${c.status.removed ? 'r' : ''}`);
  }
  parts.push(`z:${ctx.s.zones.map(z => z.id).join(',')}`);
  parts.push(`j:${(ctx.s.conjurations ?? []).map(j => `${j.id}${JSON.stringify((j as { cells?: unknown }).cells ?? (j as { pos?: unknown }).pos ?? '')}`).join(',')}`);
  parts.push(`o:${(ctx.s.battlefield.doors ?? []).map(d => `${d.id}${(d as { state?: string }).state ?? ''}`).join(',')}`);
  return parts.join('|');
}

/**
 * Judge `steps[from..]` again from the mover's square. Null = the way is still as planned. Otherwise the first step that is
 * no longer open (`index`), why, and `limit`: the walk takes the steps before `limit` and stops (limit <= from: it stops
 * where it stands).
 */
export function recheckSteps(ctx: Ctx, mover: Combatant, steps: MovePlan['steps'], from: number, mode: MoveMode, flying: boolean): { index: number; reason: string; limit: number } | null {
  if (from >= steps.length) return null;
  const t = ctx.terrain();
  // Squeezing (planMove): the path is judged with a footprint one size narrower.
  const stepper = mode === 'squeeze' ? narrowBody(mover) : mover;
  const shifting = mode === 'shift';
  let cur: Cell = { x: mover.pos.x, y: mover.pos.y };
  for (let j = from; j < steps.length; j++) {
    const step = steps[j];
    // A landing that is not a step (a power's one-square "land on the destination" fallback) is not re-judged here.
    if (chebyshev(cur, step.cell) !== 1) return null;
    const last = j === steps.length - 1;
    const chk = checkStep(ctx.s, t, stepper, cur, step.cell, flying, last && mode !== 'squeeze', shifting, 0);
    let reason: string | null = chk.ok ? null : chk.reason ?? 'the square cannot be entered';
    // 0.8.353 (T-ENGINE-MISC): a squeeze's end is judged as planMove judges it (the whole space clear of creatures).
    if (!reason && last && mode === 'squeeze') { const end = canEndSqueeze(ctx.s, t, mover, step.cell); if (!end.ok) reason = end.reason ?? 'the square cannot be entered'; }
    if (!reason && !flying && step.altitude == null && chk.difficult && !step.difficult) reason = 'it has become difficult terrain';
    if (!reason && chk.hazard && !step.hazard) reason = 'it has become hazardous';
    if (reason) {
      // The last legal square: the latest square before this one where the mover may end its move.
      let limit = from;
      for (let k = j - 1; k >= from; k--) {
        if ((mode === 'squeeze' ? canEndSqueeze(ctx.s, t, mover, steps[k].cell) : canOccupy(ctx.s, t, mover, steps[k].cell)).ok) { limit = k + 1; break; }
      }
      return { index: j, reason, limit };
    }
    cur = step.cell;
  }
  return null;
}

/** The note a changed path writes. */
export function sayWalkBlocked(ctx: Ctx, mover: Combatant, block: WalkBlock, left: number | null): void {
  const rest = left != null && left > 0 ? ` with ${left} square${left === 1 ? '' : 's'} of the move left — pick where to go` : '';
  ctx.note(`${mover.name}'s way through (${block.cell.x},${block.cell.y}) is closed now (${block.reason}), so it stops at (${block.stoppedAt.x},${block.stoppedAt.y})${rest}`, 'warn');
}
