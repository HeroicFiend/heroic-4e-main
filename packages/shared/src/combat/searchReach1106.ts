/**
 * 0.8.353 (lane O-FLOW-UX2; OWED-0.8.351-after "O-ROUTE-UX": "the engine's Search is not bounded by sight
 * (movement.ts:1524)"): how far an active Perception check (the Search command, `searchForHidden`) reaches.
 *
 * Before: the search rolled against every creature hidden from the searcher, wherever it was — a goblin behind two
 * walls and a closed door could be "found" from across the dungeon, while the map shaded only the squares the hero
 * sees (O-ROUTE-UX's `searchSquares`).
 *
 * The rule now: a search reaches a hidden creature when a line from the searcher's space to the creature's space is not
 * stopped by rock, a closed door or a wall — the sight lines of the map (the centre lines, then PHB p.273's corner
 * lines), judged as lines of EFFECT, so a cloud, darkness or a fog bank does NOT stop it. RC p.186: Perception is "the
 * ability to notice … by sight and hearing"; a creature hiding in a fog bank or in the dark is hidden BY that
 * concealment (RC p.188, Stealth: superior cover or total concealment), and a search that could never reach into the
 * concealment that hides it could never find anything hidden that way. The walls stop it, as a table's DM would rule
 * "you can't search the next room from here". No range: sight has none in 4e, and the delve's rooms are lit.
 *
 * One rule for both ends: the engine (`hiddenFromSearcher`) and the map's search shading (`searchSquares`, client
 * routeUx1105.ts) both call `searchReachesSquare`/`searchReaches`, so the shaded squares are exactly where a search can
 * find someone.
 */
import type { Cell } from './types.js';
import { cornerLinesClear, footprintCells, lineClear, type Terrain } from './geometry.js';

export interface SearchSpace { pos: Cell; sizeCells?: number }

/** Can a search from `searcher`'s space reach the space `pos`/`size`? Walls, rock and closed doors stop it; clouds,
 *  darkness and fog do not (see the module note). */
export function searchReaches(t: Terrain, searcher: SearchSpace, target: SearchSpace): boolean {
  const aSize = Math.max(1, searcher.sizeCells ?? 1);
  const bSize = Math.max(1, target.sizeCells ?? 1);
  for (const a of footprintCells(searcher.pos, aSize)) {
    for (const b of footprintCells(target.pos, bSize)) {
      if (lineClear(t, a, b, 'effect')) return true;
    }
  }
  return cornerLinesClear(t, searcher.pos, aSize, target.pos, bSize, 'effect');
}

/** One square: the map's search shading asks this for each square around the searcher. */
export function searchReachesSquare(t: Terrain, searcher: SearchSpace, cell: Cell): boolean {
  return searchReaches(t, searcher, { pos: cell, sizeCells: 1 });
}
