/**
 * 0.8.351 (lane O-CONJ-A — owed from 0.8.348 F-CONJ "Honest gaps"): the squares a placed conjuration goes in.
 *
 * F-CONJ gave a one-conjuration card a picked square (`conjure.placement`: the use's `origin`). Cards that conjure
 * SEVERAL ("You conjure three elemental guardians, each in an unoccupied square in the burst" — Guardian Archons; two
 * icy tentacles — Tentacles of Cryonax; five guardians — Spellplague Guardians; seven keybearers — Call Forth the Seven
 * Keys; four ghostly knights — Knights of Unyielding Valor) and the shaman's spirit companion stood beside the caster.
 * Now each is placed: the first square is the use's `origin`, the rest `AttackOptions.placements` in the order the seat
 * picked them; every square passes the same tests (within range of the caster, inside the map, not solid, unoccupied,
 * seen, line of effect) and no two are the same. The seat's pick lights exactly these squares
 * (`conjurations.ts placementCells`).
 */
import type { Cell, Combatant, Effect } from '../types.js';
import type { Ctx } from './ctx.js';
import type { UsePowerOpts } from './attack.js';
import { footprintCells, footprintDistance, hasLineOfEffect, isSolid, keyOf, sightToSquare } from '../geometry.js';

type Conjure = Extract<Effect, { kind: 'conjure' }>;

/** The squares the use names for this conjure (origin first), or why it names the wrong number. */
export function placementSquaresOf(conjure: Conjure, opts: Pick<UsePowerOpts, 'origin' | 'options'>): { squares: Cell[] } | { why: string } {
  const count = Math.max(1, conjure.count ?? 1);
  const origin = opts.origin;
  if (!origin || !Number.isInteger(origin.x) || !Number.isInteger(origin.y)) return { why: 'needs a conjuration origin square' };
  const rest = count > 1 ? (opts.options?.placements ?? []) : [];
  const squares = [origin, ...rest.slice(0, count - 1)];
  if (squares.length < count) return { why: `needs ${count} squares for its ${count} conjurations (${squares.length} picked)` };
  if (squares.some(c => !Number.isInteger(c.x) || !Number.isInteger(c.y))) return { why: 'a conjuration square is not a square of the map' };
  if (new Set(squares.map(keyOf)).size !== squares.length) return { why: 'each conjuration needs a square of its own' };
  return { squares };
}

/** The engine's tests for one picked square (F-CONJ's `formAndPlacementReasons`, square by square). */
export function placementSquareReasons(ctx: Ctx, actor: Combatant, origin: Cell, range: number): string[] {
  const reasons: string[] = [];
  const terrain = ctx.terrain();
  if (footprintDistance(actor.pos, actor.sizeCells, origin, 1) > range) reasons.push(`conjuration origin is outside range ${range}`);
  const occupied = Object.values(ctx.s.combatants).some(c => !c.status.dead && !c.status.removed && footprintCells(c.pos, c.sizeCells).some(f => keyOf(f) === keyOf(origin)))
    || ctx.s.conjurations.some(c => c.blocks === 'all' && c.cells.includes(keyOf(origin)));
  if (isSolid(terrain, origin) || occupied) reasons.push('conjuration origin must be an unoccupied square');
  if (!sightToSquare(terrain, actor, origin, ctx.s.battlefield.elevation?.[keyOf(origin)] ?? 0)) reasons.push('no line of sight to the conjuration origin');
  if (!footprintCells(actor.pos, actor.sizeCells).some(f => hasLineOfEffect(terrain, f, origin, 1))) reasons.push('no line of effect to the conjuration origin');
  return reasons;
}
