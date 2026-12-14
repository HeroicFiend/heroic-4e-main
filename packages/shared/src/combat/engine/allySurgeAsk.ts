/**
 * 0.8.353 (O-GEAR2 — the O-WEAPONS leftover, Well of Death and every "An ally within N squares of you can lose a healing
 * surge to allow you to deal an additional …" card, surgeDamageOption.ts): who pays.
 *
 * 0.8.351 asked ONE ally — the nearest ally within N (`oneAllyWithinN`), whether or not it had a surge — and its "Keep the
 * healing surge" ended the offer. The card says "an ally … can lose a healing surge": any willing ally in range may. Now
 * the user's `before` line carries this effect, which asks the allies within N that have a surge one at a time, nearest
 * first (ties by id): a seat's ally gets a `chooseEffect` window ("Lose a healing surge so … deals +2d8 necrotic damage" /
 * "Keep the healing surge"); a keep asks the next ally; nobody left means the printed attack. A brain-run ally, a delve
 * whose reactions are automatic, and a lapsed window take the first branch (the surge is lost), as 0.8.351 did.
 * The answer's surge is the asked ally's own (`who: 'target'` on the asked ally); the paid mark goes on the user.
 */
import type { Ctx } from './ctx.js';
import type { Combatant, Effect } from '../types.js';
import type { EffectEnv, EffectPause } from './effects.js';
import { applyEffect, applyEffects } from './effects.js';
import { distanceBetween } from '../geometry.js';
import { byCodePoint } from '../compare.js';

type Ask = Extract<Effect, { kind: 'allySurgeAsk' }>;

function isPlayerSeat(c: Combatant): boolean {
  return c.controller.startsWith('player:') || c.controller === 'host';
}

/** The allies who could pay, nearest first. */
export function surgePayers(ctx: Ctx, actor: Combatant, within: number, asked: readonly string[] = []): Combatant[] {
  return ctx.living().filter(c => c.id !== actor.id && c.side === actor.side && c.kind !== 'object' && !c.status.dead
    && c.surges > 0 && !asked.includes(c.id) && distanceBetween(c, actor) <= within)
    .sort((a, b) => distanceBetween(a, actor) - distanceBetween(b, actor) || byCodePoint(a.id, b.id));
}

/** The `allySurgeAsk` effect, the user as the actor. Returns the window it opened, if any. */
export function applyAllySurgeAsk(ctx: Ctx, actor: Combatant, e: Ask, env: EffectEnv): EffectPause | null {
  const asked = e.asked ?? [];
  const [payer] = surgePayers(ctx, actor, e.within, asked);
  if (!payer) {
    ctx.note(`${e.label}: ${asked.length ? 'no other ally' : 'no ally'} within ${e.within} squares of ${actor.name} loses a healing surge — the printed attack`, 'info');
    return null;
  }
  const lose: Effect[] = [{ kind: 'loseSurge', who: 'target' }, { kind: 'condition', condition: 'custom', duration: 'thisTurn', who: 'self', data: { label: e.paidLabel } }];
  // A keep's branch runs with that answer on the env (`chosenOption`): the next ask is a fresh window, not that answer again.
  const at: EffectEnv = { ...env, targetId: payer.id, chosenOption: undefined };
  if (!isPlayerSeat(payer) || ctx.s.options.autoPlayerReactions) return applyEffects(ctx, lose, at);
  const choose: Effect = {
    kind: 'choose', who: 'target', decider: 'target', then: [],
    options: [
      { label: e.offer, then: lose },
      { label: 'Keep the healing surge', then: [{ ...e, asked: [...asked, payer.id] }] },
    ],
  };
  return applyEffect(ctx, choose, at);
}
