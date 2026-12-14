/**
 * Effect application: damage intake and death (§3.7), healing, conditions
 * with stacking and events, marks and designations, forced movement,
 * zones/conjurations/summons, and the `Effect` dispatcher every power,
 * trigger, aura and zone goes through.
 */

import { zoneOnlyMatches } from '../zoneHolds1206.js';
import { applyZoneEach1206, applyZoneMove1206, layZoneActs1206 } from './zoneActs1206Engine.js';
import { insubstantialVs1206, syncZoneGrants1206, zoneEnded1206, zoneRefusesForced1206, zoneSaveAnyEnds1206, zoneSaveFits1206 } from './zoneEngine1206.js';
import { teleportDepartureFails, teleportFailsOnArrival } from './actMoments.js';
import { bloodIsLifeAnswer } from './bloodIsLife.js';
import { applyAllySurgeAsk } from './allySurgeAsk.js';
import { damageTypes as normalizeDamageTypes, matchingResistances, matchingResistancesFor, matchingVulnerabilities, matchingVulnerabilitiesFor, resolveDamageIntake } from '../../rules/damageIntake.js';
import type { DamageComponent } from '../../rules/damageIntake.js';
import { moderateDc } from '../../rules/skillDcs.js';
import type {
  AbilityKey, DamageIntakeReason, AttackKind, Cell, Combatant, CombatantId, Command, ConditionData, ConditionEndReason, ConditionKind, Conjuration, DamageSpec, Decision, DefenseKey, Duration, DurationEvent, DurationShorthand, Effect,
  EffectInstanceId, EffectWalkState, EffectWho, ForcedMoveKind, PickRules, MoveDestination, MoveMode, MoveSquares, PendingEffect, PendingForcedMove, PendingMove, PowerDef, PowerId, PowerInstance, Predicate, SuspendedCommand, TriggerDef, Zone, ZoneEffects, AreaSpec,
} from '../types.js';
import { spiritOf, ownedCreatures, companionSpot, adjacentToCompanion, withinOfCompanion, actsOnOwnersTurn, actsDuringTurn } from '../companions.js';
import { summonDropDamage, shownCreatureName } from './summonRules1212.js';
import { Ctx, abilityMod, rollDice, tierOfLevel, type DiceRoll } from './ctx.js';
import { presetTypingRoll, typedByTable } from './typingTable.js';
import { applyDamageRetype } from './damageRetype.js';
import { applyStanceSlots, riderStanceId, stanceToSupersede } from './stanceSlots.js';
import { expandDuration, startsArmed, clockLinks } from '../durations.js';
import {
  applyCondition, attackClassOf, canAct, canBeForcedMoved, conditionResistances, conditionVulnerabilities, withVulnerabilityIncreases, has, isInsubstantial,
  removeCondition, removeConditionsOfKind, CONDITION_LABELS, movementState, canTakeOpportunityAction,
  affectedBy, forbids, immuneToCondition, immuneToNonDamage, RESTRICTION_LABELS, traitActive, canSee,
  stanceShapeWord, dyingOut, consciousDyingExtraActions, markSourceLabel,
} from '../conditions.js';
import {
  adjacent, areaBurstCells, canOccupy, chebyshev, closeBlastCells, closeBurstCells, footprintCells, footprintDistance, forcedStepCandidates, forcedStepOk, forcedPassOk, keyOf, parseKey,
  nearestAdjacentCell, combatantsInCells, distanceBetween, checkStep, sightToSquare, hasLineOfEffect, withinReach, inBounds, isSolid,
  heightOf, topOf, inVerticalBand, combatantsSee,
} from '../geometry.js';
import { meleeLineOfEffect } from '../meleeLine.js';
import { evalPredicate, evaluateModifiers, conditionModifiers, type EvalContext, defenseWithTerms } from '../modifiers.js';
import { basicKindOf } from '../keywordRules.js';
import { allyOwnTeleportStays, auraSaveBonus, lentSurgeValue, preventDeath, teleportAimSeat } from './leaderRules.js';
import { grantedMoveSeat, pickOfOptionalMove } from './grantedMoves.js';
import { choiceWindowReason, engineSquareNotice, playerRun, queueRemainingMovers, sensibleMoveCell } from './allyShift1106.js';
import { byHandMoveMayStay, noMoverNote } from './byHandMoves1110.js';
import { brainOwnTeleportCell, designationIgnoredResist, neverAgainAfter, ongoingPacket, choiceDamageTypes, consentAlreadyGiven, pinnedTargets, recordFeatureChoice, splitPerTargetChoose } from './leaderRules1105.js';
import { buildCombatant } from '../setup.js';
import { fireTriggers, fireMonsterDeathBurst, resolveUsePower, refundAnsweredResponse, askResponseAnchor, seatPlacesArea, endTriggerClocks, conditionSwapBy } from './triggers.js';
import { beastBasicAttack, checkPowerUse, planTargets, resumeAttack, usePowerNow, basicInHand, weaponFor, frameRunning } from './attack.js';
// 0.8.348 (F-CONJ): conjurations that act — the follow-up a conjuration fires, made from its square.
import { useFromCell } from './conjurations.js';
import { afterConjured, applyConjurationBenefit, decorateConjuration } from './conjurationBehaviours.js';
import { checkConjurationGrabs, grabByConjuration, releaseConjurationGrabs } from './conjurationGrab-1106.js';
import { applyConjurationGroupPick } from './conjurationPicks-1106.js';
import { applyOnCreature } from './oneTargetPick-1106.js';
import { endCompanionZones, wallHeightBand } from './wallSquares1106.js';
import { fromCardTrigger } from './provokeFollowUps.js';
import { coatingFeatureKey } from './assassinPoisons1106.js';

/**
 * 0.8.295 (schema 64): the cards a creature may swing in place of a basic attack an ALLY grants it ("makes a melee
 * basic attack as a free action") — its own printed stand-ins for any occasion (`basicSubstitute.when === 'any'`),
 * of the granted kind, unspent and legal as a free use against the granted target now. Feat stand-ins are for the
 * opportunity attack and the charge only, never a granted attack.
 */
function grantedBasicSubstitutes(ctx: Ctx, c: Combatant, kind: 'melee' | 'ranged', targetIds: CombatantId[] | undefined): PowerDef[] {
  const out: PowerDef[] = [];
  for (const inst of c.powers) {
    const p = inst.def;
    const sub = p.basicSubstitute;
    if (!sub || sub.kind !== kind || sub.when !== 'any') continue;
    if (p.kind !== 'attack' || !p.attack || p.area.kind !== kind || p.basic) continue;
    if (inst.expended || (inst.usesLeft != null && inst.usesLeft <= 0)) continue;
    if (!checkPowerUse(ctx, c, p, { free: true, targetIds, noProvoke: true, autoTarget: true }).legal) continue;
    out.push(p);
  }
  return out;
}

/** 0.8.351 (T-WARLORD-B, Vengeance is Mine): the swinger's RANGED basic attack for a granted "a basic attack" (`usePower.
 *  anyBasic`), when it is a different card from `melee` and can legally be made at `targetIds` (or, with none named, at
 *  whatever its own targeting finds) — null otherwise. */
function rangedBasicAlternative(ctx: Ctx, c: Combatant, melee: PowerDef, targetIds: CombatantId[] | undefined): PowerDef | null {
  const ranged = resolveUsePower(c, '$rba');
  if (!ranged || ranged.id === melee.id || ranged.area.kind !== 'ranged') return null;
  return checkPowerUse(ctx, c, ranged, { free: true, targetIds, noProvoke: true, autoTarget: true }).legal ? ranged : null;
}

/**
 * 0.8.330 (WsWmnyiuDTrt46rdx9X6 — Direct the Strike; qLdaWFwqnQqech2BW79c — Hypnotism): THE CREATURES A
 * GRANTED BASIC ATTACK CAN BE AIMED AT when the card leaves the pick to its user ("…makes a basic attack against an enemy
 * of your choice that you can see and is within 10 squares of you", "…against a creature of your choice" — `usePower.pick`),
 * each with the card the swinger would swing at it: its printed basic attack first (melee, and ranged when the card said
 * "a basic attack"), then a card its own text lets stand in for one on any occasion (`basicSubstitute.when 'any'` —
 * Grasping Claws, which a druid in BEAST FORM swings, PHB2 p.83 forbidding the weapon basic attack there: the directed
 * druid used to make no attack at all). A creature is offered only when one of those can legally reach it, so the window
 * never offers a swing the engine then refuses. Ordered for the engine's own pick (an automatic path, the window's
 * default): the user's enemies first — a charmed enemy turns on its own side — then the fewest hit points.
 */
function grantedSwingCandidates(ctx: Ctx, actor: Combatant, swinger: Combatant, e: Extract<Effect, { kind: 'usePower' }>): Array<{ c: Combatant; power: PowerDef }> {
  const pick = e.pick!;
  const kinds: Array<'melee' | 'ranged'> = e.power === '$rba' ? ['ranged'] : pick.anyBasic ? ['melee', 'ranged'] : ['melee'];
  // 0.8.331 (Two-Fisted Shooter): a swing tied to one hand's weapon is that hand's basic attack, and only it.
  const printed = kinds.map(k => resolveUsePower(swinger, k === 'melee' ? '$mba' : '$rba')).filter((p): p is PowerDef => !!p)
    .map(p => (pick.hand ? basicInHand(swinger, p, pick.hand) : p));
  const standIns = pick.hand ? [] : swinger.powers.map(i => i.def).filter(p => {
    const sub = p.basicSubstitute;
    if (!sub || sub.when !== 'any' || !kinds.includes(sub.kind) || p.kind !== 'attack' || !p.attack || p.area.kind !== sub.kind || p.basic) return false;
    const inst = swinger.powers.find(i => i.def.id === p.id);
    return !inst?.expended && !(inst?.usesLeft != null && inst.usesLeft <= 0);
  });
  const cards = [...new Map([...printed, ...standIns].map(p => [p.id, p])).values()];
  const out: Array<{ c: Combatant; power: PowerDef }> = [];
  for (const c of ctx.living()) {
    if (c.id === swinger.id || c.kind === 'object' || c.status.dead) continue;
    if (pick.side === 'enemy' && c.side === actor.side) continue;
    if (pick.within != null && footprintDistance(actor.pos, actor.sizeCells, c.pos, c.sizeCells) > pick.within) continue;
    if (pick.seen && c.side !== actor.side && !c.status.seenBy.includes(actor.side)) continue;
    // 0.8.336 (mWMj14RNZCGmueRR87X3 #1): EVERY basic attack that reaches the creature is a candidate, not the
    // first — a rogue with a hand crossbow and a dagger has a ranged basic and a melee basic for an adjacent enemy, and
    // "which weapon?" is the swinger's seat's call (the window's branches; `pick.card`). The engine's own pick stays the
    // first: the printed melee basic, then the ranged, then the stand-ins.
    const legal = cards.filter(p => checkPowerUse(ctx, swinger, p, { free: true, targetIds: [c.id], noProvoke: true, ...(pick.hand ? { options: { weapon: pick.hand } } : {}) }).legal);
    for (const power of legal) out.push({ c, power });
  }
  return out.sort((a, b) => (a.c.side === actor.side ? 1 : 0) - (b.c.side === actor.side ? 1 : 0) || a.c.hp - b.c.hp || byCodePoint(a.c.id, b.c.id) || cards.indexOf(a.power) - cards.indexOf(b.power));
}
import { springTrap, alertRoomOf, rollSave, rollBareSave, initiativeBonusOf, resortOrder } from './turns.js';
import { answerFailedCheck, takesInitiativeReroll } from './checkReroll.js';
import { chargeAttackReach, chargePathTo, planMove, executeMove, teleportRange, speedFor, moveMustEnd, slowedMidMoveAllowance, walkSteps, revealIfExposed, revealCombatant, makeHideCheck, opportunitySubstitutes, provokeOpportunityAttacks, type MovePlan, type StepWalk } from './movement.js';
import { altitudeOf, canStayAloft, fallFromAltitude, helplessInTheAir, hoverLimitOf, maxAltitude, setAltitude, supportEnded } from './altitude.js';
import { bodyFalls, landFall, settleLanding } from './falling.js';
import { climbAfterWindow, dropFromAir, takePresetFlight } from './flightEffects.js';
import { answerProneGuard, askProneGuard, proneGuardDeclined, withFallParking } from './fallWindow1106.js';
import { fallGuardVsProne, softLandAfterFlight } from './flightB1105.js';
import { ONE_TARGET_MARK_FEATURES } from '../featureOverrides.js';
import { byCodePoint } from '../compare.js';
import { applyZoneOwnerConditions, grantShiftThroughEnemies, nearestEnemyAnchor } from './dGrammarEngine.js';
import { answerSustainMove, applySustainUse } from './oGrammarDEngine.js';
import { resizeSustainedZone } from './oGrammarAEngine.js';
import { afterHealStabilize, applyPowerWindow, endAllOneShiftCrossings, endOneShiftCrossing, namedAnchor, shiftDistanceBonus, squareSetOk } from './oGrammarBEngine.js';
// 0.8.353 (T-LOE2): a walk stopped short by a square that closed after an interrupt.
import { sayWalkBlocked } from './walkRecheck.js';
import { beginMoveSeatAsks } from './walkSeatAsks.js';
import { teleportDeparturePass } from './actMomentWindows.js';
import { isSquareSetDestination } from '../oGrammarB.js';
import { askTransferAmount, pierceResistEntries, setItemMode, shroudZoneFor, teleportAlliesAlong } from './itemRules1105.js';
import { askReuseTarget, thrownAnywayView } from './itemAim1106.js';
import { chainRepeatStep } from './repeatChain1106.js';
import { zoneTickTables } from '../oGrammarC.js';
import { bindGranterClock, chanceMarkFor } from './oGrammarCEngine.js';
import { doubledPacket, echoEndRoll, fireGrantedSave } from './oGrammarEEngine.js';
import { swarmHalvesDamage } from '../swarmRules1106.js';
import { CONSCIOUS_WHILE_DYING_FLAG as CONSCIOUS_WHILE_DYING } from '../traitSentences.js';
import { stabilizeDying, stableLost } from './dyingStable.js';
import { grantStateOf } from './grantedTriggers.js';
import { moveEndInterrupts, teleportArrivalReactions } from './moveEnds.js';
import { grantedSwingProvokes, markEffectWalk, oaProvokedThisUse, pickRulesFilter, pickRulesRefusal, pickSubjectOf, reachAttackSquares } from './pickRules1106.js';
import { extraUse1106, handApTeleportToSeat, markSecondWindUsed, optionalTeleportMayStay, regainSecondWind } from './leaderUses1106.js';
import { flagNumber, POWER_DEFENSE_BONUS_UP } from '../defenseBoostFlags1129.js';

// ── Environment for effect application ────────────────────────────────────

export interface EffectEnv {
  actorId: CombatantId;
  /** Source keywords survive delayed effects; effectKind is local recipient filtering only. */
  keywords?: readonly string[];
  effectKind?: Effect['kind'];
  targetId: CombatantId | null;
  triggeringId?: CombatantId | null;
  attackId?: string;
  powerId?: string;
  powerName?: string;
  /** 0.8.349 (D-ITEMS): the power whose use fired the trigger this body answers (`regainPower which 'triggering'`). */
  triggeringPowerId?: string;
  /** Area cells of the power (for eachEnemyInArea). */
  areaCells?: Cell[];
  /** Origin cell chosen for the power (zone placement). */
  origin?: Cell | null;
  /** 0.8.351 (O-CONJ-A): the further squares a several-conjuration card's conjurations go in (`AttackOptions.placements`). */
  placements?: Cell[] | null;
  /** 0.8.351 (O-CONJ-B): the square a within-N subject "of the keybearer" is measured from (`…OfConjuration`). */
  anchorCell?: Cell;
  /** 0.8.351 (O-CONJ-B): the one square the use was MADE from when that is not the actor's own (a conjuration's square —
   *  Static Mote Attack from the mote's, the Tentacles' secondary power through a tentacle, Void Shard's burst from the
   *  shard): a forced move is measured from it ("the tentacle pulls the target", "toward the center of the burst"). */
  geoFrom?: Cell;
  /** Attack kind of the source power (swarm resist rules). */
  attackKind?: AttackKind | null;
  /** Label for logs. */
  label?: string;
  where?: 'hit' | 'miss' | 'effect' | 'trigger' | 'trait' | 'aura' | 'zone' | 'command';
  /** Session E: the power the effect belongs to (predicates: keywords, class). */
  power?: PowerDef | null;
  /** The defense the triggering attack targets (`defenseBonus.which: 'attacked'`). */
  attackVs?: DefenseKey | null;
  /** Damage the triggering attack dealt (`echoDamage`). */
  triggeringDamage?: number | null;
  /** 0.8.297 (Flurry of Blows): every creature the TRIGGERING attack targeted — "if the target wasn't targeted by
   *  the triggering attack, the damage increases by 2" (`DamageSpec.notAttackTargetBonus`). */
  attackTargetIds?: CombatantId[] | null;
  /** 0.8.309: the creatures THIS USE targeted — the power's own Target line resolved. Distinct from
   *  `attackTargetIds`, which is the TRIGGERING attack's list (0.8.297's not-targeted bonus) and is deliberately
   *  left alone. Read by the `self.targetCount` gate (Vault the Fallen) and by `eachTarget` (Battle Chant, where a
   *  chooser has taken over "the target" for its own pick). */
  powerTargetIds?: CombatantId[] | null;
  /** 0.8.297 (review finding): the creatures the packets of THIS effect list have already damaged. An engine pick
   *  for a one-creature subject prefers a creature not yet hit, so "one adjacent enemy" then "one enemy within 5"
   *  reach two different creatures instead of the same one twice. Mutated in place as the list runs. */
  hitThisList?: CombatantId[];
  /** 0.8.322 (Victim of the Feywild): the creatures the picks of THIS effect list have already chosen, so a second
   *  "one or two allies" pick (`except: 'pickedThisList'`) leaves the first one out. Mutated in place as the list runs. */
  pickedThisList?: CombatantId[];
  /** The square the target vacated by forced movement earlier in this rider list. */
  vacated?: Cell | null;
  /** SB1: the creatures the actor was grabbing when this rider list began — "the brohg pushes one creature
   *  grabbed by it 10 squares … the pushed creature takes 2d10+5": the throw ends the grab, and the damage
   *  after it is still the thrown creature's. Captured once per list by `applyEffects`. */
  grabbedIds?: CombatantId[];
  /** The save-ends effect a trigger is about (`save` against the triggering effect). */
  effectId?: EffectInstanceId | null;
  /** 0.8.351 (O-GRAMMAR-A item 4): the zone a sustain's own effects act on (`resizeZone`). */
  zoneId?: EffectInstanceId | null;
  /** Attack context when inside an attack (alternates, `when`). */
  evalCtx?: EvalContext | null;
  /** A seat already chose the creature for an 'ally' / 'oneAdjacentEnemy' rider. */
  chosenId?: CombatantId | null;
  /** pass69 (GAP-7): a seat already chose WHICH printed branch of an "either x or y" to take — the index into
   *  the `choose` effect's `options`. Absent means nobody has been asked yet. */
  chosenOption?: number | null;
  /** The ally an ally* trigger is about (allyHit / allyMissed / allyBloodiesEnemy …). */
  triggeringAllyId?: CombatantId | null;
  /** 0.8.358: the creature about to make a granted swing — set only while that swing's own bonuses (`usePower.carries`)
   *  are laid, so they land on it and on nobody else. */
  swingerId?: CombatantId;
  /** 0.8.353 (T-WARLORD-C): the running effect's printed limits on its subject (`Effect.pickRules`), set by `applyEffect` for
   *  that effect alone (engine/pickRules1106.ts). */
  pickRules?: PickRules;
  /** S5 (attack.secondaryProse): inside a secondary stage, the creature the primary attack hit. */
  primaryTargetId?: CombatantId | null;
  /** S5 (attack.multiHit): the swings' tally for the target the riders are about (`Predicate.attackHits`). */
  hits?: { onTarget: number; attacks: number; sequence: boolean[] } | null;
  /** S5 (move.destinationChoice): the list this effect runs in can PARK behind a seat's window — set by an attack
   *  frame that can pause (a top-level use). Without it a seat's move takes the engine's pick. */
  pausable?: boolean;
  /** S5: a `moveDestination` window may also offer "after the attack" (an `either` move at the before stage). */
  canDefer?: boolean;
  /** S5: the seat already answered the window — land here (`'__engine__'` = the heuristic's pick). */
  chosenCell?: Cell | '__engine__' | null;
  /** 0.8.341: …and walk THIS route to it (the seat's square-by-square answer, already judged legal by `movePathRefusal`). */
  chosenPath?: Cell[] | null;
  /** 0.8.309 (Howl of Fury): the anchor square a seat chose for a mid-line blast (`areaEffect`). */
  chosenAnchor?: Cell | null;
  /** 0.8.309: the anchor window has already been put to the seat — with or without an answer, the engine's own
   *  best placement stands and nobody is asked twice. */
  anchorAsked?: boolean;
  /** S5 (move.shiftBeforeAfter): the list runs at the BEFORE stage of an attack — a move with no printed
   *  destination aims at the target (the brain's "before" is a move that brings the target into reach). */
  beforeAttack?: boolean;
  /** S5: the heuristic's aim a window was opened with (the engine's default answer keeps it). */
  pickDestination?: MoveDestination;
  /** 0.8.318 (owed round, Cosmic Vengeance): the hit this trigger's answer is about was a critical hit
   *  (`Predicate 'triggeringCrit'`). */
  triggeringCrit?: boolean;
  /** 0.8.330 (Furious Assault — `Predicate 'weaponAttack'`): the attack this trigger's answer is about was a weapon attack. */
  triggeringWeaponAttack?: boolean;
  /** 0.8.330 (lane pn-damage-interrupts — Variable Resistance, Elemental Resilience, Resist Energy: "gain resist 10 to
   *  the triggering damage type"): the types of the damage the answer is about, narrowed to the ones its trigger names
   *  ("you take acid, cold, fire, lightning, or thunder damage"). A resistance of type 'triggering' takes it. */
  triggeringDamageTypes?: string[] | null;
  /** Update 2 (Track G, G-d): the creature the owner's miss was against, when a miss set this answer off — damage the
   *  answer deals to it is a missed attack's damage (a minion takes none). */
  missedTargetId?: CombatantId | null;
  /** 0.8.357: the enemy of the owner in the event this answer is about (`who: 'triggeringEnemy'`). */
  triggeringEnemyId?: CombatantId | null;
  /** 0.8.330 (`target.atFullHp`): the target's hit points before the hit whose riders this list is. */
  targetHpBefore?: number;
  /** Phase 3 (movement pass): the move effect is a walk that was parked on a seat's opportunity-attack window and
   *  goes on from where it stood (`resumeEffectWalk`); `stopped` = the attack that answered the window ended it. */
  resumeWalk?: { moverId: CombatantId; walk: EffectWalkState; stopped: boolean };
  /** 0.8.323: a `moveDestination` window is being answered — the move is THIS creature's (the window's `moverId`),
   *  whatever the subject phrase would resolve to now; set for the move effect alone, never for the effects parked
   *  after it. */
  resumeMoverId?: CombatantId;
  /** 0.8.353 (T-ALLYSHIFT, Blurred Step): the square the triggering creature is stepping into, when the event fired before
   *  its step lands ("an adjacent enemy marked by you shifts") — the engine's own square follows it (allyShift1106.ts). */
  triggeringToPos?: Cell | null;
  /** Lane E1 (Slashing Wake): the square the answered move LEFT (a `moved` payload's `fromPos`) — "that square". */
  triggeringFromPos?: Cell | null;
  /** 0.8.353 (T-ALLYSHIFT): this list is an action another creature's power granted the actor (`grantNow` — "each ally within
   *  10 squares of you can shift 2 squares and make a melee basic attack"): its moves are granted moves, and
   *  `grantSetsUpAttack` says the body attacks after the move. */
  grantedFrom?: CombatantId;
  grantSetsUpAttack?: boolean;
}

/** S5: a move-like effect that a seat may aim. */
type MoveLike = Extract<Effect, { kind: 'shift' | 'teleport' | 'move' }>;

/** S5: what `applyEffect` says when a seat's window parked the list — the decision it opened.
 *  0.8.342 (nested attacks pausable): `nested` when the window is one a USE the list made has parked on (a directed basic
 *  attack's hit window, offering Sneak Attack) — the record that use carries its owed remainder on (`FrameOpts.then`).
 *  Whatever the list printed after that use waits there (`ParkedSegment`), not on the window. */
export interface EffectPause { decisionId: string; nested?: NestedUseRef }

/** 0.8.342: the part of a nested use's option record (`AttackFrame.opts`, shared by every copy of the frame) an effect
 *  list writes what it still owes on. */
export interface NestedUseRef { then?: ParkedSegment[] }

/** 0.8.342: the environment an owed remainder runs in — the list's own, less what only lasts while one window is being
 *  answered (a chosen square, a chosen branch, a walk in progress) and less the evaluation context (it holds the live
 *  board). Plain data: it rides the suspended frame. */
export type ParkedEnv = Omit<EffectEnv, 'evalCtx' | 'chosenCell' | 'chosenPath' | 'chosenAnchor' | 'anchorAsked' | 'resumeWalk' | 'resumeMoverId' | 'pickDestination' | 'canDefer' | 'chosenOption'>;

/** 0.8.342: effects a list still owed when a use it made parked on a seat's window, with that list's environment. Run in
 *  order once the use has finished (`resumeAttack` → `runParkedSegments`). */
export interface ParkedSegment { effects: Effect[]; env: ParkedEnv;
  /** 0.8.342 (round 2, an effect's charge): run only if the nested use this segment was written on HIT (Spirit of the Ram's
   *  "If the charge attack hits, …"). Judged when that use finishes, before anything is carried further. */
  ifHit?: true }

const TRANSIENT_ENV_KEYS = ['evalCtx', 'chosenCell', 'chosenPath', 'chosenAnchor', 'anchorAsked', 'resumeWalk', 'resumeMoverId', 'pickDestination', 'canDefer', 'chosenOption'] as const;

/** 0.8.342: a list's environment as plain data. `keepChosen` keeps the creature a pick chose (the rest of the SAME list,
 *  a branch's own remainder); a remainder handed back from an answered window runs without it, as `applyPendingEffect`'s
 *  `rest` always has. */
export function parkEnv(env: EffectEnv, keepChosen = false): ParkedEnv {
  const copy: Record<string, unknown> = { ...env };
  for (const k of TRANSIENT_ENV_KEYS) delete copy[k];
  if (!keepChosen) copy.chosenId = null;
  return JSON.parse(JSON.stringify(copy)) as ParkedEnv;
}

/** 0.8.342: a nested use parked: write what the list owes after it onto its record. */
export function oweAfterNested(nested: NestedUseRef, effects: readonly Effect[], env: EffectEnv, keepChosen = false): void {
  if (!effects.length) return;
  (nested.then ??= []).push({ effects: [...effects], env: parkEnv(env, keepChosen) });
}

/** 0.8.342: run what a finished nested use's lists still owed, in order. A window one of them opens holds the rest: a use
 *  that parks again carries them on its own record; a window with a parked effect list takes them as its remainder;
 *  anything else runs them at once (never dropped). Returns the window, when one opened. */
export function runParkedSegments(ctx: Ctx, owed: readonly ParkedSegment[], hitAny = false): EffectPause | null {
  // 0.8.342 (round 2): a hit-only segment is the use that just finished's to judge — kept or dropped now, never carried.
  const segments = owed.filter(seg => !seg.ifHit || hitAny).map(seg => (seg.ifHit ? { effects: seg.effects, env: seg.env } : seg));
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!ctx.maybe(seg.env.actorId)) continue;
    const pause = applyEffects(ctx, seg.effects, { ...seg.env } as EffectEnv);
    if (!pause) continue;
    const left = segments.slice(i + 1);
    if (!left.length) return pause;
    if (pause.nested) { (pause.nested.then ??= []).push(...left); return pause; }
    const d = ctx.s.pendingDecisions.find(x => x.id === pause.decisionId) as (Decision & { pending?: PendingEffect }) | undefined;
    if (d?.pending) { d.pending.rest = [...(d.pending.rest ?? []), ...left.flatMap(s => s.effects)]; return pause; }
    const more = runParkedSegments(ctx, left, hitAny);
    return more ?? pause;
  }
  return null;
}

/**
 * 0.8.342 (0.8.333 #3 — "sneak attack auto triggers inside directed attacks and multi target attacks but
 * probably shouldn't"): an attack an effect list makes — the directed basic attack of Direct the Strike or Commander's
 * Strike, an ally's granted swing on a Hit line, the second swing of "make the attack again" — may now wait for a seat's
 * window as a use made on its own does: an offered rider (Sneak Attack: use it now, or save it for a later hit), an
 * attack-roll reroll, the defender's interrupts. Until now such a use could not park (0.8.330), so an offered rider was
 * TAKEN with a note and a reroll or an interrupt was not offered at all.
 *
 * Only where the list can park (`env.pausable`) and only with player reactions answered by their seats (an automatic delve
 * or a brain-only fight never opens a window, so it runs exactly as before). Several swingers ("each ally adjacent to you
 * makes a basic attack") park one at a time: the swingers still owed ride the parked one as a remainder (`swingerIds`).
 * The use parks one of two ways:
 *  - a use is RUNNING (the list is its Effect line, its Hit line, its before-the-attack moves): the nested use parks on
 *    its own and that running use, which parks behind the window the list hands it, becomes its parent (`pauseAttack`
 *    adopts it — `Ctx.nestedAwaiting`);
 *  - nothing is running (a window's answer applied the list — the warlord's pick of the enemy, an area anchor) and the
 *    use the answer belongs to is parked waiting on nothing else: that use is the parent now.
 * Anything else (a parked move, a save, a use still waiting on another window) keeps the old inline path.
 */
function nestedUseOpts(ctx: Ctx, env: EffectEnv): { nested?: true; parent?: SuspendedCommand } {
  return nestedUseMode(ctx, !!env.pausable);
}

/** 0.8.342 (round 2): the same rule for a use made outside an effect list — a seat's answered response (`executeTrigger`),
 *  a readied action (`takeReadiedAction`). `idleOnly`: such a use is never made by a running use's list, so it may park
 *  only where nothing is running (a running use would never adopt it). Round 2 also dropped round 1's one-swinger limit:
 *  several swingers each park in turn (the `usePower` and `charge` cases write the rest as `swingerIds`). */
export function nestedUseMode(ctx: Ctx, canPark: boolean, idleOnly = false): { nested?: true; parent?: SuspendedCommand } {
  if (!canPark || ctx.s.options.autoPlayerReactions) return {};
  if (frameRunning()) return idleOnly ? {} : { nested: true };
  const sus = ctx.s.suspended;
  if (!sus) return { nested: true };
  if (sus.kind !== 'attack' || sus.decisionIds.some(id => ctx.s.pendingDecisions.some(d => d.id === id))) return {};
  return { nested: true, parent: sus };
}

/** 0.8.342 (round 2): the creatures an effect's swing or charge is owed by — a parked remainder's own list (`swingerIds`,
 *  those still standing), else the printed subject, else the actor. */
function swingersOf(ctx: Ctx, e: { by?: EffectWho; swingerIds?: CombatantId[] }, env: EffectEnv, actor: Combatant): Combatant[] {
  if (e.swingerIds) return e.swingerIds.map(id => ctx.maybe(id)).filter((c): c is Combatant => !!c && !c.status.dead && !c.status.removed);
  return e.by ? resolveWho(ctx, e.by, env) : [actor];
}

/** 0.8.342: the list's answer when a use it made parked — the window that use waits on (the deepest suspension's) and the
 *  record its remainder goes on. */
export function nestedPause(ctx: Ctx, nested: NestedUseRef): EffectPause {
  const sus = ctx.s.suspended;
  const decisionId = !sus ? '' : 'decisionIds' in sus && sus.decisionIds.length ? sus.decisionIds[0] : 'decisionId' in sus ? sus.decisionId : '';
  return { decisionId, nested };
}

function isPlayerControlled(c: Combatant): boolean {
  return c.controller.startsWith('player:') || c.controller === 'host';
}

/** Allies of the actor that could receive an "an ally …" rider, best first:
 *  nearest to `near` (the attack's target, else the actor), conscious before
 *  unconscious, then by id. Never the actor, never objects. */
export function allyCandidates(ctx: Ctx, actor: Combatant, near: Combatant | null): Combatant[] {
  const anchor = near ?? actor;
  return ctx.living()
    .filter(c => c.id !== actor.id && c.side === actor.side && c.kind !== 'object')
    .sort((a, b) => (a.status.dying ? 1 : 0) - (b.status.dying ? 1 : 0) || distanceBetween(a, anchor) - distanceBetween(b, anchor) || distanceBetween(a, actor) - distanceBetween(b, actor) || byCodePoint(a.id, b.id));
}

/** Enemies adjacent to the actor other than `exceptId` (Cleave's "an enemy
 *  adjacent to you other than the target"), lowest hit points first. */
export function adjacentEnemyCandidates(ctx: Ctx, actor: Combatant, exceptId: CombatantId | null): Combatant[] {
  return ctx.living()
    .filter(c => c.id !== actor.id && c.id !== exceptId && c.side !== actor.side && c.kind !== 'object' && adjacent(c, actor))
    .sort((a, b) => a.hp - b.hp || byCodePoint(a.id, b.id));
}

/** 0.8.325 (Gt4Cjwz1G5IBGKistBng — Rain of Hammers Ki Focus): "an enemy that you already hit with an attack
 *  during this turn" — the enemies still standing among the actor's `history.hitThisTurn`, weakest first (the engine's
 *  pick is the one closest to dropping, as every other enemy pick's is). */
export function hitThisTurnCandidates(ctx: Ctx, actor: Combatant): Combatant[] {
  const hit = new Set(actor.history.hitThisTurn ?? []);
  return ctx.living()
    .filter(c => hit.has(c.id) && c.side !== actor.side && c.kind !== 'object' && !c.status.removed)
    .sort((a, b) => a.hp - b.hp || byCodePoint(a.id, b.id));
}

/** 0.8.325 (Rain of Hammers Ki Focus: "Make an at-will attack against an enemy …"): the swinger's own AT-WILL attack
 *  powers that can be made against `target` right now — single-target shapes only (a melee or ranged card; "against an
 *  enemy" names one creature, so a burst or a blast is not offered), never a triggered card (a flurry answers its own
 *  hit), and only those whose reach or range covers the creature. The engine's pick is the first: a class at-will before
 *  a basic attack, then by name. */
export function atWillAttacksAgainst(ctx: Ctx, swinger: Combatant, target: Combatant | null): PowerDef[] {
  const out: PowerDef[] = [];
  for (const p of swinger.powers) {
    const d = p.def;
    if (d.kind !== 'attack' || !d.attack || d.usage.kind !== 'atWill' || d.trigger) continue;
    if (d.area.kind !== 'melee' && d.area.kind !== 'ranged') continue;
    if (d.chargeOnly) continue;
    if (target) {
      const plan = planTargets(ctx, swinger, d, { free: true, targetIds: [target.id], noProvoke: true });
      if (!plan.candidates.some(c => c.id === target.id)) continue;
    }
    out.push(d);
  }
  return out.sort((a, b) => (a.basic ? 1 : 0) - (b.basic ? 1 : 0) || byCodePoint(a.name, b.name));
}

/** 0.8.309 (Battle Chant, "Choose an enemy in the burst"): the creatures of the power's own area a one-creature
 *  pick may take. Ordered the way every other engine pick is — the one it makes most sense to name first (an
 *  enemy: most hit points, the one the party will be swinging at; an ally: fewest). With no area known there is
 *  nobody to choose and the sentence says so. */
export function inAreaCandidates(ctx: Ctx, actor: Combatant, env: EffectEnv, who: 'oneEnemyInArea' | 'oneAllyInArea' | 'oneCreatureInArea'): Combatant[] {
  if (!env.areaCells?.length) return [];
  const pool = combatantsInCells(ctx.s, env.areaCells).filter(c => c.kind !== 'object' && !c.status.dead);
  const side = who === 'oneEnemyInArea' ? pool.filter(c => c.side !== actor.side)
    : who === 'oneAllyInArea' ? pool.filter(c => c.side === actor.side && c.id !== actor.id)
    : pool.filter(c => c.id !== actor.id);
  return side.sort((a, b) => (who === 'oneEnemyInArea' ? b.hp - a.hp : a.hp - b.hp) || byCodePoint(a.id, b.id));
}

/** 0.8.308 (Howl of Fury, tracker 49j1tWHV0GtIrRA1a2L4): the squares of an `areaEffect` — the
 *  second area a card opens in the middle of a line. A close blast is placed among its legal anchors: those that
 *  cover the attack's target first when the card says "that includes the target", and among those the one that
 *  catches the most enemies (the same score `bestBlastAnchor` uses for a blast the brain aims). A close burst is
 *  centred on the actor and an area burst on the target, which is what those words mean when a card prints them
 *  mid-line. The seat is NOT asked where the blast falls — see ENGINE-SEMANTICS.md § 0.8.308. */
function areaEffectCells(ctx: Ctx, actor: Combatant, e: Extract<Effect, { kind: 'areaEffect' }>, env: EffectEnv): Cell[] {
  const t = ctx.terrain();
  const target = env.targetId ? ctx.maybe(env.targetId) : null;
  switch (e.area.kind) {
    case 'closeBurst': return closeBurstCells(t, actor.pos, actor.sizeCells, e.area.size);
    case 'areaBurst': return target ? areaBurstCells(t, { x: target.pos.x, y: target.pos.y }, e.area.size) : [];
    case 'closeBlast': {
      const opts = blastAnchorOptions(ctx, actor, e, env);
      if (!opts.length) return [];
      // 0.8.309: the seat's own anchor, when it was asked and named one; otherwise the best-scoring placement,
      // which is what every automatic path — the brain, a monster, a timeout, a delve with auto reactions — takes.
      const picked = env.chosenAnchor
        ? opts.find(o => o.cell.x === env.chosenAnchor!.x && o.cell.y === env.chosenAnchor!.y)
        : null;
      return (picked ?? opts[0]).cells;
    }
    default: return [];
  }
}

/** 0.8.309 (the 0.8.308 residual, Howl of Fury): every LEGAL PLACEMENT of a mid-line close blast, best first —
 *  the same score the engine used to take silently (enemies caught, then whether the placement covers the
 *  attack's target). "A blast 3 THAT INCLUDES THE TARGET" makes covering the target a condition of legality, not
 *  a tie-break, so an anchor that misses it is not in the list at all. The `cell` is the blast's anchor square,
 *  which is what a seat taps; `cells` are the squares it would cover. */
export function blastAnchorOptions(
  ctx: Ctx, actor: Combatant, e: Extract<Effect, { kind: 'areaEffect' }>, env: EffectEnv,
): Array<{ cell: Cell; cells: Cell[]; enemies: number }> {
  if (e.area.kind !== 'closeBlast') return [];
  const t = ctx.terrain();
  const target = env.targetId ? ctx.maybe(env.targetId) : null;
  const enemyIds = new Set(ctx.living().filter(c => c.side !== actor.side && c.kind !== 'object').map(c => c.id));
  const n = e.area.size;
  const targetKeys = target ? new Set(footprintCells(target.pos, target.sizeCells).map(keyOf)) : null;
  const out: Array<{ cell: Cell; cells: Cell[]; enemies: number; score: number }> = [];
  for (let y = actor.pos.y - n; y <= actor.pos.y + actor.sizeCells; y++) {
    for (let x = actor.pos.x - n; x <= actor.pos.x + actor.sizeCells; x++) {
      const blast = closeBlastCells(t, actor.pos, actor.sizeCells, { x, y }, n);
      if (!blast.legal || !blast.cells.length) continue;
      const covers = !targetKeys || blast.cells.some(c => targetKeys.has(keyOf(c)));
      // "that includes the target": an anchor that misses the target is not a legal placement of THIS blast.
      if (e.includes === 'target' && targetKeys && !covers) continue;
      const enemies = combatantsInCells(ctx.s, blast.cells).filter(c => enemyIds.has(c.id)).length;
      out.push({ cell: { x, y }, cells: blast.cells, enemies, score: enemies * 10 + (covers ? 5 : 0) });
    }
  }
  // Best first, and a stable order among equals so the engine's own pick is the same on every replay.
  out.sort((a, b) => b.score - a.score || a.cell.y - b.cell.y || a.cell.x - b.cell.x);
  return out.map(({ cell, cells, enemies }) => ({ cell, cells, enemies }));
}

/** 0.8.308 (Whirling Step, tracker vDb5q5zQ0LgmCvES5Exh): the enemies that stood beside ANY square
 *  of the mover's last move — "one or two enemies that are adjacent to you AT SOME POINT DURING THE SHIFT". The
 *  path is `history.lastMovePath` (start, the squares walked, the landing square); with none recorded the set is
 *  the mover's current neighbours, which is what the engine could see before and never more than the card allows.
 *  Weakest first, as every other engine pick of an enemy is. */
/** 0.8.330 (GgBlDr76eyOysT8CuW8B — Acid Surge): the creatures whose space `route` enters (the squares stepped
 *  into, start excluded), measured by footprint for a Large mover or a Large creature. */
function creaturesEntered(ctx: Ctx, mover: Combatant, route: Cell[]): Combatant[] {
  const cells = new Set(route.flatMap(c => footprintCells(c, mover.sizeCells)).map(keyOf));
  return ctx.living()
    .filter(c => c.id !== mover.id && c.kind !== 'object' && !c.status.dead && footprintCells(c.pos, c.sizeCells).some(f => cells.has(keyOf(f))))
    .sort((a, b) => byCodePoint(a.id, b.id));
}

/** 0.8.330 (Acid Surge): the distinct sets of creatures the routes from `from` to `dest` within `budget` can enter — each
 *  with the cheapest route that enters exactly that set (the choices a `pathChoice: 'entered'` move offers). The search is
 *  the effect walk's own step rule (`checkStep`: walls, doors, footprints, the passing-through rules), bounded; the
 *  engine's best comes first — the most enemies entered, then the fewest allies, then the cheapest. */
function enteredRouteChoices(ctx: Ctx, mover: Combatant, from: Cell, dest: Cell, budget: number, flying: boolean, shifting: boolean): Array<{ entered: Combatant[]; route: Cell[]; cost: number }> {
  const t = ctx.terrain();
  const destKey = keyOf(dest);
  const found = new Map<string, { entered: Combatant[]; route: Cell[]; cost: number }>();
  let explored = 0;
  const visited = new Set<string>([keyOf(from)]);
  const walk = (cur: Cell, route: Cell[], cost: number, diagonals: number): void => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if ((!dx && !dy) || ++explored > 20000) continue;
      const nxt = { x: cur.x + dx, y: cur.y + dy };
      const k = keyOf(nxt);
      if (visited.has(k)) continue;
      const last = k === destKey;
      const chk = checkStep(ctx.s, t, mover, cur, nxt, flying, last, shifting, diagonals);
      if (!chk.ok || cost + chk.cost > budget) continue;
      const next = [...route, nxt];
      if (last) {
        const entered = creaturesEntered(ctx, mover, next);
        const key = entered.map(c => c.id).join(',');
        const prev = found.get(key);
        if (!prev || cost + chk.cost < prev.cost || (cost + chk.cost === prev.cost && next.length < prev.route.length)) found.set(key, { entered, route: next, cost: cost + chk.cost });
        continue;
      }
      visited.add(k);
      walk(nxt, next, cost + chk.cost, diagonals + (dx && dy ? 1 : 0));
      visited.delete(k);
    }
  };
  walk(from, [], 0, 0);
  const foes = (x: { entered: Combatant[] }): number => x.entered.filter(c => c.side !== mover.side).length;
  const friends = (x: { entered: Combatant[] }): number => x.entered.filter(c => c.side === mover.side).length;
  return [...found.values()].sort((a, b) => foes(b) - foes(a) || friends(a) - friends(b) || a.cost - b.cost);
}

/** 0.8.330 (Acid Surge): the route of a `pathChoice: 'entered'` shift to `dest` — the seat's pick when the routes there
 *  enter different creatures (a `chooseEffect` window; each branch is this shift with its `route` pinned), else the
 *  engine's best. Null when no route reaches `dest` (the walk then takes its ordinary route). */
function enteredRoute(ctx: Ctx, e: MoveLike, env: EffectEnv, mover: Combatant, mode: 'shift' | 'move' | 'fly', dest: Cell, budget: number, label: string): EffectPause | { route: Cell[] } | null {
  const choices = enteredRouteChoices(ctx, mover, { x: mover.pos.x, y: mover.pos.y }, dest, budget, mode === 'fly', mode === 'shift');
  if (!choices.length) return null;
  if (choices.length > 1 && isPlayerControlled(mover) && !!env.pausable && !ctx.s.options.autoPlayerReactions) {
    const named = (x: { entered: Combatant[] }): string => x.entered.length
      ? `Through ${x.entered.map(c => `${c.name}${c.side === mover.side ? ' (your side)' : ''}`).join(', ')}`
      : 'Around everyone (no attack)';
    const branches: Array<{ label: string; then: Effect[] }> = choices.map(x => ({ label: named(x), then: [{ ...e, route: x.route } as Effect] }));
    const choose: Effect = { kind: 'choose', who: 'self', then: [], options: branches };
    const id = ctx.nextId('dc');
    const pending: PendingEffect = { effect: choose, actorId: env.actorId, targetId: env.targetId ?? null, ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}), ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}), where: env.where ?? 'effect', pausable: true };
    const decision: Decision = { id, kind: 'chooseEffect', forId: mover.id, reason: `${label}: which way to ${dest.x},${dest.y}? The attack is made against each creature whose space you enter`, options: branches.map((o, i) => ({ key: String(i), label: o.label })), ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending };
    ctx.s.pendingDecisions.push(decision);
    ctx.emit({ type: 'DecisionOpened', decision });
    return { decisionId: id };
  }
  return { route: choices[0].route };
}

export function adjacentDuringMoveCandidates(ctx: Ctx, actor: Combatant, exceptId: CombatantId | null): Combatant[] {
  const path = actor.history.lastMovePath?.length ? actor.history.lastMovePath : [{ x: actor.pos.x, y: actor.pos.y }];
  // The mover's OWN footprint matters for a Large creature; measuring each path square as a 1×1 standing place is
  // the honest reading of "you were here" and is what the printed rule means for a Medium hero.
  const near = (c: Combatant): boolean => footprintCells(c.pos, c.sizeCells)
    .some(f => path.some(p => Math.max(Math.abs(f.x - p.x), Math.abs(f.y - p.y)) <= 1));
  return ctx.living()
    .filter(c => c.id !== actor.id && c.id !== exceptId && c.side !== actor.side && c.kind !== 'object' && near(c))
    .sort((a, b) => a.hp - b.hp || byCodePoint(a.id, b.id));
}

const NON_DAMAGE_EFFECTS=new Set<Effect['kind']>(['condition','heal','save','shift','move','teleport','forcedMove','grantCA','mark','attackPenalty','attackBonus','defenseBonus','modifier','restrict','resist','vulnerable','immune','regeneration','trait','endEffects','loseSurge']);
function resolveWho(ctx:Ctx,who:EffectWho|undefined,env:EffectEnv):Combatant[]{
  const candidates=resolveWhoRaw(ctx,who,env);
  if(!env.effectKind||!NON_DAMAGE_EFFECTS.has(env.effectKind))return candidates;
  return candidates.filter(c=>!immuneToNonDamage(c,env.power?.keywords??env.keywords??[]));
}
function resolveWhoRaw(ctx: Ctx, who: EffectWho | undefined, env: EffectEnv): Combatant[] {
  const actor = ctx.c(env.actorId);
  const w = who ?? 'target';
  // Object combatants (a trap's stationary attacker) are never "adjacent
  // creatures" for anyone's riders.
  const living = ctx.living().filter(c => c.kind !== 'object');
  switch (w) {
    case 'target': return env.targetId ? [ctx.c(env.targetId)] : [];
    case 'self': return [actor];
    // SB1: "one creature grabbed by it" / "the creature you are grabbing" — whoever the actor holds right now.
    case 'grabbed': return (env.grabbedIds ?? actor.status.grabbing).map(id => ctx.maybe(id)).filter((x): x is Combatant => !!x && !x.status.dead && !x.status.removed);
    case 'ally': {
      // Appendix D #29: "an ally" is never the enemy the power hit. When the
      // power's own target is an ally (a heal, "you or one ally"), that is
      // the ally; otherwise the engine picks the ally best placed to use it
      // (a seat chooses at the table through a chooseTarget decision).
      if (env.chosenId) { const ch = ctx.maybe(env.chosenId); return ch ? [ch] : []; }
      const t = env.targetId ? ctx.maybe(env.targetId) : null;
      if (t && t.side === actor.side && t.id !== actor.id) return [t];
      if (t && t.id === actor.id && (env.power?.targets.filter === 'allyOrSelf' || env.power?.targets.filter === 'self')) return [actor];
      const cands = pickRulesFilter(ctx, env, allyCandidates(ctx, actor, t && t.side !== actor.side ? t : null));
      return cands.length ? [cands[0]] : [];
    }
    case 'triggering': return env.triggeringId ? [ctx.c(env.triggeringId)] : env.targetId ? [ctx.c(env.targetId)] : [];
    // 0.8.357: the enemy the answered event came from; nobody when there is none.
    case 'triggeringEnemy': { const c = env.triggeringEnemyId ? ctx.maybe(env.triggeringEnemyId) : null; return c ? [c] : []; }
    // S5 (attack.secondaryProse): "the primary target" inside a secondary stage.
    case 'primaryTarget': return env.primaryTargetId ? [ctx.c(env.primaryTargetId)] : env.targetId ? [ctx.c(env.targetId)] : [];
    // S5 (attack.targetingRule): "one creature adjacent to you" — the seat's pick, else an adjacent enemy, else an
    // adjacent ally; "each creature in the burst" — everyone in the area but the actor.
    case 'oneAdjacentCreature': {
      if (env.chosenId) { const ch = ctx.maybe(env.chosenId); return ch ? [ch] : []; }
      const cands = adjacentCreatureCandidates(ctx, actor, env.targetId ?? null);
      return cands.length ? [cands[0]] : [];
    }
    case 'eachCreatureInArea': return env.areaCells ? combatantsInCells(ctx.s, env.areaCells).filter(c => c.id !== actor.id && c.kind !== 'object') : [];
    // 0.8.351 (O-GRAMMAR-C item 4, Seed of Chaos): the ally whose event it was, else the owner itself.
    case 'youOrTriggeringAlly': {
      const t = env.triggeringAllyId ? ctx.maybe(env.triggeringAllyId) : null;
      return t && t.side === actor.side ? [t] : [actor];
    }
    case 'triggeringAlly': {
      const t = env.triggeringAllyId ? ctx.maybe(env.triggeringAllyId) : env.triggeringId ? ctx.maybe(env.triggeringId) : null;
      return t && t.side === actor.side && t.id !== actor.id ? [t] : [];
    }
    case 'oneAdjacentEnemy': {
      if (env.chosenId) { const ch = ctx.maybe(env.chosenId); return ch ? [ch] : []; }
      const cands = preferUnhit(env, adjacentEnemyCandidates(ctx, actor, env.targetId ?? null));
      return cands.length ? [cands[0]] : [];
    }
    case 'oneEnemyHitThisTurn': {
      if (env.chosenId) { const ch = ctx.maybe(env.chosenId); return ch ? [ch] : []; }
      const cands = hitThisTurnCandidates(ctx, actor);
      return cands.length ? [cands[0]] : [];
    }
    // S7 (summon.spiritCompanion): the actor's owned creature ("your beast companion", "your familiar"; the spirit
    // is a conjuration and is moved by the move rules themselves), the owner of an owned creature ("you" in a
    // summon's own text), and the creatures around the actor's companion.
    case 'companion': { const c = ownedCreatures(ctx.s, actor.id, ['beast', 'animal', 'familiar'])[0] ?? ownedCreatures(ctx.s, actor.id, 'summon')[0]; return c ? [c] : []; }
    case 'owner': { const o = actor.ownerId ? ctx.maybe(actor.ownerId) : null; return o ? [o] : [actor]; }
    case 'eachAllyAdjacentToCompanion': return living.filter(c => c.id !== actor.id && c.side === actor.side && adjacentToCompanion(ctx.s, c, actor.id));
    case 'oneAllyAdjacentToCompanion': {
      if (env.chosenId) { const ch = ctx.maybe(env.chosenId); return ch ? [ch] : []; }
      const pool = living.filter(c => c.id !== actor.id && c.side === actor.side && adjacentToCompanion(ctx.s, c, actor.id))
        .sort((a, b) => (a.status.dying ? 1 : 0) - (b.status.dying ? 1 : 0) || a.hp - b.hp || byCodePoint(a.id, b.id));
      return pool.length ? [pool[0]] : [];
    }
    case 'eachEnemyAdjacentToCompanion': return living.filter(c => c.side !== actor.side && adjacentToCompanion(ctx.s, c, actor.id));
    // pass69 (report wYR8UhPOKysFkfPyoTG5): "ONE enemy adjacent to your spirit companion" (Predator Action).
    // The ally twin above has read the article since S7; the enemy form had only a plural, so a card that
    // says one enemy reached every one of them. The engine's pick is the weakest, as it is for the ally.
    case 'oneEnemyAdjacentToCompanion': {
      if (env.chosenId) { const ch = ctx.maybe(env.chosenId); return ch ? [ch] : []; }
      const pool = living.filter(c => c.side !== actor.side && adjacentToCompanion(ctx.s, c, actor.id))
        .sort((a, b) => a.hp - b.hp || byCodePoint(a.id, b.id));
      return pool.length ? [pool[0]] : [];
    }
    case 'eachCreatureAdjacentToCompanion': return living.filter(c => c.id !== actor.id && adjacentToCompanion(ctx.s, c, actor.id));
    // 0.8.308 (Whirling Step): "adjacent to you at some point during the shift" — the mover's whole path.
    case 'eachEnemyAdjacentDuringMove': return adjacentDuringMoveCandidates(ctx, actor, null);
    case 'oneEnemyAdjacentDuringMove': {
      if (env.chosenId) { const ch = ctx.maybe(env.chosenId); return ch ? [ch] : []; }
      const cands = preferUnhit(env, adjacentDuringMoveCandidates(ctx, actor, null));
      return cands.length ? [cands[0]] : [];
    }
    case 'eachAdjacentEnemy': return living.filter(c => c.id !== actor.id && c.side !== actor.side && adjacent(c, actor));
    // Coverage batch 1 (Rumbling Doom): "each enemy marked by you" — wherever it stands — and "… that is not adjacent to
    // you". The mark is the actor's own (`marks.markedBy`).
    case 'eachEnemyMarkedBySelf': return living.filter(c => c.side !== actor.side && c.marks.markedBy === actor.id);
    case 'eachEnemyMarkedBySelfNotAdjacent': return living.filter(c => c.side !== actor.side && c.marks.markedBy === actor.id && !adjacent(c, actor));
    case 'eachAdjacentAlly': return living.filter(c => c.id !== actor.id && c.side === actor.side && adjacent(c, actor));
    // 0.8.330 (Paint the Bulls-Eye): "your allies" — every ally of the actor, wherever it stands.
    case 'eachAlly': return pickRulesFilter(ctx, env, living.filter(c => c.id !== actor.id && c.side === actor.side && !c.status.dead));
    case 'eachAdjacentCreature': return living.filter(c => c.id !== actor.id && adjacent(c, actor));
    case 'targetAlliesAdjacent': {
      const t = env.targetId ? ctx.c(env.targetId) : null;
      if (!t) return [];
      return living.filter(c => c.id !== t.id && c.side === t.side && adjacent(c, t));
    }
    case 'eachEnemyInArea': return env.areaCells ? combatantsInCells(ctx.s, env.areaCells).filter(c => c.side !== actor.side) : [];
    case 'eachAllyInArea': return env.areaCells ? pickRulesFilter(ctx, env, combatantsInCells(ctx.s, env.areaCells).filter(c => c.side === actor.side)) : [];
    // 0.8.309 (Battle Chant): the power's own targets, for a sentence whose "the target" has been taken over by a
    // chooser. With no list known it is the one bound target, which is what it meant before.
    case 'eachTarget': {
      const ids = env.powerTargetIds ?? (env.targetId ? [env.targetId] : []);
      return ids.map(id => ctx.maybe(id)).filter((c): c is Combatant => !!c && !c.status.dead);
    }
    // 0.8.311 (Draconic Challenge): the enemies among the triggering use's targets — a trigger env carries them
    // as `attackTargetIds` (fireTriggers' p.targetIds), a power's own line as `powerTargetIds`.
    case 'eachTargetEnemy': {
      const ids = env.powerTargetIds ?? env.attackTargetIds ?? (env.targetId ? [env.targetId] : []);
      return ids.map(id => ctx.maybe(id)).filter((c): c is Combatant => !!c && !c.status.dead && c.side !== actor.side);
    }
    // 0.8.309: a one-creature pick from the power's own area ("Choose an enemy in the burst"). The pick itself is
    // made by the `choose` handler; reaching here with an answer already given, the answer is the subject.
    case 'oneEnemyInArea': case 'oneAllyInArea': case 'oneCreatureInArea': {
      if (env.chosenId && env.chosenId !== '__engine__') { const ch = ctx.maybe(env.chosenId); return ch ? [ch] : []; }
      const pool = inAreaCandidates(ctx, actor, env, who as 'oneEnemyInArea' | 'oneAllyInArea' | 'oneCreatureInArea');
      return pool.length ? [pool[0]] : [];
    }
    // S2b: "each enemy adjacent to the target", "each creature adjacent to the target".
    case 'eachEnemyAdjacentToTarget': {
      const t = env.targetId ? ctx.maybe(env.targetId) : null;
      return t ? living.filter(c => c.id !== t.id && c.side !== actor.side && adjacent(c, t)) : [];
    }
    case 'eachCreatureAdjacentToTarget': {
      const t = env.targetId ? ctx.maybe(env.targetId) : null;
      return t ? living.filter(c => c.id !== t.id && adjacent(c, t)) : [];
    }
    // Lane E1 (Slashing Wake): the enemies beside the square the answered move left.
    case 'eachEnemyAdjacentToVacated': {
      const from = env.triggeringFromPos;
      if (!from) return [];
      const spot = { ...actor, id: '__vacated__', pos: { ...actor.pos, x: from.x, y: from.y } } as Combatant;
      return living.filter(c => c.id !== actor.id && c.side !== actor.side && c.kind !== 'object' && adjacent(c, spot));
    }
    // 0.8.331 (Hidden Strike): the enemies that can see the actor.
    case 'eachEnemyObserving': {
      const terrain = ctx.terrain();
      return living.filter(c => c.side !== actor.side && c.kind !== 'object' && canSee(c) && combatantsSee(terrain, c, actor));
    }
    // 0.8.353 (O-CONJ-D — the Seven Keys): "You and each ally who can see you or the keybearer".
    case 'selfAndEachAllySeeingSelfOrConjuration': {
      const terrain = ctx.terrain();
      const spot = env.anchorCell ? { ...actor, id: '__anchor__', pos: { ...actor.pos, x: env.anchorCell.x, y: env.anchorCell.y, elev: 0 }, sizeCells: 1, altitude: 0 } as Combatant : null;
      return living.filter(c => c.id === actor.id || (c.side === actor.side && c.kind !== 'object' && !c.status.dead && canSee(c)
        && (combatantsSee(terrain, c, actor) || (!!spot && combatantsSee(terrain, c, spot)))));
    }
    default: {
      // S2b: the within-N subjects ("each enemy within 5 squares of you", "one ally within 10 squares of you").
      const spec = parseWhoWithin(w);
      if (!spec) return [];
      // 0.8.353 (T-WARLORD-C): the card's printed limits ("you can see", "in burst", "other than the triggering ally").
      const pool = pickRulesFilter(ctx, env, withinCandidates(ctx, actor, env, spec));
      if (spec.count === 'each') return pool;
      if (env.chosenId) { const ch = ctx.maybe(env.chosenId); return ch && pool.some(c => c.id === ch.id) ? [ch] : []; }
      const ordered = preferUnhit(env, pool);
      return ordered.length ? [ordered[0]] : [];
    }
  }
}

/** S2b: the creatures a within-N subject can mean, best first — an ally best placed to use it (conscious first,
 *  nearest the anchor), an enemy with the fewest hit points; never objects. */
export function withinCandidates(ctx: Ctx, actor: Combatant, env: EffectEnv, spec: NonNullable<ReturnType<typeof parseWhoWithin>>): Combatant[] {
  const other = env.targetId ? ctx.maybe(env.targetId) : null;
  // pass69 review follow-up 2: "one ally adjacent to you OR THE TARGET" names TWO anchors, and a creature at
  // either of them qualifies. The attacker is the anchor the row is sorted and worded from; the target is the
  // second place to look, and on these cards it is usually where the ally actually stands.
  // 0.8.351 (O-CONJ-B): "each ally within 3 squares of the keybearer" — measured from the square it stood in.
  const anchor = spec.of === 'target' ? other : spec.of === 'conjuration' ? (env.anchorCell ? { ...actor, id: '__anchor__', pos: { ...actor.pos, x: env.anchorCell.x, y: env.anchorCell.y, elev: 0 }, sizeCells: 1 } as Combatant : null) : actor;
  const also = spec.of === 'selfOrTarget' ? other : null;
  if (!anchor) return [];
  const living = ctx.living().filter(c => c.kind !== 'object');
  const near = (c: Combatant): boolean =>
    (c.id !== anchor.id && distanceBetween(c, anchor) <= spec.squares)
    || (!!also && c.id !== also.id && distanceBetween(c, also) <= spec.squares);
  // S7: "one ally within 5 squares of your spirit companion" — measured to the companion's square(s).
  const inRange = spec.of === 'companion'
    ? living.filter(c => withinOfCompanion(ctx.s, c, actor.id, spec.squares) || (spec.squares >= 0 && companionSpot(ctx.s, actor.id)?.id === c.id))
    : living.filter(near);
  const sided = spec.side === 'enemy' ? inRange.filter(c => c.side !== actor.side)
    : spec.side === 'ally' ? inRange.filter(c => c.side === actor.side && c.id !== actor.id)
      : spec.side === 'allyOrSelf' ? [...(anchor.id === actor.id || spec.of === 'conjuration' ? [actor] : []), ...inRange.filter(c => c.side === actor.side && c.id !== actor.id)]
        : inRange;
  // Coverage batch 1: "each BLOODIED ally within 5 squares of you" — only those at or below their bloodied value.
  const pool = spec.bloodied ? sided.filter(c => c.hp <= c.bloodiedValue) : sided;
  // With two anchors the distance that orders the row is the distance to the NEARER of them, so an ally
  // standing beside the target is not sorted behind one merely closer to the attacker.
  const reach = (c: Combatant): number => Math.min(distanceBetween(c, anchor), also ? distanceBetween(c, also) : Infinity);
  return spec.side === 'enemy'
    ? [...pool].sort((a, b) => a.hp - b.hp || byCodePoint(a.id, b.id))
    : [...pool].sort((a, b) => (a.status.dying ? 1 : 0) - (b.status.dying ? 1 : 0) || reach(a) - reach(b) || byCodePoint(a.id, b.id));
}

/** S2b: read a within-N subject spelled as a word (`eachEnemyWithin5`, `oneAllyOrSelfWithin10`, `eachCreatureWithin3OfTarget`,
 *  `oneAllyWithin1OfSelfOrTarget`). */
export function parseWhoWithin(who: string): { count: 'each' | 'one'; side: 'ally' | 'enemy' | 'creature' | 'allyOrSelf'; squares: number; of: 'self' | 'target' | 'companion' | 'selfOrTarget' | 'conjuration'; bloodied?: true } | null {
  const m = /^(each|one)(Bloodied)?(Ally|Enemy|Creature|AllyOrSelf)Within(\d+)(OfTarget|OfCompanion|OfSelfOrTarget|OfConjuration)?$/.exec(who);
  if (!m) return null;
  const side = m[3] === 'AllyOrSelf' ? 'allyOrSelf' : (m[3].toLowerCase() as 'ally' | 'enemy' | 'creature');
  return { count: m[1] as 'each' | 'one', side, squares: parseInt(m[4], 10), of: m[5] === 'OfTarget' ? 'target' : m[5] === 'OfCompanion' ? 'companion' : m[5] === 'OfSelfOrTarget' ? 'selfOrTarget' : m[5] === 'OfConjuration' ? 'conjuration' : 'self', ...(m[2] ? { bloodied: true as const } : {}) };
}

// ── Damage ────────────────────────────────────────────────────────────────

export interface DamageInput {
  amount: number;
  types: string[];
  sourceId: CombatantId | null;
  attackId?: string;
  label?: string;
  attackKind?: AttackKind | null;
  /** Automatic damage (ongoing, aura, zone, hazard, miss line): kills minions. */
  auto?: boolean;
  /** The damage comes from an attack HIT (kills minions regardless of amount). */
  isHit?: boolean;
  /** Dropped by a melee attack: eligible for knock-out. */
  melee?: boolean;
  /** Ongoing/aura damage is not halved by the attacker's weakened. */
  skipWeakened?: boolean;
  /** pass69 (report wYR8UhPOKysFkfPyoTG5): whether this packet is an ATTACK's damage, and if so the class of
   *  attack it came from — for a vulnerability the card scoped to one ("vulnerable 10 to WEAPON attacks",
   *  "vulnerable 5 to YOUR attacks"). Both are set from the attack frame's own printed test, never guessed.
   *  Ongoing damage, a zone tick, a hazard and an Effect line's automatic damage set neither, and no
   *  attack-scoped vulnerability reaches them. */
  fromAttack?: boolean;
  attackClass?: 'weapon' | 'implement' | null;
  /** 0.8.330 (Word of Diminishment): the attack is an opportunity attack — for "vulnerable 5 against opportunity
   *  attacks" (`VulnerableScope.opportunity`). Set by the attack frame; nothing else is one. */
  opportunity?: boolean;
  /** Damage generated by a missed attack cannot damage a minion. */
  isMiss?:boolean;
  /** RC226: reductions and half-damage causes are applied in the intake pipeline. */
  reduction?:number;
  halvings?:string[];
  /** S3 (damage.unreducible): resistance and immunity do not apply to this packet. */
  ignoreResist?: boolean;
  /** S3 (damage.unreducible): the insubstantial halving does not apply. */
  ignoreInsubstantial?: boolean;
  /** S3 (damage.unreducible): neither of the above, and no halving of any kind; temporary hit points still absorb. */
  unreducible?: boolean;
  /** pass69: the separately typed quantities of ONE hit ("1d8+6 plus 3 force damage" is 10 untyped and 3
   *  force). `amount` is still their total and `types` their union, so events, triggers and every existing
   *  reader are unchanged; only immunity, resistance and vulnerability read the components, so a resistance
   *  can reach one quantity without the other. Omit it - or pass one type set - and nothing changes. */
  components?: DamageComponent[];
  /** 0.8.330 (lane pn-damage-interrupts): the target's "you take damage" interrupts were already asked about this packet
   *  — at the attack's hit stage, where a seat's window can hold the swing (attack.ts). Absent, the packet asks them
   *  itself before it lands (`damageInterrupts`). */
  interruptsAsked?: boolean;
  /** 0.8.353 (O-ITEMS2 — Gloves of Ice: "your cold attacks ignore 10 of the target's resistance to cold"): the keywords of
   *  the attack power this packet comes from (set by the attack frame and an attack's hit riders); absent elsewhere. */
  powerKeywords?: string[];
}

export interface DamageOutcome { dealt: number; dropped: boolean; killed: boolean; bloodiedNow: boolean }

// Synchronous terminal window only: never serialized or left pending for a choice.
// Only command boundaries with a reviewed outer continuation schedule death work.
// This transient eligibility guard never owns a paused response; the queue/frame does.
/** 0.8.330: which command a death happened inside, and whether a death response may be queued there — 'action' (an
 *  action, a window's answer, a host command: the response follows once its damage has finished), 'turnStart' (a turn
 *  change: only a monster dropping at the start of its OWN turn, after which the command has nothing left to do) or
 *  false. The command's name rides along so a refusal can say where the drop happened. */
export interface DeathResponseBoundary { allowed: 'action' | 'turnStart' | false; command: string }
const deathResponseBoundaries = new WeakMap<Ctx, DeathResponseBoundary>();
export function withDeathResponseBoundary(ctx: Ctx, boundary: DeathResponseBoundary, run: () => void): void {
  // 0.8.330: a command run inside another (a dominated creature's chosen action) restores the outer boundary after it.
  const outer = deathResponseBoundaries.get(ctx);
  deathResponseBoundaries.set(ctx, boundary);
  try { run(); } finally { if (outer) deathResponseBoundaries.set(ctx, outer); else deathResponseBoundaries.delete(ctx); }
}
export function deathResponseBoundary(ctx: Ctx): DeathResponseBoundary | null { return deathResponseBoundaries.get(ctx) ?? null; }

/** 0.8.330: a monster's death response is over — what it laid while it resolved that only a standing creature keeps
 *  (a grab, a mark, a quarry-style designation) ends now, as its death already ended the rest (`killCombatant`). */
export function settleTerminalDeath(ctx: Ctx, target: Combatant): void {
  if (!target.status.dead) return;
  releaseGrabsOf(ctx, target, 'grabber dead');
  endMarksBy(ctx, target, 'marker dead');
  endSourcedEffects(ctx, target.id);
}

const resolvingDeaths = new WeakSet<Combatant>();
export function isResolvingDeath(target: Combatant): boolean { return resolvingDeaths.has(target); }

/**
 * pass69 (object targets) — does this power's own TARGET LINE name objects?
 *
 * RC applies forced movement and non-damaging effects to a thing only when the power says
 * so. This is deliberately NARROWER than `admitsObjects` in attack.ts: a BASIC ATTACK may
 * be aimed at an object (RC "Attacking Objects"), but that is permission to hit it, not
 * permission to shove it across the room, so `power.basic` is not enough here. Fail-closed
 * — a power with no target line at all names nothing.
 */
function effectNamesObjects(power: PowerDef | null | undefined): boolean {
  return !!power && (power.targets.filter === 'object' || power.targets.includesObjects === true);
}

/** DMG "Objects": an object is immune to necrotic, poison and psychic damage (and to
 *  disease, which is not a damage type here). Everything else lands on it. */
const OBJECT_IMMUNE_TYPES = ['necrotic', 'poison', 'psychic'];

/**
 * pass69 (object targets) — the engine's COMBATANT ROW is the truth for a destructible
 * object; `state.objects[id]` is its projection, written here after every change.
 *
 * This is what stops the ward stone healing itself (`0tzBnRmYuL6SP9RaR7eQ`). The
 * presentation mirror copies the object record onto the map token on every pass, and
 * `view()` reads an object's hit points from the record too. Rather than teach each
 * reader a second rule, the record stops disagreeing with the engine: one writer, one
 * number, and the mirror's copy-back becomes correct instead of destructive.
 */
export function syncObjectRecord(ctx: Ctx, c: Combatant): void {
  const o = ctx.s.objects[c.id];
  // Only an object that already keeps hit points has a book to keep: a pressure plate's
  // attacker carries a nominal 1 hp that is not the plate's, and must not invent one.
  // A TURRET does keep them, which is why a host's manual `SetHp` now sticks to the
  // number the board reads (`ay6jCbEucil62Z7dQ8tH`).
  if (!o || c.kind !== 'object' || o.hp == null) return;
  o.hp = Math.max(0, Math.min(o.maxHp ?? c.maxHp, c.hp));
  if (o.maxHp == null) o.maxHp = c.maxHp;
  if (o.hp <= 0) o.destroyed = true;
}

/**
 * pass69 — 0 hit points DESTROYS an object. It leaves the board (`status.removed`, so it
 * drops out of `ctx.living()` and out of every target pool) and whatever it was doing
 * stops: a ward's attack buff is gated on `!o.destroyed` (attack.ts), and a turret whose
 * object is broken is retired by `retireSpentTurrets`.
 *
 * It does not die, does not fall unconscious, rolls no death saves, fires no death
 * triggers and is not counted as a kill. The `ObjectDamaged { destroyed: true }` event is
 * the one the delve run already listens for — it is how the Ward-stone objective pays out
 * (`useDelveRun.ts`), so the new path must speak it.
 */
export function destroyObject(ctx: Ctx, c: Combatant, amount: number): void {
  c.hp = 0;
  // A TURRET (`acts`) leaves the board through `retireSpentTurrets`, which skips any row
  // already marked removed — mark it here and the turret would keep its place in the
  // initiative order for the rest of the fight. Let the turret rule do its own removing.
  if (!c.acts) c.status.removed = true;
  syncObjectRecord(ctx, c);
  ctx.emit({ type: 'ObjectDamaged', objectId: c.id, amount, hpAfter: 0, destroyed: true });
}

/** 0.8.367 (lane N, EEFq99od "couldnt kill the fey thing even tho i hit hard twice"): the damage event
 *  carries each change WITH ITS REASON ("resist 10 necrotic", "insubstantial", "immune to fire") — the event kept only the
 *  totals, so the log could say "Halved" or nothing at all (a partial immunity or a damage reduction was not printed). */
function intakeReasons(steps: ReadonlyArray<{ label: string; kind: DamageIntakeReason['kind']; delta: number; after: number }>): { steps?: DamageIntakeReason[] } {
  return steps.length ? { steps: steps.map(x => ({ label: x.label, kind: x.kind, delta: x.delta, after: x.after })) } : {};
}
function immuneReason(amount: number, types: string[]): DamageIntakeReason[] {
  return [{ label: types.length ? `immune to ${types.join(' and ')}` : 'immune to its damage', kind: 'resist', delta: -amount, after: 0 }];
}

/** pass69 — damage intake for a destructible object: the same resist/vulnerable/halving
 *  pipeline every creature uses, an object's immunities on top, no temporary hit points,
 *  no bloodied trigger, no dying, no death saves. */
function applyObjectDamage(ctx: Ctx, target: Combatant, input: DamageInput, types: string[], label: string): DamageOutcome {
  const nothing: DamageOutcome = { dealt: 0, dropped: false, killed: false, bloodiedNow: false };
  const immune = [...OBJECT_IMMUNE_TYPES, ...target.passives.immune.map(i => i.toLowerCase())];
  const isImmune = !input.ignoreResist && !input.unreducible
    && (immune.includes('all') || (types.length > 0 && types.every(t => immune.includes(t))));
  if (isImmune) {
    ctx.emit({ type: 'DamageApplied', targetId: target.id, sourceId: input.sourceId, amount: 0, damageType: types, intake: { initial: input.amount, tempAbsorbed: 0, resisted: input.amount, vulnerable: 0, halved: 0, immune: true, steps: immuneReason(input.amount, types) }, hpAfter: target.hp, tempAfter: 0, bloodied: target.hp <= target.bloodiedValue, dropped: false, ...(input.attackId ? { attackId: input.attackId } : {}), label });
    return nothing;
  }
  const noResist = !!input.ignoreResist || !!input.unreducible;
  const resistances = noResist ? [] : matchingResistances(standingResistEntries(ctx, target, input), types, !!ctx.s.options.houseRules?.resistAllStacks);
  const vulnerabilities = matchingVulnerabilities(target.passives.vulnerable.map(v => ({ ...v, label: `vulnerable ${v.value} ${v.type}` })), types);
  const intake = resolveDamageIntake(input.amount, {
    resistances, vulnerabilities,
    halvings: input.unreducible ? [] : (input.halvings ?? []).map(l => ({ label: l })),
    tempHp: 0,
    reductions: !input.unreducible && input.reduction ? [{ label: 'damage reduction', value: input.reduction }] : [],
    ...(ctx.s.options.houseRules?.resistAllStacks ? { houseRules: { resistAllStacks: true } } : {}),
  });
  const resisted = intake.steps.filter(s => s.kind === 'resist').reduce((n, x) => n - x.delta, 0);
  const vuln = intake.steps.filter(s => s.kind === 'vuln').reduce((n, x) => n + x.delta, 0);
  const halved = intake.steps.filter(s => s.kind === 'half').reduce((n, x) => n - x.delta, 0);
  const reduced = intake.steps.filter(s => s.kind === 'reduction').reduce((n, x) => n - x.delta, 0);
  target.hp = Math.max(0, target.hp - intake.final);
  const destroyed = target.hp <= 0;
  ctx.s.history.thisEncounter.damage += intake.final;
  ctx.emit({
    type: 'DamageApplied', targetId: target.id, sourceId: input.sourceId, amount: intake.final, damageTaken: intake.final, damageType: types,
    intake: { initial: intake.initial, tempAbsorbed: 0, resisted, vulnerable: vuln, halved, ...(reduced ? { reduced } : {}), ...intakeReasons(intake.steps) },
    hpAfter: target.hp, tempAfter: 0, bloodied: target.hp <= target.bloodiedValue, dropped: destroyed,
    ...(input.attackId ? { attackId: input.attackId } : {}), label,
  });
  if (destroyed) destroyObject(ctx, target, intake.final);
  else syncObjectRecord(ctx, target);
  return { dealt: intake.final, dropped: destroyed, killed: false, bloodiedNow: false };
}

export function applyDamage(ctx: Ctx, target: Combatant, input: DamageInput): DamageOutcome {
  // Falling unconscious/dying from HP loss is a damage consequence, not a
  // non-damaging fear/poison rider. Triggered powers establish their own context.
  const previous=ctx.activeEffectKeywords;ctx.activeEffectKeywords=[];
  try{return applyDamageInternal(ctx,target,input);}finally{ctx.activeEffectKeywords=previous;}
}
/**
 * 0.8.330 (lane pn-damage-interrupts): what this packet would take from the creature right now — hit points and
 * temporary hit points together, after immunity, resistance, vulnerability, halving and reductions — without landing
 * it. "You take damage" is a packet that takes something; the attack's hit window asks the question before it opens.
 */
export function previewDamageTaken(ctx: Ctx, target: Combatant, input: DamageInput): number {
  if (target.status.dead || isResolvingDeath(target) || target.status.removed || target.kind === 'object') return 0;
  if (target.groupRole === 'minion' && input.isMiss) return 0;
  const calc = damageIntakeOf(ctx, target, input, normalizeDamageTypes(input.types));
  return calc.isImmune ? 0 : calc.intake.final + calc.intake.tempHpConsumed;
}

/**
 * 0.8.330 (lane pn-damage-interrupts — Indomitable Resolve, Iron Defiance, Iron Dragon Defense, Mielikki's Endurance:
 * "Trigger: You take damage", any damage): the target's immediate interrupts on "you take damage", asked before a packet
 * that did not come through an attack's hit window lands (ongoing damage, a zone, an aura, an Effect line, a miss's half
 * damage). Nothing can wait here, so an automatic owner takes it inline and a seat is not offered it (`fireTriggers`
 * says why in the log). What the answers do to the damage itself — "reduce the damage by 10", "take half damage", "the
 * damage is reduced to 0" — is returned for this packet's intake; what they lay on the table (a resistance, temporary
 * hit points, insubstantial, a teleport) has already landed and the intake reads it.
 */
function damageInterrupts(ctx: Ctx, target: Combatant, input: DamageInput, types: string[], wouldTake: number): { reduce: number; halve: boolean; double?: boolean } | null {
  const outs = fireTriggers(ctx, {
    when: 'takesDamage', subjectId: target.id, otherId: input.sourceId, damageTypes: types, ...(input.attackId ? { attackId: input.attackId } : {}),
    attackKind: input.attackKind ?? null, phase: 'interrupt', beforeDamage: 'inline', pausable: false,
    wouldDeal: wouldTake, damageDealt: wouldTake,
  });
  const fired = outs.filter(o => o.result === 'fired');
  if (!fired.length) return null;
  // 0.8.353 (O-GRAMMAR-E item 1 — Fey Invocation 1–2: "you take double damage"): a rolled row that doubles the packet.
  return { reduce: fired.reduce((n, o) => n + (o.reduceDamage ?? 0), 0), halve: fired.some(o => o.halveDamage), ...(fired.some(o => o.rowAnswer?.double) ? { double: true } : {}) };
}

/** The creature's standing resistances that reach this packet. 0.8.330 (lane pn-wrong-auto-3, Shield of Deflection: "resist
 *  5 to all damage from ranged attacks and area attacks"): one scoped to a kind of attack (`attackKind`) reaches only the
 *  damage of an attack of that kind — the builder had stamped it as a resistance to a damage TYPE named "ranged", which no
 *  packet ever carries, and the parsed sentence as resist 5 to all damage. */
function standingResistEntries(ctx: Ctx, target: Combatant, input: { fromAttack?: boolean; attackKind?: AttackKind | null }): Array<{ type: string; value: number; label: string }> {
  return target.passives.resist
    .filter(r => !r.attackKind?.length || (!!input.fromAttack && !!input.attackKind && r.attackKind.includes(input.attackKind)))
    // 0.8.331 (Weapon of Defense): a resistance the item gives only while it is held.
    .filter(r => !r.whileHolding || !!handHoldingItem(target, r.whileHolding))
    // 0.8.362 (E2, Belt of Sonnlinor Righteousness): one held only in a state of the holder's own ("when you have 0 hit
    // points or fewer"), judged before this damage lands.
    .filter(r => !r.predicate || evalPredicate(r.predicate, { state: ctx.s, terrain: ctx.terrain(), attacker: target, target: null, power: null, attackKind: null, weapon: target.weapon ?? null, charging: false, isOpportunityAttack: false, ca: false, flanking: false }).applies === true)
    // 0.8.351 (O-ITEMS — Armor of Adaptable Resistance): the armor's own resistance moved to another type for the encounter.
    .filter(r => !target.conditions.some(c => c.kind === 'custom' && c.data?.suppressStandingResist?.value === r.value && c.data.suppressStandingResist.types.includes(r.type)))
    .map(r => ({ type: r.type, value: r.value, label: `resist ${r.value} ${r.type}${r.attackKind?.length ? ` (${r.attackKind.join('/')} attacks)` : ''}` }));
}

/**
 * 0.8.349 (D-ITEMS — Rod of Ulban: "While an enemy is affected by your Warlock's Curse, it gains vulnerable 10 psychic"):
 * a vulnerability the creature carries while another creature's designation is on it — the designator's standing flag
 * `designationVulnerable:<curse|quarry|oath>:<type>:<value>` (compiled from its item, `readers/items-1103.ts`).
 */
function designationVulnerabilities(ctx: Ctx, target: Combatant): Array<{ type: string; value: number; label: string }> {
  const out: Array<{ type: string; value: number; label: string }> = [];
  const d = target.designations;
  const by: Array<[CombatantId, 'curse' | 'quarry' | 'oath']> = [
    ...d.cursedBy.map(id => [id, 'curse'] as [CombatantId, 'curse']),
    ...(d.quarryOf ? [[d.quarryOf, 'quarry'] as [CombatantId, 'quarry']] : []),
    ...(d.oathOf ? [[d.oathOf, 'oath'] as [CombatantId, 'oath']] : []),
  ];
  for (const [id, which] of by) {
    const src = ctx.maybe(id);
    for (const f of src?.passives.features ?? []) {
      const m = /^designationVulnerable:(curse|quarry|oath):([a-z]+):(\d+)(?::(.+))?$/.exec(f);
      if (m && m[1] === which) out.push({ type: m[2], value: Number(m[3]), label: `vulnerable ${m[3]} ${m[2]} (${m[4] ?? src!.name}'s ${which})` });
    }
  }
  return out;
}

/** The intake of one packet as the creature stands now (the pipeline `applyDamageInternal` lands). */
function damageIntakeOf(ctx: Ctx, target: Combatant, input: DamageInput, types: string[]) {
  // pass69: the separately typed quantities of this one hit. A packet with a single
  // type set (everything that is not a printed "X plus Y <type> damage" line) makes
  // exactly one part holding the whole amount, so the pipeline below is unchanged.
  const supplied = (input.components ?? []).map(c => ({ amount: Math.max(0, Math.floor(c.amount)), types: normalizeDamageTypes(c.types) })).filter(c => c.amount > 0);
  const mixed = supplied.length > 1 && new Set(supplied.map(c => JSON.stringify(c.types))).size > 1
    && supplied.reduce((n, c) => n + c.amount, 0) === Math.max(0, Math.floor(input.amount));
  const parts: DamageComponent[] = mixed ? supplied : [{ amount: Math.max(0, Math.floor(input.amount)), types }];

  // Immunity — the sheet's own list plus any `immune` condition in play (S3, damage.vulnerableResist).
  const immune = [
    ...target.passives.immune.map(i => i.toLowerCase()),
    ...target.conditions.filter(x => x.kind === 'immune').map(x => (x.data?.damageType ?? 'all').toLowerCase()),
  ];
  // pass69: a mixed hit is immune only where EVERY quantity is - immunity to force
  // stops the force rider of "1d8+6 plus 3 force damage", not the untyped base.
  const partImmune = (t: string[]): boolean => immune.includes('all') || (t.length > 0 && t.every(x => immune.includes(x)));
  const isImmune = !input.ignoreResist && !input.unreducible
    && (immune.includes('all') || (parts.length > 0 && parts.every(c => partImmune(c.types))));
  // What immunity swallowed still leaves the hit's printed total honest in the log:
  // it is removed in the intake rather than by shrinking the incoming amount.
  const immuneAmount = isImmune || input.ignoreResist || input.unreducible ? 0
    : parts.filter(c => partImmune(c.types)).reduce((n, c) => n + c.amount, 0);
  const live = immuneAmount > 0 ? parts.filter(c => !partImmune(c.types)) : parts;

  // RC 224-225: preserve typed entries until all types in the packet match.
  const noResist = !!input.ignoreResist || !!input.unreducible || forbids(target, 'resistances');
  // 0.8.351 (O-LEADERS, Exposing Oath): an attack by the oath's holder ignores the resist types its flag names.
  const ignoredResist = designationIgnoredResist(ctx, target, input);
  const resistEntries = [
    ...standingResistEntries(ctx,target,input),
    ...conditionResistances(target,input.attackKind??null,{fromAttack:!!input.fromAttack,attackClass:input.attackClass??null,sourceId:input.sourceId??null}),
    ...zoneResistancesFor(ctx,target),
  ].filter(r => !ignoredResist.has(String(r.type).toLowerCase()));
  // 0.8.365 (lane Z3): an "increase its vulnerability by 10" entry adds to the largest of its type (`withVulnerabilityIncreases`).
  const vulnEntries = withVulnerabilityIncreases<{ type: string; value: number; label: string; increase?: boolean }>([
    ...target.passives.vulnerable.map(v=>({...v,label:`vulnerable ${v.value} ${v.type}`})),
    ...designationVulnerabilities(ctx, target),
    ...conditionVulnerabilities(target,input.attackKind??null,{fromAttack:!!input.fromAttack,attackClass:input.attackClass??null,sourceId:input.sourceId??null,...(input.opportunity?{opportunity:true}:{})}),
  ]);
  // pass69: a mixed hit matches each quantity's own types, so "resist 5 force" reaches
  // the 3 force and leaves the untyped base alone - and is still spent only once.
  // 0.8.351 (O-ITEMS — Gloves of Ice): the attacker's "ignore N of the target's resistance to <type>" (engine/itemRules1105).
  if (!noResist && input.fromAttack) pierceResistEntries(ctx, resistEntries, input.sourceId ?? null, types, input.powerKeywords);
  const effectiveResist = noResist ? []
    : mixed ? matchingResistancesFor(resistEntries,live,!!ctx.s.options.houseRules?.resistAllStacks)
    : matchingResistances(resistEntries,types,!!ctx.s.options.houseRules?.resistAllStacks);
  const vulnerabilities = mixed ? matchingVulnerabilitiesFor(vulnEntries,live) : matchingVulnerabilities(vulnEntries,types);
  const source=ctx.maybe(input.sourceId);
  const halvings=input.unreducible?[]:[
    ...(!input.skipWeakened&&input.attackId&&source&&has(source,'weakened')?[{label:'weakened'}]:[]),
    ...(input.halvings??[]).map(label=>({label})),
    ...(isInsubstantial(target)&&!input.ignoreInsubstantial?[{label:'insubstantial'}]:[]),
    // 0.8.365 (lane Z2): "insubstantial against opportunity attacks" while in the zone (`ConditionData.halvesVs`).
    ...(!isInsubstantial(target)&&!input.ignoreInsubstantial&&input.fromAttack&&input.opportunity&&target.conditions.some(x=>x.data?.halvesVs?.opportunity)?[{label:'insubstantial against opportunity attacks'}]:[]),
    // 0.8.365 (lane Z3): "… are instead insubstantial against attacks that target Reflex" — the attack's own defense.
    ...(!isInsubstantial(target)&&!input.ignoreInsubstantial&&input.fromAttack&&!(input.opportunity&&target.conditions.some(x=>x.data?.halvesVs?.opportunity))&&insubstantialVs1206(ctx,target,input.attackId,input.sourceId??null)?[{label:`insubstantial against attacks that target ${insubstantialVs1206(ctx,target,input.attackId,input.sourceId??null)}`}]:[]),
    // 0.8.353 (T-STACK): a swarm's printed "Resist half damage against melee and ranged attacks" (swarmRules1106).
    ...(input.fromAttack&&swarmHalvesDamage(target,input.attackKind??null)?[{label:'swarm (half damage vs melee/ranged)'}]:[]),
  ];
  const intake = resolveDamageIntake(input.amount, {
    // pass69 (healing GAP-1): RC p.258 "Lose Temporary Hit Points First" carves out no exception for a minion,
    // and the minion rule is that DAMAGE kills — damage a temporary pool swallowed is no damage at all. The
    // carve-out that passed 0 here made a minion die to a hit its leader's temp-hp grant had already absorbed.
    resistances: effectiveResist, vulnerabilities, halvings, tempHp: target.tempHp,
    reductions:[
      ...(immuneAmount>0?[{label:`immune to ${[...new Set(parts.filter(c=>partImmune(c.types)).flatMap(c=>c.types))].join(' and ')}`,value:immuneAmount}]:[]),
      ...(!input.unreducible&&input.reduction?[{label:'damage reduction',value:input.reduction}]:[]),
    ],
    ...(ctx.s.options.houseRules?.resistAllStacks ? { houseRules: { resistAllStacks: true } } : {}),
  });
  return { isImmune, intake };
}

function applyDamageInternal(ctx: Ctx, target: Combatant, input: DamageInput): DamageOutcome {
  const types = normalizeDamageTypes(input.types);
  const label = input.label ?? 'damage';
  const nothing: DamageOutcome = { dealt: 0, dropped: false, killed: false, bloodiedNow: false };
  if (target.status.dead || isResolvingDeath(target) || target.status.removed) return nothing;
  // pass69 (object targets): a DESTRUCTIBLE object (a Ward-stone, a barricade) takes
  // damage like anything else, with an object's immunities and none of a creature's
  // dying rules. A trap's stationary attacker still takes none at all — Session D's
  // guarantee that a burst beside an undiscovered plate cannot kill its attacker.
  if (target.kind === 'object') return target.objectTarget === true ? applyObjectDamage(ctx, target, input, types, label) : nothing;
  if(target.groupRole==='minion'&&input.isMiss)return nothing;

  let { isImmune, intake } = damageIntakeOf(ctx, target, input, types);
  // 0.8.330 (lane pn-damage-interrupts): "Trigger: You take damage" — an immediate interrupt answers before the packet
  // lands, when it would take something. An attack's hit asked at its own window (`interruptsAsked`); anything else asks
  // here. What the answers laid down (a resistance, temporary hit points) and what they did to this damage (reduced,
  // halved) are both in the intake that lands.
  if (!isImmune && !input.interruptsAsked && intake.final + intake.tempHpConsumed > 0) {
    const pre = damageInterrupts(ctx, target, input, types, intake.final + intake.tempHpConsumed);
    if (pre) {
      if (target.status.dead || isResolvingDeath(target) || target.status.removed) return nothing;
      input = { ...input, reduction: (input.reduction ?? 0) + pre.reduce, halvings: [...(input.halvings ?? []), ...(pre.halve ? ['interrupt'] : [])], ...(pre.double ? doubledPacket(input) : {}) };
      ({ isImmune, intake } = damageIntakeOf(ctx, target, input, types));
    }
  }
  if (isImmune) {
    ctx.emit({ type: 'DamageApplied', targetId: target.id, sourceId: input.sourceId, amount: 0, damageType: types, intake: { initial: input.amount, tempAbsorbed: 0, resisted: input.amount, vulnerable: 0, halved: 0, immune: true, steps: immuneReason(input.amount, types) }, hpAfter: target.hp, tempAfter: target.tempHp, bloodied: target.hp <= target.bloodiedValue, dropped: false, ...(input.attackId ? { attackId: input.attackId } : {}), label });
    return nothing;
  }
  const resisted = intake.steps.filter(s => s.kind === 'resist').reduce((s, x) => s - x.delta, 0);
  const vuln = intake.steps.filter(s => s.kind === 'vuln').reduce((s, x) => s + x.delta, 0);
  const reduced=intake.steps.filter(s=>s.kind==='reduction').reduce((n,s)=>n-s.delta,0);
  const halved = intake.steps.filter(s => s.kind === 'half').reduce((s, x) => s - x.delta, 0);
  // A minion must actually take damage. Resistance/reduction/halving can
  // reduce a hit to zero; the hit itself is not an unconditional kill.
  if(target.groupRole==='minion'){
    const amount=intake.final;
    // pass69 (healing GAP-1): the temporary pool is spent first for a minion too, and only what survives it
    // reaches the minion's hit points — where the "any damage kills" rule then applies as before. A minion
    // granted temporary hit points still dies to any damage that gets PAST them.
    const tempAbsorbed=intake.tempHpConsumed;
    if(tempAbsorbed>0)target.tempHp=Math.max(0,target.tempHp-tempAbsorbed);
    if(amount>0)target.hp=0;
    ctx.emit({type:'DamageApplied',targetId:target.id,sourceId:input.sourceId,amount,damageTaken:amount+tempAbsorbed,damageType:types,intake:{initial:intake.initial,tempAbsorbed,resisted,vulnerable:vuln,halved,...(reduced?{reduced}:{}),...intakeReasons(intake.steps)},hpAfter:target.hp,tempAfter:target.tempHp,bloodied:amount>0,dropped:amount>0,...(amount>0?{killed:true}:{}),...(input.attackId?{attackId:input.attackId}:{}),label});
    if(amount>0){
      // RC195: a reaction waits until its triggering damage is resolved.
      // Record the minion's death first, so only living observers can react;
      // neither a self reaction nor reactive healing can rescue this corpse.
      killCombatant(ctx,target,'minion',input.sourceId,input.attackId);
      fireTriggers(ctx, { when: 'takesDamage', damageDealt: amount, subjectId: target.id, otherId: input.sourceId, damageTypes: types, attackId: input.attackId, ...(input.attackKind ? { attackKind: input.attackKind } : {}), phase: 'reaction', ...ongoingPacket(input) });
      return {dealt:amount,dropped:true,killed:true,bloodiedNow:true};
    }
    return nothing;
  }
  if(intake.final+intake.tempHpConsumed>0&&target.passives.regeneration?.unlessDamageType?.some(t=>types.includes(t.toLowerCase())))target.history.regenerationSuppressed=true;
  // 0.8.331 (Trollskin Armor): a regeneration CONDITION with its own suppressing types, suppressed for its next tick.
  if(intake.final+intake.tempHpConsumed>0)for(const r of target.conditions)if(r.kind==='regeneration'&&r.data?.unlessDamageType?.some(t=>types.includes(t.toLowerCase()))){const ids=target.history.regenSuppressedIds??(target.history.regenSuppressedIds=[]);if(!ids.includes(r.id))ids.push(r.id);}
  const damageTaken=intake.final+intake.tempHpConsumed;
  target.tempHp = Math.max(0, target.tempHp - intake.tempHpConsumed);
  const wasBloodied = target.hp <= target.bloodiedValue;
  const wasDying = target.status.dying;
  let lostStable = false;
  target.hp -= intake.final;
  const dropped = !wasDying && target.hp <= 0 && intake.final > 0;
  const bloodied = target.hp <= target.bloodiedValue;
  ctx.s.history.thisEncounter.damage += intake.final;
  if (damageTaken > 0) {
    ctx.s.history.thisEncounter.lastDamageRound = ctx.s.round;
    target.history.lastDamagedRound = ctx.s.round;
    // 0.8.351 (T-RULES): the loss is said out loud once the damage line is in the log (`stableLost` below).
    if (target.status.stable) { target.status.stable = false; lostStable = true; }
  }
  const killed = target.hp <= -target.bloodiedValue && target.kind !== 'monster';
  ctx.emit({
    type: 'DamageApplied', targetId: target.id, sourceId: input.sourceId, amount: intake.final, damageTaken, damageType: types,
    intake: { initial: intake.initial, tempAbsorbed: intake.tempHpConsumed, resisted, vulnerable: vuln, halved, ...(reduced?{reduced}:{}), ...intakeReasons(intake.steps) },
    hpAfter: target.hp, tempAfter: target.tempHp, bloodied, dropped, ...(input.attackId ? { attackId: input.attackId } : {}), label,
    ...(killed || (target.kind === 'monster' && target.hp <= 0) ? { killed: true } : {}),
  });
  if (lostStable && !killed) stableLost(ctx, target);
  // 0.8.349 (D-ITEMS — Diamond Wand, Breach Bracers): a vulnerability "against the next attack that hits it" is spent by
  // the first attack whose damage lands on the creature.
  if (input.fromAttack) for (const v of target.conditions.filter(x => x.kind === 'vulnerable' && x.data?.scope?.nextHit)) endCondition(ctx, target, v.id, 'event');

  // As for minions, a lethal monster packet finishes before ordinary damage
  // reactions. Reactive self-healing cannot rescue a corpse. Explicit damage
  // prevention belongs before this point; the host's melee knockout choice
  // keeps its existing separate path.
  const asksKnockout = ctx.s.options.knockOutPolicy === 'ask' && input.melee && input.sourceId;
  // pass69: a companion with a printed 0-hit-point rule of its own is not an
  // ordinary monster packet — see `companionDropMode`.
  const dropMode = companionDropMode(target);
  if (target.kind === 'monster' && target.hp <= 0 && !asksKnockout && !dropMode) {
    killCombatant(ctx, target, 'damage', input.sourceId, input.attackId);
    if (damageTaken > 0) fireTriggers(ctx, { when: 'takesDamage', damageDealt: damageTaken, subjectId: target.id, otherId: input.sourceId, damageTypes: types, attackId: input.attackId, ...(input.attackKind ? { attackKind: input.attackKind } : {}), phase: 'reaction', ...ongoingPacket(input) });
    return { dealt: damageTaken, dropped: true, killed: true, bloodiedNow: false };
  }
  if (target.hp <= 0 && dropMode === 'dismissed') {
    // It is not killed and it takes no death saving throws: `removeExpiredSentinels`
    // (turns.ts) takes it off the board at the next checkEncounterEnd, which is
    // the one path that has always done so.
    target.hp = 0;
    if (damageTaken > 0) fireTriggers(ctx, { when: 'takesDamage', damageDealt: damageTaken, subjectId: target.id, otherId: input.sourceId, damageTypes: types, attackId: input.attackId, ...(input.attackKind ? { attackKind: input.attackKind } : {}), phase: 'reaction', ...ongoingPacket(input) });
    fireDropped(ctx, target, input.sourceId ?? null, false, false, input.attackId);
    return { dealt: damageTaken, dropped: true, killed: false, bloodiedNow: false };
  }

  let bloodiedNow = false;
  if (bloodied && !wasBloodied && target.hp > 0) {
    bloodiedNow = true;
    onBloodied(ctx, target, input.sourceId ?? null, input.attackId ?? null);
    // Virtue of Valor: "when an ally bloodies an enemy".
    const src = input.sourceId ? ctx.maybe(input.sourceId) : null;
    if (src && src.side !== target.side) fireTriggers(ctx, { when: 'allyBloodiesEnemy', subjectId: src.id, otherId: target.id, attackId: input.attackId, phase: 'reaction' });
    // S2b: "when you bloody an enemy" — the owner's own bloodying.
    if (src && src.side !== target.side) fireTriggers(ctx, { when: 'bloodiesEnemy', subjectId: src.id, otherId: target.id, attackId: input.attackId, phase: 'reaction' });
  }
  if (damageTaken > 0) {
    fireTriggers(ctx, { when: 'takesDamage', damageDealt:damageTaken, subjectId: target.id, otherId: input.sourceId, damageTypes: types, attackId: input.attackId, ...(input.attackKind ? { attackKind: input.attackKind } : {}), phase: 'reaction', ...ongoingPacket(input) });
  }
  if (!target.status.alerted && target.side === 'enemy' && !target.status.dead) {
    const unaware = target.status.awareOf.length === 0;
    alertRoomOf(ctx, target, input.sourceId, 'damaged', unaware && input.sourceId ? 'enemy' : null);
  }
  if (target.hp <= 0) {
    // pass69: the Ranger beast falls through to the dying path below; the
    // Sentinel animal has already been dismissed above.
    if (target.kind === 'monster' && !dropMode) {
      const askKo = ctx.s.options.knockOutPolicy === 'ask' && input.melee && input.sourceId;
      if (askKo) {
        // Knock-out decision for the attacker; the monster is down meanwhile.
        const id = ctx.nextId('dc');
        target.hp = 0;
        const decision = { id, kind: 'knockOut' as const, forId: input.sourceId!, targetId: target.id, defaultChoice: 'kill' as const };
        ctx.s.pendingDecisions.push(decision);
        ctx.emit({ type: 'DecisionOpened', decision });
        // Mark as helpless/unconscious pending the choice.
        addCondition(ctx, target, 'unconscious', 'permanent', { sourceId: input.sourceId, sourceLabel: 'dropped' });
      } else {
        killCombatant(ctx, target, 'damage', input.sourceId, input.attackId);
      }
      return { dealt: damageTaken, dropped: true, killed: true, bloodiedNow };
    }
    // PCs and companions: dying, or dead below negative bloodied.
    if (killed) {
      killCombatant(ctx, target, 'negativeBloodied', input.sourceId, input.attackId);
      return { dealt: damageTaken, dropped: true, killed: true, bloodiedNow };
    }
    if (!wasDying) {
      startDying(ctx, target);
      if (input.sourceId) fireTriggers(ctx, { when: 'drops', subjectId: target.id, otherId: input.sourceId, attackId: input.attackId, phase: 'reaction' });
      // Coverage batch 2: a drop nobody caused (the "until you drop to 0 hit points" clocks see every drop).
      else endTriggerClocks(ctx, { when: 'drops', subjectId: target.id, otherId: null, phase: 'reaction' });
      // 0.8.331: and every other creature's "when an ally / a creature within N squares drops to 0 hit points".
      fireDropped(ctx, target, input.sourceId ?? null, false, false, input.attackId);
      // 0.8.348 (D-GRAMMAR item 4): a hero falling dying was reduced to 0 hit points by its source — that creature's kill
      // event too ("whenever you reduce an enemy / a creature to 0 hit points"); it had fired only on a death.
      if (input.sourceId && input.sourceId !== target.id && ctx.maybe(input.sourceId)) fireTriggers(ctx, { when: 'selfKills', subjectId: input.sourceId, otherId: target.id, phase: 'reaction', ...(input.attackId ? { attackId: input.attackId } : {}) });
      return { dealt: damageTaken, dropped: true, killed: false, bloodiedNow };
    }
  }
  return { dealt: damageTaken, dropped, killed: false, bloodiedNow };
}

function onBloodied(ctx: Ctx, target: Combatant, byId: CombatantId | null = null, attackId: string | null = null): void {
  const first = target.history.firstBloodiedRound == null;
  if (first) target.history.firstBloodiedRound = ctx.s.round;
  ctx.emit({ type: 'Bloodied', combatantId: target.id, first });
  if (first) {
    for (const p of target.powers) {
      if (p.def.usage.kind === 'rechargeWhenBloodied' && p.expended) {
        p.expended = false;
        ctx.emit({ type: 'PowerRecharged', combatantId: target.id, powerId: p.def.id, powerName: p.def.name, reason: 'bloodied' });
      }
    }
    fireTriggers(ctx, { when: 'firstBloodied', subjectId: target.id, otherId: byId, phase: 'reaction' });
  }
  // 0.8.330 (lane pn-wrong-auto-2 — Burden of Leadership: "When an enemy's ATTACK bloodies an ally adjacent to you"): the
  // attack that did it rides the event (`filter.fromAttack`).
  fireTriggers(ctx, { when: 'bloodied', subjectId: target.id, otherId: byId, ...(attackId ? { attackId } : {}), phase: 'reaction' });
}

export function startDying(ctx: Ctx, target: Combatant): void {
  target.status.dying = true;
  target.status.stable = false;
  ctx.emit({ type: 'Dying', combatantId: target.id });
  addCondition(ctx, target, 'dying', 'permanent', { sourceId: null, sourceLabel: 'dying' });
  ctx.s.history.thisEncounter.knockouts += 1;
  // 0.8.362 (E2, 5HGIt2Ib): "While you have 0 or fewer hit points, you gain insubstantial" (Ghostly Vitality).
  layWhileDyingConditions(ctx, target);
  // 0.8.348 (D-TRAITS, a user's revenant — 60bnr3EtOMuPgiw5zlu9): Unnatural Vitality keeps it up, dazed.
  if (startDyingConscious(ctx, target)) return;
  fallUnconsciousWhileDying(ctx, target);
}

/** The unconsciousness half of the Dying condition (RC p.295): unconscious, prone, and what a creature that goes down lets go of. */
function fallUnconsciousWhileDying(ctx: Ctx, target: Combatant): void {
  addCondition(ctx, target, 'unconscious', 'permanent', { sourceId: null, sourceLabel: 'dying' });
  ctx.emit({ type: 'Unconscious', combatantId: target.id });
  if (!has(target, 'prone')) addCondition(ctx, target, 'prone', 'permanent', { sourceId: null, sourceLabel: 'dying' });
  releaseGrabsOf(ctx, target, 'grabber down');
  endMarksBy(ctx, target, 'marker down');
  endSourcedEffects(ctx, target.id);
}

/** The source label of the dazed condition Unnatural Vitality lays (cleared with the dying condition). */
const CONSCIOUS_DYING_LABEL = 'Unnatural Vitality';

/** 0.8.362 (E2): the source label of a condition held "while you have 0 or fewer hit points" (`whileDyingCondition:<kind>`). */
const WHILE_DYING_LABEL = 'at 0 hit points or fewer';

/** 0.8.362 (E2, a user's revenant — 5HGIt2Ib): Ghostly Vitality's and Psionic Discorporation's "while you have 0 or fewer
 *  hit points, you gain insubstantial" — laid as the creature drops (before anything else hits it), lifted by `wakeUp`. */
function layWhileDyingConditions(ctx: Ctx, target: Combatant): void {
  for (const f of target.passives.features ?? []) {
    const m = /^whileDyingCondition:(insubstantial|phasing)$/.exec(f);
    if (!m) continue;
    const kind = m[1] as 'insubstantial' | 'phasing';
    if (target.conditions.some(x => x.kind === kind && x.sourceLabel === WHILE_DYING_LABEL && x.sourceId == null)) continue;
    addCondition(ctx, target, kind, 'permanent', { sourceId: null, sourceLabel: WHILE_DYING_LABEL });
    ctx.note(`${target.name} is ${kind} while at 0 hit points or fewer`, 'info');
  }
}

function liftWhileDyingConditions(ctx: Ctx, target: Combatant, reason: 'healed' | 'stabilized'): void {
  for (const inst of target.conditions.filter(x => (x.kind === 'insubstantial' || x.kind === 'phasing') && x.sourceLabel === WHILE_DYING_LABEL && x.sourceId == null)) {
    removeCondition(target, inst.id);
    ctx.emit({ type: 'ConditionEnded', targetId: target.id, effectId: inst.id, kind: inst.kind, reason });
  }
}

/**
 * 0.8.348 (D-TRAITS — the revenant's Unnatural Vitality: "When you drop to 0 hit points or fewer and are subjected to the
 * dying condition, you can choose to be dazed, instead of falling unconscious. You make death saving throws as normal, and
 * if you fail one, you fall unconscious instead of being dazed."). The creature is dying (death saves at the end of its
 * turn, healing wakes it, a Heal check stabilizes it) but conscious and dazed: it acts, and a party whose only hero stands
 * this way has not fallen (`checkEncounterEnd`). The choice is its owner's: a seat that can be asked gets a `chooseEffect`
 * window (first branch: stay conscious); every automatic path — the brain, a delve with `autoPlayerReactions`, a timeout —
 * takes the first branch, the one the card exists for. Returns false when the creature has no such trait.
 */
function startDyingConscious(ctx: Ctx, target: Combatant): boolean {
  if (!(target.passives.features ?? []).includes(CONSCIOUS_WHILE_DYING)) return false;
  target.status.dyingConscious = true;
  addCondition(ctx, target, 'dazed', 'permanent', { sourceId: null, sourceLabel: CONSCIOUS_DYING_LABEL });
  ctx.note(`${target.name} stays conscious, dazed, while dying (${CONSCIOUS_DYING_LABEL}) — death saving throws as normal; a failed one drops ${target.name} unconscious`, 'info');
  const decider = target.ownerId ? (ctx.maybe(target.ownerId) ?? target) : target;
  if (isPlayerControlled(decider) && !ctx.s.options.autoPlayerReactions) {
    const id = ctx.nextId('dc');
    const effect: Effect = { kind: 'choose', who: 'self', then: [], options: [
      { label: 'Stay conscious and dazed', then: [] },
      { label: 'Fall unconscious', then: [{ kind: 'dyingState', state: 'unconscious' }] },
    ] };
    const pending: PendingEffect = { effect, actorId: target.id, targetId: target.id, label: CONSCIOUS_DYING_LABEL, powerName: CONSCIOUS_DYING_LABEL, where: 'effect' };
    const decision: Decision = { id, kind: 'chooseEffect', forId: decider.id, reason: `${CONSCIOUS_DYING_LABEL}: ${target.name} drops — stay conscious (dazed, still dying) or fall unconscious?`, options: [{ key: '0', label: 'Stay conscious and dazed' }, { key: '1', label: 'Fall unconscious' }], ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending };
    ctx.s.pendingDecisions.push(decision);
    ctx.emit({ type: 'DecisionOpened', decision });
  }
  return true;
}

/** 0.8.348 (D-TRAITS): a conscious dying creature falls unconscious — it failed a death saving throw ("if you fail one, you
 *  fall unconscious instead of being dazed"), or its seat chose to. A no-op for any other creature. */
export function consciousDyingFalls(ctx: Ctx, target: Combatant, why: 'deathSave' | 'chose'): void {
  if (!target.status.dying || !target.status.dyingConscious || target.status.dead) return;
  target.status.dyingConscious = false;
  clearConsciousDyingDaze(ctx, target, 'effect');
  ctx.note(`${target.name} falls unconscious (${why === 'deathSave' ? 'a failed death saving throw' : 'chosen'} — ${CONSCIOUS_DYING_LABEL})`, 'info');
  fallUnconsciousWhileDying(ctx, target);
}

function clearConsciousDyingDaze(ctx: Ctx, target: Combatant, reason: 'healed' | 'stabilized' | 'effect'): void {
  for (const inst of target.conditions.filter(x => x.kind === 'dazed' && x.sourceLabel === CONSCIOUS_DYING_LABEL && x.sourceId == null)) {
    removeCondition(target, inst.id);
    ctx.emit({ type: 'ConditionEnded', targetId: target.id, effectId: inst.id, kind: 'dazed', reason });
  }
}

/** A dying creature regains consciousness (healed above 0 or a 20 on the die). Phase 3 (healing): it is the Dying
 *  condition that "ends immediately on the creature when it regains hit points" (RC p.231), so only ITS unconsciousness
 *  ends here — an "unconscious (save ends)" a power laid keeps its own clock. */
export function wakeUp(ctx: Ctx, target: Combatant, reason: 'healed' | 'stabilized'): void {
  target.status.dying = false;
  // 0.8.348 (D-TRAITS): the daze Unnatural Vitality laid ends with the dying condition.
  if (target.status.dyingConscious) { target.status.dyingConscious = false; clearConsciousDyingDaze(ctx, target, reason); }
  // 0.8.362 (E2): and what it held only at 0 hit points or fewer (Ghostly Vitality's insubstantial).
  liftWhileDyingConditions(ctx, target, reason);
  for (const k of ['dying', 'unconscious'] as const) {
    for (const inst of target.conditions.filter(x => x.kind === k && (k === 'dying' || dyingUnconscious(x)))) {
      removeCondition(target, inst.id);
      ctx.emit({ type: 'ConditionEnded', targetId: target.id, effectId: inst.id, kind: k, reason });
    }
  }
}

/** The unconsciousness `startDying` lays — the Dying condition's own, as against a power's. */
export function dyingUnconscious(inst: Combatant['conditions'][number]): boolean {
  return inst.kind === 'unconscious' && inst.sourceLabel === 'dying';
}

/**
 * What happens to an owned companion at 0 hit points, per its own printed rule.
 *
 *  - `dismissed` — the Sentinel's animal companion: "If you die or your animal
 *    companion drops to 0 hit points, it DISAPPEARS as the primal magic that
 *    sustains it dissipates" (HotFK, Animal Companion; the HotF Fey Beast
 *    Companion prints the same rule word for word). It is not killed, it takes
 *    no death saves, and a minor action plus a healing surge brings it back.
 *  - `dying` — the Ranger's beast companion: the retained corpus speaks of it
 *    being "killed OR becomes unconscious" as two distinct states (Path of the
 *    Monkey, Slither's Stride), gives it healing surges of its own (Sturdy
 *    Beast) and lets it use second wind (Spirit Link). A creature that can be
 *    unconscious, spend surges and second-wind does not die outright at 0.
 *  - `null` — a summon, a familiar, an ordinary monster: unchanged.
 */
export function companionDropMode(c: Combatant): 'dismissed' | 'dying' | null {
  switch (c.companion?.sharedMovement) {
    case 'sentinel-animal': return 'dismissed';
    case 'ranger-beast': return 'dying';
    default: return null;
  }
}

export function killCombatant(ctx: Ctx, target: Combatant, reason: 'damage' | 'deathSaves' | 'negativeBloodied' | 'coupDeGrace' | 'minion' | 'killedInstead', byId: CombatantId | null, attackId?: string | null): void {
  if (target.status.dead || isResolvingDeath(target)) return;
  // 0.8.348 (D-LEADERS, Never Again): a death ward in reach undoes the death before it lands.
  // 0.8.351 (O-LEADERS): then the second surge is offered to the guardian's seat and the failed death saves are cleared.
  if (preventDeath(ctx, target, heal, (g, t, name) => neverAgainAfter(ctx, g, t, name, (c, fx, env) => applyEffects(c, fx, env)))) return;
  // 0.8.331: a creature already down (a dying hero) dropped before — its death is news only to "… dies" heads.
  const alreadyDown = target.status.dying || (target.kind !== 'monster' && target.hp <= 0 && has(target, 'unconscious'));
  target.hp = Math.min(target.hp, 0);
  // Only the explicit terminal burst may be queued before death bookkeeping.
  // Other owner triggers, healing and recursive death are blocked meanwhile.
  resolvingDeaths.add(target);
  try { fireMonsterDeathBurst(ctx, target, byId); }
  finally { resolvingDeaths.delete(target); }
  target.status.dead = true;
  target.status.dying = false;
  target.hp = Math.min(target.hp, 0);
  ctx.emit({ type: 'Died', combatantId: target.id, reason });
  // 0.8.351 (O-FLIGHT): a flier that dies does not keep its height — the body drops (falling.ts).
  bodyFalls(ctx, target);
  // Coverage batch 2: a death is a drop to the "until it drops to 0 hit points" clocks (`drops` itself is a hero's).
  endTriggerClocks(ctx, { when: 'drops', subjectId: target.id, otherId: byId, phase: 'reaction' });
  // S7 (summon.summon): a summon that drops to 0 costs its summoner a healing surge, or hit points equal to its
  // surge value with none left (PHB2's summoning rules); "until all the weirds… are reduced to 0 hit points" pays
  // when the last creature this use summoned drops.
  if (target.ownerId && target.companion?.shared?.loseSurgeOnDrop) {
    const owner = ctx.maybe(target.ownerId);
    const src = target.companion.sourcePowerId;
    const last = !target.companion.shared.loseSurgeOnLast || !ownedCreatures(ctx.s, target.ownerId).some(o => o.id !== target.id && o.companion?.sourcePowerId === src);
    if (owner && last && !owner.status.dead) {
      if (owner.surges > 0) {
        owner.surges -= 1;
        ctx.emit({ type: 'SummonDestroyed', combatantId: target.id, ownerId: owner.id, label: shownCreatureName(target), surgeLost: true, hpLost: 0 });
      } else {
        // 0.8.367 (lane S): "the summoner instead takes damage equal to half his or her bloodied value" (RC p.121).
        const price = summonDropDamage(owner);
        ctx.emit({ type: 'SummonDestroyed', combatantId: target.id, ownerId: owner.id, label: shownCreatureName(target), surgeLost: false, hpLost: price });
        applyDamage(ctx, owner, { amount: price, types: [], sourceId: null, label: `${shownCreatureName(target)} destroyed`, auto: true, unreducible: true });
      }
    }
  }
  releaseGrabsOf(ctx, target, 'grabber dead');
  endMarksBy(ctx, target, 'marker dead');
  endSourcedEffects(ctx, target.id);
  // Grabbed by someone? release.
  for (const other of ctx.living()) {
    if (other.status.grabbing.includes(target.id)) {
      other.status.grabbing = other.status.grabbing.filter(x => x !== target.id);
    }
  }
  // Zones sustained by the dead end at once? RC: sustain effects end when
  // the owner cannot sustain; the turn pipeline handles it.
  // 0.8.348 (D-GRAMMAR item 4): every kill is the killer's event — "you reduce a CREATURE to 0 hit points" answers an
  // ally's drop too; a head that names an enemy (every head read before this) still answers an enemy's only (`matches`).
  if (byId && byId !== target.id && ctx.maybe(byId) && !alreadyDown) {
    fireTriggers(ctx, { when: 'selfKills', subjectId: byId, otherId: target.id, phase: 'reaction', ...(attackId ? { attackId } : {}) });
  }
  fireDropped(ctx, target, byId, true, alreadyDown, attackId);
}

/** Marks by a downed/dead marker end. */
export function endMarksBy(ctx: Ctx, marker: Combatant, reason: string): void {
  for (const c of Object.values(ctx.s.combatants)) {
    if (c.marks.markedBy === marker.id) endMark(ctx, c, reason);
  }
}

export function endMark(ctx: Ctx, target: Combatant, reason: string): void {
  const by = target.marks.markedBy;
  if (!by) return;
  const effectId = target.marks.effectId ?? null;
  target.marks = { markedBy: null, feature: null, effectId: null };
  if (effectId) {
    const inst = removeCondition(target, effectId);
    if (inst) ctx.emit({ type: 'ConditionEnded', targetId: target.id, effectId, kind: 'marked', reason: reason === 'superseded' ? 'superseded' : reason === 'expired' ? 'expired' : 'sourceDown' });
  }
  const norm = reason === 'superseded' ? 'superseded' : reason === 'expired' ? 'expired' : reason === 'not engaged' ? 'notEngaged' : reason === 'effect' ? 'effect' : 'sourceDown';
  ctx.emit({ type: 'MarkEnded', targetId: target.id, byId: by, reason: norm });
}

/** Effects whose source went down and that depend on it (grabs handled
 *  separately; quarry/oath designations end). */
function endSourcedEffects(ctx: Ctx, sourceId: CombatantId): void {
  for (const c of Object.values(ctx.s.combatants)) {
    if (c.designations.quarryOf === sourceId) c.designations.quarryOf = null;
    if (c.designations.oathOf === sourceId) c.designations.oathOf = null;
    c.designations.cursedBy = c.designations.cursedBy.filter(x => x !== sourceId);
    c.designations.shroudsBy = c.designations.shroudsBy.filter(x => x.by !== sourceId);
    for (const inst of c.conditions.filter(x => (x.kind === 'quarry' || x.kind === 'oath' || x.kind === 'curse' || x.kind === 'shroud') && x.sourceId === sourceId)) {
      removeCondition(c, inst.id);
      ctx.emit({ type: 'ConditionEnded', targetId: c.id, effectId: inst.id, kind: inst.kind, reason: 'sourceDown' });
    }
  }
}

export function releaseGrabsOf(ctx: Ctx, grabber: Combatant, reason: string): void {
  for (const id of [...grabber.status.grabbing]) {
    const t = ctx.maybe(id);
    if (t) releaseGrab(ctx, grabber, t, reason);
  }
  grabber.status.grabbing = [];
}

export function releaseGrab(ctx: Ctx, grabber: Combatant, target: Combatant, reason: string): void {
  grabber.status.grabbing = grabber.status.grabbing.filter(x => x !== target.id);
  for (const inst of target.conditions.filter(x => x.kind === 'grabbed' && x.sourceId === grabber.id)) {
    // 0.8.325: 'released' — the grabber let go (EndEffect on its own grab).
    endCondition(ctx, target, inst.id, reason === 'escaped' ? 'escaped' : reason === 'released' ? 'ended' : reason === 'grabber moved' || reason === 'no line of effect' ? 'grabberMoved' : 'sourceDown');
  }
  ctx.emit({ type: 'GrabReleased', targetId: target.id, byId: grabber.id, reason });
  checkContingentDurations(ctx);
}

/** After any movement: grabs whose parties are no longer adjacent end;
 *  grabbers who cannot act release. */
export function checkGrabs(ctx: Ctx): void {
  // 0.8.353 (O-CONJ-D): a grab a conjuration holds ends when its creature is out of the conjuration's reach.
  checkConjurationGrabs(ctx);
  for (const g of ctx.living()) {
    for (const id of [...g.status.grabbing]) {
      const t = ctx.maybe(id);
      if (!t || t.status.dead || t.status.removed) { g.status.grabbing = g.status.grabbing.filter(x => x !== id); continue; }
      const held = t.conditions.filter(x => x.kind === 'grabbed' && x.sourceId === g.id);
      const range = held.length ? Math.max(...held.map(x => x.data?.grabRange ?? g.reach)) : g.reach;
      if (distanceBetween(g, t) > range) releaseGrab(ctx, g, t, 'grabber moved');
      // 0.8.322 (VFChkoeTRetX3GQsfxLJ — "Grab was maintained after door closed"): a door leaf closed between
      // the two leaves their squares adjacent and the hold impossible. RC p.243 keeps a grab only while the grabber
      // can reach the creature, and a closed door is a wall to reach — the melee attack that made the grab needed
      // line of effect, and keeping it does too. Released with the same end as a grabber that stepped away; the
      // door commands run this check the moment a door closes.
      else if (!meleeLineOfEffect(ctx.terrain(), g.pos, g.sizeCells, t.pos, t.sizeCells)) releaseGrab(ctx, g, t, 'no line of effect');
      else if (!canAct(g) || has(g, 'dominated')) releaseGrab(ctx, g, t, 'grabber cannot act');
    }
  }
  checkContingentDurations(ctx);
}

/** Aura squares must be both in range and in line of effect (RC 308). */
export function auraReaches(ctx: Ctx, owner: Combatant, radius: number, subject: Combatant): boolean {
  if (owner.id === subject.id) return true;
  const area = auraCellsOf(owner, radius);
  const origins = footprintCells(owner.pos, owner.sizeCells);
  return footprintCells(subject.pos, subject.sizeCells).some(cell => area.has(keyOf(cell))
    && origins.some(origin => hasLineOfEffect(ctx.terrain(), origin, cell, 1)));
}

/** whileAdjacent / whileGrabbed durations end when their condition lapses. */
/** S6: does a `while` clock's state still hold? */
function whileHolds(ctx: Ctx, d: Extract<Duration, { kind: 'while' }>): boolean {
  const subject = ctx.maybe(d.subjectId);
  if (!subject || subject.status.dead || subject.status.removed) return false;
  switch (d.state) {
    case 'bloodied': return subject.hp <= subject.bloodiedValue;
    case 'notBloodied': return subject.hp > subject.bloodiedValue;
    case 'markedBy': return !!subject.marks.markedBy && (!d.byId || subject.marks.markedBy === d.byId);
    // pass69 finding 7: "until the target is no longer your quarry" — the designation the owner laid on the
    // subject still stands. With no owner recorded, ANY holder of that designation keeps the clock running.
    case 'designatedBy': {
      const des = subject.designations;
      switch ((d.label ?? 'quarry').toLowerCase()) {
        case 'oath': return !!des.oathOf && (!d.byId || des.oathOf === d.byId);
        case 'curse': return d.byId ? des.cursedBy.includes(d.byId) : des.cursedBy.length > 0;
        case 'shroud': return des.shroudsBy.some(x => (!d.byId || x.by === d.byId) && x.stacks > 0);
        default: return !!des.quarryOf && (!d.byId || des.quarryOf === d.byId);
      }
    }
    // Coverage batch 2: "until you aren't adjacent to it" — the subject beside `byId`, both still in play.
    case 'adjacentTo': {
      if (!d.byId || d.byId === subject.id) return true;
      const other = ctx.maybe(d.byId);
      return !!other && !other.status.dead && !other.status.removed && adjacent(subject, other);
    }
    // Coverage batch 1: with `byId`, the effect that creature put on the subject (a user's repeat, "(save ends)").
    case 'affectedBy': return !!d.label && affectedBy(subject, d.label, d.byId);
    // 0.8.318 (owed round, Harmonious Thunder): "until one of the targets drops to 0 hit points" — both still up.
    case 'standing': {
      const pair = d.pairId ? ctx.maybe(d.pairId) : null;
      return subject.hp > 0 && (!d.pairId || (!!pair && !pair.status.dead && !pair.status.removed && pair.hp > 0));
    }
    // "until the grab ends": the grabbed creature's grab, or — on the grabber ("Until the grab ends, you have partial
    // cover", Garrote Grip) — any grab it holds.
    case 'grabbedBy': return subject.conditions.some(x => x.kind === 'grabbed' && (!d.byId || d.byId === subject.id || x.sourceId === d.byId)) || subject.status.grabbing.length > 0;
    // S7 (summon.summon): "While the summoned succubus is present" — a living creature the subject owns with that
    // label (or its spirit companion, when the label names it).
    case 'companionPresent':
      return ownedCreatures(ctx.s, subject.id).some(c => !d.label || (c.companion?.label ?? c.name).toLowerCase() === d.label.toLowerCase())
        || (!!d.label && /spirit companion/i.test(d.label) && !!spiritOf(ctx.s, subject.id));
    // 0.8.365 (lane Z2): a zone's grant lasts while the zone stands (`syncZoneGrants1206`).
    case 'zoneStands': return !!d.zoneId && ctx.s.zones.some(x => x.id === d.zoneId);
    case 'inZone': {
      const cells = new Set(footprintCells(subject.pos, subject.sizeCells).map(keyOf));
      if (d.zoneId) {
        const z = ctx.s.zones.find(x => x.id === d.zoneId);
        if (z) return insideZone(z, cells, subject);
        // S7: a conjuration's aura — the subject stands within its radius.
        const cj = ctx.s.conjurations.find(x => x.id === d.zoneId);
        return !!cj?.aura && conjurationAuraCells(cj).some(k => cells.has(k));
      }
      const owner = d.byId ? ctx.maybe(d.byId) : null;
      const aura = owner?.passives.auras.find(a => a.id === d.auraId);
      if (!owner || !aura || !auraActive(owner, aura)) return false;
      return auraReaches(ctx, owner, aura.radius, subject);
    }
  }
}

/** Coverage batch 2: the first `while` link of a clock (list) whose state no longer holds. */
function lapsedWhile(ctx: Ctx, d: Duration): Extract<Duration, { kind: 'while' }> | null {
  for (const link of clockLinks(d)) if (link.kind === 'while' && !whileHolds(ctx, link)) return link;
  return null;
}

export function checkContingentDurations(ctx: Ctx): void {
  for (const c of ctx.living()) {
    for (const inst of [...c.conditions]) {
      const d = inst.duration;
      if (d.kind === 'whileAdjacent') {
        const other = ctx.maybe(d.toId);
        if (!other || other.status.dead || other.status.removed || !adjacent(c, other)) endCondition(ctx, c, inst.id, 'moved');
      } else if (d.kind === 'whileGrabbed' && inst.kind !== 'grabbed') {
        const grabbed = c.conditions.some(x => x.kind === 'grabbed' && x.sourceId === d.byId);
        if (!grabbed) endCondition(ctx, c, inst.id, 'escaped');
      } else {
        const lapsed = lapsedWhile(ctx, d);
        if (lapsed) endCondition(ctx, c, inst.id, lapsed.state === 'inZone' ? 'leftZone' : 'stateEnded');
      }
    }
  }
  for (const z of [...ctx.s.zones]) if (lapsedWhile(ctx, z.duration)) endZone(ctx, z, 'stateEnded');
}

/**
 * S6 (condition.durationSpecial): an event an `untilEvent` clock ends on happened — `id` attacked / moved / was
 * attacked / used a power (`powerName`) / fell unconscious / ended it by the command. Every condition and zone
 * whose clock names that event for that creature ends. Phase 3 (marks): a `usesPowerAgain` clock carries the power
 * that applied it (or the one it names), so only a use of THAT power ends it.
 */
export function fireDurationEvent(ctx: Ctx, ev: { event: DurationEvent; id: CombatantId; powerName?: string }): void {
  const hit1 = (d: Duration): boolean => {
    if (d.kind !== 'untilEvent' || d.event !== ev.event) return false;
    const about = d.who === 'owner' ? d.ownerId : d.subjectId;
    if (about !== ev.id) return false;
    if (d.event === 'usesPowerAgain' && d.powerName && ev.powerName && d.powerName.toLowerCase() !== ev.powerName.toLowerCase()) return false;
    return true;
  };
  // Coverage batch 2: any link of a clock list ("until you move, or until you attack").
  const hits = (d: Duration): boolean => clockLinks(d).some(hit1);
  for (const c of ctx.living()) for (const inst of [...c.conditions]) if (hits(inst.duration)) endCondition(ctx, c, inst.id, ev.event === 'ends' ? 'ended' : 'event');
  for (const z of [...ctx.s.zones]) if (hits(z.duration)) endZone(ctx, z, ev.event === 'ends' ? 'ended' : 'event');
  // S7: a conjuration on such a clock — the spirit companion "lasts until you fall unconscious".
  for (const cj of [...ctx.s.conjurations]) if (hits(cj.duration)) endConjuration(ctx, cj, ev.event === 'ends' ? 'ended' : 'event');
}

/** S7: the creature whose TURN a clock is measured against — an owned creature that acts on its owner's turn
 *  (a summon, the beast) has no turn of its own, so "until the end of your next turn" on its command is the
 *  owner's clock: it arms at the owner's next turn start and expires at that turn's end. */
export function turnOwnerId(ctx: Ctx, id: CombatantId): CombatantId {
  const c = ctx.maybe(id);
  if (!c?.ownerId || !actsOnOwnersTurn(c)) return id;
  // A source-marked Ranger/Sentinel companion can move between its owner's participation and a native orphan
  // activation while a next-turn effect is running. Keep its own stable id on the clock; turns.ts maps that id
  // onto whichever activation the source policy currently gives it. Generic owner-turn creatures stay unchanged.
  return c.companion?.sharedMovement ? c.id : c.ownerId;
}

/** The stable clock id to compare with the activation happening now. Source companions retain their own id on
 *  durations, while participation can make an owner's current turn count as that companion's turn. */
function durationClockId(d: Duration): CombatantId | null {
  if (d.kind === 'untilEndOfOwnerNextTurn' || d.kind === 'untilStartOfOwnerNextTurn' || d.kind === 'stance') return d.ownerId;
  if (d.kind === 'untilEndOfTargetNextTurn') return d.targetId;
  if ((d.kind === 'untilEvent' || d.kind === 'while' || d.kind === 'untilTrigger') && d.also) return durationClockId(d.also);
  return null;
}

function durationCurrentTurnId(ctx: Ctx, d: Duration): CombatantId | null {
  const ownerId = durationClockId(d);
  const owner = ownerId ? ctx.maybe(ownerId) : null;
  return owner?.companion?.sharedMovement && actsDuringTurn(ctx.s, owner, ctx.turnId()) ? owner.id : ctx.turnId();
}

// ── S7 (summon.conjuration / summon.spiritCompanion): conjurations that act ──

/** The cells a conjuration's aura covers (its own cells and every cell within the radius). */
export function conjurationAuraCells(cj: Conjuration): string[] {
  if (!cj.aura) return [];
  const out = new Set<string>();
  for (const k of cj.cells) {
    const c = parseKey(k);
    for (let dx = -cj.aura.radius; dx <= cj.aura.radius; dx++) for (let dy = -cj.aura.radius; dy <= cj.aura.radius; dy++) out.add(keyOf({ x: c.x + dx, y: c.y + dy }));
  }
  return [...out];
}

/** A conjuration ends — by its clock, its owner's dismissal, an attack at its threshold, a replacement, the
 *  encounter's end. Whatever creatures had while inside its aura ends with it. */
export function endConjuration(ctx: Ctx, cj: Conjuration, reason: string): void {
  if (!ctx.s.conjurations.some(x => x.id === cj.id)) return;
  ctx.s.conjurations = ctx.s.conjurations.filter(x => x.id !== cj.id);
  const owner = ctx.maybe(cj.ownerId);
  if (owner) for (const p of owner.powers) if (p.sustaining === cj.id) p.sustaining = null;
  ctx.invalidateTerrain();
  ctx.emit({ type: 'ConjurationEnded', conjurationId: cj.id, reason });
  // 0.8.353 (O-CONJ-D): the grabs it held end with it.
  releaseConjurationGrabs(ctx, cj);
  // 0.8.353 (T-WALLS2): a solid wall's sight half ends with it.
  endCompanionZones(ctx, cj, z => endZone(ctx, z, reason));
  if (cj.aura?.effects.whileInside?.length) checkContingentDurations(ctx);
}

/**
 * The owner moves its conjuration (the `MoveConjuration` command; "you can teleport your spirit companion to a
 * space adjacent to the target" — an effect with `who: 'companion'` while the spirit is up). The engine's own
 * pick lands beside the anchor the destination names, else toward the nearest enemy; a seat names the cell.
 */
export function relocateConjuration(ctx: Ctx, cj: Conjuration, to: Cell | null, opts: { squares: number; dest?: MoveDestination; anchor?: Combatant | null; cost: 'move' | 'free' | 'minor'; byId: CombatantId }): boolean {
  const t = ctx.terrain();
  const from = parseKey(cj.cells[0]);
  const owner = ctx.maybe(cj.ownerId);
  const free = (c: Cell): boolean => inBounds(t, c) && !isSolid(t, c) && !ctx.living().some(x => x.kind !== 'object' && footprintCells(x.pos, x.sizeCells).some(f => f.x === c.x && f.y === c.y))
    && !ctx.s.conjurations.some(x => x.id !== cj.id && x.cells.includes(keyOf(c)));
  let cell: Cell | null = null;
  if (to) {
    if (chebyshev(from, to) > opts.squares) { ctx.note(`${cj.label}: ${opts.squares} squares is as far as it moves`, 'warn'); return false; }
    if (!free(to)) { ctx.note(`${cj.label}: that square is not free`, 'warn'); return false; }
    cell = to;
  } else {
    const enemies = ctx.living().filter(c => owner && c.side !== owner.side && c.kind !== 'object');
    const anchor = opts.anchor ?? null;
    let best: Cell | null = null, bestScore = -Infinity;
    for (let dx = -opts.squares; dx <= opts.squares; dx++) for (let dy = -opts.squares; dy <= opts.squares; dy++) {
      const c = { x: from.x + dx, y: from.y + dy };
      if (!free(c) && !(dx === 0 && dy === 0)) continue;
      let score: number;
      if (anchor) {
        const d = Math.max(0, chebyshev(c, anchor.pos) - (anchor.sizeCells - 1));
        score = opts.dest === 'towardTarget' || opts.dest === 'towardCompanion' ? -d : d === 1 ? 0 : -10 - d;
      } else score = -enemies.reduce((m, e) => Math.min(m, chebyshev(c, e.pos)), 99);
      score -= chebyshev(from, c) * 0.01;
      if (score > bestScore) { bestScore = score; best = c; }
    }
    cell = best;
  }
  if (!cell || (cell.x === from.x && cell.y === from.y)) return false;
  const shift = { x: cell.x - from.x, y: cell.y - from.y };
  cj.cells = cj.cells.map(k => { const c = parseKey(k); return keyOf({ x: c.x + shift.x, y: c.y + shift.y }); });
  ctx.invalidateTerrain();
  ctx.emit({ type: 'ConjurationMoved', conjurationId: cj.id, byId: opts.byId, cells: [...cj.cells], cost: opts.cost });
  if (cj.aura?.effects.whileInside?.length) syncZoneOccupancy(ctx);
  return true;
}

/** S6 (stance.entry): every stance of the creature (or of one shape) ends — with its riders, its auras and its
 *  scoped triggers, all of which ride the stance clock. */
export function endStances(ctx: Ctx, c: Combatant, reason: ConditionEndReason, form?: 'stance' | 'rage' | 'aspect' | 'form'): void {
  for (const inst of [...c.conditions]) if (inst.kind === 'stance' && (!form || (inst.data?.form ?? 'stance') === form)) endCondition(ctx, c, inst.id, reason);
}

/**
 * S6 (zone.special / stance.aura): `ZoneEffects.whileInside` — what a creature HAS while it stands in a zone or an
 * aura. Applied here with a `while inZone` clock when the creature is inside and not yet carrying it; the clock
 * ends by `checkContingentDurations` when it is not. Called whenever a position, a zone or an aura changed.
 */
export function syncZoneOccupancy(ctx: Ctx): void {
  const carries = (c: Combatant, zoneId: string | null, auraOwnerId: string | null, auraId: string | null): boolean =>
    c.conditions.some(x => x.duration.kind === 'while' && x.duration.state === 'inZone'
      && (zoneId ? x.duration.zoneId === zoneId : x.duration.byId === auraOwnerId && x.duration.auraId === auraId));
  const carriesTagged = (c: Combatant, zoneId: string, tag: string): boolean =>
    c.conditions.some(x => x.duration.kind === 'while' && x.duration.state === 'inZone' && x.duration.zoneId === zoneId && x.duration.label === tag);
  const sideWord = (f: ZoneEffects['filter'], i: number): string => f === 'ally' || f === 'allyOrSelf' ? 'allies' : f === 'enemy' ? 'enemies' : f === 'self' ? 'you' : `side ${i + 2}`;
  const give =(c: Combatant, ownerId: CombatantId, effects: Effect[], label: string, dur: Duration, where: 'aura' | 'zone'): void => {
    for (const e of effects) {
      // The creature INSIDE is the subject whatever the effect's own default ("a +2 power bonus to AC while in
      // the aura" is a `modifier`, whose default subject is the actor — here the owner; the engine-rows stage
      // found the bonus landing on the owner instead of the ally inside).
      const timed = { ...e, ...('duration' in e ? { duration: dur } : {}), ...('who' in e || e.kind !== 'when' ? { who: 'target' as const } : {}) } as Effect;
      applyEffect(ctx, timed, { actorId: ownerId, targetId: c.id, label, where, attackKind: null });
    }
  };
  for (const z of ctx.s.zones) {
    // 0.8.351 (O-GRAMMAR-A item 2): a zone's second side (`sides` — Life and Death Struggle's allies, its enemies) holds its
    // own `whileInside` under its own filter; each side's state is carried apart (its clock's label names the side).
    const tables: Array<{ fx: ZoneEffects; tag: string }> = [{ fx: z.effects, tag: z.label }, ...(z.sides ?? []).map((fx, i) => ({ fx, tag: `${z.label} (${sideWord(fx.filters?.whileInside ?? fx.filter, i)})` }))];
    if (!tables.some(t => t.fx.whileInside?.length)) continue;
    const owner = ctx.maybe(z.ownerId);
    if (!owner) continue;
    for (const c of ctx.living()) {
      if (c.kind === 'object') continue;
      const cells = new Set(footprintCells(c.pos, c.sizeCells).map(keyOf));
      const inside = insideZone(z, cells, c);
      if (!inside) continue;
      for (const [i, t] of tables.entries()) {
        if (!t.fx.whileInside?.length || !zoneFilterMatches(t.fx, owner, c, 'whileInside')) continue;
        // Side 0 keeps the one-receipt-per-zone rule it always had; a second side's receipt is its own label.
        if (i === 0 ? carries(c, z.id, null, null) && !(z.sides?.length) || carriesTagged(c, z.id, t.tag) : carriesTagged(c, z.id, t.tag)) continue;
        give(c, z.ownerId, t.fx.whileInside, t.tag, { kind: 'while', state: 'inZone', subjectId: c.id, zoneId: z.id, label: t.tag }, 'zone');
      }
    }
  }
  for (const owner of ctx.living()) {
    for (const aura of owner.passives.auras) {
      if (!aura.effects.whileInside?.length || !auraActive(owner, aura)) continue;
      for (const c of ctx.living()) {
        if (c.kind === 'object') continue;
        const inside = auraReaches(ctx, owner, aura.radius, c);
        if (!inside || !zoneFilterMatches(aura.effects, owner, c, 'whileInside') || carries(c, null, owner.id, aura.id)) continue;
        give(c, owner.id, aura.effects.whileInside, aura.label, { kind: 'while', state: 'inZone', subjectId: c.id, byId: owner.id, auraId: aura.id, label: aura.label }, 'aura');
      }
    }
  }
  // S7: a conjuration's aura — the spirit companion's Spirit Boon ("Any ally adjacent to your spirit companion
  // gains…"): what a creature has while within its radius, on the same clock (keyed by the conjuration's id).
  for (const cj of ctx.s.conjurations) {
    if (!cj.aura?.effects.whileInside?.length) continue;
    const owner = ctx.maybe(cj.ownerId);
    if (!owner) continue;
    const ac = new Set(conjurationAuraCells(cj));
    for (const c of ctx.living()) {
      if (c.kind === 'object') continue;
      const cells = new Set(footprintCells(c.pos, c.sizeCells).map(keyOf));
      if (![...cells].some(k => ac.has(k)) || !zoneFilterMatches(cj.aura.effects, owner, c, 'whileInside') || carries(c, cj.id, null, null)) continue;
      give(c, cj.ownerId, cj.aura.effects.whileInside, cj.label, { kind: 'while', state: 'inZone', subjectId: c.id, zoneId: cj.id, label: cj.label }, 'aura');
    }
  }
  syncZoneGrants1206(ctx);
  checkContingentDurations(ctx);
}

// ── Healing ───────────────────────────────────────────────────────────────

/**
 * Actual ordinary temp-hp grants made by a power during this command, keyed
 * to the attack and recipient. The map is execution-local; its bound record
 * belongs to the serialized attack frame so pauses preserve provenance while
 * attack ids and binder restoration keep nested powers separate.
 */
const powerTempHpGrants = new WeakMap<Ctx, { attackId: string; grants: Record<CombatantId, number> }>();

/** Bind this execution context to the resolving attack's serialized grant provenance. A resumed or nested frame
 *  binds its own record before running, so cloned state does not lose a pre-attack grant. */
export function bindPowerTempHpGrants(ctx: Ctx, attackId: string | null, grants: Record<CombatantId, number>): () => void {
  const previous = powerTempHpGrants.get(ctx);
  if (attackId) powerTempHpGrants.set(ctx, { attackId, grants });
  else powerTempHpGrants.delete(ctx);
  return () => {
    if (previous) powerTempHpGrants.set(ctx, previous);
    else powerTempHpGrants.delete(ctx);
  };
}

function rememberPowerTempHp(ctx: Ctx, attackId: string, targetId: CombatantId, amount: number): void {
  const bound = powerTempHpGrants.get(ctx);
  if (!bound || bound.attackId !== attackId) return;
  bound.grants[targetId] = Math.max(bound.grants[targetId] ?? 0, amount);
}

function powerTempHpFor(ctx: Ctx, attackId: string | undefined, targetId: CombatantId): number {
  const bound = powerTempHpGrants.get(ctx);
  return attackId && bound?.attackId === attackId ? bound.grants[targetId] ?? 0 : 0;
}

/** True only for an effect structurally owned by this power, excluding weapon/item and trigger riders. */
function powerOwnsEffect(power: PowerDef, effect: Effect): boolean {
  const seen = new Set<object>();
  const contains = (value: unknown): boolean => {
    if (value === effect) return true;
    if (!value || typeof value !== 'object' || seen.has(value as object)) return false;
    seen.add(value as object);
    return Array.isArray(value)
      ? value.some(contains)
      : Object.values(value as Record<string, unknown>).some(contains);
  };
  return [power.before, power.hit, power.miss, power.effect, power.betweenAttacks, power.bothHit].some(contains);
}

export interface HealInput {
  amount?: number;
  dice?: string;
  surge?: boolean;
  tempHp?: number;
  /** Combine this grant with the same power's ordinary temp hp before keeping the higher (Battlerager Vigor). */
  stackTempHp?: boolean;
  /** Actual temporary hp granted by that power in this attack; supplied only by the effect dispatcher. */
  powerTempHp?: number;
  sourceId: CombatantId | null;
  label: string;
  allowUnconscious?: boolean;
  /** The healing power (Healer's Lore scopes to "cleric healing powers"). */
  power?: PowerDef | null;
  /** S3 (heal.surgeValue): the surge VALUE is healed but no surge leaves the sheet ("as if it had spent a
   *  healing surge", "equal to his or her healing surge value"). */
  noSurgeSpent?: boolean;
  /** S3 (heal.special): the surge is spent but nothing is restored ("you regain no hit points"). */
  noHitPoints?: boolean;
  /** pass69 (healing GAP-2/GAP-3): the surge is spent and the printed flat amount REPLACES its value —
   *  Potion of Healing, "Drink this potion and spend a healing surge. Instead of the hit points you would
   *  normally regain, you regain 10 hit points." Distinct from `noSurgeSpent` (the value is healed and no
   *  surge leaves the sheet) and from `noHitPoints` (the surge is spent for its own sake). */
  replacesSurgeValue?: boolean;
  /** S3 (heal.special): the whole amount lands as TEMPORARY hit points instead of hit points. */
  asTempHp?: boolean;
  /** S3 (fix stage): how many surge VALUES `surge` is worth ("as if it had spent two healing surges").
   *  Default 1; with `noSurgeSpent` no surge leaves the sheet however many values are healed. */
  surgeCount?: number;
  /** S3 (fix stage): a ceiling in surge values on what is restored ("up to twice your healing surge value"). */
  maxSurges?: number;
}

export function heal(ctx: Ctx, target: Combatant, input: HealInput): { healed: number; tempHpGain?: number; ok: boolean; reason?: string } {
  if (target.status.dead || isResolvingDeath(target)) return { healed: 0, ok: false, reason: `${target.name} is dead` };
  // pass69 (object targets): a thing is never healed. An object has hit points and no
  // biology — no surges, no second wind, no regeneration, and nothing a leader can do for
  // it. Say so in the feed rather than granting nothing in silence: the refusal is the
  // whole of the effect wherever a heal rider was aimed at one.
  if (target.kind === 'object') {
    const reason = `${target.name} is an object and cannot be healed`;
    ctx.note(reason, 'info');
    return { healed: 0, ok: false, reason };
  }
  if (has(target, 'petrified')) return { healed: 0, ok: false, reason: `${target.name} is petrified and cannot be healed` };
  let amount = input.amount ?? 0;
  let surgeSpent = false;
  // S3 (fix stage): "as if it had spent TWO healing surges" heals the value twice over.
  const surgeCount = Math.max(1, Math.floor(input.surgeCount ?? 1));
  // pass69 (companions; HotFK "Animal Companion", and the HotF Fey Beast Companion word
  // for word): "Your animal companion SHARES YOUR HEALING SURGE TOTAL. Whenever an effect
  // requires your animal companion to spend a healing surge, the surge is deducted from
  // your total." The creature's own sheet therefore has no surges at all, which made every
  // printed surge healing on it — a cleric's healing word, its own second wind value —
  // either refuse ("no healing surges left") or heal a quarter of the CREATURE's hit points
  // instead of the owner's surge value. The surge, and its value, are the owner's.
  const surgePayer = (target.companion?.sharedMovement === 'sentinel-animal' && target.ownerId
    ? ctx.maybe(target.ownerId) : null) ?? target;
  if (input.surge) {
    // 0.8.348 (D-LEADERS, Lend Health): the healer's surge value when it is higher (`lentSurgeValue`).
    const surgeValue = input.noSurgeSpent || !(forbids(surgePayer, 'spendSurges') || surgePayer.surges <= 0) ? lentSurgeValue(ctx, target, surgePayer, input.sourceId) : surgePayer.surgeValue;
    if (input.noSurgeSpent) {
      // "as if it had spent a healing surge": the value is healed, the surge stays on the sheet.
      amount += surgeValue * surgeCount;
    } else if (forbids(surgePayer, 'spendSurges')) {
      // 0.8.330 (Unfettered Hunger): "you cannot spend healing surges to regain hit points" — the surge is never
      // paid, so the heal that rides on it (and its extra dice) does not happen, exactly as with no surges left.
      const reason = `${surgePayer.name} ${RESTRICTION_LABELS.spendSurges}`;
      ctx.emit({ type: 'RestrictionRefused', combatantId: surgePayer.id, what: 'spendSurges', label: RESTRICTION_LABELS.spendSurges, act: input.label ? `healing from ${input.label}` : 'healing' });
      return { healed: 0, ok: false, reason };
    } else if (surgePayer.surges <= 0) {
      // Additional dice/flat healing on a leader heal is contingent on the
      // target actually paying the required surge. Do not roll or grant the
      // rider when that payment cannot happen.
      return { healed: 0, ok: false, reason: `${surgePayer.name} has no healing surges left` };
    } else {
      const spent = Math.min(surgeCount, surgePayer.surges);
      surgePayer.surges -= spent;
      surgeSpent = true;
      // pass69 (healing GAP-2): a printed card may replace the surge's value with its own flat number
      // (Potion of Healing: "Instead of the hit points you would normally regain, you regain 10 hit points").
      // The surge still leaves the sheet, and everything keyed on that still fires.
      if (!input.replacesSurgeValue) amount += surgeValue * spent;
      ctx.s.history.thisEncounter.surgesSpent += spent;
    }
  }
  if (input.dice) {
    const r = rollDice(ctx, input.dice, { label: input.label });
    ctx.emit({ type: 'RollMade', kind: 'heal', combatantId: input.sourceId, expr: input.dice, breakdown: r.breakdown, value: r.total, label: input.label, dice: r.dice });
    amount += r.total;
  }
  // 0.8.349 (D-ITEMS — Feybread Biscuit: "regain an extra 1 hit point whenever you spend a healing surge"): the recipient's
  // own bonus to a heal it paid a surge for.
  if (surgeSpent) {
    const extra = [...target.modifiers, ...conditionModifiers(target)].filter(m => m.applies === 'surgeHealing');
    const n = extra.reduce((s, m) => s + m.value, 0);
    if (n > 0) { amount += n; ctx.note(`${target.name} regains ${n} extra hit point${n === 1 ? '' : 's'} for the surge (${extra.map(m => m.source).join(', ')})`, 'good'); }
  }
  // Healing modifiers on the SOURCE (Healer's Lore: "+Wis to hit points
  // regained by a cleric healing power") evaluated against the power
  // (Appendix D #30): the predicate grammar reads `keyword`/`power.class`
  // off env.power, `self.*` as the healer, `target.*` as the healed.
  const src = input.sourceId ? ctx.maybe(input.sourceId) : null;
  if (src && amount > 0 && [...src.modifiers, ...conditionModifiers(src)].some(m => m.applies === 'healing')) {
    // Healer's Lore's printed trigger is narrower than its class/keyword
    // predicate can express: the recipient must actually spend a surge.
    // Evaluate against a temporary view that omits only that canonical
    // modifier; the combatant and encounter state remain untouched, and the
    // authoritative evaluator still stacks every other healing modifier.
    const healingSource = surgeSpent ? src : {
      ...src, modifiers: src.modifiers.filter(m => m.id !== "cf:Healer's Lore:healing"),
    };
    const evalCtx: EvalContext = { state: ctx.s, terrain: ctx.terrain(), attacker: healingSource, target, power: input.power ?? null, attackKind: null, weapon: healingSource.weapon, charging: false, isOpportunityAttack: false, ca: false, flanking: false };
    amount += evaluateModifiers('healing', evalCtx, undefined).total;
  }
  // S3 (heal.special): "the target cannot regain hit points (save ends)" — the heal restores nothing; a surge
  // is still spent and temporary hit points are unaffected (RC: temp hp are not healing).
  const blocked = has(target, 'noHealing');
  if (blocked && amount > 0) ctx.note(`${target.name} cannot regain hit points`, 'info');
  // S3 (fix stage): a ceiling written in surge values ("up to twice your healing surge value").
  if (input.maxSurges != null) amount = Math.min(amount, Math.floor(target.surgeValue * input.maxSurges));
  // "you regain no hit points" (the surge is spent for its own sake), and "as temporary hit points instead".
  let tempHpGain = input.tempHp ?? 0;
  if (input.asTempHp && amount > 0) { tempHpGain += amount; amount = 0; }
  if (input.noHitPoints || blocked) amount = 0;
  let healed = 0;
  if (amount > 0) {
    const from = target.hp < 0 ? 0 : target.hp;
    const to = Math.min(target.maxHp, from + amount);
    healed = to - from;
    target.hp = to;
  }
  if (tempHpGain > 0) {
    // Temporary hit points keep the higher value (RC). A feature that says
    // its grant is "plus any temporary hit points normally granted by the
    // power" forms one combined alternative; it does not add to older temp hp.
    if (input.stackTempHp) target.tempHp = Math.max(target.tempHp, tempHpGain + (input.powerTempHp ?? 0));
    else if (tempHpGain > target.tempHp) target.tempHp = tempHpGain;
    ctx.emit({ type: 'TempHpGranted', targetId: target.id, amount: tempHpGain, tempAfter: target.tempHp, label: input.label });
  }
  if (amount > 0 || surgeSpent || (input.noHitPoints && input.surge)) {
    ctx.emit({ type: 'Healed', targetId: target.id, sourceId: input.sourceId, amount: healed, surgeSpent, ...(tempHpGain > 0 ? { tempHp: tempHpGain } : {}), hpAfter: target.hp, label: input.label });
    // 0.8.340 (Battle Inspiration — "When you heal an ally with your inspiring word"): the HEALER's event, with the power
    // that healed (`powerName`), for a feature on the healer about the ally it healed (`triggeringAlly`).
    if (input.sourceId && input.sourceId !== target.id) {
      const healer = ctx.maybe(input.sourceId);
      if (healer && healer.side === target.side && healer.kind !== 'object') {
        fireTriggers(ctx, { when: 'healedAlly', subjectId: healer.id, otherId: target.id, powerName: input.label, phase: 'reaction' });
      }
    }
  }
  if (target.status.dying && target.hp > 0) wakeUp(ctx, target, 'healed');
  if (surgeSpent) {
    onSurgeSpent(ctx, target);
    // S8b (heal.special): "When you spend a healing surge, …" — the feature vocabulary's surge event, whatever spent it.
    fireTriggers(ctx, { when: 'spentHealingSurge', subjectId: target.id, otherId: input.sourceId ?? null, effectSourceId: input.sourceId ?? null, phase: 'reaction', ...(input.label ? { effectLabel: input.label } : {}) });
    // SB1: "This stance ends when you spend a healing surge" — the clock's event.
    fireDurationEvent(ctx, { event: 'spendsSurge', id: target.id });
  }
  return { healed, ...(tempHpGain > 0 ? { tempHpGain } : {}), ok: true };
}

/** Appendix D #8: auras/zones with `onSurge` react to a creature inside
 *  spending a healing surge ("each enemy that spends a healing surge within
 *  the aura is weakened"). */
export function onSurgeSpent(ctx: Ctx, target: Combatant): void {
  const cells = new Set(footprintCells(target.pos, target.sizeCells).map(keyOf));
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner || !z.effects.onSurge?.length || !insideZone(z, cells, target) || !zoneFilterMatches(z.effects, owner, target, 'onSurge')) continue;
    ctx.emit({ type: 'ZoneTicked', zoneId: z.id, combatantId: target.id, when: 'surge' });
    applyZoneEffects(ctx, z.ownerId, z.effects.onSurge, target, z.label, 'zone');
  }
  for (const owner of ctx.living()) {
    if (owner.id === target.id) continue;
    for (const aura of owner.passives.auras) {
      if (!aura.effects.onSurge?.length || !auraActive(owner, aura)) continue;
      const ac = auraCellsOf(owner, aura.radius);
      if (![...cells].some(k => ac.has(k)) || !zoneFilterMatches(aura.effects, owner, target, 'onSurge')) continue;
      ctx.emit({ type: 'AuraTicked', ownerId: owner.id, auraId: aura.id, combatantId: target.id, when: 'surge' });
      applyZoneEffects(ctx, owner.id, aura.effects.onSurge, target, aura.label, 'aura');
    }
  }
}

// ── Conditions ────────────────────────────────────────────────────────────

export interface AddConditionOpts {
  sourceId: CombatantId | null;
  sourceLabel?: string;
  data?: ConditionData;
  attackId?: string;
  /** 0.8.359: this condition already stands in for another (`conditionSwapBy`) — it is not swapped again. */
  swapped?: boolean;
}

/** Apply a condition with the stacking rule; emits ConditionApplied (and
 *  handles prone-while-flying = fall). Returns the surviving instance. */
export function addCondition(ctx: Ctx, target: Combatant, kind: ConditionKind, duration: Duration | DurationShorthand, opts: AddConditionOpts): EffectInstanceId | null {
  if (target.status.dead || target.status.removed) return null;
  // pass69 (object targets): no condition lands on a thing. A ward stone cannot be dazed,
  // knocked prone, marked, slowed or set on fire with ongoing damage — RC puts conditions
  // on creatures, and a rider that reaches an object because a basic attack was aimed at it
  // says so in the feed rather than stamping a status a turn clock will never tick off.
  if (target.kind === 'object') {
    ctx.note(`${target.name} is an object: ${CONDITION_LABELS[kind]?.toLowerCase() ?? kind} does not apply to it`, 'info');
    return null;
  }
  // 0.8.359 (Overwhelming Impact): "…and that attack would slow the enemy, you can instead daze the enemy for the same
  // duration" — the attacker's standing swap is read before the condition lands; the other one lands on the same clock.
  if (opts.attackId && opts.sourceId && opts.sourceId !== target.id && !opts.swapped) {
    const swap = conditionSwapBy(ctx, target, kind, opts.sourceId, opts.attackId);
    if (swap) {
      ctx.note(`${swap.label}: ${target.name} is ${(CONDITION_LABELS[swap.to] ?? swap.to).toLowerCase()} instead of ${(CONDITION_LABELS[kind] ?? kind).toLowerCase()}, for the same duration`, 'info');
      return addCondition(ctx, target, swap.to, duration, { ...opts, swapped: true });
    }
  }
  const keywords=opts.data?.keywords??[...ctx.activeEffectKeywords];
  if(kind!=='ongoing'&&immuneToNonDamage(target,keywords)){
    ctx.note(`${target.name} is immune to the non-damaging effect`, 'info');return null;
  }
  if(kind==='ongoing'){
    const damageTypes=(opts.data?.damageType??'').toLowerCase().split(/\s+and\s+|\s*,\s*/).filter(Boolean);
    const immunities=[...target.passives.immune,...target.conditions.filter(x=>x.kind==='immune').map(x=>x.data?.damageType??'all')].map(x=>x.toLowerCase());
    if(immunities.includes('all')||damageTypes.length>0&&damageTypes.every(t=>immunities.includes(t)))return null;
  }
  if(keywords.length)opts={...opts,data:{...opts.data,keywords:[...keywords]}};
  // S6 (condition.markMulti): "you cannot be slowed until the end of your next turn" — the condition is refused.
  if (immuneToCondition(target, kind)) {
    ctx.note(`${target.name} cannot be ${CONDITION_LABELS[kind].toLowerCase()} right now`, 'info');
    return null;
  }
  // SC1 (schema 16, the dwarf's Stand Your Ground): "when an attack would knock you prone, you can make a saving
  // throw to avoid falling prone" — a plain save (10 or better with the creature's save bonuses) before an
  // ATTACK'S prone lands; a fall, a hazard or the creature's own drop is not an attack.
  if (kind === 'prone' && opts.attackId && opts.sourceId && opts.sourceId !== target.id && traitActive(target, 'saveVsProne') && !has(target, 'prone')) {
    const natural = ctx.die(20);
    let bonus = target.saveBonus;
    for (const m of target.modifiers) if (m.applies === 'save' && m.predicate.kind === 'always') bonus += m.value;
    const total = natural + bonus;
    const success = total >= 10;
    ctx.emit({ type: 'SaveRolled', combatantId: target.id, effectId: `prone-save:${opts.attackId}`, kind: 'prone', natural, total, success, label: `${opts.sourceLabel ?? 'the attack'} (Stand Your Ground)` });
    if (success) { ctx.note(`${target.name} keeps its feet (Stand Your Ground: ${total})`, 'info'); return null; }
  }
  // 0.8.351 (O-FLIGHT-B — Buoyancy of Thought): "you are not knocked prone by the triggering attack" (flightB1105.ts).
  // 0.8.353 (O-FLIGHT-C): a seat that would be asked gets the window where the flow can wait (engine/fallWindow1106.ts) —
  // the prone waits on the answer.
  if (kind === 'prone' && opts.attackId && opts.sourceId && opts.sourceId !== target.id && !proneGuardDeclined(target.id)
    && (askProneGuard(ctx, target, duration, opts) || fallGuardVsProne(ctx, target))) return null;
  const actorId = opts.sourceId ?? target.id;
  const dur = expandDuration(duration, { actorId: turnOwnerId(ctx, actorId), targetId: target.id, round: ctx.s.round, ...(opts.attackId ? { attackId: opts.attackId } : {}), ...(ctx.activePowerTargetId ? { powerTargetId: ctx.activePowerTargetId } : {}), ...usingPower(ctx) });
  // S6: a rider on the bare stance clock rides the stance entered beside it — the owner's newest — so a stance and
  // a rage on the same creature end their own riders and not each other's.
  if (dur.kind === 'stance' && !dur.form && kind !== 'stance') {
    const owner = ctx.maybe(dur.ownerId);
    const newest = owner ? [...owner.conditions].reverse().find(x => x.kind === 'stance') : null;
    // With no stance on the owner (a hand-applied rider) it rides the plain stance shape, never a later rage or
    // form of another shape (the third review's finding).
    dur.form = newest?.data?.form ?? 'stance';
  }
  // 0.8.351 (O-WEAPONS — Master's Blade): while the owner may hold two stances, the rider rides its own stance only.
  if (dur.kind === 'stance' && kind !== 'stance') {
    const sid = riderStanceId(ctx.maybe(dur.ownerId), dur.form ?? 'stance');
    if (sid) dur.stanceId = sid;
  }
  const id = ctx.nextId('fx');
  const res = applyCondition(target, {
    id, kind, sourceId: opts.sourceId, ...(opts.sourceLabel ? { sourceLabel: opts.sourceLabel } : {}),
    duration: dur, ...(opts.data ? { data: opts.data } : {}),
    appliedRound: ctx.s.round, armed: startsArmed(dur, durationCurrentTurnId(ctx, dur)),
  });
  if (res.absorbed) {
    ctx.emit({ type: 'ConditionApplied', targetId: target.id, effectId: res.instance.id, kind, sourceId: opts.sourceId, duration: res.instance.duration, label: CONDITION_LABELS[kind], ...(opts.attackId ? { attackId: opts.attackId } : {}), superseded: id });
    return res.instance.id;
  }
  ctx.emit({ type: 'ConditionApplied', targetId: target.id, effectId: id, kind, sourceId: opts.sourceId, duration: dur, label: opts.sourceLabel ? `${CONDITION_LABELS[kind]} (${opts.sourceLabel})` : CONDITION_LABELS[kind], ...(opts.attackId ? { attackId: opts.attackId } : {}), superseded: res.superseded });
  // 0.8.317 (round 2): a creature ALOFT (altitude.ts) knocked prone, stunned or knocked out falls its altitude unless
  // it hovers; the older rule below keeps its 1d10 for a flyer that is not up in the air.
  if ((kind === 'prone' || kind === 'stunned' || kind === 'unconscious' || kind === 'petrified') && altitudeOf(target) > 0) {
    helplessInTheAir(ctx, target, kind);
  }
  // 0.8.351 (O-FLIGHT): "cannot fly" / "loses its fly speed" on a creature up in the air — nothing holds it up, it falls
  // now, the whole way (its wings no longer work).
  if (kind === 'restricted' && opts.data?.forbids?.includes('fly') && altitudeOf(target) > 0 && !canStayAloft(target)) {
    fallFromAltitude(ctx, target, 'it can no longer fly');
  }
  // 0.8.348 (F-ALT): the pre-altitude rule — a creature flying (a fly-mode move, a granted fly speed) knocked prone fell
  // its ground elevation, at least 1d10 — is gone. Height is `altitude` now; a flier on the floor (altitude 0) has
  // nowhere to fall and is simply prone (RC p.210: it falls the distance it is up, 0 here).
  // 0.8.325 (the Phase 3 grab pass's open case): a DOMINATED grabber lets go too — RC Grabbed ends the condition "if
  // the grabber is subjected to an effect that prevents it from taking actions", and RC Dominated: the creature
  // "can't take actions voluntarily". (Dazed keeps the grab: the engine's pinned reading of the Compendium.)
  if (kind === 'unconscious' || kind === 'stunned' || kind === 'petrified' || kind === 'dying' || kind === 'dominated') {
    releaseGrabsOf(ctx, target, 'grabber cannot act');
  }
  // pass69 (conditions GAP-1) — RC p.229, Dazed: "The creature can take either a standard action, a move action,
  // or a minor action ON ITS TURN." When the daze lands DURING that turn (a monster's immediate reaction, an
  // opportunity rider), the REMAINDER of the turn has to shrink to what is left of that one action — `startTurn`
  // writes the dazed budget once and never re-reads the condition. `canPayAction` refuses the payment either way;
  // this is what makes the budget the client's action bar reads tell the same story.
  if ((kind === 'dazed' || kind === 'dominated') && actsDuringTurn(ctx.s, target, ctx.turnId())) {
    target.actions.move = 0;
    target.actions.minor = 0;
    // 0.8.362 (E2): a revenant dropping on its own turn keeps what Death's Quickening / Ghostly Vitality add.
    // 0.8.363 (E, IAPhojSU): counted per feat.
    const extra = consciousDyingExtraActions(target);
    target.actions.move = extra.move;
    target.actions.minor = extra.minor;
    const taken = target.history.actionsTakenThisTurn ?? 0;
    const allowed = 1 + extra.total + (target.history.extraActionsThisTurn ?? 0);
    if (taken >= allowed) target.actions.standard = 0;
  }
  if (kind === 'unconscious' || kind === 'petrified') {
    endMarksBy(ctx, target, 'marker down');
    if (kind === 'unconscious' && !has(target, 'prone')) addCondition(ctx, target, 'prone', 'permanent', { sourceId: opts.sourceId, sourceLabel: 'unconscious' });
    // S6 (stance.entry): a stance ends when its owner falls unconscious (RC); "until you fall unconscious".
    endStances(ctx, target, 'sourceDown');
    fireDurationEvent(ctx, { event: 'unconscious', id: target.id });
  }
  // S2b: "when you are knocked prone", "whenever you become slowed, immobilized, or restrained" — any condition, any clock.
  fireTriggers(ctx, { when: 'conditionApplied', subjectId: target.id, otherId: opts.sourceId ?? null, effectId: id, conditionKind: kind, effectSourceId: opts.sourceId ?? null, attackId: opts.attackId, phase: 'reaction' });
  if (dur.kind === 'saveEnds') fireTriggers(ctx, { when: 'saveEndsApplied', subjectId: target.id, otherId: opts.sourceId ?? null, effectId: id, conditionKind: kind, effectSourceId: opts.sourceId ?? null, attackId: opts.attackId, phase: 'reaction' });
  return id;
}

/**
 * S4 (resource.usage): give one use back. What is given back is exactly what was taken — a power that
 * counts uses gets a use, a power that simply expends stops being expended — so a refund can never hand
 * out more than the card ever had.
 */
export function refundUse(ctx: Ctx, c: Combatant, inst: PowerInstance, label: string): void {
  if (inst.usesLeft != null && inst.def.usage.kind !== 'consumable') inst.usesLeft += 1;
  const was = inst.expended;
  inst.expended = false;
  if (!was && inst.usesLeft == null) return;
  ctx.emit({ type: 'PowerRecharged', combatantId: c.id, powerId: inst.def.id, powerName: inst.def.name, reason: 'notExpended' });
  ctx.note(`${inst.def.name} is not expended (${label})`, 'good');
}

/**
 * S4 (resource.actionEconomy): "Once per round until the end of the encounter, you can take a minor action
 * to restore 10 hit points to one ally within 2 squares of you." — a cost the subject MAY pay is not
 * something that happens now: it is a TEMPORARY power on the subject's bar, with the printed action cost,
 * the once-per-round budget and the effects paying it buys. The existing `UsePower` executes it; the clock
 * the sentence names is a condition, and when that condition ends the card leaves the bar.
 */
/**
 * 0.8.309 — an action GRANTED TO ANOTHER CREATURE and taken NOW: "As a free action, each ally within 10 squares
 * of you can shift … and then spend a healing surge" (Inspiring Charge), "Each target can charge an enemy as a
 * free action" (Spirit of the Ram), "an ally within 5 squares of you can shift 3 squares and make a basic attack
 * against the target" (Victorious Smite). 110 prod powers print one.
 *
 * The permission is the granted creature's, so its OWN controller decides, and the body runs with that creature
 * as the actor while the power's target stays bound (so "against the target" still names the enemy the granter
 * hit). The seat may decline — these are all "can", and a wasted shift or a wasted surge is exactly what the
 * reports about auto-taken movement complained of.
 *
 * Subjects are offered ONE AT A TIME: the window a seat gets carries the remaining creatures on the effect
 * itself (`only`), so answering it resumes the queue. `taken` is how an answered branch says "run it, do not ask
 * again" — the same shape the granted-basic chooser uses, said in data instead of in the environment, because a
 * branch's continuation shares the environment with the branch.
 */
function grantNow(ctx: Ctx, e: Extract<Effect, { kind: 'grantedAction' }>, env: EffectEnv, label: string, actor: Combatant): EffectPause | null {
  const queue = e.only
    ? e.only.map(id => ctx.maybe(id)).filter((c): c is Combatant => !!c)
    : resolveWho(ctx, e.who ?? 'target', env);
  for (let i = 0; i < queue.length; i++) {
    const subject = queue[i];
    if (subject.status.dead || !canAct(subject)) continue;
    const rest = queue.slice(i + 1).map(c => c.id);
    // 0.8.353 (T-ALLYSHIFT): the body is a move another creature's power grants (`grantedFrom`) — the engine's own square for
    // it, when nobody is asked, is a sensible one (closing on the target when the body attacks after it).
    const run = (): EffectPause | null => applyEffects(ctx, e.effects, { ...env, actorId: subject.id, chosenId: null, chosenOption: undefined,
      ...(subject.id !== actor.id ? { grantedFrom: actor.id, grantSetsUpAttack: e.effects.some(x => x.kind === 'usePower' || x.kind === 'charge') } : {}) });
    if (e.taken) {
      const pause = run();
      if (pause) return pause;
      continue;
    }
    // The chooser gate every seat-facing window in this engine uses: at a table the seat is always asked; in a
    // solo delve only when reactions are not automated. The decider is the creature's CONTROLLER — a companion's
    // grant belongs to its owner.
    const decider = subject.ownerId ? (ctx.maybe(subject.ownerId) ?? subject) : subject;
    const ask = isPlayerControlled(decider)
      && (ctx.s.options.mode === 'table' || !ctx.s.options.autoPlayerReactions)
      && !!env.pausable;
    if (!ask) {
      if (!brainTakesGrant(ctx, subject, e)) { ctx.note(`${subject.name} does not take ${label}`, 'info'); continue; }
      const pause = run();
      if (pause) return pause;
      continue;
    }
    const cont: Effect[] = rest.length ? [{ ...e, only: rest, taken: false }] : [];
    const branches = [
      { label: `Take it`, then: [{ ...e, only: [subject.id], taken: true } as Effect, ...cont] },
      { label: `Decline`, then: cont },
    ];
    const choose: Effect = { kind: 'choose', who: 'self', then: [], options: branches };
    const id = ctx.nextId('dc');
    const pending: PendingEffect = {
      effect: choose, actorId: actor.id, targetId: env.targetId ?? null,
      ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}),
      ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}),
      where: env.where ?? 'effect', pausable: true,
      ...(env.attackTargetIds ? { attackTargetIds: [...env.attackTargetIds] } : {}),
      ...(env.powerTargetIds ? { powerTargetIds: [...env.powerTargetIds] } : {}),
    };
    const decision: Decision = {
      id, kind: 'chooseEffect', forId: decider.id,
      reason: `${label}: ${subject.name} may ${e.action && e.action !== 'none' ? `spend a ${e.action} action to ` : ''}take this`,
      options: branches.map((o, k) => ({ key: String(k), label: o.label })),
      ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}),
      defaultChoice: 'first', pending,
    };
    ctx.s.pendingDecisions.push(decision);
    ctx.emit({ type: 'DecisionOpened', decision });
    return { decisionId: id };
  }
  return null;
}

/**
 * 0.8.309: whether an unattended creature takes a granted action. It is free, so the default is yes — but a body
 * that SPENDS A HEALING SURGE is a resource, and a creature near full hit points would be throwing one away
 * (Inspiring Charge hands one to every ally within 10 squares, most of them unhurt). RC: a surge heals a quarter
 * of your maximum, so there is nothing to gain above three quarters.
 */
function brainTakesGrant(ctx: Ctx, subject: Combatant, e: Extract<Effect, { kind: 'grantedAction' }>): boolean {
  const spendsSurge = e.effects.some(x => x.kind === 'heal' && x.surge && !x.noSurgeSpent);
  if (!spendsSurge) return true;
  if (subject.surges <= 0) return false;
  return subject.hp <= subject.maxHp * 0.75;
}

/** 0.8.330 (Wizard's Fury): the subject's own card a named grant means — the exact name, else the name before a trailing
 *  parenthetical ("Magic Missile (Pre-Errata)", the Pre-Errata Classics pack's 2008 card that the builder's prerequisite
 *  accepts by name inclusion), else a card whose name contains it. Granted copies and the granting card are skipped. */
export function grantedPowerSource(bar: readonly PowerDef[], wanted: string, except?: PowerId | null): PowerDef | null {
  const w = wanted.trim().toLowerCase();
  const cards = bar.filter(d => !d.granted && d.id !== except);
  const bare = (n: string): string => n.trim().toLowerCase().replace(/\s*\([^)]*\)\s*$/, '');
  return cards.find(d => d.name.trim().toLowerCase() === w)
    ?? cards.find(d => bare(d.name) === w)
    ?? cards.find(d => d.name.toLowerCase().includes(w))
    ?? null;
}

/** 0.8.330: why a named grant (`grantedAction.power`) cannot be honoured on this bar — no such card, or a card that
 *  answers a trigger of its own ("you can use your mind spike power as a free action": the use still waits for mind
 *  spike's trigger, and a button that skips it would be wrong). Null when the grant can be made. */
export function namedGrantGap(bar: readonly PowerDef[], wanted: string, except?: PowerId | null): string | null {
  const source = grantedPowerSource(bar, wanted, except);
  if (!source) return `no ${wanted} power on the bar`;
  if (source.trigger) return `${source.name} answers a trigger of its own; using it at another action is not automated`;
  return null;
}

function grantAction(ctx: Ctx, subject: Combatant, e: Extract<Effect, { kind: 'grantedAction' }>, env: EffectEnv, label: string): void {
  const id = ctx.nextId('gp');
  // 0.8.330 (Wizard's Fury): a permission to use one of the subject's own powers at another cost — a copy of that card
  // on the bar (its targets, attack, hit and miss lines) at this grant's action, at will within the grant's budget.
  if (e.power) {
    const bar = subject.powers.map(p => p.def);
    const gap = namedGrantGap(bar, e.power, env.powerId ?? null);
    const source = gap ? null : grantedPowerSource(bar, e.power, env.powerId ?? null);
    if (!source) {
      ctx.emit({ type: 'NotAutomated', combatantId: subject.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: ${subject.name} — ${gap ?? `no ${e.power} power on the bar`}`, where: env.where ?? 'effect' });
      return;
    }
    const { trigger: _t, usage: _u, oncePerRound: _r, oncePerTurn: _o, variantGroup: _v, ...card } = source;
    void _t; void _u; void _r; void _o; void _v;
    const copy: PowerDef = {
      ...card, id, name: `${source.name} (${label})`, granted: true,
      action: e.action === 'none' ? 'none' : e.action ?? source.action,
      usage: { kind: 'atWill' },
      ...(e.oncePerRound ? { oncePerRound: true } : {}),
      ...(e.oncePerTurn ? { oncePerTurn: true } : {}),
    };
    const condId = addCondition(ctx, subject, 'custom', e.duration ?? 'thisTurn', {
      sourceId: env.actorId, sourceLabel: label,
      data: { text: label, grantedPowerId: id },
    });
    subject.powers.push({ def: copy, expended: false, ...(condId ? { grantedBy: condId } : {}), sustaining: null });
    ctx.note(`${subject.name} can ${copy.action === 'none' ? 'use' : `spend a ${copy.action} action to use`} ${source.name}${e.oncePerTurn ? ' once per turn' : e.oncePerRound ? ' once per round' : ''} (${label})`, 'good');
    return;
  }
  // 0.8.330 (lane pn-wrong-auto-2): a body that names THE TARGET ("deal 10 cold damage to the target", "pull the target 2
  // squares", "teleport the target to a square adjacent to you") acts on the creature the granting power targeted — the
  // grant is laid where that creature is known (a hit, the Effect line of a targeted use, a trigger's counterpart), so it
  // is bound to the card here (`PowerDef.boundTargetId`). The card used to target its USER: a seat presses a personal
  // card for itself, and "the target" was the user — the warlock took its own 10 cold damage. With no creature to bind,
  // nothing is granted and the log says why. A target that IS the subject (Echoing Steps: "the target can teleport 1
  // square as a minor action", handed to that ally) needs no binding.
  let bound: Combatant | null = null;
  // A PERSONAL card's "target" is its user (Meditative Solace: "once per round you can use a minor action to make a saving
  // throw"), pressed with or without naming itself.
  const personal = env.power?.area.kind === 'personal';
  if (grantNamesTarget(e.effects) && !(personal && (!env.targetId || env.targetId === env.actorId))) {
    const t = env.targetId ? ctx.maybe(env.targetId) : null;
    if (!t || t.status.dead || t.status.removed) {
      ctx.emit({ type: 'NotAutomated', combatantId: subject.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: ${subject.name} is not given the action — the creature "the target" names is not known here`, where: env.where ?? 'effect' });
      return;
    }
    if (t.id !== subject.id) bound = t;
  }
  const def: PowerDef = {
    id, name: bound ? `${label} (${bound.name})` : label, granted: true,
    ...(bound ? { boundTargetId: bound.id } : {}),
    action: e.action === 'none' ? 'none' : e.action ?? 'free',
    // 0.8.331 (Restorative Infusion's transfer): a grant printed for one use is an encounter use, spent when pressed.
    usage: e.pool ? { kind: 'encounter', pool: e.pool } : e.once ? { kind: 'encounter' } : { kind: 'atWill' },
    ...(e.pool && (e.points ?? 1) !== 1 ? { poolCost: e.points } : {}),
    keywords: [], kind: 'utility',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    hit: [], miss: [], effect: e.effects,
    ...(e.oncePerRound ? { oncePerRound: true } : {}),
    // 0.8.330 (Lure of Gibbeth: "once during your turn").
    ...(e.oncePerTurn ? { oncePerTurn: true } : {}),
    ...(env.powerName ? { text: { effect: env.powerName } } : {}),
    // 0.8.331: the state the permission waits on, judged at use (`requirementPredicate`).
    ...(e.requires ? { requires: e.requires } : {}),
  };
  // 0.8.330 (Spiked Shackles: "Until the target is no longer grabbed, you can slide the target 1 square"): a clock that is
  // the TARGET's state, held to the user's card — bound to the target here, as `grantTrigger` binds its repeats.
  let clockOf: Duration | DurationShorthand = e.duration ?? 'thisTurn';
  if (typeof clockOf === 'object' && clockOf.kind === 'while' && !('subjectId' in clockOf) && clockOf.who === 'target') {
    if (!env.targetId) {
      ctx.emit({ type: 'NotAutomated', combatantId: subject.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: a permission held to the target's state, with no target`, where: env.where ?? 'effect' });
      return;
    }
    clockOf = { kind: 'while', state: clockOf.state, subjectId: env.targetId, byId: env.actorId, ...(clockOf.label ? { label: clockOf.label } : {}) };
  }
  const condId = addCondition(ctx, subject, 'custom', clockOf, {
    sourceId: env.actorId, sourceLabel: label,
    data: { text: label, grantedPowerId: id },
  });
  subject.powers.push({ def, expended: false, ...(condId ? { grantedBy: condId } : {}), sustaining: null });
  ctx.note(`${subject.name} can ${def.action === 'none' ? 'use' : `spend a ${def.action} action to use`} ${label}${bound ? ` on ${bound.name}` : ''}`, 'good');
}

/** 0.8.330 (lane pn-wrong-auto-2): who-words that name the granting power's target, or a place measured from it. */
const TARGET_WHO = /^(?:target|eachTarget|eachEnemyAdjacentToTarget|eachCreatureAdjacentToTarget|targetAlliesAdjacent|.*OfTarget|.*OfSelfOrTarget)$/;
/** Kinds whose subject is the target when the compiled effect names none (`resolveWho`'s default). A `usePower` with no
 *  `who` ("you can make a melee basic attack") names no creature — the seat aims it — so it binds nothing. */
const TARGET_DEFAULT_KINDS = new Set<Effect['kind']>(['damage', 'condition', 'ongoing', 'forcedMove', 'mark', 'grab', 'knockProne', 'drop', 'vulnerable', 'attackPenalty', 'grantCA', 'saveGroup']);
/** 0.8.330: does a granted body act on "the target" (or measure from it)? See `grantAction`. */
export function grantNamesTarget(effects: readonly Effect[]): boolean {
  let found = false;
  const walk = (list: readonly Effect[] | undefined): void => {
    for (const e of list ?? []) {
      if (found) return;
      const who = (e as { who?: string }).who;
      const dest = (e as { destination?: string }).destination;
      if (who != null ? TARGET_WHO.test(who) : TARGET_DEFAULT_KINDS.has(e.kind)) { found = true; return; }
      if (e.kind === 'usePower' && (e.by === 'target' || (e.by && TARGET_WHO.test(e.by)))) { found = true; return; }
      if (dest && /Target$|^within\d+OfTarget$/.test(dest)) { found = true; return; }
      const nested = e as { then?: Effect[]; else?: Effect[]; effects?: Effect[]; options?: Array<{ then: Effect[] }> };
      walk(nested.then); walk(nested.else); if (Array.isArray(nested.effects)) walk(nested.effects);
      for (const o of nested.options ?? []) walk(o.then);
    }
  };
  walk(effects);
  return found;
}

/** MM2 216: aftereffects follow all saves in a simultaneous saving-throw batch. */
export function withSavingThrowBatch(ctx:Ctx,targetId:CombatantId,run:()=>void):void {
  if(ctx.savingAftereffects.has(targetId)){run();return;}
  const queue:Array<{effects:Effect[];actorId:CombatantId;targetId:CombatantId;keywords?:string[]}>=[];
  ctx.savingAftereffects.set(targetId,queue);
  try {run();} finally {ctx.savingAftereffects.delete(targetId);}
  for(const pending of queue) applyEffects(ctx,pending.effects,{actorId:pending.actorId,targetId:pending.targetId,keywords:pending.keywords,label:'aftereffect',where:'effect'});
}

export function endCondition(ctx: Ctx, target: Combatant, id: EffectInstanceId, reason: Parameters<typeof emitConditionEnded>[3]): boolean {
  const inst = removeCondition(target, id);
  if (!inst) return false;
  emitConditionEnded(ctx, target, inst.kind, reason, id);
  // S4 (resource.actionEconomy): the clock that kept a granted power on the bar has run out.
  if (inst.data?.grantedPowerId) {
    const gone = target.powers.filter(p => p.grantedBy === id);
    target.powers = target.powers.filter(p => p.grantedBy !== id);
    for (const g of gone) ctx.note(`${g.def.name} is no longer available to ${target.name}`, 'info');
  }
  if (inst.kind === 'stance') {
    // 0.8.331 (tkcI0L0puFQabJEx7g7t #1): only the aura of THIS stance comes down — a stance ending had taken
    // every stance's aura with it, a beast form's included. An aura no remaining stance claims goes, as before.
    target.passives.auras = target.passives.auras.filter(a => !a.id.startsWith('stance:') || target.conditions.some(x => x.kind === 'stance' && a.id === `stance:${x.sourceLabel ?? ''}`));
    // S6: the riders, the scoped triggers and the auras of the stance ride its clock and end with it.
    // Only the riders of THIS stance's shape (a rider with no shape rode whatever ended).
    const form = inst.data?.form ?? 'stance';
    const rides = (d: Duration): boolean => d.kind === 'stance' && d.ownerId === target.id && (!d.form || d.form === form) && (!d.stanceId || d.stanceId === inst.id);
    for (const other of [...target.conditions]) if (other.kind !== 'stance' && rides(other.duration)) endCondition(ctx, target, other.id, 'stanceEnded');
    for (const z of [...ctx.s.zones]) if (z.ownerId === target.id && rides(z.duration)) endZone(ctx, z, 'stanceEnded');
    ctx.emit({ type: 'StanceEnded', combatantId: target.id, label: inst.sourceLabel ?? 'stance', reason, ...(form !== 'stance' ? { form } : {}) });
    syncZoneOccupancy(ctx);
  }
  // S6 (stance.aura): the clock that kept an aura up ran out.
  if (inst.data?.auraId) {
    const aura = target.passives.auras.find(a => a.id === inst.data?.auraId);
    target.passives.auras = target.passives.auras.filter(a => a.id !== inst.data?.auraId);
    if (aura) { ctx.emit({ type: 'AuraEnded', ownerId: target.id, auraId: aura.id, label: aura.label, reason }); syncZoneOccupancy(ctx); }
  }
  if (inst.kind === 'marked' && target.marks.effectId === id) {
    const by = target.marks.markedBy;
    target.marks = { markedBy: null, feature: null, effectId: null };
    if (by) ctx.emit({ type: 'MarkEnded', targetId: target.id, byId: by, reason });
  }
  if (inst.kind === 'grabbed' && inst.sourceId) {
    const g = ctx.maybe(inst.sourceId);
    if (g) g.status.grabbing = g.status.grabbing.filter(x => x !== target.id);
  }
  // 0.8.317 (round 2): what held a creature up has ended — a printed soft landing brings it down unhurt now;
  // otherwise it falls at the end of its turn (altitude.ts).
  if ((inst.kind === 'hover' || inst.kind === 'flying') && reason !== 'superseded') supportEnded(ctx, target, !!inst.data?.softLanding);
  const after=inst.duration.aftereffect;
  const group=inst.duration.kind==='saveEnds'?inst.duration.saveGroupId:undefined;
  const groupRemains=group && target.conditions.some(x=>x.duration.kind==='saveEnds'&&x.duration.saveGroupId===group);
  if(after?.length && reason!=='superseded' && !groupRemains){
    const pending={effects:after,actorId:inst.sourceId??target.id,targetId:target.id,keywords:inst.data?.keywords};
    const queue=ctx.savingAftereffects.get(target.id);
    // 0.8.318 (round 3): a turn-boundary marker's aftereffect is the power's own effect, logged under its name.
    const afterLabel=inst.data?.pendingEffect&&inst.sourceLabel?inst.sourceLabel:'aftereffect';
    if(queue)queue.push(pending);
    else applyEffects(ctx,after,{actorId:pending.actorId,targetId:target.id,keywords:pending.keywords,label:afterLabel,where:'effect'});
  }
  return true;
}

function emitConditionEnded(ctx: Ctx, target: Combatant, kind: ConditionKind, reason: ConditionEndReason, id: EffectInstanceId): void {
  ctx.emit({ type: 'ConditionEnded', targetId: target.id, effectId: id, kind, reason });
}

export function applyMark(ctx: Ctx, target: Combatant, by: Combatant, duration: Duration | DurationShorthand, feature: string | null | undefined, attackId?: string): void {
  if (target.status.dead || target.status.removed) return;
  // pass69 (object targets): a mark does not land on a thing. This is a SEPARATE path from
  // `addCondition` — it pushes its own `marked` condition and writes `target.marks` — so it
  // needs a guard of its own, and it is reachable today: Combat Challenge is an `auto`
  // afterAttack trigger on every Fighter (`featureOverrides.ts`, and the same for every
  // MARK_FEATURES entry — Divine Challenge, the Aegis powers, Warden's Fury/Grasp, Mind
  // Spike, Blurred Step), so a Fighter who basic-attacks the Ward-stone would mark it.
  //
  // What that actually costs, checked rather than assumed: a `MarkApplied` event and a
  // "Marked by <name>" condition sit on furniture in the feed and the tracker, the mark can
  // never be resolved by its punishment (that fires when the marked creature attacks
  // someone else, and a stone never attacks), and — the one properly mechanical loss —
  // `fireTriggers('markedEnemy')` below pays out every "whenever you mark an enemy" benefit
  // the marker owns (Deneith Mark, Ring of Uncanny Judgment) on a stone. It does NOT
  // supersede a mark the same marker has on a real enemy: `applyMark` only clears the mark
  // on the creature it is marking, and the Combat Challenge trigger carries no per-turn
  // budget, so swinging at the stone costs the Fighter nothing they needed. Both of those
  // were verified by removing this guard and watching which assertions moved.
  if (target.kind === 'object') {
    ctx.note(`${target.name} is an object: it cannot be marked`, 'info');
    return;
  }
  // S6 (condition.markMulti): "you cannot be marked until …" / "the target cannot mark any targets until …".
  if (forbids(target, 'beMarked')) { ctx.emit({ type: 'RestrictionRefused', combatantId: target.id, what: 'beMarked', label: RESTRICTION_LABELS.beMarked, act: `marked by ${by.name}` }); return; }
  if (forbids(by, 'mark')) { ctx.emit({ type: 'RestrictionRefused', combatantId: by.id, what: 'mark', label: RESTRICTION_LABELS.mark, act: `marking ${target.name}` }); return; }
  // Phase 3 (marks): a card that keeps its mark on one creature at a time ("The mark lasts until you use this power
  // again", Divine Challenge; the Aegis powers' "until you use this power against another target") — the marker's
  // earlier mark of that feature ends as this one lands.
  if (feature && ONE_TARGET_MARK_FEATURES.includes(feature)) {
    for (const c of ctx.living()) {
      if (c.id !== target.id && c.marks.markedBy === by.id && c.marks.feature === feature) endMark(ctx, c, 'superseded');
    }
  }
  const superseded = target.marks.markedBy && target.marks.markedBy !== by.id ? target.marks.markedBy : null;
  if (target.marks.effectId) {
    const old = removeCondition(target, target.marks.effectId);
    if (old && superseded) ctx.emit({ type: 'ConditionEnded', targetId: target.id, effectId: old.id, kind: 'marked', reason: 'superseded' });
  }
  const dur = expandDuration(duration, { actorId: turnOwnerId(ctx, by.id), targetId: target.id, round: ctx.s.round, ...usingPower(ctx) });
  const id = ctx.nextId('fx');
  target.conditions = target.conditions.filter(x => x.kind !== 'marked');
  target.conditions.push({ id, kind: 'marked', sourceId: by.id, sourceLabel: markSourceLabel(by.name, feature), duration: dur, ...(feature ? { data: { markFeature: feature } } : {}), appliedRound: ctx.s.round, armed: startsArmed(dur, durationCurrentTurnId(ctx, dur)) });
  target.marks = { markedBy: by.id, feature: feature ?? null, effectId: id };
  ctx.emit({ type: 'ConditionApplied', targetId: target.id, effectId: id, kind: 'marked', sourceId: by.id, duration: dur, label: `Marked by ${by.name}`, ...(attackId ? { attackId } : {}), superseded: null });
  ctx.emit({ type: 'MarkApplied', targetId: target.id, byId: by.id, feature: feature ?? null, superseded });
  // S6 (condition.markMulti): "whenever you mark an enemy" (Deneith Mark, Ring of Uncanny Judgment).
  fireTriggers(ctx, { when: 'markedEnemy', subjectId: by.id, otherId: target.id, ...(attackId ? { attackId } : {}), phase: 'reaction' });
}

export function designate(ctx: Ctx, by: Combatant, target: Combatant, which: 'quarry' | 'curse' | 'oath' | 'shroud'): void {
  // pass69 (object targets): the third path that writes a condition without going through
  // `addCondition` — found while fixing `applyMark` and closed with it, because it is the
  // same defect one function down. `resolveWho('target')` hands back whatever the attack
  // hit, object included, so a Ranger's Hunter's Quarry rider on a basic attack aimed at
  // the Ward-stone would spend the quarry on furniture: the designation is
  // once-per-turn and exclusive, so the stone would hold a slot the ranger needs for a
  // monster, and the quarry dice would ride attacks against a thing that cannot be
  // sneak-attacked. Same for Warlock's Curse, the Avenger's Oath and Assassin's shrouds.
  if (target.kind === 'object') {
    ctx.note(`${target.name} is an object: it cannot be ${which === 'quarry' ? 'made a quarry' : which === 'curse' ? 'cursed' : which === 'oath' ? 'sworn against' : 'shrouded'}`, 'info');
    return;
  }
  const d = target.designations;
  let stacks: number | undefined;
  switch (which) {
    case 'quarry':
      for (const c of Object.values(ctx.s.combatants)) if (c.designations.quarryOf === by.id && c.id !== target.id) { c.designations.quarryOf = null; dropDesignationCondition(ctx, c, 'quarry', by.id); }
      d.quarryOf = by.id; break;
    case 'oath':
      for (const c of Object.values(ctx.s.combatants)) if (c.designations.oathOf === by.id && c.id !== target.id) { c.designations.oathOf = null; dropDesignationCondition(ctx, c, 'oath', by.id); }
      d.oathOf = by.id; break;
    case 'curse':
      if (!d.cursedBy.includes(by.id)) d.cursedBy.push(by.id); break;
    case 'shroud': {
      const s = d.shroudsBy.find(x => x.by === by.id);
      if (s) s.stacks = Math.min(4, s.stacks + 1); else d.shroudsBy.push({ by: by.id, stacks: 1 });
      stacks = d.shroudsBy.find(x => x.by === by.id)!.stacks;
      break;
    }
  }
  const existing = target.conditions.find(x => x.kind === which && x.sourceId === by.id);
  if (existing) {
    if (stacks != null) existing.data = { ...(existing.data ?? {}), stacks };
  } else {
    const id = ctx.nextId('fx');
    target.conditions.push({ id, kind: which, sourceId: by.id, sourceLabel: by.name, duration: { kind: 'untilEndOfEncounter' }, ...(stacks != null ? { data: { stacks } } : {}), appliedRound: ctx.s.round, armed: true });
  }
  ctx.emit({ type: 'DesignationApplied', targetId: target.id, byId: by.id, which, ...(stacks != null ? { stacks } : {}) });
}

function dropDesignationCondition(ctx: Ctx, c: Combatant, kind: ConditionKind, sourceId: CombatantId): void {
  for (const inst of c.conditions.filter(x => x.kind === kind && x.sourceId === sourceId)) {
    removeCondition(c, inst.id);
    ctx.emit({ type: 'ConditionEnded', targetId: c.id, effectId: inst.id, kind, reason: 'superseded' });
  }
}

// ── Forced movement and falling ───────────────────────────────────────────

/** Off a ledge or into a pit. 0.8.351 (O-FLIGHT): the landing is the one fall rule (falling.ts `landFall`, RC p.209) —
 *  1d10 per 10 feet rounded down (a 1-square drop, 5 feet, deals none and leaves it standing; it used to roll 1d10),
 *  at most 50d10, the Acrobatics check for a trained creature, prone unless no damage. */
export function fall(ctx: Ctx, target: Combatant, squares: number, voluntary = false): void {
  if (squares <= 0) return;
  target.pos.elev = 0;
  target.moveMode = 'ground';
  // 0.8.353 (O-FLIGHT-C): `voluntary` — its own move took it over the edge (Hop Down, Tree Runner: falling.ts).
  landFall(ctx, target, { squares, counted: squares, why: squares === 1 ? 'a 5-foot drop' : `a ${squares * 5}-foot drop`, ...(voluntary ? { voluntary: true } : {}) });
}

/**
 * pass69 GAP-6 — the square a push/pull/slide is measured from.
 *
 * RC p.211: "each square of the push must move the target farther away from
 * the source of the forced movement". For a CLOSE blast or burst the source is
 * the creature using it, and RC p.216 says a close power's origin square is a
 * square in the user's own space — not the blast template's top-left anchor,
 * which `frame.plan.origin` carries for targeting and zone placement and which
 * must stay untouched there. An AREA burst, a wall or a zone keeps measuring
 * from its placed origin square, which is where its effect comes from.
 *
 * Large (and larger) casters occupy several squares, so RC p.216's "a square
 * in your space" needs an adjudication: the engine takes the square of the
 * caster's space NEAREST the target (ties broken by lowest y then lowest x so
 * a replay is deterministic), which is the square the blast actually washes
 * over the target from. Recorded in ENGINE-SEMANTICS.md.
 */
function forcedMoveOrigin(env: EffectEnv, actor: Combatant, target: Combatant): { cell: Cell; size: number } {
  // 0.8.351 (O-CONJ-B): a use made from another square moves its targets from there.
  if (env.geoFrom) return { cell: { x: env.geoFrom.x, y: env.geoFrom.y }, size: 1 };
  const kind = env.power?.area.kind;
  // Phase 3 forced-movement pass: with no placed origin the source is the actor itself — its whole space, so a Large
  // pusher's melee or ranged shove is measured from every square of it (`size`), not from its top-left one.
  if (kind !== 'closeBlast' && kind !== 'closeBurst') return env.origin ? { cell: env.origin, size: 1 } : { cell: actor.pos, size: actor.sizeCells };
  const cells = footprintCells(actor.pos, actor.sizeCells);
  let best = cells[0] ?? { x: actor.pos.x, y: actor.pos.y };
  let bestD = Infinity;
  for (const c of cells) {
    const d = footprintDistance(c, 1, target.pos, target.sizeCells);
    if (d < bestD || (d === bestD && (c.y < best.y || (c.y === best.y && c.x < best.x)))) { best = c; bestD = d; }
  }
  return { cell: { x: best.x, y: best.y }, size: 1 };
}

/** Phase 3 forced-movement pass: hindering terrain — a hazard, or a pit the mover would fall into — on the squares
 *  `afterPositionChange` burns or drops it in (a creature up in the air passes over both, a flyer over a pit). A
 *  forced step that ENTERS it is the last: pushed into a pit a creature falls in, into fire it burns — unless it
 *  catches itself at the edge (`catchesItself`). Only the last square of a path was read, so a push carried a creature
 *  across a pit or through the fire untouched. */
function entersHindering(ctx: Ctx, mover: Combatant, from: Cell, to: Cell): boolean {
  if (altitudeOf(mover) > 0) return false;
  const hazard = ctx.terrain().hazard, pits = ctx.s.battlefield.fallDepth, flying = has(mover, 'flying') || mover.moveMode === 'fly';
  const at = (c: Cell) => footprintCells(c, mover.sizeCells).some(f => hazard.has(keyOf(f)) || (!flying && (pits?.[keyOf(f)] ?? 0) > 0));
  return at(to) && !at(from);
}

/**
 * Phase 3 (forced movement) — "Catching Yourself" (PHB p.285 / RC p.211, wording from memory): "When you're forced
 * into hindering terrain (a pit, a cliff, a pool of lava…), you can make a saving throw. If you succeed, you fall prone
 * in the last square you occupied before you would have entered the hindering terrain." The save is always in the
 * creature's interest, so every creature makes it, and the engine rolls it as it rolls every save in a delve
 * (`rollBareSave`) — for the brain's shove, the engine's push and a seat's chosen square alike. True = it caught
 * itself: the move ends a square short of `cell` and it drops prone there. An object makes no saving throw; it goes in.
 */
function catchesItself(ctx: Ctx, target: Combatant, cell: Cell, sourceId: CombatantId | null): boolean {
  if (target.kind === 'object') return false;
  return rollBareSave(ctx, target, {
    effectId: `catching-yourself:${target.id}:${keyOf(cell)}`, kind: 'prone', label: 'Catching Yourself',
    rollLabel: 'save to catch itself at the edge', outcome: { success: 'catches itself at the edge', failure: 'falls in' }, sourceId,
  });
}

/** Every cell a forced move of up to N squares could end in (player choice). */
export function forcedMoveCandidates(ctx: Ctx, target: Combatant, move: ForcedMoveKind, squares: number, origin: Cell, objectsAllowed = false, originSize = 1): Cell[] {
  // pass69: an object the effect does not name has nowhere to be pushed, so a seat is
  // never offered a square for it and no decision opens.
  if (!canBeForcedMoved(target, objectsAllowed)) return [];
  const t = ctx.terrain();
  const seen = new Map<string, Cell>();
  // 0.8.318 (Shout of Triumph, `forcedPassOk`): the walk goes on through an ally's square; only a square the
  // target may END on is offered.
  const ends = new Map<string, Cell>();
  let frontier: Cell[] = [{ x: target.pos.x, y: target.pos.y }];
  for (let i = 0; i < squares; i++) {
    const next: Cell[] = [];
    for (const cur of frontier) {
      for (const c of forcedStepCandidates(cur, origin, move, target.sizeCells, originSize)) {
        const k = keyOf(c);
        if (seen.has(k)) continue;
        const end = forcedStepOk(ctx.s, t, target, cur, c);
        if (!end && !forcedPassOk(ctx.s, t, target, cur, c)) continue;
        seen.set(k, c);
        // (Its own square is no destination: leaving it where it stands is the window's decline.)
        if (end && !(c.x === target.pos.x && c.y === target.pos.y)) ends.set(k, c);
        // Phase 3: the square in the pit or the fire is offered; nothing past it.
        if (!entersHindering(ctx, target, cur, c)) next.push(c);
      }
    }
    frontier = next;
    if (!frontier.length) break;
  }
  return [...ends.values()].sort((p, q) => p.y - q.y || p.x - q.x);
}

/** 0.8.318: the shortest forced path to a chosen square, under `forcedMoveCandidates`' rules (through an ally's
 *  square, never ending on one) — for a destination the greedy walk in `forcedMove` cannot reach. */
function forcedPathTo(ctx: Ctx, target: Combatant, move: ForcedMoveKind, squares: number, origin: Cell, dest: Cell, originSize = 1): Cell[] | null {
  const t = ctx.terrain();
  const start = { x: target.pos.x, y: target.pos.y };
  const parent = new Map<string, Cell | null>([[keyOf(start), null]]);
  let frontier: Cell[] = [start];
  for (let i = 0; i < squares && frontier.length; i++) {
    const next: Cell[] = [];
    for (const cur of frontier) {
      for (const c of forcedStepCandidates(cur, origin, move, target.sizeCells, originSize)) {
        const k = keyOf(c);
        if (parent.has(k)) continue;
        const isDest = c.x === dest.x && c.y === dest.y;
        if (isDest ? !forcedStepOk(ctx.s, t, target, cur, c) : !forcedPassOk(ctx.s, t, target, cur, c)) continue;
        parent.set(k, cur);
        if (isDest) {
          const path: Cell[] = [];
          for (let at: Cell | null = c; at && !(at.x === start.x && at.y === start.y); at = parent.get(keyOf(at)) ?? null) path.unshift({ x: at.x, y: at.y });
          return path;
        }
        if (!entersHindering(ctx, target, cur, c)) next.push(c);
      }
    }
    frontier = next;
  }
  return null;
}

/**
 * 0.8.341 (owed: square-by-square paths — Pitted Flowstone, a slide past an ally, into the fire the slider means): is the
 * seat's own route a legal answer to this forced-move window? Each square must be a step of the forced movement from
 * the one before (`forcedStepCandidates`: away from the origin for a push, toward it for a pull, anywhere for a slide),
 * passable on the way (`forcedPassOk` — an ally's square may be crossed) and endable at the end (`forcedStepOk`); the
 * route stops where hindering terrain is entered, so no square may follow such a step; it never crosses itself, is no
 * longer than the distance, and ends on one of the window's candidates. Null when legal, else the reason — the same
 * rules `forcedMoveCandidates` offered the squares by, so a route to a lit square is refused only for HOW it gets there.
 */
export function forcedPathRefusal(ctx: Ctx, d: Extract<Decision, { kind: 'forcedMoveDestination' }>, path: Cell[]): string | null {
  const mover = ctx.maybe(d.moverId);
  if (!mover) return 'no such creature';
  if (!path.length) return 'name at least one square';
  if (path.length > d.squares) return `that route is ${path.length} squares; the ${d.move} moves up to ${d.squares}`;
  const src = ctx.maybe(d.forId);
  const origin = src?.pos ?? mover.pos;
  const originSize = src?.sizeCells ?? 1;
  const t = ctx.terrain();
  let cur: Cell = { x: mover.pos.x, y: mover.pos.y };
  const seen = new Set<string>([keyOf(cur)]);
  for (let i = 0; i < path.length; i++) {
    const c = { x: path[i].x, y: path[i].y };
    const last = i === path.length - 1;
    if (seen.has(keyOf(c))) return 'a route does not cross its own squares';
    if (!forcedStepCandidates(cur, origin, d.move, mover.sizeCells, originSize).some(k => k.x === c.x && k.y === c.y)) return `${c.x},${c.y} is not a ${d.move} step from ${cur.x},${cur.y}`;
    if (last ? !forcedStepOk(ctx.s, t, mover, cur, c) : !forcedPassOk(ctx.s, t, mover, cur, c)) return `the ${d.move} cannot ${last ? 'end on' : 'pass through'} ${c.x},${c.y}`;
    if (!last && entersHindering(ctx, mover, cur, c)) return `the ${d.move} ends in the hindering terrain at ${c.x},${c.y}`;
    seen.add(keyOf(c));
    cur = c;
  }
  if (!d.candidates.some(k => k.x === cur.x && k.y === cur.y)) return 'that square is not a legal destination';
  return null;
}

/**
 * 0.8.341: is the seat's own route a legal answer to its move window (a shift, a walk or a flight from a power)? Each
 * square must be adjacent to the one before and an ordinary step for the mover (`checkStep`, as the route search prices
 * it: walls, doors, occupancy, difficult terrain, a shift's rules), the costs within the move's squares, no square twice,
 * the last one of the window's candidates. A teleport has no route. Null when legal, else the reason.
 */
export function movePathRefusal(ctx: Ctx, d: Extract<Decision, { kind: 'moveDestination' }>, path: Cell[]): string | null {
  const mover = ctx.maybe(d.moverId);
  if (!mover) return 'no such creature';
  if (d.mode === 'teleport') return 'a teleport has no route — name the square';
  if (!path.length) return 'name at least one square';
  const t = ctx.terrain();
  const flying = d.mode === 'fly';
  let cur: Cell = { x: mover.pos.x, y: mover.pos.y };
  let cost = 0;
  const seen = new Set<string>([keyOf(cur)]);
  for (let i = 0; i < path.length; i++) {
    const c = { x: path[i].x, y: path[i].y };
    const last = i === path.length - 1;
    if (seen.has(keyOf(c))) return 'a route does not cross its own squares';
    if (chebyshev(cur, c) !== 1) return `${c.x},${c.y} is not adjacent to ${cur.x},${cur.y}`;
    const chk = checkStep(ctx.s, t, mover, cur, c, flying, last, d.mode === 'shift', 'pessimistic');
    if (!chk.ok) return `the ${d.mode} cannot ${last ? 'end on' : 'pass through'} ${c.x},${c.y}`;
    cost += chk.cost;
    if (cost > d.squares) return `that route costs ${cost} squares; the ${d.mode} has ${d.squares}`;
    seen.add(keyOf(c));
    cur = c;
  }
  if (!d.candidates.some(k => k.x === cur.x && k.y === cur.y)) return 'that square is not a legal destination';
  return null;
}

export interface ForcedMoveInput {
  move: ForcedMoveKind;
  squares: number;
  sourceId: CombatantId | null;
  /** Origin the push/pull measures from (the attacker or the effect origin). */
  origin: Cell;
  /** Phase 3: the origin's size in squares — the attacker's own space (2 for a Large pusher); absent = one square. */
  originSize?: number;
  label: string;
  /** Explicit destination (slide with a chosen cell / decision answer). */
  destination?: Cell | null;
  /** 0.8.341: the seat's own route to it, square by square (`forcedPathRefusal` judged it) — walked as given instead of the
   *  greedy slide toward `destination`; the hindering-terrain stop and the zone entries below still apply to every square. */
  path?: Cell[] | null;
  /** Prefer landing in hazards (the brain's shove) or avoid them (party). */
  preferHazard?: boolean;
  /** pass69 (object targets): the effect's target line names objects, so a push/pull/slide
   *  may move one. Absent = false: every path that has not thought about it fails closed. */
  objectsAllowed?: boolean;
  /** 0.8.317 (round 2, review): the attack whose swing is pushing (a hit rider) — a readied action the move sets off
   *  waits for that swing to finish. */
  attackId?: string | null;
}

export function forcedMove(ctx: Ctx, target: Combatant, input: ForcedMoveInput): { moved: number; path: Cell[] } {
  if (!canBeForcedMoved(target, input.objectsAllowed === true)) {
    const why = target.kind === 'object' && input.objectsAllowed !== true ? 'an object, and this power does not move objects'
      : has(target, 'restrained') ? 'restrained' : 'not movable';
    ctx.note(`${target.name} cannot be moved (${why})`, 'warn');
    return { moved: 0, path: [] };
  }
  if (input.squares <= 0) return { moved: 0, path: [] };
  // 0.8.365 (lane Z2): "can negate being pulled, pushed, or slid" while in the zone — taken against an enemy's move.
  const negSource = input.sourceId ? ctx.maybe(input.sourceId) : null;
  if (negSource && negSource.side !== target.side && target.conditions.some(x => x.data?.negatesForced)) {
    ctx.note(`${target.name} negates the ${input.move}`, 'info');
    return { moved: 0, path: [] };
  }
  // SC1 (schema 16, the dwarf's Stand Your Ground): "you can move 1 square less than the effect specifies" — the
  // square comes off an ENEMY'S pull, push or slide (a friendly effect, or one with no source, moves the dwarf the
  // full distance: the rule is a "can" the dwarf would never decline against an enemy and never take from an ally).
  let squares = input.squares;
  const source = input.sourceId ? ctx.maybe(input.sourceId) : null;
  if (traitActive(target, 'forcedMoveMinus1') && source && source.id !== target.id && source.side !== target.side) {
    squares -= 1;
    ctx.note(`${target.name} stands its ground: ${input.move} of ${input.squares} moves it ${squares}`, 'info');
    if (squares <= 0) return { moved: 0, path: [] };
  }
  const t = ctx.terrain();
  const from = { ...target.pos };
  const path: Cell[] = [];
  let cur: Cell = { x: target.pos.x, y: target.pos.y };
  const hazardSet = new Set(ctx.s.battlefield.hazard);
  const sizes = [target.sizeCells, input.originSize ?? 1] as const;
  // 0.8.341: the seat's own route is the path (up to the distance the move has); nothing is searched for.
  if (input.path?.length) {
    for (const c of input.path.slice(0, squares)) path.push({ x: c.x, y: c.y });
    cur = path[path.length - 1];
  }
  for (let i = 0; i < squares && !input.path?.length; i++) {
    let next: Cell | null = null;
    if (input.destination) {
      // Slide toward the destination greedily (Phase 3: never through a pit or a fire on the way to another square).
      if (cur.x === input.destination.x && cur.y === input.destination.y) break;
      const goal = input.destination;
      const cands = forcedStepCandidates(cur, input.origin, 'slide')
        .filter(c => forcedStepOk(ctx.s, t, target, cur, c) && ((c.x === goal.x && c.y === goal.y) || !entersHindering(ctx, target, cur, c)))
        .sort((p, q) => chebyshev(p, goal) - chebyshev(q, goal));
      next = cands[0] ?? null;
      if (next && chebyshev(next, input.destination) >= chebyshev(cur, input.destination)) next = null;
    } else {
      const all = forcedStepCandidates(cur, input.origin, input.move, ...sizes);
      const cands = all.filter(c => forcedStepOk(ctx.s, t, target, cur, c));
      const isHazard = (c: Cell) => footprintCells(c, target.sizeCells).some(f => hazardSet.has(keyOf(f)));
      if (input.preferHazard) {
        // The brain's shove: into a hazard if it can, else straight on;
        // a blocked straight line stops it like anyone else's push.
        const hz = cands.find(isHazard);
        const straight = all[0] ?? null;
        next = hz ?? (straight && cands.some(c => c.x === straight.x && c.y === straight.y) ? straight : null);
      } else if (input.move === 'slide') {
        // Engine slide with no destination: straight away from the source,
        // avoiding hazards; stops when nothing safe is available.
        const away = forcedStepCandidates(cur, input.origin, 'push', ...sizes).filter(c => forcedStepOk(ctx.s, t, target, cur, c));
        next = (away.length ? away : cands).find(c => !isHazard(c)) ?? null;
      } else {
        // Default push/pull: the straight line only; a blocked or occupied
        // square stops the movement short.
        const straight = all[0] ?? null;
        next = straight && cands.some(c => c.x === straight.x && c.y === straight.y) ? straight : null;
      }
    }
    if (!next) break;
    cur = next;
    path.push({ ...next });
  }
  // 0.8.318: a chosen square the greedy walk stops short of (across an ally's square, around a corner) is reached
  // by the shortest legal path instead — the window only offers squares such a path reaches.
  if (input.destination && !(cur.x === input.destination.x && cur.y === input.destination.y)) {
    const alt = forcedPathTo(ctx, target, input.move, squares, input.origin, input.destination, input.originSize ?? 1);
    if (alt?.length) path.splice(0, path.length, ...alt);
  }
  // Phase 3: the move ends in the first square of hindering terrain it enters (`entersHindering`) — the straight
  // push and the brain's shove into a fire both walked on past it.
  const into = path.findIndex((c, i) => entersHindering(ctx, target, i ? path[i - 1] : from, c));
  if (into >= 0) path.splice(into + 1);
  // 0.8.365 (lane Z2): "cannot be pulled, pushed, or slid into the zone" (`noForcedIn`), and a zone nothing leaves
  // (`noLeaveAny`) — the move stops on the square before.
  const barred = path.findIndex((c, i) => !!zoneRefusesForced1206(ctx, target, i ? path[i - 1] : from, c));
  if (barred >= 0) { ctx.note(`${target.name} cannot be moved across the edge of ${zoneRefusesForced1206(ctx, target, barred ? path[barred - 1] : from, path[barred])}`, 'info'); path.splice(barred); }
  // Phase 3: and it is walked square by square, as a walk is (`executeMove`): every square it passes enters the zones
  // and auras there (`zonesAndAurasAfterStep`) — only the last square's were read, so a push carried a creature across
  // a zone untouched. An entry effect that leaves the creature unmovable (dead, restrained: `canBeForcedMoved`) or
  // moves it itself ends the move there; one that knocks it prone or immobilizes it does not — a prone or immobilized
  // creature can still be pulled, pushed or slid (RC Prone, Immobilized; wording from memory). The step INTO
  // hindering terrain is where it may catch itself (`catchesItself`): on a save the move ends a square short, prone.
  let caught = false, displaced = false;
  for (let i = 0; i < path.length; i++) {
    if (i === into) {
      caught = catchesItself(ctx, target, path[i], input.sourceId);
      if (caught) { path.splice(i); break; }
    }
    // The last square is settled below, with the rest of the landing (`afterPositionChange`).
    if (i === path.length - 1) break;
    target.pos = { x: path[i].x, y: path[i].y, elev: target.pos.elev };
    zonesAndAurasAfterStep(ctx, target);
    displaced = target.pos.x !== path[i].x || target.pos.y !== path[i].y;
    if (displaced || !canBeForcedMoved(target, input.objectsAllowed === true)) { path.splice(i + 1); break; }
  }
  const dropsProne = () => { if (caught && !has(target, 'prone')) addCondition(ctx, target, 'prone', 'permanent', { sourceId: null, sourceLabel: 'caught itself at the edge' }); };
  if (path.length === 0) { dropsProne(); return { moved: 0, path: [] }; }
  const dest = path[path.length - 1];
  // An entry effect that moved the creature itself has already landed it where it put it.
  if (!displaced) {
    // 0.8.309: a push, pull or slide is a landed non-teleport move and it WALKS, square by square, so the squares
    // it passed through are known exactly. It recorded none of them before, which left `history.lastMovePath`
    // holding whatever an earlier move had put there — a stale record for "at some point during the move" and for
    // the `vacated` destination to read.
    target.history.lastMovePath = [{ x: from.x, y: from.y }, ...path.map(c => ({ x: c.x, y: c.y }))];
    target.pos = { x: dest.x, y: dest.y, elev: target.pos.elev };
  }
  const intoHazard = footprintCells(dest, target.sizeCells).some(f => hazardSet.has(keyOf(f)));
  ctx.emit({ type: 'ForcedMoved', targetId: target.id, sourceId: input.sourceId, move: input.move, from, to: { x: dest.x, y: dest.y, elev: target.pos.elev }, squares: path.length, path, intoHazard, label: input.label });
  if (!displaced) afterPositionChange(ctx, target, { forced: true });
  dropsProne();
  // S2b: "whenever an enemy pulls, pushes, or slides you" — after the forced movement is resolved.
  // Update 2 (Track G, G1): the event says who moved it, how, and from which attack (`movedByMe`, `forcedKind`, `fromAttack`).
  fireTriggers(ctx, { when: 'forcedMoved', subjectId: target.id, otherId: input.sourceId ?? null, fromPos: from, phase: 'reaction', movedBy: input.sourceId ?? null, forcedKind: input.move, ...(input.attackId ? { attackId: input.attackId } : {}) });
  // Update 2 (Track G, G-a): the same moment from the MOVER's side — "when you push an enemy with a primal attack power".
  if (input.sourceId && input.sourceId !== target.id && ctx.maybe(input.sourceId)) {
    fireTriggers(ctx, { when: 'movesCreature', subjectId: input.sourceId, otherId: target.id, fromPos: from, phase: 'reaction', movedBy: input.sourceId, forcedKind: input.move, ...(input.attackId ? { attackId: input.attackId } : {}) });
  }
  // 0.8.317 (round 2): and it is movement — a plain "moves" trigger answers it too ("willingly" does not).
  fireMoved(ctx, target, from, { mode: null, movedBy: input.sourceId, forced: true, attackId: input.attackId ?? null });
  return { moved: path.length, path };
}

/** Hazard entry, falls, zone/aura entry, grab checks after ANY position change. */
export function afterPositionChange(ctx: Ctx, mover: Combatant, opts: { forced: boolean }): void {
  const bf = ctx.s.battlefield;
  const cells = footprintCells(mover.pos, mover.sizeCells);
  // 0.8.317 (round 2): a creature up in the air (altitude.ts) passes over a hazard, a pit and a ledge untouched.
  const aloft = altitudeOf(mover) > 0;
  for (const f of aloft ? [] : cells) {
    const k = keyOf(f);
    if (bf.hazard.includes(k)) {
      ctx.emit({ type: 'HazardEntered', combatantId: mover.id, cell: f, forced: opts.forced });
      const hd = bf.hazardDamage?.[k];
      if (hd) {
        applyDamage(ctx, mover, { amount: hd.amount, types: hd.type ? [hd.type] : [], sourceId: null, label: 'hazard', auto: true, skipWeakened: true });
        if (hd.prone && !has(mover, 'prone')) addCondition(ctx, mover, 'prone', 'permanent', { sourceId: null, sourceLabel: 'hazard' });
      }
      break;
    }
  }
  for (const f of aloft ? [] : cells) {
    const depth = bf.fallDepth?.[keyOf(f)];
    if (depth && depth > 0 && !(has(mover, 'flying') || mover.moveMode === 'fly')) { fall(ctx, mover, depth, !opts.forced); break; }
  }
  // Elevation drop: pushed off a ledge / flying creature knocked down.
  if (bf.elevation && !aloft) {
    const e = bf.elevation[keyOf(mover.pos)] ?? 0;
    if ((mover.pos.elev ?? 0) > e && !(has(mover, 'flying') || mover.moveMode === 'fly')) {
      const drop = (mover.pos.elev ?? 0) - e;
      mover.pos.elev = e;
      if (drop >= 2) fall(ctx, mover, drop);
    }
  }
  zonesAndAurasAfterStep(ctx, mover);
  // S6 (condition.durationSpecial): "until the target moves", "until you leave your current space" — a move of
  // the creature's own, never one it was pushed into.
  if (!opts.forced) fireDurationEvent(ctx, { event: 'moves', id: mover.id });
  // Pressure plates spring under anyone who steps on them.
  for (const o of Object.values(ctx.s.objects)) {
    if (aloft || o.kind !== 'trap' || !o.trap?.armed || o.trap.trigger !== 'plate' || o.destroyed) continue;
    if (o.cells.some(c => cells.some(f => f.x === c.x && f.y === c.y))) springTrapNow(ctx, o.id, [mover.id]);
  }
  checkGrabs(ctx);
}

/** The zone-and-aura half of `afterPositionChange` — what a walk's every step runs, and (Phase 3) every square a
 *  push, pull or slide passes on its way to the one it lands on. */
function zonesAndAurasAfterStep(ctx: Ctx, mover: Combatant): void {
  // S6 (zone.special): "the zone moves with you, remaining centered on you" — a zone that follows the mover is
  // re-centred on its new square before anyone is told who stands inside.
  for (const z of ctx.s.zones) {
    if (z.follows !== mover.id || !z.shape) continue;
    z.cells = zoneCellsFor(ctx, mover, z.shape, mover.pos).map(keyOf);
    // 0.8.318 (round 3): its reach up and down moves with it.
    const band = zoneBandFor(ctx, z.shape, mover, null);
    if (band) z.band = band;
    ctx.invalidateTerrain();
    ctx.emit({ type: 'ZoneMoved', zoneId: z.id, cells: z.cells });
  }
  enterZonesAndAuras(ctx, mover);
  // S6: what a creature has while inside a zone or an aura follows every position change — the mover's own,
  // and everyone's when the mover carries an aura or a zone that follows it.
  syncZoneOccupancy(ctx);
}

// Lazy binding to the turns module's trap resolver (module cycle).
function springTrapNow(ctx: Ctx, objectId: string, targetIds: CombatantId[]): void {
  springTrap(ctx, objectId, targetIds);
}

// ── Zones and auras ───────────────────────────────────────────────────────

export function zoneCellsFor(ctx: Ctx, actor: Combatant, shape: AreaSpec, origin: Cell | null | undefined): Cell[] {
  const t = ctx.terrain();
  switch (shape.kind) {
    case 'closeBurst': return closeBurstCells(t, actor.pos, actor.sizeCells, shape.size).concat(footprintCells(actor.pos, actor.sizeCells));
    case 'areaBurst': return areaBurstCells(t, origin ?? actor.pos, shape.size);
    case 'closeBlast': {
      if (!origin) return [];
      const out: Cell[] = [];
      for (let y = origin.y; y < origin.y + shape.size; y++) for (let x = origin.x; x < origin.x + shape.size; x++) {
        const c = { x, y };
        if (c.x >= 0 && c.y >= 0 && c.x < t.width && c.y < t.height && !t.blocked.has(keyOf(c))) out.push(c);
      }
      return out;
    }
    case 'wall': return origin ? [origin] : [];
    case 'melee': case 'ranged': case 'personal': return origin ? [origin] : footprintCells(actor.pos, actor.sizeCells);
  }
}

/**
 * 0.8.306: place a zone on CELLS THE CALLER NAMES. The `zone` effect computes its own cells from a shape around
 * the actor; a trail's cells are the squares a move left, so they arrive ready-made. Everything else — the id,
 * the clock, the armed flag, the terrain invalidation and the event — is the same.
 */
export function placeZone(ctx: Ctx, actor: Combatant, cells: Cell[], effects: ZoneEffects, duration: Duration | DurationShorthand, label: string, powerId: string | null): void {
  const dur = expandDuration(duration, { actorId: actor.id, targetId: actor.id, round: ctx.s.round, ...usingPower(ctx) });
  const zone: Zone = {
    id: ctx.nextId('zn'), label, ownerId: actor.id, ...(powerId ? { sourcePowerId: powerId } : {}),
    cells: [...new Set(cells.map(keyOf))], effects, duration: dur, enteredThisTurn: [],
    createdRound: ctx.s.round, armed: startsArmed(dur, durationCurrentTurnId(ctx, dur)), shape: { kind: 'personal' },
  };
  ctx.s.zones.push(zone);
  ctx.invalidateTerrain();
  ctx.emit({ type: 'ZoneCreated', zoneId: zone.id, ownerId: actor.id, label: zone.label, cells: zone.cells });
  if (effects.whileInside?.length) syncZoneOccupancy(ctx);
}

export function auraCellsOf(c: Combatant, radius: number): Set<string> {
  const out = new Set<string>();
  for (let y = c.pos.y - radius; y < c.pos.y + c.sizeCells + radius; y++) {
    for (let x = c.pos.x - radius; x < c.pos.x + c.sizeCells + radius; x++) out.add(keyOf({ x, y }));
  }
  return out;
}

export function auraActive(owner: Combatant, aura: { occupancyKind?: 'standing'; activeWhile?: 'always' | 'notBloodied' | 'bloodied' | 'canTakeOpportunityActions' }): boolean {
  if (owner.status.dead || owner.status.removed) return false;
  // A held-room enemy has not joined the encounter yet. Its aura cannot
  // reach through the dungeon before contact alerts it.
  if (owner.side === 'enemy' && !owner.status.alerted) return false;
  // Literal standing benefits omit aura shutdown while their living owner is unconscious or dying.
  if (aura.occupancyKind !== 'standing' && (has(owner, 'unconscious') || owner.status.dying)) return false;
  const bloodied = owner.hp <= owner.bloodiedValue;
  if (aura.activeWhile === 'notBloodied' && bloodied) return false;
  if (aura.activeWhile === 'bloodied' && !bloodied) return false;
  if (aura.activeWhile === 'canTakeOpportunityActions' && !canTakeOpportunityAction(owner,undefined,false)) return false;
  return true;
}

/**
 * 0.8.306: is this creature INSIDE this zone? The one occupancy test every zone rule asks, so the reading
 * lives in one place. `ZoneEffects.occupancy` defaults to `'any'` — one footprint square touching the zone,
 * which is what every zone has always meant and what every card that does not print otherwise still means.
 * `'entire'` is the printed "any creature entirely within the cloud" (Cloud of Darkness): every square of
 * the footprint has to be a zone square, so a Large creature straddling the edge is outside. A Medium
 * creature occupies one square and answers both readings the same way.
 *
 * `cells` is the caller's already-built footprint key set (the call sites all have one to hand).
 */
export function insideZone(z: Zone, cells: Set<string>, c?: Combatant): boolean {
  // 0.8.318 (round 3): a zone reaches as far up as its area did (`Zone.band`); a creature above it or below it is not in it.
  if (c && z.band && !inVerticalBand(c, z.band.low, z.band.high)) return false;
  if (z.effects.occupancy !== 'entire') return z.cells.some(k => cells.has(k));
  const zoneCells = new Set(z.cells);
  return cells.size > 0 && [...cells].every(k => zoneCells.has(k));
}

/**
 * 0.8.318 (round 3): the levels a zone reaches (`Zone.band`) — as far up and down as the area that made it reached
 * across, the reading `areaCaught` (engine/attack.ts) gives the attack itself: an area burst N reaches N squares either
 * way of its origin's level (a creature's height when one holds the square, else the ground there); a close burst N, N
 * squares beyond its maker's column; a close blast N, N − 1. A wall and any other shape reach every height — the maps
 * carry no heights for them — and so does a zone saved before this (no band).
 */
export function zoneBandFor(ctx: Ctx, shape: AreaSpec, anchor: Combatant, origin: Cell | null | undefined): { low: number; high: number } | undefined {
  switch (shape.kind) {
    case 'areaBurst': {
      let level = heightOf(anchor);
      if (origin) {
        const holder = ctx.living().find(c => footprintCells(c.pos, c.sizeCells).some(f => f.x === origin.x && f.y === origin.y));
        level = holder ? heightOf(holder) : (ctx.s.battlefield.elevation?.[keyOf(origin)] ?? 0);
      }
      return { low: level - shape.size, high: level + shape.size };
    }
    case 'closeBurst': return { low: heightOf(anchor) - shape.size, high: topOf(anchor) + shape.size };
    case 'closeBlast': return { low: heightOf(anchor) - (shape.size - 1), high: topOf(anchor) + (shape.size - 1) };
    default: return undefined;
  }
}

type ZoneField = keyof NonNullable<ZoneEffects['filters']>;

/** Who a zone/aura field applies to: the field's own filter (Appendix D #2),
 *  else the shared `filter`, else enemies of the owner. */
export function zoneFilterMatches(effects: ZoneEffects, owner: Combatant, c: Combatant, field?: ZoneField): boolean {
  // "You are immune to these effects" (Cloud of Darkness, FRPG): the maker is exempt from its own zone, whatever
  // side the filter names. A printed exemption for the owner alone; nothing infers it.
  if (effects.exceptOwner && c.id === owner.id) return false;
  // 0.8.365 (lane Z2): a table for some creatures only ("Undead and shadow creatures treat the zone as difficult terrain").
  if (effects.only && !zoneOnlyMatches(effects.only, owner, c)) return false;
  const f = (field ? effects.filters?.[field] : undefined) ?? effects.filter ?? 'enemy';
  if (f === 'creature') return true;
  if (f === 'enemy') return c.side !== owner.side;
  // S6: "you and your allies" includes the owner; "you" is the owner alone.
  if (f === 'allyOrSelf') return c.side === owner.side;
  if (f === 'self') return c.id === owner.id;
  return c.side === owner.side && c.id !== owner.id;
}

/** Apply a zone/aura's effects to one creature. */
function applyZoneEffects(ctx: Ctx, ownerId: CombatantId, effects: Effect[] | undefined, target: Combatant, label: string, where: 'aura' | 'zone'): void {
  if (!effects?.length) return;
  for (const e of effects) applyEffect(ctx, e, { actorId: ownerId, targetId: target.id, label, where, attackKind: null });
}

/** 0.8.330 (`ZoneEffects.oncePerTurn`, Cloud of Daggers): has this creature already had the zone's damage in the turn
 *  under way? Records the receipt when it has not. A zone without the rule never spends one. */
function zoneTickSpent(ctx: Ctx, z: Zone, c: Combatant, fx: ZoneEffects = z.effects): boolean {
  if (!fx.oncePerTurn && !fx.oncePerRound) return false;
  // 0.8.363 (T2 item 5): "once per round" — one receipt across every turn of the round.
  const turn = fx.oncePerRound ? `${ctx.s.round}:` : `${ctx.s.round}:${ctx.s.turnIndex}:`;
  const kept = (z.tickedThisTurn ?? []).filter(k => k.startsWith(turn));
  if (kept.includes(`${turn}${c.id}`)) { z.tickedThisTurn = kept; return true; }
  z.tickedThisTurn = [...kept, `${turn}${c.id}`];
  return false;
}

/** 0.8.330: the aura counterpart of `zoneTickSpent` — the enter receipt (`aura:<owner>:<aura>` on the creature's turn
 *  list) is spent by a start or end tick too, when the aura says its damage lands once per turn. */
function auraTickSpent(ownerId: CombatantId, auraId: string, c: Combatant): boolean {
  const key = `aura:${ownerId}:${auraId}`;
  // 0.8.330 (lane pn-wrong-auto-2): once per TURN — any creature's turn (`triggersFiredAnyTurn`, cleared at the start of
  // every turn), as a zone's receipts are. The creature's own-turn list made it once per mover ROUND.
  const fired = (c.history.triggersFiredAnyTurn ??= []);
  if (fired.includes(key)) return true;
  fired.push(key);
  return false;
}

/** Called when a creature's position changes: zone/aura enter effects (once per turn).
 *  0.8.330 (lane pn-wrong-auto-2): ENTERING is a step from outside (RC: a creature enters a zone or an aura when it moves
 *  into it). A step WITHIN one is not an entry — a creature that began its turn in a zone and stepped across it took the
 *  zone's enter damage on its first step. `history.zonePos` is the square the last check saw it in; "was inside" is read
 *  there against the zone's or aura's area as it stands now (one that moved onto a creature was not entered by it). */
export function enterZonesAndAuras(ctx: Ctx, mover: Combatant): void {
  const cells = new Set(footprintCells(mover.pos, mover.sizeCells).map(keyOf));
  // Never looked at yet: where its turn began (a zone laid on it before it moved).
  const prev = mover.history.zonePos ?? mover.history.turnStartPos ?? null;
  mover.history.zonePos = { x: mover.pos.x, y: mover.pos.y };
  const moved = !!prev;
  const prevCells = prev ? new Set(footprintCells(prev, mover.sizeCells).map(keyOf)) : null;
  /** The mover as it stood at `prev` (an aura's reach is measured from where the creature is). */
  const atPrev = (): Combatant => ({ ...mover, pos: { ...mover.pos, x: prev!.x, y: prev!.y } });
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner) continue;
    if (!insideZone(z, cells, mover)) continue;
    if (moved && prevCells && !z.effects.movesWithin && insideZone(z, prevCells, mover)) continue;
    // 0.8.351 (O-GRAMMAR-C item 1): a two-sided zone's tables — each side's enter tick under its own filter.
    const tables = zoneTickTables(z).filter(fx => zoneFilterMatches(fx, owner, mover, 'onEnter'));
    if (!tables.length) continue;
    if (z.enteredThisTurn.includes(mover.id)) continue;
    z.enteredThisTurn.push(mover.id);
    ctx.emit({ type: 'ZoneEntered', zoneId: z.id, combatantId: mover.id });
    for (const fx of tables) {
      if (fx.onEnter?.length && !zoneTickSpent(ctx, z, mover, fx)) {
        ctx.emit({ type: 'ZoneTicked', zoneId: z.id, combatantId: mover.id, when: 'enter' });
        applyZoneEffects(ctx, z.ownerId, fx.onEnter, mover, z.label, 'zone');
      }
    }
    fireTriggers(ctx, { when: 'entersZone', subjectId: mover.id, otherId: z.ownerId, phase: 'reaction' });
  }
  for (const owner of ctx.living()) {
    if (owner.id === mover.id) continue;
    for (const aura of owner.passives.auras) {
      if (!auraActive(owner, aura)) continue;
      if (!auraReaches(ctx, owner, aura.radius, mover)) continue;
      if (!zoneFilterMatches(aura.effects, owner, mover, 'onEnter')) continue;
      if (moved && auraReaches(ctx, owner, aura.radius, atPrev())) continue;
      if (auraTickSpent(owner.id, aura.id, mover)) continue;
      ctx.emit({ type: 'AuraEntered', ownerId: owner.id, auraId: aura.id, combatantId: mover.id });
      if (aura.effects.onEnter?.length) {
        ctx.emit({ type: 'AuraTicked', ownerId: owner.id, auraId: aura.id, combatantId: mover.id, when: 'enter' });
        applyZoneEffects(ctx, owner.id, aura.effects.onEnter, mover, aura.label, 'aura');
      }
      fireTriggers(ctx, { when: 'entersAura', subjectId: mover.id, otherId: owner.id, phase: 'reaction' });
    }
  }
}

/** Start-of-turn ticks for the zones/auras the creature stands in. */
export function tickZonesAndAurasAtTurnStart(ctx: Ctx, c: Combatant): void {
  const cells = new Set(footprintCells(c.pos, c.sizeCells).map(keyOf));
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner || !insideZone(z, cells, c)) continue;
    // 0.8.351 (O-GRAMMAR-C item 1): each of a two-sided zone's tables ticks under its own filter.
    for (const fx of zoneTickTables(z)) {
      if (!zoneFilterMatches(fx, owner, c, 'onStartTurn')) continue;
      // 0.8.330: "a creature can take this damage only once per turn" — the start tick spends the turn's one receipt.
      if (fx.onStartTurn?.length && zoneTickSpent(ctx, z, c, fx)) continue;
      if (fx.onStartTurn?.length) {
        ctx.emit({ type: 'ZoneTicked', zoneId: z.id, combatantId: c.id, when: 'start' });
        applyZoneEffects(ctx, z.ownerId, fx.onStartTurn, c, z.label, 'zone');
      }
    }
  }
  for (const owner of ctx.living()) {
    if (owner.id === c.id) continue;
    for (const aura of owner.passives.auras) {
      if (!auraActive(owner, aura)) continue;
      if (!auraReaches(ctx, owner, aura.radius, c) || !zoneFilterMatches(aura.effects, owner, c, 'onStartTurn')) continue;
      // 0.8.330 (`ZoneEffects.oncePerTurn`): the aura's damage once per creature per turn — the enter receipt, shared.
      if (aura.effects.oncePerTurn && aura.effects.onStartTurn?.length && auraTickSpent(owner.id, aura.id, c)) continue;
      ctx.emit({ type: 'AuraTicked', ownerId: owner.id, auraId: aura.id, combatantId: c.id, when: 'start' });
      if (aura.effects.onStartTurn?.length) applyZoneEffects(ctx, owner.id, aura.effects.onStartTurn, c, aura.label, 'aura');
    }
  }
  // 0.8.363 (T2 item 5): the zones THIS creature owns that act at the start of its own turn, on everyone inside.
  tickOwnedZones(ctx, c, 'onOwnerStartTurn');
  // S7 (summon.conjuration): "Any creature that starts its turn adjacent to the sphere takes 1d4 + Intelligence
  // modifier fire damage" — a conjuration's own aura, ticked like a zone (`ZoneTicked` keyed by the conjuration).
  for (const cj of ctx.s.conjurations) {
    const owner = cj.aura?.effects.onStartTurn?.length ? ctx.maybe(cj.ownerId) : null;
    if (!owner || !cj.aura || !conjurationAuraCells(cj).some(k => cells.has(k)) || !zoneFilterMatches(cj.aura.effects, owner, c, 'onStartTurn')) continue;
    ctx.emit({ type: 'ZoneTicked', zoneId: cj.id, combatantId: c.id, when: 'start' });
    applyZoneEffects(ctx, cj.ownerId, cj.aura.effects.onStartTurn, c, cj.label, 'zone');
  }
}

/**
 * 0.8.363 (lane T2 item 5 — Rain of Colorless Fire: "At the start of your turn, each creature within the zone takes 3d10 +
 * your Wisdom modifier fire damage"; Living Caltrop Swarm: "any creature within the zone at the end of your next turn
 * takes …"): a zone that acts on the OWNER's turn — every creature inside that the field's filter matches, each once (the
 * zone's once-per-turn receipt counts it). `ownerTickNext`: not on the turn the zone was made.
 */
export function tickOwnedZones(ctx: Ctx, owner: Combatant, field: 'onOwnerStartTurn' | 'onOwnerEndTurn'): void {
  for (const z of [...ctx.s.zones]) {
    if (z.ownerId !== owner.id) continue;
    for (const fx of zoneTickTables(z)) {
      const list = fx[field];
      if (!list?.length) continue;
      if (fx.ownerTickNext && field === 'onOwnerEndTurn' && z.createdRound === ctx.s.round) continue;
      for (const x of ctx.living()) {
        const cells = new Set(footprintCells(x.pos, x.sizeCells).map(keyOf));
        if (!insideZone(z, cells, x) || !zoneFilterMatches(fx, owner, x, field)) continue;
        if (zoneTickSpent(ctx, z, x, fx)) continue;
        ctx.emit({ type: 'ZoneTicked', zoneId: z.id, combatantId: x.id, when: field === 'onOwnerStartTurn' ? 'ownerStart' : 'ownerEnd' });
        applyZoneEffects(ctx, z.ownerId, list, x, z.label, 'zone');
      }
    }
  }
}

export function tickZonesAtTurnEnd(ctx: Ctx, c: Combatant): void {
  const cells = new Set(footprintCells(c.pos, c.sizeCells).map(keyOf));
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner || !insideZone(z, cells, c)) continue;
    // 0.8.351 (O-GRAMMAR-C item 1): each of a two-sided zone's tables ticks under its own filter.
    for (const fx of zoneTickTables(z)) {
      if (!zoneFilterMatches(fx, owner, c, 'onEndTurn')) continue;
      // 0.8.330: the end tick shares that receipt too (entered or started this turn: no second helping).
      if (fx.onEndTurn?.length && zoneTickSpent(ctx, z, c, fx)) continue;
      if (fx.onEndTurn?.length) {
        ctx.emit({ type: 'ZoneTicked', zoneId: z.id, combatantId: c.id, when: 'end' });
        applyZoneEffects(ctx, z.ownerId, fx.onEndTurn, c, z.label, 'zone');
      }
    }
  }
  // Auras with end-of-turn effects (swarm attacks: "each enemy that ends
  // its turn in the aura").
  for (const owner of ctx.living()) {
    if (owner.id === c.id) continue;
    for (const aura of owner.passives.auras) {
      if (!aura.effects.onEndTurn?.length || !auraActive(owner, aura)) continue;
      if (!auraReaches(ctx, owner, aura.radius, c) || !zoneFilterMatches(aura.effects, owner, c, 'onEndTurn')) continue;
      if (aura.effects.oncePerTurn && auraTickSpent(owner.id, aura.id, c)) continue;
      ctx.emit({ type: 'AuraTicked', ownerId: owner.id, auraId: aura.id, combatantId: c.id, when: 'end' });
      applyZoneEffects(ctx, owner.id, aura.effects.onEndTurn, c, aura.label, 'aura');
    }
  }
  // S7: a conjuration's own aura at the turn's end.
  for (const cj of ctx.s.conjurations) {
    const owner = cj.aura?.effects.onEndTurn?.length ? ctx.maybe(cj.ownerId) : null;
    if (!owner || !cj.aura || !conjurationAuraCells(cj).some(k => cells.has(k)) || !zoneFilterMatches(cj.aura.effects, owner, c, 'onEndTurn')) continue;
    ctx.emit({ type: 'ZoneTicked', zoneId: cj.id, combatantId: c.id, when: 'end' });
    applyZoneEffects(ctx, cj.ownerId, cj.aura.effects.onEndTurn, c, cj.label, 'zone');
  }
}

/** Resistances granted by the auras/zones a creature stands in ("any ally within the aura gains resist 5 lightning"). */
export function zoneResistancesFor(ctx: Ctx, c: Combatant): Array<{ type: string; value: number; label: string }> {
  const out: Array<{ type: string; value: number; label: string }> = [];
  const cells = new Set(footprintCells(c.pos, c.sizeCells).map(keyOf));
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner || !z.effects.resist?.length || !insideZone(z, cells, c) || !zoneFilterMatches(z.effects, owner, c)) continue;
    for (const r of z.effects.resist) out.push({ type: r.type, value: r.value, label: `${z.label}: resist ${r.value} ${r.type}` });
  }
  for (const owner of ctx.living()) {
    if (owner.id === c.id && !owner.passives.auras.some(a => a.effects.filter === 'creature')) { /* an aura's owner is inside its own aura only when the filter says creature */ }
    for (const aura of owner.passives.auras) {
      if (!aura.effects.resist?.length || !auraActive(owner, aura)) continue;
      const inside = owner.id === c.id ? (aura.effects.filter === 'creature' || aura.effects.filter === 'ally') : [...cells].some(k => auraCellsOf(owner, aura.radius).has(k)) && zoneFilterMatches(aura.effects, owner, c);
      if (!inside) continue;
      for (const r of aura.effects.resist) out.push({ type: r.type, value: r.value, label: `${aura.label}: resist ${r.value} ${r.type}` });
    }
  }
  return out;
}

/** Save bonus from the auras/zones a creature stands in. */
export function zoneSaveBonusFor(ctx: Ctx, c: Combatant): number {
  let best = 0;
  // 0.8.351 (O-LEADERS): Strength in Numbers' counted bonus (`saveBonusPer`) is UNTYPED and from its own named element, so it
  // ADDS to another aura's or zone's save bonus (RC pp.27–28: untyped bonuses stack unless they come from the same named
  // element); two such auras (two gatekeepers) are the same element and do not stack with each other — the higher counts.
  let counted = 0;
  const cells = new Set(footprintCells(c.pos, c.sizeCells).map(keyOf));
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (owner && z.effects.saveBonus && insideZone(z, cells, c) && zoneFilterMatches(z.effects, owner, c)) best = Math.max(best, z.effects.saveBonus);
  }
  for (const owner of ctx.living()) {
    for (const aura of owner.passives.auras) {
      if ((!aura.effects.saveBonus && !aura.effects.saveBonusPer) || !auraActive(owner, aura)) continue;
      const inside = owner.id === c.id ? (aura.effects.filter === 'creature' || aura.effects.filter === 'ally') : [...cells].some(k => auraCellsOf(owner, aura.radius).has(k)) && zoneFilterMatches(aura.effects, owner, c);
      // 0.8.348 (D-LEADERS, Strength in Numbers): a bonus counted now (`saveBonusPer`).
      if (inside && aura.effects.saveBonusPer) counted = Math.max(counted, auraSaveBonus(ctx, owner, aura));
      else if (inside) best = Math.max(best, auraSaveBonus(ctx, owner, aura));
    }
  }
  return best + counted;
}

/** Zone attack penalty / concealment for a creature standing inside.
 *  `opts.targetIds` (the attack being made) lets Defender Aura waive its
 *  penalty when the attack includes an aura owner (Appendix D #20). */
export function zoneStatesFor(ctx: Ctx, c: Combatant, opts: { targetIds?: CombatantId[]; /** 0.8.351 (O-ITEMS — Shadowdance Armor: "You can see perfectly in this area"): the creature looking in; a zone that exempts its owner (`exceptOwner`) conceals nobody from that owner. */ viewerId?: CombatantId } = {}): { attackPenalty: number; concealment: boolean } {
  const cells = new Set(footprintCells(c.pos, c.sizeCells).map(keyOf));
  let attackPenalty = 0, concealment = false;
  const concealed = (fx: ZoneEffects, owner: Combatant): boolean => {
    const f = fx.filters?.concealment ?? fx.filter;
    return !f || zoneFilterMatches(fx, owner, c, 'concealment');
  };
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner) continue;
    // 0.8.365 (lane Z2): "Creatures in the zone or adjacent to it take a -2 penalty" (`orAdjacent`) — the penalty reaches
    // a creature beside the zone too.
    if (!insideZone(z, cells, c)) {
      const beside = (): boolean => z.cells.some(k => { const [x, y] = k.split(',').map(Number); return [...cells].some(f => { const [fx, fy] = f.split(',').map(Number); return Math.max(Math.abs(fx - x), Math.abs(fy - y)) === 1; }); });
      if (z.effects.orAdjacent && z.effects.attackPenalty && zoneFilterMatches(z.effects, owner, c, 'attackPenalty') && beside())
        attackPenalty = Math.max(attackPenalty, Math.abs(z.effects.attackPenalty));
      // 0.8.365 (lane Z3): "… and squares adjacent to it are lightly obscured" (`ringConcealment`) — a creature in the ring
      // beside the zone has concealment.
      if (z.effects.ringConcealment && !(z.effects.exceptOwner && opts.viewerId === z.ownerId) && beside()) concealment = true;
      continue;
    }
    // 0.8.365 (lane Z2): "Your allies don't take this penalty while adjacent to your spirit companion" (`penaltyExempt`).
    const exemptByCompanion = z.effects.penaltyExempt === 'alliesByCompanion' && c.side === owner.side && c.id !== owner.id && adjacentToCompanion(ctx.s, c, owner.id);
    if (z.effects.attackPenalty && !exemptByCompanion && zoneFilterMatches(z.effects, owner, c, 'attackPenalty')) attackPenalty = Math.max(attackPenalty, Math.abs(z.effects.attackPenalty));
    if (z.effects.concealment && concealed(z.effects, owner) && !(z.effects.exceptOwner && opts.viewerId === z.ownerId)) concealment = true;
  }
  for (const owner of ctx.living()) {
    if (owner.id === c.id) continue;
    for (const aura of owner.passives.auras) {
      if (!auraActive(owner, aura)) continue;
      const ac = auraCellsOf(owner, aura.radius);
      if (![...cells].some(k => ac.has(k))) continue;
      if (aura.effects.attackPenalty && zoneFilterMatches(aura.effects, owner, c, 'attackPenalty')) {
        let exempt = false;
        if (aura.effects.exemptIfMarked && c.marks.markedBy) exempt = true;
        if (aura.effects.unlessTargets === 'auraOwner' && opts.targetIds?.length) {
          const owners = ctx.living().filter(o => o.side === owner.side && o.passives.auras.some(a => a.label === aura.label && auraActive(o, a)));
          if (opts.targetIds.some(id => owners.some(o => o.id === id))) exempt = true;
        }
        if (!exempt) attackPenalty = Math.max(attackPenalty, Math.abs(aura.effects.attackPenalty));
      }
      if (aura.effects.concealment && concealed(aura.effects, owner)) concealment = true;
    }
  }
  return { attackPenalty, concealment };
}

export function endZone(ctx: Ctx, zone: Zone, reason: string): void {
  // 0.8.365 (lane Z3): "When the zone ends, each creature within the zone takes …" — while it still stands.
  if (ctx.s.zones.some(z => z.id === zone.id)) zoneEnded1206(ctx, zone, reason);
  ctx.s.zones = ctx.s.zones.filter(z => z.id !== zone.id);
  const owner = ctx.maybe(zone.ownerId);
  if (owner) for (const p of owner.powers) if (p.sustaining === zone.id) p.sustaining = null;
  ctx.invalidateTerrain();
  ctx.emit({ type: 'ZoneEnded', zoneId: zone.id, reason });
  // S6: whatever creatures had while inside ends with the zone.
  // 0.8.348 (D-GRAMMAR item 2): and what its owner had "until the zone ends".
  if (zone.effects.whileInside?.length || Object.values(ctx.s.combatants).some(c => c.conditions.some(x => x.duration.kind === 'while' && x.duration.zoneId === zone.id))) checkContingentDurations(ctx);
}

// ── Shifts / teleports chosen by the engine ───────────────────────────────

/** Cells the mover can reach in up to `budget` squares of ordinary steps
 *  (walls, doors, occupancy and difficult terrain honoured), with the cost.
 *  0.8.306: each entry also carries the cell it was reached FROM, so the step
 *  chain to any of them can be rebuilt (`trailTo`) — an effect-driven move
 *  lands on a destination rather than walking, and a card that lays a trail
 *  ("The squares you leave become a zone") needs the squares in between. */
export function reachableWithin(ctx: Ctx, mover: Combatant, budget: number, flying = false, from?: Cell, shifting = false): Map<string, { cell: Cell; cost: number; via: string | null }> {
  const t = ctx.terrain();
  const start = from ? { x: from.x, y: from.y } : { x: mover.pos.x, y: mover.pos.y };
  const out = new Map<string, { cell: Cell; cost: number; via: string | null }>();
  const via = new Map<string, string | null>([[keyOf(start), null]]);
  const frontier: Array<{ cell: Cell; cost: number }> = [{ cell: start, cost: 0 }];
  const seen = new Map<string, number>([[keyOf(start), 0]]);
  while (frontier.length) {
    frontier.sort((a, b) => a.cost - b.cost || a.cell.y - b.cell.y || a.cell.x - b.cell.x);
    const cur = frontier.shift()!;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nxt = { x: cur.cell.x + dx, y: cur.cell.y + dy };
      const k = keyOf(nxt);
      // pass69 (movement GAP-2): a cell-keyed reachability search cannot carry the 1-2-1 diagonal parity, so
      // under the house rule it costs every diagonal at 2 — short rather than illegal.
      // 0.8.342: a shift's squares pass as a shift's do (Pitted Flowstone's "shift through enemies' spaces").
      const chk = checkStep(ctx.s, t, mover, cur.cell, nxt, flying, false, shifting, 'pessimistic');
      if (!chk.ok) continue;
      const cost = cur.cost + chk.cost;
      if (cost > budget) continue;
      const prev = seen.get(k);
      if (prev != null && prev <= cost) continue;
      seen.set(k, cost);
      via.set(k, keyOf(cur.cell));
      if (canOccupy(ctx.s, t, mover, nxt).ok) out.set(k, { cell: nxt, cost, via: via.get(k) ?? null });
      frontier.push({ cell: nxt, cost });
    }
  }
  for (const [k, v] of out) v.via = via.get(k) ?? null;
  return out;
}

/**
 * 0.8.306 (Salamander Charge): THE SQUARES A MOVE LEAVES — the step chain from `start` to `end`
 * through the same reachability search that offered the destination, less the square the mover ends in ("The
 * squares you leave become a zone", RC p.??? has no rule of its own: the card says which squares). An
 * effect-driven move lands on a destination instead of walking step by step, so the trail is rebuilt here; a
 * destination the search cannot reach (a teleport, a square the budget no longer covers) leaves the start
 * square alone, which is the one square the mover certainly left.
 */
export function trailCells(reach: Map<string, { cell: Cell; cost: number; via: string | null }>, start: Cell, end: Cell): Cell[] {
  const startKey = keyOf(start);
  const endKey = keyOf(end);
  if (endKey === startKey) return [];
  const chain: string[] = [];
  let k: string | null = endKey;
  const guard = new Set<string>();
  while (k && k !== startKey && !guard.has(k)) {
    guard.add(k);
    chain.push(k);
    k = reach.get(k)?.via ?? null;
  }
  if (k !== startKey) return [start];
  // The chain runs end → start; the squares LEFT are every one of them but the end, plus the start itself.
  const left = chain.slice(1).reverse().map(s => { const [x, y] = s.split(',').map(Number); return { x, y }; });
  return [start, ...left];
}

export interface EngineShiftOpts {
  /** Where the shift should land (default: away from enemies). */
  destination?: MoveDestination;
  /** The creature `adjacentToTarget`/`towardTarget` refer to. */
  targetId?: CombatantId | null;
  /** The actor `adjacentToSelf` refers to (for target-moving riders). */
  actorId?: CombatantId | null;
  /** The square `vacatedByTarget` refers to. */
  vacated?: Cell | null;
  flying?: boolean;
  /** S5: the creature the destination is measured from when it is neither the target nor the actor (an ally, the
   *  triggering creature). */
  anchorId?: CombatantId | null;
  /** S5: the legal landing squares already computed (`moveCandidates`); the heuristic picks among them. */
  candidates?: Cell[];
  /** S5: the destination is the card's (a square that misses it is not legal) rather than the heuristic's (the
   *  best square stands even when none satisfies the aim). */
  strict?: boolean;
}

/** Engine-chosen shift of up to `squares` along a legal path (Appendix D #5/#16):
 *  by default the reachable cell farthest from the nearest enemy (Goblin
 *  Tactics / Dragonshield Tactics); `towardId` or a destination changes the
 *  aim. Returns the square the move should end in, or null when there is none.
 *  Phase 3 (movement pass): it only PICKS the square — the caller walks there
 *  (`startEffectWalk`), square by square. */
export function engineMoveCell(ctx: Ctx, mover: Combatant, squares: number, towardId?: CombatantId | null, opts: EngineShiftOpts = {}): Cell | null {
  if (squares <= 0) return null;
  const enemies = ctx.living().filter(c => c.side !== mover.side && c.kind !== 'object');
  const dest = opts.destination ?? (towardId ? 'towardTarget' : 'awayFromEnemies');
  const anchorId = opts.anchorId ?? (dest === 'adjacentToSelf' ? opts.actorId ?? null : opts.targetId ?? towardId ?? null);
  const anchor = anchorId ? ctx.maybe(anchorId) : null;
  const reach = reachableWithin(ctx, mover, squares, opts.flying);
  const allowed = opts.candidates ? new Set(opts.candidates.map(keyOf)) : null;
  const adjacentKind = dest === 'adjacentToTarget' || dest === 'adjacentToSelf' || dest === 'adjacentToAlly' || dest === 'adjacentToTriggering' || dest === 'adjacentToCompanion' || dest === 'adjacentToEnemy';
  const within = /^within(\d+)Of/.exec(dest);
  let best: Cell | null = null, bestScore = -Infinity;
  for (const { cell: c, cost } of reach.values()) {
    if (allowed && !allowed.has(keyOf(c))) continue;
    let score: number;
    if (dest === 'vacatedByTarget' || dest === 'vacated') {
      if (!opts.vacated || c.x !== opts.vacated.x || c.y !== opts.vacated.y) continue;
      score = 1;
    }
    else if ((adjacentKind || dest === 'towardTarget' || dest === 'towardCompanion' || within) && anchor) {
      const d = Math.max(0, chebyshev(c, anchor.pos) - (anchor.sizeCells - 1));
      if (adjacentKind && d > 1) score = -100 - d - cost * 0.01;
      else if (within) score = (d <= parseInt(within[1], 10) ? 0 : -100) + enemies.reduce((m, e) => Math.min(m, chebyshev(c, e.pos)), 99) - cost * 0.01;
      else score = -d - cost * 0.01;
    }
    else if (dest === 'notAdjacentToEnemies') {
      const near = enemies.reduce((m, e) => Math.min(m, Math.max(0, chebyshev(c, e.pos) - (e.sizeCells - 1))), 99);
      score = (near <= 1 ? -100 : 0) + near - cost * 0.01;
    }
    else score = enemies.reduce((m, e) => Math.min(m, chebyshev(c, e.pos)), 99) - cost * 0.01;
    if (score > bestScore) { bestScore = score; best = c; }
  }
  if (!best) return null;
  if (dest === 'awayFromEnemies' && enemies.length && bestScore <= enemies.reduce((m, e) => Math.min(m, chebyshev(mover.pos, e.pos)), 99)) {
    // Nowhere farther than here: a shift that gains nothing is not taken.
    return null;
  }
  if (bestScore <= -100 && opts.strict) return null;
  return best;
}

/** Engine-chosen teleport destination within `squares` with line of sight. */
export function pickTeleportCell(ctx: Ctx, mover: Combatant, squares: number, dest: MoveDestination, anchor: Combatant | null, vacated: Cell | null, candidates?: Cell[]): Cell | null {
  const t = ctx.terrain();
  // 0.8.330 (lane pn-wrong-auto-2 — Keeper's Mantle: "You teleport 5 squares"): the engine's own pick is never the square
  // the mover stands in. A teleport that lands where it started did not happen — the keeper "teleported" in place, beside
  // the enemy it meant to leave, and the log said it teleported. Another square, or none (the caller reports it).
  const here = (c: Cell): boolean => c.x === mover.pos.x && c.y === mover.pos.y;
  if (dest === 'vacatedByTarget' || dest === 'vacated') return vacated && !here(vacated) && chebyshev(vacated, mover.pos) <= squares && canOccupy(ctx.s, t, mover, vacated).ok ? vacated : null;
  if ((dest === 'adjacentToTarget' || dest === 'adjacentToSelf' || dest === 'adjacentToAlly' || dest === 'adjacentToTriggering' || dest === 'adjacentToCompanion' || dest === 'adjacentToEnemy') && anchor) {
    const cell = nearestAdjacentCell(ctx.s, t, mover, anchor);
    if (cell && !here(cell)) return chebyshev(cell, mover.pos) <= squares ? cell : null;
    // Already beside the anchor: another square beside it, the nearest first.
    const beside = (candidates ?? moveCandidates(ctx, mover, 'teleport', squares, dest, anchor, vacated))
      .filter(c => !here(c) && Math.max(0, chebyshev(c, anchor.pos) - (anchor.sizeCells - 1)) <= 1)
      .sort((p, q) => chebyshev(p, mover.pos) - chebyshev(q, mover.pos) || p.y - q.y || p.x - q.x);
    return beside[0] ?? null;
  }
  const enemies = ctx.living().filter(c => c.side !== mover.side && c.kind !== 'object');
  const cells = (candidates ?? moveCandidates(ctx, mover, 'teleport', squares, dest, anchor, vacated)).filter(c => !here(c));
  let best: Cell | null = null, bestScore = -Infinity;
  for (const c of cells) {
    const score = (dest === 'towardTarget' || dest === 'towardCompanion') && anchor ? -chebyshev(c, anchor.pos) : enemies.reduce((m, e) => Math.min(m, chebyshev(c, e.pos)), 99);
    if (score > bestScore) { bestScore = score; best = c; }
  }
  return best;
}

export function teleportTo(ctx: Ctx, mover: Combatant, cell: Cell): boolean {
  const t = ctx.terrain();
  if (!canOccupy(ctx.s, t, mover, cell).ok) return false;
  const from = { ...mover.pos };
  // 0.8.309: a teleport passes through NO squares (RC p.148). Leaving the previous move's path on the record
  // would let "adjacent to you at some point during the move" count squares this creature never crossed, so the
  // record becomes the one square it arrived in.
  mover.history.lastMovePath = [{ x: cell.x, y: cell.y }];
  // 0.8.351 (O-GRAMMAR-B item 2): "If you teleport on your turn" (Liberating Teleport) — `self.teleportedThisTurn`.
  if (ctx.turnId() === mover.id) mover.history.teleportedThisTurn = true;
  mover.history.lastTeleportFrom = { x: from.x, y: from.y };
  mover.pos = { x: cell.x, y: cell.y, elev: ctx.s.battlefield.elevation?.[keyOf(cell)] ?? 0 };
  releaseGrabsOf(ctx, mover, 'teleported');
  for (const inst of mover.conditions.filter(x => x.kind === 'grabbed')) endCondition(ctx, mover, inst.id, 'escaped');
  ctx.emit({ type: 'Teleported', combatantId: mover.id, from, to: { ...mover.pos } });
  afterPositionChange(ctx, mover, { forced: false });
  return true;
}

/**
 * 0.8.317 (round 2) — the one place a FINISHED movement fires `moved`, whatever moved the creature. RC: any time a
 * creature leaves a square to enter another it is moving — shifting, teleporting and being pushed are all movement
 * — which is why the cards that mean only the mover's own movement print "willingly". Before this, a walk, a run and
 * a shift by the Move command fired `moved`, and so did an effect-line teleport (0.8.317 round 1, with `movedBy`);
 * a push, pull or slide, a shift or walk a power made, a teleport by the Move command, a swap, a bull rush's follow,
 * a jump and a drag fired nothing — so "An ally within 5 squares of you moves or shifts" (Shared Momentum) or "If
 * the target moves on its next turn" answered some movement and not the rest.
 *
 * The payload says what KIND of movement it was, and the filters stay exact: `moveMode` is the mover's own mode
 * (walk/shift/run/teleport; null for a flight, a climb, a crawl, a drag or forced movement, so "whenever you shift"
 * never answers a slide); `movedBy` names the creature whose power moved it; `forced` marks a push, pull, slide or
 * drag. `TriggerFilter.willingOnly` ("moves willingly", "voluntarily") refuses both. A move that ends where it began
 * fires nothing.
 */
export function fireMoved(ctx: Ctx, mover: Combatant, fromPos: Cell, how: {
  mode: 'walk' | 'shift' | 'run' | 'teleport' | null; movedBy?: CombatantId | null; forced?: boolean;
  /** Review: the power that made the move (its class and keywords ride the payload: "you teleport using a swordmage
   *  power"), the attack whose swing made it (a readied action it sets off waits for the swing), and whether it was
   *  the mover's own move taken with a move action. */
  power?: PowerDef | null; attackId?: string | null; moveAction?: boolean;
}): void {
  if (fromPos.x === mover.pos.x && fromPos.y === mover.pos.y) return;
  if (mover.status.dead || mover.status.removed) return;
  const by = how.movedBy && how.movedBy !== mover.id ? how.movedBy : null;
  const powerClass = how.power?.className ? how.power.className.toLowerCase() : null;
  // Review: `otherId` is null for every `moved`. The pusher of a forced move rides `movedBy` only — as `otherId` it
  // read as the event's counterpart, so an "on its turn" test took the PUSHER's turn for the mover's, and an owner's
  // own "whenever you move" response was aimed at whoever pushed it.
  fireTriggers(ctx, {
    when: 'moved', subjectId: mover.id, otherId: null, fromPos: { x: fromPos.x, y: fromPos.y }, moveMode: how.mode, phase: 'reaction',
    ...(by ? { movedBy: by } : {}), ...(how.forced ? { forced: true } : {}),
    ...(how.power ? { powerId: how.power.id, powerName: how.power.name, keywords: how.power.keywords ?? [], ...(powerClass ? { powerClass } : {}) } : {}),
    ...(how.attackId ? { duringAttackId: how.attackId } : {}),
    ...(how.moveAction && !by && !how.forced ? { moveAction: true } : {}),
  });
}

// ── Effect dispatcher ─────────────────────────────────────────────────────

/**
 * S3 (damage.extraDice): while an attack is resolving its hit, `extra` damage a rider or a trigger deals
 * belongs to THAT attack — one intake, maximized with the rest on a critical hit — not a packet of its own.
 * The attack opens the sink around the pass that can produce such damage and folds what it collected into
 * the packet it applies; with no sink open (a trait's aura, a zone, a trigger outside an attack) `extra`
 * damage lands as its own automatic packet, which is what the text means there.
 */
let extraSink: { amount: number; types: string[]; maximize: boolean } | null = null;

export function openExtraDamageSink(maximize: boolean): void {
  extraSink = { amount: 0, types: [], maximize };
}

export function closeExtraDamageSink(): { amount: number; types: string[] } {
  const out = extraSink ? { amount: extraSink.amount, types: extraSink.types } : { amount: 0, types: [] };
  extraSink = null;
  return out;
}

/**
 * S4 (item.consumableUsage): "You apply the oil to one weapon. Until the end of the encounter, the next
 * time you hit with that weapon, …" — an `Effect.consume` with `applyTo: 'weapon'` does not act now: the
 * riders PRINTED AFTER IT ride the owner's next hit with that weapon. The compiler emits one flat list, so
 * the engine is what splits it: everything after the consume becomes the consume's `riders`. A consume
 * with any other `applyTo` ('self' — a potion drunk, a poison swallowed) leaves the list alone.
 */
export function applyEffects(ctx: Ctx, effects: Effect[] | undefined, env: EffectEnv): EffectPause | null {
  // S4 (fix stage): a consume's next-hit riders are named by the grammar on the consume itself
  // (Effect.consume.riders); the engine no longer folds whatever follows a consume into it — an
  // Augmenting Whetstone's standing enhancement is not a next-hit rider.
  // S5: a seat's move window parks the list — the effects after the move wait in the window's `pending.rest`
  // and run from the new square when it is answered.
  const list = effects ?? [];
  // SB1: "the grabbed creature" is whoever the actor holds as the list BEGINS — a throw in the list ends the grab.
  if (env.grabbedIds === undefined && list.some(e => (e as { who?: EffectWho }).who === 'grabbed')) {
    env.grabbedIds = [...(ctx.maybe(env.actorId)?.status.grabbing ?? [])];
  }
  for (let i = 0; i < list.length; i++) {
    const pause = applyEffect(ctx, list[i], env);
    if (pause) {
      // 0.8.342 (nested attacks pausable): a use this list made parked on a seat's window — what the list printed after
      // it waits for that use to finish (on the use's own record), not for the window, which may be a window inside the
      // use's own Effect line.
      if (pause.nested) { oweAfterNested(pause.nested, list.slice(i + 1), env, true); return pause; }
      const d = ctx.s.pendingDecisions.find(x => x.id === pause.decisionId);
      // pass69 residual 4: an either/or BRANCH window parks the remainder too — a rider printed after the
      // choice must not run before the seat has said which branch it took.
      // 0.8.317 (E1): APPEND, never replace — a window opened inside a wrapper (a `when` gate, an `areaEffect`) has
      // already been handed the rest of ITS list, and the rest of this one follows it.
      // Phase 3 (movement pass): a power's walk parked on a seat's opportunity-attack window holds the rest too.
      // 0.8.342 (round 2): and on a crossing offer's window (Pitted Flowstone's acid, `reaction` with the walk parked).
      if (d && (d.kind === 'forcedMoveDestination'||d.kind === 'moveDestination'||d.kind==='savePrompt'||d.kind==='chooseEffect'||d.kind==='areaAnchor'||d.kind==='opportunityAttack'||d.kind==='reaction') && d.pending) d.pending.rest = [...(d.pending.rest ?? []), ...list.slice(i + 1)];
      return pause;
    }
  }
  return null;
}

/** S5 (attack.targetingRule): the subjects of an effect, less the power's target when the text says "other than
 *  the target". */
function subjectsOf(ctx: Ctx, e: Effect, env: EffectEnv, fallback?: EffectWho): Combatant[] {
  const who = (e as { who?: EffectWho }).who ?? fallback;
  const except = (e as { except?: 'target' | 'hitThisList' }).except;
  // 0.8.301 (schema 68, Flurry of Blows' "one creature" / "one or two creatures"): a one-adjacent-enemy pick
  // that skips what this list already damaged, and one whose engine pick is the attack's own target first.
  if ((who === 'oneAdjacentEnemy' || who === 'oneEnemyAdjacentDuringMove') && !env.chosenId && (except === 'hitThisList' || (e as { prefer?: 'target' }).prefer === 'target')) {
    const pool = orderedAdjacentEnemies(ctx, e, env);
    return pool.length ? [pool[0]] : [];
  }
  // 0.8.297 (Starblade Flurry's "one enemy within 5 other than the target"): a ONE-creature pick
  // excludes the target BEFORE the engine picks — the best candidate was taken first and then dropped for being
  // the target, and the packet vanished whenever the nearest enemy was the one just hit.
  if (except === 'target' && env.targetId && !env.chosenId && who) {
    const within = parseWhoWithin(who);
    if (within?.count === 'one') {
      const actor = ctx.c(env.actorId);
      const pool = preferUnhit(env, withinCandidates(ctx, actor, env, within).filter(c => c.id !== env.targetId));
      return pool.length ? [pool[0]] : [];
    }
  }
  const out = resolveWho(ctx, who, env);
  return except === 'target' && env.targetId ? out.filter(c => c.id !== env.targetId) : out;
}

/** 0.8.297 (review finding): the engine's pick for a one-creature subject prefers a creature this effect list has
 *  not damaged yet (stable: the pool's own order otherwise). */
function preferUnhit(env: EffectEnv, pool: Combatant[]): Combatant[] {
  const hit = env.hitThisList;
  if (!hit?.length) return pool;
  return [...pool.filter(c => !hit.includes(c.id)), ...pool.filter(c => hit.includes(c.id))];
}

/** 0.8.301 (schema 68): the adjacent-enemy pool for a packet that says `except: 'hitThisList'` (a creature this
 *  list already damaged is out, not merely last) and/or `prefer: 'target'` (the attack's own target leads when it
 *  still stands adjacent; the rest prefer a fresh creature). The head of the list is the engine's pick and the
 *  chooser's default. */
function orderedAdjacentEnemies(ctx: Ctx, e: Effect, env: EffectEnv): Combatant[] {
  const actor = ctx.c(env.actorId);
  const except = (e as { except?: 'target' | 'hitThisList' }).except;
  const prefer = (e as { prefer?: 'target' }).prefer;
  // 0.8.308 (Whirling Step): the same ordering over the DURING-THE-SHIFT pool when that is the subject the card
  // names, so "one or two enemies …" reuses the flurry's one-window-at-a-time picks unchanged.
  const duringMove = (e as { who?: EffectWho }).who === 'oneEnemyAdjacentDuringMove';
  let pool = duringMove
    ? adjacentDuringMoveCandidates(ctx, actor, except === 'target' ? env.targetId ?? null : null)
    : adjacentEnemyCandidates(ctx, actor, except === 'target' ? env.targetId ?? null : null);
  if (except === 'hitThisList' && env.hitThisList?.length) pool = pool.filter(c => !env.hitThisList!.includes(c.id));
  pool = preferUnhit(env, pool);
  if (prefer === 'target' && env.targetId) {
    const t = pool.find(c => c.id === env.targetId);
    if (t) pool = [t, ...pool.filter(c => c.id !== t.id)];
  }
  return pool;
}

/** S5 (move.speedAndModes): how far a move-like effect reaches for this mover, resolved against the sheet — a
 *  count, the speed, half of it, an ability's modifier (added to the count), or `any` (as far as the destination
 *  needs: the map's longest side). */
export function resolveSquares(ctx: Ctx, mover: Combatant, actor: Combatant, e: { squares: MoveSquares; ability?: AbilityKey; plus?: number; times?: number; ownItem?: string; remainder?: true }, mode: 'shift' | 'teleport' | 'move' | 'fly'): number {
  const ms = movementState(mover);
  const base = mode === 'teleport' ? teleportRange(mover) : mode === 'fly' ? speedFor(mover, 'fly') : mode === 'shift' ? speedFor(mover, 'walk') : speedFor(mover, 'walk');
  let n: number;
  // 0.8.331: "twice your speed" multiplies the speed; a slowed mover's is 2 × 2 — a power that moves farther than the
  // speed is the run's case in the slowed ruling (ENGINE-SEMANTICS 0.8.321: "can use powers and take actions, such as
  // the run action, that allow you to move farther than your speed"), so the cap is the slowed speed times the same.
  const times = e.times && e.times > 1 && (e.squares === 'speed' || e.squares === 'halfSpeed') ? e.times : 1;
  if (e.squares === 'speed') n = base * times;
  else if (e.squares === 'halfSpeed') n = Math.floor(base / 2) * times;
  else if (e.squares === 'any') n = Math.max(ctx.s.battlefield.width, ctx.s.battlefield.height);
  else n = e.squares;
  if (e.ability) n += Math.max(0, abilityMod(actor.abilities[e.ability]));
  // 0.8.318 (owed round): "1 extra square" on top of the printed count (Companion Emplacement's beast line).
  if (e.plus) n += e.plus;
  // 0.8.351 (O-GRAMMAR-B item 2): the mover's own "when you shift, you can shift 1 extra square" (Moving Perfection).
  if (mode === 'shift' && e.squares !== 'any') n += shiftDistanceBonus(mover);
  // 0.8.349 (D-ITEMS — Eladrin Boots): "Add 2 to the maximum range of any teleport you make (other than that provided by
  // these boots)" — the owner's own teleport, not one the bonus's own item provides.
  if (mode === 'teleport' && mover.id === actor.id && e.squares !== 'any') {
    n += [...actor.modifiers, ...conditionModifiers(actor)].filter(m => m.applies === 'teleportDistance' && m.source !== e.ownItem).reduce((s, m) => s + m.value, 0);
  }
  if (mode !== 'teleport' && ms.speedCap != null) n = Math.min(n, ms.speedCap * times);
  // 0.8.351 (O-ITEMS — Sonic Burst): the rest of the move the card's before-line began this round.
  if (e.remainder) { const w = mover.history.lastEffectWalk; n -= w && w.round === ctx.s.round ? w.squares : 0; }
  return Math.max(0, n);
}

/** S5 (move.destinationChoice): the creature a destination is measured from. */
function destinationAnchor(ctx: Ctx, dest: MoveDestination | undefined, env: EffectEnv, mover: Combatant, actor: Combatant): Combatant | null {
  if (!dest) return null;
  if (dest === 'adjacentToSelf' || dest === 'awayFromEnemies') return actor;
  if (dest === 'adjacentToTriggering') return env.triggeringId ? ctx.maybe(env.triggeringId) : null;
  if (dest === 'adjacentToAlly') {
    // 0.8.314 (gCCNA75FaaVnTPzTAOhn — Impelling Force): "a space adjacent to ONE OF YOUR ALLIES"
    // is the ally of the creature using the power. The anchor was read off the MOVER, so a slide aimed at the
    // bard's friends looked for the slid monster's friends — the nearest other monster, usually one square
    // away, which is why a 5-square slide moved the Brain one square and asked nobody. The mover itself is
    // never the square's anchor ("you slide an ally to a space adjacent to an ally" means a different ally).
    const cands = allyCandidates(ctx, actor, mover).filter(c => c.id !== mover.id);
    return env.chosenId ? ctx.maybe(env.chosenId) : cands[0] ?? null;
  }
  // 0.8.348 (D-GRAMMAR item 12 — Betrayal "to a square adjacent to an enemy", Bat Aside "adjacent to one or more of its
  // allies"): an enemy of the creature using the power, other than the mover — the seat's pick, else the nearest to the mover.
  if (dest === 'adjacentToEnemy') return env.chosenId ? ctx.maybe(env.chosenId) : nearestEnemyAnchor(ctx, actor, mover);
  // S7 (summon.spiritCompanion): "to a space adjacent to your spirit companion", "toward your spirit companion" —
  // the owned creature, or (the spirit is a square, not a creature) a one-square ghost of the actor standing in it.
  if (dest === 'adjacentToCompanion' || dest === 'towardCompanion') {
    const spot = companionSpot(ctx.s, actor.id);
    if (!spot) return null;
    return spot.combatant ?? { ...actor, id: spot.id, pos: { x: spot.cells[0].x, y: spot.cells[0].y, elev: 0 }, sizeCells: 1 };
  }
  if (dest.startsWith('within') && dest.endsWith('OfSelf')) return actor;
  return env.targetId ? ctx.maybe(env.targetId) : null;
}

/** S5: does `cell` satisfy the destination the text names, for this mover? */
function destinationOk(ctx: Ctx, cell: Cell, dest: MoveDestination | undefined, mover: Combatant, anchor: Combatant | null, vacated: Cell | null, enemies: Combatant[], areaCells?: Cell[] | null): boolean {
  if (!dest || dest === 'awayFromEnemies') return true;
  // 0.8.296: "to a square in the blast" — the power's own area; with no area known (a use outside an attack) no
  // square qualifies, and the move says so rather than landing anywhere.
  if (dest === 'inArea') return !!areaCells?.some(a => a.x === cell.x && a.y === cell.y);
  // 0.8.330 (Dimensional Scramble): the ring around the power's own area (outside it, beside one of its squares), or the
  // area and its ring together; with no area known no square qualifies, as for `inArea`.
  if (dest === 'adjacentToArea' || dest === 'inOrAdjacentToArea' || dest === 'anotherInOrAdjacentToArea') {
    if (!areaCells?.length) return false;
    const inside = areaCells.some(a => a.x === cell.x && a.y === cell.y);
    if (inside) return dest !== 'adjacentToArea';
    return areaCells.some(a => chebyshev(a, cell) === 1);
  }
  const dTo = (c: Combatant): number => Math.max(0, chebyshev(cell, c.pos) - (c.sizeCells - 1));
  // 0.8.309: `vacated` (the square the ACTOR left) is the same shape of answer as `vacatedByTarget` — one named
  // square — and the caller has already resolved which square that is.
  if (dest === 'vacatedByTarget' || dest === 'vacated') return !!vacated && cell.x === vacated.x && cell.y === vacated.y;
  // 0.8.317 (E1): beside the square the mover stands in now — where it starts this move.
  if (dest === 'adjacentToStart') return chebyshev(cell, mover.pos) === 1;
  if (dest === 'adjacentToTarget' || dest === 'adjacentToSelf' || dest === 'adjacentToTriggering' || dest === 'adjacentToAlly' || dest === 'adjacentToCompanion' || dest === 'adjacentToEnemy') return !!anchor && dTo(anchor) <= 1;
  if (dest === 'towardTarget' || dest === 'towardCompanion') return !!anchor && dTo(anchor) < Math.max(0, chebyshev(mover.pos, anchor.pos) - (anchor.sizeCells - 1));
  if (dest === 'notAdjacentToEnemies') return !enemies.some(e => dTo(e) <= 1);
  const w = /^within(\d+)Of/.exec(dest);
  if (w) return !!anchor && dTo(anchor) <= parseInt(w[1], 10);
  return true;
}

/** S5 (move.destinationChoice): every square a move-like effect could legally end in — the seat's window lists
 *  them and the engine's heuristic picks among them. A shift or walk reaches along a path; a teleport lands
 *  anywhere in range with line of sight. */
/** 0.8.351 (T-WARLORD-B, Fearless Rescue: "move to THE NEAREST square from which you can attack the target"): of the legal
 *  destination squares, only those the cheapest walk reaches (the mover's own square, cost 0, when it is one of them). A
 *  teleport is measured in squares. Off (`on` false) the list is returned as it came. */
function nearestOnly(ctx: Ctx, mover: Combatant, mode: 'shift' | 'teleport' | 'move' | 'fly', squares: number, on: boolean, cells: Cell[]): Cell[] {
  if (!on || cells.length < 2) return cells;
  const here = { x: mover.pos.x, y: mover.pos.y };
  const reach = mode === 'teleport' ? null : reachableWithin(ctx, mover, squares, mode === 'fly', undefined, mode === 'shift');
  const cost = (c: Cell): number => (c.x === here.x && c.y === here.y) ? 0
    : reach ? (reach.get(keyOf(c))?.cost ?? Infinity) : Math.max(Math.abs(c.x - here.x), Math.abs(c.y - here.y));
  const best = Math.min(...cells.map(cost));
  return cells.filter(c => cost(c) === best);
}

export function moveCandidates(ctx: Ctx, mover: Combatant, mode: 'shift' | 'teleport' | 'move' | 'fly', squares: number, dest: MoveDestination | undefined, anchor: Combatant | null, vacated: Cell | null, areaCells?: Cell[] | null): Cell[] {
  const t = ctx.terrain();
  const enemies = ctx.living().filter(c => c.side !== mover.side && c.kind !== 'object');
  const out: Cell[] = [];
  // "Up to N squares" includes none: the mover's own square is a legal answer whenever the printed destination
  // allows it (the matrix's corridor offered a seat only squares that lost its attack, with no way to stay).
  const here = { x: mover.pos.x, y: mover.pos.y };
  // 0.8.330: "to ANOTHER square in or adjacent to the burst" is never the square the mover stands in.
  if (destinationOk(ctx, here, dest, mover, anchor, vacated, enemies, areaCells) && dest !== 'vacatedByTarget' && dest !== 'vacated' && dest !== 'towardTarget' && dest !== 'anotherInOrAdjacentToArea') out.push(here);
  if (mode === 'teleport') {
    for (let dy = -squares; dy <= squares; dy++) for (let dx = -squares; dx <= squares; dx++) {
      if (!dx && !dy) continue;
      const c = { x: mover.pos.x + dx, y: mover.pos.y + dy };
      if (!canOccupy(ctx.s, t, mover, c).ok || !sightToSquare(t, mover, c, ctx.s.battlefield.elevation?.[keyOf(c)] ?? 0)) continue;
      if (destinationOk(ctx, c, dest, mover, anchor, vacated, enemies, areaCells)) out.push(c);
    }
  } else {
    for (const { cell } of reachableWithin(ctx, mover, squares, mode === 'fly', undefined, mode === 'shift').values()) {
      if (destinationOk(ctx, cell, dest, mover, anchor, vacated, enemies, areaCells)) out.push(cell);
    }
  }
  return out.sort((p, q) => p.y - q.y || p.x - q.x);
}

/**
 * Phase 3 (PLAYABLE-NOTES-PLAN, movement pass): THE ROUTE of a power's own walk, flight or shift to `to` — the cheapest
 * chain of ordinary steps within `budget` (walls, doors, occupancy and difficult terrain honoured; an ally's square
 * passed through as the Move command may pass it), start excluded and `to` last; null when no chain reaches `to`.
 * The walk enters every square of it (`walkEffectMove`), so a route that keeps out of hazardous squares is taken
 * whenever one reaches `to` in budget — "move 3 squares" never meant through the fire when there was a way round.
 *
 * It replaces 0.8.309's `walkedPath`, which rebuilt the same chain AFTER the move had landed (for the record of the
 * squares passed, "adjacent to you at some point during the shift") and lost it at an ally's square, which the
 * reachability map lists only where the mover could end.
 */
function effectRoute(ctx: Ctx, mover: Combatant, from: Cell, to: Cell, budget: number, flying: boolean, shifting = false): Cell[] | null {
  const t = ctx.terrain();
  const hazard = new Set(ctx.s.battlefield.hazard);
  const startKey = keyOf(from);
  const endKey = keyOf(to);
  if (startKey === endKey) return [];
  const search = (avoidHazards: boolean): Cell[] | null => {
    const via = new Map<string, string>();
    const best = new Map<string, number>([[startKey, 0]]);
    const frontier: Array<{ cell: Cell; cost: number }> = [{ cell: { x: from.x, y: from.y }, cost: 0 }];
    while (frontier.length) {
      frontier.sort((a, b) => a.cost - b.cost || a.cell.y - b.cell.y || a.cell.x - b.cell.x);
      const cur = frontier.shift()!;
      const k = keyOf(cur.cell);
      if ((best.get(k) ?? Infinity) < cur.cost) continue;
      if (k === endKey) {
        const chain: Cell[] = [];
        for (let at: string | undefined = endKey; at && at !== startKey; at = via.get(at)) chain.push(parseKey(at));
        return chain.reverse();
      }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nxt = { x: cur.cell.x + dx, y: cur.cell.y + dy };
        const nk = keyOf(nxt);
        const last = nk === endKey;
        // pass69 (movement GAP-2): priced as the candidates' reachability search prices it (every diagonal at 2 under
        // the 1-2-1 house rule), so every square that search offered has a route here.
        const chk = checkStep(ctx.s, t, mover, cur.cell, nxt, flying, last, shifting, 'pessimistic');
        if (!chk.ok) continue;
        if (avoidHazards && !last && footprintCells(nxt, mover.sizeCells).some(f => hazard.has(keyOf(f)))) continue;
        const cost = cur.cost + chk.cost;
        if (cost > budget || (best.get(nk) ?? Infinity) <= cost) continue;
        best.set(nk, cost);
        via.set(nk, k);
        frontier.push({ cell: nxt, cost });
      }
    }
    return null;
  };
  return search(true) ?? search(false);
}

/** 0.8.309 (Luring Strike, Compelling Blade, Pass at Arms, Reaver's Hook): THE SQUARE THE ACTOR ITSELF JUST LEFT
 *  — the `vacated` destination. It is the first square of the actor's recorded move path, and only while that
 *  record still ENDS where the actor stands: a path left over from an earlier move (the actor was pushed since,
 *  or has not moved at all this use) names no square, and the move that wanted it says so rather than landing
 *  somewhere the card never named. */
export function selfVacatedCell(actor: Combatant): Cell | null {
  const path = actor.history.lastMovePath;
  if (!path || path.length < 2) return null;
  const last = path[path.length - 1];
  if (last.x !== actor.pos.x || last.y !== actor.pos.y) return null;
  return { x: path[0].x, y: path[0].y };
}

/** S5: a seat's own move may be aimed by the seat — when it is a player's creature, player reactions are not
 *  automatic (the delve and the table both), the list can park, and there is more than one legal square. */
function seatMayAim(ctx: Ctx, mover: Combatant, env: EffectEnv): boolean {
  // 0.8.322: a creature a pick chose is never asked where to move (its seat already answered once — S5's contract);
  // the ACTOR's own move inside a pick (Pass Forward) still is.
  return isPlayerControlled(mover) && !ctx.s.options.autoPlayerReactions && !!env.pausable && !env.chosenCell && env.chosenId !== mover.id;
}

/** The context a parked move carries for the effects after it (a `moveDestination` window's, and a walk parked on a
 *  seat's opportunity-attack window). */
function parkedMove(e: MoveLike, env: EffectEnv, mover: Combatant): PendingMove {
  return {
    continuation: {
      pausable: true,
      ...(env.power?{power:env.power}:{}),
      ...(env.keywords?{keywords:[...env.keywords]}:{}),
      ...(env.triggeringId !== undefined ? { triggeringId: env.triggeringId } : {}),
      ...(env.triggeringAllyId !== undefined ? { triggeringAllyId: env.triggeringAllyId } : {}),
      ...(env.attackVs !== undefined ? { attackVs: env.attackVs } : {}),
      ...(env.triggeringDamage !== undefined ? { triggeringDamage: env.triggeringDamage } : {}),
      ...(env.effectId !== undefined ? { effectId: env.effectId } : {}),
      ...(env.areaCells ? { areaCells: env.areaCells.map(c => ({ x: c.x, y: c.y })) } : {}),
    },
    effect: { ...e }, actorId: env.actorId, moverId: mover.id, targetId: env.targetId ?? null,
    ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}), ...(env.powerName ? { powerName: env.powerName } : {}),
    ...(env.label ? { label: env.label } : {}), where: env.where ?? 'effect', rest: [], ...(env.vacated ? { vacated: env.vacated } : {}),
    // 0.8.323: the pick this move sits inside, and the picks the list has made, so the answer resumes the same list.
    ...(env.chosenId ? { chosenId: env.chosenId } : {}), ...(env.pickedThisList?.length ? { pickedThisList: [...env.pickedThisList] } : {}),
  };
}

/** `forId` (0.8.323): the seat that aims the move when it is not the mover's own — the user of a teleport that moves
 *  another creature (Victim of the Feywild's allies). The mover, the squares and the parked effect are unchanged. */
function openMoveWindow(ctx: Ctx, e: MoveLike, env: EffectEnv, mover: Combatant, mode: 'shift' | 'teleport' | 'move' | 'fly', squares: number, candidates: Cell[], dest: MoveDestination | undefined, pickDest: MoveDestination, forId: CombatantId = mover.id, reason?: string): EffectPause {
  const id = ctx.nextId('dc');
  // The destination the window was computed with rides on the parked effect, so the answer (the seat's square or
  // the engine's default) lands among the same squares — a before-attack shift answered later must not re-aim.
  const pending: PendingMove = { ...parkedMove(e, env, mover), effect: { ...e, ...(dest ? { destination: dest } : {}) }, pickDestination: pickDest };
  const decision: Decision = {
    id, kind: 'moveDestination', forId, moverId: mover.id, mode, squares, reason: reason ?? env.powerName ?? env.label ?? 'move',
    candidates, ...(env.canDefer ? { canDefer: true } : {}), ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'engine', pending,
  };
  ctx.s.pendingDecisions.push(decision);
  ctx.emit({ type: 'DecisionOpened', decision });
  return { decisionId: id };
}

/**
 * Phase 3 (PLAYABLE-NOTES-PLAN, movement pass): A POWER'S OWN WALK, FLIGHT OR SHIFT to `dest` (the seat's square or the
 * heuristic's), made square by square through the Move command's own step machinery (movement.ts `walkSteps`) instead
 * of landing on the destination. PHB p.290 (wording from memory): leaving a square adjacent to an enemy provokes — so a
 * walk that passes an enemy partway draws its opportunity attack there, not only from the enemies beside its start
 * square, and it ends where that attack stops it (knocked down, immobilized, slowed with 2 squares behind it). A shift
 * is a shift however it is granted: "a marked enemy shifts" (Combat Challenge) and `enemyShiftsFrom` answer each
 * square before it changes, as they answer the Move command's. A move printed "this movement doesn't provoke" provokes
 * nobody, "… from the target" everybody else; a teleport never walks.
 *
 * A seat whose opportunity attack the walk provokes gets its window, and the walk parks on it (`canPark`: the list can
 * pause and the effect moves one creature) until `resumeEffectWalk` takes it on. Where nothing can wait, the window's
 * own default answers for the seat — the attack is taken — rather than a window left open that could never land.
 */
function startEffectWalk(ctx: Ctx, e: MoveLike, env: EffectEnv, mover: Combatant, mode: 'shift' | 'move' | 'fly', dest: Cell, budget: number, canPark: boolean, label: string, routeIn?: Cell[]): EffectPause | null {
  const from = { ...mover.pos };
  // A square no chain of steps reaches (it was offered all the same) is landed on as before this pass: one step,
  // provoking from the start square only.
  // 0.8.330 (Acid Surge): a route picked for the creatures it enters (`pathChoice`) is walked as picked.
  const route = routeIn?.length ? routeIn.map(c => ({ x: c.x, y: c.y })) : effectRoute(ctx, mover, from, dest, budget, mode === 'fly', mode === 'shift') ?? [{ x: dest.x, y: dest.y }];
  const walk: EffectWalkState = { mode, from, route, next: 0, spent: 0, moved: 0, slowedAtStart: has(mover, 'slowed'), decided: [], provoked: [], budget };
  // 0.8.353 (T-LOE2): a new move — no seat has been asked on it yet (walkSeatAsks.ts).
  beginMoveSeatAsks(mover);
  // 0.8.353 (T-WARLORD-C, Fearless Rescue): the opportunity attacks provoked from here on in this use are counted.
  markEffectWalk(mover, env.attackId, env.power);
  // 0.8.330 (Feigned Opening): "you do not provoke opportunity attacks when moving away from enemies adjacent to you at
  // the start of this movement" — named once, from the square the walk starts on.
  if (e.kind === 'move' && e.noProvokeAmong?.adjacentAtStart) {
    walk.exempt = ctx.living().filter(c => c.side !== mover.side && c.kind !== 'object' && footprintDistance(from, mover.sizeCells, c.pos, c.sizeCells) <= 1).map(c => c.id);
  }
  return walkEffectMove(ctx, e, env, mover, walk, canPark, label, false, false);
}

/** 0.8.353 (O-FLIGHT-C): an aimed flight whose climb opened a seat's opportunity-attack window waits on it — the walk is
 *  parked on the window with the climb still to make (`EffectWalkState.climbTo`); `walkEffectMove` makes it first when the
 *  window is answered. */
function parkClimb(ctx: Ctx, e: MoveLike, env: EffectEnv, mover: Combatant, to: Cell | null, budget: number, climb: { to: number; asked: CombatantId[] }, d: Extract<Decision, { kind: 'opportunityAttack' }>): EffectPause {
  const from = { ...mover.pos };
  const route = to ? (effectRoute(ctx, mover, from, to, budget, true, false) ?? [{ x: to.x, y: to.y }]) : [];
  const walk: EffectWalkState = { mode: 'fly', from, route, next: 0, spent: 0, moved: 0, slowedAtStart: has(mover, 'slowed'), decided: [], provoked: [], climbTo: climb.to, climbAsked: [...climb.asked] };
  d.pending = { ...parkedMove(e, env, mover), walk };
  ctx.note(`${mover.name}'s flight waits for the opportunity attack before it climbs`, 'info');
  return { decisionId: d.id };
}

/** Phase 3: walk `walk` on from its next step; the tail records, says and answers the move once it is over. */
function walkEffectMove(ctx: Ctx, e: MoveLike, env: EffectEnv, mover: Combatant, walkIn: EffectWalkState, canPark: boolean, label: string, resumed: boolean, stopped: boolean): EffectPause | null {
  const t = ctx.terrain();
  // 0.8.351 (O-SIGHT-OA): what a seat's interrupt window on this walk's own pass had asked (taken once — a later park
  // starts clean).
  const { resumeAt, ...walk } = walkIn;
  // A seat's answer that moved the walker (a slide, a teleport) ends the walk where it left it, as an automatic one does.
  const expectAt = walk.next > 0 ? walk.route[walk.next - 1] : walk.from;
  const movedByAnswer = !!resumeAt && !!expectAt && (mover.pos.x !== expectAt.x || mover.pos.y !== expectAt.y);
  if (movedByAnswer) ctx.note(`${mover.name}'s move ends where the interrupt left it`, 'info');
  const stepMode: MoveMode = walk.mode === 'shift' ? 'shift' : walk.mode === 'fly' ? 'fly' : 'walk';
  let exceptTarget = e.kind === 'move' && e.noProvoke === 'target' && env.targetId ? [env.targetId] : null;
  // 0.8.322 (Pass Forward): "as long as you end this movement in a square adjacent to that enemy" — the exemption
  // holds only when the planned walk ends beside the creature it names; judged from the route, before a step is taken.
  if (exceptTarget && e.kind === 'move' && e.noProvokeIf === 'endsAdjacentToTarget') {
    const tgt = ctx.maybe(exceptTarget[0]);
    const end = walk.route[walk.route.length - 1];
    if (!tgt || !end || footprintDistance(end, mover.sizeCells, tgt.pos, tgt.sizeCells) > 1) {
      if (!resumed) ctx.note(`${label}: the move does not end adjacent to ${tgt?.name ?? 'the creature picked'}, so it provokes from it like any other`, 'info');
      exceptTarget = null;
    }
  }
  // 0.8.351 (O-SIGHT-OA): the walk parked for a window — on the opportunity attack's own window for a seat (`park`), on a
  // seat's interrupt window its passes opened, or behind an opportunity attack that paused on the WALKER's window
  // (`oaParent`). The last only where the parked walk has a parent to come back to: the use it stands in, parked already
  // (a seat's answered square — the 0.8.341 route), or nothing at all; inside a use still running it keeps the old path.
  const parkAt = (i: number): PendingMove => ({ ...parkedMove(e, env, mover), walk: { ...walk, next: walk.next + i, spent: w.spent, moved: w.tally.moved, decided: [...w.decided], provoked: [...w.provoked], ...(w.exempt?.length ? { exempt: [...w.exempt] } : {}), ...(w.firstTaken ? { firstTaken: true } : {}) } });
  const outerAtStart = ctx.s.suspended;
  // 0.8.353 (T-LOE2, plan decision 10): and inside a use that is still RUNNING (`frameRunning` — an engine-aimed walk in a
  // hit rider): the walk parks behind the attack all the same, waiting for that use to park behind the same window and
  // adopt it (attack.ts `pauseAttack` → `adoptAwaitingWalk`, the walk's `data.awaitOuter`); what the list printed after the
  // move is owed on the walk (`data.owed`). It used to run the attack inline and note the walker's card as by hand.
  const runningUse = canPark && !ctx.s.options.autoPlayerReactions && !outerAtStart && frameRunning();
  const canNestOA = canPark && !ctx.s.options.autoPlayerReactions && (outerAtStart?.kind === 'attack' || (!outerAtStart && !frameRunning()) || runningUse);
  let walkSus: Extract<SuspendedCommand, { kind: 'move' }> | null = null;
  const oaParent = (i: number): SuspendedCommand => {
    walkSus = {
      kind: 'move', command: { type: 'Move', actorId: mover.id, path: walk.route.slice(walk.next + i), mode: walk.mode === 'fly' ? 'fly' : walk.mode === 'shift' ? 'shift' : 'walk' },
      stepIndex: 0, spent: w.spent, decisionId: '', data: { effectWalk: parkAt(i), ...(outerAtStart ? { outer: outerAtStart } : {}), ...(runningUse ? { awaitOuter: true, owed: {} } : {}) },
    };
    return walkSus;
  };
  const w: StepWalk = {
    ...(resumeAt ? { resumeAt } : {}), ...(canNestOA ? { oaParent } : {}),
    mode: stepMode, quiet: e.kind === 'move' && e.noProvoke === true, ...(exceptTarget ? { exceptIds: exceptTarget } : {}),
    // 0.8.330 (`NoProvokeAmong`): the enemies the card names by what they are, carried across a parked window.
    ...(walk.exempt?.length ? { exempt: [...walk.exempt] } : {}), ...(walk.firstTaken ? { firstTaken: true } : {}),
    ...(e.kind === 'move' && e.noProvokeAmong?.first ? { exceptFirst: true } : {}),
    ...(e.kind === 'move' && e.noProvokeAmong?.condition ? { exceptCondition: e.noProvokeAmong.condition } : {}),
    decided: new Set(walk.decided), provoked: [...walk.provoked], spent: walk.spent,
    tally: { moved: walk.moved, slowedAtStart: walk.slowedAtStart }, flying: walk.mode === 'fly', byEffect: true,
    ...(canPark ? { park: parkAt } : { noWindows: true }),
  };
  // A walk that goes on after a seat's window does not when that attack stopped it, put the mover out of the fight,
  // knocked it down or slowed it with 2 squares behind it.
  let over = stopped || !!walk.ended || movedByAnswer || (resumed && (mover.status.dead || dyingOut(mover) || !canAct(mover) || moveMustEnd(ctx, mover, stepMode) || slowedMidMoveAllowance(mover, w.tally) === 0));
  // 0.8.353 (O-FLIGHT-C): the climb a seat's window held (`parkClimb`) — the takers not yet asked first (another seat's
  // window parks the flight again), then up (or down); an attack that stopped it ends the flight before it climbs.
  if (walk.climbTo != null) {
    const want = walk.climbTo;
    const askedBefore = walk.climbAsked ?? [];
    delete walk.climbTo;
    delete walk.climbAsked;
    if (!over) {
      const c = climbAfterWindow(ctx, mover, want, askedBefore, true);
      if (c.pending && canPark && c.pending.kind === 'opportunityAttack' && !c.pending.pending) {
        c.pending.pending = { ...parkedMove(e, env, mover), walk: { ...walk, climbTo: want, climbAsked: c.asked } };
        return { decisionId: c.pending.id };
      }
      if (c.pending) climbAfterWindow(ctx, mover, want, c.asked, false);
      if (c.stopped) over = true;
    }
  }
  // The steps still to take, checked from where the mover stands now (the attack that answered the window may have
  // moved it; a square since taken ends the walk before it).
  const steps: MovePlan['steps'] = [];
  if (!over) {
    let cur: Cell = { x: mover.pos.x, y: mover.pos.y };
    let diagonals = 0;
    for (let i = walk.next; i < walk.route.length; i++) {
      const to = walk.route[i];
      if (walk.route.length === 1 && chebyshev(cur, to) > 1) {
        if (canOccupy(ctx.s, t, mover, to).ok) steps.push({ cell: to, cost: chebyshev(cur, to), difficult: false, hazard: false });
        break;
      }
      const chk = checkStep(ctx.s, t, mover, cur, to, walk.mode === 'fly', i === walk.route.length - 1, walk.mode === 'shift', diagonals);
      if (to.x !== cur.x && to.y !== cur.y) diagonals += 1;
      if (!chk.ok) {
        // 0.8.353 (T-LOE2): a square since closed stays in the walk with the rest of the route — `walkSteps` judges it again
        // before the first step (`stamp` '') and stops at the last legal square before it (not an ally's square it was only
        // passing), and the destination pick is offered again for the squares left (`reopenBlockedWalk`).
        for (let k = i; k < walk.route.length; k++) steps.push({ cell: walk.route[k], cost: 1, difficult: false, hazard: false });
        w.stamp = '';
        break;
      }
      steps.push({ cell: to, cost: chk.cost, difficult: chk.difficult, hazard: chk.hazard });
      cur = to;
    }
  }
  // 0.8.353 (T-LOE2): a walk taken up again after a window judges its squares again before its first step.
  if (resumed) w.stamp = '';
  const end = steps.length ? walkSteps(ctx, mover, steps, 0, w) : null;
  if (w.blocked) walk.blockedAt = { cell: w.blocked.cell, reason: w.blocked.reason, stoppedAt: w.blocked.stoppedAt };
  if (end?.kind === 'window') return { decisionId: end.decision.id };
  // 0.8.351 (O-SIGHT-OA): an opportunity attack paused on a seat's window (the walker's own interrupt against it) with
  // the walk parked behind it (`oaParent`): the use this walk stands in waits on that window too, and the walk goes on
  // once the attack is over (`resumeMove` → `resumeEffectWalk`).
  if (end?.kind === 'paused') {
    const sus = ctx.s.suspended;
    const id = !sus ? '' : 'decisionIds' in sus && sus.decisionIds.length ? sus.decisionIds[0] : 'decisionId' in sus ? sus.decisionId : '';
    const parked = walkSus as Extract<SuspendedCommand, { kind: 'move' }> | null;
    if (parked) parked.decisionId = id;
    if (outerAtStart?.kind === 'attack' && id && !outerAtStart.decisionIds.includes(id)) outerAtStart.decisionIds.push(id);
    // 0.8.353 (T-LOE2): inside a running use, what the list prints after this move is owed on the parked walk.
    if (parked?.data?.awaitOuter) return { decisionId: id, nested: parked.data.owed as NestedUseRef };
    return { decisionId: id };
  }
  const interrupted = walk.ended ? !!walk.cutShort : (over || (end?.kind === 'done' && end.interrupted));
  // The walk is over — arrived, or cut short where it was stopped.
  const walked = walk.route.slice(0, walk.next + (w.tally.moved - walk.moved)).map(c => ({ x: c.x, y: c.y }));
  const from = walk.from;
  // 0.8.351 (O-SIGHT-OA): the END of the walk — "an enemy ends its move adjacent to you", a move judged where it ended —
  // answers before its record and its reactions. A seat's window parks the walk with no step left (`ended`); where the
  // list cannot pause the seat is told to use it by hand.
  if (!walk.endAsked && walked.length && ctx.s.phase !== 'exploration' && !mover.status.dead && !dyingOut(mover)) {
    const ew = moveEndInterrupts(ctx, mover, from, landedMode(walk.mode), { noSeatWindow: !canPark, movedBy: env.actorId });
    if (ew.window && canPark && !ew.window.pending) {
      ew.window.pending = { ...parkedMove(e, env, mover), walk: { ...walk, next: walk.next + (w.tally.moved - walk.moved), spent: w.spent, moved: w.tally.moved, decided: [...w.decided], provoked: [...w.provoked], ...(w.exempt?.length ? { exempt: [...w.exempt] } : {}), ...(w.firstTaken ? { firstTaken: true } : {}), ended: true, endAsked: true, ...(interrupted ? { cutShort: true } : {}) } };
      return { decisionId: ew.window.id };
    }
  }
  // 0.8.308 (Whirling Step): the squares this move passed through, start included — what "adjacent to you at some
  // point during the shift" is measured against. A walk cut short records only what it walked.
  mover.history.lastMovePath = [{ x: from.x, y: from.y }, ...walked];
  mover.history.lastEffectWalk = { squares: walked.length, round: ctx.s.round };
  if (walk.mode === 'shift') {
    mover.history.shiftedThisTurn = true;
    ctx.emit({ type: 'Shifted', combatantId: mover.id, from: { ...from }, to: { ...mover.pos }, squares: walked.length });
    // 0.8.351 (O-GRAMMAR-B item 1): the crossing Underfoot Hustle gave this shift ends with it.
    endOneShiftCrossing(ctx, mover);
  } else {
    mover.history.movedThisTurn = true;
    ctx.emit({ type: 'Moved', combatantId: mover.id, from: { ...from }, to: { ...mover.pos }, path: walked, mode: walk.mode === 'fly' ? 'fly' : 'walk', provoked: [...w.provoked], squares: walked.length, ...(interrupted ? { interrupted: true } : {}) });
  }
  // 0.8.330 (WsWmnyiuDTrt46rdx9X6 — Deft Strike from hiding): a hidden creature that a power moves keeps
  // hiding only where it keeps cover or concealment from the enemies watching, as after the Move command — RC Stealth,
  // Remaining Hidden: "Keep Out of Sight: If you no longer have any cover or concealment against an enemy, you don't
  // remain hidden from that enemy." The power's own move used to keep a rogue hidden wherever it ended.
  if (walked.length) revealIfExposed(ctx, mover);
  // 0.8.306 (Salamander Charge, Fire Walk, Steps of Grasping Fire): "The squares you leave become a zone" — every
  // square this walk left, its start among them; the square it ended in is not left. A teleport lays nothing.
  if (e.kind !== 'teleport' && e.trail) {
    const left = walked.length ? [{ x: from.x, y: from.y }, ...walked.slice(0, -1)] : [];
    if (!left.length) ctx.note(`${label}: ${mover.name} left no square, so no zone is laid`, 'info');
    else placeZone(ctx, ctx.c(env.actorId), left, e.trail.effects, e.trail.duration, e.trail.label ?? label, env.powerId ?? null);
  }
  // 0.8.317 (round 2): a shift or a walk a power makes is a finished move like the Move command's.
  fireMoved(ctx, mover, from, { mode: landedMode(walk.mode), movedBy: env.actorId, ...movedHow(env) });
  // 0.8.353 (T-LOE2): stopped short by a square that closed after an interrupt — the squares left are the seat's to aim again.
  if (walk.blockedAt) return reopenBlockedWalk(ctx, e, env, mover, walk, w.spent, canPark);
  // 0.8.353 (O-FLIGHT-C — Windwalker, Elusive Wind): a flight that parked on a window and finished here is past the move
  // effect's own tail — its soft landing is made now (the walk that never parked lands in the move effect, as before).
  if (resumed && e.kind === 'move' && e.softLanding) softLandAfterFlight(ctx, mover, label);
  return null;
}

/**
 * 0.8.353 (T-LOE2): a power's walk that stopped short because a square ahead closed after an interrupt (walkRecheck.ts)
 * says so, and the squares the power gave it that it did not walk (`budget` − spent) are offered again as a destination
 * pick to the seat that runs the mover — the card's own destination rule, from where it stands, its own square among them
 * ("stay put"). The pick moves it as the card's move (a walk of its own: its record, its triggers). Where nobody can be
 * asked (the brain, auto reactions, a list that cannot pause, a teleport) the mover stays where the walk stopped.
 */
function reopenBlockedWalk(ctx: Ctx, e: MoveLike, env: EffectEnv, mover: Combatant, walk: EffectWalkState, spent: number, canPark: boolean): EffectPause | null {
  const block = walk.blockedAt!;
  const left = walk.budget != null ? Math.max(0, walk.budget - spent) : 0;
  sayWalkBlocked(ctx, mover, { cell: block.cell, reason: block.reason, stoppedAt: block.stoppedAt, index: 0 }, left);
  const actor = ctx.maybe(env.actorId);
  if (!left || !actor || !canPark || e.kind === 'teleport' || ctx.s.options.autoPlayerReactions || !isPlayerControlled(mover)) return null;
  if (mover.status.dead || dyingOut(mover) || !canAct(mover)) return null;
  const mode: 'shift' | 'move' | 'fly' = walk.mode === 'shift' ? 'shift' : walk.mode === 'fly' ? 'fly' : 'move';
  if (moveMustEnd(ctx, mover, mode === 'fly' ? 'fly' : mode === 'shift' ? 'shift' : 'walk')) return null;
  const dest = e.destination;
  const pickDest: MoveDestination = env.pickDestination ?? dest ?? 'awayFromEnemies';
  const anchor = destinationAnchor(ctx, pickDest, env, mover, actor);
  const candidates = moveCandidates(ctx, mover, mode, left, dest, anchor, null, env.areaCells ?? null);
  if (!candidates.some(c => c.x === mover.pos.x && c.y === mover.pos.y)) candidates.unshift({ x: mover.pos.x, y: mover.pos.y });
  if (candidates.length < 2) return null;
  // The rest of the move as a move of its own: the squares left, nothing added on top (a shift's own bonus is in `left`).
  const rest = { ...e, squares: Math.max(1, left - (mode === 'shift' ? shiftDistanceBonus(mover) : 0)) } as MoveLike & Record<string, unknown>;
  for (const k of ['ability', 'plus', 'times', 'remainder', 'route'] as const) delete rest[k];
  return openMoveWindow(ctx, rest, env, mover, mode, left, candidates, dest, pickDest, mover.id);
}

/**
 * Phase 3 (movement pass): a seat answered the opportunity-attack window a power's walk was parked on, and the attack
 * (if taken) is over: the walk goes on from the square it stood on, then the effects queued after it, then whatever
 * waited on the window (the use whose Effect line walked, parked on the window's id). `sus` is the walk's own move
 * suspension, built by commands.ts `resolveOpportunityDecision` so an attack that pauses on a window of its own comes
 * back here through `resumeMove`; `outer` is the suspension it stood in for.
 */
export function resumeEffectWalk(ctx: Ctx, sus: Extract<SuspendedCommand, { kind: 'move' }>): void {
  const pending = sus.data?.effectWalk as PendingMove | undefined;
  const outer = (sus.data?.outer as SuspendedCommand | undefined) ?? null;
  const takerId = sus.data?.takerId as CombatantId | undefined;
  ctx.s.suspended = outer;
  let pause: EffectPause | null = null;
  if (pending?.walk && ctx.maybe(pending.actorId) && ctx.maybe(pending.moverId)) {
    const env: EffectEnv = {
      ...pending.continuation,
      actorId: pending.actorId, targetId: pending.targetId ?? null, attackId: pending.attackId, powerId: pending.powerId, powerName: pending.powerName,
      label: pending.label, where: pending.where ?? 'effect', attackKind: null, vacated: pending.vacated ?? null,
      // 0.8.323: the pick this walk sat inside and the picks the list had made (see `applyMoveDecision`).
      ...(pending.chosenId ? { chosenId: pending.chosenId } : {}),
      ...(pending.pickedThisList?.length ? { pickedThisList: [...pending.pickedThisList] } : {}),
    };
    const walk: EffectWalkState = { ...pending.walk, decided: takerId && !pending.walk.decided.includes(takerId) ? [...pending.walk.decided, takerId] : pending.walk.decided };
    // The mover is already chosen (`chosenId`): an "an ally shifts" card is not put to its seat a second time.
    pause = applyEffect(ctx, pending.effect, { ...env, chosenId: pending.moverId, resumeWalk: { moverId: pending.moverId, walk, stopped: sus.data?.stoppedMovement === true } });
    if (pause) parkRest(ctx, pause.decisionId, pending.rest);
    else pause = applyEffects(ctx, pending.rest, env);
  }
  // 0.8.353 (T-LOE2): a walk a RUNNING use parked (`awaitOuter`): what its list printed after the move was owed on it.
  const owed = (sus.data?.owed as NestedUseRef | undefined)?.then;
  if (owed?.length) {
    if (!pause) pause = runParkedSegments(ctx, owed);
    else if (pause.nested) (pause.nested.then ??= []).push(...owed);
    else {
      const d = ctx.s.pendingDecisions.find(x => x.id === pause!.decisionId) as (Decision & { pending?: PendingEffect }) | undefined;
      if (d?.pending) d.pending.rest = [...(d.pending.rest ?? []), ...owed.flatMap(s => s.effects)];
    }
  }
  // The use that waited on this window waits on the next one too, or goes on once every window it opened is answered.
  if (outer?.kind !== 'attack' || !outer.decisionIds.includes(sus.decisionId)) return;
  if (pause) { if (!outer.decisionIds.includes(pause.decisionId)) outer.decisionIds.push(pause.decisionId); return; }
  if (outer.decisionIds.some(id => ctx.s.pendingDecisions.some(d => d.id === id))) return;
  resumeAttack(ctx, outer);
}

/** The effects queued after a move wait with the window the move parked on (its `pending.rest`), as `applyEffects`
 *  parks the rest of its own list. */
function parkRest(ctx: Ctx, decisionId: string, rest: Effect[]): void {
  if (!rest.length) return;
  const d = ctx.s.pendingDecisions.find(x => x.id === decisionId);
  if (d && (d.kind === 'forcedMoveDestination' || d.kind === 'moveDestination' || d.kind === 'savePrompt' || d.kind === 'chooseEffect' || d.kind === 'areaAnchor' || d.kind === 'opportunityAttack' || d.kind === 'reaction') && d.pending) d.pending.rest = [...(d.pending.rest ?? []), ...rest];
}

/**
 * 0.8.351 (O-SIGHT-OA): an Effect line's teleport has arrived — its interrupts first ("an enemy teleports", "… teleports
 * adjacent to you": `moveEndInterrupts`, the arrival being the teleport's one moment), then "whenever you teleport" and the
 * reactions to the arrival.
 * 0.8.351 (O-CONJ-C — O-SIGHT-OA's leftover): a seat that would be asked gets its window and the list PARKS on it, as a
 * power's walk parks on its end window (`canPark`: the list can pause and the effect moves one creature) — the rest of the
 * arrival (`fireMoved`, the reactions) and the rest of the list run once it is answered (`resumeParkedTeleport`). Where the
 * list cannot pause the seat is still told to use it by hand.
 */
function teleportArrived(ctx: Ctx, mover: Combatant, fromPos: Cell, env: EffectEnv, park?: { e: MoveLike; canPark: boolean }): EffectPause | null {
  if (ctx.s.phase !== 'exploration' && !mover.status.dead && (fromPos.x !== mover.pos.x || fromPos.y !== mover.pos.y)) {
    const canPark = !!park?.canPark;
    const ew = moveEndInterrupts(ctx, mover, fromPos, 'teleport', { noSeatWindow: !canPark, teleport: true, movedBy: env.actorId });
    // 0.8.351 (O-CONJ-C): "the teleport fails" answered as it arrived — it is back where it began.
    if (teleportFailsOnArrival(ctx, mover, fromPos, ew.outs)) return null;
    if (ew.window && canPark && park && !ew.window.pending) {
      ew.window.pending = { ...parkedMove(park.e, env, mover), teleportArrival: { from: { x: fromPos.x, y: fromPos.y } } };
      return { decisionId: ew.window.id };
    }
  }
  finishTeleportArrival(ctx, mover, fromPos, env);
  return null;
}

/**
 * An Effect line's teleport of one creature to `cell`: its DEPARTURE's interrupts (O-CONJ-C — "teleports into or out of a
 * square adjacent to …; the teleport fails"), then the creature goes and its arrival is answered (`teleportArrived`).
 * 0.8.353 (T-LOE2, plan decision 10): a SEAT's interrupt at the departure parks the list on its window (`canPark`: the list
 * can pause and the effect moves one creature) — `resumeParkedDeparture` takes it on; where the list cannot pause the seat
 * is still told to use it by hand. Null = nothing waits (the teleport went, or failed).
 */
function effectTeleport(ctx: Ctx, e: MoveLike, env: EffectEnv, mover: Combatant, cell: Cell, canPark: boolean): EffectPause | null {
  const fromPos = { x: mover.pos.x, y: mover.pos.y };
  const dep = teleportDeparturePass(ctx, mover, fromPos, cell, env.actorId, canPark && !ctx.s.options.autoPlayerReactions);
  if (dep.fails) return null;
  if (dep.window) {
    const d = ctx.s.pendingDecisions.find(x => x.id === dep.window);
    if (d && d.kind === 'reaction' && !d.pending) {
      d.pending = { ...parkedMove(e, env, mover), teleportDeparture: { from: fromPos, to: { x: cell.x, y: cell.y } } };
      return { decisionId: d.id };
    }
  }
  teleportTo(ctx, mover, cell);
  return teleportArrived(ctx, mover, fromPos, env, { e, canPark });
}

/**
 * 0.8.353 (T-LOE2): a seat answered the interrupt window an Effect line's teleport parked on at its DEPARTURE
 * (`effectTeleport`): an answer that stopped the movement made the teleport fail; otherwise the creature goes (unless its
 * square was taken meanwhile) and its arrival is answered — which may park again — then the list's remaining effects run
 * and the use that waited goes on, as `resumeParkedTeleport` does for the arrival. False when the window held no departure.
 */
export function resumeParkedDeparture(ctx: Ctx, d: Decision, stopped: boolean): boolean {
  if (d.kind !== 'reaction' || !d.pending?.teleportDeparture) return false;
  const pending = d.pending;
  const outer = ctx.s.suspended;
  const mover = ctx.maybe(pending.moverId);
  let pause: EffectPause | null = null;
  if (mover && ctx.maybe(pending.actorId)) {
    const env: EffectEnv = {
      ...pending.continuation,
      actorId: pending.actorId, targetId: pending.targetId ?? null, attackId: pending.attackId, powerId: pending.powerId, powerName: pending.powerName,
      label: pending.label, where: pending.where ?? 'effect', attackKind: null, vacated: pending.vacated ?? null,
      ...(pending.chosenId ? { chosenId: pending.chosenId } : {}),
      ...(pending.pickedThisList?.length ? { pickedThisList: [...pending.pickedThisList] } : {}),
    };
    const { from, to } = pending.teleportDeparture!;
    if (stopped) ctx.note(`${mover.name}'s teleport fails`, 'warn');
    else if (!mover.status.dead && !mover.status.removed && !dyingOut(mover)) {
      if (!canOccupy(ctx.s, ctx.terrain(), mover, to).ok) ctx.note(`${mover.name}'s teleport fails — (${to.x},${to.y}) is no longer free`, 'warn');
      else {
        teleportTo(ctx, mover, to);
        pause = teleportArrived(ctx, mover, from, env, { e: pending.effect as MoveLike, canPark: true });
        if (pause) parkRest(ctx, pause.decisionId, pending.rest);
      }
    }
    if (!pause) pause = applyEffects(ctx, pending.rest, env);
  }
  // The use that waited on this window waits on the next one too, or goes on once every window it opened is answered.
  if (outer?.kind !== 'attack' || !outer.decisionIds.includes(d.id)) return true;
  if (pause) { if (!outer.decisionIds.includes(pause.decisionId)) outer.decisionIds.push(pause.decisionId); return true; }
  if (outer.decisionIds.some(id => ctx.s.pendingDecisions.some(x => x.id === id))) return true;
  resumeAttack(ctx, outer);
  return true;
}

/** What follows a teleport's interrupts: "whenever you teleport" and the reactions to the arrival. */
function finishTeleportArrival(ctx: Ctx, mover: Combatant, fromPos: Cell, env: EffectEnv): void {
  fireMoved(ctx, mover, fromPos, { mode: 'teleport', movedBy: env.actorId, ...movedHow(env) });
  if (ctx.s.phase !== 'exploration' && (fromPos.x !== mover.pos.x || fromPos.y !== mover.pos.y)) teleportArrivalReactions(ctx, mover, fromPos, { movedBy: env.actorId });
}

/**
 * 0.8.351 (O-CONJ-C): a seat answered the interrupt window an Effect line's teleport parked on (`teleportArrived`) — the
 * arrival finishes (its `moved` record and reactions) and the list's remaining effects run, then the use that waited on
 * the window goes on, as `resumeEffectWalk` takes on a parked walk. False when the window held no parked teleport.
 */
export function resumeParkedTeleport(ctx: Ctx, d: Decision): boolean {
  if (d.kind !== 'reaction' || !d.pending?.teleportArrival) return false;
  const pending = d.pending;
  const outer = ctx.s.suspended;
  const mover = ctx.maybe(pending.moverId);
  let pause: EffectPause | null = null;
  if (mover && ctx.maybe(pending.actorId)) {
    const env: EffectEnv = {
      ...pending.continuation,
      actorId: pending.actorId, targetId: pending.targetId ?? null, attackId: pending.attackId, powerId: pending.powerId, powerName: pending.powerName,
      label: pending.label, where: pending.where ?? 'effect', attackKind: null, vacated: pending.vacated ?? null,
      ...(pending.chosenId ? { chosenId: pending.chosenId } : {}),
      ...(pending.pickedThisList?.length ? { pickedThisList: [...pending.pickedThisList] } : {}),
    };
    if (!mover.status.dead && !mover.status.removed) finishTeleportArrival(ctx, mover, pending.teleportArrival!.from, env);
    pause = applyEffects(ctx, pending.rest, env);
  }
  // The use that waited on this window waits on the next one too, or goes on once every window it opened is answered.
  if (outer?.kind !== 'attack' || !outer.decisionIds.includes(d.id)) return true;
  if (pause) { if (!outer.decisionIds.includes(pause.decisionId)) outer.decisionIds.push(pause.decisionId); return true; }
  if (outer.decisionIds.some(id => ctx.s.pendingDecisions.some(x => x.id === id))) return true;
  resumeAttack(ctx, outer);
  return true;
}

/** 0.8.317 (round 2): the `moved` mode of an effect-driven move (the walk's own three). */
const landedMode = (mode: 'shift' | 'move' | 'fly'): 'shift' | 'walk' | null => mode === 'shift' ? 'shift' : mode === 'move' ? 'walk' : null;

/** 0.8.317 (round 2, review): what an effect-driven move tells `fireMoved` — the power that made it, the attack in
 *  progress, and whether that power was a move action (the mover's own move by a move-action power counts as "moving
 *  using a move action"; `fireMoved` drops it for anybody the power moved). */
const movedHow = (env: EffectEnv): { power: PowerDef | null; attackId: string | null; moveAction: boolean } =>
  ({ power: env.power ?? null, attackId: env.attackId ?? null, moveAction: env.power?.action === 'move' });

/** S5: the seat answered a `moveDestination` window with a square (or the engine's default): the parked move
 *  lands there, and the effects that were queued after it run from the new square. */
export function applyMoveDecision(ctx: Ctx, d: Extract<Decision, { kind: 'moveDestination' }>, cell: Cell | '__engine__', path?: Cell[] | null): void {
  const pending = d.pending;
  if (!ctx.maybe(pending.actorId) || !ctx.maybe(pending.moverId)) return;
  const env: EffectEnv = {
    ...pending.continuation,
    actorId: pending.actorId, targetId: pending.targetId ?? null, attackId: pending.attackId, powerId: pending.powerId, powerName: pending.powerName,
    label: pending.label, where: pending.where ?? 'effect', attackKind: null, vacated: pending.vacated ?? null, chosenCell: cell,
    // 0.8.341: the seat's own route to the square (already judged by `movePathRefusal`).
    ...(path?.length && cell !== '__engine__' ? { chosenPath: path } : {}),
    ...(pending.pickDestination ? { pickDestination: pending.pickDestination } : {}),
    // 0.8.323: the list resumes as it was — the pick this move sat inside and the picks made so far (a nested "one or
    // two allies" pick after the answer still leaves the first ally out).
    ...(pending.chosenId ? { chosenId: pending.chosenId } : {}),
    ...(pending.pickedThisList?.length ? { pickedThisList: [...pending.pickedThisList] } : {}),
  };
  // Phase 3 (movement pass): the walk to the seat's square can itself park on a seat's opportunity-attack window, and
  // what was queued after it waits there with it.
  // 0.8.323: the move is the window's mover's (`resumeMoverId`, for the move effect alone — the effects parked after it
  // resolve their own subjects).
  const walking = applyEffect(ctx, pending.effect, { ...env, resumeMoverId: pending.moverId });
  env.chosenCell = null;
  env.chosenPath = null;
  if (walking) parkRest(ctx, walking.decisionId, pending.rest);
  const pause = walking ?? applyEffects(ctx, pending.rest, env);
  const sus = ctx.s.suspended;
  if (pause && sus?.kind === 'attack' && sus.decisionIds.includes(d.id)) sus.decisionIds.push(pause.decisionId);
}

/** Resolve a granted save, then resume its enclosing effect list once. */
export function applySaveDecision(ctx:Ctx,d:Extract<Decision,{kind:'savePrompt'}>,effectId=d.effectId):void {
  rollSave(ctx,ctx.c(d.forId),effectId,d.bonus??0);
  if(!d.pending)return;
  const p=d.pending;
  const pause=applyEffects(ctx,p.rest,{...p.continuation,actorId:p.actorId,targetId:p.targetId??null,attackId:p.attackId,powerId:p.powerId,powerName:p.powerName,label:p.label,where:p.where});
  const sus=ctx.s.suspended;
  if(pause&&sus?.kind==='attack'&&sus.decisionIds.includes(d.id))sus.decisionIds.push(pause.decisionId);
}

/** Table mode: an "an ally…" / "one adjacent enemy…" rider with more than one
 *  candidate is the player's choice — park the effect behind a chooseTarget
 *  decision (Appendix D #3/#29). Returns true when a decision was opened. */
/** 0.8.353 (T-WARLORD-C, engine/pickRules1106.ts): true when the effect's subject is a creature of the user's side the card
 *  limits ("one ally you can see", "each ally that can see and hear you", "you or one ally in burst"), the side and distance
 *  alone found somebody, and the limits leave nobody — the effect is not made, and the log says why. */
function pickRulesGate(ctx: Ctx, e: Effect, env: EffectEnv, actor: Combatant, label: string): boolean {
  const who = pickSubjectOf(e);
  if (!who) return false;
  const within = parseWhoWithin(who);
  const t = env.targetId ? ctx.maybe(env.targetId) : null;
  const living = ctx.living().filter(c => c.kind !== 'object');
  const unfiltered = within ? withinCandidates(ctx, actor, env, within)
    : who === 'ally' ? (t && t.side === actor.side && t.id !== actor.id ? [] : allyCandidates(ctx, actor, t && t.side !== actor.side ? t : null))
    : who === 'eachAlly' ? living.filter(c => c.id !== actor.id && c.side === actor.side)
    : [];
  const refusal = pickRulesRefusal(ctx, actor, env, unfiltered, label);
  if (!refusal) return false;
  ctx.note(refusal, 'info');
  return true;
}

/** 0.8.353 (T-WARLORD-C, Fearless Rescue): `dice` once per opportunity attack `actor` provoked on its walk in the use
 *  `attackId` ("1d6 for every opportunity attack you provoke while moving to the target"); undefined for none. */
function perOaDice(ctx: Ctx, actor: Combatant, dice: string | undefined, attackId: string | undefined, label: string): string | undefined {
  const n = oaProvokedThisUse(actor, attackId);
  const m = dice ? /^(\d*)d(\d+)$/.exec(dice.trim()) : null;
  if (!m) return undefined;
  ctx.note(`${label}: ${actor.name} provoked ${n} opportunity attack${n === 1 ? '' : 's'} moving to the target — ${n ? `+${n * (Number(m[1]) || 1)}d${m[2]}` : 'no extra dice'}`, 'info');
  return n > 0 ? `${n * (Number(m[1]) || 1)}d${m[2]}` : undefined;
}

function askForChoice(ctx: Ctx, e: Effect, env: EffectEnv, actor: Combatant): boolean {
  const who = (e as { who?: EffectWho }).who;
  // 0.8.353 (T-RULES2): a granted swing's own bonus lands on whoever the swing's resolution takes — never a pick of its own.
  if (e.kind === 'modifier' && e.swingBonus) return false;
  const within = who ? parseWhoWithin(who) : null;
  if (who !== 'ally' && who !== 'oneAdjacentEnemy' && who !== 'oneEnemyAdjacentDuringMove' && who !== 'oneAdjacentCreature' && !(within && within.count === 'one')) return false;
  // ENGINE_SCHEMA 63 (bEtI7TbMCAzHATCBBwjv reopened): a delve SEAT gets the chooser too. "One enemy of
  // your choice within 5 squares" (Starblade Flurry's added target) was picked by the engine in a delve — the seat
  // saw the second packet land where it did not aim and read the feat as absent. A seat's decisions carry their own
  // deadline and default ('engine'), so the delve keeps its pace; the brain-run heroes still let the engine pick.
  // pass69 S6 convention: the OWNER decides for an owned creature (a beast's pick reaches its owner's seat).
  const decider = actor.ownerId ? (ctx.maybe(actor.ownerId) ?? actor) : actor;
  if (env.chosenId || (ctx.s.options.mode !== 'table' && ctx.s.options.autoPlayerReactions) || !isPlayerControlled(decider)) return false;
  const t = env.targetId ? ctx.maybe(env.targetId) : null;
  if (who === 'ally' && t && t.side === actor.side) return false;
  const candsAll0 = within ? withinCandidates(ctx, actor, env, within) : who === 'ally' ? allyCandidates(ctx, actor, t && t.side !== actor.side ? t : null) : who === 'oneAdjacentCreature' ? adjacentCreatureCandidates(ctx, actor, env.targetId ?? null) : who === 'oneEnemyAdjacentDuringMove' ? adjacentDuringMoveCandidates(ctx, actor, null) : adjacentEnemyCandidates(ctx, actor, env.targetId ?? null);
  // 0.8.353 (T-WARLORD-C): "one ally YOU CAN SEE" — only the creatures the card's limits allow are offered.
  const candsAll = pickRulesFilter(ctx, env, candsAll0);
  // 0.8.297: "other than the target" — the window never offers the creature the effect excludes.
  // …and a creature this list already hit sorts last, so the window's default ('first' on a timeout) is a fresh one.
  const cands = (who === 'oneAdjacentEnemy' || who === 'oneEnemyAdjacentDuringMove') && ((e as { except?: string }).except === 'hitThisList' || (e as { prefer?: 'target' }).prefer === 'target')
    ? orderedAdjacentEnemies(ctx, e, env)
    : preferUnhit(env, (e as { except?: 'target' | 'hitThisList' }).except === 'target' && env.targetId ? candsAll.filter(c => c.id !== env.targetId) : candsAll);
  if (cands.length < 2) return false;
  // 0.8.298 (fourth pass): a creature-pick window does not suspend the list (the team-seats contract), so
  // a list with TWO picks — the flurry's adjacent enemy, then Starblade's thrown target — opened both windows at
  // once and the seat saw one; the other hung. A second pick for the same seat, same attack, is now QUEUED behind
  // the open window (its `pending.rest`) and opens when that one is answered: one window at a time, nothing lost.
  const prior = ctx.s.pendingDecisions.find(x => x.kind === 'chooseTarget' && x.forId === decider.id && !!x.pending && (x.pending.attackId ?? null) === (env.attackId ?? null) && x.pending.actorId === actor.id) as (Decision & { pending?: PendingEffect }) | undefined;
  if (prior?.pending) {
    prior.pending.rest = [...(prior.pending.rest ?? []), e];
    if (env.hitThisList?.length) prior.pending.hitThisList = [...new Set([...(prior.pending.hitThisList ?? []), ...env.hitThisList])];
    return true;
  }
  const id = ctx.nextId('dc');
  const pending: PendingEffect = { effect: e, actorId: actor.id, targetId: env.targetId ?? null, ...(env.triggeringId ? { triggeringId: env.triggeringId } : {}), ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}), ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}), where: env.where ?? 'effect', ...(env.attackTargetIds ? { attackTargetIds: [...env.attackTargetIds] } : {}), ...(env.powerTargetIds ? { powerTargetIds: [...env.powerTargetIds] } : {}), ...(env.hitThisList?.length ? { hitThisList: [...env.hitThisList] } : {}), ...(env.pickedThisList?.length ? { pickedThisList: [...env.pickedThisList] } : {}), ...(env.triggeringCrit ? { triggeringCrit: true } : {}),
    // 0.8.322 (Pass Forward): the pick's body may be the USER's own move, whose square the seat picks; `wantsMoveWindow`
    // still never asks a chosen creature for its own square.
    ...(env.pausable ? { pausable: true } : {}) };
  // pass69 residual 3: the row says which creature is being chosen AND where, in the card's own words — a
  // radius of 1 is "adjacent", and the anchor is the target, the companion or the actor. "within 1 squares" told
  // the seat neither.
  // 0.8.351 (T-WARLORD-A, Battlefront Shift): "You or one ally in burst" reads "choose yourself or an ally within 3 squares
  // of you" (it had read "the ally within 3 squares to you"); a distance takes "of", adjacency "to".
  const side = within ? (within.side === 'enemy' ? 'enemy' : within.side === 'creature' ? 'creature' : within.side === 'allyOrSelf' ? 'allyOrSelf' : 'ally') : 'ally';
  const anchorWord = within?.of === 'target' ? 'the target' : within?.of === 'companion' ? 'your companion' : within?.of === 'selfOrTarget' ? 'you or the target' : 'you';
  const where = within ? (within.squares === 1 ? `adjacent to ${anchorWord}` : within.squares >= 99 ? '' : `within ${within.squares} squares of ${anchorWord}`) : '';
  const chooseWhat = side === 'allyOrSelf' ? 'yourself or an ally' : `the ${side}`;
  // 0.8.351 (T-WARLORD-A, Wolf Pack Tactics): "an ally … CAN shift 1 square" — the pick may choose nobody.
  const declinable = pickOfOptionalMove(e);
  const decision: Decision = { id, kind: 'chooseTarget', forId: decider.id, reason: `${who === 'ally' ? `${env.powerName ?? 'effect'}: choose the ally` : within ? `${env.powerName ?? 'effect'}: choose ${chooseWhat}${where ? ` ${where}` : ''}` :`${env.powerName ?? 'effect'}: choose the adjacent enemy`}${declinable ? ', or none' : ''}`, candidates: cands.map(c => c.id), defaultChoice: 'engine', pending,
    ...(declinable ? { canDecline: true, declineLabel: 'Choose none' } : {}) };
  ctx.s.pendingDecisions.push(decision);
  ctx.emit({ type: 'DecisionOpened', decision });
  return true;
}

/** S5: "one creature adjacent to you" — the enemies first (the power's target first among them), then the allies. */
export function adjacentCreatureCandidates(ctx: Ctx, actor: Combatant, targetId: CombatantId | null): Combatant[] {
  return ctx.living()
    .filter(c => c.id !== actor.id && c.kind !== 'object' && adjacent(c, actor))
    .sort((a, b) => (a.id === targetId ? -1 : b.id === targetId ? 1 : 0) || (a.side === actor.side ? 1 : 0) - (b.side === actor.side ? 1 : 0) || byCodePoint(a.id, b.id));
}

/** A paused attack waits for EVERY window its stage opened. An answer that opens a window of its own adds it
 *  to that list, so `resumeIfSuspended` does not resume over the top of the new one. */
function extendSuspension(ctx: Ctx, pause: EffectPause | null, decisionId: string | undefined): void {
  if (!pause || !decisionId) return;
  const sus = ctx.s.suspended;
  if (sus?.kind === 'attack' && sus.decisionIds.includes(decisionId)) sus.decisionIds.push(pause.decisionId);
}

/** Apply a parked effect to the creature a seat chose (or the engine's pick). */
export function applyPendingEffect(ctx: Ctx, pending: PendingEffect, chosenId: CombatantId | null, chosenOption?: number, decisionId?: string): void {
  if (!ctx.maybe(pending.actorId)) return;
  // pass69 (GAP-7): `chosenOption` is the seat's answer to a `chooseEffect` window — which printed branch of an
  // "either x or y" to take. `chosenId` stays the creature-pick answer; the two never arrive together.
  // 0.8.339 (Sacred Flame): a branch answer (`chosenOption`) resumes with the creature the pick before it chose.
  const env: EffectEnv = { actorId: pending.actorId, targetId: pending.targetId ?? null, ...(pending.triggeringId ? { triggeringId: pending.triggeringId } : {}), ...(pending.triggeringAllyId ? { triggeringAllyId: pending.triggeringAllyId } : {}), attackId: pending.attackId, powerId: pending.powerId, powerName: pending.powerName, label: pending.label, where: pending.where ?? 'effect', attackKind: null, chosenId: chosenId ?? (chosenOption != null ? pending.chosenId ?? null : null) ?? '__engine__', ...(pending.pausable ? { pausable: true } : {}), ...(chosenOption != null ? { chosenOption } : {}), ...(pending.attackTargetIds ? { attackTargetIds: [...pending.attackTargetIds] } : {}), ...(pending.powerTargetIds ? { powerTargetIds: [...pending.powerTargetIds] } : {}), hitThisList: [...(pending.hitThisList ?? [])], pickedThisList: [...(pending.pickedThisList ?? [])], ...(pending.triggeringCrit ? { triggeringCrit: true } : {}) };
  // pass69 residual 4: the riders the card printed AFTER this one waited on the answer. Take them off the
  // decision BEFORE applying anything, so no re-entry can run them a second time.
  const rest = pending.rest ?? [];
  pending.rest = [];
  const own = applyEffect(ctx, pending.effect, env);
  // 0.8.342 (nested attacks pausable): the answer made a use that parked on a seat's window (Direct the Strike's directed
  // swing, waiting on the rogue's Sneak Attack) — the remainder waits for that use to finish.
  if (own?.nested) { oweAfterNested(own.nested, rest, { ...env, chosenOption: undefined }); return; }
  // pass69 review follow-up 3: the answer can itself open a window — a branch that pushes has to be told WHERE
  // to push. The remainder waits on that window too, re-parked on it, instead of running over an unanswered
  // question; whoever resolves that window runs them, exactly once.
  if (own) {
    extendSuspension(ctx, own, decisionId);
    const next = ctx.s.pendingDecisions.find(x => x.id === own.decisionId) as (Decision & { pending?: PendingEffect }) | undefined;
    if (next?.pending) {
      if (rest.length) next.pending.rest = [...(next.pending.rest ?? []), ...rest];
      return;
    }
    // A window with nothing to hang them on. Nothing in the engine opens one, but running the riders beats
    // losing them, so fall through rather than dropping the card's remainder on the floor.
  }
  if (!rest.length) return;
  const pause = applyEffects(ctx, rest, { ...env, chosenId: null, ...(chosenOption != null ? { chosenOption: undefined } : {}) });
  extendSuspension(ctx, pause, decisionId);
}

/**
 * 0.8.309 (the 0.8.308 residual, Howl of Fury / Thundering Howl / Terrifying Howl / Harbinger of Doom / Leaves
 * Before the Wind): A MID-LINE BLAST IS PLACED BY THE SEAT THAT OWNS IT. `areaEffectCells` anchored the blast on
 * the placement catching the most enemies and told the seat afterwards — the one shape of this grammar that
 * moved a card's own area without asking, where every other placed shape (the template, a `moveDestination`
 * window, a forced move's square) is the seat's. The gate is the schema-63 chooser gate — table mode, or a delve
 * whose player reactions are not automatic — and the decider is the OWNER of the acting creature, as everywhere
 * else in this file. The window does NOT suspend the list (the gap-team-seats contract, as `askForChoice`): the
 * area's own body is parked on the decision and the riders printed after it go on. Returns true when a window
 * was opened, as its id.
 */
function askForAreaAnchor(ctx: Ctx, e: Extract<Effect, { kind: 'areaEffect' }>, env: EffectEnv, actor: Combatant): string | null {
  if (e.area.kind !== 'closeBlast' || env.chosenAnchor || env.anchorAsked) return null;
  if (ctx.s.options.mode !== 'table' && ctx.s.options.autoPlayerReactions) return null;
  const decider = actor.ownerId ? (ctx.maybe(actor.ownerId) ?? actor) : actor;
  if (!isPlayerControlled(decider)) return null;
  const opts = blastAnchorOptions(ctx, actor, e, env);
  // One legal placement is not a choice, and none is the engine's own "no legal placement" note.
  if (opts.length < 2) return null;
  const id = ctx.nextId('dc');
  const pending: PendingEffect = {
    effect: e, actorId: actor.id, targetId: env.targetId ?? null,
    ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}),
    ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}),
    where: env.where ?? 'effect', ...(env.pausable ? { pausable: true } : {}),
    ...(env.attackTargetIds ? { attackTargetIds: [...env.attackTargetIds] } : {}),
  };
  const decision: Decision = {
    id, kind: 'areaAnchor', forId: decider.id, actorId: actor.id,
    reason: `${env.powerName ?? env.label ?? 'the power'}: where does the blast ${e.area.size} fall?`,
    area: e.area, options: opts.map(o => ({ cell: o.cell, enemies: o.enemies })),
    ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}),
    defaultChoice: 'engine', pending,
  };
  ctx.s.pendingDecisions.push(decision);
  ctx.emit({ type: 'DecisionOpened', decision });
  return id;
}

/** 0.8.309: the seat named an anchor for its mid-line blast (or let the engine pick) — the parked area runs on
 *  those cells, and whatever the card printed after it follows. */
export function applyAreaAnchorDecision(ctx: Ctx, d: Extract<Decision, { kind: 'areaAnchor' }>, cell: Cell | '__engine__'): void {
  // 0.8.353 (O-GRAMMAR-D): a sustain's move of its zone or conjuration — the square the seat picked (or the engine's answer).
  if (d.relocate) { answerSustainMove(ctx, d, cell); return; }
  // 0.8.317 (E1): a whole POWER's area the seat placed — its area response to a reaction window. The engine's own
  // answer is the placement it took before a seat could be asked (below).
  if (d.pendingUse) {
    const owner = ctx.maybe(d.actorId);
    if (!owner) return;
    const u = d.pendingUse;
    // E1 fix round: the ENGINE's answer (a timeout, the host, an automatic seat) is the use exactly as the response
    // made it before a seat could be asked — no placement named, so a blast takes its best anchor and an area burst
    // is centred on the creature the response was aimed at, and an aimed creature out of the burst's range is refused
    // (and refunded) as it always was. Only a square the SEAT named places the area.
    const at = cell === '__engine__' ? null : cell;
    const res = usePowerNow(ctx, owner, u.power, {
      free: true, ...(at ? { origin: { x: at.x, y: at.y }, cells: [{ x: at.x, y: at.y }] } : {}),
      ...(u.targetIds ? { targetIds: [...u.targetIds] } : {}),
      triggeringId: u.triggeringId ?? null, ...(u.isOpportunityAttack ? { isOpportunityAttack: true } : {}),
      ...(u.noProvoke ? { noProvoke: true } : {}), ...(u.autoTarget ? { autoTarget: true } : {}),
      // 0.8.330 (War Cry): the card the trigger already spent is not spent again.
      ...(u.prepaid ? { prepaid: true } : {}),
    });
    if (!res.ok) {
      // A use that cannot be made costs nothing (0.8.314): the card, the action and the trigger's record go back.
      if (u.refund) refundAnsweredResponse(ctx, owner, u.refund);
      ctx.note(`${u.refund?.label ?? u.power.name}: not used — ${res.reason ?? 'the placement no longer holds'}${u.refund ? '' : ' (the rest of the power had already resolved, so it stays spent)'}`, 'warn');
      return;
    }
    // The use was made: what it deferred to "after the attack is resolved" is owed now, and a hit that stops the
    // triggering creature's movement stops a move still waiting on this answer.
    if (u.deferred?.length) (ctx.s.pendingAfterAttack ??= []).push(...u.deferred.map(x => ({ ...x, effects: [...x.effects] })));
    if (u.stopOnHit && res.hitAny && ctx.s.suspended?.kind === 'move') ctx.s.suspended.data = { ...(ctx.s.suspended.data ?? {}), stoppedMovement: true };
    return;
  }
  const p = d.pending;
  if (!p || !ctx.maybe(p.actorId)) return;
  const env: EffectEnv = {
    actorId: p.actorId, targetId: p.targetId ?? null, attackId: p.attackId, powerId: p.powerId, powerName: p.powerName,
    label: p.label, where: p.where ?? 'effect', attackKind: null, anchorAsked: true,
    chosenAnchor: cell === '__engine__' ? null : { x: cell.x, y: cell.y },
    ...(p.pausable ? { pausable: true } : {}), ...(p.attackTargetIds ? { attackTargetIds: [...p.attackTargetIds] } : {}),
  };
  const rest = p.rest ?? [];
  p.rest = [];
  applyEffect(ctx, p.effect, env);
  if (rest.length) applyEffects(ctx, rest, { ...env, chosenAnchor: null, anchorAsked: false });
}

/** S5: the engine's own answer to a `moveDestination` window (a timeout, the host, the brain). */
export function resolveMoveByEngine(ctx: Ctx, d: Extract<Decision, { kind: 'moveDestination' }>): void {
  applyMoveDecision(ctx, d, '__engine__');
}

/** Apply a table-seat forced-move answer, then continue an enclosing ordinary effect list. Attack hit riders
 *  keep their own cursor; commands copy the returned vacated square into that frame before resuming it. */
/**
 * 0.8.332 (5q7iSrscb83CUyYVhOXR #12 — Polearm Momentum): "Whenever you use a polearm or a spear attack to push
 * or slide a target 2 or more squares, you can also knock that target prone at the end of the forced movement." Judged
 * once the creature has landed, against the squares it actually moved and the wield the attack was made with — the
 * weapon of a weapon attack, or the weapon used as the implement of an implement attack (the Alfsair Spear under Savage
 * Rend). Only the owner's own ATTACK powers qualify; a creature already prone, or dead, is left alone.
 */
function forcedMoveProneRider(ctx: Ctx, actor: Combatant, target: Combatant, move: ForcedMoveKind, squares: number, env: EffectEnv): void {
  const riders = actor.passives.forcedMoveProne ?? [];
  if (!riders.length || !env.power || env.power.kind !== 'attack') return;
  if (target.status.dead || has(target, 'prone') || !canBeForcedMoved(target, effectNamesObjects(env.power))) return;
  const implementAttack = !!env.power.attack?.implement || (env.power.keywords.includes('implement') && !env.power.keywords.includes('weapon'));
  const weapon = implementAttack ? (actor.implement ?? actor.weapon ?? null) : (actor.weapon ?? null);
  const ec: EvalContext = { ...evalCtxFor(ctx, actor, target, env), weapon };
  for (const r of riders) {
    if (!r.moves.includes(move) || squares < r.minSquares) continue;
    if (r.predicate && evalPredicate(r.predicate, ec).applies !== true) continue;
    addCondition(ctx, target, 'prone', 'permanent', { sourceId: actor.id, sourceLabel: r.source, ...(env.attackId ? { attackId: env.attackId } : {}) });
    ctx.note(`${target.name} is knocked prone at the end of the ${move} (${r.source}: ${squares} squares with a ${weapon?.name ?? 'weapon'})`, 'good');
    return;
  }
}

export function applyForcedMoveDecision(ctx: Ctx, d: Extract<Decision, { kind: 'forcedMoveDestination' }>, destination?: Cell | null, declined = false, path?: Cell[] | null): Cell | null {
  const mover = ctx.maybe(d.moverId);
  if (!mover) return null;
  const src = ctx.maybe(d.forId);
  const before = { x: mover.pos.x, y: mover.pos.y };
  // 0.8.314: the seat took none of the printed distance. The rest of the line still runs — declining the
  // slide of a Majestic Word does not decline the healing that came with it.
  const moved = declined ? { moved: 0, path: [] as Cell[] } : forcedMove(ctx, mover, {
    move: d.move, squares: d.squares, sourceId: d.forId, origin: src?.pos ?? mover.pos, ...(src ? { originSize: src.sizeCells } : {}),
    label: 'forced movement',
    // pass69: this decision only exists because `forcedMoveCandidates` offered squares for
    // this mover, and it offers none for an object the effect does not name. An object that
    // got this far was already ruled a legal mover; re-deriving it here from a power the
    // decision may not carry would silently discard the seat's answer.
    objectsAllowed: mover.kind === 'object',
    ...(destination ? { destination } : {}),
    // 0.8.341: the seat's own route (already judged by `forcedPathRefusal`).
    ...(path?.length ? { path } : {}),
    // 0.8.317 (round 2, review): the attack parked on this window (a readied action the push sets off waits for it).
    ...(d.pending?.attackId ? { attackId: d.pending.attackId } : {}),
  });
  if (declined) ctx.note(`${mover.name} is left where it stands (${d.move} declined)`, 'info');
  // 0.8.332 (Polearm Momentum): the seat-chosen square is the end of the forced movement too.
  if (moved.moved > 0 && src && d.pending) forcedMoveProneRider(ctx, src, mover, d.move, moved.moved, { ...d.pending.continuation, actorId: d.forId, targetId: mover.id, ...(d.pending.attackId ? { attackId: d.pending.attackId } : {}), where: d.pending.where ?? 'effect', attackKind: null });
  const vacated = moved.moved > 0 ? before : d.pending?.vacated ?? null;
  if (d.pending) {
    const p = d.pending;
    const pause = applyEffects(ctx, p.rest, {
      ...p.continuation, actorId: p.actorId, targetId: p.targetId ?? null, attackId: p.attackId,
      powerId: p.powerId, powerName: p.powerName, label: p.label, where: p.where ?? 'effect',
      attackKind: null, vacated,
    });
    const sus = ctx.s.suspended;
    if (pause && sus?.kind === 'attack' && sus.decisionIds.includes(d.id)) sus.decisionIds.push(pause.decisionId);
  }
  return vacated;
}

function evalCtxFor(ctx: Ctx, actor: Combatant, target: Combatant | null, env: EffectEnv): EvalContext {
  // 0.8.309: the use's own target list is what `self.targetCount` counts (Vault the Fallen's "if you target two
  // creatures"); it rides the environment already, so the count follows it through every chooser and park.
  const counted = env.powerTargetIds ? { targetCount: env.powerTargetIds.length } : {};
  // 0.8.318 (owed round, Cosmic Vengeance): the answered hit's outcome rides the answer.
  const crit = { ...(env.triggeringCrit ? { triggeringCrit: true } : {}), ...(env.targetHpBefore != null ? { targetHpBefore: env.targetHpBefore } : {}),
    // 0.8.330 (Furious Assault): the answered attack's weapon-ness rides the answer beside its crit.
    ...(env.triggeringWeaponAttack != null ? { triggeringWeaponAttack: env.triggeringWeaponAttack } : {}) };
  if (env.evalCtx && (!target || env.evalCtx.target?.id === target.id)) return { ...env.evalCtx, ...counted, ...crit, ...(env.hits ? { hits: env.hits } : {}) };
  return { state: ctx.s, terrain: ctx.terrain(), attacker: actor, target, power: env.power ?? null, attackKind: env.attackKind ?? null, weapon: actor.weapon, charging: false, isOpportunityAttack: false, ca: false, flanking: false, ...counted, ...crit, ...(env.hits ? { hits: env.hits } : {}) };
}

/** Appendix D #6: the damage spec after conditional swaps. */
export function resolveDamageSpec(ctx: Ctx, actor: Combatant, printed: Extract<Effect, { kind: 'damage' }>['damage'], target: Combatant | null, env: EffectEnv): Extract<Effect, { kind: 'damage' }>['damage'] {
  // 0.8.348 (D-WEAPONS, Chromatic Orb): "Roll a d6 to determine the attack's damage type" — the type the line's table lands on.
  const spec = typedByTable(ctx, actor, printed, env);
  if (spec.featureDice) return featureDiceSpec(ctx, actor, spec);
  if (!spec.alternates?.length) return spec;
  const ec = evalCtxFor(ctx, actor, target, env);
  for (const alt of spec.alternates) {
    if (evalPredicate(alt.predicate, ec).applies !== true) continue;
    const { predicate: _p, ...rest } = alt;
    void _p;
    const out = { ...spec, ...rest };
    if (rest.dice != null || rest.weaponDice != null) { if (rest.dice == null) delete out.dice; if (rest.weaponDice == null) delete out.weaponDice; }
    delete out.alternates;
    return out;
  }
  return spec;
}

/** S3 (damage.type): the damage types this packet carries. A spec with no type of its own takes the type the
 *  power's `chooseDamageType` / `setDamageType` sentence names — the engine picks the FIRST listed (the brain
 *  and the delve never stop to ask; a seat's choice is a later phase's decision). */
export function resolvedDamageTypes(power: PowerDef | null, spec: DamageSpec, chosen?: string | null): string[] {
  if (spec.type.length) return spec.type;
  if (!power) return spec.type;
  for (const list of [power.effect, power.hit, power.miss]) {
    for (const e of list ?? []) {
      if (e.kind === 'setDamageType' && e.type.length) return [...e.type];
      // 0.8.351 (O-WEAPONS): the seat's pick (`AttackOptions.damageType`) when the card lists it; else the first listed.
      if (e.kind === 'chooseDamageType' && e.any.length) return [chosen && e.any.includes(chosen.toLowerCase()) ? chosen.toLowerCase() : e.any[0]];
    }
  }
  return spec.type;
}

/** S3 (damage.unreducible): the intake flags a DamageSpec carries. */
export function damageQualifierInput(spec: DamageSpec): { ignoreResist?: boolean; ignoreInsubstantial?: boolean; unreducible?: boolean } {
  return {
    ...(spec.ignoreResist ? { ignoreResist: true } : {}),
    ...(spec.ignoreInsubstantial ? { ignoreInsubstantial: true } : {}),
    ...(spec.unreducible ? { unreducible: true } : {}),
  };
}

/** S3 (condition.defenseVsType / condition.invisibleHidden): a scope the text named symbolically ("against the
 *  target's attacks", "invisible TO THE TARGET") becomes an id the moment the condition is applied. */
function resolveScope(data: ConditionData | undefined, env: EffectEnv): ConditionData | undefined {
  if (!data) return data;
  // 0.8.309: `vsCreature` names who is SWUNG AT ("a +2 bonus to attack rolls against that enemy"); `from` names
  //  who SWINGS. Both land on the same `vsId` — the creature at the other end of the exchange.
  const who = data.vsWho ?? data.against?.from ?? data.against?.vsCreature;
  if (!who) return data;
  const id = who === 'source' ? env.actorId : who === 'triggering' ? (env.triggeringId ?? env.targetId ?? null) : (env.targetId ?? null);
  if (!id) return data;
  return { ...data, vsId: id };
}

/** S3 (heal.secondWind): the subject uses its second wind now — the healing surge, the +2 to all defenses and
 *  the once-per-encounter flag. The action it costs is the caller's business (the command spends it; an
 *  `Effect.secondWind` with `asAction: 'free'` spends nothing). */
export function useSecondWind(ctx: Ctx, c: Combatant, label = 'Second Wind', extra?: { amount?: number; dice?: string }): void {
  // 0.8.353 (O-LEADERS2 — Epic Recovery): set once the creature's second winds for the encounter are used.
  markSecondWindUsed(ctx, c);
  const before = c.hp;
  heal(ctx, c, { surge: true, sourceId: c.id, label, ...(extra?.amount ? { amount: extra.amount } : {}), ...(extra?.dice ? { dice: extra.dice } : {}) });
  addCondition(ctx, c, 'secondWindDefense', 'sont', { sourceId: c.id, sourceLabel: label });
  ctx.emit({ type: 'SecondWind', combatantId: c.id, amount: c.hp - Math.max(0, before), hpAfter: c.hp });
  // pass69 (HotFK Animal Companion; the HotF Fey Beast Companion prints it word
  // for word): "Whenever you use your second wind, your animal companion also
  // regains hit points equal to your healing surge value." No surge of its own
  // leaves the sheet — it shares the owner's total, and the owner just paid.
  // The Ranger's beast is NOT in this family: it has surges (Sturdy Beast) and
  // a second wind (Spirit Link) of its own.
  // …unless the SHEET already carries the same printed line as a compiled trigger (the
  // class feature's own text, read by the grammar): the creature is healed once, by
  // whichever of the two the build actually has.
  const sheetHealsCompanion = c.passives.triggers.some(t => t.when === 'usedSecondWind'
    && (t.then?.effects ?? []).some(e => e.kind === 'heal' && e.who === 'companion'));
  if (!sheetHealsCompanion) {
    for (const pet of ownedCreatures(ctx.s, c.id, 'animal')) {
      if (pet.companion?.sharedMovement !== 'sentinel-animal' || pet.hp <= 0) continue;
      heal(ctx, pet, { amount: c.surgeValue, sourceId: c.id, label: `${label} (${pet.companion.label ?? pet.name})` });
    }
  }
  // S2b: "when you use your second wind, you regain an additional 5 hit points" (Improved Second Wind and kin).
  fireTriggers(ctx, { when: 'usedSecondWind', subjectId: c.id, otherId: null, phase: 'reaction' });
}

/**
 * One skill check through the engine's single roll path — the same one Hide, Stabilize and EscapeGrab use
 * (S4, skill.check: a check printed INSIDE a power rolls no differently from one a command asks for).
 * `extra` is a situational modifier the caller knows about (a Stealth penalty for moving).
 */
/** 0.8.317 (E1): a printed DC that is arithmetic on the power user's own numbers — "20 + one-half your level",
 *  "10 + your Charisma modifier + one-half your level", "15 + your level". Null when any term is not one of those. */
function dcFromText(text: string, user: Combatant): number | null {
  const terms = text.replace(/^(?:dc\s+|equal to\s+)/i, '').split(/\s*\+\s*/).map(t => t.trim().toLowerCase()).filter(Boolean);
  if (!terms.length) return null;
  let dc = 0;
  for (const t of terms) {
    if (/^\d+$/.test(t)) { dc += parseInt(t, 10); continue; }
    if (/^(?:one-?half|half) (?:of )?your level$/.test(t)) { dc += Math.floor(user.level / 2); continue; }
    if (/^your level$/.test(t)) { dc += user.level; continue; }
    const ab = /^your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier$/.exec(t);
    if (ab) { const key = ({ strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha' } as const)[ab[1] as 'strength']; dc += abilityMod(user.abilities[key]); continue; }
    return null;
  }
  return dc;
}

export function skillRoll(ctx: Ctx, c: Combatant, skill0: string, purpose?: string, extra = 0, dc?: number,
  /** 0.8.353 (O-REROLL-D): the COMMAND that rolls this check — a failure a seat could reroll parks it (`paused`), and the
   *  command's rest runs when the window closes (`checkWindow.ts`). Absent: the rerolls answer by the rule, as before. */
  resume?: Command): { natural: number; total: number; bonus: number; paused?: boolean } {
  // 0.8.353 (O-ITEMS2 — Nimble Shoes): "you can make an Acrobatics check instead" — the better skill is the one rolled.
  const skill = insteadSkillFor(c, skill0);
  const natural = ctx.die(20);
  const total0 = skillBonus(c, skill) + extra;
  const bonus = total0;
  const total = natural + bonus;
  ctx.emit({ type: 'RollMade', kind: 'skill', combatantId: c.id, expr: `1d20${bonus >= 0 ? '+' : ''}${bonus}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }, { label: skill, value: bonus, type: 'flat' }], natural, value: total, label: purpose ? `${skill} (${purpose})` : skill, dice: [natural] });
  // 0.8.351 (O-REROLL-B): a check that fails against a known DC is answered by the rerolls that can turn it
  // (`engine/checkReroll.ts`) — the roll as it then stands is the check.
  if (dc != null && total < dc) {
    const r = answerFailedCheck(ctx, c, skill, natural, bonus, dc, purpose, resume);
    return { natural: r.natural, total: r.total, bonus, ...(r.paused ? { paused: true } : {}) };
  }
  return { natural, total, bonus };
}

/** 0.8.353 (O-ITEMS2): the skill a check of `skill` is made with — another the creature "can make … instead"
 *  (`ModifierApplies 'skillInstead'`, an always-on modifier) when its bonus is higher; else `skill` itself. */
export function insteadSkillFor(c: Combatant, skill: string): string {
  let best = skill;
  let bestBonus = skillBonus(c, skill);
  for (const m of [...c.modifiers, ...conditionModifiers(c)]) {
    if (m.applies !== 'skillInstead' || !m.insteadSkill || m.predicate.kind !== 'always' || (m.skill ?? '').toLowerCase() !== skill.toLowerCase()) continue;
    const b = skillBonus(c, m.insteadSkill);
    if (b > bestBonus) { best = m.insteadSkill; bestBonus = b; }
  }
  return best;
}

/** The subject's total bonus with a skill: the trained number the sheet carries, else half level + the
 *  skill's ability, plus the standing skill modifiers and the blinded/deafened Perception penalties. */
export function skillBonus(c: Combatant, skill: string): number {
  const key = Object.keys(c.skills).find(k => k.toLowerCase() === skill.toLowerCase());
  let bonus = key ? c.skills[key] : c.halfLevel + defaultSkillAbility(c, skill);
  if (skill.toLowerCase() === 'stealth' && c.stealth != null && !key) bonus = c.stealth;
  for (const m of [...c.modifiers, ...conditionModifiers(c)]) if (m.applies === 'skill' && m.predicate.kind === 'always' && (!m.skill || m.skill.toLowerCase() === skill.toLowerCase())) bonus += m.value;
  if (skill.toLowerCase() === 'perception') {
    if (has(c, 'blinded')) bonus -= 10;
    if (has(c, 'deafened')) bonus -= 10;
  }
  return bonus;
}

function defaultSkillAbility(c: Combatant, skill: string): number {
  const sk = skill.toLowerCase();
  const map: Record<string, keyof Combatant['abilities']> = {
    acrobatics: 'dex', athletics: 'str', arcana: 'int', bluff: 'cha', diplomacy: 'cha', dungeoneering: 'wis', endurance: 'con',
    heal: 'wis', history: 'int', insight: 'wis', intimidate: 'cha', nature: 'wis', perception: 'wis', religion: 'int', stealth: 'dex',
    streetwise: 'cha', thievery: 'dex',
  };
  const ab = map[sk];
  if (sk === 'perception') return c.perception - c.halfLevel;
  return ab ? abilityMod(c.abilities[ab]) : 0;
}

/** S4 (resource.usage): does a power match the filter a `regainPower` names? Every field present must
 *  hold — the usage window, attack or utility, the class, a power-source keyword. */
/** 0.8.351 (O-GRAMMAR-C item 6): the middle square of an area (a zone's cells) — its burst's origin square. */
function centreOf(cells: readonly Cell[] | null): Cell | null {
  if (!cells?.length) return null;
  const xs = cells.map(c => c.x), ys = cells.map(c => c.y);
  return { x: Math.floor((Math.min(...xs) + Math.max(...xs)) / 2), y: Math.floor((Math.min(...ys) + Math.max(...ys)) / 2) };
}

/** 0.8.351 (O-GRAMMAR-C item 4, Caiphon's Hungry Mercy): a table each subject rolls for itself (`rollTable.perSubject`) — the
 *  surge it costs first (`costSurge`), and only for a creature that has a spent power one of the rows could give back. */
function rollPerSubject(ctx: Ctx, actor: Combatant, e: Extract<Effect, { kind: 'rollTable' }>, env: EffectEnv, label: string): EffectPause | null {
  const regains = e.rows.flatMap(r => (r.effects ?? []).filter((x): x is Extract<Effect, { kind: 'regainPower' }> => x.kind === 'regainPower'));
  for (const subject of resolveWho(ctx, e.perSubject!.who, env)) {
    if (e.perSubject!.costSurge && subject.surges < 1) { ctx.note(`${label}: ${subject.name} has no healing surge to spend`, 'info'); continue; }
    if (regains.length && !subject.powers.some(p => p.expended && regains.some(g => g.which === 'any' && regainMatches(p.def, g)))) { ctx.note(`${label}: ${subject.name} has no spent power to recover — keeps its surge`, 'info'); continue; }
    const sub: EffectEnv = { ...env, targetId: subject.id };
    if (e.perSubject!.costSurge) { const r = applyEffect(ctx, { kind: 'loseSurge', who: 'target' }, sub); if (r) return r; }
    const roll = rollDice(ctx, e.die, { label });
    ctx.emit({ type: 'RollMade', kind: 'other', combatantId: subject.id, expr: e.die, breakdown: roll.breakdown, value: roll.total, label: `${label} (${subject.name})`, dice: roll.dice });
    const row = e.rows.find(x => roll.total >= x.min && roll.total <= x.max);
    if (!row) { ctx.note(`${label} — ${subject.name} rolled ${roll.total}: nothing happens`, 'info'); continue; }
    ctx.note(`${label} — ${subject.name} rolled ${roll.total}: ${row.text}`, 'info');
    if (row.effects?.length) { const r = applyEffects(ctx, row.effects, sub); if (r) return r; }
  }
  return null;
}

function regainMatches(def: PowerDef, e: Extract<Effect, { kind: 'regainPower' }>): boolean {
  if (e.usage?.length) {
    const ok = e.usage.some(u => u === 'utility' ? def.kind === 'utility' : def.usage.kind === u);
    if (!ok) return false;
  }
  if (e.powerKind && def.kind !== e.powerKind) return false;
  if (e.className && (def.className ?? '').toLowerCase() !== e.className.toLowerCase()) return false;
  if (e.keyword?.length && !e.keyword.some(k => def.keywords.some(x => x.toLowerCase() === k.toLowerCase()))) return false;
  return true;
}

/** S4: a power on the subject's bar named by an earlier clause — by id or by printed name. */
/** Lane E1: a granted trigger's "regain the use of this power" bound to the granting card (`which: 'named'`, its id). */
function bindThisPowerInBody(trigger: TriggerDef, powerId: PowerId): TriggerDef {
  const bind = (list: Effect[] | undefined): { list: Effect[] | undefined; changed: boolean } => {
    if (!list) return { list, changed: false };
    let changed = false;
    const out = list.map((x): Effect => {
      if (x.kind === 'regainPower' && x.which === 'this') { changed = true; return { ...x, which: 'named', power: powerId }; }
      if (x.kind === 'when') {
        const t = bind(x.then); const f = bind(x.else);
        if (t.changed || f.changed) { changed = true; return { ...x, then: t.list ?? x.then, ...(x.else ? { else: f.list } : {}) } as Effect; }
      }
      return x;
    });
    return { list: changed ? out : list, changed };
  };
  const b = bind(trigger.then.effects);
  return b.changed ? { ...trigger, then: { ...trigger.then, effects: b.list } } : trigger;
}

function powerNamed(c: Combatant, name: string | undefined): PowerInstance | null {
  if (!name) return null;
  const want = name.toLowerCase().trim();
  return c.powers.find(p => p.def.id === name || p.def.name.toLowerCase() === want) ?? null;
}

export function applyEffect(ctx: Ctx, e: Effect, env: EffectEnv): EffectPause | null {
  const previous=ctx.activeEffectKeywords;
  ctx.activeEffectKeywords=env.power?.keywords??env.keywords??[];
  const previousTarget=ctx.activePowerTargetId;ctx.activePowerTargetId=env.targetId??null;
  const previousPower=ctx.activePowerName;ctx.activePowerName=applyingPowerName(ctx,env);
  const previousKind=env.effectKind;env.effectKind=e.kind;
  // 0.8.353 (T-WARLORD-C): this effect's own limits on its subject — not its parent's (a pick's nested riders bind by id).
  const previousRules=env.pickRules;env.pickRules=e.pickRules;
  try{
    // 0.8.353 (O-FLIGHT-C): a fall inside an effect that can pause waits for its seat's window (engine/fallWindow1106.ts).
    const run=withFallParking(!!env.pausable,()=>applyEffectInternal(ctx,e,env));
    const r=run.value??(run.parked?{decisionId:run.parked}:null);
    // 0.8.351 (O-GRAMMAR-B item 1): Underfoot Hustle's crossing is THIS shift's — over when the effect is (a parked walk ends it itself).
    if(!r&&e.kind==='shift'&&e.throughEnemies)endAllOneShiftCrossings(ctx);
    return r;
  }
  finally{ctx.activeEffectKeywords=previous;ctx.activePowerTargetId=previousTarget;ctx.activePowerName=previousPower;env.effectKind=previousKind;env.pickRules=previousRules;}
}

/** Phase 3 (marks): the power whose effect this is, by the name its next use fires `usesPowerAgain` with — the card on
 *  the actor's bar when the env names one by id (a trigger's env carries its LABEL as `powerName`), else the use's. */
function applyingPowerName(ctx: Ctx, env: EffectEnv): string | null {
  if (env.power) return env.power.name;
  const card = env.powerId ? ctx.maybe(env.actorId)?.powers.find(p => p.def.id === env.powerId) : undefined;
  return card?.def.name ?? env.powerName ?? null;
}

/** Phase 3 (marks): the applying power, for an "until you use this power again" clock `expandDuration` builds. */
function usingPower(ctx: Ctx): { powerName?: string } {
  return ctx.activePowerName ? { powerName: ctx.activePowerName } : {};
}
function applyEffectInternal(ctx: Ctx, e: Effect, env: EffectEnv): EffectPause | null {
  const actor = ctx.c(env.actorId);
  const label = env.label ?? env.powerName ?? 'effect';
  const where = env.where ?? 'effect';
  if (env.chosenId === '__engine__') env = { ...env, chosenId: null };
  // 0.8.353 (T-WARLORD-C): a card whose limits on its subject ("one ally you can see") leave nobody is not made, and says why.
  if (e.pickRules && !env.chosenId && pickRulesGate(ctx, e, env, actor, label)) return null;
  // pass69 residual 4: a CREATURE-pick window does not suspend the table — the riders after it are about other
  // creatures and the seat can answer at leisure, which is the contract `gap-team-seats` pins. The either/or
  // BRANCH window does suspend, because what follows it depends on which branch was taken.
  if (askForChoice(ctx, e, env, actor)) return null;
  switch (e.kind) {
    case 'damage': {
      for (const target of subjectsOf(ctx, e, env)) {
        const spec = resolveDamageSpec(ctx, actor, e.damage, target, env);
        // 0.8.351 (O-LEADERS): Breaching Action / Elemental Breach deal the type the dealer chose (`typeFromChoice`).
        const types = choiceDamageTypes(ctx, actor, spec, label) ?? resolvedDamageTypes(env.power ?? null, spec);
        if (spec.extra && extraSink) {
          // Extra damage on the attack in flight: rolled at the attack's crit status, folded into its packet.
          extraSink.amount += damageAmount(ctx, actor, spec, label, env.attackId, { maximize: extraSink.maximize, target, weapon: actor.weapon });
          for (const t of types) if (!extraSink.types.includes(t)) extraSink.types.push(t);
          continue;
        }
        // 0.8.297 (Flurry of Blows): "If the target wasn't targeted by the triggering attack, the damage
        // increases by 2 (4 at 11th level and 6 at 21st level)" — judged against the triggering attack's target list;
        // with no such list known the bonus is not paid (fail closed).
        const notTargeted = e.damage.notAttackTargetBonus && env.attackTargetIds && !env.attackTargetIds.includes(target.id) ? e.damage.notAttackTargetBonus : 0;
        const amount = damageAmount(ctx, actor, spec, label, env.attackId, { target }) + notTargeted;
        if (notTargeted) ctx.note(`${target.name} was not a target of the triggering attack: +${notTargeted} (${label})`, 'info');
        (env.hitThisList ??= []).push(target.id);
        // pass69 (report wYR8UhPOKysFkfPyoTG5): a rider on a HIT or a MISS line is the attack's own damage and
        // carries its class; an Effect line's automatic damage, a zone body and a trigger's damage are not an
        // attack's, however the power is keyworded, and an attack-scoped vulnerability must not reach them.
        // The test is the one `isMiss` and `skipWeakened` beside it already use.
        const fromAttack = (where === 'hit' || where === 'miss') && !!env.power?.attack;
        applyDamage(ctx, target, { amount, types, sourceId: actor.id, attackId: env.attackId, label, attackKind: env.attackKind ?? null, ...(fromAttack ? { fromAttack, attackClass: attackClassOf(env.power?.keywords ?? env.keywords, !!env.power?.attack?.weapon), powerKeywords: [...(env.power?.keywords ?? env.keywords ?? [])] } : {}), auto: spec.auto ?? true,isMiss:(where==='miss'&&!!env.power?.attack)||(!!env.missedTargetId&&env.missedTargetId===target.id), skipWeakened: !((where==='hit'||where==='miss')&&env.power?.attack), ...damageQualifierInput(spec) });
      }
      return null;
    }
    case 'saveGroup': {
      for(const target of resolveWho(ctx,e.who,env)) {
        // Identity includes bound ability amounts and source-relative clocks;
        // identical wording from two different ability scores is not identical damage.
        const identity=(value:unknown):unknown=>{
          if(Array.isArray(value)) return value.map(identity);
          if(value && typeof value==='object'){
            const record={...(value as Record<string,unknown>)};
            if(typeof record.ability==='string'){
              const mod=abilityMod(actor.abilities[record.ability as AbilityKey]);
              if(record.kind==='ongoing' && typeof record.amount==='number'){record.amount+=Math.floor(mod*(typeof record.abilityFactor==='number'?record.abilityFactor:1));delete record.ability;delete record.abilityFactor;}
              else if((record.kind==='resist'||record.kind==='vulnerable') && typeof record.value==='number'){
                record.value+=Math.floor(mod*(typeof record.abilityFactor==='number'?record.abilityFactor:1));delete record.ability;delete record.abilityFactor;
              }else record.boundAbility=mod;
            }
            return Object.fromEntries(Object.entries(record).filter(([,v])=>v!==undefined).sort(([a],[b])=>byCodePoint(a, b)).map(([k,v])=>[k,k==='duration' && (v==='eont'||v==='sont')?`${v}:${actor.id}`:identity(v)]));
          }
          return value;
        };
        const saveGroupKey=JSON.stringify(identity({keywords:[...new Set(ctx.activeEffectKeywords)].sort(),conditions:[...new Set(e.conditions)].sort(),ongoing:e.ongoing,saveBonus:e.saveBonus,effects:e.effects,aftereffect:e.aftereffect,onFailedSave:e.onFailedSave}));
        if(target.conditions.some(c=>c.duration.kind==='saveEnds' && c.duration.saveGroupKey===saveGroupKey)) continue;
        const duration: Duration={kind:'saveEnds',saveTrack:true,saveGroupId:ctx.nextId('savegroup'),saveGroupKey,...(e.saveBonus!=null?{saveBonus:e.saveBonus}:{}),...(e.aftereffect?{aftereffect:e.aftereffect}:{}),...(e.onFailedSave?{onFailedSave:e.onFailedSave}:{})};
        for(const condition of new Set(e.conditions)) addCondition(ctx,target,condition,duration,{sourceId:actor.id,sourceLabel:label,attackId:env.attackId});
        if(e.effects) applyEffects(ctx,e.effects.map(child=>({...child,duration,who:'target'} as Effect)),{...env,targetId:target.id});
        if(e.ongoing&&!(target.groupRole==='minion'&&where==='miss'&&env.power?.attack)) addCondition(ctx,target,'ongoing',duration,{sourceId:actor.id,sourceLabel:label,data:{amount:e.ongoing.amount,damageType:e.ongoing.type},attackId:env.attackId});
      }
      return null;
    }
    case 'condition': {
      const data = resolveScope(e.data, env);
      for (const target of subjectsOf(ctx, e, env)) {
        addCondition(ctx, target, e.condition, e.aftereffect?{...expandDuration(e.duration,{actorId:actor.id,targetId:target.id,round:ctx.s.round,...usingPower(ctx)}),aftereffect:e.aftereffect}:e.duration, { sourceId: actor.id, sourceLabel: label, ...(data ? { data } : {}), attackId: env.attackId });
      }
      return null;
    }
    case 'ongoing': {
      // S3 (damage.ongoingSpecial): "ongoing damage equal to 5 + your Strength modifier" — the modifier is
      // the APPLIER's and is fixed when the effect lands.
      const amount = e.amount + (e.ability ? Math.floor(abilityMod(actor.abilities[e.ability]) * (e.abilityFactor ?? 1)) : 0);
      for (const target of resolveWho(ctx, e.who, env)) {
        if(target.groupRole==='minion'&&where==='miss'&&env.power?.attack)continue;
        addCondition(ctx, target, 'ongoing', e.duration ?? { kind: 'saveEnds', ...(e.aftereffect ? { aftereffect: e.aftereffect } : {}) }, { sourceId: actor.id, sourceLabel: `ongoing ${amount} ${e.type}`.trim(), data: { amount, damageType: e.type || 'untyped' }, attackId: env.attackId });
      }
      return null;
    }
    case 'ongoingChange': {
      // S3 (damage.ongoingSpecial): "the ongoing damage increases to 10", "increases by 5", "it can't make a
      // saving throw against the ongoing damage on that turn". Edits what is already on the subject.
      for (const target of resolveWho(ctx, e.who ?? 'target', env)) {
        const ongoing = target.conditions.filter(x => x.kind === 'ongoing');
        if (!ongoing.length) { ctx.note(`${target.name} has no ongoing damage to change`, 'info'); continue; }
        for (const inst of ongoing) {
          const before = inst.data?.amount ?? 0;
          const after = e.to != null ? e.to : e.by != null ? before + e.by : before;
          inst.data = { ...inst.data, amount: after, ...(e.noSave ? { noSave: true } : {}) };
          inst.sourceLabel = `ongoing ${after} ${inst.data.damageType ?? 'untyped'}`.trim();
          if (after !== before) ctx.note(`${target.name}'s ongoing damage is now ${after}`, 'info');
        }
      }
      return null;
    }
    case 'forcedMove': {
      for (const target of subjectsOf(ctx, e, env)) {
        const { cell: origin, size: originSize } = forcedMoveOrigin(env, actor, target);
        // S5 (move.forcedSpecial): "its speed", "a number of squares equal to 3 + your Wisdom modifier", and a
        // destination with no count ("to a square adjacent to you") — the target is slid toward that square.
        // 0.8.318 (round 3): a rolled distance ("1d4 + 2 squares") is rolled for each creature it moves.
        const rolled = e.dice && typeof e.squares === 'number' ? rollDice(ctx, e.dice, { label: `${label} (${e.move} distance)` }) : null;
        if (rolled) ctx.emit({ type: 'RollMade', kind: 'other', combatantId: actor.id, expr: e.dice!, breakdown: rolled.breakdown, value: rolled.total, ...(env.attackId ? { attackId: env.attackId } : {}), label: `${label}: ${e.move} distance`, dice: rolled.dice });
        const squares = e.squares === 'speed' ? speedFor(target, 'walk')
          : e.squares === 'halfSpeed' ? Math.floor(speedFor(target, 'walk') / 2)
          : e.squares === 'any' ? Math.max(ctx.s.battlefield.width, ctx.s.battlefield.height)
          : e.squares + (e.ability ? Math.max(0, abilityMod(actor.abilities[e.ability])) : 0) + (rolled?.total ?? 0)
            // 0.8.331 (Fierce Thrasher Form): the mover's standing increase to its own forced moves.
            + forcedDistanceBonus(ctx, actor, target, e.move, env, label);
        // 0.8.312 (schema 75, Centered Flurry of Blows): "…or 1 square in any direction if the target wasn't
        // targeted by the triggering attack" — the destination binds only a creature the triggering attack
        // targeted; the flurry's other pick moves the printed count anywhere.
        const destinationWaived = !!e.destinationOnlyIfTargeted && !!env.attackTargetIds && !env.attackTargetIds.includes(target.id);
        if (destinationWaived) ctx.note(`${target.name} was not a target of the triggering attack: the ${e.move} may go in any direction (${label})`, 'info');
        const printedDestination = destinationWaived ? undefined : e.destination;
        // 0.8.351 (O-GRAMMAR-B item 4): "adjacent to the anomaly / the wicker man / the balor" — the creature or conjuration
        // the card names (`namedAnchor`); with none on the board the move is said and goes as printed, unaimed.
        const anchor = printedDestination === 'adjacentToNamed' ? namedAnchor(ctx, actor, e.anchorName ?? '') : destinationAnchor(ctx, printedDestination, env, target, actor);
        if (printedDestination === 'adjacentToNamed' && !anchor) ctx.note(`${label}: there is no ${e.anchorName ?? 'such creature'} on the battlefield to ${e.move} ${target.name} beside`, 'info');
        let destination: Cell | null = null;
        // 0.8.351 (O-GRAMMAR-B item 4): a SET of squares the card names ("outside the burst", "adjacent to any creature",
        // "within the zone created by guarded land") — the squares in reach that qualify; the seat picks among them, the
        // engine takes the nearest to where the creature stands. None in reach: said, and the creature stays.
        const squareSet = isSquareSetDestination(printedDestination)
          ? forcedMoveCandidates(ctx, target, e.move, squares, origin, effectNamesObjects(env.power), originSize).filter(c => squareSetOk(ctx, printedDestination!, c, target, actor, env, e.anchorName))
          : null;
        if (squareSet && !squareSet.length) {
          ctx.note(`${label}: no square within ${squares} that the ${e.move} can reach is ${printedDestination === 'outsideArea' ? 'outside the area' : printedDestination === 'adjacentToArea' ? 'beside the area' : printedDestination === 'inNamedZone' ? `in ${e.anchorName ?? 'the zone'}` : 'beside another creature'} — ${target.name} stays where it is`, 'info');
          continue;
        }
        // 0.8.311 (Centered Flurry of Blows): "you slide it 1 square TO A SQUARE ADJACENT TO YOU" on a
        // creature that already stands adjacent used to resolve to its own square — a slide of nothing, with no
        // window. The seat now picks among the squares within the printed distance that keep it adjacent (the
        // repositioning the card is for); an engine seat leaves it where it is, as before.
        let mustStayAdjacentTo: Combatant | null = null;
        if (printedDestination && (printedDestination === 'adjacentToSelf' || printedDestination === 'adjacentToTarget' || printedDestination === 'adjacentToAlly' || printedDestination === 'adjacentToTriggering' || printedDestination === 'adjacentToCompanion' || printedDestination === 'adjacentToEnemy' || printedDestination === 'adjacentToNamed') && anchor) {
          destination = nearestAdjacentCell(ctx.s, ctx.terrain(), target, anchor);
          // 0.8.314 (Impelling Force): a PRINTED distance with a printed destination is a choice, not a
          // shortest path — "you slide the target 5 squares to a space adjacent to one of your allies" has as
          // many answers as there are qualifying squares within 5, and the seat picks which. 0.8.311 opened
          // this window only for a creature already standing adjacent; it opens for any of them now, and an
          // engine seat still takes the nearest square (and still leaves an already-adjacent creature alone).
          if (typeof e.squares === 'number' && e.squares >= 1) { destination = null; mustStayAdjacentTo = anchor; }
        }
        // 0.8.309 (Luring Strike, Compelling Blade, Reaver's Hook): "slide the target 1 square INTO THE SPACE YOU
        // OCCUPIED" / "pull the target to the square you vacated" — one named square, the one the ACTOR just left.
        // With no such square on record (the actor has not moved, or its record is stale) the slide is not aimed
        // there: it says so and the ordinary forced move stands, which is the printed distance with no destination.
        else if (printedDestination === 'vacated') {
          destination = selfVacatedCell(actor);
          if (!destination) ctx.note(`${label}: ${actor.name} has not left a square for the ${e.move} to reach`, 'info');
          else if (!canOccupy(ctx.s, ctx.terrain(), target, destination).ok) { ctx.note(`${label}: the square ${actor.name} left will not hold ${target.name}`, 'info'); destination = null; }
        }
        // 0.8.295 (Wind Fury Assault's slide): a delve SEAT chooses the square too — the same gate the
        // single-subject chooser took at schema 63 (`!autoPlayerReactions` beside table mode); a brain-run hero still
        // lets the engine pick.
        const playerChooses = (e.chooser ?? 'attacker') === 'attacker' && (ctx.s.options.mode === 'table' || !ctx.s.options.autoPlayerReactions)
          && (actor.controller.startsWith('player:') || actor.controller === 'host') && !destination;
        if (playerChooses) {
          let candidates = squareSet ?? forcedMoveCandidates(ctx, target, e.move, squares, origin, effectNamesObjects(env.power), originSize);
          // 0.8.318 (Shout of Triumph): a creature with no square to go to is said, not skipped in silence.
          if (!candidates.length && squares > 0 && canBeForcedMoved(target, effectNamesObjects(env.power))) {
            ctx.note(`${label}: ${target.name} has no square it can be ${e.move === 'pull' ? 'pulled' : e.move === 'push' ? 'pushed' : 'slid'} to`, 'info');
            continue;
          }
          if (mustStayAdjacentTo) {
            const near = footprintCells(mustStayAdjacentTo.pos, mustStayAdjacentTo.sizeCells);
            candidates = candidates.filter(c => near.some(f => chebyshev(c, f) <= 1) && !(c.x === target.pos.x && c.y === target.pos.y));
          }
          // 0.8.314: the seat that OWNS the sliding may also leave the creature where it is. RC p.211 —
          // forced movement is "up to" the stated distance, and the mover may move the target fewer squares,
          // including none. The candidate list already carries every distance from 1 to N (the breadth-first
          // walk keeps each layer), so the shorter stops were there; only "none" was missing. An enemy's push
          // on a PC is still the attacker's choice and never opens this window at all.
          if (candidates.length > 0) {
            const id = ctx.nextId('dc');
            const pending: PendingForcedMove | undefined = env.pausable ? {
              effect: e, actorId: env.actorId, targetId: env.targetId ?? null,
              ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}),
              ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}),
              where: env.where ?? 'effect', rest: [], ...(env.vacated ? { vacated: env.vacated } : {}),
              continuation: {
                pausable: true, ...(env.power ? { power: env.power } : {}), ...(env.keywords ? { keywords: [...env.keywords] } : {}),
                ...(env.triggeringId !== undefined ? { triggeringId: env.triggeringId } : {}),
                ...(env.triggeringAllyId !== undefined ? { triggeringAllyId: env.triggeringAllyId } : {}),
                ...(env.attackVs !== undefined ? { attackVs: env.attackVs } : {}),
                ...(env.triggeringDamage !== undefined ? { triggeringDamage: env.triggeringDamage } : {}),
                ...(env.effectId !== undefined ? { effectId: env.effectId } : {}),
              },
            } : undefined;
            const decision: Decision = {
              id, kind: 'forcedMoveDestination', forId: actor.id, moverId: target.id, move: e.move, squares, candidates, canDecline: true,
              ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'engine',
              ...(pending ? { pending } : {}),
            };
            ctx.s.pendingDecisions.push(decision);
            ctx.emit({ type: 'DecisionOpened', decision });
            if (env.pausable) return { decisionId: id };
            continue;
          }
        }
        // An engine seat (or a seat with no square to pick) leaves an already-adjacent creature where it
        // stands (0.8.311); anywhere else it slides toward the nearest qualifying square, as it always did.
        // 0.8.314: only a slide that moves NOBODY is worth a line — a slide that cannot reach the printed
        // destination but still carries the creature toward it (Centered Flurry from three squares out) was
        // announcing a failure it had not had.
        if (mustStayAdjacentTo) {
          if (adjacent(target, mustStayAdjacentTo)) continue;
          destination = nearestAdjacentCell(ctx.s, ctx.terrain(), target, mustStayAdjacentTo);
          if (!destination) { ctx.note(`${label}: there is no free square beside ${mustStayAdjacentTo.name} for ${target.name} to be ${e.move === 'pull' ? 'pulled' : e.move === 'push' ? 'pushed' : 'slid'} to`, 'info'); continue; }
        }
        // 0.8.351 (O-GRAMMAR-B item 4): nobody asked — the qualifying square nearest the creature (ties top-left first).
        if (squareSet && !destination) {
          destination = [...squareSet].sort((a, b) => chebyshev(a, target.pos) - chebyshev(b, target.pos) || a.y - b.y || a.x - b.x)
            .find(c => !(c.x === target.pos.x && c.y === target.pos.y)) ?? squareSet[0];
          if (destination.x === target.pos.x && destination.y === target.pos.y) continue;
        }
        const preferHazard = actor.side === 'enemy' && !destination;
        const before = { x: target.pos.x, y: target.pos.y };
        const moved = forcedMove(ctx, target, { move: e.move, squares, sourceId: actor.id, origin, originSize, label, preferHazard, objectsAllowed: effectNamesObjects(env.power), ...(destination ? { destination } : {}), ...(env.attackId ? { attackId: env.attackId } : {}) });
        if (moved.moved > 0) env.vacated = before;
        // 0.8.332 (Polearm Momentum): prone at the end of a long enough push or slide the attack made.
        if (moved.moved > 0) forcedMoveProneRider(ctx, actor, target, e.move, moved.moved, env);
      }
      return null;
    }
    case 'heal': {
      // S3 (heal.special): the amount can carry an ability modifier (x `abilityFactor`) or be "equal to the
      // damage it deals" — the triggering attack's damage, which the trigger env carries.
      const bonus = (e.ability ? Math.floor(abilityMod(actor.abilities[e.ability]) * (e.abilityFactor ?? 1)) : 0)
        + (e.ofDamage === 'triggeringAttack' ? Math.max(0, env.triggeringDamage ?? 0) : 0)
        // 0.8.357 (found on Track G, G-e): "equal to YOUR LEVEL" / "one-half your level" — the user's level × the factor
        // the grammar carries (`level`, since Update 1's S4). The amount was read and never added: Dark One's Blessing
        // gave no temporary hit points, Astral Luck would have healed nothing.
        + (e.level ? Math.floor(actor.level * e.level) : 0);
      const amount = (e.amount ?? 0) + bonus;
      // 0.8.351 (O-ITEMS — Bolstering Weapon): "any bloodied ally … can also spend a healing surge" — the bloodied ones.
      const healed = resolveWho(ctx, e.who ?? 'target', env).filter(t => !e.onlyBloodied || t.hp <= t.bloodiedValue);
      // SB1 (Discord): "one ally within 5 squares of you gains temporary hit points" with no ally in
      // range is nobody's — say so in the log instead of granting nothing in silence (a solo ardent read it as
      // the temp hp never arriving; an ally is never yourself).
      if (healed.length === 0 && e.who && /ally|Ally/.test(e.who)) ctx.note(`${label}: no ally in range — nobody ${e.asTempHp || e.tempHp ? 'gains the temporary hit points' : 'is healed'} (an ally is never yourself)`, 'info');
      // 0.8.353 (T-WARLORD-C, Fearless Rescue): "an additional 1d6 hit points for every opportunity attack you provoke while
      // moving to the target" — the dice once per provocation on the user's walk in this use.
      const dice = e.dicePerOaProvoked ? perOaDice(ctx, actor, e.dice, env.attackId, label) : e.dice;
      for (const target of healed) {
        // 0.8.351 (O-GRAMMAR-A item 3): "enough hit points to bring you to half your maximum hit points" — from 0 when below.
        const upTo = e.toBloodied ? Math.max(0, target.bloodiedValue - Math.max(0, target.hp)) : 0;
        const result = heal(ctx, target, {
          ...(amount + upTo ? { amount: amount + upTo } : {}), dice, surge: e.surge, tempHp: e.tempHp, stackTempHp: e.stackTempHp,
          ...(e.stackTempHp ? { powerTempHp: powerTempHpFor(ctx, env.attackId, target.id) } : {}),
          sourceId: actor.id, label, allowUnconscious: e.allowUnconscious, power: env.power ?? null,
          ...(e.noSurgeSpent ? { noSurgeSpent: true } : {}),
          ...(e.surgeCount != null ? { surgeCount: e.surgeCount } : {}),
          ...(e.maxSurges != null ? { maxSurges: e.maxSurges } : {}),
          ...(e.noHitPoints ? { noHitPoints: true } : {}),
          ...(e.asTempHp ? { asTempHp: true } : {}),
        });
        if (!e.stackTempHp && result.tempHpGain && env.attackId && env.power && powerOwnsEffect(env.power, e)) {
          rememberPowerTempHp(ctx, env.attackId, target.id, result.tempHpGain);
        }
      }
      return null;
    }
    case 'gainSurge': {
      // S3 (heal.surgeValue): "each target regains a healing surge" — never above the day's total.
      for (const target of resolveWho(ctx, e.who ?? 'target', env)) {
        const room = Math.max(0, target.surgesPerDay - target.surges);
        // 0.8.325 (Gt4Cjwz1G5IBGKistBng — Blood Drinker): a vampire (Blood Is Life) may hold more surges than
        // its daily number until a short rest ends (`shortRest` trims them and restores its hit points).
        const holdsExtra = target.passives.features.includes('bloodIsLife');
        const n = holdsExtra ? Math.max(0, e.count ?? 1) : Math.min(e.count ?? 1, room);
        if (n <= 0) { ctx.note(`${target.name} has lost no healing surge to regain`, 'info'); continue; }
        target.surges += n;
        ctx.s.history.thisEncounter.surgesSpent -= Math.min(n, room);
        const over = target.surges - target.surgesPerDay;
        ctx.note(`${target.name} ${holdsExtra ? 'gains' : 'regains'} ${n} healing surge${n === 1 ? '' : 's'} (${label})${holdsExtra && over > 0 ? ` — ${target.surges} of ${target.surgesPerDay}; the extra ${over === 1 ? 'one is' : `${over} are`} lost at the end of a short rest, which restores every hit point` : ''}`, 'good');
      }
      return null;
    }
    case 'secondWind': {
      for (const target of resolveWho(ctx, e.who ?? 'self', env)) {
        if (e.mode === 'regain') {
          if (!target.history.secondWindUsed) { ctx.note(`${target.name} still has a second wind`, 'info'); continue; }
          target.history.secondWindUsed = false;
          regainSecondWind(target);
          ctx.note(`${target.name} regains the use of second wind (${label})`, 'good');
          continue;
        }
        if (target.history.secondWindUsed) { ctx.note(`${target.name} has already used second wind this encounter`, 'info'); continue; }
        if (target.surges <= 0) { ctx.note(`${target.name} has no healing surge left for second wind`, 'warn'); continue; }
        // The rider hands the use out for free unless it names a cost the subject pays now.
        const cost = e.asAction && e.asAction !== 'free' ? e.asAction : null;
        if (cost) {
          if (target.actions[cost] <= 0) { ctx.note(`${target.name} has no ${cost} action for second wind`, 'info'); continue; }
          target.actions[cost] -= 1;
        }
        // 0.8.331 (Encouraging Boost): the power's extra hit points ride the second wind's heal.
        const extra = e.bonus ? { amount: (e.bonus.amount ?? 0) + (e.bonus.ability ? Math.max(0, abilityMod(actor.abilities[e.bonus.ability])) : 0), ...(e.bonus.dice ? { dice: e.bonus.dice } : {}) } : undefined;
        useSecondWind(ctx, target, label, extra);
      }
      return null;
    }
    case 'chooseDamageType': case 'setDamageType': {
      // S3 (damage.type): the type is read off the power when its damage rolls (`resolvedDamageTypes`); the
      // engine takes the first listed rather than stopping the delve for a seat.
      ctx.note(`${label}: ${e.kind === 'setDamageType' ? e.type.join(' and ') : e.any[0]} damage`, 'info');
      return null;
    }
    case 'immune': {
      for (const target of resolveWho(ctx, e.who ?? 'self', env)) {
        addCondition(ctx, target, 'immune', e.duration, { sourceId: actor.id, sourceLabel: `immune to ${e.type} damage`, data: { damageType: e.type }, attackId: env.attackId });
      }
      return null;
    }
    // 0.8.339 (Unseen Shot): the flag the attack's reveal reads (attack.ts, after the hit/miss stage — the miss trigger
    // fires this first); cleared there whether or not the cover or concealment held.
    case 'remainHidden': {
      actor.history.remainHiddenAttack = true;
      return null;
    }
    case 'grantCA': {
      // 0.8.318 (round 3): "…to your beast companion" — the actor's own companion, or nobody when it has none.
      const companion = e.to === 'companion' ? resolveWho(ctx, 'companion', env)[0] ?? null : null;
      if (e.to === 'companion' && !companion) { ctx.note(`${label}: no companion to gain the combat advantage`, 'info'); return null; }
      const base: ConditionData | undefined = e.to === 'attacker' ? { toId: actor.id } : e.to === 'ownerSide' ? { toSide: actor.side } : companion ? { toId: companion.id } : undefined;
      const scope: ConditionData | undefined = e.once ? { ...base, oneUse: true } : base;
      for (const target of resolveWho(ctx, e.who, env)) addCondition(ctx, target, 'grantingAdvantage', e.duration, { sourceId: actor.id, sourceLabel: label, ...(scope ? { data: scope } : {}), attackId: env.attackId });
      return null;
    }
    case 'mark': {
      // S6 (condition.markMulti): "one or two enemies adjacent to you" — the nearest `max` of the subject set.
      let subjects = resolveWho(ctx, e.who, env);
      if (e.max != null && subjects.length > e.max) subjects = [...subjects].sort((a, b) => distanceBetween(a, actor) - distanceBetween(b, actor)).slice(0, e.max);
      for (const target of subjects) applyMark(ctx, target, actor, e.duration, e.feature, env.attackId);
      return null;
    }
    case 'designate': {
      for (const target of resolveWho(ctx, e.who, env)) designate(ctx, actor, target, e.which);
      return null;
    }
    case 'shift': case 'move': case 'teleport': {
      // S5 (move.destinationChoice / move.speedAndModes / move.vacated): one path for the three verbs — the
      // distance resolved against the sheet, the destination the text names, a seat's window when the seat may
      // aim, the engine's heuristic otherwise, and the OA rules of the verb (a shift never provokes; a walk
      // provokes unless the text says not, or not from the target).
      const kind = e.kind;
      // Phase 3 (movement pass): a walk parked on a seat's opportunity-attack window goes on from where it stood.
      if (env.resumeWalk && kind !== 'teleport') {
        const mover = ctx.maybe(env.resumeWalk.moverId);
        return mover ? walkEffectMove(ctx, e, env, mover, env.resumeWalk.walk, !!env.pausable, label, true, env.resumeWalk.stopped) : null;
      }
      // 0.8.330 (Acid Surge): the route a seat picked in a `pathChoice` window (the branch pins it), walked as picked.
      if (e.kind === 'shift' && e.route?.length) {
        const mover = (env.resumeMoverId ? ctx.maybe(env.resumeMoverId) : null) ?? subjectsOf(ctx, e, env, 'self')[0];
        if (!mover) return null;
        mover.history.lastMovePath = [{ x: mover.pos.x, y: mover.pos.y }];
        return startEffectWalk(ctx, e, env, mover, 'shift', e.route[e.route.length - 1], e.route.length * 2, !!env.pausable, label, e.route);
      }
      // S7 (summon.spiritCompanion): "You can teleport your spirit companion to a space adjacent to the target"
      // (Wrath of Winter), "you can move your spirit companion 3 squares" — the spirit is a conjuration, not a
      // creature: it is relocated within the distance, beside the destination's anchor when the text names one.
      if (e.who === 'companion') {
        const sp = spiritOf(ctx.s, actor.id);
        if (sp && !ownedCreatures(ctx.s, actor.id, ['beast', 'animal', 'familiar']).length) {
          const n = e.squares === 'speed' ? speedFor(actor, 'walk') : e.squares === 'halfSpeed' ? Math.floor(speedFor(actor, 'walk') / 2)
            : e.squares === 'any' ? Math.max(ctx.s.battlefield.width, ctx.s.battlefield.height) : e.squares + (e.ability ? Math.max(0, abilityMod(actor.abilities[e.ability])) : 0);
          const dest: MoveDestination = e.destination ?? (env.targetId ? 'adjacentToTarget' : 'towardTarget');
          const anchor = destinationAnchor(ctx, dest, env, actor, actor);
          relocateConjuration(ctx, sp, null, { squares: n, dest, anchor, cost: 'free', byId: actor.id });
          return null;
        }
      }
      // 0.8.323: a window being answered moves the creature it was opened for (`resumeMoverId`), whoever "an ally"
      // would resolve to now — the window's own answer must not walk a different ally.
      const pinned = env.resumeMoverId ? ctx.maybe(env.resumeMoverId) : null;
      // 0.8.353 (T-ALLYSHIFT, War Dance): the movers still owed this move after an earlier mover's window (`moverIds`).
      const movers = pinned ? [pinned] : e.moverIds ? e.moverIds.map(id => ctx.maybe(id)).filter((c): c is Combatant => !!c && !c.status.dead && !c.status.removed) : subjectsOf(ctx, e, env, 'self');
      // 0.8.354 (2C31qrIHhJB8O8b1d9kH — "the ally shift on Covering Attack doesn't work"): the card moves a creature
      // it picks by where it stands ("an ally adjacent to the target can shift 2 squares") and nobody stands there — said in
      // the log instead of nothing at all (the reporter's warlord was two squares from the Id Fiend, behind the fighter).
      if (!pinned && !e.moverIds && movers.length === 0) {
        const why = noMoverNote(e.who, kind, env.targetId ? ctx.maybe(env.targetId)?.name ?? null : null, actor.name);
        if (why) ctx.note(`${label}: ${why}`, 'info');
      }
      for (let mi = 0; mi < movers.length; mi++) {
        const mover = movers[mi];
        // A window for this mover holds the rest of them behind it (each asked in turn), not dropped.
        const owe = (p: EffectPause): EffectPause => queueRemainingMovers(ctx, p, e, movers.slice(mi + 1).map(c => c.id));
        const ms = movementState(mover);
        // 0.8.348 (D-GRAMMAR item 8): "You can move through squares occupied by enemies" (Underfoot Hustle).
        if (e.kind === 'shift' && e.throughEnemies) grantShiftThroughEnemies(ctx, mover, label);
        // 0.8.351 (O-GRAMMAR-B item 1): any other shift or move of the mover crosses no enemy on that card's word.
        else endOneShiftCrossing(ctx, mover);
        // 0.8.330 (Acid Surge): the attack that follows reads THIS shift's path; one not taken (declined, refused) must
        // leave no older path behind for it to read.
        // Lane E1 (qQ8gR3ln — Footwork Lure: "You can shift 1 square and slide the target 1 square into the space you
        // left"): the same for "the space you left" — a fighter who stayed put had the target slid into the square his move
        // of an EARLIER turn began in. Every move a card makes starts a fresh record; one not
        // taken leaves none.
        mover.history.lastMovePath = [{ x: mover.pos.x, y: mover.pos.y }];
        // 0.8.351 (O-ITEMS — Sonic Burst): the rest of the move after the attack is the mover's to take, and only a seat
        // that can be asked takes it; every automatic path ends where the attack was made, as before.
        if ((e.kind === 'shift' || e.kind === 'move') && e.remainder && !seatMayAim(ctx, mover, env)) { ctx.note(`${label}: ${mover.name} stays where the attack was made (the rest of the move is the seat's to take)`, 'info'); continue; }
        if (kind === 'teleport' && !ms.canTeleport) { ctx.note(`${mover.name} cannot teleport`, 'info'); continue; }
        if (kind !== 'teleport' && !ms.canMove) { ctx.note(`${mover.name} cannot move`, 'info'); continue; }
        if (kind === 'shift' && !ms.canShift) { ctx.note(`${mover.name} cannot shift`, 'info'); continue; }
        const fly = kind === 'move' && (e.mode === 'fly' || mover.moveMode === 'fly');
        const mode: 'shift' | 'teleport' | 'move' | 'fly' = kind === 'shift' ? 'shift' : kind === 'teleport' ? 'teleport' : fly ? 'fly' : 'move';
        const n = resolveSquares(ctx, mover, actor, e, mode);
        if (n <= 0) { ctx.note(`${mover.name} has no distance to ${kind}`, 'info'); continue; }
        const target = env.targetId ? ctx.maybe(env.targetId) : null;
        // The card's printed destination bounds the LEGAL squares (the seat's window lists every one of them;
        // with none printed, every square the distance reaches). The engine's own pick, when nobody asks, aims by
        // a heuristic: a teleport lands beside the target; a walk, or any move BEFORE the attack, closes on a target
        // out of reach and stays beside one already in reach (the matrix's avenger — "Before the attack, you shift
        // 2 squares" while adjacent — must not be dropped for want of a strictly-closer square, nor be narrowed to
        // the squares the heuristic likes: the third review).
        const inReach = !!target && withinReach(mover, target, Math.max(1, mover.reach));
        const pickDest: MoveDestination = e.destination ?? env.pickDestination ?? (kind === 'teleport'
          ? (mover.id === actor.id ? (target ? 'adjacentToTarget' : 'awayFromEnemies') : 'adjacentToSelf')
          : (mover.id === actor.id && target && (kind === 'move' || env.beforeAttack) ? (inReach ? 'adjacentToTarget' : 'towardTarget') : 'awayFromEnemies'));
        const dest = e.destination;
        const anchor = destinationAnchor(ctx, pickDest, env, mover, actor);
        const chosen = env.chosenCell ?? null;
        // A prone creature "can't move from its space, although it can teleport, crawl, or be forced to move" (RC
        // Prone, wording from memory): a power's walk or flight waits for it to stand (a shift is refused above).
        if (kind === 'move' && moveMustEnd(ctx, mover, fly ? 'fly' : 'walk')) { ctx.note(`${mover.name} is prone and cannot move until it stands`, 'info'); continue; }
        // Phase 3 (movement pass): a walk provokes as it goes, square by square (`startEffectWalk`) — no longer only from
        // the enemies beside its start square before it lands. It parks on a seat's window only when it moves one
        // creature, so no mover after it is left behind.
        const canPark = !!env.pausable && movers.length === 1;
        // 0.8.309: "into the space you occupied" — the square the ACTOR left, resolved from its own recorded
        // path (`selfVacatedCell`); `env.vacated` stays the square the TARGET left, which is a different rule.
        const vacatedCell = dest === 'vacated' || pickDest === 'vacated' ? selfVacatedCell(actor) : env.vacated ?? null;
        // 0.8.331 (tkcI0L0puFQabJEx7g7t #5): "You must end your movement in an unoccupied square" — no creature's space,
        // a swarm's included (`canOccupy` lets anyone end in a swarm's square; Acid Surge's printed rule does not).
        // 0.8.353 (T-WARLORD-C, Fearless Rescue): "the nearest square from which you can attack the target" with a REACH
        // weapon — the squares within the swing's reach (melee line of effect), not only the adjacent ones.
        const reachSquares = e.kind === 'move' && e.nearest && dest === 'adjacentToTarget' && mover.id === actor.id
          ? reachAttackSquares(ctx, mover, target, env.power, moveCandidates(ctx, mover, mode, n, undefined, anchor, vacatedCell, env.areaCells ?? null), chargeAttackReach) : null;
        const candidates = nearestOnly(ctx, mover, mode, n, e.kind === 'move' && !!e.nearest, (reachSquares ?? moveCandidates(ctx, mover, mode, n, dest, anchor, vacatedCell, env.areaCells ?? null))
          .filter(c => !(e.kind === 'shift' && e.endUnoccupied) || (c.x === mover.pos.x && c.y === mover.pos.y) || !endSquareOccupied(ctx, mover, c)));
        if ((dest === 'inArea' || dest === 'vacated' || dest === 'adjacentToArea' || dest === 'inOrAdjacentToArea' || dest === 'anotherInOrAdjacentToArea') && candidates.length === 0) { ctx.note(`${mover.name}: ${label} — no ${dest === 'vacated' ? 'square the mover left to return to' : 'square of the area to ' + kind + ' to'}`, 'info'); continue; }
        // "You can shift" may always be declined, even when a printed destination would otherwise exclude the
        // mover's current square. Keeping that square in the ordinary destination window also makes replay use
        // the same choice path as a taken shift.
        //
        // 0.8.309: only for a mover that is actually BEING ASKED, or answering. 141 prod cards gained
        // `optional` when the shift reader started reading the permission word, and offering "stay put" to the
        // engine's own heuristic would have let a brain — or a delve with auto reactions — decline a shift it
        // used to take, changing behaviour for seats nobody consulted. The decline is the seat's, so the square
        // is added only where the seat can see it.
        // 0.8.322: a creature a PICK chose is never asked for its own square (S5's contract; the pick's pending now
        // carries `pausable` for the user's own move inside it — Pass Forward), so neither the decline square nor
        // the window below is its.
        const pickedMover = !!env.chosenId && env.chosenId === mover.id;
        // 0.8.351 (T-WARLORD-A, plan decision 1 — a user's Opening Shove / Wolf Pack Tactics / Battlefront Shift): a move a
        // power GRANTS to another creature of the user's side — or to the user when a pick of the card chose it — is that
        // creature's seat's to aim whenever the seat can be asked, a creature a pick chose included (S5's "never asked
        // twice" rule sent the chosen ally to the engine's away-from-enemies square). Its own square is among the lit
        // squares: taking none of the move is the seat's answer too. The engine's own answer never takes it.
        const grantedSeat = kind === 'shift' || kind === 'move' ? grantedMoveSeat(ctx, actor, mover, { kind, pausable: !!env.pausable, picked: pickedMover }) : null;
        const mayDecline = (kind === 'shift' && e.optional
          && (!!chosen || (isPlayerControlled(mover) && !!env.pausable && !pickedMover
            && (mover.id === env.actorId || e.alwaysAsk || ctx.s.options.mode === 'table' || !ctx.s.options.autoPlayerReactions))))
          || (!!grantedSeat && chosen !== '__engine__')
          // 0.8.353 (O-LEADERS2): "you can teleport 1 square" offered at the mover's own seat (Cloak of Displacement, Fey Command).
          || (!chosen && optionalTeleportMayStay(e, kind, seatMayAim(ctx, mover, env)))
          // 0.8.354 (GQ5gH05CsIbjCGvW7Mcg): a move applied BY HAND is aimed by the mover's seat (commands.ts
          // ApplyEffect), and taking none of it is an answer — a by-hand shift pressed by mistake is not owed.
          || byHandMoveMayStay(env, isPlayerControlled(mover), chosen === '__engine__');
        if (mayDecline && !candidates.some(c => c.x === mover.pos.x && c.y === mover.pos.y)) {
          candidates.unshift({ x: mover.pos.x, y: mover.pos.y });
        }
        // 0.8.351 (O-FLIGHT): the user aimed its own flight in the command (Flyby Attack — flightEffects.ts).
        const preset = !chosen && mode === 'fly' && mover.id === actor.id ? takePresetFlight(ctx, mover, n, e.kind === 'move' ? e : null, env.targetId ?? null) : null;
        if (preset) {
          const to = preset.to;
          // 0.8.353 (O-FLIGHT-C): a seat's opportunity-attack window opened on the climb — the flight parks on it (the climb
          // and the walk go on once it is answered: `walkEffectMove`); where the list cannot wait the climb is made now.
          if (preset.climb) {
            const d = ctx.s.pendingDecisions.find(x => x.id === preset.climb!.decisionId);
            const goTo = to && !(to.x === mover.pos.x && to.y === mover.pos.y) && candidates.some(c => c.x === to.x && c.y === to.y) ? to : null;
            if (canPark && d?.kind === 'opportunityAttack' && !d.pending) return parkClimb(ctx, e, env, mover, goTo, preset.squares, preset.climb, d);
            climbAfterWindow(ctx, mover, preset.climb.to, preset.climb.asked, false);
          }
          if (to && !(to.x === mover.pos.x && to.y === mover.pos.y) && candidates.some(c => c.x === to.x && c.y === to.y)) {
            const pause = startEffectWalk(ctx, e, env, mover, 'fly', to, preset.squares, canPark, label);
            if (pause) return pause;
            continue;
          }
          // 0.8.353 (O-FLIGHT-C): a seat aimed only the HEIGHT (its height chip) — the climb is made; the square is still the
          // seat's to pick, with the squares left.
          if (!to && preset.squares > 0 && seatMayAim(ctx, mover, env)) {
            const rest = moveCandidates(ctx, mover, mode, preset.squares, dest, anchor, vacatedCell, env.areaCells ?? null);
            if (rest.length > 1) return openMoveWindow(ctx, { ...e, squares: preset.squares } as typeof e, env, mover, mode, preset.squares, rest, dest, pickDest);
          }
          continue;
        }
        if (chosen && chosen !== '__engine__') {
          if (!candidates.some(c => c.x === chosen.x && c.y === chosen.y)) { ctx.note(`${mover.name}: that square is no longer a legal destination`, 'warn'); }
          else if (chosen.x === mover.pos.x && chosen.y === mover.pos.y) { ctx.note(`${mover.name} stays put`, 'info'); }
          else if (kind === 'teleport') { const tp = effectTeleport(ctx, e, env, mover, chosen, canPark); if (tp) return tp; }
          else {
            // 0.8.330 (Acid Surge): the creatures the shift enters are the attack's targets — when routes to the square
            // enter different creatures, the seat picks the route (`enteredRoute`).
            const routed = e.kind === 'shift' && e.pathChoice === 'entered' ? enteredRoute(ctx, e, env, mover, mode as 'shift' | 'move' | 'fly', chosen, n, label) : null;
            if (routed && 'decisionId' in routed) return routed;
            // 0.8.341: the seat's own route to the square is walked as given (`movePathRefusal` judged it).
            const ownRoute = env.chosenPath?.length && env.chosenPath[env.chosenPath.length - 1].x === chosen.x && env.chosenPath[env.chosenPath.length - 1].y === chosen.y ? env.chosenPath : undefined;
            const pause = startEffectWalk(ctx, e, env, mover, mode as 'shift' | 'move' | 'fly', chosen, n, canPark, label, routed?.route ?? ownRoute);
            if (pause) return pause;
          }
          continue;
        }
        // 0.8.295 (Wind Fury Assault readied): an OPTIONAL move ("you can fly up to your speed") is the
        // seat's to aim; when the use cannot pause to ask — a readied action, a trigger's response — the engine does
        // not walk the seat's token on its own: the mover stays put and the card goes on from here.
        // 0.8.353 (T-WARLORD-C, Fearless Rescue): …except the move to "the nearest square from which you can attack the target",
        // which the response exists to make: the engine takes the nearest square (`nearest` already narrowed them) and says so.
        if (!chosen && kind === 'move' && e.optional && !env.pausable && isPlayerControlled(mover) && !ctx.s.options.autoPlayerReactions && !e.nearest) {
          ctx.note(`${mover.name} stays put — the move in ${label} is yours to aim and this use cannot ask`, 'info');
          continue;
        }
        if (!chosen && kind === 'move' && e.nearest && !env.pausable && isPlayerControlled(mover) && !ctx.s.options.autoPlayerReactions && candidates.length > 1) {
          ctx.note(`${label}: this moment could not wait for ${mover.name}'s pick of the nearest square — the engine picks it`, 'info');
        }
        // An explicit optional shift is a player choice: it is part of using the power (Wild Shape's exit), so
        // the attack/use frame can wait for the answer.
        //
        // 0.8.309: under the ordinary chooser gate. The shift reader now reads the permission word on 141 prod
        // cards, and opening a window for every one of them regardless of the gate stopped automated play from
        // moving at all — a delve with auto reactions, and the brain-driven allies of "one ally within 5 squares
        // of you can shift 1 square as a free action", simply stood still where they used to shift. A seat that
        // is not asked keeps the engine's pick, exactly as before.
        // WHOSE shift it is decides whether the reaction setting can silence the question.
        //
        // The card's own USER, and the stance exit (`alwaysAsk`), are asked whatever the setting says — that is
        // the contract this line has carried since S8a ("an explicit optional shift is a player choice even when
        // ordinary reaction choices are automated"): the seat is already in a decision loop with its own power,
        // and an engine that walks it away has wasted the permission. Passing Attack's "you can shift 1 square"
        // before its secondary is the pinned example.
        //
        // 0.8.309: a THIRD PARTY is different. The reader now reads the permission word on 141 cards, most of
        // which hand the shift to somebody else ("one ally within 5 squares of you can shift 1 square as a free
        // action"), and asking THEIR seat regardless of the setting stopped automated play from moving at all.
        // They take the ordinary chooser gate, so every brain-driven ally and every auto-reacting delve shifts
        // exactly as it did before, and only a seat that is asked can decline.
        const optionalPlayerShift = kind === 'shift' && e.optional && isPlayerControlled(mover) && !!env.pausable && !pickedMover
          && (mover.id === env.actorId || e.alwaysAsk || ctx.s.options.mode === 'table' || !ctx.s.options.autoPlayerReactions);
        // 0.8.353 (T-ALLYSHIFT): a move another creature's power grants names the creature it moves (one seat may run the party).
        const grantedReason = mover.id !== actor.id && mover.side === actor.side ? `${env.powerName ?? env.label ?? 'move'} — ${mover.name}` : undefined;
        if (!chosen && candidates.length > 1 && (seatMayAim(ctx, mover, env) || optionalPlayerShift)) {
          return owe(openMoveWindow(ctx, e, env, mover, mode, n, candidates, dest, pickDest, mover.id, grantedReason));
        }
        // 0.8.351 (T-WARLORD-A): …and a granted move nobody above asks — the chosen ally's — is offered to its own seat.
        if (!chosen && candidates.length > 1 && grantedSeat) {
          // 0.8.353 (T-ALLYSHIFT): the window names the creature it moves when the power is another's (one seat may run the party).
          return owe(openMoveWindow(ctx, e, env, mover, mode, n, candidates, dest, pickDest, grantedSeat, grantedReason));
        }
        // 0.8.323 (the 0.8.322 owed item — Victim of the Feywild): a TELEPORT of another creature is aimed by
        // the creature using the power. RC p.214: the user of a teleportation power chooses the destination and needs
        // line of sight to it — the square is the user's, not the teleported creature's. So when the mover's own seat is
        // not asked (a creature a pick chose never is; a brain-run ally has no seat), the seat that owns the card gets the
        // same window: the mover's legal squares, answered by the owner. A brain owner, an auto-reacting delve and a
        // list that cannot pause keep the engine's nearest square, exactly as before.
        // 0.8.348 (D-LEADERS, Victim of the Feywild): an ALLY teleported by the power picks its own landing square at its own
        // seat (`teleportAimSeat`); the user's seat (below) keeps the case where the ally's seat is not asked.
        if (!chosen && kind === 'teleport' && mover.id !== actor.id && candidates.length > 1) {
          const allySeat = teleportAimSeat(ctx, actor, mover, !!env.pausable);
          if (allySeat) return owe(openMoveWindow(ctx, e, env, mover, mode, n, candidates, dest, pickDest, allySeat));
          // … and "the ally CAN teleport 1 square" (Fey Command) with nobody asked and no square printed: the permission
          // is the ally's, so the engine leaves it where it stands rather than aim it for it.
          // 0.8.351 (O-LEADERS): … and with the ally's seat not asked, the engine places it as the brain would (beside an enemy,
          // flanking where it can; an ally already beside an enemy stays) — `brainOwnTeleportCell`, said in the log.
          // 0.8.353 (O-LEADERS2): …and with the ally's own seat askable at its attack's head, the teleport is offered there.
          if (allyOwnTeleportStays(e, dest) && handApTeleportToSeat(ctx, mover, e, label)) continue;
          if (allyOwnTeleportStays(e, dest)) {
            const cell = brainOwnTeleportCell(ctx, mover, candidates, env.triggeringId ?? env.targetId ?? null);
            if (!cell) { ctx.note(`${mover.name} stays put — the teleport in ${label} is the ally's to aim, and the engine found no better square for it`, 'info'); continue; }
            const fromPos = { x: mover.pos.x, y: mover.pos.y };
            teleportTo(ctx, mover, cell);
            fireMoved(ctx, mover, fromPos, { mode: 'teleport', movedBy: env.actorId, ...movedHow(env) });
            ctx.note(`${mover.name} teleports ${n} square${n === 1 ? '' : 's'} to (${cell.x},${cell.y}) — ${label}: the engine placed it, the ally's seat was not asked`, 'info');
            continue;
          }
        }
        if (!chosen && kind === 'teleport' && mover.id !== actor.id && candidates.length > 1 && !!env.pausable && !ctx.s.options.autoPlayerReactions) {
          const decider = actor.ownerId ? (ctx.maybe(actor.ownerId) ?? actor) : actor;
          if (isPlayerControlled(decider)) return owe(openMoveWindow(ctx, e, env, mover, mode, n, candidates, dest, pickDest, decider.id));
        }
        // The engine's heuristic, among the legal squares.
        if (kind === 'teleport') {
          const cell = pickTeleportCell(ctx, mover, n, pickDest, anchor, vacatedCell, candidates);
          if (cell) {
            // 0.8.351 (O-CONJ-C): the departure's interrupts may make the teleport fail (engine/actMoments.ts); 0.8.353 (T-LOE2):
            // a seat's parks the list (`effectTeleport`). S2b: "whenever you teleport" — a completed move of mode teleport.
            const tp = effectTeleport(ctx, e, env, mover, cell, canPark);
            if (tp) return tp;
            continue;
          }
          ctx.emit({ type: 'NotAutomated', combatantId: mover.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `teleport ${n} squares: no legal destination (${dest})`, where });
          continue;
        }
        const landed: 'shift' | 'move' | 'fly' = mode === 'shift' ? 'shift' : mode === 'fly' ? 'fly' : 'move';
        // 0.8.330 (Acid Surge): with nobody to ask, a shift whose ENTERED creatures are attacked goes where it enters the
        // most enemies (and the fewest allies) — away-from-enemies would enter nobody and make no attack at all.
        let entered: { cell: Cell; route: Cell[] } | null = null;
        if (e.kind === 'shift' && e.pathChoice === 'entered') {
          let best: { foes: number; friends: number; cell: Cell; route: Cell[] } | null = null;
          for (const c of candidates) {
            if (c.x === mover.pos.x && c.y === mover.pos.y) continue;
            const top = enteredRouteChoices(ctx, mover, { x: mover.pos.x, y: mover.pos.y }, c, n, mode === 'fly', mode === 'shift')[0];
            if (!top) continue;
            const foes = top.entered.filter(x => x.side !== mover.side).length;
            const friends = top.entered.length - foes;
            if (foes > 0 && (!best || foes > best.foes || (foes === best.foes && friends < best.friends))) best = { foes, friends, cell: c, route: top.route };
          }
          if (best) entered = { cell: best.cell, route: best.route };
        }
        // 0.8.353 (T-ALLYSHIFT — a user's Ardent Alacrity and Blurred Step): a move with no printed destination that the
        // engine aims for a creature nobody asked — a move another creature's power grants it (the autopilot, a brain-run or
        // monster ally), or a player's creature's own move inside a moment that cannot pause (a trigger in another creature's
        // move) — goes to a sensible square, never a worse one than where it stands (allyShift1106.ts `sensibleMoveCell`).
        // It had been the away-from-enemies square, whose ties fall to the first square in row-major order (up and left).
        // A creature the user OWNS (a summon's Intrinsic Nature, a companion moved by its master's card) keeps the old aim.
        const ownTriggered = mover.id === actor.id && env.where === 'trigger' && !env.pausable && (playerRun(ctx, mover) || mover.side === 'party');
        const grantBody = !!env.grantedFrom && env.grantedFrom !== mover.id && mover.id === actor.id;
        const sensible = !entered && !dest && !env.pickDestination && pickDest === 'awayFromEnemies' && (kind === 'shift' || kind === 'move')
          && ((mover.id !== actor.id && mover.ownerId !== actor.id) || ownTriggered || grantBody);
        // …and a player's creature its seat would have been asked about had the moment been able to wait: said in the log and
        // the by-hand panel (the square was the engine's).
        const seatWouldAim = sensible && !env.pausable && playerRun(ctx, mover) && (mover.side === actor.side)
          && (ctx.s.options.mode === 'table' || !ctx.s.options.autoPlayerReactions);
        if (sensible) {
          const focusId = env.triggeringId && ctx.maybe(env.triggeringId)?.side !== mover.side ? env.triggeringId
            : env.targetId && ctx.maybe(env.targetId)?.side !== mover.side ? env.targetId : null;
          const pick = sensibleMoveCell(ctx, mover, candidates, { mode, focusId, focusTo: focusId && focusId === env.triggeringId ? env.triggeringToPos ?? null : null, ...((grantBody && env.grantSetsUpAttack) || env.beforeAttack ? { setsUpAttack: true } : {}) });
          if (seatWouldAim) engineSquareNotice(ctx, mover, label, pick, env.powerId);
          if (!pick) { if (!seatWouldAim) ctx.note(`${mover.name} stays put — ${label}: no better square than where it stands`, 'info'); continue; }
          const pause = startEffectWalk(ctx, e, env, mover, landed, pick, n, canPark, label);
          if (pause) return pause;
          continue;
        }
        const cell = entered?.cell ?? engineMoveCell(ctx, mover, n, null, { destination: pickDest, targetId: env.targetId ?? null, actorId: actor.id, vacated: vacatedCell, flying: mode === 'fly', anchorId: anchor?.id ?? null, candidates, strict: !!dest });
        if (!cell) { ctx.note(`${mover.name} ${kind === 'shift' ? 'has nowhere to shift' : 'stays put'}`, 'info'); continue; }
        const pause = startEffectWalk(ctx, e, env, mover, landed, cell, n, canPark, label, entered?.route);
        if (pause) return pause;
      }
      // 0.8.351 (O-FLIGHT-B): "If you don't end your move on solid ground, you float to the ground …" (flightB1105.ts).
      if (e.kind === 'move' && e.softLanding) for (const mover of movers) softLandAfterFlight(ctx, mover, label);
      return null;
    }
    case 'rise': {
      // 0.8.317 (round 2): a printed vertical move (altitude.ts) — "fly up to 4 squares vertically … and hover there
      // until the end of your next turn". The hover (with the printed soft landing and limit) goes on first, so the
      // rise is held up and capped by it; then the subject goes up (or, `down`, comes down) that many squares.
      // Review: the move is UP TO the printed count, so a seat that is asked picks the height — a `choose` window
      // whose first branch (the default, and every automatic path's pick) is the most the ceiling and the limit allow.
      const subjects = subjectsOf(ctx, e, env, 'self');
      const decider = actor.ownerId ? (ctx.maybe(actor.ownerId) ?? actor) : actor;
      if (env.chosenOption == null && e.direction !== 'down' && e.squares > 1 && subjects.length === 1
        && isPlayerControlled(decider) && !ctx.s.options.autoPlayerReactions) {
        const t = subjects[0];
        const now = altitudeOf(t);
        const room = Math.min(e.squares, Math.max(0, Math.min(maxAltitude(ctx, t), e.limit ?? Infinity, hoverLimitOf(t)) - now));
        if (room > 1) {
          const heights = Array.from({ length: room }, (_, i) => room - i);
          const choose: Effect = { kind: 'choose', who: 'self', then: [], options: heights.map(n => ({
            label: `Rise ${n} square${n === 1 ? '' : 's'} (to ${now + n} up)`, then: [{ ...e, squares: n }],
          })) };
          return applyEffect(ctx, choose, env);
        }
      }
      for (const t of subjects) {
        if (e.hover || e.sustain) {
          // Review: a sustained levitation (Levitate's "Sustain Move") hovers on a SUSTAIN clock — to the end of the
          // owner's next turn, and each sustain keeps it up (turns.ts ends it unsustained; the Sustain command moves it).
          const clock: Duration | DurationShorthand = e.sustain ? { kind: 'sustain', action: e.sustain, ownerId: actor.id, lastSustainedRound: ctx.s.round } : e.hover!;
          addCondition(ctx, t, 'hover', clock, { sourceId: actor.id, sourceLabel: label, data: { ...(e.softLanding ? { softLanding: true } : {}), ...(e.limit != null ? { altitudeLimit: e.limit } : {}), ...(e.sustainRise ? { sustainRise: e.sustainRise } : {}) } });
        }
        const now = altitudeOf(t);
        // 0.8.353 (O-FLIGHT-C — "the climb inside a card's own move"): the user's OWN rise (or descent) leaves the square it
        // hung in, as an aimed flight's climb does (flightEffects.ts `takePresetFlight`): it provokes from every creature
        // that threatens it there. A forced lift (Pinioning Vortex's target) never does. A seat's window here is answered
        // after the rise (the rise is one step and cannot wait — said in the log).
        if (t.id === actor.id && e.squares > 0 && ctx.s.phase !== 'exploration' && (e.who == null || e.who === 'self')) {
          const oa = provokeOpportunityAttacks(ctx, t, 'move', null);
          if (oa.pending) ctx.note(`${t.name} rises before ${ctx.maybe(oa.pending.forId)?.name ?? 'the seat'} answers the opportunity attack (a rise cannot wait)`, 'info');
          if (oa.stopped || t.status.dead || dyingOut(t) || !canAct(t)) { ctx.note(`${t.name} does not rise (${label})`, 'info'); continue; }
        }
        setAltitude(ctx, t, e.direction === 'down' ? now - e.squares : now + e.squares, label);
      }
      return null;
    }
    case 'swapPlaces': {
      // S5 (move.destinationChoice): the actor and its partner exchange squares — a teleport swap moves both by
      // teleport (no provoke); a shift swap is two shifts. Both must fit in each other's square.
      const partner = e.with ? resolveWho(ctx, e.with, env)[0] ?? null : env.targetId ? ctx.maybe(env.targetId) : null;
      if (!partner || partner.id === actor.id) { ctx.note(`${label}: nobody to swap places with`, 'info'); return null; }
      if (partner.sizeCells !== actor.sizeCells) { ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: ${actor.name} and ${partner.name} are not the same size (a swap needs the same footprint)`, where }); return null; }
      if (e.mode === 'teleport' && (!movementState(actor).canTeleport || !movementState(partner).canTeleport)) { ctx.note(`${label}: one of them cannot teleport`, 'info'); return null; }
      const a = { ...actor.pos }; const b = { ...partner.pos };
      actor.pos = { x: b.x, y: b.y, elev: b.elev }; partner.pos = { x: a.x, y: a.y, elev: a.elev };
      if (e.mode === 'teleport') {
        releaseGrabsOf(ctx, actor, 'teleported'); releaseGrabsOf(ctx, partner, 'teleported');
        ctx.emit({ type: 'Teleported', combatantId: actor.id, from: a, to: { ...actor.pos } });
        ctx.emit({ type: 'Teleported', combatantId: partner.id, from: b, to: { ...partner.pos } });
      } else {
        actor.history.shiftedThisTurn = true;
        ctx.emit({ type: 'Shifted', combatantId: actor.id, from: a, to: { ...actor.pos }, squares: chebyshev(a, b) });
        ctx.emit({ type: 'Shifted', combatantId: partner.id, from: b, to: { ...partner.pos }, squares: chebyshev(a, b) });
      }
      afterPositionChange(ctx, actor, { forced: false });
      afterPositionChange(ctx, partner, { forced: e.mode !== 'teleport' && partner.side !== actor.side });
      // 0.8.317 (round 2): both moved — the actor by its own swap, the partner by the actor's power.
      const swapMode = e.mode === 'teleport' ? 'teleport' as const : 'shift' as const;
      const partnerForced = e.mode !== 'teleport' && partner.side !== actor.side;
      fireMoved(ctx, actor, a, { mode: swapMode, ...movedHow(env) });
      fireMoved(ctx, partner, b, { mode: partnerForced ? null : swapMode, movedBy: actor.id, forced: partnerForced, ...movedHow(env) });
      return null;
    }
    case 'moveMode': {
      // S5 (move.speedAndModes): a mode or a speed under a clock. A fly speed rides the `flying` condition with
      // its value; climb/swim/burrow/teleport speeds ride `moveSpeed`; hover, phasing and ignoring difficult
      // terrain are the conditions of those names. With no clock printed the mode lasts until the end of the
      // subject's next turn, and the log says so.
      const duration = e.duration ?? 'eont';
      if (!e.duration) ctx.note(`${label}: no clock printed for the ${e.mode} — until the end of the next turn`, 'info');
      for (const target of subjectsOf(ctx, e, env, 'self')) {
        const value = e.value === 'speed' ? target.speed : e.value;
        // 0.8.351 (O-FLIGHT-B): a printed soft landing rides the flight (Fly, Mass Fly, Draconic Torrent) or the hover (Host
        // of Sparrows) — `supportEnded` lands it safely when the condition ends.
        if (e.mode === 'fly') addCondition(ctx, target, 'flying', duration, { sourceId: actor.id, sourceLabel: label, data: { value: value ?? target.speed, ...(e.altitudeLimit != null ? { altitudeLimit: e.altitudeLimit } : {}), ...(e.softLanding ? { softLanding: true } : {}) } });
        else if (e.mode === 'hover' && e.softLanding) addCondition(ctx, target, 'hover', duration, { sourceId: actor.id, sourceLabel: label, data: { softLanding: true } });
        else if (e.mode === 'climb' || e.mode === 'swim' || e.mode === 'burrow' || e.mode === 'teleport') addCondition(ctx, target, 'moveSpeed', duration, { sourceId: actor.id, sourceLabel: `${label} (${e.mode} ${value ?? target.speed})`, data: { moveMode: e.mode, value: value ?? target.speed } });
        else addCondition(ctx, target, e.mode, duration, { sourceId: actor.id, sourceLabel: label });
      }
      return null;
    }
    case 'trait': {
      // SC1: a standing trait belongs to a feature (compileFeature hoists it onto the passives at setup); a power's
      // sentence naming one has no clock to run under and is reported, never guessed.
      ctx.emit({ type: 'NotAutomated', combatantId: actor.id, text: `${label}: "${e.trait}" is a standing trait of a feature, not an effect a power applies`, where: 'effect' });
      return null;
    }
    case 'noProvoke': {
      // S5 (move.noProvoke): a no-provoke sentence with no move of its own in the text — the subject's movement
      // this turn does not provoke (from one creature, or from anyone). An attack scope never reaches here from a
      // compiled card; elsewhere it names nothing the engine can hold.
      if (e.scope === 'attack') { ctx.note(`${label}: "does not provoke" about an attack outside a power card`, 'info'); return null; }
      for (const target of subjectsOf(ctx, e, env, 'self')) {
        addCondition(ctx, target, 'noProvokeMove', 'thisTurn', { sourceId: actor.id, sourceLabel: label, data: { vsId: e.from === 'target' ? env.targetId ?? null : null } });
      }
      return null;
    }
    case 'choose': {
      // pass69 (S6): ONE "who decides" convention for both shapes of `choose` — the creature pick and the
      // printed branch pick. The decider is the OWNER of the acting creature (`actor.ownerId` when there is
      // one, else the actor), so a companion's choice always reaches its owner's seat and never asks the
      // companion, which no seat drives. Before this the branch pick used the owner and the creature pick used
      // the actor, so a beast companion's "choose an ally" window was offered to the beast.
      // 0.8.312 (schema 75, Iron Resurgence): a printed branch that is the TARGET's to take ("The target … can
      // then spend one or two healing surges") opens for the target's seat — its owner's for an owned creature.
      // 0.8.348 (D-LEADERS): `decider 'subject'` — "that ally can A or B" is the ally's call (its owner's seat).
      const deciderBase = e.decider === 'target' && env.targetId ? (ctx.maybe(env.targetId) ?? actor) : e.decider === 'subject' ? (resolveWho(ctx, e.who, env)[0] ?? actor) : actor;
      const decider = deciderBase.ownerId ? (ctx.maybe(deciderBase.ownerId) ?? deciderBase) : deciderBase;
      // 0.8.351 (O-LEADERS, Resourceful Presence): "a different bonus to each target" — one pick per target, in order.
      { const split = splitPerTargetChoose(ctx, e, env.powerTargetIds ?? (env.targetId ? [env.targetId] : null)); if (split) return applyEffects(ctx, split, env); }
      // pass69 (GAP-7): the printed "you can EITHER x OR y" — exactly one branch, never both.
      //
      // RC/PHB print the alternative as the OWNER's call. The engine's decision kinds cover targets, squares and
      // saving throws, not effect BRANCHES, so there is no seat window to open for this one yet: the engine takes
      // the FIRST printed branch — the convention `chooseDamageType` already uses for a printed list of options —
      // and says so in the log, naming the branch it did not take, so a player is never quietly given (or denied)
      // the other half. Recorded as an ADJUDICATION in ENGINE-SEMANTICS.md; before this the compiler emitted the
      // two alternatives as unconditional siblings and the engine applied BOTH with nothing in the log.
      if (e.options && e.options.length > 0) {
        // pass69 (GAP-7, second pass): the OWNER of the acting creature picks. A seat that can be asked gets a
        // `chooseEffect` window carrying the printed branch labels; every automatic path — the brain, a delve
        // with `autoPlayerReactions`, `ResolveDecision`, a timeout — takes the FIRST printed branch, which is
        // exactly what the engine did before the window existed, so single-seat and simulated play are
        // unchanged. pass69 residual 4: the window PAUSES the rider list — the branches are nested inside this
        // effect, but whatever the card prints AFTER the either/or is not, and it used to run while the seat was
        // still being asked. `applyEffects` parks the remainder on the decision and `applyPendingEffect` runs it
        // once the branch is taken, which is the same contract a move window has had since S5.
        if (env.chosenOption == null && e.options.length > 1 && isPlayerControlled(decider) && !ctx.s.options.autoPlayerReactions && !consentAlreadyGiven(e, decider, actor)) {
          const id = ctx.nextId('dc');
          // pass69 review follow-up 3: the BRANCH window records whether its list could pause, because the
          // branch it applies may open a window of its own (a push has to ask where) and the riders parked
          // behind it must wait for that one too. Only this window carries the flag: a CREATURE pick parks no
          // remainder, and stamping it there would make a chosen ally's shift start asking for its square —
          // a change nobody asked for (`gap-compile-dwarf-fighter-1`).
          // 0.8.339 (YKkcVH3b / O9NGNzHA — Sacred Flame: "one ally you can see chooses either to make a saving
          // throw or to gain temporary hit points"): the CREATURE already picked for this effect rides the branch window.
          // Without it the answered branch re-entered the effect with no creature, the ally pick opened again, and the
          // two windows chased each other for as long as the seat kept answering.
          const pending: PendingEffect = { effect: e, actorId: actor.id, targetId: env.targetId ?? null, ...(env.chosenId && env.chosenId !== '__engine__' ? { chosenId: env.chosenId } : {}), ...(env.triggeringId ? { triggeringId: env.triggeringId } : {}), ...(env.triggeringAllyId ? { triggeringAllyId: env.triggeringAllyId } : {}), ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}), ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}), where: env.where ?? 'effect', ...(env.pausable ? { pausable: true } : {}), ...(env.attackTargetIds ? { attackTargetIds: [...env.attackTargetIds] } : {}), ...(env.powerTargetIds ? { powerTargetIds: [...env.powerTargetIds] } : {}), ...(env.triggeringCrit ? { triggeringCrit: true } : {}) };
          const decision: Decision = { id, kind: 'chooseEffect', forId: decider.id, reason: choiceWindowReason(e, env.powerName ?? label, decider, actor), options: e.options.map((o, i) => ({ key: String(i), label: o.label })), ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending };
          ctx.s.pendingDecisions.push(decision);
          ctx.emit({ type: 'DecisionOpened', decision });
          return { decisionId: id };
        }
        const index = env.chosenOption != null && e.options[env.chosenOption] ? env.chosenOption : 0;
        const taken = e.options[index];
        const others = e.options.filter((_, i) => i !== index).map(o => o.label).filter(Boolean).join(' / ');
        ctx.note(others ? `${label}: ${taken.label} — the printed alternative (${others}) was not taken` : `${label}: ${taken.label}`, 'info');
        { const pin = pinnedTargets(e); if (pin) return applyEffects(ctx, taken.then, { ...env, powerTargetIds: pin, chosenOption: undefined }); }
        return applyEffects(ctx, taken.then, env);
      }
      // S5 (attack.targetingRule): the pick, then what hangs on it. A player's creature gets a chooseTarget
      // window when player reactions are not automatic (the effects after the pick are already nested inside, so
      // nothing else waits on the answer); the engine takes the first candidate.
      const within = parseWhoWithin(e.who);
      const t = env.targetId ? ctx.maybe(env.targetId) : null;
      // 0.8.301 (schema 68, Flurry of Blows): a pick that prefers the attack's target or skips what the list already
      // damaged orders its own pool (the target is otherwise excluded from an adjacent-enemy pick, as Cleave wants).
      const flurryPick = (e.who === 'oneAdjacentEnemy' || e.who === 'oneEnemyAdjacentDuringMove') && (e.prefer === 'target' || e.except === 'hitThisList');
      // The hit list is one array for the whole effect list: seeded here so the nested riders' pushes reach the
      // siblings that follow the pick (Starblade's thrown packet must skip what the picks damaged).
      if (flurryPick) env.hitThisList ??= [];
      // 0.8.322 (Victim of the Feywild): the picks already made in this list, so "one or two allies" is two different
      // allies (`except: 'pickedThisList'`); seeded here so a nested second pick shares the array.
      env.pickedThisList ??= [];
      // A nested "another one" pick (`except: 'pickedThisList'`) must not resolve to the creature the pick around it
      // already chose: the answered id rides the env into the nested list, and here it is spent.
      const chosenId = env.chosenId && !(e.except === 'pickedThisList' && env.chosenId !== '__engine__' && env.pickedThisList.includes(env.chosenId)) ? env.chosenId : null;
      const pool0 = chosenId ? [ctx.c(chosenId)]
        : within ? withinCandidates(ctx, actor, env, within)
        : e.who === 'ally' ? allyCandidates(ctx, actor, t && t.side !== actor.side ? t : null)
        : flurryPick ? orderedAdjacentEnemies(ctx, e, env)
        : e.who === 'oneAdjacentEnemy' ? adjacentEnemyCandidates(ctx, actor, env.targetId ?? null)
        : e.who === 'oneEnemyAdjacentDuringMove' ? adjacentDuringMoveCandidates(ctx, actor, null)
        : e.who === 'oneAdjacentCreature' ? adjacentCreatureCandidates(ctx, actor, env.targetId ?? null)
        // 0.8.309 (Battle Chant): a pick from the power's own area.
        : (e.who === 'oneEnemyInArea' || e.who === 'oneAllyInArea' || e.who === 'oneCreatureInArea') ? inAreaCandidates(ctx, actor, env, e.who)
        // 0.8.325 (Rain of Hammers Ki Focus): an enemy the actor already hit this turn.
        : e.who === 'oneEnemyHitThisTurn' ? hitThisTurnCandidates(ctx, actor)
        : resolveWho(ctx, e.who, env);
      // 0.8.353 (T-WARLORD-C): the card's printed limits on the pick (Opening Shove's "one ally you can see", Battlefront
      // Shift's "in burst", "other than the triggering ally"); a chosen id was offered under them already.
      const pool = chosenId ? pool0 : pickRulesFilter(ctx, env, pool0);
      const cands = e.except === 'pickedThisList' && env.pickedThisList.length ? pool.filter(c => !env.pickedThisList!.includes(c.id)) : pool;
      if (!cands.length) { ctx.note(`${label}: nobody to choose`, 'info'); return null; }
      // 0.8.318 (tracker tJ5w8K3pmwH4uXucoe3B — Specter of Doubt): "you CAN make the following attack" — a seat
      // that can be asked may take none of them, so the window opens even for one candidate and says it can be
      // declined. Every automatic path still takes the engine's pick below, exactly as before.
      const declinable = !!e.optional && !chosenId;
      if (!chosenId && (cands.length > 1 || declinable) && isPlayerControlled(decider) && !ctx.s.options.autoPlayerReactions) {
        const id = ctx.nextId('dc');
        // The hit list rides the parked pick (0.8.301): a nested second pick resumed after the window must still
        // skip the creature the first pick damaged.
        const pending: PendingEffect = { effect: e, actorId: actor.id, targetId: env.targetId ?? null, ...(env.triggeringId ? { triggeringId: env.triggeringId } : {}), ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}), ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}), where: env.where ?? 'effect', ...(env.attackTargetIds ? { attackTargetIds: [...env.attackTargetIds] } : {}), ...(env.powerTargetIds ? { powerTargetIds: [...env.powerTargetIds] } : {}), ...(env.hitThisList?.length ? { hitThisList: [...env.hitThisList] } : {}), ...(env.pickedThisList?.length ? { pickedThisList: [...env.pickedThisList] } : {}), ...(env.triggeringCrit ? { triggeringCrit: true } : {}),
          // 0.8.322 (Pass Forward): the pick's own body may be the USER's move ("You pick an adjacent enemy and move up
          // to your speed"), and the seat picks that square. The flag rides the pick; `wantsMoveWindow` still keeps a
          // chosen ally's shift from asking its seat (the mover is the chosen creature).
          ...(env.pausable ? { pausable: true } : {}) };
        const side = within?.side ?? (e.who === 'ally' || e.who === 'oneAllyInArea' ? 'ally' : e.who === 'oneCreatureInArea' ? 'creature' : 'enemy');
        // pass69 (S6): `forId` is the DECIDER's seat, not the acting creature's — a companion's pick belongs to
        // its owner. The candidates and the pending effect are still the acting creature's.
        const attacks = e.then.some(x => x.kind === 'usePower');
        const decision: Decision = { id, kind: 'chooseTarget', forId: decider.id, reason: `${env.powerName ?? (declinable ? label.split(': ')[0] : 'effect')}: choose the ${side === 'enemy' ? 'enemy' : side === 'creature' ? 'creature' : 'ally'}${declinable ? (attacks ? ' to attack, or make no attack' : ', or none') : ''}`, candidates: cands.map(c => c.id), defaultChoice: 'engine', pending,
          ...(declinable ? { canDecline: true, declineLabel: attacks ? 'Make no attack' : 'Choose none' } : {}) };
        ctx.s.pendingDecisions.push(decision);
        ctx.emit({ type: 'DecisionOpened', decision });
        return null;
      }
      const pick = cands[0];
      if (!env.pickedThisList.includes(pick.id)) env.pickedThisList.push(pick.id);
      const isAlly = pick.side === actor.side;
      // S5 (review): a move nested in the pick may park the list; the pause is the caller's to honour.
      // 0.8.301: a flurry pick's riders read the chosen creature as `target`; the answered id must NOT ride into a
      // pick nested inside them, or the second of "one or two creatures" resolves to the first one again.
      // 0.8.351 (T-WARLORD-A, Battlefront Shift): a pick that IS the card's target (`asTarget`) binds "the target" to the
      // creature chosen, the user's own side included.
      return applyEffects(ctx, e.then, { ...env, chosenId: flurryPick ? null : pick.id, ...(isAlly && !e.asTarget ? {} : { targetId: pick.id }) });
    }
    case 'charge': {
      // S5 (attack.basicAttackWrap): a charge the rules make now — the swinger charges along the engine's own
      // path and swings its melee basic attack (or the power named) as a charge attack; no action is spent.
      // 0.8.342 (round 2): a parked remainder names its chargers (`swingerIds`).
      const swingers = swingersOf(ctx, e, env, actor);
      for (let si = 0; si < swingers.length; si++) {
        const swinger = swingers[si];
        const power = resolveUsePower(swinger, e.power ?? '$mba');
        if (!power) { ctx.emit({ type: 'NotAutomated', combatantId: swinger.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: no melee basic attack to charge with`, where }); continue; }
        const current = env.targetId ? ctx.maybe(env.targetId) : null;
        let target: Combatant | null = e.who === 'triggering' ? (env.triggeringId ? ctx.maybe(env.triggeringId) : null) : e.who === 'newTarget' ? null : current;
        if (!target) {
          const enemies = ctx.living().filter(c => c.side !== swinger.side && c.kind !== 'object' && !c.status.dead && c.id !== (e.who === 'newTarget' ? current?.id : ''));
          target = enemies.map(c => ({ c, path: chargePathTo(ctx, swinger, c) })).filter(x => x.path).sort((a, b) => a.path!.length - b.path!.length || byCodePoint(a.c.id, b.c.id))[0]?.c ?? null;
        }
        const path = target ? chargePathTo(ctx, swinger, target, power) : null;
        if (!target || !path) { ctx.note(`${label}: ${swinger.name} has no legal charge`, 'info'); continue; }
        const cmd = { type: 'Move' as const, actorId: swinger.id, path, mode: 'walk' as const };
        const plan = planMove(ctx, swinger, cmd, { charge: true });
        if (!plan.steps.length) { ctx.note(`${label}: ${swinger.name} has no legal charge`, 'info'); continue; }
        addCondition(ctx, swinger, 'charging', 'thisTurn', { sourceId: swinger.id, sourceLabel: label });
        executeMove(ctx, swinger, cmd, { ...plan, legal: true, reasons: [], pays: 'none', needsDoubleMove: false }, 0, 0);
        ctx.emit({ type: 'Charged', combatantId: swinger.id, targetId: target.id, path });
        // pass69 GAP-4: the swing reaches as far as the charge attack does (RC p.240).
        if (!target.status.dead && canAct(swinger) && withinReach(swinger, target, chargeAttackReach(swinger, power))) {
          const res = usePowerNow(ctx, swinger, power, { free: true, targetIds: [target.id], charging: true, noProvoke: true, triggeringId: env.triggeringId ?? null, ...nestedUseOpts(ctx, env) });
          // 0.8.342 (round 2 — a charge an effect makes): the charge attack parked on a seat's window. What the charge
          // still owes waits for it, in order: the card's "if the charge attack hits" riders (judged on that attack's hit),
          // the end of the charge, then the chargers after this one.
          if (res.paused && res.nestedOpts) {
            const owed = (res.nestedOpts.then ??= []);
            if (e.onHit?.length) owed.push({ effects: [...e.onHit], ifHit: true, env: parkEnv({ actorId: swinger.id, targetId: target.id, triggeringId: env.triggeringId ?? null, powerId: env.powerId, powerName: env.powerName, label, where: 'hit', attackKind: 'melee' }) });
            owed.push({ effects: [{ kind: 'endEffects', which: ['charging'], who: 'self' }], env: parkEnv({ actorId: swinger.id, targetId: null, label, where, attackKind: null }) });
            const rest = swingers.slice(si + 1).map(c => c.id);
            if (rest.length) oweAfterNested(res.nestedOpts, [{ ...e, swingerIds: rest }], env, true);
            return nestedPause(ctx, res.nestedOpts);
          }
          // 0.8.317 (E1, Spirit of the Ram): "If the charge attack hits, the target pushes the enemy 3 squares" — the
          // charger acts, the creature it charged is the target.
          if (res.ok && res.hitAny && e.onHit?.length && !target.status.removed) {
            applyEffects(ctx, e.onHit, { actorId: swinger.id, targetId: target.id, triggeringId: env.triggeringId ?? null, powerId: env.powerId, powerName: env.powerName, label, where: 'hit', attackKind: 'melee' });
          }
        }
        for (const inst of swinger.conditions.filter(x => x.kind === 'charging')) endCondition(ctx, swinger, inst.id, 'expired');
      }
      return null;
    }
    case 'knockProne': {
      for (const target of subjectsOf(ctx, e, env)) addCondition(ctx, target, 'prone', 'permanent', { sourceId: actor.id, sourceLabel: label, attackId: env.attackId });
      return null;
    }
    case 'drop': {
      // 0.8.351 (O-FLIGHT): a creature up in the air comes down — crashes, or gently falls N squares (flightEffects.ts).
      for (const target of subjectsOf(ctx, e, env)) dropFromAir(ctx, target, e, label);
      return null;
    }
    case 'grab': {
      for (const target of resolveWho(ctx, e.who, env)) {
        const area = env.power?.area;
        const range = area?.kind === 'melee' ? area.reach : area?.kind === 'ranged' ? area.range : actor.reach;
        // 0.8.353 (O-CONJ-D): the tentacle's grab, held from its square (not the warlock's).
        if (e.heldBy === 'conjuration' && grabByConjuration(ctx, actor, target, e, env, label, range)) continue;
        if (distanceBetween(actor, target) > range) continue;
        // S6: a grab with a printed clock ("the grab ends automatically at the end of your next turn") ends then as
        // well as by escape; without one it holds while the grabber holds.
        const held = addCondition(ctx, target, 'grabbed', e.until ?? { kind: 'whileGrabbed', byId: actor.id }, { sourceId: actor.id, sourceLabel: label, data: { grabRange: range, ...(e.escapeVs ? { escapeVs: { ...e.escapeVs } } : {}) }, attackId: env.attackId });
        if (!held) continue;
        if (!actor.status.grabbing.includes(target.id)) actor.status.grabbing.push(target.id);
        ctx.emit({ type: 'Grabbed', targetId: target.id, byId: actor.id });
      }
      return null;
    }
    case 'zone': {
      // pass69 residuals 1: a zone anchored on the POWER'S TARGET ("any enemy that starts its turn adjacent to
      // THE TARGET takes 1d10 cold damage" — Deep Freeze) is centred on that creature, not on the caster. The
      // re-centring below already measures from whoever the zone follows; creation now does the same, so the
      // hazard stands where the card says the moment it lands. A zone that follows the actor is unchanged.
      // 0.8.311 (Flame Seed): `anchor: 'target'` places the zone around the power's target where it stands (no
      // re-centring later), and `excludeCenter` leaves that creature's own squares out ("the squares ADJACENT TO
      // the target become a fiery zone").
      const anchorId = e.follows === 'target' || e.anchor === 'target' ? env.targetId ?? null : null;
      const anchor = anchorId ? ctx.maybe(anchorId) ?? actor : actor;
      let cells = zoneCellsFor(ctx, anchor, e.shape, anchor.id === actor.id ? env.origin : anchor.pos);
      // 0.8.318 (Wall of Smoke): a WALL zone is the squares the wall was laid on — the attack's own area — not the
      // one square its origin names.
      if (e.shape.kind === 'wall' && anchor.id === actor.id && env.areaCells?.length) cells = env.areaCells.map(c => ({ x: c.x, y: c.y }));
      if (e.excludeCenter && anchor.id !== actor.id) {
        const own = new Set(footprintCells(anchor.pos, anchor.sizeCells).map(keyOf));
        cells = cells.filter(c => !own.has(keyOf(c)));
      }
      // 0.8.311 (Circle of Shelter): a Protector druid's Nature's Growth hinders enemies alone
      // ("Your allies ignore the difficult terrain created by your nature's growth") — the standing feature the
      // override grants, read here where the zone is made.
      const zoneEffects: ZoneEffects = e.effects.difficult && actor.passives.features.includes('unhinderingGrowth') && /nature's growth/i.test(e.label ?? label)
        ? { ...e.effects, filters: { ...(e.effects.filters ?? {}), difficult: 'enemy' } }
        : e.effects;
      const dur: Duration = e.duration === 'sustainMinor' ? { kind: 'sustain', action: 'minor', ownerId: actor.id, lastSustainedRound: ctx.s.round }
        : e.duration === 'sustainMove' ? { kind: 'sustain', action: 'move', ownerId: actor.id, lastSustainedRound: ctx.s.round }
        : e.duration === 'sustainStandard' ? { kind: 'sustain', action: 'standard', ownerId: actor.id, lastSustainedRound: ctx.s.round }
        : expandDuration(e.duration, { actorId: actor.id, targetId: env.targetId ?? actor.id, round: ctx.s.round, ...usingPower(ctx) });
      // S6 (zone.special): the shape is kept so a zone that follows a creature can be re-centred; `follows` is
      // the owner ("moves with you") or the power's target ("moves with the target"); `endAs` the dismiss cost.
      const follows = e.follows === 'self' ? actor.id : e.follows === 'target' ? (env.targetId ?? null) : null;
      // 0.8.353 (T-WALLS2): a wall with a printed height reaches from the ground up that many squares (wallSquares1106.ts).
      const band = zoneBandFor(ctx, e.shape, anchor, anchor.id === actor.id ? env.origin : null) ?? wallHeightBand(ctx, e.shape, e.effects, cells);
      const zone: Zone = { id: ctx.nextId('zn'), label: e.label ?? label, ownerId: actor.id, ...(env.powerId ? { sourcePowerId: env.powerId } : {}), cells: cells.map(keyOf), effects: zoneEffects, duration: dur, enteredThisTurn: [], createdRound: ctx.s.round, armed: startsArmed(dur, durationCurrentTurnId(ctx, dur)), shape: e.shape, ...(follows ? { follows } : {}), ...(e.endAs ? { endAs: e.endAs } : {}), ...(band ? { band } : {}),
        // 0.8.348 (D-GRAMMAR items 2 and 5): "during your turn" on the dismissal; the zone's own growth rule.
        ...(e.endOwnTurn ? { endOwnTurn: true } : {}), ...(e.grow ? { grow: { ...e.grow } } : {}),
        // 0.8.351 (O-GRAMMAR-A items 2 and 4): the clauses for a second side; what each sustain does.
        ...(e.sides?.length ? { sides: e.sides.map(x => ({ ...x })) } : {}), ...(e.onSustain?.length ? { onSustain: e.onSustain } : {}), ...(e.sustainAlt?.length ? { sustainAlt: e.sustainAlt } : {}) };
      ctx.s.zones.push(zone);
      if (e.ownerConditions?.length && follows === actor.id) applyZoneOwnerConditions(ctx, actor, zone, e.ownerConditions, zone.label);
      if (env.powerId) { const p = actor.powers.find(x => x.def.id === env.powerId); if (p && dur.kind === 'sustain') p.sustaining = zone.id; }
      ctx.invalidateTerrain();
      ctx.emit({ type: 'ZoneCreated', zoneId: zone.id, ownerId: actor.id, label: zone.label, cells: zone.cells });
      // 0.8.365 (lane Z2): a zone's grants (`grants`) and a second table's state are laid the same way.
      if (e.effects.whileInside?.length || e.effects.grants?.length || zone.sides?.some(x => x.whileInside?.length || x.grants?.length)) syncZoneOccupancy(ctx);
      // 0.8.365 (lane Z3): the actions the zone gives, laid on the bars they belong to while it stands.
      if (e.effects.acts?.length || zone.sides?.some(x => x.acts?.length)) layZoneActs1206(ctx, actor, zone);
      return null;
    }
    // 0.8.365 (lane Z3): a zone's own actions — moving it, and what it does to each creature in it.
    case 'zoneMove1206': { const r = applyZoneMove1206(ctx, actor, e, env); return r && env.pausable ? r : null; }
    case 'zoneEach1206': { applyZoneEach1206(ctx, actor, e, env); return null; }

    case 'aura': {
      // S6 (stance.aura): the aura goes up on the subject and an `aura` condition carries its clock; when the
      // clock ends the aura comes down (endCondition). The stance clock makes it the stance's aura.
      for (const subject of resolveWho(ctx, e.who ?? 'self', env)) {
        const id = ctx.nextId('fx');
        const auraId = `aura:${id}`;
        const auraLabel = e.label ?? label;
        subject.passives.auras.push({ id: auraId, label: auraLabel, radius: e.radius, effects: e.effects, activeWhile: 'always' });
        // 0.8.331 (Wildfire Aura): the owner's permission to resize the aura rides the aura's OWN condition — granted with
        // it, gone with it (dismissed, its clock run out), never a second clock of its own.
        const growId = e.grow && subject.id === actor.id ? ctx.nextId('gp') : null;
        const auraCond = addCondition(ctx, subject, 'aura', e.duration, { sourceId: actor.id, sourceLabel: auraLabel, data: { auraId, ...(growId ? { grantedPowerId: growId } : {}) }, attackId: env.attackId });
        if (e.grow && growId && auraCond) grantAuraGrow(ctx, subject, e.grow, auraId, auraLabel, growId, auraCond);
        ctx.emit({ type: 'AuraActivated', ownerId: subject.id, auraId, label: auraLabel, radius: e.radius });
      }
      syncZoneOccupancy(ctx);
      return null;
    }
    case 'resizeZone': {
      // 0.8.351 (O-GRAMMAR-A item 4): the zone a sustain keeps changes size (Incendiary Cloud, Yan-C-Bin's Breath).
      // The sustained zone; after a branch window the env is rebuilt without it, so the owner's zone of the same power.
      const zone = (env.zoneId ? ctx.s.zones.find(z => z.id === env.zoneId) : undefined)
        ?? (env.powerId ? [...ctx.s.zones].reverse().find(z => z.ownerId === actor.id && z.sourcePowerId === env.powerId) : undefined);
      if (!zone) { ctx.note(`${label}: the zone is gone`, 'info'); return null; }
      resizeSustainedZone(ctx, zone, e.by, e.max, label, e.min);
      return null;
    }
    case 'auraSize': {
      // 0.8.331 (Wildfire Aura): the user's own aura grows (or shrinks) within its printed cap; the map redraws it from the
      // view's `auras[].radius`, and occupancy is re-judged at once (a creature now inside is inside).
      const aura = actor.passives.auras.find(a => a.id === e.auraId);
      if (!aura) { ctx.note(`${label}: the aura is gone`, 'info'); return null; }
      const next = Math.max(0, Math.min(e.max ?? Infinity, aura.radius + e.by));
      if (next === aura.radius) { ctx.note(`${aura.label} is already aura ${aura.radius}${e.max != null && e.by > 0 ? ` (at most aura ${e.max})` : ''}`, 'info'); return null; }
      ctx.note(`${actor.name}'s ${aura.label}: aura ${aura.radius} → aura ${next}`, 'good');
      aura.radius = next;
      syncZoneOccupancy(ctx);
      return null;
    }
    case 'regeneration': {
      // S6 (stance.regeneration): the amount is resolved against the ACTOR's sheet when it lands.
      const amount = e.amount + (e.ability ? Math.max(0, Math.floor(abilityMod(actor.abilities[e.ability]) * (e.abilityFactor ?? 1))) : 0);
      for (const target of subjectsOf(ctx, e, env, 'self')) {
        addCondition(ctx, target, 'regeneration', e.duration, { sourceId: actor.id, sourceLabel: label, data: { amount, ...(e.whileBloodied ? { whileBloodiedOnly: true } : {}), ...(e.whileNotBloodied ? { whileNotBloodiedOnly: true } : {}), ...(e.unlessDamageType?.length ? { unlessDamageType: [...e.unlessDamageType] } : {}) }, attackId: env.attackId });
      }
      return null;
    }
    case 'restrict': {
      // S6 (condition.custom): the restriction is a condition the engine's verbs consult (`forbids`).
      for (const target of subjectsOf(ctx, e, env)) {
        addCondition(ctx, target, 'restricted', e.duration, { sourceId: actor.id, sourceLabel: label, data: { forbids: [...e.forbids], ...(e.against?{vsId:e.against==='source'?actor.id:e.against==='target'?env.targetId??undefined:env.triggeringId??env.targetId??undefined}:{}), ...(e.attackKinds?{restrictedAttackKinds:[...e.attackKinds]}:{}), ...(e.immuneTo?.length ? { immuneTo: [...e.immuneTo] } : {}), ...(e.text ? { text: e.text } : {}) }, attackId: env.attackId });
      }
      return null;
    }
    case 'affectedBy': {
      // 0.8.351 (O-GRAMMAR-B item 3): a parent's window for its child, kept on the user (`self.powerActive` reads it).
      if (e.window) { applyPowerWindow(ctx, actor, e, env, env.power?.name ?? label); return null; }
      // S6 (condition.custom): a labelled effect — the panel shows its name; the rules hung on it find it by it.
      for (const target of subjectsOf(ctx, e, env)) {
        addCondition(ctx, target, 'custom', e.duration, { sourceId: actor.id, sourceLabel: label, data: { label: e.label, text: `affected by ${e.label}`, ...(e.chanceMark ? { chanceMark: chanceMarkFor(e.chanceMark, env) } : {}) }, attackId: env.attackId });
      }
      return null;
    }
    case 'saveModifier': {
      // S6 (condition.endOrTransfer): the triggering effect when known, else the newest save-ends effect this actor
      // put on the subject (the one the card's earlier line applied), else the newest of any.
      for (const target of subjectsOf(ctx, e, env)) {
        const saveEnds = target.conditions.filter(x => x.duration.kind === 'saveEnds');
        const pick = (env.effectId && saveEnds.find(x => x.id === env.effectId)) || [...saveEnds].reverse().find(x => x.sourceId === actor.id) || saveEnds[saveEnds.length - 1];
        if (!pick) { ctx.note(`${target.name} has no effect a save can end`, 'info'); continue; }
        pick.data = { ...(pick.data ?? {}), ...(e.failNext ? { failNextSave: true } : {}), ...(e.value != null ? { saveMod: (pick.data?.saveMod ?? 0) + e.value, ...(e.once ? { saveModOnce: true } : {}) } : {}) };
        ctx.note(`${target.name}'s saving throws against ${pick.sourceLabel ?? pick.kind}: ${e.failNext ? 'the next one fails' : `${e.value! > 0 ? '+' : ''}${e.value}${e.once ? ' on the next one' : ''}`}`, 'info');
      }
      return null;
    }
    case 'endWhen': {
      // Folded by the grammar onto the effects before it; one that reaches the engine had nothing to fold onto.
      ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: an ending rule with no effect to end`, where });
      return null;
    }
    // 0.8.351 (O-CONJ-B): a keybearer's benefit, taken (engine/conjurationBehaviours.ts).
    case 'conjurationBenefit': return applyConjurationBenefit(ctx, e, env);
    // 0.8.353 (O-CONJ-D): the seat's pick in a group's sustain roll.
    case 'conjurationGroupPick': applyConjurationGroupPick(ctx, e); return null;
    // 0.8.353 (O-CONJ-D): a seat's "one target" pick, applied to that creature.
    case 'onCreature': return applyOnCreature(ctx, e, env);
    case 'conjure': {
      // S7 (summon.conjuration / summon.spiritCompanion): a one-square conjuration stands at the origin the use
      // picked when that square is free, else in the nearest free square beside the actor; a shaped one keeps its
      // footprint. The actor's spirit companion is one at a time (a second call replaces the first); it carries the
      // owner's Spirit Boon as its aura. `sourcePowerId` ties the card's own attack to it ("adjacent to the sphere").
      const t0 = ctx.terrain();
      const probe = { ...actor, id: '__conjure__', sizeCells: 1 } as Combatant;
      const freeCell = (c: Cell | null | undefined): Cell | null => c && canOccupy(ctx.s, t0, probe, c).ok && !ctx.s.conjurations.some(x => x.cells.includes(keyOf(c))) ? c : null;
      // 0.8.351 (O-CONJ-A): a several-conjuration card ("three elemental guardians, each in an unoccupied square") puts one
      // in each square the use names — its origin, then `placements` (engine/conjurePlacement.ts).
      const count = e.placement ? Math.max(1, e.count ?? 1) : 1;
      const squares: Array<Cell | null | undefined> = count > 1 ? [env.origin, ...(env.placements ?? []).slice(0, count - 1)] : [env.origin];
      if (e.placement) {
        const bad = squares.length < count || squares.some((origin, n) => {
          const inRange = !!origin && Number.isInteger(origin.x) && Number.isInteger(origin.y)
            && footprintDistance(actor.pos, actor.sizeCells, origin, 1) <= e.placement!.range;
          const visible = !!origin && sightToSquare(t0, actor, origin, ctx.s.battlefield.elevation?.[keyOf(origin)] ?? 0)
            && footprintCells(actor.pos, actor.sizeCells).some(c => hasLineOfEffect(t0, c, origin, 1));
          const twice = !!origin && squares.slice(0, n).some(o => !!o && o.x === origin.x && o.y === origin.y);
          return !origin || !inRange || !visible || !freeCell(origin) || twice;
        });
        if (bad) {
          ctx.emit({
            type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}),
            text: `${label}: conjuration origin must be an unoccupied visible square within range ${e.placement.range}${count > 1 ? ` (one for each of ${count})` : ''}`,
            where,
          });
          return null;
        }
      }
      const made: Conjuration[] = [];
      for (let n = 0; n < squares.length; n++) {
        const square = squares[n] ?? null;
        // 0.8.351 (T-WALLS): a WALL conjuration stands on the squares the wall was laid on (the use's own area), as a wall
        // zone does since 0.8.318 — `zoneCellsFor` knows a wall only by its first square, so Wall of Fire and the Chitine
        // Web Crafter's Wall of Webs stood in ONE square.
        const wallCells = e.shape?.kind === 'wall' && count === 1 && env.areaCells?.length ? env.areaCells.map(c => ({ x: c.x, y: c.y })) : null;
        const cells = wallCells ?? (e.shape ? zoneCellsFor(ctx, actor, e.shape, square)
          : e.placement ? [square!] : [freeCell(square) ?? freeCell(nearestAdjacentCell(ctx.s, t0, probe, actor)) ?? square ?? actor.pos]);
        const dur: Duration = e.duration === 'sustainMinor' ? { kind: 'sustain', action: 'minor', ownerId: actor.id, lastSustainedRound: ctx.s.round }
          : e.duration === 'sustainMove' ? { kind: 'sustain', action: 'move', ownerId: actor.id, lastSustainedRound: ctx.s.round }
          : e.duration === 'sustainStandard' ? { kind: 'sustain', action: 'standard', ownerId: actor.id, lastSustainedRound: ctx.s.round }
          // A conjuration's clock is about its OWNER ("until you fall unconscious"), whatever the card targets.
          : expandDuration(e.duration, { actorId: actor.id, targetId: actor.id, round: ctx.s.round, ...usingPower(ctx) });
        if (e.companion === 'spirit') { const old = spiritOf(ctx.s, actor.id); if (old) endConjuration(ctx, old, 'replaced'); }
        const id = ctx.nextId('cj');
        const boon = e.companion === 'spirit' ? actor.passives.companionAuras?.[0] ?? null : null;
        const aura = e.aura ?? (boon ? { radius: boon.radius, effects: boon.effects } : undefined);
        const cj: Conjuration = {
          id, label: count > 1 ? `${e.label} ${n + 1}` : e.label, ownerId: actor.id, cells: cells.map(keyOf), ...(e.attack ? { attack: e.attack } : {}), duration: dur,
          attackable: e.attackable ? { ...e.attackable, ...(typeof e.attackable.defenses === 'object' ? { defenses: { ...e.attackable.defenses } } : {}) } : null,
          createdRound: ctx.s.round, armed: startsArmed(dur, durationCurrentTurnId(ctx, dur)),
          ...(e.companion ? { companion: e.companion } : {}), ...(e.move ? { move: { ...e.move } } : {}), ...(e.endAs ? { endAs: e.endAs } : {}),
          ...(aura ? { aura } : {}), ...(e.blocks ? { blocks: e.blocks } : {}), ...(env.powerId ? { sourcePowerId: env.powerId } : {}),
          // 0.8.348 (F-CONJ): what it fires when its clock runs out, whose powers it is an origin for, owner immunity.
          ...(e.thenUse ? { thenUse: e.thenUse } : {}), ...(e.originFor ? { originFor: { ...e.originFor } } : {}), ...(e.immuneToOwner ? { immuneToOwner: true } : {}),
          // 0.8.353 (T-WALLS2): "The wall can be up to N squares high" — a mover wholly above it passes over it.
          ...(e.height ? { height: e.height } : {}),
        };
        // 0.8.351 (O-CONJ-B): what it does once it stands (sight, flanking, OAs through it, cover, its loss, its sustain
        // roll, its benefits); the conjurations of one use share a group (the first one's id).
        decorateConjuration(actor, e, cj, count > 1 ? (made[0]?.id ?? id) : null);
        made.push(cj);
        ctx.s.conjurations.push(cj);
        if (cj.blocks) ctx.invalidateTerrain();
        ctx.emit({ type: 'Conjured', ownerId: actor.id, conjurationId: id, label: cj.label, cells: cells.map(keyOf) });
        if (aura?.effects.whileInside?.length) syncZoneOccupancy(ctx);
      }
      afterConjured(ctx, made);
      return null;
    }
    case 'summon': {
      // S7 (summon.summon): the summoning rules' blanks are filled from the summoner — hit points equal to its
      // bloodied value (or surge value), its defenses and abilities, no surges; the creature is owned, acts on the
      // summoner's turn with the summoner's actions, and keeps its Intrinsic Nature for a turn with no command. A
      // count summons that many; the Symbiosis rides the summoner while the creature stands.
      const t0 = ctx.terrain();
      const probe = { ...actor, id: '__summon__', sizeCells: e.monster.size === 'large' ? 2 : e.monster.size === 'huge' ? 3 : e.monster.size === 'gargantuan' ? 4 : 1 } as Combatant;
      const wanted = env.origin ?? (e.monster.pos && (e.monster.pos.x !== 0 || e.monster.pos.y !== 0) ? e.monster.pos : null);
      const count = Math.max(1, e.count ?? 1);
      const made: Combatant[] = [];
      for (let i = 0; i < count; i++) {
        const cell = (i === 0 && wanted && canOccupy(ctx.s, t0, probe, wanted).ok ? wanted : null) ?? nearestAdjacentCell(ctx.s, t0, probe, made[0] ?? actor) ?? nearestAdjacentCell(ctx.s, t0, probe, actor) ?? actor.pos;
        const id = ctx.nextId('sm');
        const shared = e.shared;
        const setup = {
          ...e.monster, id, side: actor.side, controller: actor.controller, pos: { x: cell.x, y: cell.y, elev: 0 }, ownerId: actor.id, alerted: true,
          ...(shared ? {
            maxHp: shared.hp === 'surgeValue' ? actor.surgeValue : actor.bloodiedValue,
            defenses: { ...actor.defenses },
            abilities: { ...actor.abilities },
          } : {}),
          companion: { kind: 'summon' as const, acts: 'ownersTurn' as const, label: e.label, ...(env.powerId ? { sourcePowerId: env.powerId } : {}), commandedRound: null, ...(e.intrinsic?.length ? { intrinsic: e.intrinsic } : {}), ...(shared ? { shared } : {}), ...(e.commandAll ? { commandAll: true } : {}) },
          modifiers: [...(e.monster.modifiers ?? []), ...(actor.passives.companionModifiers ?? [])],
        };
        const c = buildCombatant(setup, ctx.s.battlefield);
        // The summoner's turn is the summon's: its once-per-turn bookkeeping starts now.
        c.history.turnStartedRound = ctx.s.round;
        ctx.s.combatants[id] = c;
        made.push(c);
        ctx.emit({ type: 'CombatantAdded', combatantId: id, name: c.name, side: c.side });
        ctx.emit({ type: 'Summoned', ownerId: actor.id, combatantId: id, label: c.name });
      }
      // The first command "as part of using this power" costs nothing: the summon's next use this turn is free.
      if (e.firstCommandFree) for (const c of made) c.actions.freeUsedThisTurn.push('__freeCommand__');
      if (e.symbiosis?.length) {
        const dur: Duration = { kind: 'while', state: 'companionPresent', subjectId: actor.id, label: e.label };
        for (const fx of e.symbiosis) {
          const timed = 'duration' in fx ? { ...fx, duration: dur } as Effect : fx;
          applyEffect(ctx, timed, { ...env, actorId: actor.id, targetId: actor.id, label: `${label}: symbiosis` });
        }
      }
      return null;
    }
    case 'stance': {
      // S6 (stance.entry): one stance per SHAPE — a stance ends the other stances, a rage the other rages (a
      // stance and a rage may coexist); a form the same power enters is left by using it again (`toggle`); a
      // printed cap ("until the end of the encounter") is the stance condition's own clock, and the riders that
      // ride the `stance` clock end with it either way.
      const form = e.form ?? 'stance';
      // 0.8.351 (O-WEAPONS — Master's Blade): with two stance slots the stance superseded is the same one re-entered, or
      // the oldest at the cap (engine/stanceSlots.ts); with one slot this is `stanceOf` as before.
      const old = stanceToSupersede(actor, form, e.label);
      if (e.toggle && old && old.sourceLabel === e.label) {
        endCondition(ctx, actor, old.id, 'ended');
        return e.onToggleExit?.length
          ? applyEffects(ctx, e.onToggleExit, { ...env, actorId: actor.id, targetId: actor.id, label: `${e.label}: exit` })
          : null;
      }
      // 0.8.336 (mWMj14RNZCGmueRR87X3 #6 — Sudden Bite in beast form): a card that ENTERS the form the creature
      // already stands in (Sudden Bite's "You use wild shape to change into beast form", used in beast form) changes
      // nothing — it is not the toggle, so it never leaves the form, and it does not leave-and-re-enter either: the
      // table had read "returns to humanoid form … changes into beast form" and the riders on the form's clock reset.
      if (old && !e.toggle && old.sourceLabel === e.label && (form !== 'form' || !!old.data?.toggle || old.data?.beastForm === true || e.beastForm || e.label === 'beast')) {
        ctx.note(`${actor.name} is already in ${stanceShapeWord(old)} (${e.label}) — ${label} leaves it as it is`, 'info');
        return null;
      }
      if (old) endCondition(ctx, actor, old.id, 'superseded');
      const dur: Duration = e.duration ? expandDuration(e.duration, { actorId: actor.id, targetId: env.targetId ?? actor.id, round: ctx.s.round, ...usingPower(ctx) }) : { kind: 'stance', ownerId: actor.id };
      // 0.8.306: the card that entered the stance rides the condition, so a sibling's Requirement line ("The
      // power Form of the Primeval Bear must be active") can be judged — `sourceLabel` is the FORM's name
      // ("primeval bear"), which is not what that line says.
      // 0.8.330 (Battlemind aspects): the augmentations the stance grants its owner's augmentable at-wills ride it too.
      // 0.8.330 (WsWmnyiuDTrt46rdx9X6 8a): a toggle form says so on the condition — it outlasts the fight (`keptPastTheFight`).
      addCondition(ctx, actor, 'stance', dur, { sourceId: actor.id, sourceLabel: e.label, data: { modifiers: e.modifiers, form, ...(e.beastForm ? { beastForm: true } : {}), ...(e.toggle && !e.duration ? { toggle: true } : {}), ...(!e.toggle && e.onToggleExit?.length ? { exitEffects: e.onToggleExit } : {}), ...(e.sourcePower ? { sourcePower: e.sourcePower } : {}), ...(e.grantAugments?.length ? { grantAugments: e.grantAugments } : {}) } });
      // A stance that carries an aura (Rain of Steel) keeps it while the stance lasts.
      if (e.aura) actor.passives.auras.push({ ...e.aura, id: `stance:${e.aura.id ?? e.label}` });
      ctx.emit({ type: 'StanceEntered', combatantId: actor.id, label: e.label, replaced: old?.sourceLabel ?? null, ...(form !== 'stance' ? { form } : {}) });
      if (e.aura) syncZoneOccupancy(ctx);
      return null;
    }
    case 'defenseBonus': {
      const which: DefenseKey[] | 'all' = e.which === 'attacked' ? (env.attackVs ? [env.attackVs] : 'all') : e.which;
      // S3 (condition.defenseVsType): "+4 to AC against opportunity attacks" rides the bonus as a filter; a
      // filter that names a creature ("against the target's attacks") resolves to that id now.
      // Lane E1 (UtnQLLbf — Mark of Warding: "Whenever one of your powers grants a bonus to a defense, increase
      // that bonus by 1"): a bonus (never a penalty) laid by one of the actor's powers.
      const boost = e.value > 0 && env.powerId ? flagNumber(actor.passives.features, POWER_DEFENSE_BONUS_UP) : 0;
      if (boost) ctx.note(`${label}: +${boost} to the defense bonus (${actor.name}'s powers grant ${boost} more)`, 'info');
      const data = resolveScope({ value: e.value + boost, which, ...(e.oneUse?{oneUse:true}:{}), bonusType: e.bonusType ?? 'power', ...(e.against ? { against: e.against } : {}) }, env);
      for (const target of resolveWho(ctx, e.who ?? 'self', env)) {
        // 0.8.330 (Withering Weapon — "Each time you hit with this weapon in melee, your target takes a cumulative –1
        // penalty to AC. The target can make a saving throw to end the entire penalty"; Desiccating Weapon): a cumulative
        // penalty from the same source deepens the one already on the creature — it is replaced by one condition worth
        // both, on the new clock, so ONE save ends the entire penalty. Without the word the penalties are the same effect
        // and do not stack (RC), as before.
        if (e.cumulative) {
          const same = (w: DefenseKey[] | 'all' | undefined) => JSON.stringify(w) === JSON.stringify(which);
          const prior = target.conditions.find(c => c.kind === 'defenseBonus' && c.sourceId === actor.id && c.sourceLabel === label && c.data?.cumulative && same(c.data?.which));
          if (prior) {
            const total = (prior.data?.value ?? 0) + e.value;
            endCondition(ctx, target, prior.id, 'superseded');
            addCondition(ctx, target, 'defenseBonus', e.duration, { sourceId: actor.id, sourceLabel: label, data: { ...data, value: total, cumulative: true }, attackId: env.attackId });
            ctx.note(`${label}: ${target.name}'s penalty is now ${total}`, 'info');
            continue;
          }
        }
        addCondition(ctx, target, 'defenseBonus', e.duration, { sourceId: actor.id, sourceLabel: label, data: e.cumulative ? { ...data, cumulative: true } : data, attackId: env.attackId });
      }
      return null;
    }
    case 'attackBonus': {
      for (const target of resolveWho(ctx, e.who ?? 'self', env)) addCondition(ctx, target, 'attackBonus', e.duration, { sourceId: actor.id, sourceLabel: label, data: { value: e.value, ...(e.bonusType?{bonusType:e.bonusType}:{}) }, attackId: env.attackId });
      return null;
    }
    case 'attackPenalty': {
      // 0.8.359 (the rattling keyword): laid only by a creature trained in the skill named; a creature immune to the
      // keyword named is not subject to it. Neither is said when it does not apply by training (the rule is silent
      // for a sheet without it); a spared creature is said, so the missing penalty is not taken for a miss.
      if (e.ifTrained && !(actor.trainedSkills ?? []).some(sk => sk.trim().toLowerCase() === e.ifTrained)) return null;
      for (const target of resolveWho(ctx, e.who ?? 'target', env)) {
        if (e.unlessImmune && target.passives.immune.some(x => x.trim().toLowerCase() === e.unlessImmune)) {
          ctx.note(`${e.label ?? label}: ${target.name} is immune to ${e.unlessImmune} and takes no penalty to its attack rolls`, 'info');
          continue;
        }
        addCondition(ctx, target, 'attackPenalty', e.duration, { sourceId: actor.id, sourceLabel: e.label ?? label, data: { value: -Math.abs(e.value) }, attackId: env.attackId });
      }
      return null;
    }
    // 0.8.359: never fired — a `conditionApplied` trigger that carries it is read before the condition lands.
    case 'swapCondition': return null;
    case 'resist': {
      // S3 (damage.vulnerableResist): "resistance to all damage equal to 3 + your Wisdom modifier" — the
      // applier's modifier, times `abilityFactor`, fixed when it lands.
      const value = e.value + (e.ability ? Math.floor(abilityMod(actor.abilities[e.ability]) * (e.abilityFactor ?? 1)) : 0);
      // 0.8.330 (Anvil of Battle): "against the target's attacks" — the power's target, fixed when it lands; with no
      // target to name the resistance answers nobody's attacks, so it is not granted wider than printed.
      const vs = e.against === 'target' ? (env.targetId ? ctx.maybe(env.targetId) : null) : null;
      if (e.against === 'target' && !vs) { ctx.note(`${label}: resist ${value} against the target's attacks — no target to name`, 'info'); return null; }
      // 0.8.330 (lane pn-damage-interrupts — Variable Resistance, Elemental Resilience, Hosted Resistance, Resist Energy:
      // "resist 10 to the triggering damage type"): the type is the triggering damage's, answered before it lands. One
      // type is that type. Damage of two of the named types ("fire and cold") asks the user to choose one — and a
      // resistance to one type of a two-type packet does not reach it anyway — so nothing is granted and the log says
      // so; untyped damage has no type to resist.
      let type = e.type;
      if (type === 'triggering') {
        const types = env.triggeringDamageTypes ?? [];
        if (types.length !== 1) {
          ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), where: env.where ?? 'effect',
            text: `${label}: resist ${value} to the triggering damage type — ${types.length ? `the damage is ${types.join(' and ')}; choose one by hand` : 'the triggering damage has no type to resist'}` });
          return null;
        }
        type = types[0];
      }
      for (const target of resolveWho(ctx, e.who ?? 'self', env)) addCondition(ctx, target, 'resist', e.duration, { sourceId: actor.id, sourceLabel: `resist ${value} ${type}${vs ? ` against ${vs.name}'s attacks` : ''}${e.vsKinds?.length ? ` against ${e.vsKinds.join(' and ')} attacks` : ''}`, data: { value, damageType: type, ...(vs ? { vsId: vs.id } : {}), ...(e.vsKinds?.length ? { vsKinds: e.vsKinds } : {}) }, attackId: env.attackId });
      return null;
    }
    case 'vulnerable': {
      const value = e.value + (e.ability ? Math.floor(abilityMod(actor.abilities[e.ability]) * (e.abilityFactor ?? 1)) : 0);
      // pass69 (report wYR8UhPOKysFkfPyoTG5): a scope rides into the condition, and the label says it, so the
      // panel shows what the card printed rather than a bare "vulnerable 10 all".
      const scopeLabel = e.scope?.attackClass ? ` to ${e.scope.attackClass} attacks` : e.scope?.attacker === 'source' ? ' to your attacks' : e.scope?.opportunity ? ' against opportunity attacks' : '';
      for (const target of resolveWho(ctx, e.who ?? 'target', env)) addCondition(ctx, target, 'vulnerable', e.duration, { sourceId: actor.id, sourceLabel: `vulnerable ${value} ${e.type}${scopeLabel}${e.increase ? ' (or +' + value + ' to one it has)' : ''}`, data: { value, damageType: e.type, ...(e.scope ? { scope: e.scope } : {}), ...(e.increase ? { vulnIncrease: true } : {}) }, attackId: env.attackId });
      return null;
    }
    case 'rechargeOther': {
      const p = actor.powers.find(x => x.def.name.toLowerCase() === e.powerName.toLowerCase() || x.def.id === e.powerName);
      if (!p) { ctx.emit({ type: 'NotAutomated', combatantId: actor.id, text: `recharge ${e.powerName}: no such power`, where }); return null; }
      if (p.expended) { p.expended = false; ctx.emit({ type: 'PowerRecharged', combatantId: actor.id, powerId: p.def.id, powerName: p.def.name, reason: 'effect' }); }
      // 0.8.342 (round 2): the recharged card used at once is a nested use like any other — it may park on a seat's window.
      if (e.use) {
        const res = usePowerNow(ctx, actor, p.def, { free: true, targetIds: env.targetId ? [env.targetId] : undefined, triggeringId: env.triggeringId ?? null, ...nestedUseOpts(ctx, env) });
        if (res.paused && res.nestedOpts) return nestedPause(ctx, res.nestedOpts);
      }
      return null;
    }
    // 0.8.353 (O-GRAMMAR-D): the use itself is what the card's Sustain line keeps up (Echoes of Valor).
    case 'sustainUse': { applySustainUse(ctx, actor, e, env, label); return null; }
    case 'secondaryAttack': {
      // 0.8.351 (O-GRAMMAR-C item 3, Obliterating Blaze): a stage measured from the bound creature's square ("each enemy within
      // 2 squares of the primary target") — the creature is the stage's primary target, never one of its targets.
      // 0.8.351 (O-GRAMMAR-C item 6, Furious Immolation's sustain): the stage on the origin square of what makes it — the
      // zone's centre square when a sustain repeats it.
      if (e.who === 'atOrigin') {
        const at = env.origin ?? centreOf(env.areaCells ?? null);
        if (!at) { ctx.note(`${label}: no origin square for the secondary attack — make it by hand`, 'info'); return null; }
        const res = usePowerNow(ctx, actor, e.power, { free: true, noProvoke: true, autoTarget: true, origin: { x: at.x, y: at.y }, triggeringId: env.triggeringId ?? null, ...nestedUseOpts(ctx, env) });
        if (res.paused && res.nestedOpts) return nestedPause(ctx, res.nestedOpts);
        return null;
      }
      if (e.who === 'aroundTarget') {
        const around = env.targetId ? ctx.maybe(env.targetId) : null;
        if (!around) return null;
        const centred = e.power.area.kind !== 'personal' && e.power.area.kind !== 'wall' && e.power.area.kind !== 'melee' && e.power.area.kind !== 'ranged';
        const res = usePowerNow(ctx, actor, e.power, { free: true, noProvoke: true, autoTarget: true, excludeIds: [around.id], primaryTargetId: around.id, triggeringId: env.triggeringId ?? null,
          ...(centred ? { origin: { x: around.pos.x, y: around.pos.y } } : {}), ...nestedUseOpts(ctx, env) });
        if (res.paused && res.nestedOpts) return nestedPause(ctx, res.nestedOpts);
        return null;
      }
      const targetIds = e.who === 'target' && env.targetId ? [env.targetId] : undefined;
      // 0.8.342 (round 2): a secondary attack an effect list makes may park on a seat's window too.
      const res = usePowerNow(ctx, actor, e.power, { free: true, targetIds, triggeringId: env.triggeringId ?? null, ...nestedUseOpts(ctx, env) });
      if (res.paused && res.nestedOpts) return nestedPause(ctx, res.nestedOpts);
      return null;
    }
    case 'endEffects': {
      for (const target of resolveWho(ctx, e.who, env)) {
        // S6: "the stance ends" / "you return to your normal form"; "the triggering effect ends on you"; "the
        // target can end one effect on it that a save can end" (the newest).
        if (e.which === 'stance') { endStances(ctx, target, 'ended'); continue; }
        // S7 (summon.spiritCompanion): "Your spirit companion disappears." / "You dismiss your spirit companion." /
        // "Your familiar is destroyed." — the creature's spirit conjuration ends; a familiar or a summon it owns leaves.
        if (e.which === 'companion') {
          const sp = spiritOf(ctx.s, target.id);
          if (sp) endConjuration(ctx, sp, 'dismissed');
          for (const oc of ownedCreatures(ctx.s, target.id, ['familiar', 'summon'])) {
            oc.status.removed = true;
            ctx.emit({ type: 'CombatantRemoved', combatantId: oc.id, reason: 'dismissed' });
          }
          checkContingentDurations(ctx);
          continue;
        }
        if (e.which === 'triggering' || e.which === 'oneSaveEnds') {
          const saveEnds = target.conditions.filter(x => x.duration.kind === 'saveEnds');
          const pick = (e.which === 'triggering' && env.effectId && target.conditions.find(x => x.id === env.effectId)) || saveEnds[saveEnds.length - 1];
          if (pick) {
            const group=pick.duration.kind==='saveEnds'?pick.duration.saveGroupId:undefined;
            const members=group?target.conditions.filter(x=>x.duration.kind==='saveEnds'&&x.duration.saveGroupId===group):[pick];
            for(const member of members)endCondition(ctx,target,member.id,'effect');
          } else ctx.note(`${target.name} has no effect to end`, 'info');
          continue;
        }
        // 0.8.330 (Acid Surge): `ownLabel` — only what this power itself put there.
        const gone=target.conditions.filter(x=>(e.which==='all'||(Array.isArray(e.which)&&e.which.includes(x.kind)))&&(!e.ownLabel||(x.sourceId===actor.id&&x.sourceLabel===label)));
        for(const inst of gone)endCondition(ctx,target,inst.id,'effect');
      }
      return null;
    }
    case 'firstAid': {
      // 0.8.351 (O-GRAMMAR-C item 6): the actor's Heal check on the subject, as the FirstAid command makes it (RC p.145).
      for (const t of resolveWho(ctx, e.who ?? 'target', env)) {
        const dc = e.mode === 'secondWind' ? 10 : 15;
        const { total } = skillRoll(ctx, actor, 'Heal', e.mode === 'secondWind' ? 'first aid: use second wind' : 'first aid: stabilize');
        if (total < dc) { ctx.note(`${actor.name}'s first aid on ${t.name} fails (Heal ${total} vs DC ${dc})`, 'warn'); continue; }
        if (e.mode === 'stabilize') { if (stabilizeDying(ctx, t, actor.id)) afterHealStabilize(ctx, actor, t); continue; }
        useSecondWind(ctx, t, `first aid (${label})`);
      }
      return null;
    }
    case 'loseSurge': {
      for (const target of resolveWho(ctx, e.who, env)) {
        const n = Math.min(e.count ?? 1, target.surges);
        if (n <= 0) { ctx.note(`${target.name} has no healing surge left to lose`, 'warn'); continue; }
        target.surges -= n;
        ctx.s.history.thisEncounter.surgesSpent += n;
        ctx.emit({ type: 'SurgeLost', combatantId: target.id, count: n, remaining: target.surges, label });
        // 0.8.351 (O-LEADERS, Shared Healing): paid for another creature — it regains the surge it spent.
        if (e.transferTo) { const r = applyEffect(ctx, { kind: 'gainSurge', count: n, who: e.transferTo }, env); if (r) return r; }
      }
      return null;
    }
    case 'featureChoice': {
      for (const target of resolveWho(ctx, e.who ?? 'self', env)) recordFeatureChoice(ctx, target, e.key, e.value, label);
      return null;
    }
    case 'regainAction': {
      actor.actions[e.action] += 1;
      // 0.8.330 (Timeless Locket): a standard action granted "which you cannot use to make an attack" (canPayAction).
      if (e.noAttack && e.action === 'standard') actor.actions.standardNoAttack = (actor.actions.standardNoAttack ?? 0) + 1;
      // pass69 (conditions GAP-1): an action granted on top of the turn's budget raises a dazed creature's
      // one-action allowance, the same way an action point does.
      actor.history.extraActionsThisTurn = (actor.history.extraActionsThisTurn ?? 0) + 1;
      return null;
    }
    case 'notExpended': {
      // The refund is answered when the OUTCOME is known, not here: `finishPowerUse` reads
      // `PowerDef.notExpended`. Reaching this dispatcher means the rider sits on a line the outcome does
      // not reach (an Effect line, a trigger body) — the use is simply given straight back.
      const subject = resolveWho(ctx, e.who ?? 'self', env)[0] ?? actor;
      // Update 2 (Track G, G-e): "THAT power is not expended" in an answer to a power's use, with no power named, is the
      // power whose use set the answer off (it had found no power to give back).
      const inst = e.which === 'named' && (e.power || !env.triggeringPowerId) ? powerNamed(subject, e.power)
        : e.which === 'named' ? subject.powers.find(p => p.def.id === env.triggeringPowerId) ?? null
        // 0.8.351 (O-ITEMS — Defiling Recovery: "The triggering power is not expended"): the power whose use fired the
        // trigger (`triggeringPowerId`); the trigger's own name is the answering card, never the one refunded.
        : e.which === 'triggering' ? (env.triggeringPowerId ? subject.powers.find(p => p.def.id === env.triggeringPowerId) ?? null : powerNamed(subject, env.powerName))
        : subject.powers.find(p => p.def.id === env.powerId) ?? null;
      if (!inst) { ctx.emit({ type: 'NotAutomated', combatantId: subject.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: no power to give back${e.power ? ` (${e.power})` : ''}`, where }); return null; }
      refundUse(ctx, subject, inst, label);
      return null;
    }
    case 'expendPower': {
      const name = (d: { name: string }): string => d.name.toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').trim();
      const inst = actor.powers.find(x => !x.expended && e.any.includes(name(x.def)));
      if (!inst) { ctx.note(`${label}: no ${e.any.join(' or ')} left to expend`, 'info'); return null; }
      inst.expended = true;
      ctx.emit({ type: 'PowerExpended', combatantId: actor.id, powerId: inst.def.id, powerName: inst.def.name });
      ctx.note(`${actor.name} expends ${inst.def.name} (${label})`, 'info');
      return null;
    }
    case 'regainPower': {
      for (const subject of resolveWho(ctx, e.who ?? 'self', env)) {
        const want = e.count ?? 1;
        let given = 0;
        // Bar order is the seat's own order: the first expended power the filter matches is the one that
        // comes back, and the log says which. (Which one the SEAT would rather have is a Phase 9 pick.)
        for (const inst of subject.powers) {
          if (given >= want) break;
          if (!inst.expended) continue;
          if (e.which === 'this' && inst.def.id !== env.powerId) continue;
          // 0.8.349 (D-ITEMS): the power whose use fired the trigger (Ring of the Radiant Storm).
          if (e.which === 'triggering' && (!env.triggeringPowerId || inst.def.id !== env.triggeringPowerId)) continue;
          if (e.which === 'named' && inst !== powerNamed(subject, e.power)) continue;
          if (e.which === 'any' && !regainMatches(inst.def, e)) continue;
          inst.expended = false;
          if (inst.usesLeft != null && inst.usesLeft <= 0) inst.usesLeft = 1;
          ctx.emit({ type: 'PowerRecharged', combatantId: subject.id, powerId: inst.def.id, powerName: inst.def.name, reason: 'regained' });
          // 0.8.349 (D-ITEMS): "… but cannot augment it again during this encounter".
          if (e.noAugmentAgain) (subject.history.noAugmentThisEncounter ??= []).push(inst.def.id);
          ctx.note(`${subject.name} regains ${inst.def.name} (${label})${e.noAugmentAgain ? ' — it cannot be augmented again this encounter' : ''}`, 'good');
          given += 1;
        }
        if (given === 0) ctx.emit({ type: 'NotAutomated', combatantId: subject.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: no spent power matches`, where });
      }
      return null;
    }
    case 'lightShroud': {
      return applyEffects(ctx, [shroudZoneFor(ctx, actor, e.duration, label)], env);
    }
    case 'itemMode': {
      setItemMode(ctx, actor, e.item, e.mode, !!e.isDefault, label);
      return null;
    }
    case 'teleportAlliesAlong': {
      teleportAlliesAlong(ctx, actor, label);
      return null;
    }
    case 'gainActionPoint': {
      // 0.8.349 (D-ITEMS — Symbol of Victory): "That character gains an action point."
      const subjects = resolveWho(ctx, e.who ?? 'self', env);
      for (const subject of subjects.length === 0 && e.elseSelf ? [actor] : subjects) {
        subject.actions.actionPoints += 1;
        ctx.note(`${subject.name} gains an action point (${label}) — ${subject.actions.actionPoints} now`, 'good');
      }
      return null;
    }
    case 'extraUse': {
      for (const subject of resolveWho(ctx, e.who ?? 'self', env)) {
        // 0.8.353 (O-LEADERS2): the price, "not the same power twice", an item daily use, Manifest the Divine's cards.
        if (extraUse1106(ctx, e, subject, label)) continue;
        const n = e.count ?? 1;
        const inst = powerNamed(subject, e.power);
        if (inst) {
          inst.usesLeft = Math.max(0, inst.usesLeft ?? (inst.expended ? 0 : 1)) + n;
          if (inst.expended) { inst.expended = false; ctx.emit({ type: 'PowerRecharged', combatantId: subject.id, powerId: inst.def.id, powerName: inst.def.name, reason: 'effect' }); }
          ctx.note(`${subject.name}: one more use of ${inst.def.name} this ${e.scope} (${inst.usesLeft} left)`, 'good');
          continue;
        }
        // A class feature the bar carries as a POOL rather than a card (Channel Divinity, Healing Infusion).
        const pools = subject.usage.pools ?? {};
        const key = Object.keys(pools).find(k => k.toLowerCase() === e.power.toLowerCase());
        if (key) {
          pools[key] += n;
          ctx.note(`${subject.name}: one more use of ${key} this ${e.scope} (${pools[key]} left)`, 'good');
          continue;
        }
        ctx.emit({ type: 'NotAutomated', combatantId: subject.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: ${subject.name} has no "${e.power}" to gain a use of`, where });
      }
      return null;
    }
    case 'grantedAction': {
      // 0.8.309: an IMMEDIATE grant is offered here and now rather than parked on the subject's bar.
      if (e.now) return grantNow(ctx, e, env, label, actor);
      for (const subject of resolveWho(ctx, e.who ?? 'self', env)) grantAction(ctx, subject, e, env, label);
      return null;
    }
    // 0.8.331 (Restorative Infusion): the actor's temporary hit points — at most the `max` the granting line gave — move to
    // the creature `who` names, landing as temporary hit points (the higher of the two is kept: RC, temporary hit points
    // do not stack). "Any number" is the actor's to choose; the engine moves them all and says so.
    case 'transferTempHp': {
      const to = resolveWho(ctx, e.who ?? 'target', env).find(c => c.id !== actor.id && !c.status.dead && !c.status.removed);
      const all = Math.min(actor.tempHp, e.max ?? actor.tempHp);
      if (!to || all <= 0) { ctx.note(`${label}: ${!to ? 'no ally to take the temporary hit points' : `${actor.name} has none of them left`}`, 'info'); return null; }
      // 0.8.351 (O-ITEMS — Restorative Infusion): "any number" — a seat that can be asked chooses how many (engine/itemRules1105).
      if (e.amount == null) { const ask = askTransferAmount(ctx, actor, to, e, all, env, label); if (ask) return ask; }
      const amount = Math.max(0, Math.min(all, e.amount ?? all));
      if (amount <= 0) return null;
      actor.tempHp -= amount;
      ctx.note(`${actor.name} transfers ${amount} temporary hit points to ${to.name} (${label}${amount === all ? '; all of them' : ''})`, 'good');
      return applyEffect(ctx, { kind: 'heal', tempHp: amount, who: 'target' }, { ...env, targetId: to.id });
    }
    case 'poolChange': {
      for (const subject of resolveWho(ctx, e.who ?? 'self', env)) {
        const pools = subject.usage.pools ?? (subject.usage.pools = {});
        const max = subject.usage.poolMax?.[e.pool];
        const before = pools[e.pool] ?? 0;
        const after = Math.max(0, max != null ? Math.min(max, before + e.change) : before + e.change);
        pools[e.pool] = after;
        ctx.note(`${subject.name}: ${e.pool} ${before} → ${after} (${label})`, after >= before ? 'good' : 'info');
      }
      return null;
    }
    case 'skillCheck': {
      for (const subject of resolveWho(ctx, e.who ?? 'self', env)) {
        // 0.8.344 (SsOeLwRvZhOICiNhVotn #2 — Veiled Missile: "Cunning Sneak: You can make a Stealth check to
        // become hidden"): the Hide check the card grants (`makeHideCheck`, the Hide command's own judgement), with no move
        // before it and without spending the turn's one free Stealth check. On the Hit or Miss line of the user's own
        // attack the attack has already given a hidden user away (RC p.152), so the reveal comes first and the attack's
        // own reveal then leaves the new hiding alone (`history.hidAfterAttack`).
        if (e.hide) {
          if (subject.status.dead || subject.status.removed || subject.kind === 'object') continue;
          const ownSwing = !!env.attackId && subject.id === env.actorId && (where === 'hit' || where === 'miss');
          if (ownSwing && (subject.status.hidden || has(subject, 'hidden'))) revealCombatant(ctx, subject, 'attacked');
          // The rogue's Cunning Sneak (`cunningSneak`): "any concealment or any cover, except for cover provided by
          // intervening allies" — what Veiled Missile's own concealment against its target is for. Creatures never give
          // cover in that judgement (`clearViewOf` reads terrain, cover conditions and concealment), so an intervening
          // ally's cover is left out by construction.
          const anyCover = !!e.hide.anyCover || subject.passives.features.includes('cunningSneak');
          const hid = makeHideCheck(ctx, subject, { purpose: `${label}: hide`, label, ...(anyCover ? { anyCover: true } : {}) });
          if (hid && ownSwing) subject.history.hidAfterAttack = env.attackId;
          continue;
        }
        // 0.8.309 (Dirty Tricks): the opposing creature is the power's target by default, but a card may name
        // somebody it never targeted — "a Bluff check opposed by AN ADJACENT ENEMY's passive Insight check" on a
        // Personal card, which had no target at all and so no DC, and failed loud. When the sentence names one,
        // the who grammar picks it (the same `oneAdjacentEnemy` pick every other rider uses).
        // 0.8.331 (Hidden Strike): one roll judged against each creature the opposition names, its branch run per creature.
        if (e.opposedBy?.each && e.opposedBy.passive) {
          const { natural, total } = skillRoll(ctx, subject, e.skill, label);
          const against = resolveWho(ctx, e.opposedBy.who ?? 'target', env).filter(c => c.id !== subject.id);
          if (!against.length) ctx.note(`${label}: ${e.skill} ${total} — nobody to judge it against`, 'info');
          for (const opp of against) {
            const dc = 10 + skillBonus(opp, e.opposedBy.skill);
            const success = e.opposedBy.exceeds ? total > dc : total >= dc;
            ctx.emit({ type: 'SkillChecked', combatantId: subject.id, skill: e.skill, natural, total, dc, success, purpose: `${label} vs ${opp.name}` });
            const list = success ? e.success : e.failure;
            if (list?.length) applyEffects(ctx, list, { ...env, targetId: opp.id });
          }
          continue;
        }
        const named = e.opposedBy?.who ? resolveWho(ctx, e.opposedBy.who, env).find(c => c.id !== subject.id) ?? null : null;
        const opponent = named ?? (env.targetId && env.targetId !== subject.id ? ctx.maybe(env.targetId) : null);
        let dc: number | null = e.dc ?? null;
        if (dc == null && e.vs && opponent) dc = defenseWithTerms(opponent, e.vs, [], { attackerId: subject.id }).value;
        if (dc == null && e.opposedBy && opponent) {
          dc = e.opposedBy.passive
            ? 10 + skillBonus(opponent, e.opposedBy.skill)
            : skillRoll(ctx, opponent, e.opposedBy.skill, `opposing ${label}`).total;
        }
        // 0.8.317 (E1): a DC printed as arithmetic on the power USER's numbers — "(DC 20 + one-half your level)",
        // "a DC equal to 10 + your Charisma modifier + one-half your level" — is that user's number now.
        if (dc == null && e.dcText) dc = dcFromText(e.dcText, actor);
        // 0.8.317 (E1, Sudden Leap): a DC printed as a table on the opponent's size.
        if (dc == null && e.dcBySize && opponent) dc = e.dcBySize[opponent.size] ?? null;
        // 0.8.317 (E1 — the 0.8.309 residual, "103 skill-check powers print no DC"): a check whose success or failure
        // the card acts on, printed with no DC, no defense, no table and nobody opposing it, is made against the
        // MODERATE DC for the power user's level (Rules Compendium p.126, `rules/skillDcs.ts`), and the log says where
        // the number came from. A check the card acts on only through its RESULT (a jump's distance, an initiative, the
        // hit points it restores) or that it compares with a creature's passive skill in prose keeps no invented DC.
        if (dc == null && !e.vs && !e.opposedBy && !e.dcText && !e.dcBySize && (e.success?.length || e.failure?.length)) {
          dc = moderateDc(actor.level);
          ctx.note(`${label}: the card prints no DC for the ${e.skill} check — the moderate DC for level ${actor.level} is ${dc} (Rules Compendium)`, 'info');
        }
        if (dc == null) {
          // 0.8.317 (E1): a check the card uses only through its result (a jump's distance, an initiative) has no DC
          // to read at all — the line says what is left to the table rather than that a DC went unread.
          const resultOnly = !e.vs && !e.opposedBy && !e.dcText && !e.dcBySize;
          ctx.emit({ type: 'NotAutomated', combatantId: subject.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: resultOnly
            ? `${label}: ${e.skill} check — the card uses its result, which the delve does not model; make it by hand`
            : `${label}: ${e.skill} check with no DC the engine can read${e.dcText ? ` (${e.dcText})` : ''}`, where });
          continue;
        }
        const { natural, total } = skillRoll(ctx, subject, e.skill, label, 0, dc);
        const success = total >= dc;
        ctx.emit({ type: 'SkillChecked', combatantId: subject.id, skill: e.skill, natural, total, dc, success, purpose: label });
        // 0.8.309: what follows the check talks about the creature it was made against — "you move 1 square and
        // don't provoke an opportunity attack FROM THAT ENEMY". Bind the opponent as the target of the outcome
        // lists when the power named none of its own, so that phrase has an id to resolve to; a card that DID
        // target something keeps its own target, as it always has.
        const outcomeEnv = !env.targetId && opponent ? { ...env, targetId: opponent.id } : env;
        applyEffects(ctx, success ? e.success : e.failure, outcomeEnv);
      }
      return null;
    }
    case 'damageRetype': {
      applyDamageRetype(ctx, actor, e, label);
      return null;
    }
    case 'stanceSlots': {
      // 0.8.351 (O-WEAPONS — Master's Blade): two stances at once while the item is held (engine/stanceSlots.ts).
      applyStanceSlots(ctx, actor, e, label);
      return null;
    }
    case 'rollTable': {
      // 0.8.351 (O-GRAMMAR-C item 4, Caiphon's Hungry Mercy): each subject rolls its own die, the row its own.
      if (e.perSubject) return rollPerSubject(ctx, actor, e, env, label);
      // 0.8.348 (D-WEAPONS): a table that typed this attack's damage was rolled with the damage; it reads that roll.
      const preset = presetTypingRoll(ctx, e, env);
      const r = preset != null ? { total: preset } : rollDice(ctx, e.die, { label });
      if (preset == null) { const d = r as DiceRoll; ctx.emit({ type: 'RollMade', kind: 'other', combatantId: actor.id, expr: e.die, breakdown: d.breakdown, value: d.total, ...(env.attackId ? { attackId: env.attackId } : {}), label, dice: d.dice }); }
      const row = e.rows.find(x => r.total >= x.min && r.total <= x.max);
      // 0.8.348 (D-GRAMMAR item 7): a threshold table ("On a 10 or higher, …") does nothing on the other results.
      if (!row && e.elseNothing) { ctx.note(`${label} — ${e.die} rolled ${r.total}: nothing happens`, 'info'); return null; }
      if (!row) { ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: ${e.die} rolled ${r.total}, which no row covers`, where }); return null; }
      ctx.note(`${label} — ${e.die} rolled ${r.total}: ${row.text}`, 'info');
      if (row.effects?.length) applyEffects(ctx, row.effects, env);
      else ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: ${row.text}`, where });
      return null;
    }
    case 'consume': {
      for (const subject of resolveWho(ctx, e.who ?? 'self', env)) {
        if (e.applyTo !== 'weapon') { ctx.note(`${subject.name} ${e.what === 'potion' || e.what === 'elixir' ? 'drinks' : 'uses'} ${label}`, 'good'); continue; }
        const weapon = subject.weapon ?? subject.offHand;
        if (!weapon) { ctx.emit({ type: 'NotAutomated', combatantId: subject.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: nothing in hand to apply it to`, where }); continue; }
        if (!e.riders?.length) { ctx.note(`${subject.name} applies ${label} to ${weapon.name}`, 'good'); continue; }
        // The riders wait ON THE WEAPON: the next hit with it carries them, once, and the coating is gone.
        // 0.8.353 (B-HYB3): an assassin poison says so on the coating ("an item can benefit from … only one assassin poison
        // at a time"), and every coating gets its own receipt key (a second vial of the same poison fired never).
        const assassin = !!(env.powerId && actor.powers.find(p => p.def.id === env.powerId)?.def.assassinPoison);
        const coatId = addCondition(ctx, subject, 'custom', 'encounter', {
          sourceId: subject.id, sourceLabel: `${label} on ${weapon.name}`,
          data: { text: `${label} on ${weapon.name}`, trigger: { when: 'hit', who: 'self', label: `${label} (${weapon.name})`, actionCost: 'none', filter: { weaponName: [weapon.name.toLowerCase()], oncePerEncounter: true }, then: { effects: e.riders } }, ...(assassin ? { assassinPoison: { item: weapon.name } } : {}) },
        });
        const coat = coatId ? subject.conditions.find(k => k.id === coatId) : undefined;
        if (coat?.data?.trigger) coat.data.trigger = { ...coat.data.trigger, feature: coatingFeatureKey(label, weapon.name, coat.id) };
        ctx.note(`${subject.name} applies ${label} to ${weapon.name}: the next hit with it carries it`, 'good');
      }
      return null;
    }
    case 'removeFromPlay': {
      for (const target of resolveWho(ctx, 'target', env)) addCondition(ctx, target, 'removedFromPlay', e.duration, { sourceId: actor.id, sourceLabel: label, attackId: env.attackId });
      return null;
    }
    case 'when': {
      const target = env.targetId ? ctx.maybe(env.targetId) : null;
      const r = evalPredicate(e.predicate, evalCtxFor(ctx, actor, target, env));
      // 0.8.317 (E1, Vault the Fallen's "If you target two creatures, you can shift 1 square after the first
      // attack"): a window opened INSIDE the gate parks the list like one opened outside it. The pause used to be
      // dropped here, so the seat's shift window opened and the swing went on without waiting for the answer.
      if (r.applies === true) return applyEffects(ctx, e.then, env);
      else if (r.applies === false) {
        if (e.else?.length) return applyEffects(ctx, e.else, env);
        // 0.8.344 (SsOeLwRvZhOICiNhVotn #7 — Cruel Cut Style on Cleave: "If no other enemies are adjacent to the
        // target when you hit the target …"): a trigger whose rider is held back by its own condition fired in the log and
        // then did nothing, with no word why. The log says which condition held it back.
        if (where === 'trigger' && r.reason) ctx.note(`${label}: ${r.reason} — no effect`, 'info');
      }
      else ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `conditional rider needs a call: ${r.reason}`, where });
      return null;
    }
    // 0.8.308 (Howl of Fury + the seven cards that print the same sentence): a SECOND area
    // opened mid-line — "You then howl in a blast 3 that includes the target. Each enemy in the blast …".
    case 'areaEffect': {
      // 0.8.309: the seat says where its own blast falls, the same way it aims a move or places a template.
      // A list that can park waits on the answer — the riders the card printed AFTER the blast run once it has
      // landed, as they do behind a `moveDestination` window. A list that cannot park (a readied action, a
      // trigger's response) still asks, and the riders beside it go on: losing them would be worse.
      const asked = askForAreaAnchor(ctx, e, env, actor);
      if (asked) return env.pausable ? { decisionId: asked } : null;
      const cells = areaEffectCells(ctx, actor, e, env);
      if (!cells.length) {
        ctx.note(`${label}: no legal ${e.area.kind === 'closeBlast' ? 'blast' : 'burst'} placement${e.includes === 'target' ? ' that includes the target' : ''}`, 'info');
        return null;
      }
      // The riders read the NEW area: `eachEnemyInArea` / `eachCreatureInArea` and `except: 'target'` resolve
      // against these cells exactly as they would for a card whose printed area is the blast. The env keeps the
      // attack's target so "other than the target" still names the creature the swing hit.
      return applyEffects(ctx, e.effects, { ...env, areaCells: cells, ...(e.label ? { label: e.label } : {}) });
    }
    case 'usePower': {
      // 0.8.348 (F-CONJ): a conjuration's follow-up, made from the square it occupied at the tier the seat picked.
      if (e.fromCell) return useFromCell(ctx, actor, e);
      // `by`: someone other than the actor swings ("one ally adjacent to the
      // target makes a melee basic attack against it as a free action").
      // 0.8.342 (round 2): a parked remainder names its swingers (`swingerIds`).
      let swingers = swingersOf(ctx, e, env, actor);
      // 0.8.358 (found on Track G, G-j, with Commander's Strike): "ONE OF YOUR ALLIES can take a free action to make a
      // melee basic attack against the target" — which ally is the user's choice. The engine took the ally nearest the
      // target (by id among equals) whether or not that ally could make the attack, and nobody was asked: with a
      // wizard and a rogue both beside the orc the swing could be the wizard's staff, and an ally who could not reach
      // made no attack while one who could stood by. Among the allies who CAN make this swing the user's seat picks
      // (a `chooseEffect` window — it holds what follows until answered; the first branch is the engine's own pick,
      // taken on a timeout); every automatic path takes the first ally who can.
      if (e.by === 'ally' && !e.swingerIds && !env.chosenId && (e.power === '$mba' || e.power === '$rba') && !e.pick && !e.opportunity && swingers.length === 1) {
        const able = alliesAbleToSwing(ctx, actor, e, env);
        const decider = actor.ownerId ? (ctx.maybe(actor.ownerId) ?? actor) : actor;
        if (able.length > 1 && env.chosenOption == null && env.pausable && isPlayerControlled(decider) && !ctx.s.options.autoPlayerReactions) {
          const branches: Array<{ label: string; then: Effect[] }> = able.map(a => ({ label: a.name, then: [{ ...e, swingerIds: [a.id] }] }));
          const choose: Effect = { kind: 'choose', who: 'self', then: [], options: branches };
          const id = ctx.nextId('dc');
          const pending: PendingEffect = { effect: choose, actorId: actor.id, targetId: env.targetId ?? null, ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}), ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}), where: env.where ?? 'effect', pausable: true };
          const decision: Decision = { id, kind: 'chooseEffect', forId: decider.id, reason: `${label}: which ally makes the attack?`, options: branches.map((o, i) => ({ key: String(i), label: o.label })), ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending };
          ctx.s.pendingDecisions.push(decision);
          ctx.emit({ type: 'DecisionOpened', decision });
          return { decisionId: id };
        }
        if (able.length && !able.some(a => a.id === swingers[0].id)) swingers = [able[0]];
      }
      if ((e.by || e.swingerIds) && !swingers.length) { ctx.note(`${label}: nobody to make the attack`, 'info'); return null; }
      for (let si = 0; si < swingers.length; si++) {
        const swinger = swingers[si];
        // 0.8.342 (round 2 — several swingers): this swinger's attack parked on a seat's window; the swingers after it are
        // owed the same effect, each in turn, once it has finished (and `sameSwinger`: what this swinger still owes first).
        const parkedHere = (nested: NestedUseRef, sameSwinger: Effect[] = []): EffectPause => {
          const rest = swingers.slice(si + 1).map(c => c.id);
          oweAfterNested(nested, [...sameSwinger, ...(rest.length ? [{ ...e, swingerIds: rest }] : [])], env, true);
          return nestedPause(ctx, nested);
        };
        // 0.8.353 (T-FIGHTER15): a chained repeat's creature (engine/repeatChain1106.ts), set below before the swing.
        let chainAim: CombatantId | null = null;
        const targetsFor = (): CombatantId[] | undefined => {
          if (chainAim) return [chainAim];
          // 0.8.353 (O-ITEMS2): the creature the seat aimed this use at (engine/itemAim1106 `askReuseTarget`).
          if (e.aimAt && ctx.maybe(e.aimAt) && !ctx.c(e.aimAt).status.dead) return [e.aimAt];
          const targetAlive = !!env.targetId && !!ctx.maybe(env.targetId) && !ctx.c(env.targetId).status.dead;
          if (e.who === 'triggering' && env.triggeringId) return [env.triggeringId];
          // 0.8.348 D-RUNS (Powerful Warning → Shield Sister): "The target can make a melee basic attack
          // against the enemy" — the swinger IS the card's target, so "the enemy" cannot be that target. On a triggered
          // card it is the triggering enemy; with none, the swing's own auto-targeting picks (as it always did). The
          // legality check below used to aim at the swinger itself and report "no card to swing" before the swing went ahead.
          if ((e.who ?? 'target') === 'target' && targetAlive && env.targetId === swinger.id) {
            const trig = env.triggeringId ? ctx.maybe(env.triggeringId) : null;
            return trig && !trig.status.dead && trig.side !== swinger.side ? [trig.id] : undefined;
          }
          if ((e.who ?? 'target') === 'target' && targetAlive) return [env.targetId!];
          // "against the same target or a different one": the same one while it stands, else the nearest other.
          if (e.who === 'targetOrNew' && targetAlive) return [env.targetId!];
          return undefined;
        };
        // 0.8.330 (GgBlDr76eyOysT8CuW8B — Acid Surge: "You make the attack against each creature whose space you
        // enter"): the card's attack, made once against each creature the swinger's shift just entered (its recorded
        // path, start excluded), wherever the shift left them. The card used to aim its attack at its user — "Merry
        // Sara 1 hits Merry Sara 1 for 9 acid" — and to shift around enemies it was meant to go through.
        if (e.who === 'enteredDuringMove') {
          const stage = resolveUsePower(swinger, e.power);
          const path = swinger.history.lastMovePath ?? [];
          const entered = path.length > 1 ? creaturesEntered(ctx, swinger, path.slice(1)) : [];
          if (!stage) { ctx.emit({ type: 'NotAutomated', combatantId: swinger.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: no attack to make against the creatures entered`, where }); continue; }
          if (!entered.length) { ctx.note(`${label}: ${swinger.name} entered no creature's space, so no attack is made`, 'info'); continue; }
          ctx.note(`${label}: ${swinger.name} entered the space of ${entered.map(c => c.name).join(', ')} — one attack against each`, 'info');
          const res = usePowerNow(ctx, swinger, stage, { free: true, targetIds: entered.map(c => c.id), noProvoke: true, trapTargets: true, triggeringId: env.triggeringId ?? null, ...nestedUseOpts(ctx, env) });
          if (res.paused && res.nestedOpts) return parkedHere(res.nestedOpts);
          continue;
        }
        // S5 (attack.freeAttackOn): '$this' is the power whose text this is ("Make the attack one more time").
        // 0.8.351 (O-ITEMS — Twinned Spell: "you regain the use of and immediately use the triggering power"): '$triggering'
        // is the power whose use fired the trigger this effect answers (`EffectEnv.triggeringPowerId`).
        let power = e.power === '$this' ? (env.power ?? null) : e.power === '$atWill' ? null
          : e.power === '$triggering' ? (env.triggeringPowerId ? resolveUsePower(swinger, env.triggeringPowerId) : null)
          : resolveUsePower(swinger, e.power);
        // 0.8.325 (Gt4Cjwz1G5IBGKistBng — Rain of Hammers Ki Focus: "Make an at-will attack against an enemy
        // that you already hit with an attack during this turn"): '$atWill' is ONE of the swinger's own at-will attack
        // powers that can reach the creature, the seat's choice. The power used to be a note, and the daily was spent on
        // nothing. The seat is asked through a `chooseEffect` window whose branches are this effect with the card named
        // (the $mba substitutes' shape); every automatic path takes the first card (a class at-will before a basic).
        // 0.8.353 (T-FIGHTER15 — Storm of Blows): "repeat the attack against another creature within reach" — a creature this use
        // has not attacked, the seat's pick; the repeat makes the attack only.
        if (e.chainPick && power) {
          if (swinger.status.dead || !canAct(swinger)) continue;
          const step = chainRepeatStep(ctx, actor, swinger, power, e, env, label);
          if ('ask' in step) return { decisionId: step.ask };
          if ('skip' in step) continue;
          chainAim = step.aim;
        }
        if (e.power === '$atWill') {
          const aimId = targetsFor()?.[0] ?? null;
          const aim = aimId ? ctx.maybe(aimId) ?? null : null;
          const choices = atWillAttacksAgainst(ctx, swinger, aim);
          if (!choices.length) { ctx.note(`${label}: ${swinger.name} has no at-will attack that can reach ${aim?.name ?? 'a target'}`, 'info'); continue; }
          const decider = swinger.ownerId ? (ctx.maybe(swinger.ownerId) ?? swinger) : swinger;
          if (choices.length > 1 && swingers.length === 1 && env.chosenOption == null && env.pausable && isPlayerControlled(decider) && !ctx.s.options.autoPlayerReactions) {
            const branches: Array<{ label: string; then: Effect[] }> = choices.map(d => ({ label: d.name, then: [{ ...e, power: d.id }] }));
            const choose: Effect = { kind: 'choose', who: 'self', then: [], options: branches };
            const id = ctx.nextId('dc');
            const pending: PendingEffect = { effect: choose, actorId: actor.id, targetId: env.targetId ?? null, ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}), ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}), where: env.where ?? 'effect', pausable: true };
            const decision: Decision = { id, kind: 'chooseEffect', forId: decider.id, reason: `${label}: which at-will attack${aim ? ` against ${aim.name}` : ''}?`, options: branches.map((o, i) => ({ key: String(i), label: o.label })), ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending };
            ctx.s.pendingDecisions.push(decision);
            ctx.emit({ type: 'DecisionOpened', decision });
            return { decisionId: id };
          }
          power = choices[0];
        }
        // 0.8.330 (Direct the Strike, Hypnotism): "against an enemy (a creature) OF YOUR CHOICE" — the USER aims the swing.
        // The candidates are the creatures the swinger's basic attack (or a stand-in) can legally reach; the user's seat
        // is asked through a `chooseEffect` window whose branches are this effect with the creature pinned (`pick.at`),
        // the `$atWill` pattern, so the answer replays and the list waits for it. Every automatic path — the brain, a
        // delve with auto reactions, a timeout — takes the first candidate, the user's enemy with the fewest hit points.
        // Only a swinger the card names as its own target (or the user) is asked about: another `by` subject is resolved
        // again when the window is answered, and that pick is the engine's.
        if (e.pick && e.who === 'newTarget' && (e.power === '$mba' || e.power === '$rba') && !e.opportunity) {
          if (swinger.status.dead || !canAct(swinger)) continue;
          const cands = grantedSwingCandidates(ctx, actor, swinger, e);
          const side = e.pick.side === 'enemy' ? 'enemy' : 'creature';
          // 0.8.336: a branch names its creature AND its card (`pick.card`) when the swinger had more than one basic
          // attack for that creature; an older record's branch names the creature alone and keeps the first card.
          const pinned = e.pick.at ? cands.find(x => x.c.id === e.pick!.at && (!e.pick!.card || x.power.id === e.pick!.card)) ?? cands.find(x => x.c.id === e.pick!.at) ?? null : null;
          if (e.pick.at && !pinned) { ctx.note(`${label}: ${swinger.name} can no longer reach ${ctx.maybe(e.pick.at)?.name ?? 'that creature'} with a basic attack`, 'info'); continue; }
          if (!cands.length) { ctx.note(`${label}: ${swinger.name} has no basic attack that can reach a ${side} of ${actor.name}'s choice`, 'info'); continue; }
          const decider = actor.ownerId ? (ctx.maybe(actor.ownerId) ?? actor) : actor;
          if (!pinned && cands.length > 1 && swingers.length === 1 && (!e.by || e.by === 'target') && env.pausable
            && isPlayerControlled(decider) && !ctx.s.options.autoPlayerReactions) {
            const several = (c: Combatant): boolean => cands.filter(x => x.c.id === c.id).length > 1;
            const branches: Array<{ label: string; then: Effect[] }> = cands.map(x => ({
              label: `${x.c.name}${x.c.side === actor.side ? ' (your side)' : ''}${x.power.basic
                ? (several(x.c) ? ` — ${x.power.basic === 'melee' ? 'melee' : 'ranged'} basic attack${weaponFor(swinger, x.power, e.pick!.hand ? { weapon: e.pick!.hand } : undefined)?.name ? ` with ${weaponFor(swinger, x.power, e.pick!.hand ? { weapon: e.pick!.hand } : undefined)!.name}` : ''}` : '')
                : ` — with ${x.power.name}`}`,
              then: [{ ...e, pick: { ...e.pick!, at: x.c.id, card: x.power.id } }],
            }));
            const choose: Effect = { kind: 'choose', who: 'self', then: [], options: branches };
            const id = ctx.nextId('dc');
            const pending: PendingEffect = { effect: choose, actorId: actor.id, targetId: env.targetId ?? null, ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}), ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}), where: env.where ?? 'effect', pausable: true };
            const decision: Decision = { id, kind: 'chooseEffect', forId: decider.id, reason: `${label}: which ${side} does ${swinger.name} attack?`, options: branches.map((o, i) => ({ key: String(i), label: o.label })), ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending };
            ctx.s.pendingDecisions.push(decision);
            ctx.emit({ type: 'DecisionOpened', decision });
            return { decisionId: id };
          }
          const take = pinned ?? cands[0];
          if (!take.power.basic) ctx.note(`${label}: ${swinger.name} swings ${take.power.name} in place of its basic attack`, 'info');
          // 0.8.353 (T-WARLORD-C): a directed RANGED basic attack provokes from the enemies adjacent to the swinger (RC p.246).
          laySwingBonuses(ctx, swinger, e, env);
          const res = usePowerNow(ctx, swinger, take.power, { free: true, targetIds: [take.c.id], ...grantOf(ctx, actor, swinger, take.power, take.c.id, env), ...(grantedSwingProvokes(take.power) ? {} : { noProvoke: true }), triggeringId: env.triggeringId ?? null, ...(e.pick.hand ? { options: { weapon: e.pick.hand } } : {}), ...nestedUseOpts(ctx, env) });
          if (res.paused && res.nestedOpts) return parkedHere(res.nestedOpts);
          continue;
        }
        if (!power) { ctx.emit({ type: 'NotAutomated', combatantId: swinger.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: no power named ${e.power}`, where }); continue; }
        // 0.8.295 (schema 64): a basic attack GRANTED to a seat ("one ally makes a melee basic attack as a free
        // action") may be swung with a card the seat's own text lets stand in for a basic attack on any occasion
        // (`basicSubstitute.when === 'any'`: Eldritch Strike, Hold Fast, Virtuous Strike). The SWINGER's seat is asked
        // through a `chooseEffect` window whose branches are this effect with the card named; the basic attack is the
        // first branch, so every automatic path — the brain, a timeout, a delve with auto reactions — swings it as
        // before. Only when the list can park (the window holds what follows) and the choice is not already made.
        // 0.8.330 (WsWmnyiuDTrt46rdx9X6 #7): when the printed basic attack cannot be made at all — a druid in
        // beast form, whose weapon basic attack PHB2 p.83 forbids — a card that stands in for it swings instead (Grasping
        // Claws), the charge's rule since 0.8.305. The directed druid used to make no attack and the log said nothing.
        // …and so does an OPPORTUNITY attack a card makes (Sudden Bite: "You use wild shape to change into beast form. You
        // then make the opportunity attack."), with a card the opportunity-attack window would offer in its place (schema 64).
        const basicRefused = (e.power === '$mba' || e.power === '$rba') && !!power.basic
          && !swinger.status.dead && canAct(swinger)
          && !checkPowerUse(ctx, swinger, (e.asRanged || e.withItem || e.onHit?.length) ? grantedSwingView(swinger, power, e, e.withItem ? handHoldingItem(swinger, e.withItem) : null) : power, { free: true, targetIds: targetsFor(), noProvoke: true, autoTarget: true, ...(e.opportunity ? { isOpportunityAttack: true } : {}) }).legal;
        // 0.8.351 (T-WARLORD-B — HZheSSKEqbAGSrVNIHjb, Vengeance is Mine: "You make A BASIC ATTACK against the
        // triggering enemy"): "a basic attack" is melee OR ranged (PHB p.287). The warlord with a bow seven squares from the
        // enemy was told it "cannot make its Melee Basic Attack here … and has no card to swing in its place". The ranged
        // basic attack is made where the melee one cannot reach, and offered beside it where both can (`anyBasicAlt`).
        const anyBasicAlt = e.anyBasic && e.power === '$mba' && !e.opportunity && !e.asRanged && !e.withItem && !e.onHit?.length
          && !swinger.status.dead && canAct(swinger) ? rangedBasicAlternative(ctx, swinger, power, targetsFor()) : null;
        const switchedToRanged = basicRefused && !!anyBasicAlt;
        if (switchedToRanged) {
          ctx.note(`${label}: ${swinger.name} cannot reach with its ${power.name} — it makes its ${anyBasicAlt!.name} (the card says "a basic attack")`, 'info');
          power = anyBasicAlt!;
        } else if (basicRefused) {
          const oaAt = e.opportunity ? (targetsFor()?.[0] ? ctx.maybe(targetsFor()![0]) : null) : null;
          const sub = e.opportunity
            ? (oaAt ? opportunitySubstitutes(ctx, swinger, oaAt).filter(o => !o.augment).map(o => swinger.powers.find(p => p.def.id === o.powerId)?.def).filter((p): p is PowerDef => !!p) : [])
            : grantedBasicSubstitutes(ctx, swinger, e.power === '$mba' ? 'melee' : 'ranged', targetsFor());
          const subDecider = swinger.ownerId ? (ctx.maybe(swinger.ownerId) ?? swinger) : swinger;
          const asksBelow = !e.opportunity && sub.length > 1 && env.chosenOption == null && !!env.pausable && swingers.length === 1
            && isPlayerControlled(subDecider) && !ctx.s.options.autoPlayerReactions;
          if (sub.length && !asksBelow) {
            ctx.note(`${label}: ${swinger.name} cannot make its ${power.name} here — ${sub[0].name} in its place`, 'info');
            power = sub[0];
          } else if (!sub.length) {
            // 0.8.348 D-RUNS: against a NAMED creature the refusal is the answer — the swing used to go ahead after this note
            // (and land on whatever its auto-targeting found), so the log said "cannot" and then showed the attack. With no
            // creature named the swing's own auto-targeting still decides (the legality check cannot pick for it), and
            // nothing is said ahead of it.
            const aim = targetsFor()?.[0];
            if (aim) {
              ctx.note(`${label}: ${swinger.name} cannot make its ${power.name} here against ${ctx.maybe(aim)?.name ?? 'that creature'} and has no card to swing in its place`, 'info');
              continue;
            }
          }
        }
        if ((e.power === '$mba' || e.power === '$rba') && !e.opportunity && swingers.length === 1 && env.chosenOption == null && env.pausable && !!power.basic) {
          const decider = swinger.ownerId ? (ctx.maybe(swinger.ownerId) ?? swinger) : swinger;
          if (isPlayerControlled(decider) && !ctx.s.options.autoPlayerReactions) {
            const subs = grantedBasicSubstitutes(ctx, swinger, e.power === '$mba' ? 'melee' : 'ranged', targetsFor());
            // 0.8.330: a printed basic attack that is refused here is not offered (it was the window's default).
            // 0.8.351: "a basic attack" (`anyBasic`) — the ranged basic attack is a branch too: the first when the melee one
            // was refused (it is the swing now), the last when both reach (the melee one stays the default).
            const branches: Array<{ label: string; then: Effect[] }> = [
              ...(!basicRefused || switchedToRanged ? [{ label: power.name, then: [{ ...e, power: power.id }] }] : []),
              ...subs.map(s => ({ label: s.name, then: [{ ...e, power: s.id }] })),
              ...(anyBasicAlt && !switchedToRanged ? [{ label: anyBasicAlt.name, then: [{ ...e, power: anyBasicAlt.id }] }] : []),
            ];
            if (branches.length > 1) {
              const choose: Effect = { kind: 'choose', who: 'self', then: [], options: branches };
              const id = ctx.nextId('dc');
              const pending: PendingEffect = { effect: choose, actorId: actor.id, targetId: env.targetId ?? null, ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}), ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}), where: env.where ?? 'effect', pausable: true };
              const decision: Decision = { id, kind: 'chooseEffect', forId: decider.id, reason: `${label}: ${swinger.name}'s basic attack — or a card in its place`, options: branches.map((o, i) => ({ key: String(i), label: o.label })), ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending };
              ctx.s.pendingDecisions.push(decision);
              ctx.emit({ type: 'DecisionOpened', decision });
              return { decisionId: id };
            }
          }
        }
        // 0.8.331 (Boltshard Crossbow, Fey Strike Weapon): the granted swing as the item's text makes it — its own hit
        // riders (`onHit`), delivered at range (`asRanged`), with the weapon that item is (`withItem`).
        const itemHand = e.withItem ? handHoldingItem(swinger, e.withItem) : null;
        if (e.onHit?.length || e.asRanged || itemHand) power = grantedSwingView(swinger, power, e, itemHand);
        const times = Math.max(1, e.times ?? 1);
        // 0.8.353 (O-ITEMS2 — Twinned Spell): the power used again is aimed by the seat, the first use's target first.
        if (e.power === '$triggering' && times === 1 && swingers.length === 1 && !swinger.status.dead && canAct(swinger)) {
          const asked = askReuseTarget(ctx, actor, swinger, power, e, env, label, targetsFor());
          if (asked) return { decisionId: asked };
        }
        // 0.8.318 (round 3): a granted free use of a BLAST or a BURST is placed by the swinger's seat, the way an answered
        // area response is (the engine's placement is the window's first option and its timeout) — only where the list
        // can park behind the window; elsewhere the engine places it, as before.
        if (times === 1 && env.pausable && swingers.length === 1 && (power.area.kind === 'closeBlast' || power.area.kind === 'areaBurst')
          && power.area.origin !== 'primaryTarget' && e.power !== '$this' && !e.attackObscurement && !e.coupDeGrace
          && !swinger.status.dead && canAct(swinger) && seatPlacesArea(ctx, swinger)) {
          const anchor = askResponseAnchor(ctx, swinger, power, targetsFor(), env.triggeringId ?? null, !!e.opportunity, label, { noProvoke: true, autoTarget: true });
          if (anchor) return { decisionId: anchor };
        }
        // 0.8.348 (D-WEAPONS, the 0.8.331 owed note): a swing made "as a ranged N attack" (Fey Strike Weapon's encounter
        // power) is a RANGED attack the user makes with its own action, and a ranged attack provokes from adjacent enemies
        // (RC p.290) — it no longer takes the granted swing's `noProvoke`.
        if (!swinger.status.dead && canAct(swinger)) laySwingBonuses(ctx, swinger, e, env);
        for (let i = 0; i < times; i++) {
          if (swinger.status.dead || !canAct(swinger)) break;
          const targetIds = targetsFor();
          // 0.8.318 (Specter of Doubt): a stage measured from the primary target is made from the creature whose failed
          // save offered it (the triggering creature).
          const fromPrimary = power.area.kind !== 'personal' && power.area.kind !== 'wall' && power.area.origin === 'primaryTarget' && env.triggeringId
            ? { primaryTargetId: env.triggeringId } : {};
          // 0.8.353 (T-WARLORD-C): a granted RANGED or AREA swing provokes from the enemies adjacent to the swinger (RC p.246) —
          // Vengeance is Mine's bow, a directed ranged basic attack; a melee or close one still provokes nothing.
          const res = usePowerNow(ctx, swinger, power, { free: true, targetIds, ...fromPrimary, ...grantOf(ctx, actor, swinger, power, targetIds?.[0] ?? null, env), ...(!e.attackObscurement && !e.asRanged && !grantedSwingProvokes(power) ? { noProvoke: true } : {}), triggeringId: env.triggeringId ?? null, autoTarget: true, ...(e.attackObscurement ? { attackObscurement: e.attackObscurement } : {}), ...(e.power === '$this' ? { repeat: true } : {}), ...(e.chainPick ? { attackOnly: true, prepaid: true } : {}), ...(e.opportunity ? { isOpportunityAttack: true } : {}), ...(e.coupDeGrace || itemHand ? { options: { ...(e.coupDeGrace ? { coupDeGrace: true } : {}), ...(itemHand ? { weapon: itemHand } : {}) } } : {}), ...nestedUseOpts(ctx, env) });
          // 0.8.342 (nested attacks pausable): this swing parked on a seat's window — the swings the card still owes wait
          // for it, made with the same card (a `$atWill` or stand-in pick is not asked again).
          if (res.paused && res.nestedOpts) {
            const left = times - i - 1;
            const pin = e.power !== '$this' && resolveUsePower(swinger, power.id)?.id === power.id;
            // The swings still owed by this swinger carry nothing more: its one-use bonuses were laid before the first.
            return parkedHere(res.nestedOpts, left > 0 ? [{ ...e, carries: undefined, swingerIds: [swinger.id], times: left, ...(pin ? { power: power.id } : {}) }] : []);
          }
          if (!res.ok) break;
        }
      }
      return null;
    }
    case 'modifier': {
      // SC2 (schema 17): "while they are adjacent to you" — the granting creature is this actor, fixed now.
      const bindSource = (p: Predicate): Predicate => p.kind === 'self.adjacentToSource' ? { kind: 'self.adjacentToId', id: actor.id }
        : p.kind === 'and' ? { kind: 'and', all: p.all.map(bindSource) } : p.kind === 'or' ? { kind: 'or', any: p.any.map(bindSource) } : p.kind === 'not' ? { kind: 'not', p: bindSource(p.p) } : p;
      const mod = { ...e.modifier, stackingKey:e.modifier.stackingKey??(e.modifier.source || label), source: e.modifier.source || label, predicate: bindSource(e.modifier.predicate ?? { kind: 'always' as const }) };
      // 0.8.330 (Twisted Eye): "the number of YOUR allies adjacent to it" — the allies of this actor, fixed now.
      if (mod.per === 'sourceAllies') mod.perOf = actor.id;
      // 0.8.331 (Tactical Assault): "equal to your Intelligence modifier" is the applier's, fixed when the bonus lands.
      if (e.ability) mod.value += abilityMod(actor.abilities[e.ability]);
      // SC2 (schema 17): an attacker-side scope on one creature ("against the enemy that damaged the target", "against the
      // target") resolves to the condition's `vsId` the way a defense bonus's does.
      // 0.8.317 (E1 fix round): so does a cover or concealment waiver scoped to one creature (Pursuit of the Hunter).
      const vs = mod.applies === 'attack' || mod.applies === 'damage' || mod.applies === 'defense' || mod.applies === 'save' || mod.applies === 'ignoreCover' || mod.applies === 'ignoreConcealment' || mod.applies === 'rollTwice' ? resolveScope(mod.against ? { against: mod.against } : undefined, env) : undefined;
      // 0.8.358: a swing's own bonus lands on the creature about to swing (`usePower.carries`).
      const carriedTo = e.swingBonus && env.swingerId ? ctx.maybe(env.swingerId) : null;
      for (const target of (carriedTo ? [carriedTo] : resolveWho(ctx, e.who ?? 'self', env))) {
        addCondition(ctx, target, 'modifier', e.duration, { sourceId: actor.id, sourceLabel: `${mod.value >= 0 ? '+' : ''}${mod.value} ${mod.applies}${mod.skill ? ` (${mod.skill})` : ''}: ${label}`, data: { modifiers: [mod], value: mod.value, ...(e.oneUse ? { oneUse: true } : {}), ...(vs?.vsId ? { vsId: vs.vsId } : {}) }, attackId: env.attackId });
      }
      return null;
    }
    case 'save': {
      let targets=resolveWho(ctx,e.who??'target',env);
      // 0.8.357 (found on Track G, G-f — Divine Resistance: "Trigger: An attack applies an effect to you that a save can
      // end. Effect: Make a saving throw against the triggering effect."): a save with no subject, in an answer to an
      // effect landing on the user, is the USER's save against that effect. A trigger's "target" is the creature the
      // event came from, so the save had been handed to the attacker ("has no effect a save can end") and the power spent.
      if((e.who??'target')==='target'&&env.where==='trigger'&&env.effectId&&actor.conditions.some(x=>x.id===env.effectId)&&!targets.some(t=>t.conditions.some(x=>x.id===env.effectId)))targets=[actor];
      for (const target of targets) {
        let saveEnds = target.conditions.filter(x => x.duration.kind === 'saveEnds');
        // 0.8.365 (lane Z2): a save the zone grants against some effects only — "against ongoing fire damage", "against
        // being slowed or immobilized", "against effects from traps" — and "a saving throw against EACH such effect".
        if (e.conditions?.length || e.ongoingType || e.sourceObject) saveEnds = saveEnds.filter(x => zoneSaveFits1206(ctx, e, x));
        // 0.8.365 (lane Z3): a save against named effects whatever their clock (`anyEnds`) — "a saving throw against a
        // dominating or stunning effect" ends one that lasts until the end of the dominator's next turn too.
        if (e.anyEnds) {
          const others = target.conditions.filter(x => x.duration.kind !== 'saveEnds' && zoneSaveFits1206(ctx, e, x));
          if (!saveEnds.length && !others.length) { ctx.note(`${target.name} has no effect this saving throw is against`, 'info'); continue; }
          for (const inst of (e.each ? others : saveEnds.length ? [] : others.slice(0, 1))) zoneSaveAnyEnds1206(ctx, target, inst, e.bonus ?? 0);
          if (!saveEnds.length) continue;
        }
        if (e.each && saveEnds.length) {
          for (const inst of saveEnds) if (target.conditions.some(y => y.id === inst.id)) rollSave(ctx, target, inst.id, e.bonus ?? 0);
          continue;
        }
        const pick = (e.against !== 'any' && env.effectId && saveEnds.find(x => x.id === env.effectId)) || saveEnds[0];
        if (!pick) { ctx.note(`${target.name} has no effect a save can end`, 'info'); continue; }
        const seenGroups=new Set<string>();
        const unique=saveEnds.filter(inst=>{const group=inst.duration.kind==='saveEnds'?inst.duration.saveGroupId:undefined;if(!group)return true;if(seenGroups.has(group))return false;seenGroups.add(group);return true;});
        const specific=e.against!=='any'&&env.effectId&&saveEnds.some(x=>x.id===env.effectId);
        if(!specific&&unique.length>1&&targets.length===1&&env.pausable&&!ctx.s.options.autoPlayerReactions&&isPlayerControlled(target)){
          const id=ctx.nextId('dc');
          const decision:Decision={id,kind:'savePrompt',forId:target.id,effectId:pick.id,defaultChoice:'roll',bonus:e.bonus??0,
            candidates:unique.map(inst=>{const group=inst.duration.kind==='saveEnds'?inst.duration.saveGroupId:undefined;const members=group?saveEnds.filter(x=>x.duration.kind==='saveEnds'&&x.duration.saveGroupId===group):[inst];return {effectId:inst.id,label:members.map(x=>x.kind==='ongoing'?`Ongoing ${x.data?.amount??0} ${x.data?.damageType??'damage'}`:CONDITION_LABELS[x.kind]).join(', ')+(inst.sourceLabel?` (${inst.sourceLabel})`:'')};}),
            pending:{effect:e,actorId:env.actorId,targetId:env.targetId,attackId:env.attackId,powerId:env.powerId,powerName:env.powerName,label:env.label,where:env.where,rest:[],continuation:{pausable:true,power:env.power,keywords:[...(env.power?.keywords??env.keywords??[])],triggeringId:env.triggeringId,triggeringAllyId:env.triggeringAllyId,attackVs:env.attackVs,triggeringDamage:env.triggeringDamage,effectId:env.effectId}}};
          ctx.s.pendingDecisions.push(decision);ctx.emit({type:'DecisionOpened',decision});return {decisionId:id};
        }
        const saved = rollSave(ctx, target, pick.id, e.bonus ?? 0);
        // 0.8.353 (O-GRAMMAR-E item 8 — Sanctified Touch): a save another creature granted.
        if (target.id !== actor.id) fireGrantedSave(ctx, target, actor, label);
        // 0.8.353 (O-LEADERS2 — Implacable Mettle: "If the target of divine mettle fails the granted saving throw"): the
        // granter's own event, after the save has failed and settled (`TriggerPayload.grantedSaveOf`).
        if (!saved && !ctx.s.suspended && env.powerName && target.conditions.some(x => x.id === pick.id)) {
          fireTriggers(ctx, { when: 'saveFailed', subjectId: actor.id, otherId: target.id, grantedSaveOf: env.powerName, phase: 'reaction' });
        }
      }
      return null;
    }
    case 'rerollInitiative': {
      // 0.8.351 (O-REROLL-B — `engine/checkReroll.ts`): the initiative die again, before the fight's first turn.
      // 0.8.353 (O-LEADERS2): a seat's late answer to the initiative roll may still reroll it (`lateInitiativeAnswer`).
      if ((ctx.s.turnIndex >= 0 || ctx.s.round > 1) && !ctx.s.lateInitiativeAnswer) { ctx.note(`${label}: the fight has begun — no initiative roll to reroll`, 'info'); return null; }
      let who = resolveWho(ctx, e.who ?? 'self', env);
      if (e.within != null && e.who === 'eachAllyInArea' && !env.areaCells) who = ctx.living().filter(c => c.id !== actor.id && c.side === actor.side && distanceBetween(c, actor) <= e.within!);
      if (e.oneAllyWithin != null) {
        const natOf = (c: Combatant): number => (ctx.s.initiative[c.id] ?? 0) - initiativeBonusOf(ctx, c, true);
        const allies = ctx.living().filter(c => c.id !== actor.id && c.side === actor.side && ctx.s.order.includes(c.id) && distanceBetween(c, actor) <= e.oneAllyWithin!);
        who = allies.sort((a, b) => natOf(a) - natOf(b)).slice(0, 1);
      }
      let moved = false;
      for (const c of who) {
        if (ctx.s.initiative[c.id] == null) continue;
        const bonus = initiativeBonusOf(ctx, c, true);
        const before = ctx.s.initiative[c.id] - bonus;
        // 0.8.353 (O-LEADERS2 — Staff of the Discerning Watcher): "can take 10" — a 10 for a lower die, nothing rolled.
        if (e.keep === 'take10') {
          if (before >= 10) continue;
          ctx.s.initiative[c.id] = 10 + bonus;
          ctx.emit({ type: 'InitiativeRolled', combatantId: c.id, value: 10 + bonus, natural: 10, bonus });
          ctx.note(`${label}: ${c.name} takes 10 on initiative (${before} → 10) — ${10 + bonus}`, 'info');
          moved = true;
          continue;
        }
        if (!takesInitiativeReroll(e.keep, before)) continue;
        const second = ctx.die(20);
        const kept = e.keep === 'higher' ? Math.max(before, second) : second;
        const value = kept + bonus + (kept === second ? (e.bonus ?? 0) : 0);
        ctx.emit({ type: 'RollMade', kind: 'initiative', combatantId: c.id, expr: `1d20${bonus >= 0 ? '+' : ''}${bonus}`, breakdown: [{ label: 'd20 (reroll)', value: second, type: 'dice' }, { label: 'initiative', value: bonus, type: 'flat' }], natural: second, value: second + bonus, label: `initiative — reroll: ${label}`, dice: [second] });
        ctx.s.initiative[c.id] = value;
        ctx.emit({ type: 'InitiativeRolled', combatantId: c.id, value, natural: kept, bonus });
        ctx.note(`${label}: ${c.name}'s initiative rerolled ${before} → ${second}${e.keep === 'higher' ? ` (keeps ${kept})` : ''} — ${value}`, 'info');
        moved = true;
      }
      if (moved && !ctx.s.lateInitiativeAnswer) resortOrder(ctx);
      return null;
    }
    case 'keepRerollUse': return null;
    case 'rerollAttack': case 'rollTwice': case 'rerollSave': case 'autoSave': case 'rerollDamage': case 'rerollCheck': {
      // 0.8.351 (O-REROLL-B): a power's own Hit-line dice reroll ("You can reroll each damage die once …" — Sure Shot) is
      // read by the attack's hit window (`attack.ts ownHitDamageRerolls`) before this list runs; nothing to say here.
      if (e.kind === 'rerollDamage' && env.attackId) return null;
      // Only meaningful as a trigger's interrupt (triggers.ts reads it off
      // `then.effects` before applying them); elsewhere it has nothing to reroll.
      // 0.8.330: the saving-throw answers too (`failedSaveWindow` reads them).
      ctx.note(`${label}: ${e.kind === 'autoSave' ? 'no failed saving throw to answer here' : 'nothing to reroll here'}`, 'info');
      return null;
    }
    case 'afterTriggeringAttack': {
      // 0.8.315: the wrapper an interrupt's "After the attack is resolved, …" clause compiles to. `executeTrigger`
      // lifts it off the response and parks it on the triggering attack; reaching here means there was no
      // triggering attack to wait for (the card was used outside its window, or a replay of an older setup),
      // so the clause runs where it stands rather than being dropped.
      // Review round: a printed "you can" is not offered on this path — there is no attack for a window to
      // hang off — so the clause is TAKEN, and the log says so rather than letting it look like a free rider.
      if (e.optional) ctx.note(`${e.label ?? label}: ${e.text ?? 'the optional clause'} — taken automatically (there is no triggering attack to wait for)`, 'info');
      return applyEffects(ctx, e.then, env);
    }
    case 'becomeTarget': {
      // 0.8.314 (Guardian's Counter): an interrupt payload, read off `then.effects` by `triggers.ts` before
      // they are applied. Reaching here means the sentence was printed outside an interrupt window.
      ctx.note(`${label}: there is no attack in flight to become the target of`, 'info');
      return null;
    }
    // 0.8.331: the same for a re-aim at another creature (lifted onto `interruptEffect: 'redirect'` by the compiler).
    case 'redirectAttack': {
      ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: there is no attack in flight to re-aim — do it by hand`, where });
      return null;
    }
    case 'reduceDamage': {
      ctx.note(`${label}: no damage to reduce here`, 'info');
      return null;
    }
    case 'defenseFloor': {
      // "gain a Fortitude defense of 25 against a single attack": raised TO the
      // value, never lowered — a defense bonus of the difference.
      for (const target of resolveWho(ctx, e.who ?? 'self', env)) {
        const current = defenseWithTerms(target, e.which, [], { attackerId: env.triggeringId ?? null }).value;
        const delta = e.value - current;
        if (delta <= 0) { ctx.note(`${label}: ${target.name}'s ${e.which.toUpperCase()} is already ${current}`, 'info'); continue; }
        addCondition(ctx, target, 'defenseBonus', e.duration, { sourceId: actor.id, sourceLabel: `${label} (${e.which.toUpperCase()} ${e.value})`, data: { value: delta, which: [e.which], bonusType: 'untyped' }, attackId: env.attackId });
      }
      return null;
    }
    case 'echoDamage': {
      // 0.8.353 (O-GRAMMAR-E item 3 — Shade Twin): half of it, and the roll that may end the effect (`echoEndRoll`).
      const amount = e.half ? Math.floor((env.triggeringDamage ?? 0) / 2) : env.triggeringDamage ?? 0;
      if (amount <= 0) { ctx.note(`${label}: the triggering attack dealt no damage to echo`, 'info'); return null; }
      for (const target of resolveWho(ctx, e.who ?? 'target', env)) {
        const dealt = applyDamage(ctx, target, { amount, types: e.type ?? [], sourceId: actor.id, attackId: env.attackId, label, attackKind: null, auto: true, skipWeakened: true });
        if (e.endRoll && dealt.dealt > 0) echoEndRoll(ctx, actor, e.endRoll, label);
      }
      return null;
    }
    case 'suppressTrait': {
      for (const target of resolveWho(ctx, e.who ?? 'target', env)) addCondition(ctx, target, 'suppressed', e.duration, { sourceId: actor.id, sourceLabel: `${label}: loses ${e.trait}`, data: { trait: e.trait }, attackId: env.attackId });
      return null;
    }
    case 'proneGuard': {
      // 0.8.353 (O-FLIGHT-C): the seat's answer about its fall guard against an attack's prone (engine/fallWindow1106.ts).
      const c = ctx.maybe(e.combatantId);
      if (c && !c.status.dead && !c.status.removed) answerProneGuard(ctx, c, e);
      return null;
    }
    case 'fallLanding': {
      // 0.8.353 (O-FLIGHT-C): the seat answered its fall's window (engine/fallWindow1106.ts, falling.ts `settleLanding`).
      const faller = ctx.maybe(e.landing.combatantId);
      if (faller && !faller.status.removed) settleLanding(ctx, faller, e.landing, { hop: !!e.hop, acrobatics: !!e.acrobatics, guard: !!e.guard });
      return null;
    }
    case 'dyingState': {
      // 0.8.348 (D-TRAITS, Unnatural Vitality): the seat chose to fall unconscious after all.
      consciousDyingFalls(ctx, actor, 'chose');
      return null;
    }
    case 'allySurgeAsk': return applyAllySurgeAsk(ctx, actor, e, env);
    case 'bloodIsLife': {
      // 0.8.351 (O-TRAITS): the ally's answer to Blood Is Life's short-rest gift (engine/bloodIsLife.ts).
      bloodIsLifeAnswer(ctx, actor, e);
      return null;
    }
    case 'stabilize': {
      // 0.8.351 (T-RULES): "the subject stops making death saving throws until it takes damage" — what a Heal
      // check buys (First Aid), laid by a power or an item that says so, or by hand from the playable-notes floor. No check:
      // the line that grants it is the check. A creature that is not dying is noted and left alone.
      for (const target of resolveWho(ctx, e.who ?? 'target', env)) stabilizeDying(ctx, target, actor.kind === 'object' || actor.id === target.id ? null : actor.id);
      return null;
    }
    case 'custom': {
      ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: e.text, where });
      return null;
    }
    case 'grantTrigger': {
      // S1: the trigger rides a condition; triggers.ts `allTriggers` offers it
      // like a feature's until the condition ends (an elixir's encounter interrupt).
      // S6: "If the target moves on its next turn, …" — the trigger is the actor's but fires for the target's event only;
      // the grammar's symbolic `onlySubject` becomes the target's id here (with no target it is dropped, so the
      // trigger never fires for nobody in particular: fail loud in the log).
      let trigger = e.trigger;
      // Lane E1 (PrcVm57Y — Oath of Enmity; Blade Guide): "you regain the use of THIS power" in the body of a granted
      // trigger is the card that granted it. The body runs later, from the trigger, with no power of its own in hand, so
      // the card is named now ("no spent power matches" had been the answer to every drop rider's refund).
      if (env.powerId) trigger = bindThisPowerInBody(trigger, env.powerId);
      // 0.8.351 (O-GRAMMAR-C item 4, Seed of Chaos): "until the end of your next turn" in the response is the granter's clock.
      if (e.granterClock) trigger = bindGranterClock(trigger, actor.id);
      // 0.8.351 (O-CONJ-A — Fire Hawk): "you can use the <card> against the target" — the named card's own trigger.
      if (e.fromCard) {
        const got = fromCardTrigger(actor, e);
        if ('why' in got) { ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: ${got.why}`, where }); return null; }
        trigger = got.trigger;
      }
      // 0.8.318 (owed round, Harmonious Thunder): a LINK between the use's two targets — "the first time either one of
      // the targets takes damage during a turn, the other target takes thunder damage …". One trigger per direction (the
      // event is one target's, the answer lands on the other: `bodyTargetId`), both under one receipt key so "the first
      // time … during a turn" is the pair's once, on the pair's `standing` clock (the encounter's end, or either target
      // dropping to 0 hit points). With fewer than two targets standing there is no other target: nothing is linked.
      if (trigger.filter?.onlySubject === 'eitherTarget') {
        const up = (id: CombatantId): boolean => { const c = ctx.maybe(id); return !!c && !c.status.dead && !c.status.removed && c.hp > 0; };
        const ids = [...new Set(env.powerTargetIds ?? (env.targetId ? [env.targetId] : []))].filter(up);
        if (ids.length !== 2) { ctx.note(`${label}: ${ids.length < 2 ? 'no second target standing' : 'more than two targets'} — nothing is linked`, 'info'); return null; }
        const { onlySubject: _drop, ...filter } = trigger.filter;
        const { bodyTarget: _body, ...base } = trigger;
        const key = `${trigger.feature ?? trigger.label}#link:${ctx.s.round}:${env.attackId ?? env.powerId ?? ''}`;
        for (const [a, b] of [[ids[0], ids[1]], [ids[1], ids[0]]] as const) {
          const linked: TriggerDef = { ...base, feature: key, bodyTargetId: b, filter: { ...filter, subjectId: a, standingIds: [a, b] } };
          for (const holder of resolveWho(ctx, e.who ?? 'self', env)) {
            addCondition(ctx, holder, 'custom', { kind: 'while', state: 'standing', subjectId: a, pairId: b }, { sourceId: actor.id, sourceLabel: `${label}: ${trigger.label}`, data: { trigger: linked, text: trigger.label }, attackId: env.attackId });
          }
        }
        return null;
      }
      // 0.8.342 (Cruel Cut Style's Furious Smash — "If your ally hits with the attack this exploit provides"): the ally the
      // named power's benefit went to — the ally of the granter carrying the newest effect that power laid this round (the
      // power bonus Furious Smash gives the chosen ally). The grant watches THAT ally's hit; its "eotnt" clock is that
      // ally's ("before the end of his or her next turn"). No such ally (the benefit was declined or never landed): nothing
      // to watch, said in the log.
      let beneficiaryClock: Duration | null = null;
      if (trigger.filter?.onlySubject === 'attackBeneficiary') {
        const { onlySubject: _drop, beneficiaryOf, ...rest } = trigger.filter;
        const of = (beneficiaryOf ?? '').toLowerCase();
        const idNum = (id: string): number => parseInt(id.split('-').pop() ?? '0', 36) || 0;
        let best: { c: Combatant; n: number } | null = null;
        for (const c of Object.values(ctx.s.combatants)) {
          if (c.id === actor.id || c.side !== actor.side || c.status.dead || c.status.removed) continue;
          for (const inst of c.conditions) {
            const src = (inst.sourceLabel ?? '').toLowerCase();
            if (inst.sourceId !== actor.id || inst.appliedRound !== ctx.s.round || !of || !(src === of || src.endsWith(`: ${of}`))) continue;
            const n = idNum(inst.id);
            if (!best || n > best.n) best = { c, n };
          }
        }
        if (!best) { ctx.note(`${label}: no ally took ${beneficiaryOf ?? 'the power'}'s benefit — nothing to watch`, 'info'); return null; }
        trigger = { ...trigger, filter: { ...rest, subjectId: best.c.id } };
        if (e.duration === 'eotnt') beneficiaryClock = { kind: 'untilEndOfTargetNextTurn', targetId: best.c.id };
      }
      if (trigger.filter?.onlySubject === 'target') {
        const { onlySubject: _drop, ...rest } = trigger.filter;
        if (!env.targetId) { ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: a trigger about the target with no target`, where }); return null; }
        trigger = { ...trigger, filter: { ...rest, subjectId: env.targetId } };
      }
      // pass69 (the future-conditional subject): "the next ally who hits IT" — the trigger is about an ALLY's
      // own attack (`allyHits` carries the ally as subject, the creature it hit as other), and what binds it to
      // this card is the COUNTERPART, not the subject. Same fail-loud rule as `onlySubject`: with no target
      // there is nobody for "it" to name, so the trigger is reported rather than granted against everybody.
      if (trigger.filter?.onlyOther === 'target') {
        const { onlyOther: _drop, ...rest } = trigger.filter;
        if (!env.targetId) { ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: a trigger about a later hit on the target, with no target`, where }); return null; }
        trigger = { ...trigger, filter: { ...rest, otherId: env.targetId } };
      }
      // Coverage batch 3b (retaliation heads): "whenever THE TARGET hits you" — the attacker must be this power's target;
      // "an enemy OTHER THAN THE TARGET" must not be. With no target the first names nobody (reported, not granted) and
      // the second excepts nobody.
      if (trigger.filter?.onlyActor === 'target' || trigger.filter?.exceptActor === 'target') {
        const { onlyActor, exceptActor: _x, ...rest } = trigger.filter;
        if (onlyActor && !env.targetId) { ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: a trigger about the target's attack, with no target`, where }); return null; }
        trigger = { ...trigger, filter: { ...rest, ...(env.targetId ? (onlyActor ? { actorId: env.targetId } : { notActorId: env.targetId }) : {}) } };
      }
      // 0.8.317 (E1, Compelling Blade): the body's "the target" is THIS power's target — bound now, while the power
      // still has one. With none, the body keeps the trigger's own counterpart, which is what it always used.
      if (trigger.bodyTarget === 'powerTarget') {
        const { bodyTarget: _drop, ...rest } = trigger;
        trigger = env.targetId ? { ...rest, bodyTargetId: env.targetId } : rest;
      }
      // 0.8.317 (E1): "the first time …" is once for THIS grant — the budget is keyed on the grant (the round and the
      // use that granted it), so a later use of the same card grants a fresh one.
      if (trigger.filter?.oncePerGrant) {
        const { oncePerGrant: _drop, ...rest } = trigger.filter;
        trigger = { ...trigger, feature: `${trigger.feature ?? trigger.label}#${ctx.s.round}:${env.attackId ?? env.powerId ?? ''}`, filter: { ...rest, oncePerEncounter: true } };
      }
      // Coverage batch 1: a repeat the user holds for as long as the TARGET is affected by the labelled effect this line
      // put on it ("… (save ends)") — the clock is the target's state, tied to this user, and the grant is keyed to that
      // target (two targets of one use, or two uses, are two repeats). With no target there is nothing to hold it to.
      let duration: Duration | DurationShorthand = beneficiaryClock ?? e.duration;
      if (typeof duration === 'object' && duration.kind === 'while' && !('subjectId' in duration) && duration.who === 'target') {
        if (!env.targetId) { ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: a repeat held to the target's effect, with no target`, where }); return null; }
        duration = { kind: 'while', state: duration.state, subjectId: env.targetId, byId: actor.id, ...(duration.label ? { label: duration.label } : {}) };
        trigger = { ...trigger, feature: `${trigger.feature ?? trigger.label}@${env.targetId}` };
      }
      for (const target of resolveWho(ctx, e.who ?? 'self', env)) {
        // 0.8.351 (O-REROLL-A): a grant with a spend rule carries its state, and its trigger names the condition it rides
        // (`grantId`), so an answer spends THIS grant (`engine/grantedTriggers.ts`). Each holder gets its own grant and
        // its own receipt key ("each ally … can reroll one attack roll": one each).
        const grant = e.grant ? grantStateOf(e.grant, actor.id) : undefined;
        const id = addCondition(ctx, target, 'custom', duration, { sourceId: actor.id, sourceLabel: `${label}: ${trigger.label}`, data: { trigger, text: trigger.label, ...(grant ? { grant } : {}) }, attackId: env.attackId });
        const inst = grant && id ? target.conditions.find(c => c.id === id) : undefined;
        if (inst?.data) inst.data.trigger = { ...trigger, grantId: inst.id, feature: `${trigger.feature ?? trigger.label}#grant:${inst.id}` };
      }
      return null;
    }
    case 'passThroughEnemies': {
      // Schema 61 (Thunder Hooves Rage): the budget rides a condition on the mover; the move planner counts the
      // distinct enemies crossed this turn against `perTurn`, and each crossing fires `movedThroughEnemy`.
      for (const target of resolveWho(ctx, e.who ?? 'self', env)) {
        addCondition(ctx, target, 'passThroughEnemies', e.duration, { sourceId: actor.id, sourceLabel: label, data: { perTurn: e.perTurn }, attackId: env.attackId });
      }
      return null;
    }
    default: {
      // S3: an Effect kind the dispatcher does not answer fails loud instead of doing nothing at all.
      const unhandled = e as { kind: string };
      ctx.emit({ type: 'NotAutomated', combatantId: actor.id, ...(env.powerId ? { powerId: env.powerId } : {}), text: `${label}: the engine has no rule for a "${unhandled.kind}" effect`, where });
      return null;
    }
  }
}

/** S3 (damage.perTargetScaling): how many times a `per` expression counts. An `of` the engine cannot count
 *  yields 1 (the expression once) rather than nothing, and says so in the log. */
export function perCount(ctx: Ctx, actor: Combatant, per: NonNullable<DamageSpec['per']>, target: Combatant | null, hitCount = 1): number {
  const living = ctx.living().filter(c => c.kind !== 'object' && c.id !== actor.id);
  const within = per.within ?? 1;
  let n: number;
  switch (per.of) {
    case 'enemyAdjacentToSelf': n = living.filter(c => c.side !== actor.side && adjacent(c, actor)).length; break;
    case 'allyAdjacentToSelf': n = living.filter(c => c.side === actor.side && adjacent(c, actor)).length; break;
    case 'enemyAdjacentToTarget': n = target ? living.filter(c => c.id !== target.id && c.side !== actor.side && adjacent(c, target)).length : 0; break;
    case 'allyAdjacentToTarget': n = target ? living.filter(c => c.id !== target.id && c.side === actor.side && adjacent(c, target)).length : 0; break;
    case 'allyWithin': n = living.filter(c => c.side === actor.side && distanceBetween(c, actor) <= within).length; break;
    case 'enemyWithin': n = living.filter(c => c.side !== actor.side && distanceBetween(c, actor) <= within).length; break;
    case 'targetHit': n = hitCount; break;
    case 'squaresMoved': n = actor.history.squaresMovedThisTurn; break;
    default: n = 1;
  }
  return per.max != null ? Math.min(n, per.max) : n;
}

/** S3 (damage.weaponDieOrCrit): the brutal value in force for this wielder — the weapon's own brutal and any
 *  `damageDieMin` modifier ("you can reroll any damage die that has a result of 1 or 2"), highest wins. */
export function effectiveBrutal(ctx: Ctx, actor: Combatant, weapon: Combatant['weapon']): number | undefined {
  let best = weapon?.brutal ?? 0;
  if ([...actor.modifiers, ...conditionModifiers(actor)].some(m => m.applies === 'damageDieMin')) {
    const ec: EvalContext = { state: ctx.s, terrain: ctx.terrain(), attacker: actor, target: null, power: null, attackKind: null, weapon: weapon ?? null, charging: false, isOpportunityAttack: false, ca: false, flanking: false };
    best = Math.max(best, evaluateModifiers('damageDieMin', ec, undefined).terms.reduce((m, t) => Math.max(m, t.value), 0));
  }
  return best > 0 ? best : undefined;
}

/** 0.8.353 (O-GEAR2): the brutal value an EMPTY hand's weapon dice roll under — the setup's `unarmedBrutal` ("Your unarmed
 *  attack gains the brutal 1 property") beside any `damageDieMin` modifier, highest wins. Without it: as before. */
export function unarmedBrutal(ctx: Ctx, actor: Combatant): number | undefined {
  const own = actor.unarmedBrutal ?? 0;
  const mod = effectiveBrutal(ctx, actor, null) ?? 0;
  const best = Math.max(own, mod);
  return best > 0 ? best : undefined;
}

/** Resolve a DamageSpec into a rolled amount (with its RollMade event). */
export function damageAmount(ctx: Ctx, actor: Combatant, spec: DamageSpec, label: string, attackId?: string, opts: { maximize?: boolean; weapon?: Combatant['weapon']; target?: Combatant | null; hitCount?: number } = {}): number {
  const parts: string[] = [];
  // 0.8.308 (Whirling Step / Whirling Lunge): "1[W] damage (OFF-HAND WEAPON)" names the hand the
  // dice and the enhancement come from. A shield in the off hand is not a weapon, and neither is an empty hand:
  // either way the expression falls back to the hand that IS holding something rather than vanishing.
  const weaponFor = (hand: 'main' | 'offHand' | undefined): Combatant['weapon'] => {
    const handed = hand === 'offHand' ? (actor.offHand && !actor.offHand.shield ? actor.offHand : null)
      : hand === 'main' ? actor.weapon : null;
    return handed ?? opts.weapon ?? actor.weapon;
  };
  const weapon = weaponFor(spec.hand);
  // 0.8.309 (the 0.8.308 residual): a hand mark can sit on ONE TERM of an expression — "2[W] + 1[W] (off-hand
  // weapon) + Strength modifier damage". Each term rolls its own weapon's die and pays its own enhancement; an
  // unmarked term is the main hand's, which is what a card with one term has always rolled. With no `weaponTerms`
  // the whole multiplier is one term, so the expression, the roll order and the dice drawn are byte-identical.
  const terms: Array<{ count: number; hand?: 'main' | 'offHand' }> = spec.weaponTerms?.length
    ? spec.weaponTerms
    : (spec.weaponDice && spec.weaponDice > 0 ? [{ count: spec.weaponDice, ...(spec.hand ? { hand: spec.hand } : {}) }] : []);
  let flat = spec.flat ?? 0;
  /** `literal` (0.8.323): the head of a sheet-resolved expression (`DamageSpec.weaponHead`) — the weapon's own dice,
   *  rolled under its brutal rule, whose enhancement the sheet has already folded into the flat. */
  const weaponParts: Array<{ expr: string; weapon: Combatant['weapon']; literal?: boolean }> = [];
  for (const term of terms) {
    if (term.count <= 0) continue;
    const w = spec.weaponTerms?.length ? weaponFor(term.hand) : weapon;
    // 0.8.318: no weapon in the hand — the seat's unarmed die (1d4); a setup without one keeps the old 1d8 guess.
    const die = w?.dieExpr ?? actor.unarmedDie ?? '1d8';
    const p = die.match(/^(\d*)d(\d+)$/i);
    // Appendix D #22: a damage-die modifier (Rogue Weapon Talent's shuriken
    // d6) replaces the die size when its predicate holds.
    let sides = p ? p[2] : null;
    if (p && actor.modifiers.some(m => m.applies === 'damageDie')) {
      const ec: EvalContext = { state: ctx.s, terrain: ctx.terrain(), attacker: actor, target: null, power: null, attackKind: null, weapon: w ?? null, charging: false, isOpportunityAttack: false, ca: false, flanking: false };
      const best = evaluateModifiers('damageDie', ec, undefined).terms.reduce((m, t) => Math.max(m, t.value), 0);
      if (best > parseInt(p[2], 10)) sides = String(best);
    }
    const expr = p ? `${(parseInt(p[1] || '1', 10)) * term.count}d${sides}` : die;
    weaponParts.push({ expr, weapon: w });
    parts.push(expr);
  }
  // RC p.276: one attack, one damage roll, one enhancement bonus — the weapon the ATTACK was made with, which is
  // the expression's first term (Blood-Spattered Frenzy's attack line says "(main weapon)" in as many words).
  // The off-hand TERM rolls the off-hand DIE; it does not add a second enhancement bonus.
  if (weaponParts.length && !weaponParts[0].literal && weaponParts[0].weapon?.enhancement) flat += weaponParts[0].weapon.enhancement;
  // 0.8.323 (ql0wzQuqhevkvbTuZEGh): a sheet-resolved expression whose head IS the weapon's dice ("2d6+4" on a
  // 1[W] card). The head rolls as a weapon part, under the wielded weapon's brutal rule (RC p.269), and the rest of the
  // expression stays the flat (or the rider dice) it always was: the same string, the same dice in the same order, one
  // difference — a 1 (or 2) on a brutal weapon's die is rerolled, which the whole-expression roll never did.
  let literalDice = spec.dice;
  if (spec.weaponHead && literalDice && weaponParts.length === 0) {
    const m = /^\s*(\d+d\d+)\s*(.*)$/i.exec(literalDice);
    if (m) {
      weaponParts.push({ expr: m[1], weapon, literal: true });
      parts.push(m[1]);
      const rest = m[2].replace(/\s+/g, '');
      const flatOnly = /^(?:[+-]\d+)+$/.test(rest);
      if (flatOnly) flat += rest.split(/(?=[+-])/).reduce((s, t) => s + parseInt(t, 10), 0);
      // A rider die after the head ("2d6+1d6+4") stays the tail expression it always was.
      literalDice = flatOnly || !rest ? '' : rest.replace(/^\+/, '');
    }
  }
  // 0.8.317 (E1): "N[B]" — the ROLLER's own damage die, which for a beast companion is its seated basic attack's.
  if (spec.beastDice) {
    // 0.8.317 (E1 fix round): the beast's own die (`beastBasicAttack`, the one reading the stage's roll uses). A beast
    // with no die on the board never reaches here — its stage is left to the table — and nothing is guessed if one
    // somehow does: the [B] term rolls nothing and the log says so.
    const die = beastBasicAttack(actor)?.die ?? null;
    if (die) parts.push(`${die.count * spec.beastDice}d${die.sides}`);
    else ctx.emit({ type: 'NotAutomated', combatantId: actor.id, text: `${label}: ${spec.beastDice}[B] — ${actor.name} has no damage die on the board`, where: 'hit' });
  }
  if (literalDice) parts.push(literalDice);
  // 0.8.317 (E1): a second ability ADDED to the first ("beast's Strength modifier + beast's Dexterity modifier").
  if (spec.plusAbility) flat += abilityMod(actor.abilities[spec.plusAbility]);
  // S3 (damage.halfAbility / damage.eitherAbility): the ability modifier, times `abilityFactor` (0.5 rounds
  // DOWN, RC p.222), and the HIGHEST of `abilityAny` when the text offered a choice of two.
  if (spec.ability) {
    const keys = spec.abilityAny?.length ? spec.abilityAny : [spec.ability];
    const best = Math.max(...keys.map(k => abilityMod(actor.abilities[k])));
    flat += Math.floor(best * (spec.abilityFactor ?? 1));
  }
  const flatStr = flat ? (flat > 0 ? `+${flat}` : `${flat}`) : '';
  const expr = parts.length ? `${parts.join('+')}${flatStr}` : String(flat);
  // S3 (damage.perTargetScaling): the whole expression counts once per counted thing.
  const times = spec.per ? perCount(ctx, actor, spec.per, opts.target ?? null, opts.hitCount ?? 1) : 1;
  if (times <= 0) return 0;
  if (!parts.length) return Math.max(0, flat * times);
  // S3 (fix stage, damage.weaponDieOrCrit): `brutal` is the WIELDED WEAPON'S rule and reaches only the
  // weapon's own dice (RC p.269) — the extra dice a rider adds ("the target takes 2d6 extra fire damage")
  // are not weapon dice and are never rerolled. A `damageDieMin` MODIFIER is the wider rule and does reach
  // them, so the two halves of the expression roll under their own reroll floor and report as one roll.
  // 0.8.309: each weapon term rerolls under ITS OWN weapon's brutal rule — a brutal main weapon does not make
  // the off-hand dagger's die reroll, and vice versa.
  const tailParts = parts.slice(weaponParts.length);
  const tailExpr = tailParts.length ? `${tailParts.join('+')}${flatStr}` : (flat ? String(flat) : '');
  const riderBrutal = effectiveBrutal(ctx, actor, null);
  let total = 0;
  for (let i = 0; i < times; i++) {
    const rolls: DiceRoll[] = [];
    for (const wp of weaponParts) rolls.push(rollDice(ctx, wp.expr, { maximize: opts.maximize, brutal: wp.weapon ? effectiveBrutal(ctx, actor, wp.weapon) : unarmedBrutal(ctx, actor), label }));
    if (tailExpr) rolls.push(rollDice(ctx, tailExpr, { maximize: opts.maximize, brutal: riderBrutal, label }));
    const value = rolls.reduce((n, r) => n + r.total, 0);
    ctx.emit({ type: 'RollMade', kind: 'damage', combatantId: actor.id, expr, breakdown: rolls.flatMap(r => r.breakdown), value, ...(attackId ? { attackId } : {}), label: times > 1 ? `${label} (${i + 1}/${times})` : label, dice: rolls.flatMap(r => r.dice) });
    total += value;
  }
  return Math.max(0, total);
}

export { tierOfLevel };

/** 0.8.331 ("…using this crossbow", "…with this weapon" on an item's power): the hand holding the item of that name — its
 *  base weapon or its enchantment ("Boltshard Crossbow +2" on a crossbow) — or null when neither hand does. */
function handHoldingItem(c: Combatant, item: string): 'main' | 'offHand' | null {
  const bare = (s: string | undefined): string => (s ?? '').toLowerCase().replace(/\s*\+\d+\s*$/, '').trim();
  const want = bare(item);
  const holds = (w: Combatant['weapon']): boolean => !!w && !w.shield && !!want && (bare(w.enchantmentName) === want || bare(w.name) === want);
  return holds(c.weapon) ? 'main' : holds(c.offHand) ? 'offHand' : null;
}

/** 0.8.331: a granted basic attack as an item's power makes it — bound to the hand holding the item (`withItem`), delivered
 *  as a ranged attack at the printed range (`asRanged`: Fey Strike Weapon's melee basic attack "as a ranged 20 attack" —
 *  the melee basic's own attack and damage, measured at 20 squares and provoking as a ranged attack does), and carrying
 *  its own hit riders (`onHit`: Boltshard Crossbow's push). */
/**
 * 0.8.358 (Update 2, Track G, G-j): a swing ANOTHER creature's power grants to an ally of its user — "one of your
 * allies can take a free action to make a melee basic attack" (Commander's Strike), "one ally adjacent to the target
 * can make a melee basic attack against it" (Hammer and Anvil), "the target makes a basic attack against an enemy of
 * your choice" (Direct the Strike).
 *
 * Two things happen here, just before the swing: the granter's own event is fired (`grantsAttack` — "whenever you
 * grant an ally a basic attack …": Lend Strength's +2 damage, the Chieftain's Weapon's bonus to the roll, Guide the
 * Shot's cover, each landing on the ally as a one-use bonus the swing then spends), and the swing is told who
 * granted it and with what class of power (the facts every event of that attack carries, `filter`-able from there).
 * A creature made to attack by a charm is not granted an attack by an ally, and a creature's own swing is not a grant.
 */
function grantOf(ctx: Ctx, actor: Combatant, swinger: Combatant, power: PowerDef, targetId: CombatantId | null, env: EffectEnv): { grantedBy?: CombatantId; grantClass?: string | null } {
  if (swinger.id === actor.id || swinger.side !== actor.side || swinger.ownerId === actor.id || power.kind !== 'attack') return {};
  const grantClass = env.power?.className ? env.power.className.toLowerCase() : null;
  fireTriggers(ctx, {
    when: 'grantsAttack', granterId: actor.id, subjectId: swinger.id, otherId: targetId,
    isBasic: basicKindOf(power), powerClass: grantClass, attackKind: power.attack?.kind ?? null,
    ...(env.powerId ? { powerId: env.powerId } : {}), ...(env.powerName ? { powerName: env.powerName } : {}),
    phase: 'reaction',
  });
  return { grantedBy: actor.id, grantClass };
}

/** 0.8.358: the one-use bonuses a granted swing carries (`usePower.carries`), laid on the creature about to swing. */
function laySwingBonuses(ctx: Ctx, swinger: Combatant, e: Extract<Effect, { kind: 'usePower' }>, env: EffectEnv): void {
  if (!e.carries?.length) return;
  applyEffects(ctx, e.carries, { ...env, swingerId: swinger.id, pausable: false });
}

/**
 * 0.8.358: the allies of `actor` who can make the basic attack a card grants "one of your allies", in the engine's own
 * order (`allyCandidates`: nearest the target first) — an ally whose printed basic attack is legal against the card's
 * target, or who has a card that stands in for it where it is not (a druid in beast form). With no creature named by
 * the card, any ally with that basic attack at all.
 */
function alliesAbleToSwing(ctx: Ctx, actor: Combatant, e: Extract<Effect, { kind: 'usePower' }>, env: EffectEnv): Combatant[] {
  const t = env.targetId ? ctx.maybe(env.targetId) : null;
  const aim = e.who === 'triggering' && env.triggeringId ? env.triggeringId
    : (e.who ?? 'target') === 'target' && t && !t.status.dead && t.side !== actor.side ? t.id : null;
  const kind = e.power === '$rba' ? 'ranged' as const : 'melee' as const;
  return pickRulesFilter(ctx, env, allyCandidates(ctx, actor, t && t.side !== actor.side ? t : null)).filter(a => {
    if (a.status.dead || !canAct(a)) return false;
    const power = resolveUsePower(a, e.power);
    const targetIds = aim ? [aim] : undefined;
    if (power && checkPowerUse(ctx, a, power, { free: true, targetIds, noProvoke: true, autoTarget: true }).legal) return true;
    if (grantedBasicSubstitutes(ctx, a, kind, targetIds).length > 0) return true;
    return !!(e.anyBasic && power && rangedBasicAlternative(ctx, a, power, targetIds));
  });
}

function grantedSwingView(swinger: Combatant, power: PowerDef, e: Extract<Effect, { kind: 'usePower' }>, hand: 'main' | 'offHand' | null): PowerDef {
  // 0.8.353 (O-ITEMS2 — Psychokinetic Weapon): the ranged basic attack with the item's weapon as if thrown (engine/itemAim1106).
  let p = hand ? (e.thrownAnyway && power.weaponBound ? thrownAnywayView(swinger, power, hand, e.thrownAnyway) : basicInHand(swinger, power, hand)) : power;
  if (e.asRanged && p.attack) {
    p = { ...p, area: { kind: 'ranged', range: e.asRanged, long: e.asRanged }, attack: { ...p.attack, kind: 'ranged' } };
  }
  if (e.onHit?.length) p = { ...p, hit: [...p.hit, ...e.onHit.map(x => ({ ...x }))] };
  return p;
}

/** 0.8.331 (Sneak in the Attack): the legacy short keys a feature's trigger may carry for the name a sentence prints. */
const FEATURE_DICE_ALIAS: Readonly<Record<string, string>> = { huntersQuarry: 'quarry', warlocksCurse: 'curse', assassinsShroud: 'shroud' };

/**
 * 0.8.331 (5q7iSrscb83CUyYVhOXR #11 — Sneak in the Attack: "… deals extra damage against it equal to your
 * Sneak Attack damage"): the dice of the user's own feature trigger, as that trigger rolls them — its dice by tier,
 * its flat number and the ability a feat added (Brutal Scoundrel), its die size as a feat rewrote it (Backstabber).
 * A user without that feature deals nothing, and the log says so.
 */
function featureDiceSpec(ctx: Ctx, actor: Combatant, spec: Extract<Effect, { kind: 'damage' }>['damage']): Extract<Effect, { kind: 'damage' }>['damage'] {
  const key = spec.featureDice!;
  const { featureDice: _k, ...rest } = spec;
  void _k;
  const t = actor.passives.triggers.find(x => (x.feature === key || x.feature === FEATURE_DICE_ALIAS[key]) && x.then?.extraDamage);
  const x = t?.then.extraDamage;
  if (!x || !(x.dice || x.flat || x.ability)) {
    ctx.note(`${actor.name} has no ${key} damage to add`, 'info');
    return { ...rest, flat: 0 };
  }
  const tier = tierOfLevel(actor.level);
  const p = x.dice?.match(/^(\d*)d(\d+)$/i);
  const dice = x.dice ? (p && x.perTier ? `${parseInt(p[1] || '1', 10) * tier}d${p[2]}` : x.dice) : undefined;
  const flat = (x.flat ?? 0) + (x.ability ? abilityMod(actor.abilities[x.ability]) : 0);
  return { ...rest, ...(dice ? { dice } : {}), ...(flat ? { flat: (rest.flat ?? 0) + flat } : {}) };
}

/**
 * 0.8.331 (5q7iSrscb83CUyYVhOXR #12 — Fierce Thrasher Form: "While you are in beast form and use a beast form
 * power that pushes, pulls, or slides the target, increase the distance of the push, pull, or slide by 1 square"): the
 * squares the mover's standing `forcedDistance` modifiers add to a printed distance, judged against the power in use.
 */
function forcedDistanceBonus(ctx: Ctx, actor: Combatant, target: Combatant, move: 'push' | 'pull' | 'slide', env: EffectEnv, label: string): number {
  const mods = [...actor.modifiers, ...conditionModifiers(actor)].filter(m => m.applies === 'forcedDistance' && (!m.forcedMoves || m.forcedMoves.includes(move)));
  if (!mods.length) return 0;
  const ec = evalCtxFor(ctx, actor, target, env);
  let n = 0;
  for (const m of mods) {
    if (evalPredicate(m.predicate, ec, m.override).applies !== true) continue;
    n += m.value;
    ctx.note(`${label}: the ${move} is ${m.value} square${m.value > 1 ? 's' : ''} longer (${m.source})`, 'info');
  }
  return n;
}

/** 0.8.331 (tkcI0L0puFQabJEx7g7t #2 — Wildfire Aura): the owner's permission to resize its aura ("Once per round
 *  as a minor action while you are in beast form, you can increase the aura's size by 1 (up to aura 5)") — a card on the
 *  owner's bar held by the aura's own condition (`grantedBy`), so it goes when the aura goes; the printed state is the
 *  card's `requires`, judged when it is used. */
function grantAuraGrow(ctx: Ctx, owner: Combatant, grow: NonNullable<Extract<Effect, { kind: 'aura' }>['grow']>, auraId: string, auraLabel: string, id: string, condId: EffectInstanceId): void {
  const verb = grow.by >= 0 ? 'increase' : 'decrease';
  const def: PowerDef = {
    id, name: `${auraLabel}: ${verb} the aura`, granted: true,
    action: grow.action, usage: { kind: 'atWill' },
    keywords: [], kind: 'utility',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    hit: [], miss: [], effect: [{ kind: 'auraSize', auraId, by: grow.by, ...(grow.max != null ? { max: grow.max } : {}) }],
    ...(grow.oncePerRound ? { oncePerRound: true } : {}),
    ...(grow.oncePerTurn ? { oncePerTurn: true } : {}),
    ...(grow.requires ? { requires: grow.requires } : {}),
    text: { effect: `${verb} the aura's size by ${Math.abs(grow.by)}${grow.max != null ? ` (up to aura ${grow.max})` : ''}` },
  };
  owner.powers.push({ def, expended: false, grantedBy: condId, sustaining: null });
  ctx.note(`${owner.name} can spend a ${grow.action} action${grow.oncePerRound ? ' once per round' : grow.oncePerTurn ? ' once per turn' : ''} to ${verb} ${auraLabel}`, 'good');
}

/** 0.8.331 (Acid Surge: "You must end your movement in an unoccupied square"): is any creature's space under the mover's
 *  footprint at `cell` — a swarm's too, which `canOccupy` shares? Objects and the fallen are not occupants. */
function endSquareOccupied(ctx: Ctx, mover: Combatant, cell: Cell): boolean {
  const cells = new Set(footprintCells(cell, mover.sizeCells).map(keyOf));
  return ctx.living().some(c => c.id !== mover.id && c.kind !== 'object' && !c.status.dead && !c.status.removed
    && footprintCells(c.pos, c.sizeCells).some(f => cells.has(keyOf(f))));
}

/** 0.8.331 (owed from 0.8.330 — "a creature within N squares of you drops to 0 hit points" had no event): the ONE drop event,
 *  fired wherever a creature drops — a hero falling dying, any death, a companion dismissed at 0 — with the creature that
 *  dropped it (`otherId`), whether it died, and whether it was already down. `allyDrops` / `enemyDrops` triggers answer it
 *  by the side relative to their owner (triggers.ts `dropEventAnswers`); they used to be fired by the party's side, on a
 *  death only, so a hero's "an ally drops to 0" never answered a hero falling dying and a monster's never answered at all. */
function fireDropped(ctx: Ctx, target: Combatant, byId: CombatantId | null, died: boolean, alreadyDown: boolean, attackId?: string | null): void {
  // Update 2 (Track G, G-g): the drop says whether an ATTACK caused it (`attackId`) — "an enemy ATTACK reduces an ally
  // within 20 squares of you to 0 hit points or fewer" (Word of Life).
  fireTriggers(ctx, { when: 'creatureDrops', subjectId: target.id, otherId: byId, phase: 'reaction', ...(died ? { died: true } : {}), ...(alreadyDown ? { alreadyDown: true } : {}), ...(attackId ? { attackId } : {}) });
}
