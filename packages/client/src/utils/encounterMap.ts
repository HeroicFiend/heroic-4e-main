/**
 * 0.8.367 (ohCi0atm): "the way encounters are laid out in the 4E published works ... They always include a map
 * of the area, with the starting location of enemies already picked out. ... You can't pre-set a map with tokens on it
 * for later use."
 *
 * A saved encounter (its prep document's `payload`, `encounters/{id}`) may carry one map and, on it, a starting square for
 * each creature of its roster and notes pinned to squares (published encounters call them Features of the Area). It is
 * kept in `payload.map`; an encounter without it is the encounter it always was, and a save from before this release has
 * none (nothing is added to it until a map is chosen).
 *
 *   payload.map = { mapId, mapName, ownerUid, places: [{ row, n, x, y, floor? }], pins: [{ id, x, y, floor?, text }] }
 *
 * `row` is the roster row's `key` and `n` the creature's number within that row (0 = the first of "Kobold ×3"), so three
 * kobolds have three squares. A square is the creature's top-left square; a Large creature covers 2x2 from there
 * (CREATURE_SIZE_CELLS). At the table (VttPage "Set this encounter up") each creature goes on its square; one with no
 * square goes where the DM is looking, as Place on Map does.
 */
import { CREATURE_SIZE_CELLS, type CreatureSize } from '../engine/types.js';

export interface EncounterPlace { row: string; n: number; x: number; y: number; floor?: number }
export interface EncounterPin { id: string; x: number; y: number; floor?: number; text: string }
export interface EncounterMapPlan {
  mapId: string;
  mapName: string;
  /** Whose My Content the map is in (users/{ownerUid}/editorMaps/{mapId}). */
  ownerUid: string;
  places: EncounterPlace[];
  pins: EncounterPin[];
}

/** What the planner needs of a roster row. */
export interface PlanRow { key: string; name: string; qty: number; size?: string | null; ally?: boolean }

export const ENCOUNTER_PIN_MAX = 200;
export const ENCOUNTER_PINS_LIMIT = 60;

const SIZES = new Set(['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan']);
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null);

/** A creature size word as the map knows it (anything else is medium). */
export function sizeOf(size: unknown): CreatureSize {
  return typeof size === 'string' && SIZES.has(size.toLowerCase()) ? size.toLowerCase() as CreatureSize : 'medium';
}

/** How many squares wide a creature of this size stands (Tiny and Small take one, as Medium). */
export function footprint(size: unknown): number {
  return CREATURE_SIZE_CELLS[sizeOf(size)] ?? 1;
}

/** The map an encounter carries, cleaned (bad rows dropped), or null when it carries none. */
export function readEncounterMap(payload: unknown): EncounterMapPlan | null {
  const o = payload && typeof payload === 'object' ? (payload as Record<string, unknown>).map : null;
  if (!o || typeof o !== 'object') return null;
  const m = o as Record<string, unknown>;
  if (typeof m.mapId !== 'string' || !m.mapId) return null;
  const places: EncounterPlace[] = [];
  const seen = new Set<string>();
  for (const p of Array.isArray(m.places) ? m.places : []) {
    if (!p || typeof p !== 'object') continue;
    const r = p as Record<string, unknown>;
    const x = int(r.x), y = int(r.y), n = int(r.n), floor = int(r.floor);
    if (typeof r.row !== 'string' || !r.row || x == null || y == null || n == null || n < 0 || x < 0 || y < 0) continue;
    const k = `${r.row}#${n}`;
    if (seen.has(k)) continue;
    seen.add(k);
    places.push({ row: r.row, n, x, y, ...(floor ? { floor } : {}) });
  }
  const pins: EncounterPin[] = [];
  for (const p of Array.isArray(m.pins) ? m.pins : []) {
    if (!p || typeof p !== 'object') continue;
    const r = p as Record<string, unknown>;
    const x = int(r.x), y = int(r.y), floor = int(r.floor);
    const text = typeof r.text === 'string' ? r.text.trim().slice(0, ENCOUNTER_PIN_MAX) : '';
    if (x == null || y == null || x < 0 || y < 0 || !text) continue;
    pins.push({ id: typeof r.id === 'string' && r.id ? r.id : `pin-${pins.length + 1}`, x, y, ...(floor ? { floor } : {}), text });
    if (pins.length >= ENCOUNTER_PINS_LIMIT) break;
  }
  return {
    mapId: m.mapId,
    mapName: typeof m.mapName === 'string' && m.mapName.trim() ? m.mapName.trim().slice(0, 120) : 'Map',
    ownerUid: typeof m.ownerUid === 'string' ? m.ownerUid : '',
    places, pins,
  };
}

/** The places that still belong to the roster: a row taken out, or a count lowered, takes its squares with it. */
export function prunePlaces(places: readonly EncounterPlace[], rows: readonly PlanRow[]): EncounterPlace[] {
  const qty = new Map(rows.map(r => [r.key, Math.max(0, Math.trunc(r.qty || 0))]));
  return places.filter(p => (qty.get(p.row) ?? 0) > p.n);
}

/** One creature of the roster: its row, its number in the row, the name it is shown under, its size. */
export interface PlanSlot { row: string; n: number; label: string; size: CreatureSize; ally: boolean }

/** Every creature of the roster, one slot each ("Kobold 1", "Kobold 2"; a single creature keeps its name). */
export function rosterSlots(rows: readonly PlanRow[]): PlanSlot[] {
  const out: PlanSlot[] = [];
  for (const r of rows) {
    const q = Math.max(0, Math.trunc(r.qty || 0));
    for (let n = 0; n < q; n++) {
      out.push({ row: r.key, n, label: q > 1 ? `${r.name} ${n + 1}` : r.name, size: sizeOf(r.size), ally: !!r.ally });
    }
  }
  return out;
}

/** The squares a creature standing at (x, y) covers. */
export function coveredCells(x: number, y: number, size: unknown): string[] {
  const f = footprint(size);
  const out: string[] = [];
  for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) out.push(`${x + dx},${y + dy}`);
  return out;
}

export type PlaceRefusal = 'off-map' | 'occupied';

/**
 * Can this creature (row, n) stand with its top-left on (x, y) of this floor? Its whole footprint must be on the map, and
 * no other creature of the encounter may stand on any of those squares (its own earlier square does not count).
 */
export function canPlace(
  places: readonly EncounterPlace[], rows: readonly PlanRow[], slot: { row: string; n: number },
  at: { x: number; y: number; floor?: number }, grid: { width: number; height: number },
): { ok: true } | { ok: false; why: PlaceRefusal } {
  const sizes = new Map(rows.map(r => [r.key, r.size]));
  const f = footprint(sizes.get(slot.row));
  if (at.x < 0 || at.y < 0 || at.x + f > grid.width || at.y + f > grid.height) return { ok: false, why: 'off-map' };
  const mine = new Set(coveredCells(at.x, at.y, sizes.get(slot.row)));
  const floor = at.floor ?? 0;
  for (const p of places) {
    if (p.row === slot.row && p.n === slot.n) continue;
    if ((p.floor ?? 0) !== floor) continue;
    if (coveredCells(p.x, p.y, sizes.get(p.row)).some(c => mine.has(c))) return { ok: false, why: 'occupied' };
  }
  return { ok: true };
}

/** The places with this creature on (x, y) (its earlier square, if any, replaced). */
export function placeSlot(places: readonly EncounterPlace[], slot: { row: string; n: number }, at: { x: number; y: number; floor?: number }): EncounterPlace[] {
  const rest = places.filter(p => !(p.row === slot.row && p.n === slot.n));
  return [...rest, { row: slot.row, n: slot.n, x: at.x, y: at.y, ...(at.floor ? { floor: at.floor } : {}) }];
}

/** The places without this creature (it goes back to the unplaced list). */
export function unplaceSlot(places: readonly EncounterPlace[], slot: { row: string; n: number }): EncounterPlace[] {
  return places.filter(p => !(p.row === slot.row && p.n === slot.n));
}

/** The plan as it is saved (no empty map: an encounter with no map chosen saves no `map` key at all). */
export function planForSave(plan: EncounterMapPlan | null, rows: readonly PlanRow[]): EncounterMapPlan | null {
  if (!plan || !plan.mapId) return null;
  return {
    mapId: plan.mapId, mapName: plan.mapName, ownerUid: plan.ownerUid,
    places: prunePlaces(plan.places, rows).map(p => ({ row: p.row, n: p.n, x: p.x, y: p.y, ...(p.floor ? { floor: p.floor } : {}) })),
    pins: plan.pins.filter(p => p.text.trim()).slice(0, ENCOUNTER_PINS_LIMIT)
      .map(p => ({ id: p.id, x: p.x, y: p.y, ...(p.floor ? { floor: p.floor } : {}), text: p.text.trim().slice(0, ENCOUNTER_PIN_MAX) })),
  };
}

// ── At the table ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The square each creature of a set-up encounter starts on: group `i` (the roster row at index i, in the order the
 * saved roster lists them — resolveEncounterRoster keeps that order) and creature `n` of the group. Null = no square
 * was picked (the table places it where the DM is looking). A square the map no longer has room for (the map was made
 * smaller since) counts as none.
 */
export function startingSquares(plan: EncounterMapPlan, rowKeys: readonly (string | undefined)[], grid?: { width: number; height: number }) {
  const byKey = new Map(plan.places.map(p => [`${p.row}#${p.n}`, p]));
  return (group: number, n: number, size?: unknown): { x: number; y: number; floor: number } | null => {
    const key = rowKeys[group];
    if (!key) return null;
    const p = byKey.get(`${key}#${n}`);
    if (!p) return null;
    const f = footprint(size);
    if (grid && (p.x + f > grid.width || p.y + f > grid.height)) return null;
    return { x: p.x, y: p.y, floor: p.floor ?? 0 };
  };
}

/** A token an encounter's set-up placed carries the encounter's id (`fromEncounter`). */
export interface EncounterPlaced { id: string; mapId?: string | null; fromEncounter?: string | null; characterId?: string | null }

/**
 * The rule for setting an encounter up a second time (doing it twice must not double the creatures): the creatures this
 * encounter placed on that map before — and only those; never a hero, never a creature placed by hand — are taken off
 * and placed again at their starting squares. The DM is asked first, by count.
 */
export function placedByEncounter(tokens: readonly EncounterPlaced[], encounterId: string, mapId: string): string[] {
  return tokens.filter(t => t.fromEncounter === encounterId && t.mapId === mapId && !t.characterId).map(t => t.id);
}
