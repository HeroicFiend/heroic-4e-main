/**
 * 0.8.353 (lane T-WALLS2 — T-WALLS's by-hand list): what a WALL does once it stands, beyond its squares and its clock.
 *
 *   - its HEIGHT: "The wall can be up to 6 squares high" (Ember Wall), "2 squares high" (Blade Barrier), "up to 3 squares
 *     high" (Wall of Webs). A wall zone reaches from the ground under it up to that many squares (`Zone.band`); a blocking
 *     wall conjuration blocks a mover only while some square of the mover's column is below its top (`Conjuration.height`,
 *     geometry.ts `conjurationBlocking`). A flier wholly above the wall is not in it and passes over it. A wall with no
 *     printed height reaches every height (as before).
 *   - EACH SQUARE's hit points: "each square of the wall has 10 hit points" (Wall of Webs). `ConjurationAttackable.perSquare`:
 *     `hp` is the pool of each square; an attack is aimed at one square (`AttackConjuration.cell`, else the square of the wall
 *     nearest the attacker); a square brought to 0 leaves the wall — a gap a creature can walk through — and the wall ends
 *     with its last square. Before 0.8.353 the whole wall had one pool of 10.
 *   - its VULNERABILITY: "The wall has vulnerable 5 fire" — added to a blow whose damage carries the type.
 *   - what a MELEE HIT on it does to the attacker: "Any creature adjacent to the wall that hits it with a melee attack is
 *     immobilized (save ends)" — `onMeleeHit`, run on the attacker (the wall's owner the source) when a melee attack made
 *     from a square adjacent to the wall hits.
 */
import type { Cell, Combatant, Conjuration, ConjurationAttackable, PowerDef, Zone, ZoneEffects, AreaSpec } from '../types.js';
import type { Ctx } from './ctx.js';
import { footprintCells, keyOf, parseKey } from '../geometry.js';

/** The levels a wall reaches when it prints a height (`ZoneEffects.height`): from the ground under its first square up. */
export function wallHeightBand(ctx: Ctx, shape: AreaSpec, effects: Pick<ZoneEffects, 'height'>, cells: readonly Cell[]): Zone['band'] | undefined {
  if (shape.kind !== 'wall' || !(effects.height && effects.height > 0) || !cells.length) return undefined;
  const ground = ctx.s.battlefield.elevation?.[keyOf(cells[0])] ?? 0;
  return { low: ground, high: ground + effects.height - 1 };
}

/** Footprint distance from a creature to one square. */
function distanceTo(c: Combatant, cell: Cell): number {
  return footprintCells(c.pos, c.sizeCells).reduce((m, f) => Math.min(m, Math.max(Math.abs(f.x - cell.x), Math.abs(f.y - cell.y))), Infinity);
}

/** The square of a per-square wall an attack lands on: the named one when it is a square of the wall, else the nearest to
 *  the attacker (ties: the first in the wall's own order — deterministic). Null for a wall that is not per-square. */
export function wallSquareFor(cj: Conjuration, attacker: Combatant, cell?: Cell | null): string | null {
  if (!cj.attackable?.perSquare || !cj.cells.length) return null;
  if (cell) { const k = keyOf(cell); return cj.cells.includes(k) ? k : null; }
  let best: string | null = null;
  let bestD = Infinity;
  for (const k of cj.cells) {
    const d = distanceTo(attacker, parseKey(k));
    if (d < bestD) { bestD = d; best = k; }
  }
  return best;
}

/** A refusal for a named square that is not part of the wall (any more). */
export function wallSquareRefusal(cj: Conjuration, cell: Cell | undefined): string | null {
  if (!cell) return null;
  if (!cj.attackable?.perSquare) return null;
  return cj.cells.includes(keyOf(cell)) ? null : `${cell.x},${cell.y} is not a square of ${cj.label}`;
}

/** Hit points left in one square of a per-square wall. */
export function wallSquareHp(at: ConjurationAttackable, k: string): number {
  return at.squareHp?.[k] ?? at.hp ?? 0;
}

/** The blow with the wall's vulnerability: "+N" when the damage types carry the vulnerable type. */
export function wallVulnerableExtra(at: ConjurationAttackable | null | undefined, types: readonly string[]): { extra: number; type: string | null } {
  if (!at?.vulnerable?.length || !types.length) return { extra: 0, type: null };
  const lower = types.map(t => t.toLowerCase());
  let best = 0;
  let type: string | null = null;
  for (const v of at.vulnerable) {
    if (!lower.includes(v.type.toLowerCase()) && v.type.toLowerCase() !== 'all') continue;
    if (v.amount > best) { best = v.amount; type = v.type; }
  }
  return { extra: best, type };
}

/** The damage types of a card's hit (its damage line's printed types). */
export function hitDamageTypes(power: PowerDef): string[] {
  const out: string[] = [];
  for (const e of power.hit) {
    if (e.kind !== 'damage' || (e.who != null && e.who !== 'target')) continue;
    for (const t of e.damage.type ?? []) if (!out.includes(t)) out.push(t);
  }
  return out;
}

/**
 * A blow on one square of a per-square wall. Returns whether that square fell and whether the whole wall is gone; the
 * caller emits the event and ends the conjuration when it is gone.
 */
export function landWallSquareBlow(ctx: Ctx, cj: Conjuration, k: string, amount: number): { hpAfter: number; squareDestroyed: boolean; wallGone: boolean } {
  const at = cj.attackable!;
  const left = Math.max(0, wallSquareHp(at, k) - amount);
  at.squareHp = { ...(at.squareHp ?? {}), [k]: left };
  if (left > 0) return { hpAfter: left, squareDestroyed: false, wallGone: false };
  cj.cells = cj.cells.filter(x => x !== k);
  if (at.squareHp) delete at.squareHp[k];
  if (cj.blocks) ctx.invalidateTerrain();
  ctx.note(`a square of ${cj.label} is destroyed (${k}) — ${cj.cells.length ? `${cj.cells.length} square${cj.cells.length === 1 ? '' : 's'} left` : 'nothing left of it'}`, 'good');
  return { hpAfter: 0, squareDestroyed: true, wallGone: cj.cells.length === 0 };
}

/**
 * The sight-blocking zone that rides with a solid wall (readers/monsterWalls-1105.ts: a wall that blocks movement AND line
 * of sight is a blocking conjuration plus a `blocksSight` zone laid by the same use on the same squares): same owner, same
 * card, same label.
 */
export function companionZonesOf(ctx: Ctx, cj: Conjuration): Zone[] {
  return ctx.s.zones.filter(z => z.effects.wallSight && z.ownerId === cj.ownerId && z.label === cj.label && (!cj.sourcePowerId || z.sourcePowerId === cj.sourcePowerId));
}

/** A square of the wall fell: its companion zone loses the square too (and ends with its last one). */
export function companionZonesLoseSquare(ctx: Ctx, cj: Conjuration, k: string, end: (z: Zone) => void): void {
  for (const z of companionZonesOf(ctx, cj)) {
    if (!z.cells.includes(k)) continue;
    z.cells = z.cells.filter(x => x !== k);
    ctx.invalidateTerrain();
    if (!z.cells.length) end(z);
  }
}

/** The wall ended (destroyed, expired, not sustained): its sight half ends with it. */
export function endCompanionZones(ctx: Ctx, cj: Conjuration, end: (z: Zone) => void): void {
  for (const z of companionZonesOf(ctx, cj)) end(z);
}

/** Is the attacker adjacent to the wall (some square of its space beside, or in, a square of the wall)? */
export function adjacentToWall(attacker: Combatant, cj: Conjuration): boolean {
  return cj.cells.some(k => distanceTo(attacker, parseKey(k)) <= 1);
}

/** "Any creature adjacent to the wall that hits it with a melee attack is immobilized (save ends)." */
export function wallMeleeHitApplies(cj: Conjuration, attacker: Combatant, power: PowerDef, hit: boolean, cellsBefore: readonly string[]): boolean {
  if (!hit || !cj.attackable?.onMeleeHit?.length) return false;
  const kind = power.attack?.kind ?? (power.area.kind === 'melee' ? 'melee' : null);
  if (kind !== 'melee' && power.area.kind !== 'melee') return false;
  // Judged against the wall as it stood when the blow was struck (a square the blow destroyed still counts).
  return cellsBefore.some(k => distanceTo(attacker, parseKey(k)) <= 1);
}
