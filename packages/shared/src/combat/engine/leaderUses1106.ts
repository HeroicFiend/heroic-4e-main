/**
 * 0.8.353 — lane O-LEADERS2: the runtime halves of packages/shared/src/combat/leaderGrammar1106.ts — the uses-per-encounter
 * features (Epic Recovery, Glorious Channeler, Manifest the Divine, Artificer's Belt), the event-driven extra uses (Champion's
 * Hauberk's price, the item daily an ally regains, "not the same Channel Divinity power twice"), the initiative readers (Sense
 * Threat, Lucky Start, the late answer to the initiative roll), Helm of Able Defense's first-turn clock, and the seat's square
 * for Cloak of Displacement's teleport and Fey Command's. Each function is called from one place with a minimal edit.
 */
import type { Combatant, CombatantId, Effect, PowerDef, PowerInstance, TriggerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import type { TriggerPayload } from './triggers.js';
import { distanceBetween } from '../geometry.js';
import { timedInitiative as timedInitiativeOf } from './leaderRules1105.js';

const CD_POOL = 'channel divinity';
const isPlayerSeat = (c: Combatant): boolean => c.controller.startsWith('player:') || c.controller === 'host';

/** A card on the bar by name ("healing word" finds "Healing Word" and "Healing Word (Hybrid)"). */
export function cardNamed(c: Combatant, name: string): PowerInstance | null {
  const n = name.toLowerCase().trim();
  return c.powers.find(p => p.def.name.toLowerCase() === n)
    ?? c.powers.find(p => p.def.name.toLowerCase().startsWith(`${n} (`))
    ?? null;
}

const usable = (c: Combatant, inst: PowerInstance): boolean => {
  if (inst.expended) return false;
  const u = inst.def.usage;
  if (u.kind === 'encounter' && u.pool) return (c.usage.pools?.[u.pool] ?? 0) >= (inst.def.poolCost ?? 1);
  return inst.usesLeft == null || inst.usesLeft > 0;
};

/** One use of a card, spent as the PRICE of something else (Champion's Hauberk: "You expend a use of your healing word
 *  power …") — a pool draw, one of several uses, or the card. */
function spendOneUse(ctx: Ctx, c: Combatant, inst: PowerInstance): void {
  const u = inst.def.usage;
  if (u.kind === 'encounter' && u.pool) {
    const pools = c.usage.pools ?? (c.usage.pools = {});
    pools[u.pool] = Math.max(0, (pools[u.pool] ?? 0) - (inst.def.poolCost ?? 1));
    return;
  }
  if (inst.usesLeft != null && inst.usesLeft > 1) { inst.usesLeft -= 1; return; }
  inst.expended = true;
  if (inst.usesLeft != null) inst.usesLeft = 0;
  ctx.emit({ type: 'PowerExpended', combatantId: c.id, powerId: inst.def.id, powerName: inst.def.name });
}

/** The pooled Channel Divinity cards a creature has used this encounter are shut ("You can't use the same Channel Divinity
 *  power twice in the same encounter"). */
function shutUsedChannelCards(ctx: Ctx, c: Combatant, label: string): void {
  const used = new Set(c.history.cdUsedThisEncounter ?? []);
  const shut = c.powers.filter(p => used.has(p.def.id) && !p.expended);
  for (const p of shut) p.expended = true;
  if (shut.length) ctx.note(`${label}: ${shut.map(p => p.def.name).join(', ')} already used this encounter — not again (not the same Channel Divinity power twice)`, 'info');
}

/**
 * The `extraUse` effect's cases the plain handler (engine/effects.ts) does not know. Returns true when the subject is done
 * (the caller moves on to the next subject); false lets the plain handler add the use.
 *   - `payWith`: the use is paid with one use of that card first; none left → nothing gained.
 *   - `distinct`: the pooled Channel Divinity cards already used this encounter are shut first.
 *   - "a magic item daily power" (Artificer's Belt): one more item daily use before the next milestone.
 *   - "channel divinity" with no pool on the bar (Manifest the Divine: each card its own use): the first spent Channel
 *     Divinity card comes back.
 */
export function extraUse1106(ctx: Ctx, e: Extract<Effect, { kind: 'extraUse' }>, subject: Combatant, label: string): boolean {
  if (e.payWith) {
    const pay = cardNamed(subject, e.payWith);
    if (!pay || !usable(subject, pay)) { ctx.note(`${label}: ${subject.name} has no use of ${e.payWith} left to expend — nothing gained`, 'info'); return true; }
    spendOneUse(ctx, subject, pay);
    ctx.note(`${label}: ${subject.name} expends a use of ${pay.def.name}`, 'info');
  }
  if (e.distinct) shutUsedChannelCards(ctx, subject, label);
  if (/^(?:a |one )?magic item daily(?: power)?s?$/i.test(e.power.trim())) {
    subject.usage.itemDailiesUsed -= e.count ?? 1;
    ctx.note(`${subject.name}: one more use of a magic item daily power (${label})`, 'good');
    return true;
  }
  if (e.power.toLowerCase() === CD_POOL && !Object.keys(subject.usage.pools ?? {}).some(k => k.toLowerCase() === CD_POOL)) {
    const cards = subject.powers.filter(p => (p.def.keywords ?? []).some(k => k.toLowerCase() === CD_POOL) || /^channel divinity\s*:/i.test(p.def.name));
    if (!cards.length) return false;
    const back = cards.find(p => p.expended);
    if (!back) { ctx.note(`${label}: every Channel Divinity power of ${subject.name}'s is still unused — nothing to regain`, 'info'); return true; }
    back.expended = false;
    ctx.emit({ type: 'PowerRecharged', combatantId: subject.id, powerId: back.def.id, powerName: back.def.name, reason: 'effect' });
    ctx.note(`${subject.name}: ${back.def.name} can be used again this encounter (${label}; the engine took the first spent Channel Divinity power)`, 'good');
    return true;
  }
  return false;
}

/** The card drawn from a shared pool: a Channel Divinity card is recorded for "not the same power twice", and with that rule
 *  standing (Glorious Channeler: `channelDivinityDistinct`) it is shut for the rest of the encounter. */
export function spentFromPool1106(actor: Combatant, inst: PowerInstance, power: PowerDef): void {
  if (power.usage.kind !== 'encounter' || power.usage.pool !== CD_POOL) return;
  const used = actor.history.cdUsedThisEncounter ?? (actor.history.cdUsedThisEncounter = []);
  if (!used.includes(power.id)) used.push(power.id);
  if (actor.passives.features.includes('channelDivinityDistinct')) inst.expended = true;
}

// ── Second wind (the standing per-encounter counts are applied at setup: engine/standingUses1106.ts) ───────────────────

/** Epic Recovery: how many second winds this creature has per encounter. */
export function secondWindBudget(c: Combatant): number {
  return c.passives.features.includes('secondWindTwice') ? 2 : 1;
}

/** Second wind taken (engine/effects.ts `useSecondWind`): `secondWindUsed` is set once the budget is reached. */
export function markSecondWindUsed(ctx: Ctx, c: Combatant): void {
  const taken = (c.history.secondWindsTaken ?? 0) + 1;
  const budget = secondWindBudget(c);
  if (budget > 1) {
    c.history.secondWindsTaken = taken;
    if (taken < budget) ctx.note(`${c.name} can use second wind ${budget - taken} more time${budget - taken === 1 ? '' : 's'} this encounter (Epic Recovery)`, 'info');
  }
  c.history.secondWindUsed = taken >= budget;
}

/** "regain the use of second wind": one second wind back. */
export function regainSecondWind(c: Combatant): void {
  if (c.history.secondWindsTaken) c.history.secondWindsTaken = Math.max(0, c.history.secondWindsTaken - 1);
}

/** The short rest: the counts kept beside `secondWindUsed` and the Channel Divinity pool start again. */
export function restLeaderUses1106(c: Combatant): void {
  delete c.history.secondWindsTaken;
  delete c.history.cdUsedThisEncounter;
  delete c.history.apTeleportOffer;
}

// ── Trigger filters ────────────────────────────────────────────────────────────────────────────────────────────────────

/** True when the owner has had its first turn of the fight and that turn is over (Helm of Able Defense: "after the end of
 *  your first turn"). A turn taken in a surprise round counts (the engine keeps no separate record of it). */
export function pastOwnFirstTurn(ctx: Ctx, owner: Combatant): boolean {
  if (!owner.history.actedThisEncounter) return false;
  return !(ctx.turnId() === owner.id && owner.history.firstTurnOfEncounter);
}

/** The filter fields of this lane (triggers.ts `filterOk`). */
export function filterHolds1106(ctx: Ctx, owner: Combatant, t: TriggerDef, p: TriggerPayload): boolean {
  const f = t.filter;
  // A granted save's failure is its own event: only a trigger that names it answers it, and it answers nothing else.
  if (p.when === 'saveFailed' && !!f?.grantedSaveOf !== !!p.grantedSaveOf) return false;
  if (!f) return true;
  if (f.grantedSaveOf) {
    const used = (p.grantedSaveOf ?? '').toLowerCase().trim();
    if (!f.grantedSaveOf.some(n => used === n.toLowerCase() || used.endsWith(`: ${n.toLowerCase()}`))) return false;
  }
  // "this ongoing damage": an ongoing tick, of the owner's own ongoing damage when its source is known.
  if (f.ongoingOnly && (!p.ongoing || (p.otherId != null && p.otherId !== owner.id))) return false;
  if (f.initiativeHighest) {
    const mine = ctx.s.initiative[owner.id];
    if (mine == null) return false;
    for (const [id, v] of Object.entries(ctx.s.initiative)) if (id !== owner.id && ctx.maybe(id) && v > mine) return false;
  }
  if (f.afterOwnFirstTurn && !pastOwnFirstTurn(ctx, owner)) return false;
  return true;
}

// ── Initiative ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Sense Threat (racial trait): "When you roll initiative, you can make a Perception check and use its result for your
 * initiative check. When you do so, allies within 10 squares of you who have a lower initiative than yours gain a +2 racial
 * bonus to their initiative." Read where initiative is rolled (turns.ts beginCombat, before the order is set): the
 * Perception check is rolled (one d20) and used when it beats the initiative result (the "can" is taken only when it helps);
 * when it is used, every ally within 10 squares whose initiative is lower gains +2. With initiative not auto-rolled, nothing
 * is made (the seat rolls by hand).
 */
export function senseThreatRolls(ctx: Ctx, ids: readonly CombatantId[]): void {
  if (ctx.s.options.autoRolls?.initiative === false) return;
  for (const id of ids) {
    const c = ctx.maybe(id);
    if (!c || !c.passives.features.includes('senseThreat') || ctx.s.initiative[id] == null) continue;
    const natural = ctx.die(20);
    const value = natural + (c.perception ?? 0);
    ctx.emit({ type: 'RollMade', kind: 'skill', combatantId: id, expr: `1d20+${c.perception ?? 0}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }, { label: 'Perception', value: c.perception ?? 0, type: 'flat' }], natural, value, label: 'Sense Threat — Perception for initiative', dice: [natural] });
    const before = ctx.s.initiative[id];
    if (value <= before) { ctx.note(`${c.name}: Sense Threat's Perception check (${value}) does not beat the initiative (${before}) — kept`, 'info'); continue; }
    ctx.s.initiative[id] = value;
    ctx.emit({ type: 'InitiativeRolled', combatantId: id, value, natural, bonus: c.perception ?? 0 });
    ctx.note(`${c.name} uses Sense Threat's Perception check for initiative: ${before} → ${value}`, 'info');
    for (const a of ctx.living()) {
      if (a.id === c.id || a.side !== c.side || ctx.s.initiative[a.id] == null || !ids.includes(a.id)) continue;
      if (distanceBetween(a, c) > 10 || ctx.s.initiative[a.id] >= value) continue;
      ctx.s.initiative[a.id] += 2;
      ctx.note(`${a.name}'s initiative +2 (Sense Threat, ${c.name}) — now ${ctx.s.initiative[a.id]}`, 'info');
    }
  }
}

/** The initiative snapshot taken before a seat's late answer to the initiative roll (triggers.ts, the reaction window's
 *  answer): null unless the answer is a start-of-encounter one made after the fight's first turn began. */
export function lateInitiativeBefore(ctx: Ctx, trigger: TriggerDef): Map<CombatantId, { init: number; timed: number }> | null {
  if (trigger.when !== 'startOfEncounter' || ctx.s.turnIndex < 0 || (ctx.s.phase !== 'combat' && ctx.s.phase !== 'surprise')) return null;
  const snap = new Map<CombatantId, { init: number; timed: number }>();
  for (const id of ctx.s.order) {
    const c = ctx.maybe(id);
    if (c && ctx.s.initiative[id] != null) snap.set(id, { init: ctx.s.initiative[id], timed: timedInitiativeOf(c) });
  }
  ctx.s.lateInitiativeAnswer = true;
  return snap;
}

/**
 * After a seat's late answer: each creature whose initiative changed (a timed initiative bonus the answer laid, or a reroll
 * it made) gets its new result; the creatures still to act this round are put in the new order (the ones who have acted,
 * and the one acting now, keep their places), and when that is not the whole order sorted again, the full order is sorted
 * when this round ends (`resortOrderAtRound`). Said in the log.
 */
export function landLateInitiative(ctx: Ctx, before: Map<CombatantId, { init: number; timed: number }>, sort: (ids: CombatantId[]) => CombatantId[]): void {
  delete ctx.s.lateInitiativeAnswer;
  let changed = false;
  for (const [id, b] of before) {
    const c = ctx.maybe(id);
    if (!c) continue;
    const delta = timedInitiativeOf(c) - b.timed;
    if (delta) ctx.s.initiative[id] = (ctx.s.initiative[id] ?? b.init) + delta;
    if ((ctx.s.initiative[id] ?? b.init) !== b.init) {
      changed = true;
      ctx.note(`${c.name}'s initiative is now ${ctx.s.initiative[id]} (was ${b.init}) — answered after the first turn began`, 'info');
    }
  }
  if (!changed) return;
  const i = ctx.s.turnIndex;
  const done = ctx.s.order.slice(0, i + 1);
  const rest = sort(ctx.s.order.slice(i + 1));
  const next = [...done, ...rest];
  const full = sort([...ctx.s.order]);
  const same = (a: CombatantId[], b: CombatantId[]): boolean => a.length === b.length && a.every((x, k) => x === b[k]);
  if (!same(next, ctx.s.order)) { ctx.s.order = next; ctx.emit({ type: 'OrderSet', order: [...ctx.s.order] }); }
  if (!same(next, full)) {
    ctx.s.resortOrderAtRound = ctx.s.round;
    ctx.note('The initiative order is sorted again for the creatures still to act this round; those who have already acted keep their places until the round ends, then the whole order follows the new results', 'info');
  } else {
    ctx.note('The initiative order is sorted again with the new results', 'info');
  }
}

/** The round turned over (turns.ts advanceTurn, turn index back at 0): an order owed a full sort gets it now. */
export function resortOwedOrder(ctx: Ctx, sort: (ids: CombatantId[]) => CombatantId[]): void {
  if (ctx.s.resortOrderAtRound == null) return;
  delete ctx.s.resortOrderAtRound;
  const full = sort([...ctx.s.order]);
  if (full.every((x, k) => x === ctx.s.order[k])) return;
  ctx.s.order = full;
  ctx.emit({ type: 'OrderSet', order: [...ctx.s.order] });
  ctx.note('A new round: the initiative order now follows the results answered late last round', 'info');
}

// ── The seat's square (Cloak of Displacement's teleport on a miss, Fey Command) ─────────────────────────────────────────

const MOVE_KINDS = new Set(['shift', 'teleport', 'move']);

/**
 * "If the attack misses you, you can teleport 1 square" (Cloak of Displacement): an interrupt's "on a miss" move of its own
 * owner is the owner's seat's to aim. Applied inside the attacker's roll, the move could not ask; for a seat that can be
 * asked it waits until the swing has resolved (the after-the-attack queue, where a window can park the attack) and is
 * optional there ("stay put" lit). Every other owner, and every other effect, is applied at once as before. Returns the
 * effects to apply now.
 */
export function deferOwnMissMoves(ctx: Ctx, effects: Effect[], owner: Combatant, attackId: string | null, targetId: CombatantId | null, triggeringId: CombatantId | null, label: string): Effect[] {
  if (!attackId || !isPlayerSeat(owner) || (ctx.s.options.autoPlayerReactions && ctx.s.options.mode !== 'table')) return effects;
  const own = (e: Effect): boolean => MOVE_KINDS.has(e.kind) && ((e as { who?: string }).who == null || (e as { who?: string }).who === 'self');
  const later = effects.filter(own);
  if (!later.length) return effects;
  (ctx.s.pendingAfterAttack ??= []).push({ attackId, ownerId: owner.id, targetId, triggeringId, label, effects: later.map(e => ({ ...e, optional: true }) as Effect) });
  return effects.filter(e => !own(e));
}

/** A self-teleport the text makes optional ("you can teleport") offered at a seat: its own square is lit too (stay put). */
export function optionalTeleportMayStay(e: Effect, kind: string, moverIsAsked: boolean): boolean {
  return kind === 'teleport' && moverIsAsked && !!(e as { optional?: boolean }).optional;
}

/**
 * Fey Command ("When an ally you can see spends an action point to make an attack, the ally can teleport 1 square before or
 * after the attack"): fired at the use of the action the point bought, before the attack's frame exists, where no window can
 * park. For an ally whose own seat can be asked, the teleport is not placed here: it is handed to the ally
 * (`history.apTeleportOffer`) and offered at the ally's seat at the head of that attack (`takeApTeleportOffer`), with its
 * own square lit (stay put). Returns true when it was handed over.
 */
export function handApTeleportToSeat(ctx: Ctx, mover: Combatant, e: Effect, label: string): boolean {
  if (e.kind !== 'teleport' || typeof e.squares !== 'number') return false;
  if (!mover.history.apActionPending && !mover.history.apAttackId) return false;
  const seat = mover.ownerId ? (ctx.maybe(mover.ownerId) ?? mover) : mover;
  if (!isPlayerSeat(seat) || (ctx.s.options.autoPlayerReactions && ctx.s.options.mode !== 'table')) return false;
  mover.history.apTeleportOffer = { squares: e.squares, label };
  ctx.note(`${label}: ${mover.name} can teleport ${e.squares} square${e.squares === 1 ? '' : 's'} before the attack — offered at ${mover.name}'s seat`, 'info');
  return true;
}

/** The head of the attack: the offer handed over above, as an optional teleport of the attacker (null = nothing offered). */
export function takeApTeleportOffer(actor: Combatant): Effect | null {
  const o = actor.history.apTeleportOffer;
  if (!o) return null;
  delete actor.history.apTeleportOffer;
  return { kind: 'teleport', squares: o.squares, who: 'self', optional: true } as Effect;
}

/**
 * Untiring Virtue ("Whenever you reach a milestone, you gain one additional use of your ardent vow, lay on hands, or virtue's
 * touch power for today"; feature `milestoneUse:<names>`): read where the milestone is reached (turns.ts `milestone`). The
 * first named card on the bar gains a use for the day (a spent card comes back; one with uses left gets one more).
 */
export function milestoneUses1106(ctx: Ctx, c: Combatant): void {
  for (const f of c.passives.features) {
    if (!f.startsWith('milestoneUse:')) continue;
    const names = f.slice('milestoneUse:'.length).split('|').filter(Boolean);
    const inst = names.map(n => cardNamed(c, n)).find((x): x is PowerInstance => !!x);
    if (!inst) { ctx.note(`${c.name}: a milestone — none of ${names.join(', ')} is on the bar to gain a use`, 'info'); continue; }
    if (inst.expended) {
      inst.expended = false;
      inst.usesLeft = inst.usesLeft != null ? 1 : inst.usesLeft;
      ctx.emit({ type: 'PowerRecharged', combatantId: c.id, powerId: inst.def.id, powerName: inst.def.name, reason: 'effect' });
    } else {
      inst.usesLeft = (inst.usesLeft ?? 1) + 1;
    }
    ctx.note(`${c.name}: a milestone — one more use of ${inst.def.name} today${inst.usesLeft != null ? ` (${inst.usesLeft} left)` : ''}`, 'good');
  }
}

/** Centered Intuition (`initiativeDoubles:N`): the two initiative dice show the same number → +N to the check. */
export function initiativeDoublesBonus(ctx: Ctx, c: Combatant, first: number, second: number): number {
  if (first !== second) return 0;
  const f = c.passives.features.find(x => x.startsWith('initiativeDoubles:'));
  const n = f ? parseInt(f.slice('initiativeDoubles:'.length), 10) : 0;
  if (n > 0) ctx.note(`${c.name} rolls the same number twice (${first}) — +${n} to initiative`, 'info');
  return n > 0 ? n : 0;
}
