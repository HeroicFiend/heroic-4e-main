/**
 * 0.8.353 (lane T-LOE2 — T-LOE's by-hand item, plan decision 14): THE ONE judgement of a melee swing's line of effect.
 *
 * RC "Line of Effect" (wording from memory): a creature has line of effect to a target when an unblocked line can be
 * traced from any corner of its space to any part of the target's space. The engine had judged a melee swing by CENTRE
 * lines only (`hasLineOfEffect` from a square of the attacker's space to the target's space), while sight was judged by
 * the corner rule (0.8.330, geometry.ts `cornerLinesClear`). So a creature whose corner is the end of a thin wall SAW the
 * enemy diagonally beyond it (the corner line leans around the wall's end) but could not swing at it, and the window
 * offered the cards that answer a provocation anyway (T-LOE, 0.8.351, refused the provocation for want of the swing).
 *
 * Now a swing reaches wherever a centre line does (unchanged) OR a corner line in 'effect' mode does — the same corner
 * rule the sight code uses (`cornerLineOpen`: a line may lean around its own corner and graze the end of a wall or the
 * corner of a solid square, but never cross a wall segment, enter a solid square, slide along a thin wall with open
 * ground on both sides, or squeeze through a pinch). What blocks only vision (a cloud) does not block a swing. A wall
 * between the middle of two squares still stops every line, so two creatures on either side of a long thin wall still
 * cannot strike each other; only the END of a wall can be reached around.
 *
 * Callers (kept as one judgement): the melee attack's targets (attack.ts `planTargets`, `targetProblem`,
 * `targetLostAfterInterrupt`), provocation (movement.ts `threatReasonFrom` — opportunity attacks, provoke responses,
 * Fire Hawk follow-ups, "takes an action that provokes" triggers, the brain's threat checks, the move preview), the
 * charge's last square and route (movement.ts), a readied reach (triggers.ts `readyReachSees`), the brain's
 * `lineOfEffectFrom`, and a grab's hold (effects.ts).
 *
 * A swing that reaches ONLY by a corner line (no centre line) is made around the wall's end: the target has cover from
 * it (RC p.219, the corner lines of `coverFor`) even when the two are adjacent — `meleeOnlyAroundCorner` tells the
 * attack roll so.
 */
import { cornerLinesClear, footprintCells, hasLineOfEffect, wallBetween, type Terrain } from './geometry.js';
import type { Cell } from './types.js';

/** A centre line from some square of the attacker's space to the target's space (the pre-0.8.353 melee test). */
export function meleeCentreLine(t: Terrain, aPos: Cell, aSize: number, bPos: Cell, bSize: number): boolean {
  return footprintCells(aPos, aSize).some(a => hasLineOfEffect(t, a, bPos, bSize));
}

/** Line of effect for a melee swing (and every judgement that asks "could it swing there"): a centre line, or a corner line. */
/** The two spaces touch along an edge and every such edge carries a wall: the wall is BETWEEN them, not beside them. A
 *  corner line could still lean around the segment's end (the end is the attacker's own corner), but a swing across a
 *  walled shared edge is the case the corner rule must not open — a shut door leaf between two adjacent creatures.
 *  (Session E's pin; found by the 0.8.353 checkpoint run after T-LOE2 merged.) */
function sharedEdgesAllWalled(t: Terrain, aPos: Cell, aSize: number, bPos: Cell, bSize: number): boolean {
  let pairs = 0, walled = 0;
  for (const a of footprintCells(aPos, aSize)) for (const b of footprintCells(bPos, bSize)) {
    if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) !== 1) continue;
    pairs++; if (wallBetween(t, a, b)) walled++;
  }
  return pairs > 0 && walled === pairs;
}

export function meleeLineOfEffect(t: Terrain, aPos: Cell, aSize: number, bPos: Cell, bSize: number): boolean {
  if (meleeCentreLine(t, aPos, aSize, bPos, bSize)) return true;
  if (sharedEdgesAllWalled(t, aPos, aSize, bPos, bSize)) return false;
  return cornerLinesClear(t, { x: aPos.x, y: aPos.y }, aSize, { x: bPos.x, y: bPos.y }, bSize, 'effect');
}

/** The swing reaches only around a corner (a wall's end): no centre line, a corner line. */
export function meleeOnlyAroundCorner(t: Terrain, aPos: Cell, aSize: number, bPos: Cell, bSize: number): boolean {
  return !meleeCentreLine(t, aPos, aSize, bPos, bSize) && meleeLineOfEffect(t, aPos, aSize, bPos, bSize);
}
