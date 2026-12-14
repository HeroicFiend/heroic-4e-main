/**
 * 0.8.365 (lane Z2): the questions a zone's newer fields ask of the board, with no engine import — the predicate reader
 * (modifiers.ts) and the terrain builder (geometry.ts) ask them too.
 *
 *  - `zoneOnlyMatches` — "only" (`ZoneEffects.only`): the creatures a table is for (undead, bloodied, marked by you, dazed …).
 *  - `zoneHolds` — a creature is in a zone (one footprint square in it, `entire` = every square; the zone's levels).
 *  - `zoneSideOf` — a zone filter judged against the zone's maker (the same reading as `zoneFilterMatches`).
 *  - `zonePredicateHolds` — the `zone` predicate a grant carries ("+2 to attacks against creatures in the zone").
 */
import type { Combatant, EncounterState, Zone, ZoneEffects, ZoneFilter, ZoneOnly } from './types.js';
import { footprintCells, inVerticalBand, keyOf } from './geometry.js';

export function zoneOnlyMatches(only: ZoneOnly | undefined, owner: Combatant | null, c: Combatant): boolean {
  if (!only) return true;
  if (only.creatureType?.length) {
    const kinds = (c.creatureType ?? []).map(k => k.toLowerCase());
    if (!only.creatureType.some(k => kinds.includes(k.toLowerCase()))) return false;
  }
  if (only.bloodied != null && (c.hp <= c.bloodiedValue) !== only.bloodied) return false;
  if (only.markedByOwner && (!owner || c.marks.markedBy !== owner.id)) return false;
  if (only.vulnerableTo && !(c.passives.vulnerable ?? []).some(v => v.type.toLowerCase() === only.vulnerableTo!.toLowerCase())) return false;
  if (only.conditions?.length && !c.conditions.some(x => only.conditions!.includes(x.kind))) return false;
  return true;
}

export function zoneHolds(z: Pick<Zone, 'cells' | 'band' | 'effects'>, c: Combatant): boolean {
  if (z.band && !inVerticalBand(c, z.band.low, z.band.high)) return false;
  const cells = footprintCells(c.pos, c.sizeCells).map(keyOf);
  if (z.effects.occupancy !== 'entire') return cells.some(k => z.cells.includes(k));
  return cells.length > 0 && cells.every(k => z.cells.includes(k));
}

export function zoneSideOf(f: ZoneFilter, owner: Combatant, c: Combatant): boolean {
  if (f === 'creature') return true;
  if (f === 'enemy') return c.side !== owner.side;
  if (f === 'allyOrSelf') return c.side === owner.side;
  if (f === 'self') return c.id === owner.id;
  return c.side === owner.side && c.id !== owner.id;
}

/** A zone table's own filter for a field, judged like the engine's `zoneFilterMatches` (no engine import here). */
export function zoneTableMatches(t: ZoneEffects, owner: Combatant, c: Combatant, field: string): boolean {
  if (t.exceptOwner && c.id === owner.id) return false;
  if (t.only && !zoneOnlyMatches(t.only, owner, c)) return false;
  return zoneSideOf(((t.filters as Record<string, ZoneFilter | undefined> | undefined)?.[field] ?? t.filter ?? 'enemy'), owner, c);
}

/**
 * 0.8.365 (lane Z3): what the zones charge a creature's own step from `from` to `to`, and whether it ignores the difficult
 * terrain where it lands — "Enemies must spend 2 extra squares of movement to enter the zone" (`enterCost`, a step from
 * outside in), "Leaving the zone costs enemies 2 extra squares of movement" (`leaveCost`, a step from inside out), "If
 * willingly entering a square within the zone would bring an enemy closer to you, entering that square costs the enemy 1
 * extra square of movement" (`closerCost`, each such square), "You and your allies can ignore difficult terrain in the
 * zone" (`ignoreTerrain`, every square of the landing footprint in the zone). Judged by the move's own step (geometry
 * `checkStep`); forced movement pays no squares.
 */
export function zoneStepCost1206(s: EncounterState, mover: Combatant, from: { x: number; y: number }, to: { x: number; y: number }): { extra: number; ignoreDifficult: boolean } {
  let extra = 0;
  let ignoreDifficult = false;
  for (const z of s.zones ?? []) {
    const owner = s.combatants[z.ownerId];
    if (!owner) continue;
    const tables = [z.effects, ...(z.sides ?? [])];
    if (!tables.some(t => t.enterCost || t.leaveCost || t.closerCost || t.ignoreTerrain)) continue;
    const at = (p: { x: number; y: number }): Combatant => ({ ...mover, pos: { ...mover.pos, x: p.x, y: p.y } });
    const before = zoneHolds(z, at(from));
    const after = zoneHolds(z, at(to));
    for (const t of tables) {
      if ((t.enterCost || t.leaveCost || t.closerCost) && zoneTableMatches(t, owner, mover, 'move')) {
        if (t.enterCost && !before && after) extra += t.enterCost;
        if (t.leaveCost && before && !after) extra += t.leaveCost;
        if (t.closerCost && after) {
          const d = (p: { x: number; y: number }): number => Math.max(Math.abs(p.x - owner.pos.x), Math.abs(p.y - owner.pos.y));
          if (d(to) < d(from)) extra += t.closerCost;
        }
      }
      if (t.ignoreTerrain && zoneTableMatches(t, owner, mover, 'ignoreTerrain')) {
        const cells = footprintCells({ x: to.x, y: to.y }, mover.sizeCells).map(keyOf);
        if (cells.every(k => z.cells.includes(k))) ignoreDifficult = true;
      }
    }
  }
  return { extra, ignoreDifficult };
}

/** The `zone` predicate: the zone still stands, and the holder (`selfIn`), the target (`targetIn`, `targetOf` — its side
 *  as the zone's maker sees it) or the maker's spirit companion (`companionIn`) is where the printed words put it. */
export function zonePredicateHolds(
  s: EncounterState,
  p: { zoneId: string; targetIn?: boolean; targetOf?: ZoneFilter; selfIn?: boolean; companionIn?: boolean },
  holder: Combatant,
  target: Combatant | null,
): { applies: boolean; reason: string } {
  const z = s.zones.find(x => x.id === p.zoneId);
  if (!z) return { applies: false, reason: 'the zone is gone' };
  const owner = s.combatants[z.ownerId] ?? null;
  if (p.selfIn && !zoneHolds(z, holder)) return { applies: false, reason: `not in ${z.label}` };
  if (p.targetIn || p.targetOf) {
    if (!target) return { applies: false, reason: 'needs a target' };
    if (p.targetIn && !zoneHolds(z, target)) return { applies: false, reason: `${target.name} is not in ${z.label}` };
    if (p.targetOf && owner && !zoneSideOf(p.targetOf, owner, target)) return { applies: false, reason: `${target.name} is not one the zone names` };
  }
  if (p.companionIn) {
    const spirit = s.conjurations.find(cj => cj.ownerId === z.ownerId && cj.companion === 'spirit');
    const cells = spirit?.cells ?? [];
    if (!cells.some(k => z.cells.includes(k))) return { applies: false, reason: 'the spirit companion is not in the zone' };
  }
  return { applies: true, reason: `${z.label}` };
}
