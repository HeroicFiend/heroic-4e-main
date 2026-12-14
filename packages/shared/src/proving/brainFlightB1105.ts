/**
 * 0.8.351 (O-FLIGHT-B) — Flyby Attack's attack "at any point during the move" (Blood Hawk: "flies 6 squares and makes a
 * Claw Rake attack at any point during that movement"; the green dragons: "flies up to 12 squares and makes a bite attack
 * at any point during the move without provoking an opportunity attack from the target").
 *
 * O-FLIGHT's `flybyStep` used the card only with an enemy already in reach (the attack came at the start of the flight,
 * the approach cost the move action). Here the brain looks along every square the card's flight reaches for the square to
 * attack from — beside the weakest enemy it can reach, at a height that enemy is in reach from, with the most of the
 * flight left over — and then for where the rest of the flight goes: up out of the walkers' reach and away. The command
 * carries the whole plan (`AttackOptions.flight.attackAt` / `attackAltitude` / `to` / `altitude`) and the engine walks it
 * (engine/flightB1105.ts `flybySplit`): fly there, attack, fly on. The move action stays in hand.
 *
 * Every command goes through the engine (`legal`) before it is returned.
 */
import type { Cell, Combatant, Command, EncounterState, PowerDef } from '../combat/types.js';
import { footprintDistance, heightOf, keyOf, tallOf, topOf } from '../combat/geometry.js';
import { altitudeOf, flySpeedOf, verticalExtraCost } from '../combat/engine/altitude.js';
import { byCodePoint } from '../combat/compare.js';
import { pathFromReach, reachableSquares, type BrainStep } from './brain.js';
import type { AltitudeBrainDeps } from './brainAltitude.js';
import { beyondReach, capAt, flybyShape, groundAt, innerPower, walkingThreats } from './brainFlight.js';

/** FLYBY AT ANY POINT: see the header. Asked with the standard action in hand, when no enemy is in reach from here. */
export function flybyAnyPoint(state: EncounterState, actor: Combatant, enemies: Combatant[], deps: AltitudeBrainDeps & { usableAny: (p: PowerDef) => boolean }): BrainStep | null {
  if (actor.actions.standard <= 0 || flySpeedOf(actor) <= 0) return null;
  const now = altitudeOf(actor);
  const tall = tallOf(actor);
  const foes = enemies.filter(e => !e.status.dead && !e.status.removed).sort((a, b) => a.hp - b.hp || byCodePoint(a.id, b.id));
  for (const pi of [...actor.powers].sort((a, b) => byCodePoint(a.def.id, b.def.id))) {
    const fb = flybyShape(pi.def);
    if (!fb || !deps.usableAny(pi.def)) continue;
    const inner = innerPower(actor, fb.inner);
    if (!inner || inner.area.kind !== 'melee') continue;
    const r = deps.meleeReach(inner);
    const reach = reachableSquares(state, deps.t, actor, fb.squares, { flying: true });
    let best: { cell: Cell; alt: number; left: number; enemy: Combatant; rank: number; leg: number; along: number } | null = null;
    for (const entry of reach.values()) {
      if (!entry.endOk || entry.cost === 0) continue;
      const along = Math.max(Math.abs(entry.cell.x - actor.pos.x), Math.abs(entry.cell.y - actor.pos.y));
      // 0.8.353 (O-FLIGHT-C): a first leg of any legal length — a route through an aerial zone costs more than its distance
      // along the floor; the engine is told what the leg costs (`attackLegSquares`). The climb rides the route's steps.
      const steps = pathFromReach(reach, entry.cell).length;
      const ground = groundAt(state, entry.cell, actor);
      const cap = capAt(state, actor, entry.cell);
      foes.forEach((e, rank) => {
        const d = footprintDistance(entry.cell, actor.sizeCells, e.pos, e.sizeCells);
        if (d < 1 || d > r) return;
        const lo = Math.max(0, heightOf(e) - r - (tall - 1) - ground);
        const hi = Math.min(cap, topOf(e) + r - ground);
        if (lo > hi) return;
        const alt = Math.max(lo, Math.min(hi, now));
        const first = entry.cost + verticalExtraCost(steps, now, alt);
        if (first > fb.squares) return;
        const left = fb.squares - first;
        if (!best || rank < best.rank || (rank === best.rank && left > best.left)) best = { cell: entry.cell, alt, left, enemy: e, rank, leg: first, along: along + verticalExtraCost(along, now, alt) };
      });
    }
    if (!best) continue;
    const b: { cell: Cell; alt: number; left: number; enemy: Combatant; leg: number; along: number } = best;
    // The rest of the flight: up out of the walkers' reach (never past what holds it), then as far from them as it goes.
    const ghostAt: Combatant = { ...actor, pos: { ...actor.pos, x: b.cell.x, y: b.cell.y }, altitude: b.alt > 0 ? b.alt : undefined } as Combatant;
    const threats = walkingThreats(ghostAt, enemies);
    const ground = groundAt(state, b.cell, actor);
    const cap = capAt(state, actor, b.cell);
    const need = threats.length ? Math.max(...threats.map(e => beyondReach(e, ground))) : b.alt;
    const escAlt = Math.max(b.alt, Math.min(cap, need));
    const left = Math.max(0, b.left - verticalExtraCost(0, b.alt, escAlt));
    let to: Cell | null = null;
    if (left > 0) {
      const ghost: Combatant = { ...ghostAt, altitude: escAlt > 0 ? escAlt : undefined } as Combatant;
      const out = reachableSquares(state, deps.t, ghost, left, { flying: true });
      let bestScore = -Infinity;
      for (const entry of out.values()) {
        if (!entry.endOk || entry.cost === 0 || keyOf(entry.cell) === keyOf(actor.pos)) continue;
        const far = threats.length ? Math.min(...threats.map(e => footprintDistance(entry.cell, actor.sizeCells, e.pos, e.sizeCells))) : 0;
        const score = far * 10 - entry.cost;
        if (score > bestScore) { bestScore = score; to = entry.cell; }
      }
    }
    const flight = {
      attackAt: { x: b.cell.x, y: b.cell.y }, ...(b.alt !== now ? { attackAltitude: b.alt } : {}), ...(b.leg > b.along ? { attackLegSquares: b.leg } : {}),
      ...(to ? { to } : {}), ...(escAlt !== now ? { altitude: escAlt } : {}),
    };
    const cmd: Command = { type: 'UsePower', actorId: actor.id, powerId: pi.def.id, targetIds: [b.enemy.id], options: { flight } };
    if (deps.legal(cmd)) {
      return { command: cmd, rationale: `${actor.name} makes a flyby: flies to (${b.cell.x},${b.cell.y})${b.alt ? ` ↑${b.alt}` : ''}, ${inner.name} at ${b.enemy.name}${to ? `, then on to (${to.x},${to.y})` : ''}${escAlt !== b.alt ? ` ↑${escAlt}` : ''}` };
    }
  }
  return null;
}
