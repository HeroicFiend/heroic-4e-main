/**
 * 0.8.366 (lane A — Discord Dec 10: "being the DM, I should have the ability to do whatever I want with
 * whatever tokens at any time"): `Place` — a creature put on a square BY HAND, outside the rules of movement.
 *
 * At a campaign table the DM is the referee. In a fight the table runs, the only way a token could change square was a
 * Move on the creature's own turn, so the DM could not straighten a token knocked out of place, pull a hero back off a
 * wrong square, or set up the board between turns: every drag snapped back. `Place` is the DM's hand on the board:
 *
 *   by the host    any creature still in the fight (not dead, not away on another floor, not an object), to any square
 *                  it can stand on (`canOccupy`: on the map, not a wall, not another creature's square). Any time —
 *                  its own turn, another's, between rounds.
 *   by a seat      its OWN creature only (`actorId === targetId`), and never on that creature's own turn (on its turn
 *                  the drag is the rules' Move). Whether a seat may place at all is the TABLE's policy, decided by the
 *                  host before the engine is asked (VttPage `blockCommand`, utils/tableAuthority `seatPlaceBlock`): the
 *                  DM's "lock to turn" setting, and never in a delve.
 *
 * It is not movement (RC p.283: a creature that "moves" leaves a square to enter another by its own or a forced move):
 * it spends no action, provokes nothing, fires no move/enter/leave trigger and no zone or aura entry. What it does keep
 * true is the board: a grab whose two creatures are no longer adjacent ends (`checkGrabs`), terrain occupancy is re-read
 * (`invalidateTerrain`), the creature's last-move path is the one square (nothing "passed through"), and its altitude
 * is the floor's elevation there. One `PlacedByHand` event says who put whom where; it replays exactly from the command.
 */

import type { Command, Legality } from '../types.js';
import type { Ctx } from './ctx.js';
import { canOccupy } from '../geometry.js';
import { checkContingentDurations, checkGrabs } from './effects.js';
import { isAway } from './floors.js';

type PlaceCmd = Extract<Command, { type: 'Place' }>;

const ok = (): Legality => ({ legal: true, reasons: [], cost: { action: 'none' }, provokes: [] });
const no = (...reasons: string[]): Legality => ({ legal: false, reasons, cost: { action: 'none' }, provokes: [] });

export function proposePlace(ctx: Ctx, cmd: PlaceCmd): Legality {
  const c = ctx.maybe(cmd.targetId);
  if (!c) return no('no such creature');
  if (cmd.actorId !== 'host') {
    if (cmd.actorId !== cmd.targetId) return no('a seat places only its own creature');
    if (ctx.turnId() === c.id && (ctx.s.phase === 'combat' || ctx.s.phase === 'surprise')) return no(`it is ${c.name}'s turn — move it by the rules`);
  }
  if (c.kind === 'object') return no(`${c.name} is an object — it stays where it is`);
  if (c.status.dead) return no(`${c.name} is dead`);
  if (isAway(c)) return no(`${c.name} is on another floor`);
  if (c.status.removed) return no(`${c.name} has left the fight`);
  const p = cmd.pos;
  if (!p || !Number.isInteger(p.x) || !Number.isInteger(p.y) || p.x < 0 || p.y < 0) return no('a square is two whole numbers');
  if (p.x === c.pos.x && p.y === c.pos.y) return no(`${c.name} is already there`);
  const fit = canOccupy(ctx.s, ctx.terrain(), c, p);
  if (!fit.ok) return no(fit.reason ?? 'that square cannot hold it');
  return ok();
}

export function executePlace(ctx: Ctx, cmd: PlaceCmd): void {
  const c = ctx.c(cmd.targetId);
  const from = { ...c.pos };
  const elev = ctx.s.battlefield.elevation?.[`${cmd.pos.x},${cmd.pos.y}`] ?? 0;
  c.pos = { x: cmd.pos.x, y: cmd.pos.y, elev };
  c.history.lastMovePath = [{ x: cmd.pos.x, y: cmd.pos.y }];
  ctx.invalidateTerrain();
  ctx.emit({ type: 'PlacedByHand', combatantId: c.id, from, to: { ...c.pos }, by: cmd.actorId === 'host' ? 'host' : 'seat' });
  checkGrabs(ctx);
  checkContingentDurations(ctx);
}
