/**
 * 0.8.351 (O-FLIGHT, plan decision 9) — the rest of what a flying monster does with its height. 0.8.348 gave the brain
 * two habits (brainAltitude.ts): artillery and controllers rise out of reach after they shoot, and a flier already up in
 * the air dives at a target. Brutes, soldiers and dragons still fought from the floor. Now:
 *
 *  - FLY INTO REACH (`flyIntoReach`): any flier with a melee attack and nothing to hit flies at an enemy and climbs (or
 *    dives) on the way to a height the enemy is in reach from — a hero hovering 3 squares up is no longer safe from a
 *    flying brute. One Move with `altitude` (the climb rides the diagonal, RC p.210); it swings on its next command.
 *  - RISE FROM MELEE (`riseFromMelee`): after its standard action, a flier that is bloodied, or one that breathes (a
 *    recharge or encounter close blast/burst attack — the dragons), climbs with its move action out of the reach of the
 *    walkers that could swing at it next turn. A breather stays low enough that its blast still reaches the floor (a close
 *    blast N reaches N − 1 squares down), so it can breathe from the air when the breath comes back: HOVER AND BREATHE.
 *  - FLYBY (`flybyStep`): a creature with a flyby card ("flies 6 squares and makes a Claw Rake attack at any point during
 *    that movement" — read by shape, not name: a utility whose effect is a `usePower` and the user's own fly-move) uses
 *    it on an enemy in reach of the inner attack and aims the flight (`AttackOptions.flight`) up out of the walkers'
 *    reach and away. With the move action spent to close first (the planner's ordinary attack-with-move, or
 *    `flyIntoReach`), the turn is move — attack — move.
 *
 * Every command goes through the engine (`legal`) before it is returned; the planner never decides a rule.
 */
import type { Cell, Combatant, Command, EncounterState, PowerDef } from '../combat/types.js';
import type { Ctx } from '../combat/engine/ctx.js';
import { footprintDistance, heightOf, keyOf, tallOf, topOf } from '../combat/geometry.js';
import { altitudeLimitOf, altitudeOf, flySpeedOf, hoverLimitOf, maxAltitude, verticalExtraCost } from '../combat/engine/altitude.js';
import { canAct, movementState } from '../combat/conditions.js';
import { byCodePoint } from '../combat/compare.js';
import { reachableSquares, pathFromReach, type BrainStep } from './brain.js';
import type { AltitudeBrainDeps } from './brainAltitude.js';
import { breathSpent } from './brainFlightC1106.js';

function stateCtx(state: EncounterState): Ctx {
  return { s: state } as unknown as Ctx;
}

export function groundAt(state: EncounterState, cell: Cell, actor: Combatant): number {
  return cell.x === actor.pos.x && cell.y === actor.pos.y ? (actor.pos.elev ?? 0) : (state.battlefield.elevation?.[keyOf(cell)] ?? 0);
}

/** How high it may go at `cell` without passing the ceiling, a printed limit, or its stat block's altitude limit. */
export function capAt(state: EncounterState, actor: Combatant, cell: Cell): number {
  return Math.min(maxAltitude(stateCtx(state), actor, cell), hoverLimitOf(actor), altitudeLimitOf(actor));
}

/** The vertical gap from a column [low, low + tall − 1] to the enemy. */
export function gapTo(low: number, tall: number, e: Combatant): number {
  return Math.max(0, heightOf(e) - (low + tall - 1), low - topOf(e));
}

/** Walkers (no fly speed of their own) that could close and swing next turn. */
export function walkingThreats(actor: Combatant, enemies: Combatant[]): Combatant[] {
  return enemies.filter(e => canAct(e) && flySpeedOf(e) <= 0 && !e.status.dead
    && footprintDistance(actor.pos, actor.sizeCells, e.pos, e.sizeCells) <= e.speed + Math.max(1, e.reach) + 1);
}

/** The altitude (over `ground`) one square beyond a walker's reach. */
export function beyondReach(e: Combatant, ground: number): number {
  return topOf(e) + Math.max(1, e.reach) + 1 - ground;
}

/** A recharge or encounter close blast / burst attack — a breath weapon by shape. Its size, or 0. */
export function breathSize(actor: Combatant): number {
  let best = 0;
  for (const p of actor.powers) {
    const d = p.def;
    if (d.kind !== 'attack' || !d.attack) continue;
    if (d.usage.kind !== 'recharge' && d.usage.kind !== 'encounter') continue;
    if (d.area.kind === 'closeBlast' || d.area.kind === 'closeBurst') best = Math.max(best, d.area.size);
  }
  return best;
}

/** FLY INTO REACH: see the header. Null when it has no fly speed, no move and standard, or no square and height works. */
export function flyIntoReach(state: EncounterState, actor: Combatant, enemies: Combatant[], deps: AltitudeBrainDeps): BrainStep | null {
  const fly = flySpeedOf(actor);
  if (fly <= 0 || actor.actions.move <= 0 || actor.actions.standard <= 0) return null;
  const melee = actor.powers.map(p => p.def).filter(p => p.kind === 'attack' && !!p.attack && p.area.kind === 'melee' && deps.usable(p));
  if (!melee.length) return null;
  const ms = movementState(actor);
  if (!ms.canMove) return null;
  const budget = ms.speedCap != null ? Math.min(fly, ms.speedCap) : fly;
  const now = altitudeOf(actor);
  const tall = tallOf(actor);
  const reach = reachableSquares(state, deps.t, actor, budget, { flying: true });
  let best: { cell: Cell; alt: number; total: number; enemy: Combatant } | null = null;
  const targets = enemies.filter(e => !e.status.dead && !e.status.removed).sort((a, b) => byCodePoint(a.id, b.id));
  for (const e of targets) {
    for (const p of melee) {
      const r = deps.meleeReach(p);
      for (const entry of reach.values()) {
        if (!entry.endOk || entry.cost === 0) continue;
        const d = footprintDistance(entry.cell, actor.sizeCells, e.pos, e.sizeCells);
        if (d < 1 || d > r) continue;
        const ground = groundAt(state, entry.cell, actor);
        const cap = capAt(state, actor, entry.cell);
        // The heights at that square from which the enemy is in reach, the nearest one to where it is now.
        const lo = Math.max(0, heightOf(e) - r - (tall - 1) - ground);
        const hi = Math.min(cap, topOf(e) + r - ground);
        if (lo > hi) continue;
        const alt = Math.max(lo, Math.min(hi, now));
        if (gapTo(ground + alt, tall, e) > r) continue;
        const steps = pathFromReach(reach, entry.cell).length;
        const total = entry.cost + verticalExtraCost(steps, now, alt);
        if (total > budget) continue;
        if (!best || total < best.total) best = { cell: entry.cell, alt, total, enemy: e };
      }
    }
  }
  if (!best) return null;
  const cmd: Command = { type: 'Move', actorId: actor.id, path: pathFromReach(reach, best.cell), mode: 'fly', ...(best.alt !== now ? { altitude: best.alt } : {}) };
  return deps.legal(cmd) ? { command: cmd, rationale: `${actor.name} flies at ${best.enemy.name}${best.alt !== now ? ` (${best.alt > now ? 'climbing' : 'diving'} to ↑${best.alt})` : ''}` } : null;
}

/** RISE FROM MELEE (and the breather's hover): see the header. Asked after its standard action, with its move left. */
export function riseFromMelee(state: EncounterState, actor: Combatant, enemies: Combatant[], deps: AltitudeBrainDeps): BrainStep | null {
  const fly = flySpeedOf(actor);
  if (fly <= 0 || actor.actions.move <= 0 || actor.actions.standard > 0) return null;
  const breath = breathSize(actor);
  const bloodied = actor.hp <= actor.bloodiedValue;
  if (!breath && !bloodied) return null;
  const threats = walkingThreats(actor, enemies);
  if (!threats.length) return null;
  const now = altitudeOf(actor);
  const ground = actor.pos.elev ?? 0;
  const need = Math.max(...threats.map(e => beyondReach(e, ground)));
  if (need <= now) return null;
  let cap = capAt(state, actor, actor.pos);
  // A breather that is not bloodied keeps its blast reaching the floor: a close blast N from N − 1 squares up still
  // reaches a Medium creature standing below.
  // 0.8.353 (O-FLIGHT-C): … unless the breath is spent — then it waits out of reach until it recharges (brainFlightC1106.ts).
  if (breath && !bloodied && !breathSpent(actor)) cap = Math.min(cap, breath - 1);
  if (need > cap || need - now > fly) return null;
  const cmd: Command = { type: 'ChangeAltitude', actorId: actor.id, altitude: need };
  const why = bloodied ? 'out of reach' : breathSpent(actor) ? 'out of reach until its breath recharges' : 'to hover over the fight';
  return deps.legal(cmd) ? { command: cmd, rationale: `${actor.name} rises ${why} (↑${need})` } : null;
}

/** A flyby card by shape: a power whose effect makes another of the user's attacks and moves the user by flight. */
export function flybyShape(p: PowerDef): { inner: string; squares: number } | null {
  if (p.kind === 'attack') return null;
  const use = p.effect.find(e => e.kind === 'usePower' && !e.by && !e.who);
  const fly = p.effect.find(e => e.kind === 'move' && e.mode === 'fly' && (!e.who || e.who === 'self') && typeof e.squares === 'number');
  if (!use || use.kind !== 'usePower' || !fly || fly.kind !== 'move' || typeof fly.squares !== 'number') return null;
  return { inner: use.power, squares: fly.squares };
}

export function innerPower(actor: Combatant, name: string): PowerDef | null {
  if (name === '$mba') return actor.powers.map(p => p.def).find(d => d.basic === 'melee') ?? null;
  const n = name.trim().toLowerCase();
  return actor.powers.map(p => p.def).find(d => d.id === name || d.name.trim().toLowerCase() === n) ?? null;
}

/** FLYBY: see the header. Asked with the standard action in hand. */
export function flybyStep(state: EncounterState, actor: Combatant, enemies: Combatant[], deps: AltitudeBrainDeps & { usableAny: (p: PowerDef) => boolean }): BrainStep | null {
  if (actor.actions.standard <= 0 || flySpeedOf(actor) <= 0) return null;
  const now = altitudeOf(actor);
  const tall = tallOf(actor);
  for (const pi of [...actor.powers].sort((a, b) => byCodePoint(a.def.id, b.def.id))) {
    const fb = flybyShape(pi.def);
    if (!fb || !deps.usableAny(pi.def)) continue;
    const inner = innerPower(actor, fb.inner);
    if (!inner || inner.area.kind !== 'melee') continue;
    const r = deps.meleeReach(inner);
    const inReach = enemies.filter(e => !e.status.dead && !e.status.removed
      && footprintDistance(actor.pos, actor.sizeCells, e.pos, e.sizeCells) >= 1
      && footprintDistance(actor.pos, actor.sizeCells, e.pos, e.sizeCells) <= r
      && gapTo(heightOf(actor), tall, e) <= r)
      .sort((a, b) => a.hp - b.hp || byCodePoint(a.id, b.id));
    const target = inReach[0];
    if (!target) continue;
    // Where the flight goes: up out of the walkers' reach (never past what holds it), then as far from them as the
    // squares left allow.
    const ground = actor.pos.elev ?? 0;
    const threats = walkingThreats(actor, enemies);
    const cap = capAt(state, actor, actor.pos);
    const need = threats.length ? Math.max(...threats.map(e => beyondReach(e, ground))) : now;
    const alt = Math.max(now, Math.min(cap, need));
    const left = Math.max(0, fb.squares - verticalExtraCost(0, now, alt));
    let to: Cell | null = null;
    if (left > 0) {
      const ghost: Combatant = { ...actor, altitude: alt > 0 ? alt : undefined } as Combatant;
      const reach = reachableSquares(state, deps.t, ghost, left, { flying: true });
      let bestScore = -Infinity;
      for (const entry of reach.values()) {
        if (!entry.endOk || entry.cost === 0) continue;
        const far = threats.length ? Math.min(...threats.map(e => footprintDistance(entry.cell, actor.sizeCells, e.pos, e.sizeCells))) : 0;
        const score = far * 10 - entry.cost;
        if (score > bestScore) { bestScore = score; to = entry.cell; }
      }
    }
    const flight = { ...(to ? { to } : {}), ...(alt !== now ? { altitude: alt } : {}) };
    const cmd: Command = { type: 'UsePower', actorId: actor.id, powerId: pi.def.id, targetIds: [target.id], ...(Object.keys(flight).length ? { options: { flight } } : {}) };
    if (deps.legal(cmd)) return { command: cmd, rationale: `${actor.name} makes a flyby: ${inner.name} at ${target.name}${alt !== now ? `, then up to ↑${alt}` : ''}` };
  }
  return null;
}
