/**
 * 0.8.353 (lane T-ENGINE-MISC — a user's AEUsXlGGS0zWK8bcRV50, "Camel seems to be standing on top of other monsters. Don't
 * know if this is allowed.", room 1 round 2).
 *
 * The Camel (Large, AV p.11: "Large natural beast (mount)", no rider, no power that lets it share a space) squeezed down
 * the corridor in round 1 and squeezed on in round 2 to (9,22). Its whole 2×2 body there — (9,22) (10,22) (9,23) (10,23) —
 * covered Anaxana on (9,23) and the Bloodmonger Wolf on (10,23).
 *
 * Why: a squeeze is planned with a footprint one size narrower (RC p.210 / PHB p.292, Squeezing), and the move's LAST step
 * was judged with the pass-through test, not the end-of-move test (movement.ts `planMove`: `checkStep(…, last && mode !==
 * 'squeeze')`, Session E). So a squeeze ended wherever the narrowed body could pass — an ally's square included — and
 * nothing looked at the rest of the body. Every other reader (adjacency, reach, others' moves, the map) still counts a
 * squeezing creature's whole space, so the camel was drawn, and played, on top of two monsters. The brain's squeeze plan
 * (brain.ts, S12) took any square the narrowed body could reach, with no end test either.
 *
 * The rule now: a creature never ends a move with any square of its space on another creature, a swarm excepted (RC p.201).
 * A squeeze ends where the narrowed body can END (`canOccupy` at the smaller size: walls, doors, creatures, conjurations)
 * AND no creature but a swarm stands on any square of the whole body there. Walls under the rest of the body are what the
 * squeeze is for, so only creatures are asked of those squares. The mid-path steps keep the pass-through test (a squeezed
 * body may pass its allies, as any mover may).
 */
import type { Cell, Combatant, EncounterState } from './types.js';
import type { Terrain } from './geometry.js';
import { canOccupy } from './geometry.js';
import { narrowBody } from './squeezeSpace1110.js';

/** The body a squeeze is judged with: one size narrower (a Medium or smaller creature squeezes at its own size). */
export function squeezedBody(mover: Combatant): Combatant {
  // 0.8.354: from the FULL size — a creature already squeezing stands in its narrowed space (squeezeSpace1110.ts).
  return narrowBody(mover);
}

/**
 * Can `mover` END a squeeze with its squeezed body anchored at `pos`?
 *
 * 0.8.354 (squeezeSpace1110.ts — a user's gHvMLTF6veC4YAFGjcww): a squeezing creature's space IS the narrowed body
 * now (RC p.203), for every reader. So the rule above is simply the engine's own: the body it will stand in — the
 * narrowed one — must be able to end there (`canOccupy`: walls, doors, creatures, conjurations). The 0.8.353 form of this
 * test also refused a square where the creature's WHOLE body would have covered another creature, because every other
 * reader still counted the whole body as its space; with that gone, keeping it would only stop a squeezer one square
 * short of whatever stands ahead of it down a passage (its phantom squares reach one square forward going east or south
 * and not at all going west or north), out of its own reach. The camel of that report now stands in ONE square beside
 * Anaxana and the wolf, and is drawn in one. The squeeze itself ends only where the whole body fits and covers nobody
 * (movement.ts `finishMove`), exactly as before.
 */
export function canEndSqueeze(state: EncounterState, t: Terrain, mover: Combatant, pos: Cell): { ok: boolean; reason?: string } {
  return canOccupy(state, t, squeezedBody(mover), pos);
}
