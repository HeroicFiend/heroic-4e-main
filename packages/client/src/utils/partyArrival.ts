/**
 * 0.8.366 lane F2 (the verifier's item 5, 1lD3s05x's table): where the party lands when it comes to another
 * map with the table. Before, each hero took the nearest free square to the middle of the view — beside the Map
 * Builder's own Guard Drake (counted only after the heroes had landed) and in among a hidden ambush the DM had set up
 * ahead. A DM wants the heroes to arrive together, clear of the map's creatures, and to drag them to their starting
 * squares: so the heroes take squares near the anchor with one clear square between them and any other creature when
 * the map has room (the nearest free squares when it has not), and a hero the DM already placed on the map (set up
 * ahead) keeps that square — the hero's own token takes it and the placeholder goes. Pure.
 */
import { placementCells, type PlacedFootprint } from './placementCells.js';

export interface ArrivalGrid {
  gridWidth: number;
  gridHeight: number;
  /** May a creature stand here (a map with floor tiles: only on floor). Absent = anywhere in the grid. */
  allowed?: (x: number, y: number) => boolean;
  /** Where the party gathers (the middle of the DM's view, or of the map). */
  anchor: { x: number; y: number };
}

/** Squares for creatures arriving together (one per size, in order), each clear of `others` by a square when it can be. */
export function arrivalCells(sizes: readonly number[], others: readonly PlacedFootprint[], grid: ArrivalGrid, party: readonly PlacedFootprint[] = []): Array<{ x: number; y: number }> {
  const maxRing = Math.max(16, grid.gridWidth, grid.gridHeight);
  const ring = others.map(t => ({ x: Math.round(t.x) - 1, y: Math.round(t.y) - 1, size: Math.max(1, Math.floor(t.size ?? 1)) + 2 }));
  const kept = new Set<string>();
  for (const r of ring) for (let dx = 0; dx < r.size; dx++) for (let dy = 0; dy < r.size; dy++) kept.add(`${r.x + dx},${r.y + dy}`);
  const base = { gridWidth: grid.gridWidth, gridHeight: grid.gridHeight, maxRing, ...(grid.allowed ? { allowed: grid.allowed } : {}) };
  // One after another, each next to the first (two equally near squares can be on either side of a creature).
  const gather = (occupied: readonly PlacedFootprint[]): Array<{ x: number; y: number }> => {
    const out: Array<{ x: number; y: number }> = [];
    const placed: PlacedFootprint[] = [];
    let anchor = grid.anchor;
    for (const n of sizes) {
      const [p] = placementCells(anchor, [n], { ...base, occupied: [...occupied, ...party, ...placed] });
      out.push(p);
      placed.push({ x: p.x, y: p.y, size: n });
      if (out.length === 1) anchor = p;
    }
    return out;
  };
  const clear = gather(ring);
  const fine = clear.every((p, i) => {
    const n = Math.max(1, Math.floor(sizes[i] || 1));
    for (let dx = 0; dx < n; dx++) for (let dy = 0; dy < n; dy++) {
      const x = p.x + dx; const y = p.y + dy;
      if (x < 0 || y < 0 || x >= grid.gridWidth || y >= grid.gridHeight || kept.has(`${x},${y}`)) return false;
      if (grid.allowed && !grid.allowed(x, y)) return false;
    }
    return true;
  });
  return fine ? clear : gather(others);
}

export interface ArrivingHero { id: string; characterId: string; size: number }
export interface WaitingHero { id: string; characterId: string; x: number; y: number; size?: number; floor?: number }

export interface PartyArrival {
  /** Each arriving hero's square on the new map (`floor` only when a placeholder named one). */
  moves: Array<{ id: string; x: number; y: number; floor?: number }>;
  /** Placeholders whose hero took their square (deleted: a hero has one token). */
  drop: string[];
}

/**
 * The party's squares on the map it comes to. `waiting` = hero tokens already on that map (the DM set it up ahead);
 * `others` = every other creature or object token on it (hidden ones too — an ambush is not walked into — and the map's
 * own tokens that go on the table with it).
 */
export function planPartyArrival(heroes: readonly ArrivingHero[], waiting: readonly WaitingHero[], others: readonly PlacedFootprint[], grid: ArrivalGrid): PartyArrival {
  const moves: PartyArrival['moves'] = [];
  const drop: string[] = [];
  const party: PlacedFootprint[] = [];
  const free: ArrivingHero[] = [];
  for (const h of heroes) {
    const there = waiting.find(w => w.characterId === h.characterId && w.id !== h.id && !drop.includes(w.id));
    if (there) {
      drop.push(there.id);
      moves.push({ id: h.id, x: there.x, y: there.y, ...(there.floor != null ? { floor: there.floor } : {}) });
      party.push({ x: there.x, y: there.y, size: h.size });
    } else free.push(h);
  }
  // A placeholder no arriving hero claimed is still a hero standing there (party, not a creature to keep clear of).
  for (const w of waiting) if (!drop.includes(w.id) && !heroes.some(h => h.id === w.id)) party.push({ x: w.x, y: w.y, size: w.size ?? 1 });
  if (free.length) {
    const spots = arrivalCells(free.map(h => h.size), others, grid, party);
    free.forEach((h, i) => moves.push({ id: h.id, x: spots[i].x, y: spots[i].y }));
  }
  return { moves, drop };
}
