/**
 * 0.8.351 (T-RULES; Bc4CnzHU9Ugt7mFc48mX — "Iron Circle Enforcer completes charge even though knocked prone by
 * Phantom Chasm"): the squares where a step knocks this mover prone — a zone whose `onEnter` lays prone on it (Phantom
 * Chasm: "Any enemy that enters the zone falls prone").
 *
 * The engine ends a move where its mover falls prone (`moveMustEnd`: prone walks only by crawling) and, from 0.8.351, a
 * charge that falls prone makes no charge attack (`finishCharge`). The brain's own path search knew neither: in the
 * reporter's room it walked two squares away from Bledo and charged back into the chasm square beside him. With these
 * squares known, a charge leg never steps into one, and a walk may END in one (falling prone there costs nothing the move
 * still needed) but never passes through it.
 *
 * Read from the zone as the engine reads it on entry (`enterZonesAndAuras`): the onEnter field's filter against the
 * zone's owner, the once-per-turn receipt, and a step within a zone the mover already stands in is no entry (unless the
 * zone says "enters or moves within").
 */
import type { Combatant, Effect, EncounterState } from '../combat/types.js';
import { footprintCells, keyOf } from '../combat/geometry.js';
import { insideZone, zoneFilterMatches } from '../combat/engine/effects.js';

function knocksProne(effects: readonly Effect[] | undefined): boolean {
  return (effects ?? []).some(e => e.kind === 'knockProne' || (e.kind === 'condition' && e.condition === 'prone'));
}

/** The zone square keys a step into would knock `mover` prone (empty when it is already prone). */
export function proneOnEntryCells(state: EncounterState, mover: Combatant): Set<string> {
  const out = new Set<string>();
  if (mover.conditions.some(x => x.kind === 'prone')) return out;
  const here = new Set(footprintCells(mover.pos, mover.sizeCells).map(keyOf));
  for (const z of state.zones) {
    if (!knocksProne(z.effects.onEnter)) continue;
    const owner = state.combatants[z.ownerId];
    if (!owner) continue;
    if (!zoneFilterMatches(z.effects, owner, mover, 'onEnter')) continue;
    if (z.enteredThisTurn.includes(mover.id)) continue;
    if (!z.effects.movesWithin && insideZone(z, here, mover)) continue;
    for (const k of z.cells) out.add(k);
  }
  return out;
}

/** Would `mover`, standing on `cell` (its footprint anchored there), have stepped into one of `cells`? */
export function footprintInto(cells: ReadonlySet<string>, mover: Combatant, cell: { x: number; y: number }): boolean {
  if (cells.size === 0) return false;
  return footprintCells(cell, mover.sizeCells).some(f => cells.has(keyOf(f)));
}
