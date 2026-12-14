/**
 * 0.8.351 (lane O-CONJ-A — owed from 0.8.348 F-CONJ "Honest gaps"): the seat's square pick for a placed conjuration,
 * grown from F-CONJ's one-square toast into a pane like the teleport window.
 *
 *  - the lit squares are the engine's own placement test over a terrain WITH the board's sight-blocking zones
 *    (`placementTerrainOf`): a square behind a Cloud of Darkness is no longer lit and then refused;
 *  - a card that conjures several things (Guardian Archons' three guardians, Tentacles of Cryonax's two tentacles,
 *    Spellplague Guardians' five, the Seven Keys' seven keybearers, the four Knights of Unyielding Valor) asks for that many
 *    squares, one tap each, a picked square leaving the lit set; the last tap sends the use with every square (the first
 *    is the use's `origin`, the rest `options.placements`);
 *  - the spirit companion is placed the same way (one square in its burst 20).
 * Pure functions; VttPage holds the pick in `provingPlacePick` and renders `ProvingPlacePanel`.
 */
import { buildTerrain, type TerrainSource } from '@heroic4e/shared/combat/geometry.js';
import { placementCells } from '@heroic4e/shared/combat/engine/conjurations.js';
import type { Command, PlayerView } from '@heroic4e/shared/combat/types.js';
import { sightZonesOf } from '../../engine/fog/engineSight.js';
import { cellBearing, placementOccupied, type PlacePick } from './engineUi.js';

type Cell = { x: number; y: number };

/** The terrain a placement is judged on: the view's battlefield with its sight-blocking zones (the engine's `ctx.terrain()`). */
export function placementTerrainOf(view: Pick<PlayerView, 'battlefield' | 'zones'>): ReturnType<typeof buildTerrain> {
  return buildTerrain(view.battlefield as unknown as TerrainSource, sightZonesOf(view.zones));
}

/** Start a pick: the squares the engine would accept, the number to pick. Null when the placer is not on the board. */
export function startPlacePick(
  view: Pick<PlayerView, 'battlefield' | 'zones' | 'combatants' | 'conjurations'>,
  power: { id: string; name: string },
  actorId: string,
  place: { range: number; count?: number },
): PlacePick | null {
  const actor = view.combatants.find(c => c.id === actorId);
  if (!actor) return null;
  const t = placementTerrainOf(view);
  const elevation = (view.battlefield as { elevation?: Record<string, number> }).elevation;
  const squares = placementCells(t, { id: actor.id, pos: actor.pos, sizeCells: actor.sizeCells, altitude: (actor as { altitude?: number }).altitude ?? 0 }, place.range, placementOccupied(view), elevation);
  return { powerId: power.id, actorId, name: power.name, range: place.range, squares, ...((place.count ?? 1) > 1 ? { count: place.count, picked: [] } : {}) };
}

/** How many squares the pick still wants. */
export function placePickRemaining(pick: PlacePick): number {
  return Math.max(0, (pick.count ?? 1) - (pick.picked?.length ?? 0));
}

/** A tap on a lit square: the pick with it taken (it leaves the lit set), and whether that was the last square. Null when
 *  the tap is not on a lit square (the map has it). */
export function placePickTap(pick: PlacePick | null, cell: Cell): { pick: PlacePick; done: boolean } | null {
  if (!pick || !pick.squares.some(c => c.x === cell.x && c.y === cell.y)) return null;
  const at = { x: cell.x, y: cell.y };
  const picked = [...(pick.picked ?? []), at];
  const next: PlacePick = { ...pick, picked, squares: pick.squares.filter(c => c.x !== at.x || c.y !== at.y) };
  return { pick: next, done: picked.length >= (pick.count ?? 1) };
}

/** Take back the last picked square (it is lit again). */
export function placePickUndo(pick: PlacePick): PlacePick {
  const picked = [...(pick.picked ?? [])];
  const last = picked.pop();
  if (!last) return pick;
  return { ...pick, picked, squares: [...pick.squares, last] };
}

/** The use a finished pick sends: the first square is the origin, the others ride `options.placements`. */
export function placeCommandOf(pick: PlacePick, type: 'Attack' | 'UsePower', extra: { augment?: number } = {}): Extract<Command, { type: 'Attack' | 'UsePower' }> {
  const [first, ...rest] = pick.picked ?? [];
  // 0.8.351 (O-CONJ-B): the augment tier picked in the pane rides the use.
  const options = { ...(rest.length ? { placements: rest } : {}), ...(extra.augment ? { augment: extra.augment } : {}) };
  return {
    type, actorId: pick.actorId, powerId: pick.powerId, targetIds: [], origin: first, cells: [first],
    ...(Object.keys(options).length ? { options } : {}),
  } as Extract<Command, { type: 'Attack' | 'UsePower' }>;
}

/**
 * 0.8.351 (lane O-CONJ-C — owed from O-CONJ-A: "the pane has no fallback square buttons (map taps only)"): the lit squares
 * as buttons, for a seat whose map tap is unavailable (the board off screen, a screen reader, a phone whose tap lands on a
 * token). The squares nearest the nearest enemy the seat can see come first (the hero bot's rule), then the nearest to the
 * placer; each is named by its distance and bearing from the placer and, beside an enemy, by that enemy ("2 squares
 * north-east, beside Orc Raider (12,5)"). At most `limit`.
 */
export function placeFallbackChoices(
  pick: PlacePick,
  view: Pick<PlayerView, 'combatants'>,
  limit = 8,
): Array<{ key: string; label: string; cell: Cell }> {
  const actor = view.combatants.find(c => c.id === pick.actorId);
  if (!actor) return [];
  const foes = view.combatants.filter(c => c.side !== actor.side && c.wound !== 'dead' && c.kind !== 'object');
  const cheb = (a: Cell, b: Cell): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const nearFoe = (c: Cell): { d: number; name: string | null } => {
    let best = { d: Infinity, name: null as string | null };
    for (const f of foes) {
      const d = cheb(c, f.pos);
      if (d < best.d) best = { d, name: f.name };
    }
    return best;
  };
  const ranked = [...pick.squares].sort((a, b) => nearFoe(a).d - nearFoe(b).d || cheb(actor.pos, a) - cheb(actor.pos, b) || (a.y - b.y) || (a.x - b.x));
  return ranked.slice(0, limit).map(c => {
    const d = cheb(actor.pos, c);
    const foe = nearFoe(c);
    const beside = foe.d <= 1 && foe.name ? `, beside ${foe.name}` : '';
    return { key: `${c.x},${c.y}`, label: `${d} square${d === 1 ? '' : 's'} ${cellBearing(actor.pos, c)}${beside} (${c.x},${c.y})`, cell: { x: c.x, y: c.y } };
  });
}
