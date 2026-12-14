/**
 * Movement (§3.9) and opportunity attacks (§3.10): path legality with
 * per-square costs, movement modes, provoke detection, step-by-step
 * execution with OAs resolving mid-move, charge, stand up, exploration
 * moves, and the OA decision flow for table-mode players.
 */

import { zoneTickTables } from '../oGrammarC.js';
import { countProvocation } from './pickRules1106.js';
import type { BasicStandIn, Cell, Combatant, CombatantId, Command, ConditionKind, Decision, Legality, MoveMode, PendingMove, PowerDef, PowerId, SuspendedCommand, Effect, WalkResume, ProvokeAct, ProvokeWhy } from '../types.js';
import { actProvokedIds, provokeActWords } from './provokingActs.js';
import { shiftStepAsMove } from './shiftMoves1106.js';
import { allyOfChoiceWindow } from './provokingActs1106.js';
import { standUpInterrupts, teleportDepartureFails, teleportFailsOnArrival } from './actMoments.js';
import { moveEndInterrupts, teleportArrivalReactions } from './moveEnds.js';
import { Ctx } from './ctx.js';
import { adjacent, chebyshev, checkStep, footprintDistance, keyOf, withinReach, combatantsSee, sameCell, roomAt, sightToSquare, hasLineOfEffect, canOccupy, coverFor, footprintCells, occupiedBy, verticalGap, obscuredAround, obscuredFrom, specialSenseSees } from '../geometry.js';
import { searchReaches } from '../searchReach1106.js';
import { meleeLineOfEffect } from '../meleeLine.js';
import { lightConcealment } from '../lightVision1106.js';
import { canAct, canTakeOpportunityAction, has, hasAgainst, movementState, whyCannotAct, canSee, isDazed, traitActive, dyingOut, hiddenFrom } from '../conditions.js';
import { addCondition, afterPositionChange, auraActive, auraCellsOf, endCondition, fireMoved, resumeEffectWalk, skillRoll, skillBonus, teleportTo, zoneStatesFor } from './effects.js';
import { conditionModifiers, evalPredicate, seesCreature, type EvalContext, selfEval, selfJudgedPredicate } from '../modifiers.js';
import { fireTriggers, quietChargeBy, resolveUsePower } from './triggers.js';
import { withFallParking } from './fallWindow1106.js';
import { resumeAltitudeClimb } from './altitudeClimb1106.js';
import { augmentAffordable, augmentedPower, canPayAction, checkPowerUse, payAugment, refundAugment, spendAction, spendUseOf, usePowerNow } from './attack.js';
import { alertOnMovement, checkEncounterEnd, exploreTick } from './turns.js';
import { actsOnOwnersTurn, companionCommandState, companionOpportunityCommandPreview, normalActionPayer, actsDuringTurn, companionNormalReason } from '../companions.js';
import { summonMoveCommand, noteSummonMoveCommand, summonCommandReason } from './summonRules1212.js';
import { opportunityAllowanceKey } from './opportunity.js';
import { altitudeOf, flySpeedOf } from './altitude.js';
import { haltHighFall } from './falling.js';
import { planFlightAltitude, flightLanded } from './altitudeMove.js';
import { planFlightLegs } from './flightLegs.js';
import { byCodePoint } from '../compare.js';
import { followUpTakers, followUpWindow, provokeFollowUps, sayFollowUpProvoked } from './provokeFollowUps.js';
import { conjurationEyes, oaThroughCells, takerAt } from './conjurationBehaviours.js';
import { shiftDistanceBonus } from './oGrammarBEngine.js';
// 0.8.353 (T-LOE2): the rest of a walk judged again after an interrupt.
import { boardStamp, recheckSteps, sayWalkBlocked, type WalkBlock } from './walkRecheck.js';
import { afterActionResponseRefusal } from './provokeResponseReach.js';
import { beginMoveSeatAsks, walkPassPayload } from './walkSeatAsks.js';
import { runStandUp, teleportDeparturePass, actMomentCanPark } from './actMomentWindows.js';
import { perceptionOf, seesCreatureFromAnyEye } from './conjurationSenses-1106.js';
import { leaveZoneStep } from './oGrammarEEngine.js';
import { zoneMoveEnded1206, zoneRefusesCharge1206, zoneRefusesTeleport1206, zoneStep1206 } from './zoneEngine1206.js';
import { canEndSqueeze } from '../squeezeEnd1106.js';
import { narrowBody } from '../squeezeSpace1110.js';

/** S7: who pays for a creature's move — its owner when it acts on the owner's turn (a summon, the beast). */
function payerOf(ctx: Ctx, mover: Combatant): Combatant {
  return normalActionPayer(ctx.s, mover);
}

/**
 * Phase 3 (PLAYABLE-NOTES-PLAN, opportunity attacks): must a move in progress end here? A mover that can no longer
 * move at all (immobilized, restrained, grabbed) stops — and so does one knocked PRONE mid-move (by the opportunity
 * attack its step provoked, an interrupt, a hazard): a prone creature "can't move from its space, although it can
 * teleport, crawl, or be forced to move" (RC Prone, wording from memory), so a walk, run, shift or fly ends where it
 * fell and only a crawl goes on. Exploration keeps its old rule (planMove lets a prone explorer walk there too).
 */
export function moveMustEnd(ctx: Ctx, mover: Combatant, mode: MoveMode): boolean {
  const ms = movementState(mover);
  return !ms.canMove || (ms.mustCrawl && mode !== 'crawl' && ctx.s.phase !== 'exploration');
}

/** Positive source commandability only. Hearing-only cases await an explicit hearing model. */
function sharedCommandable(ctx: Ctx, owner: Combatant, companion: Combatant): boolean {
  if (companion.ownerId !== owner.id || companion.status.dead || companion.status.removed) return false;
  const command = companionCommandState(ctx.s, companion);
  return command?.mode === 'commanded' && command.ownerId === owner.id;
}

type MoveCommand = Extract<Command, { type: 'Move' | 'Explore' | 'Charge' | 'DragAlly' }>;

export interface MovePlan {
  legal: boolean;
  reasons: string[];
  cost: number;
  /** `altitude` (0.8.348, F-ALT): the height the mover is at once this square is entered — a flight that climbs or dives
   *  on the way (`Move.altitude`). Absent = it keeps the height it has. */
  steps: Array<{ cell: Cell; cost: number; difficult: boolean; hazard: boolean; altitude?: number }>;
  needsDoubleMove: boolean;
  entersHazard: Cell | null;
  provokes: Legality['provokes'];
  /** Squares available for this move action (after mode/condition math). */
  budget: number;
  /** 0.8.367 (lane S): 'minor' — a summon moved by its summoner's minor-action command (summonRules1212.ts). */
  pays: 'standard' | 'move' | 'minor' | 'none' | 'free';
  flying: boolean;
  sharedMove?: { ownerId: CombatantId; credit?: number; eligible: CombatantId[] };
}

/** S5 (move.speedAndModes): a mode's speed granted under a clock — a fly speed rides the `flying` condition's
 *  `data.value`, a climb/swim/burrow/teleport speed the `moveSpeed` condition's. The larger of the sheet's and
 *  the condition's wins. */
function grantedSpeed(c: Combatant, mode: 'fly' | 'climb' | 'swim' | 'burrow' | 'teleport'): number | null {
  let best: number | null = null;
  for (const inst of c.conditions) {
    const v = inst.data?.value;
    if (typeof v !== 'number') continue;
    if ((mode === 'fly' && inst.kind === 'flying') || (inst.kind === 'moveSpeed' && inst.data?.moveMode === mode)) best = Math.max(best ?? 0, v);
  }
  return best;
}

/** Effective speed for a mode. S5: `charging` counts the modifiers scoped to a charge ("+2 power bonus to speed
 *  when you charge"). */
export function speedFor(c: Combatant, mode: MoveMode, opts: { charging?: boolean } = {}): number {
  const ms = movementState(c);
  let base = c.speed;
  const pick = (m: 'fly' | 'swim' | 'climb'): number => Math.max(c.speeds[m] ?? 0, grantedSpeed(c, m) ?? 0) || Math.floor(c.speed / 2);
  if (mode === 'fly') base = pick('fly');
  if (mode === 'swim') base = pick('swim');
  if (mode === 'climb') base = pick('climb');
  if (mode === 'run') base = c.speed + 2;
  if (mode === 'crawl') base = Math.floor(c.speed / 2);
  if (mode === 'squeeze') base = Math.floor(c.speed / 2);
  // Timed speed bonuses/penalties ("+2 power bonus to speed until eont"); slowed still caps at 2.
  for (const m of [...c.modifiers, ...conditionModifiers(c)]) {
    if (m.applies !== 'speed') continue;
    if (m.predicate.kind === 'always' || (opts.charging && m.predicate.kind === 'charging')) base += m.value;
    // 0.8.331 (owed item 6): a speed bonus held to the mover's OWN state — "while you are in beast form", "while you are
    // bloodied", "while you aren't wearing heavy armor" (Primal Predator) — is judged here; it had been counted as
    // automated and never added. Only states of the mover itself are judged (`selfJudgedPredicate`).
    // 0.8.351 (O-GRAMMAR-B item 2): "when you charge or run" (`moveMode`) — the run is this count's mode.
    else if (m.predicate.kind !== 'charging' && selfJudgedPredicate(m.predicate)
      && evalPredicate(m.predicate, { ...selfEval(c, !!opts.charging), running: mode === 'run' }).applies === true) base += m.value;
  }
  // Slowed caps every mode at 2 — and a RUN still adds its 2 on top (Phase 3 decisions): the Rules Compendium's Slowed
  // (wording from memory) says the creature "can't benefit from bonuses to speed, although it can take actions, such as
  // the run action, that allow it to move farther than its speed", so a slowed run moves 4 squares. The PHB's "you can't
  // increase your speed above 2", read without that sentence, capped it at 2; the 4e community plays the Compendium.
  // A slow that lands MID-move is `slowedMidMoveAllowance`'s.
  if (ms.speedCap != null) base = Math.min(base, ms.speedCap + (mode === 'run' ? 2 : 0));
  return Math.max(0, base);
}

/** S5 (move.speedAndModes): the teleport range a power's "teleport up to your speed" uses — a granted teleport
 *  speed, the sheet's, else the walking speed. */
export function teleportRange(c: Combatant): number {
  return grantedSpeed(c, 'teleport') ?? c.speeds.teleport ?? c.speed;
}

function isPlayer(c: Combatant): boolean {
  return c.controller.startsWith('player:') || c.controller === 'host';
}

/** How far a creature threatens for opportunity attacks: adjacent squares
 *  only, unless it has Threatening Reach (RC p.246). */
export function oaReach(c: Combatant): number {
  return c.passives.traits.includes('threateningReach') ? Math.max(1, c.reach) : 1;
}

/**
 * pass69 GAP-4 — how far a charge may stop short of its target.
 *
 * RC p.240: the charger "must end the move in a square from which it can attack the target". With a reach weapon
 * that square is 2 away, not adjacent: closing further throws the reach away and walks into the enemy's own.
 *
 * The reach that matters is the CHARGE ATTACK's, so this reads the power's own melee reach (which is where a
 * longspear's reach lives for a hero: `heroSetup` puts it on the weapon and on the power's area) and takes the
 * larger of that and `Combatant.reach` (which is where a reach MONSTER's lives, `setup.ts:193`).
 *
 * `Combatant.reach` is deliberately NOT raised for heroes to fix this. It is read by flanking
 * (`modifiers.ts:468` and `:472`, both `Math.max(1, reach)`), by grab range (`effects.ts:580`) and by the
 * "within your reach" trigger filter (`triggers.ts:444`) — a longspear extends none of those — so setting it
 * from the wielded weapon would silently change flanking and grabs to buy this one fix. `oaReach` is already
 * correct on its own (adjacent unless Threatening Reach, RC p.246) and is untouched either way.
 */
export function chargeAttackReach(c: Combatant, power: PowerDef | null | undefined): number {
  const own = Math.max(1, c.reach);
  return power && power.area.kind === 'melee' ? Math.max(own, power.area.reach) : own;
}

/** Threatening Reach extends a melee basic attack only for this OA preview/use. */
function opportunityPower(taker: Combatant, mba: PowerDef): PowerDef {
  if (mba.area.kind !== 'melee') return mba;
  const reach = oaReach(taker);
  return reach > mba.area.reach ? { ...mba, area: { ...mba.area, reach } } : mba;
}

/** Why this creature cannot take the OA now. Shared by offer and commit so stale decisions cannot spend or roll. */
export function opportunityAttackReason(ctx: Ctx, taker: Combatant, mover: Combatant, why: ProvokeWhy = 'move', from: Cell = mover.pos, planned = false): string | null {
  if (taker.status.dead || taker.status.removed || mover.status.dead || mover.status.removed) return 'the attacker or target is no longer present';
  if (taker.side === mover.side || taker.id === mover.id) return 'the target is not an enemy';
  if (taker.stationary || taker.kind === 'object') return 'the attacker cannot take opportunity attacks';
  if (ctx.turnId() === taker.id || taker.companion?.sharedMovement && actsDuringTurn(ctx.s, taker, ctx.turnId())) return 'opportunity actions cannot be taken on your own turn';
  if (!canTakeOpportunityAction(taker, mover.id, true)) return `${taker.name} cannot take opportunity attacks`;
  if (taker.actions.oaUsedThisTurnAgainst.includes(opportunityAllowanceKey(ctx.s, mover.id))) return 'opportunity action already used this turn';
  if (!taker.status.alerted) return `${taker.name} is not alerted`;
  // 0.8.351 (O-CONJ-A): the tests that say whether THIS action provokes THIS creature at all (the action's own words, the
  // square it is left from, reach, height, sight) are `threatReason` — the Fire Hawk follow-up asks the same question.
  { const threat = threatReason(ctx, taker, mover, why, from); if (threat) return threat; }
  const mba = resolveUsePower(taker, '$mba');
  // 0.8.331 (lane sight-oa-1003): a walk that is still being PLANNED (`planned`: `planMove`'s provoke preview,
  // `quietWalkRoute`, `walkRouteChoices`) asks about squares the mover has not reached yet — the attack is judged against
  // the mover standing in `from`, the square it would leave. Judged from where it stood, a basic attack out of reach of
  // the start square refused every opportunity attack further along the path, and the preview named nobody. At the
  // walk itself the mover stands in `from` already (a call made after it left keeps the old reading).
  const stood = mover.pos;
  const ahead = planned && (from.x !== stood.x || from.y !== stood.y);
  if (ahead) mover.pos = { ...stood, x: from.x, y: from.y };
  let attack: ReturnType<typeof checkPowerUse> | null;
  let standIns: boolean;
  try {
    // 0.8.351 (O-CONJ-B): made from the guardian's square when that is where the taker threatens from.
    const site = oaSiteOf(ctx, taker, mover, why, from);
    attack = mba ? checkPowerUse(ctx, taker, opportunityPower(taker, mba), { free: true, targetIds: [mover.id], isOpportunityAttack: true, noProvoke: true, ...(site ? { options: { fromCell: site } } : {}) }) : null;
    standIns = !attack?.legal && (opportunitySubstitutes(ctx, taker, mover).length > 0 || provokeResponses(ctx, taker, mover, from).length > 0);
  } finally {
    if (ahead) mover.pos = stood;
  }
  // 0.8.330 (WsWmnyiuDTrt46rdx9X6 #4 — the druid in beast form): when the printed basic attack cannot be made
  // (PHB2 p.83: no weapon power in beast form) the opportunity is still there for a card that stands in for it on an
  // opportunity attack (Grasping Claws, schema 64) or answers the provocation itself (Sudden Bite) — the window offers
  // those, and `takeOpportunityAttack` swings the first stand-in when nothing is named. A druid in beast form used to
  // provoke nothing from anyone.
  if (!attack?.legal && !standIns) {
    return !mba ? 'the attacker has no melee basic attack' : attack?.reasons[0] ?? 'the melee basic attack is not legal';
  }
  const command = companionOpportunityCommandPreview(ctx.s, taker, mover);
  if (command?.mode === 'unresolved') return command.reason;
  if (command?.mode === 'commanded' && !command.legal) return command.reason ?? 'the owner cannot pay the companion command';
  return null;
}

/**
 * 0.8.351 (O-CONJ-A — Fire Hawk): does this action, by its own nature, provoke from `taker` — the action's words ("this
 * movement does not provoke", a quiet charge), the taker's opportunity reach over the square the mover is LEAVING (or
 * standing in, for a ranged or area attack), the height between them, and sight (RC p.246, "Able to See Enemy")? These
 * are the tests of `opportunityAttackReason` that are about the PROVOCATION; the rest (the taker's own turn, its spent
 * opportunity action, dazed, not alerted, no basic attack to make) are about whether the taker can answer it. Kept as one
 * function so the opportunity attack and the "takes any action that can provoke opportunity attacks" trigger never
 * disagree about what provokes. Null = it provokes.
 */
export function threatReason(ctx: Ctx, taker: Combatant, mover: Combatant, why: ProvokeWhy, from: Cell): string | null {
  const own = threatReasonFrom(ctx, taker, mover, why, from);
  if (!own) return null;
  // 0.8.351 (O-CONJ-B — Guardian Archons: "You can make opportunity attacks through each guardian as if you occupied its
  // square"): out of reach or sight from its own square, the taker may still threaten from such a square.
  return oaSiteOf(ctx, taker, mover, why, from) ? null : own;
}

/** 0.8.351 (O-CONJ-B): the conjuration's square an opportunity attack is made from when the taker's own square does not
 *  threaten the mover but one it "occupies" for opportunity attacks does. Null = its own square (or none). */
export function oaSiteOf(ctx: Ctx, taker: Combatant, mover: Combatant, why: ProvokeWhy, from: Cell): Cell | null {
  const cells = oaThroughCells(ctx.s, taker);
  if (!cells.length || !threatReasonFrom(ctx, taker, mover, why, from)) return null;
  return cells.find(cell => !threatReasonFrom(ctx, takerAt(taker, cell), mover, why, from)) ?? null;
}

function threatReasonFrom(ctx: Ctx, taker: Combatant, mover: Combatant, why: ProvokeWhy, from: Cell): string | null {
  if (why === 'move' && mover.conditions.some(x => x.kind === 'noProvokeMove' && (x.data?.vsId == null || x.data.vsId === taker.id))) return 'this movement does not provoke';
  // 0.8.317 (Rhino Strike): the movement of a charge whose attack card says so ("If you're using a shield, the movement
  // during your charge does not provoke opportunity attacks") — judged for the card the charge in progress names.
  if (why === 'move' && mover.actions.chargePending && chargeMovesQuietly(ctx, mover, mover.powers.find(p => p.def.id === mover.actions.chargePending!.powerId)?.def)) return 'this charge\'s movement does not provoke';
  if (footprintDistance(from, mover.sizeCells, taker.pos, taker.sizeCells) > oaReach(taker)) return 'the target is outside opportunity reach';
  // 0.8.317 (round 2): the vertical gap counts the creature's altitude too (a flyer 2 up is out of reach). Review: the
  // gap runs between the two columns (a Large taker's head is a square higher) and against the same reach as the
  // horizontal test, so a threatening-reach taker threatens as far up as it does across.
  if (verticalGap(taker, mover) > oaReach(taker)) return 'the target is outside opportunity reach';
  // 0.8.331: sight is the one predicate (`seesCreature`, below) — blindness, hidden per observer, invisibility, total
  // concealment and the squares a cloud fills, judged at the square the mover LEFT.
  /**
   * RC p.246, Opportunity Attacks, "Able to See Enemy": "You must be able to see the enemy." Being able to see
   * at all (`canSee`, which a blinded creature fails) is not the whole of it — the enemy must be visible FROM
   * where the attacker stands, so a wall, a closed door or a sight-blocking zone between them refuses the
   * opportunity attack as surely as a blindfold. The step-wise site asks about the square the mover LEFT, which
   * is the square the attack would have reached (tracker WllWOhELRMlguqjGtKps: an enemy standing
   * inside a Cloud of Darkness still swung at a drow walking away from it).
   */
  // 0.8.331 (5q7iSrscb83CUyYVhOXR #2): and an enemy outside a Cloud of Darkness does not see the drow standing
  // in it, even from the next square — the centre line between neighbours crosses no square, so `combatantsSee` alone
  // let the opportunity attack through.
  // 0.8.353 (O-CONJ-D): the taker sees from its own square or a square it sees from (Shaped Consciousness's fragment).
  if (!seesCreatureFromAnyEye(ctx.s, ctx.terrain(), taker, { ...mover, pos: { ...mover.pos, x: from.x, y: from.y } })) return 'the attacker cannot see the target';
  /**
   * 0.8.351 (T-LOE — 2SBds7wncleXorNQEah5, "How am I able to attack through the wall here"): and the taker must
   * be able to SWING at the square the mover left — the line of effect every melee attack needs (`targetProblem`'s "a
   * wall is between you", the readied reach's `readyReachSees`: a centre line from some square of the taker's space that
   * crosses no wall and squeezes through no walled diagonal). Sight alone is the corner rule (PHB p.273), and a creature
   * whose corner is the end of a thin wall sees past it to the enemy diagonally beyond (0.8.330); the swing does not
   * cross that wall (0.8.342, ENGINE-SEMANTICS: "each still sees the other past the wall's end, and neither can strike through the wall").
   * Judged on sight alone, the enemy's step away "provoked": the basic attack was refused, and the window opened anyway
   * with the cards that answer a provocation (Combat Agility) — an opportunity attack offered through the wall.
   * 0.8.353 (T-LOE2, plan decision 14): the swing's line of effect is the corner rule too now (`meleeLineOfEffect`,
   * meleeLine.ts — a centre line OR a corner line, the same corner rule as sight): a wall's END can be reached around (the
   * target then has cover), the middle of a wall still stops every line. One judgement for every caller listed there.
   */
  if (!meleeLineOfEffect(ctx.terrain(), taker.pos, taker.sizeCells, from, mover.sizeCells)) return `a wall is between ${taker.name} and ${mover.name}`;
  return null;
}


/** A known-safe route obligation; competing dangers still require adjudication. */
export function rangerProtectiveMove(ctx: Ctx, beast: Combatant, proposed?: { path: Cell[]; mode: MoveMode }): {
  required: boolean; path: Cell[]; mode: 'walk' | 'fly' | 'crawl' | 'shift'; legalPath?: boolean; unresolved?: string;
} {
  const none = { required: false, path: [], mode: 'walk' as const };
  if (beast.companion?.sharedMovement !== 'ranger-beast' || companionCommandState(ctx.s, beast)?.mode !== 'independent' || whyCannotAct(beast) || !actsDuringTurn(ctx.s, beast, ctx.turnId())) return none;
  const owner = ctx.maybe(beast.ownerId);
  if (!owner || owner.status.removed || has(owner, 'removedFromPlay') || withinReach(beast, owner, 1)) return none;
  const ms = movementState(beast);
  if (!ms.canMove) return none;
  const terrain = ctx.terrain();
  const start = { x: beast.pos.x, y: beast.pos.y };
  const adjacentOwner = (cell: Cell): boolean => footprintDistance(cell, beast.sizeCells, owner.pos, owner.sizeCells) <= 1;
  const threatened = (cell: Cell): boolean => ctx.living().some(enemy =>
    enemy.side !== beast.side && !enemy.stationary && enemy.status.alerted && !!resolveUsePower(enemy, '$mba')
    && canTakeOpportunityAction(enemy, beast.id, true)
    && !enemy.actions.oaUsedThisTurnAgainst.includes(opportunityAllowanceKey(ctx.s, beast.id))
    && !beast.conditions.some(x => x.kind === 'noProvokeMove' && (x.data?.vsId == null || x.data.vsId === enemy.id))
    && footprintDistance(cell, beast.sizeCells, enemy.pos, enemy.sizeCells) <= oaReach(enemy)
    && seesCreature(terrain, enemy, { ...beast, pos: { ...beast.pos, ...cell } })
    // 0.8.353 (T-LOE2): the swing's line of effect too, as `threatReasonFrom` asks it.
    && meleeLineOfEffect(terrain, enemy.pos, enemy.sizeCells, cell, beast.sizeCells));
  const progress = beast.actions.moveInProgress?.remaining ?? 0;
  const mode = threatened(start) && ms.canShift && progress === 0 ? 'shift' as const
    : has(beast, 'prone') ? 'crawl' as const : beast.moveMode === 'fly' ? 'fly' as const : 'walk' as const;
  const budget = progress > 0 ? progress : beast.actions.move > 0 ? (mode === 'shift' ? 1 + shiftDistanceBonus(beast) : speedFor(beast, mode)) : 0;
  if (budget <= 0) return none;
  const mayDamage = (effects: Effect[]): boolean => effects.some(e => e.kind === 'damage'
    || e.kind === 'when' && (mayDamage(e.then) || mayDamage(e.else ?? []))
    // pass69 GAP-7: an options choose hides its damage one level down, in the printed branches.
    || e.kind === 'choose' && (mayDamage(e.then) || (e.options ?? []).some(o => mayDamage(o.then))));
  const safeStep = (from: Cell, to: Cell): number | null => {
    if (mode !== 'shift' && threatened(from)) return null;
    const step = checkStep(ctx.s, terrain, beast, from, to, mode === 'fly', true);
    if (!step.ok || step.hazard) return null;
    if (ctx.s.zones.some(z => footprintCells(to, beast.sizeCells).some(cell => z.cells.includes(keyOf(cell)))
      && zoneTickTables(z).some(fx => mayDamage([...(fx.onEnter ?? []), ...(fx.onStartTurn ?? []), ...(fx.onEndTurn ?? [])])))) return null;
    return step.cost;
  };
  const routeFrom = (origin: Cell): { path: Cell[]; cost: number } | null => {
    const nodes = new Map<string, { cell: Cell; cost: number; path: Cell[] }>();
    const open = [{ cell: origin, cost: 0, path: [] as Cell[] }];
    nodes.set(keyOf(origin), open[0]);
    let explored = 0;
    while (open.length && explored++ < 8192) {
      open.sort((a, b) => a.cost - b.cost || a.cell.y - b.cell.y || a.cell.x - b.cell.x);
      const node = open.shift()!;
      if (nodes.get(keyOf(node.cell)) !== node) continue;
      if (adjacentOwner(node.cell)) return node;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const to = { x: node.cell.x + dx, y: node.cell.y + dy };
        const stepCost = safeStep(node.cell, to);
        if (stepCost === null) continue;
        const cost = node.cost + stepCost;
        if (nodes.has(keyOf(to)) && nodes.get(keyOf(to))!.cost <= cost) continue;
        const next = { cell: to, cost, path: [...node.path, to] };
        nodes.set(keyOf(to), next); open.push(next);
      }
    }
    return null;
  };
  const route = routeFrom(start);
  if (!route) return { required: false, path: [], mode, unresolved: 'Ranger protective route needs adjudication: no known-safe path to the owner was established' };
  let spent = 0;
  let from = start;
  const path: Cell[] = [];
  for (const to of route.path) {
    const cost = safeStep(from, to)!;
    if (spent + cost > budget) break;
    spent += cost; path.push(to); from = to;
  }
  let legalPath: boolean | undefined;
  if (proposed) {
    let cost = 0;
    let at = start;
    legalPath = proposed.mode === mode;
    for (const to of proposed.path) {
      if (adjacentOwner(at)) break; // Once adjacent the source permits unrestricted action.
      const stepCost = safeStep(at, to);
      if (stepCost === null) { legalPath = false; break; }
      cost += stepCost; at = to;
    }
    const suffix = legalPath ? routeFrom(at) : null;
    legalPath = !!legalPath && !!suffix && cost + suffix.cost <= route.cost;
  }
  return { required: path.length > 0, path, mode, legalPath };
}

/** Enemies that would get an OA when `mover` leaves `from`. */
function oaTakersFor(ctx: Ctx, mover: Combatant, from: Cell, why: ProvokeWhy = 'move', planned = false): Combatant[] {
  return ctx.living().filter(taker => opportunityAttackReason(ctx, taker, mover, why, from, planned) === null);
}

/**
 * 0.8.366 (fix lane F1 — the verifier's shot 20: Fly offered for a kobold with no fly speed, accepted, moved at walk speed
 * and SPENT ITS STANDARD ACTION): a creature with no fly speed flew at half its speed (the climb / swim rule), so the
 * DM's six-square drag was a double move. At a campaign table the DM's Fly for such a creature is the DM's call (a power,
 * a potion, a rope from the rafters): it is honoured as a move at the creature's own speed, and the log says it has no
 * fly speed of its own. A delve keeps the half-speed rule.
 */
export function tableFlyWithoutSpeed(ctx: Ctx, mover: Combatant, mode: MoveMode): boolean {
  return mode === 'fly' && ctx.s.options.mode === 'table' && ctx.s.phase !== 'exploration' && flySpeedOf(mover) <= 0;
}

export function planMove(ctx: Ctx, mover: Combatant, cmd: MoveCommand, opts: { charge?: boolean } = {}): MovePlan {
  const reasons: string[] = [];
  const mode: MoveMode = cmd.type === 'Move' ? cmd.mode : cmd.type === 'Charge' ? 'walk' : 'walk';
  const path = cmd.path;
  const ms = movementState(mover);
  const exploring = ctx.s.phase === 'exploration';
  const flying = mode === 'fly' || mover.moveMode === 'fly' || (has(mover, 'flying') && mode !== 'walk');
  let pays: MovePlan['pays'] = 'move';
  if (exploring) pays = 'free';
  const empty = (why: string): MovePlan => ({ legal: false, reasons: [why], cost: 0, steps: [], needsDoubleMove: false, entersHazard: null, provokes: [], budget: 0, pays: 'none', flying });
  if (!path.length) return empty('the path is empty');
  if (!exploring && cmd.type === 'Move' && !opts.charge) {
    const protection = rangerProtectiveMove(ctx, mover, { path, mode });
    if (protection.required && !protection.legalPath) return empty('Ranger independent movement must make progress along a known-safe protective route toward its owner');
    if (protection.unresolved) return empty(protection.unresolved);
  }
  const command = companionCommandState(ctx.s, mover);
  const sharedOwner = command?.mode === 'independent' ? null
    : mover.ownerId && mover.companion?.sharedMovement && actsOnOwnersTurn(mover) ? ctx.maybe(mover.ownerId) : mover;
  if (!exploring && command?.mode === 'unresolved') return empty('companion movement commandability unresolved: ' + command.reason);
  const sharedEligible = !exploring && cmd.type === 'Move' && mode !== 'teleport' && !opts.charge && sharedOwner && ctx.turnId() === sharedOwner.id
    ? [sharedOwner.id, ...ctx.living().filter(c => sharedCommandable(ctx, sharedOwner, c)).map(c => c.id)] : [];
  let sharedMove: MovePlan['sharedMove'];

  const cannot = whyCannotAct(mover);
  if (cannot && !exploring) return empty(cannot);
  if (mode === 'teleport') {
    if (!ms.canTeleport) return empty(ms.reason ?? 'cannot teleport');
    if (path.length !== 1) return empty('a teleport names its destination square only');
    const dest = path[0];
    const range = mover.speeds.teleport ?? mover.speed;
    const dist = chebyshev(mover.pos, dest);
    const t0 = ctx.terrain();
    const reasonsT: string[] = [];
    if (dist > range) reasonsT.push(`the destination is ${dist} squares away; teleport range is ${range}`);
    if (!sightToSquare(t0, mover, dest, ctx.s.battlefield.elevation?.[keyOf(dest)] ?? 0)) reasonsT.push('no line of sight to the destination');
    const occ = canOccupy(ctx.s, t0, mover, dest);
    if (!occ.ok) reasonsT.push(occ.reason ?? 'cannot land there');
    let paysT: MovePlan['pays'] = exploring ? 'free' : 'move';
    if (!exploring) {
      const pay = canPayAction(payerOf(ctx, mover), 'move');
      if (!pay.ok) reasonsT.push(pay.why ?? 'no move action left');
      paysT = pay.pays === 'standard' ? 'standard' : pay.pays === 'move' ? 'move' : 'none';
    }
    return { legal: reasonsT.length === 0, reasons: reasonsT, cost: dist, steps: [{ cell: dest, cost: dist, difficult: false, hazard: false }], needsDoubleMove: false, entersHazard: null, provokes: [], budget: range, pays: paysT, flying: false };
  }
  if (!ms.canMove) return empty(ms.reason ?? 'cannot move');
  // 0.8.317 (round 2): up in the air there is no floor to walk on — a creature aloft moves by flying (or teleports).
  // One held up by a levitation with no fly speed of its own moves as its card says, not by the Move command.
  {
    const up = altitudeOf(mover);
    if (up > 0 && !exploring && (mode === 'walk' || mode === 'run' || mode === 'crawl' || mode === 'squeeze' || mode === 'climb' || mode === 'swim' || opts.charge)
      && flySpeedOf(mover) <= 0) {
      return empty(`${mover.name} is ${up} square${up === 1 ? '' : 's'} up and cannot ${opts.charge ? 'charge' : mode} on air — come down first`);
    }
  }
  if (ms.mustCrawl && mode !== 'crawl' && !exploring) return empty(`${mover.name} is prone: crawl or stand up first`);
  if (mode === 'crawl' && !has(mover, 'prone')) return empty('only a prone creature crawls');
  if (mode === 'shift') {
    if (!ms.canShift) return empty(`${mover.name} cannot shift while prone`);
    // 0.8.351 (O-GRAMMAR-B item 2): "when you shift, you can shift 1 extra square" (Moving Perfection) — `shiftDistance`.
    const most = 1 + shiftDistanceBonus(mover);
    if (path.length < 1 || path.length > most) return empty(most === 1 ? 'a shift is exactly one square' : `a shift is up to ${most} squares`);
  }
  const budget = exploring ? Infinity : mode === 'shift' ? 1 + shiftDistanceBonus(mover) : tableFlyWithoutSpeed(ctx, mover, mode) ? speedFor(mover, 'walk') : speedFor(mover, mode);
  const t = ctx.terrain();
  // Squeezing (RC p.??): a Large or bigger creature fits through a gap one
  // size smaller — the path is checked with a footprint one cell narrower.
  // 0.8.354: the narrowed body is one size under the FULL size (a creature already squeezing stands in it: squeezeSpace1110.ts).
  const stepper = mode === 'squeeze' ? narrowBody(mover) : mover;
  const steps: MovePlan['steps'] = [];
  const provokes: Legality['provokes'] = [];
  let cost = 0;
  let cur: Cell = { x: mover.pos.x, y: mover.pos.y };
  let entersHazard: Cell | null = null;
  // Walk each step, validating geometry and occupancy; provoke detection
  // looks at who threatened the square BEFORE the step (PHB p.290: leaving a
  // square adjacent to an enemy provokes wherever the step lands).
  // pass69 (movement GAP-2): the 1-2-1 house rule prices every second diagonal at 2, so the path carries its own
  // running count of diagonals; RAW (the default, and the Proving Grounds setting) ignores it.
  let diagonals = 0;
  // Schema 61 (Thunder Hooves Rage): "one or two enemies' spaces during each of your turns" — the enemies this
  // path crosses, counted against the turn's budget below.
  const crossed = new Set<CombatantId>(mover.history.passedThroughThisTurn ?? []);
  const passThrough = mover.conditions.find(c => c.kind === 'passThroughEnemies');
  for (let i = 0; i < path.length; i++) {
    const to = path[i];
    const last = i === path.length - 1;
    const check = checkStep(ctx.s, t, stepper, cur, to, flying, last && mode !== 'squeeze', mode === 'shift', diagonals);
    if (to.x !== cur.x && to.y !== cur.y) diagonals += 1;
    if (!check.ok) { reasons.push(`step ${i + 1} to (${to.x},${to.y}): ${check.reason}`); break; }
    if (passThrough && !last) {
      const occ = occupiedBy(ctx.s, to, mover.id);
      if (occ && occ.side !== mover.side && !occ.status.dead) {
        crossed.add(occ.id);
        const perTurn = Number(passThrough.data?.perTurn ?? 1);
        if (crossed.size > perTurn) { reasons.push(`step ${i + 1} to (${to.x},${to.y}): ${mover.name} can move through only ${perTurn === 1 ? 'one enemy\'s space' : `${perTurn} enemies' spaces`} this turn`); break; }
      }
    }
    if (opts.charge) {
      // Each square must be closer to the target (checked by planCharge).
    }
    cost += check.cost;
    if (check.hazard && !entersHazard) entersHazard = to;
    steps.push({ cell: to, cost: check.cost, difficult: check.difficult, hazard: check.hazard });
    if (mode !== 'shift' && !exploring) {
      // pass69 GAP-1 (PHB p.290): the destination is irrelevant — "if you move
      // out of a square that is adjacent to an enemy, that enemy can make an
      // opportunity attack against you". Sidestepping around a foe provokes;
      // only a shift (handled above), a teleport and forced movement do not.
      // `oaTakersFor` already requires the taker to have threatened `cur`, and
      // the one-opportunity-action-per-turn cap inside `opportunityAttackReason`
      // keeps a long walk to a single attack.
      for (const e of oaTakersFor(ctx, mover, cur, 'move', true)) {
        if (!provokes.some(p => p.by === e.id)) provokes.push({ by: e.id, why: 'leavesAdjacent', atStep: i });
      }
    }
    cur = to;
  }
  // 0.8.353 (T-ENGINE-MISC, a user's camel): a squeeze's last step was judged as a step THROUGH (an ally's square was
  // fine) and with the narrowed body only, so a Large squeezer ended with its whole space on two monsters. It ends where
  // the narrowed body can end and no creature but a swarm stands under any square of its whole space (squeezeEnd1106.ts).
  if (!reasons.length && mode === 'squeeze' && path.length > 0) {
    const end = canEndSqueeze(ctx.s, t, mover, path[path.length - 1]);
    if (!end.ok) reasons.push(`step ${path.length} to (${path[path.length - 1].x},${path[path.length - 1].y}): ${end.reason}`);
  }
  // 0.8.348 (F-ALT): a flight that ends at a height — the climb or dive rides the steps (altitudeMove.ts).
  if (!reasons.length && cmd.type === 'Move' && cmd.altitudes?.length) cost += planFlightLegs(ctx, mover, cmd.altitudes, mode, steps, reasons);
  else if (!reasons.length && cmd.type === 'Move' && cmd.altitude != null) cost += planFlightAltitude(ctx, mover, cmd.altitude, mode, steps, reasons);
  if (reasons.length) return { legal: false, reasons, cost, steps, needsDoubleMove: false, entersHazard, provokes, budget: budget === Infinity ? 0 : budget, pays, flying };
  if (entersHazard && !(cmd.type === 'Move' && cmd.acceptHazard) && !(cmd.type === 'Explore')) {
    reasons.push(`the path enters hazardous terrain at (${entersHazard.x},${entersHazard.y})`);
  }
  let needsDoubleMove = false;
  if (!exploring) {
    // In-progress move action: continue on the same budget.
    const mip = mover.actions.moveInProgress;
    let inProgress = mip && mip.mode === mode ? mip.remaining : null;
    // Phase 3 (RC Slowed): slowed partway through this move action, only the squares up to 2 in all are left of it —
    // however the move was split between commands.
    const allowance = mip ? slowedMidMoveAllowance(mover, { moved: mip.moved ?? 0, slowedAtStart: mip.slowedAtStart ?? true }) : null;
    if (inProgress != null && allowance != null) inProgress = Math.min(inProgress, allowance);
    if (inProgress != null && cost <= inProgress) {
      pays = 'none';
    } else {
      const payer = payerOf(ctx, mover);
      const credit = sharedEligible.length > 0 ? (payer.actions.sharedMoves ?? []).findIndex(g => g.eligible.includes(mover.id) && !g.used.includes(mover.id)) : -1;
      if (credit >= 0) {
        if (cost > budget) return empty('combining shared move credits in one long path is not supported; split the movement into legal move actions');
        pays = 'none';
        sharedMove = { ownerId: payer.id, credit, eligible: [] };
      } else {
        // 0.8.367 (lane S): a summon whose card prints no move command is moved by its summoner's MINOR action, once a
        // round, and only with line of effect to it (the summoning rules, RC p.121).
        const summonMove = summonMoveCommand(ctx.s, mover);
        if (summonMove?.usedThisRound) reasons.push(`${payer.name} has already given ${mover.name} its move command this round (a minor-action command, once per round)`);
        if (summonMove) { const loe = summonCommandReason(ctx.s, mover); if (loe) reasons.push(loe); }
        const pay = canPayAction(payer, summonMove ? 'minor' : 'move');
        if (!pay.ok) reasons.push(pay.why ?? (summonMove ? 'no minor action left' : 'no move action left'));
        pays = pay.pays === 'standard' ? 'standard' : pay.pays === 'move' ? 'move' : pay.pays === 'minor' ? 'minor' : 'none';
        if (summonMove && cost > budget) reasons.push(`the path costs ${cost} squares; ${mover.name}'s speed is ${budget}`);
        else if (cost > budget) {
          const canDouble = payer.actions.move > 0 && payer.actions.standard > 0;
          if (cost <= budget * 2 && canDouble && mode !== 'shift') {
            needsDoubleMove = true;
            if (!(cmd.type === 'Move' && cmd.allowDoubleMove) && cmd.type !== 'Charge') reasons.push(`the path costs ${cost} squares; speed is ${budget} (a double move needs your standard action)`);
          } else {
            reasons.push(`the path costs ${cost} squares; ${mode === 'shift' ? 'a shift is 1 square' : `speed is ${budget}`}`);
          }
        }
        if ((pays === 'move' || pays === 'standard') && sharedEligible.length > 1) sharedMove = { ownerId: payer.id, eligible: sharedEligible };
      }
    }
  }
  return { legal: reasons.length === 0, reasons, cost, steps, needsDoubleMove, entersHazard, provokes, budget: budget === Infinity ? 0 : budget, pays, flying, ...(sharedMove ? {sharedMove} : {}) };
}

export function moveLegality(ctx: Ctx, mover: Combatant, cmd: MoveCommand): Legality {
  const plan = planMove(ctx, mover, cmd);
  return {
    legal: plan.legal,
    reasons: plan.reasons,
    cost: { action: plan.pays === 'free' ? 'free' : plan.needsDoubleMove ? 'standard' : plan.pays === 'none' ? 'none' : plan.pays, squares: plan.cost },
    provokes: plan.provokes,
    preview: { pathCosts: plan.steps, needsDoubleMove: plan.needsDoubleMove, entersHazard: plan.entersHazard },
  };
}

/** Resolve OAs against `mover` from every eligible enemy. Brain/auto
 *  takers attack at once; table-mode players get a decision (the caller
 *  suspends the move). Returns 'stopped' when an OA ends the move.
 *  0.8.351 (O-CONJ-C): `asked` lists every taker this call dealt with (taken, offered a window, or paused on) so a caller
 *  that parks on the first seat window can come back for the rest (`AttackFrame.provokeQueue`); `onlyIds` narrows the
 *  OPPORTUNITY ATTACKS only (a card's "provokes … from you"), never the Fire Hawk-style follow-ups the act also sets off;
 *  `act` names what a why-'act' provocation was (the seat's window says it). */
export function provokeOpportunityAttacks(ctx: Ctx, mover: Combatant, why: ProvokeWhy, from: Cell | null, onlyIds?: CombatantId[], exceptIds?: CombatantId[], parent?: () => SuspendedCommand, act?: ProvokeAct): { stopped: boolean; pending: Decision | null; paused?: boolean; asked: CombatantId[] } {
  const oaTakers = (from ? oaTakersFor(ctx, mover, from, why) : oaTakersFor(ctx, mover, mover.pos, why)).filter(e => !onlyIds || onlyIds.includes(e.id));
  // 0.8.351 (O-CONJ-A — Fire Hawk): the creatures that answer this provocation with a follow-up only (see walkSteps).
  const followers = followUpTakers(ctx, mover, why, from ?? mover.pos, oaTakers.map(e => e.id));
  const takers = [...oaTakers, ...followers];
  const asked: CombatantId[] = [];
  let stopped = false;
  for (const e of takers) {
    if (exceptIds && exceptIds.includes(e.id)) continue;
    asked.push(e.id);
    const followOnly = followers.includes(e);
    if (followOnly) {
      sayFollowUpProvoked(ctx, e, mover, why, act);
      if (isPlayer(e) && !ctx.s.options.autoPlayerReactions) return { stopped: false, pending: followUpWindow(ctx, e, mover, why, from ?? mover.pos, undefined, act), asked };
      const res = takeOpportunityAttack(ctx, e, mover, parent, why, from ?? mover.pos);
      if (res.paused) return { stopped, pending: null, paused: true, asked };
      if (mover.status.dead || dyingOut(mover) || !canAct(mover)) stopped = true;
      continue;
    }
    // pass69 GAP-1 (PHB p.290): for a move step the taker must have threatened
    // the square the mover LEFT (`oaTakersFor` checked that against `from`);
    // where the step lands does not matter. For ranged/area, anyone adjacent.
    ctx.emit({ type: 'OAProvoked', moverId: mover.id, byId: e.id, why: why === 'move' ? 'leavesAdjacent' : why === 'ranged' ? 'rangedAdjacent' : why === 'area' ? 'areaAdjacent' : 'actAdjacent' });
    // 0.8.353 (T-WARLORD-C): Fearless Rescue's "every opportunity attack you provoke while moving" counts these.
    if (why === 'move') countProvocation(mover);
    if (why === 'act') ctx.note(`${mover.name} ${provokeActWords(act)} — that provokes ${e.name}`, 'info');
    if (isPlayer(e) && !ctx.s.options.autoPlayerReactions) {
      const id = ctx.nextId('dc');
      const command = companionOpportunityCommandPreview(ctx.s, e, mover);
      // Schema 64: the cards that may stand in for the basic attack ride the window; the basic attack stays the default.
      // 0.8.318: so do the cards that answer the provocation itself (Combat Agility).
      const options = [...opportunitySubstitutes(ctx, e, mover), ...provokeResponses(ctx, e, mover, from ?? mover.pos)];
      const decision: Decision = { id, kind: 'opportunityAttack', forId: e.id, againstId: mover.id, provokedBy: why, ...(act ? { provokedAct: act } : {}), ...(command?.mode === 'commanded' ? { commandCost: command.commandCost } : {}), ...(options.length ? { options } : {}), ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'take' };
      ctx.s.pendingDecisions.push(decision);
      ctx.emit({ type: 'DecisionOpened', decision });
      return { stopped: false, pending: decision, asked };
    }
    const res = takeOpportunityAttack(ctx, e, mover, parent, why, from ?? mover.pos);
    if (res.paused) return { stopped, pending: null, paused: true, asked };
    if (res.stopped) stopped = true;
    if (mover.status.dead || dyingOut(mover) || !canAct(mover)) stopped = true;
  }
  return { stopped, pending: null, asked };
}

/**
 * 0.8.351 (O-CONJ-C): an act a `provokes` condition makes provoke (standing up; an attack the rules would not have
 * provoke) — the creatures the conditions name are offered their opportunity attacks, and the follow-up holders
 * (Fire Hawk) theirs. Null when no condition applies. Seats' windows are asked one after another for an act with
 * nothing to park on (standing up): each window still open when this returns resolves on its own.
 */
export function provokeByAct(ctx: Ctx, mover: Combatant, act: ProvokeAct, acts: readonly ProvokeAct[] = [act], targetIds: readonly CombatantId[] = []): { stopped: boolean; asked: CombatantId[] } | null {
  const ids = actProvokedIds(ctx, mover, acts, targetIds);
  if (!ids.length) return null;
  const asked: CombatantId[] = [];
  let stopped = false;
  for (let guard = 0; guard < 32; guard++) {
    const prov = provokeOpportunityAttacks(ctx, mover, 'act', mover.pos, ids, asked, undefined, act);
    asked.push(...prov.asked);
    if (prov.stopped) stopped = true;
    if (!prov.pending || !prov.asked.length) break;
  }
  return { stopped, asked };
}

/**
 * ENGINE_SCHEMA 64 (0.8.295, a user's Fading Strike under Hunter Fighting Style): the cards this creature may
 * swing IN PLACE OF its melee basic attack on an opportunity attack — `PowerDef.basicSubstitute` with `when` 'any' or
 * 'opportunity' ("When making an opportunity attack, you can use this power in place of a melee basic attack";
 * "This power counts as a melee basic attack"). A melee attack card, not spent, its requirement met, within reach;
 * a "Melee or Ranged weapon" card only in its melee form (with a bow in hand Fading Strike is a ranged attack and
 * cannot be the opportunity attack). A seat is offered them beside the basic attack; the brain, an auto-reacting
 * seat and the timeout keep the basic attack.
 */
/**
 * 0.8.295 (schema 64): does this card stand in for the melee basic attack on this occasion — by its own printed
 * sentence (`PowerDef.basicSubstitute`) or by a FEAT the owner carries (`Passives.basicStandIns`: Heavy Blade
 * Opportunity's "an at-will attack that has the weapon keyword" while wielding a heavy blade; a Greater Style feat's
 * associated powers while attacking with the style's weapons)? A feat's scope predicate is judged against the weapon
 * in hand now; a predicate the engine cannot evaluate fails closed.
 */
export function standsInForBasic(ctx: Ctx, c: Combatant, p: PowerDef, when: 'opportunity' | 'charge', target: Combatant | null): boolean {
  // 0.8.322 (C1DqztwQnBZgb5J7AP9n — Hydra Charge): "When charging, you can use this power in place of a
  // melee basic attack" printed on a CLOSE BURST card. The burst is centred on the charger, so the creature charged
  // stands inside it where the charge ends, and the card swings at each enemy in the burst as printed. Only the card's
  // OWN sentence reaches a burst; a feat's stand-in (Heavy Blade Opportunity) still names melee cards alone.
  const burstCharge = when === 'charge' && p.area.kind === 'closeBurst' && p.basicSubstitute?.when === 'charge';
  // 0.8.339 (Boots of the Mighty Charge): a stand-in that admits CLOSE cards too (`closeToo`) reaches a close burst on a
  // charge, as Hydra Charge's own sentence does — the charge ends adjacent, inside the burst.
  const closeStandIn = when === 'charge' && p.area.kind === 'closeBurst' && (c.passives.basicStandIns ?? []).some(si => si.closeToo && (si.when === 'any' || si.when === 'charge'));
  if (p.kind !== 'attack' || !p.attack || (p.area.kind !== 'melee' && !burstCharge && !closeStandIn) || p.basic) return false;
  const own = p.basicSubstitute;
  if (own && own.kind === 'melee' && (own.when === 'any' || own.when === when)) return true;
  if (burstCharge) return false;
  for (const si of c.passives.basicStandIns ?? []) {
    if (si.kind !== 'melee' || (si.when !== 'any' && si.when !== when)) continue;
    if (p.area.kind !== 'melee' && !si.closeToo) continue;
    // 0.8.339: a stand-in that spends an item daily (`spends`) is gone with the use.
    if (si.spends) { const inst = c.powers.find(x => x.def.id === si.spends); if (!inst || inst.expended || (inst.usesLeft != null && inst.usesLeft <= 0)) continue; }
    const named = si.powers?.some(n => n.trim().toLowerCase() === p.name.trim().toLowerCase()) ?? false;
    const usageOk = (!!si.atWill && p.usage.kind === 'atWill') || (!!si.encounter && p.usage.kind === 'encounter');
    const generic = usageOk && (!si.weaponKeyword || p.keywords.some(k => k.toLowerCase() === 'weapon'));
    if (!named && !generic) continue;
    if (si.predicate) {
      const ec: EvalContext = { state: ctx.s, terrain: ctx.terrain(), attacker: c, target, power: p, attackKind: 'melee', weapon: c.weapon ?? null, charging: when === 'charge', isOpportunityAttack: when === 'opportunity', ca: false, flanking: false };
      if (evalPredicate(si.predicate, ec).applies !== true) continue;
    }
    return true;
  }
  return false;
}

/** 0.8.339 (Boots of the Mighty Charge): the item daily a charge with `p` spends — set when the card is admitted ONLY
 *  through a stand-in that costs one (`BasicStandIn.spends`); null when the card charges in its own right or through a
 *  free stand-in. */
export function spendingStandInFor(ctx: Ctx, c: Combatant, p: PowerDef, target: Combatant | null): PowerId | null {
  if (p.basic === 'melee' || p.chargeable === true) return null;
  const own = p.basicSubstitute;
  if (own && own.kind === 'melee' && (own.when === 'any' || own.when === 'charge')) return null;
  const all = c.passives.basicStandIns ?? [];
  if (!all.some(si => si.spends)) return null;
  const withOnly = (list: BasicStandIn[]): boolean => {
    const saved = c.passives.basicStandIns;
    c.passives.basicStandIns = list;
    try { return standsInForBasic(ctx, c, p, 'charge', target); } finally { c.passives.basicStandIns = saved; }
  };
  if (withOnly(all.filter(si => !si.spends))) return null;
  for (const si of all) if (si.spends && withOnly([si])) return si.spends;
  return null;
}

/**
 * 0.8.305 (a user's druid, trackers WllWOhELRMlguqjGtKps + nB5bLpMSgaiqnEA2u7DE): THE CARDS THIS CREATURE MAY
 * SWING AS THE CHARGE ATTACK, judged from the square the charge would END in.
 *
 * RC p.240 (Charge): the charge ends with "a melee basic attack or a bull rush against the target"; PHB p.287 and
 * every "can be used as a melee basic attack" card extend that to a power usable as one. The charge site only ever
 * resolved `$mba`, so a druid in beast form charged and got NOTHING — the melee basic attack is a weapon attack
 * and PHB2 p.83 forbids weapon and implement powers in beast form unless they are beast form powers — while
 * Grasping Claws ("Special: This power can be used as a melee basic attack") sat unused on the bar.
 *
 * The printed melee basic attack comes FIRST when it is legal, so every automatic path (the brain, a command that
 * names no power, an old record) keeps the swing it always made; the stand-ins follow, for the seat to choose
 * from (`Legality.preview.chargeOptions`), exactly as the opportunity-attack window offers its own (schema 64).
 */
export function chargeSubstitutes(ctx: Ctx, c: Combatant, target: Combatant, at?: Cell): Array<{ powerId: PowerId; label: string }> {
  const out: Array<{ powerId: PowerId; label: string }> = [];
  const mba = resolveUsePower(c, '$mba');
  atChargeEnd(c, at, () => {
    if (mba && !chargeAttackRefusal(ctx, c, target, mba)) out.push({ powerId: mba.id, label: mba.name });
    for (const inst of c.powers) {
      const p = inst.def;
      if (mba && p.id === mba.id) continue;
      // Its own printed sentence (`basicSubstitute` 'any' or 'charge'), a feat's stand-in, or the "when charging"
      // Special the compiler lifts into `chargeable` — a melee attack card, never the basic attack itself.
      // 0.8.322 (Hydra Charge): a close burst whose Special names the charge is a charge attack too (see
      // `standsInForBasic`); the charge still ends adjacent to its target, which the burst then catches.
      const stands = standsInForBasic(ctx, c, p, 'charge', target)
        || (p.chargeable === true && p.kind === 'attack' && !!p.attack && (p.area.kind === 'melee' || p.area.kind === 'closeBurst') && !p.basic);
      if (!stands || chargeAttackRefusal(ctx, c, target, p)) continue;
      out.push({ powerId: p.id, label: p.name });
    }
  });
  return out;
}

/** 0.8.305: run `fn` with the charger standing where its charge would end (the legality is judged before the move). */
function atChargeEnd<T>(c: Combatant, at: Cell | null | undefined, fn: () => T): T {
  if (!at) return fn();
  const here = c.pos;
  c.pos = { x: at.x, y: at.y, elev: c.pos.elev };
  try { return fn(); } finally { c.pos = here; }
}

/** 0.8.305: why this card cannot be the charge attack from where the charger stands now — null when it can. */
export function chargeAttackRefusal(ctx: Ctx, c: Combatant, target: Combatant, p: PowerDef): string | null {
  const inst = c.powers.find(x => x.def.id === p.id);
  if (inst?.expended || (inst?.usesLeft != null && inst.usesLeft <= 0)) return `${p.name} is expended`;
  if (p.oncePerRound && c.history.powersUsedThisRound.includes(p.id)) return `${p.name} can be used only once per round`;
  if (!withinReach(c, target, chargeAttackReach(c, p))) return `${target.name} is out of ${p.name}'s reach`;
  const check = checkPowerUse(ctx, c, p, { free: true, targetIds: [target.id], charging: true, noProvoke: true });
  return check.legal ? null : check.reasons[0] ?? `${p.name} cannot be used now`;
}

/**
 * 0.8.317 (Rhino Strike): does a charge whose attack is `card` move without provoking? The card's own
 * `chargeNoProvoke` rider, its `when` judged for the charger now — "If you're using a shield, the movement during your
 * charge does not provoke opportunity attacks" (Rhino Strike), and the unconditional spellings (Bounding Assault,
 * Land Shark Charge, Thunderfury Charge). Read at the charge's legality (its `provokes`) and at every step of its
 * move (`opportunityAttackReason`, through `chargePending`); any other movement is untouched.
 */
export function chargeMovesQuietly(ctx: Ctx, c: Combatant, card: PowerDef | null | undefined, targetId: CombatantId | null = c.actions.chargePending?.targetId ?? null): boolean {
  return chargeQuietSource(ctx, c, card, targetId) !== null;
}

/**
 * 0.8.359 (tracker L5OJ49qVyExG7gEQensG — "charging past a molt of zehir provoked despite Badge of the
 * Berserker"): what makes this charge's movement quiet — the card's name (its own rider, above), or the label of a
 * standing feature of the charger that says so for every charge ("When you charge, your movement made as part of the
 * charge doesn't provoke opportunity attacks": Badge of the Berserker; "When you charge your oath of enmity target…":
 * Dodgy Charge). Such a feature compiles to a `charged` trigger, and that event fires once the charge's attack has
 * been made — after every square of the movement had already provoked. It is read HERE, before the first step, with
 * its filter judged against the charge's target (`quietChargeBy`). Null: nothing does.
 */
export function chargeQuietSource(ctx: Ctx, c: Combatant, card: PowerDef | null | undefined, targetId: CombatantId | null = c.actions.chargePending?.targetId ?? null): string | null {
  const rule = card?.chargeNoProvoke;
  if (card && rule) {
    if (!rule.when) return card.name;
    const ec: EvalContext = { state: ctx.s, terrain: ctx.terrain(), attacker: c, target: null, power: card, attackKind: 'melee', weapon: c.weapon ?? null, charging: true, isOpportunityAttack: false, ca: false, flanking: false };
    if (evalPredicate(rule.when, ec).applies === true) return card.name;
  }
  return quietChargeBy(ctx, c, targetId);
}

/**
 * 0.8.318 (tracker Oewa6G0T6FF1iWSvIv3J — "Combat Agility doesn't trigger on opportunity attacks"): the
 * cards this creature may answer an opportunity-attack window with INSTEAD of the attack — an opportunity-action card
 * whose trigger is the provocation itself (`enemyProvokes`: "An enemy adjacent to you takes an action that provokes an
 * opportunity attack"). They ride the same window as the attack and its stand-ins because they spend the same thing:
 * the one opportunity action a creature has in another creature's turn, so taking either closes the window. `from` is
 * where the provoking enemy stands as it provokes (the square a move is leaving). A filter the window cannot judge
 * leaves the card out rather than offering it on the wrong provocation.
 */
export function provokeResponses(ctx: Ctx, taker: Combatant, mover: Combatant, from: Cell = mover.pos): Array<{ powerId: PowerId; label: string; afterAction?: boolean }> {
  const out: Array<{ powerId: PowerId; label: string; afterAction?: boolean }> = [];
  for (const inst of taker.powers) {
    const p = inst.def;
    const t = p.trigger;
    if (!t || t.when !== 'enemyProvokes' || t.actionCost !== 'opportunity') continue;
    if (inst.expended || (inst.usesLeft != null && inst.usesLeft <= 0)) continue;
    if (p.oncePerRound && taker.history.powersUsedThisRound.includes(p.id)) continue;
    if (mover.side === taker.side) continue;
    const f = t.filter ?? {};
    if (Object.keys(f).some(k => k !== 'adjacent' && k !== 'range' && k !== 'onlyIfMarkedByMe')) continue;
    const d = footprintDistance(from, mover.sizeCells, taker.pos, taker.sizeCells);
    if (f.adjacent && d > 1) continue;
    if (f.range != null && d > f.range) continue;
    if (f.onlyIfMarkedByMe && mover.marks.markedBy !== taker.id) continue;
    out.push({ powerId: p.id, label: p.name, ...(t.afterTriggeringAction ? { afterAction: true } : {}) });
  }
  // 0.8.351 (O-CONJ-A — Fire Hawk): a follow-up the taker holds against this creature rides the same window.
  for (const o of provokeFollowUps(ctx, taker, mover, from)) if (!out.some(x => x.powerId === o.powerId)) out.push(o);
  return out;
}

/** 0.8.318: a provoke response taken from the window — it spends the opportunity action the attack would have, and is
 *  made now, or queued to be made once the provoking action is over (`afterTriggeringAction`, `drainAfterActions`). */
function takeProvokeResponse(ctx: Ctx, taker: Combatant, mover: Combatant, card: PowerDef, parent?: () => SuspendedCommand): { stopped: boolean; paused?: boolean } {
  taker.actions.oaUsedThisTurnAgainst.push(opportunityAllowanceKey(ctx.s, mover.id));
  ctx.emit({ type: 'ActionSpent', combatantId: taker.id, action: 'opportunity', powerId: card.id });
  if (card.trigger?.afterTriggeringAction) {
    (ctx.s.pendingAfterAction ??= []).push({ ownerId: taker.id, powerId: card.id, triggeringId: mover.id, label: card.name });
    ctx.note(`${taker.name} answers with ${card.name} once ${mover.name} completes its action`, 'info');
    return { stopped: false };
  }
  const res = usePowerNow(ctx, taker, card, { free: true, targetIds: [mover.id], triggeringId: mover.id, noProvoke: true, ...(parent ? { parent: parent() } : {}) });
  return res.paused ? { stopped: false, paused: true } : { stopped: false };
}

/**
 * 0.8.318 (Combat Agility): make the provoke responses waiting for their provoking action to finish. Called once the
 * command that carried that action has run with nothing suspended — the move walked to its end (every seat's window
 * answered), the ranged attack resolved — so "after the triggering enemy completes the action" is when this runs. A
 * response whose owner can no longer act, or whose enemy is gone, is said and dropped. One that pauses on a seat's
 * window of its own (the shift's destination) parks the rest until the command that answers it finishes.
 */
export function drainAfterActions(ctx: Ctx): void {
  while (!ctx.s.suspended && ctx.s.pendingAfterAction?.length) {
    const next = ctx.s.pendingAfterAction.shift()!;
    if (!ctx.s.pendingAfterAction.length) delete ctx.s.pendingAfterAction;
    const owner = ctx.maybe(next.ownerId);
    const enemy = ctx.maybe(next.triggeringId);
    const card = owner?.powers.find(p => p.def.id === next.powerId)?.def ?? null;
    if (!owner || !card || owner.status.dead || owner.status.removed || !canAct(owner)) { ctx.note(`${next.label}: ${owner?.name ?? 'its owner'} can no longer act, so it is not made`, 'info'); continue; }
    if (!enemy || enemy.status.dead || enemy.status.removed) { ctx.note(`${next.label}: ${enemy?.name ?? 'the enemy'} is gone, so there is nothing to answer`, 'info'); continue; }
    // 0.8.353 (T-LOE2): a card whose own shift must bring it in reach (Combat Agility) is made only when one of the shift's
    // squares does; otherwise the log says so in the card's terms (provokeResponseReach.ts).
    { const refusal = afterActionResponseRefusal(ctx, owner, card, enemy); if (refusal) { ctx.note(refusal, 'info'); continue; } }
    // 0.8.318: a use with a command behind it may pause, so the seat aims the card's shift itself ("a number of squares
    // equal to your Dexterity modifier … closer to the target") before the attack is rolled; with nobody to ask (auto
    // reactions, a brain) or a window that times out, the engine's pick among the same legal squares stands.
    usePowerNow(ctx, owner, card, { free: true, targetIds: [enemy.id], triggeringId: enemy.id, noProvoke: true, command: { type: 'EndTurn', actorId: owner.id } });
    checkEncounterEnd(ctx);
  }
}

export function opportunitySubstitutes(ctx: Ctx, taker: Combatant, mover: Combatant): Array<{ powerId: PowerId; label: string; augment?: number }> {
  const out: Array<{ powerId: PowerId; label: string; augment?: number }> = [];
  for (const inst of taker.powers) {
    if (inst.expended || (inst.usesLeft != null && inst.usesLeft <= 0)) continue;
    if (inst.def.oncePerRound && taker.history.powersUsedThisRound.includes(inst.def.id)) continue;
    // 0.8.330: the card as printed, then each augment tier whose own Special makes it the stand-in ("When making an
    // opportunity attack, you can use this power in place of a melee basic attack" — Twisted Eye, Ego Crush and Cage
    // of Cowardice at 1 or 2 points), offered when the pool can pay for it.
    const tiers: Array<{ p: PowerDef; augment?: number }> = [{ p: inst.def }];
    for (const a of inst.def.augments ?? []) {
      if (!a.basicSubstitute || !augmentAffordable(taker, inst.def, a.cost)) continue;
      const p = augmentedPower(inst.def, a.cost);
      if (p) tiers.push({ p, augment: a.cost });
    }
    for (const { p, augment } of tiers) {
      if (!standsInForBasic(ctx, taker, p, 'opportunity', mover)) continue;
      if (!withinReach(taker, mover, Math.max(oaReach(taker), p.area.kind === 'melee' ? p.area.reach : 1))) continue;
      // The free-use legality (form, placement, requirement, target): the action economy is the opportunity action's.
      const check = checkPowerUse(ctx, taker, p, { free: true, targetIds: [mover.id], isOpportunityAttack: true, noProvoke: true });
      if (!check.legal) continue;
      out.push({ powerId: p.id, label: augment ? `${p.name} (Augment ${augment})` : p.name, ...(augment ? { augment } : {}) });
    }
  }
  return out;
}

/**
 * 0.8.314 — PHB Fighter, Combat Superiority: "your opportunity attack stops a target's movement". An OA
 * provoked by a RANGED or AREA attack interrupts no movement, so it stops nothing however hard it hits.
 */
export function oaStopsMovement(taker: Combatant, hitAny: boolean, why: ProvokeWhy): boolean {
  return hitAny && why === 'move' && taker.passives.features.includes('combatSuperiority');
}

/**
 * 0.8.314 — the verdict rides the suspended MOVE rather than a return value, because an opportunity attack has
 * two ways to finish: answered on the spot, or parked behind a window of its own (the mover's Shield against
 * the OA) and completed a command later through `resumeAttack`. The second path had no parameter to thread and
 * silently resumed the move as if nothing had hit it.
 */
export function markMoveStoppedByOA(sus: SuspendedCommand | null | undefined): void {
  if (!sus || sus.kind !== 'move') return;
  sus.data = { ...(sus.data ?? {}), stoppedMovement: true };
}

/** Execute one OA (the taker's melee basic attack, or — schema 64 — a card the seat chose in its place) against the mover. */
export function takeOpportunityAttack(ctx: Ctx, taker: Combatant, mover: Combatant, parent?: () => SuspendedCommand, why: ProvokeWhy = 'move', from: Cell = mover.pos, powerId?: PowerId, augment?: number): { stopped: boolean; paused?: boolean } {
  const reason = opportunityAttackReason(ctx, taker, mover, why, from);
  if (reason) {
    // 0.8.351 (O-CONJ-A — Fire Hawk): no opportunity attack here, but a follow-up the provocation unlocks (the window it
    // was offered in, or the brain's and the auto seat's taking of it) — the card named, else the first.
    const follow = provokeFollowUps(ctx, taker, mover, from);
    const pick = powerId ? follow.find(o => o.powerId === powerId) : follow[0];
    const card = pick ? taker.powers.find(p => p.def.id === pick.powerId)?.def : undefined;
    if (card) return takeProvokeResponse(ctx, taker, mover, card, parent);
    ctx.emit({ type: 'OADeclined', attackerId: taker.id, targetId: mover.id }); return { stopped: false };
  }
  // 0.8.318 (Combat Agility): a card that answers the provocation instead of the attack, taken from the same window.
  { const response = powerId && provokeResponses(ctx, taker, mover, from).some(o => o.powerId === powerId) ? taker.powers.find(p => p.def.id === powerId)?.def : null;
    if (response) return takeProvokeResponse(ctx, taker, mover, response, parent); }
  // A chosen stand-in must still be one the window would offer now (the legality check said so a moment ago; a
  // stale choice falls back to the basic attack rather than swinging a card the rules refuse).
  // 0.8.330: a stand-in offered at an augment tier is the card AT that tier, and the tier is paid for here — the
  // opportunity attack is a free use, which `usePowerNow` never charges.
  let offered = powerId ? opportunitySubstitutes(ctx, taker, mover).find(o => o.powerId === powerId && (o.augment ?? 0) === (augment ?? 0)) : undefined;
  // 0.8.330 (beast form): with no card named, a printed basic attack that cannot be made here gives way to the first card
  // that stands in for it (`opportunityAttackReason` let the opportunity stand on that card's strength).
  if (!offered && !powerId) {
    const printedMba = resolveUsePower(taker, '$mba');
    const site0 = oaSiteOf(ctx, taker, mover, why, from);
    const mbaOk = !!printedMba && checkPowerUse(ctx, taker, opportunityPower(taker, printedMba), { free: true, targetIds: [mover.id], isOpportunityAttack: true, noProvoke: true, ...(site0 ? { options: { fromCell: site0 } } : {}) }).legal;
    if (!mbaOk) {
      offered = opportunitySubstitutes(ctx, taker, mover).find(o => !o.augment);
      if (offered) { powerId = offered.powerId; ctx.note(`${taker.name} cannot make its melee basic attack here — ${offered.label} is its opportunity attack`, 'info'); }
      // 0.8.330 (review fixes 2): a taker that threatens only through a card answering the provocation itself (Sudden
      // Bite in beast form, `opportunityAttackReason`) — a lapsed window or a brain takes that card. It used to fall
      // through to the basic attack the rules refuse here, spending the opportunity action on nothing.
      if (!offered) {
        const answer = provokeResponses(ctx, taker, mover, from)[0];
        const card = answer ? taker.powers.find(p => p.def.id === answer.powerId)?.def : undefined;
        if (card) { ctx.note(`${taker.name} cannot make its melee basic attack here — it answers with ${card.name}`, 'info'); return takeProvokeResponse(ctx, taker, mover, card, parent); }
      }
    }
  }
  const printed = offered ? taker.powers.find(p => p.def.id === powerId)?.def ?? null : null;
  const substitute = printed ? augmentedPower(printed, offered?.augment) : null;
  const augmentPaid = printed && substitute && offered?.augment ? offered.augment : 0;
  if (printed && augmentPaid) payAugment(ctx, taker, printed, augmentPaid);
  const mba = substitute ?? resolveUsePower(taker, '$mba');
  if (!mba) { ctx.emit({ type: 'OADeclined', attackerId: taker.id, targetId: mover.id }); return { stopped: false }; }
  const oaMba = opportunityPower(taker, mba);
  const allowanceKey = opportunityAllowanceKey(ctx.s, mover.id);
  const command = companionOpportunityCommandPreview(ctx.s, taker, mover);
  if (command?.mode === 'commanded') {
    const owner = ctx.c(command.commandCost.payerId);
    if (command.commandCost.actionCost === 'immediateInterrupt') spendAction(ctx, owner, 'immediate');
    else {
      owner.actions.oaUsedThisTurnAgainst.push(allowanceKey);
      spendAction(ctx, owner, 'opportunity');
    }
  }
  taker.actions.oaUsedThisTurnAgainst.push(allowanceKey);
  ctx.emit({ type: 'ActionSpent', combatantId: taker.id, action: 'opportunity' });
  // f50b6FAzLoPcBgOxRjCN: `OATaken` and the attack it announces must carry the SAME
  // attackId. They never did — this event minted `oa:<taker>:<mover>` while the attack
  // took the next `atk-N` — so the log's "Opportunity attack: " prefix (logEntries.ts
  // `attackNamePrefix`, ticket mvcMSbNp) never fired and every OA read as an ordinary
  // attack on the monster's own turn, with a loose "takes an opportunity attack" note
  // beside it. Pre-mint the attack's id here and hand it to the use: the counter
  // advances exactly where it did before, so every other id in the stream is unchanged.
  const attackId = oaMba.attack ? ctx.nextId('atk') : `oa:${taker.id}:${mover.id}`;
  ctx.emit({ type: 'OATaken', attackerId: taker.id, targetId: mover.id, attackId });
  // 0.8.330 (Dancing Cobra): "if the target has made an opportunity attack against you during this turn".
  (taker.history.oaAgainstThisTurn ??= []).push(mover.id);
  // S1: inside a top-level flow the opportunity attack may pause for the
  // mover's seat (Shield against the OA); the flow parks itself as the
  // frame's parent and continues when the OA completes.
  // 0.8.351 (O-CONJ-B): through a guardian, the attack is made from its square.
  const site = oaSiteOf(ctx, taker, mover, why, from);
  if (site) ctx.note(`${taker.name} makes the opportunity attack through the conjuration at ${site.x},${site.y}`, 'info');
  const res = usePowerNow(ctx, taker, oaMba, { free: true, targetIds: [mover.id], isOpportunityAttack: true, oaProvokedBy: why, noProvoke: true, ...(oaMba.attack ? { attackId } : {}), ...(parent ? { parent: parent() } : {}), ...(site ? { options: { fromCell: site } } : {}) });
  // 0.8.330 (review fixes 2): the augment a stand-in was taken at is paid before the use; a use the rules refuse is not
  // made, so the power points go back.
  if (!res.ok && !res.paused && printed && augmentPaid) refundAugment(ctx, taker, printed, augmentPaid, res.reason ?? 'the attack could not be made');
  if (res.paused) return { stopped: false, paused: true };
  const stopped = oaStopsMovement(taker, res.hitAny, why);
  // The move this attack interrupted carries the verdict, so whoever resumes it reads the same answer.
  if (stopped) markMoveStoppedByOA(ctx.s.suspended);
  return { stopped };
}

// ── Execution ─────────────────────────────────────────────────────────────

/**
 * Phase 3 (PLAYABLE-NOTES-PLAN, movement pass): the running count of ONE move, for RC Slowed (wording from memory):
 * "If the creature is slowed while it is moving, it stops moving if it has already moved 2 or more squares".
 * `moved` counts the squares entered in this move (a move action split over several `Move` commands keeps one count,
 * on `moveInProgress`); `slowedAtStart` says the mover was already slowed when the move began — its speed of 2 bounded
 * the move when it was planned, so the rule for a slow that lands mid-move does not apply (a slowed creature's double
 * move still walks its 2 + 2).
 */
export interface MoveTally { moved: number; slowedAtStart: boolean }

/** RC Slowed: the squares still open to a mover slowed PARTWAY through this move (0 once it has moved 2), or null
 *  when the rule does not apply — it is not slowed, or it was slowed before the move began. */
export function slowedMidMoveAllowance(mover: Combatant, tally: MoveTally | null | undefined): number | null {
  if (!tally || tally.slowedAtStart || !has(mover, 'slowed')) return null;
  return Math.max(0, 2 - tally.moved);
}

/**
 * Phase 3 (PLAYABLE-NOTES-PLAN, movement pass): what one move tells the shared step machinery (`walkSteps`). The Move
 * command (`executeMove`) and a power's own walk, flight or shift (effects.ts `walkEffectMove`) run their squares
 * through the same loop, so every step provokes from whoever threatened the square it leaves, sets off the leave and
 * shift triggers before the position changes, and ends the move where an attack, a knock-down or a slow ends it —
 * whichever of the two moved the creature. Before this pass a power's walk provoked only from its START square and
 * then landed on its destination, and a power's shift set off no shift trigger at all.
 */
export interface StepWalk {
  /** The mover's mode: a shift sets off the shift triggers and provokes nothing; every other mode provokes. */
  mode: MoveMode;
  /** The move provokes nobody ("this movement doesn't provoke opportunity attacks"). */
  quiet?: boolean;
  /** Creatures whose opportunity attack this move does not provoke ("… doesn't provoke from the target"). */
  exceptIds?: CombatantId[];
  /** 0.8.330 (`NoProvokeAmong`): more such creatures, gathered as the walk goes (the first enemy it moved away from,
   *  the enemies adjacent at its start) and carried across a parked window by the caller. */
  exempt?: CombatantId[];
  /** 0.8.330 (Open the Gate of Battle): the first enemy whose adjacency the walk leaves is not provoked; `firstTaken`
   *  once that enemy is named. */
  exceptFirst?: boolean;
  firstTaken?: boolean;
  /** 0.8.330 (Strike the Avalanche): enemies in this condition ("from prone enemies") are not provoked. */
  exceptCondition?: ConditionKind;
  /** Seat takers already answered in this move: their window is not opened again. */
  decided: Set<string>;
  /** Every creature this move provoked (the `Moved` event's list). */
  provoked: CombatantId[];
  /** Movement cost spent so far. */
  spent: number;
  tally: MoveTally;
  /** The move flies: the mover's `moveMode` becomes 'fly'. */
  flying: boolean;
  /** A power moved the creature: its squares count as `effectMovedSquaresThisTurn`, apart from the walked squares
   *  a fall or a jump's running start reads. */
  byEffect?: boolean;
  /** An opportunity attack that pauses on a window of its own parks the move as its parent. */
  parent?: (stepIndex: number) => SuspendedCommand;
  /** What the seat's opportunity-attack window carries so the move can go on once it is answered (a power's walk,
   *  whose list has no suspension of its own to rebuild it from). */
  park?: (stepIndex: number) => PendingMove;
  /** Nothing can wait on a seat's window (a power's walk where its list cannot pause): the window's own default
   *  answers for the seat, and the attack is taken. */
  noWindows?: boolean;
  /** 0.8.342 (round 2): a readied action the walk's last step set off parked on a window of its own — the move finishes
   *  and leaves that attack parked (`executeMove` does not clear it). */
  readiedParked?: boolean;
  /** 0.8.351 (O-SIGHT-OA): a power's walk that can park: the opportunity attack a step provokes may pause on a window
   *  (the walker's own interrupt, Shield against it) with the walk parked behind it — the attack's parent only (readied
   *  actions keep `parent`, which a power's walk does not set). */
  oaParent?: (stepIndex: number) => SuspendedCommand;
  /** 0.8.351 (O-SIGHT-OA): the walk takes up again after a seat answered an interrupt window one of its own passes
   *  opened — what is already done at its first step (`WalkResume`). Consumed by `walkSteps`. */
  resumeAt?: WalkResume;
  /** 0.8.353 (T-LOE2): the board the walk's squares were last judged against (`boardStamp`); a walk taken up again after
   *  a window starts with '' so its squares are judged again before its first step. Set by `walkSteps` when absent. */
  stamp?: string;
  /** 0.8.353 (T-LOE2): the walk was stopped short because a square ahead closed after an interrupt (walkRecheck.ts). */
  blocked?: WalkBlock;
}

/** How `walkSteps` ended: the move finished or was cut short; a seat's opportunity-attack window opened and the
 *  caller parks the move behind it; or an attack inside the step paused, its parent already carrying the move. */
export type StepsEnd =
  | { kind: 'done'; interrupted: boolean; stoppedByOA: boolean }
  | { kind: 'window'; decision: Decision; stepIndex: number; resumeAt?: WalkResume }
  | { kind: 'paused'; stepIndex: number };

/**
 * 0.8.348 (D-SIGHT; owed since 0.8.318 — "an interrupt on a walked step has no window to open yet", the monster heads
 * `withMoveTiming` left not automated): the immediate-interrupt passes of a walked step. RC p.268: an immediate interrupt
 * "lets you jump in when a certain trigger condition arises, acting before the trigger resolves".
 *   'moved'  — before the first step: the creature's move ("moves", "moves or shifts"), judged where it starts;
 *   'leave'  — before each step that is not a shift: "leaves a square adjacent", "a marked enemy moves" (the step);
 *   'arrive' — as each step lands: "moves adjacent to you" (the rest of the move is what is interrupted).
 * Only immediate interrupts answer (`onlyImmediateInterrupts`). `end` is true when the move must end: an answer stopped
 * it, the mover was moved by it, dropped, cannot act, or is now held, immobilized or out of squares.
 * 0.8.351 (O-SIGHT-OA): a seat that would be asked gets its window (`window`) — the walk parks on it as it parks on a
 * seat's opportunity-attack window, and takes up again once it is answered (`WalkResume`). Only a walk that cannot park
 * (`StepWalk.noWindows`: a power's walk whose list cannot pause) still tells the seat to use it by hand.
 */
function walkInterrupts(ctx: Ctx, mover: Combatant, mode: MoveMode, w: StepWalk, at: Cell, pass: 'moved' | 'leave' | 'arrive', to?: Cell): { end: boolean; window: Decision | null } {
  const stood = { x: mover.pos.x, y: mover.pos.y };
  const tally = w.tally;
  // 0.8.353 (T-LOE2, plan decision 10): a seat that let one of this move's windows go is not asked again (walkSeatAsks.ts).
  const base = { subjectId: mover.id, otherId: null, phase: 'interrupt' as const, onlyImmediateInterrupts: true, ...(w.noWindows ? { noSeatWindow: true } : walkPassPayload(mover)) };
  const outs = pass === 'moved'
    ? fireTriggers(ctx, { ...base, when: 'moved', fromPos: { x: at.x, y: at.y }, moveMode: mode === 'shift' ? 'shift' : mode === 'run' ? 'run' : mover.actions.chargePending ? 'charge' : 'walk' })
    : pass === 'leave'
      // 0.8.351 (O-CONJ-C): the square the step goes into rides the leave pass ("moves away from it" — `filter.stepAway`).
      ? [...fireTriggers(ctx, { ...base, when: 'enemyLeavesAdjacent', fromPos: at, ...(to ? { toPos: { x: to.x, y: to.y } } : {}) }),
        ...(mover.marks.markedBy ? fireTriggers(ctx, { ...base, when: 'markedEnemyMoves', otherId: mover.marks.markedBy, fromPos: at, ...(to ? { toPos: { x: to.x, y: to.y } } : {}) }) : [])]
      : fireTriggers(ctx, { ...base, when: 'enemyMovesAdjacent', fromPos: at });
  const opened = outs.find(o => o.result === 'pending' && o.decisionId);
  const window = opened ? ctx.s.pendingDecisions.find(d => d.id === opened.decisionId) ?? null : null;
  if (!outs.some(o => o.result === 'fired')) return { end: false, window };
  const moved = mover.pos.x !== stood.x || mover.pos.y !== stood.y;
  if (moved) ctx.note(`${mover.name}'s move ends where the interrupt left it`, 'info');
  const end = outs.some(o => o.stopMovement) || moved || mover.status.dead || dyingOut(mover) || !canAct(mover) || moveMustEnd(ctx, mover, mode)
    || slowedMidMoveAllowance(mover, tally) === 0;
  return { end, window };
}

/** The shared step loop (see `StepWalk`): walks `steps` from `startIndex`, mutating `w` as it goes. */
export function walkSteps(ctx: Ctx, mover: Combatant, steps: MovePlan['steps'], startIndex: number, w: StepWalk): StepsEnd {
  const mode = w.mode;
  const exploring = ctx.s.phase === 'exploration';
  let interrupted = false;
  let stoppedByOA = false;
  // RC Slowed: a slow that lands partway through the move ends it once 2 squares are behind the mover.
  const slowedOut = (): boolean => slowedMidMoveAllowance(mover, w.tally) === 0;
  // 0.8.317 (round 2, review): the enemy whose square the mover is in (a `passThroughEnemies` crossing), so the step
  // OUT of it can fire "you move out of a square occupied by an enemy" (Tumbling Trample). A move resumed mid-crossing
  // (an opportunity attack paused it) finds it where it stands.
  const occupantEnemy = (at: Cell): Combatant | null => { const occ = occupiedBy(ctx.s, at, mover.id); return occ && occ.side !== mover.side && !occ.status.dead ? occ : null; };
  // 0.8.342 (Pitted Flowstone): a shift under `shiftThroughEnemies` crosses enemies' spaces the same way.
  const crossesEnemies = has(mover, 'passThroughEnemies') || (mode === 'shift' && traitActive(mover, 'shiftThroughEnemies'));
  // What a crossing tells "when you enter its space by shifting" (the walk's own mode).
  const crossMode = mode === 'shift' ? 'shift' as const : mode === 'run' ? 'run' as const : 'walk' as const;
  // 0.8.342 (round 2): a walk never starts in an enemy's space, so one found there is a crossing resumed after a window
  // (an opportunity attack's, or the crossing offer's own — a power's resumed walk starts its steps again from 0).
  let leaving: Combatant | null = crossesEnemies ? occupantEnemy(mover.pos) : null;
  /** 0.8.342 (round 2): the seat's window an enemy crossing opened (Pitted Flowstone's acid) — a power's walk that can
   *  park (`park`) holds on the enemy's square until it is answered. */
  let crossingWindow: Decision | null = null;
  // 0.8.351 (O-SIGHT-OA): a seat's interrupt window one of the passes below opened — the walk parks on it (a power's walk
  // carries the parked state on the window itself, `pending`; the Move command is parked by `executeMove`).
  const parkOn = (d: Decision, next: number, resumeAt: WalkResume): StepsEnd => {
    if (w.park && d.kind === 'reaction' && !d.pending) {
      const pend = w.park(next);
      if (pend.walk) pend.walk.resumeAt = resumeAt;
      d.pending = pend;
    }
    return { kind: 'window', decision: d, stepIndex: next, resumeAt };
  };
  // What is already done at the step the walk resumes from (`StepWalk.resumeAt`), taken once.
  const resume = w.resumeAt ?? null;
  w.resumeAt = undefined;
  const asked = (i: number, pass: 'moved' | 'leave'): boolean => !!resume && i === startIndex && (resume.pass === 'leave' || resume.pass === pass);
  /** The step that landed (`next` is the index of the step after it): the reactions to the landing, the readied actions
   *  it sets off, and the checks that end the walk there. Shared by the loop and by a walk resumed after an 'arrive'
   *  window. */
  const afterArrive = (next: number, from: Cell): StepsEnd | 'break' | null => {
    const parkedBefore = ctx.s.suspended;
    if (!exploring) {
      fireTriggers(ctx, { when: 'enemyMovesAdjacent', subjectId: mover.id, otherId: null, fromPos: from, phase: 'reaction',
        ...(w.parent ? { readiedPark: () => (next < steps.length ? w.parent!(next) : null) } : {}) });
    }
    const readiedParked = !!w.parent && !!ctx.s.suspended && ctx.s.suspended !== parkedBefore;
    alertOnMovement(ctx, mover);
    if (readiedParked && next < steps.length) return { kind: 'paused', stepIndex: next };
    if (readiedParked) w.readiedParked = true;
    // A slow that leaves the mover no squares ends a move that still had squares to go.
    if (mover.status.dead || dyingOut(mover) || moveMustEnd(ctx, mover, mode) || (slowedOut() && next < steps.length)) return 'break';
    return null;
  };
  if (resume?.pass === 'arrive' && resume.from) {
    const r = afterArrive(startIndex, resume.from);
    if (r === 'break') return { kind: 'done', interrupted: true, stoppedByOA: false };
    if (r) return r;
  }
  // 0.8.353 (T-LOE2): whenever the board has changed since the squares ahead were judged (an interrupt moved someone into
  // the path, a zone or a wall went up, a door shut), they are judged again from where the mover stands; at the first
  // square it can no longer take, the walk stops at the last legal square before it (walkRecheck.ts). True = stop here.
  if (w.stamp === undefined && !exploring) w.stamp = boardStamp(ctx, mover.id);
  const recheck = (i: number): boolean => {
    if (exploring) return false;
    const stamp = boardStamp(ctx, mover.id);
    if (stamp === w.stamp) return false;
    w.stamp = stamp;
    const r = recheckSteps(ctx, mover, steps, i, mode, w.flying);
    if (!r) return false;
    const stoppedAt = r.limit > i ? steps[r.limit - 1].cell : { x: mover.pos.x, y: mover.pos.y };
    w.blocked = { cell: { x: steps[r.index].cell.x, y: steps[r.index].cell.y }, reason: r.reason, stoppedAt: { x: stoppedAt.x, y: stoppedAt.y }, index: r.index };
    steps = steps.slice(0, r.limit);
    return r.limit <= i;
  };
  let zoneStop = false;
  for (let i = startIndex; i < steps.length; i++) {
    if (recheck(i)) { interrupted = true; break; }
    const step = steps[i];
    const before = { x: mover.pos.x, y: mover.pos.y };
    // 0.8.348 (D-SIGHT): an immediate interrupt on the creature's MOVE ("A creature marked by the guardian moves or
    // shifts" — Sword Guardian; "An enemy within 5 squares of the goblin moves") answers before the first step.
    if (w.tally.moved === 0 && !exploring && !asked(i, 'moved')) {
      const wi = walkInterrupts(ctx, mover, mode, w, before, 'moved');
      if (wi.end) { interrupted = true; break; }
      if (wi.window) return parkOn(wi.window, i, { pass: 'moved' });
    }
    // 0.8.353 (O-GRAMMAR-E item 3 — Shadow Mire's "tries to leave the zone must roll a d20"; Herald the Storm Unleashed's "any
    // creature that leaves the zone takes …"): a step out of a zone, once per step (a walk resumed at this step has asked).
    if (!exploring && !(resume && i === startIndex) && leaveZoneStep(ctx, mover, before, step.cell) === 'held') { interrupted = true; break; }
    // 0.8.365 (lane Z2): "cannot enter / cannot leave the zone", "stops moving when it enters", "must save to leave a square of it".
    if (!exploring && !(resume && i === startIndex)) {
      const zs = zoneStep1206(ctx, mover, before, step.cell);
      if (zs === 'refuse') { interrupted = true; break; }
      if (zs === 'stop') zoneStop = true;
    }
    // Provoke before the step lands (RC: the OA interrupts the movement).
    // 0.8.351 (O-CONJ-C): a shift provokes only from the creatures a `provokes` condition names ("the target provokes
    // opportunity attacks from you when it shifts" — Weapon Master's Strike, Vertigo, Warning Strike).
    // 0.8.353 (O-MOVE-HEADS — Viper's Strike: "from an ally of your choice"): the source's seat picks the ally first; the Move
    // command's shift parks on the pick (a power's walk lets the engine pick). The step goes into `step.cell` (Fanatical Aura).
    if (mode === 'shift' && !exploring && !w.quiet && !w.noWindows && !w.park) {
      const pick = allyOfChoiceWindow(ctx, mover, ['shift']);
      if (pick) return parkOn(pick, i, { pass: 'moved' });
    }
    const shiftProvokers = mode === 'shift' && !exploring && !w.quiet ? actProvokedIds(ctx, mover, ['shift'], [], step.cell) : [];
    if ((mode !== 'shift' || shiftProvokers.length > 0) && !exploring) {
      // pass69 GAP-1 (PHB p.290): every enemy that threatened the square being
      // left gets its attack, wherever the step lands; `decided` holds the
      // takers that already answered at this step after a suspended decision.
      // 0.8.330 (Open the Gate of Battle): "you don't provoke opportunity attacks from the first enemy you move away
      // from" — the first enemy whose adjacency a step leaves is named once, whether or not it could have attacked.
      // Several left by the same step are one moment; the nearest in the order the board lists them is named.
      if (w.exceptFirst && !w.firstTaken && !w.quiet && mode !== 'shift') {
        const left = ctx.living().find(e => e.side !== mover.side && e.kind !== 'object'
          && footprintDistance(before, mover.sizeCells, e.pos, e.sizeCells) <= 1 && footprintDistance(step.cell, mover.sizeCells, e.pos, e.sizeCells) > 1);
        if (left) { w.firstTaken = true; (w.exempt ??= []).push(left.id); ctx.note(`${mover.name} moves away from ${left.name} without provoking it`, 'info'); }
      }
      const oaTakers = w.quiet ? [] : oaTakersFor(ctx, mover, before).filter(e => !w.decided.has(e.id) && !w.exceptIds?.includes(e.id)
        && !w.exempt?.includes(e.id) && !(w.exceptCondition && has(e, w.exceptCondition)) && (mode !== 'shift' || shiftProvokers.includes(e.id)));
      // 0.8.351 (O-CONJ-A — Fire Hawk): a creature holding a follow-up against the mover ("the target takes any action that
      // can provoke opportunity attacks") answers the same step, from wherever it stands within the card's range.
      // 0.8.351 (O-CONJ-C): a holder who let an earlier step go is asked again at a later square that provokes — only the
      // step the walk resumed on (the one it was asked at) keeps it out. Its opportunity action, once spent, keeps it out
      // anyway. A shift sets off the follow-ups only when the shift itself provoked someone.
      const followDecided = i === startIndex && resume?.pass !== 'arrive' ? [...w.decided] : [];
      const followers = w.quiet || (mode === 'shift' && !oaTakers.length) ? [] : followUpTakers(ctx, mover, 'move', before, [...oaTakers.map(e => e.id), ...followDecided, ...(w.exceptIds ?? [])]);
      const takers = [...oaTakers, ...followers];
      for (const e of takers) {
        const followOnly = followers.includes(e);
        if (followOnly) sayFollowUpProvoked(ctx, e, mover, 'move');
        else { ctx.emit({ type: 'OAProvoked', moverId: mover.id, byId: e.id, why: 'leavesAdjacent' }); countProvocation(mover); }
        w.provoked.push(e.id);
        if (followOnly && isPlayer(e) && !ctx.s.options.autoPlayerReactions && !w.noWindows) {
          const decision = followUpWindow(ctx, e, mover, 'move', before, w.park ? w.park(i) : undefined);
          return { kind: 'window', decision, stepIndex: i };
        }
        if (isPlayer(e) && !ctx.s.options.autoPlayerReactions && !w.noWindows) {
          const id = ctx.nextId('dc');
          const command = companionOpportunityCommandPreview(ctx.s, e, mover);
          // Schema 64: the cards that may stand in for the basic attack ride the window (the mover still stands on
          // the square it is leaving, so reach is read as the attack will be). 0.8.318: and the provoke responses.
          const options = [...opportunitySubstitutes(ctx, e, mover), ...provokeResponses(ctx, e, mover, before)];
          const decision: Decision = { id, kind: 'opportunityAttack', forId: e.id, againstId: mover.id, provokedBy: 'move', ...(command?.mode === 'commanded' ? { commandCost: command.commandCost } : {}), ...(options.length ? { options } : {}), ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'take', ...(w.park ? { pending: w.park(i) } : {}) };
          ctx.s.pendingDecisions.push(decision);
          ctx.emit({ type: 'DecisionOpened', decision });
          return { kind: 'window', decision, stepIndex: i };
        }
        if (isPlayer(e) && !ctx.s.options.autoPlayerReactions) ctx.note(`${e.name}'s opportunity attack is taken for it — ${mover.name}'s move cannot wait on a window here`, 'info');
        // 0.8.351 (O-SIGHT-OA): a power's walk that can park lets the attack wait for a window too (`oaParent` — the walker's
        // own interrupt against it), as the Move command's does (`parent`).
        const oaParent = w.parent ?? w.oaParent;
        const res = takeOpportunityAttack(ctx, e, mover, oaParent ? () => oaParent(i) : undefined, 'move', before);
        if (res.paused) return { kind: 'paused', stepIndex: i };
        // Combat Superiority: the movement stops and the squares left over are lost, not banked for a second try.
        if (res.stopped) {
          interrupted = true; stoppedByOA = true;
          // 0.8.315: a charge stopped in its tracks makes no charge attack (its standard stays spent).
          if (mover.actions.chargePending) mover.actions.chargePending.stopped = true;
          ctx.note(`${e.name}'s attack stops ${mover.name} in its tracks`, 'warn');
        }
        if (mover.status.dead || dyingOut(mover) || !canAct(mover) || moveMustEnd(ctx, mover, mode) || slowedOut()) interrupted = true;
        if (interrupted) break;
      }
      if (interrupted) break;
    }
    if (mode !== 'shift' && !exploring) {
      // 0.8.348 (D-SIGHT): the immediate interrupts on leaving the square ("An enemy leaves a square adjacent to …",
      // "An adjacent enemy marked by you moves") answer before the step, as the opportunity attacks above do.
      if (!asked(i, 'leave')) {
        const wi = walkInterrupts(ctx, mover, mode, w, before, 'leave', step.cell);
        if (wi.end) { interrupted = true; break; }
        if (wi.window) return parkOn(wi.window, i, { pass: 'leave' });
      }
      // Combat Challenge / marked-enemy triggers on leaving.
      fireTriggers(ctx, { when: 'enemyLeavesAdjacent', subjectId: mover.id, otherId: null, fromPos: before, toPos: { x: step.cell.x, y: step.cell.y }, phase: 'reaction' });
      if (mover.marks.markedBy) fireTriggers(ctx, { when: 'markedEnemyMoves', subjectId: mover.id, otherId: mover.marks.markedBy, fromPos: before, toPos: { x: step.cell.x, y: step.cell.y }, phase: 'reaction' });
      if (interrupted || mover.status.dead || !canAct(mover)) break;
      // Phase 3: what answered the step before it landed (an interrupt that knocks down, immobilizes or slows) ends
      // the move on the square it was leaving.
      if (moveMustEnd(ctx, mover, mode) || slowedOut()) { interrupted = true; break; }
    }
    if (mode === 'shift' && !exploring) {
      fireTriggers(ctx, { when: 'enemyShiftsFrom', subjectId: mover.id, otherId: null, fromPos: before, phase: 'interrupt' });
      if (mover.marks.markedBy) {
        // 0.8.353 (T-ALLYSHIFT): `toPos` — the square the shift steps into; Blurred Step's engine square follows it.
        const outs = fireTriggers(ctx, { when: 'markedEnemyShifts', subjectId: mover.id, otherId: mover.marks.markedBy, fromPos: before, toPos: { x: step.cell.x, y: step.cell.y }, phase: 'interrupt' });
        if (outs.some(o => o.stopMovement) || mover.status.dead || dyingOut(mover) || !canAct(mover) || moveMustEnd(ctx, mover, mode) || slowedOut()) { interrupted = true; break; }
      }
      // 0.8.353 (O-MOVE-HEADS item 2): a shift is a move (RC p.314) — the walk's step heads ("moves away from it", "leaves a
      // square adjacent") answer it too (engine/shiftMoves1106.ts).
      if (shiftStepAsMove(ctx, mover, before, step.cell)) { interrupted = true; break; }
      if (mover.status.dead || !canAct(mover)) break;
      if (moveMustEnd(ctx, mover, mode) || slowedOut()) { interrupted = true; break; }
    }
    // 0.8.353 (T-LOE2): what answered this step before it lands (an opportunity attack whose rider shifted its maker into
    // the path, an interrupt) may have closed the squares ahead — judged again before the mover enters this one.
    if (recheck(i)) { interrupted = true; break; }
    // Schema 61: the enemy whose square this step enters (a `passThroughEnemies` crossing) — read before the
    // position moves so the mover's own footprint is not the occupant.
    const crossedEnemy = i < steps.length - 1 && crossesEnemies
      ? (() => { const occ = occupiedBy(ctx.s, step.cell, mover.id); return occ && occ.side !== mover.side && !occ.status.dead ? occ : null; })()
      : null;
    mover.pos = { x: step.cell.x, y: step.cell.y, elev: ctx.s.battlefield.elevation?.[keyOf(step.cell)] ?? mover.pos.elev ?? 0 };
    if (w.flying) mover.moveMode = 'fly';
    if (step.altitude != null) flightLanded(mover, step.altitude);
    w.spent += step.cost;
    w.tally.moved += 1;
    // Coverage batch 1: a power's squares are kept apart from the walked ones ("doesn't move at least 2 squares
    // during its turn" reads both; a flier's fall and a jump's running start read the walked squares only).
    if (w.byEffect) mover.history.effectMovedSquaresThisTurn = (mover.history.effectMovedSquaresThisTurn ?? 0) + 1;
    else mover.history.squaresMovedThisTurn += 1;
    // Coverage batch 1: "Shifting doesn't count toward this movement" (Oath of Divine Lightning) — a shift's squares.
    if (mode === 'shift') mover.history.shiftedSquaresThisTurn = (mover.history.shiftedSquaresThisTurn ?? 0) + 1;
    ctx.emit({ type: 'MoveStep', combatantId: mover.id, from: before, to: step.cell, step: i });
    // 0.8.353 (O-FLIGHT-C): a step of the seat's own Move into a pit waits for the fall's window (Hop Down, the Acrobatics
    // check — engine/fallWindow1106.ts); the walk parks on it as on an interrupt window of its own and goes on (the prone the
    // landing may bring ends it there) once it is answered. A power's walk lands the fall at once, as before.
    const landed = withFallParking(!w.byEffect && !w.noWindows && !exploring, () => afterPositionChange(ctx, mover, { forced: false }));
    if (landed.parked) {
      const fw = ctx.s.pendingDecisions.find(d => d.id === landed.parked);
      if (fw) return { kind: 'window', decision: fw, stepIndex: i + 1, resumeAt: { pass: 'arrive', from: before } };
    }
    if (leaving) {
      const was = leaving;
      leaving = null;
      if (!was.status.dead && !was.status.removed) fireTriggers(ctx, { when: 'movedThroughEnemy', subjectId: mover.id, otherId: was.id, fromPos: before, phase: 'reaction', outOfEnemySquare: true, moveMode: crossMode });
    }
    if (crossedEnemy) {
      const seen = mover.history.passedThroughThisTurn ??= [];
      if (!seen.includes(crossedEnemy.id)) seen.push(crossedEnemy.id);
      ctx.note(`${mover.name} moves through ${crossedEnemy.name}'s space`, 'info');
      // 0.8.342 (Pitted Flowstone): a seat's offer here is a window — one per enemy entered, the once judged at the answer
      // (`resolveReactionDecision`), so the seat picks the enemy the acid lands on. Round 2: a power's walk that can park
      // holds on the enemy's square for the answer (below); one that cannot (no seat to wait for, a list that cannot
      // pause) leaves the window to be answered after the walk.
      const crossOuts = fireTriggers(ctx, { when: 'movedThroughEnemy', subjectId: mover.id, otherId: crossedEnemy.id, fromPos: before, phase: 'reaction', moveMode: crossMode });
      leaving = crossedEnemy;
      const offered = crossOuts.find(o => o.result === 'pending' && o.decisionId);
      if (offered && w.park && !w.noWindows) {
        const d = ctx.s.pendingDecisions.find(x => x.id === offered.decisionId);
        if (d && d.kind === 'reaction' && !d.pending) crossingWindow = d;
      }
    }
    // 0.8.342 (round 2 — readied actions): a seat's Move can wait for the readied attack this step sets off ("an enemy
    // comes into my reach"): mid-walk the move parks behind it and goes on from the next step once it has finished; on the
    // last step the attack parks on its own and the move finishes.
    // 0.8.348 (D-SIGHT): an immediate interrupt on "an enemy moves adjacent to you" answers as the step lands beside the
    // owner — the rest of the move is what it interrupts (an immobilizing or knocking-down answer ends it here).
    if (!exploring) {
      const wi = walkInterrupts(ctx, mover, mode, w, step.cell, 'arrive');
      if (wi.end) { interrupted = true; break; }
      // 0.8.351 (O-SIGHT-OA): the seat's answer comes before the reactions to the landing; the walk resumes with them.
      if (wi.window) return parkOn(wi.window, i + 1, { pass: 'arrive', from: before });
    }
    {
      const r = afterArrive(i + 1, before);
      if (r === 'break') { interrupted = true; break; }
      if (r) return r;
    }
    if (zoneStop) { interrupted = i < steps.length - 1; break; }
    if (ctx.s.phase === 'combat' && exploring) {
      // Contact mid-explore: the move ends here; initiative has started.
      ctx.note(`${mover.name} stops as combat begins`, 'warn');
      interrupted = true;
      break;
    }
    // 0.8.342 (round 2): the walk parks on the crossing's window with the squares still to go (the next step on), as it
    // parks on a seat's opportunity-attack window; `resumeParkedWalk` takes it on once the window is answered.
    if (crossingWindow && w.park && i < steps.length - 1) {
      if (crossingWindow.kind === 'reaction') crossingWindow.pending = w.park(i + 1);
      return { kind: 'window', decision: crossingWindow, stepIndex: i + 1 };
    }
    crossingWindow = null;
  }
  // 0.8.353 (T-LOE2): a walk cut short by a square that closed ahead of it is a move interrupted, wherever it stopped.
  if (w.blocked) interrupted = true;
  // 0.8.365 (lane Z2): "any creature that ends its move in the zone" (`onEndMove`).
  if (!exploring && w.tally.moved > 0 && !mover.status.dead) zoneMoveEnded1206(ctx, mover);
  return { kind: 'done', interrupted, stoppedByOA };
}

/** Execute a move from `startIndex` (resuming after a decision). */
/** 0.8.351 (O-SIGHT-OA): what a resumed Move carries from before its window — where the whole move began (`origin`,
 *  what a finished move is judged from) and the squares already walked (`spentBefore`), and what its window had asked. */
export interface MoveResumeOpts { origin?: Cell; spentBefore?: number; resumeAt?: WalkResume }

export function executeMove(ctx: Ctx, mover: Combatant, cmd: MoveCommand, plan: MovePlan, startIndex = 0, alreadySpent = 0, resumeDecided?: Set<string>, opts: { keepGrabs?: boolean; pausable?: boolean; resuming?: boolean } & MoveResumeOpts = {}): void {
  const mode: MoveMode = cmd.type === 'Move' ? cmd.mode : 'walk';
  const exploring = ctx.s.phase === 'exploration';
  const payer = payerOf(ctx, mover);
  if (mode === 'teleport' && startIndex === 0) {
    // 0.8.365 (lane Z2): "cannot teleport into the zone" (`noTeleportIn`) — refused before the action is spent.
    const barredBy = !exploring ? zoneRefusesTeleport1206(ctx, mover, plan.steps[0].cell) : null;
    if (barredBy) { ctx.note(`${mover.name} cannot teleport into ${barredBy}`, 'warn'); return; }
    if (!exploring && (plan.pays === 'standard' || plan.pays === 'move')) spendAction(ctx, payer, plan.pays, undefined, 'move');
    const fromT = { ...mover.pos };
    const dest = plan.steps[0].cell;
    // 0.8.351 (O-CONJ-C): the departure's interrupts ("teleports into or out of a square adjacent to …", "the teleport
    // fails") answer before the creature leaves; a failed teleport keeps it where it was, the action spent.
    // 0.8.353 (T-LOE2, plan decision 10): a SEAT's interrupt there parks the teleport (actMomentWindows.ts) — it goes once the
    // window is answered (`resumeMove`, `data.teleportDeparture`), unless the answer made it fail. It was told "by hand".
    if (!exploring) {
      const dep = teleportDeparturePass(ctx, mover, fromT, dest, null, actMomentCanPark(ctx));
      if (dep.fails) return;
      if (dep.window) {
        ctx.s.suspended = { kind: 'move', command: cmd, stepIndex: 0, spent: 0, decisionId: dep.window,
          data: { walkWindow: true, teleportDeparture: { from: { ...fromT }, dest: { x: dest.x, y: dest.y }, cost: plan.cost } } };
        return;
      }
    }
    continueTeleportMove(ctx, mover, cmd, fromT, dest, plan.cost, plan.steps.length, exploring);
    return;
  }
  // 0.8.353 (T-LOE2): a new move — no seat has been asked on it yet.
  if (startIndex === 0 && !opts.resuming) beginMoveSeatAsks(mover);
  if (startIndex === 0 && !opts.resuming) {
    if (!exploring && tableFlyWithoutSpeed(ctx, mover, mode)) ctx.note(`${mover.name} has no fly speed of its own — the DM's fly moves it at its speed (${speedFor(mover, 'walk')})`, 'info');
    if (!exploring) {
      if (plan.pays === 'standard' || plan.pays === 'move' || plan.pays === 'minor') spendAction(ctx, payer, plan.pays, undefined, summonMoveCommand(ctx.s, mover) ? 'minor' : 'move');
      // 0.8.367 (lane S): the summon's move command is given (once per round).
      if (plan.pays !== 'none' && summonMoveCommand(ctx.s, mover)) noteSummonMoveCommand(ctx.s, mover);
      if (plan.needsDoubleMove) {
        const second = payer.actions.move > 0 ? 'move' : 'standard';
        spendAction(ctx, payer, second);
      }
      if (plan.sharedMove && cmd.type === 'Move' && mode !== 'teleport') {
        const owner = ctx.c(plan.sharedMove.ownerId);
        if (plan.sharedMove.credit !== undefined) owner.actions.sharedMoves![plan.sharedMove.credit].used.push(mover.id);
        else if (plan.pays === 'move' || plan.pays === 'standard') {
          owner.actions.sharedMoves ??= [];
          for (let i=0;i<(plan.needsDoubleMove?2:1);i++) owner.actions.sharedMoves.push({eligible:[...plan.sharedMove.eligible],used:[mover.id]});
        }
      }
      const budget = plan.sharedMove?.credit !== undefined ? plan.budget : plan.needsDoubleMove ? plan.budget * 2 : plan.pays === 'none' ? (mover.actions.moveInProgress?.remaining ?? plan.budget) : plan.budget;
      // Phase 3 (RC Slowed): the squares already walked in this move action and whether it began slowed ride the
      // in-progress record, so a move split over several commands keeps one count. A charge's move, and a move a
      // shared credit pays for, is a move of its own.
      const prior = plan.pays === 'none' && plan.sharedMove?.credit === undefined && !mover.actions.chargePending ? mover.actions.moveInProgress : null;
      mover.actions.moveInProgress = { remaining: Math.max(0, budget - plan.cost), mode, moved: prior?.moved ?? 0, slowedAtStart: prior ? prior.slowedAtStart ?? has(mover, 'slowed') : has(mover, 'slowed') };
      if (mode === 'run') {
        mover.actions.ran = true;
        addCondition(ctx, mover, 'running', 'sont', { sourceId: mover.id, sourceLabel: 'running' });
      }
      if (mode === 'squeeze' && !has(mover, 'squeezing')) addCondition(ctx, mover, 'squeezing', 'permanent', { sourceId: mover.id, sourceLabel: 'squeezing' });
      if (mode === 'shift') mover.history.shiftedThisTurn = true;
      mover.history.movedThisTurn = true;
    }
    // 0.8.325 (the Phase 3 grab pass's open case): a move no longer lets go of every grab the moment it begins. RC
    // Grabbed ends the condition when the creature "ends up outside the range of the grabbing power or effect", so a
    // grabber that shifts to another square still beside its victim keeps it; `checkGrabs`, run after every step of
    // the walk (afterPositionChange), ends the grab once a step takes the grabber out of reach. (MoveGrabbed's drag,
    // `opts.keepGrabs`, never released here either.)
  }
  const from = { ...mover.pos };
  // Phase 3 (movement pass): the steps themselves are the shared loop's (`walkSteps`); the count RC Slowed reads lives
  // on the move action's in-progress record (exploration keeps none, and needs none).
  const mip = exploring ? null : mover.actions.moveInProgress;
  const w: StepWalk = {
    mode, decided: resumeDecided ?? new Set<string>(), provoked: [], spent: alreadySpent, flying: plan.flying,
    tally: { moved: mip?.moved ?? 0, slowedAtStart: mip?.slowedAtStart ?? has(mover, 'slowed') },
  };
  const origin: Cell = opts.origin ?? { x: from.x, y: from.y };
  const carried = (): Record<string, unknown> => (opts.origin ? { origin, spentBefore: (opts.spentBefore ?? 0) + w.spent } : {});
  if (opts.pausable) w.parent = (i: number): SuspendedCommand => ({ kind: 'move', command: cmd, stepIndex: i, spent: w.spent, decisionId: '', data: { decided: [...w.decided, ...w.provoked], ...carried(), restCosts: plan.steps.slice(i).map(s => s.cost) } });
  if (opts.resumeAt) w.resumeAt = opts.resumeAt;
  // 0.8.353 (T-LOE2): a move taken up again after a window judges its squares again before its first step (`walkSteps`);
  // `restCosts` (on the parked move) are the squares' planned prices, so a square it can no longer take is handed back whole.
  if (opts.resuming) w.stamp = '';
  const end = walkSteps(ctx, mover, plan.steps, startIndex, w);
  if (mip) mip.moved = w.tally.moved;
  if (end.kind === 'window') {
    // 0.8.351 (O-SIGHT-OA): an interrupt window of the walk's own passes (`resumeAt`) carries what the resumed walk needs —
    // the takers already answered, where the mover stood when the window opened (an answer that moved it ends the move
    // there), and where the whole move began.
    const own = end.resumeAt
      ? { walkWindow: true, resumeAt: end.resumeAt, decided: [...w.decided, ...w.provoked], stoodAt: { x: mover.pos.x, y: mover.pos.y }, origin, spentBefore: (opts.spentBefore ?? 0) + w.spent }
      : carried();
    ctx.s.suspended = { kind: 'move', command: cmd, stepIndex: end.stepIndex, spent: w.spent, decisionId: end.decision.id, data: { ...own, restCosts: plan.steps.slice(end.stepIndex).map(s => s.cost) } };
    return;
  }
  if (end.kind === 'paused') return;
  const { interrupted, stoppedByOA } = end;
  const { provoked, spent } = w;
  // The in-progress budget was set to (budget − planned cost) when the move began; an interrupted move gives the unspent squares back.
  if (stoppedByOA && !exploring) mover.actions.moveInProgress = null;
  else if (mover.actions.moveInProgress && !exploring) {
    const left = mover.actions.moveInProgress;
    left.remaining = Math.max(0, left.remaining + plan.cost - spent - alreadySpent);
    // RC Slowed: slowed partway through the move, only the squares up to 2 in all are left of it.
    const allowance = slowedMidMoveAllowance(mover, w.tally);
    if (allowance != null) left.remaining = Math.min(left.remaining, allowance);
  }
  // 0.8.353 (T-LOE2): a square ahead closed after an interrupt — the walk stopped at the last legal square, and the squares
  // it did not walk are the mover's to aim again (the in-progress budget above).
  if (w.blocked && !exploring) sayWalkBlocked(ctx, mover, w.blocked, stoppedByOA ? null : mover.actions.moveInProgress?.remaining ?? null);
  if (exploring) exploreTick(ctx, mover, spent);
  if (mode === 'shift') ctx.emit({ type: 'Shifted', combatantId: mover.id, from, to: { ...mover.pos }, squares: spent });
  const walked = plan.steps.slice(0, Math.max(0, spent === 0 ? 0 : plan.steps.findIndex(s => sameCell(s.cell, mover.pos)) + 1)).map(s => s.cell);
  // 0.8.308 (Whirling Step): the squares this move actually passed through, start included — what "adjacent to
  // you at some point during the shift" is measured against. A move cut short records only what it walked.
  mover.history.lastMovePath = [{ x: from.x, y: from.y }, ...walked.map(c => ({ x: c.x, y: c.y }))];
  const flewTo = cmd.type === 'Move' && (cmd.altitude != null || !!cmd.altitudes?.length) && spent > 0 ? altitudeOf(mover) : null;
  // 0.8.351 (O-FLIGHT): a flight is what "expressly halts" a high-altitude fall (RC p.209; falling.ts).
  if (mover.falling && mode === 'fly' && spent > 0 && flySpeedOf(mover) > 0) haltHighFall(ctx, mover, 'it flies');
  const info: MoveTail = {
    from: { ...from }, origin, walked: walked.map(c => ({ x: c.x, y: c.y })), provoked: [...provoked], spent,
    spentBefore: opts.spentBefore ?? 0, interrupted, flewTo, pausable: !!w.parent, readiedParked: !!w.readiedParked,
  };
  // 0.8.351 (O-SIGHT-OA): the END of the move — "an enemy ends its move adjacent to you", a move judged where it ended —
  // answers here, before the move's record, its reactions and a charge's attack. A seat's window parks the rest of it
  // (`finishMove` runs once it is answered); with a readied attack already parked on the last step, nothing can wait.
  if (!exploring && info.spentBefore + spent > 0 && !mover.status.dead && !dyingOut(mover)) {
    const ew = moveEndInterrupts(ctx, mover, origin, mode === 'shift' ? 'shift' : mode === 'run' ? 'run' : mover.actions.chargePending ? 'charge' : mode === 'walk' ? 'walk' : null,
      { noSeatWindow: info.readiedParked });
    if (ew.window) {
      ctx.s.suspended = { kind: 'move', command: cmd, stepIndex: cmd.type === 'Move' ? cmd.path.length : 0, spent, decisionId: ew.window.id, data: { walkWindow: true, endWindow: info } };
      return;
    }
  }
  finishMove(ctx, mover, mode, info);
}

/** The Move command's teleport once its departure is answered: it goes, its arrival's interrupts (a seat's window parks the
 *  command — `data.teleportEnd`), then its record and reactions. 0.8.353 (T-LOE2): split out of `executeMove` so a teleport
 *  parked at its departure (`data.teleportDeparture`) goes on from here. */
function continueTeleportMove(ctx: Ctx, mover: Combatant, cmd: MoveCommand, fromT: Combatant['pos'], dest: Cell, cost: number, stepCount: number, exploring: boolean): void {
  teleportTo(ctx, mover, dest);
  mover.history.movedThisTurn = true;
  if (exploring) exploreTick(ctx, mover, cost);
  // 0.8.351 (O-SIGHT-OA): the arrival's interrupts ("an enemy teleports", "... teleports adjacent to you", "ends its
  // move adjacent to you") answer before the teleport's record and its reactions; a seat's window parks the command.
  if (!exploring && !mover.status.dead) {
    const ew = moveEndInterrupts(ctx, mover, fromT, 'teleport', { noSeatWindow: false, teleport: true });
    // 0.8.351 (O-CONJ-C): "the teleport fails" answered as it arrived — it is back where it began, the action spent.
    if (teleportFailsOnArrival(ctx, mover, fromT, ew.outs)) return;
    if (ew.window) {
      ctx.s.suspended = { kind: 'move', command: cmd, stepIndex: stepCount, spent: cost, decisionId: ew.window.id,
        data: { walkWindow: true, teleportEnd: { from: { ...fromT }, dest: { x: dest.x, y: dest.y }, cost } } };
      return;
    }
  }
  finishTeleportMove(ctx, mover, fromT, dest, cost, exploring);
}

/** 0.8.351 (O-SIGHT-OA): what the end of a Move needs once its end-of-move window is answered (plain data: it rides the
 *  suspension). */
interface MoveTail {
  from: Combatant['pos']; origin: Cell; walked: Cell[]; provoked: CombatantId[]; spent: number; spentBefore: number;
  interrupted: boolean; flewTo: number | null; pausable: boolean; readiedParked: boolean;
}

/** The end of a Move: its record, the squeeze and hiding checks, the reactions to the finished move, a charge's attack. */
function finishMove(ctx: Ctx, mover: Combatant, mode: MoveMode, info: MoveTail): void {
  const exploring = ctx.s.phase === 'exploration';
  const { from, walked, provoked, spent, interrupted, flewTo } = info;
  ctx.emit({ type: 'Moved', combatantId: mover.id, from: { ...from }, to: { ...mover.pos }, path: walked, mode, provoked, squares: spent, ...(interrupted ? { interrupted: true } : {}), ...(flewTo != null ? { altitude: flewTo } : {}) });
  // A squeeze ends once the whole footprint fits where the creature stands.
  if (has(mover, 'squeezing') && canOccupy(ctx.s, ctx.terrain(), mover, mover.pos).ok) {
    for (const inst of mover.conditions.filter(x => x.kind === 'squeezing')) endCondition(ctx, mover, inst.id, 'moved');
  }
  // Hidden creatures that walk out of cover and concealment are seen.
  revealIfExposed(ctx, mover);
  let readiedParked = info.readiedParked;
  if (!exploring) {
    const parkedBefore = ctx.s.suspended;
    fireTriggers(ctx, { when: 'enemyEndsAdjacent', subjectId: mover.id, otherId: null, phase: 'reaction', ...(info.pausable ? { readiedPark: () => null } : {}) });
    if (info.pausable && ctx.s.suspended && ctx.s.suspended !== parkedBefore) readiedParked = true;
    // S2b: the mode rides on the event ("whenever you shift", "when you run").
    // Only the modes a feature can name ride on the event; a fly, climb, swim or crawl matches no `moveMode` filter.
    // 0.8.317 (round 2, review): the Move command is a move action ("when you move using a move action") unless it
    // is the move of a charge.
    // 0.8.351 (O-SIGHT-OA): a move resumed after a seat's interrupt window is judged from where the WHOLE move began.
    const movedBefore = ctx.s.suspended;
    if (info.spentBefore + spent > 0) fireTriggers(ctx, { when: 'moved', subjectId: mover.id, otherId: null, fromPos: info.origin, moveMode: mode === 'shift' ? 'shift' : mode === 'run' ? 'run' : mode === 'walk' ? 'walk' : null, phase: 'reaction', ...(mover.actions.chargePending ? {} : { moveAction: true }), ...(info.pausable ? { readiedPark: () => null } : {}) });
    if (info.pausable && ctx.s.suspended && ctx.s.suspended !== movedBefore) readiedParked = true;
  }
  // 0.8.342 (round 2): a readied attack that parked as the move ended stays parked.
  if (!readiedParked) ctx.s.suspended = null;
  checkEncounterEnd(ctx);
  // 0.8.315: a charge is one action — this move and then its attack. The attack is owed here whether the move
  // ran straight through or came back through `resumeMove` after a seat answered an opportunity-attack window.
  if (mover.actions.chargePending) finishCharge(ctx, mover);
}

/** The end of the Move command's teleport: its record, "whenever you teleport", and (0.8.351, O-SIGHT-OA) the reactions
 *  to its arrival. */
function finishTeleportMove(ctx: Ctx, mover: Combatant, fromT: Combatant['pos'], dest: Cell, cost: number, exploring: boolean): void {
  ctx.emit({ type: 'Moved', combatantId: mover.id, from: { ...fromT }, to: { ...mover.pos }, path: [{ x: dest.x, y: dest.y }], mode: 'teleport', provoked: [], squares: cost });
  ctx.s.suspended = null;
  // 0.8.317 (round 2): "whenever you teleport" answers the Move command's teleport (Fey Step), as it did the
  // effect line's.
  if (!exploring) {
    fireMoved(ctx, mover, fromT, { mode: 'teleport', moveAction: !mover.actions.chargePending });
    teleportArrivalReactions(ctx, mover, fromT);
  }
  checkEncounterEnd(ctx);
}

/** Does `viewer` get a clear look at `c` — line of sight with neither cover nor
 *  concealment (the hidden condition itself excluded)? */
export function clearViewOf(ctx: Ctx, viewer: Combatant, c: Combatant): boolean {
  // 0.8.351 (O-CONJ-B — Shaped Consciousness: "You can see … as if you were in your fragment's space"): from the viewer's
  // own square, or from any square it sees from.
  return clearViewFrom(ctx, viewer, c) || conjurationEyes(ctx.s, viewer).some(eye => clearViewFrom(ctx, eye, c));
}

function clearViewFrom(ctx: Ctx, viewer: Combatant, c: Combatant): boolean {
  const t = ctx.terrain();
  if (!canSee(viewer) || !combatantsSee(t, viewer, c)) return false;
  if (coverFor(t, viewer, c) !== 'none') return false;
  if (has(c, 'cover') || has(c, 'superiorCover')) return false;
  if (footprintCells(c.pos, c.sizeCells).some(f => t.cover.has(keyOf(f)) || t.superiorCover.has(keyOf(f)))) return false;
  // 0.8.330: a concealment or invisibility scoped to one creature (`data.vsId`) hides it from that creature alone.
  if (hasAgainst(c, 'invisible', viewer.id) || hasAgainst(c, 'concealed', viewer.id) || hasAgainst(c, 'totallyConcealed', viewer.id)) return false;
  const cells = footprintCells(c.pos, c.sizeCells).map(keyOf);
  // 0.8.318 (owed round): a totally obscuring zone only as high as it reaches (`obscuredAround`).
  if (cells.some(k => t.concealment.has(k) || obscuredAround(t, k, c))) return false;
  if (zoneStatesFor(ctx, c).concealment) return false;
  // 0.8.353 (O-ITEMS2, plan decision 11): dim light or darkness the viewer's vision does not see through.
  if (!specialSenseSees(viewer, c).obscured && lightConcealment(t.light, viewer, c) !== 'none') return false;
  return true;
}

/** 0.8.340 (3QUO21P51qnI3mb8FK8q — RC p.152 Stealth): to BECOME hidden from a creature that sees you, you need
 *  superior cover or total concealment against it, or to be out of its sight. Plain cover or concealment KEEPS you hidden
 *  (`clearViewOf`); it had also been enough to hide in the first place, so a rogue hid behind an ally's partial
 *  cover on the square she was about to attack from.
 *  0.8.344 (Fade from Sight, Shadow Master: "you can make a Stealth check to become hidden if you have any cover or any
 *  concealment"): `anyCover` — a card that says so lets any cover or concealment against the creature do. */
export function canBecomeHiddenFrom(ctx: Ctx, watcher: Combatant, c: Combatant, opts: { anyCover?: boolean } = {}): boolean {
  // 0.8.351 (O-CONJ-B): a watcher that also sees from a conjuration's square must be hidden from there too.
  return [watcher, ...conjurationEyes(ctx.s, watcher)].every(eye => canBecomeHiddenFromEye(ctx, eye, c, opts));
}

function canBecomeHiddenFromEye(ctx: Ctx, watcher: Combatant, c: Combatant, opts: { anyCover?: boolean }): boolean {
  const t = ctx.terrain();
  if (!combatantsSee(t, watcher, c)) return true;
  if (has(c, 'superiorCover') || hasAgainst(c, 'totallyConcealed', watcher.id) || hasAgainst(c, 'invisible', watcher.id)) return true;
  // Painted total concealment and obscuring zones (the 0.8.331 per-square reading), painted superior cover.
  if (obscuredFrom(t, watcher, c)) return true;
  // 0.8.353 (O-ITEMS2, plan decision 11): darkness the watcher has no darkvision for is total concealment (RC p.221).
  if (!specialSenseSees(watcher, c).obscured && lightConcealment(t.light, watcher, c) === 'total') return true;
  if (footprintCells(c.pos, c.sizeCells).some(f => t.superiorCover.has(keyOf(f)))) return true;
  if (coverFor(t, watcher, c) === 'superior') return true;
  return !!opts.anyCover && !clearViewFrom(ctx, watcher, c);
}

/**
 * The Hide check (RC p.152 Stealth): one roll, −5 after moving more than 2 squares this turn and −10 after running,
 * judged against each enemy — hidden from those whose passive Perception it beats and from which the creature may become
 * hidden (`canBecomeHiddenFrom`), one `hidden` condition per such enemy (`data.vsId`). With no enemy on the field, the
 * unscoped hiding against DC 10. Shared by the Hide command and (0.8.344, SsOeLwRvZhOICiNhVotn #2) a card's
 * "you can make a Stealth check to become hidden" (`skillCheck.hide`), which grants the check without the move before it
 * and without spending the turn's one free Stealth check. Returns whether the creature is now hidden from anyone.
 */
export function makeHideCheck(ctx: Ctx, c: Combatant, opts: { purpose: string; anyCover?: boolean; label?: string;
  /** 0.8.353 (O-REROLL-D): the Hide COMMAND — a failed check parks for a seat's reroll (`checkWindow.ts`); `rolled` is the
   *  check as it stood when the window closed (the judgement below runs then). */
  resume?: Command; rolled?: { natural: number; total: number } }): boolean {
  const foes = ctx.living().filter(e => e.side !== c.side && e.kind !== 'object');
  const watchers = foes.filter(e => combatantsSee(ctx.terrain(), e, c));
  const dc = watchers.reduce((m, e) => Math.max(m, 10 + perceptionOf(ctx.s, e)), 10);
  const penalty = c.actions.ran ? -10 : c.history.squaresMovedThisTurn > 2 ? -5 : 0;
  // 0.8.351 (O-REROLL-B): the check fails when it beats no watcher — the easiest watcher's DC is what a reroll must reach.
  const easiest = watchers.length ? watchers.reduce((m, e) => Math.min(m, 10 + perceptionOf(ctx.s, e)), Infinity) : dc;
  const rolled = opts.rolled ?? skillRoll(ctx, c, 'Stealth', opts.purpose, penalty, easiest, opts.resume);
  if ('paused' in rolled && rolled.paused) return false;
  const { natural, total } = rolled;
  const beaten = foes.filter(e => canBecomeHiddenFrom(ctx, e, c, opts) && total >= 10 + perceptionOf(ctx.s, e));
  const success = foes.length ? beaten.length > 0 : total >= dc;
  ctx.emit({ type: 'SkillChecked', combatantId: c.id, skill: 'Stealth', natural, total, dc, success, purpose: opts.purpose });
  const who = opts.label ? `${opts.label}: ${c.name}` : c.name;
  if (success) {
    for (const inst of c.conditions.filter(x => x.kind === 'hidden')) endCondition(ctx, c, inst.id, 'effect');
    c.status.hidden = true;
    if (!foes.length) addCondition(ctx, c, 'hidden', 'permanent', { sourceId: c.id, sourceLabel: 'hidden' });
    for (const e of beaten) addCondition(ctx, c, 'hidden', 'permanent', { sourceId: c.id, sourceLabel: `from ${e.name}`, data: { vsId: e.id, stealth: total } });
    ctx.emit({ type: 'Hidden', combatantId: c.id });
    const seen = foes.filter(e => !beaten.includes(e));
    if (foes.length && seen.length) ctx.note(`${who} is hidden from ${beaten.map(e => e.name).join(', ')} — not from ${seen.map(e => e.name).join(', ')}`, 'info');
    else if (opts.label) ctx.note(`${who} is hidden (Stealth ${total})`, 'good');
  } else if (opts.label) {
    // A card's check says why it came to nothing: the roll, or nowhere to hide from the enemies that see the user.
    const shelter = foes.filter(e => canBecomeHiddenFrom(ctx, e, c, opts));
    ctx.note(shelter.length
      ? `${who} fails to hide (Stealth ${total})`
      : `${who} cannot hide — every enemy that sees ${c.name} has a clear view (hiding needs ${opts.anyCover ? 'cover or concealment' : 'superior cover or total concealment'})`, 'info');
  } else ctx.note(`${c.name} fails to hide`, 'info');
  return success;
}

/** 0.8.348 (D-SIGHT): the creatures hidden from `searcher` — the ones an active Perception check could find. */
export function hiddenFromSearcher(ctx: Ctx, searcher: Combatant): Combatant[] {
  // 0.8.353 (O-FLOW-UX2): only the ones a search can reach — no wall, rock or closed door between (searchReach1106.ts;
  // a cloud or the dark does not stop it). Before, a search rolled against every hidden creature on the map.
  const t = ctx.terrain();
  return ctx.living().filter(x => x.side !== searcher.side && x.kind !== 'object' && x.status.hidden && hiddenFrom(x, searcher)
    && searchReaches(t, searcher, x));
}

/** 0.8.348 (D-SIGHT): why `c` cannot search now (null when it may). */
export function searchRefusal(ctx: Ctx, c: Combatant): string | null {
  if (!canSee(c)) return `${c.name} cannot see — a blinded creature cannot search by sight`;
  if (!hiddenFromSearcher(ctx, c).length) return `no creature ${c.name} knows of is hidden from it`;
  return null;
}

/**
 * 0.8.348 (D-SIGHT; owed since 0.8.331 — "it succeeds at noticing you": there was no active Perception command): RC
 * Stealth — a hidden creature stays hidden from an enemy "until … it succeeds at noticing you"; RC p.186 (Perception):
 * an active check opposed by the hiding creature's Stealth check. The searcher rolls once (d20 + its Perception, the
 * number its passive Perception is 10 more than) and compares it with the Stealth check each creature hidden from it
 * made (`ConditionInstance.data.stealth`; a creature hidden without a recorded check — a lurker set up hidden — is
 * judged against 10 + its Stealth). One it ties or beats is no longer hidden from the searcher alone: the others it
 * fooled still do not see it, and it is revealed outright only when no living enemy is left that it is hidden from
 * (`revealIfExposed`'s rule). An unscoped hiding is split into one mark per other enemy first, so finding it is the
 * searcher's alone. The action (a minor) is the command's to spend.
 */
export function searchForHidden(ctx: Ctx, c: Combatant): void {
  const natural = ctx.die(20);
  const bonus = perceptionOf(ctx.s, c);
  const total = natural + bonus;
  ctx.emit({ type: 'RollMade', kind: 'skill', combatantId: c.id, expr: `1d20${bonus >= 0 ? '+' : ''}${bonus}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }, { label: 'Perception', value: bonus, type: 'flat' }], natural, value: total, label: 'Perception (search)', dice: [natural] });
  const found: string[] = [];
  const missed: string[] = [];
  for (const x of hiddenFromSearcher(ctx, c)) {
    let marks = x.conditions.filter(m => m.kind === 'hidden');
    if (!marks.length || marks.some(m => !m.data?.vsId)) {
      // An unscoped hiding: one mark per enemy it fools, the Stealth it would have rolled kept on each.
      const dc0 = marks.find(m => m.data?.stealth != null)?.data?.stealth ?? 10 + skillBonus(x, 'Stealth');
      for (const m of marks) endCondition(ctx, x, m.id, 'effect');
      for (const e of ctx.living().filter(e => e.side !== x.side && e.kind !== 'object')) addCondition(ctx, x, 'hidden', 'permanent', { sourceId: x.id, sourceLabel: `from ${e.name}`, data: { vsId: e.id, stealth: dc0 } });
      x.status.hidden = true;
      marks = x.conditions.filter(m => m.kind === 'hidden');
    }
    const mine = marks.find(m => m.data?.vsId === c.id);
    if (!mine) continue;
    const dc = mine.data?.stealth ?? 10 + skillBonus(x, 'Stealth');
    const success = total >= dc;
    ctx.emit({ type: 'SkillChecked', combatantId: c.id, skill: 'Perception', natural, total, dc, success, purpose: `search for ${x.name}` });
    if (!success) { missed.push(x.name); continue; }
    endCondition(ctx, x, mine.id, 'effect');
    if (!x.status.seenBy.includes(c.side)) x.status.seenBy.push(c.side);
    found.push(`${x.name} (Stealth ${dc})`);
    const living = (id: string | null | undefined): boolean => { const e = id ? ctx.maybe(id) : null; return !!e && !e.status.dead && !e.status.removed; };
    if (!x.conditions.some(m => m.kind === 'hidden' && living(m.data?.vsId))) revealCombatant(ctx, x, `found by ${c.name}`);
  }
  if (found.length) ctx.note(`${c.name} searches (Perception ${total}) and finds ${found.join(', ')}`, 'good');
  if (missed.length) ctx.note(`${c.name} searches (Perception ${total}) but does not find ${missed.join(', ')}`, 'info');
}

/** RC p.152: a hidden creature stays hidden only while it keeps cover or
 *  concealment from every enemy that could see it. */
export function revealIfExposed(ctx: Ctx, c: Combatant): void {
  if (!c.status.hidden || c.kind === 'object') return;
  // 0.8.331 (the 0.8.330 owed item; RC Stealth "Keep Out of Sight"): hidden per enemy (one `hidden` condition per
  // creature, `data.vsId`) — each enemy that now has a clear view stops being hidden from; the creature is revealed
  // outright once no living enemy is left that it is hidden from.
  const marks = c.conditions.filter(x => x.kind === 'hidden');
  if (marks.length && marks.every(x => !!x.data?.vsId)) {
    const living = (id: string | null | undefined): Combatant | null => { const e = id ? ctx.maybe(id) : null; return e && !e.status.dead && !e.status.removed ? e : null; };
    for (const inst of marks) {
      const e = living(inst.data!.vsId!);
      if (!e) continue;
      if (e.side === 'enemy' && !e.status.alerted && ctx.s.phase !== 'combat') continue;
      if (clearViewOf(ctx, e, c)) { endCondition(ctx, c, inst.id, 'effect'); ctx.note(`${e.name} sees ${c.name} now (lost cover)`, 'info'); }
    }
    if (!c.conditions.some(x => x.kind === 'hidden' && !!living(x.data?.vsId))) revealCombatant(ctx, c, 'lost cover');
    return;
  }
  for (const e of ctx.living()) {
    if (e.side === c.side || e.kind === 'object') continue;
    // An unalerted garrison is not yet watching; contact (checkContact) decides when it sees the party.
    if (e.side === 'enemy' && !e.status.alerted && ctx.s.phase !== 'combat') continue;
    if (clearViewOf(ctx, e, c)) { revealCombatant(ctx, c, 'lost cover'); return; }
  }
}

export function revealCombatant(ctx: Ctx, c: Combatant, reason: string): void {
  c.status.hidden = false;
  for (const side of ['party', 'enemy'] as const) if (!c.status.seenBy.includes(side)) c.status.seenBy.push(side);
  ctx.emit({ type: 'Revealed', combatantId: c.id, reason });
  for (const inst of c.conditions.filter(x => x.kind === 'hidden')) endCondition(ctx, c, inst.id, 'effect');
}

/**
 * Resume a suspended move after an OA decision resolved.
 *
 * 0.8.314 (report #6): `sus.data.stoppedMovement` is Combat Superiority's half of the answer — the
 * opportunity attack HIT and the mover's movement ends with it. Until now only the auto-resolved OA inside
 * `executeMove` read that verdict; an OA taken through a seat's window came back here and the move carried on,
 * so the fighter's feature never stopped anything at a table where the players answer their own windows
 * (Glint, room 3, run 4AAvkMq0). The flag lives on the frame so the OA that PAUSES for a window of its own and
 * finishes through `resumeAttack` lands here with the same answer.
 */
export function resumeMove(ctx: Ctx, takerId: CombatantId): void {
  const sus = ctx.s.suspended;
  if (!sus || sus.kind !== 'move') return;
  // Phase 3 (movement pass): a power's own walk, parked here while the attack that answered its window ran.
  if (sus.data?.effectWalk) { resumeEffectWalk(ctx, sus); return; }
  // 0.8.353 (O-FLIGHT-C — bmXShsZXljjaa9rPTTeO): a ChangeAltitude climb parked on the window (engine/altitudeClimb1106.ts).
  if (resumeAltitudeClimb(ctx, sus)) return;
  const stopped = sus.data?.stoppedMovement === true;
  const mover = ctx.c(sus.command.actorId);
  // 0.8.351 (O-SIGHT-OA): the window was the move's END (or a teleport's arrival) — no step is left; its record and its
  // reactions follow the answer.
  const endWindow = sus.data?.endWindow as MoveTail | undefined;
  if (endWindow) { ctx.s.suspended = null; finishMove(ctx, mover, sus.command.type === 'Move' ? sus.command.mode : 'walk', endWindow); return; }
  const tp = sus.data?.teleportEnd as { from: Combatant['pos']; dest: Cell; cost: number } | undefined;
  if (tp) { ctx.s.suspended = null; finishTeleportMove(ctx, mover, tp.from, tp.dest, tp.cost, ctx.s.phase === 'exploration'); return; }
  // 0.8.353 (T-LOE2): the window was the teleport's DEPARTURE — an answer that stopped the movement makes it fail (the
  // creature stays, its action spent); otherwise it goes now, unless its square has been taken meanwhile.
  const dep = sus.data?.teleportDeparture as { from: Combatant['pos']; dest: Cell; cost: number } | undefined;
  if (dep) {
    ctx.s.suspended = null;
    if (stopped) { ctx.note(`${mover.name}'s teleport fails`, 'warn'); return; }
    if (mover.status.dead || mover.status.removed || dyingOut(mover)) return;
    if (!canOccupy(ctx.s, ctx.terrain(), mover, dep.dest).ok) { ctx.note(`${mover.name}'s teleport fails — (${dep.dest.x},${dep.dest.y}) is no longer free`, 'warn'); return; }
    continueTeleportMove(ctx, mover, sus.command, dep.from, dep.dest, dep.cost, 1, ctx.s.phase === 'exploration');
    return;
  }
  // 0.8.351 (O-SIGHT-OA): a seat's interrupt that MOVED the walker (a slide, a push, a teleport) ends the move where it
  // left it, as an automatic answer does (`walkInterrupts`).
  const stoodAt = sus.data?.stoodAt as Cell | undefined;
  const movedByAnswer = !!stoodAt && (mover.pos.x !== stoodAt.x || mover.pos.y !== stoodAt.y);
  if (movedByAnswer) ctx.note(`${mover.name}'s move ends where the interrupt left it`, 'info');
  const plan = planMove(ctx, mover, sus.command);
  // Re-plan from the current position: rebuild the remaining steps.
  const remaining: MovePlan = { ...plan, steps: [] };
  const t = ctx.terrain();
  let cur: Cell = { x: mover.pos.x, y: mover.pos.y };
  // pass69 (movement GAP-2): the diagonals already walked before the suspension still count toward the 1-2-1
  // parity, so the resumed half of the move is priced exactly as the whole would have been.
  let diagonals = 0;
  {
    let prev: Cell = { x: mover.pos.x, y: mover.pos.y };
    for (let i = 0; i < sus.stepIndex; i++) {
      const c = sus.command.path[i];
      if (c.x !== prev.x && c.y !== prev.y) diagonals += 1;
      prev = c;
    }
  }
  // 0.8.353 (T-LOE2): a square the walk can no longer take is kept in the plan at its planned price (`restCosts`, the parked
  // move's) with every square after it — the resumed walk judges them again before its first step (`walkSteps`) and stops at
  // the last legal square before it, so the squares it did not walk go back to the move's budget. The walk used to stop
  // at the square before it whatever that square was (an ally's square it could not end in) and lose the rest.
  const restCosts = sus.data?.restCosts as number[] | undefined;
  let open = true;
  for (let i = sus.stepIndex; i < sus.command.path.length; i++) {
    const to = sus.command.path[i];
    if (open) {
      const check = checkStep(ctx.s, t, mover, cur, to, plan.flying, i === sus.command.path.length - 1, sus.command.type === 'Move' && sus.command.mode === 'shift', diagonals);
      if (to.x !== cur.x && to.y !== cur.y) diagonals += 1;
      if (check.ok) {
        remaining.steps.push({ cell: to, cost: check.cost, difficult: check.difficult, hazard: check.hazard });
        cur = to;
        continue;
      }
      open = false;
    }
    remaining.steps.push({ cell: to, cost: restCosts?.[i - sus.stepIndex] ?? 1, difficult: false, hazard: false });
  }
  // 0.8.342 (round 2): an empty taker — a readied action that parked the move, not an opportunity attack.
  const decided = new Set<string>([...(takerId ? [takerId] : []), ...((sus.data?.decided as string[] | undefined) ?? [])]);
  ctx.s.suspended = null;
  // Phase 3 (RC Slowed): the seat's attack slowed the mover with 2 squares already behind it.
  const mip = mover.actions.moveInProgress;
  const slowedOut = !!mip && slowedMidMoveAllowance(mover, { moved: mip.moved ?? 0, slowedAtStart: mip.slowedAtStart ?? true }) === 0;
  if (stopped || movedByAnswer || slowedOut || mover.status.dead || dyingOut(mover) || !canAct(mover) || moveMustEnd(ctx, mover, sus.command.type === 'Move' ? sus.command.mode : 'walk')) {
    // PHB Fighter, Combat Superiority: "the target's movement stops… if the target has any movement remaining,
    // it loses it" — the unspent squares do not come back for another try this action.
    if (stopped) mover.actions.moveInProgress = null;
    else if (slowedOut && mip) mip.remaining = 0;
    ctx.emit({ type: 'Moved', combatantId: mover.id, from: { ...mover.pos }, to: { ...mover.pos }, path: [], mode: sus.command.type === 'Move' ? sus.command.mode : 'walk', provoked: takerId ? [takerId] : [], squares: sus.spent, interrupted: true });
    // 0.8.315: the move this charge was made of is over — stopped short by the seat's opportunity attack, or by
    // the charger being put out of the fight. `finishCharge` closes the charge out; a `stopped` one swings nothing.
    if (mover.actions.chargePending) {
      if (stopped) mover.actions.chargePending.stopped = true;
      finishCharge(ctx, mover);
    }
    return;
  }
  // Continue with the remaining steps, skipping the decided taker.
  const stepsPlan: MovePlan = { ...remaining };
  // 0.8.351 (O-SIGHT-OA): what the walk's own interrupt window had asked, and where the whole move began.
  const carry: MoveResumeOpts = {
    ...(sus.data?.resumeAt ? { resumeAt: sus.data.resumeAt as WalkResume } : {}),
    ...(sus.data?.origin ? { origin: sus.data.origin as Cell, spentBefore: (sus.data.spentBefore as number | undefined) ?? 0 } : {}),
  };
  executeMoveSteps(ctx, mover, sus.command, stepsPlan, sus.spent, decided, carry);
}

function executeMoveSteps(ctx: Ctx, mover: Combatant, cmd: MoveCommand, plan: MovePlan, spent: number, decided: Set<string>, carry: MoveResumeOpts = {}): void {
  // Re-index the remaining steps as a fresh plan from 0 with no cost spend.
  const fresh: MovePlan = { ...plan, cost: plan.steps.reduce((n,s)=>n+s.cost,0), pays: 'none', needsDoubleMove: false, sharedMove: undefined };
  // The resumed plan starts at zero, so its suspended command must use the same remaining path.
  // A later OA can then index that command without revisiting already traversed cells.
  const remainingCommand: MoveCommand = { ...cmd, path: plan.steps.map(step => step.cell) };
  executeMove(ctx, mover, remainingCommand, fresh, 0, 0, decided, { pausable: true, resuming: true, ...carry });
}

// ── Stand up, charge, drag ────────────────────────────────────────────────

export function standUpLegality(ctx: Ctx, c: Combatant): Legality {
  const reasons: string[] = [];
  const cannot = whyCannotAct(c);
  if (cannot) reasons.push(cannot);
  const commandReason = companionNormalReason(ctx.s, c);
  if (commandReason) reasons.push(commandReason);
  if (!has(c, 'prone')) reasons.push(`${c.name} is not prone`);
  if (dyingOut(c)) reasons.push(`${c.name} is dying`);
  // 0.8.330 (WsWmnyiuDTrt46rdx9X6 8c — "i got stuck prone between encounters"): exploration has no action
  // economy, and every other exploration command already says so. Standing up still asked the last fight's turn for
  // a move action, so a hero whose final turn had spent it stayed prone all the way to the next room.
  const exploring = ctx.s.phase === 'exploration';
  const pay = exploring ? { ok: true, pays: 'free' as const } : canPayAction(payerOf(ctx, c), 'move');
  if (!pay.ok) reasons.push(pay.why ?? 'no move action left');
  if (!actsDuringTurn(ctx.s, c, ctx.turnId()) && !exploring) reasons.push(`it is not ${c.name}'s turn`);
  return { legal: reasons.length === 0, reasons, cost: { action: pay.ok ? pay.pays : 'none' }, provokes: [] };
}

export function executeStandUp(ctx: Ctx, c: Combatant): void {
  const pay = canPayAction(payerOf(ctx, c), 'move');
  if (ctx.s.phase !== 'exploration') spendAction(ctx, c, pay.pays, undefined, 'move');
  // 0.8.351 (O-CONJ-C): "the target provokes opportunity attacks whenever it stands up" (Conquering Blow, Keep It Down) —
  // the attacks interrupt the stand-up, so they are made against a creature still prone; an interrupt on the stand-up
  // ("when an adjacent enemy uses the stand up action") answers before it.
  // 0.8.353 (T-LOE2, plan decision 10): a SEAT's window on either now parks the stand-up (actMomentWindows.ts `runStandUp`)
  // — its attack is made while the creature is still prone, then the creature stands. Where nothing can wait the old
  // inline path stands (the window is answered after the creature is up; the interrupt is noted as by hand).
  runStandUp(ctx, c);
}

/** 0.8.362 (E2, Fey Charge): the teleport leg a Charge command opens with — where from, where to, how far, the power it
 *  expends — and what is wrong with it. */
export interface ChargeTeleportLeg { from: Combatant['pos']; to: Cell; dist: number; powerId: string | null; keepOnHit: boolean; reasons: string[] }

/**
 * 0.8.362 (E2, s2PipAEZ: "there's no prompt to use fey charge for charges"). Fey Charge: "When you charge, you
 * can expend your fey step racial power as a free action to replace up to 5 squares of your charge movement with
 * teleportation" (`chargeTeleport:<n>:<power>`, traitSentences.ts). The leg is judged here, from where the charger stands:
 * the feat, the named power on the bar and not yet used, a teleport the charger can make (line of sight, a square it can
 * land in, n squares at most), and a destination closer to the target — every square of a charge brings you closer, and
 * the teleport takes the place of those squares. The squares it covers count against the charge's speed.
 */
export function chargeTeleportLeg(ctx: Ctx, c: Combatant, target: Combatant | undefined, to: Cell): ChargeTeleportLeg {
  const reasons: string[] = [];
  const flag = (c.passives.features ?? []).map(f => /^chargeTeleport:(\d+):(.+)$/.exec(f)).find((m): m is RegExpExecArray => !!m);
  const dist = chebyshev(c.pos, to);
  const leg: ChargeTeleportLeg = { from: { ...c.pos }, to: { x: to.x, y: to.y }, dist, powerId: null, keepOnHit: (c.passives.features ?? []).includes('chargeTeleportKeepOnHit'), reasons };
  if (!flag) { reasons.push(`${c.name} has no feat that lets a charge teleport`); return leg; }
  const most = Number(flag[1]);
  const powerName = flag[2];
  const inst = c.powers.find(p => p.def.name.toLowerCase() === powerName);
  if (!inst) reasons.push(`${c.name} has no ${powerName} power to expend`);
  else if (inst.expended) reasons.push(`${inst.def.name} is already expended`);
  else leg.powerId = inst.def.id;
  if (dist < 1) reasons.push('the teleport must leave the square you start in');
  if (dist > most) reasons.push(`the charge's teleport is up to ${most} squares; that square is ${dist} away`);
  const ms = movementState(c);
  if (!ms.canTeleport) reasons.push(ms.reason ?? `${c.name} cannot teleport`);
  const t = ctx.terrain();
  if (!sightToSquare(t, c, to, ctx.s.battlefield.elevation?.[keyOf(to)] ?? 0)) reasons.push('no line of sight to the square the teleport lands in');
  const occ = canOccupy(ctx.s, t, c, to);
  if (!occ.ok) reasons.push(occ.reason ?? 'the teleport cannot land there');
  if (target && footprintDistance(to, c.sizeCells, target.pos, target.sizeCells) >= footprintDistance(c.pos, c.sizeCells, target.pos, target.sizeCells)) {
    reasons.push('the teleport must bring you closer to the target (every square of a charge does)');
  }
  return leg;
}

export function chargeLegality(ctx: Ctx, c: Combatant, cmd: Extract<Command, { type: 'Charge' }>): Legality & { plan: MovePlan; powerId: string | null; path: Cell[]; teleport?: ChargeTeleportLeg } {
  if (!cmd.teleport) return chargeLegalityFrom(ctx, c, cmd, null);
  // 0.8.362 (E2, Fey Charge): the teleport leg is judged from where the charger stands; the rest of the charge — its walk,
  // the squares closer, the end beside the target, the attack — from the square the teleport lands in.
  const leg = chargeTeleportLeg(ctx, c, ctx.maybe(cmd.targetId) ?? undefined, cmd.teleport.to);
  const orig = c.pos;
  c.pos = { x: leg.to.x, y: leg.to.y, elev: orig.elev };
  try {
    const out = chargeLegalityFrom(ctx, c, cmd, leg);
    return { ...out, legal: out.legal && leg.reasons.length === 0, reasons: [...leg.reasons, ...out.reasons], teleport: leg };
  } finally {
    c.pos = orig;
  }
}

function chargeLegalityFrom(ctx: Ctx, c: Combatant, cmd: Extract<Command, { type: 'Charge' }>, tele: ChargeTeleportLeg | null): Legality & { plan: MovePlan; powerId: string | null; path: Cell[] } {
  const reasons: string[] = [];
  const target = ctx.maybe(cmd.targetId);
  // 0.8.330 (rVbW4vGDYo5ojsYDCW32): the square the charge ends in is the seat's; the route there is the
  // engine's to find when the one the drag drew will not do (`chargeRouteTo`).
  const path = target && !target.status.dead ? chargeRouteFor(ctx, c, target, cmd) : cmd.path;
  const cannot = whyCannotAct(c);
  if (cannot) reasons.push(cannot);
  const commandReason = companionNormalReason(ctx.s, c);
  if (commandReason) reasons.push(commandReason);
  if (!actsDuringTurn(ctx.s, c, ctx.turnId())) reasons.push(`it is not ${c.name}'s turn`);
  if (!target || target.status.dead) reasons.push('no such target');
  // 0.8.330: a charge is an attack — a standard action granted not to make one cannot pay for it (Timeless Locket).
  const pay = canPayAction(payerOf(ctx, c), 'standard', true);
  if (!pay.ok) reasons.push(pay.why && /not to make an attack/.test(pay.why) ? pay.why : 'a charge needs a standard action');
  if (has(c, 'prone')) reasons.push('a prone creature cannot charge');
  // 0.8.365 (lane Z3): "When any enemy charges, its movement cannot include any square of the zone" (`noCharge`).
  { const nc = zoneRefusesCharge1206(ctx, c, path); if (nc) reasons.push(`a charge's movement cannot include any square of ${nc}`); }
  // 0.8.305: the cards that may finish this charge, judged from the square it ends in — the printed
  // melee basic attack first when it is legal there, then every stand-in. A command that names no power takes the
  // first, so the charge no longer ends in silence when the basic attack itself cannot be made (beast form).
  // 0.8.362 (E2, Fey Charge): a charge whose teleport lands it beside the target walks no squares; it ends where it landed.
  const end = path.length ? path[path.length - 1] : tele ? { x: c.pos.x, y: c.pos.y } : null;
  const options = target && !target.status.dead && end ? chargeSubstitutes(ctx, c, target, end) : [];
  const mba = resolveUsePower(c, '$mba');
  const chosen = cmd.powerId ? c.powers.find(p => p.def.id === cmd.powerId)?.def ?? null
    : c.powers.find(p => p.def.id === options[0]?.powerId)?.def ?? mba;
  const power = chosen;
  if (!power) reasons.push('no melee basic attack to charge with');
  // 0.8.295 (schema 64): a feat's charge stand-in (Hunting Spear Warder's associated powers) charges too.
  else if (cmd.powerId && !power.chargeable && power.basic !== 'melee' && !standsInForBasic(ctx, c, power, 'charge', null)) reasons.push(`${power.name} cannot be used when charging`);
  // RC p.240: a charge ends with an attack. When nothing on the bar can make one from where the charge lands, the
  // charge is refused in the attack's own words instead of spending the standard action on a walk (a user's
  // druid charged three times in beast form and swung nothing).
  else if (!cmd.powerId && options.length === 0 && target && !target.status.dead && end) {
    const why = atChargeEnd(c, end, () => chargeAttackRefusal(ctx, c, target, power));
    if (why) reasons.push(`a charge ends with an attack: ${why}`);
  }
  // 0.8.317 (Rhino Strike): a charge-only card NAMED for the charge is judged the way the chooser judges it —
  // its use still there to give, its requirement, its reach from where the charge lands — so the standard action is
  // never spent on a charge whose card will not swing.
  else if (cmd.powerId && power.chargeOnly && target && !target.status.dead && end) {
    const why = atChargeEnd(c, end, () => chargeAttackRefusal(ctx, c, target, power));
    if (why) reasons.push(`a charge ends with an attack: ${why}`);
  }
  // 0.8.330 (rVbW4vGDYo5ojsYDCW32 — "should [that terrain] have prevented a charge anyway? damaging/difficult
  // terrain etc wouldn't necessarily do so"): RC p.240's charge says nothing of terrain. Difficult terrain costs its
  // squares against the speed the charge moves (and can leave the target out of reach); hazardous terrain does not bar
  // a charge. A charge into a hazard is refused only to ASK first, as a walk into one is: the seat that accepts it
  // (`acceptHazard`) charges through. It used to be refused outright, with no way to accept it.
  const plan: MovePlan = tele && path.length === 0
    ? { legal: true, reasons: [], cost: 0, steps: [], needsDoubleMove: false, entersHazard: null, provokes: [], budget: speedFor(c, 'walk', { charging: true }), pays: 'none', flying: false }
    : planMove(ctx, c, { type: 'Move', actorId: c.id, path, mode: 'walk', allowDoubleMove: false, ...(cmd.acceptHazard ? { acceptHazard: true } : {}) }, { charge: true });
  if (!plan.legal) reasons.push(...plan.reasons.filter(r => !/double move/.test(r)));
  // 0.8.362 (E2, Fey Charge): the squares the teleport replaced count against the speed and toward the two squares.
  const teleported = tele?.dist ?? 0;
  if (plan.cost + teleported > speedFor(c, 'walk', { charging: true })) reasons.push(`a charge moves up to your speed (${speedFor(c, 'walk', { charging: true })}); the path costs ${plan.cost + teleported}${teleported ? ` (${teleported} of them teleported)` : ''}`);
  if (path.length + teleported < 2) reasons.push('a charge must move at least 2 squares');
  if (target) {
    if (!target.status.seenBy.includes(c.side) && target.side !== c.side) reasons.push('the target must be visible');
    let prev = chebyshev(c.pos, target.pos);
    let prevD = footprintDistance(c.pos, c.sizeCells, target.pos, target.sizeCells);
    for (const step of path) {
      const d = footprintDistance(step, c.sizeCells, target.pos, target.sizeCells);
      if (d >= prevD) { reasons.push(`every square of a charge must bring you closer (step to (${step.x},${step.y}) does not)`); break; }
      prevD = d; prev = d;
    }
    void prev;
    const end = path.length ? path[path.length - 1] : tele ? { x: c.pos.x, y: c.pos.y } : undefined;
    // pass69 GAP-4 (RC p.240): "a square from which it can attack the target" — the charge ATTACK's reach, not
    // the charger's bare `reach`, which is 1 for every Proving Grounds hero however long its weapon is.
    const endReach = chargeAttackReach(c, power);
    if (end && footprintDistance(end, c.sizeCells, target.pos, target.sizeCells) > endReach) {
      reasons.push(endReach > 1 ? `a charge must end within ${endReach} squares of the target, where the attack can be made` : 'a charge must end adjacent to the target');
    }
    // Session E: the charge's attack needs line of effect from where it ends —
    // a square diagonally across a wall corner or a closed door leaf is no good.
    else if (end && !meleeLineOfEffect(ctx.terrain(), end, c.sizeCells, target.pos, target.sizeCells)) reasons.push('a wall is between the end of the charge and the target');
  }
  // 0.8.317 (Rhino Strike): a charge whose card says its movement does not provoke provokes nobody.
  const provokes = chargeMovesQuietly(ctx, c, power, target?.id ?? null) ? [] : plan.provokes;
  return { legal: reasons.length === 0, reasons, cost: { action: 'standard', squares: plan.cost + teleported }, provokes, preview: { pathCosts: plan.steps, entersHazard: plan.entersHazard, ...(power ? { chargePower: power.id } : {}), ...(options.length ? { chargeOptions: options } : {}) }, plan, powerId: power?.id ?? null, path };
}

/** 0.8.330: the route a Charge command is judged and walked on. The command's own path when it is a charge route —
 *  every square in it can be entered, each one closer to the target, within the charging speed — and enters no
 *  hazardous square the seat has not accepted. Otherwise the best route to the SAME end square (`chargeRouteTo`): one
 *  that keeps out of hazards when there is one, else the least hazardous (the charge is then judged on it, and asks
 *  before entering the hazard). With no route at all, the command's path, refused in its own words. */
function chargeRouteFor(ctx: Ctx, c: Combatant, target: Combatant, cmd: Extract<Command, { type: 'Charge' }>): Cell[] {
  const given = cmd.path;
  if (given.length < 2) return given;
  const end = given[given.length - 1];
  const asGiven = planMove(ctx, c, { type: 'Move', actorId: c.id, path: given, mode: 'walk', allowDoubleMove: false, ...(cmd.acceptHazard ? { acceptHazard: true } : {}) }, { charge: true });
  let prevD = footprintDistance(c.pos, c.sizeCells, target.pos, target.sizeCells);
  let closer = true;
  for (const step of given) {
    const d = footprintDistance(step, c.sizeCells, target.pos, target.sizeCells);
    if (d >= prevD) { closer = false; break; }
    prevD = d;
  }
  const shapeOk = closer && !asGiven.reasons.some(r => /^step \d+/.test(r)) && asGiven.cost <= speedFor(c, 'walk', { charging: true });
  if (shapeOk && (!asGiven.entersHazard || cmd.acceptHazard)) return given;
  return chargeRouteTo(ctx, c, target, end, false) ?? chargeRouteTo(ctx, c, target, end, true) ?? given;
}

export function executeCharge(ctx: Ctx, c: Combatant, cmd: Extract<Command, { type: 'Charge' }>, leg: ReturnType<typeof chargeLegality>): void {
  spendAction(ctx, c, 'standard', undefined, undefined, true);
  const plan: MovePlan = { ...leg.plan, pays: 'none', needsDoubleMove: false };
  addCondition(ctx, c, 'charging', 'thisTurn', { sourceId: c.id, sourceLabel: 'charge' });
  // 0.8.315 (filed in 0.8.314's move lane): the charge SUSPENDS with its move. `executeMove` returns the moment
  // a seat's opportunity-attack window opens, and until now `executeCharge` carried straight on — it emitted
  // `Charged`, measured reach FROM THE SQUARE THE CHARGER HAD NOT LEFT YET and then, one square short, made no
  // attack at all: the standard action bought a walk. The attack the charge still owes is parked on the charger
  // and made by `finishCharge` when the move finishes, from the square it actually arrives in.
  c.actions.chargePending = { targetId: cmd.targetId, powerId: leg.powerId ?? '', path: leg.path.map(p => ({ ...p })),
    ...(cmd.options?.miscAttack || cmd.options?.miscDamage ? { misc: { ...(cmd.options.miscAttack ? { miscAttack: cmd.options.miscAttack } : {}), ...(cmd.options.miscDamage ? { miscDamage: cmd.options.miscDamage } : {}) } } : {}) };
  // 0.8.331 (fix-engine-1003, review #4): the standard just paid is the one an action point bought — the charge's attack
  // is the attack the point was spent to make (`usePowerNow`'s `apAction`); a charge that falls short still used it.
  if (c.history.apActionPending) { delete c.history.apActionPending; c.actions.chargePending.apAction = true; }
  // 0.8.330: the route the charge takes, when it is not the one the command drew (`chargeRouteFor`).
  if (leg.path.length !== cmd.path.length || leg.path.some((p, i) => !sameCell(p, cmd.path[i]))) {
    const hazards = leg.plan.steps.some(st => st.hazard);
    ctx.note(`${c.name} charges by a route where every square brings it closer${hazards ? '' : ' and none is hazardous'}`, 'info');
  }
  // 0.8.317 (Rhino Strike): the card's rider makes this charge's movement quiet (`opportunityAttackReason` reads it
  // through `chargePending` at every step); the log says so once, where the missing opportunity attacks would be.
  { const card = leg.powerId ? c.powers.find(p => p.def.id === leg.powerId)?.def : null;
    const quiet = chargeQuietSource(ctx, c, card);
    if (quiet) ctx.note(card && quiet === card.name ? `${c.name} charges with ${card.name}: the movement does not provoke opportunity attacks` : `${quiet}: ${c.name}'s movement in this charge does not provoke opportunity attacks`, 'info'); }
  // 0.8.362 (E2, Fey Charge): the teleport leg goes first. The power is expended (a free action, as printed),
  // the charger leaves its square by teleporting — what answers a teleport answers it ("when you leave a square by
  // teleporting": Slashing Wake) — and the walk, if any, starts where it landed. Its departure and arrival interrupts are
  // answered inline (a seat window cannot park a charge between its two legs; the log says so where one would have asked).
  if (leg.teleport) {
    const tl = leg.teleport;
    const inst = tl.powerId ? c.powers.find(p => p.def.id === tl.powerId) : undefined;
    if (inst) {
      spendUseOf(ctx, c, inst, inst.def);
      if (tl.keepOnHit) c.history.chargeTeleportRefund = inst.def.id; else delete c.history.chargeTeleportRefund;
    }
    ctx.note(`${c.name} expends ${inst?.def.name ?? 'the power'} to teleport ${tl.dist} square${tl.dist === 1 ? '' : 's'} of the charge`, 'info');
    const fromT = { ...c.pos };
    const dep = teleportDeparturePass(ctx, c, fromT, tl.to, null, false);
    if (dep.fails) {
      c.actions.chargePending!.stopped = true;
      finishCharge(ctx, c);
      return;
    }
    teleportTo(ctx, c, tl.to);
    c.history.movedThisTurn = true;
    if (!c.status.dead) {
      const ew = moveEndInterrupts(ctx, c, fromT, 'teleport', { noSeatWindow: true, teleport: true });
      if (teleportFailsOnArrival(ctx, c, fromT, ew.outs)) {
        c.actions.chargePending!.stopped = true;
        finishCharge(ctx, c);
        return;
      }
    }
    finishTeleportMove(ctx, c, fromT, tl.to, tl.dist, false);
    if (leg.path.length === 0 || c.status.dead || !canAct(c)) { finishCharge(ctx, c); return; }
  }
  // `finishCharge` runs from `executeMove`'s own tail, so the resumed half of a suspended move finishes the
  // charge exactly where the uninterrupted one does. NOTE (review round): this `executeMove` is deliberately
  // NOT pausable (`opts.pausable` left off), so it has exactly two ways out — it completes and its tail calls
  // `finishCharge`, or it parks itself on a seat's opportunity-attack window (`ctx.s.suspended.kind === 'move'`)
  // whose only exits, `resumeMove`'s stopped branch and `executeMove`'s tail, BOTH call `finishCharge`. There
  // is no third path, so `chargePending` cannot be stranded here; `startTurn` and `clearAllDelays` drop it
  // anyway, because a charge lives inside one turn.
  executeMove(ctx, c, { type: 'Move', actorId: c.id, path: leg.path, mode: 'walk', ...(cmd.acceptHazard ? { acceptHazard: true } : {}) }, plan, 0, 0);
}

/** 0.8.315: the attack half of a charge, once its move has finished — inline when nothing interrupted it, or
 *  after a seat's opportunity-attack window suspended and resumed that move. */
export function finishCharge(ctx: Ctx, c: Combatant): void {
  const pending = c.actions.chargePending;
  if (!pending) return;
  c.actions.chargePending = null;
  const target = ctx.maybe(pending.targetId);
  // The path the charger ACTUALLY walked: a charge stopped short (or cut off) announces what happened, not the
  // route it intended (review round).
  const walked = pending.stopped
    ? (c.history.lastMovePath ?? [{ x: c.pos.x, y: c.pos.y }]).map(p => ({ x: p.x, y: p.y }))
    : pending.path;
  const command: Extract<Command, { type: 'Charge' }> = { type: 'Charge', actorId: c.id, targetId: pending.targetId, path: pending.path, ...(pending.powerId ? { powerId: pending.powerId } : {}), ...(pending.misc ? { options: { ...pending.misc } } : {}) };
  ctx.emit({ type: 'Charged', combatantId: c.id, targetId: pending.targetId, path: walked });
  const chargePower = pending.powerId ? c.powers.find(p => p.def.id === pending.powerId)?.def ?? null : null;
  // PHB Fighter, Combat Superiority: the charge's movement stopped before it arrived, so there is no charge
  // attack — and the standard action stays spent, as it does for any charge that falls short.
  if (pending.stopped) ctx.note(`${c.name}'s charge was stopped short — there is no charge attack`, 'warn');
  // 0.8.351 (T-RULES; Bc4CnzHU9Ugt7mFc48mX — an Iron Circle Enforcer charged into Phantom Chasm's zone, "any enemy
  // that enters the zone falls prone", and still swung): a charge cannot start prone (`chargeLegality`), so a charger that
  // is prone here was knocked down during the charge's own movement — the move ended where it fell (`moveMustEnd`) and the
  // charge ends with it, with no charge attack. The standard action stays spent, as for any charge stopped short.
  else if (has(c, 'prone')) ctx.note(`${c.name} is knocked prone during the charge — the charge ends there with no attack`, 'warn');
  // pass69 GAP-4: the swing is made at the CHARGE ATTACK's reach (a longspear reaches 2), not the charger's bare
  // `reach`; the legality above let the charge end there, so the attack must be able to land from there.
  else if (target && !target.status.dead && canAct(c) && withinReach(c, target, chargeAttackReach(c, chargePower)) && chargePower) {
    // S1: the charge's attack may pause for a seat's window; the frame then
    // owes the charge's bookkeeping (`after: 'charge'`) when it completes.
    // 0.8.339 (Boots of the Mighty Charge): a card the charge swings only through a SPENDING stand-in spends that item
    // daily first, and the log says which item paid for which card.
    const spends = spendingStandInFor(ctx, c, chargePower, target);
    if (spends) {
      const inst = c.powers.find(x => x.def.id === spends);
      if (inst) { spendUseOf(ctx, c, inst, inst.def); ctx.note(`${c.name} uses ${inst.def.name}: ${chargePower.name} at the end of the charge`, 'info'); }
    }
    const res = usePowerNow(ctx, c, chargePower, { free: true, targetIds: [target.id], charging: true, noProvoke: true, command, after: 'charge', ...(pending.apAction ? { apAction: true as const } : {}), ...(pending.misc ? { options: { ...pending.misc } } : {}) });
    if (res.paused) return;
  }
  // The charge arrived and still swung nothing. RC p.240 makes the attack half of the action, so the reason is
  // said out loud rather than left as a silent walk that spent a standard (review round).
  else if (pending.stopped || has(c, 'prone')) { /* already said above */ }
  else if (!chargePower) ctx.note(`${c.name}'s charge ends with no attack — no melee basic attack to charge with`, 'warn');
  else if (!target || target.status.dead || target.status.removed) ctx.note(`${c.name}'s charge ends with no attack — the target is gone`, 'warn');
  else if (!canAct(c)) ctx.note(`${c.name}'s charge ends with no attack — ${whyCannotAct(c) ?? 'it cannot act'}`, 'warn');
  else ctx.note(`${c.name}'s charge ends with no attack — ${target.name} is out of reach from the square the charge ended in`, 'warn');
  c.actions.charged = true;
  c.actions.moveInProgress = null;
  for (const inst of c.conditions.filter(x => x.kind === 'charging')) endCondition(ctx, c, inst.id, 'expired');
}

/** Drag an unconscious/dying ally: a move at half speed, ally follows. */
export function dragLegality(ctx: Ctx, c: Combatant, cmd: Extract<Command, { type: 'DragAlly' }>): Legality & { plan: MovePlan } {
  const reasons: string[] = [];
  const ally = ctx.maybe(cmd.targetId);
  if (!ally || ally.side !== c.side) reasons.push('drag an ally');
  else if (!adjacent(c, ally)) reasons.push(`${ally.name} is not adjacent`);
  const plan = planMove(ctx, c, { type: 'Move', actorId: c.id, path: cmd.path, mode: 'walk' });
  if (!plan.legal) reasons.push(...plan.reasons);
  if (plan.cost > Math.floor(speedFor(c, 'walk') / 2) && ctx.s.phase !== 'exploration') reasons.push(`dragging moves at half speed (${Math.floor(speedFor(c, 'walk') / 2)})`);
  return { legal: reasons.length === 0, reasons, cost: { action: plan.pays === 'free' ? 'free' : 'move', squares: plan.cost }, provokes: plan.provokes, plan };
}

export function executeDrag(ctx: Ctx, c: Combatant, cmd: Extract<Command, { type: 'DragAlly' }>, leg: ReturnType<typeof dragLegality>): void {
  const ally = ctx.c(cmd.targetId);
  const before = { ...c.pos };
  executeMove(ctx, c, { type: 'Move', actorId: c.id, path: cmd.path, mode: 'walk' }, leg.plan, 0, 0);
  // The ally follows into the dragger's previous square chain: place it in
  // the square the dragger just left (adjacent to the dragger).
  if (!sameCell(before, c.pos)) {
    const prev = cmd.path.length >= 2 ? cmd.path[cmd.path.length - 2] : before;
    const allyFrom = { x: ally.pos.x, y: ally.pos.y };
    ally.pos = { x: prev.x, y: prev.y, elev: c.pos.elev };
    ctx.emit({ type: 'ForcedMoved', targetId: ally.id, sourceId: c.id, move: 'slide', from: before, to: { ...ally.pos }, squares: 1, path: [{ x: prev.x, y: prev.y }], label: 'dragged' });
    // 0.8.317 (round 2): dragged is moved — forced, by the dragger.
    fireMoved(ctx, ally, allyFrom, { mode: null, movedBy: c.id, forced: true });
  }
}

/**
 * S5 (attack.basicAttackWrap): the engine's own charge path from where `actor` stands to a square from which it
 * can swing at `target` — every step closer, at least two squares, within the charging speed, no hazard, line
 * of effect from the landing square. The brain's leg finder does the same for its own turns; this one serves a
 * charge the RULES make ("You charge and make the following attack", "make a charge attack as a free action")
 * and a seat's `Attack` with a card whose use is a charge. Null when no such path exists.
 */
export function chargePathTo(ctx: Ctx, actor: Combatant, target: Combatant, power?: PowerDef | null): Cell[] | null {
  const t = ctx.terrain();
  const flying = actor.moveMode === 'fly' || has(actor, 'flying');
  const speed = speedFor(actor, 'walk', { charging: true });
  // pass69 GAP-4: the path may stop where the CHARGE ATTACK reaches; the caller passes the power that will swing
  // (the melee basic attack when it passes none), so a reach weapon is not walked past its own reach.
  const reach = chargeAttackReach(actor, power ?? resolveUsePower(actor, '$mba'));
  const hazard = new Set(ctx.s.battlefield.hazard);
  const DIRS = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }, { x: 1, y: 1 }, { x: 1, y: -1 }, { x: -1, y: 1 }, { x: -1, y: -1 }];
  const path: Cell[] = [];
  let cur: Cell = { x: actor.pos.x, y: actor.pos.y };
  let cost = 0;
  // pass69 (movement GAP-2): the leg carries its own 1-2-1 diagonal count, like any other planned path.
  let diagonals = 0;
  let prevD = footprintDistance(cur, actor.sizeCells, target.pos, target.sizeCells);
  if (prevD <= 1) return null;
  let guard = 0;
  while (guard++ < 24) {
    if (prevD <= reach && path.length >= 2) return path;
    const options: Array<{ cell: Cell; d: number; cost: number }> = [];
    for (const dir of DIRS) {
      const to = { x: cur.x + dir.x, y: cur.y + dir.y };
      const d = footprintDistance(to, actor.sizeCells, target.pos, target.sizeCells);
      if (d >= prevD) continue;
      const last = d <= reach;
      if (last && path.length + 1 >= 2 && !meleeLineOfEffect(t, to, actor.sizeCells, target.pos, target.sizeCells)) continue;
      const chk = checkStep(ctx.s, t, actor, cur, to, flying, last, false, diagonals);
      if (!chk.ok || chk.hazard || hazard.has(keyOf(to))) continue;
      if (!last && !checkStep(ctx.s, t, actor, cur, to, flying, false, false, diagonals).ok) continue;
      options.push({ cell: to, d, cost: chk.cost });
    }
    if (!options.length) return null;
    options.sort((a, b) => a.d - b.d || a.cost - b.cost || a.cell.y - b.cell.y || a.cell.x - b.cell.x);
    const next = options[0];
    if (cost + next.cost > speed) return null;
    if (next.cell.x !== cur.x && next.cell.y !== cur.y) diagonals += 1;
    cost += next.cost;
    path.push(next.cell);
    cur = next.cell;
    prevD = next.d;
  }
  return null;
}

/**
 * 0.8.330 (rVbW4vGDYo5ojsYDCW32 — "a viable charge path to a flanking square avoiding hazardous terrain was
 * not detected … (settled for a non-flanking charge)"): the best charge route from where `actor` stands to the square
 * `end`, or null when there is none. A seat drags its token to the square it wants to charge INTO; the route the drag
 * drew is the measuring tool's shortest walk, which knows nothing of hazards and need not bring the charger closer with
 * every square — so a charge into a flanking square was refused while a good route to it existed.
 *
 * RC p.240 (Charge): "Move up to your speed toward the target. Each square of movement must bring you closer to the
 * target, and you must end the move at least 2 squares away from your starting position." With every square one
 * closer, every route to `end` has the same number of squares; among them the route taken is the one that enters the
 * fewest hazardous squares, then leaves the fewest squares an enemy threatens, then costs the least (difficult
 * terrain), then turns the fewest diagonal corners (the straightest), then the first in reading order. `allowHazard`
 * false keeps to routes with no hazardous square.
 */
export function chargeRouteTo(ctx: Ctx, actor: Combatant, target: Combatant, end: Cell, allowHazard: boolean): Cell[] | null {
  const t = ctx.terrain();
  const flying = actor.moveMode === 'fly' || has(actor, 'flying');
  const speed = speedFor(actor, 'walk', { charging: true });
  const dist = (p: Cell): number => footprintDistance(p, actor.sizeCells, target.pos, target.sizeCells);
  const start: Cell = { x: actor.pos.x, y: actor.pos.y };
  const d0 = dist(start), dEnd = dist(end);
  if (d0 - dEnd < 2 || d0 - dEnd > speed) return null;
  const hazard = new Set(ctx.s.battlefield.hazard);
  // 0.8.348 (D-SIGHT; owed since 0.8.331): the creatures whose opportunity attacks a lane provokes are counted as a SET
  // (a creature takes one opportunity attack a turn, however many of its squares the lane leaves) and judged with the
  // charger planned onto each square it leaves (`oaTakersFor(…, planned)`) — the execution-time reading judged every
  // taker's reach from the START square and under-counted the takers further along, so a lane past a guard looked free.
  type Best = { hazards: number; provokes: number; takers: CombatantId[]; cost: number; diagonals: number; prev: string | null; cell: Cell };
  const better = (a: Best, b: Best): boolean => a.hazards !== b.hazards ? a.hazards < b.hazards : a.provokes !== b.provokes ? a.provokes < b.provokes
    : a.cost !== b.cost ? a.cost < b.cost : a.diagonals < b.diagonals;
  const takersMemo = new Map<string, CombatantId[]>();
  const takersAt = (c: Cell): CombatantId[] => {
    const k = keyOf(c);
    let ids = takersMemo.get(k);
    if (!ids) { ids = oaTakersFor(ctx, actor, c, 'move', true).map(e => e.id); takersMemo.set(k, ids); }
    return ids;
  };
  let layer = new Map<string, Best>([[keyOf(start), { hazards: 0, provokes: 0, takers: [], cost: 0, diagonals: 0, prev: null, cell: start }]]);
  const all = new Map<string, Best>(layer);
  for (let d = d0; d > dEnd; d--) {
    const next = new Map<string, Best>();
    const froms = [...layer.values()].sort((a, b) => a.cell.y - b.cell.y || a.cell.x - b.cell.x);
    for (const from of froms) {
      const leaving = takersAt(from.cell);
      const takers = leaving.length ? [...new Set([...from.takers, ...leaving])] : from.takers;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const to: Cell = { x: from.cell.x + dx, y: from.cell.y + dy };
        if (dist(to) !== d - 1) continue;
        const last = d - 1 === dEnd;
        if (last && !sameCell(to, end)) continue;
        // The landing square must reach the target from where the charge ends (`chargeLegality` asks the same).
        if (last && !meleeLineOfEffect(t, to, actor.sizeCells, target.pos, target.sizeCells)) continue;
        const chk = checkStep(ctx.s, t, actor, from.cell, to, flying, last, false);
        if (!chk.ok) continue;
        const entersHazard = chk.hazard || hazard.has(keyOf(to));
        if (entersHazard && !allowHazard) continue;
        const cand: Best = { hazards: from.hazards + (entersHazard ? 1 : 0), provokes: takers.length, takers, cost: from.cost + chk.cost,
          diagonals: from.diagonals + (dx && dy ? 1 : 0), prev: keyOf(from.cell), cell: to };
        if (cand.cost > speed) continue;
        const k = keyOf(to);
        const had = next.get(k);
        if (!had || better(cand, had)) next.set(k, cand);
      }
    }
    if (!next.size) return null;
    for (const [k, v] of next) all.set(k, v);
    layer = next;
  }
  const fin = layer.get(keyOf(end));
  if (!fin) return null;
  const path: Cell[] = [];
  for (let cur: Best | undefined = fin; cur && cur.prev !== null; cur = all.get(cur.prev)) path.unshift({ x: cur.cell.x, y: cur.cell.y });
  return path;
}

/** Does anyone on `side` currently see `c`? */
export function seenBySide(ctx: Ctx, c: Combatant, side: Combatant['side']): boolean {
  const t = ctx.terrain();
  for (const v of ctx.living()) {
    if (v.side !== side || !canSee(v)) continue;
    if (combatantsSee(t, v, c)) return true;
  }
  return false;
}

export { roomAt, isDazed };

/**
 * 0.8.331 (lane sight-oa-1003; 5q7iSrscb83CUyYVhOXR #3 — "pathing avoidably provoked an OppAttk from a
 * cyclops slaver"): the route a dragged walk takes. A drag's path is the measuring tool's cheapest route to the square
 * the token was dropped on, and that tool knows nothing of who threatens what — it walked past a reach-2 cyclops's
 * neighbouring squares when an equally short way round provoked nothing. (The cyclops threatened only its adjacent
 * squares, as it should: no Threatening Reach, RC p.246 — `oaReach`.)
 *
 * With `Move.autoRoute` the engine walks, to the SAME end square, the route that costs no more than the drawn one and
 * leaves the fewest squares an enemy could swing from (`leastProvokingRoute`) — and only when that route provokes fewer
 * opportunity attacks than the drawn one, enters no hazard the drawn one did not, and is a legal path; otherwise the
 * drawn path, as before. A shift, a teleport, a squeeze and an exploring walk keep their path. The seat that wants a
 * particular route still draws it square by square (no `autoRoute`).
 */
export function quietWalkRoute(ctx: Ctx, mover: Combatant, cmd: Extract<Command, { type: 'Move' }>): Cell[] {
  const given = cmd.path;
  if (!cmd.autoRoute || !given.length || ctx.s.phase === 'exploration') return given;
  if (cmd.mode === 'shift' || cmd.mode === 'teleport' || cmd.mode === 'squeeze') return given;
  const plain: Extract<Command, { type: 'Move' }> = { type: 'Move', actorId: cmd.actorId, path: given, mode: cmd.mode, ...(cmd.allowDoubleMove ? { allowDoubleMove: true } : {}), ...(cmd.acceptHazard ? { acceptHazard: true } : {}) };
  const asGiven = planMove(ctx, mover, plain);
  if (!asGiven.provokes.length || asGiven.reasons.some(r => /^step \d+/.test(r))) return given;
  const flying = cmd.mode === 'fly' || mover.moveMode === 'fly' || (has(mover, 'flying') && cmd.mode !== 'walk');
  const route = leastProvokingRoute(ctx, mover, given[given.length - 1], flying, asGiven.cost, !!asGiven.entersHazard);
  if (!route || (route.length === given.length && route.every((p, i) => sameCell(p, given[i])))) return given;
  const quiet = planMove(ctx, mover, { ...plain, path: route });
  if (quiet.reasons.some(r => /^step \d+/.test(r)) || quiet.cost > asGiven.cost) return given;
  if (quiet.entersHazard && !asGiven.entersHazard) return given;
  // 0.8.331 (fix-engine-1003, review #2): nor a square of a damaging zone or aura, an armed pressure plate or
  // difficult terrain the drawn path did not enter — the quiet way round is never a worse walk than the drawn one.
  const drawnRisk = routeRiskCells(ctx, mover, given);
  if ([...routeRiskCells(ctx, mover, route)].some(k => !drawnRisk.has(k))) return given;
  return quiet.provokes.length < asGiven.provokes.length ? route : given;
}

/** 0.8.331: the route from where `mover` stands to `end` costing at most `maxCost` that leaves the fewest squares an
 *  enemy could make an opportunity attack from (`oaTakersFor`, counted per taker), then the cheapest, then the fewest
 *  diagonal steps; null when none. Searched by cost (every step costs at least 1), pruned to squares from which `end`
 *  is still within the budget; `allowHazard` false keeps out of hazardous squares. */
function leastProvokingRoute(ctx: Ctx, mover: Combatant, end: Cell, flying: boolean, maxCost: number, allowHazard: boolean): Cell[] | null {
  const t = ctx.terrain();
  const start: Cell = { x: mover.pos.x, y: mover.pos.y };
  const threat = new Map<string, number>();
  const takersAt = (c: Cell): number => {
    const k = keyOf(c);
    let n = threat.get(k);
    if (n === undefined) { n = oaTakersFor(ctx, mover, c, 'move', true).length; threat.set(k, n); }
    return n;
  };
  type Label = { cell: Cell; cost: number; leaves: number; diagonals: number; prev: string | null };
  const sk = (c: Cell, cost: number, parity: number): string => `${c.x},${c.y}|${cost}|${parity}`;
  const labels = new Map<string, Label>();
  const buckets: string[][] = Array.from({ length: maxCost + 1 }, () => []);
  const first = sk(start, 0, 0);
  labels.set(first, { cell: start, cost: 0, leaves: 0, diagonals: 0, prev: null });
  buckets[0].push(first);
  let best: { key: string; label: Label } | null = null;
  let explored = 0;
  for (let cost = 0; cost <= maxCost; cost++) {
    for (const k of buckets[cost].sort(byCodePoint)) {
      const cur = labels.get(k)!;
      if (sameCell(cur.cell, end)) {
        if (!best || cur.leaves < best.label.leaves || (cur.leaves === best.label.leaves && cur.diagonals < best.label.diagonals)) best = { key: k, label: cur };
        continue;
      }
      if (++explored > 20000) break;
      const leaving = takersAt(cur.cell);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const to: Cell = { x: cur.cell.x + dx, y: cur.cell.y + dy };
        const last = sameCell(to, end);
        const chk = checkStep(ctx.s, t, mover, cur.cell, to, flying, last, false, cur.diagonals);
        if (!chk.ok || (chk.hazard && !allowHazard)) continue;
        const nc = cost + chk.cost;
        if (nc > maxCost || nc + chebyshev(to, end) > maxCost) continue;
        const diagonals = cur.diagonals + (dx && dy ? 1 : 0);
        const nk = sk(to, nc, diagonals % 2);
        const cand: Label = { cell: to, cost: nc, leaves: cur.leaves + leaving, diagonals, prev: k };
        const had = labels.get(nk);
        if (had && (had.leaves < cand.leaves || (had.leaves === cand.leaves && had.diagonals <= cand.diagonals))) continue;
        if (!had) buckets[nc].push(nk);
        labels.set(nk, cand);
      }
    }
  }
  if (!best) return null;
  const path: Cell[] = [];
  for (let cur: Label | undefined = best.label; cur && cur.prev !== null; cur = labels.get(cur.prev)) path.unshift({ x: cur.cell.x, y: cur.cell.y });
  return path;
}

/**
 * 0.8.331 (lane sight-oa-1003; 5q7iSrscb83CUyYVhOXR #4 — "domination should give the option to move to a
 * destination along a particular path (provoking OppAttks along the way)"): the routes a walk of `mover` can take within
 * `budget` squares to each square it reaches, one per distinct set of creatures whose opportunity attacks the route
 * provokes (`oaTakersFor` at every square it leaves), each the cheapest route with that set; hazardous squares are kept
 * out. Keyed by the end square; each list fewest provokers first, then cheapest, then the set's ids in code-point order.
 * RC p.230: the dominator chooses the creature's action, and the route of a walk is part of the walk.
 */
export function walkRouteChoices(ctx: Ctx, mover: Combatant, budget: number, mode: MoveMode): Map<string, Array<{ path: Cell[]; provokes: CombatantId[]; cost: number }>> {
  const t = ctx.terrain();
  const flying = mode === 'fly' || mover.moveMode === 'fly' || (has(mover, 'flying') && mode !== 'walk');
  const start: Cell = { x: mover.pos.x, y: mover.pos.y };
  const takers = new Map<string, CombatantId[]>();
  const takersAt = (c: Cell): CombatantId[] => {
    const k = keyOf(c);
    let ids = takers.get(k);
    if (!ids) { ids = mode === 'shift' ? [] : oaTakersFor(ctx, mover, c, 'move', true).map(e => e.id).sort(byCodePoint); takers.set(k, ids); }
    return ids;
  };
  type Label = { cell: Cell; cost: number; set: CombatantId[]; diagonals: number; prev: string | null };
  const sk = (c: Cell, set: CombatantId[]): string => `${c.x},${c.y}|${set.join('+')}`;
  const labels = new Map<string, Label>();
  const buckets: string[][] = Array.from({ length: Math.max(0, budget) + 1 }, () => []);
  const first = sk(start, []);
  labels.set(first, { cell: start, cost: 0, set: [], diagonals: 0, prev: null });
  buckets[0].push(first);
  let explored = 0;
  for (let cost = 0; cost <= budget; cost++) {
    for (const k of buckets[cost].sort(byCodePoint)) {
      const cur = labels.get(k)!;
      if (cur.cost !== cost || ++explored > 20000) continue;
      const leaving = takersAt(cur.cell);
      const set = leaving.length ? [...new Set([...cur.set, ...leaving])].sort(byCodePoint) : cur.set;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const to: Cell = { x: cur.cell.x + dx, y: cur.cell.y + dy };
        const chk = checkStep(ctx.s, t, mover, cur.cell, to, flying, false, mode === 'shift', cur.diagonals);
        if (!chk.ok || chk.hazard) continue;
        const nc = cost + chk.cost;
        if (nc > budget) continue;
        const nk = sk(to, set);
        const had = labels.get(nk);
        const diagonals = cur.diagonals + (dx && dy ? 1 : 0);
        if (had && (had.cost < nc || (had.cost === nc && had.diagonals <= diagonals))) continue;
        labels.set(nk, { cell: to, cost: nc, set, diagonals, prev: k });
        buckets[nc].push(nk);
      }
    }
  }
  const out = new Map<string, Array<{ path: Cell[]; provokes: CombatantId[]; cost: number }>>();
  for (const [k, label] of labels) {
    if (label.prev === null || k !== sk(label.cell, label.set)) continue;
    const path: Cell[] = [];
    for (let cur: Label | undefined = label; cur && cur.prev !== null; cur = labels.get(cur.prev)) path.unshift({ x: cur.cell.x, y: cur.cell.y });
    const ck = keyOf(label.cell);
    const list = out.get(ck) ?? [];
    list.push({ path, provokes: label.set, cost: label.cost });
    out.set(ck, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.provokes.length - b.provokes.length || a.cost - b.cost || byCodePoint(a.provokes.join('+'), b.provokes.join('+')));
  return out;
}

/** 0.8.331 (fix-engine-1003, review #2): the squares of `path` (every square of the mover's space at each step) that
 *  could cost the walker something beyond opportunity attacks — a zone's or an active aura's square whose effects act
 *  on entering, at the start or at the end of a turn (`onEnter` / `onStartTurn` / `onEndTurn`), an armed pressure
 *  plate's square, a difficult square (painted or a zone's). `quietWalkRoute` walks another route only when it enters
 *  none of these the drawn path did not. Conservative: who a field's filter spares is not asked. */
function routeRiskCells(ctx: Ctx, mover: Combatant, path: Cell[]): Set<string> {
  const t = ctx.terrain();
  const acts = (e: { onEnter?: Effect[]; onStartTurn?: Effect[]; onEndTurn?: Effect[] }): boolean => !!(e.onEnter?.length || e.onStartTurn?.length || e.onEndTurn?.length);
  const risky = new Set<string>();
  for (const z of ctx.s.zones) if (zoneTickTables(z).some(acts)) for (const k of z.cells) risky.add(k);
  for (const o of ctx.living()) {
    if (o.id === mover.id) continue;
    for (const a of o.passives.auras) if (acts(a.effects) && auraActive(o, a)) for (const k of auraCellsOf(o, a.radius)) risky.add(k);
  }
  for (const obj of Object.values(ctx.s.objects)) {
    if (obj.kind === 'trap' && obj.trap?.armed && obj.trap.trigger === 'plate' && !obj.destroyed) for (const c of obj.cells) risky.add(keyOf(c));
  }
  const out = new Set<string>();
  for (const step of path) for (const f of footprintCells(step, mover.sizeCells)) {
    const k = keyOf(f);
    if (risky.has(k) || t.difficult.has(k) || t.difficultZones.has(k)) out.add(k);
  }
  return out;
}
