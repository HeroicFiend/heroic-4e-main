/**
 * 0.8.353 (T-RULES2 item 1 — T-RULES' prone-zone leftovers): what stepping into a zone square costs this mover, beyond
 * the knockdown `brainProneZones.ts` already keeps the brain's routes out of.
 *
 * T-RULES (0.8.351) taught the brain one thing about zones: a square whose zone knocks the mover prone may end a walk but
 * never sit on its way (the engine ends a move where its mover falls, `moveMustEnd`). Its own report left three gaps:
 *  1. lying prone was not priced — the −2 to its attack, the combat advantage it grants the creatures beside it, and the
 *     move action it spends standing up next turn;
 *  2. the other things a zone does to a creature that enters — immobilize it (that also ends the move), deal damage or
 *     ongoing damage, slide or push it somewhere else — were walked through as if the zone were not there;
 *  3. a Large footprint was handled (`footprintInto`) but never tried.
 *
 * This module reads each zone's `onEnter` effects the way the engine applies them on entry (`enterZonesAndAuras`: the
 * field's filter against the zone's owner, the once-per-turn receipt, a step within a zone the mover already stands in is
 * no entry unless the zone says "enters or moves within"), and gives each square a `ZoneDanger`:
 *   - `stops`: the entry ends the move (prone, immobilized, restrained, stunned, dazed-into-unconscious…) — the square
 *     may end a walk, never be passed through (T-RULES' rule, widened from prone to every condition that stops a mover);
 *   - `forced`: the entry moves the mover somewhere else (push, pull, slide, teleport) — never passed through, and an end
 *     there is priced high: the brain does not know where it would land;
 *   - `damage`: the expected damage of the entry (dice average + flat + ongoing × 2 rounds), priced along every route;
 *   - `prone`: the entry knocks it down — the attack from that square is at −2 and its end-of-walk price adds the CA and
 *     the stand-up.
 * plus `endDamage`: what standing there costs at the start / end of its next turn (`onStartTurn` / `onEndTurn` damage),
 * priced only on the square a walk ends on.
 *
 * Everything here is the brain's (the autopilot's and the monsters') choice of square and route; no rule changes.
 */
import type { Combatant, ConditionKind, Effect, EncounterState } from '../combat/types.js';
import { footprintCells, keyOf } from '../combat/geometry.js';
import { insideZone, zoneFilterMatches } from '../combat/engine/effects.js';
import { averageOfExpression } from './dice.js';

export interface ZoneDanger {
  prone: boolean;
  /** The entry ends the move (a condition that stops a mover, prone included). */
  stops: boolean;
  /** The entry moves the mover elsewhere (push / pull / slide / teleport). */
  forced: boolean;
  /** Expected damage the entry deals (ongoing counted for two rounds). */
  damage: number;
  /** Expected damage of standing in it at the start / end of the mover's next turn. */
  endDamage: number;
}

/** Conditions that leave a creature unable to keep walking (`movementState`: cannot act, restrained, grabbed, immobilized;
 *  prone — a prone mover only crawls). */
const STOPPING: ReadonlySet<ConditionKind> = new Set<ConditionKind>([
  'prone', 'immobilized', 'restrained', 'stunned', 'unconscious', 'helpless', 'petrified', 'dominated', 'grabbed',
] as ConditionKind[]);

function zoneOwnerDamage(owner: Combatant, effects: readonly Effect[] | undefined): number {
  let total = 0;
  for (const e of effects ?? []) {
    if (e.kind === 'damage') {
      const d = e.damage;
      if (d.dice) total += averageOfExpression(d.dice);
      if (d.weaponDice) total += d.weaponDice * (owner.weapon ? averageOfExpression(owner.weapon.dieExpr) : 4.5);
      if (d.ability) total += Math.floor(((owner.abilities[d.ability] ?? 10) - 10) / 2);
      if (d.flat) total += d.flat;
    } else if (e.kind === 'ongoing') {
      total += Math.max(0, e.amount) * 2;
    }
  }
  return total;
}

function classify(effects: readonly Effect[] | undefined): { prone: boolean; stops: boolean; forced: boolean } {
  let prone = false; let stops = false; let forced = false;
  for (const e of effects ?? []) {
    if (e.kind === 'knockProne') { prone = true; stops = true; }
    else if (e.kind === 'condition') {
      if (e.condition === 'prone') prone = true;
      if (STOPPING.has(e.condition)) stops = true;
    } else if (e.kind === 'forcedMove' || e.kind === 'teleport') forced = true;
    else if (e.kind === 'grab') stops = true;
  }
  return { prone, stops, forced };
}

function blank(): ZoneDanger { return { prone: false, stops: false, forced: false, damage: 0, endDamage: 0 }; }

/** Every zone square that costs `mover` something to step into or to stand in, keyed "x,y". Empty when no zone does. */
export function zoneDangerCells(state: EncounterState, mover: Combatant): Map<string, ZoneDanger> {
  const out = new Map<string, ZoneDanger>();
  const alreadyProne = mover.conditions.some(x => x.kind === 'prone');
  const here = new Set(footprintCells(mover.pos, mover.sizeCells).map(keyOf));
  for (const z of state.zones ?? []) {
    const owner = state.combatants[z.ownerId];
    if (!owner) continue;
    // Entry: the engine's own reading of who an entry reaches and when.
    const enters = !!z.effects.onEnter?.length
      && zoneFilterMatches(z.effects, owner, mover, 'onEnter')
      && !z.enteredThisTurn.includes(mover.id)
      && (z.effects.movesWithin || !insideZone(z, here, mover));
    const kinds = enters ? classify(z.effects.onEnter) : { prone: false, stops: false, forced: false };
    if (alreadyProne) kinds.prone = false;
    const dmg = enters ? zoneOwnerDamage(owner, z.effects.onEnter) : 0;
    // Standing in it: the start- and end-of-turn ticks (their own filters).
    const endDmg = (zoneFilterMatches(z.effects, owner, mover, 'onStartTurn') ? zoneOwnerDamage(owner, z.effects.onStartTurn) : 0)
      + (zoneFilterMatches(z.effects, owner, mover, 'onEndTurn') ? zoneOwnerDamage(owner, z.effects.onEndTurn) : 0);
    if (!kinds.prone && !kinds.stops && !kinds.forced && dmg <= 0 && endDmg <= 0) continue;
    for (const k of z.cells) {
      const d = out.get(k) ?? blank();
      d.prone ||= kinds.prone;
      d.stops ||= kinds.stops || kinds.prone;
      d.forced ||= kinds.forced;
      d.damage = Math.max(d.damage, dmg);
      d.endDamage = Math.max(d.endDamage, endDmg);
      out.set(k, d);
    }
  }
  return out;
}

/** The danger a footprint standing on `cell` steps into (the worst of its squares; damage from different zones adds,
 *  the same zone counts once because `zoneDangerCells` keeps the per-square maximum). Null = nothing. */
export function footprintDanger(dangers: ReadonlyMap<string, ZoneDanger>, mover: Combatant, cell: { x: number; y: number }): ZoneDanger | null {
  if (dangers.size === 0) return null;
  let hit: ZoneDanger | null = null;
  for (const f of footprintCells(cell, mover.sizeCells)) {
    const d = dangers.get(keyOf(f));
    if (!d) continue;
    hit ??= blank();
    hit.prone ||= d.prone;
    hit.stops ||= d.stops;
    hit.forced ||= d.forced;
    hit.damage = Math.max(hit.damage, d.damage);
    hit.endDamage = Math.max(hit.endDamage, d.endDamage);
  }
  return hit;
}

/** The route weight (in squares) a step into this danger adds to the brain's reach search: an entry that hurts is worth a
 *  detour of about one square per 5 expected damage (at least one). A stop or a forced move is not passed through at all
 *  (`reachableSquares` refuses to expand past it), so it adds nothing here. */
export function stepPenaltySquares(d: ZoneDanger | null): number {
  if (!d || d.damage <= 0) return 0;
  return Math.max(1, Math.round(d.damage / 5));
}

/** What ending a walk on this square costs, in the brain's score units (expected damage — the entry's own damage rides the route, `ReachEntry.routeDamage`): the
 *  next turn's tick, a forced move it cannot plan for, and lying prone — the creatures that can swing at it beside it get
 *  combat advantage (+2: about a tenth of their swing each) and it spends its next move action standing up. The −2 on its
 *  own attack from that square is priced by the attack's hit chance (`targetScore`), not here. */
export function endPenalty(d: ZoneDanger | null, adjacentMeleeEnemies: number): number {
  if (!d) return 0;
  let p = d.endDamage * 0.5;
  if (d.forced) p += 6;
  if (d.prone) p += 1.5 + adjacentMeleeEnemies * 1.0;
  else if (d.stops) p += 1.0;
  return p;
}

/** The squares a walk or a charge never passes through: an entry that ends the move (prone, immobilized …) or moves the
 *  mover somewhere else. T-RULES' prone set is the first of these; a walk may still END on one (priced by `endPenalty`). */
export function noPassCells(dangers: ReadonlyMap<string, ZoneDanger>): Set<string> {
  const out = new Set<string>();
  for (const [k, d] of dangers) if (d.stops || d.forced) out.add(k);
  return out;
}
