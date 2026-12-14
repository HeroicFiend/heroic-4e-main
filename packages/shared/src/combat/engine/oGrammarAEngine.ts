/**
 * 0.8.351 — lane O-GRAMMAR-A (the Nov 5 everything release, OWED-1105 item 11): the engine halves of the lane's grammar
 * items, in their own module so effects.ts / commands.ts / triggers.ts change by a call each.
 *
 *  - item 4: zones that change size on a Sustain line (Incendiary Cloud, Yan-C-Bin's Breath) — bursts through D-GRAMMAR's
 *    `resizeZone`, blasts here (a blast keeps the corner nearest its owner), and a zone that comes to occupy no square ends.
 */
import type { AreaSpec, Cell, Combatant, Effect, Zone } from '../types.js';
import type { Ctx } from './ctx.js';
import { keyOf } from '../geometry.js';
import { rollDice } from './ctx.js';
import { endZone } from './effects.js';
import { resizeZone } from './dGrammarEngine.js';

/** The square box a blast zone fills: its corners and its side. Null for anything that is not a full square of cells. */
function blastBox(zone: Zone): { x0: number; y0: number; side: number } | null {
  if (!zone.cells.length) return null;
  const xs = zone.cells.map(k => parseInt(k.split(',')[0], 10));
  const ys = zone.cells.map(k => parseInt(k.split(',')[1], 10));
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const side = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0) + 1;
  return { x0, y0, side };
}

/**
 * Item 4: change the size of the zone a sustain keeps by `by` squares ("The zone's size increases by 1" — Incendiary Cloud;
 * "reduce the zone's size by 1 square … If the zone occupies 0 squares, it ends" — Yan-C-Bin's Breath). A burst is
 * re-measured by D-GRAMMAR's `resizeZone`; a BLAST (a square of cells beside its owner) grows or shrinks from the corner
 * nearest its owner, so it stays a blast of the owner's. A zone left with no square ends.
 */
export function resizeSustainedZone(ctx: Ctx, zone: Zone, by: number, max: number | undefined, why: string, min?: number): void {
  const shape = zone.shape;
  // "(to a minimum of burst 1)" — Feylights: never below the printed floor.
  if (min != null && shape && 'size' in shape && typeof shape.size === 'number' && shape.size + by < min) by = Math.min(0, min - shape.size);
  if (!shape) { ctx.emit({ type: 'NotAutomated', combatantId: zone.ownerId, text: `${zone.label}: the zone's size changes (${why}) — resize it by hand`, where: 'zone' }); return; }
  if (shape.kind === 'closeBurst' || shape.kind === 'areaBurst') {
    // Burst 0 is one square; a burst shrunk below it occupies none.
    if (shape.size + by < 0) { ctx.note(`${zone.label}: the zone shrinks to nothing and ends (${why})`, 'info'); endZone(ctx, zone, 'ended'); return; }
    resizeZone(ctx, zone, by, max, why);
    return;
  }
  if (shape.kind !== 'closeBlast') {
    ctx.emit({ type: 'NotAutomated', combatantId: zone.ownerId, text: `${zone.label}: the zone's size changes (${why}) — only a burst or a blast zone is resized by the engine; resize it by hand`, where: 'zone' });
    return;
  }
  const box = blastBox(zone);
  const owner = ctx.maybe(zone.ownerId);
  if (!box || !owner) return;
  const next = Math.max(0, max != null ? Math.min(max, shape.size + by) : shape.size + by);
  if (next === 0) { ctx.note(`${zone.label}: the zone shrinks to nothing and ends (${why})`, 'info'); endZone(ctx, zone, 'ended'); return; }
  if (next === shape.size) { ctx.note(`${zone.label}: the zone stays a blast ${next}`, 'info'); return; }
  // The corner nearest the owner stays put; the box grows away from it (or shrinks toward it).
  const cx = owner.pos.x <= box.x0 + (box.side - 1) / 2 ? box.x0 : box.x0 + box.side - 1;
  const cy = owner.pos.y <= box.y0 + (box.side - 1) / 2 ? box.y0 : box.y0 + box.side - 1;
  const dx = cx === box.x0 ? 1 : -1;
  const dy = cy === box.y0 ? 1 : -1;
  const cells: string[] = [];
  for (let i = 0; i < next; i++) for (let j = 0; j < next; j++) cells.push(keyOf({ x: cx + dx * i, y: cy + dy * j }));
  zone.cells = cells;
  zone.shape = { ...shape, size: next } as AreaSpec;
  ctx.invalidateTerrain();
  ctx.emit({ type: 'ZoneMoved', zoneId: zone.id, cells: zone.cells });
  ctx.note(`${zone.label}: the zone ${next > shape.size ? 'grows' : 'shrinks'} to blast ${next} (${why})`, 'good');
}

/** Item 4: what a sustain of `zone` does besides keeping it — the zone's `onSustain` list, applied by its owner. */
export function zoneSustainEffects(ctx: Ctx, owner: Combatant, zone: Zone, apply: (list: Effect[], env: { actorId: string; targetId: string; label: string; where: 'zone'; zoneId: string; areaCells: Cell[]; origin?: Cell; powerId?: string; pausable: boolean; canDefer: boolean }) => unknown,
  /** 0.8.351 (O-GRAMMAR-C item 5): another Sustain line's list (Feylights' Sustain Standard), in place of the zone's own. */
  list: Effect[] = zone.onSustain ?? []): void {
  if (!list.length) return;
  // The zone's own squares are the area its "each creature within the zone" names.
  const areaCells = zone.cells.map(k => { const [x, y] = k.split(',').map(n => parseInt(n, 10)); return { x, y }; });
  // 0.8.353 (O-GRAMMAR-D — Call of Letherna: "you pull each enemy within the zone 1 square toward the origin of the zone's burst"):
  // the sustain's forced moves are made from the zone's centre square, as an area burst's are from its origin.
  const xs = areaCells.map(c => c.x), ys = areaCells.map(c => c.y);
  const origin = areaCells.length ? { x: Math.floor((Math.min(...xs) + Math.max(...xs)) / 2), y: Math.floor((Math.min(...ys) + Math.max(...ys)) / 2) } : undefined;
  apply(list, { actorId: owner.id, targetId: owner.id, label: `${zone.label} (sustained)`, where: 'zone', zoneId: zone.id, areaCells, ...(origin ? { origin } : {}), ...(zone.sourcePowerId ? { powerId: zone.sourcePowerId } : {}), pausable: false, canDefer: false });
}

/** Item 6: a response's printed chance ("roll a d20. On a 10 or higher, …") — rolled, logged, and judged. */
export function chanceHolds(ctx: Ctx, owner: Combatant, chance: { die: string; min: number; text: string }, label: string): boolean {
  const r = rollDice(ctx, chance.die, { label });
  ctx.emit({ type: 'RollMade', kind: 'other', combatantId: owner.id, expr: chance.die, breakdown: r.breakdown, value: r.total, label, dice: r.dice });
  const ok = r.total >= chance.min;
  ctx.note(`${label} — ${chance.die} rolled ${r.total}: ${ok ? chance.text : 'nothing happens'}`, 'info');
  return ok;
}
