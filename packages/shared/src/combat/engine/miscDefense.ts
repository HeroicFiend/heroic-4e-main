/**
 * 0.8.351 (F-MISC): `SetMiscDefense` — the table's standing misc number on a creature's defences.
 *
 * The DM (the host) may set it on any creature; a seat on its own creature, on a creature it controls, or on one its
 * creature owns (a companion, a summon). Each key given replaces that defence's number; 0 clears it; keys left out keep
 * what they had. It costs no action and is legal in any phase — it is the table's bookkeeping, not a move in the fight —
 * and it may be sent while a window is open (engine.ts lets it past the suspension gate without defaulting the window).
 * From then on `defenseWithTerms` adds it as a "misc" term to every defence it builds for the creature.
 */
import type { Command, DefenseKey, Legality } from '../types.js';
import type { Ctx } from './ctx.js';
import { DEFENSE_KEYS, MISC_LIMIT, clampMisc, normalizeMiscDefense } from '../miscModifiers.js';

type SetMiscDefense = Extract<Command, { type: 'SetMiscDefense' }>;

function ok(): Legality { return { legal: true, reasons: [], cost: { action: 'none' }, provokes: [] }; }
function no(reason: string): Legality { return { legal: false, reasons: [reason], cost: { action: 'none' }, provokes: [] }; }

export function proposeSetMiscDefense(ctx: Ctx, cmd: SetMiscDefense): Legality {
  const t = ctx.maybe(cmd.targetId);
  if (!t || t.status.removed) return no('no such creature');
  if (!cmd.misc || typeof cmd.misc !== 'object') return no('no misc defense numbers given');
  const keys = Object.keys(cmd.misc);
  if (!keys.length) return no('no misc defense numbers given');
  for (const k of keys) {
    if (!DEFENSE_KEYS.includes(k as DefenseKey)) return no(`${k} is not a defense (ac, fort, ref, will)`);
    const v = (cmd.misc as Record<string, unknown>)[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || Math.abs(v) > MISC_LIMIT) return no(`the misc number must be a whole number from −${MISC_LIMIT} to +${MISC_LIMIT}`);
  }
  if (cmd.actorId === 'host') return ok();
  const actor = ctx.maybe(cmd.actorId);
  if (!actor) return no('no such combatant');
  const mine = t.id === actor.id || t.controller === actor.controller || t.ownerId === actor.id;
  return mine ? ok() : no(`${t.name} is not yours — the DM sets a misc defense on someone else's creature`);
}

export function executeSetMiscDefense(ctx: Ctx, cmd: SetMiscDefense): void {
  const t = ctx.c(cmd.targetId);
  const next: Partial<Record<DefenseKey, number>> = { ...(t.miscDefense ?? {}) };
  for (const k of DEFENSE_KEYS) if (k in cmd.misc) next[k] = clampMisc(cmd.misc[k]);
  const kept = normalizeMiscDefense(next);
  if (Object.keys(kept).length) t.miscDefense = kept; else delete t.miscDefense;
  ctx.emit({ type: 'MiscDefenseSet', targetId: t.id, byId: cmd.actorId === 'host' ? null : cmd.actorId, misc: kept });
}
