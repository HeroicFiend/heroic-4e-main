/**
 * 0.8.348 — lane D-LEADERS: the runtime halves of the leader readers (packages/shared/src/combat/leaderReaders.ts).
 * Each function is called from one place in effects.ts with a minimal edit.
 */
import type { AuraDef, Combatant, CombatantId } from '../types.js';
import type { Ctx } from './ctx.js';
import { adjacent, distanceBetween } from '../geometry.js';
import { has } from '../conditions.js';

function isPlayerControlled(c: Combatant): boolean {
  return c.controller.startsWith('player:') || c.controller === 'host';
}

/** Living allies of `owner` standing adjacent to it (never the owner, never an object). */
export function ownerAdjacentAllies(ctx: Ctx, owner: Combatant): number {
  return ctx.living().filter(c => c.id !== owner.id && c.kind !== 'object' && c.side === owner.side && adjacent(c, owner)).length;
}

/** The save bonus an aura gives right now: its printed number, or — Strength in Numbers (`saveBonusPer`) — the allies
 *  adjacent to its owner, counted when the save is rolled. */
export function auraSaveBonus(ctx: Ctx, owner: Combatant, aura: AuraDef): number {
  if (aura.effects.saveBonusPer === 'ownerAdjacentAllies') return ownerAdjacentAllies(ctx, owner);
  return aura.effects.saveBonus ?? 0;
}

/**
 * Lend Health: "that ally can use your healing surge value to determine the number of hit points regained". An ally
 * healed by a healing surge (spent, or "as if it had spent one") through an effect of a creature carrying `lendHealth`
 * uses that creature's surge value when it is the higher one (the choice is the ally's, and the higher is always taken).
 * Any other heal keeps the payer's own value.
 */
export function lentSurgeValue(ctx: Ctx, target: Combatant, payer: Combatant, sourceId: CombatantId | null | undefined): number {
  const src = sourceId ? ctx.maybe(sourceId) : null;
  if (!src || src.id === target.id || src.side !== target.side || !src.passives.features.includes('lendHealth')) return payer.surgeValue;
  if (src.surgeValue <= payer.surgeValue) return payer.surgeValue;
  ctx.note(`${target.name} uses ${src.name}'s healing surge value (${src.surgeValue} instead of ${payer.surgeValue}) — Lend Health`, 'info');
  return src.surgeValue;
}

/**
 * Victim of the Feywild ("you can teleport one or two allies … each to different squares adjacent to the target"), Fey
 * Command ("the ally can teleport 1 square"): the ALLY being teleported is asked where it lands, at its own seat (its
 * owner's for an owned creature). Asked under the same gate as the 0.8.323 window for the user's seat: the use can pause,
 * the ally is a player's, and player reactions are not automated (or it is a table game). Returns the seat to ask, or null
 * to keep the 0.8.323 rule (the user's seat when the ally is a brain's, else the engine's square).
 */
export function teleportAimSeat(ctx: Ctx, actor: Combatant, mover: Combatant, pausable: boolean): CombatantId | null {
  if (!pausable || mover.id === actor.id || mover.side !== actor.side || mover.kind === 'object') return null;
  if (ctx.s.options.autoPlayerReactions && ctx.s.options.mode !== 'table') return null;
  const seat = mover.ownerId ? (ctx.maybe(mover.ownerId) ?? mover) : mover;
  return isPlayerControlled(seat) ? seat.id : null;
}

/** Fey Command: "the ally can teleport 1 square before or after the attack" — the ally's own teleport (`triggeringAlly`)
 *  with no printed square. When its seat is not asked, it stays where it stands: the engine has no aim of its own for it
 *  (beside the leader, its default for a teleport of another creature, is not what the card offers). */
export function allyOwnTeleportStays(e: { who?: string }, dest: unknown): boolean {
  return e.who === 'triggeringAlly' && dest == null;
}

/**
 * Never Again (`PowerDef.preventsDeath`): "You or an ally in the burst dies … The target does not die, and the target
 * regains hit points equal to his or her surge value for each healing surge you spent." Judged where a death is about to
 * land (`killCombatant`), before anything answers it: the first creature of the dying one's side holding such a card —
 * the dying creature itself, or a conscious ally within the card's burst — with a healing surge left spends ONE surge
 * (regaining nothing) and the creature does not die: it regains its own surge value, counted from 0 (`heal`, which also
 * wakes a dying creature). The card is a no-action at-will, so every death in reach is answered while surges last; the
 * second surge the card allows is by hand. Returns true when the death was prevented.
 */
export function preventDeath(ctx: Ctx, target: Combatant, healFn: (ctx: Ctx, target: Combatant, input: { amount: number; sourceId: CombatantId | null; label: string; allowUnconscious: boolean }) => unknown,
  /** 0.8.351 (O-LEADERS): the second surge's window and the death-save reset (`neverAgainAfter`). */
  after?: (guardian: Combatant, target: Combatant, cardName: string) => void): boolean {
  if (target.kind === 'object' || target.status.dead || target.status.removed) return false;
  for (const g of ctx.living()) {
    if (g.side !== target.side || g.kind === 'object' || g.surges < 1) continue;
    const card = g.powers.find(p => p.def.preventsDeath);
    if (!card?.def.preventsDeath) continue;
    if (g.id !== target.id) {
      if (g.status.dying || has(g, 'unconscious') || has(g, 'stunned') || has(g, 'dominated')) continue;
      if (distanceBetween(g, target) > card.def.preventsDeath.range) continue;
    }
    g.surges -= 1;
    ctx.s.history.thisEncounter.surgesSpent += 1;
    ctx.note(`${g.name} spends a healing surge (${card.def.name}) — ${target.name} does not die`, 'good');
    target.hp = Math.min(target.hp, 0);
    healFn(ctx, target, { amount: target.surgeValue, sourceId: g.id, label: card.def.name, allowUnconscious: true });
    after?.(g, target, card.def.name);
    return true;
  }
  return false;
}
