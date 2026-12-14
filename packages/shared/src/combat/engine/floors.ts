/**
 * 0.8.351 (V-TABLE-B, owed item 22, plan decision 26): a campaign table's floors.
 *
 * A campaign map can have several floors; its tokens carry the floor they stand on. The engine fights on ONE floor at a
 * time — the battlefield is that floor's walls, doors and terrain. Every other creature of the table is seated AWAY:
 *
 *   away      `status.away` = the floor it is on, and `status.removed` (so every reading of the board — sight, targeting,
 *             flanking, auras, opportunity attacks, the turn order's skip, the party view — leaves it out, the way a
 *             dismissed companion is left out). It keeps its hit points, conditions, powers used and its place in the
 *             initiative order; its turn passes while it is away (`isSkipped`). The encounter does not end because the
 *             only enemies left are away (turns.ts `checkEncounterEnd` reads `awayFoes`).
 *   SetAway   one creature leaves the fight's floor (`away: <floor>`) or comes onto it (`away: null`, at `pos`). One that
 *             arrives with no initiative yet (seated away from the start) rolls it into the running order, as a
 *             reinforcement does. A creature leaving on its own turn ends that turn.
 *   SwitchFloor  the DM switches the table's floor and the fight goes with it: the battlefield becomes that floor's,
 *             the creatures standing on it arrive at their squares, every other creature goes away. Zones and
 *             conjurations are squares of the floor being left: they end (a Note says how many).
 *
 * Both are host commands (engine.ts HOST_ONLY; the client's seat gate refuses them from a seat). Replays: the command
 * carries everything it changes (the battlefield, the squares), so a table record replays it exactly.
 */

import type { Battlefield, Combatant, CombatantId, Command, Legality, Position } from '../types.js';
import type { Ctx } from './ctx.js';
import { checkContingentDurations, checkGrabs, endConjuration, endZone, releaseGrab } from './effects.js';
import { endTurn, insertIntoOrder, rollInitiative } from './turns.js';

type SetAwayCmd = Extract<Command, { type: 'SetAway' }>;
type SwitchFloorCmd = Extract<Command, { type: 'SwitchFloor' }>;

const ok = (): Legality => ({ legal: true, reasons: [], cost: { action: 'none' }, provokes: [] });
const no = (...reasons: string[]): Legality => ({ legal: false, reasons, cost: { action: 'none' }, provokes: [] });

const inCombat = (ctx: Ctx): boolean => ctx.s.phase === 'combat' || ctx.s.phase === 'surprise';
const validPos = (p: Position | undefined): p is Position =>
  !!p && Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.y >= 0;

/** The floor the fight is on (0 when the battlefield does not say). */
export function fightFloor(s: { battlefield: Battlefield }): number {
  return s.battlefield.floor ?? 0;
}

/** Is this creature seated away on another floor? */
export function isAway(c: Combatant | null | undefined): boolean {
  return c?.status.away != null;
}

/** Enemies (of `side`'s foes) still alive on another floor: the fight is not over while they are. */
export function awayFoes(s: { combatants: Record<string, Combatant> }, side: 'party' | 'enemy'): Combatant[] {
  return Object.values(s.combatants).filter(c => c.side !== side && c.kind !== 'object' && isAway(c) && !c.status.dead);
}

/** Party creatures still standing on the fight's floor once `leaving` have gone. The fight is where the party is: with
 *  no party creature on its floor the turn order has only the other side to give turns to, and a floor of creatures the
 *  brain plays spins through empty rounds (the browser probe saw round 1001 in seconds, and the DM's tab starve its lease
 *  heartbeat). */
function partyStays(ctx: Ctx, leaving: ReadonlySet<CombatantId>): number {
  return Object.values(ctx.s.combatants).filter(c => c.side === 'party' && c.kind !== 'object' && !c.status.dead && !c.status.removed && !leaving.has(c.id)).length;
}

export function proposeSetAway(ctx: Ctx, cmd: SetAwayCmd): Legality {
  const c = ctx.maybe(cmd.targetId);
  if (!c) return no('no such creature');
  if (c.kind === 'object') return no(`${c.name} is an object — it stays where it is`);
  if (c.status.dead) return no(`${c.name} is dead`);
  if (ctx.s.phase === 'ended') return no('the encounter is over');
  if (cmd.away == null) {
    if (!isAway(c)) return no(`${c.name} is already on this floor`);
    if (!validPos(cmd.pos)) return no(`${c.name} needs a square to arrive on`);
    if (cmd.pos.x >= ctx.s.battlefield.width || cmd.pos.y >= ctx.s.battlefield.height) return no(`${c.name}'s square is off the map`);
    return ok();
  }
  if (!Number.isInteger(cmd.away)) return no('a floor is a whole number');
  if (cmd.away === fightFloor(ctx.s)) return no(`floor ${cmd.away} is the floor the fight is on`);
  if (isAway(c)) return c.status.away === cmd.away ? no(`${c.name} is already on that floor`) : ok();
  if (c.status.removed) return no(`${c.name} has left the fight`);
  if (c.side === 'party' && partyStays(ctx, new Set([c.id])) === 0) return no(`${c.name} is the last of the party on this floor — switch the fight to floor ${cmd.away} instead`);
  return ok();
}

export function proposeSwitchFloor(ctx: Ctx, cmd: SwitchFloorCmd): Legality {
  if (ctx.s.phase === 'ended') return no('the encounter is over');
  if (!Number.isInteger(cmd.floor)) return no('a floor is a whole number');
  if (cmd.floor === fightFloor(ctx.s)) return no(`the fight is already on floor ${cmd.floor}`);
  const bf = cmd.battlefield;
  if (!bf || !(bf.width > 0) || !(bf.height > 0) || !Array.isArray(bf.blocked) || !Array.isArray(bf.doors)) return no('the floor has no battlefield');
  const seen = new Set<CombatantId>();
  for (const a of cmd.arrive) {
    const c = ctx.maybe(a.id);
    if (!c) return no(`no such creature ${a.id}`);
    if (seen.has(a.id)) return no(`${c.name} is named twice`);
    seen.add(a.id);
    if (!validPos(a.pos) || a.pos.x >= bf.width || a.pos.y >= bf.height) return no(`${c.name}'s square is off the map`);
  }
  for (const id of cmd.away) {
    const c = ctx.maybe(id);
    if (!c) return no(`no such creature ${id}`);
    if (seen.has(id)) return no(`${c.name} cannot both arrive and go away`);
    seen.add(id);
  }
  // The fight goes where the party is: a floor with no party creature of the fight on it is not where the fight is (the
  // DM may look at it; the fight stays put).
  const arriving = cmd.arrive.filter(a => { const c = ctx.maybe(a.id); return !!c && c.side === 'party' && !c.status.dead && c.kind !== 'object' && (isAway(c) || !c.status.removed); });
  if (!arriving.length) return no(`none of the party is on floor ${cmd.floor} — the fight stays where it is`);
  return ok();
}

/** Off the board, still in the roster. Returns true when it was this creature's turn (the caller ends it). */
function goAway(ctx: Ctx, c: Combatant, floor: number): boolean {
  const wasTurn = inCombat(ctx) && ctx.turnId() === c.id;
  // A grab needs both creatures on one floor.
  for (const id of [...c.status.grabbing]) { const t = ctx.maybe(id); if (t) releaseGrab(ctx, c, t, 'left the floor'); }
  for (const g of ctx.living()) if (g.id !== c.id && g.status.grabbing.includes(c.id)) releaseGrab(ctx, g, c, 'left the floor');
  c.status.away = floor;
  c.status.removed = true;
  ctx.emit({ type: 'CombatantAway', combatantId: c.id, floor });
  return wasTurn;
}

/** Back on the board at `pos`; a creature that never had initiative rolls it into the running order. */
function arrive(ctx: Ctx, c: Combatant, pos: Position): void {
  c.status.away = null;
  c.status.removed = false;
  c.pos = { x: pos.x, y: pos.y, elev: pos.elev ?? 0 };
  ctx.emit({ type: 'CombatantReturned', combatantId: c.id, floor: fightFloor(ctx.s), pos: { ...c.pos } });
  if (inCombat(ctx) && !ctx.s.order.includes(c.id) && c.status.alerted && !c.stationary) {
    rollInitiative(ctx, [c.id]);
    insertIntoOrder(ctx, [c.id]);
  }
}

export function executeSetAway(ctx: Ctx, cmd: SetAwayCmd): void {
  const c = ctx.c(cmd.targetId);
  ctx.invalidateTerrain();
  if (cmd.away == null) {
    arrive(ctx, c, cmd.pos!);
    checkContingentDurations(ctx);
    return;
  }
  if (isAway(c)) { c.status.away = cmd.away; ctx.emit({ type: 'CombatantAway', combatantId: c.id, floor: cmd.away }); return; }
  const wasTurn = goAway(ctx, c, cmd.away);
  checkGrabs(ctx);
  checkContingentDurations(ctx);
  if (wasTurn) endTurn(ctx, c);
}

export function executeSwitchFloor(ctx: Ctx, cmd: SwitchFloorCmd): void {
  const from = fightFloor(ctx.s);
  const turnBefore = inCombat(ctx) ? ctx.turnId() : null;
  // Leaving: the creatures not on the new floor, then the squares of the old floor (zones, conjurations).
  const leaving: Combatant[] = [];
  for (const id of cmd.away) {
    const c = ctx.c(id);
    if (c.status.dead || c.kind === 'object') continue;
    if (isAway(c)) continue; // already on another floor: it stays where it is
    if (c.status.removed) continue;
    goAway(ctx, c, from);
    leaving.push(c);
  }
  let ended = 0;
  for (const z of [...ctx.s.zones]) { endZone(ctx, z, 'the fight moved to another floor'); ended += 1; }
  for (const cj of [...ctx.s.conjurations]) { endConjuration(ctx, cj, 'the fight moved to another floor'); ended += 1; }
  ctx.s.battlefield = { ...cmd.battlefield, floor: cmd.floor };
  ctx.invalidateTerrain();
  const arrived: CombatantId[] = [];
  for (const a of cmd.arrive) {
    const c = ctx.c(a.id);
    if (c.status.dead || c.kind === 'object') continue;
    if (isAway(c)) { arrive(ctx, c, a.pos); arrived.push(c.id); continue; }
    if (c.status.removed) continue;
    // Already seated (it was on the floor being left?): it stands on the new floor's square now.
    c.pos = { x: a.pos.x, y: a.pos.y, elev: a.pos.elev ?? 0 };
    arrived.push(c.id);
  }
  ctx.emit({ type: 'FloorSwitched', from, floor: cmd.floor, arrived, away: leaving.map(c => c.id) });
  if (ended > 0) ctx.emit({ type: 'Note', text: `The fight moves to another floor: ${ended === 1 ? 'one zone or conjuration' : `${ended} zones and conjurations`} on the floor left behind end${ended === 1 ? 's' : ''}.`, tone: 'info' });
  checkGrabs(ctx);
  checkContingentDurations(ctx);
  // The creature whose turn it was is not on this floor any more: its turn passes.
  const turn = turnBefore ? ctx.maybe(turnBefore) : null;
  if (turn && isAway(turn) && inCombat(ctx) && ctx.turnId() === turn.id) endTurn(ctx, turn);
}
