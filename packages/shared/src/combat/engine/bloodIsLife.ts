/**
 * 0.8.351 (lane O-TRAITS — owed from 0.8.325 / 0.8.348 D-TRAITS): Blood Is Life's ally surge (HoS Vampire, class feature
 * 3612, prod text Nov 5): "Once during a short rest, an ally adjacent to you can willingly lose one healing surge to allow
 * you to regain hit points equal to your bloodied value. You regain hit points equal to your bloodied value."
 *
 * At the end of the party's short rest (after the surges every seat chose, and Blood Is Life's own trim of excess surges),
 * each vampire below its maximum hit points is offered the gift:
 *  - an ally the brain runs gives it — "willingly" is the brain's yes;
 *  - otherwise the first player-controlled ally with a surge is asked in a window to its own seat (`chooseEffect`): "Lose a
 *    healing surge" or "Not this rest". No answer (a timeout, the host's default) is NO — a surge is never taken without
 *    consent. A no asks the next ally with a surge, if there is one. In a run where the engine answers every window
 *    itself (`autoPlayerReactions`: the sim, the batteries) a player's ally is not asked and gives nothing.
 * Accepting: the ally LOSES one surge (not a spend: nothing that keys on spending a surge fires, and its own hit points
 * do not change), and the vampire regains hit points equal to its bloodied value (half its maximum, rounded down).
 *
 * "An ally adjacent to you": 0.8.351 did not check it (a short rest is five minutes). 0.8.353 (O-GEAR2) reads the card: only
 * an ally standing adjacent to the vampire when the rest ends is offered (or asked). When allies with a surge stand
 * elsewhere, the log says so — move one beside the vampire before the next short rest.
 */
import type { Combatant, Decision, Effect, PendingEffect } from '../types.js';
import { Ctx } from './ctx.js';
import { heal } from './effects.js';
import { byCodePoint } from '../compare.js';
import { adjacent } from '../geometry.js';

export const BLOOD_IS_LIFE_LABEL = 'Blood Is Life';

function isPlayerSeat(c: Combatant): boolean {
  return c.controller.startsWith('player:') || c.controller === 'host';
}

/** The allies who could give: living party creatures with a sheet of their own (no companion, summon or object) and a
 *  surge to lose. Brain-run allies first (they say yes), then the seats, each in id order. */
function donorsFor(ctx: Ctx, vampire: Combatant): Combatant[] {
  const all = withSurges(ctx, vampire).filter(c => adjacent(c, vampire));
  const brain = all.filter(c => !isPlayerSeat(c)).sort((a, b) => byCodePoint(a.id, b.id));
  const seats = all.filter(c => isPlayerSeat(c)).sort((a, b) => byCodePoint(a.id, b.id));
  return [...brain, ...seats];
}

/** Every ally with a surge to lose, adjacent or not. */
function withSurges(ctx: Ctx, vampire: Combatant): Combatant[] {
  return Object.values(ctx.s.combatants).filter(c => c.id !== vampire.id && c.side === vampire.side && c.kind !== 'object'
    && !c.ownerId && !c.status.dead && !c.status.removed && c.surges > 0);
}

function bloodiedValue(c: Combatant): number {
  return Math.floor(c.maxHp / 2);
}

/** The gift itself: the donor loses a surge, the vampire regains its bloodied value. */
export function giveBlood(ctx: Ctx, vampire: Combatant, donor: Combatant): void {
  if (vampire.status.dead || donor.status.dead || donor.surges <= 0) {
    ctx.note(`${BLOOD_IS_LIFE_LABEL}: ${donor.name} has no healing surge to give ${vampire.name}`, 'info');
    return;
  }
  donor.surges -= 1;
  ctx.note(`${donor.name} willingly loses a healing surge (${donor.surges} left) so ${vampire.name} regains ${bloodiedValue(vampire)} hit points (${BLOOD_IS_LIFE_LABEL})`, 'good');
  heal(ctx, vampire, { amount: bloodiedValue(vampire), sourceId: donor.id, label: BLOOD_IS_LIFE_LABEL, allowUnconscious: true });
}

/** Ask `donors[0]` (a player seat) whether to give; a no asks the rest in turn. */
function askDonor(ctx: Ctx, vampire: Combatant, donors: readonly Combatant[]): void {
  const [donor, ...rest] = donors;
  if (!donor) {
    ctx.note(`${BLOOD_IS_LIFE_LABEL}: no ally gave ${vampire.name} a healing surge this rest`, 'info');
    return;
  }
  const id = ctx.nextId('dc');
  const amount = bloodiedValue(vampire);
  const effect: Effect = { kind: 'choose', who: 'self', then: [], options: [
    { label: 'Not this rest', then: [{ kind: 'bloodIsLife', vampireId: vampire.id, give: false, next: rest.map(c => c.id) }] },
    { label: `Lose a healing surge: ${vampire.name} regains ${amount} hit points`, then: [{ kind: 'bloodIsLife', vampireId: vampire.id, give: true }] },
  ] };
  const pending: PendingEffect = { effect, actorId: donor.id, targetId: donor.id, label: BLOOD_IS_LIFE_LABEL, powerName: BLOOD_IS_LIFE_LABEL, where: 'effect' };
  const decision: Decision = {
    id, kind: 'chooseEffect', forId: donor.id,
    reason: `${BLOOD_IS_LIFE_LABEL}: will ${donor.name} willingly lose one healing surge (${donor.surges} left) so ${vampire.name} regains ${amount} hit points?`,
    options: [{ key: '0', label: 'Not this rest' }, { key: '1', label: `Lose a healing surge (${vampire.name} +${amount} hp)` }],
    ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}),
    defaultChoice: 'first', pending,
  };
  ctx.s.pendingDecisions.push(decision);
  ctx.emit({ type: 'DecisionOpened', decision });
}

/** The end of a short rest: every vampire below its maximum is offered the gift once. */
export function offerBloodIsLife(ctx: Ctx): void {
  const vampires = Object.values(ctx.s.combatants)
    .filter(c => c.passives.features.includes('bloodIsLife') && !c.status.dead && !c.status.removed && c.hp < c.maxHp)
    .sort((a, b) => byCodePoint(a.id, b.id));
  for (const v of vampires) {
    const donors = donorsFor(ctx, v);
    if (!donors.length) {
      // 0.8.353 (O-GEAR2): say why when allies with a surge stand elsewhere.
      const away = withSurges(ctx, v);
      ctx.note(away.length ? `${BLOOD_IS_LIFE_LABEL}: no ally adjacent to ${v.name} has a healing surge to give (${away.map(c => c.name).join(', ')} ${away.length > 1 ? 'are' : 'is'} not adjacent)` : `${BLOOD_IS_LIFE_LABEL}: no ally with a healing surge to give ${v.name}`, 'info');
      continue;
    }
    const first = donors[0];
    if (!isPlayerSeat(first)) { giveBlood(ctx, v, first); continue; }
    // A run where the engine answers every window itself (the sim, the batteries) answers this one with its default — no:
    // a player's surge is never taken without the player's yes.
    if (ctx.s.options.autoPlayerReactions) continue;
    askDonor(ctx, v, donors);
  }
}

/** The `bloodIsLife` effect — the window's answer, run with the donor as the actor. */
export function bloodIsLifeAnswer(ctx: Ctx, donor: Combatant, e: Extract<Effect, { kind: 'bloodIsLife' }>): void {
  const vampire = ctx.maybe(e.vampireId);
  if (!vampire) return;
  if (e.give) { giveBlood(ctx, vampire, donor); return; }
  ctx.note(`${donor.name} keeps the healing surge (${BLOOD_IS_LIFE_LABEL})`, 'info');
  const next = (e.next ?? []).map(id => ctx.maybe(id)).filter((c): c is Combatant => !!c && !c.status.dead && c.surges > 0);
  askDonor(ctx, vampire, next);
}

