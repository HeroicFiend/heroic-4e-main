/**
 * 0.8.348 — lane D-GRAMMAR (the everything release): the engine halves of the lane's grammar items, in their own module
 * so effects.ts / turns.ts / commands.ts / triggers.ts change by a call each.
 *
 *  - item 2: conditions that last exactly as long as the owner's zone ("Until the zone ends, you are slowed");
 *  - item 5: zones that change size (World in Winter's own growth).
 */
import type { AreaSpec, Cell, Combatant, ConditionKind, Zone } from '../types.js';
import type { Ctx } from './ctx.js';
import { chebyshev, keyOf } from '../geometry.js';
import { addCondition, zoneCellsFor, checkContingentDurations } from './effects.js';

/** The burst a zone's cells are measured as — only bursts resize (a blast or a wall has no centre to grow from). */
function burstSize(shape: AreaSpec | undefined): number | null {
  if (!shape) return null;
  if (shape.kind === 'closeBurst' || shape.kind === 'areaBurst') return shape.size;
  return null;
}

/** The square a zone is centred on: the creature it follows, else the middle of its cells (a burst is a square). */
function zoneCentre(ctx: Ctx, zone: Zone): { cell: Cell; on: Combatant | null } | null {
  const on = zone.follows ? ctx.maybe(zone.follows) ?? null : null;
  if (on) return { cell: { x: on.pos.x, y: on.pos.y }, on };
  if (!zone.cells.length) return null;
  const xs = zone.cells.map(k => parseInt(k.split(',')[0], 10));
  const ys = zone.cells.map(k => parseInt(k.split(',')[1], 10));
  return { cell: { x: Math.floor((Math.min(...xs) + Math.max(...xs)) / 2), y: Math.floor((Math.min(...ys) + Math.max(...ys)) / 2) }, on: null };
}

/**
 * Item 5: change a burst zone's size by `by` squares (a negative `by` shrinks it), never past `max` nor below 0. A zone
 * that follows a creature is re-measured from that creature's square; any other from its own centre. Returns the new size,
 * or null when the zone cannot be resized (not a burst) — the caller says so.
 */
export function resizeZone(ctx: Ctx, zone: Zone, by: number, max: number | undefined, why: string): number | null {
  const size = burstSize(zone.shape);
  const owner = ctx.maybe(zone.ownerId);
  if (size == null || !zone.shape || !owner) {
    ctx.emit({ type: 'NotAutomated', combatantId: zone.ownerId, text: `${zone.label}: the zone's size changes (${why}) — only a burst zone can be resized by the engine; resize it by hand`, where: 'zone' });
    return null;
  }
  const next = Math.max(0, max != null ? Math.min(max, size + by) : size + by);
  if (next === size) {
    ctx.note(`${zone.label}: the zone is already ${max != null && size >= max ? `at its largest (burst ${size})` : `burst ${size}`}`, 'info');
    return size;
  }
  const centre = zoneCentre(ctx, zone);
  if (!centre) return null;
  const shape = { ...zone.shape, size: next } as AreaSpec;
  zone.shape = shape;
  // A close burst is measured from its creature's footprint; any other burst from the centre square.
  const from = centre.on ?? owner;
  zone.cells = (centre.on ? zoneCellsFor(ctx, from, shape, centre.on.pos) : zoneCellsFor(ctx, owner, { kind: 'areaBurst', size: next, within: 99 } as AreaSpec, centre.cell)).map(keyOf);
  ctx.invalidateTerrain();
  ctx.emit({ type: 'ZoneMoved', zoneId: zone.id, cells: zone.cells });
  ctx.note(`${zone.label}: the zone ${next > size ? 'grows' : 'shrinks'} to burst ${next} (${why})`, 'good');
  checkContingentDurations(ctx);
  return next;
}

/** Item 5: the zones of `c` that grow by themselves at the end of its turn (World in Winter). */
export function growZonesAtTurnEnd(ctx: Ctx, c: Combatant): void {
  for (const z of [...ctx.s.zones]) {
    const g = z.grow;
    if (z.ownerId !== c.id || !g || g.at !== 'ownerTurnEnd') continue;
    const kw = (c.history.hitEnemyKeywordsThisTurn ?? []).map(k => k.toLowerCase());
    const hit = g.hitKeyword ? kw.includes(g.hitKeyword.toLowerCase()) : (c.history.hitThisTurn ?? []).some(id => ctx.maybe(id)?.side !== c.side);
    if (!hit) continue;
    resizeZone(ctx, z, g.by, g.max, g.hitKeyword ? `${c.name} hit an enemy with a ${g.hitKeyword} attack power this turn` : `${c.name} hit an enemy this turn`);
  }
}

/** Item 2: "Until the zone ends, you are slowed" — the owner's conditions held on the zone's own life. The clock is the
 *  engine's `while`/`inZone` on that zone: the zone follows its owner, so the owner stands in it for as long as it lasts. */
export function applyZoneOwnerConditions(ctx: Ctx, owner: Combatant, zone: Zone, kinds: readonly ConditionKind[], label: string): void {
  for (const kind of kinds) {
    addCondition(ctx, owner, kind, { kind: 'while', state: 'inZone', subjectId: owner.id, zoneId: zone.id }, { sourceId: owner.id, sourceLabel: label });
  }
}

/** Item 8 (Underfoot Hustle: "You can move through squares occupied by enemies, but you must end your movement in an
 *  unoccupied square"): the mover's shifts may cross enemies' squares for the rest of its turn — the engine's existing
 *  `shiftThroughEnemies` trait (Pitted Flowstone), granted by a `custom` condition on a this-turn clock. Shifts only; a
 *  walk still stops at an enemy. Granted once (a second shift of the same card does not stack another). */
export function grantShiftThroughEnemies(ctx: Ctx, mover: Combatant, label: string): void {
  if (mover.conditions.some(x => x.kind === 'custom' && x.data?.grantsTrait === 'shiftThroughEnemies' && x.sourceLabel === label)) return;
  // 0.8.351 (O-GRAMMAR-B item 1): `oneShift` — the permission is this shift's; it ends with the shift's walk (or with the
  // effect, when the shift is not taken), never lasting to another shift the same turn. The this-turn clock is the backstop.
  addCondition(ctx, mover, 'custom', 'thisTurn', { sourceId: mover.id, sourceLabel: label, data: { grantsTrait: 'shiftThroughEnemies', oneShift: true, text: `${label}: this shift can pass through enemies' squares` } });
}

/** Item 12: the enemy of `actor` (other than the mover, standing, not an object) a forced move "to a square adjacent to an
 *  enemy" is aimed beside when nobody picks — the one nearest the mover, ties by id. */
export function nearestEnemyAnchor(ctx: Ctx, actor: Combatant, mover: Combatant): Combatant | null {
  const cands = ctx.living().filter(c => c.id !== mover.id && c.side !== actor.side && c.kind !== 'object' && !c.status.dead && !c.status.removed);
  cands.sort((a, b) => chebyshev(a.pos, mover.pos) - chebyshev(b.pos, mover.pos) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return cands[0] ?? null;
}

/** Item 2: whether a zone's end ("as a free action during your turn") may be taken now by its owner. */
export function zoneEndTurnReason(ctx: Ctx, zone: Zone, c: Combatant): string | null {
  if (!zone.endOwnTurn) return null;
  return ctx.turnId() === c.id ? null : `${zone.label} can be ended only during ${c.name}'s own turn`;
}
