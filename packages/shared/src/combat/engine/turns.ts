/**
 * Turn and round processing (§3.4), initiative, the delve phase machine
 * (§3.15: exploration → contact → combat → cleared), alerts and surprise,
 * rests, milestones, encounter end.
 */

import { zoneHolds } from '../zoneHolds1206.js';
import { saveContested } from './oGrammarCEngine.js';
import { seesFromAnyEye } from './conjurationBehaviours.js';
import type { Combatant, CombatantId, ConditionInstance, ConditionKind, Decision, DecisionId, Duration, Effect, EffectInstanceId, EncounterPhase, RestAnswer, RollAnswerSpend, RoomDef, Side, SuspendedCommand, ZoneEffects, ZoneFilter } from '../types.js';
import { Ctx } from './ctx.js';
import { clearGroupChoices } from './groupChoice.js';
import { armsAtStartOfTurn, endsAtEndOfTurn, endsAtStartOfTurn, finalCap } from '../durations.js';
import { canAct, has, isDazed, removeCondition, removeConditionsOfKind, whyCannotAct, forbids, dyingOut, deathSavesToDie, consciousDyingExtraActions, consciousDyingFallsOnFailure } from '../conditions.js';
import {
  withSavingThrowBatch, addCondition, afterPositionChange, applyDamage, applyEffect, applyEffects, endCondition, endMark, endZone, heal, killCombatant, releaseGrabsOf,
  tickZonesAndAurasAtTurnStart, tickZonesAtTurnEnd, tickOwnedZones, syncZoneOccupancy, wakeUp, dyingUnconscious, consciousDyingFalls, checkGrabs, zoneSaveBonusFor, checkContingentDurations, endConjuration, endMarksBy,
  companionDropMode,
} from './effects.js';
import { fireReadiedReachOnDoor, fireTriggers, handBackRollAnswer, savePartOf, type TriggerOutcome } from './triggers.js';
import { usePowerNow } from './attack.js';
import { adjacent, combatantsSee, roomAt } from '../geometry.js';
import { canSee } from '../conditions.js';
import { hiddenFrom } from '../conditions.js';
import { oneUseModifierIds, evaluateModifiers, type EvalContext, evalPredicate, selfEval, selfJudgedPredicate, alliesWithFeatureOf } from '../modifiers.js';
import { damageTypes } from '../../rules/damageIntake.js';
import { usesAtSetup } from '../setup.js';
import { seededRng } from '../rng.js';
import { landInitiativeGrants, leaderShareReaches, rollsInitiativeTwice, timedInitiative } from './leaderRules1105.js';
import { initiativeDoublesBonus, milestoneUses1106, resortOwedOrder, restLeaderUses1106, senseThreatRolls } from './leaderUses1106.js';
import { actsOnOwnersTurn, ownedCreatures, sharesOwnerParticipation, companionCommandState, recallSpot } from '../companions.js';
import { endSummonsWithTheFight, shownCreatureName } from './summonRules1212.js';
import { openDominatedWindow } from './dominated.js';
import { fallIfUnsupported } from './altitude.js';
import { groundingAtTurnStart } from './flightB1105.js';
import { byCodePoint } from '../compare.js';
import { offerBloodIsLife } from './bloodIsLife.js';
import { growZonesAtTurnEnd } from './dGrammarEngine.js';
import { conjurationsAtOwnerTurnStart } from './conjurations.js';
import { notePatrolSighting, patrolGlimpse, patrolsHear, patrolsHearFightEnd, syncPatrolSqueeze, walkPatrol } from './patrols.js';
import { perceptionOf } from './conjurationSenses-1106.js';
import { endUnsustainedOfTheFallen } from './fallenClocks1106.js';

/** S7: the creatures whose turn THIS is — the creature and every creature it owns that acts on its turn (a
 *  summon, the beast): their turn-relative clocks arm and expire with the owner's turn. */
/**
 * pass69 (companions) — the creatures whose TURN this one is.
 *
 * A companion whose "initiative is the same as yours during an encounter"
 * (HotFK, Animal Companion; Martial Power's beast is commanded from the owner's
 * actions the same way) takes no turn of its own: `isSkipped` passes over its
 * slot. Everything the rules hang on "the start of its turn" and "the end of its
 * turn" therefore has to happen on the OWNER's, and this is the one list of
 * which creatures that is — used by the ongoing-damage tick, the saving throws,
 * and the zone/aura ticks alike.
 *
 * A creature the owner cannot command at all (the owner dead or off the board)
 * is NOT here: `sharesOwnerParticipation` is false for it and `isSkipped` gives
 * it a real slot of its own, where its own start and end of turn run normally.
 */
function companionsSharingTurn(ctx: Ctx, c: Combatant): Combatant[] {
  return ownedCreatures(ctx.s, c.id).filter(x => x.companion?.sharedMovement && sharesOwnerParticipation(ctx.s, x));
}

/**
 * The ongoing damage a creature takes at the start of its turn — the highest
 * of each damage type, no more (RC p.278). Returns true when it died of it.
 *
 * Lifted out of `startTurn` so a companion sharing the turn takes its own:
 * its own resistances and immunities, its own hit points, and a feed line that
 * names it. Before, the block ran on the turn's combatant alone, so ongoing
 * damage on a companion never ticked once for the whole encounter.
 */
function tickOngoingDamage(ctx: Ctx, c: Combatant): boolean {
  const ongoing = c.conditions.filter(x => x.kind === 'ongoing');
  const byType = new Map<string, typeof ongoing[number]>();
  for (const o of ongoing) {
    const k = (o.data?.damageType ?? 'untyped').toLowerCase();
    const prev = byType.get(k);
    if (!prev || (o.data?.amount ?? 0) > (prev.data?.amount ?? 0)) byType.set(k, o);
  }
  for (const [k, o] of byType) {
    const amount = o.data?.amount ?? 0;
    ctx.emit({ type: 'OngoingTicked', combatantId: c.id, amount, damageType: k, effectId: o.id });
    applyDamage(ctx, c, { amount, types: k === 'untyped' ? [] : [k], sourceId: o.sourceId, label: `ongoing ${k}`.trim(), auto: true, skipWeakened: true });
    if (c.status.dead) return true;
  }
  return false;
}

/**
 * Every (save ends) condition on a creature gets its end-of-turn save, one per
 * save group, in application order (RC p.279). Lifted out of `endTurn` for the
 * same reason: a companion's (save ends) conditions never came up for a save at
 * all, so a daze, a stun, a slow or an ongoing effect that landed on it held
 * for the rest of the encounter.
 *
 * Phase 3 (saves): the dead make none. The host still sends `EndTurn` for a creature its ongoing damage killed at
 * the start of its turn (or an opportunity attack killed during it), and that end rolled every (save ends) effect on
 * the corpse — the save lines, the save triggers, an "Each Failed Saving Throw" rider made against it. A creature an
 * "Each Failed Saving Throw" rider kills stops mid-batch the same way.
 */
function rollEndOfTurnSaves(ctx: Ctx, c: Combatant, only?: EffectInstanceId[]): EffectInstanceId[] | null {
  if (c.status.dead) return null;
  let rest: EffectInstanceId[] | null = null;
  withSavingThrowBatch(ctx, c.id, () => {
    const savedGroups = new Set<string>();
    // 0.8.330: a resumed end of turn rolls only what its snapshot still owed (`only`).
    const snapshot = only ? c.conditions.filter(x => only.includes(x.id)) : [...c.conditions];
    for (const [i, inst] of snapshot.entries()) {
      if (c.status.dead) break;
      if (inst.duration.kind !== 'saveEnds') continue;
      if (!c.conditions.includes(inst)) continue;
      const group = inst.duration.saveGroupId;
      if (group && savedGroups.has(group)) continue;
      if (group) savedGroups.add(group);
      rollSave(ctx, c, inst.id, 0, true);
      // 0.8.330 (Heroic Effort): the save is parked on its saver's window; the rest of the snapshot waits with it.
      if (ctx.s.suspended?.kind === 'save') {
        rest = snapshot.slice(i + 1).filter(x => { const g = x.duration.kind === 'saveEnds' ? x.duration.saveGroupId : undefined; return !(g && savedGroups.has(g)); }).map(x => x.id);
        break;
      }
    }
  });
  return rest;
}

/** 0.8.330: the end-of-turn saves still owed, creature by creature; true when one is parked on a window (the queue
 *  left rides the suspension). */
function continueEndOfTurnSaves(ctx: Ctx, queue: Array<{ id: CombatantId; ids?: EffectInstanceId[] }>): boolean {
  for (let i = 0; i < queue.length; i++) {
    const who = ctx.maybe(queue[i].id);
    if (!who) continue;
    const rest = rollEndOfTurnSaves(ctx, who, queue[i].ids);
    const sus = ctx.s.suspended;
    if (sus?.kind === 'save') {
      sus.queue = [...(rest?.length ? [{ id: who.id, ids: rest }] : []), ...queue.slice(i + 1)];
      return true;
    }
  }
  return false;
}

/** 0.8.330: the seat answered (or let lapse) the failed-save window — finish that save, the saves still owed, and
 *  the end of turn from its next step. */
export function resumeSave(ctx: Ctx, sus: Extract<SuspendedCommand, { kind: 'save' }>): void {
  ctx.s.suspended = null;
  const c = ctx.maybe(sus.saverId);
  // 0.8.330 (lane pn-damage-interrupts): what the seats answered — a bonus, a reroll, a success.
  const answer: SaveAnswer | null = sus.added || sus.reroll || sus.succeed
    ? { value: sus.added ?? 0, by: sus.addedBy ?? '', ...(sus.reroll ? { reroll: sus.reroll } : {}), ...(sus.succeed ? { succeed: sus.succeed } : {}), ...(sus.spends?.length ? { spends: sus.spends } : {}) }
    : null;
  const owner = ctx.maybe(sus.turnOwnerId);
  // A parked DEATH saving throw: settle it, and the end of turn goes on after the death save.
  if (sus.death) {
    if (c && !c.status.dead) settleDeathSave(ctx, c, sus.natural, sus.total, answer);
    if (!owner || ctx.turnId() !== owner.id) return;
    endTurn(ctx, owner, 'death');
    return;
  }
  if (c) withSavingThrowBatch(ctx, c.id, () => { settleSave(ctx, c, sus.effectId, sus.natural, sus.total, answer, true, sus.consume); });
  if (!owner || ctx.turnId() !== owner.id) return;
  if (continueEndOfTurnSaves(ctx, sus.queue)) return;
  endTurn(ctx, owner, true);
}

function turnIdsOf(ctx: Ctx, c: Combatant): CombatantId[] {
  return [c.id, ...ownedCreatures(ctx.s, c.id).filter(x => {
    const activation = x.actions.companionActivation;
    return x.companion?.sharedMovement && activation?.round === ctx.s.round
      ? activation.turnId === c.id : sharesOwnerParticipation(ctx.s, x);
  }).map(x => x.id)];
}

// ── Initiative ────────────────────────────────────────────────────────────

/** Does this combatant belong in the initiative order? Stationary trap
 *  attackers do not — except a TURRET (`acts`), which rolls with its room
 *  and fires from its square every round (Session F). */
export function joinsOrder(c: Combatant): boolean {
  return !c.stationary || c.acts === true;
}

/** A turret whose object is destroyed or disarmed is finished for good. */
export function turretSpent(ctx: Ctx, c: Combatant): boolean {
  if (!c.acts) return false;
  const o = ctx.s.objects[c.id];
  return !o || !!o.destroyed || o.trap?.armed === false;
}

/**
 * Retire every turret whose object was broken (`AttackObject` to 0 hp) or
 * disarmed (`DisarmTrap`): it leaves the order for good and never acts
 * again. Called wherever the engine is about to look at the order.
 */
export function retireSpentTurrets(ctx: Ctx): void {
  const gone = new Set<CombatantId>();
  for (const c of Object.values(ctx.s.combatants)) {
    if (c.kind !== 'object' || !c.acts || c.status.removed) continue;
    if (!turretSpent(ctx, c)) continue;
    c.status.removed = true;
    gone.add(c.id);
    ctx.emit({ type: 'CombatantRemoved', combatantId: c.id, reason: ctx.s.objects[c.id]?.destroyed ? 'destroyed' : 'disarmed' });
  }
  if (gone.size === 0 || !ctx.s.order.some(id => gone.has(id))) return;
  const currentId = ctx.s.turnIndex >= 0 ? ctx.s.order[ctx.s.turnIndex] ?? null : null;
  const next = ctx.s.order.filter(id => !gone.has(id));
  if (currentId && !gone.has(currentId)) ctx.s.turnIndex = next.indexOf(currentId);
  else ctx.s.turnIndex = ctx.s.order.slice(0, Math.max(0, ctx.s.turnIndex)).filter(id => !gone.has(id)).length - 1;
  ctx.s.order = next;
  ctx.emit({ type: 'OrderSet', order: [...ctx.s.order] });
}

/** The creature's whole initiative bonus (its own, its standing modifiers, an ally's Combat Leader). 0.8.351 (O-REROLL-B):
 *  shared with an initiative reroll (`effects.ts rerollInitiative`), which must add the same bonus to the new die. */
/** @param quiet — 0.8.351 merge: an initiative REROLL recomputes the bonus; the Combat Leader reach note is said once, by the roll. */
export function initiativeBonusOf(ctx: Ctx, c: Combatant, quiet = false): number {
  let bonus = c.initiativeBonus;
  // 0.8.353 (O-GRAMMAR-E item 5 — Seasoned Veteran): "+1 for each ally within 5 squares who also has this feat (maximum +5)".
  for (const m of c.modifiers) if (m.applies === 'initiative' && m.predicate.kind === 'always') bonus += m.per === 'alliesWithFeature' ? m.value * alliesWithFeatureOf(ctx.s, c, m) : m.value;
  // 0.8.331 (owed item 6): an initiative bonus held to the creature's own state ("while you are in beast form") is judged.
  for (const m of c.modifiers) if (m.applies === 'initiative' && m.predicate.kind !== 'always' && selfJudgedPredicate(m.predicate) && evalPredicate(m.predicate, selfEval(c)).applies === true) bonus += m.value;
  // Party-wide initiative modifiers (Combat Leader) from allies.
  for (const ally of ctx.living()) {
    if (ally.id === c.id || ally.side !== c.side) continue;
    // 0.8.351 (O-LEADERS, the D-RUNS A1 gap): "each ally within 10 squares who can see and hear you" (`leaderShareReaches`).
    for (const m of ally.modifiers) if (m.applies === 'initiative' && m.predicate.kind === 'always' && (m.source.toLowerCase().includes('leader'))) {
      if (!leaderShareReaches(ctx, ally, c)) { if (!quiet) ctx.note(`${c.name} gets no ${m.source} bonus from ${ally.name} — not within 10 squares, or cannot see and hear ${ally.name}`, 'info'); continue; }
      bonus += m.value;
    }
  }
  return bonus;
}

/** 0.8.351 (O-REROLL-B): the order sorted again after an initiative reroll made before the fight's first turn. */
export function resortOrder(ctx: Ctx): void {
  if (!ctx.s.order.length) return;
  ctx.s.order = sortOrder(ctx, [...ctx.s.order]);
  ctx.emit({ type: 'OrderSet', order: [...ctx.s.order] });
}

export function rollInitiative(ctx: Ctx, ids: CombatantId[]): void {
  const auto = ctx.s.options.autoRolls?.initiative !== false;
  for (const id of ids) {
    const c = ctx.c(id);
    const bonus = initiativeBonusOf(ctx, c);
    let natural = 10;
    let doubles = 0;
    if (auto) {
      natural = ctx.die(20);
      // 0.8.351 (O-LEADERS): "When you roll initiative, you can roll twice and use either result" (Preternatural Instinct,
      // Centered Intuition) — the higher of two dice; the answer had fired after the roll and said "nothing to reroll".
      const twice = rollsInitiativeTwice(c);
      if (twice) {
        const second = ctx.die(20); ctx.note(`${c.name} rolls initiative twice (${natural}, ${second}) — ${twice.label ?? 'roll twice'}`, 'info');
        // 0.8.353 (O-LEADERS2 — Centered Intuition): "If you roll the same number both times, you gain a +5 bonus".
        doubles = initiativeDoublesBonus(ctx, c, natural, second);
        natural = Math.max(natural, second);
      }
      ctx.emit({ type: 'RollMade', kind: 'initiative', combatantId: id, expr: `1d20${bonus >= 0 ? '+' : ''}${bonus}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }, { label: 'initiative', value: bonus, type: 'flat' }], natural, value: natural + bonus, label: 'initiative', dice: [natural] });
    }
    const value = natural + bonus + doubles;
    ctx.s.initiative[id] = value;
    ctx.emit({ type: 'InitiativeRolled', combatantId: id, value, natural, bonus: bonus + doubles });
  }
}

/**
 * pass69 (rules fidelity) — RC p.187, Initiative Order: "If two or more combatants have the same initiative
 * check result, the one with the higher Dexterity goes first. If two or more of them have the same Dexterity,
 * they should roll a d20, and the higher roll goes first."
 *
 * The engine used to break a tie by initiative BONUS and then by the order the combatants were seated. At
 * heroic tier the bonus is the Dexterity MODIFIER plus half level, so two heroes of the same level with Dex 16
 * and Dex 17 share a bonus and the printed rule — which reads the SCORE — separated them while the engine did
 * not; and where the printed rule calls for a roll-off the engine used seating order, which is not a rule at
 * all.
 *
 * The roll-off is derived from the encounter's own seed through `seededRng(seed, labels…)` — the engine's
 * decision stream, which `proving/rng.ts` documents as the one that "governs DECISIONS (tiebreaks, candidate
 * ordering)" — rather than through `ctx.die`. Two reasons: it is a pure function of the seed, the combatant's
 * id and its initiative value, so a replay reproduces it without needing it in the rng log at all; and drawing
 * from the main die stream would shift every subsequent roll of the encounter, which would make the order of
 * combat silently rewrite the dice of every fight that has a tie in it.
 *
 * The dice are drawn BEFORE the sort, one per combatant in a group that ties on both the result and the
 * Dexterity score, in seating order — a comparator that rolled as it compared would draw a number of dice that
 * depended on the sort's internal comparison order, which is exactly the kind of hidden randomness this must
 * not have. A roll-off that ties again falls back to seating order rather than re-rolling forever; that last
 * step is the engine's own and is recorded in ENGINE-SEMANTICS.md.
 */
export function sortOrder(ctx: Ctx, ids: CombatantId[]): CombatantId[] {
  const setupIndex = new Map(Object.keys(ctx.s.combatants).map((id, i) => [id, i]));
  const seated = [...ids].sort((a, b) => (setupIndex.get(a) ?? 0) - (setupIndex.get(b) ?? 0));
  const dexOf = (id: CombatantId): number => ctx.c(id).abilities.dex ?? 10;
  const key = (id: CombatantId): string => `${ctx.s.initiative[id] ?? 0}|${dexOf(id)}`;
  const groups = new Map<string, CombatantId[]>();
  for (const id of seated) (groups.get(key(id)) ?? groups.set(key(id), []).get(key(id))!).push(id);
  const rollOff = new Map<CombatantId, number>();
  for (const id of seated) {
    if ((groups.get(key(id)) ?? []).length < 2) continue;
    const natural = seededRng(ctx.s.seed, 'initiative-tiebreak', id, ctx.s.initiative[id] ?? 0).die(20);
    rollOff.set(id, natural);
    ctx.emit({ type: 'RollMade', kind: 'initiative', combatantId: id, expr: '1d20', breakdown: [{ label: 'd20', value: natural, type: 'dice' }], natural, value: natural, label: 'initiative tiebreak', dice: [natural] });
  }
  return seated.sort((a, b) => {
    const d = (ctx.s.initiative[b] ?? 0) - (ctx.s.initiative[a] ?? 0);
    if (d !== 0) return d;
    const dex = dexOf(b) - dexOf(a);
    if (dex !== 0) return dex;
    const off = (rollOff.get(b) ?? 0) - (rollOff.get(a) ?? 0);
    if (off !== 0) return off;
    return (setupIndex.get(a) ?? 0) - (setupIndex.get(b) ?? 0);
  });
}

/** Insert newly alerted combatants into a running order (or build one). */
export function insertIntoOrder(ctx: Ctx, ids: CombatantId[]): void {
  const fresh = ids.filter(id => !ctx.s.order.includes(id));
  if (!fresh.length) return;
  if (ctx.s.order.length === 0) {
    ctx.s.order = sortOrder(ctx, fresh);
    ctx.emit({ type: 'OrderSet', order: [...ctx.s.order] });
    return;
  }
  // Keep the current actor's slot stable; insert each newcomer before the
  // first slot whose initiative is lower (ties: after existing).
  const currentId = ctx.turnId();
  const merged = sortOrder(ctx, [...ctx.s.order, ...fresh]);
  ctx.s.order = merged;
  if (currentId) ctx.s.turnIndex = ctx.s.order.indexOf(currentId);
  ctx.emit({ type: 'OrderSet', order: [...ctx.s.order] });
}

// ── Phase machine ─────────────────────────────────────────────────────────

export function setPhase(ctx: Ctx, to: EncounterPhase, reason?: string): void {
  if (ctx.s.phase === to) return;
  const from = ctx.s.phase;
  ctx.s.phase = to;
  ctx.emit({ type: 'PhaseChanged', from, to, ...(reason ? { reason } : {}) });
}

export function startEncounter(ctx: Ctx): void {
  if (ctx.s.options.exploration) {
    setPhase(ctx, 'exploration', 'delve begins');
    syncZoneOccupancy(ctx);
    // An already-alerted garrison (a fight in progress) starts combat at
    // once; otherwise contact happens when the party moves.
    const alertedEnemies = ctx.living().filter(c => c.side !== 'party' && c.status.alerted && joinsOrder(c));
    if (alertedEnemies.length > 0) {
      const party = ctx.living().filter(c => c.side === 'party').map(c => c.id);
      beginCombat(ctx, [...party, ...alertedEnemies.map(c => c.id)], null, false);
    }
    return;
  }
  const ids = ctx.living().filter(c => c.status.alerted && joinsOrder(c)).map(c => c.id);
  beginCombat(ctx, ids, null, false);
}

/** Start combat with these combatants (initiative, order, round 1). */
export function beginCombat(ctx: Ctx, ids: CombatantId[], surprisedSide: Side | null, midCombat: boolean): void {
  // Standing benefits apply before initiative and the first turn, without an entry event.
  syncZoneOccupancy(ctx);
  rollInitiative(ctx, ids);
  // 0.8.353 (O-LEADERS2): Sense Threat's Perception check for initiative, and the allies' +2.
  senseThreatRolls(ctx, ids);
  insertIntoOrder(ctx, ids);
  if (midCombat && ctx.s.phase === 'combat') return;
  // A delve room starts a fresh round-1 clock. Do not let the prior room's Full Discipline use or
  // action-point exception collide with the same numeric round in this encounter.
  for (const c of ctx.living()) {
    c.history.powersUsedThisRound = [];
    c.history.actionPointSpentRound = null;
    // 0.8.300 (schema 67; a user's monk, fifth report on the flurry, trackers Mk0ksxY5 + eHlbp5JN): the
    // once-per-round trigger receipts, the designation dice and the sneak-attack receipt are round-scoped too,
    // and `onRoundStart` clears them — but a room's round 1 is emitted HERE, not there, so a flurry that fired
    // in the last round of the previous room was still "used this round" through the whole first round of the
    // next one. Every room after the first opened with the flurry silent; the user's runs show it firing in room 1
    // round 1 and never in room 2 or 3 round 1. Same clock rule as the two fields above.
    c.history.triggersFiredThisRound = [];
    c.history.designationDiceUsedRound = {};
    c.history.sneakUsedRound = null;
    // CrQh4utr8wlVlN6sOQH9 ("lost the action panel"): `startTurn` skips its budget reset when
    // `turnStartedRound` already equals the round — the delay/ready re-entry guard within a round. The
    // encounter-end cleanup keeps the field on purpose, so a hero whose previous fight ended in round 1
    // walked into the next fight's round 1 with the guard already tripped: no reset, and whatever was
    // left of the LAST fight's turn (move spent, minor spent) was the whole budget of this one. The
    // player pressed Move for eighteen minutes and was told "no move action left" each time. A new
    // encounter is a new clock for this field too.
    c.history.turnStartedRound = null;
    // Phase 3 (PHB p.268): the immediate action waits for the creature's own next turn now, and a new fight's first
    // turn is not that — whoever spent it in the last room has it for this one until its first turn starts.
    c.actions.immediateUsedRound = null;
  }
  // A delay is scoped to one initiative order; belt and braces beside the encounter cleanup.
  clearAllDelays(ctx);
  // 0.8.348 D-RUNS (Cloak of Displacement: "At the start of each encounter, you gain a +2 item bonus to AC
  // and Reflex …"): the trigger grammar has read "at the start of each encounter" / "when you roll initiative" as
  // `startOfEncounter` since S2, and nothing fired it — every such feature and item was silently inert. A fresh fight
  // fires it once for each creature joining it, after initiative and before the first turn.
  // 0.8.351 (O-LEADERS, the startOfEncounter audit): an answer that adds to the initiative check lands on the result and
  // the order is sorted again before the first turn (`landInitiativeGrants`).
  const initBefore = new Map(ids.map(id => [id, ctx.maybe(id) ? timedInitiative(ctx.c(id)) : 0] as const));
  for (const id of ids) { const c = ctx.maybe(id); if (c && !c.status.dead && !c.status.removed) fireTriggers(ctx, { when: 'startOfEncounter', subjectId: id, otherId: null, phase: 'reaction' }); }
  if (landInitiativeGrants(ctx, ids, initBefore)) {
    ctx.s.order = sortOrder(ctx, ctx.s.order);
    ctx.emit({ type: 'OrderSet', order: [...ctx.s.order] });
  }
  // 0.8.330 (Alertness): a creature that cannot be surprised refuses the condition (`addCondition` reads
  // `passives.immune`); the banner names only the creatures it landed on, and a side with none has no surprise round.
  const surprised = surprisedSide ? ids.filter(id => ctx.c(id).side === surprisedSide) : [];
  for (const id of surprised) {
    addCondition(ctx, ctx.c(id), 'surprised', { kind: 'rounds', remaining: 1 }, { sourceId: null, sourceLabel: 'surprise' });
  }
  const landed = surprised.filter(id => has(ctx.c(id), 'surprised'));
  if (surprisedSide && landed.length) {
    ctx.emit({ type: 'Surprise', surprisedIds: landed, surprisingSide: surprisedSide === 'party' ? 'enemy' : 'party' });
    setPhase(ctx, 'surprise', 'surprise round');
  } else {
    setPhase(ctx, 'combat', 'initiative');
  }
  ctx.s.round = 1;
  ctx.emit({ type: 'RoundStarted', round: 1 });
  ctx.s.turnIndex = -1;
  advanceTurn(ctx);
}

/** Alert a set of combatants (a room's garrison) and start/extend combat. */
export function alertCombatants(ctx: Ctx, ids: CombatantId[], by: CombatantId | null, reason: string, roomId: string | null, surprisedSide: Side | null = null): void {
  const fresh = ids.filter(id => { const c = ctx.maybe(id); return c && !c.status.alerted && !c.status.dead && !c.status.removed; });
  if (!fresh.length && ctx.s.phase !== 'exploration' && ctx.s.phase !== 'cleared') return;
  // Activation and initiative differ: reaction-only hazards can wake without
  // starting party-only combat. Already-alerted hostiles can establish contact.
  const canStartCombat = ctx.s.phase !== 'exploration' && ctx.s.phase !== 'cleared'
    || ctx.living().some(c => c.side !== 'party' && joinsOrder(c)
      && (c.status.alerted || fresh.includes(c.id)));
  if (!fresh.length && !canStartCombat) return;
  for (const id of fresh) {
    const c = ctx.c(id);
    c.status.alerted = true;
    if (!c.status.hidden && !c.status.seenBy.includes('party')) { c.status.seenBy.push('party'); ctx.emit({ type: 'Seen', combatantId: c.id, bySide: 'party', byId: by }); }
  }
  if (!canStartCombat) {
    ctx.emit({ type: 'Alerted', roomId, combatantIds: fresh, by, reason });
    return; // No room combat clock or clear credit for a hazard-only wake.
  }
  const inCombat = ctx.s.phase === 'combat' || ctx.s.phase === 'surprise';
  if (roomId) {
    const room = ctx.s.battlefield.rooms.find(r => r.id === roomId);
    if (room) {
      room.status = 'alerted';
      // Rounds per room (delve bookkeeping): a fresh fight starts at round
      // 1; a room woken mid-fight joins at the current round.
      if (room.alertedRound == null) room.alertedRound = inCombat ? Math.max(1, ctx.s.round) : 1;
    }
  }
  ctx.emit({ type: 'Alerted', roomId, combatantIds: fresh, by, reason });
  if (inCombat) {
    // Insert the newcomers into the running order.
    rollInitiative(ctx, fresh);
    insertIntoOrder(ctx, fresh);
    if (surprisedSide) {
      const onSide = fresh.filter(id => ctx.c(id).side === surprisedSide);
      for (const id of onSide) addCondition(ctx, ctx.c(id), 'surprised', { kind: 'rounds', remaining: 1 }, { sourceId: null, sourceLabel: 'surprise' });
      // 0.8.330 (Alertness): only the creatures the condition landed on count as surprised.
      const surprised = onSide.filter(id => has(ctx.c(id), 'surprised'));
      if (surprised.length) {
        ctx.emit({ type: 'Surprise', surprisedIds: surprised, surprisingSide: surprisedSide === 'party' ? 'enemy' : 'party' });
        setPhase(ctx, 'surprise', 'surprise');
      }
    }
    return;
  }
  // Contact from exploration/cleared: initiative for the party + the alerted.
  // 0.8.351 (lane O-GEN): a fight breaking out is heard by the patrols within earshot that are not in it; they make for
  // the spot once the fight is over (the exploration clock does not run during a fight).
  {
    const at = (by ? ctx.maybe(by)?.pos : null) ?? ctx.maybe(fresh[0])?.pos;
    // 0.8.353 (O-GEN2): a fight is loud, and its sound travels by the floor and the doors (engine/patrols.ts).
    if (at) patrolsHear(ctx, at, 'fight');
  }
  const party = ctx.living().filter(c => c.side === 'party' && !ctx.s.order.includes(c.id)).map(c => c.id);
  const others = ctx.living().filter(c => c.status.alerted && c.side !== 'party' && !ctx.s.order.includes(c.id) && joinsOrder(c)).map(c => c.id);
  const ids2 = [...party, ...others.filter(id => !fresh.includes(id)), ...fresh];
  // Reset per-encounter order for a new fight.
  ctx.s.order = [];
  ctx.s.initiative = {};
  beginCombat(ctx, ids2, surprisedSide, false);
}

/** Alert the room a combatant belongs to. */
export function alertRoomOf(ctx: Ctx, c: Combatant, by: CombatantId | null, reason: string, surprisedSide: Side | null = null): void {
  const roomId = c.roomId ?? null;
  const members = roomId ? (ctx.s.battlefield.rooms.find(r => r.id === roomId)?.members ?? [c.id]) : [c.id];
  alertCombatants(ctx, members, by, reason, roomId, surprisedSide);
}

/** Mark adjacent rooms wary (noise). */
export function makeWary(ctx: Ctx, roomIds: string[], reason: string): void {
  for (const id of roomIds) {
    const room = ctx.s.battlefield.rooms.find(r => r.id === id);
    if (!room || room.status !== 'held') continue;
    room.status = 'wary';
    ctx.emit({ type: 'Wary', roomId: id, reason });
  }
}

/** Contact check: mutual sight between the party and unalerted enemies. */
export function checkContact(ctx: Ctx, mover: Combatant | null): void {
  if (ctx.s.phase === 'ended') return;
  const t = ctx.terrain();
  const party = ctx.living().filter(c => c.side === 'party');
  for (const e of ctx.living()) {
    if (e.side !== 'enemy' || e.status.alerted || e.status.dead) continue;
    // A turret is SEEN like a monster — the party spots the statue on the
    // way in — but a machine raises no alarm: it never wakes its room and
    // it is never "aware" for the surprise test. It fires when the room
    // does (its room's alert takes it into the order).
    if (e.kind === 'object') {
      for (const h of party) {
        if (!canSee(h) || !seesFromAnyEye(ctx.s, t, h, e)) continue;
        if (!e.status.seenBy.includes('party')) { e.status.seenBy.push('party'); ctx.emit({ type: 'Seen', combatantId: e.id, bySide: 'party', byId: h.id }); }
        break;
      }
      continue;
    }
    for (const h of party) {
      // 0.8.331: hidden is per observer (`hiddenFrom`).
      // 0.8.351 (O-CONJ-B): a hero sees from its own square or from a conjuration it sees through (Shaped Consciousness).
      const heroSees = canSee(h) && seesFromAnyEye(ctx.s, t, h, e) && !hiddenFrom(e, h);
      const enemySees = canSee(e) && combatantsSee(t, e, h) && !hiddenFrom(h, e);
      if (heroSees && !e.status.seenBy.includes('party')) { e.status.seenBy.push('party'); ctx.emit({ type: 'Seen', combatantId: e.id, bySide: 'party', byId: h.id }); }
      if (enemySees && !h.status.seenBy.includes('enemy')) { h.status.seenBy.push('enemy'); ctx.emit({ type: 'Seen', combatantId: h.id, bySide: 'enemy', byId: e.id }); }
      if (enemySees && !e.status.awareOf.includes(h.id)) e.status.awareOf.push(h.id);
      // 0.8.351 (lane O-GEN): a patrol in contact keeps the hero's square (what it hunts if it loses sight in the fight).
      if (e.patrol && (enemySees || heroSees)) e.patrol.lastSeen = { x: h.pos.x, y: h.pos.y };
      // 0.8.353 (lane O-GEN2): "something moved" — the hero who just moved where this patrol ALMOST sees it turns the
      // patrol toward its square (engine/patrols.ts `patrolGlimpse`); nobody wakes until it really sees.
      if (!heroSees && !enemySees && e.patrol && mover && mover.id === h.id) patrolGlimpse(ctx, t, e, h);
      if (heroSees || enemySees) {
        // Hidden lurkers who see a hero first surprise the party.
        const surprised: Side | null = e.status.hidden && enemySees && !heroSees ? 'party' : null;
        alertRoomOf(ctx, e, mover?.id ?? h.id, 'seen', surprised);
        break;
      }
    }
    if (mover && e.roomId && roomAt(ctx.s.battlefield, mover.pos) === e.roomId && mover.side === 'party') {
      alertRoomOf(ctx, e, mover.id, 'entered');
    }
  }
}

export function alertOnMovement(ctx: Ctx, mover: Combatant): void {
  if (!ctx.s.options.exploration) return;
  checkContact(ctx, mover);
}

/** A hostile act against unalerted enemies alerts their room; if none of
 *  them had seen a hero, they are surprised. */
export function alertOnHostileAct(ctx: Ctx, actor: Combatant, targetIds: CombatantId[]): void {
  for (const id of targetIds) {
    const tgt = ctx.maybe(id);
    if (!tgt || tgt.side === actor.side || tgt.status.alerted) continue;
    const roomIds = tgt.roomId ? (ctx.s.battlefield.rooms.find(r => r.id === tgt.roomId)?.members ?? [tgt.id]) : [tgt.id];
    const anySaw = roomIds.some(mid => { const m = ctx.maybe(mid); return !!m && m.status.awareOf.length > 0; });
    alertRoomOf(ctx, tgt, actor.id, 'damaged', anySaw ? null : 'enemy');
  }
}

/** Doors opening: alert wary rooms behind them; make neighbours wary. */
export function doorOpened(ctx: Ctx, doorId: string, by: CombatantId | null): void {
  const door = ctx.s.battlefield.doors.find(d => d.id === doorId);
  if (!door) return;
  const rooms = door.rooms ?? [];
  for (const rid of rooms) {
    const room = ctx.s.battlefield.rooms.find(r => r.id === rid);
    if (!room) continue;
    if (room.status === 'wary') alertCombatants(ctx, room.members, by, 'door', rid);
  }
  makeWary(ctx, rooms, 'a door opened');
  // 0.8.351 (lane O-GEN): a hero's door is heard by the patrols near it (they come to look — engine/patrols.ts).
  { const opener = by ? ctx.maybe(by) : null; if (opener && opener.side === 'party') patrolsHear(ctx, opener.pos, 'door'); }
  // Readied actions / triggers on "a door opens" (subject = the opener).
  if (by && ctx.maybe(by)) fireTriggers(ctx, { when: 'doorOpened', subjectId: by, otherId: null, phase: 'reaction' });
  // 0.8.319: a readied "an enemy comes into my reach" the open door has just put an enemy into.
  fireReadiedReachOnDoor(ctx, doorId);
}

/**
 * 0.8.342 (Sorin's Enduring Soul — "While you are bloodied, you gain regeneration equal to your Charisma modifier" — did
 * nothing between rooms): a regeneration's clock that outlasts the fight. Out of combat the rounds keep passing (RC p.260,
 * Regeneration: "restores a fixed number of hit points every round … at the start of its turn"), so a regeneration whose
 * own clock is still running keeps healing; one that ended with the encounter ("until the end of the encounter", a stance,
 * a sustained or turn-bound clock — `endOfEncounterCleanup` has ended those already) heals nothing more. A clock the
 * stretch between rooms cannot settle (inside a zone, while grabbed, while marked) fails closed.
 */
function regenClockOutlastsFight(d: Duration): boolean {
  switch (d.kind) {
    case 'permanent': case 'untilExtendedRest': case 'stance': return true;
    case 'untilEvent': case 'untilTrigger': return d.also ? regenClockOutlastsFight(d.also) : true;
    case 'while': return (d.state === 'bloodied' || d.state === 'notBloodied') && (d.also ? regenClockOutlastsFight(d.also) : true);
    default: return false;
  }
}

/** The regeneration that would heal `c` at the start of a turn now — RC p.260 "Not Cumulative": the largest applies. */
function regenerationOutOfCombat(c: Combatant): number {
  const bloodied = c.hp <= c.bloodiedValue;
  const amounts: number[] = [];
  const regen = c.passives.regeneration;
  if (regen && (!regen.whileBloodiedOnly || bloodied)) amounts.push(regen.amount);
  for (const r of c.conditions) {
    if (r.kind !== 'regeneration' || !regenClockOutlastsFight(r.duration)) continue;
    if ((r.data?.whileBloodiedOnly || (r.duration.kind === 'while' && r.duration.state === 'bloodied')) && !bloodied) continue;
    if ((r.data?.whileNotBloodiedOnly || (r.duration.kind === 'while' && r.duration.state === 'notBloodied')) && bloodied) continue;
    amounts.push(r.data?.amount ?? 0);
  }
  return Math.max(0, ...amounts);
}

/**
 * 0.8.342 (Sorin, a user's vampire — "regeneration while bloodied" did nothing between encounters): the delve has no
 * turns between rooms, but the rounds keep passing, so each creature whose regeneration is still active heals as if its
 * turns kept coming — one tick of the largest applicable regeneration per turn — until the regeneration stops applying:
 * no longer bloodied for a "while bloodied" one (the last tick may carry it a few points past the line, as a turn's tick
 * would), its maximum hit points, or no regeneration left. RC p.260: none at 0 hit points or fewer — a dying hero waits for
 * first aid. A creature that cannot regain hit points (`noHealing`) heals nothing. A suppression that waits for the
 * creature's next turn (Trollskin Armor's acid or fire, Enduring Soul's radiant) has had that turn pass.
 * Called when a fight ends (`checkEncounterEnd`, after the encounter's own effects have ended) and at every exploring
 * step (`exploreTick`) — a trap's damage between rooms is regenerated the same way.
 */
export function regenerateBetweenFights(ctx: Ctx): void {
  for (const c of Object.values(ctx.s.combatants)) {
    if (c.kind === 'object' || c.status.dead || c.status.removed) continue;
    delete c.history.regenerationSuppressed;
    delete c.history.regenSuppressedIds;
    if (c.hp <= 0 || c.hp >= c.maxHp || has(c, 'noHealing')) continue;
    const before = c.hp;
    let turns = 0;
    // Each tick heals at least 1, so maxHp ticks is a hard ceiling.
    for (let guard = 0; guard <= c.maxHp && c.hp < c.maxHp; guard++) {
      const amount = regenerationOutOfCombat(c);
      if (amount <= 0) break;
      c.hp = Math.min(c.maxHp, c.hp + amount);
      turns++;
    }
    if (c.hp > before) {
      ctx.emit({ type: 'Regenerated', combatantId: c.id, amount: c.hp - before, hpAfter: c.hp });
      ctx.note(`${c.name} regenerates ${c.hp - before} hit points out of combat (${turns} turn${turns === 1 ? '' : 's'} of regeneration${c.hp >= c.maxHp ? ', to full' : c.hp > c.bloodiedValue ? ', no longer bloodied' : ''})`, 'good');
    }
  }
}

export function exploreTick(ctx: Ctx, mover: Combatant, squares: number): void {
  const ticks = Math.max(1, Math.ceil(squares / Math.max(1, mover.speed)));
  ctx.s.explorationTicks += ticks;
  ctx.emit({ type: 'ExplorationTick', ticks: ctx.s.explorationTicks, combatantId: mover.id });
  // 0.8.342: the rounds pass while the party explores — regeneration keeps healing (`regenerateBetweenFights`).
  if (ctx.s.phase === 'exploration') regenerateBetweenFights(ctx);
  // 0.8.330 (review fixes 2): an exploring move is the mover's next "turn" — what it used once per round or once per turn
  // before it is usable again (exploration never starts a round or a turn that would clear them).
  if (ctx.s.phase === 'exploration') {
    mover.history.powersUsedThisRound = [];
    mover.history.powersUsedThisTurn = [];
  }
  // 0.8.348 (lane G-GEN): the patrols walk their beats while the party explores, and may see — or be seen.
  if (ctx.s.phase === 'exploration') advancePatrols(ctx, ticks);
  // Passive Perception vs hidden objects within 3.
  for (const o of Object.values(ctx.s.objects)) {
    if (!o.hidden || o.destroyed) continue;
    const near = o.cells.some(c => Math.max(Math.abs(c.x - mover.pos.x), Math.abs(c.y - mover.pos.y)) <= 3);
    if (!near) continue;
    const passive = 10 + perceptionOf(ctx.s, mover);
    if (passive >= (o.perceptionDc ?? 15)) {
      o.hidden = false;
      if (o.kind === 'trap') ctx.emit({ type: 'TrapRevealed', objectId: o.id, byId: mover.id });
      else ctx.emit({ type: 'SecretFound', objectId: o.id, byId: mover.id });
    }
  }
}

/** Squares a patrol walks per exploration tick — a slow beat, so a party that hurries meets it and one that waits
 *  can let it pass. */
export const PATROL_SQUARES_PER_TICK = 2;

/**
 * 0.8.348 (lane G-GEN, Session G roadmap — "patrols on the exploration clock"): every unalerted creature with a
 * `patrol` walks its route, back and forth, `PATROL_SQUARES_PER_TICK` squares for each exploration tick the party's
 * move took. A step never enters a square another creature holds, a wall, rock or a closed door — the patrol turns
 * round instead and waits out the rest of the tick. After the patrols move, the contact check runs both ways: a
 * patrol that sees a hero (or is seen) wakes its whole garrison (`alertRoomOf` — the patrol is a member of its home
 * room), which is how a patrol "raises the alarm". Patrols exist only where a setup names them (generator v12
 * delves), so no recorded run moves differently.
 */
export function advancePatrols(ctx: Ctx, ticks: number): void {
  // 0.8.351 (lane O-GEN): any size of body (a Large patrol walks its 2x2 footprint), and the walk itself — the beat,
  // a search toward a sound, the way back — is `walkPatrol` (engine/patrols.ts).
  const walkers = ctx.living().filter(c => c.patrol && c.side === 'enemy' && !c.status.alerted && c.kind !== 'object')
    .sort((a, b) => byCodePoint(a.id, b.id));
  if (!walkers.length) return;
  let moved = false;
  for (const c of walkers) {
    // 0.8.353 (O-GEN2): a squeezing walker (generator v14) has the condition while its body does not fit.
    if (c.patrol!.squeeze) syncPatrolSqueeze(ctx, c);
    if (c.patrol!.route.length < 2 || !canAct(c)) continue;
    if (walkPatrol(ctx, c, ticks * PATROL_SQUARES_PER_TICK)) moved = true;
  }
  if (moved) checkContact(ctx, null);
}

export function springTrap(ctx: Ctx, objectId: string, targetIds?: CombatantId[]): void {
  const o = ctx.s.objects[objectId];
  if (!o || !o.trap || o.destroyed) return;
  o.hidden = false;
  const targets = targetIds ?? ctx.living().filter(c => c.kind !== 'object' && o.cells.some(cell => Math.max(Math.abs(cell.x - c.pos.x), Math.abs(cell.y - c.pos.y)) <= (o.trap!.radius ?? 0))).map(c => c.id);
  ctx.emit({ type: 'TrapSprung', objectId: o.id, targetIds: targets });
  const power = o.trap.power;
  const attacker = ctx.maybe(o.id);
  if (attacker && attacker.kind === 'object' && !attacker.status.dead && power.attack) {
    // Session D: the trap swings through the real attack pipeline as its
    // own stationary attacker (setup.ts buildTrapAttacker) — every term,
    // rider and reaction window applies, the dice replay, and the log
    // reads like any other attack. Its targets are whoever tripped it.
    usePowerNow(ctx, attacker, power, { free: true, targetIds: targets, noProvoke: true, trapTargets: true });
  } else for (const id of targets) {
    // Objects without an attacker (host-scripted traps): the bare roll.
    const tgt = ctx.maybe(id);
    if (!tgt) continue;
    if (power.attack) {
      const natural = ctx.die(20);
      const total = natural + (o.trap.attackBonus ?? power.attack.bonus);
      const def = tgt.defenses[power.attack.vs];
      const attackId = ctx.nextId('atk');
      ctx.emit({ type: 'AttackDeclared', attackId, attackerId: o.id, powerId: power.id, powerName: power.name, targetIds: [tgt.id], kind: power.attack.kind, vs: power.attack.vs });
      ctx.emit({ type: 'RollMade', kind: 'd20', combatantId: null, expr: `1d20+${o.trap.attackBonus ?? power.attack.bonus}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }, { label: o.label, value: o.trap.attackBonus ?? power.attack.bonus, type: 'base' }], natural, value: total, attackId, label: `${o.label} vs ${tgt.name}`, dice: [natural] });
      const hit = natural !== 1 && (natural === 20 || total >= def);
      ctx.emit({ type: 'AttackResolved', attackId, attackerId: o.id, targetId: tgt.id, powerId: power.id, natural, total, vsDefense: power.attack.vs, defenseValue: def, outcome: natural === 1 ? 'autoMiss' : natural === 20 ? 'crit' : hit ? 'hit' : 'miss', ca: false, terms: [], defenseTerms: [] });
      if (hit) {
        for (const e of power.hit) {
          if (e.kind === 'damage') {
            const amt = e.damage.dice ? (() => { let s = 0; for (const part of e.damage.dice.split('+')) { const m = part.trim().match(/^(\d*)d(\d+)$/i); if (m) { for (let i = 0; i < parseInt(m[1] || '1', 10); i++) s += ctx.die(parseInt(m[2], 10)); } else s += parseInt(part, 10) || 0; } return s; })() : (e.damage.flat ?? 0);
            applyDamage(ctx, tgt, { amount: natural === 20 ? amt : amt, types: e.damage.type, sourceId: null, attackId, label: o.label, auto: true });
          } else {
            // Non-damage riders need an actor; traps have none — record.
            ctx.emit({ type: 'NotAutomated', combatantId: tgt.id, powerId: power.id, text: `${o.label}: ${e.kind} rider`, where: 'trigger' });
          }
        }
      }
    }
  }
  // Noise: the room it stands in and the rooms next door grow wary (§3.15).
  if (o.roomId) makeWary(ctx, [o.roomId, ...roomsAdjacentTo(ctx, o.roomId)], 'a trap sprang');
  // 0.8.351 (lane O-GEN): and the patrols within earshot come to look.
  if (o.cells[0]) patrolsHear(ctx, o.cells[0], 'trap');
  if (o.trap.oneShot) o.trap.armed = false;
}

/** Rooms sharing a door with `roomId`. */
export function roomsAdjacentTo(ctx: Ctx, roomId: string): string[] {
  const out: string[] = [];
  for (const d of ctx.s.battlefield.doors) {
    const rooms: string[] = d.rooms ? [...d.rooms] : [];
    if (!rooms.includes(roomId)) continue;
    for (const r of rooms) if (r !== roomId && !out.includes(r)) out.push(r);
  }
  return out;
}

// ── Turn pipeline ─────────────────────────────────────────────────────────

/**
 * 0.8.367 (lane C fix round, the verifier's item 5): a monster at 0 hit points is out of the fight — dead, or knocked out
 * (RC: a monster at 0 is dead unless its attacker chooses to knock it out). At a campaign table the melee drop asks the
 * attacker first (`knockOutPolicy: 'ask'`), and the monster lay "unconscious" at 0 with the choice open, or knocked out
 * for good — and kept its slot in the order: the DM pressed Next for it every round. Any way it reaches 0 (damage, the
 * DM's Set HP, a knock-out) it takes no turn. A hero (or a companion whose own rule is to fall dying) at 0 keeps its
 * turns: death saving throws.
 */
export function outAtZero(c: Combatant): boolean {
  return c.kind === 'monster' && c.hp <= 0 && !c.status.dead && !c.status.removed && companionDropMode(c) == null;
}

function isSkipped(ctx: Ctx, c: Combatant): boolean {
  if (c.status.dead || c.status.removed) return true;
  if (outAtZero(c)) return true;
  // S7: an owned creature that acts on its owner's turn (a summon, the beast companion) takes no turn of its own;
  // the delve's companion character (`acts: 'ownTurn'`) keeps one.
  if (c.ownerId != null && actsOnOwnersTurn(c)) {
    const fallback = c.companion?.sharedMovement === 'ranger-beast'
      && !sharesOwnerParticipation(ctx.s, c) && companionCommandState(ctx.s, c)?.mode === 'independent';
    if (!fallback || c.history.turnStartedRound === ctx.s.round) return true;
  }
  if (!c.stationary) return false;
  // A turret takes its turn; a plate's attacker never does. A broken or
  // disarmed turret is finished (belt and braces beside retireSpentTurrets).
  return !c.acts || turretSpent(ctx, c);
}

/** Advance to the next living combatant's turn (wrapping rounds). */
export function advanceTurn(ctx: Ctx): void {
  if (ctx.s.phase === 'ended' || ctx.s.phase === 'cleared' || ctx.s.phase === 'exploration') return;
  retireSpentTurrets(ctx);
  if (ctx.s.order.length === 0) return;
  let guard = 0;
  while (guard++ < ctx.s.order.length * 2 + 2) {
    // 0.8.342 (RC p.241, Delay — "you can act at any point after another creature's turn ends"): a delayer that chose
    // to come back after this creature takes its delayed turn now, before the next creature's turn starts.
    if (resumeChosenDelay(ctx)) return;
    ctx.s.turnIndex += 1;
    if (ctx.s.turnIndex >= ctx.s.order.length) {
      ctx.s.turnIndex = 0;
      ctx.s.round += 1;
      // 0.8.353 (O-LEADERS2): an order a late initiative answer left part-sorted is sorted whole as the new round begins.
      resortOwedOrder(ctx, ids => sortOrder(ctx, ids));
      onRoundStart(ctx);
      if (ctx.s.outcome) return;
    }
    const id = ctx.s.order[ctx.s.turnIndex];
    const c = ctx.maybe(id);
    if (!c || isSkipped(ctx, c)) {
      if (c && (c.status.dead || c.status.removed || outAtZero(c))) passTurnOfTheFallen(ctx, c);
      continue;
    }
    // DeNxP0iGUaXhYs3ohZnr ("Locust is always skipping his turn"): the delay flag was a
    // permanent veto here — `delaying` was set by the Delay command and cleared only by an explicit
    // `ResumeDelayed`, so a druid who delayed in round 1 of room 2 was stepped over in every round of
    // that fight and of every fight afterwards (the flag survived the encounter cleanup too). RC p.241,
    // "Losing a Delayed Turn": "If the creature doesn't take its delayed turn before its initiative comes
    // back up in the order, it loses the delayed turn, and its initiative remains where it was." The
    // DELAYED turn is lost; the turn whose initiative has just come up is a new one and it is taken now.
    if (c.actions.delaying) endDelay(ctx, c, 'lapsed');
    startTurn(ctx, c);
    return;
  }
}

/**
 * 0.8.342 (a player: "is there a way to indicate an initiative value you want to delay to?"): the slot at `turnIndex` has
 * just been used — its creature's turn ended, or its fallen creature's slot was passed — and a delayer chose to come back
 * after that creature (`Delay.afterId`). Its delayed turn starts now, at the position after that creature (RC p.241: "Your
 * initiative is now at its new position"), exactly as an "Act now" pressed at this moment would: the delayer leaves its
 * old slot and steps in after the chosen one, and the order goes on from there when its turn ends. A creature whose own
 * turn was put off (it is delaying itself) has not ended a turn yet: its delayers wait for the turn it actually takes.
 * Several delayers waiting on the same creature come back in the order they delayed.
 */
/**
 * 0.8.342 (round 2) — RC p.241, Delay, "Returning to the Initiative Order": the creature "takes its turn, and its
 * initiative changes to the new position" — from then on it acts there. The order already moved it (Act now steps in
 * before the creature whose turn is up; a chosen return steps in after the chosen creature); its initiative COUNT is
 * rewritten to match, so a later re-sort by count (`insertIntoOrder`, a room joining the fight) keeps the new place and
 * the tracker shows it: one less than the count it now follows when that still sorts before the count after it, else
 * halfway between the two (a fraction, when they are one apart). A delayer now first in the order takes one more than
 * the count after it. Called with the delayer already spliced into its new slot.
 */
export function settleDelayedInitiative(ctx: Ctx, d: Combatant): void {
  const at = ctx.s.order.indexOf(d.id);
  if (at < 0) return;
  const countOf = (id: CombatantId | undefined): number | null => (id && id !== d.id && ctx.s.initiative[id] != null ? ctx.s.initiative[id] : null);
  const prev = countOf(ctx.s.order[at - 1]);
  const next = countOf(ctx.s.order[at + 1]);
  const before = ctx.s.initiative[d.id];
  let count: number;
  if (prev == null && next == null) return;
  if (prev == null) count = next! + 1;
  else if (next == null || prev - 1 > next) count = prev - 1;
  else count = prev === next ? prev : (prev + next) / 2;
  if (count === before) return;
  ctx.s.initiative[d.id] = count;
  ctx.note(`${d.name}'s initiative is now ${count} — it acts here from now on (it was ${before ?? '—'}).`, 'info');
}

function resumeChosenDelay(ctx: Ctx): boolean {
  const endedId = ctx.s.turnIndex >= 0 ? ctx.s.order[ctx.s.turnIndex] : undefined;
  if (!endedId) return false;
  const ended = ctx.maybe(endedId);
  if (ended?.actions.delaying) return false;
  const waiter = ctx.s.delayed.map(id => ctx.maybe(id))
    .find((d): d is Combatant => !!d && d.actions.delaying === true && d.actions.delayAfterId === endedId && !d.status.dead && !d.status.removed);
  if (!waiter) return false;
  endDelay(ctx, waiter, 'resumed');
  ctx.note(`${waiter.name} takes its delayed turn after ${ended?.name ?? 'that turn'}, as it chose.`, 'info');
  ctx.s.order = ctx.s.order.filter(x => x !== waiter.id);
  const at = ctx.s.order.indexOf(endedId) + 1;
  ctx.s.order.splice(at, 0, waiter.id);
  settleDelayedInitiative(ctx, waiter);
  ctx.emit({ type: 'OrderSet', order: [...ctx.s.order] });
  ctx.s.turnIndex = at;
  startTurn(ctx, waiter);
  return true;
}

/**
 * Every delay in the encounter, dropped. A delay belongs to ONE initiative order, so a new fight and a rest
 * both start clean. Dead and removed creatures are swept too — `ctx.s.delayed` is emptied either way, and a
 * creature that comes back (a raise, a `SetHp`) must not come back still delaying.
 */
export function clearAllDelays(ctx: Ctx): void {
  for (const c of Object.values(ctx.s.combatants)) {
    endDelay(ctx, c, 'cleanup');
    // 0.8.315: the two pieces of work an interrupted action parks. Neither belongs to a new fight or a rest —
    // an attack id never comes round twice, and a charge lives inside one turn.
    c.actions.chargePending = null;
    // Phase 3 (PHB p.289): a readied action waits for a trigger before the readier's next turn in THIS order. A fight
    // that ends first ends it too — held, it went off at a door opened while exploring afterwards, or in the next fight.
    c.actions.readied = null;
  }
  delete ctx.s.pendingAfterAttack;
  ctx.s.delayed = [];
}

/** Clear a delay. `lapsed` is the initiative coming back round (RC p.241), `cleanup` a rest or a new fight. */
/**
 * 0.8.315 — RC p.241, Delay, "Effects that Last Until the End of Your Turn": an effect that would end at the
 * end of the delaying creature's turn and is BENEFICIAL to it ends the moment it delays; one that is HARMFUL
 * to it lasts until after it takes its delayed turn. Before this the whole end-of-turn pipeline was skipped
 * (`endTurnQuiet`), so a hero could delay and keep its own "until the end of your turn" buff running through
 * everyone else's turn — the half of the rule that favours the player — while the enemy's -2 ended on the
 * delayed turn as it should. Delaying was a free extension of every self-buff on the board.
 *
 * Beneficial or harmful is read from the effect's SOURCE SIDE: an effect whose `sourceId` is the delaying
 * creature itself or one of its allies is beneficial to it, and one from the other side is harmful. That is a
 * heuristic, not the printed word "beneficial" — a card that hurts its own holder (a self-imposed penalty) or
 * an enemy effect that helps (a botched buff) is read the wrong way round, and nothing in the data marks which
 * is which. An effect with no source at all (terrain, a hazard, the engine's own bookkeeping) is treated as
 * harmful and kept, because keeping something one turn too long is the smaller lie.
 *
 * Scope: the conditions ON the delaying creature. What it placed on OTHERS and clocked to the end of its own
 * turn (a mark, a daze "until the end of your next turn") is NOT ended here — it runs to the delayed turn as
 * it did before. 0.8.317: the beneficial ones among those are `expireBeneficialOnOthersOnDelay` below.
 */
export function expireBeneficialOnDelay(ctx: Ctx, c: Combatant): void {
  const turnIds = turnIdsOf(ctx, c);
  for (const inst of [...c.conditions]) {
    if (!turnIds.some(id => endsAtEndOfTurn(inst.duration, id, !!inst.armed, c.id === id))) continue;
    if (harmfulOnDelay(inst)) continue;              // harmful whoever laid it on: it waits for the delayed turn
    const source = inst.sourceId ? ctx.maybe(inst.sourceId) : null;
    if (!source || source.side !== c.side) continue; // harmful (or unattributable): the same
    endCondition(ctx, c, inst.id, 'expired');
  }
  expireBeneficialOnOthersOnDelay(ctx, c, turnIds);
  expireBeneficialZonesOnDelay(ctx, c);
  expireSustainedOnDelay(ctx, c);
}

/**
 * 0.8.365 (lane TA) — RC p.241, "End of Turn when the Creature Delays": "At the moment the creature delays, any effect
 * that it has been sustaining ends." Before this the sustain check waited for the end of the delayed turn, and the
 * delayed turn could sustain it again. Every sustain clock the delayer owns ends now — zones, conjurations and
 * conditions on any creature — as the turn end's own unsustained step ends them (reason `notSustained`).
 */
function expireSustainedOnDelay(ctx: Ctx, c: Combatant): void {
  for (const z of [...ctx.s.zones]) {
    if (z.ownerId === c.id && z.duration.kind === 'sustain') endZone(ctx, z, 'notSustained');
  }
  for (const cj of [...ctx.s.conjurations]) {
    if (cj.ownerId === c.id && cj.duration.kind === 'sustain') endConjuration(ctx, cj, 'notSustained');
  }
  for (const other of ctx.living()) {
    for (const inst of [...other.conditions]) {
      if (!other.conditions.includes(inst)) continue;
      if (inst.duration.kind === 'sustain' && inst.duration.ownerId === c.id) endCondition(ctx, other, inst.id, 'notSustained');
    }
  }
}

/**
 * 0.8.317 (round 2) — the ZONE half of RC p.241, which round 1 left out ("Zones are not swept"). A zone the delayer
 * made that would end at the end of its turn ("until the end of your next turn", armed) is an effect that would end
 * at the end of that turn, so the printed split applies to it: a zone that only helps the delayer's side ends the
 * moment it delays, and a zone that harms anyone waits for the delayed turn, which the engine already did — the
 * delayed turn's `endTurn` ends it (the same clock, the same `z.ownerId === c.id` rule the turn end uses).
 *
 * Beneficial or harmful is read from what the zone DOES, field by field (`zoneHarmfulOnDelay`): any hindrance
 * (difficult terrain, an attack penalty, combat advantage granted, blocked sight, damage, a harmful condition, a
 * forced move) makes it harmful — to the creatures it hinders, which is round 1's carrier's-eye reading — and a
 * zone mixing a boon for allies with a hindrance for enemies (Vexing Cloud) waits as a whole, because keeping a
 * zone one turn too long is the smaller lie. An effect the classifier cannot read counts as harmful for the same
 * reason. Conjurations keyed the same way take the same test on their aura; one that attacks or blocks waits.
 */
function expireBeneficialZonesOnDelay(ctx: Ctx, c: Combatant): void {
  for (const z of [...ctx.s.zones]) {
    if (z.ownerId !== c.id || z.duration.kind !== 'untilEndOfOwnerNextTurn' || !z.armed) continue;
    if (!zoneHelpsDelayerSideOnDelay(z.effects)) continue;
    endZone(ctx, z, 'expired');
  }
  for (const cj of [...ctx.s.conjurations]) {
    if (cj.ownerId !== c.id || cj.duration.kind !== 'untilEndOfOwnerNextTurn' || !cj.armed) continue;
    // Nothing but an aura that helps the delayer's side: a conjuration that attacks, blocks, or has no aura waits.
    if (cj.attack || cj.blocks || !cj.aura || !zoneHelpsDelayerSideOnDelay(cj.aura.effects)) continue;
    endConjuration(ctx, cj, 'expired');
  }
}

/**
 * 0.8.365 (lane TB, after lane TA's 72434047f) — the zones' half of the delayer's-side reading (RC p.241: "effects that
 * last until the end of the creature's turn now end if they are beneficial to it and its allies … if the creature
 * stunned an enemy until the end of its next turn, the stunned condition ends as soon as the creature delays"). A zone
 * is beneficial to the delayer and its allies when every field is: a hindrance that lands only on enemies (the field's
 * filter, else the zone's, else enemies — `zoneFilterMatches`), or a boon that reaches the delayer's side. A hindrance
 * that can land on its own side (any creature, allies, sight blocked for everyone) waits for the delayed turn, as a harm
 * on its own side does for conditions; an unreadable effect counts as a hindrance. Before, any hindrance at all kept
 * the zone (`zoneHarmfulOnDelay`, the carrier's-eye reading the conditions left in this release), so a zone that burns
 * only enemies ran on to the end of the delayed turn.
 */
export function zoneHelpsDelayerSideOnDelay(e: ZoneEffects): boolean {
  type Field = keyof NonNullable<ZoneEffects['filters']>;
  const who = (field?: Field): ZoneFilter => (field ? e.filters?.[field] : undefined) ?? e.filter ?? 'enemy';
  const fits = (harmful: boolean, f: ZoneFilter): boolean => (harmful ? f === 'enemy' : f !== 'enemy');
  if (e.blocksSight || e.totalConcealment) return false;           // everyone's sight, whatever the filter
  if (e.difficult && !fits(true, who('difficult'))) return false;
  if (e.grantCA && !fits(true, who('grantCA'))) return false;
  if (e.attackPenalty && !fits(true, who('attackPenalty'))) return false;
  if (e.concealment && !fits(false, who('concealment'))) return false;
  const lists: Array<[Field, Effect[] | undefined]> = [
    ['onEnter', e.onEnter], ['onStartTurn', e.onStartTurn], ['onEndTurn', e.onEndTurn], ['whileInside', e.whileInside],
    ['onSurge', e.onSurge], ['onLeave', e.onLeave], ['onOwnerStartTurn', e.onOwnerStartTurn], ['onOwnerEndTurn', e.onOwnerEndTurn],
  ];
  for (const [field, list] of lists) {
    if (!list?.length) continue;
    if (!fits(list.some(effectHarmfulOnDelay), who(field))) return false;
  }
  return true;
}

/** Does any field of a zone (or a conjuration's aura) hinder the creatures it touches? */
export function zoneHarmfulOnDelay(e: ZoneEffects): boolean {
  if (e.difficult || e.grantCA || e.blocksSight || e.totalConcealment) return true;
  if (e.attackPenalty) return true;
  for (const list of [e.onEnter, e.onStartTurn, e.onEndTurn, e.whileInside, e.onSurge]) {
    if ((list ?? []).some(effectHarmfulOnDelay)) return true;
  }
  return false;
}

/** A zone field's effect, read for the delay split: harmful (or unreadable) → true, a boon → false. */
function effectHarmfulOnDelay(e: Effect): boolean {
  switch (e.kind) {
    case 'heal': case 'gainSurge': case 'secondWind': case 'regeneration': case 'resist': case 'immune': case 'save':
    case 'attackBonus': case 'moveMode': case 'regainAction': case 'reduceDamage':
      return false;
    case 'defenseBonus': return e.value < 0;
    case 'modifier': return e.modifier.value < 0;
    case 'condition': return HARMFUL_KINDS.has(e.condition) || (e.data?.value != null && e.data.value < 0);
    case 'when': return e.then.some(effectHarmfulOnDelay) || (e.else ?? []).some(effectHarmfulOnDelay);
    case 'choose': return e.then.some(effectHarmfulOnDelay) || (e.options ?? []).some(o => o.then.some(effectHarmfulOnDelay));
    default: return true;
  }
}

/**
 * 0.8.317 — the owed half of RC p.241 (0.8.315 scoped itself to the conditions ON the delayer). "Any beneficial
 * effects that would end at the end of your turn end when you delay. Any harmful effects that would end at the end
 * of your turn last until after you take your delayed turn." An effect the delayer's side placed on SOMEONE ELSE
 * and clocked to the end of the delayer's turn — "allies gain +2 to defenses until the end of your next turn" —
 * would end at the end of this turn, so if it is beneficial it ends now.
 *
 * 0.8.365: beneficial or harmful is read from the DELAYER's side (RC p.241's own example: its stun on an enemy ends
 * at the delay). A harmful kind or a penalty on the other side helps the delayer and ends; a help on its own side ends;
 * a harm on its own side waits for the delayed turn. (0.8.317 read it from the carrier's point of view, so the
 * delayer's daze or mark on an enemy ran to the delayed turn.)
 *
 * Only clocks keyed to this turn: the delayer's (or a turn-sharing companion's) "end of your next turn" ids, and
 * "until the end of this turn". An effect the other side laid is left alone. Zones: `expireBeneficialZonesOnDelay`.
 */
function expireBeneficialOnOthersOnDelay(ctx: Ctx, c: Combatant, turnIds: CombatantId[]): void {
  const keyed = (d: Duration, armed: boolean): boolean =>
    // A capped clock ("… or until the end of this turn", durations.ts `capOf`) is read by its cap, as the
    // turn-boundary checks read it.
    // Coverage batch 2: a clock LIST is read by the word at its end.
    finalCap(d).kind === 'untilEndOfThisTurn'
    || (turnIds.some(id => endsAtEndOfTurn(d, id, armed, false)) && !endsAtEndOfTurn(d, '__nobody__', armed, false));
  for (const other of ctx.living()) {
    if (other.id === c.id) continue;
    for (const inst of [...other.conditions]) {
      if (!other.conditions.includes(inst)) continue;
      if (!keyed(inst.duration, !!inst.armed)) continue;
      const source = inst.sourceId ? ctx.maybe(inst.sourceId) : null;
      if (!source || source.side !== c.side) continue; // not the delayer's side's effect (or unattributable)
      // 0.8.365 (lane TA): "beneficial to it and its allies" is read from the DELAYER's side, as the book's own example
      // reads it ("if the creature stunned an enemy until the end of its next turn, the stunned condition ends as soon
      // as the creature delays"): a help on its own side, or a harm on the other side, ends now; a harm on its own side
      // (or a help on the other) waits for the delayed turn.
      const helpsDelayerSide = other.side === c.side ? !harmfulOnDelay(inst) : harmfulOnDelay(inst);
      if (!helpsDelayerSide) continue;
      endCondition(ctx, other, inst.id, 'expired');
    }
  }
}

/** Conditions that are harmful to the creature carrying them WHOEVER put them there — a cost a card charges
 *  its own holder ("you are dazed until the end of your next turn" on a stance, Battle Awareness' weakened),
 *  a mark, an ongoing damage a hazard of your own left on you. Read before the source side, because the side
 *  heuristic alone would hand the delayer a free escape from its own card's price (review round, 0.8.315). */
const HARMFUL_KINDS: ReadonlySet<ConditionKind> = new Set<ConditionKind>([
  'blinded', 'dazed', 'deafened', 'dominated', 'dying', 'grabbed', 'helpless', 'immobilized', 'marked',
  'petrified', 'prone', 'restrained', 'slowed', 'stunned', 'surprised', 'unconscious', 'weakened',
  'removedFromPlay', 'grantingAdvantage', 'ongoing', 'vulnerable', 'attackPenalty', 'quarry', 'curse',
  'oath', 'shroud', 'sanction', 'noOpportunityActions', 'cannotShift', 'cannotTeleport', 'suppressed',
  'noForcedMove', 'squeezing',
]);

function harmfulOnDelay(inst: ConditionInstance): boolean {
  if (HARMFUL_KINDS.has(inst.kind)) return true;
  // A modifier (or a defence/attack bonus) whose value is a PENALTY is harmful however it arrived.
  const value = inst.data?.value;
  if (typeof value === 'number' && value < 0) return true;
  return (inst.data?.modifiers ?? []).some(m => m.value < 0);
}

export function endDelay(ctx: Ctx, c: Combatant, reason: 'lapsed' | 'resumed' | 'cleanup'): void {
  if (!c.actions.delaying && !ctx.s.delayed.includes(c.id)) return;
  c.actions.delaying = false;
  delete c.actions.delayAfterId;
  ctx.s.delayed = ctx.s.delayed.filter(x => x !== c.id);
  // 0.8.365 (lane F): the one line the table says too (client utils/encounterLifecycle `lostDelayLine`); the seat whose
  // hero it is shows it as its turn message.
  if (reason === 'lapsed') ctx.note(`${c.name} did not take the delayed turn before their initiative came up again and lost it.`, 'info');
}

/** SB1 (hmKmCdmfE2aNcm9QB0KL, ENGINE_SCHEMA 13): a creature that died or left play keeps its place in the order
 *  for the effects measured against ITS turns — "weakened until the end of the cultist's next turn" ends when
 *  that turn would have come round, not at the end of the encounter (the cultist was a minion; its next turn
 *  never started, so the clock never armed and never expired). When the fallen creature's slot comes up its turn
 *  passes silently: the clocks that arm at its turn start arm, the ones that end at its turn start or end end.
 *  Nothing else of the turn pipeline runs — no ongoing damage, no regeneration, no triggers, no TurnStarted. */
function passTurnOfTheFallen(ctx: Ctx, c: Combatant): void {
  const turnIds = turnIdsOf(ctx, c);
  // "until the end of this turn" ends at ANY turn end (`endsAtEndOfTurn` says so for every id); a fallen slot
  // is not a turn, so only the clocks keyed to this creature count — the ones a stranger's id does not end.
  const keyedEnd = (d: Duration, armed: boolean): boolean =>
    turnIds.some(id => endsAtEndOfTurn(d, id, armed, false)) && !endsAtEndOfTurn(d, '__nobody__', armed, false);
  let ended = 0;
  for (const other of ctx.living()) {
    for (const inst of [...other.conditions]) {
      if (!other.conditions.includes(inst)) continue;
      if (turnIds.some(id => endsAtStartOfTurn(inst.duration, id))) { endCondition(ctx, other, inst.id, 'expired'); ended += 1; continue; }
      if (!inst.armed && turnIds.some(id => armsAtStartOfTurn(inst.duration, id))) inst.armed = true;
      if (keyedEnd(inst.duration, !!inst.armed)) { endCondition(ctx, other, inst.id, 'expired'); ended += 1; }
    }
  }
  for (const z of [...ctx.s.zones]) {
    if (!z.armed && turnIds.some(id => armsAtStartOfTurn(z.duration, id))) z.armed = true;
    if (turnIds.includes(z.ownerId) && z.duration.kind === 'untilEndOfOwnerNextTurn' && z.armed) { endZone(ctx, z, 'expired'); ended += 1; }
  }
  for (const cj of [...ctx.s.conjurations]) {
    if (!cj.armed && turnIds.some(id => armsAtStartOfTurn(cj.duration, id))) cj.armed = true;
    if (turnIds.includes(cj.ownerId) && cj.duration.kind === 'untilEndOfOwnerNextTurn' && cj.armed) { endConjuration(ctx, cj, 'expired'); ended += 1; }
  }
  // 0.8.353 (T-ENGINE-MISC, a user's Freezing Cloud): and what it can no longer sustain ends as its turn's end would
  // have ended it (`endTurn` step 3) — a dead caster's sustain zone stood to the end of the fight.
  ended += endUnsustainedOfTheFallen(ctx, c);
  if (ended > 0) ctx.emit({ type: 'Note', text: `${c.name} is ${outAtZero(c) ? 'out of the fight' : 'gone'} — its turn passes, and ${ended === 1 ? 'the effect' : `${ended} effects`} timed to it end${ended === 1 ? 's' : ''}.`, tone: 'info' });
}

function onRoundStart(ctx: Ctx): void {
  ctx.emit({ type: 'RoundStarted', round: ctx.s.round });
  if (ctx.s.phase === 'surprise') {
    setPhase(ctx, 'combat', 'surprise round over');
    for (const c of ctx.living()) for (const inst of c.conditions.filter(x => x.kind === 'surprised')) endCondition(ctx, c, inst.id, 'expired');
  }
  for (const c of ctx.living()) {
    c.history.powersUsedThisRound = [];
    // SC1 (schema 16): the quarry's window is the OWNER'S turn to turn (PHB: "since the start of your turn … until
    // the start of your next turn"), so its key survives the round boundary and clears in `startTurn`.
    const quarry = c.history.designationDiceUsedRound['quarry'];
    c.history.designationDiceUsedRound = quarry != null ? { quarry } : {};
    c.history.triggersFiredThisRound = [];
    c.history.sneakUsedRound = null;
  }
  // Round-counted durations.
  for (const c of ctx.living()) {
    for (const inst of [...c.conditions]) {
      if (inst.duration.kind === 'rounds') {
        inst.duration.remaining -= 1;
        if (inst.duration.remaining <= 0) endCondition(ctx, c, inst.id, 'expired');
      }
    }
  }
  for (const z of ctx.s.zones) z.enteredThisTurn = [];
  // Stalemate escalation (sudden death): rounds without damage.
  const idle = ctx.s.round - ctx.s.history.thisEncounter.lastDamageRound;
  const limit = ctx.s.options.stalemateRounds ?? 0;
  if (limit > 0 && idle >= limit) {
    ctx.s.history.stalemateEscalations += 1;
    ctx.s.history.thisEncounter.lastDamageRound = ctx.s.round;
    ctx.emit({ type: 'StalemateEscalation', count: ctx.s.history.stalemateEscalations });
  }
  if (ctx.s.options.maxRounds && ctx.s.round > ctx.s.options.maxRounds) {
    endEncounter(ctx, 'manual');
  }
}

/**
 * 0.8.315 (review round): the CLOCK half of a turn starting — every `untilEnd/StartOf…NextTurn` effect keyed
 * to this turn holder (or a creature whose turn is its own) arms, wherever it lives. Idempotent by
 * construction (`!armed`), which is what lets a turn re-entered in the same round — a delayed turn a seat
 * resumes explicitly, a readied action that stepped in — run it without re-running the action budget.
 */
function armTurnRelativeEffects(ctx: Ctx, c: Combatant): void {
  const turnIds = turnIdsOf(ctx, c);
  for (const other of ctx.living()) {
    for (const inst of other.conditions) if (!inst.armed && turnIds.some(id => armsAtStartOfTurn(inst.duration, id))) inst.armed = true;
  }
  for (const z of ctx.s.zones) if (!z.armed && turnIds.some(id => armsAtStartOfTurn(z.duration, id))) z.armed = true;
  for (const cj of ctx.s.conjurations) if (!cj.armed && turnIds.some(id => armsAtStartOfTurn(cj.duration, id))) cj.armed = true;
}

/**
 * PHB p.268, Immediate Actions (quoted from memory): "Once per round: you can take only one immediate action per round,
 * either an immediate interrupt or an immediate reaction. If you take an immediate action, you can't take another one
 * until the start of your next turn. You can't take an immediate action on your own turn."
 *
 * Phase 3 (the rules call on the immediate budget): the immediate action comes back at the start of the creature's OWN
 * turn. It used to come back at the top of the round — `immediateUsedRound === round` was the whole test — so an
 * interrupt taken late in round 1 fired again early in round 2, before its taker's next turn (Combat Challenge twice
 * between the fighter's turns, phase3-marks). A creature that has not had a turn yet in this fight keeps its one
 * immediate until its first turn starts (`beginCombat` clears the budget for a new fight). What the start replaces is
 * kept, because a turn can be started and then put off: a `Delay` (the delayed turn is not taken yet — its immediate
 * comes back when it is, on the resume or the lapse) and the turn a resumed delayer steps in front of. Both take the
 * refresh back (`withholdImmediate`) and get it again when the turn is re-entered (`startTurn`'s guard) — the turn's
 * creature and every creature whose turn it also is (`turnIdsOf`: the summons and the beast that act on it).
 */
export function refreshImmediate(c: Combatant): void {
  if (c.actions.immediateUsedRound != null) c.actions.immediateUsedBeforeTurn = c.actions.immediateUsedRound;
  else delete c.actions.immediateUsedBeforeTurn;
  c.actions.immediateUsedRound = null;
}

/**
 * A started turn put off before it is taken: the immediate stands as it did before that start (`refreshImmediate`), for
 * every creature whose turn it is. Phase 3: the creatures that act on their owner's turn used to get theirs back with
 * the owner's start and keep it through the owner's delay — a delaying ranger's beast had its immediate again at the
 * ranger's original initiative, before the delayed turn was taken — and a resumed turn gave the owner's back alone.
 */
export function withholdImmediate(ctx: Ctx, c: Combatant): void {
  for (const id of turnIdsOf(ctx, c)) {
    const x = ctx.c(id);
    x.actions.immediateUsedRound = x.actions.immediateUsedBeforeTurn ?? null;
  }
}

/**
 * PHB p.289, Ready an Action (quoted from memory): "If the trigger doesn't occur or you choose to ignore it, you can't
 * use your readied action, and you take your next turn as normal." Phase 3: a readied action waits for its trigger until
 * the start of the readier's next turn and no longer. It used to wait for ever — readied in round 1 and never set off,
 * it went off rounds later at a trigger the readier had stopped watching for. Run at the start of the turn proper, not
 * on a re-entry (the start already took it), and before anything else of the turn can set it off.
 */
function loseUnusedReadied(ctx: Ctx, c: Combatant): void {
  const rd = c.actions.readied;
  if (!rd) return;
  c.actions.readied = null;
  const name = c.powers.find(x => x.def.id === rd.powerId)?.def.name ?? 'action';
  ctx.note(`${c.name}'s readied ${name} is lost — its trigger did not come before ${c.name}'s next turn`, 'info');
}

export function startTurn(ctx: Ctx, c: Combatant): void {
  ctx.s.turnStage = 'start';
  // §19: nothing acts from darkness the party has never seen. A turret
  // grinding into life is visible whether or not anyone walked past it.
  if (c.kind === 'object' && c.acts && !c.status.seenBy.includes('party')) {
    c.status.seenBy.push('party');
    ctx.emit({ type: 'Seen', combatantId: c.id, bySide: 'party', byId: null });
  }
  ctx.emit({ type: 'TurnStarted', combatantId: c.id, round: ctx.s.round });
  // 0.8.351 (lane O-GEN): an alerted patrol keeps the square of the hero it sees — the one it hunts when it loses sight.
  if (c.patrol) notePatrolSighting(ctx, c);
  // A turn displaced by a delayer/readier stepping in resumes without
  // re-running the start-of-turn pipeline.
  //
  // 0.8.315 (review round): "without re-running the pipeline" used to mean without ARMING anything either,
  // and that is not budget — it is the clock half of a turn starting. A creature that marked an enemy on its
  // own turn ("until the end of your next turn", so unarmed) and then delayed had that mark armed by the
  // LAPSE path (a lapse crosses a round boundary, so the guard does not trip) and NOT by an explicit
  // `ResumeDelayed` in the same round, which trips it — so the same delayed turn ended the mark or did not
  // depending on which of two equivalent routes the seat took, and the resumed one left the enemy marked
  // past the turn that was supposed to free it. The arming sweep runs on both routes now; everything else
  // the guard protects (the action budget, the per-turn history, ongoing damage, regeneration, the
  // start-of-turn saves and triggers) still runs once per turn, not once per re-entry.
  if (c.history.turnStartedRound === ctx.s.round) {
    armTurnRelativeEffects(ctx, c);
    // Phase 3 (PHB p.268): the one thing of the budget a re-entry DOES give back. Only a turn that was put off comes
    // round twice in a round — the delayed turn resumed, or the turn its delayer stepped in front of — and both had
    // their immediate withheld when they were put off; the turn is taken now, so it comes back now, to every creature
    // whose turn it is (`withholdImmediate` put theirs back too).
    for (const id of turnIdsOf(ctx, c)) refreshImmediate(ctx.c(id));
    // 0.8.318 (review of 0.8.317 round 2): a resumed turn (the delayer's, or the one it stepped in front of) follows
    // other creatures' turns, so "the first time … during a turn" (`oncePerAnyTurn`) starts over here too.
    for (const combatant of Object.values(ctx.s.combatants)) {
      if (combatant.history.triggersFiredAnyTurn?.length) combatant.history.triggersFiredAnyTurn = [];
      // 0.8.330 (Dancing Cobra): the opportunity attacks made "during this turn" start over with every turn.
      if (combatant.history.oaAgainstThisTurn?.length) combatant.history.oaAgainstThisTurn = [];
    }
    // 0.8.330: "the first time a creature enters the zone during a turn" starts over with every turn (`Zone.enteredThisTurn`).
    for (const z of ctx.s.zones) if (z.enteredThisTurn.length) z.enteredThisTurn = [];
    ctx.s.turnStage = 'acting';
    return;
  }
  c.history.turnStartedRound = ctx.s.round;
  // Sneak Attack is once per active turn, unlike Quarry's owner-turn window.
  // Preserve every other trigger receipt and do not reset on a resumed turn.
  // 0.8.317 (E1 fix round): the "during a turn" receipts (`filter.oncePerAnyTurn`) are once per ANY turn — RC: each
  // creature's turn is a turn — so they clear at the start of every turn, not only their holder's (which made them
  // once per holder round). `triggersFiredThisTurn` keeps its owner-turn window (Hunter's Quarry reads it that way).
  for (const combatant of Object.values(ctx.s.combatants)) {
    combatant.history.triggersFiredThisTurn = combatant.history.triggersFiredThisTurn.filter(key => key !== 'sneakAttack');
    if (combatant.history.triggersFiredAnyTurn?.length) combatant.history.triggersFiredAnyTurn = [];
    if (combatant.history.oaAgainstThisTurn?.length) combatant.history.oaAgainstThisTurn = [];
  }
  // 0.8.330 (the found-bugs lane): a zone's enter receipts are once per TURN — each creature's turn is a turn — so they
  // clear at the start of every turn. They had cleared once a round, so a creature that entered on its own turn and was
  // slid back in on an ally's turn of the same round took nothing the second time.
  for (const z of ctx.s.zones) if (z.enteredThisTurn.length) z.enteredThisTurn = [];
  if (c.companion?.sharedMovement) c.actions.companionActivation = { round: ctx.s.round, turnId: c.id };
  const regenerationSuppressed=!!c.history.regenerationSuppressed;
  delete c.history.regenerationSuppressed;
  // 0.8.331 (Trollskin Armor): the regeneration conditions matching damage suppressed until this turn's tick has passed.
  const regenSuppressedIds=c.history.regenSuppressedIds??[];
  delete c.history.regenSuppressedIds;
  c.history.turnStartPos = { x: c.pos.x, y: c.pos.y };
  // 0.8.331: a delay before the creature's first action of the fight leaves it "not yet acted" (First Strike; `Delay`).
  if (!c.history.actedThisEncounter) c.history.firstTurnOfEncounter = true; else delete c.history.firstTurnOfEncounter;
  c.history.actedThisEncounter = true;
  // 0.8.331 (owed): an action point's purpose is judged within the turn it was spent in.
  delete c.history.apActionPending;
  delete c.history.apAttackId;
  // 1. Budget reset.
  const dazed = isDazed(c);
  // S6 (condition.custom): "cannot take standard actions", "cannot take move actions", "cannot take actions".
  const none = forbids(c, 'actions');
  c.actions.standard = none || forbids(c, 'standardActions') ? 0 : 1;
  // 0.8.330 (Timeless Locket): a standard action granted not to make an attack lasts the turn it was granted in.
  delete c.actions.standardNoAttack;
  c.actions.move = c.companion?.sharedMovement === 'sentinel-animal' || dazed || none || forbids(c, 'moveActions') ? 0 : 1;
  c.actions.minor = c.companion?.sharedMovement === 'sentinel-animal' || dazed || none || forbids(c, 'minorActions') ? 0 : 1;
  // 0.8.362 (E2, 5HGIt2Ib): Death's Quickening / Ghostly Vitality — the move and minor actions a conscious
  // dying revenant takes "in addition to the standard action Unnatural Vitality allows" (`dazedActionRefusal` counts them).
  // 0.8.363 (E, IAPhojSU): counted per feat (Death's Quickening's minor plus Ghostly Vitality's minor is two),
  // and added on top of the normal move and minor once the daze is gone (`consciousDyingExtraActions`).
  if (!none && c.companion?.sharedMovement !== 'sentinel-animal') {
    const extra = consciousDyingExtraActions(c);
    if (extra.move && !forbids(c, 'moveActions')) c.actions.move += extra.move;
    if (extra.minor && !forbids(c, 'minorActions')) c.actions.minor += extra.minor;
  }
  c.actions.charged = false;
  c.actions.ran = false;
  // 0.8.315: a charge is one action inside one turn. A parked charge attack (its move suspended on a seat's
  // window) that somehow outlived its own turn is dropped here rather than swung onto the next move.
  c.actions.chargePending = null;
  c.actions.freeUsedThisTurn = [];
  c.actions.oaUsedThisTurnAgainst = [];
  // Phase 3 (PHB p.268): the immediate action comes back at the start of the creature's own turn, not the round's.
  refreshImmediate(c);
  // Phase 3 (PHB p.289): and a readied action whose trigger never came is gone.
  loseUnusedReadied(ctx, c);
  c.actions.moveInProgress = null;
  delete c.actions.sharedMoves;
  c.history.attacksThisTurn = 0;
  // pass69 (conditions GAP-1/GAP-2): the per-turn action count and the extra actions granted on top of the
  // budget above. The budget line just above is still written once, at turn start; these two are what let a
  // MID-turn daze shrink the rest of the turn and let a short-budget creature delay.
  c.history.actionsTakenThisTurn = 0;
  c.history.extraActionsThisTurn = 0;
  c.history.movedThisTurn = false;
  c.history.shiftedThisTurn = false;
  delete c.history.teleportedThisTurn;
  // 0.8.362 (E2, Fey Charge): a refund owed by last turn's charge is over with it.
  delete c.history.chargeTeleportRefund;
  c.history.squaresMovedThisTurn = 0;
  // Coverage batch 1: what it does during THIS turn (read at its end: "if the target does not attack you during its
  // turn", "doesn't move at least 2 squares during its turn").
  delete c.history.attackedThisTurn;
  delete c.history.hitThisTurn;
  delete c.history.hitEnemyKeywordsThisTurn;
  delete c.history.shiftedSquaresThisTurn;
  delete c.history.effectMovedSquaresThisTurn;
  c.history.passedThroughThisTurn = [];
  c.history.triggersFiredThisTurn = [];
  c.history.powersUsedThisTurn = [];
  c.history.engagedMarkedThisTurn = false;
  // SC1 (schema 16): Hunter's Quarry's dice are available again from the start of the owner's turn.
  delete c.history.designationDiceUsedRound['quarry'];
  for (const other of ctx.living()) other.actions.oaUsedThisTurnAgainst = other.actions.oaUsedThisTurnAgainst.filter(x => x !== c.id);
  // Arm turn-relative effects owned by this creature (they end at the end
  // of THIS turn now).
  for (const z of ctx.s.zones) if (z.ownerId === c.id) z.sustainedThisRound = false;
  armTurnRelativeEffects(ctx, c);
  // S7: the creatures this one owns act on this turn — their turn-scoped bookkeeping starts with it.
  for (const oc of ownedCreatures(ctx.s, c.id).filter(x => sharesOwnerParticipation(ctx.s, x))) {
    if (oc.companion?.sharedMovement) {
      if (oc.history.turnStartedRound === ctx.s.round) continue;
      oc.actions.companionActivation = { round: ctx.s.round, turnId: c.id };
      const none = forbids(oc, 'actions');
      oc.actions.standard = none || forbids(oc, 'standardActions') ? 0 : 1;
      delete oc.actions.standardNoAttack;
      oc.actions.move = oc.companion.sharedMovement === 'sentinel-animal' || isDazed(oc) || none || forbids(oc, 'moveActions') ? 0 : 1;
      oc.actions.minor = oc.companion.sharedMovement === 'sentinel-animal' || isDazed(oc) || none || forbids(oc, 'minorActions') ? 0 : 1;
    }
    oc.history.attacksThisTurn = 0; oc.history.movedThisTurn = false; oc.history.shiftedThisTurn = false; oc.history.squaresMovedThisTurn = 0; oc.history.passedThroughThisTurn = [];
    delete oc.history.attackedThisTurn; delete oc.history.hitThisTurn; delete oc.history.shiftedSquaresThisTurn; delete oc.history.effectMovedSquaresThisTurn;
    oc.history.powersUsedThisTurn = []; oc.history.powersUsedThisRound = []; oc.history.triggersFiredThisTurn = [];
    oc.actions.freeUsedThisTurn = []; oc.actions.moveInProgress = null; oc.actions.charged = false; oc.actions.ran = false;
    // Phase 3 (PHB p.268): its turn is this one, so its immediate action comes back with it — kept as the owner's is,
    // for a delay to put back (`withholdImmediate`).
    refreshImmediate(oc);
    // Phase 3 (PHB p.289): and so is the "next turn" its readied action waited for.
    loseUnusedReadied(ctx, oc);
    oc.history.turnStartedRound = ctx.s.round; oc.history.turnStartPos = { x: oc.pos.x, y: oc.pos.y };
  }
  // 2. Ongoing damage: highest per type.
  if (tickOngoingDamage(ctx, c)) { ctx.s.turnStage = 'acting'; return; }
  // pass69 (companions): and for every creature whose turn this also is. The
  // owner's death ends the turn here; a companion's does not — its printed rule
  // decides what dropping to 0 means for it (`companionDropMode`), and the owner
  // still has a turn to take. The owner goes first, so the order is fixed.
  for (const oc of companionsSharingTurn(ctx, c)) tickOngoingDamage(ctx, oc);
  // RC260: only the largest applicable regeneration heals, and none heals at 0 HP.
  const regen = c.passives.regeneration;
  const amounts:number[]=[];
  if(regen&&!regenerationSuppressed&&(!regen.whileBloodiedOnly||c.hp<=c.bloodiedValue))amounts.push(regen.amount);
  for(const r of c.conditions.filter(x=>x.kind==='regeneration')){
    if(regenSuppressedIds.includes(r.id)){ctx.note(`${c.name}'s regeneration (${r.sourceLabel}) is suppressed this turn`,'info');continue;}
    if((!r.data?.whileBloodiedOnly||c.hp<=c.bloodiedValue)&&(!r.data?.whileNotBloodiedOnly||c.hp>c.bloodiedValue))amounts.push(r.data?.amount??0);
  }
  if(c.hp>0&&!has(c,'noHealing')){
    const before=c.hp;c.hp=Math.min(c.maxHp,c.hp+Math.max(0,...amounts));
    if(c.hp>before)ctx.emit({type:'Regenerated',combatantId:c.id,amount:c.hp-before,hpAfter:c.hp});
  }
  // 4. Start-of-owner-next-turn expiry (effects owned by this creature).
  for (const other of ctx.living()) {
    for (const inst of [...other.conditions]) if (endsAtStartOfTurn(inst.duration, c.id)) endCondition(ctx, other, inst.id, 'expired');
  }
  // 0.8.348 (F-CONJ): and its conjurations on that clock — one that fires a follow-up (Static Mote) makes it now.
  conjurationsAtOwnerTurnStart(ctx, c);
  // 0.8.362 (E2, 5HGIt2Ib): Superior Will's start-of-turn save against being dazed or stunned.
  startOfTurnConditionSaves(ctx, c);
  // 5. Recharge rolls.
  if (ctx.s.options.autoRolls?.recharge !== false) {
    for (const p of c.powers) {
      if (!p.expended || p.def.usage.kind !== 'recharge') continue;
      const natural = ctx.die(6);
      ctx.emit({ type: 'RollMade', kind: 'recharge', combatantId: c.id, expr: '1d6', breakdown: [{ label: 'd6', value: natural, type: 'dice' }], natural, value: natural, label: `${p.def.name} recharge`, dice: [natural] });
      if (natural >= p.def.usage.value) { p.expended = false; ctx.emit({ type: 'PowerRecharged', combatantId: c.id, powerId: p.def.id, powerName: p.def.name, natural, reason: 'roll' }); }
      else ctx.emit({ type: 'RechargeFailed', combatantId: c.id, powerId: p.def.id, powerName: p.def.name, natural, needed: p.def.usage.value });
    }
  }
  // 6. Zones and auras.
  // 0.8.351 (O-FLIGHT-B — Earth-Binder): a grounding ends for a creature starting outside its aura; one inside loses its
  // fly speed (flightB1105.ts).
  groundingAtTurnStart(ctx, c);
  tickZonesAndAurasAtTurnStart(ctx, c);
  // pass69: a companion whose "initiative is the same as yours during an
  // encounter" (HotFK Animal Companion, HotF Fey Beast Companion) takes no turn
  // of its own — so a zone or aura that ticks "at the start of its turn" never
  // reached it at all. Its turn IS this one: tick the ground it stands on with
  // its owner's.
  for (const oc of companionsSharingTurn(ctx, c)) tickZonesAndAurasAtTurnStart(ctx, oc);
  if (c.status.dead) { ctx.s.turnStage = 'acting'; return; }
  // 7. startOfTurn triggers. Death saving throws belong at end of turn (RC260).
  fireTriggers(ctx, { when: 'startOfTurn', subjectId: c.id, otherId: null, phase: 'reaction' });
  // Dominated: the dominator chooses (RC p.230). 0.8.317 (round 2): a seat that dominates is asked here
  // (`openDominatedWindow`); an engine or monster dominator's pick is the brain's (`dominatedStep`).
  ctx.s.turnStage = 'acting';
  if (!c.status.dead && !c.status.removed) openDominatedWindow(ctx, c);
  checkEncounterEnd(ctx);
}

/**
 * 0.8.362 (E2, a user's revenant — 5HGIt2Ib: "The saving throw against daze that Superior Will grants did not happen").
 * Superior Will: "if you are dazed or stunned, you can make a saving throw at the start of your turn to end that effect,
 * even if the effect doesn't normally end on a save" (`startTurnSave:<kind>`, traitSentences.ts). One save per effect of
 * a named kind on the creature: a save-ends one through the ordinary roll (its group, its bonuses, the failed-save
 * window); any other — "until the end of your next turn", a permanent one, the daze Unnatural Vitality lays — rolled here
 * with the same bonuses, a success ending it. The save is always worth making, so it is made. When the turn's budget was
 * written dazed and the creature no longer is, the move and minor actions come back (a stunned one now acts).
 */
function startOfTurnConditionSaves(ctx: Ctx, c: Combatant): void {
  const kinds = (c.passives.features ?? []).map(f => /^startTurnSave:([a-z]+)$/.exec(f)?.[1]).filter((k): k is string => !!k);
  if (!kinds.length || c.status.dead || c.status.removed || dyingOut(c)) return;
  const wasDazed = isDazed(c);
  for (const inst of c.conditions.filter(x => kinds.includes(x.kind))) {
    if (!c.conditions.includes(inst) || c.status.dead) continue;
    if (inst.duration.kind === 'saveEnds') { rollSave(ctx, c, inst.id); continue; }
    const label = inst.sourceLabel ?? inst.kind;
    const { bonus, consume } = savingThrowBonus(ctx, c, [inst.kind, ...(inst.data?.keywords ?? []).map(k => k.toLowerCase())], inst.sourceId);
    const natural = ctx.die(20);
    const total = natural + bonus;
    ctx.emit({ type: 'RollMade', kind: 'save', combatantId: c.id, expr: `1d20${bonus ? (bonus > 0 ? `+${bonus}` : `${bonus}`) : ''}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }, ...(bonus ? [{ label: 'save bonus', value: bonus, type: 'flat' as const }] : [])], natural, value: total, label: `save vs ${inst.kind} (${label}) at the start of the turn`, dice: [natural] });
    for (const id of consume) endCondition(ctx, c, id, 'effect');
    const success = total >= 10;
    ctx.emit({ type: 'SaveRolled', combatantId: c.id, effectId: inst.id, kind: inst.kind, natural, total, success, label });
    if (success) {
      endCondition(ctx, c, inst.id, 'save');
      ctx.note(`${c.name} saves against being ${inst.kind} (${label}) at the start of the turn`, 'good');
    }
  }
  if (wasDazed && !isDazed(c) && !forbids(c, 'actions')) {
    const shared = c.companion?.sharedMovement === 'sentinel-animal';
    // 0.8.363 (E, IAPhojSU): a conscious dying revenant that saves against Unnatural Vitality's daze keeps its
    // feats' actions on top of the normal move and minor (0.8.362 put the budget back to one each).
    const extra = consciousDyingExtraActions(c);
    if (!shared && !forbids(c, 'moveActions')) c.actions.move = Math.max(c.actions.move, 1 + extra.move);
    if (!shared && !forbids(c, 'minorActions')) c.actions.minor = Math.max(c.actions.minor, 1 + extra.minor);
  }
}

/** All saving throws share bonus scope, predicates and stacking (RC227/260). */
function savingThrowBonus(ctx:Ctx,c:Combatant,keywords:string[],sourceId:CombatantId|null=null):{bonus:number;consume:string[]} {
  const ec:EvalContext={
    state:ctx.s,terrain:ctx.terrain(),attacker:c,target:sourceId?ctx.s.combatants[sourceId]??null:null,
    power:null,effectKeywords:keywords,attackKind:null,weapon:null,charging:false,isOpportunityAttack:false,ca:false,flanking:false,
  };
  const mods=evaluateModifiers('save',ec,undefined);
  return {consume:oneUseModifierIds(c,['save'],ec),bonus:c.saveBonus+mods.total+(c.passives.saveBonuses??[]).filter(sb=>!sb.vs||keywords.includes(sb.vs.toLowerCase())).reduce((n,sb)=>n+sb.value,0)+zoneSaveBonusFor(ctx,c)};
}

/** Returns true when the death save is parked on a seat's window (the end of turn stops; `resumeSave` goes on). */
export function deathSave(ctx: Ctx, c: Combatant): boolean {
  const {bonus,consume}=savingThrowBonus(ctx,c,['death']);
  const natural = ctx.die(20);
  const total = natural + bonus;
  ctx.emit({ type: 'RollMade', kind: 'death', combatantId: c.id, expr: `1d20${bonus ? (bonus>0?`+${bonus}`:`${bonus}`) : ''}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }], natural, value: total, label: 'death saving throw', dice: [natural] });
  for(const id of consume)endCondition(ctx,c,id,'effect');
  // 0.8.330 (lane pn-damage-interrupts — Hope Beyond Death: "An ally within 10 squares of you fails a death saving throw.
  // Effect: the target is considered to have rolled a 20"; Return from Death's Door: "… succeeds on the death saving
  // throw"; Vengeful Revenant): a failed death save opens the failed-save window before the failure counts, answered only
  // by the cards that name the death saving throw (`deathSaveWindow`). It used to answer after the failure had counted —
  // a third failure had killed the creature before "you succeed on the death saving throw" was read.
  let answer: SaveAnswer | null = null;
  if (total < 10) {
    const pausable = !ctx.s.suspended && ctx.turnId() === c.id;
    const outs = fireTriggers(ctx, { when: 'saveFailed', subjectId: c.id, otherId: null, deathSave: true, conditionKind: 'dying', phase: 'interrupt', addToRollNeeds: 10 - total, saveRollBonus: bonus, deathSaveWindow: true, pausable,
      saveRoll: { natural, total, against: 'dying', death: true } });
    const pending = outs.filter(o => o.result === 'pending' && o.decisionId).map(o => o.decisionId!);
    if (pending.length && pausable) {
      ctx.s.suspended = { kind: 'save', decisionId: pending[0], decisionIds: [...new Set(pending)], turnOwnerId: c.id, saverId: c.id, effectId: '', natural, total, consume: [], queue: [], death: true };
      return true;
    }
    answer = saveAnswerOf(outs);
  }
  settleDeathSave(ctx, c, natural, total, answer);
  return false;
}

/** 0.8.330: the rest of a death saving throw once the failed-save window has answered (`answer`, or nothing). */
function settleDeathSave(ctx: Ctx, c: Combatant, natural0: number, rolled: number, answer: SaveAnswer | null): void {
  let natural = natural0;
  let total = rolled;
  // 0.8.330 (review fixes 2): the answers settle in the save's order (`settleAnswers`); one that changed nothing is
  // handed back.
  const settled = answer ? settleAnswers(ctx, answer, rolled, `the death saving throw`) : { value: 0, reroll: false };
  let addedValue = settled.value;
  if (answer?.succeed) {
    if (answer.succeed.as20) { natural = 20; total = Math.max(total, 20); }
    else total = Math.max(total, 10);
    ctx.note(`${c.name}'s death saving throw ${answer.succeed.as20 ? 'counts as a 20' : 'succeeds'} (${answer.succeed.by})`, 'info');
  } else if (answer?.reroll && settled.reroll) {
    const bonus = rolled - natural0;
    natural = ctx.die(20);
    total = natural + bonus + answer.reroll.bonus;
    ctx.emit({ type: 'RollMade', kind: 'death', combatantId: c.id, expr: `1d20${total - natural >= 0 ? '+' : ''}${total - natural}`, breakdown: [{ label: 'd20 (reroll)', value: natural, type: 'dice' }], natural, value: total, label: `death saving throw (reroll: ${answer.reroll.by})`, dice: [natural] });
    addedValue = bonusOnReroll(ctx, answer, addedValue, total, 'the death saving throw');
  }
  if (addedValue) total += addedValue;
  if (total >= 20) {
    // Phase 3 (healing): RC p.260 — "being able to spend a healing surge … and then the healing surge restores hit
    // points as normal": the ordinary spend (`heal`, from 0; it wakes the hero), so what keys on spending a surge fires
    // and "cannot regain hit points" holds. The spend is the adventurer's option: with nothing it could restore, no change.
    if (c.surges > 0 && !has(c, 'noHealing')) {
      ctx.emit({ type: 'DeathSave', combatantId: c.id, natural, total, result: 'surge', failures: c.status.deathFailures });
      heal(ctx, c, { surge: true, sourceId: null, label: 'death save (20)', allowUnconscious: true });
    } else {
      // 0.8.351 (O-TRAITS, decision 14 — RAW for everyone, no lone-hero rule): with no surge to spend (or no healing
      // allowed) the 20 does nothing, and the event says why so the log can say so.
      ctx.emit({ type: 'DeathSave', combatantId: c.id, natural, total, result: 'nothing', failures: c.status.deathFailures, twentyWasted: c.surges > 0 ? 'cannotHeal' : 'noSurges' });
    }
  } else if (total >= 10) {
    ctx.emit({ type: 'DeathSave', combatantId: c.id, natural, total, result: 'nothing', failures: c.status.deathFailures });
  } else {
    c.status.deathFailures += 1;
    ctx.emit({ type: 'DeathSave', combatantId: c.id, natural, total, result: 'fail', failures: c.status.deathFailures });
    if (c.status.deathFailures >= deathSavesToDie(c)) killCombatant(ctx, c, 'deathSaves', null);
    // 0.8.348 (D-TRAITS, Unnatural Vitality): "if you fail one, you fall unconscious instead of being dazed".
    // 0.8.362 (E2): Fierce Vitality waits for the second failure, Unkillable for none (`consciousDyingFallsOnFailure`).
    else if (!c.status.dyingConscious || consciousDyingFallsOnFailure(c)) consciousDyingFalls(ctx, c, 'deathSave');
    else ctx.note(`${c.name} fails a death saving throw and stays conscious (${c.status.deathFailures} failed)`, 'info');
  }
  // S2b: "if you succeed on a death saving throw", "whenever you fail a death saving throw".
  // 0.8.330: a bonus to the roll (Heroic Effort) does not answer a death save (`failedSaveWindow`); the cards that answer
  // it were offered in the death save's own window, before the failure counted.
  if (!c.status.dead) fireTriggers(ctx, { when: total >= 10 ? 'saveSucceeded' : 'saveFailed', subjectId: c.id, otherId: null, deathSave: true, conditionKind: 'dying', phase: 'reaction', skipAddToRoll: true });
}

/** 0.8.330 (lane pn-damage-interrupts): what the failed-save window's answers did to a save — added to it (Heroic
 *  Effort), rerolled it (the first reroll answered; one per roll), made it succeed. */
interface SaveAnswer { value: number; by: string; reroll?: { bonus: number; by: string }; succeed?: { by: string; as20?: boolean };
  /** 0.8.330 (review fixes 2): each answer's part and cost, for `settleAnswers`. */
  spends?: RollAnswerSpend[] }

function saveAnswerOf(outs: TriggerOutcome[]): SaveAnswer {
  // Review fixes 2: the parts are read the way `settleAnswers` plays them — an automatic success, else a reroll, else a
  // bonus — so a card is counted once (the bonus of "reroll with +2" is the reroll's own).
  const fired = outs.filter(o => o.result === 'fired');
  const adds = fired.filter(o => savePartOf(o) === 'add');
  const rr = fired.find(o => savePartOf(o) === 'reroll');
  const ok = fired.find(o => savePartOf(o) === 'succeed');
  const spends: RollAnswerSpend[] = [];
  for (const o of fired) {
    const part = savePartOf(o);
    if (!part) continue;
    const first = part === 'add' || o === (part === 'reroll' ? rr : ok);
    spends.push({ part: first ? part : 'extra', ownerId: o.ownerId, ...(o.refund ? { refund: o.refund } : {}) });
  }
  return {
    value: adds.reduce((n, o) => n + (o.addToRoll ?? 0), 0), by: adds.map(o => o.trigger.label).join(', '),
    ...(rr?.rerollSave ? { reroll: { bonus: rr.rerollSave.bonus, by: rr.trigger.label } } : {}),
    ...(ok?.autoSave ? { succeed: { by: ok.trigger.label, ...(ok.autoSave.as20 ? { as20: true } : {}) } } : {}),
    ...(spends.length ? { spends } : {}),
  };
}

/**
 * 0.8.330 (review fixes 2): the answers to one failed saving throw, settled in a fixed order. Two seats answering one
 * failure — a hero's Heroic Effort (+4) and an ally's Chauntea's Blessing (reroll +4) — used to combine into a failure:
 * the reroll was always made first (a new die) and the bonus added to it, so a save the +4 alone had made (7 + 4) failed
 * on the new 1, and both cards were spent. Now:
 *  - an automatic success stands, and every other answer is handed back;
 *  - else, when the roll as made plus the bonuses succeeds, that is the result, and the reroll is handed back;
 *  - else the reroll is made; the bonuses count on the new roll only where they turn it into a success (an answer the
 *    seat would give again — the bonus reaches what the new roll still needs), and are handed back otherwise.
 * A reroll beyond the first (one reroll per roll) is handed back. An answer whose other effects landed keeps its cost.
 * Returns the bonus that counts so far (0 when handed back) and whether the reroll is made (`bonusOnReroll` then
 * settles the bonus on the new roll).
 */
function settleAnswers(ctx: Ctx, answer: SaveAnswer, rolled: number, what: string): { value: number; reroll: boolean } {
  const spends = answer.spends ?? [];
  const handBack = (part: RollAnswerSpend['part'][], why: string): void => {
    for (const s of spends) if (part.includes(s.part)) handBackRollAnswer(ctx, s.ownerId, s.refund, why);
  };
  handBack(['extra'], `${what} takes one reroll and one automatic success, and another card already gave it`);
  if (answer.succeed) {
    handBack(['add', 'reroll'], `${what} succeeds (${answer.succeed.by})`);
    return { value: 0, reroll: false };
  }
  if (answer.value > 0 && rolled + answer.value >= 10) {
    if (answer.reroll) handBack(['reroll'], `${what} succeeds with ${answer.by} +${answer.value}`);
    return { value: answer.value, reroll: false };
  }
  return { value: answer.value, reroll: !!answer.reroll };
}

/** 0.8.330 (review fixes 2): the bonuses on a rerolled save — kept where they make the new roll succeed, else handed
 *  back (`settleAnswers`). */
function bonusOnReroll(ctx: Ctx, answer: SaveAnswer, value: number, rerolled: number, what: string): number {
  if (!value) return 0;
  if (rerolled < 10 && rerolled + value >= 10) return value;
  for (const s of answer.spends ?? []) if (s.part === 'add') handBackRollAnswer(ctx, s.ownerId, s.refund, rerolled >= 10 ? `the reroll of ${what} succeeds without it` : `the reroll of ${what} fails even with it`);
  return 0;
}
const answered = (a: SaveAnswer): boolean => a.value > 0 || !!a.reroll || !!a.succeed;

export function rollSave(ctx: Ctx, c: Combatant, effectId: string, extraBonus = 0, endOfTurnSave = false): boolean {
  const inst = c.conditions.find(x => x.id === effectId);
  if (!inst || inst.duration.kind !== 'saveEnds') return false;
  const groupId=inst.duration.saveGroupId;
  const members=groupId?c.conditions.filter(x=>x.duration.kind==='saveEnds' && x.duration.saveGroupId===groupId):[inst];
  // S3 (damage.ongoingSpecial): "it can't make a saving throw against the ongoing damage on that turn" — the
  // next save is skipped and the flag clears.
  if (members.some(x=>x.data?.noSave)) {
    for(const member of members) if(member.data?.noSave) member.data={...member.data,noSave:false};
    ctx.note(`${c.name} cannot save against ${inst.sourceLabel ?? inst.kind} this turn`, 'info');
    return false;
  }
  // Session E: save bonuses scoped to an effect type ("+5 vs charm") match
  // the keywords the effect was applied with (ConditionData.keywords).
  // S2a: the condition's own kind is a keyword too ("+2 to saving throws against being dazed", "…against ongoing
  // damage"), so a save modifier scoped by a condition word matches the effect it names.
  const kws = [...new Set(members.flatMap(x=>[...(x.data?.keywords??[]).map(k=>k.toLowerCase()),x.kind.toLowerCase(),...(x.kind==='ongoing'?damageTypes(x.data?.damageType):[])]))];
  const saveMods=savingThrowBonus(ctx,c,kws,inst.sourceId);
  let bonus = saveMods.bonus + extraBonus + (inst.duration.saveBonus ?? 0);
  // S6 (condition.endOrTransfer): a modifier on the saves against THIS effect ("saving throws made to end the
  // effect take a −2 penalty"; "a −2 penalty to its next saving throw against this effect" is spent by this roll),
  // and "fails its next saving throw against this effect" — the roll is made and fails whatever it shows.
  for(const member of members){
    if(!member.data?.saveMod) continue;
    bonus+=member.data.saveMod;
    if(member.data.saveModOnce) member.data={...member.data,saveMod:undefined,saveModOnce:undefined};
  }
  const forcedFail = members.some(x=>x.data?.failNextSave);
  for(const member of members) if(member.data?.failNextSave) member.data={...member.data,failNextSave:undefined};
  const natural = ctx.die(20);
  const total = natural + bonus;
  const success = total >= 10 && !forcedFail;
  if (forcedFail) ctx.note(`${c.name} automatically fails the saving throw against ${inst.sourceLabel ?? inst.kind}`, 'info');
  ctx.emit({ type: 'RollMade', kind: 'save', combatantId: c.id, expr: `1d20${bonus ? (bonus > 0 ? `+${bonus}` : `${bonus}`) : ''}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }, ...(bonus ? [{ label: 'save bonus', value: bonus, type: 'flat' }] : [])], natural, value: total, label: `save vs ${inst.sourceLabel ?? inst.kind}`, dice: [natural] });
  // 0.8.330 (Heroic Effort — "Trigger: you miss with an attack or fail a saving throw. Effect: +4 racial bonus to the
  // attack roll or the saving throw"; noted on real seated heroes' sheets since 0.8.321): a failed roll opens the
  // window a bonus TO THIS ROLL answers, before the failure lands — the saving-throw twin of the attack roll's stage
  // one. A forced failure ("fails its next saving throw") has nothing to add to.
  if (!success && !forcedFail) {
    const added = failedSaveWindow(ctx, c, inst, members, natural, total, endOfTurnSave, saveMods.consume);
    if (added === 'paused') return false;
    if (answered(added)) return settleSave(ctx, c, effectId, natural, total, added, endOfTurnSave, saveMods.consume);
  }
  return settleSave(ctx, c, effectId, natural, total, null, endOfTurnSave, saveMods.consume, forcedFail);
}

/**
 * 0.8.330: the failed-save window. The saver's own triggers that add to the roll (`then.addToRoll`) and whose bonus
 * reaches what the save still needs answer here (`addToRollNeeds`); nothing else does — the "when you fail a saving
 * throw" reactions answer after the failure lands, as before. An automatic owner (a brain, a seat under automatic
 * reactions) takes it inline; a seat is asked (`offer`), and only an END-OF-TURN save can wait for the answer: the
 * save is parked (`SuspendedCommand 'save'`), and `resumeSave` finishes it and the end of turn. A seat's save made
 * inside another action is not offered (the note says why), as a reroll of such an attack roll is not.
 * Death saving throws open their own (`deathSave`), answered only by the cards that name them.
 * Lane pn-damage-interrupts: a trigger that REROLLS the save (Tymora's Luck, Escape Fate, Chauntea's Blessing on an
 * ally, Thief of Fortune) or makes it SUCCEED (Body over Mind, Savage Comeback) answers here too, under the same rules —
 * and only where its answer can change the failure (`answersFailedSave`).
 * Returns what the inline answers did (`SaveAnswer`), or 'paused'.
 */
function failedSaveWindow(ctx: Ctx, c: Combatant, inst: ConditionInstance, members: ConditionInstance[], natural: number, total: number, endOfTurnSave: boolean, consume: string[]): SaveAnswer | 'paused' {
  if (c.status.dead || c.status.removed) return { value: 0, by: '' };
  const pausable = endOfTurnSave && !ctx.s.suspended && ctx.turnId() != null;
  const outs = fireTriggers(ctx, {
    when: 'saveFailed', subjectId: c.id, otherId: inst.sourceId ?? null, effectId: inst.id, conditionKind: inst.kind,
    conditionKinds: members.map(x => x.kind), effectSourceId: inst.sourceId ?? null, phase: 'interrupt', addToRollNeeds: 10 - total, saveRollBonus: total - natural, pausable,
    // 0.8.330: the keywords of the effect saved against ("a saving throw against a charm or fear effect").
    keywords: [...new Set(members.flatMap(x => x.data?.keywords ?? []))],
    saveRoll: { natural, total, against: inst.sourceLabel ?? inst.kind },
  });
  const pending = outs.filter(o => o.result === 'pending' && o.decisionId).map(o => o.decisionId!);
  if (pending.length && pausable) {
    ctx.s.suspended = {
      kind: 'save', decisionId: pending[0], decisionIds: [...new Set(pending)], turnOwnerId: ctx.turnId()!, saverId: c.id, effectId: inst.id,
      natural, total, consume: [...consume], queue: [],
    };
    return 'paused';
  }
  return saveAnswerOf(outs);
}

/** The rest of a saving throw once its total is final (`added` = what the failed-save window's answers did). */
function settleSave(ctx: Ctx, c: Combatant, effectId: string, natural0: number, rolled0: number, added: SaveAnswer | null, endOfTurnSave: boolean, consume: string[], forcedFail = false): boolean {
  const inst = c.conditions.find(x => x.id === effectId);
  if (!inst || inst.duration.kind !== 'saveEnds') { for (const id of consume) endCondition(ctx, c, id, 'effect'); return false; }
  const groupId = inst.duration.saveGroupId;
  const members = groupId ? c.conditions.filter(x => x.duration.kind === 'saveEnds' && x.duration.saveGroupId === groupId) : [inst];
  let natural = natural0;
  let rolled = rolled0;
  // 0.8.330 (review fixes 2): the answers settle in one order (`settleAnswers`) — an automatic success, else the roll as
  // made with the bonuses, else the reroll — and an answer that changed nothing is handed back.
  const what = `the saving throw against ${inst.sourceLabel ?? inst.kind}`;
  const settled = added ? settleAnswers(ctx, added, rolled0, what) : { value: 0, reroll: false };
  let addedValue = settled.value;
  // 0.8.330 (lane pn-damage-interrupts): a reroll answered in the window rolls a new die — the save's own bonus and the
  // reroll's on it ("Reroll the saving throw with a +2 power bonus") — and that result stands. A save made to succeed
  // rolls nothing more.
  if (added?.reroll && settled.reroll) {
    const saveBonus = rolled0 - natural0;
    natural = ctx.die(20);
    rolled = natural + saveBonus + added.reroll.bonus;
    ctx.emit({ type: 'RollMade', kind: 'save', combatantId: c.id, expr: `1d20${rolled - natural >= 0 ? '+' : ''}${rolled - natural}`, breakdown: [{ label: 'd20 (reroll)', value: natural, type: 'dice' }, ...(saveBonus ? [{ label: 'save bonus', value: saveBonus, type: 'flat' as const }] : []), ...(added.reroll.bonus ? [{ label: added.reroll.by, value: added.reroll.bonus, type: 'flat' as const }] : [])], natural, value: rolled, label: `save vs ${inst.sourceLabel ?? inst.kind} (reroll: ${added.reroll.by})`, dice: [natural] });
    addedValue = bonusOnReroll(ctx, added, addedValue, rolled, what);
  }
  const total = rolled + addedValue;
  let success = !!added?.succeed || (total >= 10 && !forcedFail);
  // 0.8.351 (O-GRAMMAR-C item 3, Inevitable Winter): the marker's source rolls against a successful save; higher fails it.
  if (success && !added?.succeed && saveContested(ctx, c, total, inst.sourceLabel ?? inst.kind)) success = false;
  if (added?.succeed) ctx.note(`${c.name} succeeds on the saving throw against ${inst.sourceLabel ?? inst.kind} (${added.succeed.by})`, 'info');
  if (added && addedValue) {
    // The same die, the bonus named on the roll (as the attack roll's stage one names Heroic Effort).
    const bonus = rolled - natural;
    ctx.emit({ type: 'RollMade', kind: 'save', combatantId: c.id, expr: `1d20${total - natural >= 0 ? '+' : ''}${total - natural}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }, ...(bonus ? [{ label: 'save bonus', value: bonus, type: 'flat' as const }] : []), { label: added.by || 'added to the roll', value: addedValue, type: 'flat' }], natural, value: total, label: `save vs ${inst.sourceLabel ?? inst.kind} (${added.by || 'bonus'} +${addedValue})`, dice: [natural] });
  }
  ctx.emit({ type: 'SaveRolled', combatantId: c.id, effectId, kind: inst.kind, natural, total, success, label: inst.sourceLabel ?? inst.kind });
  for(const id of consume)endCondition(ctx,c,id,'effect');
  if (!success && (inst.kind === 'dominated' || inst.kind === 'stunned' || inst.kind === 'dazed')) { /* the condition simply persists */ }
  const savePayload = { subjectId: c.id, otherId: inst.sourceId ?? null, effectId, conditionKind: inst.kind, conditionKinds:members.map(x=>x.kind), effectSourceId: inst.sourceId ?? null, phase: 'reaction' as const,
    // 0.8.330: the keywords of the effect saved against (`filter.keyword`).
    keywords: [...new Set(members.flatMap(x => x.data?.keywords ?? []))] };
  if (success) {
    for(const member of members) endCondition(ctx,c,member.id,'save');
    // S2b: "when you succeed on a saving throw", "when an enemy saves against an effect bestowed by your fire attack".
    fireTriggers(ctx, { when: 'saveSucceeded', ...savePayload });
  } else {
    // A failed-save stage replaces only this source instance. New instances are
    // not in endTurn's save snapshot, so they cannot save again this same turn.
    const next = inst.duration.onFailedSave;
    if (endOfTurnSave && next?.length && c.conditions.includes(inst)) {
      for(const member of members) endCondition(ctx,c,member.id,'superseded');
      applyEffects(ctx, next, { actorId: inst.sourceId ?? c.id, targetId: c.id, label: inst.sourceLabel ?? 'failed saving throw', keywords:inst.data?.keywords, where: 'effect' });
    }
    // S2b: "if you fail a saving throw", "when an enemy fails a saving throw against an effect caused by your powers".
    // 0.8.330: a bonus to the roll was the window's to offer (`failedSaveWindow`), before the failure landed.
    fireTriggers(ctx, { when: 'saveFailed', ...savePayload, skipAddToRoll: true });
    // 0.8.318 (tracker tJ5w8K3pmwH4uXucoe3B — Specter of Doubt): "Each Failed Saving Throw: …" — what the card
    // grants every time this save fails, the effect staying on. Made by the effect's source, if it can still act,
    // against the creature that failed (its triggering creature too: a stage measured from it is made from its square).
    const each = inst.duration.eachFailedSave;
    const source = inst.sourceId ? ctx.maybe(inst.sourceId) : null;
    if (each?.length && c.conditions.includes(inst) && source && !source.status.dead && !source.status.removed && canAct(source)) {
      applyEffects(ctx, each, { actorId: source.id, targetId: c.id, triggeringId: c.id, label: inst.sourceLabel ?? 'failed saving throw', keywords: inst.data?.keywords, where: 'effect' });
    }
  }
  return success;
}

/**
 * Phase 3 (forced movement, "Catching Yourself"): a saving throw no (save ends) effect asks for — the one a creature
 * forced into hindering terrain makes (PHB p.285). The roll `rollSave` makes: a d20, 10 or better, with the creature's
 * general save bonuses (`savingThrowBonus` with no keyword — its own, its standing and one-use modifiers, a zone's or
 * an aura's), logged as every save is (`RollMade`, `SaveRolled`); `outcome` words the two results for the log in place
 * of a condition's name. No "whenever you succeed on a saving throw" trigger answers it, as none answers Stand Your
 * Ground's save (`addCondition`).
 */
export function rollBareSave(ctx: Ctx, c: Combatant, why: { effectId: string; kind: ConditionKind; label: string; rollLabel: string; outcome: { success: string; failure: string }; sourceId: CombatantId | null }): boolean {
  const saveMods = savingThrowBonus(ctx, c, [], why.sourceId);
  const bonus = saveMods.bonus;
  const natural = ctx.die(20);
  const total = natural + bonus;
  const success = total >= 10;
  ctx.emit({ type: 'RollMade', kind: 'save', combatantId: c.id, expr: `1d20${bonus ? (bonus > 0 ? `+${bonus}` : `${bonus}`) : ''}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }, ...(bonus ? [{ label: 'save bonus', value: bonus, type: 'flat' }] : [])], natural, value: total, label: why.rollLabel, dice: [natural] });
  ctx.emit({ type: 'SaveRolled', combatantId: c.id, effectId: why.effectId, kind: why.kind, natural, total, success, label: why.label, outcome: success ? why.outcome.success : why.outcome.failure });
  for (const id of saveMods.consume) endCondition(ctx, c, id, 'effect');
  return success;
}

export function endTurn(ctx: Ctx, c: Combatant, savesDone: boolean | 'death' = false): void {
  delete c.actions.sharedMoves;
  ctx.s.turnStage = 'end';
  // 1. Saving throws, in application order.
  // 0.8.330 (Heroic Effort): a failed save parked on its saver's window stops the end of turn here; `resumeSave`
  // finishes the saves and comes back with `savesDone`.
  if (!savesDone && ctx.s.options.autoRolls?.saves !== false) {
    // pass69 (companions): the creature that shares this turn has no end of turn
    // of its own, so its (save ends) conditions never came up for a save — a daze,
    // a stun, a slow or an ongoing effect that landed on an animal or a beast held
    // for the rest of the encounter. Its turn ends with its owner's. The owner's
    // saves are rolled first, so the die order is deterministic.
    if (continueEndOfTurnSaves(ctx, [{ id: c.id }, ...companionsSharingTurn(ctx, c).map(oc => ({ id: oc.id }))])) return;
  }
  // RC260: death saving throws are end-of-turn saves, before end-of-turn bonuses expire.
  // 0.8.330 (lane pn-damage-interrupts): a failed death save parked on a seat's window stops the end of turn here too;
  // `resumeSave` settles it and comes back with 'death'.
  if (savesDone !== 'death' && c.status.dying && !c.status.stable && !c.status.dead && deathSave(ctx,c)) return;
  // S6: a save that ended a labelled effect ("affected by shade venom") ends the riders whose clock was that effect.
  checkContingentDurations(ctx);
  // 2. End-of-owner/target-next-turn expiry (armed). S7: an owned creature's clocks expire with its owner's turn.
  const turnIds = turnIdsOf(ctx, c);
  for (const other of ctx.living()) {
    for (const inst of [...other.conditions]) {
      if (turnIds.some(id => endsAtEndOfTurn(inst.duration, id, !!inst.armed, other.id === id))) endCondition(ctx, other, inst.id, 'expired');
    }
  }
  // 3. Unsustained sustain effects owned by this creature end.
  for (const z of [...ctx.s.zones]) {
    if (z.ownerId !== c.id || z.duration.kind !== 'sustain') continue;
    if (z.duration.lastSustainedRound < ctx.s.round && z.createdRound < ctx.s.round) endZone(ctx, z, 'notSustained');
  }
  for (const cj of [...ctx.s.conjurations]) {
    if (cj.ownerId !== c.id) continue;
    if (cj.duration.kind === 'sustain' && cj.duration.lastSustainedRound < ctx.s.round && ctx.s.round > 1) { endConjuration(ctx, cj, 'notSustained'); continue; }
    if (cj.duration.kind === 'untilEndOfOwnerNextTurn' && cj.armed) endConjuration(ctx, cj, 'expired');
  }
  // S7 (summon.summon): a summon given no command this turn acts on its Intrinsic Nature — the owner's effect with
  // the summon as its target ("it shifts 1 square… you are dazed until the end of your next turn").
  for (const oc of ownedCreatures(ctx.s, c.id).filter(x => sharesOwnerParticipation(ctx.s, x))) {
    const info = oc.companion;
    if (!info?.intrinsic?.length || info.commandedRound === ctx.s.round) continue;
    ctx.emit({ type: 'IntrinsicNature', combatantId: oc.id, ownerId: c.id, label: shownCreatureName(oc) });
    applyEffects(ctx, info.intrinsic, { actorId: c.id, targetId: oc.id, label: `${shownCreatureName(oc)}: intrinsic nature`, where: 'trigger' });
  }
  for (const other of ctx.living()) {
    for (const inst of [...other.conditions]) {
      if (inst.duration.kind === 'sustain' && inst.duration.ownerId === c.id && inst.duration.lastSustainedRound < ctx.s.round && (inst.appliedRound ?? 0) < ctx.s.round) endCondition(ctx, other, inst.id, 'notSustained');
    }
  }
  // 0.8.363 (T2 item 5): the owner's zones that act at the end of its turn ("… at the end of your next turn") — before the
  // zone's own clock below ends it on that same turn.
  tickOwnedZones(ctx, c, 'onOwnerEndTurn');
  for (const z of [...ctx.s.zones]) {
    // 0.8.365 (lane Z2): "The zone ends at the end of your turn if you are within the zone" (`endsIfOwnerInside`).
    if (z.ownerId === c.id && z.effects.endsIfOwnerInside && zoneHolds(z, c)) { endZone(ctx, z, 'ownerInside'); continue; }
    if (z.ownerId === c.id && z.duration.kind === 'untilEndOfOwnerNextTurn' && z.armed) endZone(ctx, z, 'expired');
  }
  // 0.8.348 (D-GRAMMAR item 5): the owner's zones that grow at the end of its turn (World in Winter).
  growZonesAtTurnEnd(ctx, c);
  // Zones' end-of-turn effects for the creature standing in them.
  tickZonesAtTurnEnd(ctx, c);
  // pass69: the same for the end-of-turn ticks — the companion's turn ends with
  // its owner's, so the ground it stands on gets its say then.
  for (const oc of companionsSharingTurn(ctx, c)) tickZonesAtTurnEnd(ctx, oc);
  // 0.8.317 (round 2): aloft with nothing holding it up any more — its flight or levitation ended — it falls
  // (altitude.ts; RC p.208, 1d10 per 2 squares, prone).
  for (const x of [c, ...companionsSharingTurn(ctx, c)]) if (!x.status.dead) fallIfUnsupported(ctx, x);
  // 4. endOfTurn triggers.
  fireTriggers(ctx, { when: 'endOfTurn', subjectId: c.id, otherId: null, phase: 'reaction' });
  // Divine Challenge engagement (PHB p.91): "The mark also ends at the end of your turn if you didn't engage the
  // target, meaning you neither attacked it during your turn nor are adjacent to it at the end of your turn."
  // Phase 3 (marks): both halves are read from the turn itself. The attack half is the targets this turn's attacks
  // declared (`attackedThisTurn`) — nothing ever set `engagedMarkedThisTurn`, so a paladin who shot or reached its
  // challenged enemy lost the mark; the adjacency half is the shared footprint- and elevation-aware `adjacent` — the
  // corner-to-corner count missed every square of a Large enemy but its first.
  if (c.passives.features.includes('divineChallengeEngage')) {
    const attacked = c.history.attackedThisTurn ?? [];
    for (const other of ctx.living()) {
      if (other.marks.markedBy === c.id && other.marks.feature === 'divineChallenge') {
        if (!c.history.engagedMarkedThisTurn && !attacked.includes(other.id) && !adjacent(c, other)) endMark(ctx, other, 'not engaged');
      }
    }
  }
  ctx.emit({ type: 'TurnEnded', combatantId: c.id, round: ctx.s.round });
  ctx.s.turnStage = null;
  // 0.8.315 (review round): nothing is mid-attack at the end of a turn with no suspension, so a deferred
  // "after the attack is resolved" clause still queued here belongs to an attack that will never come back.
  // It is swept rather than carried to the end of the encounter.
  if (!ctx.s.suspended && ctx.s.pendingAfterAttack?.length) {
    for (const e of ctx.s.pendingAfterAttack) ctx.note(`${e.label}: the attack it waited on never finished — the clause is dropped`, 'warn');
    delete ctx.s.pendingAfterAttack;
  }
  checkGrabs(ctx);
  checkEncounterEnd(ctx);
  if (ctx.s.phase === 'combat' || ctx.s.phase === 'surprise') advanceTurn(ctx);
}

// ── Encounter end, rests ──────────────────────────────────────────────────


/** Source-marked Sentinel animals disappear; this does not schedule or resolve any pending continuation. */
export function removeExpiredSentinels(ctx: Ctx): void {
  let removed = false;
  for (const animal of Object.values(ctx.s.combatants)) {
    if (animal.companion?.sharedMovement !== 'sentinel-animal' || animal.status.removed) continue;
    const owner = ctx.maybe(animal.ownerId);
    if (animal.hp > 0 && !owner?.status.dead) continue;
    animal.status.removed = true;
    removed = true;
    animal.actions.moveInProgress = null;
    releaseGrabsOf(ctx, animal, 'Sentinel animal disappeared');
    endMarksBy(ctx, animal, 'Sentinel animal disappeared');
    for (const zone of [...ctx.s.zones]) if (zone.ownerId === animal.id) endZone(ctx, zone, 'Sentinel animal disappeared');
    for (const conjuration of [...ctx.s.conjurations]) if (conjuration.ownerId === animal.id) endConjuration(ctx, conjuration, 'Sentinel animal disappeared');
    ctx.emit({ type: 'CombatantRemoved', combatantId: animal.id, reason: animal.hp <= 0 ? 'Sentinel animal reduced to zero hit points' : 'Sentinel owner died' });
  }
  if (removed) checkGrabs(ctx);
}

/** The rooms whose enemy garrison is entirely down and that have not been credited yet. Objects never keep a
 *  room open: a live turret in the corner does not stop a room whose garrison is dead. Shared by the combat
 *  path and the exploration sweep below so the two can never disagree about what "cleared" means. */
function uncreditedClearedRooms(ctx: Ctx): RoomDef[] {
  return ctx.s.battlefield.rooms.filter(r => {
    if (ctx.s.history.thisEncounter.roomsCleared.includes(r.id)) return false;
    const enemies = r.members.map(id => ctx.maybe(id)).filter((m): m is Combatant => !!m && m.side === 'enemy' && m.kind !== 'object');
    return enemies.length > 0 && enemies.every(m => m.status.dead || m.status.removed);
  });
}

/** Lift every ward whose rooms are all credited. Shared, for the same reason. */
function liftClearedWards(ctx: Ctx): void {
  const done = new Set(ctx.s.history.thisEncounter.roomsCleared);
  for (const door of ctx.s.battlefield.doors) {
    if (!door.warded || door.warded.untilCleared.some(id => !done.has(id))) continue;
    const rooms = [...door.warded.untilCleared];
    delete door.warded;
    ctx.emit({ type: 'DoorWardLifted', doorId: door.id, rooms });
  }
}

/**
 * pass69 review (hardening): credit a room whose garrison died OUTSIDE combat.
 *
 * `checkEncounterEnd` only reaches its room-credit block in `combat`/`surprise`, so a garrison killed while
 * the party explores — a host `SetHp`, a hazard tick, an attack on an object, a developer kill — was never
 * credited. Seen live tonight: rooms 4 and 8 dead at hp -50 with `alerted` false, `roomsCleared` stuck at 1,
 * the finale's ward never lifted, and the door reading "not every room is clear". The delve soft-locks.
 *
 * This runs during EXPLORATION only and does exactly three things: credit the rooms, emit their
 * `RoomCleared`, and lift the wards that finishes. It deliberately does NOT emit `EncounterCleared`, run
 * `endOfEncounterCleanup` or touch the phase — none of those belong to a room that fell with nobody fighting,
 * and the combat path still owns all three when a fight ends.
 */
export function creditClearedRoomsOutOfCombat(ctx: Ctx): void {
  if (ctx.s.phase !== 'exploration') return;
  const cleared = uncreditedClearedRooms(ctx);
  if (cleared.length === 0) return;
  for (const r of cleared) {
    r.status = 'cleared';
    // Same stamps the combat path writes, so rounds derive the same everywhere.
    if (r.alertedRound == null) r.alertedRound = Math.max(1, ctx.s.round);
    r.clearedRound = ctx.s.round;
    ctx.s.history.thisEncounter.roomsCleared.push(r.id);
    let roomXp = 0;
    for (const mid of r.members) { const m = ctx.maybe(mid); if (m?.xp) roomXp += m.xp; }
    ctx.emit({ type: 'RoomCleared', roomId: r.id, xp: roomXp, combatantIds: [...r.members] });
  }
  liftClearedWards(ctx);
}

export function checkEncounterEnd(ctx: Ctx): void {
  removeExpiredSentinels(ctx);
  // A terminal response and its outer command must finish before room/encounter cleanup.
  if (ctx.s.deathResponsePending) return;
  if (ctx.s.phase === 'ended' || ctx.s.phase === 'setup') return;
  retireSpentTurrets(ctx);
  const party = ctx.living().filter(c => c.side === 'party' && c.kind !== 'object');
  // A wipe is about the PLAYERS: a standing companion or summon does not
  // keep a delve alive once every hero is down (§3.15 "wipe = no PC
  // conscious"). Parties without a PC (sims, tables of NPCs) count everyone.
  const heroes = party.filter(c => c.kind === 'pc');
  const pool = heroes.length > 0 ? heroes : party;
  // 0.8.348 (D-TRAITS): a revenant dying but conscious (Unnatural Vitality) is still standing — `dyingOut`.
  const conscious = pool.filter(c => !dyingOut(c) && !has(c, 'unconscious'));
  if (pool.length > 0 && conscious.length === 0 && ctx.s.options.autoWipe) { endEncounter(ctx, 'wipe'); return; }
  // Every party member dead (not merely dying) is a wipe regardless.
  // 0.8.351 (V-TABLE-B, plan decision 26): a creature seated away on another floor of a campaign table is out of this
  // floor's board (`removed`) but not out of the fight — a party member up the stairs is no wipe, and foes on another
  // floor keep the encounter open until they are down or the DM ends it.
  const awayAlive = (side: Side): boolean => Object.values(ctx.s.combatants).some(c => c.side === side && c.kind !== 'object' && c.status.away != null && !c.status.dead);
  if (party.length === 0 && (ctx.s.phase === 'combat' || ctx.s.phase === 'surprise') && !awayAlive('party')
    && Object.values(ctx.s.combatants).some(c => c.side === 'party' && c.status.dead)) { endEncounter(ctx, 'wipe'); return; }
  if (ctx.s.phase !== 'combat' && ctx.s.phase !== 'surprise') return;
  const alertedEnemies = ctx.living().filter(c => c.side === 'enemy' && c.status.alerted && !c.stationary);
  if (alertedEnemies.length > 0) return;
  if (awayAlive('enemy')) return;
  // Without an exploration phase, held garrisons keep the encounter open
  // (the host alerts them or ends it).
  const unalerted = ctx.living().filter(c => c.side === 'enemy' && !c.status.alerted && !c.stationary);
  if (unalerted.length > 0 && !ctx.s.options.exploration) return;
  // Cleared: every room whose enemy garrison is down and that has not been credited yet (shared with the
  // exploration sweep above, so the two readings of "cleared" cannot drift apart).
  const cleared = uncreditedClearedRooms(ctx);
  let xp = 0;
  const ids: CombatantId[] = [];
  for (const r of cleared) {
    r.status = 'cleared';
    // A room cleared without ever waking (its garrison shot from outside)
    // still gets a start stamp, so rounds derive the same everywhere.
    if (r.alertedRound == null) r.alertedRound = Math.max(1, ctx.s.round);
    r.clearedRound = ctx.s.round;
    ctx.s.history.thisEncounter.roomsCleared.push(r.id);
    let roomXp = 0;
    for (const mid of r.members) { const m = ctx.maybe(mid); if (m?.xp) roomXp += m.xp; ids.push(mid); }
    xp += roomXp;
    ctx.emit({ type: 'RoomCleared', roomId: r.id, xp: roomXp, combatantIds: [...r.members] });
  }
  // S10 (D1): a warded door whose every room is cleared now opens like any other — the ward is lifted here,
  // once, so the record carries the moment and the seats' door pills stop reading "Warded".
  if (cleared.length > 0) liftClearedWards(ctx);
  if (cleared.length === 0) {
    for (const c of Object.values(ctx.s.combatants)) if (c.side === 'enemy' && c.status.dead && c.xp) xp += c.xp;
  }
  ctx.emit({ type: 'EncounterCleared', xp });
  // End-of-encounter effects expire.
  endOfEncounterCleanup(ctx);
  // 0.8.342: then the rounds after the fight pass — a regeneration still running heals (Enduring Soul between rooms).
  regenerateBetweenFights(ctx);
  const remaining = ctx.living().filter(c => c.side === 'enemy' && !c.status.alerted && !c.stationary);
  // 0.8.353 (lane O-GEN2; WHPqRE6JY5tX1MzHbTER): a delve started with `holdOpenAfterFinale` explores on after its last
  // fight too — the party can look round the room and hand out its loot; the host ends the run.
  if ((remaining.length > 0 || ctx.s.options.holdOpenAfterFinale) && ctx.s.options.exploration) {
    setPhase(ctx, 'cleared', 'room cleared');
    ctx.s.order = [];
    ctx.s.initiative = {};
    ctx.s.turnIndex = -1;
    setPhase(ctx, 'exploration', 'back to exploring');
    // 0.8.353 (lane O-GEN2): the end of the fight is heard too — the patrols its sound reaches come to look.
    patrolsHearFightEnd(ctx);
  } else {
    endEncounter(ctx, 'victory');
  }
}

/**
 * 0.8.330 (WsWmnyiuDTrt46rdx9X6 8a — "in between encounters i'd expect to be able to wild shape and explore
 * in beast form"): a form its own power leaves again (Wild Shape: "You change from your humanoid form into beast form or
 * vice versa", PHB2 p.83) prints no clock — the druid stays in beast form until it uses the power again (or falls
 * unconscious, `sourceDown`). It ended with every room clear and every short rest, as an unclocked stance does, so a
 * druid could never walk the delve in beast form. A toggle form with a printed cap keeps its cap (no `toggle` stamp).
 */
export function keptPastTheFight(inst: ConditionInstance): boolean {
  return inst.kind === 'stance' && inst.data?.form === 'form' && inst.data?.toggle === true && inst.duration.kind === 'stance';
}

/** A rider on a kept form's clock ("while you are in beast form", stamped with the form's shape) stays with it. */
function ridesKeptForm(inst: ConditionInstance, owners: ReadonlySet<CombatantId>): boolean {
  return inst.duration.kind === 'stance' && inst.duration.form === 'form' && owners.has(inst.duration.ownerId);
}

function endOfEncounterCleanup(ctx: Ctx): void {
  // SB1 (Discord): a stance whose printed clock is an EVENT ("This stance ends when you spend a healing
  // surge", Battle Fury Stance) outlasts the room — only the event, an extended rest or its owner ends it — and
  // the riders that ride that stance ride on with it. A stance with no printed clock still ends with the fight.
  const keptStanceOwners = new Set<CombatantId>();
  for (const c of Object.values(ctx.s.combatants)) for (const inst of c.conditions) if (inst.kind === 'stance' && inst.duration.kind === 'untilEvent') keptStanceOwners.add(c.id);
  // 0.8.330 (WsWmnyiuDTrt46rdx9X6 8a): a toggle form (Wild Shape's beast form) and the riders on its clock outlast the
  // fight the same way — its only clock is its own power.
  const keptFormOwners = new Set<CombatantId>();
  for (const c of Object.values(ctx.s.combatants)) if (c.conditions.some(keptPastTheFight)) keptFormOwners.add(c.id);
  for (const c of Object.values(ctx.s.combatants)) {
    for (const inst of [...c.conditions]) {
      if (inst.duration.kind === 'stance' && keptStanceOwners.has(inst.duration.ownerId)) continue;
      if (keptPastTheFight(inst) || ridesKeptForm(inst, keptFormOwners)) continue;
      // Save-ends effects end with the encounter too: out of combat the
      // creature keeps rolling saves at the end of each of its "turns" until
      // one succeeds (PHB p.278), which resolves before anyone moves on —
      // so the engine ends them here rather than freezing exploration on a
      // slowed or dazed hero with nobody to roll for.
      // 0.8.318 (owed round, Harmonious Thunder): a link's `standing` clock is "until the end of the encounter or …".
      if (inst.duration.kind === 'untilEndOfEncounter' || (inst.duration.kind === 'while' && inst.duration.state === 'standing') || inst.duration.kind === 'saveEnds' || inst.duration.kind === 'sustain' || inst.duration.kind === 'stance' || inst.duration.kind === 'untilEndOfOwnerNextTurn' || inst.duration.kind === 'untilStartOfOwnerNextTurn' || inst.duration.kind === 'untilEndOfTargetNextTurn' || inst.duration.kind === 'untilEndOfThisTurn' || inst.kind === 'marked' || inst.kind === 'quarry' || inst.kind === 'curse' || inst.kind === 'oath' || inst.kind === 'shroud' || inst.kind === 'running' || inst.kind === 'charging') {
        endCondition(ctx, c, inst.id, 'encounterEnd');
      }
    }
    c.designations = { quarryOf: null, cursedBy: [], oathOf: null, shroudsBy: [] };
    c.actions.apUsedThisEncounter = false;
    // pass69 (rules fidelity): Second Wind is NOT given back here any more. RC p.248 prints both halves —
    // "only once per encounter, so he or she can take it again after a short or an extended rest" — and this
    // cleanup honoured the first half at a room boundary while encounter POWERS kept waiting for the rest the
    // delve rations (the `shortRest` refresh below, and the doctrine line in ENGINE-SEMANTICS.md). One resource
    // came back free at every room clear and the other did not. They are on one clock now: the short rest.
    // The action point above is untouched — "one action point per encounter" is genuinely per encounter, and
    // the points themselves come back on a milestone or an extended rest, not on this clock.
    c.history.triggersFiredThisEncounter = [];
    delete c.history.noAugmentThisEncounter;
    // 0.8.330 (review fixes 2): the round's and the turn's records end with the fight's last turn. Exploration has no
    // rounds or turns to clear them, so a once-per-round or once-per-turn power used in the fight's last round stayed
    // "used" through the whole stretch of exploring after it (and a once-per-turn trigger's receipt with it).
    c.history.powersUsedThisRound = [];
    c.history.powersUsedThisTurn = [];
    c.history.triggersFiredThisTurn = [];
    c.history.triggersFiredThisRound = [];
    // First Strike's "has not yet acted" starts fresh with the next fight
    // (turnStartedRound stays: it is the delay/ready re-entry guard within a round).
    c.history.actedThisEncounter = false;
  }
  // DeNxP0iGUaXhYs3ohZnr: a delay belongs to ONE initiative order. It must not walk into the next room.
  clearAllDelays(ctx);
  for (const z of [...ctx.s.zones]) endZone(ctx, z, 'encounter ended');
  // S7: the spirit companion "lasts until you fall unconscious or until you dismiss it" — it outlasts the fight
  // (the matrix's open question: the card's clock, not the encounter's).
  for (const cj of [...ctx.s.conjurations]) {
    // The kept spirit starts the next room fresh: the round counter restarts there, so the round it last moved for
    // free must not be one it can collide with (the third review's finding).
    if (cj.companion) { cj.movedFreeRound = null; cj.armed = true; continue; }
    ctx.s.conjurations = ctx.s.conjurations.filter(x => x.id !== cj.id); ctx.emit({ type: 'ConjurationEnded', conjurationId: cj.id, reason: 'encounter ended' });
  }
  // 0.8.367 (lane S): a summoned creature "lasts until the summoner takes a minor action to dismiss it or until the end of
  // the encounter" (RC p.121) — it had stood on into the next room.
  endSummonsWithTheFight(ctx);
}

export function endEncounter(ctx: Ctx, outcome: 'victory' | 'wipe' | 'retreat' | 'manual'): void {
  if (ctx.s.phase === 'ended') return;
  // DeNxP0iGUaXhYs3ohZnr: `endOfEncounterCleanup` runs on the victory path only; a retreat, a wipe or a
  // manual end has to drop the delay too, or the flag walks into the next initiative order.
  clearAllDelays(ctx);
  // 0.8.367 (lane S): the fight's summons end with it, however it ends.
  endSummonsWithTheFight(ctx);
  ctx.s.outcome = outcome;
  setPhase(ctx, 'ended', outcome);
  ctx.emit({ type: 'EncounterEnded', outcome });
}

/**
 * HotFK, "Animal Companion", the same row's third clause: "At the end of a
 * short rest, your animal companion regains all its hit points." No surge is
 * spent for it — the surge price on that row belongs to the two recalls, not
 * to this. A dismissed animal is not here: it comes back through the paid
 * recall instead. The Ranger's beast keeps Martial Power's own rest rules and
 * its own healing surges, so it is not in this family.
 *
 * An extended rest already restores every creature to full hit points, so it
 * needs nothing of its own.
 */
function healPresentAnimalsAtShortRest(ctx: Ctx): void {
  for (const pet of Object.values(ctx.s.combatants)) {
    if (pet.companion?.sharedMovement !== 'sentinel-animal' || pet.status.dead || pet.status.removed) continue;
    if (pet.hp >= pet.maxHp) continue;
    pet.hp = pet.maxHp;
    ctx.note(`${pet.companion.label ?? pet.name} regains all its hit points at the end of the short rest`, 'good');
  }
}

/**
 * HotFK, "Animal Companion", the second way back: "Short or Extended Rest: You
 * lose a healing surge at the end of a rest. Doing so causes your animal
 * companion to appear in the nearest unoccupied space, with full hit points."
 *
 * Only a DISMISSED animal is called back; one already on the board was healed
 * by the clause above instead, for free. The Ranger beast, which falls
 * unconscious rather than disappearing, is not in this family at all. With no
 * surge to spend nothing happens, and the feed says so rather than staying
 * quiet.
 */
function recallDismissedCompanionsAtRest(ctx: Ctx, optedIn?: ReadonlySet<CombatantId> | null): void {
  for (const pet of Object.values(ctx.s.combatants)) {
    if (pet.companion?.sharedMovement !== 'sentinel-animal' || pet.status.dead || !pet.status.removed) continue;
    const owner = pet.ownerId ? ctx.s.combatants[pet.ownerId] : undefined;
    if (!owner || owner.status.dead) continue;
    // pass69 (the party's short rest): when the party was ASKED, the surge is the owner's to refuse. A seat
    // that said no keeps its surge and its animal stays dismissed — the recall is still there for the next
    // rest, and for the `RecallCompanion` minor action. With nobody to ask (`optedIn` absent) the rest recalls
    // as it always has.
    const label = pet.companion.label ?? pet.name;
    // pass69 review: an empty sheet outranks a refusal. "Keeps the healing surge" is a lie when there was
    // none to keep, and that is exactly the seat the default now declines to promise a recall to.
    if (owner.surges <= 0) { ctx.note(`${owner.name} has no healing surge to spend: ${label} does not return from the rest`, 'warn'); continue; }
    if (optedIn && !optedIn.has(owner.id)) { ctx.note(`${owner.name} keeps the healing surge: ${label} stays dismissed`, 'info'); continue; }
    const spot = recallSpot(ctx.s, owner, pet);
    if (!spot) { ctx.note(`no unoccupied space beside ${owner.name}: ${label} does not return from the rest`, 'warn'); continue; }
    owner.surges -= 1;
    pet.status.removed = false;
    pet.status.dying = false;
    pet.pos = { x: spot.x, y: spot.y, elev: owner.pos.elev ?? 0 };
    pet.hp = pet.maxHp;
    ctx.emit({ type: 'CompanionRecalled', combatantId: pet.id, ownerId: owner.id, label, hpAfter: pet.hp, surgeLost: true, via: 'rest' });
    ctx.invalidateTerrain();
    // pass69 (companions): a creature that ARRIVES on the board is standing somewhere — in the hazards and
    // auras of that square, and projecting its own. The companions lane found this live on the MINOR-action
    // recall (a called-back Bear stood beside its owner with Guardian Companion intact and the owner's
    // defences stayed 2 lower, because nothing had re-read who stands inside what since it left) and fixed
    // that path, leaving this one to the rest lane because the rest flow is its own. It is the same line.
    afterPositionChange(ctx, pet, { forced: false });
    // The rest says the recall out loud through the EVENT, not a note: `CompanionRecalled { via: 'rest' }`
    // above is the record and describe.ts renders it ("… calls Ash back at 20 hit points, losing a healing
    // surge (at the end of a rest)."). This lane carried a note of its own while that case was still on the
    // companions branch; now that it has landed, a note here would say the same thing twice. The two
    // REFUSAL notes below stay: no event is emitted for a recall that does not happen.
  }
}

/**
 * pass69 (the party's short rest): the host's standing surge policy, and the number every automatic path
 * takes. It is the delve's own doctrine, not a rule of the game - `hostLoop.restSurgeCommand` has spent one
 * surge value at a time while the hero sat below 80% of maximum hit points since the sim was tuned, and that
 * is what a timeout, a `ResolveDecision` and a brain-run hero still get. The loop mirrors the command's own
 * stopping test exactly, so the two never disagree about how many surges "80%" is.
 */
export function restSurgePolicy(c: Combatant, targetFraction = 0.8): number {
  if (c.status.dead || c.status.removed || c.surges <= 0 || c.surgeValue <= 0) return 0;
  const floor = Math.floor(c.maxHp * targetFraction);
  let hp = c.hp;
  let spent = 0;
  while (spent < c.surges && hp < floor) {
    hp = Math.min(c.maxHp, Math.max(0, hp) + c.surgeValue);
    spent += 1;
  }
  return spent;
}

/** pass69: the most surges worth spending - one past maximum hit points restores nothing, so it is never
 *  offered (RC p.263 lets a character spend "as many healing surges as he or she likes"; the engine only
 *  declines to offer the ones that would do nothing). */
function usefulSurges(c: Combatant): number {
  if (c.surgeValue <= 0) return 0;
  // 0.8.325 (Blood Is Life): a vampire ending the rest above its daily number is healed in full by the rest itself.
  if (vampireTrimsAtRest(c)) return 0;
  const missing = Math.max(0, c.maxHp - Math.max(0, c.hp));
  return Math.min(c.surges, Math.ceil(missing / c.surgeValue));
}

/** pass69: the dismissed Sentinel animal one more surge would bring back (HotFK, "Animal Companion"). An
 *  animal still on the board is healed free by `healPresentAnimalsAtShortRest` and is not in this window;
 *  the Ranger's beast keeps Martial Power's own rest rules and is not in this family at all. */
function dismissedAnimalOf(ctx: Ctx, owner: Combatant): Combatant | null {
  for (const pet of Object.values(ctx.s.combatants)) {
    if (pet.companion?.sharedMovement !== 'sentinel-animal') continue;
    if (pet.ownerId !== owner.id || pet.status.dead || !pet.status.removed) continue;
    return pet;
  }
  return null;
}

/** pass69: the seats the rest asks. A player-controlled party member with a sheet of its own - never a
 *  companion, a summon or an object, and never a brain-run hero (the policy above answers for those). With
 *  `autoPlayerReactions` the engine answers every window itself, which is what the headless sim and every
 *  automated battery run on, so the rest stays exactly the command it was. Sorted by id so the decision ids
 *  a replay mints match the live run's. */
function restSeats(ctx: Ctx): Combatant[] {
  if (ctx.s.options.autoPlayerReactions) return [];
  // A rest taken before the delve starts or after it ends has no host loop watching the window: the host's
  // `nextHostStep` reports `setup`/`ended` before it looks at pending decisions, so a prompt there would
  // never be armed and never time out. Those rests stay the command they were.
  if (ctx.s.phase === 'setup' || ctx.s.phase === 'ended') return [];
  return Object.values(ctx.s.combatants)
    .filter(c => c.side === 'party' && c.kind !== 'object' && !c.ownerId && !c.status.dead && !c.status.removed
      && (c.controller.startsWith('player:') || c.controller === 'host'))
    .sort((a, b) => byCodePoint(a.id, b.id));
}

/**
 * pass69 review (the default's budget): what the delve spends for a seat that says nothing, as a pair the
 * sheet can pay in full.
 *
 * The recall costs ONE healing surge and it is spent first (`finishShortRest`), so the hit-point spend is
 * capped at what is left after reserving it. With no surge to reserve the default does not promise a recall
 * at all: `defaultRecall` is false and the feed says why when the rest runs.
 */
function restDefaultBudget(c: Combatant, maxUseful: number, hasDismissedPet: boolean): { defaultSurges: number; defaultRecall: boolean } {
  const policy = Math.min(maxUseful, restSurgePolicy(c));
  if (!hasDismissedPet) return { defaultSurges: policy, defaultRecall: false };
  if (c.surges < 1) return { defaultSurges: policy, defaultRecall: false };
  return { defaultSurges: Math.min(policy, c.surges - 1), defaultRecall: true };
}

/**
 * pass69 (the party's short rest): the rest as a decision for the table.
 *
 * RC p.263 / PHB p.263: a short rest is about five minutes, cannot be taken in combat, renews encounter
 * powers, and "the character can spend as many healing surges as he or she likes" - which is a PLAYER's
 * choice, and was the host's. Every player-controlled seat is asked how many surges to spend and, when its
 * animal companion is dismissed, whether to spend one more to call it back. The rest itself is parked on
 * `state.suspended` until the last window is answered; then `finishShortRest` spends what the party said,
 * spends the standing policy for the brain-run heroes, and runs the one `shortRest` that renews the
 * encounter powers. Nothing about the rest happens twice.
 *
 * With no seat to ask - the headless sim, a run with `autoPlayerReactions`, a rest outside the delve's own
 * phases - this is the command it always was: `shortRest` immediately, the caller spending surges after.
 */
export function beginShortRest(ctx: Ctx): void {
  const seats = restSeats(ctx);
  // 0.8.351 (O-TRAITS): Blood Is Life's ally surge after the rest (engine/bloodIsLife.ts).
  if (!seats.length) { shortRest(ctx); offerBloodIsLife(ctx); return; }
  const decisionIds: DecisionId[] = [];
  for (const c of seats) {
    const id = ctx.nextId('dc');
    const pet = dismissedAnimalOf(ctx, c);
    const maxUseful = usefulSurges(c);
    const decision: Decision = {
      id, kind: 'restSurges', forId: c.id,
      surges: c.surges, surgeValue: c.surgeValue, hp: c.hp, maxHp: c.maxHp, maxUseful,
      ...(pet ? { recall: { companionId: pet.id, label: pet.companion?.label ?? pet.name } } : {}),
      // pass69 review: the default has to be a budget the sheet can actually pay. `defaultRecall` used to be
      // true whenever an animal was dismissed, while the hit-point spend ran first and could eat every
      // surge, so the advertised recall silently failed (hp 0/40, 3 surges of 10, dismissed animal: the 80%
      // floor spent all three and the animal stayed gone). One surge is RESERVED for the recall, and when
      // there is none to reserve the default says so instead of promising it.
      ...restDefaultBudget(c, maxUseful, !!pet),
      ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}),
      defaultChoice: 'host',
    };
    ctx.s.pendingDecisions.push(decision);
    ctx.emit({ type: 'DecisionOpened', decision });
    decisionIds.push(id);
  }
  ctx.s.suspended = { kind: 'rest', decisionIds, answers: [] };
  ctx.note('The party takes a short rest - each hero says how many healing surges to spend', 'info');
}

/** pass69: one seat's answer, kept on the parked rest. Called by `ChooseRestSurges` and by the default path. */
export function recordRestAnswer(ctx: Ctx, id: CombatantId, surges: number, recall: boolean): void {
  const sus = ctx.s.suspended;
  if (!sus || sus.kind !== 'rest') return;
  if (sus.answers.some(a => a.id === id)) return;
  sus.answers.push({ id, surges, recall });
}

/**
 * pass69: the last window is answered - now the rest happens, once.
 *
 * The surges the seats chose are spent through the same `heal` effect the host's own rest loop used, one
 * surge value at a time, so the feed, the surge counter and the triggers keyed on spending a surge read
 * exactly as they did. Then the brain-run heroes get the standing policy, and `shortRest` renews the
 * encounter powers, clears the encounter-long conditions and does the companions' own rest clauses - with
 * the recall reaching only the owners who said yes.
 */
export function finishShortRest(ctx: Ctx, answers: readonly RestAnswer[]): void {
  // The suspension is released FIRST: nothing below may run under a parked rest, and a default resolution
  // that left it standing would refuse every later command (the pass69 review's P0 on `chooseEffect`).
  ctx.s.suspended = null;
  const optedIn = new Set<CombatantId>();
  for (const a of answers) if (a.recall && ctx.maybe(a.id)) optedIn.add(a.id);
  const bots = Object.values(ctx.s.combatants).filter(c =>
    c.side === 'party' && c.kind !== 'object' && !c.ownerId && c.controller === 'brain'
    && !c.status.dead && !c.status.removed);
  for (const c of bots) optedIn.add(c.id);

  // pass69 review (the default's budget): the REST runs first, recall and all, and the hit points are bought
  // with what is left. This is the order the pre-lane code had — the host dispatched `ShortRest` (which
  // recalled) and only then spent surges through `ApplyEffect` — and it is the order the window advertises:
  // a floor that would eat every surge can no longer cancel a recall the default promised.
  shortRest(ctx, true, optedIn);

  for (const a of answers) {
    const c = ctx.maybe(a.id);
    if (c) spendRestSurges(ctx, c, a.surges);
  }
  // The brain-run heroes take the host's standing policy - the delve's bots used to be spent for by the
  // client after the rest command returned, which a parked rest refuses. Read AFTER the recall, so a bot
  // that just paid for its animal buys one surge value fewer rather than overdrawing.
  for (const c of bots) spendRestSurges(ctx, c, Math.min(usefulSurges(c), restSurgePolicy(c)));
  // 0.8.351 (O-TRAITS): Blood Is Life's ally surge, once the party's own surges are spent (engine/bloodIsLife.ts).
  offerBloodIsLife(ctx);
}

/** pass69: `n` surges spent for hit points, one value at a time, through the same effect the host's rest
 *  loop issued as a command - so a hero who runs out of surges or reaches maximum simply stops. */
function spendRestSurges(ctx: Ctx, c: Combatant, n: number): void {
  for (let i = 0; i < n; i += 1) {
    if (c.surges <= 0 || c.hp >= c.maxHp) break;
    applyEffect(ctx, { kind: 'heal', surge: true, allowUnconscious: true }, { actorId: c.id, targetId: c.id, label: 'rest', where: 'command', attackKind: null });
  }
}

/** 0.8.325 (Blood Is Life): a vampire holding more healing surges than its daily number — the short rest's end trims
 *  the excess and restores every hit point. */
function vampireTrimsAtRest(c: Combatant): boolean {
  return c.passives.features.includes('bloodIsLife') && c.surgesPerDay > 0 && c.surges > c.surgesPerDay;
}

export function shortRest(ctx: Ctx, emitEvent = true, recallOptIn?: ReadonlySet<CombatantId> | null): void {
  for (const c of Object.values(ctx.s.combatants)) {
    if (c.status.dead) continue;
    for (const p of c.powers) if (p.def.usage.kind === 'encounter' || p.def.usage.kind === 'recharge' || p.def.usage.kind === 'rechargeWhenBloodied') { if (p.expended) { p.expended = false; ctx.emit({ type: 'PowerRecharged', combatantId: c.id, powerId: p.def.id, powerName: p.def.name, reason: 'rest' }); } if (p.def.usage.kind === 'encounter' && p.def.usage.uses && !p.def.usage.pool) p.usesLeft = p.def.usage.uses; }
    // Shared use pools refill with the encounter powers. S4 (resource.powerPoints): every pool the
    // combatant was built with refills to its maximum — the psionic power points among them.
    // Recompute encounter budgets without the remaining balance: an extra use
    // granted for this encounter must not become a permanent larger capacity.
    // Multiple powers share the largest declared budget, not its sum; poolMax
    // below also preserves larger capacities supplied by the character build.
    const encounterPools: Record<string, number> = {};
    for (const p of c.powers) if (p.def.usage.kind === 'encounter' && p.def.usage.pool) {
      encounterPools[p.def.usage.pool] = Math.max(encounterPools[p.def.usage.pool] ?? 0, p.def.usage.uses ?? 1);
    }
    for (const [pool, max] of Object.entries(encounterPools)) {
      const pools = c.usage.pools ?? (c.usage.pools = {});
      pools[pool] = max;
    }
    for (const [pool, max] of Object.entries(c.usage.poolMax ?? {})) { const pools = c.usage.pools ?? (c.usage.pools = {}); pools[pool] = Math.max(pools[pool] ?? 0, max); }
    // SB1: a stance on a printed event clock ("ends when you spend a healing surge") rests with the party — the
    // surge the rest spends is what ends it, through the clock's own event.
    const keptStance = c.conditions.some(x => x.kind === 'stance' && x.duration.kind === 'untilEvent');
    // 0.8.330 (WsWmnyiuDTrt46rdx9X6 8a): a toggle form (Wild Shape's beast form) rests with the party too.
    const keptForm = new Set(c.conditions.some(keptPastTheFight) ? [c.id] : []);
    for (const inst of [...c.conditions]) {
      if (inst.kind === 'stance' && inst.duration.kind === 'untilEvent') continue;
      if (keptStance && inst.duration.kind === 'stance') continue;
      if (keptPastTheFight(inst) || ridesKeptForm(inst, keptForm)) continue;
      // 0.8.331: a state held until the next extended rest outlasts a short rest (`extendedRest` ends it).
      if (inst.duration.kind === 'untilExtendedRest') continue;
      // Phase 3 (healing): a dying creature keeps the Dying condition and ITS unconsciousness; a power's ends here.
      if (inst.kind !== 'dying' && !dyingUnconscious(inst) || !c.status.dying) endCondition(ctx, c, inst.id, 'rest');
    }
    if (c.status.dying) {
      // A short rest with a dying ally: they stay dying unless stabilized; RC says rest requires no combat — treat as stabilized.
      c.status.stable = true;
    }
    c.tempHp = 0;
    c.status.deathFailures = 0;
    c.history.secondWindUsed = false;
    restLeaderUses1106(c);
    c.actions.immediateUsedRound = null;
    c.actions.apUsedThisEncounter = false;
    c.marks = { markedBy: null, feature: null, effectId: null };
    c.designations = { quarryOf: null, cursedBy: [], oathOf: null, shroudsBy: [] };
    c.status.grabbing = [];
  }
  // 0.8.325 (Gt4Cjwz1G5IBGKistBng — Blood Is Life): "If you end a short rest with more healing surges than
  // your usual number of healing surges for the day, you lose any healing surges beyond that number but regain all your
  // hit points." The extended rest runs this too (it starts with a short rest) and then refills to the daily number.
  for (const c of Object.values(ctx.s.combatants)) {
    if (c.status.dead || !vampireTrimsAtRest(c)) continue;
    const lost = c.surges - c.surgesPerDay;
    c.surges = c.surgesPerDay;
    const healed = Math.max(0, c.maxHp - c.hp);
    c.hp = c.maxHp;
    ctx.note(`${c.name} ends the rest with ${lost} healing surge${lost === 1 ? '' : 's'} beyond ${c.surgesPerDay} — ${lost === 1 ? 'it is' : 'they are'} lost, and ${c.name} regains all ${healed > 0 ? `${healed} missing ` : ''}hit points (Blood Is Life)`, 'good');
  }
  // DeNxP0iGUaXhYs3ohZnr: no delay survives a rest — there is no initiative order left to rejoin. Every
  // combatant, dead ones included: the loop above skips the dead and `ctx.s.delayed` does not.
  clearAllDelays(ctx);
  for (const z of [...ctx.s.zones]) endZone(ctx, z, 'rest');
  // The rest's own recall runs once, at the end: an extended rest calls this
  // through shortRest with `emitEvent` false and then refills surges, so it
  // does its own recall after that accounting instead.
  if (emitEvent) healPresentAnimalsAtShortRest(ctx);
  if (emitEvent) recallDismissedCompanionsAtRest(ctx, recallOptIn);
  if (emitEvent) ctx.emit({ type: 'Rested', kind: 'short' });
}

export function extendedRest(ctx: Ctx): void {
  shortRest(ctx, false);
  for (const c of Object.values(ctx.s.combatants)) {
    // 0.8.331: the day's held states end with the day (`untilExtendedRest` — Blood Apricot's absorbed surge).
    for (const inst of [...c.conditions]) if (inst.duration.kind === 'untilExtendedRest') endCondition(ctx, c, inst.id, 'rest');
    if (c.status.dead) continue;
    // Update 2 (W1-MAGE): the day's choices are open again (a spellbook's prepared spells).
    clearGroupChoices(c);
    // S4 (item.consumableUsage): a consumable spent is GONE — an extended rest refills the day's powers,
    // not the potion the party drank. Everything else comes back, and a power that counts uses per day
    // ("twice per day", "equal to your Wisdom modifier") is refilled to what it was built with.
    for (const p of c.powers) {
      if (p.def.usage.kind === 'consumable') continue;
      if (p.expended) { p.expended = false; ctx.emit({ type: 'PowerRecharged', combatantId: c.id, powerId: p.def.id, powerName: p.def.name, reason: 'rest' }); }
      const uses = usesAtSetup(p.def, c.abilities);
      if (uses != null) p.usesLeft = uses;
    }
    c.hp = c.maxHp;
    // Only explicitly supplied owned-beast capacity opts monsters into daily surge refill.
    if (c.kind !== 'monster' || (c.ownerId != null && c.companion?.kind === 'beast' && c.surgesPerDay > 0)) {
      c.surges = Math.max(c.surges, c.surgesPerDay);
    }
    if (c.status.dying) wakeUp(ctx, c, 'healed');
    c.status.dying = false; c.status.stable = false;
    c.usage.itemDailiesUsed = 0;
    c.usage.milestones = 0;
    if (c.kind !== 'monster') c.actions.actionPoints = 1;
  }
  ctx.s.milestones = 0;
  // After the surge refill above, so the surge the recall spends is one the
  // rest actually gave back.
  recallDismissedCompanionsAtRest(ctx);
  ctx.emit({ type: 'Rested', kind: 'extended' });
}

export function milestone(ctx: Ctx): void {
  ctx.s.milestones += 1;
  for (const c of Object.values(ctx.s.combatants)) {
    if (c.kind === 'monster' || c.status.dead) continue;
    c.actions.actionPoints += 1;
    c.usage.milestones += 1;
    // 0.8.353 (O-LEADERS2 — Untiring Virtue): a use gained at each milestone.
    milestoneUses1106(ctx, c);
  }
  ctx.emit({ type: 'Milestone', count: ctx.s.milestones });
}

export { canAct, whyCannotAct, removeCondition, removeConditionsOfKind, heal, releaseGrabsOf };
