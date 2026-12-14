/**
 * 0.8.351 (V-TABLE-A, owed item 22): `SetController` — who decides for a creature, as a replayable host command.
 *
 * At a campaign table the DM runs the monsters by hand (controller 'host') and may hand any of them to the brain
 * ('brain') and take it back. Before 0.8.351 that toggle edited the host's state outside a command, so the run's
 * record did not replay (the brain's turns appeared with no reason). Now it is a command:
 *
 *   author    the host only (engine.ts HOST_ONLY; the client's seat gate refuses it from a seat as 'host only')
 *   target    a creature — never a PC (a hero is its player's) and never a creature a hero owns (an animal
 *             companion, a summon: it belongs to its owner's seat), never an object
 *   to        'brain', 'host' or a player's seat (`player:<uid>`, a creature handed to that player)
 *   when      any phase but 'ended'; also while a window is open (engine.ts `answersDecision`): handing a creature
 *             to the brain mid-window lets the brain answer that window, and the window is not defaulted away
 *
 * Nothing else changes: no action is spent, no event other than the command's own CommandExecuted is emitted (a
 * Note would name an unseen creature to the party; redact.ts withholds the command itself the same way).
 */

import type { Command, Legality } from '../types.js';
import type { Ctx } from './ctx.js';

type SetControllerCmd = Extract<Command, { type: 'SetController' }>;

const ok = (): Legality => ({ legal: true, reasons: [], cost: { action: 'none' }, provokes: [] });
const no = (...reasons: string[]): Legality => ({ legal: false, reasons, cost: { action: 'none' }, provokes: [] });

function validController(v: unknown): boolean {
  if (v === 'brain' || v === 'host') return true;
  return typeof v === 'string' && v.startsWith('player:') && v.length > 'player:'.length;
}

export function proposeSetController(ctx: Ctx, cmd: SetControllerCmd): Legality {
  const t = ctx.maybe(cmd.targetId);
  if (!t) return no('no such creature');
  if (t.kind === 'pc') return no(`${t.name} is a hero — a hero is played from its player's seat`);
  if (t.kind === 'object') return no(`${t.name} is an object — nobody plays it`);
  if (t.ownerId && ctx.s.combatants[t.ownerId]) return no(`${t.name} belongs to ${ctx.s.combatants[t.ownerId].name} — it acts for its owner's seat`);
  if (!validController(cmd.controller)) return no('a creature is played by the brain, the host or a player\'s seat');
  if (t.controller === cmd.controller) return no(`${t.name} is already played that way`);
  return ok();
}

export function executeSetController(ctx: Ctx, cmd: SetControllerCmd): void {
  const t = ctx.c(cmd.targetId);
  t.controller = cmd.controller;
}
