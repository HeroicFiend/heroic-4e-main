/**
 * Attack resolution (§3.6) and power use.
 *
 * `usePowerNow` is the single path for every power: player attacks, brain
 * attacks, opportunity attacks, triggered responses, secondary attacks and
 * "recharges and uses it" effects. Legality lives in `checkPowerUse`
 * (propose) and is re-run by execute before anything mutates.
 */

import { critOmenHolds, rollTwiceAgainst } from './oGrammarCEngine.js';
import { endAttackScoped, keepPreAnswers, noteWindowUse, type RowAnswerOutcome } from './oGrammarEEngine.js';
import { weaponAlternativeRequirement } from '../weaponRequirement.js';
import { holyArdorDoubles } from './leaderRules1105.js';
import { deferOwnMissMoves, spentFromPool1106, takeApTeleportOffer } from './leaderUses1106.js';
import { versatileGripBonus } from '../weaponGrip.js';
import { allySurgeRefusal } from '../surgeDamageOption.js';
import { offHandMeleeHalf } from './offHandMeleeHalf.js';
import { beforeAttackPickWindow, perTargetMoveAsks } from './grantedMoves.js';
import { perTargetChoiceAsks } from './allyShift1106.js';
import { miscRollTerm } from '../miscModifiers.js';
import { dailyRefundTaken, markDailyRefund } from './itemRules1105.js';
import { armNextRetypes, isImplementPower, retypePacket } from './damageRetype.js';
import { gearAttackVs, nextAttackRiders } from './gearRiders.js';

import { rangedBasicRefusal, offHandAttackRefusal, bindRangedBasic, isRangedWeapon } from '../setup.js';
import { actProvokedIds, attackActs } from './provokingActs.js';
import type {
  AnswerRefund, AttackKind, Cell, ConditionInstance, Combatant, CombatantId, Command, Decision, DecisionId, DefenseKey, Effect, EffectWho, Legality, ModifierApplies, PendingEffect, PerTargetPreview, PowerDef, Predicate, RollTerm,
  SuspendedCommand, TriggerDef, WeaponInfo, AttackOptions, NotExpendedWhen, MoveSquares, MoveTiming, AbilityKey, Side, AttackObscurementRelief, GrantedAugment, PowerInstance, NoProvokeAttack,
  EncounterEvent, EncounterEventBody, ProvokeAct, ProvokeWhy,
} from '../types.js';
import { averageOfDice } from './rerollWindow.js';
import { brainTakesDiceReroll, diceOfRolls, rerollDice, gambitAmount, type DamageDie, type DamageRerollSpec } from './damageReroll.js';
import { Ctx, abilityMod, rollDice, tierOfLevel } from './ctx.js';
import { chosenAgainst, noteGroupChoice, notPreparedWords } from './groupChoice.js';
import {
  areaBurstCells, closeBlastCells, closeBurstCells, combatantsInCells, coverFor, distanceBetween, footprintCells,
  sightToSquare, hasLineOfEffect, keyOf, withinReach, adjacent, combatantsSee, parseKey, type Terrain, footprintDistance, isSolid, zoneExempt, obscuredAround,
  heightOf, topOf, verticalGap, inVerticalBand, specialSenseSees, checkStep, canOccupy,
} from '../geometry.js';
import {
  forbids, attackClassOf, attackerConditionTerms, canSee, canAct, canTakeImmediate, conditionsOf, coverStateOf, concealmentOf, has, isHelpless, isTargetable,
  targetDefenseConditionTerms, whyCannotAct, stanceOf, inBeastForm, affectedBy, isDazed, immediateSpent, IMMEDIATE_SPENT,
} from '../conditions.js';
import { activeModifiers, attackFilterMatches, oneUseModifierIds, combatAdvantage, conditionModifiers, defenseWithTerms, evalPredicate, evaluateModifiers, modifierScopeMatches, unarmedGroup, selfEval, selfJudgedPredicate, type EvalContext } from '../modifiers.js';
import { conjurationCoverFor, conjurationEyes } from './conjurationBehaviours.js';
import { deferOneTargetPick } from './oneTargetPick-1106.js';
import { seenForTargeting, seesCreatureFromAnyEye } from './conjurationSenses-1106.js';
import { applyDamage, previewDamageTaken, applyEffect, applyEffects, damageAmount, damageQualifierInput, effectiveBrutal, unarmedBrutal, killCombatant, zoneStatesFor, addCondition, endCondition, checkGrabs, resolveDamageSpec, resolvedDamageTypes, openExtraDamageSink, closeExtraDamageSink, resolveSquares, fireDurationEvent, bindPowerTempHpGrants, settleTerminalDeath, runParkedSegments, type EffectEnv, type NestedUseRef, type ParkedSegment } from './effects.js';
import { atFlybyAttackSquare } from './flightB1105.js';
import type { DamageComponent } from '../../rules/damageIntake.js';
import { itemDailyAllowance } from '../../rules/itemDailyBudget.js';
import { sweepSpentGrants } from './grantedTriggers.js';
import { afterForcedReroll, afterOwnReroll, ownRerollDice, refusesForcedReroll } from './rerollRidersD.js';
import { fireTriggers, fireTriggerPasses, handBackRollAnswer, resolveUsePower, settleNextRollGrants, takeReadiedAction, type TriggerOutcome, type TriggerPayload } from './triggers.js';
import { rememberAttackFacts } from './attackFacts.js';
import type { StrikerFeature } from '../types.js';
import { placementSquareReasons, placementSquaresOf } from './conjurePlacement.js';
import { provokeOpportunityAttacks, resumeMove, chargePathTo, speedFor, oaStopsMovement, markMoveStoppedByOA, clearViewOf } from './movement.js';
import { alertOnHostileAct, checkEncounterEnd, removeExpiredSentinels } from './turns.js';
import { companionSpot, actsOnOwnersTurn, normalActionPayer, actsDuringTurn, companionNormalReason, independentSentinel, ownedCreatures } from '../companions.js';
import { summonCommandReason, summonPlacementReasons } from './summonRules1212.js';
import { byCodePoint } from '../compare.js';
// 0.8.331 (lane sight-oa-1003): the one sight predicate and the per-observer hidden reader.
import { lineBetween, obscuredFrom, senseSeeingInvisible } from '../geometry.js';
// 0.8.353 (T-LOE2): the one melee line-of-effect judgement (corner lines as well as centre lines).
import { meleeLineOfEffect, meleeOnlyAroundCorner } from '../meleeLine.js';
import { isActMoment, resumeActMoment } from './actMomentWindows.js';
import { lightConcealment, worseConcealment } from '../lightVision1106.js';
import { heavyObscuredConcealment } from '../heavyObscured1106.js';
import { laysArea } from '../readers/laysArea-1105.js';
import { hiddenFrom, hasAgainst, consciousDyingExtraActions, powerKeywordsOf } from '../conditions.js';
import { seesCreature } from '../modifiers.js';
import { basicKindOf } from '../keywordRules.js';
import { isNoPlayEffect, noteFamilyOf } from '../families.js';
// 0.8.348 (F-CONJ): the use refusals of conjurations that act (follow-up cards, uses from a conjuration's square).
import { conjurationUseReasons } from './conjurations.js';
import { mutualTargetsProblem, rollKept } from './targetPick-1106.js';
import { markPenaltyOf } from '../defenseBoostFlags1129.js';

export interface UsePowerOpts {
  /** Internal capability carried only by the paid death-response frame. 0.8.330: 'noAction' — a no-action response,
   *  which happens whatever holds its owner (`canFinishTerminalAttack`). */
  terminalResponse?: boolean | 'noAction';
  /** 0.8.330 (War Cry): the card's use was already spent by the trigger that answered with this very card
   *  (`executeTrigger`); the use spends nothing more and says nothing more. */
  prepaid?: boolean;
  /** 0.8.358 (Track G, G-j): the feature whose response this use is, and - for a use another creature's power
   *  granted - that creature and its power's class (see FrameOpts). Never from a command. */
  viaFeature?: string;
  grantedBy?: CombatantId;
  grantClass?: string | null;
  /** No action cost, no usage check (triggers, secondary attacks, effects). */
  free?: boolean;
  targetIds?: CombatantId[];
  origin?: Cell;
  cells?: Cell[];
  triggeringId?: CombatantId | null;
  /** 0.8.353 (T-WARLORD-C, Fearless Rescue): the ally the trigger this use answers was about ("the ally can spend a healing
   *  surge" — `who: 'triggeringAlly'` in the card's own lines). */
  triggeringAllyId?: CombatantId | null;
  isOpportunityAttack?: boolean;
  /** 0.8.295: what provoked the opportunity attack this use IS (a defender's "+4 AC against opportunity attacks you
   *  provoke by making a ranged attack" reads it). */
  oaProvokedBy?: 'move' | 'ranged' | 'area' | 'act';
  charging?: boolean;
  /** 0.8.331 (fix-engine-1003): a free use whose action the caller paid with the standard an action point bought (a
   *  charge's attack, `chargePending.apAction`) — it answers "spend an action point to make an attack". */
  apAction?: true;
  options?: AttackOptions;
  /** Only supplied by a compiled usePower effect, never copied from command options. */
  attackObscurement?: AttackObscurementRelief;
  decided?: Set<string>;
  /** Skip provoking (OA already handled / not applicable). */
  noProvoke?: boolean;
  /** A trap's swing: its targets are whoever tripped it (no range, sight
   *  or count check) — the trigger already decided. */
  trapTargets?: boolean;
  /** Session E: a free use with no (or an illegal) target picks the best
   *  legal candidate itself — the original target when still legal, else the
   *  nearest (usePower effects, readied actions). */
  autoTarget?: boolean;
  /** Update 1 (S1): the command this use executes for — a top-level use may PAUSE at a seat's window
   *  (the attack frame is parked in `state.suspended`). Nested uses (secondary attacks, triggered
   *  responses) never set it and never pause. */
  command?: Command;
  /** The suspension of the flow this use runs inside (a Move at the step whose opportunity attack this
   *  is): a pause parks it as the frame's parent and it resumes when the frame completes. */
  parent?: SuspendedCommand | null;
  /** Tail work the command owes after the use (a charge's bookkeeping), run by the frame when it finishes. */
  after?: 'charge' | null;
  /** 0.8.342 (nested attacks pausable): a use an effect list makes (a directed basic attack, a second swing) that may
   *  park on a seat's window like a use made on its own (effects.ts `nestedUseOpts`). Without `parent`, the running use
   *  whose list made it becomes its parent when that use parks (`pauseAttack`). */
  nested?: true;
  /** S5 (attack.secondaryProse): creatures this use may not target ("One creature other than the primary target"). */
  excludeIds?: CombatantId[];
  /** S5 (attack.secondaryProse): inside a secondary stage, the creature the primary attack hit. */
  primaryTargetId?: CombatantId | null;
  /** 0.8.330 (lane pn-damage-interrupts): see `FrameOpts.triggeringDamageTypes`. */
  triggeringDamageTypes?: string[];
  /** S5 (move.shiftBeforeAfter): the before-the-attack move has been made — plan the targets at the real reach. */
  afterBefore?: boolean;
  /** S5 (attack.freeAttackOn): this use is the repeat "Make the attack one more time" asked for — its own
   *  repeat sentence is not run again. */
  repeat?: boolean;
  /** 0.8.353 (T-FIGHTER15, Storm of Blows — `usePower.chainPick`): the repeat makes the attack only (its Attack, Hit and Miss
   *  lines); the card's Effect line, which holds the repeats and the shifts between them, belongs to the first use alone. */
  attackOnly?: boolean;
  /** Use THIS id for the attack instead of minting one. The opportunity-attack path
   *  pre-mints so its `OATaken` and the attack it announces carry the same id and read
   *  as one thing (f50b6FAzLoPcBgOxRjCN). The caller takes the id from `ctx.nextId`, so
   *  the counter lands exactly where it would have without this. */
  attackId?: string;
}

export interface UsePowerResult {
  ok: boolean;
  reason?: string;
  hitAny: boolean;
  attackId: string | null;
  targets: CombatantId[];
  cancelled?: boolean;
  /** The use is parked behind a seat's window and finishes in a later command (S1). */
  paused?: boolean;
  /** 0.8.342: a NESTED use that parked — its option record, where the list that made it writes what it still owes
   *  (`FrameOpts.then`). Never persisted (a return value). */
  nestedOpts?: NestedUseRef;
}

export type ActionNeed = 'standard' | 'move' | 'minor' | 'free' | 'immediate' | 'opportunity' | 'none';

export function actionNeedOf(power: PowerDef): ActionNeed {
  switch (power.action) {
    case 'standard': return 'standard';
    case 'move': return 'move';
    case 'minor': return 'minor';
    case 'free': return 'free';
    case 'immediateInterrupt': case 'immediateReaction': return 'immediate';
    case 'opportunity': return 'opportunity';
    case 'none': return 'none';
  }
}

/** RC p.240 (Charge, No Further Actions): "After the attack, the creature's turn ends, even if it has actions
 *  remaining" — free actions and the immediate/opportunity allowances survive it. One sentence, said the same way
 *  wherever the engine refuses on it (`canPayAction` here, `SpendActionPoint` legality in engine/commands.ts), so
 *  the two cannot drift apart again (pass69 GAP-3). */
export const CHARGED_NO_ACTIONS = 'no further actions after charging, except free actions';

/**
 * pass69 (conditions GAP-1) — RC p.229, Dazed: "The creature can take either a standard action, a move action,
 * or a minor action on its turn (it can also take free actions)." That is ONE action for the TURN, not a budget
 * written once. `startTurn` writes the dazed budget (standard 1 / move 0 / minor 0) and nothing re-read the
 * condition, so a daze applied DURING the creature's own turn — a monster's immediate reaction, an opportunity
 * rider — left the rest of that turn's move and minor untouched. Counted here, where the action is paid.
 *
 * The allowance grows by each action GRANTED on top of the turn's budget (an action point, RC p.235's "extra
 * action"; a power's `regainAction`), which keeps the engine's recorded ADJUDICATION on dazed + action point
 * intact: the spend is allowed, the budget becomes standard 2 / move 0 / minor 0, and both are usable.
 */
function dazedActionRefusal(actor: Combatant, need: ActionNeed): string | null {
  if (need === 'free' || need === 'none' || need === 'immediate' || need === 'opportunity') return null;
  if (!isDazed(actor)) return null;
  const taken = actor.history.actionsTakenThisTurn ?? 0;
  // 0.8.362 (E2, 5HGIt2Ib): Death's Quickening / Ghostly Vitality add their actions to a conscious dying
  // revenant's one (`consciousDyingExtraActions`).
  const extra = consciousDyingExtraActions(actor).total;
  const allowed = 1 + extra + (actor.history.extraActionsThisTurn ?? 0);
  return taken >= allowed ? (extra ? `dazed while dying: ${1 + extra} actions on its turn (Unnatural Vitality and its feats)` : 'dazed: one action on its turn (RC p.229)') : null;
}

/** 0.8.330 (Timeless Locket): does using this power make an attack? (An attack roll, or a card of the attack kind.) */
export function makesAttack(power: PowerDef): boolean {
  return !!power.attack || power.kind === 'attack';
}

/** 0.8.330 (Timeless Locket): the standard actions the actor may spend on an ATTACK — its standard actions less the ones
 *  granted "which you cannot use to make an attack" (`ActionBudget.standardNoAttack`). */
function attackStandards(a: Combatant['actions']): number {
  return a.standard - Math.min(a.standard, a.standardNoAttack ?? 0);
}
const NO_ATTACK_STANDARD = 'the standard action left was granted not to make an attack (Timeless Locket and its kin)';

/** Can the actor pay `need` from its budget (with standard→move→minor downgrade)? `attack`: the action makes an attack
 *  (0.8.330 — a standard action granted "which you cannot use to make an attack" cannot pay for it). */
export function canPayAction(actor: Combatant, need: ActionNeed, attack = false): { ok: boolean; pays: 'standard' | 'move' | 'minor' | 'free' | 'immediate' | 'opportunity' | 'none'; why?: string } {
  const a = actor.actions;
  if (a.charged && need !== 'free' && need !== 'none' && need !== 'immediate' && need !== 'opportunity') return { ok: false, pays: 'none', why: CHARGED_NO_ACTIONS };
  { const dazedWhy = dazedActionRefusal(actor, need); if (dazedWhy) return { ok: false, pays: 'none', why: dazedWhy }; }
  const std = attack ? attackStandards(a) : a.standard;
  // 0.8.330: refused only because the standard action left was granted not to make an attack — said so.
  if (attack && std <= 0 && a.standard > 0
    && (need === 'standard' || (need === 'move' && a.move <= 0) || (need === 'minor' && a.minor <= 0 && a.move <= 0))) {
    return { ok: false, pays: 'none', why: NO_ATTACK_STANDARD };
  }
  switch (need) {
    case 'none': case 'free': return { ok: true, pays: need };
    case 'immediate': return { ok: true, pays: 'immediate' };
    case 'opportunity': return { ok: true, pays: 'opportunity' };
    case 'standard': return std > 0 ? { ok: true, pays: 'standard' } : { ok: false, pays: 'none', why: 'no standard action left' };
    case 'move': return a.move > 0 ? { ok: true, pays: 'move' } : std > 0 ? { ok: true, pays: 'standard' } : { ok: false, pays: 'none', why: 'no move action left' };
    case 'minor': return a.minor > 0 ? { ok: true, pays: 'minor' } : a.move > 0 ? { ok: true, pays: 'move' } : std > 0 ? { ok: true, pays: 'standard' } : { ok: false, pays: 'none', why: 'no minor action left' };
  }
}

/**
 * 0.8.314 (report #4, "I can't figure out what happened to Vultryx's standard action"): RC p.236 lets a
 * smaller action be paid for with a larger one, and `canPayAction` does exactly that — a minor with the
 * minor and the move already gone comes out of the STANDARD. Two minors in one turn after a move (Cloud of
 * Darkness, then Wild Shape) therefore ate the attack, and nothing anywhere said so: `ActionSpent` is
 * dropped as noise by `describeEvent`. Pass the DECLARED need and the downgrade writes a line. The
 * downgrade is still legal; it is no longer silent. Every `canPayAction(…).pays` site can say it — a door,
 * a sustain, a swap, a potion, a shift — not only a power.
 */
export function spendAction(
  ctx: Ctx, actor: Combatant, pays: ReturnType<typeof canPayAction>['pays'], powerId?: string, need?: ActionNeed, attack = false,
): void {
  if (pays === 'standard' || pays === 'move' || pays === 'minor') {
    if (actor.companion?.sharedMovement) actor = normalActionPayer(ctx.s, actor);
    if (need && need !== pays && (need === 'minor' || need === 'move')) {
      const what = (powerId && actor.powers.find(p => p.def.id === powerId)?.def.name) || `a ${need} action`;
      ctx.note(`${actor.name} pays for ${what} (a ${need} action) with its ${pays} action — no ${need} action was left.`, 'warn');
    }
    actor.actions[pays] -= 1;
    // 0.8.330 (Timeless Locket): what is NOT an attack spends a standard action granted not to attack first; an attack
    // spends an unrestricted one (`canPayAction` refused it otherwise). The restricted count never exceeds what is left.
    if (pays === 'standard' && (actor.actions.standardNoAttack ?? 0) > 0) {
      if (!attack) actor.actions.standardNoAttack = (actor.actions.standardNoAttack ?? 0) - 1;
      actor.actions.standardNoAttack = Math.min(actor.actions.standardNoAttack ?? 0, Math.max(0, actor.actions.standard));
      if (!actor.actions.standardNoAttack) delete actor.actions.standardNoAttack;
    }
    // ENGINE_SCHEMA 62 (0uaTAKwCwG3svttYmpZk): a move action is one action. The squares left on it
    // were kept in `moveInProgress` and could be walked AFTER a standard or minor action — the 5e split move, which
    // 4e does not have. Paying for any other action ends the move in progress; a new move action starts fresh.
    actor.actions.moveInProgress = null;
    // pass69 (conditions GAP-1/GAP-2): the count follows the creature that actually PAID, the same one whose
    // budget was just decremented, so a companion's shared move is charged to its owner in both places.
    actor.history.actionsTakenThisTurn = (actor.history.actionsTakenThisTurn ?? 0) + 1;
  }
  if (pays === 'immediate') actor.actions.immediateUsedRound = ctx.s.round;
  if (pays === 'none') return;
  ctx.emit({ type: 'ActionSpent', combatantId: actor.id, action: pays, ...(powerId ? { powerId } : {}) });
}

/** 0.8.336: the weapon GROUP a card's own requirement wields ("You must be wielding a light blade" → 'light blade'),
 *  read off its `self.wielding` leaf; null when it names none. */
function wieldGroupRequired(power: PowerDef): string | null {
  const words: Record<string, string> = { lightBlade: 'light blade', heavyBlade: 'heavy blade', bow: 'bow', crossbow: 'crossbow', sling: 'sling', shuriken: 'shuriken' };
  const walk = (p: Predicate | undefined): string | null => {
    if (!p) return null;
    if (p.kind === 'self.wielding') return words[p.what] ?? null;
    if (p.kind === 'and') { for (const q of p.all) { const w = walk(q); if (w) return w; } }
    return null;
  };
  return walk(power.requires);
}

/** 0.8.351 (O-WEAPONS): the miss's half-damage packet with the hit list's `alsoOnMiss` extras rolled into it. */
function withMissExtras(ctx: Ctx, actor: Combatant, power: PowerDef, primary: Extract<Effect, { kind: 'damage' }> | undefined, target: Combatant, env: Parameters<typeof resolveDamageSpec>[4], attackId: string, weapon: WeaponInfo | null, amount: number, types: string[], components: DamageComponent[] | undefined): { amount: number; types: string[]; components: DamageComponent[] | undefined } {
  // A `when` on a labelled effect on the user (Well of Death: the ally's answer) gates its packet on the miss as on the hit.
  const opened = power.hit.flatMap(x => (x.kind === 'when' && x.predicate.kind === 'self.affectedBy' ? (affectedBy(actor, x.predicate.label) ? x.then : []) : [x]));
  for (const x of opened) {
    if (x === primary || x.kind !== 'damage' || !x.damage.alsoOnMiss || (x.who != null && x.who !== 'target')) continue;
    const xs = resolveDamageSpec(ctx, actor, x.damage, target, env);
    const n = damageAmount(ctx, actor, xs, `${power.name} damage`, attackId, { weapon, target });
    components = [...(components?.length ? components : [{ amount, types: [...types] }]), { amount: n, types: [...xs.type] }];
    amount += n;
    types = [...types];
    for (const ty of xs.type) if (!types.includes(ty)) types.push(ty);
  }
  return { amount, types, components };
}

function weaponFor(actor: Combatant, power: PowerDef, options?: AttackOptions, attackIndex = 0): WeaponInfo | null {
  const implementAttack = power.attack?.implement || (power.keywords.includes('implement') && !power.keywords.includes('weapon'));
  // An authoritative adapter already chose the eligible implement. Neither
  // a physical weapon nor an explicit off-hand option may override that choice.
  if (implementAttack && actor.implementResolved === true) return actor.implement;
  if (options?.weapon === 'offHand' && actor.offHand && !actor.offHand.shield) return actor.offHand;
  if (implementAttack) return actor.implement ?? actor.weapon;
  // 0.8.309 (Dual Strike): the card may NAME the hand for this attack — "Strength vs. AC (off-hand weapon)" on a
  // secondary stage. A stage runs as its own use, so the alternating rule below (which counts the swings of ONE
  // use) never reached it and the off-hand stage rolled the main weapon's die, proficiency and enhancement. An
  // explicit mark outranks the alternation; with nothing in the off hand the main weapon still answers, so a
  // character who drops a weapon mid-encounter swings rather than failing.
  if (power.attack?.hand === 'offHand' && actor.offHand && !actor.offHand.shield) return actor.offHand;
  if (power.attack?.hand === 'main' && actor.weapon) return actor.weapon;
  // 0.8.336 (mWMj14RNZCGmueRR87X3 #7 — Low Slash and Unbalancing Attack beside a hand crossbow): a MELEE
  // weapon power is swung with the off-hand weapon when the main hand cannot make it — a ranged weapon there (the
  // crossbow), or a wield requirement the main hand fails and the off hand meets ("You must be wielding a light blade":
  // the dagger). The main hand had always answered, so the card was refused "not wielding a light blade" with the
  // dagger in the other hand.
  if (!options?.weapon && power.area.kind === 'melee' && power.area.weapon && actor.offHand && !actor.offHand.shield && !isRangedWeapon(actor.offHand)) {
    const main = actor.weapon;
    // A thrown weapon (a dagger, a javelin) is a melee weapon with a range; a crossbow or a bow is not (`isRangedWeapon`).
    const mainIsRanged = !!main && isRangedWeapon(main);
    const groupWanted = wieldGroupRequired(power);
    const mainMeets = !groupWanted || !!main?.groups.some(g => g.toLowerCase() === groupWanted);
    const offMeets = !groupWanted || actor.offHand.groups.some(g => g.toLowerCase() === groupWanted);
    if ((!main || mainIsRanged || !mainMeets) && offMeets) return actor.offHand;
  }
  // Appendix D #31: a melee weapon power that swings more than once in one
  // use alternates hands when the actor wields two weapons (Twin Strike,
  // Dual Strike): the second, fourth… attack rolls use the off-hand weapon.
  if (attackIndex % 2 === 1 && !options?.weapon && power.area.kind === 'melee' && power.area.weapon && actor.offHand && !actor.offHand.shield) return actor.offHand;
  return actor.weapon;
}

/** The actor as far as GEOMETRY is concerned: itself, or — for an attack made
 *  from a conjuration (Flaming Sphere) — a one-square ghost standing in the
 *  conjuration's cell with the actor's stats. S7 (summon.spiritCompanion): a
 *  power whose range line names an origin ("Melee spirit 1", "Melee beast 1",
 *  "centered on your familiar") is made from that creature's square — the
 *  spirit conjuration, the owned creature, or the conjuration this power made
 *  (the origin the use picked when it is about to be made). */
function conjurationsCreatedBy(power: PowerDef): Extract<Effect, { kind: 'conjure' }>[] {
  return [...(power.before ?? []), ...power.effect].filter((e): e is Extract<Effect, { kind: 'conjure' }> => e.kind === 'conjure');
}

function attackConjuration(ctx: Ctx, actor: Combatant, power: PowerDef, opts: UsePowerOpts) {
  return ctx.s.conjurations.find(c => c.ownerId === actor.id
    && (!opts.options?.fromConjurationId || c.id === opts.options.fromConjurationId)
    && (c.sourcePowerId === power.id || c.attack?.id === power.id));
}

/** 0.8.351 (O-CONJ-B): the rider environment's `geoFrom` — the one square a use made from another square is made from. */
function geoFromEnv(ctx: Ctx, actor: Combatant, opts: UsePowerOpts, power: PowerDef): { geoFrom?: Cell } {
  // Only a conjuration's square (the one it occupied, the one the use is made from, the one the use conjures): a power made
  // from a companion or measured from the primary target keeps the user's own square for its forced moves, as before.
  const origin = power.area.kind !== 'personal' && power.area.kind !== 'wall' ? power.area.origin : undefined;
  if (!opts.options?.fromCell && !opts.options?.fromConjurationId && origin !== 'conjuration') return {};
  const geo = geoActor(ctx, actor, opts, power);
  return geo !== actor && (geo.pos.x !== actor.pos.x || geo.pos.y !== actor.pos.y || geo.sizeCells !== actor.sizeCells) ? { geoFrom: { x: geo.pos.x, y: geo.pos.y } } : {};
}

function geoActor(ctx: Ctx, actor: Combatant, opts: UsePowerOpts, power?: PowerDef): Combatant {
  const ghostAt = (cell: Cell): Combatant => ({ ...actor, pos: { x: cell.x, y: cell.y, elev: 0 }, sizeCells: 1 });
  // 0.8.348 (F-CONJ): the square a conjuration occupied when it ended into this use (Static Mote Attack).
  if (opts.options?.fromCell) return ghostAt(opts.options.fromCell);
  const origin = power && power.area.kind !== 'personal' && power.area.kind !== 'wall' ? power.area.origin : undefined;
  // 0.8.318 (Specter of Doubt): a melee or ranged stage measured from the primary target ("One creature within 3
  // squares of the primary target") is made from that creature's square.
  if (origin === 'primaryTarget' && (power!.area.kind === 'melee' || power!.area.kind === 'ranged') && opts.primaryTargetId) {
    const primary = ctx.maybe(opts.primaryTargetId);
    if (primary) return ghostAt(primary.pos);
  }
  if (origin === 'conjuration' && opts.origin && conjurationsCreatedBy(power!).length) return ghostAt(opts.origin);
  if (origin === 'conjuration') {
    const conjuration = attackConjuration(ctx, actor, power!, opts);
    return conjuration?.cells.length ? ghostAt(parseKey(conjuration.cells[0])) : actor;
  }
  const cjId = opts.options?.fromConjurationId;
  if (cjId) {
    const cj = ctx.s.conjurations.find(x => x.id === cjId && x.ownerId === actor.id);
    return cj && cj.cells.length ? ghostAt(parseKey(cj.cells[0])) : actor;
  }
  if (!origin) return actor;
  const spot = companionSpot(ctx.s, actor.ownerId ?? actor.id, origin, power!.id);
  if (spot) return ghostAt(spot.cells[0]);
  return actor;
}

/** S7: the companion a power is made from is absent — the use is refused with the card's own words. */
function originMissing(ctx: Ctx, actor: Combatant, power: PowerDef, opts: UsePowerOpts): string | null {
  const origin = power.area.kind !== 'personal' && power.area.kind !== 'wall' ? power.area.origin : undefined;
  if (!origin) return null;
  // pass69 residual 2: `primaryTarget` names a SQUARE the caller already knows (the creature the primary attack
  // hit), not a creature that has to be standing somewhere for the power to exist. Nothing to require.
  if (origin === 'primaryTarget') return null;
  // 0.8.351 (O-GRAMMAR-C item 6): the primary's own origin square, known to the caller.
  if (origin === 'sameOrigin') return null;
  if (origin === 'conjuration') return conjurationsCreatedBy(power).length || attackConjuration(ctx, actor, power, opts)
    ? null : `${power.name}: its conjuration is not up`;
  if (companionSpot(ctx.s, actor.ownerId ?? actor.id, origin, power.id)) return null;
  return origin === 'spirit' ? 'your spirit companion must be present' : origin === 'beast' ? 'your beast companion must be present'
    : origin === 'familiar' ? 'your familiar must be present' : `${power.name}: its conjuration is not up`;
}

/** Session E: the requirement line as a predicate the engine enforces. The
 *  compiled `requires` wins; else the common phrasings; unknown text stays
 *  advisory (null). */
export function requirementPredicate(power: PowerDef): Predicate | null {
  if (power.requires) return power.requires;
  const alternatives = weaponAlternativeRequirement(power.requirement);
  if (alternatives) return alternatives;
  const t = (power.requirement ?? '').toLowerCase();
  if (!t) return null;
  // Twin Strike's ranged alternative does not require an off-hand weapon.
  if (/^(?:you must be )?wielding two melee weapons or a ranged weapon\.?$/i.test(t.replace(/^requirements?:\s*/i, '').trim())) {
    return { kind: 'or', any: [
      { kind: 'and', all: [{ kind: 'attackType', any: ['melee'] }, { kind: 'self.wielding', what: 'offhand' }] },
      { kind: 'attackType', any: ['ranged'] },
    ] };
  }
  const aboutTarget = /\btarget\b/.test(t);
  if (/\bgrabb?(ed|ing)\b/.test(t)) return aboutTarget ? { kind: 'target.has', condition: 'grabbed' } : { kind: 'manual', label: power.requirement! };
  if (/\bprone\b/.test(t)) return aboutTarget ? { kind: 'target.has', condition: 'prone' } : { kind: 'self.has', condition: 'prone' };
  if (/\bbloodied\b/.test(t)) return aboutTarget ? { kind: 'target.isBloodied' } : { kind: 'self.bloodied' };
  if (/\bcharg/.test(t)) return { kind: 'charging' };
  if (/two melee weapons|two weapons|weapon in each hand|off-hand weapon|dual/.test(t)) return { kind: 'self.wielding', what: 'offhand' };
  // 0.8.351 (O-WEAPONS): "wielding a melee weapon in two hands" is the grip (a versatile weapon in both hands counts).
  if (/\bin (?:two|both) hands\b/.test(t)) return { kind: 'self.wielding', what: 'inTwoHands' };
  if (/two-handed/.test(t)) return { kind: 'self.wielding', what: 'twoHanded' };
  if (/\bshield\b/.test(t)) return { kind: 'self.wielding', what: 'shield' };
  if (/light blade/.test(t)) return { kind: 'self.wielding', what: 'lightBlade' };
  if (/crossbow/.test(t)) return { kind: 'self.wielding', what: 'crossbow' };
  if (/\bbow\b/.test(t)) return { kind: 'self.wielding', what: 'bow' };
  if (/\bsling\b/.test(t)) return { kind: 'self.wielding', what: 'sling' };
  if (/shuriken/.test(t)) return { kind: 'self.wielding', what: 'shuriken' };
  return null;
}

function attackKindOf(power: PowerDef): AttackKind {
  if (power.attack?.kind) return power.attack.kind;
  switch (power.area.kind) {
    case 'melee': return 'melee';
    case 'ranged': return 'ranged';
    case 'closeBurst': case 'closeBlast': return 'close';
    case 'areaBurst': case 'wall': return 'area';
    case 'personal': return 'melee';
  }
}

function meleeReach(actor: Combatant, power: PowerDef, weapon0: WeaponInfo | null): number {
  const base = power.area.kind === 'melee' ? power.area.reach : 1;
  const weapon = weaponAndImplementReachWeapon(actor, power, weapon0);
  // 0.8.353 (O-GEAR2): an empty hand with the reach property (`unarmedReach`) reaches as a reach weapon does.
  const weaponReach = power.area.kind === 'melee' && power.area.weapon ? (weapon ? (weapon.reach ?? 1) : (actor.unarmedReach ?? 1)) : 1;
  return Math.max(1, base, weaponReach, power.area.kind === 'melee' && power.area.weapon ? actor.reach : 1) + reachBonus(actor, power);
}

/**
 * 0.8.348 (D-TRAITS — a user's Gloom hexblade, mmPvpUic2JpWNR7aqtdI: Spirit Flay refused a target 2 squares away,
 * "reach 1, distance 2", with the Scourge of Exquisite Agony — the Gloom Pact Weapon, a Reach flail — in hand). A
 * "Melee weapon" power that carries BOTH the weapon and the implement keyword is rolled through the implement
 * (`weaponFor`: the adapter's resolved implement), and the implement has no reach of its own — so the wielded weapon's
 * Reach was never read. The pact weapon's own rule: "When you use a power associated with your pact weapon and the power
 * has both the weapon and the implement keyword, you are considered to be wielding both your pact weapon and your
 * implement"; the swing is the weapon's, and so is its reach. The reach is the held melee weapon's (main hand first,
 * then the off hand), never a ranged weapon's or a shield's. Anything else keeps the weapon `weaponFor` chose.
 */
function weaponAndImplementReachWeapon(actor: Combatant, power: PowerDef, weapon: WeaponInfo | null): WeaponInfo | null {
  if (power.area.kind !== 'melee' || !power.area.weapon) return weapon;
  const kw = power.keywords.map(k => k.toLowerCase());
  if (!kw.includes('weapon') || !kw.includes('implement')) return weapon;
  if (weapon && weapon !== actor.implement) return weapon;
  const held = [actor.weapon, actor.offHand].filter((w): w is WeaponInfo => !!w && !w.shield && w !== actor.implement && !isRangedWeapon(w));
  if (held.length === 0) return weapon;
  return held.reduce((best, w) => ((w.reach ?? 1) > (best.reach ?? 1) ? w : best), held[0]);
}

/** 0.8.330 (`ModifierApplies` 'reach' — Masterful Spiral, Aspect of Majesty, the guardian forms): squares a timed or
 *  standing effect adds to the owner's melee reach with this power. The predicates the grammar writes for it are about
 *  the power alone (melee; not a weapon attack), judged here without a target; anything else fails closed. Typed
 *  bonuses of one type do not stack (the highest counts); untyped ones add. */
function reachBonus(actor: Combatant, power: PowerDef): number {
  if (power.area.kind !== 'melee') return 0;
  const judge = (p: Predicate): boolean => {
    switch (p.kind) {
      case 'always': return true;
      case 'attackType': return p.any.includes('melee');
      case 'keyword': return power.keywords.some(k => p.any.includes(k.toLowerCase()));
      case 'not': return !judge(p.p);
      case 'and': return p.all.every(judge);
      case 'or': return p.any.some(judge);
      default: return false;
    }
  };
  let untyped = 0;
  const typed = new Map<string, number>();
  for (const m of activeModifiers(actor, power)) {
    if (m.applies !== 'reach' || (m.predicate && !judge(m.predicate))) continue;
    if (m.type === 'untyped') untyped += m.value;
    else typed.set(m.type, Math.max(typed.get(m.type) ?? 0, m.value));
  }
  return Math.max(0, untyped + [...typed.values()].reduce((a, b) => a + b, 0));
}

function rangedRange(power: PowerDef, weapon: WeaponInfo | null): { normal: number; long: number } {
  if (power.area.kind !== 'ranged') return { normal: 10, long: 20 };
  if (power.area.weapon && weapon?.ranged) return { normal: weapon.ranged.normal, long: weapon.ranged.long };
  return { normal: power.area.range, long: power.area.long ?? power.area.range };
}

// ── Target legality ───────────────────────────────────────────────────────

export interface TargetPlan {
  legal: boolean;
  reasons: string[];
  /** Ordered chosen targets. */
  targets: Combatant[];
  /** Every legal candidate (preview). */
  candidates: Combatant[];
  areaCells: Cell[];
  origin: Cell | null;
  longRange: Set<CombatantId>;
  /** 0.8.309 (Dual Strike): the creatures the seat named BEYOND the primary's own count, for a card whose
   *  secondary stage takes a target of its own ("One creature other than the primary target"). The card really
   *  does hit two creatures, and a seat tapping both was refused ("Dual Strike targets one creature, not 2")
   *  because the count is the PRIMARY's. The surplus is handed to the secondary instead of rejected. */
  secondaryTargets?: Combatant[];
}

/**
 * RC p.246, Opportunity Attacks: "Ranged and Area Powers: Using a ranged or an area power provokes opportunity
 * attacks." A FEAT may print an exception to it — Staff Expertise (HotFL/HotFK): "when you make a ranged or an
 * area attack with a staff as an implement, you don't provoke opportunity attacks for doing so."
 * `Passives.noProvokeAttacks` carries the ones the feature grammar read; the scope is judged HERE, against this
 * attack and the thing in hand now, so putting the staff away brings the opportunity attack back.
 */
function rangedProvokeSuppressed(ctx: Ctx, actor: Combatant, power: PowerDef, kind: AttackKind, opts: UsePowerOpts): string | null {
  if (kind !== 'ranged' && kind !== 'area') return null;
  for (const np of actor.passives.noProvokeAttacks ?? []) {
    if (!np.kinds.includes(kind)) continue;
    if (!np.predicate) continue;
    // 0.8.331: an exemption for the attack's TARGETS alone is `provokeExemptTargets`'s, never the whole provocation.
    if (np.fromTargets || np.fromDesignated) continue;
    if (np.powerNames?.length && !np.powerNames.includes(power.name.toLowerCase())) continue;
    const ec: EvalContext = {
      state: ctx.s, terrain: ctx.terrain(), attacker: actor, target: null, power, attackKind: kind,
      weapon: weaponFor(actor, power, opts.options), charging: false, isOpportunityAttack: false, ca: false, flanking: false,
    };
    if (evalPredicate(np.predicate, ec, opts.options?.manualOverrides?.[power.id]).applies === true) return np.source;
  }
  return null;
}

function countOf(power: PowerDef): number {
  const c = power.targets.count;
  if (typeof c === 'number') return c;
  return c === 'one' ? 1 : c === 'two' ? 2 : c === 'three' ? 3 : Infinity;
}

/**
 * pass69 (object targets) — is this combatant a destructible delve object standing on
 * the board? Trap attackers (`stationary`, no `objectTarget`) are NOT: they keep their
 * Session D invisibility. A destroyed object is `removed` and drops out with the rest.
 */
export function isAttackableObject(c: Combatant): boolean {
  return c.kind === 'object' && c.objectTarget === true && !c.status.dead && !c.status.removed && c.hp > 0;
}

/**
 * pass69 — may this power be aimed at an object at all?
 *
 * RC "Attacking Objects" / PHB p.64: a power reaches an object only when its target line
 * says so. Two ways it can say so — a line that targets objects outright
 * (`filter: 'object'`, "one door") and a line that names both ("one creature or object",
 * `includesObjects`) — plus the standing permission that a character may always take a
 * swing at a thing: a MELEE OR RANGED BASIC ATTACK. Anything else refuses, and says why.
 *
 * An attack against an object's WILL cannot land whatever a copied statblock left in the
 * field: the DMG gives objects AC, Fortitude and Reflex and no Will. (The Ward-stone's
 * `will` is an artifact of the generator reusing a monster statblock, not a stat anybody
 * designed.)
 *
 * What this deliberately does NOT do: sweep objects into every fireball. RC leaves an
 * area attack's effect on the scenery to the DM ("at the DM's discretion"), and making it
 * automatic would silently change the outcome of every close burst already recorded. An
 * area power whose target line admits objects DOES catch them in its cells.
 */
export function admitsObjects(power: PowerDef): boolean {
  if ((power.attack?.vs ?? 'ac') === 'will') return false;
  return power.targets.filter === 'object' || power.targets.includesObjects === true || !!power.basic;
}

function sideOk(actor: Combatant, t: Combatant, filter: PowerDef['targets']['filter'], inArea: boolean, objectsOk = false): boolean {
  // pass69: an object is admitted by the power's target line, not by whose side it is on
  // (it is seated 'enemy' so the `kind === 'object'` guards everywhere else keep working).
  if (t.kind === 'object') return objectsOk && isAttackableObject(t);
  switch (filter) {
    case 'enemy': return t.side !== actor.side;
    case 'ally': return t.side === actor.side && t.id !== actor.id;
    case 'allyOrSelf': return t.side === actor.side;
    case 'self': return t.id === actor.id;
    case 'creature': return t.id !== actor.id || inArea;
    case 'object': return false;
  }
}

/** pass69: combatants in an area, objects included when the power's line admits them
 *  (`combatantsInCells` skips every object — traps must stay out of area effects). */
function targetsInCells(ctx: Ctx, cells: Cell[], objectsOk: boolean): Combatant[] {
  const out = combatantsInCells(ctx.s, cells);
  if (!objectsOk) return out;
  const set = new Set(cells.map(keyOf));
  for (const c of Object.values(ctx.s.combatants)) {
    if (!isAttackableObject(c)) continue;
    if (footprintCells(c.pos, c.sizeCells).some(f => set.has(keyOf(f)))) out.push(c);
  }
  return out;
}

/**
 * 0.8.317 (E1 fix round — ONE catch rule): the creatures an area of this power placed on `cells` CATCHES — the
 * candidates `planTargets` takes for a close burst, a close blast, an area burst or a wall, the count
 * `bestBlastAnchor` scores a blast placement by, and the count `areaPlacementOptions` offers a seat. The three used
 * to spell the rule out separately, so a filter added to one (who a placement can reach) could leave the seat offered
 * a placement the attack would then refuse, or the engine's own default placed where it catches nobody.
 * `origin` is where the area was placed: the user's own square for a close area, the anchor square of a blast, the
 * centre of an area burst. `objAdmit` is `planTargets`' own object rule (a thing the seat aimed at); the placement
 * readers count creatures only, as they always have.
 * The height rule (lane E2, "an area reaches as far up as it reaches across") lives here too, so the use, the
 * engine's default and the seat's options all apply it.
 */
function areaCaught(ctx: Ctx, actor: Combatant, power: PowerDef, cells: Cell[], origin: Cell | null, objAdmit: (c: Combatant) => boolean = () => false, aimedId: CombatantId | null = null): Combatant[] {
  const objectsOk = admitsObjects(power);
  const inArea = power.area.kind === 'areaBurst' || power.area.kind === 'wall';
  const caught = targetsInCells(ctx, cells, objectsOk)
    .filter(c => sideOk(actor, c, power.targets.filter, inArea, objectsOk) && (isTargetable(c) || objAdmit(c)) && targetRestrictionMet(ctx, actor, c, power));
  // 0.8.317 (round 2, lane E2): an area reaches as far UP as it reaches across. A flyer high over the fight is not in
  // the cloud below it. The test is the creature's whole COLUMN against the area's vertical reach (a Large creature's
  // head is a square above its feet), measured from where the area starts:
  //  - a close burst N: N squares above the user's head and below its feet;
  //  - a close blast N: a cube N on a side that shares a level with the user, so N − 1 squares beyond its column;
  //  - an area burst N: N squares either way of its origin square, which is up in the air when the burst is centred
  //    on a creature that is (`burstOriginLevel`: the aimed creature first, else whoever holds the square), else on
  //    the ground.
  // Here, not in planTargets alone, so the use, the engine's default placement and the seat's options agree.
  if (power.area.kind === 'closeBurst' || power.area.kind === 'closeBlast' || (power.area.kind === 'areaBurst' && origin)) {
    const n = power.area.size;
    let low: number, high: number;
    if (power.area.kind === 'areaBurst') { const level = burstOriginLevel(ctx, origin!, aimedId); low = level - n; high = level + n; }
    else if (power.area.kind === 'closeBurst') { low = heightOf(actor) - n; high = topOf(actor) + n; }
    else { low = heightOf(actor) - (n - 1); high = topOf(actor) + (n - 1); }
    return caught.filter(c => c.id === actor.id || inVerticalBand(c, low, high));
  }
  return caught;
}

/**
 * 0.8.342 (0.8.333 #9 — "a dominated creature can target itself with its basic attacks"): an attack power whose
 * targets are named one by one (melee, ranged) never names its own user unless its target line says "you" (`self`,
 * `allyOrSelf`). RC: a melee attack reaches the squares ADJACENT to the attacker, and no creature is adjacent to itself; a
 * "one creature" / "one enemy" target is another creature. Domination grants no exception (RC p.230: the creature's allies
 * remain its allies and it is not one of its own targets). Area attacks are untouched: an area burst the user stands in
 * catches it when its line says "each creature". Null when the use may target its user.
 */
/** 0.8.348 D-RUNS: a "one creature" card that makes no attack and heals its target may name its user (see planTargets). */
export function healsOneCreatureSelfOk(power: PowerDef): boolean {
  if (power.attack || power.targets.filter !== 'creature') return false;
  if (power.area.kind !== 'melee' && power.area.kind !== 'ranged' && power.area.kind !== 'closeBurst') return false;
  const healsTarget = (list: readonly Effect[] | undefined): boolean => (list ?? []).some(e => e.kind === 'heal' && (e.who ?? 'target') === 'target');
  return healsTarget(power.effect) || healsTarget(power.hit);
}

export function selfTargetRefusal(actor: Combatant, power: PowerDef): string | null {
  if (!power.attack || (power.area.kind !== 'melee' && power.area.kind !== 'ranged')) return null;
  if (power.targets.filter === 'self' || power.targets.filter === 'allyOrSelf') return null;
  return power.area.kind === 'melee'
    ? `${actor.name} cannot attack itself with ${power.name}: a melee attack reaches adjacent squares, and no creature is adjacent to itself`
    : `${actor.name} cannot attack itself with ${power.name}: an attack's target is another creature unless its target line names "you"`;
}

export function planTargets(ctx: Ctx, actorIn: Combatant, power: PowerDef, opts: UsePowerOpts): TargetPlan {
  // 0.8.330 (lane pn-wrong-auto-2): a granted card bound to the granting power's target acts on that creature, whatever
  // the seat's press names (a personal card is pressed for its user). One gone from the fight leaves nothing to act on.
  if (power.boundTargetId) {
    const b = ctx.maybe(power.boundTargetId);
    const here = !!b && !b.status.dead && !b.status.removed;
    return { legal: here, reasons: here ? [] : [`${b?.name ?? 'the target'} is no longer in the fight`], targets: here ? [b!] : [], candidates: here ? [b!] : [], areaCells: [], origin: null, longRange: new Set() };
  }
  const t = ctx.terrain();
  const actor = geoActor(ctx, actorIn, opts, power);
  const weapon = weaponFor(actor, power, opts.options);
  const reasons: string[] = [];
  // pass69 (object targets): a power whose line admits objects sees the board's
  // destructible objects beside its creatures; every other power sees exactly what it saw.
  const objectsOk = admitsObjects(power);
  // A BASIC attack may be AIMED at an object — it is never auto-picked as one. The brain
  // and every "each creature in the burst" sweep choose from `candidates`, and a dungeon's
  // own monsters must not decide to shoot their ward stone, nor a hero's cleave wander
  // into the furniture. A power whose TARGET LINE names objects ("one creature or object",
  // "one object") sweeps them like any other target.
  const aimed = new Set(opts.targetIds ?? []);
  const objAdmit = (c: Combatant): boolean => objectsOk && isAttackableObject(c)
    && (power.targets.filter === 'object' || power.targets.includesObjects === true || aimed.has(c.id));
  const living = ctx.living().filter(c => isTargetable(c) || objAdmit(c));
  const longRange = new Set<CombatantId>();
  const chosen = opts.targetIds ?? [];
  let candidates: Combatant[] = [];
  let areaCells: Cell[] = [];
  let origin: Cell | null = null;
  /** 0.8.317 (E1): creatures a LATER swing may name beyond the reach, for a card that moves between its swings. */
  let laterOk: Set<CombatantId> | null = null;
  if (opts.trapTargets && opts.targetIds?.length) {
    const chosenSet = new Set(opts.targetIds);
    const picked = living.filter(c => chosenSet.has(c.id) && targetRestrictionMet(ctx,actor,c,power) && !(c.id === actor.id && selfTargetRefusal(actor, power)));
    return { legal: picked.length > 0, reasons: picked.length ? [] : ['nobody to spring on'], targets: picked, candidates: picked, areaCells: [], origin: null, longRange };
  }
  const visibleTo = (c: Combatant): boolean => c.side === actor.side || c.id === actor.id
    || (!hiddenFrom(c, actor) && (c.status.seenBy.includes(actor.side) || combatantsSee(t, actor, c)));
  // S5 (move.shiftBeforeAfter / attack.basicAttackWrap): a move the actor makes BEFORE the attack — or the charge a
  // card requires — lets the target start that much farther away; once the move is made the real reach applies.
  const extra = opts.afterBefore || opts.charging ? 0 : beforeReach(ctx, actor, power);

  switch (power.area.kind) {
    case 'personal': {
      candidates = [actor];
      break;
    }
    case 'melee': {
      const reach = meleeReach(actor, power, weapon) + extra;
      // Session E: a wall segment between adjacent squares stops a swing —
      // melee needs line of effect from some footprint cell of the attacker.
      const loe = (c: Combatant): boolean => c.id === actor.id || extra > 0 || meleeLineOfEffect(t, actor.pos, actor.sizeCells, c.pos, c.sizeCells);
      candidates = living.filter(c => sideOk(actor, c, power.targets.filter, false, objectsOk) && visibleTo(c) && withinReach(actor, c, reach) && loe(c));
      // 0.8.317 (E1, Vault the Fallen): a card that moves the actor BETWEEN its swings lets a LATER target stand
      // that many squares beyond the reach — the second target is what the shift is for. The first target still
      // needs the reach as it is; each later swing re-measures after the move (`runSwings`).
      if (chosen.length > 1 && !opts.afterBefore) {
        const between = betweenReach(ctx, actor, power);
        if (between > 0) laterOk = new Set(living.filter(c => sideOk(actor, c, power.targets.filter, false, objectsOk) && visibleTo(c) && withinReach(actor, c, reach + between)).map(c => c.id));
      }
      break;
    }
    case 'ranged': {
      const r = rangedRange(power, weapon);
      candidates = living.filter(c => {
        if (!sideOk(actor, c, power.targets.filter, false, objectsOk) || !visibleTo(c)) return false;
        const d = distanceBetween(actor, c);
        if (d > r.long + extra) return false;
        // 0.8.330 (WsWmnyiuDTrt46rdx9X6 — Deft Strike: "let me designate the square i move to with the special
        // rule, then determine LoS to enemy from there"): a card that moves its user BEFORE the attack is aimed from where
        // that move can take it — a target out of sight from here but in sight from a square the move reaches may be
        // named. Once the move is made the targets are planned again from the square the seat chose (`runBefore`), and
        // one still out of sight there loses the attack, as one out of reach always has.
        // 0.8.353 (O-CONJ-D): or seen from a square the actor sees from, with line of effect from its own (the fragment).
        if (!seenForTargeting(ctx.s, t, actor, c) && !(extra > 0 && seenFromBeforeMove(ctx, t, actor, power, c, extra))) return false;
        if (d > r.normal + extra) longRange.add(c.id);
        return true;
      });
      break;
    }
    case 'closeBurst': {
      areaCells = closeBurstCells(t, actor.pos, actor.sizeCells, power.area.size);
      // 0.8.317 (E1 fix round): who the burst catches is the one catch rule (`areaCaught`); seeing them is this use's.
      candidates = areaCaught(ctx, actor, power, areaCells, { x: actor.pos.x, y: actor.pos.y }, objAdmit).filter(c => visibleTo(c) || power.targets.count === 'each');
      // "You or one ally in the burst": the burst excludes the user's own
      // squares, but the target line includes the user (Healing Word).
      if ((power.targets.filter === 'allyOrSelf' || power.targets.filter === 'self') && !candidates.some(c => c.id === actor.id)) candidates.push(actor);
      break;
    }
    case 'closeBlast': {
      let anchor = opts.origin ?? (opts.cells && opts.cells[0]) ?? null;
      if (!anchor && (opts.free || actor.controller === 'brain')) anchor = bestBlastAnchor(ctx, actor, power, chosen[0] ?? null);
      if (!anchor) { reasons.push('blast needs an origin (its top-left square)'); break; }
      const blast = closeBlastCells(t, actor.pos, actor.sizeCells, anchor, power.area.size);
      if (!blast.legal) { reasons.push(blast.reason ?? 'illegal blast placement'); break; }
      origin = anchor;
      areaCells = blast.cells;
      candidates = areaCaught(ctx, actor, power, areaCells, anchor, objAdmit);
      break;
    }
    case 'areaBurst': case 'wall': {
      const o = opts.origin ?? (opts.cells && opts.cells[0]) ?? null;
      const within = power.area.kind === 'areaBurst' ? power.area.within : power.area.within;
      if (!o) {
        // Single chosen target: centre the burst on it.
        const first = chosen[0] ? ctx.maybe(chosen[0]) : null;
        if (first) { origin = { x: first.pos.x, y: first.pos.y }; }
        else { reasons.push('area attack needs an origin square'); break; }
      } else origin = o;
      const dist = footprintCells(actor.pos, actor.sizeCells).reduce((m, f) => Math.min(m, Math.max(Math.abs(f.x - origin!.x), Math.abs(f.y - origin!.y))), Infinity);
      if (dist > within) { reasons.push(`origin is ${dist} squares away; range is ${within}`); break; }
      // 0.8.317 (round 2, review): a burst centred on a creature up in the air is centred up there, and the range to
      // its origin square counts that height the way a ranged attack's does.
      if (power.area.kind === 'areaBurst') {
        const level = burstOriginLevel(ctx, origin, chosen[0] ?? null);
        const up = Math.max(0, level - topOf(actor), heightOf(actor) - level);
        if (up > within) { reasons.push(`origin is ${up} squares away (${up} ${level > heightOf(actor) ? 'up' : 'down'} — the height counts); range is ${within}`); break; }
      }
      if (!sightToSquare(t, actor, origin, power.area.kind === 'areaBurst' ? burstOriginLevel(ctx, origin, chosen[0] ?? null) : (ctx.s.battlefield.elevation?.[keyOf(origin)] ?? 0))) { reasons.push('no line of sight to the origin square'); break; }
      areaCells = power.area.kind === 'areaBurst' ? areaBurstCells(t, origin, power.area.size) : (opts.cells ?? [origin]);
      candidates = areaCaught(ctx, actor, power, areaCells, origin, objAdmit, chosen[0] ?? null);
      break;
    }
  }
  // 0.8.348 D-RUNS (the maintainer's decision, Nov 3 — FwVcpWYaKnjUFIL5rHWn, Lay on Hands; iVg9UzWNZlzKN0uEwGWS):
  // the Rules Compendium's targeting counts the user among "one creature" unless the card says ally, enemy or "another"
  // creature. For a card that makes no attack and heals its target — Lay on Hands ("Target: One creature"), Cure Light
  // Wounds and the "one creature" heals — the user is a legal target: the paladin spends the surge and regains hit points
  // as the target. 0.8.319 had kept the user out (a melee touch reaches adjacent squares). Attacks are unchanged
  // (`selfTargetRefusal`), and an area that catches its user already lists it.
  if (healsOneCreatureSelfOk(power) && !candidates.some(c => c.id === actor.id) && isTargetable(actor)) candidates.push(actor);
  candidates=candidates.filter(c=>targetRestrictionMet(ctx,actor,c,power));
  // 0.8.330: `visible` is the seeing half alone ("any enemy you can see" — Armor of Dark Majesty).
  if (power.targets.nearestVisible || power.targets.visible) {
    // 0.8.331: the one sight predicate (`seesCreature`) — a Large creature with one square outside the cloud is seen.
    // 0.8.353 (O-CONJ-D): or from a square the actor sees from (Shaped Consciousness's fragment).
    candidates = candidates.filter(c => seesCreatureFromAnyEye(ctx.s, t, actor, c));
  }
  if (power.targets.nearestVisible) {
    const nearest = Math.min(...candidates.map(c => footprintDistance(actor.pos, actor.sizeCells, c.pos, c.sizeCells)));
    candidates = candidates.filter(c => footprintDistance(actor.pos, actor.sizeCells, c.pos, c.sizeCells) === nearest);
  }
  // S5 (attack.secondaryProse): "One creature other than the primary target".
  if (opts.excludeIds?.length) candidates = candidates.filter(c => !opts.excludeIds!.includes(c.id));
  const max = countOf(power);
  let targets: Combatant[];
  /** 0.8.309: creatures the seat named for the SECONDARY stage (see the split below). */
  let secondaryTargets: Combatant[] = [];
  if (max === Infinity || (power.targets.count === 'each')) {
    targets = candidates;
  } else if (chosen.length === 0) {
    targets = [];
    // 0.8.353 (T-WALLS2): an area card whose target line COUNTS creatures ("One creature in burst" — Spirit Storm; "one
    // creature in the wall") and whose Effect lays a zone, a wall or a conjuration is placed on squares where nobody it could
    // target stands: the Effect happens with no target (RC: an area power's Effect occurs even when no target is in it).
    // With somebody there, the pick is still asked for.
    const emptyPlacement = candidates.length === 0 && !!areaCells?.length && isAreaShape(power) && laysArea(power);
    if (power.kind === 'attack' && power.area.kind !== 'personal' && !emptyPlacement) reasons.push('choose a target');
  } else {
    targets = [];
    for (const id of chosen) {
      const c = ctx.maybe(id);
      if (!c) { reasons.push(`no such target ${id}`); continue; }
      // 0.8.342 (a dominated creature's basic attack aimed at itself): said in the rule's own words rather than
      // "out of reach (distance 0)" (`selfTargetRefusal`).
      const self = c.id === actor.id ? selfTargetRefusal(actor, power) : null;
      if (self) { reasons.push(self); continue; }
      // 0.8.317 (E1): a later target within the reach plus the between-swing move is legal to name.
      const later = targets.length > 0 && !!laterOk?.has(id) && targetRestrictionMet(ctx, actor, c, power);
      if (!candidates.some(x => x.id === id) && !later) {
        reasons.push(targetProblem(ctx, t, actor, c, power, weapon, longRange));
        continue;
      }
      if (!targets.some(x => x.id === id)) targets.push(c);
    }
    // 0.8.309 (Dual Strike): a card whose SECONDARY stage takes a creature of its own hits one more than its
    // printed count, and a seat naming both was being refused for it. The surplus goes to the secondary rather
    // than back to the seat: the first `max` are the primary's, and what follows is what the secondary swings
    // at. Only for a stage that must pick somebody ELSE — a secondary aimed at the primary target has nothing
    // to name — and only up to the stage's own count, so a third id is still the error it always was.
    const secondaryRoom = power.secondary?.targets.exclude === 'primaryTarget' ? countOf(power.secondary) : 0;
    if (targets.length > max && secondaryRoom > 0 && targets.length <= max + secondaryRoom) {
      secondaryTargets = targets.slice(max);
      targets = targets.slice(0, max);
    }
    if (targets.length > max) reasons.push(`${power.name} targets ${max === 1 ? 'one creature' : `up to ${max} creatures`}, not ${targets.length}`);
    // 0.8.353 (T-TARGET, Split the Tree — "Two creatures within 3 squares of each other"): the picks together must
    // keep the card's distance from each other (`TargetSpec.mutual`).
    const why = mutualTargetsProblem(power, targets);
    if (why) reasons.push(why);
  }
  // 0.8.353 (T-TARGET): a target line the compiler could not read for this shape is refused, never swung at everyone.
  if (power.targets.unread && !opts.trapTargets) reasons.push(power.targets.unread);
  return { legal: reasons.length === 0, reasons, targets, candidates, areaCells, origin, longRange, ...(secondaryTargets.length ? { secondaryTargets } : {}) };
}

/** 0.8.317 (round 2, review): the level an area burst's origin square is at — the level of the creature whose space the
 *  burst is centred on (a fireball aimed at a flyer bursts up where the flyer is; the aimed target first), else the
 *  ground under the square. */
function burstOriginLevel(ctx: Ctx, origin: Cell, aimedId: CombatantId | null): number {
  const holds = (c: Combatant): boolean => footprintCells(c.pos, c.sizeCells).some(f => f.x === origin.x && f.y === origin.y);
  const aimed = aimedId ? ctx.maybe(aimedId) : null;
  const at = aimed && !aimed.status.dead && holds(aimed) ? aimed : ctx.living().find(holds) ?? null;
  return at ? heightOf(at) : (ctx.s.battlefield.elevation?.[keyOf(origin)] ?? 0);
}

/** 0.8.317 (round 2, review): what a reach or range refusal adds when it is the HEIGHT that puts the creature out of
 *  it (a flyer, a ledge on a painted map) — the square count alone reads as a mistake when the target is next to you. */
function heightWords(actor: Combatant, c: Combatant): string {
  const up = verticalGap(actor, c);
  if (up <= footprintDistance(actor.pos, actor.sizeCells, c.pos, c.sizeCells)) return '';
  return ` — ${c.name} is ${up} square${up === 1 ? '' : 's'} ${heightOf(c) > heightOf(actor) ? 'up' : 'down'}, and the height counts`;
}

/** After a pre-attack interrupt: is `c` still a legal target for this swing?
 *  Null when it is; otherwise the reason the attack is lost. Only reach,
 *  range and line of sight/effect can change under an interrupt. */
function targetLostAfterInterrupt(ctx: Ctx, actor: Combatant, c: Combatant, power: PowerDef, weapon: WeaponInfo | null): string | null {
  if(!targetRestrictionMet(ctx,actor,c,power))return 'target restriction changed during the interrupt';
  const t = ctx.terrain();
  if (power.area.kind === 'melee') {
    const reach = meleeReach(actor, power, weapon);
    if (!withinReach(actor, c, reach)) return `${c.name} is out of reach (reach ${reach}, distance ${distanceBetween(actor, c)})${heightWords(actor, c)}`;
    if (!meleeLineOfEffect(t, actor.pos, actor.sizeCells, c.pos, c.sizeCells)) return `a wall is between you and ${c.name}`;
    return null;
  }
  if (power.area.kind === 'ranged') {
    const r = rangedRange(power, weapon);
    const d = distanceBetween(actor, c);
    if (d > r.long) return `${c.name} is out of range (${d} squares, range ${r.normal}/${r.long})${heightWords(actor, c)}`;
    if (!seenForTargeting(ctx.s, t, actor, c)) return `no line of sight to ${c.name}`;
    return null;
  }
  return null;
}

/** 0.8.348 (D-SIGHT): a close burst, close blast, area burst or wall — an attack whose creatures are those its squares
 *  hold, not ones named by reach or range. */
function isAreaShape(power: PowerDef): boolean {
  const k = power.area.kind;
  return k === 'closeBurst' || k === 'closeBlast' || k === 'areaBurst' || k === 'wall';
}

/**
 * 0.8.348 (D-SIGHT; HOTFIX-WATCH-DEFERRED A, open since 0.8.244): is `c` out of the squares its area attack was declared
 * on? RC p.236 — an interrupt that invalidates the triggering action loses it; RC p.271 — an area attack affects the
 * creatures in its area. A target that an interrupt (its own Shield-like shift, an ally's slide, a teleport) carried out
 * of every square of the declared burst, blast or wall is no longer in it, and that target's attack is lost the way a
 * melee target shifted out of reach already was. The area stays where it was declared (it is not re-placed), and a
 * target moved INTO it is not added. Null while some square of its space is still one of the area's.
 */
export function outOfDeclaredArea(c: Combatant, cells: readonly Cell[]): string | null {
  if (!cells.length) return null;
  const inside = new Set(cells.map(keyOf));
  return footprintCells(c.pos, c.sizeCells).some(f => inside.has(keyOf(f))) ? null : `${c.name} is no longer in the area`;
}

function targetRestrictionMet(ctx:Ctx,actor:Combatant,target:Combatant,power:PowerDef):boolean {
  if(power.attack&&forbids(actor,'attacks',target.id,power.attack.kind))return false;
  return !power.targets.predicate || evalPredicate(power.targets.predicate,{
    state:ctx.s,terrain:ctx.terrain(),attacker:actor,target,power,attackKind:power.attack?.kind??null,
    weapon:actor.weapon??null,charging:false,isOpportunityAttack:false,ca:false,flanking:false,
  }).applies===true;
}

function targetProblem(ctx: Ctx, t: Terrain, actor: Combatant, c: Combatant, power: PowerDef, weapon: WeaponInfo | null, longRange: Set<string>): string {
  void longRange;
  // pass69 (object targets): say what is actually wrong with aiming at a thing. The old
  // answer was `no such target <id>` — literally true then (the object had no combatant
  // row at all) and useless to read (FpEwntQeCzR61319qS9o).
  if (c.kind === 'object') {
    // A trap's attacker and a broken object keep the words they already had — the guard
    // is unchanged, and `world-layer` / `turret-traps` assert on this phrase.
    if (!isAttackableObject(c)) return `${c.name} cannot be targeted`;
    if ((power.attack?.vs ?? 'ac') === 'will') return `${c.name} is an object and has no Will defense`;
    if (!admitsObjects(power)) return `${power.name} targets creatures, not objects — a basic attack can be made against ${c.name}`;
  } else if (!isTargetable(c)) return has(c, 'removedFromPlay') ? `${c.name} is removed from play and cannot be targeted` : `${c.name} cannot be targeted`;
  if (hiddenFrom(c, actor)) return `${c.name} is hidden`;
  if (c.side !== actor.side && !c.status.seenBy.includes(actor.side)) return `${c.name} has not been seen`;
  if(!targetRestrictionMet(ctx,actor,c,power))return `${c.name} does not meet the power's target restriction`;
  if (!sideOk(actor, c, power.targets.filter, true, admitsObjects(power))) return `${c.name} is not a legal target (${power.targets.filter})`;
  if (power.area.kind === 'melee') {
    const reach = meleeReach(actor, power, weapon);
    if (withinReach(actor, c, reach) && !meleeLineOfEffect(t, actor.pos, actor.sizeCells, c.pos, c.sizeCells)) return `a wall is between you and ${c.name}`;
    return `${c.name} is out of reach (reach ${reach}, distance ${distanceBetween(actor, c)})${heightWords(actor, c)}`;
  }
  if (power.area.kind === 'ranged') {
    const r = rangedRange(power, weapon);
    const d = distanceBetween(actor, c);
    if (d > r.long) return `${c.name} is out of range (${d} squares, range ${r.normal}/${r.long})${heightWords(actor, c)}`;
    if (!seenForTargeting(ctx.s, t, actor, c)) return `no line of sight to ${c.name}`;
  }
  if (power.area.kind === 'closeBurst' || power.area.kind === 'closeBlast' || power.area.kind === 'areaBurst') return `${c.name} is not in the area (line of effect)`;
  return `${c.name} is not a legal target`;
}

/** Engine-chosen blast anchor: the legal placement catching the most
 *  legal targets (preferring one that includes `preferId`). */
function bestBlastAnchor(ctx: Ctx, actor: Combatant, power: PowerDef, preferId: CombatantId | null): Cell | null {
  if (power.area.kind !== 'closeBlast') return null;
  const t = ctx.terrain();
  const n = power.area.size;
  let best: Cell | null = null, bestScore = -1;
  for (let y = actor.pos.y - n; y <= actor.pos.y + actor.sizeCells; y++) {
    for (let x = actor.pos.x - n; x <= actor.pos.x + actor.sizeCells; x++) {
      const anchor = { x, y };
      const blast = closeBlastCells(t, actor.pos, actor.sizeCells, anchor, n);
      if (!blast.legal) continue;
      // 0.8.317 (E1 fix round): the one catch rule, so the default never lands where the use would catch nobody.
      const inside = areaCaught(ctx, actor, power, blast.cells, anchor);
      const score = inside.length * 10 + (preferId && inside.some(c => c.id === preferId) ? 5 : 0);
      if (score > bestScore) { bestScore = score; best = anchor; }
    }
  }
  return bestScore > 0 ? best : null;
}

/**
 * 0.8.317 (E1 — "the blast anchor is the engine's, not the seat's"): every legal PLACEMENT of a power's own area the
 * engine would otherwise pick for a use that named none — a close blast's anchor squares, an area burst's origin
 * squares within range and sight — each with the enemies it would catch, and ordered so the FIRST is the placement
 * the engine takes by itself: `bestBlastAnchor`'s for a blast (most legal targets, the preferred creature breaking
 * ties), the preferred creature's own square for an area burst (what `planTargets` centres on). Placements that catch
 * nothing the card may target are left out.
 * 0.8.317 (E1 fix round): who a placement catches is the one catch rule (`areaCaught`) the use itself applies; and a
 * use that NAMED its targets (a response aimed at the triggering creature, whose card takes a set number of targets
 * rather than "each" creature in the area) is offered only the placements that catch every one of them — a
 * placement that leaves the aimed creature out would be refused the moment it was chosen.
 */
export function areaPlacementOptions(ctx: Ctx, actor: Combatant, power: PowerDef, preferId: CombatantId | null, mustCatch: readonly CombatantId[] = []): Array<{ cell: Cell; enemies: number }> {
  const t = ctx.terrain();
  const enemiesIn = (list: Combatant[]): number => list.filter(c => c.side !== actor.side).length;
  const catchesNamed = (list: Combatant[]): boolean => mustCatch.every(id => list.some(c => c.id === id));
  const out: Array<{ cell: Cell; enemies: number; score: number; first: boolean }> = [];
  if (power.area.kind === 'closeBlast') {
    const n = power.area.size;
    for (let y = actor.pos.y - n; y <= actor.pos.y + actor.sizeCells; y++) {
      for (let x = actor.pos.x - n; x <= actor.pos.x + actor.sizeCells; x++) {
        const blast = closeBlastCells(t, actor.pos, actor.sizeCells, { x, y }, n);
        if (!blast.legal) continue;
        const caught = areaCaught(ctx, actor, power, blast.cells, { x, y });
        if (!caught.length || !catchesNamed(caught)) continue;
        out.push({ cell: { x, y }, enemies: enemiesIn(caught), score: caught.length * 10 + (preferId && caught.some(c => c.id === preferId) ? 5 : 0), first: false });
      }
    }
  } else if (power.area.kind === 'areaBurst') {
    const within = power.area.within, size = power.area.size;
    const prefer = preferId ? ctx.maybe(preferId) : null;
    for (let y = actor.pos.y - within; y <= actor.pos.y + actor.sizeCells - 1 + within; y++) {
      for (let x = actor.pos.x - within; x <= actor.pos.x + actor.sizeCells - 1 + within; x++) {
        if (x < 0 || y < 0 || x >= t.width || y >= t.height) continue;
        const cell = { x, y };
        // 0.8.318 (review of 0.8.317 round 2): the height counts toward the range to the origin, as the use judges it
        // (`planTargets`) — a square whose creature is up in the air beyond the range is not offered.
        const level = burstOriginLevel(ctx, cell, preferId);
        if (Math.max(0, level - topOf(actor), heightOf(actor) - level) > within) continue;
        if (!sightToSquare(t, actor, cell, level)) continue;
        const caught = areaCaught(ctx, actor, power, areaBurstCells(t, cell, size), cell, undefined, preferId);
        if (!caught.length || !catchesNamed(caught)) continue;
        out.push({ cell, enemies: enemiesIn(caught), score: caught.length * 10 + (preferId && caught.some(c => c.id === preferId) ? 5 : 0), first: !!prefer && prefer.pos.x === x && prefer.pos.y === y });
      }
    }
  }
  out.sort((a, b) => Number(b.first) - Number(a.first) || b.score - a.score || a.cell.y - b.cell.y || a.cell.x - b.cell.x);
  return out.map(({ cell, enemies }) => ({ cell, enemies }));
}

/** Update 2 (Track G, G-b): a striker feature's dice went onto this target in this attack (read back when the hit's
 *  damage has landed — `strikerDamage`). Kept on the attacker, one attack at a time, so a pause between the damage
 *  roll and the hit's reactions does not lose it. */
function noteStrikerDice(actor: Combatant, attackId: string | null | undefined, targetId: CombatantId, which: StrikerFeature): void {
  if (!attackId) return;
  const cur = actor.history.strikerDice?.attackId === attackId ? actor.history.strikerDice.dealt : [];
  if (!cur.some(x => x.targetId === targetId && x.which === which)) cur.push({ targetId, which });
  actor.history.strikerDice = { attackId, dealt: cur };
}

/** Hunter's Quarry / Warlock's Curse dice from the designation itself,
 *  unless a feature trigger already supplied them this round/turn. */
function builtinDesignationDice(ctx: Ctx, actor: Combatant, target: Combatant, supplied: Set<string>, attackId: string): number {
  let total = 0;
  const tier = tierOfLevel(actor.level);
  const expr = `${tier}d6`;
  // SC1 (schema 16): the quarry key clears at the start of the OWNER'S turn (turns.ts), so "used" is its presence.
  if (target.designations.quarryOf === actor.id && !supplied.has('quarry') && actor.history.designationDiceUsedRound['quarry'] == null) {
    const r = rollDice(ctx, expr, { label: "Hunter's Quarry" });
    ctx.emit({ type: 'RollMade', kind: 'damage', combatantId: actor.id, expr, breakdown: r.breakdown, value: r.total, attackId, label: "Hunter's Quarry", dice: r.dice });
    ctx.emit({ type: 'DesignationDice', attackerId: actor.id, targetId: target.id, which: 'quarry', expr, value: r.total, attackId });
    noteStrikerDice(actor, attackId, target.id, 'quarry');
    actor.history.designationDiceUsedRound['quarry'] = ctx.s.round;
    total += r.total;
  }
  const curseKey = `curse:${ctx.turnId() ?? 'none'}`; // Same turn-scoped receipt as feature-trigger damage.
  if (target.designations.cursedBy.includes(actor.id) && !supplied.has('curse') && actor.history.designationDiceUsedRound[curseKey] !== ctx.s.round) {
    const r = rollDice(ctx, expr, { label: "Warlock's Curse" });
    ctx.emit({ type: 'RollMade', kind: 'damage', combatantId: actor.id, expr, breakdown: r.breakdown, value: r.total, attackId, label: "Warlock's Curse", dice: r.dice });
    ctx.emit({ type: 'DesignationDice', attackerId: actor.id, targetId: target.id, which: 'curse', expr, value: r.total, attackId });
    noteStrikerDice(actor, attackId, target.id, 'curse');
    actor.history.designationDiceUsedRound[curseKey] = ctx.s.round;
    total += r.total;
  }
  return total;
}

/**
 * S4 (resource.powerPoints): the card as the chosen augment tier prints it. The tier's fields REPLACE the
 * base power's for THIS use — the area, the targets, the attack line, the keywords, Hit, Miss and Effect —
 * and the id and the name stay the base card's, because it is the same power spent differently. Augment 0
 * (or no pick) is the base card; a cost the card does not print returns null and the use is refused.
 */
export function augmentedPower(power: PowerDef, cost: number | undefined): PowerDef | null {
  if (!cost) return power;
  const tier = power.augments?.find(a => a.cost === cost);
  if (!tier) return null;
  return {
    ...power,
    ...(tier.area ? { area: tier.area } : {}),
    ...(tier.targets ? { targets: tier.targets } : {}),
    ...(tier.attack ? { attack: tier.attack } : {}),
    ...(tier.keywords ? { keywords: tier.keywords } : {}),
    ...(tier.hit ? { hit: tier.hit } : {}),
    ...(tier.miss ? { miss: tier.miss } : {}),
    ...(tier.effect ? { effect: tier.effect } : {}),
    ...(tier.before ? { before: tier.before } : {}),
    ...(tier.notAutomated?.length ? { notAutomated: tier.notAutomated } : {}),
    ...(tier.basicSubstitute ? { basicSubstitute: tier.basicSubstitute } : {}),
  };
}

/**
 * 0.8.330 (Battlemind aspects): the augmentations the actor's stances grant this card (`GrantedAugment`) — "you can
 * use the following augmentation with your battlemind at-will attack powers that are augmentable": an at-will ATTACK
 * power with the Augmentable keyword, of the class the grant names. None while no such stance is up.
 */
export function grantedAugmentsFor(actor: Combatant, power: PowerDef): GrantedAugment[] {
  if (power.usage.kind !== 'atWill' || !power.attack || !power.keywords.some(k => k.toLowerCase() === 'augmentable')) return [];
  const out: GrantedAugment[] = [];
  for (const c of actor.conditions) {
    if (c.kind !== 'stance') continue;
    for (const g of c.data?.grantAugments ?? []) {
      if (g.className && power.className && g.className !== power.className.replace(/^hybrid\s+/, '')) continue;
      out.push(g);
    }
  }
  return out;
}

/**
 * 0.8.330 (Battlemind aspects): the at-will as the granted augmentation makes it — the card AS PRINTED (PHB3 "One at a
 * Time": the grant is one of the at-will's augmentations, never taken with its own tier) with the augmentation's lines
 * ADDED ("This augmentation is in addition to the effects that an at-will power might have; this augmentation doesn't
 * supersede them"): its Effect after the card's, its keywords beside the card's, its one-creature pick on the Hit line
 * when the card makes one attack at one creature (that creature IS the one hit). On a card that can hit more than one,
 * the pick is not made and the use says so. The points come out of the card's own pool like any tier (`usePowerNow`
 * pays `options.augment`). Null when no stance the actor is in grants `from` at `cost` to this card.
 */
export function withGrantedAugment(actor: Combatant, power: PowerDef, cost: number | undefined, from: string): PowerDef | null {
  const g = grantedAugmentsFor(actor, power).find(x => x.cost === (cost ?? 0) && x.from.toLowerCase() === from.toLowerCase());
  if (!g) return null;
  const single = (power.targets.count === 'one' || power.targets.count === 1)
    && (power.targets.attacksPerTarget ?? 1) === 1 && !power.targets.extraAttacks?.length;
  const notes = [
    ...(power.notAutomated ?? []),
    ...(g.notAutomated ?? []).map(n => `${g.from}: ${n}`),
    ...(g.hitOne?.length && !single ? [`${g.from}: augment ${g.cost}: the one creature hit that the augmentation names is your pick on a card with more than one target — not applied`] : []),
  ];
  const keywords = [...power.keywords];
  for (const k of g.keywords ?? []) if (!keywords.some(x => x.toLowerCase() === k.toLowerCase())) keywords.push(k.toLowerCase());
  return {
    ...power,
    keywords,
    hit: single && g.hitOne?.length ? [...power.hit, ...g.hitOne] : power.hit,
    effect: g.effect?.length ? [...power.effect, ...g.effect] : power.effect,
    ...(notes.length ? { notAutomated: notes } : {}),
  };
}

/**
 * 0.8.317 (a trident artificer): the THROWN half of a "Melee or Ranged
 * weapon" card. PHB p.215/p.218: a heavy or light thrown weapon can be used for a ranged weapon attack, so a
 * dual card held with one may be either attack. 0.8.295 bound such a card to its melee half so that a dagger
 * ranger's Fading Strike stopped shooting point-blank (and provoking) — that stays the default; this is the
 * other half, at the weapon's own printed range, for a use whose targets are all beyond the melee reach. Null
 * when the card is not dual, is already ranged (a bow), or the weapon in hand has no throw.
 */
export function thrownHalf(actor: Combatant, power: PowerDef, options?: AttackOptions): PowerDef | null {
  return rangedHalfOf(actor, power, options, false);
}

/** 0.8.342 (round 2): the ranged half of a "Melee or Ranged weapon" card made with the weapon in the hand `options` name —
 *  a thrown weapon (`thrownHalf`), and, when the seat CHOSE the ranged half (`AttackOptions.mode`), a ranged weapon too (a
 *  hand crossbow in the other hand). The engine's own choice still only throws, as before. */
function rangedHalfOf(actor: Combatant, power: PowerDef, options: AttackOptions | undefined, rangedWeaponToo: boolean): PowerDef | null {
  if (!power.dualWeapon || power.area.kind !== 'melee' || !power.attack) return null;
  const weapon = weaponFor(actor, power, options);
  if (!weapon?.ranged) return null;
  const thrown = weapon.heavyThrown || weapon.lightThrown || !!weapon.properties?.some(p => /\bthrown\b/i.test(p));
  if (!thrown && !(rangedWeaponToo && isRangedWeapon(weapon))) return null;
  // 0.8.317 (E1): the card's RANGED half, when it prints its own numbers — "Strength vs. AC (melee) or Dexterity vs.
  // AC (ranged)" rolls the Dexterity total for the throw, and its "1[W] + Dexterity modifier damage (ranged)" adds
  // Dexterity. A card that prints one ability for both halves throws exactly as it stabs.
  const ranged = power.attack.rangedHalf;
  const swapAbility = (list: Effect[]): Effect[] => ranged?.damageAbility
    ? list.map((e, i) => (i === list.findIndex(x => x.kind === 'damage' && (x.who == null || x.who === 'target')) && e.kind === 'damage' && e.damage.ability
      ? { ...e, damage: { ...e.damage, ability: ranged.damageAbility } } : e))
    : list;
  return {
    ...power,
    area: { kind: 'ranged', range: weapon.ranged.normal, long: weapon.ranged.long, weapon: true },
    attack: { ...power.attack, kind: 'ranged', ...(ranged ? { bonus: ranged.bonus } : {}) },
    ...(ranged?.damageAbility ? { hit: swapAbility(power.hit) } : {}),
  };
}

/** 0.8.317: the card as THIS use makes it — the thrown half when every named target is beyond the melee reach
 *  (and a throw could exist at all), the card as bound otherwise. A mixed or empty target list keeps the melee
 *  half: one use is one attack kind. */
export function throwingView(ctx: Ctx, actor: Combatant, power: PowerDef, targetIds: readonly string[] | undefined, options?: AttackOptions): PowerDef {
  // 0.8.331 (5q7iSrscb83CUyYVhOXR #15): the seat named the hand for its ranged basic attack — the card is bound
  // to that hand's weapon for this use (its range, its total, its die), not the hand the bar's binding picked.
  power = basicInHand(actor, power, options?.weapon);
  // 0.8.342 (round 2 — "let me designate the square i move to with the special rule, then determine LoS to enemy
  // from there"): the seat named the half (`AttackOptions.mode`, judged by `attackModeRefusal`). Said nothing, the
  // engine's own choice below stands, unchanged.
  // 0.8.348 (D-WEAPONS): a card bound to the main hand's ranged weapon stabs with the off-hand melee weapon (offHandMeleeHalf.ts).
  if (options?.mode === 'melee') return power.area.kind === 'melee' ? power : offHandMeleeHalf(actor, power) ?? power;
  if (options?.mode === 'ranged') return rangedHalfOf(actor, power, options, true) ?? power;
  const half = thrownHalf(actor, power, options);
  if (!half || !targetIds?.length) return power;
  // The same reach the melee legality judges with — a move the card makes before its attack ("shift 2 squares
  // before the attack", a required charge) brings a farther target within the melee half, and that card must
  // stab after its move, not throw point-blank (review of 0.8.317).
  const reach = meleeReach(actor, power, weaponFor(actor, power, options)) + beforeReach(ctx, actor, power);
  const named = targetIds.map(id => ctx.maybe(id)).filter((c): c is Combatant => !!c);
  if (!named.length || named.some(c => withinReach(actor, c, reach))) return power;
  return half;
}

/** 0.8.342 (round 2): one way to make a "Melee or Ranged weapon" card the seat may pick (`ViewPower.attackModes`). */
export interface AttackModeOption { mode: 'melee' | 'ranged'; hand?: 'main' | 'offHand'; label: string }

/**
 * 0.8.342 (round 2): why the half a seat named for this use (`AttackOptions.mode`) cannot be made — null when it can, or
 * when no half was named. PHB p.215/p.218 ("Melee or Ranged weapon": the power can be used as either, with a melee
 * weapon or a ranged or thrown one): the melee half needs the card bound to a melee weapon in hand; the ranged half a
 * thrown weapon or a ranged weapon in the hand the seat names (the main hand when it names none), and a weapon in the off
 * hand must be one that can be attacked with there (`offHandAttackRefusal`).
 */
export function attackModeRefusal(actor: Combatant, power: PowerDef, options: AttackOptions | undefined): string | null {
  const mode = options?.mode;
  if (!mode) return null;
  if (!power.dualWeapon || !power.attack) return `${power.name} is not a "Melee or Ranged weapon" power — it is made one way only`;
  if (mode === 'melee') {
    return power.area.kind === 'melee' || offHandMeleeHalf(actor, power) ? null : `${power.name} can't be made as a melee attack with ${actor.weapon?.name ?? 'nothing'} in your main hand`;
  }
  if (options?.weapon === 'offHand') {
    const why = offHandAttackRefusal(actor.weapon, actor.offHand, actor.passives.features);
    if (why) return why;
    // 0.8.348 (D-WEAPONS): a card already bound to the main hand's ranged weapon offered "Ranged (Short Sword, thrown)"
    // for an off-hand weapon with no range at all; the off hand's own weapon must be ranged or thrown.
    if (power.area.kind === 'ranged' && !actor.offHand?.ranged) return `${power.name} can't be made as a ranged attack with ${actor.offHand?.name ?? 'nothing'} in your off hand — it needs a ranged or a thrown weapon`;
  }
  if (power.area.kind === 'ranged') return null;
  if (rangedHalfOf(actor, power, options, true)) return null;
  const w = weaponFor(actor, power, options);
  return `${power.name} can't be made as a ranged attack with ${w?.name ?? 'nothing'} in that hand — it needs a ranged or a thrown weapon`;
}

/** 0.8.342 (round 2): the halves of a "Melee or Ranged weapon" card the seat can choose between right now — the melee
 *  half, then the ranged half by each hand that can make it. Empty unless there are at least two to choose from. */
export function attackModeOptions(actor: Combatant, power: PowerDef): AttackModeOption[] {
  if (!power.dualWeapon || !power.attack) return [];
  const out: AttackModeOption[] = [];
  if (!attackModeRefusal(actor, power, { mode: 'melee' })) out.push({ mode: 'melee', label: `Melee (${(power.area.kind === 'melee' ? weaponFor(actor, power, undefined) : actor.offHand)?.name ?? 'unarmed'})` });
  for (const hand of ['main', 'offHand'] as const) {
    if (hand === 'offHand' && (!actor.offHand || actor.offHand.shield)) continue;
    const options: AttackOptions = { mode: 'ranged', ...(hand === 'offHand' ? { weapon: 'offHand' as const } : {}) };
    if (attackModeRefusal(actor, power, options)) continue;
    const half = power.area.kind === 'ranged' ? power : rangedHalfOf(actor, power, options, true);
    const w = weaponFor(actor, half ?? power, options);
    const thrown = !!w && !isRangedWeapon(w);
    out.push({ mode: 'ranged', ...(hand === 'offHand' ? { hand } : {}), label: `Ranged (${w?.name ?? 'weapon'}${thrown ? ', thrown' : ''})` });
  }
  return out.length > 1 ? out : [];
}

/** S4 (resource.powerPoints): the use pool a card draws on, whatever usage word it prints. */
function poolOf(u: PowerDef['usage']): string | undefined {
  return u.kind === 'atWill' || u.kind === 'encounter' || u.kind === 'daily' ? u.pool : undefined;
}

/** S4 (resource.powerPoints): can the actor's pool pay for this card at `cost`? */
export function augmentAffordable(actor: Combatant, power: PowerDef, cost: number): boolean {
  return (actor.usage.pools?.[poolOf(power.usage) ?? 'pp'] ?? 0) >= cost;
}

/** S4 (resource.powerPoints): pay an augment tier out of the pool the card names. 0.8.330: also the payment for a
 *  tier taken as an opportunity attack (Twisted Eye at 1), which is a free use — `usePowerNow` pays nothing there. */
export function payAugment(ctx: Ctx, actor: Combatant, power: PowerDef, cost: number): void {
  const pool = poolOf(power.usage) ?? 'pp';
  const pools = actor.usage.pools ?? (actor.usage.pools = {});
  pools[pool] = Math.max(0, (pools[pool] ?? 0) - cost);
  ctx.note(`${actor.name} augments ${power.name} for ${cost} ${pool} (${pools[pool]} left)`, 'info');
}

/** 0.8.330 (review fixes 2): give back an augment paid for a use that was then refused (`payAugment`'s twin). */
export function refundAugment(ctx: Ctx, actor: Combatant, power: PowerDef, cost: number, why: string): void {
  const pool = poolOf(power.usage) ?? 'pp';
  const pools = actor.usage.pools ?? (actor.usage.pools = {});
  pools[pool] = Math.min(actor.usage.poolMax?.[pool] ?? Infinity, (pools[pool] ?? 0) + cost);
  ctx.note(`${power.name}: not made — ${why}; the ${cost} ${pool} for its augment go back (${pools[pool]} left)`, 'info');
}

/** S4 (item.weaponProperty): what the reload of a `load minor` weapon is paid out of. A minor may be
 *  downgraded from a move, but never from the standard action the shot itself is spending — with only a
 *  standard left the weapon cannot be both fired and reloaded (PH p.218). */
function reloadPayment(actor: Combatant): 'minor' | 'move' | null {
  return actor.actions.minor > 0 ? 'minor' : actor.actions.move > 0 ? 'move' : null;
}

/** S4 (resource.usage): what a use cost, so a refund can give back exactly that and nothing more. */
export interface SpentUse { kind: 'expended' | 'use' | 'pool'; pool?: string; amount?: number; itemDaily?: boolean }

/**
 * 0.8.330 (War Cry, the Sep 30 found-bugs lane): ONE use of a card, spent now — a draw from the pool it shares, one of
 * several uses, or the card itself — announced (`PowerExpended`) when that leaves it spent. A trigger that answers with
 * its own card spends it here when it fires, and the use then spends nothing more (`UsePowerOpts.prepaid`): the trigger
 * had expended the whole card and the use spent it again, so a two-use card lost both uses, a pooled card was shut while
 * its pool still held uses, and every such answer said `PowerExpended` twice.
 */
export function spendUseOf(ctx: Ctx, actor: Combatant, inst: PowerInstance, power: PowerDef): SpentUse | null {
  if (power.usage.kind === 'atWill' || power.usage.kind === 'trait' || power.usage.kind === 'aura') return null;
  let spent: SpentUse;
  if (power.usage.kind === 'encounter' && power.usage.pool) {
    // Appendix D #23: powers sharing a pool (Healing Infusion) draw one use from it. S4: a granted
    // action the text prices in points draws `poolCost` instead.
    const cost = power.poolCost ?? 1;
    const pools = actor.usage.pools ?? (actor.usage.pools = {});
    pools[power.usage.pool] = Math.max(0, (pools[power.usage.pool] ?? 0) - cost);
    spent = { kind: 'pool', pool: power.usage.pool, amount: cost };
    if (pools[power.usage.pool] === 0) ctx.emit({ type: 'PowerExpended', combatantId: actor.id, powerId: power.id, powerName: `${power.name} (${power.usage.pool})` });
    // 0.8.353 (O-LEADERS2): a Channel Divinity card drawn from the pool is recorded ("not the same power twice").
    spentFromPool1106(actor, inst, power);
  } else {
    // S4 (resource.usage / item.consumableUsage): a daily with several uses and a consumable with
    // several charges count down the same way; the last one expends the card.
    if (inst.usesLeft != null && inst.usesLeft > 1) { inst.usesLeft -= 1; spent = { kind: 'use' }; }
    else { inst.expended = true; if (inst.usesLeft != null) inst.usesLeft = 0; spent = { kind: 'expended' }; }
    if (inst.expended) ctx.emit({ type: 'PowerExpended', combatantId: actor.id, powerId: power.id, powerName: power.name });
    // pass69 GAP-2: a sheet potion is ONE object with two controls — the card
    // on the bar and the belt entry the potion button reads. They share an id,
    // so spending either spends the other; nobody drinks the same potion twice.
    if (power.usage.kind === 'consumable') {
      const belt = actor.consumables?.find(x => x.id === power.id);
      // 0.8.317 (round 2): the potion in hand was the one drunk; the rest of the stack is on the belt.
      if (belt) { belt.uses = Math.max(0, belt.uses - 1); delete belt.inHand; }
    }
  }
  if (power.usage.kind === 'itemDaily') { actor.usage.itemDailiesUsed += 1; spent.itemDaily = true; }
  return spent;
}

/** 0.8.330: give back exactly what `spendUseOf` took (a refused response, a card "not expended" by its outcome). The
 *  caller says why (`PowerRecharged`). A consumable's belt entry is not handed back, as it never was. */
export function refundUseOf(actor: Combatant, inst: PowerInstance | undefined, sp: SpentUse): void {
  if (sp.kind === 'pool' && sp.pool) {
    const pools = actor.usage.pools ?? (actor.usage.pools = {});
    const cap = actor.usage.poolMax?.[sp.pool];
    pools[sp.pool] = Math.min(cap ?? Infinity, (pools[sp.pool] ?? 0) + (sp.amount ?? 1));
  } else if (inst) {
    if (sp.kind === 'use' && inst.usesLeft != null) inst.usesLeft += 1;
    else { inst.expended = false; if (inst.usesLeft != null) inst.usesLeft = Math.max(1, inst.usesLeft + 1); }
  }
  if (sp.itemDaily) actor.usage.itemDailiesUsed = Math.max(0, actor.usage.itemDailiesUsed - 1);
}

/** S4 (resource.usage): does the card's refund condition hold now the outcome is known? */
function refundHolds(when: NotExpendedWhen, frame: AttackFrame): boolean {
  if (when === 'always') return true;
  if (!frame.power.attack || frame.plan.targetIds.length === 0) return false;
  switch (when) {
    case 'allMiss': case 'miss': return !frame.hitAny;
    case 'hit': return frame.hitAny;
    case 'kill': case 'killOncePerDay': return frame.killed;
    case 'secondaryMiss': return !!frame.secondaryMissed;
  }
}

// ── Legality for propose ──────────────────────────────────────────────────

function formAndPlacementReasons(ctx: Ctx, actor: Combatant, power: PowerDef, opts: UsePowerOpts): string[] {
  const reasons: string[] = [];
  // Form restrictions belong to the attack itself, including granted attacks;
  // sustaining an existing effect does not use this path.
  if (power.kind === 'attack') {
    // 0.8.305: Wild Shape's "beast" form and a "Form of …" daily's own form are both beast form.
    const beast = inBeastForm(actor);
    // 0.8.363 (E, NXh6logE): Fluid Form's chosen power has the beast form keyword while its user is in beast
    // form (`powerKeywordsOf`), so it is no longer refused there; out of beast form it has neither the keyword nor the bind.
    const keywords = powerKeywordsOf(actor, power).map(k => k.toLowerCase().replace(/[\s-]+/g, ''));
    const beastPower = keywords.includes('beastform');
    // Lane E1 (Wild Dilettante): a beast form keyword the card may be treated as having or not binds it to neither.
    const beastOptional = (power.optionalKeywords ?? []).some(k => k.toLowerCase().replace(/[\s-]+/g, '') === 'beastform');
    if (beastPower && !beast && !beastOptional) reasons.push(`${power.name} requires beast form`);
    if (beast && !beastPower && (keywords.includes('weapon') || keywords.includes('implement'))) reasons.push(`${power.name} cannot be used in beast form`);
  }
  // Creation range is measured from the caster, before the attack's geometry
  // switches to the conjuration. Reject the entire use before any payment.
  for (const conjure of conjurationsCreatedBy(power)) {
    if (!conjure.placement) continue;
    // 0.8.351 (O-CONJ-A): a several-conjuration card names a square for each (`conjurePlacement.ts`).
    const picked = placementSquaresOf(conjure, opts);
    if ('why' in picked) { reasons.push(`${power.name} ${picked.why}`); continue; }
    for (const origin of picked.squares) {
      for (const r of placementSquareReasons(ctx, actor, origin, conjure.placement.range)) if (!reasons.includes(r)) reasons.push(r);
    }
  }
  // 0.8.367 (lane S): a summoning card's picked square, within its range.
  for (const r of summonPlacementReasons(ctx, actor, power, opts.origin)) if (!reasons.includes(r)) reasons.push(r);
  return reasons;
}

/** PHB3 p.217 / RC pp.118,311: both techniques share one discipline identity. */
function fullDisciplineIdentity(power: PowerDef): string | null {
  const full = power.keywords.some(keyword => keyword.toLowerCase().replace(/[\s-]+/g, '') === 'fulldiscipline');
  if (!full) return null;
  return power.name.replace(/\s*\[(?:attack|movement) technique\]\s*$/i, '').trim().toLowerCase();
}

function fullDisciplineReason(ctx: Ctx, actor: Combatant, power: PowerDef): string | null {
  const wanted = fullDisciplineIdentity(power);
  if (!wanted) return null;
  const used = new Set(actor.history.powersUsedThisRound.flatMap(id => {
    const prior = actor.powers.find(instance => instance.def.id === id)?.def;
    const identity = prior ? fullDisciplineIdentity(prior) : null;
    return identity ? [identity] : [];
  }));
  if (used.has(wanted)) return null;
  // apUsedThisEncounter is reset between rooms/encounters. Pair it with the round marker so a retained
  // round-1 marker cannot grant the exception again when a later encounter also starts at round 1.
  const actionPointException = actor.actions.apUsedThisEncounter && actor.history.actionPointSpentRound === ctx.s.round;
  const limit = actionPointException ? 2 : 1;
  return used.size >= limit ? `${power.name} is a different full discipline power; ${actor.name} can use ${limit === 1 ? 'only one per round unless an action point is spent' : 'only two after spending an action point'}` : null;
}

/** 0.8.317 (Rhino Strike): why a card printed as the attack of a charge (`PowerDef.chargeOnly`) is not used
 *  on its own — the one sentence every gate says (a use, a readied action, the seat's card). */
export function chargeOnlyReason(power: Pick<PowerDef, 'name'>): string {
  return `${power.name} is used as the attack of a charge — press Charge`;
}

export function checkPowerUse(ctx: Ctx, actor: Combatant, power: PowerDef, opts: UsePowerOpts): Legality & { plan: TargetPlan; need: ActionNeed } {
  const reasons: string[] = [];
  const need = actionNeedOf(power);
  const inst = actor.powers.find(p => p.def.id === power.id);
  // 0.8.317 (Rhino Strike): a card printed as the attack of a charge is made only as a charge's attack — the
  // Charge command passes `charging` (`chargeAttackRefusal`, `finishCharge`); any other use is refused here, before
  // anything is paid. A card whose use IS a charge (`charge: 'required'`) charges through its own path.
  if (power.chargeOnly && !opts.charging && power.charge !== 'required') reasons.push(chargeOnlyReason(power));
  // 0.8.319 (IeWqW2A9CkdMkO2xfczP): a hero's ranged basic attack is made with a ranged or thrown weapon in hand.
  { const unarmed = rangedBasicRefusal(actor, power); if (unarmed) reasons.push(unarmed); }
  // 0.8.331 (5q7iSrscb83CUyYVhOXR #6): a weapon attack the seat aims at the OFF hand is made with it only when
  // it can be attacked with there — the Off-Hand property, or a feature that treats it as an off-hand weapon.
  if (opts.options?.weapon === 'offHand' && (power.attack?.weapon || power.keywords.includes('weapon')) && !power.attack?.implement) {
    const why = offHandAttackRefusal(actor.weapon, actor.offHand, actor.passives.features);
    if (why) reasons.push(`${power.name}: ${why}`);
  }
  // 0.8.331 (Feral Assault): a card whose use loses a healing surge is refused with none left to lose.
  if (power.surgeCost && actor.surges < power.surgeCost) reasons.push(`${power.name} loses a healing surge, and ${actor.name} has none left`);
  else { const lost = effectSurgeLoss(actor, power.effect ?? []); if (lost > actor.surges) reasons.push(`${power.name} loses a healing surge, and ${actor.name} has none left`); }
  // 0.8.348 (D-WEAPONS, Well of Death): an option an ally pays for needs an ally in range with a surge (surgeDamageOption.ts).
  { const why = allySurgeRefusal(power, actor, ctx.living(), (c: never) => distanceBetween(actor, c)); if (why) reasons.push(why); }
  reasons.push(...formAndPlacementReasons(ctx, actor, power, opts));
  { const discipline = fullDisciplineReason(ctx, actor, power); if (discipline) reasons.push(discipline); }
  // S7: a power made from a companion that is not there.
  { const missing = originMissing(ctx, actor, power, opts); if (missing) reasons.push(missing); }
  // 0.8.348 (F-CONJ): a follow-up card is not pressed on its own; a use from a conjuration's square must be one it admits.
  reasons.push(...conjurationUseReasons(ctx, actor, power, opts));
  if (!opts.free) {
    // Source-owned automatic no-action hit riders are trigger cards, not independent uses.
    // `free` is internal: public Command options are never copied into UsePowerOpts.
    if (power.kind === 'feature' && power.action === 'none' && power.trigger?.auto === true
      && power.trigger.when === 'afterAttack' && power.trigger.filter?.onlyOnHit === true) {
      reasons.push(`${power.name} is used automatically after its triggering hit`);
    }
    const cannot = whyCannotAct(actor);
    if (cannot) reasons.push(cannot);
    if (inst?.expended) reasons.push(`${power.name} is expended`);
    // 0.8.327 (schema 85): one power offered several ways — spending any version spends them all.
    else if (power.variantGroup) {
      const spent = actor.powers.find(p => p !== inst && p.expended && p.def.variantGroup === power.variantGroup);
      // 0.8.354 (uUt8YDIx): a spellbook's pair (`spellbook:` group — the two spells known for one slot, PHB
      // p.158) is two different powers, not one power two ways: the twin is not prepared, and the reason says so.
      if (spent && power.variantGroup.startsWith('spellbook:')) reasons.push(`${power.name} is not prepared today — ${spent.def.name} was cast from the same spellbook slot`);
      else if (spent) reasons.push(`${power.name} is expended (used as ${spent.def.name})`);
      // Update 2 (W1-MAGE): the day's choice holds when the cast spell has come back (a Mage's encounter pair after a
      // short rest) — the other spell of the slot is still not the one prepared.
      else { const chosen = chosenAgainst(actor, power); if (chosen) reasons.push(`${power.name} is ${notPreparedWords(chosen)}`); }
    }
    if (power.oncePerRound && actor.history.powersUsedThisRound.includes(power.id)) reasons.push(`${power.name} can be used only once per round`);
    // 0.8.330 (Healing Infusion): "You can use two Healing Infusion powers per encounter, but only one per round" —
    // the round limit is said of the CARDS sharing the budget, so a second card of the same pool waits a round too.
    else if (power.oncePerRound && power.usage.kind === 'encounter' && power.usage.pool) {
      const pool = power.usage.pool;
      const sibling = actor.powers.find(p => p.def.id !== power.id && p.def.oncePerRound && p.def.usage.kind === 'encounter'
        && p.def.usage.pool === pool && actor.history.powersUsedThisRound.includes(p.def.id));
      if (sibling) reasons.push(`only one ${pool} power per round (${sibling.def.name} was used this round)`);
    }
    if (need !== 'free' && need !== 'none' && !actor.actions.freeUsedThisTurn.includes('__freeCommand__')) {
      const commandReason = companionNormalReason(ctx.s, actor);
      if (commandReason) reasons.push(commandReason);
    }
    // 0.8.367 (lane S): "The summoner can [command it] only if he or she has line of effect to the creature."
    if (need !== 'none' && ctx.s.phase !== 'exploration') { const loe = summonCommandReason(ctx.s, actor); if (loe) reasons.push(loe); }
    if (need === 'immediate') {
      if (independentSentinel(ctx.s, actor)) reasons.push('an independent Sentinel animal cannot take immediate actions');
      if (ctx.turnId() === actor.id || actor.companion?.sharedMovement && actsDuringTurn(ctx.s, actor, ctx.turnId())) reasons.push('immediate actions cannot be taken on your own turn');
      else if (immediateSpent(actor)) reasons.push(IMMEDIATE_SPENT);
      else if (!canTakeImmediate(actor)) reasons.push(`${actor.name} cannot take immediate actions`);
    } else if (need === 'opportunity') {
      reasons.push('opportunity attacks are taken through the OA decision');
    } else if (ctx.s.phase === 'exploration') {
      // 0.8.330 (WsWmnyiuDTrt46rdx9X6 8a/8b — "in between encounters i'd expect to be able to wild shape …
      // [and] use a standard to bleed into a blood apricot"): exploration has no turns and no action economy, so a
      // power was refused with "it is not X's turn" while the seat's bar showed it lit. No action is asked for here;
      // the usage below still counts, an attack is still refused below, and a power that reaches a foe is refused
      // after the targets are planned.
    } else if (!actsDuringTurn(ctx.s, actor, ctx.turnId()) && need !== 'free' && need !== 'none') {
      reasons.push(`it is not ${actor.name}'s turn`);
    } else if (!(actsOnOwnersTurn(actor) && actor.actions.freeUsedThisTurn.includes('__freeCommand__'))) {
      const payer = normalActionPayer(ctx.s, actor);
      const pay = canPayAction(payer, need, makesAttack(power));
      if (!pay.ok) reasons.push(pay.why ?? 'no action available');
    }
    // 0.8.353 (O-ITEMS2): the allowance by tier (PHB p.226: one a day at heroic, two at paragon, three at epic) plus one per
    // milestone — it had been one plus milestones at every tier.
    if (power.usage.kind === 'itemDaily' && actor.usage.itemDailiesUsed >= itemDailyAllowance(actor.level, actor.usage.milestones)) reasons.push('no item daily use left before the next milestone');
    if (power.usage.kind === 'encounter' && power.usage.pool && (actor.usage.pools?.[power.usage.pool] ?? 0) < (power.poolCost ?? 1)) reasons.push(`no ${power.usage.pool} uses left`);
    // S4 (resource.usage): the compendium's "Removed" usage — a card errata retired is never usable.
    if (power.usage.kind === 'removed') reasons.push(`${power.name} was removed by errata${power.usage.reason ? ` (${power.usage.reason})` : ''}`);
    if (power.oncePerTurn && actor.history.powersUsedThisTurn.includes(power.id)) reasons.push(`${power.name} can be used only once per turn`);
    // 0.8.312 (schema 75, Nature's Wrath): "on your turn, … as a free action" — a free action that is the owner's
    // turn's alone (the free-action leg above lets every other free action through off-turn).
    if (power.ownTurnOnly && !actsDuringTurn(ctx.s, actor, ctx.turnId())) reasons.push(`${power.name} can be used only on ${actor.name}'s turn`);
    // S4 (resource.powerPoints): the augment tier is paid for before any roll — a tier the pool cannot
    // afford is refused, not half-spent.
    const augment = opts.options?.augment ?? 0;
    if (augment > 0) {
      const pool = poolOf(power.usage) ?? 'pp';
      const have = actor.usage.pools?.[pool] ?? 0;
      if (have < augment) reasons.push(`${power.name} at ${augment} ${pool} costs ${augment}; ${actor.name} has ${have}`);
      // 0.8.349 (D-ITEMS): "You regain the use of this power but cannot augment it again during this encounter".
      if (actor.history.noAugmentThisEncounter?.includes(power.id)) reasons.push(`${power.name} cannot be augmented again this encounter`);
    }
    // S4 (item.weaponProperty): a `load minor` weapon (a crossbow) is reloaded with a minor action between
    // shots; with no minor to spend, the shot cannot be taken.
    if (power.attack && attackKindOf(power) === 'ranged') {
      const lw = weaponFor(actor, power, opts.options);
      if (lw?.load === 'minor' && !reloadPayment(actor)) reasons.push('needs a minor action to reload');
    }
    if (ctx.s.phase === 'exploration' && power.kind === 'attack') reasons.push('attacks are not legal while exploring; contact starts combat');
  }
  const plan = planTargets(ctx, actor, power, opts);
  reasons.push(...plan.reasons);
  // 0.8.330 (WsWmnyiuDTrt46rdx9X6 8a/8b): while exploring a power is used on the hero and its allies; one that reaches
  // a creature of another side is the start of a fight, which contact makes — not a use the walk can take for free.
  if (!opts.free && ctx.s.phase === 'exploration' && power.kind !== 'attack'
    && plan.targets.some(t => t.side !== actor.side && t.kind !== 'object')) {
    reasons.push('a power that reaches a foe waits for the fight; while exploring, use it on yourself or your allies');
  }
  // A pure leader-style heal has no useful effect unless its chosen target
  // can pay the surge required by every rider. Refuse before action/use/RNG
  // payment; mixed powers remain effect-by-effect at resolution time.
  const whollyRequiredSurgeHealing = !power.attack && power.effect.length > 0
    && !power.before?.length && !power.hit.length && !power.miss.length
    && !power.bothHit?.length && !power.betweenAttacks?.length && !power.secondary
    && !power.sustain && power.targets.count === 'one'
    && power.effect.every(e => e.kind === 'heal' && e.surge === true && e.noSurgeSpent !== true
      && (e.who === undefined || e.who === 'target'
        || e.who === 'ally' && ['ally', 'allyOrSelf', 'self'].includes(power.targets.filter)));
  if (whollyRequiredSurgeHealing) {
    for (const target of plan.targets) {
      if (target.surges <= 0) reasons.push(`${target.name} has no healing surge to spend`);
    }
  }
  const provokes: Legality['provokes'] = [];
  const kind = attackKindOf(power);
  // S5 (attack.basicAttackWrap): "You charge and make the following attack" — the use needs a legal charge path
  // to its target (every step closer, at least two squares, within the charging speed).
  if (power.charge === 'required' && !opts.charging && !opts.free) {
    const first = plan.targets[0] ?? null;
    if (first && !chargePathTo(ctx, actor, first)) reasons.push(`${power.name} is used by charging, and there is no legal charge to ${first.name}`);
  }
  // Session E: requirements are enforced ("Requirement: you must be wielding
  // two melee weapons", "the target must be prone"); unknown text stays advisory.
  // This alternative is mode-specific: a ranged label alone cannot turn a
  // longsword into a bow, and the melee half still needs two melee weapons.
  if (!opts.trapTargets && /^(?:requirements?:\s*)?(?:you must be )?wielding two melee weapons or a ranged weapon\.?$/i.test((power.requirement ?? '').trim())) {
    const selected = weaponFor(actor, power, opts.options);
    const meleeWeapon = (w: WeaponInfo | null | undefined): boolean => !!w && !w.shield && (!w.ranged || !!w.heavyThrown || !!w.lightThrown || w.properties.some(p => /^(?:light|heavy) thrown$/i.test(p)));
    const valid = kind === 'ranged' ? !!selected?.ranged && !selected.shield
      : kind === 'melee' && meleeWeapon(actor.weapon) && meleeWeapon(actor.offHand) && !actor.weapon?.twoHanded && !actor.offHand?.twoHanded;
    if (!valid) reasons.push(kind === 'ranged' ? 'requires a ranged weapon for the ranged attack' : 'requires two melee weapons for the melee attack');
  }
  const req = requirementPredicate(power);
  if (req && !opts.trapTargets) {
    const first = plan.targets[0] ?? (opts.targetIds?.[0] ? ctx.maybe(opts.targetIds[0]) : null);
    const ec: EvalContext = { state: ctx.s, terrain: ctx.terrain(), attacker: actor, target: first, power, attackKind: kind, weapon: weaponFor(actor, power, opts.options), charging: !!opts.charging, isOpportunityAttack: !!opts.isOpportunityAttack, ...(opts.oaProvokedBy ? { oaProvokedBy: opts.oaProvokedBy } : {}), ca: false, flanking: false };
    const r = evalPredicate(req, ec, opts.options?.manualOverrides?.[power.id]);
    if (r.applies === false) reasons.push(`${power.name} requires: ${power.requirement ?? r.reason} (${r.reason})`);
  }
  if (opts.options?.coupDeGrace) {
    if (kind !== 'melee') reasons.push('a coup de grace is a melee attack');
    for (const tg of plan.targets) if (!isHelpless(tg)) reasons.push(`${tg.name} is not helpless`);
  }
  if (power.kind === 'attack' && (kind === 'ranged' || kind === 'area') && !opts.noProvoke && !power.noProvoke
    && !rangedProvokeSuppressed(ctx, actor, power, kind, opts)) {
    const exempt = provokeExemptTargets(ctx, actor, power, kind, opts, plan.targets.map(x => x.id));
    for (const e of ctx.living()) {
      if (exempt.includes(e.id)) continue;
      if (e.side === actor.side || e.kind === 'object' || !withinReach(e, actor, e.passives.traits.includes('threateningReach') ? e.reach : 1)) continue;
      if (!canAct(e) || has(e, 'dazed')) continue;
      // RC p.246, "Able to See Enemy": a blinded enemy, or one whose view of the shooter is blocked, takes none.
      // 0.8.331: the one sight predicate the move's step reads too (`seesCreature`: a shooter inside her own Cloud of
      // Darkness is not seen from the square next to her).
      if (!seesCreature(ctx.terrain(), e, actor)) continue;
      provokes.push({ by: e.id, why: kind === 'ranged' ? 'rangedAdjacent' : 'areaAdjacent' });
    }
  }
  const perTarget: PerTargetPreview[] = plan.targets.map(tg => previewFor(ctx, actor, tg, power, opts, plan));
  const pay = canPayAction(actor, need, makesAttack(power));
  return {
    legal: reasons.length === 0,
    reasons,
    cost: { action: opts.free ? 'free' : pay.pays === 'none' ? 'none' : pay.pays },
    provokes,
    preview: {
      legalTargets: plan.candidates.map(c => c.id),
      perTarget,
      areaCells: plan.areaCells,
    },
    plan, need,
  };
}

// ── Attack math ───────────────────────────────────────────────────────────

export interface AttackMath {
  terms: RollTerm[];
  total: number;
  ca: boolean;
  caReasons: string[];
  conditionals: PerTargetPreview['conditionals'];
  cover: 'none' | 'cover' | 'superior';
  concealment: 'none' | 'partial' | 'total';
  vs: DefenseKey;
  defense: { value: number; terms: RollTerm[] };
  evalCtx: EvalContext;
  kind: AttackKind;
}

// Keep the public test/import surface while sharing scope evaluation with modifiers.
export {attackFilterMatches} from '../modifiers.js';

/** Phase 3 (PHB p.279 "Must See Target"; blinded p.277; total concealment p.281): can the attacker not see the target?
 *  Blinded, or the target has total concealment from it — invisible, hidden, totally concealed, or in a totally
 *  obscured square — unless the target "gains no benefit from concealment or invisibility" or the attack ignores
 *  total concealment. Any attack kind: it decides combat advantage, not the −5 (melee and ranged only). */
function targetUnseen(t: Terrain, actor: Combatant, target: Combatant, seesPast: boolean): boolean {
  // 0.8.325: blindsight / tremorsense perceive through blindness and obscurement, truesight through invisibility.
  const sees = specialSenseSees(actor, target);
  if (has(actor, 'blinded') && !sees.obscured) return true;
  if (has(target, 'concealmentDenied') || seesPast) return false;
  if (concealmentOf(target, actor, sees) === 'total' || hiddenFrom(target, actor)) return true;
  if (sees.obscured) return false;
  // 0.8.353 (O-ITEMS2, plan decision 11): every square of it in darkness the attacker has no darkvision for.
  if (lightConcealment(t.light, actor, target) === 'total') return true;
  // 0.8.331 (5q7iSrscb83CUyYVhOXR #5): unseen only when no square of its space is both clear and in sight (`obscuredFrom`).
  return obscuredFrom(t, actor, target);
}

function computeAttack(ctx: Ctx, actorIn: Combatant, target: Combatant, power: PowerDef, opts: UsePowerOpts, plan: TargetPlan, attackIndex = 0): AttackMath {
  const t = ctx.terrain();
  const kind = attackKindOf(power);
  const actor = geoActor(ctx, actorIn, opts, power);
  const weapon = weaponFor(actor, power, opts.options, attackIndex);
  const base: Omit<EvalContext, 'ca' | 'flanking'> = {
    state: ctx.s, terrain: t, attacker: actor, target, power, attackKind: kind, weapon,
    charging: !!opts.charging, isOpportunityAttack: !!opts.isOpportunityAttack,
    ...(opts.viaFeature ? { viaFeature: opts.viaFeature } : {}),
    ...(opts.oaProvokedBy ? { oaProvokedBy: opts.oaProvokedBy } : {}),
  };
  const caCalc = combatAdvantage(base);
  // Phase 3 (PHB p.279, "Must See Target"): no combat advantage against a target the attacker cannot see — flanking,
  // a daze, any source — unless the attack ignores total concealment (the same waiver that lifts its −5).
  const seesPast = bestModifier(actor, 'ignoreConcealment', { ...base, ca: caCalc.ca, flanking: caCalc.flanking }, opts.options?.manualOverrides) >= 2;
  // 0.8.353 (O-CONJ-D): a target the actor sees from a square it sees from (Shaped Consciousness's fragment) is not unseen.
  const eyes = conjurationEyes(ctx.s, actorIn);
  const unseen = caCalc.ca && targetUnseen(t, actor, target, seesPast) && eyes.every(eye => targetUnseen(t, eye, target, seesPast));
  const ca = (caCalc.ca && !unseen) || !!opts.options?.ca;
  const caReasons = unseen ? [] : [...caCalc.reasons];
  if (opts.options?.ca && !caCalc.ca) caReasons.push('combat advantage (declared)');
  const evalCtx: EvalContext = { ...base, ca, flanking: caCalc.flanking };
  const terms: RollTerm[] = [{ label: `${power.name} +${power.attack?.bonus ?? 0}`, value: power.attack?.bonus ?? 0, type: 'base' }];
  // 0.8.317 (E1, the 0.8.309 residual): a swing made with the OFF-HAND weapon pays that weapon's enhancement (and
  // its proficiency, when both weapons' cards print one) — the card's resolved total was built on the MAIN weapon,
  // so a +1 longsword and a +3 short sword rolled Twin Strike's second attack at +1. The damage already followed
  // the swinging weapon (`damageAmount`); the roll now does too.
  if (weapon && actor.offHand && weapon === actor.offHand && actor.weapon && weapon !== actor.weapon && !weapon.shield
    && (power.attack?.weapon || power.keywords.includes('weapon'))) {
    const enh = (weapon.enhancement ?? 0) - (actor.weapon.enhancement ?? 0);
    const prof = weapon.proficiency != null && actor.weapon.proficiency != null ? weapon.proficiency - actor.weapon.proficiency : 0;
    if (enh + prof !== 0) terms.push({ label: `off-hand ${weapon.name} (${enh + prof >= 0 ? '+' : ''}${enh + prof} vs the main weapon)`, value: enh + prof, type: 'base' });
  }
  // Typed modifiers (feats, items, power bonuses, stances) + attack-bonus conditions.
  const extra: Array<{ label: string; value: number; type: string; stackingKey?:string }> = [];
  for (const b of conditionsOf(actor, 'attackBonus')) {
    if (b.data?.vsId && b.data.vsId !== target.id) continue;
    extra.push({ label: b.sourceLabel ?? 'attack bonus', value: b.data?.value ?? 0, type: b.data?.bonusType ?? 'power', stackingKey:b.sourceLabel });
  }
  // RC314: distinct penalties stack; repeated applications of the same
  // named game element use its worst penalty, with independent clocks.
  for (const p of conditionsOf(actor, 'attackPenalty')) {
    if (p.data?.vsId && p.data.vsId !== target.id) continue;
    extra.push({label:p.sourceLabel??'attack penalty',value:p.data?.value??-2,type:'untyped',stackingKey:p.sourceLabel});
  }
  const mods = evaluateModifiers('attack', evalCtx, opts.options?.manualOverrides, extra);
  terms.push(...mods.terms);
  if (ca) terms.push({ label: `combat advantage (${caReasons[0] ?? 'declared'})`, value: 2, type: 'situational' });
  if (opts.charging) terms.push({ label: 'charge', value: 1, type: 'situational' });
  // 0.8.351 (F-MISC): the table's misc number for this use's attack rolls — "by hand +2".
  { const misc = miscRollTerm(opts.options?.miscAttack); if (misc) terms.push(misc); }
  terms.push(...attackerConditionTerms(actor));
  // Marked: −2 unless the marker is among the targets.
  if (actor.marks.markedBy && !plan.targets.some(x => x.id === actor.marks.markedBy)) {
    // Lane E1 (Mark of Warding: "that enemy takes a -3 penalty … instead of the normal -2 penalty"): the marker's own number.
    terms.push({ label: `marked by ${ctx.nameOf(actor.marks.markedBy)}`, value: -markPenaltyOf(ctx.maybe(actor.marks.markedBy)?.passives.features), type: 'penalty' });
  }
  // Cover and concealment.
  const adj = adjacent(actor, target);
  let cover: 'none' | 'cover' | 'superior' = coverStateOf(target);
  // 0.8.318 (round 3): a painted cover square is a ground-level obstacle — it shelters a creature standing in it, not
  // one in the air above it (a wall or a closed door still blocks at every height: the maps carry no wall heights).
  if (cover === 'none' && !(adj && kind === 'melee') && !((target.altitude ?? 0) > 0)) {
    const tcells = footprintCells(target.pos, target.sizeCells).map(keyOf);
    if (tcells.some(k => t.superiorCover.has(k))) cover = 'superior';
    else if (tcells.some(k => t.cover.has(k))) cover = 'cover';
  }
  // Phase 3 (PHB p.280): an area burst's cover is traced from its origin square, not from the attacker — nothing
  // stands between a burst centred on the target and it; a pillar between the burst's centre and the target shelters it.
  const burstFrom = power.area.kind === 'areaBurst' && plan.origin ? { ...actor, pos: { x: plan.origin.x, y: plan.origin.y, elev: 0 }, sizeCells: 1 } : null;
  // 0.8.353 (T-LOE2): a melee swing that reaches its neighbour only AROUND a wall's end (a corner line, no centre line —
  // meleeLine.ts) is made past that wall: the target has the cover the wall's corner lines give it (RC p.219), adjacent or
  // not. A swing a centre line reaches is judged as before (no geometric cover between neighbours).
  if (cover === 'none' && adj && kind === 'melee' && !burstFrom && meleeOnlyAroundCorner(t, actor.pos, actor.sizeCells, target.pos, target.sizeCells)) {
    const geo = coverFor(t, actor, target);
    cover = geo === 'blocked' || geo === 'superior' ? 'superior' : 'cover';
  }
  if (cover === 'none' && (burstFrom || !adj)) {
    const geo = coverFor(t, burstFrom ?? actor, target);
    if (geo === 'cover' || geo === 'superior') cover = geo;
    // 0.8.325 (the Phase 3 attack pass's open case): RC "Creatures and Cover" (wording from memory) — a RANGED attack
    // against a creature with other enemies of the attacker in the way: the target has cover. The attacker's allies
    // never give it; creatures block the corner lines for cover only (never line of effect), and give cover, not
    // superior cover. `coverBetween` had counted walls and closed doors alone, so a goblin between the archer and the
    // orc gave nothing.
    else if (geo === 'none' && kind === 'ranged' && !burstFrom) {
      const blockers = new Set<string>();
      for (const c of ctx.living()) {
        if (c.id === target.id || c.id === actor.id || c.side === actor.side || c.kind === 'object' || c.status.removed) continue;
        for (const f of footprintCells(c.pos, c.sizeCells)) blockers.add(keyOf(f));
      }
      if (blockers.size && coverFor(t, actor, target, blockers) !== 'none') cover = 'cover';
    }
    // 0.8.351 (O-CONJ-B — Knights of Unyielding Valor, Spellplague Guardians): a conjuration that "grants cover to you and
    // your allies" between this enemy and its target.
    if (cover === 'none' && conjurationCoverFor(ctx, actor, burstFrom ?? actor, target)) cover = 'cover';
  }
  // 0.8.365 (lane Z2): "The zone grants superior cover against ranged attacks made through it that target AC or Reflex"
  // (`coverThrough`) — a zone square on the line between the two, of the attack's kind and against the defense named.
  if (cover !== 'superior') {
    const vsNow = power.attack?.vs;
    const line = lineBetween(actor.pos, target.pos).map(keyOf);
    for (const z of ctx.s.zones) {
      const ct = z.effects.coverThrough;
      if (!ct || (ct.attackType?.length && !ct.attackType.includes(kind)) || (ct.vs?.length && !(vsNow && ct.vs.includes(vsNow)))) continue;
      if (!line.some(k => z.cells.includes(k))) continue;
      cover = ct.level === 'superior' ? 'superior' : cover === 'none' ? 'cover' : cover;
    }
  }
  // S3 (condition.invisibleHidden): "the target gains no benefit from concealment or invisibility" — and none
  // from cover either, while the condition lasts.
  if (has(target, 'concealmentDenied')) cover = 'none';
  // S3 (attack.rollBonusOnThis): "this attack ignores cover" — 1 = partial cover, 2 = superior cover as well.
  const ignoreCover = bestModifier(actor, 'ignoreCover', evalCtx, opts.options?.manualOverrides);
  if (cover === 'cover' && ignoreCover >= 1) cover = 'none';
  if (cover === 'superior' && ignoreCover >= 2) cover = 'none';
  const relief = opts.attackObscurement;
  if (cover === 'cover' && relief?.ignorePartialCover) cover = 'none';
  const coverPenalty = (value: number) => relief?.maxCoverPenalty == null ? value : Math.min(value, Math.max(0, relief.maxCoverPenalty));
  if (cover === 'cover') terms.push({ label: 'cover', value: -coverPenalty(2), type: 'situational' });
  if (cover === 'superior') terms.push({ label: 'superior cover', value: -coverPenalty(5), type: 'situational' });
  // 0.8.325 (the Phase 3 attack pass's open case): the attacker's special senses (truesight, blindsight, tremorsense).
  const senses = specialSenseSees(actor, target);
  let concealment = concealmentOf(target, actor, senses);
  // 0.8.330 (Brilliant Thought): "creatures more than 2 squares away from the target have concealment against the target"
  // — the ATTACKER carries it (`attacksConcealed`), scoped to the defenders it names; senses that see through
  // obscurement see through it too.
  if (concealment !== 'total' && !senses.obscured) {
    for (const c of conditionsOf(actor, 'attacksConcealed')) {
      const d = c.data ?? {};
      if (d.concealedBeyond != null && distanceBetween(actor, target) <= d.concealedBeyond) continue;
      const source = c.sourceId ? ctx.maybe(c.sourceId) : null;
      if (d.concealedSide && (!source || target.side !== source.side || (d.concealedSide === 'allies' && target.id === source.id))) continue;
      concealment = d.concealedTotal ? 'total' : 'partial';
      if (concealment === 'total') break;
    }
  }
  if (concealment === 'none' && !senses.obscured && (kind === 'melee' || kind === 'ranged')) {
    const cells = footprintCells(target.pos, target.sizeCells);
    // A zone that obscures everyone but its own maker does not obscure for its maker (Cloud of Darkness).
    // 0.8.318 (owed round): nor a creature flying wholly above (or below) the zone's reach (`obscuredAround`).
    // 0.8.331 (5q7iSrscb83CUyYVhOXR #5): judged per square of the target's space (PHB p.273, RC p.219) — total
    // only when no square of it is both clear of the cloud and in the attacker's line of sight (`obscuredFrom`); a Large
    // creature with a square outside the cloud in plain view is attacked there with no concealment from the cloud.
    if (obscuredFrom(t, actor, target) && eyes.every(eye => obscuredFrom(t, eye, target))) concealment = 'total';
    else if (cells.some(c => t.concealment.has(keyOf(c))) || zoneStatesFor(ctx, target, { viewerId: actor.id }).concealment) concealment = 'partial';
  }
  // 0.8.353 (O-ITEMS2, plan decision 11 — RC p.220-221): the light on the target's squares against the attacker's vision —
  // dim light conceals from a viewer without low-light vision, darkness totally from one without darkvision
  // (lightVision1106.ts; the best square of the target's space counts).
  if (concealment !== 'total' && !senses.obscured && (kind === 'melee' || kind === 'ranged')) concealment = worseConcealment(concealment, lightConcealment(t.light, actor, target));
  // 0.8.353 (T-WALLS2 — RC p.220 / PHB p.281): a HEAVILY obscured square (smoke, heavy fog — Ember Wall) gives total
  // concealment against a viewer that is not adjacent, partial against one that is; darkvision does not pierce it
  // (heavyObscured1106.ts).
  if (concealment !== 'total' && !senses.obscured && (kind === 'melee' || kind === 'ranged')) concealment = worseConcealment(concealment, heavyObscuredConcealment(ctx.s.zones, actor, target));
  if (has(target, 'concealmentDenied') && !has(actor, 'blinded')) concealment = 'none';
  const ignoreConcealment = bestModifier(actor, 'ignoreConcealment', evalCtx, opts.options?.manualOverrides);
  if (concealment === 'partial' && ignoreConcealment >= 1) concealment = 'none';
  if (concealment === 'total' && ignoreConcealment >= 2 && !has(actor, 'blinded')) concealment = 'none';
  if (concealment === 'partial' && relief?.ignorePartialConcealment) concealment = 'none';
  const concealmentPenalty = (value: number) => relief?.maxConcealmentPenalty == null ? value : Math.min(value, Math.max(0, relief.maxConcealmentPenalty));
  if (kind === 'melee' || kind === 'ranged') {
    if (concealment === 'partial') terms.push({ label: 'concealment', value: -concealmentPenalty(2), type: 'situational' });
    if (concealment === 'total') terms.push({ label: has(actor, 'blinded') ? 'blinded (total concealment)' : 'total concealment', value: -concealmentPenalty(5), type: 'situational' });
  } else {
    concealment = 'none';
  }
  if (plan.longRange.has(target.id)) terms.push({ label: 'long range', value: -2, type: 'situational' });
  // Zone/aura penalties on the attacker; Defender Aura is waived when the
  // attack includes an aura owner and skips marked enemies (Appendix D #20).
  const zone = zoneStatesFor(ctx, actor, { targetIds: plan.targets.map(x => x.id) });
  if (zone.attackPenalty) terms.push({ label: 'zone/aura penalty', value: -zone.attackPenalty, type: 'penalty' });
  // Ward buffs (objects with a side buff).
  for (const o of Object.values(ctx.s.objects)) {
    if (o.kind === 'ward' && !o.destroyed && o.buff?.side === actor.side && o.buff.attack && actor.kind !== 'object') terms.push({ label: o.label, value: o.buff.attack, type: 'situational' });
  }
  // 0.8.353 (O-GEAR2 — Ghost Mask Ki Focus): an item's stamped "next attack" may name another defense ("targets Will instead").
  const vs = gearAttackVs(actor, power.attack?.vs ?? 'ac');
  // The defender's conditional defense modifiers ("+2 AC vs opportunity
  // attacks") and aid-another style bonuses scoped to this attacker.
  const defense = defenseWithTerms(target, vs, targetDefenseConditionTerms(target, kind, adj), { attackerId: actor.id, attack: evalCtx });
  const total = terms.reduce((s, x) => s + x.value, 0);
  return { terms, total, ca, caReasons, conditionals: mods.conditionals, cover, concealment, vs, defense, evalCtx, kind };
}

function previewFor(ctx: Ctx, actor: Combatant, target: Combatant, power: PowerDef, opts: UsePowerOpts, plan: TargetPlan): PerTargetPreview {
  if (!power.attack) {
    return { targetId: target.id, attackBonus: 0, terms: [], conditionals: [], vs: 'ac', cover: 'none', concealment: 'none', ca: false, caReasons: [] };
  }
  const m = computeAttack(ctx, actor, target, power, opts, plan);
  return {
    targetId: target.id, attackBonus: m.total, terms: m.terms, conditionals: m.conditionals, vs: m.vs,
    cover: m.cover, concealment: m.concealment, ca: m.ca, caReasons: m.caReasons,
    defenseValue: m.defense.value, hitOn: Math.max(2, Math.min(20, m.defense.value - m.total)),
  };
}

// ── Execution ─────────────────────────────────────────────────────────────

const ACTOR_SCOPED = new Set<Effect['kind']>(['shift', 'teleport', 'move', 'stance', 'zone', 'conjure', 'summon', 'regainAction', 'rechargeOther',
  // S5: a swap, a mode gained, a no-provoke, a pick and a charge are the actor's, once per use.
  'swapPlaces', 'moveMode', 'noProvoke', 'choose', 'charge']);

/** S5 (move.shiftBeforeAfter): how many squares the actor may move BEFORE the attack — the `before` list's
 *  moves and the Effect line's "before or after" moves, the longest of them; a charge the card requires reaches
 *  the charging speed. A destination with no printed range ("teleport to a square adjacent to the target")
 *  reaches as far as the map. */
function beforeReach(ctx: Ctx, actor: Combatant, power: PowerDef): number {
  let best = 0;
  const consider = (e: Effect): void => {
    if (e.kind !== 'shift' && e.kind !== 'teleport' && e.kind !== 'move') return;
    if (e.who && e.who !== 'self') return;
    const mode = e.kind === 'teleport' ? 'teleport' : e.kind === 'shift' ? 'shift' : e.mode === 'fly' ? 'fly' : 'move';
    best = Math.max(best, resolveSquares(ctx, actor, actor, e as { squares: MoveSquares; ability?: AbilityKey }, mode));
  };
  for (const e of power.before ?? []) consider(e);
  for (const e of power.effect) if ((e as { timing?: MoveTiming }).timing === 'either') consider(e);
  if (power.charge === 'required') best = Math.max(best, speedFor(actor, 'walk', { charging: true }));
  return best;
}

/** 0.8.330 (Deft Strike): can the actor see `c` from some square its before-the-attack move reaches (`squares`, walked
 *  square by square around walls — or, for a teleport, any square that near)? A square it could stand in, judged with
 *  the actor's own sight from there. Generous by design (a step through difficult terrain costs one here): the move the
 *  seat then makes is the real one, and the targets are planned again from where it lands. */
function seenFromBeforeMove(ctx: Ctx, t: Terrain, actor: Combatant, power: PowerDef, c: Combatant, squares: number): boolean {
  const teleport = [...(power.before ?? []), ...power.effect.filter(e => (e as { timing?: MoveTiming }).timing === 'either')]
    .some(e => e.kind === 'teleport' && (!e.who || e.who === 'self'));
  const start: Cell = { x: actor.pos.x, y: actor.pos.y };
  const seen = new Set<string>([keyOf(start)]);
  let frontier: Cell[] = [start];
  for (let step = 0; step < squares && frontier.length; step++) {
    const next: Cell[] = [];
    for (const from of frontier) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const to: Cell = { x: from.x + dx, y: from.y + dy };
        const k = keyOf(to);
        if (seen.has(k)) continue;
        if (teleport ? footprintCells(to, actor.sizeCells).some(f => isSolid(t, f)) : !checkStep(ctx.s, t, actor, from, to, false, false).ok) continue;
        seen.add(k);
        next.push(to);
        if (canOccupy(ctx.s, t, actor, to).ok && combatantsSee(t, { ...actor, pos: { ...actor.pos, x: to.x, y: to.y } }, c)) return true;
      }
    }
    frontier = next;
  }
  return false;
}

/** 0.8.317 (E1, Vault the Fallen): how far the actor may move BETWEEN its swings — the card's `betweenAttacks` moves
 *  (inside the gate its own sentence printed, "If you target two creatures, you can shift 1 square after the first
 *  attack"), the longest of them. A later target may stand that much beyond the reach when the use is declared;
 *  its own swing re-measures after the move. */
function betweenReach(ctx: Ctx, actor: Combatant, power: PowerDef): number {
  let best = 0;
  const consider = (list: readonly Effect[] | undefined): void => {
    for (const e of list ?? []) {
      if (e.kind === 'when') { consider(e.then); continue; }
      if (e.kind !== 'shift' && e.kind !== 'teleport' && e.kind !== 'move') continue;
      if (e.who && e.who !== 'self') continue;
      const mode = e.kind === 'teleport' ? 'teleport' : e.kind === 'shift' ? 'shift' : e.mode === 'fly' ? 'fly' : 'move';
      best = Math.max(best, resolveSquares(ctx, actor, actor, e as { squares: MoveSquares; ability?: AbilityKey }, mode));
    }
  };
  consider(power.betweenAttacks);
  return best;
}

/** S5: the Effect-line moves timed "before or after" — the seat is asked at the before stage, the brain moves
 *  first only when the target is out of reach. */
function eitherMoveIndices(power: PowerDef): number[] {
  const out: number[] = [];
  power.effect.forEach((e, i) => { if ((e as { timing?: MoveTiming }).timing === 'either' && (e.kind === 'shift' || e.kind === 'teleport' || e.kind === 'move')) out.push(i); });
  return out;
}
/** Riders whose subject is the actor or the actor's surroundings apply ONCE
 *  per use, not once per target (Appendix D #32: Beacon of Hope's "each ally
 *  in the burst" healed the party once per enemy it hit). */
const PER_USE_WHO = new Set<EffectWho>(['self', 'ally', 'eachAdjacentEnemy', 'eachAdjacentAlly', 'eachAdjacentCreature', 'eachEnemyInArea', 'eachAllyInArea', 'oneAdjacentEnemy']);

function isActorScoped(e: Effect): boolean {
  const who = (e as { who?: EffectWho }).who;
  // S2b: the within-N and adjacent-to-target subjects are resolved once per use, like the other "each" riders.
  if (who && (/^each/.test(who) || who === 'eachEnemyAdjacentToTarget' || who === 'eachCreatureAdjacentToTarget')) return true;
  // S5 (review): a ONE-creature pick ("one ally within 5 squares of you can shift 1 square", "one creature adjacent
  // to you") is the actor's pick, made once per use — never once per target of the attack (the same ally was moved
  // twice by a two-target power), and it may open the seat's window like any actor-scoped move.
  // (the second review) …but a pick measured from THE TARGET ("one ally within 5 squares of the target") varies per
  // target and stays per-target.
  // pass69 review follow-up 2: `OfSelfOrTarget` names the target too, so it is per-target like `OfTarget`.
  if (who && /^one[A-Z]/.test(who) && !/Target$/.test(who)) return true;
  if (ACTOR_SCOPED.has(e.kind)) return who == null || PER_USE_WHO.has(who);
  return who != null && PER_USE_WHO.has(who);
}

function usageKey(p: PowerDef): 'atWill' | 'encounter' | 'daily' | null {
  const k = p.usage.kind;
  return k === 'atWill' || k === 'encounter' || k === 'daily' ? k : null;
}

// ── The attack frame (Update 1, Phase 1: the two-stage roll reveal) ──────
//
// A power use is a resumable FRAME. Every swing walks four stages, and at
// each one the trigger pass may open a seat's window; when it does — and the
// use is pausable (a top-level command, or an opportunity attack inside one)
// — the frame is parked in `state.suspended` and the use resumes from the
// same stage when the last window is answered. Nothing is re-rolled and no
// pass is run twice: the stage's pass records `passDone`, the outcomes of
// auto and brain triggers are kept on the frame, and a seat's answer pushes
// its outcome there (triggers.ts `resolveReactionDecision`).
//
//   declare  the action is paid and PowerUsed emitted; a ranged/area provoke
//            may pause (the opportunity attack's own windows)
//   pre      "when attacked" interrupts (attacked / targetedByRanged / allyAttacked)
//   roll     the d20 is rolled and shown; if it would miss, the ATTACKER's
//            rerolls and after-the-roll bonuses (madeAttackRoll, missed+reroll)
//            are offered (Decision 'attackRoll'); the roll is then judged
//   hit      the hit and its damage are known and not applied; the DEFENDER's
//            interrupts (hit-to-miss, damage reduction, Second Chance) and its
//            allies' (Aegis of Shielding) are offered (Decision 'attackHit',
//            side 'defender'); the hit is re-judged, AttackResolved emitted
//   onHit    the ATTACKER's on-hit free actions (Power Strike, Backstab,
//            "when you hit" item powers) are offered (side 'attacker'); extras
//            roll, damage is applied, riders and reactions run as before
//
// Rerolls (RC p.?? — one reroll per roll) re-judge with the same modifiers;
// a "+N after the roll" bonus lands as a one-use attack bonus and the total
// is recomputed. Brain seats and `auto` triggers resolve inline as before.

export type AttackStage = 'before' | 'declare' | 'pre' | 'roll' | 'hit' | 'onHit' | 'reaction' | 'effect';

/** A trigger's outcome, serialised onto the frame (the seat's answer arrives in a later command). */
export interface FrameOutcome {
  ownerId: CombatantId;
  label: string;
  feature?: string;
  reduceDamage?: number;
  halveDamage?: boolean;
  cancelAttack?: boolean;
  turnHitToMiss?: boolean;
  rerollAttack?: boolean;
  rollTwice?: boolean;
  redirectTo?: CombatantId;
  extraDamage?: NonNullable<TriggerDef['then']['extraDamage']>;
  onMiss?: Effect[];
  /** Schema 61: a bonus the window added to the owner's own missed roll (Heroic Effort). */
  addToRoll?: number;
  /** 0.8.348 (D-REROLL): the reroll's own bonus, on the new roll only; and a reroll of the hit's damage dice. */
  rerollBonus?: number;
  rerollDamage?: 'second' | 'higher';
  /** 0.8.351 (O-REROLL-B): the whole damage-reroll effect (which dice, the price) — `engine/damageReroll.ts`. */
  rerollDamageSpec?: DamageRerollSpec;
  /** 0.8.353 (O-REROLL-C): the dice the seat picked for this damage reroll (`React.dice`); absent = the engine's pick. */
  rerollDamagePick?: number[];
  /** 0.8.351 (O-REROLL-B — Unintended Feint): the reroll is made with combat advantage (the hit's riders see it). */
  rerollCA?: boolean;
  /** 0.8.351 (O-REROLL-B — Serpent's Resilience): a healing surge for the owner after an unconfirmed crit. */
  confirmSurge?: boolean;
  /** 0.8.351 (O-REROLL-A): a FORCED reroll's penalty on the attacker's new roll, and a reroll that only confirms a crit. */
  rerollPenalty?: number;
  confirmCrit?: boolean;
  /** 0.8.353 (O-REROLL-C — Nimble Dodge): the forced reroll cannot score a critical hit. */
  rerollNoCrit?: boolean;
  /** 0.8.330 (review fixes 2): what the answer to the roll cost, handed back when it changed nothing. */
  refund?: AnswerRefund;
  /** 0.8.353 (O-GRAMMAR-E item 1): a rolled row's answer (double damage, a crit made a hit, a damage bonus). */
  rowAnswer?: RowAnswerOutcome;
}

interface FrameOpts {
  terminalResponse?: boolean | 'noAction';
  free?: boolean;
  targetIds?: CombatantId[];
  origin?: Cell;
  cells?: Cell[];
  triggeringId?: CombatantId | null;
  /** 0.8.353 (T-WARLORD-C, Fearless Rescue): the ally the trigger this use answers was about ("the ally can spend a healing
   *  surge" — `who: 'triggeringAlly'` in the card's own lines). */
  triggeringAllyId?: CombatantId | null;
  isOpportunityAttack?: boolean;
  /** 0.8.358 (Track G, G-j): the feature whose response this use is — a trigger with a `feature` key answering with
   *  an attack (Combat Challenge's melee basic attack). Set by the trigger engine, never by a command. */
  viaFeature?: string;
  /** 0.8.358 (Track G, G-j): this use was granted to its maker by another creature's power (`usePower … by`): who,
   *  and the class of the power that granted it. Set by the effect engine, never by a command. */
  grantedBy?: CombatantId;
  grantClass?: string | null;
  /** 0.8.295: what provoked the opportunity attack this use IS (a defender's "+4 AC against opportunity attacks you
   *  provoke by making a ranged attack" reads it). */
  oaProvokedBy?: 'move' | 'ranged' | 'area' | 'act';
  charging?: boolean;
  options?: AttackOptions;
  /** Only supplied by a compiled usePower effect, never copied from command options. */
  attackObscurement?: AttackObscurementRelief;
  noProvoke?: boolean;
  trapTargets?: boolean;
  excludeIds?: CombatantId[];
  primaryTargetId?: CombatantId | null;
  repeat?: boolean;
  attackOnly?: boolean;
  /** Use THIS id for the attack instead of minting one. The opportunity-attack
   *  path pre-mints so its `OATaken` and the attack it names carry the same id
   *  and read as one thing (f50b6FAzLoPcBgOxRjCN). Never changes the id the
   *  counter would have handed out next — the caller took it from `nextId`. */
  attackId?: string;
  /** 0.8.330 (lane pn-damage-interrupts): the triggering damage's types, for a card answering it with itself (Resist
   *  Energy's "each target gains resist 5 to the triggering damage type"). */
  triggeringDamageTypes?: string[];
  /** 0.8.342 (nested attacks pausable): this use was made by an effect list and may park (`UsePowerOpts.nested`). */
  nested?: true;
  /** 0.8.342: what the effect lists that made this nested use still owe — the swings the card had left, the rest of each
   *  list — run in order when the use finishes after a park (`resumeAttack`). Lives on the option record because every
   *  copy of a frame (a continuation parked for a death response or a secondary) shares it. */
  then?: ParkedSegment[];
}

export interface AttackFrame {
  /** 0.8.351 (O-CONJ-C): the provocations this use still owes before it resolves — a ranged or area attack's takers past
   *  the first seat window it parked on, then the takers a `provokes` condition names (`ProvokePhase`). Each phase lists
   *  the takers already dealt with; `runProvokeQueue` asks the rest when the use resumes. Absent once done. */
  provokeQueue?: ProvokePhase[];
  actorId: CombatantId;
  /** The power as used (synthesised powers are not on the actor). */
  power: PowerDef;
  attackId: string | null;
  /** The command whose execution this use belongs to (pausable when set). */
  command: Command | null;
  /** The suspension of the flow this use runs inside (an OA in a Move); restored when this frame completes. */
  parent: SuspendedCommand | null;
  /** Tail work the originating command owes after the use (a charge's bookkeeping). */
  after: 'charge' | null;
  opts: FrameOpts;
  plan: { targetIds: CombatantId[]; areaCells: Cell[]; origin: Cell | null; longRange: CombatantId[]; secondaryTargetIds?: CombatantId[] };
  wasHidden: boolean;
  kind: AttackKind;
  stage: AttackStage;
  /** The stage's trigger pass has run (a resume must not run it again). */
  passDone: boolean;
  /** Outcomes of the stage's pass (auto and brain triggers) plus the seats' answers while paused. */
  outcomes: FrameOutcome[];
  /** The pre pass had at least one responder (the attack is re-checked for a lost target). */
  preFired: boolean;
  markPassDone: boolean;
  /** 0.8.317 (round 2, review): the whole-attack interrupt pass before the first roll has run (it may have parked the
   *  frame on a seat's window; the resume must not run it again) — and the mark's interrupt pass after it. */
  wholePassDone?: boolean;
  markInterruptDone?: boolean;
  /** 0.8.318 (review of 0.8.317 round 2): that whole-attack pass (or the mark's) had a responder — fired, or offered to
   *  a seat. Every swing of the use re-measures reach, range and sight then, as a per-swing interrupt makes it do: a
   *  response that slid the attacker away (Land's Rebuke) loses the swings it no longer reaches. */
  wholeFired?: boolean;
  /** 0.8.348 (D-SIGHT): some target's pre-roll interrupt pass of this use had a responder — an area use re-judges every
   *  later target against its declared squares (`outOfDeclaredArea`), since one target's interrupt can move another. */
  anyPreFired?: boolean;
  /** A secondary child contributes its result when this saved parent resumes. */
  secondaryPending?: boolean;
  /** 0.8.318 (round 3): a secondary attack was made and missed every target (`NotExpendedWhen` 'secondaryMiss'). */
  secondaryMissed?: boolean;
  /** 0.8.311 (`PowerDef.secondaryAfterEffect`): the secondary waits for the Effect line ("you shift … and then
   *  make a secondary attack"); `secondaryDone` keeps a resumed tail from swinging it twice. */
  secondaryAfterEffect?: boolean;
  secondaryDone?: boolean;
  /** 0.8.317 (E1): the `ti:swing` gap whose `betweenAttacks` move has already run (so a resume does not run it again). */
  betweenAt?: string;
  /** Eligible child still owed after the primary response/death windows finish. */
  secondaryReady?: boolean;
  ti: number;
  swing: number;
  attackIndex: number;
  swingIndex: number;
  targetId: CombatantId | null;
  natural: number;
  rerolled: boolean;
  /** 0.8.351 (O-LEADERS, Holy Ardor): the oath of enmity's two dice showed the same number (not 1). */
  oathDoubles?: boolean;
  /** 0.8.353 (T-TARGET, Split the Tree): the kept roll of a card whose "two attack rolls" serve every target
   *  (`attack.rolls.shared`) — made at the first target's roll, reused for the rest of the use. */
  sharedAttackRoll?: { natural: number; dice: number[] };
  /** 0.8.351 (O-GRAMMAR-C item 3, Arrow of Ill Omen): the omen made this hit a critical hit — the re-judge keeps it. */
  omenCrit?: boolean;
  /** 0.8.353 (O-GRAMMAR-E item 1 — Dark Invocation 1–2: "the enemy gains a +10 power bonus to the attack's damage roll"):
   *  damage a pre-roll answer added to this swing's hit; and (Fey Invocation 1–2: "you take double damage") the hit is doubled. */
  preDamageBonus?: number;
  rowDouble?: boolean;
  /** 0.8.351 (O-GRAMMAR-C item 6): a `sameOrigin` secondary is made once for the use. */
  sameOriginDone?: boolean;
  total: number;
  /** 0.8.322: what the stage-one window added to the die (Heroic Effort's +4), kept so a later re-judge of the same
   *  roll (an interrupt's penalty on the attacker at the hit stage) recomputes the total without losing it. */
  addedToRoll?: number;
  outcome: 'hit' | 'miss' | 'crit' | 'autoMiss' | null;
  defenseValue: number;
  /** Base damage rolled at stage `hit` (before extras, designation dice, reduction).
   *  pass69: `components` are that damage's separately typed quantities - one entry, holding
   *  the whole amount, for every hit that prints a single type set. */
  damage: { amount: number; types: string[]; components?: DamageComponent[] } | null;
  /** 0.8.348 (D-REROLL): the base damage expression's own roll inside `damage` (its amount, the dice as rolled and their
   *  average, the hit count it was rolled at), so a damage reroll rolls exactly that again; `damageRerolled` — one per hit. */
  baseRoll?: { amount: number; rolled: number; average: number; hitCount: number;
    /** 0.8.351 (O-REROLL-B): the dice as they lie — the base expression's (`dice`, maximized on a crit) and the extra
     *  critical dice (`critDice`); `crit` — the roll was a critical hit's; `shared` — it is the area/close attack's one
     *  roll for every target (`frame.sharedRoll`). */
    dice?: DamageDie[]; critDice?: DamageDie[]; crit?: boolean; shared?: boolean;
    /** 0.8.353 (O-REROLL-C): how many of each roll's first dice are [W] dice. */
    weaponDice?: number };
  damageRerolled?: boolean;
  /** 0.8.351 (O-REROLL-B — Unintended Feint): this swing's roll was rerolled with combat advantage. */
  rerollCA?: boolean;
  /** 0.8.351 (O-REROLL-A): the roll as made missed (its stage-one window was fired) — a next-roll grant that is spent
   *  only by a roll that misses (`settleNextRollGrants`) reads it once the stage has settled. */
  rollMissed?: boolean;
  /** S3 (damage.extraDice): `extra` damage a rider or trigger contributed to THIS attack — folded into the
   *  packet the hit applies (one intake, maximized with the rest on a crit), never a packet of its own. */
  extra: { amount: number; types: string[] } | null;
  /** S3 (damage.unreducible): this hit's damage cannot be halved or reduced by an interrupt. */
  unreducible: boolean;
  reduceDamage: number;
  halveDamage: boolean;
  /** 0.8.330 (lane pn-damage-interrupts): the creature whose "you take damage" interrupts this swing's hit window asked
   *  (the hit would take something from it); its damage packet does not ask them again. */
  damageAskedFor?: CombatantId;
  /** 0.8.330: a miss's half damage as rolled, kept while the target's "you take damage" window holds the swing. */
  missPacket?: { amount: number; types: string[]; components?: DamageComponent[] };
  sharedRoll: number | null;
  /** 0.8.353 (O-REROLL-C — the Raven Queen's Shroud's per-target reroll): the area/close attack's one roll's dice as they
   *  lie, for a later target's window (`rerollDamage.perTarget`). */
  sharedDice?: DamageDie[];
  /** One shared damage roll retains consumed bonuses locally, never on the actor for nested attacks. */
  sharedDamageConditions?: ConditionInstance[];
  sharedModifierDice?: Record<string,number>;
  hitAny: boolean;
  hitsPerTarget: Record<CombatantId, number>;
  hitOnce: number[];
  /** This swing's damage is committed; resume only the remaining non-damage hit riders. */
  hitRiders?: { index: number; damageApplied: true; dealt: number; /** Update 2 (G-c): the types of the damage that landed. */ dealtTypes?: string[]; ca: boolean; grabbedIds: CombatantId[]; vacated?: Cell | null;
    /** Coverage batch 3: the target's hit points before this hit's damage (`TriggerPayload.otherHpBefore`). */
    hpBefore?: number };
  missOnce: number[];
  /** The use was cut short (the actor could not act after a provoke). */
  cancelled: boolean;
  /** Actual power-owned temp-hp grants that must survive a suspended attack command (Battlerager Vigor). */
  powerTempHpGrants: Record<CombatantId, number>;
  /** S4 (resource.usage): a target this attack dropped to 0 hit points ("if this attack drops a target…"). */
  killed: boolean;
  /** S4 (resource.usage): what the use cost, so `notExpended` can give back exactly that. */
  spent: SpentUse | null;
  /** S5 (move.shiftBeforeAfter): the `before` list's next effect, and which "before or after" moves were made at
   *  the before stage (their Effect-line index) so the effect stage skips them. */
  beforeIndex: number;
  eitherDone: number[];
  /** S5 (move.destinationChoice): the Effect line's next effect, for a use parked at the effect stage. */
  effectIndex: number;
  /** 0.8.351 (T-WARLORD-A): inside a per-target Effect-line move ("Each target can shift 1 square"), the next target
   *  to move once the window of the one before is answered. Absent = the first. */
  effectTargetIndex?: number;
  /** S5 (attack.multiHit): the outcome of every swing per target, in order (`Predicate.attackHits`). */
  swingOutcomes: Record<CombatantId, boolean[]>;
}

function frameOutcomeOf(o: TriggerOutcome): FrameOutcome {
  return {
    ownerId: o.ownerId, label: o.trigger.label,
    ...(o.trigger.feature ? { feature: o.trigger.feature } : {}),
    ...(o.reduceDamage ? { reduceDamage: o.reduceDamage } : {}),
    ...(o.halveDamage ? { halveDamage: true } : {}),
    ...(o.cancelAttack ? { cancelAttack: true } : {}),
    ...(o.turnHitToMiss ? { turnHitToMiss: true } : {}),
    ...(o.rerollAttack ? { rerollAttack: true } : {}),
    ...(o.rollTwice ? { rollTwice: true } : {}),
    ...(o.redirectTo ? { redirectTo: o.redirectTo } : {}),
    ...(o.extraDamage ? { extraDamage: o.extraDamage } : {}),
    ...(o.onMiss?.length ? { onMiss: o.onMiss } : {}),
    ...(o.addToRoll ? { addToRoll: o.addToRoll } : {}),
    ...(o.rerollBonus ? { rerollBonus: o.rerollBonus } : {}),
    ...(o.rerollDamage ? { rerollDamage: o.rerollDamage } : {}),
    ...(o.rerollDamageSpec ? { rerollDamageSpec: o.rerollDamageSpec } : {}),
    ...(o.rerollDamagePick ? { rerollDamagePick: [...o.rerollDamagePick] } : {}),
    ...(o.rerollCA ? { rerollCA: true } : {}),
    ...(o.confirmSurge ? { confirmSurge: true } : {}),
    ...(o.rerollPenalty ? { rerollPenalty: o.rerollPenalty } : {}),
    ...(o.confirmCrit ? { confirmCrit: true } : {}),
    ...(o.rerollNoCrit ? { rerollNoCrit: true } : {}),
    ...(o.refund ? { refund: o.refund } : {}),
    ...(o.rowAnswer ? { rowAnswer: o.rowAnswer } : {}),
  };
}

/** 0.8.317 (E1 fix round): the seat windows (reaction / roll-reveal stages) that opened since `before` was taken —
 *  what a move made inside a use raised through its own triggers. They resolve through `resumeIfSuspended`, so a
 *  suspended attack that lists them waits for their answers before it goes on. */
export function windowsOpenedSince(ctx: Ctx, before: ReadonlySet<DecisionId>): DecisionId[] {
  return ctx.s.pendingDecisions
    .filter(d => !before.has(d.id) && (d.kind === 'reaction' || d.kind === 'attackRoll' || d.kind === 'attackHit'))
    .map(d => d.id);
}

/** Fold a trigger pass into the frame: fired outcomes are kept, pending
 *  windows are returned (the caller pauses on them when it may). */
function absorb(frame: AttackFrame, outs: TriggerOutcome[]): DecisionId[] {
  const pending: DecisionId[] = [];
  for (const o of outs) {
    if (o.result === 'fired') frame.outcomes.push(frameOutcomeOf(o));
    else if (o.result === 'pending' && o.decisionId && !pending.includes(o.decisionId)) pending.push(o.decisionId);
  }
  return pending;
}

function pausable(frame: AttackFrame): boolean {
  return frame.command != null || frame.parent != null || !!frame.opts.nested;
}

/** 0.8.351 (O-CONJ-C): one provocation a use owes (see `AttackFrame.provokeQueue`). */
export interface ProvokePhase { why: ProvokeWhy; onlyIds?: CombatantId[]; exceptIds: CombatantId[]; act?: ProvokeAct }

/** The suspension a provoked attack that pauses on a window of its own parks this use behind. */
function provokeParent(frame: AttackFrame, actor: Combatant): () => SuspendedCommand {
  return () => ({ kind: 'attack', attackId: frame.attackId ?? '', command: frame.command ?? { type: 'EndTurn', actorId: actor.id }, stage: 'declare', decisionId: '', decisionIds: [], data: { frame }, ...(frame.parent ? { parent: frame.parent } : {}) });
}

/**
 * 0.8.351 (O-CONJ-C — owed from O-CONJ-A: "a ranged or area attack parks on the first seat window and never returns to
 * the rest of its takers"): ask every taker each phase names, one after another. A seat's window parks the use (it
 * resumes HERE, `resumeAttack`, and asks the takers left); a window a use that cannot park opens stays open and the next
 * taker is asked at once. 'cut' = the provoked attacks left the user unable to act.
 */
function runProvokeQueue(ctx: Ctx, frame: AttackFrame, actor: Combatant): 'go' | 'paused' | 'cut' {
  const queue = frame.provokeQueue ?? [];
  for (let guard = 0; queue.length && guard < 64; guard++) {
    const ph = queue[0];
    const prov = provokeOpportunityAttacks(ctx, actor, ph.why, null, ph.onlyIds, ph.exceptIds, pausable(frame) ? provokeParent(frame, actor) : undefined, ph.act);
    for (const id of prov.asked) if (!ph.exceptIds.includes(id)) ph.exceptIds.push(id);
    if (prov.paused) return 'paused';
    if (prov.pending && pausable(frame)) { pauseAttack(ctx, frame, [prov.pending.id]); return 'paused'; }
    if (!canAct(actor)) { delete frame.provokeQueue; return 'cut'; }
    if (prov.pending && prov.asked.length) continue;
    // Whoever this phase dealt with is not asked again by the next one (one answer per provocation of the use).
    queue.shift();
    if (queue[0]) for (const id of ph.exceptIds) if (!queue[0].exceptIds.includes(id)) queue[0].exceptIds.push(id);
  }
  delete frame.provokeQueue;
  return 'go';
}

/** 0.8.342 (nested attacks pausable): how many uses are running right now (a transient count, like `swinging`). An effect
 *  list applied while one runs belongs to it — that use parks behind any window the list hands back — so a nested use the
 *  list makes may park first and be adopted (`pauseAttack`). */
let runningFrames = 0;
export function frameRunning(): boolean { return runningFrames > 0; }

/** 0.8.342: the nested use parked earlier in this command that still waits for the use whose list made it — found along
 *  the parked chain (each suspension's frame names its parent). */
function awaitingNested(ctx: Ctx, from: SuspendedCommand | null, self: AttackFrame): Extract<SuspendedCommand, { kind: 'attack' }> | null {
  if (!ctx.nestedAwaiting.size) return null;
  let s = from;
  for (let guard = 0; s && s.kind === 'attack' && guard < 64; guard++) {
    const f = s.data?.frame as AttackFrame | undefined;
    if (f && f.opts !== self.opts && ctx.nestedAwaiting.has(f.opts) && !f.parent) return s;
    s = (f?.parent ?? s.parent) ?? null;
  }
  return null;
}

/** Park the frame behind its windows. */
function pauseAttack(ctx: Ctx, frame: AttackFrame, decisionIds: DecisionId[]): void {
  const sus: SuspendedCommand = {
    kind: 'attack', attackId: frame.attackId ?? '', command: frame.command ?? (frame.parent && 'command' in frame.parent ? frame.parent.command : { type: 'EndTurn', actorId: frame.actorId }),
    stage: frame.stage, decisionId: decisionIds[0], decisionIds, data: { frame },
    ...(frame.parent ? { parent: frame.parent } : {}),
  };
  ctx.emit({ type: 'AttackPaused', attackId: frame.attackId ?? '', attackerId: frame.actorId, targetId: frame.targetId, stage: frame.stage, decisionIds: [...decisionIds] });
  // 0.8.342 (nested attacks pausable): a use this frame's own list made is already parked on a seat's window (the window
  // handed back here is that use's). This frame waits behind it — it becomes that use's parent, and the deepest
  // suspension stays the state's, so answering the window resumes the nested use first and this frame after it.
  const child = awaitingNested(ctx, ctx.s.suspended, frame);
  if (child) {
    const childFrame = child.data!.frame as AttackFrame;
    childFrame.parent = sus;
    child.parent = sus;
    ctx.nestedAwaiting.delete(childFrame.opts);
    return;
  }
  // 0.8.353 (T-LOE2, plan decision 10): a power's walk this use's own list made is parked behind an opportunity attack that
  // waits on a seat's window (effects.ts `walkEffectMove`, `data.awaitOuter`): this use waits behind the walk — it becomes the
  // walk's `outer`, and the deepest suspension (the attack's) stays the state's.
  if (adoptAwaitingWalk(ctx.s.suspended, sus)) return;
  ctx.s.suspended = sus;
}

/** 0.8.353 (T-LOE2): the walk parked under `from` (along the attacks' parents) still waiting for the running use to park. */
function adoptAwaitingWalk(from: SuspendedCommand | null, sus: SuspendedCommand): boolean {
  let s = from;
  for (let guard = 0; s && guard < 64; guard++) {
    if (s.kind === 'move' && s.data?.awaitOuter) { s.data.outer = sus; delete s.data.awaitOuter; return true; }
    if (s.kind !== 'attack') return false;
    s = ((s.data?.frame as AttackFrame | undefined)?.parent ?? s.parent) ?? null;
  }
  return false;
}

/** A seat answered one of a paused attack's windows: hand the trigger's outcome to the frame. */
export function recordFrameOutcome(ctx: Ctx, decisionId: DecisionId, outcome: TriggerOutcome): boolean {
  // 0.8.342 (round 2): the answer's own response attack may have parked on a window of its own, the attack the window
  // belongs to waiting behind it — the outcome goes to that attack, found along the parked chain.
  let sus = ctx.s.suspended;
  for (let guard = 0; sus && sus.kind === 'attack' && !sus.decisionIds.includes(decisionId) && guard < 64; guard++) {
    sus = ((sus.data?.frame as AttackFrame | undefined)?.parent ?? sus.parent) ?? null;
  }
  if (!sus || sus.kind !== 'attack' || !sus.decisionIds.includes(decisionId)) return false;
  const frame = sus.data?.frame as AttackFrame | undefined;
  if (!frame) return false;
  frame.outcomes.push(frameOutcomeOf(outcome));
  return true;
}

/** A chosen forced move completes between hit riders. Preserve the actual square it vacated on the serialized
 *  hit frame so a following positional rider resumes against the player's destination. */
export function recordFrameVacated(ctx: Ctx, decisionId: DecisionId, vacated: Cell | null): boolean {
  const sus = ctx.s.suspended;
  if (!sus || sus.kind !== 'attack' || !sus.decisionIds.includes(decisionId)) return false;
  const frame = sus.data?.frame as AttackFrame | undefined;
  if (!frame?.hitRiders) return false;
  frame.hitRiders.vacated = vacated;
  return true;
}

/** Terminal responses are paid before death, but run after the damage packet.
 * Their own attack frame is the serial capability to finish while dead. */
function canFinishTerminalAttack(actor: Combatant, terminal: boolean | 'noAction' | undefined): boolean {
  // 0.8.330 (Dead Blood, Death Vice, Pitiful Wail): a NO-ACTION response is not an action its owner takes — it happens
  // when its trigger does, stunned or not (RC: a stunned creature "can't take actions"). A paid immediate or free
  // response was judged at its trigger (`canPay`); here only death is exempted for it, and stun and the rest remain.
  if (terminal === 'noAction') return !actor.status.removed;
  return canAct(terminal ? { ...actor, status: { ...actor.status, dead: false } } : actor);
}
/**
 * 0.8.315 (Guardian's Counter): run what an immediate INTERRUPT parked for "after the attack is
 * resolved" (`Effect { kind: 'afterTriggeringAttack' }`, queued by `executeTrigger` onto `state.pendingAfterAttack`).
 *
 * An interrupt resolves before its triggering action finishes (RC p.236), so a clause that says it waits has
 * to be taken out of the window and run here — Guardian's Counter's granted basic attack was swinging before
 * the swing it answers, from the square the guardian had just left. Each entry is taken off the queue BEFORE
 * it runs, so a seat window inside it cannot run it twice when the frame resumes; the remaining entries wait
 * for that resume. An attack inside the clause is judged legal FROM WHERE THE OWNER NOW STANDS (the swap has
 * happened) against the triggering attacker, with `checkPowerUse` — the same test an offered interrupt takes
 * — and is dropped with a line rather than offered on a refusal. A printed "you can" is the owner's: the
 * clause is offered as a two-branch `chooseEffect` (take it / decline), and every automatic path takes it, so
 * the brain and a delve with auto reactions behave as the card reads.
 *
 * Returns the decision id when a window opened (the caller pauses the frame on it).
 */
function runAfterAttackClauses(ctx: Ctx, attackId: string | null, canPause: boolean, parent?: () => SuspendedCommand, final = false): DecisionId | 'nested' | null {
  if (!attackId) return null;
  for (;;) {
    const queue = ctx.s.pendingAfterAttack;
    if (!queue?.length) return null;
    // 0.8.353 (O-CONJ-D): an entry for the END of the use (`atEnd` — a seat's "one target" pick) waits for the last drain.
    const i = queue.findIndex(x => x.attackId === attackId && (final || !x.atEnd));
    if (i < 0) return null;
    const [entry] = queue.splice(i, 1);
    if (!queue.length) delete ctx.s.pendingAfterAttack;
    // 0.8.317 (round 2, review): a readied action this swing set off (`fireTriggers`) is taken now, with the attack
    // parked as its parent when the frame can park: a window the readied use opens pauses both, and the attack
    // resumes here — at the rest of this queue — once the use has finished. 'nested' tells the caller the state is
    // already suspended on that use (it must not park the frame a second time).
    if (entry.readied) {
      const owner = ctx.maybe(entry.ownerId);
      const subject = ctx.maybe(entry.readied.subjectId);
      const power = owner?.powers.find(x => x.def.id === entry.readied!.powerId)?.def;
      if (!owner || !subject || !power) continue;
      const res = takeReadiedAction(ctx, owner, power, subject, entry.readied.targetIds, entry.readied.anchorId, canPause && parent ? parent() : undefined);
      if (res.paused) return 'nested';
      continue;
    }
    const owner = ctx.maybe(entry.ownerId);
    if (!owner || owner.status.dead || owner.status.removed || !canAct(owner)) continue;
    const refusal = afterAttackRefusal(ctx, owner, entry.effects, entry.targetId);
    if (refusal) { ctx.note(`${entry.label}: ${refusal}`, 'info'); continue; }
    const clause = entry.text ?? entry.label;
    // The OFFER (review round, blocker): the window is opened HERE rather than through the generic `choose`
    // case, for two reasons. `choose` does not read `env.pausable`, so on the abandoned-swing sweep below
    // (`canPause` false, no frame left to park anything on) it opened a `chooseEffect` for a player seat with
    // no suspension behind it — the turn moved on with the decision dangling and every further queued clause
    // for that attack was stranded. And the branch's own body must resolve WITHOUT opening windows inside the
    // frame parked on this very decision (a granted basic attack's stand-in chooser would either resume the
    // outer frame early or orphan it), so the pending carries no `pausable`.
    const decider = owner.ownerId ? (ctx.maybe(owner.ownerId) ?? owner) : owner;
    const seated = decider.controller.startsWith('player:') || decider.controller === 'host';
    if (entry.optional && canPause && seated && !ctx.s.options.autoPlayerReactions) {
      const id = ctx.nextId('dc');
      const choose: Effect = { kind: 'choose', who: 'self', then: [], options: [
        { label: clause, then: entry.effects },
        { label: 'Decline', then: [] },
      ] };
      const pending: PendingEffect = {
        effect: choose, actorId: owner.id, targetId: entry.targetId,
        powerName: entry.label, label: entry.label, where: 'effect',
      };
      const decision: Decision = {
        id, kind: 'chooseEffect', forId: decider.id, reason: `${entry.label}: ${clause}`,
        options: [{ key: '0', label: clause }, { key: '1', label: 'Decline' }],
        ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}),
        defaultChoice: 'first', pending,
      };
      ctx.s.pendingDecisions.push(decision);
      ctx.emit({ type: 'DecisionOpened', decision });
      return id;
    }
    // Nobody to ask (an automatic seat, auto reactions, or the sweep after the use is over): the clause is
    // TAKEN, which is what "you can" reads as everywhere the engine answers for a seat, and the log says so.
    if (entry.optional) ctx.note(`${entry.label}: ${clause} — taken automatically`, 'info');
    const env: EffectEnv = {
      actorId: owner.id, targetId: entry.targetId, triggeringId: entry.triggeringId,
      powerName: entry.label, label: entry.label, where: 'effect', ...(canPause ? { pausable: true } : {}),
    };
    const pause = applyEffects(ctx, entry.effects, env);
    // 0.8.353 (O-CONJ-D): an end-of-use pick opens its window on its own once the use is over (nothing to park on).
    if (pause && entry.atEnd && !canPause) continue;
    if (pause) return pause.decisionId;
  }
}

/** 0.8.315: why the attack a deferred clause grants cannot be made right now, or null when it can. */
function afterAttackRefusal(ctx: Ctx, owner: Combatant, effects: Effect[], targetId: CombatantId | null): string | null {
  const use = effects.find((e): e is Extract<Effect, { kind: 'usePower' }> => e.kind === 'usePower' && !e.by);
  if (!use) return null;
  const power = resolveUsePower(owner, use.power);
  if (!power) return null;
  if (!power.attack) return null;
  if (power.targets.count === 'each') return null;
  const against = targetId ? ctx.maybe(targetId) : null;
  if (!against || against.status.dead || against.status.removed) return `no ${power.name} — the attacker is gone`;
  const check = checkPowerUse(ctx, owner, power, { free: true, targetIds: [against.id], noProvoke: true });
  return check.legal ? null : check.reasons[0] ?? `${power.name} cannot be used now`;
}

/**
 * Make the queued death responses (triggers.ts `fireMonsterDeathBurst`), in the order their owners dropped. Each runs
 * in its own attack frame with the terminal capability, so a window it opens (a hero's Shield) pauses it — and `parent`,
 * the flow it was made inside — and the resume picks the rest of the queue up here. Returns true when it paused.
 *
 * 0.8.330: an attack response is aimed at the creature that dropped its owner while that one is a legal target, else
 * the nearest enemy it can reach (Death Chomp's "Melee 1 (one creature)"); it provokes nothing (the creature making it
 * has dropped). An effect-only response is made through its own card, or applied as a trigger's effects when it has
 * none; "takes a standard action" makes the owner's basic attack (`terminalStandardAction`).
 */
export function drainDeathResponses(ctx: Ctx, parent?: SuspendedCommand): boolean {
  if (ctx.s.suspended) return false;
  while (ctx.s.pendingDeathResponses?.length) {
    const response = ctx.s.pendingDeathResponses.shift()!;
    if (!ctx.s.pendingDeathResponses.length) delete ctx.s.pendingDeathResponses;
    const owner = ctx.maybe(response.ownerId);
    if (!owner || owner.status.removed) continue;
    const label = response.label ?? response.power?.name ?? 'death response';
    if (response.effects?.length) {
      const against = response.triggeringId ? ctx.maybe(response.triggeringId) : null;
      applyEffects(ctx, response.effects, {
        actorId: owner.id, targetId: against && !against.status.dead ? against.id : null, triggeringId: response.triggeringId,
        powerName: label, label, where: 'trigger', attackKind: null,
      });
      settleTerminalDeath(ctx, owner);
      continue;
    }
    let power = response.power ?? null;
    // Aimed at the creature that dropped it — an enemy still standing; a burst that dropped its ally (another monster's
    // death burst) or a killer already gone leaves the aim to the nearest enemy below.
    const killer = response.triggeringId ? ctx.maybe(response.triggeringId) : null;
    let aim: CombatantId[] | undefined = killer && !killer.status.dead && !killer.status.removed && killer.side !== owner.side ? [killer.id] : undefined;
    if (response.standardAction) {
      const pick = terminalStandardAction(ctx, owner, response.triggeringId);
      if (!pick) {
        ctx.emit({ type: 'NotAutomated', combatantId: owner.id, where: 'trigger', text: `${label}: ${owner.name} takes a standard action as it drops, and no basic or at-will attack of its reaches an enemy from where it fell — the standard action it takes (a charge, a move) is the DM's to resolve` });
        continue;
      }
      ctx.note(`${label}: ${owner.name} takes a standard action as it drops — the engine makes its ${pick.power.name} against ${ctx.c(pick.targetId).name}`, 'info');
      power = pick.power;
      aim = [pick.targetId];
    }
    if (!power) continue;
    // A personal card (a shriek laid on each adjacent enemy) names nobody. A response that takes a set number of
    // creatures, or an area burst that needs a centre, and cannot reach its aim takes the nearest enemy it can reach —
    // and with nobody in reach the response is lost, which the log says (the card was spent when it fired).
    const named = power.area.kind !== 'personal' && (power.targets.count !== 'each' || power.area.kind === 'areaBurst');
    if (named && !(aim && checkPowerUse(ctx, owner, power, { free: true, noProvoke: true, targetIds: aim }).legal)) {
      const nearest = ctx.living().filter(c => c.side !== owner.side && c.kind !== 'object')
        .sort((a, b) => distanceBetween(owner, a) - distanceBetween(owner, b) || byCodePoint(a.id, b.id))
        .find(c => checkPowerUse(ctx, owner, power!, { free: true, noProvoke: true, targetIds: [c.id] }).legal);
      if (!nearest) {
        ctx.note(`${label}: no enemy within reach of ${owner.name}'s ${power.name} as it drops — the response is lost`, 'info');
        settleTerminalDeath(ctx, owner);
        continue;
      }
      aim = [nearest.id];
    }
    const result = usePowerNow(ctx, owner, power, {
      free: true, terminalResponse: response.noAction ? 'noAction' : true, noProvoke: true, triggeringId: response.triggeringId,
      ...(aim && power.area.kind !== 'personal' ? { targetIds: aim } : {}),
      command: { type: 'EndTurn', actorId: owner.id }, ...(parent ? { parent } : {}),
    });
    if (result.paused) return true;
    // A use that finished settled the owner in `finishEffectLine`; one refused or cut short settles here (idempotent).
    settleTerminalDeath(ctx, owner);
  }
  return false;
}

/**
 * 0.8.330 (Savage Demise — "Effect (Free Action): The orc takes a standard action", every Monster Vault orc): the
 * standard action a monster takes as it drops. The engine makes the one every such monster has, an attack: its melee
 * basic attack, then its ranged basic attack, then its other at-will standard attacks in the card's order — the first
 * that can legally reach the creature that dropped it, else the first that reaches the nearest enemy. A DM may pick an
 * encounter power or a charge instead; the log says which attack the engine made. Null when no attack reaches anybody
 * from where the monster fell (the caller says so, loudly).
 */
function terminalStandardAction(ctx: Ctx, owner: Combatant, triggeringId: CombatantId | null): { power: PowerDef; targetId: CombatantId } | null {
  const standard = owner.powers.map(p => p.def).filter(p => p.action === 'standard' && p.kind === 'attack' && !!p.attack && !p.trigger
    && p.area.kind !== 'personal' && p.targets.count !== 'each' && (p.usage.kind === 'atWill' || !!p.basic));
  const rank = (p: PowerDef): number => p.basic === 'melee' ? 0 : p.basic === 'ranged' ? 1 : 2;
  const ordered = [...standard].sort((a, b) => rank(a) - rank(b));
  const killer = triggeringId ? ctx.maybe(triggeringId) : null;
  const enemies = ctx.living().filter(c => c.side !== owner.side && c.kind !== 'object')
    .sort((a, b) => distanceBetween(owner, a) - distanceBetween(owner, b) || byCodePoint(a.id, b.id));
  const order = killer && !killer.status.dead && killer.side !== owner.side ? [killer, ...enemies.filter(c => c.id !== killer.id)] : enemies;
  for (const target of order) {
    for (const power of ordered) {
      if (checkPowerUse(ctx, owner, power, { free: true, targetIds: [target.id], noProvoke: true }).legal) return { power, targetId: target.id };
    }
  }
  return null;
}
function deathResponseParent(frame: AttackFrame): SuspendedCommand {
  return { kind: 'attack', attackId: frame.attackId ?? '',
    command: frame.command ?? { type: 'EndTurn', actorId: frame.actorId },
    stage: frame.stage, decisionId: '', decisionIds: [], data: { frame },
    ...(frame.parent ? { parent: frame.parent } : {}) };
}

/** The last of a paused attack's windows was answered: continue the use. */
export function resumeAttack(ctx: Ctx, sus: Extract<SuspendedCommand, { kind: 'attack' }>): void {
  const frame = sus.data?.frame as AttackFrame | undefined;
  ctx.s.suspended = null;
  if (!frame) return;
  ctx.emit({ type: 'AttackResumed', attackId: frame.attackId ?? '', attackerId: frame.actorId, stage: frame.stage });
  // 0.8.351 (O-CONJ-C): a use parked on one taker's window asks the takers left before it resolves.
  const owedProvoke = frame.provokeQueue?.length ? runProvokeQueue(ctx, frame, ctx.c(frame.actorId)) : 'go';
  if (owedProvoke === 'paused') return;
  if (owedProvoke === 'cut') ctx.note(`${ctx.c(frame.actorId).name}'s ${frame.power.name} is cut short`, 'bad');
  const res: UsePowerResult = owedProvoke === 'cut' ? { ok: true, hitAny: false, attackId: frame.attackId, targets: [], cancelled: true } : runFrame(ctx, frame);
  if (res.paused) return;
  const parent = frame.parent;
  // 0.8.342 (nested attacks pausable): a use an effect list made has finished after a park — what that list still owed
  // (the card's remaining swings, the rest of each list) runs now, before the use the list belongs to goes on. The flow
  // waiting is restored first, so a use the remainder makes parks under it, and a window it opens is one more thing that
  // flow waits for.
  const owed = frame.opts.then;
  if (owed?.length) {
    delete frame.opts.then;
    ctx.s.suspended = parent ?? null;
    const pause = runParkedSegments(ctx, owed, res.hitAny);
    if (pause) {
      if (parent && ctx.s.suspended === parent && parent.kind === 'attack' && !parent.decisionIds.includes(pause.decisionId)) parent.decisionIds.push(pause.decisionId);
      return;
    }
    ctx.s.suspended = null;
  }
  finishSecondaryResult(parent, res);
  if (drainDeathResponses(ctx, parent ?? undefined)) return;
  if (!parent) return;
  // The flow this use ran inside picks up where it stopped.
  ctx.s.suspended = parent;
  // 0.8.342: …unless it still waits on a window of its own (a nested use adopted by a use parked on two windows): the
  // last of those answers resumes it (`resumeIfSuspended`).
  if (frame.opts.nested && parent.kind === 'attack' && parent.decisionIds.some(id => ctx.s.pendingDecisions.some(d => d.id === id))) return;
  // 0.8.314 (report #6): this use may BE the opportunity attack that interrupted the move — parked behind a
  // window of its own (the mover's Shield against the OA) and finished a command later. `takeOpportunityAttack`
  // returned `paused` long before the roll landed, so Combat Superiority's verdict is read here instead.
  if (parent.kind === 'move' && frame.opts.isOpportunityAttack
    && oaStopsMovement(ctx.c(frame.actorId), res.hitAny, frame.opts.oaProvokedBy ?? 'move')) {
    markMoveStoppedByOA(parent);
    const mover = ctx.maybe(parent.command.actorId);
    if (mover) ctx.note(`${ctx.c(frame.actorId).name}'s attack stops ${mover.name} in its tracks`, 'warn');
  }
  // 0.8.342 (round 2): a readied action parked mid-move is not that step's opportunity attack — its maker keeps its own
  // opportunity attack against the mover on the steps that follow.
  if (parent.kind === 'move') resumeMove(ctx, frame.opts.isOpportunityAttack ? frame.actorId : '');
  else if (parent.kind === 'attack') resumeAttack(ctx, parent);
  // 0.8.353 (T-LOE2): a stand-up parked behind this opportunity attack (actMomentWindows.ts) stands once it is over.
  else if (isActMoment(parent)) resumeActMoment(ctx, parent);
  else ctx.s.suspended = null;
}

type AttackChoice = Extract<Decision, { kind: 'chooseTarget' }>;

function attackChoiceParent(ctx: Ctx, d: AttackChoice): Extract<SuspendedCommand, { kind: 'attack' }> | null {
  const parent = ctx.s.suspended;
  if (!d.pendingAttackUse || parent?.kind !== 'attack' || !parent.decisionIds.includes(d.id)) return null;
  const frame = parent.data?.frame as AttackFrame | undefined;
  if (frame?.actorId === d.forId) return parent;
  // 0.8.317 (E1): a beast stage's target is chosen for the beast that swings it, on its owner's attack.
  return frame && d.pendingAttackUse.kind === 'secondary' && frame.power.secondary?.attack?.companion === 'beast'
    && ctx.maybe(d.forId)?.ownerId === frame.actorId ? parent : null;
}

/** A secondary is embedded in the saved power, not a separately owned card. */
function attackChoicePower(ctx: Ctx, d: AttackChoice): PowerDef | undefined {
  const pending = d.pendingAttackUse;
  if (!pending) return undefined;
  if (pending.kind === 'secondary') {
    const frame = attackChoiceParent(ctx, d)?.data?.frame as AttackFrame | undefined;
    if (!frame?.secondaryPending) return undefined;
    const stage = frame.power.secondary;
    if (stage?.attack?.companion !== 'beast') return stage;
    // 0.8.317 (E1): the beast's stage rolls the beast's number whichever way its target was named.
    const beast = beastStage(ctx, frame.actorId, stage);
    return 'reason' in beast || beast.actor.id !== d.forId ? undefined : beast.power;
  }
  return ctx.maybe(d.forId)?.powers.find(p => p.def.id === pending.powerId)?.def;
}

function attackChoiceOptions(d: AttackChoice, targetId: CombatantId): UsePowerOpts {
  const pending = d.pendingAttackUse!;
  return { free: true, targetIds: [targetId], triggeringId: pending.triggeringId,
    ...(pending.kind === 'secondary'
      ? { noProvoke: true, primaryTargetId: pending.primaryTargetId, ...(pending.primaryAllowed ? {} : { excludeIds: [pending.primaryTargetId] }), ...(pending.origin ? { origin: pending.origin } : {}) }
      : { attackObscurement: pending.attackObscurement }) };
}

/** Merge only a completed secondary; primary per-target outcomes stay separate. */
function finishSecondaryResult(parent: SuspendedCommand | null, result: Pick<UsePowerResult, 'hitAny' | 'paused'>): void {
  const frame = parent?.kind === 'attack' ? parent.data?.frame as AttackFrame | undefined : undefined;
  if (!frame?.secondaryPending || result.paused) return;
  frame.hitAny ||= result.hitAny;
  if (!result.hitAny) frame.secondaryMissed = true;
  delete frame.secondaryPending;
}

/** A missing owner is corrupt saved state, not an ordinary removed combatant.
 * Reject before consuming the decision or clearing any ancestor continuation. */
export function attackChoiceStateReason(ctx: Ctx, d: AttackChoice): string | null {
  if (!attackChoiceParent(ctx, d)) return 'no matching pending attack';
  if (!ctx.maybe(d.forId)) return 'saved attack owner record is missing';
  return null;
}

/** Read-only validation shared by explicit answers and timeout revalidation. */
export function attackChoiceReason(ctx: Ctx, d: AttackChoice, targetId: CombatantId): string | null {
  const stateReason = attackChoiceStateReason(ctx, d);
  if (stateReason) return stateReason;
  if (!d.candidates.includes(targetId)) return 'not a candidate';
  const actor = ctx.maybe(d.forId);
  if (!actor || actor.status.dead || actor.status.removed || !canAct(actor)) return 'attacker cannot act';
  const power = attackChoicePower(ctx, d);
  if (!power) return 'nested attack is no longer available';
  const check = checkPowerUse(ctx, actor, power, attackChoiceOptions(d, targetId));
  return check.legal ? null : check.reasons.join('; ');
}

/** Answer the choice without replaying or repaying its outer wrapper. */
export function resolveAttackChoice(ctx: Ctx, d: AttackChoice, targetId: CombatantId | null): void {
  const parent = attackChoiceParent(ctx, d);
  if (!parent || !d.pendingAttackUse || attackChoiceStateReason(ctx, d)) return;
  // A timeout chooses only among the original, deterministically sorted offer.
  // An explicit answer never silently substitutes another candidate.
  const chosen = targetId ?? d.candidates.find(id => attackChoiceReason(ctx, d, id) === null) ?? null;
  const valid = chosen !== null && attackChoiceReason(ctx, d, chosen) === null;
  const actor = ctx.maybe(d.forId);
  const power = attackChoicePower(ctx, d);
  ctx.s.suspended = null;
  if (valid && chosen && actor && power) {
    const result = usePowerNow(ctx, actor, power, { ...attackChoiceOptions(d, chosen), parent });
    // An OA/Shield child owns this same parent until its own completion.
    if (result.paused) return;
    finishSecondaryResult(parent, result);
  } else {
    ctx.note('Pending attack ended with no legal target or attacker', 'info');
    finishSecondaryResult(parent, { hitAny: false });
  }
  // No target means no attack and no refund; the paid outer tail still finishes.
  resumeAttack(ctx, parent);
}

/** Use a power now. Legality is assumed checked by the caller for
 *  non-free uses (execute re-runs checkPowerUse). */
export function usePowerNow(ctx: Ctx, actor: Combatant, power: PowerDef, opts: UsePowerOpts = {}): UsePowerResult {
  const fail = (reason: string): UsePowerResult => ({ ok: false, reason, hitAny: false, attackId: null, targets: [] });
  if ((actor.status.dead && !opts.terminalResponse) || actor.status.removed) return fail(`${actor.name} is down`);
  // 0.8.317 (Rhino Strike): no path spends a charge-only card outside a charge (`checkPowerUse` refuses it first).
  if (power.chargeOnly && !opts.charging && power.charge !== 'required') return fail(chargeOnlyReason(power));
  const constraints = formAndPlacementReasons(ctx, actor, power, opts);
  const missing = originMissing(ctx, actor, power, opts);
  if (missing) constraints.push(missing);
  if (constraints.length) return fail(constraints.join('; '));
  // 0.8.351 (O-FLIGHT-B): a flyby split at its attack picks its targets from the square it attacks from (flightB1105.ts).
  let plan = atFlybyAttackSquare(ctx, actor, () => planTargets(ctx, actor, power, opts));
  if (!plan.legal && opts.autoTarget && plan.candidates.length > 0 && power.targets.count !== 'each') {
    // Session E: a free use that names no legal target picks one — the
    // original when still legal, else the nearest candidate.
    // SB2 (schema 15): an ATTACK never picks its user's own side — "make the attack one more time" with the
    // first target dead had turned on the nearest creature, an ally (the S13b matrix at 15). A power that
    // names allies as its targets (a heal's `ally` filter) still reaches them through its own filter.
    const keep = plan.candidates.filter(c => opts.targetIds?.includes(c.id));
    const pool = power.kind === 'attack' && power.targets.filter !== 'ally' && power.targets.filter !== 'allyOrSelf' && power.targets.filter !== 'self'
      ? plan.candidates.filter(c => c.side !== actor.side) : plan.candidates;
    const pick = keep[0] ?? [...pool].sort((a, b) => distanceBetween(actor, a) - distanceBetween(actor, b) || byCodePoint(a.id, b.id))[0];
    if (pick) {
      opts = { ...opts, targetIds: [pick.id] };
      plan = planTargets(ctx, actor, power, opts);
    }
  }
  if (!plan.legal && !(opts.free && plan.targets.length === 0 && power.kind !== 'attack')) {
    if (opts.free) {
      ctx.note(`${actor.name}: ${power.name} — ${plan.reasons.join('; ')}`, 'warn');
      return fail(plan.reasons.join('; '));
    }
    return fail(plan.reasons.join('; '));
  }
  const inst = actor.powers.find(p => p.def.id === power.id);
  const need = actionNeedOf(power);
  // Pay the action (summons spend their summoner's actions). S7: the first command "as part of using this power"
  // is free; a command stamps the summon as commanded this round (no Intrinsic Nature at the owner's turn end).
  const freeCommand = actsOnOwnersTurn(actor) && actor.actions.freeUsedThisTurn.includes('__freeCommand__');
  // 0.8.330 (WsWmnyiuDTrt46rdx9X6 8a/8b): exploration has no action economy — a power used between fights spends no
  // action (its usage below still counts).
  const exploring = ctx.s.phase === 'exploration';
  let apUse = false;
  if (!opts.free && !freeCommand && !exploring) {
    if (actor.companion?.sharedMovement && need !== 'free' && need !== 'none') {
      const reason = companionNormalReason(ctx.s, actor);
      if (reason) return fail(reason);
      if (need === 'immediate' && independentSentinel(ctx.s, actor)) return fail('an independent Sentinel animal cannot take immediate actions');
      if ((need === 'standard' || need === 'move' || need === 'minor') && !actsDuringTurn(ctx.s, actor, ctx.turnId())) return fail('the companion has no normal activation on this turn');
    }
    const payer = normalActionPayer(ctx.s, actor);
    const pay = canPayAction(payer, need, makesAttack(power));
    if (!pay.ok) return fail(pay.why ?? 'no action');
    spendAction(ctx, payer, pay.pays, power.id, need, makesAttack(power));
    // 0.8.331 (owed): the first standard action used after an action point is spent is the one the point bought.
    if (pay.pays === 'standard' && payer.id === actor.id && actor.history.apActionPending) apUse = true;
  }
  if (opts.apAction && !exploring) apUse = true;
  if (freeCommand) actor.actions.freeUsedThisTurn = actor.actions.freeUsedThisTurn.filter(x => x !== '__freeCommand__');
  if (actsOnOwnersTurn(actor) && actor.companion) actor.companion.commandedRound = ctx.s.round;
  // Usage.
  let spent: SpentUse | null = null;
  // 0.8.330: a death response's card was expended when its trigger fired (`executeTrigger`); an effect-only response
  // made through that same card must not spend it — and say so — a second time. Nor must any other trigger's answer
  // with its own card (`prepaid`, War Cry).
  if (inst && !opts.terminalResponse && !opts.prepaid) spent = spendUseOf(ctx, actor, inst, power);
  // S4 (resource.powerPoints): the augment the seat picked is paid for out of the pool the card names.
  const augmentCost = opts.free ? 0 : opts.options?.augment ?? 0;
  if (augmentCost > 0) payAugment(ctx, actor, power, augmentCost);
  // S4 (item.weaponProperty): reloading a `load minor` weapon costs the minor action legality checked for.
  if (!opts.free && power.attack && attackKindOf(power) === 'ranged') {
    const lw = weaponFor(actor, power, opts.options);
    const reload = lw?.load === 'minor' ? reloadPayment(actor) : null;
    if (lw && reload) { spendAction(ctx, actor, reload, power.id); ctx.note(`${actor.name} reloads the ${lw.name}`, 'info'); }
  }
  actor.history.powersUsedThisRound.push(power.id);
  // 0.8.330 (Rune of Mending): one power offered several ways (`variantGroup` — a runic card's two runes) is used
  // this round whichever card was pressed, so "only once per round" holds across its cards; every once-per-round
  // check reads this list by card id.
  if (power.variantGroup) {
    for (const o of actor.powers) if (o.def.id !== power.id && o.def.variantGroup === power.variantGroup) actor.history.powersUsedThisRound.push(o.def.id);
  }
  // Update 2 (W1-MAGE): a spellbook's spell cast is the spell prepared from its slot for the day.
  noteGroupChoice(actor, power);
  actor.history.powersUsedThisTurn.push(power.id);
  const attackId = power.attack ? (opts.attackId ?? ctx.nextId('atk')) : null;
  ctx.emit({ type: 'PowerUsed', combatantId: actor.id, powerId: power.id, powerName: power.name, targetIds: plan.targets.map(t => t.id), ...(attackId ? { attackId } : {}), ...(opts.free ? { free: true } : {}) });
  // 0.8.353 (O-GRAMMAR-E item 7): a use of a window's child is recorded on the window ("once", "once per round" are judged).
  noteWindowUse(ctx, actor, power);
  // 0.8.351 (O-WEAPONS): a "next attack" damage retype (Orb of Psychic Conversion, the elemental gauntlets) is stamped
  // with this attack, or spent if an earlier attack already took it (engine/damageRetype.ts).
  if (attackId) armNextRetypes(ctx, actor, power, attackId, weaponFor(actor, power, opts.options), attackKindOf(power));
  fireTriggers(ctx, { when: 'allyUsesPower', subjectId: actor.id, otherId: null, powerId: power.id, powerName: power.name, phase: 'reaction' });
  // S6 (condition.durationSpecial): "until you use this power again" — the earlier use's effects end as this
  // use begins, before its own lines land.
  fireDurationEvent(ctx, { event: 'usesPowerAgain', id: actor.id, powerName: power.name });
  // S2b: "when you use the healing word power", "whenever you use a power that has the fire keyword" — the use
  // has begun (the action is paid, the power expended) and its attack rolls are still to come, so a rider on
  // "that attack" lands on them.
  fireTriggers(ctx, {
    when: 'usedPower', subjectId: actor.id, otherId: plan.targets[0]?.id ?? null, powerId: power.id, powerName: power.name,
    keywords: powerKeywordsOf(actor, power), usage: usageKey(power), powerClass: power.className ? power.className.toLowerCase() : null,
    attackKind: attackKindOf(power), isBasic: basicKindOf(power), targetIds: plan.targets.map(t => t.id), ...(attackId ? { attackId } : {}),
    // 0.8.358 (Track G, G-j): what occasioned the use - an opportunity attack, a feature's response, another's grant.
    ...(opts.isOpportunityAttack ? { opportunity: true } : {}), ...(opts.viaFeature ? { viaFeature: opts.viaFeature } : {}),
    ...(opts.grantedBy ? { grantedBy: opts.grantedBy, grantClass: opts.grantClass ?? null } : {}),
    // 0.8.351 (O-GRAMMAR-C item 3): a magic item's power (Creation Secret).
    ...(power.fromItem ? { itemPower: true } : {}),
    // 0.8.331: the weapon or implement an attack power is used with ("when you use eldritch blast with this implement").
    ...(power.attack ? weaponFactsOf(weaponFor(actor, power, opts.options)) : {}),
    phase: 'reaction',
  });
  // 0.8.331 (owed — "when you spend an action point to make an attack / to use a power"): the action the point bought is
  // used now, so the heads that name its purpose answer here, before the attack rolls, with this use's facts (its first
  // target is "the target of the attack"); "… and the attack hits" answers this attack's hit (`apAttackId`).
  if (apUse) {
    delete actor.history.apActionPending;
    if (attackId) actor.history.apAttackId = attackId; else delete actor.history.apAttackId;
    fireTriggers(ctx, {
      when: 'spendActionPoint', subjectId: actor.id, otherId: plan.targets[0]?.id ?? null, powerId: power.id, powerName: power.name,
      keywords: powerKeywordsOf(actor, power), usage: usageKey(power), powerClass: power.className ? power.className.toLowerCase() : null,
      attackKind: attackKindOf(power), isBasic: basicKindOf(power), targetIds: plan.targets.map(t => t.id), ...(attackId ? { attackId } : {}),
      weaponAttack: !!power.attack?.weapon, ...(power.attack?.weapon ? { weaponGroups: weaponFor(actor, power, opts.options)?.groups ?? [] } : {}),
      apSpentOn: power.attack ? 'attack' : 'power', phase: 'reaction',
    });
  }
  const wasHidden = actor.status.hidden || has(actor, 'hidden');
  const kind = attackKindOf(power);
  const frame: AttackFrame = {
    actorId: actor.id, power, attackId, command: opts.command ?? null, parent: opts.parent ?? null, after: opts.after ?? null,
    opts: {
      ...(opts.terminalResponse ? { terminalResponse: opts.terminalResponse } : {}),
      ...(opts.free ? { free: true } : {}), ...(opts.targetIds ? { targetIds: [...opts.targetIds] } : {}),
      ...(opts.origin ? { origin: opts.origin } : {}), ...(opts.cells ? { cells: opts.cells } : {}),
      ...(opts.triggeringId ? { triggeringId: opts.triggeringId } : {}), ...(opts.isOpportunityAttack ? { isOpportunityAttack: true } : {}),
      ...(opts.triggeringAllyId ? { triggeringAllyId: opts.triggeringAllyId } : {}),
      ...(opts.oaProvokedBy ? { oaProvokedBy: opts.oaProvokedBy } : {}),
      ...(opts.viaFeature ? { viaFeature: opts.viaFeature } : {}),
      ...(opts.grantedBy ? { grantedBy: opts.grantedBy, grantClass: opts.grantClass ?? null } : {}),
      ...(opts.charging ? { charging: true } : {}), ...(opts.options ? { options: opts.options } : {}),
      ...(opts.noProvoke ? { noProvoke: true } : {}), ...(opts.trapTargets ? { trapTargets: true } : {}),
      ...(opts.attackObscurement ? { attackObscurement: opts.attackObscurement } : {}),
      ...(opts.triggeringDamageTypes ? { triggeringDamageTypes: [...opts.triggeringDamageTypes] } : {}),
    },
    plan: { targetIds: plan.targets.map(t => t.id), areaCells: plan.areaCells, origin: plan.origin, longRange: [...plan.longRange], ...(plan.secondaryTargets?.length ? { secondaryTargetIds: plan.secondaryTargets.map(t => t.id) } : {}) },
    wasHidden, kind, stage: 'declare', passDone: false, outcomes: [], preFired: false, markPassDone: false,
    ti: 0, swing: 0, attackIndex: 0, swingIndex: 0, targetId: null,
    natural: 0, rerolled: false, total: 0, outcome: null, defenseValue: 0, damage: null, extra: null, unreducible: false, reduceDamage: 0, halveDamage: false,
    sharedRoll: null, hitAny: false, hitsPerTarget: {}, hitOnce: [], missOnce: [], cancelled: false, powerTempHpGrants: {},
    killed: false, spent,
    beforeIndex: 0, eitherDone: [], effectIndex: 0, swingOutcomes: {},
  };
  if (frame.opts.excludeIds === undefined && opts.excludeIds) frame.opts.excludeIds = [...opts.excludeIds];
  if (opts.primaryTargetId) frame.opts.primaryTargetId = opts.primaryTargetId;
  if (opts.repeat) frame.opts.repeat = true;
  if (opts.attackOnly) frame.opts.attackOnly = true;
  // 0.8.342 (nested attacks pausable): a use an effect list made may park; made inside a running use, that use adopts it
  // when it parks behind the window this one hands back (`pauseAttack`).
  if (opts.nested) {
    frame.opts.nested = true;
    if (!opts.parent && frameRunning()) ctx.nestedAwaiting.add(frame.opts);
  }
  const parked = (r: UsePowerResult): UsePowerResult => {
    if (!opts.nested) return r;
    if (!r.paused) { ctx.nestedAwaiting.delete(frame.opts); return r; }
    return { ...r, nestedOpts: frame.opts };
  };
  // S5 (move.shiftBeforeAfter): a move before the attack, or a "before or after" the seat decides on, runs first.
  // 0.8.353 (O-LEADERS2): …and so does a teleport an ally's card handed the attacker for this attack (Fey Command).
  if ((power.before?.length || eitherMoveIndices(power).length || actor.history.apTeleportOffer) && !opts.charging) frame.stage = 'before';
  // Ranged/area attacks provoke from adjacent enemies before resolving — unless a feat the attacker carries
  // prints the exception for this attack (Staff Expertise, `Passives.noProvokeAttacks`).
  const noProvokeFeat = power.kind === 'attack' && !opts.noProvoke && !power.noProvoke
    ? rangedProvokeSuppressed(ctx, actor, power, kind, opts) : null;
  // Said only when it changed the outcome — with nobody adjacent the sentence had nothing to suppress.
  if (noProvokeFeat && ctx.living().some(e => e.side !== actor.side && e.kind !== 'object' && canAct(e) && !has(e, 'dazed')
    && withinReach(e, actor, e.passives.traits.includes('threateningReach') ? e.reach : 1) && seesCreature(ctx.terrain(), e, actor))) {
    ctx.note(`${power.name} provokes no opportunity attack (${noProvokeFeat})`);
  }
  // 0.8.351 (O-CONJ-C): the provocations are a queue the use works through, so a seat's window parks it and the takers
  // after that seat are still asked when it resumes (`runProvokeQueue`); a card's "provokes … whenever it attacks"
  // (`provokes` condition) is one more phase after the ranged/area one.
  const provokeQueue: ProvokePhase[] = [];
  if (power.kind === 'attack' && (kind === 'ranged' || kind === 'area') && !opts.noProvoke && !power.noProvoke && !noProvokeFeat) {
    // The provoked attack may itself pause (a seat's Shield against the
    // opportunity attack): this use then waits behind it and resumes at
    // `declare` when it completes.
    // 0.8.331 (Harrowing Swarm Captain): the attack's own targets may be exempt (`NoProvokeAttack.fromTargets`).
    const exempt = provokeExemptTargets(ctx, actor, power, kind, opts, frame.plan.targetIds, true);
    provokeQueue.push({ why: kind === 'ranged' ? 'ranged' : 'area', exceptIds: [...exempt] });
  }
  if (power.kind === 'attack' && !opts.noProvoke && !opts.isOpportunityAttack && !opts.terminalResponse) {
    const actIds = actProvokedIds(ctx, actor, attackActs(kind), frame.plan.targetIds);
    if (actIds.length) provokeQueue.push({ why: 'act', onlyIds: actIds, exceptIds: [], act: kind === 'melee' ? 'meleeAttack' : kind === 'close' ? 'closeAttack' : 'attack' });
  }
  if (provokeQueue.length) {
    frame.provokeQueue = provokeQueue;
    const r = runProvokeQueue(ctx, frame, actor);
    if (r === 'paused') return parked({ ok: true, hitAny: false, attackId, targets: [], paused: true });
    if (r === 'cut') {
      ctx.note(`${actor.name}'s ${power.name} is cut short`, 'bad');
      return { ok: true, hitAny: false, attackId, targets: [], cancelled: true };
    }
  }
  return parked(runFrame(ctx, frame));
}

/** 0.8.330: the creatures whose death response is being made right now (a terminal frame is on the stack, first run or
 *  resumed). Transient, like `swinging`: never part of the state. Read by `fireTriggers` — an answer aimed back at one
 *  of them has nobody to hit. */
const makingDeathResponse: CombatantId[] = [];
export function isMakingDeathResponse(id: CombatantId | null | undefined): boolean {
  return !!id && makingDeathResponse.includes(id);
}

/** Run the frame from its current stage; pauses (returns `paused`) or finishes the use. */
function runFrame(ctx: Ctx, frame: AttackFrame): UsePowerResult {
  // Older suspended frames predate this execution-local provenance record. Default them safely on resume; the
  // next state clone persists it. Restore the previous binding so a synchronous nested attack cannot hijack its
  // parent's record for the rest of the same command.
  frame.powerTempHpGrants ??= {};
  const restoreTempHpGrants = bindPowerTempHpGrants(ctx, frame.attackId, frame.powerTempHpGrants);
  if (frame.opts.terminalResponse) makingDeathResponse.push(frame.actorId);
  runningFrames += 1;
  try { return runBoundFrame(ctx, frame); }
  finally {
    runningFrames -= 1;
    restoreTempHpGrants();
    if (frame.opts.terminalResponse) { const at = makingDeathResponse.lastIndexOf(frame.actorId); if (at >= 0) makingDeathResponse.splice(at, 1); }
  }
}

function runBoundFrame(ctx: Ctx, frame: AttackFrame): UsePowerResult {
  removeExpiredSentinels(ctx);
  const actor = ctx.c(frame.actorId);
  let power = frame.power;
  if (frame.stage === 'before') {
    const paused = runBefore(ctx, frame);
    if (paused) return { ok: true, hitAny: false, attackId: frame.attackId, targets: [...frame.plan.targetIds], paused: true };
    if (frame.cancelled) return { ok: true, hitAny: false, attackId: frame.attackId, targets: [], cancelled: true };
    // 0.8.345: the before stage may have re-bound a "Melee or Ranged weapon" card to its ranged half (runBefore).
    power = frame.power;
  }
  if (frame.stage === 'declare') {
    if (power.kind === 'attack' && !canFinishTerminalAttack(actor, frame.opts.terminalResponse)) {
      ctx.note(`${actor.name}'s ${power.name} is cut short`, 'bad');
      return { ok: true, hitAny: false, attackId: frame.attackId, targets: [], cancelled: true };
    }
    // Hostile act alerts held rooms that see it (delve phase machine).
    if (power.kind === 'attack') alertOnHostileAct(ctx, actor, frame.plan.targetIds);
    // S6 (condition.durationSpecial): "until you attack" / "until it is attacked" end here, as the attack is declared.
    if (power.attack && frame.attackId) {
      fireDurationEvent(ctx, { event: 'attacks', id: actor.id });
      for (const tid of frame.plan.targetIds) fireDurationEvent(ctx, { event: 'attacked', id: tid });
    }
    if (power.attack && frame.attackId) {
      // S10 (D11, QdAVz90w87a5JE73piJm): an attack from a square nobody on the targets' side had seen reveals the
      // attacker to that side as the attack is declared — "Something in the dark" gets a name and a distance in
      // the log instead of reading as an enemy outside the room. A creature HIDDEN by stealth keeps its combat
      // advantage and is revealed after the attack (frame.wasHidden, below); this is the plain unseen case.
      let fromTheDark: number | undefined;
      if (!actor.status.hidden && frame.plan.targetIds.length) {
        const sides = new Set<Side>();
        for (const tid of frame.plan.targetIds) { const t = ctx.maybe(tid); if (t && t.side !== actor.side && !actor.status.seenBy.includes(t.side)) sides.add(t.side); }
        if (sides.size) {
          let nearest = Infinity;
          for (const tid of frame.plan.targetIds) { const t = ctx.maybe(tid); if (t) nearest = Math.min(nearest, footprintDistance(actor.pos, actor.sizeCells, t.pos, t.sizeCells)); }
          fromTheDark = Number.isFinite(nearest) ? nearest : 0;
          for (const side of sides) { actor.status.seenBy.push(side); ctx.emit({ type: 'Seen', combatantId: actor.id, bySide: side, byId: null, how: 'attacked' }); }
        }
      }
      ctx.emit({ type: 'AttackDeclared', attackId: frame.attackId, attackerId: actor.id, powerId: power.id, powerName: power.name, targetIds: [...frame.plan.targetIds], kind: frame.kind, vs: power.attack.vs, ...(frame.plan.areaCells.length ? { areaCells: frame.plan.areaCells } : {}), ...(fromTheDark != null ? { fromTheDark } : {}) });
      ctx.s.history.thisEncounter.attacks += 1;
      actor.history.attacksThisTurn += 1;
      // Coverage batch 1 (Sword Duel's "if the target does not attack you during its turn"): whom it attacked this turn.
      (actor.history.attackedThisTurn ??= []).push(...frame.plan.targetIds);
      frame.stage = 'pre';
    }
  }
  if (power.attack && frame.attackId && frame.stage !== 'declare') {
    const paused = runSwings(ctx, frame);
    if (paused) return { ok: true, hitAny: frame.hitAny, attackId: frame.attackId, targets: [...frame.plan.targetIds], paused: true };
  }
  return finishPowerUse(ctx, frame);
}

/**
 * S5 (move.shiftBeforeAfter): the before stage — the `before` list's moves, then the Effect line's "before or
 * after" moves (a seat's window offers "after the attack"; the brain moves first only when the target is out of
 * reach), then the targets are planned again at the real reach: a target the move did not bring into reach
 * loses the attack (RC p.236, the action stays spent). Returns true when a window parked the use.
 */
function runBefore(ctx: Ctx, frame: AttackFrame): boolean {
  const actor = ctx.c(frame.actorId);
  const power = frame.power;
  const canPause = pausable(frame);
  const first = frame.plan.targetIds[0] ?? null;
  const env: EffectEnv = { actorId: actor.id, grabbedIds: [...actor.status.grabbing], targetId: first, triggeringId: frame.opts.triggeringId ?? null, ...(frame.opts.triggeringAllyId ? { triggeringAllyId: frame.opts.triggeringAllyId } : {}), attackId: frame.attackId ?? undefined, powerId: power.id, powerName: power.name, areaCells: frame.plan.areaCells, origin: frame.plan.origin ?? frame.opts.origin ?? null, ...(frame.opts.options?.placements ? { placements: frame.opts.options.placements } : {}), attackKind: frame.kind, where: 'effect', power, pausable: canPause, beforeAttack: true, ...(frame.opts.triggeringDamageTypes ? { triggeringDamageTypes: frame.opts.triggeringDamageTypes } : {}) };
  const before = power.before ?? [];
  // 0.8.353 (O-LEADERS2 — Fey Command): the teleport an ally's card handed this attacker for the attack its action point bought.
  {
    const offer = takeApTeleportOffer(actor);
    if (offer) { const pause = applyEffect(ctx, offer, env); if (pause) { pauseAttack(ctx, frame, [pause.decisionId]); return true; } }
  }
  for (; frame.beforeIndex < before.length; frame.beforeIndex++) {
    const openBefore = new Set(ctx.s.pendingDecisions.map(d => d.id));
    const pause = applyEffect(ctx, before[frame.beforeIndex], env);
    if (pause) { frame.beforeIndex += 1; pauseAttack(ctx, frame, [pause.decisionId]); return true; }
    // 0.8.351 (T-WARLORD-A, Wolf Pack Tactics): "Before the attack, an ally … can shift 1 square" — the pick of the ally
    // is made before the attack too, so the attack waits on it (`beforeAttackPickWindow`).
    const pick = canPause ? beforeAttackPickWindow(ctx, openBefore) : null;
    if (pick) { frame.beforeIndex += 1; pauseAttack(ctx, frame, [pick]); return true; }
  }
  // "Before or after": the seat is asked with the option to wait; the brain waits unless the target is out of reach.
  const either = eitherMoveIndices(power).filter(i => !frame.eitherDone.includes(i) && frame.beforeIndex < before.length + 1 + i);
  for (const i of either) {
    frame.beforeIndex = before.length + 1 + i;
    const e = power.effect[i];
    const seat = (actor.controller.startsWith('player:') || actor.controller === 'host') && !ctx.s.options.autoPlayerReactions && canPause;
    if (seat) {
      const pause = applyEffect(ctx, e, { ...env, canDefer: true });
      if (pause) { frame.eitherDone.push(i); pauseAttack(ctx, frame, [pause.decisionId]); return true; }
      frame.eitherDone.push(i);
      continue;
    }
    const inReach = first ? planTargets(ctx, actor, power, { ...frame.opts, afterBefore: true }).targets.some(t => t.id === first) : true;
    if (!inReach) { applyEffect(ctx, e, env); frame.eitherDone.push(i); }
  }
  frame.beforeIndex = before.length + 1 + power.effect.length;
  // The targets at the real reach.
  let plan = planTargets(ctx, actor, power, { ...frame.opts, afterBefore: true });
  let lost = frame.plan.targetIds.filter(id => !plan.targets.some(t => t.id === id));
  // 0.8.345 (Deft Strike beside the Ashbound Juggernaut, across a wall): a "Melee or
  // Ranged weapon" card was bound to its MELEE half at declaration because the target stood within reach-plus-move
  // (throwingView), and the seat's own move then ended out of melee reach ("still out of reach (reach 1, distance 3)")
  // with the target in plain sight. The card can be made either way (PHB p.215/p.218), so before the attack is lost the
  // RANGED half is tried from where the move ended — the thrown weapon in hand, or the hand's own ranged weapon — and the
  // use is re-bound to it. A seat that NAMED the melee half (`AttackOptions.mode`) is held to its word, as before.
  if (lost.length && power.attack && power.dualWeapon && power.area.kind === 'melee' && frame.opts.options?.mode !== 'melee') {
    const half = rangedHalfOf(actor, power, frame.opts.options, true);
    if (half) {
      const rangedPlan = planTargets(ctx, actor, half, { ...frame.opts, afterBefore: true });
      if (lost.every(id => rangedPlan.targets.some(t => t.id === id))) {
        const w = weaponFor(actor, half, frame.opts.options);
        const names = lost.map(id => ctx.maybe(id)?.name ?? id).join(', ');
        ctx.note(`${power.name}: ${names} ${lost.length === 1 ? 'is' : 'are'} out of melee reach from where the move ended — made as a ranged attack with ${w?.name ?? 'the weapon in hand'} instead`, 'info');
        frame.power = half;
        frame.kind = attackKindOf(half);
        plan = rangedPlan;
        lost = [];
      }
    }
  }
  if (lost.length && power.attack) {
    for (const id of lost) {
      const t = ctx.maybe(id);
      // 0.8.330 (Deft Strike): a ranged target named for the square the move reaches can be lost to SIGHT, not reach.
      // 0.8.342: every other loss says what the planner found — "a wall is between you
      // and Captain Andrezhej" was reported as "still out of reach", and read as the sight the captain had of her.
      const why = !t ? `${id} is no longer in the fight`
        : power.area.kind === 'ranged' && !combatantsSee(ctx.terrain(), actor, t) ? `there is no line of sight to ${t.name} from where the move ended`
        : `${targetProblem(ctx, ctx.terrain(), geoActor(ctx, actor, frame.opts, power), t, power, weaponFor(actor, power, frame.opts.options), new Set())
          .replace(/ is out of reach /, ' is still out of reach ').replace(/^a wall is between you and /, `a wall is between ${actor.name} and `)} (from where the move ended)`;
      ctx.emit({ type: 'AttackLost', attackId: frame.attackId ?? '', attackerId: actor.id, targetId: id, powerId: power.id, reason: why });
    }
    frame.plan.targetIds = frame.plan.targetIds.filter(id => !lost.includes(id));
    if (!frame.plan.targetIds.length && power.targets.count !== 'each') { frame.cancelled = true; frame.stage = 'declare'; return false; }
  }
  frame.plan.areaCells = plan.areaCells; frame.plan.origin = plan.origin; frame.plan.longRange = [...plan.longRange];
  frame.stage = 'declare';
  return false;
}

/** S5: the frame's swing tally for one target, as a rider's predicate reads it. */
function hitsFor(frame: AttackFrame, targetId: CombatantId, attacks: number): NonNullable<EffectEnv['hits']> {
  return { onTarget: frame.hitsPerTarget[targetId] ?? 0, attacks, sequence: [...(frame.swingOutcomes[targetId] ?? [])] };
}

/** Everything a use does after its attack rolls: the reliable-daily refund,
 *  the reveal, the Effect line, the fail-loud notes, grabs and the end check.
 *  S5: the Effect line can park behind a seat's move window; the use resumes at
 *  the next effect (stage `effect`, `frame.effectIndex`). */
function finishPowerUse(ctx: Ctx, frame: AttackFrame): UsePowerResult {
  const actor = ctx.c(frame.actorId);
  const power = frame.power;
  const attackId = frame.attackId;
  const inst = actor.powers.find(p => p.def.id === power.id);
  const targets = frame.plan.targetIds.map(id => ctx.maybe(id)).filter((c): c is Combatant => !!c);
  if (frame.stage === 'effect') return finishEffectLine(ctx, frame, targets);
  // S4 (resource.usage): the refund the card prints, answered now the outcome is known. Appendix D #33's
  // reliable daily is one spelling of it ("not expended when every attack misses"); "If this attack drops a
  // target to 0 hit points, the power is not expended" and "the power is not expended" are the others. What
  // comes back is exactly what was spent — a use, an expenditure, or the points drawn from a pool.
  const refundWhen = power.notExpended ?? (power.usage.kind === 'daily' && power.usage.reliable ? 'allMiss' : null);
  if (refundWhen && frame.spent && !frame.opts.free && refundHolds(refundWhen, frame) && !(refundWhen === 'killOncePerDay' && dailyRefundTaken(actor, power.id))) {
    refundUseOf(actor, inst, frame.spent);
    // 0.8.351 (O-ITEMS — Brand of Death's Gate): "the first time you use this power each day" — once until the extended rest.
    if (refundWhen === 'killOncePerDay') markDailyRefund(ctx, actor, power);
    ctx.emit({ type: 'PowerRecharged', combatantId: actor.id, powerId: power.id, powerName: power.name, reason: 'notExpended' });
    ctx.note(`${power.name} is not expended (${REFUND_WHY[refundWhen]})`, 'good');
    frame.spent = null;
  }
  // Attacking from hiding: combat advantage was applied; now revealed. 0.8.330: unless the card's own move already
  // gave the attacker away before the swing (`walkEffectMove`'s reveal) — it is not revealed twice.
  // 0.8.339 (u2vy6CKj — Unseen Shot: "You remain hidden if you have any cover or concealment"): the miss
  // trigger set the flag; it holds when the attack's target has the user under cover or concealment from where it
  // stands. Cleared either way, so a flag nothing judged never outlives its attack.
  const keepHidden = !!actor.history.remainHiddenAttack && frame.wasHidden && targets.length > 0 && !clearViewOf(ctx, targets[0], actor);
  actor.history.remainHiddenAttack = false;
  if (keepHidden) ctx.note(`${actor.name} remains hidden — cover or concealment holds`, 'good');
  // 0.8.344: a card's own Stealth check on its Hit or Miss line already revealed the attacker and hid it again
  // (effects.ts `skillCheck.hide`) — that hiding is the card's, not the one the attack gives away.
  const hidAgain = !!attackId && actor.history.hidAfterAttack === attackId;
  if (actor.history.hidAfterAttack) delete actor.history.hidAfterAttack;
  if (!keepHidden && !hidAgain && frame.wasHidden && (actor.status.hidden || has(actor, 'hidden')) && (power.kind === 'attack' || power.attack)) {
    actor.status.hidden = false;
    for (const side of ['party', 'enemy'] as const) if (!actor.status.seenBy.includes(side)) actor.status.seenBy.push(side);
    if (actor.kind !== 'object') ctx.emit({ type: 'Revealed', combatantId: actor.id, reason: 'attacked' });
    for (const inst2 of actor.conditions.filter(x => x.kind === 'hidden')) endCondition(ctx, actor, inst2.id, 'effect');
  }
  frame.stage = 'effect';
  frame.effectIndex = 0;
  return finishEffectLine(ctx, frame, targets);
}

/** The Effect line and the tail of a use (S5: resumable at `frame.effectIndex`). */
function finishEffectLine(ctx: Ctx, frame: AttackFrame, targets: Combatant[]): UsePowerResult {
  const actor = ctx.c(frame.actorId);
  const power = frame.power;
  const attackId = frame.attackId;
  const canPause = pausable(frame);
  const perTarget = attacksPerTarget(ctx, actor, power, targets.length);
  // Effect line: actor-scoped effects once; target-scoped per target.
  const env0: EffectEnv = { actorId: actor.id, grabbedIds: [...actor.status.grabbing], targetId: targets[0]?.id ?? null, triggeringId: frame.opts.triggeringId ?? null, ...(frame.opts.triggeringAllyId ? { triggeringAllyId: frame.opts.triggeringAllyId } : {}), attackId: attackId ?? undefined, powerId: power.id, powerName: power.name, areaCells: frame.plan.areaCells, origin: frame.plan.origin ?? frame.opts.origin ?? null, ...(frame.opts.options?.placements ? { placements: frame.opts.options.placements } : {}), attackKind: frame.kind, where: 'effect' as const, power, attackVs: power.attack?.vs ?? null, primaryTargetId: frame.opts.primaryTargetId ?? null,
    // 0.8.309: the use's own target list rides the Effect line, so a `self.targetCount` gate can be judged and a
    // chooser that takes over "the target" for its pick can still name the card's targets (`eachTarget`).
    powerTargetIds: targets.map(t => t.id), ...(targets[0] ? { hits: hitsFor(frame, targets[0].id, perTarget) } : {}), ...(frame.opts.triggeringDamageTypes ? { triggeringDamageTypes: frame.opts.triggeringDamageTypes } : {}) };
  // S4 (item.consumableUsage): "You apply the poison to your melee weapon. … the next creature you hit
  // takes …" — the grammar puts that sentence on the consume as its riders; they ride the weapon, not this moment.
  for (; frame.effectIndex < power.effect.length; frame.effectIndex++) {
    const e = power.effect[frame.effectIndex];
    // S5: a "before or after" move already made at the before stage; a repeat's own repeat sentence.
    if (frame.eitherDone.includes(frame.effectIndex)) continue;
    if (frame.opts.repeat && e.kind === 'usePower' && e.power === '$this') continue;
    if (frame.opts.attackOnly) continue;
    // A single scoped basic-attack wrapper must let the defender interrupt its
    // nested attack. Park the outer effect cursor AFTER this use, so resuming
    // the child cannot fire the basic attack twice or spend the action again.
    // Other usePower forms keep their existing dispatcher (multi-use/ally uses
    // need their own resumable loop, not this single-child continuation).
    if (canPause && e.kind === 'usePower' && e.power === '$rba' && e.attackObscurement
      && e.times == null && e.by == null && e.who == null && !e.opportunity && !e.coupDeGrace) {
      const basic = resolveUsePower(actor, e.power);
      if (basic) {
        const parentFrame: AttackFrame = { ...frame, effectIndex: frame.effectIndex + 1 };
        const parent: SuspendedCommand = {
          kind: 'attack', attackId: attackId ?? '',
          command: frame.command ?? (frame.parent && 'command' in frame.parent ? frame.parent.command : { type: 'EndTurn', actorId: actor.id }),
          stage: 'effect', decisionId: '', decisionIds: [], data: { frame: parentFrame },
          ...(frame.parent ? { parent: frame.parent } : {}),
        };
        // Only this existing single scoped-RBA continuation gains a seat choice.
        // Other auto-target uses retain their historical policy.
        const initial = planTargets(ctx, actor, basic, { free: true,
          ...(targets[0] ? { targetIds: [targets[0].id] } : {}) });
        if (!initial.legal && !ctx.s.options.autoPlayerReactions
          && (actor.controller.startsWith('player:') || actor.controller === 'host')) {
          const candidates = initial.candidates
            .filter(c => c.side !== actor.side && checkPowerUse(ctx, actor, basic,
              { free: true, targetIds: [c.id], attackObscurement: e.attackObscurement }).legal)
            .sort((a, b) => distanceBetween(actor, a) - distanceBetween(actor, b) || byCodePoint(a.id, b.id));
          if (candidates.length > 1) {
            const id = ctx.nextId('dc');
            const decision: AttackChoice = { id, kind: 'chooseTarget', forId: actor.id,
              reason: `${power.name}: choose the ranged basic attack target`,
              candidates: candidates.map(c => c.id), defaultChoice: 'engine',
              pendingAttackUse: { powerId: basic.id, attackObscurement: e.attackObscurement,
                ...(frame.opts.triggeringId ? { triggeringId: frame.opts.triggeringId } : {}) } };
            ctx.s.pendingDecisions.push(decision);
            ctx.emit({ type: 'DecisionOpened', decision });
            pauseAttack(ctx, parentFrame, [id]);
            return { ok: true, hitAny: frame.hitAny, attackId, targets: [...frame.plan.targetIds], paused: true };
          }
        }
        const res = usePowerNow(ctx, actor, basic, {
          free: true, autoTarget: true, parent,
          triggeringId: frame.opts.triggeringId ?? null,
          ...(targets[0] ? { targetIds: [targets[0].id] } : {}),
          attackObscurement: e.attackObscurement,
        });
        if (res.paused) return { ok: true, hitAny: frame.hitAny, attackId, targets: [...frame.plan.targetIds], paused: true };
        continue;
      }
    }
    if (isActorScoped(e) || targets.length <= 1) {
      const pause = applyEffect(ctx, e, { ...env0, pausable: canPause });
      if (pause) { frame.effectIndex += 1; pauseAttack(ctx, frame, [pause.decisionId]); return { ok: true, hitAny: frame.hitAny, attackId, targets: [...frame.plan.targetIds], paused: true }; }
    }
    else if (canPause && (perTargetMoveAsks(e) || perTargetChoiceAsks(e))) {
      // 0.8.353 (T-ALLYSHIFT, Ardent Alacrity): …and a per-target branch whose branches are the target's moves.
      // 0.8.351 (T-WARLORD-A, plan decision 1): "you and each ally in the burst shift 1 square" — each mover's seat is
      // asked in turn; the use waits on one window at a time and goes on with the next target once it is answered.
      for (let ti = frame.effectTargetIndex ?? 0; ti < targets.length; ti++) {
        const tg = targets[ti];
        const pause = applyEffect(ctx, e, { ...env0, targetId: tg.id, hits: hitsFor(frame, tg.id, perTarget), pausable: true });
        if (pause) {
          if (ti + 1 < targets.length) frame.effectTargetIndex = ti + 1;
          else { frame.effectTargetIndex = undefined; frame.effectIndex += 1; }
          pauseAttack(ctx, frame, [pause.decisionId]);
          return { ok: true, hitAny: frame.hitAny, attackId, targets: [...frame.plan.targetIds], paused: true };
        }
      }
      frame.effectTargetIndex = undefined;
    }
    else for (const tg of targets) applyEffect(ctx, e, { ...env0, targetId: tg.id, hits: hitsFor(frame, tg.id, perTarget) });
    // 0.8.330: as at the swing boundary, only a use that can park drains the queue here.
    if (canPause && drainDeathResponses(ctx, deathResponseParent({ ...frame, effectIndex: frame.effectIndex + 1 }))) return { ok: true, hitAny: frame.hitAny, attackId, targets: [...frame.plan.targetIds], paused: true };
  }
  // 0.8.311 (Predator's Flurry): "You shift 2 squares and then make a secondary attack" — the
  // secondary swings HERE, once the Effect line (the shift the seat chose) has finished, so its one-creature
  // pick is made from where the druid landed. It used to open at the reaction stage, before the shift, and the
  // seat's target window was answered by a creature the shift then walked away from.
  if (frame.secondaryAfterEffect && !frame.secondaryDone && power.secondary) {
    frame.secondaryDone = true;
    const primary = targets[0];
    if (primary && (!primary.status.dead || power.secondary.targets.exclude === 'primaryTarget' || !!power.secondary.targets.primaryOrOther)) {
      if (secondaryUse(ctx, frame, primary)) return { ok: true, hitAny: frame.hitAny, attackId, targets: [...frame.plan.targetIds], paused: true };
    }
  }
  if (power.notAutomated?.length) {
    // 0.8.359 (a user's run 6wElXCwf: Wild Shape said eleven things were "not automated" at every press, three times
    // a fight): a note the residual policy reads as having NO PLAY EFFECT — a restated rule the engine enforces, the
    // look of a form, flavor (`isNoPlayEffect(noteFamilyOf(…))`, the verdict the sheet and the coverage audit already
    // give it) — leaves nothing to do by hand, so the fail-loud channel does not say it. The card keeps the note.
    for (const text of power.notAutomated) {
      if (isNoPlayEffect(noteFamilyOf(text))) continue;
      ctx.emit({ type: 'NotAutomated', combatantId: actor.id, powerId: power.id, text, where: 'effect' });
    }
  }
  // 0.8.330: a death response is over — what only a standing creature keeps (a grab, a mark) ends with it.
  if (frame.opts.terminalResponse) settleTerminalDeath(ctx, actor);
  checkGrabs(ctx);
  // A nested child cannot clear encounter state before its paid outer tail.
  if (!frame.parent) checkEncounterEnd(ctx);
  if (frame.after === 'charge') finishCharge(ctx, actor);
  // 0.8.362 (E2, Fey Charge: "If the charge attack hits, you do not expend fey step"): the power the charge's teleport leg
  // expended comes back once the charge attack has resolved, if it hit.
  if (frame.opts.charging && actor.history.chargeTeleportRefund) {
    const refundId = actor.history.chargeTeleportRefund;
    delete actor.history.chargeTeleportRefund;
    const inst = actor.powers.find(p => p.def.id === refundId);
    if (inst && frame.hitAny && inst.expended) {
      refundUseOf(actor, inst, { kind: 'expended' });
      ctx.emit({ type: 'PowerRecharged', combatantId: actor.id, powerId: inst.def.id, powerName: inst.def.name, reason: 'notExpended' });
      ctx.note(`${actor.name}'s charge attack hit — ${inst.def.name} is not expended`, 'good');
    }
  }
  // S2b: "when you charge", "after charging" — the charge is complete once its attack has resolved.
  if (frame.opts.charging) fireTriggers(ctx, { when: 'charged', subjectId: actor.id, otherId: targets[0]?.id ?? null, ...(attackId ? { attackId } : {}), hit: frame.hitAny, moveMode: 'charge', phase: 'reaction' });
  return { ok: true, hitAny: frame.hitAny, attackId, targets: [...frame.plan.targetIds] };
}

/** S4 (resource.usage): why a use came back, for the log. */
const REFUND_WHY: Record<NotExpendedWhen, string> = {
  allMiss: 'every attack missed', miss: 'the attack missed', hit: 'the attack hit',
  kill: 'the attack dropped a target', always: 'the power says so', secondaryMiss: 'the secondary attack missed',
  killOncePerDay: 'the attack dropped a target — once a day',
};

/** A charge's bookkeeping after its attack (executeCharge's tail, owed by a paused charge). */
function finishCharge(ctx: Ctx, c: Combatant): void {
  c.actions.charged = true;
  c.actions.moveInProgress = null;
  for (const inst of c.conditions.filter(x => x.kind === 'charging')) endCondition(ctx, c, inst.id, 'expired');
}

/** Reset the per-swing fields for the next swing. */
function nextSwing(frame: AttackFrame): void {
  frame.stage = 'pre'; frame.passDone = false; frame.outcomes = []; frame.preFired = false;
  frame.targetId = null; frame.natural = 0; frame.rerolled = false; frame.total = 0; frame.outcome = null;
  frame.defenseValue = 0; frame.damage = null; frame.reduceDamage = 0; frame.halveDamage = false;
  frame.extra = null; frame.unreducible = false;
  delete frame.hitRiders;
  delete frame.damageAskedFor;
  delete frame.missPacket;
  delete frame.baseRoll;
  delete frame.damageRerolled;
  delete frame.rollMissed;
  delete frame.rerollCA;
  delete frame.preDamageBonus;
  delete frame.rowDouble;
}

/** 0.8.317 (E1): "Your beast companion makes a secondary attack against the target" — "Secondary Attack: Beast's
 *  attack bonus vs. AC". The BEAST swings, from its own square, with its own number: its seated basic attack's
 *  bonus (plus whatever the line adds), its own damage die for [B] and its own ability modifiers. With no beast on
 *  the board, or one that cannot act, there is no secondary attack. Shared by the swing and by the seat's choice of
 *  its target ("One creature other than the primary target"), so both roll the same number. */
function beastStage(ctx: Ctx, ownerId: CombatantId, stage: PowerDef): { actor: Combatant; power: PowerDef } | { reason: string; unread?: boolean } {
  const beast = ownedCreatures(ctx.s, ownerId, 'beast').find(c => !c.status.dead && !c.status.removed) ?? null;
  if (!beast || !canAct(beast)) return { reason: beast ? `${beast.name} cannot act` : 'your beast companion is not on the board' };
  // 0.8.317 (E1 fix round): the beast's attack bonus and its [B] die are ITS statistics — the basic attack the seat
  // builds from the companion's own row (Martial Power: the row's attack bonus + your level; its damage die), which
  // is what the sheet's companion block prints. A beast seated without one (a card that names "Beast's attack
  // bonus" instead of printing it, and whose companion row could not be found) has no number to roll: the stage is
  // left to the table, in words, rather than swung at +0 with a guessed d8.
  const basic = beastBasicAttack(beast);
  if (!basic) return { reason: `${beast.name} has no attack bonus or damage die on the board (its card names "Beast's attack bonus" without printing it) — make the secondary attack by hand`, unread: true };
  return { actor: beast, power: { ...stage, attack: { ...stage.attack!, bonus: basic.bonus + (stage.attack!.bonus ?? 0) } } };
}

/** 0.8.317 (E1 fix round): a beast companion's own attack numbers — its seated basic attack's bonus and the damage die
 *  its [B] stands for — or null when the seat gave it none it can read. Shared by the stage (the roll) and
 *  `damageAmount` (the dice), so the two can never disagree. */
export function beastBasicAttack(beast: Combatant): { bonus: number; die: { count: number; sides: number } } | null {
  const basic = beast.powers.find(p => p.def.basic === 'melee' && p.def.attack)?.def
    ?? beast.powers.find(p => p.def.kind === 'attack' && p.def.attack && p.def.area.kind === 'melee')?.def;
  if (!basic?.attack) return null;
  const dice = basic.hit.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage')?.damage.dice ?? '';
  const die = /^\s*(\d*)d(\d+)\b/i.exec(dice);
  if (!die) return null;
  return { bonus: basic.attack.bonus ?? 0, die: { count: parseInt(die[1] || '1', 10), sides: parseInt(die[2], 10) } };
}

/** Run the embedded secondary with a paid, post-primary continuation. */
function secondaryUse(ctx: Ctx, frame: AttackFrame, primary: Combatant): boolean {
  const owner = ctx.c(frame.actorId);
  if (!canAct(owner)) return false;
  let actor = owner;
  let secondary = frame.power.secondary!;
  if (secondary.attack?.companion === 'beast') {
    const stage = beastStage(ctx, owner.id, secondary);
    if ('reason' in stage) {
      // 0.8.317 (E1 fix round): a beast whose numbers the board does not have is a stage the table makes — said as
      // not automated, the way any other unread line is.
      if (stage.unread) ctx.emit({ type: 'NotAutomated', combatantId: owner.id, powerId: frame.power.id, text: `${frame.power.name}: ${stage.reason}`, where: 'hit' });
      else ctx.note(`${frame.power.name}: ${stage.reason} — no secondary attack`, 'info');
      return false;
    }
    ({ actor, power: secondary } = stage);
  }
  // 0.8.351 (O-GRAMMAR-C item 6, Furious Immolation: "Make a secondary attack as an area burst 4 with the same origin square"):
  // the stage is placed on the primary's own origin square and made ONCE for the use, at every creature its burst holds — it
  // had been centred on each primary target in turn, at the primary's size.
  if (secondary.area.kind !== 'personal' && secondary.area.kind !== 'wall' && secondary.area.origin === 'sameOrigin') {
    if (frame.sameOriginDone) return false;
    frame.sameOriginDone = true;
    const at = frame.plan.origin ?? frame.opts.origin ?? null;
    if (!at) { ctx.note(`${frame.power.name}: no origin square for the secondary attack — make it by hand`, 'info'); return false; }
    frame.secondaryPending = true;
    const parentSame = pausable(frame) ? deathResponseParent({ ...frame }) : undefined;
    const res = usePowerNow(ctx, actor, secondary, { free: true, noProvoke: true, autoTarget: true, origin: { x: at.x, y: at.y }, triggeringId: frame.opts.triggeringId ?? null, primaryTargetId: primary.id, ...(parentSame ? { parent: parentSame } : {}) });
    if (res.paused) return true;
    frame.hitAny ||= res.hitAny;
    if (res.ok && !res.hitAny) frame.secondaryMissed = true;
    delete frame.secondaryPending;
    return false;
  }
  const elsewhere = secondary.targets.exclude === 'primaryTarget';
  // 0.8.317 (E1 fix round, Twin-Soul Strike): "The primary target or another creature" — the seat chooses among every
  // creature the stage can reach, the primary target first; the engine's own pick is the primary target while it is
  // still a legal target, else the nearest one that is.
  const either = !elsewhere && !!secondary.targets.primaryOrOther;
  // pass69 residual 2: a stage whose printed area is "centered on the primary target" is PLACED on that
  // creature's square — the origin is known here, so nothing has to ask for it or fall back to the caster's own.
  const centredOnPrimary = secondary.area.kind !== 'personal' && secondary.area.kind !== 'wall'
    && secondary.area.origin === 'primaryTarget';
  const burstOrigin: Cell | null = centredOnPrimary ? { x: primary.pos.x, y: primary.pos.y } : null;
  // 0.8.309 (Dual Strike): when the seat NAMED the secondary's creature — by tapping both on a card whose
  // secondary takes one of its own — swing at that one instead of picking. Only a creature still standing and
  // not the primary; otherwise the stage picks for itself exactly as it did.
  const named = (frame.plan.secondaryTargetIds ?? [])
    .map(id => ctx.maybe(id)).filter((c): c is Combatant => !!c && !c.status.dead && c.id !== primary.id);
  const opts: UsePowerOpts = { free: true, noProvoke: true,
    triggeringId: frame.opts.triggeringId ?? null, primaryTargetId: primary.id,
    ...(burstOrigin ? { origin: burstOrigin } : {}),
    ...(elsewhere
      ? (named.length ? { targetIds: named.map(c => c.id), excludeIds: [primary.id] } : { autoTarget: true, excludeIds: [primary.id] })
      : either ? { targetIds: [primary.id], autoTarget: true }
      : { targetIds: [primary.id] }) };
  frame.secondaryPending = true;
  const parent = pausable(frame) ? deathResponseParent({ ...frame }) : undefined;
  if (parent && (elsewhere || either) && !named.length && !ctx.s.options.autoPlayerReactions
    && (actor.controller.startsWith('player:') || actor.controller === 'host')) {
    const plan = planTargets(ctx, actor, secondary, opts);
    // "One creature other than the primary target" lets an ALLY be chosen, and
    // that stays true — the set is the rules-legal one. The ORDER is not a rule
    // though, and sorting by distance alone put a party member first whenever
    // they stood as close as the nearest enemy, with nothing in the row to say
    // so; pass 68's harness picked candidate #1 and breathed on its own cleric.
    // Enemies first, then allies, each by distance and then by id.
    const candidates = plan.candidates.filter(c => checkPowerUse(ctx, actor, secondary,
      { ...opts, autoTarget: false, targetIds: [c.id] }).legal)
      .sort((a, b) => Number(a.side === actor.side) - Number(b.side === actor.side)
        || distanceBetween(actor, a) - distanceBetween(actor, b)
        || byCodePoint(a.id, b.id));
    // E1 fix round: "the primary target or another creature" offers the primary target first (the engine's pick).
    if (either) {
      const at = candidates.findIndex(c => c.id === primary.id);
      if (at > 0) candidates.unshift(...candidates.splice(at, 1));
    }
    if (candidates.length > 1) {
      const id = ctx.nextId('dc');
      const decision: AttackChoice = { id, kind: 'chooseTarget', forId: actor.id,
        reason: `${frame.power.name}: choose the secondary attack target`,
        candidates: candidates.map(c => c.id), defaultChoice: 'engine',
        pendingAttackUse: { kind: 'secondary', primaryTargetId: primary.id,
          ...(either ? { primaryAllowed: true } : {}),
          ...(burstOrigin ? { origin: burstOrigin } : {}),
          ...(frame.opts.triggeringId ? { triggeringId: frame.opts.triggeringId } : {}) } };
      ctx.s.pendingDecisions.push(decision);
      ctx.emit({ type: 'DecisionOpened', decision });
      pauseAttack(ctx, frame, [id]);
      return true;
    }
  }
  const result = usePowerNow(ctx, actor, secondary, { ...opts, ...(parent ? { parent } : {}) });
  if (result.paused) return true;
  frame.hitAny ||= result.hitAny;
  if (result.ok && !result.hitAny) frame.secondaryMissed = true;
  delete frame.secondaryPending;
  return false;
}

/** S5 (attack.secondaryProse): "Make a melee secondary attack against the target if it is adjacent to you" —
 *  the secondary's own gate, evaluated with the primary's target. */
function secondaryAllowed(ctx: Ctx, actor: Combatant, power: PowerDef, target: Combatant, ec: EvalContext): boolean {
  // 0.8.318 (Specter of Doubt): a stage the card offers on a failed save is never swung after the hit.
  if (power.secondaryOn === 'eachFailedSave') return false;
  if (!power.secondaryRequires) return true;
  const r = evalPredicate(power.secondaryRequires, { ...ec, attacker: actor, target });
  if (r.applies !== true) ctx.note(`${power.name}: no secondary attack (${r.reason})`, 'info');
  return r.applies === true;
}

/** S5 (attack.multiHit): how many swings one use makes against a single chosen target — the printed count
 *  ("two attacks", "make the attack twice") plus every conditional extra whose predicate holds at the declare
 *  (Rain of Blows's third swing). With several targets each gets one swing. */
function attacksPerTarget(ctx: Ctx, actor: Combatant, power: PowerDef, targetCount: number): number {
  if (targetCount !== 1) return 1;
  let n = power.targets.attacksPerTarget ?? 1;
  for (const x of power.targets.extraAttacks ?? []) {
    const ec: EvalContext = { state: ctx.s, terrain: ctx.terrain(), attacker: actor, target: null, power, attackKind: attackKindOf(power), weapon: weaponFor(actor, power, undefined), charging: false, isOpportunityAttack: false, ca: false, flanking: false };
    if (evalPredicate(x.predicate, ec).applies === true) n += x.count;
  }
  return n;
}

/** 0.8.317 (round 2, review): the attacks whose swings are being resolved right now (`runSwings` is on the stack for
 *  them). A readied action one of them sets off — a hit rider's push of the creature it waits for — is queued to the
 *  end of that swing rather than taken inline (triggers.ts `fireTriggers`). Transient: never part of the state. */
const swinging: string[] = [];
/** Will this attack still reach the end of a swing — its swings are resolving right now, or it is parked (on a seat's
 *  forced-move window, say) at a stage the swing loop resumes? An attack parked on its Effect line has no swing left. */
export function attackSwinging(ctx: Ctx, attackId: string): boolean {
  if (swinging.includes(attackId)) return true;
  for (let s: SuspendedCommand | null | undefined = ctx.s.suspended; s; s = s.kind === 'attack' ? s.parent : undefined) {
    if (s.kind !== 'attack' || s.attackId !== attackId) continue;
    const frame = s.data?.frame as AttackFrame | undefined;
    return !!frame && frame.stage !== 'effect';
  }
  return false;
}

/** Resolve every attack roll of a power against its targets, stage by
 *  stage; returns true when the frame paused for a seat's window. */
function runSwings(ctx: Ctx, frame: AttackFrame): boolean {
  const id = frame.attackId ?? '';
  swinging.push(id);
  try { return runSwingsNow(ctx, frame); }
  finally { const at = swinging.lastIndexOf(id); if (at >= 0) swinging.splice(at, 1); }
}

function runSwingsNow(ctx: Ctx, frame: AttackFrame): boolean {
  const actor = ctx.c(frame.actorId);
  const power = frame.power;
  const attack = power.attack!;
  const attackId = frame.attackId!;
  const opts = frame.opts;
  const kind = frame.kind;
  const plan: TargetPlan = {
    legal: true, reasons: [],
    targets: frame.plan.targetIds.map(id => ctx.maybe(id)).filter((c): c is Combatant => !!c),
    candidates: [], areaCells: frame.plan.areaCells, origin: frame.plan.origin, longRange: new Set(frame.plan.longRange),
  };
  const targets = frame.plan.targetIds;
  const perTarget = attacksPerTarget(ctx, actor, power, targets.length);
  const sharedDamage = kind === 'close' || kind === 'area';
  const usage = usageKey(power);
  const damageSpec = power.hit.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage' && (e.who == null || e.who === 'target'));
  const weaponAttack = !!(attack.weapon || power.keywords.includes('weapon'));
  // pass69 (report wYR8UhPOKysFkfPyoTG5): the same printed test, as a class, so a vulnerability the card scoped
  // to weapon or implement attacks can ask the packet what it came from instead of the engine guessing.
  const attackClass = attackClassOf(power.keywords, !!attack.weapon);
  const powerClass = power.className ? power.className.toLowerCase() : null;
  // 0.8.318 (round 4): what every event of this swing says about the power that made it — its NAME and KEYWORDS as well
  // as its id, class, usage, weapon and basic — so a rider gated on them can answer: "whenever you hit with a fire
  // power" (107 keyword riders), "when you hit an enemy with your mind spike" (28 named ones). The hit, crit and miss
  // payloads had carried neither, and those filters never passed. Spread FIRST: a payload's own fields keep their word.
  // Coverage batch 3b: and the defense it targets (`vs`) — "an enemy misses you with an attack against your Will" — which the
  // hit and attacked payloads carried and the miss, crit and after-attack ones did not.
  const powerFacts = (weapon: WeaponInfo | null) => ({
    vs: attack.vs,
    powerId: power.id, powerName: power.name, keywords: powerKeywordsOf(actor, power), powerClass, usage, targetIds: targets,
    weaponGroups: weapon?.groups ?? [], ...(weapon ? { weaponName: weapon.name } : {}), weaponAttack, isBasic: basicKindOf(power),
    // 0.8.351 (B-HYB2 — Attack Finesse's "a one-handed weapon"): whether the swung weapon is two-handed.
    ...(weapon ? { weaponTwoHanded: !!weapon.twoHanded } : {}),
    // 0.8.342 (Unbalancing Attack): the swing is an opportunity attack — what `filter.opportunity` reads.
    ...(opts.isOpportunityAttack ? { opportunity: true } : {}),
    // 0.8.358 (Track G, G-j): what occasioned the attack — a feature's response, another creature's grant.
    ...(opts.viaFeature ? { viaFeature: opts.viaFeature } : {}),
    ...(opts.grantedBy ? { grantedBy: opts.grantedBy, grantClass: opts.grantClass ?? null } : {}),
    // 0.8.330 (lane pn-wrong-auto-3): the enchantment the swung weapon carries — what an item trigger's "with this weapon" names.
    ...(weapon?.enchantmentName ? { weaponEnchantment: weapon.enchantmentName } : {}),
  });
  // Update 2 (Track G, G-a): what this attack is made with, kept by its id for the events it causes after the swing
  // (its push, the creature it drops, the bloodying) — engine/attackFacts.ts.
  {
    const w0 = weaponFor(actor, power, opts.options, 0);
    const f = powerFacts(w0);
    rememberAttackFacts(ctx.s, attackId, {
      attackKind: kind, powerId: f.powerId, powerName: f.powerName, keywords: [...f.keywords], powerClass: f.powerClass, usage: f.usage ?? null,
      weaponGroups: [...f.weaponGroups], ...(f.weaponName ? { weaponName: f.weaponName } : {}), weaponAttack: f.weaponAttack, isBasic: f.isBasic,
      ...(w0 ? { weaponTwoHanded: !!w0.twoHanded } : {}), ...(opts.isOpportunityAttack ? { opportunity: true } : {}),
      ...(w0?.enchantmentName ? { weaponEnchantment: w0.enchantmentName } : {}),
      ...(opts.viaFeature ? { viaFeature: opts.viaFeature } : {}),
      ...(opts.grantedBy ? { grantedBy: opts.grantedBy, grantClass: opts.grantClass ?? null } : {}),
    });
  }
  const canPause = pausable(frame);
  const judge = (nat: number, tot: number, defense: number, coup: boolean, critRange: number): 'hit' | 'miss' | 'crit' | 'autoMiss' => {
    if (nat === 1) return 'autoMiss';
    // RC216/PHB278: even a natural20 must meet defense to be critical.
    if (tot >= defense) return nat >= critRange || coup ? 'crit' : 'hit';
    // A successful coup is automatically critical (RC241/PHB288), including an automatic hit.
    return nat === 20 ? (coup ? 'crit' : 'hit') : 'miss';
  };
  // S3 (damage.weaponDieOrCrit): the range this attack crits on — the sheet's own crit range, any `critRange`
  // modifier of the attacker's whose predicate holds, and the DEFENDER's `critRangeVsMe` ("any attack against
  // you can score a critical hit on a roll of 19-20"). The lowest number from any source wins.
  // 0.8.330 (Rod of the Star Spawn): an implement attack made through the delve's implement reads the implement's own
  // range (heroSetup carries only an implement-scoped range there — `CompiledItem.implementCritRange`).
  const critRangeFor = (defender: Combatant, ec: EvalContext): number => Math.min(
    actor.passives.critRange ?? 20,
    weaponAttack ? (ec.weapon?.critRange ?? 20) : ec.weapon && ec.weapon === actor.implement ? (ec.weapon.critRange ?? 20) : 20,
    lowestModifier(actor, 'critRange', ec, opts.options?.manualOverrides),
    lowestModifier(defender, 'critRangeVsMe', ec, opts.options?.manualOverrides),
  );
  // Marks that punish with an immediate INTERRUPT (Combat Challenge's basic
  // attack, Warden's Fury) answer before the attack resolves; reactions and
  // no-action punishments (Divine Challenge) answer afterwards with `hit`.
  if (!frame.markPassDone) {
    // 0.8.317 (round 2): an immediate INTERRUPT printed on the whole attack — "An enemy adjacent to you makes an
    // attack" (Calm Before the Storm's secondary power), "An enemy makes an attack that does not include you as a
    // target" (Demand Respect, Price of Cowardice, Judgment's Levy) — answers once, here, before the first roll, the
    // way the mark's interrupt does below. Both events were fired only at the tail, in the reaction phase, where an
    // interrupt cannot be taken, so those cards never fired; their reactions still answer once at the tail.
    // Review: a SEAT's window here parks the attack the way every per-swing window does (`pauseAttack`), and the
    // attack resumes — at this same point, past this pass — once the seat has answered or the window lapsed. It used
    // to open and let the attack run on, so a delve seat's Demand Respect landed after the claw had already hit.
    if (!frame.wholePassDone && !opts.primaryTargetId && targets.length > 0) {
      frame.wholePassDone = true;
      const whole = { subjectId: actor.id, otherId: targets[0] ?? null, attackId, attackKind: kind, powerId: power.id, powerName: power.name, keywords: powerKeywordsOf(actor, power), usage, powerClass, weaponAttack, isBasic: basicKindOf(power), targetIds: targets, phase: 'interrupt' as const, onlyImmediateInterrupts: true, pausable: canPause };
      const outs = [...fireTriggers(ctx, { when: 'enemyAttacksOther', ...whole }), ...fireTriggers(ctx, { when: 'attackMade', ...whole })];
      if (outs.some(o => o.result !== 'skipped')) frame.wholeFired = true;
      const pending = [...new Set(outs.filter(o => o.result === 'pending' && o.decisionId).map(o => o.decisionId!))];
      if (pending.length && canPause) { pauseAttack(ctx, frame, pending); return true; }
    }
    if (frame.wholePassDone && !canFinishTerminalAttack(actor, opts.terminalResponse)) {
      frame.markPassDone = true;
      runAfterAttackClauses(ctx, attackId, false);
      return false;
    }
    // Review: the mark's own interrupt pass parks on a seat's window the same way (it too used to open and run on).
    if (!frame.markInterruptDone && actor.marks.markedBy && !targets.includes(actor.marks.markedBy)) {
      frame.markInterruptDone = true;
      const outs = fireTriggers(ctx, { when: 'markedEnemyAttacksOther', subjectId: actor.id, otherId: actor.marks.markedBy, attackId, attackKind: kind, targetIds: targets, phase: 'interrupt', onlyImmediateInterrupts: true, pausable: canPause });
      if (outs.some(o => o.result !== 'skipped')) frame.wholeFired = true;
      const pending = [...new Set(outs.filter(o => o.result === 'pending' && o.decisionId).map(o => o.decisionId!))];
      if (pending.length && canPause) { pauseAttack(ctx, frame, pending); return true; }
    }
    frame.markPassDone = true;
    // What the seats answered was recorded on the frame; these whole-attack answers shape nothing per swing (as the
    // automatic ones never did), so the first target's own stage starts clean.
    if (frame.wholePassDone || frame.markInterruptDone) frame.outcomes = [];
    if (frame.markInterruptDone && !canFinishTerminalAttack(actor, opts.terminalResponse)) {
      // 0.8.315 (review round): that interrupt may have parked an "after the attack is resolved" clause, and
      // this use is over — the attacker cannot finish it. Run what it owes here rather than letting the entry
      // ride the saved state to the end of the encounter.
      runAfterAttackClauses(ctx, attackId, false);
      return false;
    }
  }

  for (; frame.ti < targets.length; frame.ti += 1, frame.swing = 0) {
    const chosenId = targets[frame.ti];
    for (; frame.swing < perTarget; frame.swing += 1) {
      // S5 (attack.multiHit) / 0.8.317 (E1, Vault the Fallen): the move a card prints BETWEEN its swings ("you can shift
      // 1 square after the first attack", "you shift 3 squares after each attack") runs at the head of every swing but
      // the first — once per gap (`betweenAt`), so a resume after its window does not run it twice. It used to run
      // at the tail of the previous swing with a list that could not park, so the seat was never asked where to go
      // and the engine's away-from-enemies aim declined it ("has nowhere to shift") or walked away from the NEXT
      // target. The next target is the one the move is measured to now.
      if (frame.stage === 'pre' && power.betweenAttacks?.length && (frame.ti > 0 || frame.swing > 0) && canAct(actor)
        && frame.betweenAt !== `${frame.ti}:${frame.swing}`) {
        frame.betweenAt = `${frame.ti}:${frame.swing}`;
        const next = ctx.maybe(chosenId);
        const nextAlive = !!next && !next.status.dead && !next.status.removed;
        const melee = power.area.kind === 'melee';
        const nextInReach = !nextAlive || !melee || withinReach(actor, next!, meleeReach(actor, power, weaponFor(actor, power, opts.options, frame.attackIndex)));
        // 0.8.317 (E1 fix round): a window the MOVE itself opens (a seat's reaction to the mover's teleport — and, once
        // every finished move fires `moved`, to any of them) waits with this swing, parked on the frame beside the
        // seat's own destination window; the swing does not run past a question the move raised.
        const openBefore = new Set(ctx.s.pendingDecisions.map(d => d.id));
        const pause = applyEffects(ctx, power.betweenAttacks, {
          actorId: actor.id, targetId: nextAlive ? chosenId : (frame.targetId ?? chosenId), triggeringId: opts.triggeringId ?? null, attackId,
          powerId: power.id, powerName: power.name, attackKind: kind, where: 'effect', power, powerTargetIds: [...targets],
          // A melee card's next target is what the move is for: the engine's own aim stays beside it when it is not
          // yet in reach. A seat that is asked picks any legal square.
          ...(melee && nextAlive && !nextInReach ? { pickDestination: 'adjacentToTarget' as const } : {}),
          ...(canPause ? { pausable: true } : {}),
        });
        const raised = windowsOpenedSince(ctx, openBefore).filter(id => id !== pause?.decisionId);
        if ((pause || raised.length) && canPause) { pauseAttack(ctx, frame, [...(pause ? [pause.decisionId] : []), ...raised]); return true; }
      }
      // 0.8.317 (E1 fix round): what an answer to the MOVE's own windows recorded on the frame is not this swing's —
      // the swing's own interrupts have not been asked yet (its pass is still to run).
      if (frame.stage === 'pre' && !frame.passDone && frame.betweenAt === `${frame.ti}:${frame.swing}`) frame.outcomes = [];
      if (frame.targetId == null) frame.targetId = chosenId;
      let target = ctx.maybe(frame.targetId);
      if (!target || ((target.status.dead || target.status.removed) && frame.stage !== 'reaction' && !frame.hitRiders)) { nextSwing(frame); break; }
      if (!canAct(actor) && !opts.free) { nextSwing(frame); break; }
      const weapon = weaponFor(actor, power, opts.options, frame.stage === 'pre' ? frame.attackIndex : frame.swingIndex);

      // ── stage pre: interrupts before the roll ("when attacked / targeted by a ranged attack") ──
      if (frame.stage === 'pre') {
        if (!frame.passDone) {
          frame.passDone = true;
          const pre: TriggerOutcome[] = [];
          pre.push(...fireTriggers(ctx, { ...powerFacts(weapon), when: 'attacked', subjectId: target.id, otherId: actor.id, attackId, attackKind: kind, powerId: power.id, targetIds: targets, usage, vs: attack.vs, phase: 'interrupt', pausable: canPause }));
          if (kind === 'ranged') pre.push(...fireTriggers(ctx, { ...powerFacts(weapon), when: 'targetedByRanged', subjectId: target.id, otherId: actor.id, attackId, attackKind: kind, targetIds: targets, vs: attack.vs, phase: 'interrupt', pausable: canPause }));
          pre.push(...fireTriggers(ctx, { ...powerFacts(weapon), when: 'allyAttacked', subjectId: target.id, otherId: actor.id, attackId, attackKind: kind, targetIds: targets, vs: attack.vs, phase: 'interrupt', pausable: canPause }));
          frame.preFired = pre.length > 0;
          const pending = absorb(frame, pre);
          if (pending.length && canPause) { pauseAttack(ctx, frame, pending); return true; }
        }
        if (target.status.dead || !canFinishTerminalAttack(actor, opts.terminalResponse)) { nextSwing(frame); break; }
        // Appendix D #10: an interrupt re-aims the attack at an ally of the target (Lead from the Rear).
        const redirect = frame.outcomes.find(o => o.redirectTo);
        if (redirect?.redirectTo) {
          const to = ctx.maybe(redirect.redirectTo);
          if (to && !to.status.dead && !to.status.removed) {
            ctx.emit({ type: 'AttackRedirected', attackId, fromId: target.id, toId: to.id, byId: redirect.ownerId });
            target = to;
            frame.targetId = to.id;
          }
        }
        // RC p.236: an interrupt that invalidates the triggering action loses
        // it. A "when attacked" interrupt that shifts the target out of reach
        // (or out of range / line of sight) used to be followed by the swing
        // anyway — a hit from two squares away (Lizardfolk Mire
        // Scout). The action stays spent; this target's swings are lost.
        // 0.8.317 (E1, Vault the Fallen): a LATER swing of a card that moves between its swings re-measures too —
        // the target it names may have been beyond the reach when the use was declared (the move is what reaches
        // it), and a seat that moved somewhere else has left it out of reach.
        // E1 fix round: EVERY later swing, the same target's included — Cruel Cage of Steel's one ogre swung three
        // times at full reach after the seat had shifted two squares away from it. Reach for a melee card, range and
        // sight for a ranged one (`targetLostAfterInterrupt` measures both).
        const movedBetween = (frame.ti > 0 || frame.swing > 0) && (power.area.kind === 'melee' || power.area.kind === 'ranged') && betweenReach(ctx, actor, power) > 0;
        // 0.8.348 (D-SIGHT; HOTFIX-WATCH A — "a target that shifts out of a declared burst is still in it"): an area's
        // creatures are re-judged against the squares the area was DECLARED on once any interrupt of this use has
        // answered (this target's, an earlier target's, or the whole-attack pass) — `outOfDeclaredArea`.
        if (frame.preFired) frame.anyPreFired = true;
        const areaRejudge = isAreaShape(power) && (frame.anyPreFired || frame.wholeFired);
        if (frame.preFired || frame.wholeFired || movedBetween || areaRejudge) {
          const why = targetLostAfterInterrupt(ctx, actor, target, power, weapon) ?? (areaRejudge ? outOfDeclaredArea(target, frame.plan.areaCells) : null);
          if (why) {
            ctx.emit({ type: 'AttackLost', attackId, attackerId: actor.id, targetId: target.id, powerId: power.id, reason: why });
            ctx.note(`${power.name}: the attack on ${target.name} is lost — ${why}`, 'info');
            nextSwing(frame);
            break;
          }
        }
        // 0.8.353 (O-GRAMMAR-E item 1): a pre-roll answer's damage bonus stays with this swing past the stage's outcomes.
        keepPreAnswers(frame);
        frame.stage = 'roll'; frame.passDone = false; frame.outcomes = [];
        delete frame.omenCrit;
        frame.swingIndex = frame.attackIndex;
        frame.attackIndex += 1;
      }

      // 0.8.314: `let`, because an interrupt may re-aim this swing at another creature in the hit stage and a
      // coup de grace is a fact about the creature being struck, not about the swing.
      let coup = !!opts.options?.coupDeGrace && kind === 'melee' && isHelpless(target);

      // ── stage roll: the die is rolled and shown; a would-be miss offers the attacker's rerolls ──
      if (frame.stage === 'roll') {
        const m2 = computeAttack(ctx, actor, target, power, opts, plan, frame.swingIndex);
        if (!frame.passDone) {
          frame.passDone = true;
          // Roll. The avenger's oath and any `rollTwice` modifier roll two dice and keep the higher.
          const oathTarget = target;
          const oath = actor.passives.features.includes('oathReroll') && oathTarget.designations.oathOf === actor.id && kind === 'melee'
            && !ctx.living().some(c => c.id !== oathTarget.id && c.side !== actor.side && adjacent(c, actor));
          // 0.8.351 (O-REROLL-B — Undying Enmity: "roll two extra d20s instead of one"): how many extra dice.
          // 0.8.351 (O-GRAMMAR-C item 3, Prophesied Strike): a marker on the target that the next attack against it rolls twice.
          const prophesied = rollTwiceAgainst(ctx, actor, target);
          // 0.8.353 (T-TARGET, Split the Tree): the card's own "make two attack rolls and use the higher" (`attack.rolls`);
          // `shared` — the kept roll is made once for the use and applied to every target ("apply it to both targets").
          const cardRolls = attack.rolls && (!attack.rolls.when || evalPredicate(attack.rolls.when, m2.evalCtx, opts.options?.manualOverrides?.[power.id]).applies === true) ? attack.rolls : null;
          const sharedKept = cardRolls?.shared ? frame.sharedAttackRoll ?? null : null;
          const kept = sharedKept ?? (cardRolls ? rollKept(cardRolls.dice, cardRolls.keep, () => ctx.die(20)) : null);
          if (cardRolls?.shared && kept && !frame.sharedAttackRoll) frame.sharedAttackRoll = kept;
          const twice = sharedKept ? 0 : oath ? 1 : (activeRollTwice(actor, m2.evalCtx, opts.options?.manualOverrides) || (prophesied ? 1 : 0));
          let natural = kept ? kept.natural : ctx.die(20);
          for (let i = 0; i < twice; i++) {
            const second = ctx.die(20);
            frame.rerolled = true;
            // 0.8.351 (O-LEADERS, Holy Ardor): the oath's two dice showing the same number (not 1) crit on a hit.
            frame.oathDoubles = holyArdorDoubles(actor, oath, natural, second);
            natural = Math.max(natural, second);
          }
          frame.natural = natural;
          frame.total = natural + m2.total;
          const d20Label = sharedKept ? `d20 (the ${cardRolls!.keep} of ${sharedKept.dice.join(', ')}, applied to every target)`
            : kept && kept.dice.length > 1 ? `d20 (the ${cardRolls!.keep} of ${kept.dice.join(', ')})` : 'd20';
          ctx.emit({ type: 'RollMade', kind: 'd20', combatantId: actor.id, expr: `1d20${m2.total >= 0 ? '+' : ''}${m2.total}`, breakdown: [{ label: d20Label, value: natural, type: 'dice' }, ...m2.terms], natural, value: frame.total, attackId, label: `${power.name} vs ${target.name}`, dice: [natural] });
          const judged = judge(natural, frame.total, m2.defense.value, coup, critRangeFor(target, m2.evalCtx));
          if (judged === 'miss' || judged === 'autoMiss') {
            frame.rollMissed = true;
            const window = { kind: 'attackRoll' as const, natural, bonus: m2.total, total: frame.total };
            // 0.8.330 (review fixes 2): what a bonus must add for this roll to hit — none can turn a natural 1 (an automatic
            // miss); a bonus that cannot reach it is neither offered nor taken (`answersMissedRoll`), as on a failed save.
            const attackRollNeeds = judged === 'autoMiss' ? Number.POSITIVE_INFINITY : m2.defense.value - frame.total;
            const outs: TriggerOutcome[] = [];
            outs.push(...fireTriggers(ctx, { ...powerFacts(weapon), when: 'madeAttackRoll', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, powerClass, targetIds: targets, usage, weaponGroups: weapon?.groups ?? [], weaponAttack, isBasic: basicKindOf(power), vs: attack.vs, phase: 'interrupt', window, pausable: canPause, attackRollNeeds }));
            outs.push(...fireTriggers(ctx, { ...powerFacts(weapon), when: 'missed', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, powerClass, targetIds: targets, usage, weaponGroups: weapon?.groups ?? [], weaponAttack, isBasic: basicKindOf(power), vs: attack.vs, phase: 'interrupt', onlyRerolls: true, window, pausable: canPause, attackRollNeeds,
              // 0.8.351 (O-REROLL-B — Kulkor Persistence): the attack's last roll, with nothing in it hit so far.
              ...(frame.ti === targets.length - 1 && frame.swing === perTarget - 1 && !frame.hitAny ? { missedEveryTarget: true } : {}) }));
            // 0.8.348 (D-REROLL): an ALLY's answer to the roll ("An ally misses with an attack. Effect: The ally rerolls …").
            outs.push(...fireTriggers(ctx, { ...powerFacts(weapon), when: 'allyMisses', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, powerClass, targetIds: targets, usage, weaponAttack, isBasic: basicKindOf(power), vs: attack.vs, phase: 'interrupt', onlyRerolls: true, window, pausable: canPause, attackRollNeeds }));
            const pending = absorb(frame, outs);
            if (pending.length && canPause) { pauseAttack(ctx, frame, pending); return true; }
          }
        }
        // After the pass: a reroll replaces the die; a bonus landed as a condition and is in the recomputed terms.
        const m2b = computeAttack(ctx, actor, target, power, opts, plan, frame.swingIndex);
        // 0.8.330 (review fixes 2): the answers settle in one order, as a failed save's do (turns.ts `settleAnswers`):
        // the roll as made plus the bonuses, if that hits, and the reroll is handed back; else the reroll (one per roll —
        // a second is handed back), the bonuses counting on the new roll only where they make it hit. The reroll used to
        // be made first and the bonus added to the new die, so a +4 that hit on the roll as made could miss on the
        // reroll, both cards spent.
        const rollTarget = target;
        const hitsWith = (nat: number, tot: number): boolean => { const j = judge(nat, tot, m2b.defense.value, coup, critRangeFor(rollTarget, m2b.evalCtx)); return j === 'hit' || j === 'crit'; };
        const handBack = (list: FrameOutcome[], why: string): void => { for (const o of list) handBackRollAnswer(ctx, o.ownerId, o.refund, why); };
        const rerollers = frame.outcomes.filter(o => o.rerollAttack || o.rollTwice);
        const adders = frame.outcomes.filter(o => o.addToRoll && !o.rerollAttack && !o.rollTwice);
        const handedBack = new Set<FrameOutcome>();
        let addedToRoll = frame.outcomes.reduce((sum, o) => sum + (o.addToRoll ?? 0), 0);
        let reroller: FrameOutcome | undefined = rerollers.find(o => o.rerollAttack) ?? rerollers[0];
        let rerollBonusOn = 0;
        handBack(rerollers.filter(o => o !== reroller), 'the roll is rerolled once');
        if (reroller && frame.rerolled) {
          ctx.note(`${power.name}: the roll was already rerolled once`, 'info');
          handBack([reroller], 'the roll was already rerolled once');
          reroller = undefined;
        } else if (reroller && addedToRoll > 0 && hitsWith(frame.natural, frame.natural + m2b.total + addedToRoll)) {
          handBack([reroller], `the roll hits with ${adders.map(o => o.label).join(', ') || 'the bonus'} +${addedToRoll}`);
          reroller = undefined;
        }
        if (reroller) {
          const keepHigher = !reroller.rerollAttack && !!reroller.rollTwice;
          // 0.8.353 (O-REROLL-D — Profound Flashback): a card may roll several d20s for the reroll, the best kept.
          const dice = ownRerollDice(ctx, reroller);
          const drawn = Array.from({ length: dice.rolls }, () => ctx.die(20));
          const second = Math.max(...drawn);
          const beforeRoll = { natural: frame.natural, total: frame.total };
          frame.rerolled = true;
          frame.oathDoubles = false;
          frame.natural = keepHigher ? Math.max(frame.natural, second) : second;
          // 0.8.348 (D-REROLL): the reroll's own bonus ("rerolls with a +4 power bonus") rides the new roll, and is kept
          // like a stage-one bonus (`addedToRoll`) so a later re-judge of this roll keeps it.
          const rerollBonus = reroller.rerollBonus ?? 0;
          frame.total = frame.natural + m2b.total + rerollBonus;
          ctx.emit({ type: 'RollMade', kind: 'd20', combatantId: actor.id, expr: `1d20${m2b.total + rerollBonus >= 0 ? '+' : ''}${m2b.total + rerollBonus}`, breakdown: [{ label: 'd20 (reroll)', value: frame.natural, type: 'dice' }, ...m2b.terms, ...(rerollBonus ? [{ label: reroller.label, value: rerollBonus, type: 'power' as const }] : [])], natural: frame.natural, value: frame.total, attackId, label: `${power.name} vs ${target.name} (reroll)`, dice: [second] });
          // The bonuses were answers to the roll as made; on the new one they count only where they make it hit.
          if (adders.length && (hitsWith(frame.natural, frame.total) || !hitsWith(frame.natural, frame.total + addedToRoll))) {
            handBack(adders, hitsWith(frame.natural, frame.total) ? 'the reroll hits without it' : 'the reroll misses even with it');
            for (const o of adders) handedBack.add(o);
            addedToRoll -= adders.reduce((sum, o) => sum + (o.addToRoll ?? 0), 0);
          }
          rerollBonusOn = rerollBonus;
          if (reroller.rerollCA) frame.rerollCA = true;
          // 0.8.353 (O-REROLL-D): what other cards do once the reroll is in (Darren Gambler, Imminent Luck, the daze of
          // Profound Flashback's doubles) — `engine/rerollRidersD.ts`.
          afterOwnReroll(ctx, { actor, reroller, attackId: attackId ?? null, drawn, dazedOnDoubles: dice.dazedOnDoubles, before: beforeRoll, after: { natural: frame.natural, total: frame.total } });
        }
        // Schema 61 (Heroic Effort): a bonus the window added to THIS roll — the same die, re-judged with it.
        frame.total = frame.natural + m2b.total + addedToRoll + rerollBonusOn;
        frame.addedToRoll = addedToRoll + rerollBonusOn;
        if (addedToRoll) {
          const labels = frame.outcomes.filter(o => o.addToRoll && (!adders.includes(o) || !handedBack.has(o))).map(o => o.label).join(', ');
          ctx.emit({ type: 'RollMade', kind: 'd20', combatantId: actor.id, expr: `1d20${m2b.total + addedToRoll + rerollBonusOn >= 0 ? '+' : ''}${m2b.total + addedToRoll + rerollBonusOn}`, breakdown: [{ label: 'd20', value: frame.natural, type: 'dice' }, ...m2b.terms, ...(rerollBonusOn ? [{ label: reroller!.label, value: rerollBonusOn, type: 'power' as const }] : []), { label: labels, value: addedToRoll, type: 'racial' }], natural: frame.natural, value: frame.total, attackId, label: `${power.name} vs ${target.name} (${labels})`, dice: [] });
        }
        frame.outcome = judge(frame.natural, frame.total, m2b.defense.value, coup, critRangeFor(target, m2b.evalCtx));
        if (frame.outcome === 'hit' && frame.oathDoubles) { frame.outcome = 'crit'; ctx.note(`${power.name}: both oath of enmity dice show ${frame.natural} — a critical hit (Holy Ardor)`, 'good'); }
        // 0.8.351 (O-GRAMMAR-C item 3, Arrow of Ill Omen): the omen's die on a named ally's non-critical hit, before the damage.
        if (frame.outcome === 'hit' && critOmenHolds(ctx, actor, target)) { frame.outcome = 'crit'; frame.omenCrit = true; }
        frame.defenseValue = m2b.defense.value;
        // 0.8.351 (O-REROLL-A): the roll has settled — the next-roll grants it reached are spent, answered or not, and the
        // spent grants go (`engine/grantedTriggers.ts`).
        {
          const facts = { ...powerFacts(weapon), subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, powerClass, targetIds: targets, usage, weaponGroups: weapon?.groups ?? [], weaponAttack, isBasic: basicKindOf(power), vs: attack.vs, phase: 'interrupt' as const };
          settleNextRollGrants(ctx, [{ ...facts, when: 'missed' }, { ...facts, when: 'madeAttackRoll' }, { ...facts, when: 'allyMisses' }], !!frame.rollMissed, attackId ?? undefined);
          delete frame.rollMissed;
        }
        frame.stage = 'hit'; frame.passDone = false; frame.outcomes = [];
      }

      // ── stage hit: the hit and its damage are known; the defender's interrupts decide before it lands ──
      if (frame.stage === 'hit') {
        // 0.8.314 (Guardian's Counter): `let`, because an interrupt may re-aim this swing at a DIFFERENT
        // creature below, and everything downstream — the defence it is judged against, the terms the log
        // prints — has to be that creature's.
        let m2 = computeAttack(ctx, actor, target, power, opts, plan, frame.swingIndex);
        let outcome = frame.outcome!;
        let defenseValue = m2.defense.value;
        let defenseTerms = m2.defense.terms;
        const isCritNow = outcome === 'crit';
        if (!frame.passDone) {
          frame.passDone = true;
          if (outcome === 'hit' || outcome === 'crit') {
            // The base damage (dice, ability, enhancement, typed modifiers; crit extras) rolls now so the
            // defender's seat sees "Hit for 14" and Staff of Defense's "after the damage total" wording holds.
            frame.damage = damageSpec ? rollBaseDamage(ctx, frame, actor, target, weapon, m2, isCritNow) : null;
            const window = { kind: 'attackHit' as const, side: 'defender' as const, attackerId: actor.id, targetId: target.id, natural: frame.natural, total: frame.total, outcome: outcome as 'hit' | 'crit', defense: defenseValue, damage: frame.damage?.amount ?? 0, damageTypes: frame.damage?.types ?? [] };
            // 0.8.330 (lane pn-damage-interrupts — Iron Warding, Strange Anatomy, Death Shroud Aspect, Dull Pain: "Trigger: You
            // take damage from an attack", "An ally within 5 squares of you takes damage"): the hit's damage is known and has
            // not landed, so this is where an immediate interrupt on taking that damage answers — the target's own, and its
            // allies' on its behalf. It rides the defender's window with Shield and Aegis (one immediate, one window per
            // creature — `fireTriggerPasses`), and only when the hit would take something from the target (immunity or a
            // resistance that swallows it is no damage taken). What it does to the damage folds into the frame like any
            // hit-stage interrupt's (`reduceDamage`, `halveDamage`); what it lays down (a resistance, temporary hit points,
            // insubstantial) is on the target when the damage lands. The hit's packet then does not ask again
            // (`interruptsAsked`), unless the swing is re-aimed at another creature.
            const wouldTake = frame.damage ? previewDamageTaken(ctx, target, {
              amount: frame.damage.amount, types: frame.damage.types, ...(frame.damage.components ? { components: frame.damage.components } : {}),
              sourceId: actor.id, attackId, attackKind: kind, fromAttack: true, attackClass, powerKeywords: power.keywords, ...(opts.isOpportunityAttack ? { opportunity: true } : {}), isHit: true,
              reduction: frame.reduceDamage, halvings: frame.halveDamage ? ['interrupt'] : [], ...(damageSpec ? damageQualifierInput(damageSpec.damage) : {}),
            }) : 0;
            const damagePass: TriggerPayload[] = wouldTake > 0
              ? [{ when: 'takesDamage', subjectId: target.id, otherId: actor.id, attackId, attackKind: kind, damageTypes: frame.damage?.types ?? [], targetIds: targets, vs: attack.vs, phase: 'interrupt', beforeDamage: true, wouldDeal: wouldTake, damageDealt: wouldTake, window, pausable: canPause }]
              : [];
            if (wouldTake > 0) frame.damageAskedFor = target.id;
            const outs: TriggerOutcome[] = fireTriggerPasses(ctx, [
              // 0.8.330: "an enemy damages you with a ranged or an area attack" (Catch the Wind, Unerring Parry, the Amulet of
              // Attenuation — `hit` + `filter.dealtDamage`) is this hit when it would take something: the damage it would
              // deal rides the interrupt pass (it was unset here, so those interrupts were never offered).
              { ...powerFacts(weapon), when: 'hit', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, targetIds: targets, usage, vs: attack.vs, wouldDeal: frame.damage?.amount ?? 0, ...(wouldTake > 0 ? { damageDealt: wouldTake } : {}), phase: 'interrupt', skipExtraDamage: true, window, pausable: canPause, ...(isCritNow ? { crit: true } : {}) },
              { ...powerFacts(weapon), when: 'allyHit', subjectId: target.id, otherId: actor.id, attackId, attackKind: kind, targetIds: targets, vs: attack.vs, damageDealt: frame.damage?.amount ?? 0, phase: 'interrupt', window, pausable: canPause },
              ...damagePass,
            ]);
            const pending = absorb(frame, outs);
            if (pending.length && canPause) { pauseAttack(ctx, frame, pending); return true; }
          }
        }
        if (outcome === 'hit' || outcome === 'crit') {
          let reroll = false;
          // 0.8.351 (O-REROLL-A): a forced reroll's penalty (the largest asked for) and a reroll that only confirms a crit.
          let rerollPenalty = 0;
          let confirmOnly = true;
          let appliedPenalty = 0;
          let critDecided: 'crit' | 'hit' | null = null;
          // 0.8.353 (O-REROLL-C — Nimble Dodge: "…and can't score a critical hit on that roll").
          let rerollNoCrit = false;
          for (const o of frame.outcomes) {
            if (o.reduceDamage) frame.reduceDamage += o.reduceDamage;
            if (o.halveDamage) frame.halveDamage = true;
            if (o.cancelAttack) outcome = 'miss';
            if (o.turnHitToMiss) outcome = 'miss';
            // 0.8.353 (O-GRAMMAR-E item 1 — Words of Protective Fate: "the attack hits but is not a critical hit"; Fey Invocation).
            if (o.rowAnswer?.critToHit && outcome === 'crit') { outcome = 'hit'; critDecided = 'hit'; ctx.note(`${o.label}: the critical hit is a normal hit`, 'info'); }
            if (o.rowAnswer?.double) frame.rowDouble = true;
            if (o.rerollAttack) { reroll = true; rerollPenalty = Math.max(rerollPenalty, o.rerollPenalty ?? 0); if (!o.confirmCrit) confirmOnly = false; if (o.rerollNoCrit) rerollNoCrit = true; }
          }
          // 0.8.314 (Guardian's Counter): "You become the target of the triggering attack, in place
          // of the ally." An immediate interrupt happens BEFORE the triggering action finishes (RC p.236), so
          // the attack roll stands and the swing is simply judged again — against the guardian's own defence,
          // at the guardian's own square. The `redirect` family already did this for a PRE-ROLL interrupt
          // (Lead from the Rear); this is the same re-aim one stage later, where the hit windows live.
          const aimedAt = target.id;
          const reaim = frame.outcomes.find(o => o.redirectTo && o.redirectTo !== aimedAt);
          let reaimed = false;
          if (reaim?.redirectTo && outcome !== 'miss') {
            const to = ctx.maybe(reaim.redirectTo);
            if (to && !to.status.dead && !to.status.removed) {
              ctx.emit({ type: 'AttackRedirected', attackId, fromId: target.id, toId: to.id, byId: reaim.ownerId });
              target = to; frame.targetId = to.id;
              reaimed = true;
              // Everything the old target decided is re-decided: its helplessness is not the new creature's,
              // and neither are the damage terms scoped to it ("+2 damage against a marked target").
              coup = !!opts.options?.coupDeGrace && kind === 'melee' && isHelpless(target);
              m2 = computeAttack(ctx, actor, target, power, opts, plan, frame.swingIndex);
              defenseValue = m2.defense.value; defenseTerms = m2.defense.terms;
              outcome = judge(frame.natural, frame.total, defenseValue, coup, critRangeFor(target, m2.evalCtx));
            }
          }
          // 0.8.351 (O-REROLL-A — Serpent's Resilience): a reroll that only confirms a critical hit is not made on a plain hit.
          if (reroll && confirmOnly && outcome !== 'crit') reroll = false;
          // 0.8.353 (O-REROLL-D — Destiny Claimed): an attacker that cannot be forced to reroll keeps its roll.
          if (reroll && refusesForcedReroll(ctx, actor, frame.outcomes)) reroll = false;
          if (reroll && outcome !== 'miss') {
            if (frame.rerolled) ctx.note(`${power.name}: the roll was already rerolled once`, 'info');
            else {
              // Appendix D #7: the attacker rerolls and keeps the second result.
              const m2r = computeAttack(ctx, actor, target, power, opts, plan, frame.swingIndex);
              const wasCrit = outcome === 'crit';
              frame.natural = ctx.die(20);
              frame.rerolled = true;
              // 0.8.351 (O-REROLL-A): "must make the attack roll again with a -5 penalty" — the penalty rides the new roll.
              frame.oathDoubles = false;
              frame.total = frame.natural + m2r.total - rerollPenalty;
              const shown = m2r.total - rerollPenalty;
              ctx.emit({ type: 'RollMade', kind: 'd20', combatantId: actor.id, expr: `1d20${shown >= 0 ? '+' : ''}${shown}`, breakdown: [{ label: 'd20 (reroll)', value: frame.natural, type: 'dice' }, ...m2r.terms, ...(rerollPenalty ? [{ label: 'forced reroll penalty', value: -rerollPenalty, type: 'power' as const }] : [])], natural: frame.natural, value: frame.total, attackId, label: `${power.name} vs ${target.name} (reroll)`, dice: [frame.natural] });
              appliedPenalty = rerollPenalty;
              outcome = judge(frame.natural, frame.total, m2r.defense.value, coup, critRangeFor(target, m2r.evalCtx));
              // 0.8.353 (O-REROLL-D): Second Chance's riders on the new roll (Triggered Chaos, Plague of Chance).
              afterForcedReroll(ctx, { attacker: actor, outcomes: frame.outcomes, natural: frame.natural, missed: outcome === 'miss' || outcome === 'autoMiss', attackId: attackId ?? null });
              // Serpent's Resilience: "If the second attack roll would hit, the attack is indeed a critical hit. Otherwise, the
              // critical hit becomes a normal hit" — the new roll decides the crit, never the hit.
              if (confirmOnly && wasCrit) {
                outcome = outcome === 'miss' || outcome === 'autoMiss' ? 'hit' : 'crit';
                critDecided = outcome;
                ctx.note(`${power.name}: the critical hit is ${outcome === 'crit' ? 'confirmed' : 'not confirmed — it is a normal hit'}`, 'info');
                if (outcome === 'hit') for (const o of frame.outcomes) if (o.confirmCrit && o.onMiss?.length) {
                  const owner = ctx.maybe(o.ownerId);
                  if (owner) applyEffects(ctx, o.onMiss, { actorId: owner.id, targetId: actor.id, triggeringId: actor.id, attackId, powerName: o.label, label: o.label, where: 'trigger', attackKind: null, attackVs: attack.vs });
                }
                // 0.8.351 (O-REROLL-B — Serpent's Resilience): "…becomes a normal hit, and you can spend a healing surge as a
                // free action" — spent once the attack has resolved (its damage taken), as a surge spent for nothing first
                // would be lost to the hit.
                if (outcome === 'hit') for (const o of frame.outcomes) if (o.confirmCrit && o.confirmSurge) {
                  (ctx.s.pendingAfterAttack ??= []).push({ attackId, ownerId: o.ownerId, targetId: o.ownerId, triggeringId: actor.id, label: `${o.label}: healing surge`, effects: [{ kind: 'heal', surge: true, who: 'self' } as Effect] });
                }
              }
            }
          }
          if (outcome !== 'miss') {
            // A defense bonus the interrupt granted re-judges the same roll. 0.8.322 (Shield Edge Block): so does a
            // PENALTY the interrupt put on the attacker's roll ("the target takes a -4 penalty to the attack roll") —
            // the same die, the attacker's terms recomputed with the condition it now carries.
            const m3 = computeAttack(ctx, actor, target, power, opts, plan, frame.swingIndex);
            defenseValue = m3.defense.value; defenseTerms = m3.defense.terms;
            frame.total = frame.natural + m3.total + (frame.addedToRoll ?? 0) - appliedPenalty;
            outcome = judge(frame.natural, frame.total, defenseValue, coup, critRangeFor(target, m3.evalCtx));
            // 0.8.351 (O-LEADERS, Holy Ardor): the oath's doubles still crit when the same roll is re-judged.
            if (outcome === 'hit' && frame.oathDoubles) outcome = 'crit';
            // 0.8.351 (O-GRAMMAR-C item 3): so does the omen's critical hit.
            if (outcome === 'hit' && frame.omenCrit) outcome = 'crit';
            // 0.8.351: a crit-confirming reroll decided the crit and never the hit; the re-judge does not undo it.
            if (critDecided) outcome = critDecided;
            if (rerollNoCrit && frame.rerolled && outcome === 'crit') { outcome = 'hit'; ctx.note(`${power.name}: the forced reroll cannot score a critical hit — a normal hit`, 'info'); }
          }
          // A reroll that changed the crit status (a 20 rerolled into a plain hit,
          // a hit rerolled into a 20) invalidates the damage rolled at the old
          // status: roll it again at the new one (review, S1).
          //
          // 0.8.314: so does a RE-AIM. The damage was rolled against the ally, with the ally's own math — a
          // "+2 against a marked enemy" term, a vulnerability the guardian does not share, the crit status of
          // the ally's defence. It is rolled again for the creature actually being struck.
          if (outcome !== 'miss' && damageSpec && frame.damage && (reaimed || (outcome === 'crit') !== isCritNow)) {
            frame.damage = rollBaseDamage(ctx, frame, actor, target, weapon, m2, outcome === 'crit');
            ctx.note(reaimed
              ? `${power.name}: the attack is re-aimed at ${target.name} — the damage is rolled again against it`
              : `${power.name}: the reroll ${outcome === 'crit' ? 'is a critical hit — the damage is rolled again at maximum' : 'is no longer a critical hit — the damage is rolled again'}`, 'info');
          }
          if (outcome === 'miss') {
            // "If the attack misses, …" riders of the interrupts that turned it.
            for (const o of frame.outcomes) {
              if (!o.onMiss?.length) continue;
              const owner = ctx.maybe(o.ownerId);
              if (!owner) continue;
              // 0.8.353 (O-LEADERS2 — Cloak of Displacement): the owner's own move waits for the swing to resolve when its seat can aim it.
              const nowMiss = deferOwnMissMoves(ctx, o.onMiss, owner, attackId, owner.id === target.id ? actor.id : target.id, actor.id, o.label);
              applyEffects(ctx, nowMiss, { actorId: owner.id, targetId: owner.id === target.id ? actor.id : target.id, triggeringId: actor.id, attackId, powerName: o.label, label: o.label, where: 'trigger', attackKind: null, attackVs: attack.vs });
            }
          }
        }
        frame.outcome = outcome;
        frame.defenseValue = defenseValue;
        ctx.emit({ type: 'AttackResolved', attackId, attackerId: actor.id, targetId: target.id, powerId: power.id, natural: frame.natural, total: frame.total, vsDefense: m2.vs, defenseValue, outcome, ca: m2.ca, terms: m2.terms, defenseTerms, ...(frame.rerolled ? { rerolled: true } : {}) });
        // 0.8.353 (O-GRAMMAR-E item 1): total concealment "against that attack" ends with it.
        endAttackScoped(ctx, attackId);
        // 0.8.351 (O-REROLL-A): a grant a defender's forced reroll spent goes now (a hit-stage answer is never handed back).
        sweepSpentGrants(ctx);
        // 0.8.344 (SsOeLwRvZhOICiNhVotn #3 — "bianxy should have CA while invisible"): an invisible attacker
        // grants itself combat advantage against a target that cannot see it (`combatAdvantage` 'you are unseen'); a target
        // whose blindsight, tremorsense or truesight reaches the attacker sees it, and the roll simply showed no +2. The
        // log now says which sense took the advantage away.
        if (!m2.ca && outcome !== 'autoMiss') {
          const swinger = m2.evalCtx.attacker;
          if (hasAgainst(swinger, 'invisible', target.id) && !hiddenFrom(swinger, target)) {
            const sense = senseSeeingInvisible(target, swinger);
            if (sense) ctx.note(`${actor.name} is invisible, but ${target.name}'s ${sense.sense}${sense.range != null ? ` ${sense.range}` : ''} perceives ${actor.name} — no combat advantage from invisibility`, 'info');
          }
        }
        // Spend only bonuses whose scope matches this roll. A missed attack without
        // a damage roll does not consume a next-damage-roll bonus.
        const outgoing={attacker:target,kind:m2.kind,power,opportunity:!!opts.isOpportunityAttack,provokedBy:opts.oaProvokedBy??null};
        for (const b of conditionsOf(actor,'attackBonus')) if(b.data?.oneUse&&attackFilterMatches(b.data.against,outgoing,b.data.vsId))endCondition(ctx,actor,b.id,'effect');
        // 0.8.351 (O-REROLL-B — Undying Enmity's "the next attack you make"): a one-use extra d20 is spent by this attack too.
        for(const id of oneUseModifierIds(actor,frame.damage?['attack','damage','combatAdvantage','ignoreConcealment','ignoreCover','rollTwice']:['attack','combatAdvantage','ignoreConcealment','ignoreCover','rollTwice'],m2.evalCtx,undefined,opts.options?.manualOverrides))endCondition(ctx,actor,id,'effect');
        const incoming={attacker:actor,kind:m2.kind,power,opportunity:!!opts.isOpportunityAttack,provokedBy:opts.oaProvokedBy??null};
        for(const b of conditionsOf(target,'defenseBonus'))if(b.data?.oneUse&&attackFilterMatches(b.data.against,incoming,b.data.vsId)&&(b.data.which==null||b.data.which==='all'||b.data.which.includes(m2.vs)))endCondition(ctx,target,b.id,'effect');
        const defenderCtx={...m2.evalCtx,attacker:target,target:actor,weapon:target.weapon,ca:false,flanking:false};
        for(const id of oneUseModifierIds(target,['defense'],defenderCtx,m2.vs))endCondition(ctx,target,id,'effect');
        // 0.8.318 (round 3): combat advantage granted "for the secondary attack" is spent by that attack.
        for (const g of conditionsOf(target, 'grantingAdvantage')) if (g.data?.oneUse && (!g.data.toId || g.data.toId === actor.id)) endCondition(ctx, target, g.id, 'effect');
        if (coup && outcome === 'crit') ctx.emit({ type: 'CoupDeGrace', attackerId: actor.id, targetId: target.id, attackId });
        target.history.lastAttackedBy = actor.id;
        frame.stage = 'onHit'; frame.passDone = false; frame.outcomes = [];
      }

      // ── stage onHit: the attacker's on-hit free actions, then the damage; or the miss branch ──
      if (frame.stage === 'onHit') {
        const m2 = computeAttack(ctx, actor, target, power, opts, plan, frame.swingIndex);
        const outcome = frame.outcome!;
        const isHit = outcome === 'hit' || outcome === 'crit';
        const isCrit = outcome === 'crit';
        let hasSecondary = false;
        // S5 (attack.multiHit): this swing's outcome joins the target's tally before the riders read it.
        if (!frame.passDone) (frame.swingOutcomes[target.id] ??= []).push(isHit);
        const riderEnvBase: EffectEnv = { actorId: actor.id, grabbedIds: [...actor.status.grabbing], targetId: target.id, triggeringId: opts.triggeringId ?? null, ...(opts.triggeringAllyId ? { triggeringAllyId: opts.triggeringAllyId } : {}), attackId, powerId: power.id, powerName: power.name, areaCells: frame.plan.areaCells, origin: frame.plan.origin, attackKind: kind, power, attackVs: attack.vs, evalCtx: m2.evalCtx, primaryTargetId: opts.primaryTargetId ?? null, hits: hitsFor(frame, target.id, perTarget), ...(frame.opts.triggeringDamageTypes ? { triggeringDamageTypes: frame.opts.triggeringDamageTypes } : {}), ...geoFromEnv(ctx, actor, frame.opts, power) };
        if (isHit) {
          if (!frame.passDone) {
            frame.passDone = true;
            frame.hitAny = true;
            frame.hitsPerTarget[target.id] = (frame.hitsPerTarget[target.id] ?? 0) + 1;
            // 0.8.325 (Rain of Hammers Ki Focus): whom the attacker has hit during this turn.
            const hitList = (actor.history.hitThisTurn ??= []);
            if (!hitList.includes(target.id)) hitList.push(target.id);
            // 0.8.348 (D-GRAMMAR item 5, World in Winter): …and with which powers' keywords, when the creature hit is an enemy.
            if (target.side !== actor.side) for (const k of power.keywords ?? []) { const kws = (actor.history.hitEnemyKeywordsThisTurn ??= []); if (!kws.includes(k.toLowerCase())) kws.push(k.toLowerCase()); }
            riderEnvBase.hits = hitsFor(frame, target.id, perTarget);
            // Extra damage riders on the hit (sneak attack, quarry, power strike…).
            const window = { kind: 'attackHit' as const, side: 'attacker' as const, attackerId: actor.id, targetId: target.id, natural: frame.natural, total: frame.total, outcome: outcome as 'hit' | 'crit', defense: frame.defenseValue, damage: frame.damage?.amount ?? 0, damageTypes: frame.damage?.types ?? [] };
            const outs: TriggerOutcome[] = [];
            // S3 (damage.extraDice): an on-hit rider that deals `extra` damage rides THIS attack — its damage
            // is collected here and folded into the one packet below, maximized with the rest on a crit.
            openExtraDamageSink(isCrit);
            try {
              outs.push(...fireTriggers(ctx, { ...powerFacts(weapon), when: 'hit', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, powerClass, targetIds: targets, usage, weaponGroups: weapon?.groups ?? [], ...(weapon ? { weaponName: weapon.name } : {}), weaponAttack, ca: m2.ca || !!frame.rerollCA, isBasic: basicKindOf(power), phase: 'reaction', onlyExtraDamage: true, window, pausable: canPause,
                // 0.8.348 (D-REROLL): the base dice as rolled, for the brain's damage-reroll rule.
                ...(frame.baseRoll ? { damageRoll: { rolled: frame.baseRoll.rolled, average: frame.baseRoll.average } } : {}),
                // 0.8.351 (O-REROLL-B, decision 24): the dice a reroll may roll again — a crit's extra dice only (its
                // maximized dice have nothing to gain); an area/close attack's shared roll only in the window of the target
                // whose hit rolled it. With none, no damage reroll is offered.
                // 0.8.353 (O-REROLL-C): a later target of an area has the shared dice for a per-target reroll only (`sharedLater`).
                ...rerollDicePayload(frame),
                // 0.8.351 (O-REROLL-B — Rod of Deadly Casting's "When you score a critical hit …"): the hit is a crit.
                ...(isCrit ? { crit: true } : {}),
                // 0.8.330 (One-Two Punch): every target of the use hit — the named features answer each hit.
                ...(power.eachTargetIfAllHit?.length && targets.length >= 2 && targets.every(id => (frame.hitsPerTarget[id] ?? 0) > 0) ? { onceRelief: power.eachTargetIfAllHit } : {}) }));
              if (isCrit) outs.push(...fireTriggers(ctx, { ...powerFacts(weapon), when: 'crit', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, powerClass, weaponAttack, isBasic: basicKindOf(power), phase: 'reaction', onlyExtraDamage: true, window, pausable: canPause,
                // 0.8.351 (O-REROLL-B — Rod of Deadly Casting: "When you score a critical hit …, you can reroll one of the extra
                // damage dice"): the crit's extra dice, for the damage reroll's rule (none: not offered).
                ...(rerollableDice(frame).length ? { damageDice: rerollableDice(frame).map(d => ({ ...d })) } : { noDamageReroll: true }) }));
            } finally {
              const collected = closeExtraDamageSink();
              if (collected.amount > 0) frame.extra = { amount: (frame.extra?.amount ?? 0) + collected.amount, types: [...new Set([...(frame.extra?.types ?? []), ...collected.types])] };
            }
            const pending = absorb(frame, outs);
            if (pending.length && (target.status.dead || target.status.removed)) {
              // SB2 (schema 15): an on-hit rider killed the target before the attacker's window opened — a
              // Lifestealer's necrotic on a minion — and the window then offered Grasping Weapon on a corpse
              // (3ZFngmGe). Nothing is left to add to, so the window closes unanswered.
              for (const id of pending) {
                ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== id);
                ctx.emit({ type: 'DecisionResolved', decisionId: id, kind: 'attackHit', choice: 'decline' });
              }
              ctx.note(`${target.name} is already down — nothing left to add to the hit`, 'info');
            } else if (pending.length && canPause) { pauseAttack(ctx, frame, pending); return true; }
          }
          if (!frame.hitRiders) {
            // 0.8.348 (D-REROLL): a reroll of the hit's damage dice, answered in this window, before they land.
            // 0.8.351 (O-REROLL-B): with the power's OWN Hit-line reroll ("You can reroll each damage die once but must use
            // the second result" — Sure Shot), taken by the brain's rule for everyone (the card's own words, no window).
            if (!frame.damageRerolled) {
              const own = ownHitDamageRerolls(frame, actor);
              if (own.length) frame.outcomes.push(...own);
              if (frame.outcomes.some(o => o.rerollDamage)) settleDamageReroll(ctx, frame, actor, target, weapon, m2, isCrit);
            }
            const extras = frame.outcomes.filter(o => o.extraDamage);
            const supplied = new Set(extras.map(o => o.feature).filter((f): f is string => !!f));
            // 0.8.322 (kwyWAabTjX4exMs1g7E9 — Hunter's Quarry twice on Two-Fanged Strike): the feature
            // trigger that supplies the quarry dice is once per turn, but the built-in fallback below kept a receipt
            // of its own that only ITS roll stamped — so the second swing of a two-attack power (or any later hit
            // that turn) found no receipt and rolled the dice again. A supplied set stamps the built-in receipt too:
            // one set per window, whichever path rolled it. The curse's per-turn key is stamped the same way.
            if (supplied.has('quarry')) actor.history.designationDiceUsedRound['quarry'] = ctx.s.round;
            if (supplied.has('curse')) actor.history.designationDiceUsedRound[`curse:${ctx.turnId() ?? 'none'}`] = ctx.s.round;
            // Damage.
            let dealt = 0;
            // Update 2 (Track G, G-c): the types of the damage this hit lands (after a weapon's retyping) — what "when you
            // deal FIRE damage with an arcane attack power" is judged against (`damageTypes` on the hit's own event).
            let dealtTypes: string[] = [];
            const hpBefore = target.hp;
            if (frame.damage) {
              let amount = frame.damage.amount + (frame.extra?.amount ?? 0);
              const types = frame.extra?.types.length ? [...new Set([...frame.damage.types, ...frame.extra.types])] : frame.damage.types;
              // pass69: RC402 - extra damage a rider or a designation adds is of the same type as the
              // damage it rides "unless otherwise noted", so untyped rider damage joins the printed base
              // quantity rather than turning an untyped hit into a typed one. Roll order is unchanged.
              const components = (frame.damage.components ?? []).map(c => ({ amount: c.amount, types: [...c.types] }));
              const ride = (n: number): void => { if (components.length) components[0].amount += n; };
              if (frame.extra?.amount) {
                if (frame.extra.types.length) components.push({ amount: frame.extra.amount, types: [...frame.extra.types] });
                else ride(frame.extra.amount);
              }
              // 0.8.342: a subtracting rider (`extraDamage.subtract`) never takes the packet below 0.
              for (const o of extras) { const x = Math.max(-amount, extraDamageAmount(ctx, actor, target, { trigger: { label: o.label, ...(o.feature ? { feature: o.feature } : {}) }, extraDamage: o.extraDamage }, attackId)); amount += x; ride(x); }
              const designation = builtinDesignationDice(ctx, actor, target, supplied, attackId);
              amount += designation; ride(designation);
              // 0.8.353 (O-GRAMMAR-E item 1): a pre-roll answer's damage bonus, then a doubling answer (the whole packet).
              if (frame.preDamageBonus) { amount += frame.preDamageBonus; ride(frame.preDamageBonus); }
              if (frame.rowDouble) { amount *= 2; for (const c of components) c.amount *= 2; ctx.note(`${target.name} takes double damage`, 'info'); }
              // 0.8.348 (D-WEAPONS): "All damage dealt by this weapon is lightning damage" / Crusader's half radiant (damageRetype.ts).
              const landed = retypePacket(actor, weapon, amount, types, components, { kind, keywords: power.keywords, implement: isImplementPower(power), attackId });
              dealtTypes = [...(landed.types ?? types)];
              const dmg = applyDamage(ctx, target, { amount, ...landed, sourceId: actor.id, attackId, label: power.name, attackKind: kind, fromAttack: true, attackClass, powerKeywords: power.keywords, ...(opts.isOpportunityAttack ? { opportunity: true } : {}), isHit: true, melee: kind === 'melee', reduction:frame.reduceDamage,halvings:frame.halveDamage?['interrupt']:[], ...damageQualifierInput(resolveDamageSpec(ctx, actor, damageSpec!.damage, target, riderEnvBase)), ...zoneDamageQualifiers1206(ctx, actor, target, power, kind, !!opts.isOpportunityAttack),
                // 0.8.330: the target's "you take damage" interrupts answered at the hit window (see stage hit).
                ...(frame.damageAskedFor === target.id ? { interruptsAsked: true } : {}) });
              removeExpiredSentinels(ctx);
              dealt = dmg.dealt;
              if (coup && isCrit && !target.status.dead && dmg.dealt >= target.bloodiedValue) killCombatant(ctx, target, 'coupDeGrace', actor.id);
              // S4 (resource.usage): "if this attack drops a target to 0 hit points" — the refund reads this.
              if (target.hp <= 0 || target.status.dead) frame.killed = true;
            } else {
              // No damage line but extra dice (e.g. a utility "hit" with quarry): apply extras alone.
              let amount = frame.extra?.amount ?? 0;
              for (const o of extras) amount += extraDamageAmount(ctx, actor, target, { trigger: { label: o.label, ...(o.feature ? { feature: o.feature } : {}) }, extraDamage: o.extraDamage }, attackId);
              amount += builtinDesignationDice(ctx, actor, target, supplied, attackId);
              // 0.8.351 (O-SIGHT-OA, Enmity's Eye: "you deal 1d6 radiant damage in addition to the power's normal hit
              // effect"): with no damage line to ride, the packet carries the riders' own printed types.
              const extraTypes = [...new Set([...(frame.extra?.types ?? []), ...extras.flatMap(o => o.extraDamage?.type ?? [])])];
              if (amount > 0) dealtTypes = [...extraTypes];
              if (amount > 0) dealt = applyDamage(ctx, target, { amount, types: extraTypes, sourceId: actor.id, attackId, label: power.name, attackKind: kind, fromAttack: true, attackClass, powerKeywords: power.keywords, ...(opts.isOpportunityAttack ? { opportunity: true } : {}), isHit: true,reduction:frame.reduceDamage,halvings:frame.halveDamage?['interrupt']:[] }).dealt;
            }
            removeExpiredSentinels(ctx);
            frame.hitRiders = { index: 0, damageApplied: true, dealt, dealtTypes, ca: m2.ca || !!frame.rerollCA, grabbedIds: riderEnvBase.grabbedIds ?? [], hpBefore };
          }
          // The pending choice applies its effect. Persist the NEXT index before parking,
          // retaining this swing's completed damage and the use-wide actor-only receipts.
          const riders = frame.hitRiders;
          const dealt = riders.dealt;
          // 0.8.330 (Open the Gate of Battle): "if it was at full hit points when you hit it" reads the hit points the hit found.
          const env: EffectEnv = { ...riderEnvBase, grabbedIds: riders.grabbedIds, vacated: riders.vacated, where: 'hit', pausable: canPause, ...(riders.hpBefore != null ? { targetHpBefore: riders.hpBefore } : {}) };
          // 0.8.353 (O-GEAR2): a "next attack" item card's riders on THIS attack follow the card's own (engine/gearRiders.ts).
          const hitList = withGearRiders(power.hit, actor, attackId, 'hit', !!damageSpec);
          while (riders.index < hitList.length) {
            const i = riders.index++;
            const e = hitList[i];
            if (e === damageSpec) continue;
            // S3: extra damage already belongs to the committed packet.
            if (frame.damage && e.kind === 'damage' && e.damage.extra && (e.who == null || e.who === 'target')) continue;
            if (isActorScoped(e)) {
              if (frame.hitOnce.includes(i)) continue;
              frame.hitOnce.push(i);
            }
            // 0.8.351 (O-CONJ-B — "one target is pulled 1 square toward the center of the burst"): the first ENEMY hit, once.
            if (e.kind === 'forcedMove' && e.oneTarget) {
              if (target.side === actor.side) continue;
              // 0.8.353 (O-CONJ-D): a seat picks the one target once every swing has landed (engine/oneTargetPick-1106.ts).
              if (deferOneTargetPick(ctx, actor, frame.plan.targetIds, attackId, i, e, target, power.name, env.geoFrom)) continue;
              if (frame.hitOnce.includes(i)) continue;
              frame.hitOnce.push(i);
            }
            const pause = applyEffect(ctx, e, env);
            riders.vacated = env.vacated;
            if (pause) { pauseAttack(ctx, frame, [pause.decisionId]); return true; }
          }
          // S3 (item.critDice): what the item's Critical line applies BESIDES its dice, on a crit only.
          if (isCrit && weapon?.critRiders?.length) applyEffects(ctx, weapon.critRiders, { ...env, pausable: false, label: `${weapon.name} (critical)` });
          // 0.8.353 (O-FLIGHT-C): the Orb of Indisputable Gravity's well answers the `hit` event below (filter.anyAttack).
          // Reactions after the hit resolves.
          // `weaponAttack`/`weaponGroups` ride the reaction payload too, so a
          // weapon-only on-hit feature (Battlerager Vigor) can fire here.
          // 0.8.318 (owed round, Cosmic Vengeance): the answer knows whether this hit was a critical hit (`crit`).
          fireTriggers(ctx, { ...powerFacts(weapon), when: 'hit', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, powerClass, targetIds: targets, usage, weaponGroups: weapon?.groups ?? [], ...(weapon ? { weaponName: weapon.name } : {}), weaponAttack, ca: riders.ca, vs: attack.vs, damageDealt: dealt, ...(riders.hpBefore != null ? { otherHpBefore: riders.hpBefore } : {}), isBasic: basicKindOf(power), phase: 'reaction', skipExtraDamage: true, ...(isCrit ? { crit: true } : {}), rollNatural: frame.natural, damageTypes: riders.dealtTypes ?? [] });
          if (isCrit) fireTriggers(ctx, { ...powerFacts(weapon), when: 'crit', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, powerClass, weaponAttack, isBasic: basicKindOf(power), damageDealt: dealt, ...(riders.hpBefore != null ? { otherHpBefore: riders.hpBefore } : {}), phase: 'reaction', skipExtraDamage: true, rollNatural: frame.natural, damageTypes: riders.dealtTypes ?? [] });
          // Update 2 (Track G, G-b): the striker's extra damage this hit carried — "when you deal sneak attack damage",
          // "whenever you deal warlock's curse damage to a target with a warlock daily attack power" — once per feature.
          if (dealt > 0 && actor.history.strikerDice?.attackId === attackId) {
            for (const which of new Set(actor.history.strikerDice.dealt.filter(x => x.targetId === target.id).map(x => x.which))) {
              fireTriggers(ctx, { ...powerFacts(weapon), when: 'strikerDamage', strikerFeature: which, subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, powerClass, weaponAttack, isBasic: basicKindOf(power), damageDealt: dealt, phase: 'reaction', damageTypes: riders.dealtTypes ?? [] });
            }
          }
          fireTriggers(ctx, { ...powerFacts(weapon), when: 'allyHit', subjectId: target.id, otherId: actor.id, attackId, attackKind: kind, targetIds: targets, vs: attack.vs, damageDealt: dealt, phase: 'reaction' });
          // S2b: an ally's own attack hit (subject = the attacker, other = the target it hit).
          fireTriggers(ctx, { ...powerFacts(weapon), when: 'allyHits', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, powerClass, targetIds: targets, usage, weaponAttack, isBasic: basicKindOf(power), vs: attack.vs, damageDealt: dealt, ca: riders.ca, ...(riders.hpBefore != null ? { otherHpBefore: riders.hpBefore } : {}), phase: 'reaction' });
          if (power.secondary && (!target.status.dead || power.secondary.targets.exclude === 'primaryTarget' || !!power.secondary.targets.primaryOrOther)
            && secondaryAllowed(ctx, actor, power, target, { ...m2.evalCtx, natural: frame.natural })) { if (power.secondaryAfterEffect) frame.secondaryAfterEffect = true; else hasSecondary = true; }
        } else {
          // Miss.
          // Update 2 (Track G, G-d): what the target has before the miss's own damage lands (half damage, a Miss line, a
          // rider's dice) — the miss's event says how much of it there was ("if you miss … and deal no damage"). A swing
          // that pauses does so before any of it lands, so a resumed swing measures from the same place.
          const missHpBefore = target.hp + (target.tempHp ?? 0);
          if (damageSpec?.damage.halfOnMiss && target.groupRole !== 'minion') {
            const spec = resolveDamageSpec(ctx, actor, damageSpec.damage, target, riderEnvBase);
            let amount: number;
            // 0.8.317 (E1 fix round): the typed quantities of the hit stay typed on a miss too — Shocking Flame's +2 is
            // fire whether the swing hit or was halved, so a fire resistance reaches that part and nothing else.
            let types: string[] = [...spec.type];
            let components: DamageComponent[] | undefined;
            // 0.8.330 (lane pn-damage-interrupts): a miss's half damage is an attack's damage too ("you take damage from an
            // attack" — a dragon's breath that misses the wizard still burns), so the target's "you take damage"
            // interrupts are asked before it lands, and a seat's window holds the swing as the hit window does. The
            // packet is rolled once and kept on the frame (`missPacket`), so a resumed swing lands what was rolled.
            if (frame.missPacket) {
              amount = frame.missPacket.amount; types = [...frame.missPacket.types];
              components = frame.missPacket.components?.map(c => ({ amount: c.amount, types: [...c.types] }));
            } else if (frame.damage) {
              // The hit was turned into a miss after its damage was rolled: half of that roll.
              amount = frame.damage.amount;
              types = [...frame.damage.types];
              components = frame.damage.components?.map(c => ({ amount: c.amount, types: [...c.types] }));
            } else {
              if (sharedDamage && frame.sharedRoll != null) amount = frame.sharedRoll;
              else {
                amount = damageAmount(ctx, actor, spec, `${power.name} damage`, attackId, { weapon, target });
                if (sharedDamage) frame.sharedRoll = amount;
              }
              if (spec.weaponDice) amount += versatileGripBonus(actor, weapon);
              const typedMods: Array<{ amount: number; types: string[] }> = [];
              const mods = rollDamageModifiers(ctx,frame,actor,weapon,m2,false,typedMods);
              const typedTotal = typedMods.reduce((s, x) => s + x.amount, 0);
              if (typedMods.length) {
                components = [{ amount: amount + mods - typedTotal, types: [...spec.type] }, ...typedMods.map(x => ({ amount: x.amount, types: [...x.types] }))];
                for (const tm of typedMods) for (const ty of tm.types) if (!types.includes(ty)) types.push(ty);
              }
              amount += mods;
              // 0.8.351 (O-WEAPONS — Living Death Strike): an Effect line's extra packet (`alsoOnMiss`) is dealt hit or miss;
              // on a miss it joins the packet the Miss line halves, typed as printed.
              ({ amount, types, components } = withMissExtras(ctx, actor, power, damageSpec, target, riderEnvBase, attackId, weapon, amount, types, components));
            }
            if (!frame.missPacket) {
              // 0.8.348 (D-WEAPONS): a weapon whose damage the item retypes (engine/damageRetype.ts) — the miss's half too.
              ({ types, components } = retypePacket(actor, weapon, amount, types, components, { kind, keywords: power.keywords, implement: isImplementPower(power), attackId }));
              frame.missPacket = { amount, types: [...types], ...(components?.length ? { components: components.map(c => ({ amount: c.amount, types: [...c.types] })) } : {}) };
              frame.passDone = true;
              // Asked at the hit window already (a hit turned into a miss there): not again.
              if (frame.damageAskedFor !== target.id) {
                const wouldTake = previewDamageTaken(ctx, target, { amount, types, ...(components?.length ? { components } : {}), sourceId: actor.id, attackId, attackKind: kind, fromAttack: true, attackClass, powerKeywords: power.keywords, ...(opts.isOpportunityAttack ? { opportunity: true } : {}), reduction: frame.reduceDamage, halvings: ['half damage on miss', ...(frame.halveDamage ? ['interrupt'] : [])], ...damageQualifierInput(spec) });
                if (wouldTake > 0) {
                  frame.damageAskedFor = target.id;
                  frame.outcomes = [];
                  const outs = fireTriggerPasses(ctx, [{ when: 'takesDamage', subjectId: target.id, otherId: actor.id, attackId, attackKind: kind, damageTypes: types, targetIds: targets, vs: attack.vs, phase: 'interrupt', beforeDamage: true, wouldDeal: wouldTake, damageDealt: wouldTake, pausable: canPause }]);
                  const pending = absorb(frame, outs);
                  if (pending.length && canPause) { pauseAttack(ctx, frame, pending); return true; }
                }
              }
            }
            let reduceMiss = frame.reduceDamage;
            let halveMiss = frame.halveDamage;
            for (const o of frame.outcomes) { if (o.reduceDamage) reduceMiss += o.reduceDamage; if (o.halveDamage) halveMiss = true; }
            applyDamage(ctx, target, { amount, types, ...(components?.length ? { components } : {}), sourceId: actor.id, attackId, label: `${power.name} (half damage)`, attackKind: kind, fromAttack: true, attackClass, powerKeywords: power.keywords, ...(opts.isOpportunityAttack ? { opportunity: true } : {}),reduction:reduceMiss,halvings:['half damage on miss',...(halveMiss?['interrupt']:[])],...damageQualifierInput(spec),
              ...(frame.damageAskedFor === target.id ? { interruptsAsked: true } : {}) });
            for(const id of oneUseModifierIds(actor,['damage'],m2.evalCtx,undefined,opts.options?.manualOverrides))endCondition(ctx,actor,id,'effect');
          }
          // Damage that lands on a miss (Assassin's Shroud: stacks − 1 dice) — part of the attack roll, so weakened still applies.
          const missExtras = fireTriggers(ctx, { ...powerFacts(weapon), when: 'missed', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, targetIds: targets, usage, weaponGroups: weapon?.groups ?? [], weaponAttack, isBasic: basicKindOf(power), phase: 'reaction', onlyExtraDamage: true, skipRerolls: true });
          let missAmount = 0;
          for (const o of missExtras) if (o.extraDamage) missAmount += extraDamageAmount(ctx, actor, target, o, attackId);
          if (missAmount > 0) applyDamage(ctx, target, { amount: missAmount, types: [], sourceId: actor.id, attackId, label: `${power.name} (miss)`, attackKind: kind, fromAttack: true, attackClass, powerKeywords: power.keywords, ...(opts.isOpportunityAttack ? { opportunity: true } : {}), auto: true,isMiss:true });
          removeExpiredSentinels(ctx);
          const env = { ...riderEnvBase, where: 'miss' as const };
          withGearRiders(power.miss, actor, attackId, 'miss', !!damageSpec).forEach((e, i) => {
            if (target!.groupRole === 'minion' && e.kind === 'damage') return;
            if (isActorScoped(e)) { if (!frame.missOnce.includes(i)) { frame.missOnce.push(i); applyEffect(ctx, e, env); } return; }
            applyEffect(ctx, e, env);
          });
          fireTriggers(ctx, { ...powerFacts(weapon), when: 'missed', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, phase: 'reaction', skipExtraDamage: true, skipRerolls: true, rollNatural: frame.natural, damageDealt: Math.max(0, missHpBefore - (target.hp + (target.tempHp ?? 0))) });
          fireTriggers(ctx, { ...powerFacts(weapon), when: 'enemyMissesMe', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, phase: 'reaction', rollNatural: frame.natural });
          // Bard virtues: "when an enemy attack misses an ally".
          fireTriggers(ctx, { ...powerFacts(weapon), when: 'allyMissed', subjectId: target.id, otherId: actor.id, attackId, attackKind: kind, phase: 'reaction' });
          // S2b: an ally's own attack missed (subject = the attacker, other = the target it missed).
          // 0.8.348 (D-REROLL): an ally's reroll was offered at the roll's stage one (`skipRerolls`).
          fireTriggers(ctx, { ...powerFacts(weapon), when: 'allyMisses', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, powerClass, targetIds: targets, usage, weaponAttack, isBasic: basicKindOf(power), vs: attack.vs, phase: 'reaction', skipRerolls: true });
          if (power.secondaryAlways && power.secondary && (!target.status.dead || power.secondary.targets.exclude === 'primaryTarget' || !!power.secondary.targets.primaryOrOther)
            && secondaryAllowed(ctx, actor, power, target, { ...m2.evalCtx, natural: frame.natural })) { if (power.secondaryAfterEffect) frame.secondaryAfterEffect = true; else hasSecondary = true; }
        }
        // Primary responses finish before its secondary starts.
        // Update 2 (Track G, G-e): `firstRoll` — this is the first attack roll of the use (its first target's first swing; an
        // embedded secondary attack is not the use's first roll) — "your first attack roll with an attack power is a natural 20".
        fireTriggers(ctx, { ...powerFacts(weapon), when: 'afterAttack', subjectId: actor.id, otherId: target.id, attackId, attackKind: kind, powerId: power.id, targetIds: targets, hit: isHit, isBasic: basicKindOf(power), phase: 'reaction', rollNatural: frame.natural, firstRoll: frame.ti === 0 && frame.swing === 0 && !opts.primaryTargetId });
        frame.stage = 'reaction'; frame.passDone = false; frame.outcomes = [];
        if (hasSecondary) frame.secondaryReady = true;
      }

      // Immediate reactions to being attacked follow this swing's hit/miss riders.
      // Resume here, never at onHit: damage and triggers must not run twice.
      // (Schema 18, kept in 0.8.317 round 2: RC p.195 — "An immediate reaction waits for its trigger to finish,
      // not necessarily for the action that contains the trigger to finish"; the elder dragon's two claw rolls.)
      if (frame.stage === 'reaction') {
        // 0.8.330: only a use that can park drains here. A nested use nothing waits for (a hero's automatic answer made
        // inside another creature's attack) would carry on past a death response that paused, so the queue waits for
        // the flow around it (the next boundary of a use that can park, or the command's end).
        if (canPause && drainDeathResponses(ctx, deathResponseParent(frame))) return true;
        if (!frame.passDone) {
          frame.passDone = true;
          const outs = fireTriggers(ctx, { ...powerFacts(weapon), when: 'attacked', subjectId: target.id, otherId: actor.id,
            attackId, attackKind: kind, powerId: power.id, targetIds: targets, usage, vs: attack.vs,
            phase: 'reaction', onlyImmediateReactions: true, pausable: canPause });
          // 0.8.317 (round 2): "when an ally is attacked" had an INTERRUPT pass (the pre stage) and no reaction pass
          // at all, so an immediate reaction printed on that trigger could never be taken. It answers the same swing.
          outs.push(...fireTriggers(ctx, { ...powerFacts(weapon), when: 'allyAttacked', subjectId: target.id, otherId: actor.id,
            attackId, attackKind: kind, targetIds: targets, vs: attack.vs,
            phase: 'reaction', onlyImmediateReactions: true, pausable: canPause }));
          const pending = absorb(frame, outs);
          if (pending.length && canPause) { pauseAttack(ctx, frame, pending); return true; }
        }
        // 0.8.315: the swing is resolved — what an interrupt deferred to "after the attack is resolved" runs
        // now, before the use moves on. The queue is drained per entry, so a window inside one of them parks
        // the frame here and the rest wait for the resume.
        {
          // 0.8.317 (round 2, review): a readied action set off in this swing is taken here too, parked on the frame.
          const dc = runAfterAttackClauses(ctx, attackId, canPause, () => deathResponseParent(frame));
          if (dc === 'nested') return true;
          if (dc) { pauseAttack(ctx, frame, [dc]); return true; }
        }
        if (frame.secondaryReady) {
          delete frame.secondaryReady;
          if (secondaryUse(ctx, frame, target)) return true;
        }
        nextSwing(frame);
        // S5 (attack.multiHit): the move between the swings of one use runs at the head of the NEXT swing now
        // (0.8.317, above), where its window can park the use. 0.8.309: the use's whole target list rides the gap
        // there too, so "If you target two creatures, you can shift 1 square after the first attack" is judged.
      }
    }
    // Both-hit riders.
    const tgt = ctx.maybe(chosenId);
    if (tgt && power.bothHit?.length && perTarget > 1 && (frame.hitsPerTarget[chosenId] ?? 0) === perTarget) {
      applyEffects(ctx, power.bothHit, { actorId: actor.id, targetId: chosenId, attackId, powerId: power.id, powerName: power.name, attackKind: kind, where: 'hit', power });
    }
  }
  // SC2 (schema 17): the use rolled against its targets and hit none of them — "miss every target with it" (Battlerager
  // Vigor's invigorating miss), "If the attack hits no target" (Resourceful Presence). Fired once per use, after the
  // last target resolves; a cancelled or paused use never reaches here.
  // An embedded secondary contributes to its parent; only the whole power can miss every target.
  if (!opts.primaryTargetId && !frame.hitAny && targets.length > 0) {
    fireTriggers(ctx, { ...weaponFactsOf(weaponFor(actor, power, opts.options)), when: 'missedAll', subjectId: actor.id, otherId: targets[0] ?? null, attackId, attackKind: kind, powerId: power.id, powerName: power.name, keywords: powerKeywordsOf(actor, power), usage, powerClass, weaponAttack, targetIds: targets, phase: 'reaction' });
  }
  // 0.8.318 (Clever Control): the use hit EXACTLY ONE of the creatures it targeted — once per use, like `missedAll`.
  {
    const struck = targets.filter(id => (frame.hitsPerTarget[id] ?? 0) > 0);
    if (!opts.primaryTargetId && struck.length === 1 && ctx.maybe(struck[0])) {
      fireTriggers(ctx, { when: 'hitOnlyOne', subjectId: actor.id, otherId: struck[0], attackId, attackKind: kind, powerId: power.id, powerName: power.name, keywords: powerKeywordsOf(actor, power), usage, powerClass, weaponAttack, targetIds: targets, phase: 'reaction' });
    }
  }
  if (actor.marks.markedBy && !targets.includes(actor.marks.markedBy)) {
    fireTriggers(ctx, { when: 'markedEnemyAttacksOther', subjectId: actor.id, otherId: actor.marks.markedBy, attackId, attackKind: kind, targetIds: targets, hit: frame.hitAny, phase: 'reaction' });
  }
  // 0.8.307 (a user's War Hyena): "An enemy adjacent to the hyena makes an attack
  // that doesn't include it as a target." The trigger grammar had read that sentence as plain `attacked`, whose
  // owner IS by definition one of the targets — so the reaction could only ever fire on the one occasion the
  // card forbids. It is its own event now, fired ONCE for the whole use after every target has resolved (RC
  // p.195: an immediate reaction waits for its trigger to finish), which is also where a blast's answer belongs.
  if (!opts.primaryTargetId && targets.length > 0) {
    fireTriggers(ctx, { when: 'enemyAttacksOther', subjectId: actor.id, otherId: targets[0] ?? null, attackId, attackKind: kind, powerId: power.id, powerName: power.name, keywords: powerKeywordsOf(actor, power), usage, powerClass, weaponAttack, isBasic: basicKindOf(power), targetIds: targets, hit: frame.hitAny, phase: 'reaction' });
    // 0.8.317 (round 2): "An enemy within 5 squares of you makes an attack" (Chastisement), "… attacks one or more of
    // your allies" (Call for Vigilance) are about the WHOLE attack, so they answer once, here, the same way.
    // 0.8.331: with the weapon or implement the use was made with (an item trigger's "using this rod" is held to it).
    fireTriggers(ctx, { ...powerFacts(weaponFor(actor, power, opts.options)), when: 'attackMade', subjectId: actor.id, otherId: targets[0] ?? null, attackId, attackKind: kind, powerId: power.id, powerName: power.name, keywords: powerKeywordsOf(actor, power), usage, powerClass, weaponAttack, isBasic: basicKindOf(power), targetIds: targets, hit: frame.hitAny, phase: 'reaction' });
  }
  // 0.8.315: a deferred clause no swing reached (its target died before the reaction stage, the use was cut
  // short) runs here rather than leaking onto the next attack. The use is over, so there is nothing left to
  // pause for and an offer is taken the automatic way.
  const stray = runAfterAttackClauses(ctx, attackId, false, undefined, true);
  // Defensive (review round): no window should come back from a non-pausable run. If one does, there is no
  // frame to park it on — say so rather than leaving a seat staring at a question nothing will resume.
  if (stray) ctx.note(`${power.name}: a deferred clause opened a window after the attack had finished — answer it on its own`, 'warn');
  return false;
}

/** S3: the lowest value among the owner's modifiers of one kind whose predicate holds (20 when none does) —
 *  crit ranges narrow, so the lowest number from any source wins. */
function lowestModifier(c: Combatant, applies: ModifierApplies, ec: EvalContext, overrides: Record<string, 'on' | 'off'> | undefined): number {
  let best = 20;
  for (const m of [...c.modifiers, ...conditionModifiers(c)]) {
    if (m.applies !== applies || m.value <= 0) continue;
    const override = overrides?.[m.id ?? m.source] ?? m.override;
    if (m.predicate.kind !== 'always' && evalPredicate(m.predicate, ec, override === 'auto' ? undefined : override).applies !== true) continue;
    best = Math.min(best, m.value);
  }
  return best;
}

/** S3: the highest value among the owner's modifiers of one kind whose predicate holds (0 when none does) —
 *  `ignoreCover`, `ignoreConcealment`, `critRangeVsMe` read this way. */
/** 0.8.365 (lane Z2): "their melee attacks ignore the insubstantial quality", "attacks … ignore resistance" while in a zone —
 *  the attacker's `ignoreInsubstantial` / `ignoreResist` modifiers, judged against this target and attack. */
function zoneDamageQualifiers1206(ctx: Ctx, actor: Combatant, target: Combatant, power: PowerDef, kind: AttackKind, opportunity: boolean): { ignoreResist?: true; ignoreInsubstantial?: true } {
  const all = [...actor.modifiers, ...conditionModifiers(actor)];
  if (!all.some(m => m.applies === 'ignoreResist' || m.applies === 'ignoreInsubstantial')) return {};
  const ec: EvalContext = { state: ctx.s, terrain: ctx.terrain(), attacker: actor, target, power, attackKind: kind, weapon: null, charging: false, isOpportunityAttack: opportunity, ca: false, flanking: false };
  return {
    ...(bestModifier(actor, 'ignoreResist', ec, undefined) > 0 ? { ignoreResist: true as const } : {}),
    ...(bestModifier(actor, 'ignoreInsubstantial', ec, undefined) > 0 ? { ignoreInsubstantial: true as const } : {}),
  };
}

function bestModifier(c: Combatant, applies: ModifierApplies, ec: EvalContext, overrides: Record<string, 'on' | 'off'> | undefined): number {
  let best = 0;
  for (const m of [...c.modifiers, ...conditionModifiers(c)]) {
    if (m.applies !== applies) continue;
    // 0.8.317 (E1 fix round, Pursuit of the Hunter): a waiver bound to ONE creature ("you don't take the –2 penalty
    // for attacking IT when it has cover") counts only against that creature — the scope every other modifier has.
    if ((m.vsId || m.against) && !modifierScopeMatches(m, ec)) continue;
    const override = overrides?.[m.id ?? m.source] ?? m.override;
    if (m.predicate.kind !== 'always' && evalPredicate(m.predicate, ec, override === 'auto' ? undefined : override).applies !== true) continue;
    best = Math.max(best, m.value);
  }
  return best;
}

/** A standing `rollTwice` modifier whose predicate holds ("roll twice and use either result" from a feature): how many EXTRA
 *  d20s are rolled (0 = none). 0.8.351 (O-REROLL-B): the modifier's `value` is the count ("roll two extra d20s" — Undying
 *  Enmity; 1 when unset), and a modifier scoped to one creature ("Whenever you attack the target, you roll twice" — Sign
 *  of Challenge) counts only against it. */
function activeRollTwice(actor: Combatant, ec: EvalContext, overrides: Record<string, 'on' | 'off'> | undefined): number {
  let best = 0;
  for (const m of [...actor.modifiers, ...conditionModifiers(actor)]) {
    if (m.applies !== 'rollTwice') continue;
    if ((m.vsId || m.against) && !modifierScopeMatches(m, ec)) continue;
    const override = overrides?.[m.id ?? m.source] ?? m.override;
    if (m.predicate.kind !== 'always' && evalPredicate(m.predicate, ec, override === 'auto' ? undefined : override).applies !== true) continue;
    best = Math.max(best, m.value > 0 ? m.value : 1);
  }
  return best;
}

/** S3 (item.critDice, damage.weaponDieOrCrit): substitute the wielded weapon's die for a `[W]` in a modifier's
 *  extra dice ("1[W] extra damage until the end of your next turn" as a standing rider). */
export function substituteW(expr: string, weapon: WeaponInfo | null, unarmedDie?: string): string {
  return expr.replace(/(\d*)\[W\]/gi, (_m, n: string) => {
    const mult = parseInt(n || '1', 10);
    // 0.8.318: an empty hand rolls the seat's unarmed die (1d4); the old 1d8 guess stays for a setup without one.
    const die = weapon?.dieExpr ?? unarmedDie ?? '1d8';
    const p = die.match(/^(\d*)d(\d+)$/i);
    return p ? `${parseInt(p[1] || '1', 10) * mult}d${p[2]}` : die;
  });
}

/** The base damage of a hit at stage two: dice (maximized on a crit, plus the
 *  crit extras), ability, enhancement and the typed damage modifiers with
 *  their dice; a close/area power's shared roll is reused for its later targets.
 *  S3: `extra` damage riders on the same hit line fold into this one packet. */
function rollBaseDamage(ctx: Ctx, frame: AttackFrame, actor: Combatant, target: Combatant, weapon: WeaponInfo | null, m: AttackMath, crit: boolean): { amount: number; types: string[]; components: DamageComponent[] } {
  const power = frame.power;
  const attackId = frame.attackId!;
  const damageSpec = power.hit.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage' && (e.who == null || e.who === 'target'))!;
  const sharedDamage = frame.kind === 'close' || frame.kind === 'area';
  // 0.8.330 (Thunder of Judgment's "or 2d6 … if you target only one creature"): the use's target list rides the
  // environment, so a damage alternate on `self.targetCount` is judged against it (as the Effect line's are, 0.8.309).
  const env = { actorId: actor.id, targetId: target.id, attackId, powerId: power.id, powerName: power.name, attackKind: frame.kind, power, attackVs: power.attack?.vs ?? null, evalCtx: m.evalCtx, powerTargetIds: [...frame.plan.targetIds] };
  const spec = resolveDamageSpec(ctx, actor, damageSpec.damage, target, env);
  const hitCount = Object.keys(frame.hitsPerTarget).length + 1;
  const types = [...resolvedDamageTypes(power, spec, frame.opts.options?.damageType)];
  frame.unreducible = !!spec.unreducible;
  let amount: number;
  if (sharedDamage && frame.sharedRoll != null && !crit) amount = frame.sharedRoll;
  else {
    const at = ctx.events.length;
    amount = damageAmount(ctx, actor, spec, `${power.name} damage`, attackId, { maximize: crit, weapon, target, hitCount });
    // 0.8.348 (D-ITEMS — Ring of the Radiant Storm: "you can roll the damage twice and use either result"): a second roll,
    // the higher kept. A critical hit is maximized already.
    if (!crit) {
      const twice = activeModifiers(m.evalCtx.attacker, m.evalCtx.power).find(mod => mod.applies === 'damageRollTwice' && evalPredicate(mod.predicate, m.evalCtx).applies === true);
      if (twice) {
        const again = damageAmount(ctx, actor, spec, `${power.name} damage (${twice.source}: rolled twice)`, attackId, { weapon, target, hitCount });
        ctx.note(`${actor.name} rolls the damage twice (${twice.source}): ${amount} and ${again} — keeps ${Math.max(amount, again)}`, 'info');
        amount = Math.max(amount, again);
      }
    }
    // 0.8.348 (D-REROLL): the base roll a "reroll the damage" offer in the hit window can replace — the KEPT amount.
    const rolledBase = baseRollOf(ctx.events.slice(at), amount, hitCount, weaponDiceCount(actor, spec, weapon))!;
    frame.baseRoll = rolledBase;
    rolledBase.crit = crit;
    if (sharedDamage && !crit) { rolledBase.shared = true; frame.sharedDice = rolledBase.dice; }
    if (crit) {
      const atCrit = ctx.events.length;
      const ce = critExtras(ctx, actor, weapon, spec, attackId, m);
      amount += ce.amount;
      for (const t of ce.types) if (!types.includes(t)) types.push(t);
      // 0.8.351 (O-REROLL-B, decision 24): the extra critical dice — the only dice of a crit a reroll can roll again.
      rolledBase.critDice = diceOfRolls(ctx.events.slice(atCrit).map(e => e.body).filter((b): b is Extract<EncounterEventBody, { type: 'RollMade' }> => b.type === 'RollMade' && b.kind === 'critDice'), 'crit');
    }
    if (sharedDamage && !crit) frame.sharedRoll = amount;
  }
  // S3 (damage.extraDice): "the target takes 2d6 extra fire damage" on the same hit line is EXTRA damage on
  // this attack — one intake, maximized with the rest on a critical hit — not a packet of its own.
  // pass69: the base quantity's own types, before the extras union theirs in. A hit whose
  // quantities are typed differently ("1d8+6 plus 3 force damage") keeps them apart all the
  // way to the intake, so a resistance can reach one without the other (RC223/224/402).
  let baseAmount = amount;
  const components: DamageComponent[] = [];
  const baseTypes = [...types];
  for (const e of power.hit) {
    if (e === damageSpec || e.kind !== 'damage' || !e.damage.extra || !(e.who == null || e.who === 'target')) continue;
    const xs = resolveDamageSpec(ctx, actor, e.damage, target, env);
    let xAmount = damageAmount(ctx, actor, xs, `${power.name} extra damage`, attackId, { maximize: crit, weapon, target, hitCount });
    // A monster's printed critical is the TOTAL the quantity deals, so an extra whose crit
    // total is larger rolls its own extra dice on top of its maximum (compileMonster).
    if (crit && xs.critDice) {
      const r = rollDice(ctx, xs.critDice, { brutal: effectiveBrutal(ctx, actor, null), label: 'critical' });
      ctx.emit({ type: 'RollMade', kind: 'critDice', combatantId: actor.id, expr: xs.critDice, breakdown: r.breakdown, value: r.total, attackId, label: 'critical hit dice', dice: r.dice });
      xAmount += r.total;
    }
    amount += xAmount;
    const xTypes = resolvedDamageTypes(power, xs, frame.opts.options?.damageType);
    components.push({ amount: xAmount, types: [...xTypes] });
    for (const t of xTypes) if (!types.includes(t)) types.push(t);
  }
  // S4 (item.weaponProperty): a versatile weapon deals +1 damage when it is the only thing in the wielder's
  // hands (PH p.218) — a fact of the loadout, read off the item's own flag rather than a weapon's name.
  // 0.8.348 (D-WEAPONS): the grip is the sheet's choice now (`WeaponInfo.grip`, combat/weaponGrip.ts) — a
  // 'one' grip pays nothing, a Small wielder's forced grip pays nothing (PH p.215); a setup with no grip keeps the old rule.
  if (spec.weaponDice && versatileGripBonus(actor, weapon) > 0) {
    amount += 1; baseAmount += 1;
    ctx.note(`${weapon?.name ?? "The weapon"} in two hands: +1 damage`, 'info');
  }
  // 0.8.317 (E1, Shocking Flame): a damage bonus that names its TYPE ("an extra 2 fire damage") is its own typed
  // quantity of the hit, not more of the weapon's untyped damage — a fire resistance reaches it and nothing else.
  const typedMods: Array<{ amount: number; types: string[] }> = [];
  const mods = rollDamageModifiers(ctx,frame,actor,weapon,m,crit,typedMods);
  const typedTotal = typedMods.reduce((s, x) => s + x.amount, 0);
  amount += mods; baseAmount += mods - typedTotal;
  for (const tm of typedMods) {
    components.push({ amount: tm.amount, types: [...tm.types] });
    for (const ty of tm.types) if (!types.includes(ty)) types.push(ty);
  }
  // The base quantity leads, as it is printed.
  components.unshift({ amount: baseAmount, types: baseTypes });
  return { amount, types, components };
}

/** 0.8.348 (D-REROLL): the base expression's own roll, read off the `RollMade` that `damageAmount` emitted — its dice as
 *  rolled and their average (the brain's rule), the amount, the hit count it was rolled at (a reroll rolls the same). */
/** 0.8.353 (O-REROLL-C — "reroll any WEAPON damage die"): how many of the roll's first dice are its [W] dice (the weapon
 *  terms roll first in `damageAmount`, each term the hand's die times its count; a sheet-resolved head is the weapon's). */
function weaponDiceCount(actor: Combatant, spec: Extract<Effect, { kind: 'damage' }>['damage'], weapon: WeaponInfo | null): number {
  const terms = spec.weaponTerms?.length ? spec.weaponTerms : spec.weaponDice && spec.weaponDice > 0 ? [{ count: spec.weaponDice, hand: spec.hand }] : [];
  let n = 0;
  for (const t of terms) {
    const w = t.hand === 'offHand' ? (actor.offHand && !actor.offHand.shield ? actor.offHand : null) ?? weapon ?? actor.weapon : t.hand === 'main' ? actor.weapon ?? weapon : weapon ?? actor.weapon;
    const m = /^(\d*)d(\d+)$/i.exec(w?.dieExpr ?? actor.unarmedDie ?? '1d8');
    if (m) n += parseInt(m[1] || '1', 10) * t.count;
  }
  if (!n && spec.weaponHead && spec.dice) { const m = /^\s*(\d+)d\d+/i.exec(spec.dice); if (m) n = parseInt(m[1], 10); }
  return n;
}

function baseRollOf(emitted: readonly EncounterEvent[], amount: number, hitCount: number, weaponDice = 0): AttackFrame['baseRoll'] {
  const rolls = emitted.map(e => e.body).filter((b): b is Extract<EncounterEventBody, { type: 'RollMade' }> => b.type === 'RollMade' && b.kind === 'damage');
  const rolled = rolls.reduce((n, r) => n + (r.dice ?? []).reduce((a, d) => a + d, 0), 0);
  const average = rolls.reduce((n, r) => n + averageOfDice(r.expr), 0);
  return { amount, rolled, average, hitCount, dice: diceOfRolls(rolls, 'base', weaponDice), ...(weaponDice ? { weaponDice } : {}) };
}

/** 0.8.351 (O-REROLL-B): the power's own Hit-line dice rerolls ("You can reroll each damage die once but must use the
 *  second result" — Sure Shot; "Reroll all of these damage dice that roll a 1 or a 2 …" — Vengeance's End), as answers of
 *  the attacker — taken when the brain's rule says the dice gain (`brainTakesDiceReroll`), for a seat too: the card's own
 *  words on its own roll, with nothing to spend. */
function ownHitDamageRerolls(frame: AttackFrame, actor: Combatant): FrameOutcome[] {
  const dice = rerollableDice(frame);
  if (!dice.length) return [];
  return frame.power.hit
    .filter((e): e is DamageRerollSpec => e.kind === 'rerollDamage')
    .filter(spec => brainTakesDiceReroll(spec, dice))
    .map(spec => ({ ownerId: actor.id, label: frame.power.name, rerollDamage: spec.keep, rerollDamageSpec: spec }));
}

/** 0.8.351 (O-REROLL-B, decision 24): the dice of this hit a damage reroll can roll again — a crit's extra critical dice
 *  only; otherwise the base roll's dice (an area/close attack's later targets have no roll of their own: none). */
function rerollDicePayload(frame: AttackFrame): { damageDice: DamageDie[]; sharedLater?: true } | { noDamageReroll: true } {
  const own = rerollableDice(frame);
  if (own.length) return { damageDice: own.map(d => ({ ...d })) };
  if (!frame.baseRoll && frame.damage && (frame.kind === 'close' || frame.kind === 'area') && frame.sharedDice?.length) return { damageDice: frame.sharedDice.map(d => ({ ...d })), sharedLater: true };
  return { noDamageReroll: true };
}

function rerollableDice(frame: AttackFrame): DamageDie[] {
  const b = frame.baseRoll;
  if (!b || !frame.damage) return [];
  return b.crit ? (b.critDice ?? []) : (b.dice ?? []);
}

/**
 * 0.8.348 (D-REROLL): "You roll damage and dislike the result. Effect: You reroll the damage and must use the second
 * result" (Demonic Bargain) / "… use either result" (Rageblood Armor). Answered in the attacker's own hit window, before
 * the damage lands: the base damage expression is rolled again — the same expression, weapon and hit count — and the new
 * roll replaces it ('second') or the better of the two is kept ('higher'). One whole reroll per hit (a second answer is
 * handed back). Extra dice a rider added and the flat damage bonuses are not part of "the damage roll" here.
 *
 * 0.8.351 (O-REROLL-B — `engine/damageReroll.ts`): a PARTIAL reroll (one die, the dice under their average, the dice
 * showing N or lower) rolls those dice again in place; the standing "reroll any die showing 1 or 2" rules (`atMost`, no
 * cost) all apply, after the chosen reroll. Decision 24: on a critical hit only the extra critical dice are rolled again
 * (the maximized dice have nothing to gain; a crit with none was not offered); an area or close attack's shared roll is
 * rerolled in the window of the target whose hit rolled it, and every later target takes the new number
 * (`frame.sharedRoll`). Damage Gambit's price is paid here (`gambit`).
 */
function settleDamageReroll(ctx: Ctx, frame: AttackFrame, actor: Combatant, target: Combatant, weapon: WeaponInfo | null, m: AttackMath, crit: boolean): void {
  frame.damageRerolled = true;
  const answers = frame.outcomes.filter(o => o.rerollDamage);
  const specOf = (o: FrameOutcome): DamageRerollSpec => o.rerollDamageSpec ?? { kind: 'rerollDamage', keep: o.rerollDamage! };
  const standing = answers.filter(o => specOf(o).dice === 'atMost');
  const chosen = answers.filter(o => specOf(o).dice !== 'atMost' && specOf(o).dice !== 'max');
  let first: FrameOutcome | undefined = chosen[0];
  const rest = chosen.slice(1);
  for (const o of rest) handBackRollAnswer(ctx, o.ownerId, o.refund, 'the damage is rerolled once');
  // 0.8.353 (O-REROLL-C): the exploding dice (Vorpal Weapon, Leave It Dead) are standing rules too, made after the others.
  standing.push(...answers.filter(o => specOf(o).dice === 'max'));
  const power = frame.power;
  // 0.8.353 (O-REROLL-C — the Raven Queen's Shroud: "This reroll does not alter the damage for other targets hit by an area
  // or close attack"): on the area's shared roll, a per-target reroll rolls a COPY of the dice and moves only this target's
  // damage — in any target's window (`frame.sharedDice`), never the shared roll.
  const sharedLying = frame.baseRoll?.shared ? frame.baseRoll.dice : !frame.baseRoll && (frame.kind === 'close' || frame.kind === 'area') ? frame.sharedDice : undefined;
  if (first && specOf(first).perTarget && sharedLying?.length && frame.damage) {
    const spec = specOf(first);
    const copy = sharedLying.map(d => ({ ...d }));
    const r = rerollDice(ctx, spec, copy, first.rerollDamagePick);
    if (r.picked.length) {
      ctx.emit({ type: 'RollMade', kind: 'damage', combatantId: actor.id, expr: r.drawnSides.map(x => `1d${x}`).join('+'), breakdown: [{ label: `reroll (${first.label})`, value: r.drawn.reduce((a, c) => a + c, 0), type: 'dice' }], value: r.drawn.reduce((a, c) => a + c, 0), attackId: frame.attackId!, label: `${power.name} damage (reroll: ${first.label}, ${target.name} only)`, dice: r.drawn });
      const delta = r.after - r.before;
      frame.damage.amount = Math.max(0, frame.damage.amount + delta);
      if (frame.damage.components?.length) frame.damage.components[0].amount = Math.max(0, frame.damage.components[0].amount + delta);
      ctx.note(`${first.label}: ${power.name}'s damage against ${target.name} — ${spec.dice === 'one' ? 'one die' : 'the dice'} rerolled ${r.before} → ${r.drawn.join(', ')} (${delta >= 0 ? '+' : ''}${delta}) — this target only; the area's other targets keep the roll`, 'info');
    } else ctx.note(`${first.label}: no die to reroll`, 'info');
    first = undefined;
    if (!standing.length) return;
  }
  const dice = rerollableDice(frame);
  if (!dice.length) {
    const why = crit ? "a critical hit's dice are at their maximum and it rolled no extra critical dice"
      : !frame.damage || !frame.baseRoll ? 'there is no damage roll to reroll'
      : "this target takes the area's shared damage roll, which is rerolled only where it was rolled";
    for (const o of [...(first ? [first] : []), ...standing]) {
      ctx.note(`${o.label}: not made — ${why}`, 'info');
      handBackRollAnswer(ctx, o.ownerId, o.refund, why);
    }
    return;
  }
  const b = frame.baseRoll!;
  const land = (delta: number): void => {
    frame.damage!.amount = Math.max(0, frame.damage!.amount + delta);
    if (frame.damage!.components?.length) frame.damage!.components[0].amount = Math.max(0, frame.damage!.components[0].amount + delta);
    if (!b.crit) b.amount += delta;
    // decision 24: the area's one roll changes for every target still to take it.
    if (b.shared && frame.sharedRoll != null) frame.sharedRoll += delta;
  };
  for (const o of [...(first ? [first] : []), ...standing]) {
    const spec = specOf(o);
    let before: number, after: number;
    if ((spec.dice ?? 'all') === 'all' && !b.crit && !spec.weaponDiceOnly) {
      // The whole roll (0.8.348): the expression rolled again through the damage path (its brutal rule, its dice order).
      const damageSpec = power.hit.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage' && (e.who == null || e.who === 'target'))!;
      const env = { actorId: actor.id, targetId: target.id, attackId: frame.attackId!, powerId: power.id, powerName: power.name, attackKind: frame.kind, power, attackVs: power.attack?.vs ?? null, evalCtx: m.evalCtx, powerTargetIds: [...frame.plan.targetIds] };
      const spec2 = resolveDamageSpec(ctx, actor, damageSpec.damage, target, env);
      const at = ctx.events.length;
      before = b.amount;
      const again = damageAmount(ctx, actor, spec2, `${power.name} damage (reroll: ${o.label})`, frame.attackId!, { weapon, target, hitCount: b.hitCount });
      after = spec.keep === 'higher' ? Math.max(before, again) : again;
      if (after === again) { b.dice = baseRollOf(ctx.events.slice(at), again, b.hitCount, b.weaponDice ?? 0)!.dice; if (b.shared) frame.sharedDice = b.dice; }
      land(after - before);
      ctx.note(`${o.label}: ${power.name}'s damage rerolled ${before} → ${again}${spec.keep === 'higher' ? ` (keeps ${after})` : ''}${b.shared ? ' — for every target of the area' : ''}`, 'info');
    } else {
      const lying = b.crit ? b.critDice! : b.dice!;
      const r = rerollDice(ctx, spec, lying, o.rerollDamagePick);
      if (!r.picked.length) { ctx.note(`${o.label}: no die to reroll`, 'info'); continue; }
      ctx.emit({ type: 'RollMade', kind: b.crit ? 'critDice' : 'damage', combatantId: actor.id, expr: r.drawnSides.map(x => `1d${x}`).join('+'), breakdown: [{ label: `reroll (${o.label})`, value: r.drawn.reduce((a, c) => a + c, 0), type: 'dice' }], value: r.drawn.reduce((a, c) => a + c, 0), attackId: frame.attackId!, label: `${power.name} damage (reroll: ${o.label})`, dice: r.drawn });
      before = r.before; after = r.after;
      land(after - before);
      const what = spec.dice === 'one' ? 'one die' : spec.dice === 'atMost' ? `the dice showing ${spec.atMost ?? 1} or less` : spec.dice === 'each' ? 'the low dice'
        : spec.dice === 'upTo' ? `${r.picked.length} di${r.picked.length === 1 ? 'e' : 'ce'}` : spec.dice === 'max' ? 'the dice at their maximum (rolled again and added)' : 'the extra critical dice';
      ctx.note(`${o.label}: ${power.name}'s ${b.crit ? 'critical ' : ''}damage — ${what} rerolled ${before} → ${r.drawn.join(', ')} (${after - before >= 0 ? '+' : ''}${after - before})${b.shared ? ' — for every target of the area' : ''}`, 'info');
    }
    // Damage Gambit: the owner's modifier more on a higher roll, taken by the owner on a lower one.
    if (spec.gambit) {
      const owner = ctx.maybe(o.ownerId);
      const n = owner ? gambitAmount(owner.abilities, spec.gambit) : 0;
      if (n > 0 && after > before) {
        land(n);
        ctx.note(`${o.label}: the new roll is higher — ${n} extra damage`, 'info');
      } else if (n > 0 && after < before && owner) {
        applyDamage(ctx, owner, { amount: n, types: spec.gambit.type ? [spec.gambit.type] : [], sourceId: owner.id, label: `${o.label} (the new roll is lower)` });
      }
    }
  }
}

/** RC close/area attacks share a damage roll, with each target's applicable modifiers.
 * A consumed next-roll modifier belongs to this roll; retaining it on the actor would leak into reactions.
 */
function rollDamageModifiers(ctx:Ctx,frame:AttackFrame,actor:Combatant,weapon:WeaponInfo|null,m:AttackMath,crit:boolean,typedOut?:Array<{ amount: number; types: string[] }>):number {
  const shared=frame.kind==='close'||frame.kind==='area';
  let evalCtx=m.evalCtx;
  if(shared){
    const bank=frame.sharedDamageConditions??=[];
    const ids=oneUseModifierIds(actor,['damage'],evalCtx,undefined,frame.opts.options?.manualOverrides);
    for(const c of actor.conditions)if(ids.includes(c.id)&&!bank.some(x=>x.id===c.id))bank.push({...c,data:{...c.data,modifiers:c.data?.modifiers?.filter(x=>x.applies==='damage')}});
    const current=new Set(actor.conditions.map(c=>c.id));
    evalCtx={...evalCtx,attacker:{...actor,conditions:[...actor.conditions,...bank.filter(c=>!current.has(c.id))]}};
  }
  const mods=evaluateModifiers('damage',evalCtx,frame.opts.options?.manualOverrides);
  // 0.8.351 (F-MISC): the table's misc number for this use's damage rolls — printed with the flat bonuses
  // ("+2 by hand"), added to each hit's damage.
  {const misc=miscRollTerm(frame.opts.options?.miscDamage);if(misc){mods.terms.push(misc);mods.total+=misc.value;}}
  let amount=mods.total;
  // 0.8.317 (E1): the stacked terms whose modifier names a damage type — reported to the caller as typed quantities.
  if(typedOut){
    const typedBySource=new Map<string,string[]>();
    for(const tm of activeModifiers(evalCtx.attacker,evalCtx.power))if(tm.applies==='damage'&&tm.damageType?.length)typedBySource.set(tm.source,tm.damageType);
    for(const term of mods.terms){const ty=typedBySource.get(term.label);if(ty&&term.value>0)typedOut.push({amount:term.value,types:[...ty]});}
  }
  // 0.8.314 (FbFBvDVxxEyd81zrnLbB): say what the FLAT bonuses were. Two-Weapon Fighting's +1 was
  // landing — the roll text simply read "1d8 → [7] = 7" beside a total of 8, so the feat looked inert. The
  // terms ride the stream here and `logEntries` prints them after the dice.
  if(mods.terms.length&&mods.total!==0)ctx.emit({type:'RollMade',kind:'damageBonus',combatantId:actor.id,expr:`${mods.total>=0?'+':''}${mods.total}`,breakdown:mods.terms,value:mods.total,attackId:frame.attackId!,label:'damage bonuses'});
  const occurrences=new Map<string,number>();
  for(const d of mods.dice){
    const expr=substituteW(d.dice,weapon,actor.unarmedDie),base=JSON.stringify([d.label,expr]);
    const n=occurrences.get(base)??0;occurrences.set(base,n+1);const key=`${base}:${n}`;
    const cache=frame.sharedModifierDice??={};
    if(shared&&!crit&&cache[key]!=null){amount+=cache[key];continue;}
    const r=rollDice(ctx,expr,{maximize:crit,brutal:effectiveBrutal(ctx,actor,null),label:d.label});
    ctx.emit({type:'RollMade',kind:'damage',combatantId:actor.id,expr,breakdown:r.breakdown,value:r.total,attackId:frame.attackId!,label:d.label,dice:r.dice});
    amount+=r.total;if(shared&&!crit)cache[key]=r.total;
  }
  return amount;
}

/** High-crit weapon dice and the magic item's Critical line on a critical hit — the enchantment's dice, the
 *  type they name, and the first alternate whose predicate holds ("or +1d10 per plus against a bloodied
 *  target"). An implement power rolls the equipped IMPLEMENT's line, because that is the item that swung. */
function critExtras(ctx: Ctx, actor: Combatant, weapon: WeaponInfo | null, spec: Extract<Effect, { kind: 'damage' }>['damage'], attackId: string, m: AttackMath): { amount: number; types: string[] } {
  let extra = 0;
  const types: string[] = [];
  // 0.8.353 (O-GEAR2): the empty hand's brutal ("Your unarmed attack gains the brutal 1 property") reaches its dice too.
  const brutal = weapon ? effectiveBrutal(ctx, actor, weapon) : unarmedBrutal(ctx, actor);
  // 0.8.351 (O-TRAITS — Bladed Stalker): an unarmed attack with the high crit property — the empty hand ([W] is the
  // setup's `unarmedDie`) or a held weapon of the Unarmed group (`unarmedHighCrit`, `highCritDie`).
  const highCritDie = weapon ? (weapon.highCrit || (actor.unarmedHighCrit && unarmedGroup(weapon)) ? weapon.dieExpr : null)
    : actor.unarmedHighCrit ? (actor.unarmedDie ?? '1d8') : null;
  if (spec.weaponDice && highCritDie) {
    const tier = tierOfLevel(actor.level);
    const p = highCritDie.match(/^(\d*)d(\d+)$/i);
    const expr = p ? `${parseInt(p[1] || '1', 10) * tier}d${p[2]}` : highCritDie;
    const r = rollDice(ctx, expr, { brutal, label: 'high crit' });
    ctx.emit({ type: 'RollMade', kind: 'critDice', combatantId: actor.id, expr, breakdown: r.breakdown, value: r.total, attackId, label: 'high crit', dice: r.dice });
    extra += r.total;
  }
  const usedItem = !!spec.weaponDice || m.evalCtx.power?.attack?.weapon === true
    || m.evalCtx.power?.keywords.includes('weapon') === true || m.evalCtx.power?.attack?.implement === true
    || (!!m.evalCtx.power?.keywords.includes('implement') && !m.evalCtx.power.keywords.includes('weapon'));
  let critExpr = spec.critDice ?? null;
  let critType: string[] = [];
  if (!critExpr && weapon && usedItem) {
    critExpr = weapon.critDieExpr ?? null;
    critType = weapon.critDieType ?? [];
    for (const alt of weapon.critAlternates ?? []) {
      if (evalPredicate(alt.when, m.evalCtx).applies !== true) continue;
      critExpr = alt.expr;
      critType = alt.type ?? [];
      break;
    }
  }
  if (critExpr) {
    // The enchantment's critical dice are not weapon dice: `brutal` does not reach them.
    const r = rollDice(ctx, critExpr, { brutal: effectiveBrutal(ctx, actor, null), label: 'critical' });
    ctx.emit({ type: 'RollMade', kind: 'critDice', combatantId: actor.id, expr: critExpr, breakdown: r.breakdown, value: r.total, attackId, label: 'critical hit dice', dice: r.dice });
    extra += r.total;
    for (const t of critType) if (!types.includes(t)) types.push(t);
  }
  // 0.8.344 (SsOeLwRvZhOICiNhVotn #4 — Ring of Giants: "Gain a +2 bonus to critical hit damage per enhancement
  // bonus of the weapon you wield"): a flat bonus on critical hits only (`critDamage`), times the wielded weapon's +N when
  // the sentence says so. The weapon is the one this attack swung, or the main weapon held for any other attack.
  {
    const enh = Math.max(0, (weapon && !weapon.shield ? weapon.enhancement : actor.weapon?.enhancement) ?? 0);
    const terms: RollTerm[] = [];
    for (const mod of activeModifiers(m.evalCtx.attacker, m.evalCtx.power)) {
      if (mod.applies !== 'critDamage' || evalPredicate(mod.predicate, m.evalCtx).applies !== true) continue;
      const value = mod.value * (mod.perEnhancement ? enh : 1);
      if (value > 0) terms.push({ label: mod.perEnhancement ? `${mod.source} (+${mod.value} × ${enh})` : mod.source, value, type: 'item' });
    }
    const total = terms.reduce((s, x) => s + x.value, 0);
    if (total > 0) {
      ctx.emit({ type: 'RollMade', kind: 'damageBonus', combatantId: actor.id, expr: `+${total}`, breakdown: terms, value: total, attackId, label: 'critical hit bonus' });
      extra += total;
    }
  }
  return { amount: extra, types };
}

/** Roll a trigger's extra damage (Sneak Attack, Quarry, Power Strike…). */
function extraDamageAmount(ctx: Ctx, actor: Combatant, target: Combatant, o: { trigger: { label: string; feature?: string }; extraDamage?: NonNullable<Parameters<typeof usePowerNow>[2]['trigger']>['then']['extraDamage'] }, attackId: string): number {
  const x = o.extraDamage!;
  const parts: string[] = [];
  const tier = tierOfLevel(actor.level);
  let stackFlat = 0;
  if (x.dice) {
    const p = x.dice.match(/^(\d*)d(\d+)$/i);
    parts.push(p && x.perTier ? `${parseInt(p[1] || '1', 10) * tier}d${p[2]}` : x.dice);
  }
  if (x.weaponDice) {
    const die = actor.weapon?.dieExpr ?? actor.unarmedDie ?? '1d8';
    const p = die.match(/^(\d*)d(\d+)$/i);
    parts.push(p ? `${parseInt(p[1] || '1', 10) * x.weaponDice}d${p[2]}` : die);
  }
  if (x.dicePerStack) {
    const stacks = target.designations.shroudsBy.find(s => s.by === actor.id)?.stacks ?? 0;
    const n = Math.max(0, stacks - (x.stacksMinus ?? 0));
    if (n > 0) parts.push(`${n}${x.dicePerStack.startsWith('d') ? x.dicePerStack : `d${x.dicePerStack}`}`);
    if (n > 0 && x.flatPerStack) stackFlat += n * x.flatPerStack;
    target.designations.shroudsBy = target.designations.shroudsBy.filter(s => s.by !== actor.id);
    for (const inst of target.conditions.filter(c => c.kind === 'shroud' && c.sourceId === actor.id)) endCondition(ctx, target, inst.id, 'effect');
  }
  let flat = (x.flat ?? 0) + stackFlat;
  if (x.ability) flat += abilityMod(actor.abilities[x.ability]);
  const expr = parts.length ? `${parts.join('+')}${flat ? (flat > 0 ? `+${flat}` : `${flat}`) : ''}` : String(flat);
  let value = flat;
  if (parts.length) {
    // 0.8.353 (O-REROLL-C — Sneaky Stabber: "When you deal Sneak Attack damage to a creature adjacent to you, you can reroll
    // any Sneak Attack damage die that results in a 1 until it no longer results in a 1"): brutal 1 on those dice.
    const stab = o.trigger.feature === 'sneakAttack' && actor.passives.features?.includes('sneakyStabber') && adjacent(actor, target);
    const r = rollDice(ctx, expr, { label: o.trigger.label, ...(stab ? { brutal: 1 } : {}) });
    if (stab && r.dice.length) ctx.note(`Sneaky Stabber: the Sneak Attack dice showing 1 are rolled again until higher (${target.name} is adjacent)`, 'info');
    value = r.total;
    ctx.emit({ type: 'RollMade', kind: 'damage', combatantId: actor.id, expr, breakdown: r.breakdown, value: r.total, attackId, label: o.trigger.label, dice: r.dice });
  }
  const feature = o.trigger.feature;
  if (feature === 'quarry' || feature === 'curse' || feature === 'shroud' || feature === 'sneakAttack') {
    ctx.emit({ type: 'DesignationDice', attackerId: actor.id, targetId: target.id, which: feature, expr, value, attackId });
    noteStrikerDice(actor, attackId, target.id, feature);
    actor.history.designationDiceUsedRound[feature === 'curse' ? `curse:${ctx.turnId() ?? 'none'}` : feature] = ctx.s.round;
  }
  // 0.8.342 (Cruel Cut Style's Predator's Strike): a trade — what the rider names comes off the damage roll.
  if (x.subtract) {
    const off = Math.max(0, value);
    if (off > 0) ctx.note(`${o.trigger.label}: −${off} from the damage roll (taken as ongoing damage instead)`, 'info');
    return -off;
  }
  return Math.max(0, value);
}

export { resolveUsePower, attackKindOf, weaponFor, meleeReach };
export function noop(_: Combatant): void { void _; }
export const _internal = { addCondition };

/**
 * 0.8.331 (lane sight-oa-1003; 5q7iSrscb83CUyYVhOXR #14): the creatures a ranged or an area attack does NOT
 * provoke from because the attacker carries a "you do not provoke an opportunity attack from the target of your attack"
 * exemption (`NoProvokeAttack.fromTargets` — Harrowing Swarm Captain / Scout / Stalker with a bow or a crossbow,
 * Nimble Spellcaster's area arcane powers) whose scope holds for this attack: the attack's targets, and only those —
 * RC p.246's other adjacent enemies still take their opportunity attacks. Empty when nothing applies. The scope is
 * judged here, against this attack and the thing in hand now, as `rangedProvokeSuppressed` judges its own.
 */
function provokeExemptTargets(ctx: Ctx, actor: Combatant, power: PowerDef, kind: AttackKind, opts: UsePowerOpts, targetIds: CombatantId[], say = false): CombatantId[] {
  if (kind !== 'ranged' && kind !== 'area') return [];
  const out = new Set<CombatantId>();
  const threatens = (e: Combatant): boolean => e.side !== actor.side && withinReach(e, actor, e.passives.traits.includes('threateningReach') ? e.reach : 1);
  for (const np of actor.passives.noProvokeAttacks ?? []) {
    if ((!np.fromTargets && !np.fromDesignated) || !np.kinds.includes(kind) || !np.predicate) continue;
    if (np.fromTargets && !targetIds.length) continue;
    // 0.8.348 (D-SIGHT, Enmity's Eye): an exemption printed for one named power covers that power only.
    if (np.powerNames?.length && !np.powerNames.includes(power.name.toLowerCase())) continue;
    const ec: EvalContext = {
      state: ctx.s, terrain: ctx.terrain(), attacker: actor, target: null, power, attackKind: kind,
      weapon: weaponFor(actor, power, opts.options), charging: false, isOpportunityAttack: false, ca: false, flanking: false,
    };
    if (evalPredicate(np.predicate, ec, opts.options?.manualOverrides?.[power.id]).applies !== true) continue;
    // 0.8.348 (D-SIGHT): "from a creature subject to your shroud" / "from that target" (your oath of enmity target) — only
    // the creatures that carry the owner's designation, and with `fromTargets` only those the attack targets as well.
    const pool = np.fromTargets ? targetIds : ctx.living().map(e => e.id);
    const ids = np.fromDesignated ? pool.filter(id => { const e = ctx.maybe(id); return !!e && designatedBy(e, actor, np.fromDesignated!); }) : pool;
    if (!ids.length) continue;
    const near = ids.map(id => ctx.maybe(id)).filter((e): e is Combatant => !!e && threatens(e));
    if (say && near.length) {
      ctx.note(np.fromDesignated
        ? `${power.name} provokes no opportunity attack from ${near.map(e => e.name).join(', ')} (${designationWords(np.fromDesignated)} — ${np.source})`
        : `${power.name} provokes no opportunity attack from its target (${np.source})`, 'info');
    }
    for (const id of ids) out.add(id);
  }
  return [...out];
}

/** 0.8.348 (D-SIGHT): does `e` carry `owner`'s designation of this kind (the same reading as `Predicate
 *  'target.designated'`)? */
function designatedBy(e: Combatant, owner: Combatant, which: NonNullable<NoProvokeAttack['fromDesignated']>): boolean {
  const d = e.designations;
  return which === 'quarry' ? d.quarryOf === owner.id
    : which === 'curse' ? d.cursedBy.includes(owner.id)
    : which === 'oath' ? d.oathOf === owner.id
    : d.shroudsBy.some(s => s.by === owner.id);
}

/** 0.8.348 (D-SIGHT): how the log names a designation an exemption reads. */
function designationWords(which: NonNullable<NoProvokeAttack['fromDesignated']>): string {
  return which === 'shroud' ? 'subject to your shroud' : which === 'oath' ? 'your oath of enmity target' : which === 'curse' ? 'under your curse' : 'your quarry';
}

/** 0.8.331 (5q7iSrscb83CUyYVhOXR #15 — "not sure how to designate which weapon i'm using (crossbow/dagger
 *  setup for RBAs)"): a hero's ranged basic attack (`weaponBound`) made with the hand the seat named — a copy bound to that
 *  hand's weapon. The card as bound when no hand is named, or when the named hand cannot make it (the refusal says why). */
export function basicInHand(actor: Combatant, power: PowerDef, hand: 'main' | 'offHand' | undefined): PowerDef {
  if (!hand || !power.weaponBound) return power;
  const copy: PowerDef = { ...power };
  bindRangedBasic(copy, actor.weapon, actor.offHand, actor.abilities, { prefer: hand, features: actor.passives.features });
  return copy;
}

/** 0.8.331: the weapon or implement facts an item trigger's own-item scope is judged by (`weaponName` / `weaponEnchantment`,
 *  as `powerFacts` carries them on the swing events) — for the events fired outside a swing (the use, a miss of every target). */
function weaponFactsOf(w: WeaponInfo | null): { weaponName?: string; weaponEnchantment?: string } {
  return w ? { weaponName: w.name, ...(w.enchantmentName ? { weaponEnchantment: w.enchantmentName } : {}) } : {};
}

/** 0.8.331 (fix-engine-1003, review #7 — Blood Apricot: "Unless the apricot has absorbed a healing surge in the past 12
 *  hours, you lose a healing surge, and when you do, you regain only 2d8 hit points"): the healing surges the user loses
 *  by its Effect line as it would run now — a gate on the user's own state (`selfJudgedPredicate`) is followed to the
 *  branch that would be taken; a gate on anything else is not entered. With fewer surges than that, the use is refused
 *  like a card whose use costs a surge (`surgeCost`): a loss that cannot happen buys none of what follows it. */
function effectSurgeLoss(actor: Combatant, effects: Effect[]): number {
  let n = 0;
  for (const e of effects) {
    if (e.kind === 'loseSurge' && e.who === 'self') n += e.count ?? 1;
    else if (e.kind === 'when' && selfJudgedPredicate(e.predicate)) {
      const holds = evalPredicate(e.predicate, selfEval(actor)).applies === true;
      n += effectSurgeLoss(actor, holds ? e.then : e.else ?? []);
    }
  }
  return n;
}

// ── 0.8.353 (lane O-CONJ-D): the regular roll's math and the hit's damage against a STAND-IN target ─────────────────
// An attack on a conjuration (`AttackConjuration`) had its own S7 roll: the card's printed bonus, a d20, hand-parsed dice.
// It now reads the same numbers a creature target would get (engine/conjurationAttackRoll-1106.ts builds the stand-in):
// the attacker's typed bonuses and attack-bonus conditions, combat advantage, cover, concealment, marks, zone penalties;
// the crit range; the hit's damage with its bonuses and, on a critical hit, the weapon's or implement's crit dice.

/** The attack math against `target`, a creature that need not be on the board (one target, no area, no long range). */
export function attackMathAgainst(ctx: Ctx, actor: Combatant, target: Combatant, power: PowerDef, options?: AttackOptions): AttackMath {
  const plan: TargetPlan = { legal: true, reasons: [], targets: [target], candidates: [target], areaCells: [], origin: null, longRange: new Set() };
  return computeAttack(ctx, actor, target, power, options ? { options } : {}, plan);
}

/** The natural roll this attack crits on against `target` (the regular attack's `critRangeFor`). */
export function critRangeAgainst(actor: Combatant, target: Combatant, power: PowerDef, m: AttackMath, options?: AttackOptions): number {
  const ec = m.evalCtx;
  const weaponAttack = !!(power.attack?.weapon || power.keywords.includes('weapon'));
  return Math.min(
    actor.passives.critRange ?? 20,
    weaponAttack ? (ec.weapon?.critRange ?? 20) : ec.weapon && ec.weapon === actor.implement ? (ec.weapon.critRange ?? 20) : 20,
    lowestModifier(actor, 'critRange', ec, options?.manualOverrides),
    lowestModifier(target, 'critRangeVsMe', ec, options?.manualOverrides),
  );
}

/** The hit's damage against `target` as the regular hit rolls it (the card's damage line, its extras, the attacker's
 *  damage bonuses, a critical hit's maximum and crit dice). Zero when the card's hit deals no damage to its target. */
export function hitDamageAgainst(ctx: Ctx, actor: Combatant, target: Combatant, power: PowerDef, m: AttackMath, crit: boolean, attackId: string, options?: AttackOptions): { amount: number; types: string[] } {
  if (!power.hit.some(e => e.kind === 'damage' && (e.who == null || e.who === 'target'))) return { amount: 0, types: [] };
  const frame = { power, attackId, kind: m.kind, plan: { targetIds: [target.id], areaCells: [], origin: null, longRange: [] }, hitsPerTarget: {}, opts: options ? { options } : {}, sharedRoll: null } as unknown as AttackFrame;
  const out = rollBaseDamage(ctx, frame, actor, target, m.evalCtx.weapon ?? null, m, crit);
  return { amount: out.amount, types: out.types };
}

/** 0.8.353 (O-GEAR2): the card's own hit (or miss) list, then the stamped "next attack" item riders (engine/gearRiders.ts). */
function withGearRiders(list: Effect[], actor: Combatant, attackId: string | null | undefined, outcome: 'hit' | 'miss', dealsDamage: boolean): Effect[] {
  const extra = nextAttackRiders(actor, attackId, outcome, dealsDamage);
  return extra.length ? [...list, ...extra] : list;
}
