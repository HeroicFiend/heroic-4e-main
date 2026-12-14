/**
 * Trigger framework (§3.10): class features, monster triggered powers,
 * traits and item triggers are `TriggerDef`s evaluated at the engine's
 * event points. Brain-controlled owners and delve players (auto) resolve
 * instantly; table-mode players get a `reaction` decision.
 *
 * `when` × `who` convention (owner = O, subject = the creature the event
 * is about, other = its counterpart):
 *   attacked            O is attacked (who 'enemy' = by an enemy)      subject = O, other = attacker
 *   hit / missed / crit O hits / misses / crits (who default 'self')    subject = O (attacker), other = target
 *                       who 'enemy': an enemy hits / misses O            subject = attacker, other = O
 *   afterAttack         O completes an attack                            subject = O
 *   enemyMissesMe       an enemy misses O                                subject = attacker, other = O
 *   allyHit/allyAttacked an ally of O is hit/attacked                    subject = ally, other = attacker
 *   takesDamage         O takes damage (who 'ally': an ally does)        subject = damaged
 *   bloodied/firstBloodied  O is bloodied                                subject = O
 *   drops / allyDrops / enemyDrops  subject = the one dropping
 *   startOfTurn/endOfTurn  O's turn                                      subject = O
 *   enemyMovesAdjacent / enemyLeavesAdjacent / enemyShiftsFrom / enemyEndsAdjacent / enemyStandsAdjacent
 *                       subject = mover, evaluated against O's position
 *   markedEnemyShifts / markedEnemyMoves / markedEnemyAttacksOther  subject = the marked enemy, O = marker
 *   targetedByRanged    O targeted by a ranged attack                    subject = O, other = attacker
 *   entersAura / entersZone / enemyMovesWithinAura  subject = enterer, other = owner
 *   selfKills           O reduces an enemy to 0                          subject = O, other = victim
 *   allyUsesPower       an ally of O uses a power                        subject = ally
 *   S2b — the feature vocabulary (subject = the creature the event is about; `who` scopes it to O, an ally or an enemy):
 *   spendActionPoint / usedPower / usedSecondWind / saveSucceeded / saveFailed / conditionApplied / forcedMoved /
 *   charged / bloodiesEnemy   subject = the spender / user / saver / the one the condition landed on / the one moved /
 *                       the charger / the bloodier; other = its counterpart when there is one (the power's first
 *                       target, the effect's source, the mover, the enemy bloodied)
 *   allyHits / allyMisses  an ally of O hits / misses with ITS OWN attack   subject = the ally, other = its target
 *                       (so `triggeringId` = the target, `triggeringAllyId` = the ally) — distinct from `hit` with
 *                       who 'ally', where an ally hits O
 */

import type { ForcedMoveKind, StrikerFeature,
  AnswerRefund, AttackKind, Cell, Combatant, CombatantId, ConditionKind, Decision, DefenseKey, Duration, Effect, PendingDeathResponse, PowerDef, ReadyTrigger, SuspendedCommand, TriggerDef, TriggerWhen, WindowOption, WindowRollAnswer,
} from '../types.js';
import { Ctx, abilityMod, maxOfDice, rollDice } from './ctx.js';
import { chosenAgainst } from './groupChoice.js';
import { attackFactsOf } from './attackFacts.js';
import { triggerTargetPick } from './grantedMoves.js';
import { damageTypeChoiceHolds, skipCostlyPartialStart } from './leaderRules1105.js';
import { filterHolds1106, landLateInitiative, lateInitiativeBefore } from './leaderUses1106.js';
import { sortOrder } from './turns.js';
import { zoneEventsAnswer1206 } from './zoneEngine1206.js';
import { askOneAmongOwners, chooseRedirect, chosenRedirect, triggerAreaCells } from './itemRules1105.js';
import { ownerTotallyConcealedFrom } from './itemAim1106.js';
import { brainTakesDamageReroll, rerollBonusOf, rerollsDamage, type DamageRerollKeep } from './rerollWindow.js';
import { brainTakesDiceReroll, damageRerollAnswers, damageRerollSpecOf, damageRerollWindowAnswer, type DamageDie, type DamageRerollSpec } from './damageReroll.js';
import { dicePickOptions } from './damageDicePick.js';
import { checkRerollCanPass } from './checkReroll.js';
import { adjacent, chebyshev, distanceBetween, flanks, footprintCells, hasLineOfEffect } from '../geometry.js';
import { meleeLineOfEffect } from '../meleeLine.js';
import { checkAnswerOf, checkFilterOk, checkRerollOutcome, checkRollShown, expendsReady, noteCheckAnswer, spendExpends } from './checkWindow.js';
import { companionSpot, independentSentinel, actsDuringTurn } from '../companions.js';
import { summonDropResponseNeedsNoSeat } from './summonRules1212.js';
import { canTakeImmediate, canTakeOpportunityAction, canAct, forbids, has, immediateSpent, IMMEDIATE_SPENT, inBeastForm, whyCannotAct } from '../conditions.js';
import { applyEffects, isResolvingDeath, deathResponseBoundary, endCondition, endZone, endConjuration, nestedUseMode, fireDurationEvent } from './effects.js';
import { clockLinks } from '../durations.js';
import { usePowerNow, checkPowerUse, recordFrameOutcome, frameRunning, areaPlacementOptions, attackSwinging, isMakingDeathResponse, spendUseOf, refundUseOf, type SpentUse } from './attack.js';
import { opportunityAllowanceKey } from './opportunity.js';
import { dualWeaponArea, rangedBasicRefusal } from '../setup.js';
import { evalPredicate, seesCreature } from '../modifiers.js';
import { byCodePoint } from '../compare.js';
import { triggerBodyEmpty, notedTriggerBody, triggerBodyNotes } from '../dGrammar.js';
import { grantLive, handBackGrant, nextRollGrants, passGrant, rerollRiderBonus, spendGrant, sweepSpentGrants } from './grantedTriggers.js';
import { partialTriggerNotes } from '../oGrammarA.js';
import { chanceHolds } from './oGrammarAEngine.js';
import { moveHeadFilterOk } from './moveHeadFilters.js';
import { chanceSuspended, suspendChance } from './oGrammarCEngine.js';
import { seesCreatureFromAnyEye } from './conjurationSenses-1106.js';
import { rollRowAnswers, foldRowAnswer, type RowAnswerOutcome } from './oGrammarEEngine.js';
import { answerTableOf } from '../oGrammarE.js';
import { damageReactionPass } from './damageReaction1106.js';

/** The seat window a stage of the roll reveal opens (Update 1, Phase 1): the pass passes the numbers the
 *  banner shows; `fireTriggers` builds a Decision of that kind instead of a plain `reaction`. */
export type WindowSpec =
  | { kind: 'attackRoll'; natural: number; bonus: number; total: number }
  | { kind: 'attackHit'; side: 'defender' | 'attacker'; attackerId: CombatantId; targetId: CombatantId; natural: number; total: number; outcome: 'hit' | 'crit'; defense: number; damage: number; damageTypes: string[] };

type WindowDecision = Extract<Decision, { kind: 'reaction' | 'attackRoll' | 'attackHit' }>;

export interface TriggerPayload {
  when: TriggerWhen;
  /** 0.8.351 (O-GRAMMAR-C item 3): the power used is a magic item's (`filter.itemPower`). */
  itemPower?: boolean;
  /** 0.8.351 (O-LEADERS): the damage of a `takesDamage` event is an ongoing tick (`filter.notOngoing`). */
  ongoing?: boolean;
  /** 0.8.353 (O-LEADERS2): a `saveFailed` the subject's named power granted another creature (`filter.grantedSaveOf`). */
  grantedSaveOf?: string;
  subjectId: CombatantId;
  /** 0.8.331 (`creatureDrops`): the creature DIED (not only dropped to dying); `alreadyDown` — it had dropped before (a
   *  dying hero failing its last death save), so only "… dies" heads (`filter.died`) answer it. */
  died?: boolean;
  alreadyDown?: boolean;
  otherId?: CombatantId | null;
  attackId?: string;
  attackKind?: AttackKind | null;
  damageTypes?: string[];
  powerId?: string;
  powerName?: string;
  /** Targets of the triggering attack (for "does not include me"). */
  targetIds?: CombatantId[];
  usage?: 'atWill' | 'encounter' | 'daily' | null;
  weaponGroups?: string[];
  /** S4 (item.consumableUsage): the weapon the attack was made with, by name. */
  weaponName?: string;
  /** 0.8.330 (lane pn-wrong-auto-3): the magic enchantment that weapon carries (`WeaponInfo.enchantmentName`) — an item
   *  trigger's "with this weapon" names the enchantment's item (`filter.weaponName`), the weapon its base item. */
  weaponEnchantment?: string;
  weaponAttack?: boolean;
  /** 0.8.351 (B-HYB2): the swung weapon is a two-handed weapon (`WeaponInfo.twoHanded`) — `filter.weaponOneHanded`. */
  weaponTwoHanded?: boolean;
  ca?: boolean;
  isBasic?: 'melee' | 'ranged' | null;
  /** 0.8.342: the triggering attack is an opportunity attack (`filter.opportunity`). */
  opportunity?: boolean;
  /** 0.8.358 (Track G, G-j): the feature whose response the triggering attack is (`filter.attackVia`). */
  viaFeature?: string;
  /** 0.8.358 (Track G, G-j): the triggering attack was granted to its maker by this creature's power, of this class. */
  grantedBy?: CombatantId;
  grantClass?: string | null;
  /** 0.8.358 (Track G, G-j): a `grantsAttack` event — the creature granting the attack (the only owner it is fired to). */
  granterId?: CombatantId;
  /** 'interrupt' = before the triggering event resolves; 'reaction' = after. */
  phase: 'interrupt' | 'reaction';
  /** For movement triggers: previous position of the subject. */
  fromPos?: { x: number; y: number } | null;
  /** Suppress player decisions (already answered). */
  decided?: Set<string>;
  /** Pre-damage pass: only triggers that add extra damage to the hit. */
  onlyExtraDamage?: boolean;
  /** 0.8.330 (`PowerDef.eachTargetIfAllHit`): the features whose once-per-turn receipt this hit does not consult. */
  onceRelief?: string[];
  /** Post-damage pass: everything except extra-damage triggers. */
  skipExtraDamage?: boolean;
  /** Session E: did the triggering attack hit (afterAttack / markedEnemyAttacksOther)? */
  hit?: boolean;
  /** 0.8.318 (owed round, Cosmic Vengeance): the hit is a critical hit (`hit`, reaction pass) — the answer's
   *  `Predicate 'triggeringCrit'`. */
  crit?: boolean;
  /** Damage the triggering attack dealt (echoDamage). */
  damageDealt?: number;
  /** Coverage batch 3: the counterpart's hit points before the triggering hit's damage landed (the reaction pass of a
   *  hit) — what `filter.otherIs` judges "a bloodied enemy" by. Absent = the counterpart as it stands. */
  otherHpBefore?: number;
  /** 0.8.293: at the defender's hit window, the rolled damage ABOUT to land (before temp hit points and resistance)
   *  — read only by `filter.wouldDrop`; `damageDealt` stays the amount actually dealt, set after the intake. */
  wouldDeal?: number;
  /** Defense the triggering attack targets (defenseBonus 'attacked'). */
  vs?: DefenseKey | null;
  /** The save-ends effect the event is about (save prompts). */
  effectId?: string;
  /** Class of the triggering power, lowercase (filter.powerClass). */
  powerClass?: string | null;
  /** Interrupt-phase pass of an event that is also fired as a reaction: only immediate interrupts may answer. */
  onlyImmediateInterrupts?: boolean;
  /** A second attacked pass offers reactions without repeating free/no-action responders. */
  onlyImmediateReactions?: boolean;
  /** Stage one of the roll reveal: only triggers that reroll (or roll twice) answer a `missed` pass before judgement. */
  onlyRerolls?: boolean;
  /** The post-miss reaction passes: rerolls were already offered at stage one. */
  skipRerolls?: boolean;
  /** 0.8.348 (D-REROLL): the attacker's hit window — the base damage's dice as rolled and their average, for the brain's
   *  rule on a reroll that must keep the new roll (`brainTakesDamageReroll`). */
  damageRoll?: { rolled: number; average: number };
  /** 0.8.348 (D-REROLL): this hit's damage cannot be rerolled here — a critical hit (its dice are at their maximum) or an
   *  area / close attack's one shared roll — so a damage reroll is not offered. */
  noDamageReroll?: boolean;
  /** 0.8.351 (O-REROLL-B — Kulkor Persistence): this is the attack's last roll and nothing in the attack has hit. */
  missedEveryTarget?: boolean;
  /** 0.8.351 (O-REROLL-B): a failed skill check (`skillCheckFailed`) — its skill, its bonus and DC (whether a reroll can pass). */
  skill?: string;
  /** 0.8.353 (O-REROLL-D — Shield of Ill Fortune: "when any enemy rolls a natural 1 on an attack roll against you"): the
   *  attack roll's d20 on an `enemyMissesMe` event. */
  rollNatural?: number;
  /** Update 2 (Track G, G-e): on `afterAttack`, this roll is the first attack roll of the power's use. */
  firstRoll?: boolean;
  /** Update 2 (Track G, G-b): on a `strikerDamage` event, the feature whose extra damage the hit carried. */
  strikerFeature?: StrikerFeature;
  /** 0.8.353 (O-REROLL-D): on a `rerollLower` event, the reroll card's answer (what a `keepRerollUse` hands back). */
  rerolledBy?: { ownerId: CombatantId; label: string };
  checkRoll?: { bonus: number; dc: number;
    /** 0.8.353 (O-REROLL-D): the die as rolled and what the check was for — shown on a seat's failed-check window. */
    natural?: number; purpose?: string };
  /** 0.8.351 (O-REROLL-B): every owner's answer is made by the brain's rule — no seat window (a check rolled inside a command). */
  brainAnswers?: boolean;
  /** 0.8.351 (O-REROLL-B): the dice of this hit a damage reroll may roll again (a crit's extra dice only; the area's shared
   *  roll only where it was rolled) — whether a partial reroll has anything to do, and the brain's rule for it. */
  damageDice?: DamageDie[];
  /** 0.8.353 (O-REROLL-C): `damageDice` are an area's SHARED roll at a later target — only a per-target reroll answers. */
  sharedLater?: boolean;
  /** 0.8.330 (Heroic Effort): the failed-save window — only a trigger that ADDS to the roll answers, and only when what
   *  it adds reaches the number the save still needs (a +4 cannot turn a total of 4 into a save).
   *  Lane pn-damage-interrupts: a trigger that REROLLS the save answers when the new die could reach 10 (`saveRollBonus`
   *  is the save's own bonus), and one that makes the save SUCCEED always does (`answersFailedSave`). */
  addToRollNeeds?: number;
  /** 0.8.330: the failed save's own bonus (total − natural), for whether a reroll could reach 10. */
  saveRollBonus?: number;
  /** 0.8.330 (review fixes 2): the attack roll's stage one — what a bonus must add for the missed roll to hit (Infinity
   *  for a natural 1, which no bonus turns into a hit). A trigger that only ADDS to the roll answers when what it adds
   *  can reach it (`answersMissedRoll`); a reroll always may. */
  attackRollNeeds?: number;
  /** 0.8.330: the failed-save window of a DEATH saving throw — only a card that names the death saving throw answers
   *  (`filter.deathSave`); a general bonus or reroll (Heroic Effort) does not, the dying creature being unconscious. */
  deathSaveWindow?: boolean;
  /** 0.8.330: the failed-save reaction pass — the answering triggers were already offered in the window. */
  skipAddToRoll?: boolean;
  /** 0.8.330: the failed-save window's roll, carried onto the seat's window for the banner (`WindowDecisionBase.saveRoll`). */
  saveRoll?: { natural: number; total: number; against: string; death?: boolean };
  /** 0.8.330 (lane pn-damage-interrupts — Iron Warding, Strange Anatomy, Indomitable Resolve): the `takesDamage` pass
   *  made BEFORE the damage lands (phase 'interrupt'), where an immediate interrupt on "you take damage" answers. At an
   *  attack's hit it rides the defender's window (`pausable`); anywhere else the damage cannot wait, so an automatic
   *  owner takes it inline and a seat is not offered it (the note says why). */
  beforeDamage?: true | 'inline';
  /** The stage window this pass opens for seats (an `attackRoll` or `attackHit` decision). */
  window?: WindowSpec;
  /** The use can pause for a seat's window. A reroll window that cannot pause is not offered (a reroll
   *  after the fact changes nothing); a hit window that cannot pause opens as a plain reaction, as before. */
  pausable?: boolean;
  /** 0.8.348 D-RUNS (Ardent Action): the event closes its command (SpendActionPoint), so an
   *  automatic response whose effects ask the seat (a shift, a printed either/or) may open its window and leave it standing —
   *  nothing waits behind it. Without this the engine aimed the paragon path's shift itself and walked the hero away. */
  standsAlone?: boolean;
  /** 0.8.342 (round 2 — readied actions): a seat's Move fires this event and can wait for a readied action it sets off —
   *  the continuation of the move to park behind that action's attack (a step in the middle of the walk), or null when
   *  the walk is done and the attack parks on its own. Transient (a call-time hook, never stored). */
  readiedPark?: () => SuspendedCommand | null;
  /** 0.8.348 (D-SIGHT): an interrupt pass on a WALKED step (`walkSteps`), which cannot wait for a seat's window: an
   *  automatic owner (the brain's monsters, auto reactions) answers inline; a seat that would be asked is not offered the
   *  card, and the note says so (use it by hand). */
  noSeatWindow?: boolean;
  /** 0.8.353 (T-LOE2, plan decision 10): a move's own interrupt pass (walkSeatAsks.ts) — its windows say so (`walkPass`), a seat
   *  that let one go earlier in the move (`declinedSeats`) is not asked again unless it ticked "ask me again this move"
   *  (`askAgainSeats`). */
  walkPass?: boolean;
  declinedSeats?: CombatantId[];
  askAgainSeats?: CombatantId[];
  /** 0.8.351 (O-SIGHT-OA): which `moved` heads an INTERRUPT pass answers. A walk's pass before its first step (absent)
   *  answers the heads judged where the move began; the pass as the walk ENDS ('only') answers the heads judged where it
   *  ended (`filter.endAdjacent` / `endNotAdjacent`); a teleport, which has no steps, answers both as it arrives ('all').
   *  A reaction pass (after the move) is not narrowed. */
  moveEnd?: 'only' | 'all';
  /** 0.8.351 (O-CONJ-C): the square the subject's step goes INTO (a walk's leave pass), for `filter.stepAway`. */
  toPos?: { x: number; y: number } | null;
  /** 0.8.351 (O-CONJ-C): the pass is a teleport's DEPARTURE (fired before it leaves; `toPos` = where it would arrive). */
  teleportDeparture?: boolean;
  /** 0.8.353 (O-MOVE-HEADS item 2): a SHIFT step fired on the walk's step events (`enemyLeavesAdjacent`, `markedEnemyMoves`) —
   *  RC p.314: "Shifting, teleporting, and being pushed are all examples of moves" (engine/moveHeadFilters1106.ts decides
   *  which heads answer it). */
  shiftStep?: boolean;
  /** 0.8.331 (owed): `spendActionPoint` fired at the USE of the action the point bought — what it was used for. Absent =
   *  the spend itself. */
  apSpentOn?: 'attack' | 'power';
  /** S2b: the triggering power's keywords (`usedPower`, filter.keyword). */
  keywords?: string[];
  /** S2b: the condition that landed or was saved against (`conditionApplied`, `saveSucceeded`, `saveFailed`). */
  conditionKind?: ConditionKind | null;
  conditionKinds?: ConditionKind[];
  /** S2b: who caused the effect saved against (filter.causedByMe). */
  effectSourceId?: CombatantId | null;
  /** 0.8.353 (O-GRAMMAR-E item 8): the label of the effect that caused a `spentHealingSurge` / `grantedSave` — a trigger never answers
   *  an event its own response caused (Sanctified Touch's surge-on-save and save-on-surge would answer each other forever). */
  effectLabel?: string;
  /** S2b: the save was a death saving throw. */
  deathSave?: boolean;
  /** S2b: the mode of the completed move (`moved`, filter.moveMode). */
  moveMode?: 'walk' | 'shift' | 'run' | 'teleport' | 'charge' | null;
  /** 0.8.317: `moved` fired for a creature ANOTHER one moved (a power's "you teleport the target") — not the
   *  mover's own movement, so `filter.willingOnly` refuses it. Absent = the mover moved itself. */
  movedBy?: CombatantId | null;
  /** Update 2 (Track G): a `forcedMoved` event's kind (push, pull or slide). */
  forcedKind?: ForcedMoveKind;
  /** 0.8.317 (round 2): `moved` fired for FORCED movement (a push, pull, slide or drag) — movement by the rules, and
   *  never willing, whoever caused it (a hazard's push has no `movedBy`). */
  forced?: boolean;
  /** 0.8.317 (round 2, review): `moved` — the mover's own move taken with a move action (`filter.moveAction`). */
  moveAction?: boolean;
  /** 0.8.317 (round 2, review): `moved` — the attack whose swing moved the creature (a hit rider's push), while that
   *  attack is still resolving. A readied action it sets off waits for the swing to finish (`readiedTriggered`). */
  duringAttackId?: string;
  /** 0.8.317 (round 2, review): `movedThroughEnemy` — this is the step OUT of the enemy's square. */
  outOfEnemySquare?: boolean;
}

export interface TriggerOutcome {
  ownerId: CombatantId;
  trigger: TriggerDef;
  result: 'fired' | 'pending' | 'skipped';
  reduceDamage?: number;
  stopMovement?: boolean;
  cancelAttack?: boolean;
  turnHitToMiss?: boolean;
  extraDamage?: NonNullable<TriggerDef['then']['extraDamage']>;
  decisionId?: string;
  /** Appendix D #10: the attack is re-aimed at this creature. */
  redirectTo?: CombatantId;
  /** Appendix D #7: the attacker rerolls. */
  rerollAttack?: boolean;
  /** S1: the triggering damage is halved. */
  halveDamage?: boolean;
  /** 0.8.353 (O-GRAMMAR-E item 1): a rolled row's answer — double damage, a crit made a hit, a damage bonus on the attack. */
  rowAnswer?: RowAnswerOutcome;
  /** S1: the attacker rolls again and keeps the higher die. */
  rollTwice?: boolean;
  /** S1: riders that apply if the triggering attack ends as a miss. */
  onMiss?: Effect[];
  /** Schema 61: a bonus added to the owner's own missed roll before it is re-judged (Heroic Effort). */
  addToRoll?: number;
  /** 0.8.348 (D-REROLL): the attack-roll reroll's own bonus, added to the new roll only (`Effect rerollAttack.bonus`). */
  rerollBonus?: number;
  /** 0.8.351 (O-REROLL-A): a forced reroll's penalty on the attacker's new roll; a reroll that only confirms a crit. */
  rerollPenalty?: number;
  confirmCrit?: boolean;
  /** 0.8.353 (O-REROLL-C — Nimble Dodge): the forced reroll cannot score a critical hit. */
  rerollNoCrit?: boolean;
  /** 0.8.351 (O-REROLL-B — Unintended Feint): the new roll is made with combat advantage. */
  rerollCA?: boolean;
  /** 0.8.351 (O-REROLL-B — Serpent's Resilience): a healing surge for the owner after an unconfirmed crit. */
  confirmSurge?: boolean;
  /** 0.8.351 (O-REROLL-B): the failed skill check is rolled again (`engine/checkReroll.ts`). */
  /** 0.8.353 (O-REROLL-D — Imminent Luck): the reroll card's use is handed back. */
  keepRerollUse?: boolean;
  rerollCheck?: { keep: 'second' | 'higher'; bonus?: number; /** 0.8.353 (O-REROLL-D): best of N d20s, dazed on doubles. */ rolls?: number; dazedOnDoubles?: boolean };
  /** 0.8.348 (D-REROLL): the hit's base damage dice are rolled again before they land (`Effect rerollDamage`). */
  rerollDamage?: DamageRerollKeep;
  /** 0.8.351 (O-REROLL-B): the whole damage-reroll effect — which dice, the price (`engine/damageReroll.ts`). */
  rerollDamageSpec?: DamageRerollSpec;
  /** 0.8.353 (O-REROLL-C): the dice the seat picked (`React.dice`, one of the window's `rerollPick`). */
  rerollDamagePick?: number[];
  /** 0.8.330 (lane pn-damage-interrupts): the failed saving throw is rolled again, with this bonus (Tymora's Luck). */
  rerollSave?: { bonus: number };
  /** 0.8.330: the failed saving throw succeeds instead (Body over Mind); `as20` — it counts as a natural 20 (Hope
   *  Beyond Death's death saving throw). */
  autoSave?: { as20?: boolean };
  /** 0.8.317 (E1): the seat is placing its area response (`Decision 'areaAnchor'` with `pendingUse`) — the use runs
   *  when that window is answered, and the flow the trigger answered waits for it. */
  anchorDecisionId?: string;
  /** 0.8.330 (review fixes 2): an answer to a roll (a bonus, a reroll, a success) that did nothing else — what it cost,
   *  so the roll's settlement can hand it back when it changed nothing (`handBackRollAnswer`). */
  refund?: AnswerRefund;
}

/** 0.8.330 (review fixes 2): which part an answer plays in a failed SAVING throw's settlement (turns.ts `settleSave`). */
export function savePartOf(o: TriggerOutcome): 'add' | 'reroll' | 'succeed' | null {
  return o.autoSave ? 'succeed' : o.rerollSave ? 'reroll' : o.addToRoll ? 'add' : null;
}

/** 0.8.330 (review fixes 2): hand back an answer to a roll that changed nothing — its card's use, the action it paid,
 *  its fired-record — and say why. An answer whose other effects landed carries no refund and keeps its cost. */
export function handBackRollAnswer(ctx: Ctx, ownerId: CombatantId, r: AnswerRefund | undefined, why: string): void {
  const owner = ctx.maybe(ownerId);
  if (!owner || !r) return;
  refundAnsweredResponse(ctx, owner, r);
  ctx.note(`${r.label}: not needed — ${why}; it is not spent`, 'info');
}

interface Candidate { owner: Combatant; trigger: TriggerDef; power: PowerDef | null; key: string }

function allTriggers(c: Combatant): Array<{ trigger: TriggerDef; power: PowerDef | null }> {
  const out: Array<{ trigger: TriggerDef; power: PowerDef | null }> = [];
  for (const t of c.passives.triggers) out.push({ trigger: t, power: null });
  // 0.8.330: a card drawing on a shared pool (Channel Divinity) answers only while the pool can pay — its own card is
  // never marked expended by a sibling's draw, so it had fired for nothing after the pool ran dry.
  // 0.8.330 (review fixes 2): one power offered several ways (`variantGroup` — the "(Poison)" twin, a daily's larger area,
  // a runic card's two runes) is spent as one: while any member is expended no member answers, as `checkPowerUse` and
  // the view already held. A triggered twin had answered again after its sibling's use.
  for (const p of c.powers) if (p.def.trigger && !p.expended && !poolDry(c, p.def) && !variantSpent(c, p.def)) out.push({ trigger: withFeatureHeads(c, p.def.trigger), power: p.def });
  // S1: triggers granted by an effect for a while (the elixirs' encounter interrupt).
  // 0.8.351 (O-REROLL-A): a spent grant answers nothing more (its condition ends at the next sweep).
  for (const inst of c.conditions) if (inst.data?.trigger && grantLive(inst)) out.push({ trigger: inst.data.trigger, power: null });
  return out;
}

/** 0.8.353 (O-REROLL-C — Dawn Hunter Training: "You can use your elven accuracy racial power to reroll a damage roll instead
 *  of an attack roll. You must reroll all the dice. Use the higher of the two results."): the owner's elven accuracy card
 *  gains a second head — its own hit, the whole damage roll again, the higher kept — spent as the same card. */
function withFeatureHeads(c: Combatant, t: TriggerDef): TriggerDef {
  if (!c.passives.features?.includes('dawnHunterTraining') || !/^elven accuracy\b/i.test(t.label)) return t;
  if ((t.also ?? []).some(h => h.when === 'hit')) return t;
  return { ...t, also: [...(t.also ?? []), { when: 'hit', who: 'self', then: { effects: [{ kind: 'rerollDamage', keep: 'higher' }] } }] };
}

/** 0.8.330 (review fixes 2): is another card of this one's `variantGroup` expended? */
function variantSpent(c: Combatant, def: PowerDef): boolean {
  // Update 2 (W1-MAGE): …or is it the spell NOT prepared from its spellbook slot today (engine/groupChoice.ts)?
  return !!def.variantGroup && (c.powers.some(o => o.def.id !== def.id && o.expended && o.def.variantGroup === def.variantGroup) || !!chosenAgainst(c, def));
}

/** 0.8.330 (review fixes 2): can the candidate still be paid for once the owner's earlier answers in the same pass have
 *  fired? Two of one owner's immediates on one event both fired (two immediates, the effect twice, both spent), and a
 *  variant twin fired beside the card it is a twin of. */
function stillPayable(ctx: Ctx, owner: Combatant, trigger: TriggerDef, power: PowerDef | null, p: TriggerPayload): boolean {
  if (power) {
    const inst = owner.powers.find(x => x.def.id === power.id);
    if (!inst || inst.expended || poolDry(owner, power) || variantSpent(owner, power)) return false;
  }
  return canPay(ctx, owner, trigger, p).ok;
}

/**
 * 0.8.359 (Badge of the Berserker): a standing feature whose whole answer to "when you charge" is that the
 * charge's movement does not provoke. The `charged` event fires after the charge's attack, when the movement is over —
 * so this shape is never fired (it had left the REST of the turn's movement quiet, and the charge's own loud); the
 * mover's charge reads it before its first step instead (`quietChargeBy`, `chargeQuietSource` in movement.ts).
 */
export function isQuietChargeTrigger(t: TriggerDef): boolean {
  if (t.when !== 'charged' || (t.who && t.who !== 'self') || !t.auto || (t.actionCost && t.actionCost !== 'none')) return false;
  const effects = t.then?.effects ?? [];
  return effects.length > 0 && effects.every(e => e.kind === 'noProvoke' && e.scope === 'move' && !e.from);
}

/** The label of the standing feature that makes `owner`'s charge at `targetId` move without provoking, its filter
 *  judged for that charge ("your oath of enmity target"); null when the charger holds none. */
export function quietChargeBy(ctx: Ctx, owner: Combatant, targetId: CombatantId | null): string | null {
  const p: TriggerPayload = { when: 'charged', subjectId: owner.id, otherId: targetId, moveMode: 'charge', phase: 'reaction' };
  for (const { trigger: card } of allTriggers(owner)) {
    const key = `${card.feature ?? card.label}`;
    const head = triggerHeads(card).find(h => isQuietChargeTrigger(h) && matches(ctx, owner, h, p) && filterOk(ctx, owner, h, p, key));
    if (head) return card.label;
  }
  return null;
}

/**
 * 0.8.359 (Overwhelming Impact: "Whenever you use a hammer to hit an enemy with a melee attack, and that
 * attack would slow the enemy, you can instead daze the enemy for the same duration"): a standing feature whose whole
 * answer to "my attack lays <condition>" is to lay another in its place. "Would … instead" is settled BEFORE the
 * condition lands (`conditionSwapBy`, read by `addCondition`); the trigger is never fired after it.
 */
export function isConditionSwapTrigger(t: TriggerDef): boolean {
  if (t.when !== 'conditionApplied' || !t.filter?.causedByMe || !t.filter.condition?.length) return false;
  const effects = t.then?.effects ?? [];
  return effects.length === 1 && effects[0].kind === 'swapCondition';
}

/** The condition `sourceId`'s attack lays on `target` in place of `kind`, by a standing feature of the attacker's whose
 *  head this attack answers (its weapon, its range — the attack's own facts); null when it lays `kind` as printed. */
export function conditionSwapBy(ctx: Ctx, target: Combatant, kind: ConditionKind, sourceId: CombatantId, attackId: string): { to: ConditionKind; label: string } | null {
  const owner = ctx.maybe(sourceId);
  if (!owner || owner.status.dead || owner.status.removed) return null;
  const p = withAttackFacts(ctx, { when: 'conditionApplied', subjectId: target.id, otherId: owner.id, conditionKind: kind, effectSourceId: owner.id, attackId, phase: 'reaction' });
  for (const { trigger: card } of allTriggers(owner)) {
    const key = `${card.feature ?? card.label}`;
    const head = triggerHeads(card).find(h => isConditionSwapTrigger(h) && matches(ctx, owner, h, p) && filterOk(ctx, owner, h, p, key));
    const e = head?.then.effects?.[0];
    if (e && e.kind === 'swapCondition' && e.to !== kind) return { to: e.to, label: card.label };
  }
  return null;
}

/** 0.8.330 (lane pn-wrong-auto-3): the budget words of a trigger's filter — they hold for the card, whichever head answers. */
const BUDGET_KEYS = ['oncePerTurn', 'oncePerRound', 'oncePerEncounter', 'oncePerAnyTurn', 'oncePerAttack', 'usesPerEncounter', 'oncePerGrant'] as const;

/** 0.8.330 (lane pn-wrong-auto-3): every head a trigger answers (`TriggerDef.also`) — the card itself, then each further
 *  head as the same card with that head's event, side and filter (and the card's budget words). One card: the label,
 *  feature key, cost and response are the card's, so a use through any head is a use of the card. */
export function triggerHeads(t: TriggerDef): TriggerDef[] {
  if (!t.also?.length) return [t];
  const budget: NonNullable<TriggerDef['filter']> = {};
  for (const k of BUDGET_KEYS) if (t.filter?.[k] !== undefined) (budget as Record<string, unknown>)[k] = t.filter[k];
  const { also, alsoWhen: _a, who: _w, filter: _f, ...card } = t;
  void _a; void _w; void _f;
  return [t, ...also.map(h => {
    const filter = { ...(h.filter ?? {}), ...budget };
    const head = { ...card, when: h.when, ...(h.alsoWhen ? { alsoWhen: h.alsoWhen } : {}), ...(h.who ? { who: h.who } : {}), ...(Object.keys(filter).length ? { filter } : {}), ...(h.then ? { then: h.then } : {}) } as TriggerDef;
    // 0.8.353 (O-REROLL-C): a head with its own answer does not inherit the card's interrupt effect (Elven Accuracy's reroll).
    if (h.then) delete head.interruptEffect;
    return head;
  })];
}

function poolDry(c: Combatant, def: PowerDef): boolean {
  return def.usage.kind === 'encounter' && !!def.usage.pool && (c.usage.pools?.[def.usage.pool] ?? 0) < (def.poolCost ?? 1);
}

function sideOf(ctx: Ctx, a: Combatant, b: Combatant | null): 'self' | 'ally' | 'enemy' {
  if (!b || a.id === b.id) return 'self';
  return a.side === b.side ? 'ally' : 'enemy';
}

/** Does the trigger's `when`/`who` match this payload for owner O? */
function matches(ctx: Ctx, owner: Combatant, t: TriggerDef, p: TriggerPayload): boolean {
  // 0.8.322: a trigger may answer a second event (`alsoWhen` — an interrupt's "hits or misses you" is the hit stage
  // AND the miss); the payload's own event decides the shape below.
  if (t.when !== p.when && t.alsoWhen !== p.when && !dropEventAnswers(t.when, p.when)) return false;
  const subject = ctx.maybe(p.subjectId);
  const other = ctx.maybe(p.otherId);
  if (!subject) return false;
  const who = t.who;
  switch (p.when) {
    case 'hit': case 'missed': case 'crit': case 'afterAttack': case 'madeAttackRoll': {
      // Default: O is the attacker. who 'enemy'/'ally': O is the TARGET and
      // the attacker is an enemy/ally.
      // 0.8.330 (Adept's Insight): "You or an ally in the burst makes an attack roll" — the owner's roll or an ally's.
      if (p.when === 'madeAttackRoll' && t.filter?.rollBy === 'selfOrAlly') return subject.side === owner.side;
      // 0.8.349 (D-ITEMS — Symbol of Victory): "when you or an ally within 5 squares of you scores a critical hit".
      if (p.when === 'crit' && t.filter?.rollBy === 'selfOrAlly') return subject.side === owner.side;
      // 0.8.351 (O-REROLL-B — Favored Fortune: "You or an ally within 5 squares of you makes a damage roll"): the owner's
      // hit or an ally's — answered in that attacker's own hit window (the damage reroll's).
      if (p.when === 'hit' && t.filter?.rollBy === 'selfOrAlly') return subject.side === owner.side;
      // 0.8.353 (O-REROLL-C): "the ally with whom you flank the enemy" (Brutal Tactics) — an ally's hit only, the ally
      // flanking its target with the owner; "when the target is hit by an attack, the attacker rerolls …" (Inescapable
      // Fate) — anyone's hit (the target is bound by the trigger's own filter).
      if (p.when === 'hit' && t.filter?.rollBy === 'ally') return subject.id !== owner.id && subject.side === owner.side && (!t.filter.flanksWithOwner || (!!other && flanks(owner, subject, other)));
      if (p.when === 'hit' && t.filter?.rollBy === 'anyone') return true;
      // 0.8.351 (O-REROLL-B — Elven Beast Mastery): the owner's companion's own roll answers the owner's reroll card too.
      if ((p.when === 'madeAttackRoll' || p.when === 'missed') && (t.filter?.rollByCompanion || (owner.passives?.features?.includes('elvenBeastMastery') && /^elven accuracy\b/i.test(t.label)))
        && subject.id !== owner.id && subject.ownerId === owner.id && !!subject.companion) return true;
      // 0.8.353 (O-FLIGHT-C — the any-attack moment, Orb of Indisputable Gravity): any creature's hit on any creature.
      if (p.when === 'hit' && t.filter?.anyAttack) return !!other;
      if (!who || who === 'self') return subject.id === owner.id;
      if (who === 'any') return subject.id === owner.id || other?.id === owner.id;
      if (other?.id !== owner.id) return false;
      return sideOf(ctx, owner, subject) === who;
    }
    case 'attacked': case 'targetedByRanged': {
      // O is the one attacked; `who` describes the attacker.
      if (subject.id !== owner.id) return false;
      if (!who || who === 'self' || who === 'any') return true;
      return !!other && sideOf(ctx, owner, other) === who;
    }
    case 'takesDamage': case 'bloodied': case 'firstBloodied': case 'drops': case 'saveEndsApplied':
    case 'startOfTurn': case 'endOfTurn': {
      if (!who || who === 'self') return subject.id === owner.id;
      if (who === 'any') return true;
      return sideOf(ctx, owner, subject) === who && subject.id !== owner.id;
    }
    case 'enemyMissesMe': return other?.id === owner.id && subject.side !== owner.side;
    // 0.8.358 (Track G, G-j): the granter's own event — nobody else's triggers answer it.
    case 'grantsAttack': return p.granterId === owner.id && subject.id !== owner.id;
    // 0.8.331: every drop fires ONE event (`creatureDrops`); the side a trigger names is relative to its owner — a monster's
    // "when an ally drops" had never fired (the old events were named by the party's side), nor a hero's on a hero falling dying.
    case 'creatureDrops': {
      // 0.8.348 (D-GRAMMAR item 6): a `drops` head answers the one drop event too — its OWN drop ("when you drop to 0 hit
      // points") for a hero (a monster's own is its death response, made before its death: `fireMonsterDeathBurst`), and
      // another creature's ("when the target drops to 0 hit points", bound by `onlySubject`) for any owner. The hero's own
      // drop with a source still fires `drops` first; `firstAnswerToDrop` keeps it to one answer.
      if (t.when === 'drops') {
        if (!who || who === 'self') return subject.id === owner.id && owner.kind !== 'monster';
        if (subject.id === owner.id) return false;
        return who === 'any' || sideOf(ctx, owner, subject) === who;
      }
      if (subject.id === owner.id) return false;
      const side = t.when === 'allyDrops' ? 'ally' : t.when === 'enemyDrops' ? 'enemy' : who;
      return side === 'ally' ? subject.side === owner.side : side === 'enemy' ? subject.side !== owner.side : true;
    }
    case 'allyHit': case 'allyAttacked': case 'allyDrops': return subject.id !== owner.id && subject.side === owner.side;
    case 'enemyDrops': return subject.side !== owner.side;
    case 'selfKills': {
      // 0.8.348 (D-GRAMMAR item 4): the victim is on the killer's own side — only "a creature" heads answer it.
      if (other && other.side === subject.side && !t.filter?.killAnySide) return false;
      if (!who || who === 'self') return subject.id === owner.id;
      if (who === 'any') return true;
      return sideOf(ctx, owner, subject) === who && subject.id !== owner.id;
    }
    // Schema 61: the owner's own crossing of an enemy's square (Thunder Hooves Rage).
    case 'movedThroughEnemy': return subject.id === owner.id;
    case 'allyUsesPower': return subject.id !== owner.id && subject.side === owner.side;
    // 0.8.340 (Battle Inspiration): the healer's own event — the subject is the owner, the other the ally healed.
    case 'healedAlly': return subject.id === owner.id;
    // 0.8.351 (O-GRAMMAR-B item 6): the healer's own successful Heal check to stabilize (River of Life Gloves).
    case 'stabilizedCreature': return subject.id === owner.id;
    case 'markedEnemyShifts': case 'markedEnemyMoves': case 'markedEnemyAttacksOther':
      return subject.marks.markedBy === owner.id && subject.side !== owner.side;
    // 0.8.307: subject = the attacker; the owner must not be among what it swung at (the whole point of the
    // printed sentence). `who` names the attacker's side relative to the owner, 'enemy' by default.
    case 'enemyAttacksOther':
      if (subject.id === owner.id || (p.targetIds ?? []).includes(owner.id)) return false;
      return sideOf(ctx, owner, subject) === (who && who !== 'self' ? who : 'enemy');
    // 0.8.317 (round 2): subject = the attacker, whoever it swung at (the owner included).
    case 'attackMade':
      // 0.8.318 (Specter of Doubt): `who: 'self'` is the HOLDER's own attack — a save-ends effect granted to the
      // creature that attacks ("whenever the primary target makes an attack, it takes 10 psychic damage").
      if (who === 'self') return subject.id === owner.id;
      if (subject.id === owner.id) return false;
      return who === 'any' || sideOf(ctx, owner, subject) === (who ?? 'enemy');
    case 'enemyMovesAdjacent': case 'enemyEndsAdjacent': case 'enemyStandsAdjacent':
      // 0.8.351 (O-CONJ-C): "enters a square within N squares of" (Lolth, Id Fiend) — the landing within N.
      if (p.when === 'enemyMovesAdjacent' && t.filter?.enterWithin != null) return subject.side !== owner.side && distanceBetween(subject, owner) <= t.filter.enterWithin;
      // 0.8.353 (O-MOVE-HEADS — Nightmare Beast Spawn): "enters a square within the spawn's reach".
      // 0.8.353 (Pennel: "enters a square adjacent to telicanthus"): adjacent to the named ally, not to the owner.
      if (p.when === 'enemyMovesAdjacent' && t.filter?.nearNamedAlly) return subject.side !== owner.side;
      if (p.when === 'enemyMovesAdjacent' && t.filter?.enterWithinReach) return subject.side !== owner.side && distanceBetween(subject, owner) <= Math.max(1, owner.reach);
      return subject.side !== owner.side && adjacent(subject, owner);
    case 'enemyLeavesAdjacent': case 'enemyShiftsFrom': {
      if (subject.side === owner.side) return false;
      if (!p.fromPos) return false;
      // 0.8.353 (O-MOVE-HEADS): "leaves a square within N squares of", "an enemy within N squares of X shifts" (`leaveWithin`;
      // 0 = a square of the owner's own space), "leaves the rotting earth aura" (`leavesAura`).
      const wasAdjacent = distanceFromCell(owner, p.fromPos, subject.sizeCells) <= (t.filter?.leaveWithin ?? t.filter?.leavesAura ?? 1);
      return wasAdjacent;
    }
    case 'entersAura': case 'entersZone': case 'enemyMovesWithinAura': return other?.id === owner.id && subject.side !== owner.side;
    // 0.8.348 D-RUNS: fired once per creature joining a fresh fight (turns.ts beginCombat) — the holder's own.
    // 0.8.351 (O-LEADERS): a "roll twice" answer to the initiative roll is made where the roll is (turns.ts rollInitiative).
    case 'startOfEncounter': return subject.id === owner.id && !((t.then.effects ?? []).length > 0 && (t.then.effects ?? []).every(e => e.kind === 'rollTwice'));
    // Session E: bard virtues — subject = the ally (missed / the one who bloodied).
    case 'allyMissed': case 'allyBloodiesEnemy': return subject.id !== owner.id && subject.side === owner.side;
    // A voluntary move completed / a door opened: subject = the mover/opener; `who` scopes it.
    case 'moved': case 'doorOpened': {
      if (!who || who === 'self') return subject.id === owner.id;
      if (who === 'any') return true;
      return sideOf(ctx, owner, subject) === who && subject.id !== owner.id;
    }
    // S2b: the subject's own event, scoped by `who` (the owner by default; "an ally who can see you spends an
    // action point", "an enemy fails a saving throw", "a creature within 10 squares of you spends an action point").
    case 'spendActionPoint': case 'usedPower': case 'usedSecondWind': case 'saveSucceeded': case 'saveFailed': case 'skillCheckFailed': case 'rerollLower':
    case 'conditionApplied': case 'forcedMoved': case 'movesCreature': case 'strikerDamage': case 'charged': case 'bloodiesEnemy': case 'spentHealingSurge': case 'missedAll':
    case 'hitOnlyOne': case 'grantedSave': {
      if ((p.when === 'spentHealingSurge' || p.when === 'grantedSave') && p.effectLabel && p.effectLabel === t.label) return false;
      if (!who || who === 'self') return subject.id === owner.id;
      if (who === 'any') return true;
      return sideOf(ctx, owner, subject) === who && subject.id !== owner.id;
    }
    // S2b: an ally's own attack hit / missed (subject = the ally attacker, other = its target).
    case 'allyHits': case 'allyMisses': return subject.id !== owner.id && subject.side === owner.side;
    // S6 (condition.markMulti): the subject marked an enemy (subject = the marker, other = the marked).
    case 'markedEnemy': {
      if (!who || who === 'self') return subject.id === owner.id;
      if (who === 'any') return true;
      return sideOf(ctx, owner, subject) === who && subject.id !== owner.id;
    }
    // 0.8.318 (Combat Agility): not fired here — the opportunity-attack window offers such a card
    // (`provokeResponses`); were it fired, the provoking creature is the subject and must be the owner's enemy.
    case 'enemyProvokes': return subject.side !== owner.side;
  }
}

/** 0.8.317 (round 2, review): the creature as it stood on `at` (the square a finished move began in), for the
 *  positional filters a move's head prints. */
function atSquare(ctx: Ctx, c: Combatant, at: { x: number; y: number }): Combatant {
  const elev = ctx.s.battlefield.elevation?.[`${at.x},${at.y}`];
  return { ...c, pos: { x: at.x, y: at.y, elev: elev ?? c.pos.elev } };
}

function distanceFromCell(c: Combatant, cell: { x: number; y: number }, size: number): number {
  let best = Infinity;
  for (let dy = 0; dy < c.sizeCells; dy++) for (let dx = 0; dx < c.sizeCells; dx++) {
    for (let sy = 0; sy < size; sy++) for (let sx = 0; sx < size; sx++) {
      const d = Math.max(Math.abs(c.pos.x + dx - (cell.x + sx)), Math.abs(c.pos.y + dy - (cell.y + sy)));
      if (d < best) best = d;
    }
  }
  return best;
}

/**
 * 0.8.317 (E1 fix round): the creature that ACTED in an event — whose own turn "… on its turn" is about. An attack
 * event's actor is the attacker: the subject when the event is fired from the attacker's side (`hit`, `missed`,
 * `afterAttack`, `enemyAttacksOther`, …), the counterpart when it is fired from the target's (`attacked`,
 * `targetedByRanged`, `allyHit`, `allyAttacked`, `allyMissed`). A move's actor is the mover, and only when it moved
 * itself: a forced move (a push, a pull, a slide, a drag) or a move another creature's power made has no actor whose
 * turn could make it "its" move — null.
 */
export function eventActorId(p: TriggerPayload): CombatantId | null {
  switch (p.when) {
    case 'attacked': case 'targetedByRanged': case 'allyHit': case 'allyAttacked': case 'allyMissed':
      return p.otherId ?? null;
    case 'forcedMoved':
      return null;
    case 'moved': case 'enemyMovesAdjacent': case 'enemyLeavesAdjacent': case 'enemyShiftsFrom': case 'enemyEndsAdjacent':
    case 'enemyStandsAdjacent': case 'markedEnemyShifts': case 'markedEnemyMoves': case 'entersAura': case 'entersZone':
    case 'enemyMovesWithinAura': case 'movedThroughEnemy': {
      // `forced` rides the payload once every forced move fires `moved` (lane E2's field); read without it here.
      const forced = (p as TriggerPayload & { forced?: boolean }).forced === true;
      if (forced || (p.movedBy && p.movedBy !== p.subjectId)) return null;
      return p.subjectId;
    }
    default:
      return p.subjectId;
  }
}

function filterOk(ctx: Ctx, owner: Combatant, t: TriggerDef, p: TriggerPayload, key: string): boolean {
  const f = t.filter;
  // 0.8.353 (O-LEADERS2): a granted save's failure, an ongoing tick, the highest initiative, after the owner's first turn.
  if (!filterHolds1106(ctx, owner, t, p)) return false;
  const subject = ctx.c(p.subjectId);
  const other = ctx.maybe(p.otherId);
  // 0.8.331 (owed): an action point's PURPOSE. The spend itself answers only the heads that name none ("to take an extra
  // action"); the use of the action it bought answers "to make an attack" / "to use a power" — a power use answers
  // "a power", an attack use both.
  if (p.when === 'spendActionPoint' && !!f?.apSpentOn !== !!p.apSpentOn) return false;
  if (p.when === 'spendActionPoint' && f?.apSpentOn === 'attack' && p.apSpentOn !== 'attack') return false;
  // 0.8.331: "… and the attack hits" — the event's attack is the one the owner's action point bought.
  // 0.8.341 (Martial Vigor): …or the one the event's own attacker bought ("any ally that hits … with an attack gained from
  // an action point" — the ally's point, not the owner's).
  if (f?.apAttack && !(p.attackId && (owner.history.apAttackId === p.attackId || subject.history.apAttackId === p.attackId))) return false;

  // 0.8.331: a creature that had already dropped (a dying hero's death) answers only a "… dies" head; "… dies" waits for the death.
  if (p.when === 'creatureDrops' && ((p.alreadyDown && !f?.died) || (f?.died && !p.died))) return false;
  // 0.8.351 (O-SIGHT-OA): an interrupt on a move judged where it ENDED answers the pass as the move ends, not the one
  // before its first step (`moveEnd`); a head judged where the move began answers only the first.
  if (p.when === 'moved' && p.phase === 'interrupt' && p.moveEnd !== 'all' && !!(f?.endAdjacent || f?.endNotAdjacent) !== (p.moveEnd === 'only')) return false;
  // 0.8.351 (O-CONJ-C): a step's direction, flanking, a teleport's departure (engine/moveHeadFilters.ts).
  if (!moveHeadFilterOk(ctx, owner, t, p, subject)) return false;
  // 0.8.353 (O-REROLL-D — Fading Sneak): an answer that expends another power is not offered while none is left.
  if (!expendsReady(owner, t)) return false;
  if (f) {
    if (f.phase && f.phase !== p.phase) return false;
    // 0.8.317 (E1): "… on its turn" — the creature the head names acts on its OWN turn: the mover of a move event, the
    // attacker of an attack event (the subject of some events, the counterpart of others), and never on the owner's.
    // E1 fix round: the turn is checked against the creature that ACTED (`eventActorId`) — the counterpart of a move
    // is the creature that pushed it, and of an attack its first target, and neither of them moving or attacking.
    if (f.subjectTurn) {
      const turn = ctx.turnId();
      const actorId = eventActorId(p);
      if (!turn || !actorId || turn === owner.id || turn !== actorId) return false;
    }
    // S6: a trigger granted about ONE creature ("If the target moves…") fires for that creature's event only.
    if (f.subjectId && p.subjectId !== f.subjectId) return false;
    // 0.8.318 (owed round, Harmonious Thunder): a link answers only while both of its creatures are still standing —
    // the damage that drops one of them ends the link, and answers nothing.
    if (f.standingIds && !f.standingIds.every(id => { const c = ctx.maybe(id); return !!c && !c.status.dead && !c.status.removed && c.hp > 0; })) return false;
    // pass69 (the future-conditional subject): the event's counterpart must be the creature the granting power
    // targeted ("the next ally who hits IT"), and the hit must have dealt damage when the card says so.
    if (f.otherId && p.otherId !== f.otherId) return false;
    // Coverage batch 3b: "whenever THE TARGET hits you" / "an enemy OTHER THAN THE TARGET hits you" — the creature that
    // acted (the attacker, on either side of the payload) is, or is not, the granting power's target.
    if (f.actorId || f.notActorId) {
      const actorId = eventActorId(p);
      if (f.actorId && actorId !== f.actorId) return false;
      if (f.notActorId && actorId === f.notActorId) return false;
    }
    // Coverage batch 3: "when you hit a bloodied / an undead / a prone enemy" — the counterpart as the predicate's
    // target (a hit's as it stood before the hit's damage), the owner as the actor. Not applying, or manual, refuses.
    // Coverage batch 3b: when the payload's `other` is the owner itself (an enemy's hit, miss or attack on the owner), the
    // counterpart is the subject — the attacker ("when a bloodied enemy hits you").
    if (f.otherIs) {
      const counterpart = other && other.id !== owner.id ? other : subject.id !== owner.id ? subject : null;
      if (!counterpart) return false;
      const judged = counterpart === other && p.otherHpBefore != null ? { ...other, hp: p.otherHpBefore } : counterpart;
      const r = evalPredicate(f.otherIs, { state: ctx.s, terrain: ctx.terrain(), attacker: owner, target: judged, power: null, attackKind: p.attackKind ?? null, weapon: null, charging: false, isOpportunityAttack: false, ca: !!p.ca, flanking: false });
      if (r.applies !== true) return false;
    }
    // Coverage batch 3: "… while your other hand holds no weapon or shield" — the owner's own state at the event.
    if (f.ownerIs) {
      const r = evalPredicate(f.ownerIs, { state: ctx.s, terrain: ctx.terrain(), attacker: owner, target: other ?? null, power: null, attackKind: p.attackKind ?? null, weapon: owner.weapon ?? null, charging: false, isOpportunityAttack: false, ca: !!p.ca, flanking: false });
      if (r.applies !== true) return false;
    }
    if (f.dealtDamage && !((p.damageDealt ?? 0) > 0)) return false;
    // Update 2 (Track G, G-d): "… and deal no damage to it", "… and you wouldn't otherwise still deal damage on the miss" —
    // the miss's own event says what its damage came to; an event that does not say fails the filter.
    if (f.noMissDamage && p.damageDealt !== 0) return false;
    // Update 2 (Track G, G-f): "whenever you take 20 or more damage from a single attack" — what this packet took.
    if (f.damageAtLeast != null && !((p.damageDealt ?? 0) >= f.damageAtLeast)) return false;
    // Coverage batch 2: "takes damage FROM AN ATTACK" — the damage packet carries the attack's id.
    if (f.fromAttack && !p.attackId) return false;
    // Coverage batch 2: "you or one of your allies attacks it" — the attacker is on the clock owner's side.
    if (f.counterpartSideOf) {
      const side = ctx.maybe(f.counterpartSideOf)?.side;
      if (!other || !side || other.side !== side) return false;
    }
    if (f.attackKind && (!p.attackKind || !f.attackKind.includes(p.attackKind))) return false;
    // Coverage batch 3b: "with an attack against your Will" — the defense the attack targets.
    if (f.vs && (!p.vs || !f.vs.includes(p.vs))) return false;
    // 0.8.318 (Clever Control): "whenever you target two or more creatures" — the use's own target list.
    if (f.minTargets != null && (p.targetIds?.length ?? 0) < f.minTargets) return false;
    if (f.damageType && !(p.damageTypes ?? []).some(d => f.damageType!.includes(d))) return false;
    // 0.8.351 (O-LEADERS, Elemental Breach): "damage of the type you chose" — the owner's own choice for the feature.
    if (f.damageTypeChoice && !damageTypeChoiceHolds(owner, f, p.damageTypes)) return false;
    // The creature a range/adjacency filter measures to: the attacker for the
    // ally-hit/attacked events (Mind Spike's "marked enemy adjacent to you",
    // Aegis of Shielding's "within 10 squares"), the ally for allyMissed
    // (Virtue of Cunning's "ally within 5 squares"), else the counterpart.
    // 0.8.351 (T-WARLORD-B, Fearless Rescue): "An ENEMY WITHIN 5 SQUARES OF YOU reduces an ally to 0 hit points" — the
    // positional words sit on the drop's CAUSE (`rangeTo: 'cause'`); a drop with no recorded cause answers nothing.
    if (f.rangeTo === 'cause' && (!other || other.id === subject.id)) return false;
    if (f.causeIsEnemy && (!other || other.side === owner.side)) return false;
    // 0.8.351 (O-LEADERS, Battle Rapture): an ally's damage, not the owner's; and no ongoing tick.
    if (f.causeIsAlly && (!other || other.id === owner.id || other.side !== owner.side)) return false;
    if (f.notOngoing && p.ongoing) return false;
    const measured = f.rangeTo === 'cause' || f.rangeTo === 'target' ? other : p.when === 'allyHit' || p.when === 'allyAttacked' ? other : subject.id === owner.id ? other : subject;
    // 0.8.317 (round 2, review): a finished move's head is judged where the move BEGAN — "an enemy ADJACENT TO YOU
    // moves" is an enemy that was beside you, "an enemy adjacent to you forces you to move" (Snagging Grip) an enemy
    // beside the square you were pushed from — so whichever creature moved is put back on its starting square for the
    // positional tests. "To a square adjacent to you" (`endAdjacent`, Dimensional Cleave) is where it ended.
    const fromStart = (p.when === 'moved' || p.when === 'forcedMoved') && !!p.fromPos;
    const me = fromStart && subject.id === owner.id ? atSquare(ctx, owner, p.fromPos!) : owner;
    const them = fromStart && measured && measured.id === subject.id && subject.id !== owner.id ? atSquare(ctx, subject, p.fromPos!) : measured;
    if (f.adjacent) {
      if (!them || !adjacent(me, them)) return false;
    }
    // 0.8.351 (O-GRAMMAR-C item 6): "a dying ally … starts its turn".
    if (f.subjectDying && !subject.status.dying) return false;
    if (f.endAdjacent) {
      if (!measured || !adjacent(owner, measured)) return false;
    }
    // 0.8.330 (Booming Blade): "adjacent to you at the start of its turn … and moves away" — where the subject's turn began,
    // and where this move of it ended.
    if (f.startedTurnAdjacent) {
      const at = subject.history.turnStartPos;
      if (subject.id === owner.id || !at || distanceFromCell(owner, at, subject.sizeCells) > 1) return false;
    }
    if (f.endNotAdjacent && (subject.id === owner.id || adjacent(owner, subject))) return false;
    // 0.8.317 (round 2, review): "within its reach" — the owner's own reach, measured like the adjacency above.
    if (f.withinOwnerReach) {
      if (!them || distanceBetween(me, them) > Math.max(1, owner.reach)) return false;
    }
    // 0.8.317 (round 2, review): "an enemy … that you can see" (Go with the Flow).
    if (f.seesSubject && subject.id !== owner.id) {
      // 0.8.331 (fix-engine-1003, review #5): the one sight predicate the opportunity attack reads (`seesCreature`).
      // 0.8.353 (O-CONJ-D): or from a square it sees from (Shaped Consciousness's fragment).
      if (!seesCreatureFromAnyEye(ctx.s, ctx.terrain(), owner, subject)) return false;
    }
    // 0.8.331 review (#8): "an ally who can see you" — the same test the other way round.
    if (f.subjectSeesOwner && subject.id !== owner.id) {
      // Merged with fix-engine-1003: the same one sight predicate, the other way round.
      if (!seesCreature(ctx.terrain(), subject, owner)) return false;
    }
    // S7 (summon.spiritCompanion): "An enemy leaves a square adjacent to your spirit companion without shifting"
    // (Spirit's Shield) — the adjacency is to the owner's companion; for a leave/shift-from event it is where the
    // mover WAS (`fromPos`) that must have been beside the companion.
    if (f.adjacentToCompanion) {
      if (!measured) return false;
      const spot = companionSpot(ctx.s, owner.ownerId ?? owner.id);
      if (!spot) return false;
      const from = (p.when === 'enemyLeavesAdjacent' || p.when === 'enemyShiftsFrom') && p.fromPos ? p.fromPos : measured.pos;
      const near = footprintCells(from, measured.sizeCells).some(a => spot.cells.some(b => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1));
      if (!near) return false;
    }
    // 0.8.314 (Guardian's Counter): WHICH creature a RANGE is measured to on an ally-hit or
    // ally-attacked trigger is the card's business, not the event's. Two cards share `when: 'allyHit'` and
    // print opposite nouns: Aegis of Shielding's 10 squares are to the MARKED ENEMY (RAW, pinned in
    // feature-overrides.test.ts), while Guardian's Counter's "an ally WITHIN 2 SQUARES OF YOU is hit" is
    // about the ally — and measured to the attacker, the guardian's window never opened at the one table it
    // exists for: an ally at his elbow struck by something across the room. The reader sets `rangeTo` from
    // the printed noun; with nothing set this is the attacker, exactly as before. Adjacency never moves.
    const measuredRange = (p.when === 'allyHit' || p.when === 'allyAttacked') && f.rangeTo === 'ally' ? subject : measured;
    if (f.range != null && measuredRange && !(f.rollBy === 'selfOrAlly' && subject.id === owner.id)) {
      // Review: a finished move's RANGE ("an enemy within 2 squares of the treant moves") holds when it held at either
      // end of the move — where it began (the creature within range that moved) or where it ended (one that moved
      // into range); the adjacency above is the start alone, as the brief's "adjacent to you" is.
      const end = distanceBetween(owner, measuredRange);
      const start = fromStart && them ? distanceBetween(me, them) : end;
      if (Math.min(end, start) > f.range) return false;
    }
    if (f.onlyIfMarkedByMe) {
      const marked = p.when === 'allyHit' || p.when === 'allyAttacked' ? other : subject.id === owner.id ? other : subject;
      if (!marked || marked.marks.markedBy !== owner.id) return false;
    }
    if (f.onlyIfNotIncludingMe && (p.targetIds ?? []).includes(owner.id)) return false;
    // SC1 (schema 16): on a multi-target attack the trigger concerns the attack's first target only (Combat
    // Challenge marks ONE target of an attack — the seat's first pick).
    if (f.primaryTargetOnly && (p.targetIds?.length ?? 0) > 1 && p.otherId !== p.targetIds![0]) return false;
    // SC2 (schema 17): the attack must target at least one ALLY of the owner (Divine Challenge: "targets any of your
    // allies with an attack power that doesn't include you").
    if (f.targetsIncludeAlly && !(p.targetIds ?? []).some(id => { const t = ctx.maybe(id); return !!t && t.id !== owner.id && t.side === owner.side; })) return false;
    if (f.whileBloodied && owner.hp > owner.bloodiedValue) return false;
    // 0.8.339 (Unseen Shot): the owner hidden (from at least one enemy) as the event fires.
    if (f.whileHidden && !(owner.status.hidden || owner.conditions.some(x => x.kind === 'hidden'))) return false;
    // 0.8.353 (O-ITEMS2 — Ghost Dance Weapon): total concealment from the attack's target (engine/itemAim1106).
    if (f.whileTotallyConcealed && !ownerTotallyConcealedFrom(ctx, owner, p.targetIds ?? (p.otherId ? [p.otherId] : []))) return false;
    // 0.8.335 (Pouncing Form): judged on the form the owner is in as the event fires — a `usedPower` for Wild Shape fires
    // before the card's own lines land, so the use that ENTERS beast form answers and the one that leaves it does not.
    if (f.whileNotInBeastForm && inBeastForm(owner)) return false;
    if (f.usage && (!p.usage || !f.usage.includes(p.usage))) return false;
    // 0.8.351 (O-GRAMMAR-C item 3, Creation Secret): "You use a magic item's daily power".
    if (f.itemPower && !p.itemPower) return false;
    // 0.8.349 (D-ITEMS — Ring of the Radiant Storm): a daily use answers only after a milestone today.
    if (f.dailyNeedsMilestone && p.usage === 'daily' && (owner.usage.milestones ?? 0) < 1) return false;
    // 0.8.349 (D-ITEMS — Variable Resistance, 2/encounter): "resist N to the triggering damage type" is not answered
    // again for a type the owner already resists by N or more (a second use on the same type would spend a use for
    // nothing and end the first).
    if (p.when === 'takesDamage' && f.damageType && (p.damageTypes?.length ?? 0) === 1) {
      const fx = t.then.effects ?? [];
      if (fx.length > 0 && fx.every(e => e.kind === 'resist' && e.type === 'triggering')) {
        const need = Math.max(...fx.map(e => (e.kind === 'resist' ? e.value : 0)));
        const type = p.damageTypes![0].toLowerCase();
        if (owner.conditions.some(c => c.kind === 'resist' && String(c.data?.damageType ?? '').toLowerCase() === type && (c.data?.value ?? 0) >= need)) return false;
      }
    }
    if (f.weaponOnly && !p.weaponAttack) return false;
    if (f.requiresCA && !p.ca) return false;
    // 0.8.330 (lane pn-wrong-auto-3): an own-item marker the compile never bound ('$this', `OWN_ITEM_WEAPON`) names no
    // weapon here — the trigger keeps `weaponOnly`, the reading it had. A bound name ("Flaming Weapon") is the wielded
    // weapon's own name or the enchantment it carries, its "+N" left off on both sides.
    const weaponNames = f.weaponName?.filter(n => n !== '$this');
    if (f.weaponGroups || weaponNames?.length || f.weaponOneHanded) {
      const plain = (s: string | null | undefined): string => (s ?? '').toLowerCase().replace(/\s*\+\d+\s*$/, '').trim();
      const groupMatches = !!f.weaponGroups?.some(allowed =>
        (p.weaponGroups ?? []).some(actual => actual.toLowerCase() === allowed.toLowerCase()));
      const nameMatches = !!weaponNames?.some(allowed =>
        plain(p.weaponName) === plain(allowed) || (!!p.weaponEnchantment && plain(p.weaponEnchantment) === plain(allowed)));
      // 0.8.351 (B-HYB2): "a one-handed weapon" — a weapon attack whose weapon is not two-handed.
      const oneHandMatches = !!f.weaponOneHanded && !!p.weaponAttack && !!p.weaponName && p.weaponTwoHanded !== true;
      if (!groupMatches && !nameMatches && !oneHandMatches) return false;
    }
    if (f.markFeature) {
      const marked = p.when === 'allyHit' || p.when === 'allyAttacked' ? other : subject.id === owner.id ? other : subject;
      if (!marked || marked.marks.markedBy !== owner.id || (marked.marks.feature ?? null) !== f.markFeature) return false;
    }
    // Coverage batch 3: 'any' = a basic attack of either kind ("with a basic attack using a weapon").
    if (f.basic && (f.basic === 'any' ? !p.isBasic : p.isBasic !== f.basic)) return false;
    if (f.opportunity && !p.opportunity) return false;
    if (f.attackVia && !((p.opportunity && f.attackVia.includes('opportunity')) || (!!p.viaFeature && f.attackVia.includes(p.viaFeature)))) return false;
    if (f.grantTargetAdjacent && !(other && adjacent(owner, other))) return false;
    if (f.grantedByOwner && p.grantedBy !== owner.id) return false;
    if (f.grantClass && !(p.grantClass && f.grantClass.includes(p.grantClass))) return false;
    if (f.powerClass && (!p.powerClass || !f.powerClass.some(x => x.toLowerCase() === p.powerClass))) return false;
    if (f.powerId && p.powerId !== f.powerId) return false;
    if (f.powerIds && !(p.powerId && f.powerIds.some(id => p.powerId === id || p.powerId!.startsWith(`${id}-`)))) return false;
    if (f.onlyOnHit && !p.hit) return false;
    if (f.critOnly && !p.crit) return false;
    // 0.8.351 (O-REROLL-B): a check head's skills ("an Arcana check", "a Bluff, a Diplomacy, or an Intimidate check").
    if (f.skill && !(p.skill && f.skill.includes(p.skill.toLowerCase()))) return false;
    // 0.8.353 (O-REROLL-D): "a skill in which you're trained", what the check was for, the die's ceiling (`checkWindow.ts`).
    if (!checkFilterOk(ctx, owner, f, p)) return false;
    // 0.8.351 (O-REROLL-B): Kulkor Persistence's "misses every target" (the last roll, nothing hit) and its weapon property.
    if (f.missesEveryTarget && !p.missedEveryTarget) return false;
    if (f.weaponProperty && !(subject.weapon?.properties ?? []).some(x => f.weaponProperty!.includes(x.toLowerCase()))) return false;
    // 0.8.351 (Mark of Six Fingers): the owner sees the event's counterpart (the enemy that hit the ally).
    if (f.seesCounterpart) {
      const counterpart = p.when === 'allyHit' ? other : subject.id === owner.id ? other : subject;
      if (!counterpart || !seesCreatureFromAnyEye(ctx.s, ctx.terrain(), owner, counterpart)) return false;
    }
    // 0.8.301 (schema 68): "during your turn" — the owner (or a creature whose turn the owner shares) holds the
    // turn. Out of the initiative order (exploration) there is no turn to fail; an opportunity attack on an
    // enemy's turn, a readied action and an immediate reaction are not the owner's turn.
    if (f.ownTurn) {
      const curId = ctx.s.turnIndex >= 0 ? ctx.s.order[ctx.s.turnIndex] ?? null : null;
      if (curId && curId !== owner.id && owner.ownerId !== curId && ctx.maybe(curId)?.ownerId !== owner.id) return false;
    }
    // 0.8.293 (rc9DoEu6o1WISaxUNf0m): "damage that WOULD reduce you to 0 hit points or fewer" — judged
    // at the defender's hit window, before the damage lands, against the rolled amount (temporary hit points
    // count; resistance is not yet known and is ignored here, which errs toward offering the window).
    if (f.wouldDrop && !(p.wouldDeal != null && p.wouldDeal > 0 && owner.hp + (owner.tempHp ?? 0) - p.wouldDeal <= 0)) return false;
    if (f.movedAtLeast != null) {
      const start = subject.history.turnStartPos;
      if (!start || chebyshev(start, subject.pos) < f.movedAtLeast) return false;
    }
    if (f.oncePerTurn && owner.history.triggersFiredThisTurn.includes(key) && !(t.feature && p.onceRelief?.includes(t.feature))) return false;
    // 0.8.325: once per attack (Firewind Blade's "one or more targets").
    if (f.oncePerAttack && p.attackId && owner.history.triggersFiredThisTurn.includes(`${key}@${p.attackId}`)) return false;
    // 0.8.317 (E1 fix round): "the first time … during a turn" — once in any one turn, whoever's turn it is.
    if (f.oncePerAnyTurn && (owner.history.triggersFiredAnyTurn ?? []).includes(key)) return false;
    if (f.oncePerRound && owner.history.triggersFiredThisRound.includes(key)) return false;
    if (f.oncePerEncounter && owner.history.triggersFiredThisEncounter.includes(key)) return false;
    if (f.usesPerEncounter != null && owner.history.triggersFiredThisEncounter.filter(k => k === key).length >= f.usesPerEncounter) return false;
    // S2b: the feature vocabulary's filters.
    if (f.powerName) {
      const name = (p.powerName ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
      if (!name || !f.powerName.some(n => name === n || name.startsWith(`${n}:`) || name.startsWith(`${n} `) || name.startsWith(`${n} (`))) return false;
    }
    if (f.keyword && !(p.keywords ?? []).some(k => f.keyword!.some(x => x.toLowerCase() === k.toLowerCase()))) return false;
    if (f.keywordAll && !f.keywordAll.every(x => (p.keywords ?? []).some(k => k.toLowerCase() === x.toLowerCase()))) return false;
    // 0.8.331: "an implement attack using a holy symbol" — the attacker's implement is of the type named.
    if (f.implementType && ![subject.implement, subject.weapon, subject.offHand].some(w => !!w && [...(w.groups ?? []), w.name].some(g => f.implementType!.includes(g.toLowerCase().replace(/\s*\+\d+\s*$/, '').trim()) || f.implementType!.some(x => g.toLowerCase().includes(x))))) return false;
    if (f.subjectCompanion && !(subject.ownerId === owner.id && !!subject.companion)) return false;
    if (f.condition && !(p.conditionKinds??(p.conditionKind?[p.conditionKind]:[])).some(k=>f.condition!.includes(k))) return false;
    if (f.deathSave != null && !!p.deathSave !== f.deathSave) return false;
    if (f.causedByMe && p.effectSourceId !== owner.id) return false;
    if (f.moveMode && (!p.moveMode || !f.moveMode.includes(p.moveMode))) return false;
    if (f.willingOnly && (p.forced || (p.movedBy && p.movedBy !== subject.id))) return false;
    if (f.movedByMe && p.movedBy !== owner.id) return false;
    // Update 2 (Track G, G1): the kind of forced movement, and the die of the owner's attack roll.
    if (f.forcedKind && !(p.forcedKind && f.forcedKind.includes(p.forcedKind))) return false;
    if (f.strikerFeature && !(p.strikerFeature && f.strikerFeature.includes(p.strikerFeature))) return false;
    if (f.naturalAtLeast != null && !((p.rollNatural ?? 0) >= f.naturalAtLeast)) return false;
    if (f.firstRoll && !p.firstRoll) return false;
    // 0.8.317 (round 2, review): "you move using a move action" — the Move command, or the mover's own move-action power.
    if (f.moveAction && !p.moveAction) return false;
    // 0.8.317 (round 2, review): "an enemy pushes you" — the creature that moved the owner is its enemy (a hazard's
    // push, or an ally's slide, is not).
    if (f.byEnemy && (!other || other.side === owner.side)) return false;
    if (f.designated) {
      const counterpart = subject.id === owner.id ? other : p.when === 'allyHits' || p.when === 'allyMisses' ? other : subject;
      if (!counterpart) return false;
      const d = counterpart.designations;
      if (f.designated === 'quarry' && d.quarryOf !== owner.id) return false;
      if (f.designated === 'curse' && !d.cursedBy.includes(owner.id)) return false;
      if (f.designated === 'oath' && d.oathOf !== owner.id) return false;
      if (f.designated === 'shroud' && !d.shroudsBy.some(x => x.by === owner.id && x.stacks > 0)) return false;
    }
  }
  // markedEnemyAttacksOther: the attack must not include the marker.
  if (p.when === 'markedEnemyAttacksOther' && (p.targetIds ?? []).includes(owner.id)) return false;
  // 0.8.317 (round 2, review): the step OUT of an enemy's square is its own moment ("you move out of a square occupied
  // by an enemy" — Tumbling Trample); the crossing's other readers (Thunder Hooves Rage) keep the step in.
  if (p.when === 'movedThroughEnemy' && !!p.outOfEnemySquare !== !!f?.outOfEnemySquare) return false;
  // Designation-gated features: the counterpart must carry the owner's designation.
  const feature = t.feature;
  if (feature === 'quarry' || feature === 'curse' || feature === 'shroud' || feature === 'oath') {
    const counterpart = subject.id === owner.id ? other : subject;
    if (!counterpart) return false;
    const d = counterpart.designations;
    if (feature === 'quarry' && d.quarryOf !== owner.id) return false;
    if (feature === 'curse' && !d.cursedBy.includes(owner.id)) return false;
    if (feature === 'oath' && d.oathOf !== owner.id) return false;
    if (feature === 'shroud' && !d.shroudsBy.some(x => x.by === owner.id && x.stacks > 0)) return false;
  }
  // 0.8.348 (D-REROLL): a damage reroll answers the attacker's own hit window, the pass the on-hit riders ride.
  const hasExtra = !!t.then.extraDamage || !!rerollsDamage(t);
  // 0.8.351 (O-REROLL-B): a damage reroll answers only the attacker's own hit window (where the dice are shown before they
  // land) — never the defender's interrupt pass of the same hit, where it would be spent on nothing.
  if (rerollsDamage(t) && !t.then.extraDamage && p.when === 'hit' && !p.onlyExtraDamage) return false;
  if (p.noDamageReroll && rerollsDamage(t) && !t.then.extraDamage) return false;
  if (p.sharedLater && rerollsDamage(t) && !t.then.extraDamage && !damageRerollSpecOf(t)?.perTarget) return false;
  // 0.8.351 (O-REROLL-B): a partial reroll with no die to roll again (no die showing 1 or 2; a "keep the second" one-die
  // reroll with every die at or above its average) changes nothing — not offered, not spent.
  if (p.damageDice && rerollsDamage(t) && !t.then.extraDamage && !damageRerollAnswers(damageRerollSpecOf(t)!, p.damageDice)) return false;
  if (p.onlyExtraDamage && !hasExtra) return false;
  if (p.skipExtraDamage && hasExtra) return false;
  const hasReroll = rerollsAttack(t);
  if (p.onlyRerolls && !hasReroll) return false;
  if (p.skipRerolls && hasReroll) return false;
  // 0.8.330 (review fixes 2): a bonus to a missed attack roll that cannot make it hit (a natural 1, a total 14 short of
  // the defence) changes nothing — not offered to a seat, not taken by an automatic owner.
  if (p.attackRollNeeds != null && hasReroll && !answersMissedRoll(t, p.attackRollNeeds)) return false;
  // 0.8.330 (Heroic Effort's saving-throw half): the failed-save window and the reaction pass after it.
  // Lane pn-damage-interrupts: the rerolls and the automatic saves answer there too, only where they can change it.
  if (p.addToRollNeeds != null && !answersFailedSave(t, p)) return false;
  if (p.deathSaveWindow && t.filter?.deathSave !== true) return false;
  // 0.8.351 (O-REROLL-B): a failed check is answered only by a reroll whose best die could reach the DC.
  if (p.when === 'skillCheckFailed') {
    // "…you can roll twice and use either result" (Savage Effort, Child of All Races) — on a failed check, a second die
    // keeping the better: the same answer as a reroll that keeps the higher.
    const rc = (t.then.effects ?? []).map(e => (e.kind === 'rollTwice' ? { kind: 'rerollCheck' as const, keep: 'higher' as const } : e)).find((e): e is Extract<Effect, { kind: 'rerollCheck' }> => e.kind === 'rerollCheck');
    if (!rc || (p.checkRoll && !checkRerollCanPass(rc, p.checkRoll))) return false;
  }
  if (p.skipAddToRoll && answersSave(t)) return false;
  // 0.8.318 (round 3): one hit, one answer — see `hitPassOf`.
  const pass = hitPassOf(t, p.when);
  if (pass && p.phase !== pass) return false;
  return true;
}

/** 0.8.330 (lane pn-damage-interrupts): does the trigger answer a failed saving throw itself — add to it (Heroic Effort),
 *  reroll it (Tymora's Luck), or make it succeed (Body over Mind)? Such a trigger is offered in the failed-save window,
 *  before the failure lands, and not again after it. */
function answersSave(t: TriggerDef): boolean {
  return !!t.then.addToRoll || (t.then.effects ?? []).some(e => e.kind === 'rerollSave' || e.kind === 'autoSave');
}

/** 0.8.330: …and can it change THIS failure? A bonus that reaches what the save needs, a reroll whose best die (a 20,
 *  with the save's own bonus and the reroll's) makes 10, an automatic save. */
function answersFailedSave(t: TriggerDef, p: TriggerPayload): boolean {
  const needs = p.addToRollNeeds ?? 0;
  if (mostAddedToRoll(t) > 0 && mostAddedToRoll(t) >= needs) return true;
  for (const e of t.then.effects ?? []) {
    if (e.kind === 'autoSave') return true;
    if (e.kind === 'rerollSave' && 20 + (p.saveRollBonus ?? 0) + (e.bonus ?? 0) >= 10) return true;
  }
  return false;
}

/** 0.8.330 (review fixes 2): can the trigger turn THIS missed attack roll into a hit? A reroll (or a second die) may; a
 *  bonus only when it reaches what the roll still needs — a dice bonus at its largest (Lucky Charm's best d6, Adept's
 *  Insight's 1d6). A natural 1 needs Infinity: an automatic miss no bonus changes. */
function answersMissedRoll(t: TriggerDef, needs: number): boolean {
  if (t.interruptEffect === 'rerollAttack' || (t.then.effects ?? []).some(e => e.kind === 'rerollAttack' || e.kind === 'rollTwice')) return true;
  return mostAddedToRoll(t) >= needs;
}

/** 0.8.340: the largest bonus the trigger can add to a roll — its own, or the best of its augment tiers (Adept's Insight's
 *  1d4+1 at 1 pp can turn a miss its base +1 cannot), each at its dice's largest. */
function mostAddedToRoll(t: TriggerDef): number {
  const of = (add: number | undefined, dice: TriggerDef['then']['addToRollDice']): number =>
    (add ?? 0) + (dice == null ? 0 : typeof dice === 'string' ? maxOfDice(dice) : dice.sides);
  let most = of(t.then.addToRoll, t.then.addToRollDice);
  for (const tier of t.then.augments ?? []) most = Math.max(most, of(tier.addToRoll, tier.addToRollDice));
  return most;
}

/** 0.8.330: what a trigger does to the roll a roll window shows — the attack roll's stage one (`save` false) or a
 *  failed saving throw (`save` true). Null when it does none of these things (the banner names the card alone). */
function rollAnswerOf(t: TriggerDef, save: boolean, owner?: Combatant): WindowRollAnswer | null {
  const effects = t.then.effects ?? [];
  const out: WindowRollAnswer = {};
  if (t.then.addToRoll) out.add = t.then.addToRoll;
  // 0.8.330: the dice are a dice expression ("1d6", Adept's Insight) or a best-of roll (Lucky Charm) — the banner shows
  // the roll in words either way.
  if (t.then.addToRollDice) { const d = t.then.addToRollDice; out.addDice = typeof d === 'string' ? d : d.rolls > 1 ? `best of ${d.rolls}d${d.sides}` : `1d${d.sides}`; }
  if (save) {
    const rr = effects.find((e): e is Extract<Effect, { kind: 'rerollSave' }> => e.kind === 'rerollSave');
    if (rr) { out.reroll = true; if (rr.bonus) out.add = (out.add ?? 0) + rr.bonus; }
    const ok = effects.find((e): e is Extract<Effect, { kind: 'autoSave' }> => e.kind === 'autoSave');
    if (ok) { out.succeed = true; if (ok.as20) out.as20 = true; }
  } else {
    if (t.interruptEffect === 'rerollAttack' || effects.some(e => e.kind === 'rerollAttack')) {
      out.reroll = true;
      // 0.8.348 (D-REROLL): "rerolls the attack with a +4 power bonus" — the reroll's own bonus, as a save's.
      const bonus = rerollBonusOf(t, owner);
      if (bonus) out.add = (out.add ?? 0) + bonus;
    } else if (effects.some(e => e.kind === 'rollTwice')) out.rollTwice = true;
  }
  return Object.keys(out).length ? out : null;
}

/** 0.8.351 (O-REROLL-A): the attack power the roll is being made with (the roller's own card, by the payload's power id). */
function rolledPowerOf(ctx: Ctx, p: TriggerPayload): PowerDef | null {
  const roller = ctx.maybe(p.subjectId);
  if (!roller || !p.powerId) return null;
  return roller.powers.find(x => x.def.id === p.powerId || p.powerId!.startsWith(`${x.def.id}-`))?.def ?? null;
}

/** 0.8.351 (O-REROLL-A): does a power's Hit line deal damage? (Serene Will: "If this attack does not deal damage, …") */
function dealsDamage(power: PowerDef | null): boolean {
  if (!power) return true;
  const walk = (list: readonly Effect[] | undefined): boolean => (list ?? []).some(e => e.kind === 'damage' || (e.kind === 'when' && (walk(e.then) || walk(e.else))));
  return walk(power.hit) || walk(power.effect);
}

/**
 * 0.8.351 (O-REROLL-A): everything an answer adds to the NEW attack roll — the card's own reroll bonus (0.8.348), its
 * bonus "if this attack does not deal damage" (Serene Will), and the owner's standing riders on this reroll (`reroll`
 * modifiers: Wild Elf Luck's +1d4, Bowstring of Accuracy, Boon of Kukulkan, Fluttering Leaf Style). With `roll`, rider
 * dice are rolled now (as the answer is made) and logged; without, only the flat part is counted (the banner's words).
 */
function attackRerollBonus(ctx: Ctx, owner: Combatant, t: TriggerDef, p: TriggerPayload, roll: boolean): number {
  const rolled = rolledPowerOf(ctx, p);
  let bonus = 0;
  for (const e of t.then.effects ?? []) {
    if (e.kind !== 'rerollAttack') continue;
    const mod = e.bonusAbility ? Math.max(0, abilityMod(owner.abilities[e.bonusAbility])) : 0;
    const flat = e.bonusIfNoDamage && dealsDamage(rolled) ? 0 : (e.bonus ?? 0);
    bonus = Math.max(bonus, flat + mod);
  }
  // Only the owner's OWN roll takes its riders ("you gain a +2 bonus to the reroll"); an ally's reroll granted by the owner
  // is the ally's roll.
  if (p.subjectId !== owner.id) return bonus;
  const other = ctx.maybe(p.otherId);
  const riders = rerollRiderBonus(owner, t.label, rolled, pred => evalPredicate(pred, { state: ctx.s, terrain: ctx.terrain(), attacker: owner, target: other ?? null, power: rolled, attackKind: p.attackKind ?? null, weapon: owner.weapon ?? null, charging: false, isOpportunityAttack: false, ca: !!p.ca, flanking: false }).applies === true);
  bonus += riders.flat;
  if (roll) for (const dice of riders.dice) {
    const r = rollDice(ctx, dice, { label: `${riders.labels.join(', ')}: bonus to the reroll` });
    ctx.emit({ type: 'RollMade', kind: 'other', combatantId: owner.id, expr: dice, breakdown: r.breakdown, value: r.total, label: `${t.label}: bonus to the reroll`, dice: r.dice });
    bonus += r.total;
  }
  return bonus;
}

/**
 * 0.8.351 (O-REROLL-A): an attack roll's stage one has settled — every live NEXT-ROLL grant this roll reaches is spent:
 * one the holder answered was spent by its answer already; one it did not (declined, lapsed, a brain that judged it
 * needless) is let go. A `spentBy 'miss'` grant is reached only by a roll that missed as made (the roll its window was
 * offered on); `spentBy 'anyRoll'` by any roll its head matches (a hit too). The payloads are the roll's own events
 * (`missed` for the roller, `allyMisses` for its allies) with no window fields; then the spent grants are swept.
 */
export function settleNextRollGrants(ctx: Ctx, passes: TriggerPayload[], missedAsMade: boolean, attackId?: string): void {
  for (const { holder, inst } of nextRollGrants(ctx)) {
    const g = inst.data!.grant!;
    if (g.spentBy !== 'anyRoll' && !missedAsMade) continue;
    const t = inst.data!.trigger!;
    const key = `${t.feature ?? t.label}`;
    // The budget words are not the question here (a grant answered this very roll is already spent): the head and filter.
    const reached = passes.some(p => triggerHeads(t).some(h => matches(ctx, holder, h, p) && filterOk(ctx, holder, { ...h, filter: { ...(h.filter ?? {}), oncePerTurn: false, oncePerRound: false, oncePerEncounter: false, oncePerAnyTurn: false, oncePerAttack: false, usesPerEncounter: undefined } }, p, key)));
    if (reached) passGrant(ctx, holder, inst, attackId);
  }
  sweepSpentGrants(ctx);
}

/** Does the trigger reroll (or roll twice) the triggering attack? */
function rerollsAttack(t: TriggerDef): boolean {
  // Schema 61: a bonus to the missed roll (Heroic Effort) lives in the same stage-one window as the rerolls.
  return t.interruptEffect === 'rerollAttack' || !!t.then.addToRoll || !!t.then.addToRollDice || (t.then.effects ?? []).some(e => e.kind === 'rerollAttack' || e.kind === 'rollTwice');
}

/** The events one hit fires in BOTH passes: the defender's window before the damage lands, and the answer after it.
 *  0.8.330 (lane pn-damage-interrupts): `takesDamage` too — fired before a packet lands (phase 'interrupt',
 *  `beforeDamage`) and after it. A free or no-action answer that shapes the damage (Energy Transformation: "You take
 *  damage from an attack. Effect (free): You take half damage from the triggering attack") is made before it lands —
 *  after, its halving did nothing; every other free or no-action answer follows the damage, as before. */
const TWO_PASS_EVENTS: ReadonlySet<TriggerWhen> = new Set<TriggerWhen>(['hit', 'allyHit', 'takesDamage']);

/**
 * 0.8.318 (round 3 — Clever Control's damage landed twice on one hit). One hit fires `hit` and `allyHit`
 * twice: phase 'interrupt' (the defender's window, before the damage lands) and phase 'reaction' (once the hit has
 * resolved). An immediate action is held to its own pass by its cost (`canPay`) and an opportunity action to the
 * reaction, but a FREE or NO-ACTION trigger was held to neither and answered both — a "whenever you hit" rider landed
 * twice and a seat was asked twice. It answers exactly one pass now: the reaction (a triggered action that is not an
 * interrupt follows its trigger), unless what it does shapes the hit itself — a damage reduction, a hit turned into a
 * miss, a re-aim, a reroll, a "would drop you" check — which only means anything before the damage lands. A trigger
 * that names its pass (`filter.phase`) keeps it. Null = the trigger is not held here (another event, or an
 * immediate/opportunity cost, which `canPay` already holds to one pass).
 */
function hitPassOf(t: TriggerDef, when: TriggerWhen): 'interrupt' | 'reaction' | null {
  if (!TWO_PASS_EVENTS.has(when) || (t.actionCost !== 'free' && t.actionCost !== 'none')) return null;
  if (t.filter?.phase) return t.filter.phase;
  const shapesHit = (t.interruptEffect != null && t.interruptEffect !== 'none') || !!t.then.reduceDamage || !!t.then.halveDamage
    || !!t.then.onMiss?.length || !!t.filter?.wouldDrop || rerollsAttack(t)
    || (t.then.effects ?? []).some(e => e.kind === 'reduceDamage' || e.kind === 'becomeTarget')
    // 0.8.353 (O-GRAMMAR-E item 1): a table whose rows answer the hit (half/double damage, a crit made a hit) is rolled before it lands.
    || !!answerTableOf(t.then.effects);
  return shapesHit ? 'interrupt' : 'reaction';
}

/** Can the owner pay the trigger's action cost right now? */
function canPay(ctx: Ctx, owner: Combatant, t: TriggerDef, p: TriggerPayload): { ok: boolean; why?: string } {
  // 0.8.330 (lane pn-wrong-auto-2 — Body over Mind: "You lose one healing surge and instead succeed on the saving throw";
  // Dark Focus, the Orb of Crimson Commitment, Burden of Leadership's surge spent for no hit points): a surge the OWNER loses
  // or spends in its own answer is the answer's price. With none
  // left the answer cannot be bought — it used to be made anyway, the loss logged as "no healing surge left to lose".
  const surgePrice = (t.then.effects ?? []).reduce((n, e) => n + (e.kind === 'loseSurge' && e.who === 'self' ? (e.count ?? 1)
    : e.kind === 'heal' && e.surge && e.noHitPoints && e.who === 'self' ? 1 : 0), 0);
  if (surgePrice > 0 && owner.surges < surgePrice) return { ok: false, why: 'no healing surge to pay with' };
  // 0.8.330 (lane pn-wrong-auto-2): an action point the response costs (`TriggerDef.actionPointCost`).
  if (t.actionPointCost) {
    if (owner.actions.actionPoints < t.actionPointCost) return { ok: false, why: 'no action points' };
    if (owner.actions.apUsedThisEncounter) return { ok: false, why: 'an action point was already spent this encounter' };
    if (ctx.s.phase === 'surprise') return { ok: false, why: 'action points cannot be spent during a surprise round' };
    if (forbids(owner, 'actionPoints')) return { ok: false, why: 'cannot spend action points' };
  }
  const cost = t.actionCost;
  if (cost === 'none') return { ok: true };
  if (!canAct(owner)) return { ok: false, why: 'cannot act' };
  if (cost === 'free') return { ok: true };
  const isOwnTurn = ctx.turnId() === owner.id || !!owner.companion?.sharedMovement && actsDuringTurn(ctx.s, owner, ctx.turnId());
  if (cost === 'immediateInterrupt' || cost === 'immediateReaction') {
    if (independentSentinel(ctx.s, owner)) return { ok: false, why: 'an independent Sentinel animal cannot take immediate actions' };
    if (!canTakeImmediate(owner)) return { ok: false, why: 'dazed or stunned' };
    if (isOwnTurn) return { ok: false, why: 'not on your own turn' };
    if (immediateSpent(owner)) return { ok: false, why: IMMEDIATE_SPENT };
    // 0.8.322 (Shield Edge Block): an interrupt answering an enemy's MISS (`alsoWhen: 'enemyMissesMe'`) is paid on the
    // miss's own phase — the roll has already missed, so there is nothing left for the interrupt to change, and RC
    // p.268's "before the trigger resolves" has no earlier moment to offer; the counterattack still swings.
    // 0.8.330 (lane pn-wrong-auto-3): and the ally's half of "hits or misses you or an ally" (`allyMissed`), alike.
    const missInterrupt = (cost === 'immediateInterrupt' && ((p.when === 'enemyMissesMe' && t.alsoWhen === 'enemyMissesMe') || (p.when === 'allyMissed' && t.alsoWhen === 'allyMissed')))
      // 0.8.351 (O-REROLL-B): a failed check has one moment — an interrupt or a reaction answers it there.
      || p.when === 'skillCheckFailed';
    // 0.8.351 (O-REROLL-B — Favored Fortune, an immediate interrupt on "makes a damage roll"): the damage roll is shown in
    // the attacker's hit window, before the damage lands — the interrupt is paid there.
    const damageRollInterrupt = cost === 'immediateInterrupt' && !!p.onlyExtraDamage && p.window?.kind === 'attackHit' && !!rerollsDamage(t);
    if (cost === 'immediateInterrupt' && p.phase !== 'interrupt' && !missInterrupt && !damageRollInterrupt) return { ok: false };
    // 0.8.348 (D-REROLL — Unintended Feint: "Immediate Reaction. Trigger: An ally … misses with an attack. Effect: The target
    // can reroll the attack"): a reaction to the MISS that rerolls it is made in the roll's stage-one window, where the miss
    // is known and the roll not yet final — after the attack has resolved there is nothing left to reroll.
    // 0.8.353 (T-FIGHTER15 — a user's ZiP8Ets5W4em9uOyTIKO, Unbreakable: "Immediate Reaction. Trigger: You are hit and
    // damaged by an attack. Effect: The damage against you is reduced by 5 + your Constitution modifier"): a reaction whose
    // answer IS the triggering damage, reduced or halved, is made where that damage is known and has not landed (the hit's
    // defender window; `damageReactionPass`), and not after it — answered once the hit had resolved it reduced nothing.
    const damagePass = damageReactionPass(t, p);
    if (cost === 'immediateReaction' && damagePass) return damagePass === 'now' ? { ok: true } : { ok: false };
    if (cost === 'immediateReaction' && p.phase !== 'reaction' && !(p.onlyRerolls && p.window?.kind === 'attackRoll') && p.when !== 'skillCheckFailed') return { ok: false };
    return { ok: true };
  }
  if (cost === 'opportunity') {
    if (isOwnTurn) return { ok: false, why: 'not on your own turn' };
    const subject = ctx.c(p.subjectId);
    const against = subject.id === owner.id ? p.otherId ?? null : subject.id;
    const response=t.then.power??resolveUsePower(owner,t.then.usePower);
    const attacks=(effects:Effect[]):boolean=>effects.some(e=>e.kind==='usePower'?!!resolveUsePower(owner,e.power)?.attack:e.kind==='when'?attacks(e.then)||attacks(e.else??[]):e.kind==='choose'?attacks(e.then)||(e.options??[]).some(o=>attacks(o.then)):false);
    if (!canTakeOpportunityAction(owner,against??undefined,!!response?.attack||attacks(t.then.effects??[]))) return {ok:false,why:'opportunity action restricted'};
    if (owner.actions.oaUsedThisTurnAgainst.includes(opportunityAllowanceKey(ctx.s, against ?? owner.id))) return { ok: false, why: 'opportunity action already taken this turn' };
    if (p.phase !== 'reaction' && p.when !== 'enemyLeavesAdjacent' && p.when !== 'enemyShiftsFrom') return { ok: false };
    return { ok: true };
  }
  return { ok: true };
}

/** 0.8.330: effect kinds that, aimed at "the target", land on that creature alone. */
const ONLY_ON_TARGET = new Set<Effect['kind']>(['condition', 'ongoing', 'damage', 'knockProne', 'forcedMove', 'mark', 'grab', 'vulnerable', 'attackPenalty', 'saveGroup']);

/** 0.8.330: does this response do nothing but reach back at a creature that is making its death response — one that has
 *  already dropped (an attack against it, a stun on it)? Such an answer changes nothing, so it is neither offered nor
 *  spent. A response that does anything else (Shield's bonus, a heal, a shift) still happens. */
function aimsAtTheDropped(ctx: Ctx, owner: Combatant, t: TriggerDef, p: TriggerPayload): boolean {
  const against = responseAgainst(ctx, owner, p, t);
  if (!against?.status.dead || !isMakingDeathResponse(against.id)) return false;
  if (t.interruptEffect || t.then.extraDamage || t.then.reduceDamage || t.then.halveDamage || t.then.onMiss?.length || t.then.addToRoll || t.then.addToRollDice) return false;
  const attacks = (ref: string | undefined): boolean => { const r = resolveUsePower(owner, ref); return !!r?.attack && r.targets.count !== 'each'; };
  const response = t.then.power ?? (t.then.usePower ? resolveUsePower(owner, t.then.usePower) : null);
  const effects = t.then.effects ?? [];
  if (response && !(response.attack && response.targets.count !== 'each')) return false;
  const onTarget = (e: Effect): boolean => {
    const who = (e as { who?: string }).who ?? 'target';
    if (e.kind === 'usePower') return !e.by && who === 'target' && attacks(e.power);
    return ONLY_ON_TARGET.has(e.kind) && who === 'target';
  };
  if (!effects.every(onTarget)) return false;
  return !!response || effects.length > 0;
}

/** 0.8.314: the creature a trigger's response is aimed at — the same reading `executeTrigger` uses. */
function responseAgainst(ctx: Ctx, owner: Combatant, p: TriggerPayload, t?: TriggerDef): Combatant | null {
  const subject = ctx.c(p.subjectId);
  const other = ctx.maybe(p.otherId);
  // 0.8.330 (lane pn-wrong-auto-3): `bodyTarget 'struck'` — the owner's side of the event (`executeTrigger`).
  if (t?.bodyTarget === 'struck') return subject.side === owner.side ? subject : other && other.side === owner.side ? other : null;
  const cause = t ? allyDropCauseTarget(ctx, owner, t, p) : null;
  if (cause) return cause;
  return p.when === 'hit' || p.when === 'missed' || p.when === 'crit' || p.when === 'afterAttack'
    ? (subject.id === owner.id ? other : subject)
    : p.when === 'allyHit' || p.when === 'allyAttacked' || p.when === 'allyHits' || p.when === 'allyMisses'
      ? other
      : subject.id === owner.id ? other : subject;
}

/**
 * 0.8.351 (T-WARLORD-B — qRiU1Oyou7dGatDjqRQl, Fearless Rescue: "Trigger: An enemy within 5 squares of you reduces
 * an ally to 0 hit points or fewer. Target: The triggering enemy"): on an ALLY's drop the creature a response that targets
 * ENEMIES is aimed at is the drop's cause (the payload's counterpart), not the ally who fell. The response was aimed at the
 * fallen fighter and refused ("not a legal target (enemy)"). A response that targets the ally, or any creature, keeps the
 * fallen ally, as every drop response did before.
 */
function allyDropCauseTarget(ctx: Ctx, owner: Combatant, t: TriggerDef, p: TriggerPayload, power?: PowerDef | null): Combatant | null {
  if (p.when !== 'creatureDrops' && p.when !== 'allyDrops') return null;
  const subject = ctx.maybe(p.subjectId);
  const other = ctx.maybe(p.otherId);
  if (!subject || !other || subject.id === owner.id || subject.side !== owner.side || other.side === owner.side) return null;
  const response = t.then.power ?? power ?? resolveUsePower(owner, t.then.usePower);
  return response?.targets.filter === 'enemy' ? other : null;
}

/**
 * 0.8.330 (Dragon Tail Strike): a response a "Melee or Ranged weapon" card carries — the counterattack its hit grants —
 * takes the half the weapon in hand delivers when it is made, as the card itself does on Start and on every SwapWeapon
 * (`rebindDualWeaponCards`). The stage rides a trigger the hit granted (a condition), out of that rebinding's reach, so
 * it had kept the area of the hands at Start: a rogue who drew a sword after a crossbow Dragon Tail Strike countered at
 * crossbow range. Bound on a copy, from the hands now.
 */
function weaponBoundResponse(owner: Combatant, power: PowerDef | undefined): PowerDef | undefined {
  if (!power?.dualWeapon) return power;
  const area = dualWeaponArea(owner.weapon);
  return { ...power, area, ...(power.attack ? { attack: { ...power.attack, kind: area.kind === 'ranged' ? 'ranged' as const : 'melee' as const } } : {}) };
}

/**
 * 0.8.314 (HkEq9PjBKMfzjxDPZz3p — Disruptive Strike): why an OFFERED attack window cannot be
 * taken right now, or null when it can.
 *
 * An interrupt or reaction whose response is an ATTACK is only worth offering when that attack is legal
 * against its target THIS MOMENT, with what is in the owner's hands — reach and range, line of effect, the
 * card's own requirement. A sword-armed ranger was offered Disruptive Strike ("Trigger: you or an ally is
 * attacked", "Target: the attacking creature") against a creature three squares away, and accepting it spent
 * the encounter power on a refusal. This is the same check the opportunity-attack stand-ins take
 * (`opportunitySubstitutes`), asked of every offered attack window rather than of one card.
 */
function offeredAttackRefusal(ctx: Ctx, owner: Combatant, trigger: TriggerDef, p: TriggerPayload): string | null {
  const response = weaponBoundResponse(owner, trigger.then.power) ?? resolveUsePower(owner, trigger.then.usePower);
  if (!response?.attack) return null;
  // An "each creature in the burst" response aims itself; naming one creature would be the wrong question
  // (the readied-action probe takes the same guard).
  if (response.targets.count === 'each') return null;
  // Lane E1 (Aegis of Assault: "teleport to a square adjacent to the target and make a melee basic attack against it"): a
  // response that moves its owner before the attack is judged where the move lands — when it is made, not from here.
  if ((trigger.then.effects ?? []).some(e => (e.kind === 'teleport' || e.kind === 'shift' || e.kind === 'move') && (e.who ?? 'self') === 'self')) return null;
  const against = responseAgainst(ctx, owner, p, trigger);
  if (!against) return null;
  // 0.8.330 (the "selfKills" family — "Trigger: your attack reduces an enemy to 0 hit points"): the creature the window
  // answers has already dropped, so the use names no target (`executeTrigger` aims only at the living) and is refused the
  // moment it is accepted — the window was offered all the same and the seat watched it come to nothing. Asked here the
  // way the use itself will ask.
  if (against.status.dead || against.status.removed) {
    const bare = checkPowerUse(ctx, owner, response, { free: true, noProvoke: true });
    return bare.legal ? null : `${against.name} has already dropped`;
  }
  const check = checkPowerUse(ctx, owner, response, { free: true, targetIds: [against.id], noProvoke: true });
  return check.legal ? null : check.reasons[0] ?? `${response.name} cannot be used now`;
}

function payCost(ctx: Ctx, owner: Combatant, t: TriggerDef, p: TriggerPayload): void {
  // 0.8.330 (lane pn-wrong-auto-2): the action point the response costs, spent as it fires (`canPay` checked it is there).
  if (t.actionPointCost && owner.actions.actionPoints >= t.actionPointCost) {
    owner.actions.actionPoints -= t.actionPointCost;
    owner.actions.apUsedThisEncounter = true;
    ctx.emit({ type: 'ActionPointSpent', combatantId: owner.id, remaining: owner.actions.actionPoints });
  }
  if (t.actionCost === 'immediateInterrupt' || t.actionCost === 'immediateReaction') {
    owner.actions.immediateUsedRound = ctx.s.round;
    ctx.emit({ type: 'ActionSpent', combatantId: owner.id, action: 'immediate' });
  } else if (t.actionCost === 'opportunity') {
    const subject = ctx.c(p.subjectId);
    const against = subject.id === owner.id ? p.otherId ?? null : subject.id;
    owner.actions.oaUsedThisTurnAgainst.push(opportunityAllowanceKey(ctx.s, against ?? owner.id));
    ctx.emit({ type: 'ActionSpent', combatantId: owner.id, action: 'opportunity' });
  }
}

function isPlayerControlled(c: Combatant): boolean {
  return c.controller.startsWith('player:') || c.controller === 'host';
}

/** Evaluate and fire every matching trigger for this payload. Interrupt
 *  outcomes (reduceDamage, turnHitToMiss, cancelAttack, stopMovement,
 *  extraDamage) are returned to the caller to shape the event. */
/** pass69 team GAP-1: does this trigger's response do anything at all? A trigger with no effects, no power to
 *  use, no damage or defence rider, no interrupt outcome and no text to show has nothing to spend an action on. */
/** 0.8.348 (D-GRAMMAR item 3, Dark Reaping): a card whose trigger head the grammar read but whose body it could not —
 *  nothing to do, so it is never a candidate (above) and its use is never spent — SAYS that its moment came: the event
 *  happened, the body is by hand, and the use is still there (the player spends it with "mark it used" if they do it). One
 *  line per card per event, the owner's own card only (not a granted or item copy). */
function sayNotedTriggerBody(ctx: Ctx, owner: Combatant, card: TriggerDef, head: TriggerDef, power: PowerDef | null, p: TriggerPayload): void {
  if (!power || power.trigger !== card || !triggerBodyEmpty(head)) return;
  const body = notedTriggerBody(power, head);
  if (!body) return;
  const who = ctx.maybe(p.subjectId);
  const moment = who && who.id !== owner.id ? ` (${who.name})` : '';
  ctx.emit({ type: 'NotAutomated', combatantId: owner.id, powerId: power.id, where: 'trigger',
    text: `${power.name}: its trigger happened${moment}, but the engine cannot do its effect — "${body}". Do it by hand if you use it; the use is not spent` });
}

/** 0.8.351 (O-GRAMMAR-A item 3): is this the owner's own card, its body read only in part (a note with a play effect —
 *  `partialTriggerNotes`), with no seat that will be asked? Then it is held: not fired, not spent. */
function partialBodyHeld(ctx: Ctx, owner: Combatant, card: TriggerDef, head: TriggerDef, power: PowerDef | null): boolean {
  if (!power || power.trigger !== card) return false;
  // A hero's card only (a monster's statblock reaction is the monster brain's, judged by its own compile).
  if (!isPlayerControlled(owner)) return false;
  // Only a use that would be spent (an at-will bladespell spends nothing: it keeps firing with the rest said).
  if (power.usage.kind === 'atWill' || power.usage.kind === 'trait' || power.usage.kind === 'aura') return false;
  if (!partialTriggerNotes(power).length) return false;
  // A card that costs an action is offered to the seat in play (`autoPlayerReactions` off): the player chooses to spend
  // it on the part the engine does. With automatic reactions (the autopilot, the sims) the answer stands for the seat's.
  // A card nobody is ever asked about — no action and not an offer, or one that fires by itself — is held.
  const seatAsked = !head.auto && (head.actionCost !== 'none' || !!head.offer);
  void ctx;
  return !seatAsked;
}

/** 0.8.351 (O-GRAMMAR-A item 3): the held card's moment, said — what the engine could do and what it could not; the use kept. */
function sayPartialTriggerBody(ctx: Ctx, owner: Combatant, power: PowerDef, p: TriggerPayload): void {
  const who = ctx.maybe(p.subjectId);
  const moment = who && who.id !== owner.id ? ` (${who.name})` : '';
  ctx.emit({ type: 'NotAutomated', combatantId: owner.id, powerId: power.id, where: 'trigger',
    text: `${power.name}: its trigger happened${moment}, but the engine can do only part of its effect — by hand: ${partialTriggerNotes(power).join('; ')}. It was not used; use it by hand if you take it (the use is not spent)` });
}

function isEmptyResponse(t: TriggerDef): boolean {
  const then = t.then;
  if (!then) return true;
  if (then.power || then.usePower) return false;
  if (then.effects?.length) return false;
  if (t.interruptEffect) return false;
  for (const [k, v] of Object.entries(then as Record<string, unknown>)) {
    if (k === 'effects' || k === 'power' || k === 'usePower') continue;
    if (v != null && !(Array.isArray(v) && v.length === 0)) return false;
  }
  return true;
}

/**
 * Coverage batch 2 (condition.durationSpecial): the "ends when <event>" clocks (`Duration.untilTrigger`, any link of a
 * clock list). Every condition, zone and conjuration whose clock names this event ends — judged by the same `matches` /
 * `filterOk` a trigger is, with the clock's anchor as the owner. Only on the event's reaction pass (an interrupt pass
 * runs before the hit or the swing has resolved, and the extra-damage and reroll sub-passes of a hit before its damage
 * lands), and never on an event of the use that applied the effect. `fireTriggers` calls it for every event; the drop
 * points call it for the drops `fireTriggers` does not see (a monster killed, a creature dropped by nobody).
 */
export function endTriggerClocks(ctx: Ctx, p: TriggerPayload): void {
  if (p.phase === 'interrupt' || p.onlyExtraDamage || p.onlyRerolls || p.onlyImmediateInterrupts) return;
  const ends = (d: Duration): boolean => {
    for (const link of clockLinks(d)) {
      if (link.kind !== 'untilTrigger' || (link.trigger.when !== p.when && !dropEventAnswers(link.trigger.when, p.when))) continue;
      if (link.sinceAttackId && (p.attackId === link.sinceAttackId || p.duringAttackId === link.sinceAttackId)) continue;
      const anchor = ctx.maybe(link.anchorId);
      if (!anchor || !ctx.maybe(p.subjectId)) continue;
      const t: TriggerDef = { ...link.trigger, actionCost: 'none', then: {}, label: 'clock' };
      if (!matches(ctx, anchor, t, p) || !filterOk(ctx, anchor, t, p, 'clock')) continue;
      // The state that keeps it running at its event ("… in a square not adjacent to the target", "… without hitting or
      // missing it"): still beside the creature, or it was among this turn's targets.
      if (link.unless) {
        const other = ctx.maybe(link.unless.id);
        const holds = link.unless.state === 'adjacent' ? !!other && adjacent(anchor, other)
          : (anchor.history.attackedThisTurn ?? []).includes(link.unless.id);
        if (holds) continue;
      }
      return true;
    }
    return false;
  };
  for (const c of ctx.living()) for (const inst of [...c.conditions]) if (ends(inst.duration)) endCondition(ctx, c, inst.id, 'event');
  // 0.8.351 (O-REROLL-A): spent grants go, unless their use belongs to an attack still being settled.
  sweepSpentGrants(ctx, id => attackSwinging(ctx, id));
  for (const z of [...ctx.s.zones]) if (ends(z.duration)) endZone(ctx, z, 'event');
  for (const cj of [...ctx.s.conjurations]) if (ends(cj.duration)) endConjuration(ctx, cj, 'event');
}

type WindowMap = Map<string, { owner: Combatant; decision: WindowDecision; labels: string[] }>;

export function fireTriggers(ctx: Ctx, p: TriggerPayload): TriggerOutcome[] {
  return fireTriggerPasses(ctx, [withAttackFacts(ctx, p)]);
}

/** Update 2 (Track G, G-a): the events an attack CAUSES after its swing — the mover's forced move, the kill, the
 *  bloodying — carry only the attack's id; its facts are laid under the payload here (the payload's own fields keep
 *  their word). Every other event is passed as it is: the swing's own events already carry theirs. */
const CAUSED_BY_ATTACK = new Set<TriggerWhen>(['movesCreature', 'selfKills', 'bloodiesEnemy', 'bloodied', 'conditionApplied']);
function withAttackFacts(ctx: Ctx, p: TriggerPayload): TriggerPayload {
  if (!p.attackId || !CAUSED_BY_ATTACK.has(p.when)) return p;
  const f = attackFactsOf(ctx.s, p.attackId);
  if (!f) return p;
  return { ...f, usage: f.usage ?? undefined, ...p } as TriggerPayload;
}

/**
 * 0.8.330 (lane pn-damage-interrupts): several events of ONE moment, fired in order, whose seat windows are shared — an
 * attack's hit is the defender's `hit`, its allies' `allyHit` and the target's `takesDamage` before the damage lands
 * (Iron Warding beside Shield). A creature has one immediate action, so every immediate it could answer the moment with
 * rides one window (the seat picks one or declines them all), whichever event offered it; each pass still runs after
 * the one before has fired its automatic answers, exactly as separate calls did. The windows open once every pass
 * has run.
 */
export function fireTriggerPasses(ctx: Ctx, passes: TriggerPayload[]): TriggerOutcome[] {
  const out: TriggerOutcome[] = [];
  const windows: WindowMap = new Map();
  for (const p of passes) firePass(ctx, p, windows, out);
  for (const w of windows.values()) {
    ctx.s.pendingDecisions.push(w.decision);
    ctx.emit({ type: 'DecisionOpened', decision: w.decision });
    ctx.emit({ type: 'ReactionWindow', decisionId: w.decision.id, forId: w.owner.id, trigger: w.decision.trigger, options: w.labels });
  }
  return out;
}

function firePass(ctx: Ctx, p: TriggerPayload, windows: WindowMap, out: TriggerOutcome[]): void {
  endTriggerClocks(ctx, p);
  // 0.8.365 (lane Z3): what the zones do at this event ("When any ally within the zone hits an enemy, …").
  zoneEventsAnswer1206(ctx, p);
  const candidates: Candidate[] = [];
  // Deterministic owner order: initiative order first, then the rest by id.
  const owners = [...ctx.s.order.map(id => ctx.s.combatants[id]).filter((c): c is Combatant => !!c), ...Object.values(ctx.s.combatants).filter(c => !ctx.s.order.includes(c.id))];
  for (const owner of owners) {
    if (owner.status.dead || isResolvingDeath(owner) || owner.status.removed) continue;
    // A held-room creature is present in the full delve state but has not
    // joined play. Its passives cannot answer another room's turn events.
    // Alerting a room sets this flag before its door/reaction triggers run,
    // so active hazards and creatures that do not join initiative still work.
    if (!owner.status.alerted) continue;
    for (const { trigger: card, power } of allTriggers(owner)) {
      const key = `${card.feature ?? card.label}`;
      // 0.8.330 (lane pn-wrong-auto-3): the first of the card's heads this event answers ("you OR AN ALLY": `triggerHeads`).
      const trigger = triggerHeads(card).find(h => matches(ctx, owner, h, p) && filterOk(ctx, owner, h, p, key));
      if (!trigger) continue;
      if (p.onlyImmediateInterrupts && trigger.actionCost !== 'immediateInterrupt') continue;
      if (p.onlyImmediateReactions && trigger.actionCost !== 'immediateReaction') continue;
      // 0.8.359: "when you charge, the charge's movement does not provoke" was applied to the movement itself.
      if (p.when === 'charged' && isQuietChargeTrigger(trigger)) continue;
      // 0.8.359: "…would slow the enemy, you can instead daze" was settled before the condition landed (`conditionSwapBy`).
      if (p.when === 'conditionApplied' && isConditionSwapTrigger(trigger)) continue;
      // 0.8.359 (a user's run: "Boots of the Mighty Charge (power): its trigger happened, but the engine cannot do its
      // effect … Do it by hand" after every charge): the boots' "use this power when you charge" IS the charge's own
      // chooser since 0.8.339 — the cards it admits are listed there and the daily is spent when one is swung
      // (`BasicStandIn.spends`). The card has nothing to answer the `charged` event with, and nothing is left by hand.
      if (p.when === 'charged' && power && (owner.passives.basicStandIns ?? []).some(si => si.spends === power.id)) continue;
      const pay = canPay(ctx, owner, trigger, p);
      if (!pay.ok) continue;
      // 0.8.330: an attack answering a death response, aimed back at the creature making it, has nobody to hit — the
      // creature has dropped. It is not offered and not spent (a fighter's Combat Challenge against a dying zombie's
      // bite used to be why the bite was never made at all).
      if (aimsAtTheDropped(ctx, owner, trigger, p)) {
        ctx.note(`${trigger.label}: not taken — ${responseAgainst(ctx, owner, p, trigger)!.name} has already dropped`, 'info');
        continue;
      }
      // pass69 team GAP-1 (defensive): a trigger with NOTHING to do is never a candidate. One such trigger —
      // Combat Challenge's granted power, whose payload compiled empty — fired first, spent the Fighter's one
      // immediate action of the round, emitted `TriggerFired` and did nothing, and so shadowed the class
      // feature's own `markedEnemyShifts` trigger whose response is the printed melee basic attack. With
      // `autoPlayerReactions: false` it was worse: the seat was OFFERED a window that cost its immediate action
      // and produced nothing. Whatever compiles such a trigger is the bug; a trigger that can do nothing must
      // never take a resource, open a window, or push a rival aside.
      if (isEmptyResponse(trigger)) { sayNotedTriggerBody(ctx, owner, card, trigger, power, p); continue; }
      // 0.8.351 (O-GRAMMAR-A item 3): a card whose body was read only in part does not fire by itself — firing applied the
      // part read and spent the use with the rest by hand. Only the seat may take it (a window, where it chooses to spend
      // the use on the part the engine does); with nobody to ask it is said, the use kept.
      if (partialBodyHeld(ctx, owner, card, trigger, power)) { sayPartialTriggerBody(ctx, owner, power!, p); continue; }
      // 0.8.331: a re-aim with a printed pick and nobody to re-aim at does nothing — not offered, not spent.
      if (trigger.interruptEffect === 'redirect' && trigger.redirectPick && !redirectPickCandidate(ctx, owner, trigger.redirectPick, p.otherId ?? null)) continue;
      if (!firstAnswerToDrop(ctx, owner, card, p)) continue;
      candidates.push({ owner, trigger, power, key });
    }
  }
  keepOneAmongOwners(ctx, candidates, p);
  // Readied actions (RC p.196): fire when their trigger occurs; the readier
  // then moves in the order to just before the triggering creature.
  // Phase 3: each is taken as the readier's immediate action (`payReadiedImmediate`); an owner whose readied action
  // took it here has none left for the immediate triggers this same event also offered it (below). A readier that
  // cannot take an immediate action now lets the trigger pass and keeps it readied (`readiedCannotAnswer`).
  const readiedPaid = new Set<CombatantId>();
  // 0.8.330: an attack made as its maker's death response sets off no readied action — the creature it would answer has
  // dropped (the readied action stays readied for a creature still standing).
  const byTheDropped = isMakingDeathResponse(eventActorId(p));
  if (p.phase === 'reaction' && !p.onlyImmediateReactions && !byTheDropped) {
    for (const owner of owners) {
      const rd = owner.actions.readied;
      if (!rd || owner.status.dead || isResolvingDeath(owner) || owner.status.removed) continue;
      const spec = readyTriggerSpec(rd.trigger);
      if (spec.when !== p.when) continue;
      if (ctx.turnId() === owner.id) continue;
      const synthetic: TriggerDef = { when: p.when, ...(spec.who ? { who: spec.who } : {}), actionCost: 'none', then: {}, label: 'readied action' };
      if (!matches(ctx, owner, synthetic, p)) continue;
      if (rd.creatureId && p.subjectId !== rd.creatureId) continue;
      // 0.8.319 (pqb5q6fXBCvLMpaQpLHJ): "comes into my reach" is a reach the readier can swing through — an
      // enemy stepping up behind a closed door is not in it (the ready fired, found no target and was lost).
      if (spec.reach) { const s = ctx.c(p.subjectId); if (distanceBetween(owner, s) > Math.max(1, owner.reach) || !readyReachSees(ctx, owner, s)) continue; }
      const power = owner.powers.find(x => x.def.id === rd.powerId)?.def;
      if (power && readiedCannotAnswer(ctx, owner, power)) continue;
      owner.actions.readied = null;
      if (!power) continue;
      ctx.emit({ type: 'ReadiedTriggered', combatantId: owner.id, powerId: power.id });
      if (!payReadiedImmediate(ctx, owner, power)) continue;
      readiedPaid.add(owner.id);
      const subject = ctx.c(p.subjectId);
      // 0.8.317 (round 2, review): RC p.196 — "move your place in the initiative order to directly before the creature
      // or the event that triggered your readied action". The creature moving on its own turn is both; a creature
      // PUSHED on somebody else's turn (forced movement is movement, so "an enemy moves" answers it) is the event of
      // THAT turn, so the readier goes before whoever holds it — before the pushed creature it would have had a
      // second turn this round.
      const turn = ctx.turnId();
      const anchorId = turn && turn !== subject.id && ctx.s.order.includes(turn) ? turn : subject.id;
      // 0.8.317 (round 2, review): set off in the middle of an attack's swing — a hit rider's push, a swing at the
      // readier — the readied action waits for that swing to finish and is taken there with the attack parked behind
      // it (`runAfterAttackClauses`), so a window it opens pauses everything cleanly and the attack resumes after it.
      // It used to run inline in the middle of the other creature's hit riders, where nothing it opened could wait.
      const during = p.duringAttackId ?? p.attackId;
      if (during && attackSwinging(ctx, during)) {
        (ctx.s.pendingAfterAttack ??= []).push({
          attackId: during, ownerId: owner.id, targetId: subject.id, triggeringId: subject.id,
          label: `${power.name} (readied)`, effects: [],
          readied: { powerId: power.id, subjectId: subject.id, ...(rd.targets?.length ? { targetIds: [...rd.targets] } : {}), anchorId },
        });
        continue;
      }
      // 0.8.342 (round 2): set off by a seat's Move, the readied attack may wait for a window (`readiedPark`) — only where
      // nothing is running or parked yet, so a second readied action set off by the same step resolves at once.
      const park = !!p.readiedPark && !ctx.s.options.autoPlayerReactions && !frameRunning() && !ctx.s.suspended;
      const parkAt = park ? p.readiedPark!() : undefined;
      takeReadiedAction(ctx, owner, power, subject, rd.targets, anchorId, parkAt ?? undefined, park && parkAt === null);
    }
  }
  // Session F: ONE reaction window per creature per trigger moment for the
  // IMMEDIATE actions — a creature gets one immediate per round, so every
  // legal interrupt/reaction rides on the same decision (the seat picks one
  // or declines them all) instead of a queue of single-option windows.
  // Free-action and opportunity triggers are not exclusive (Power Strike and
  // Backstab may both answer one hit), so each keeps its own window.
  // 0.8.330: the map is the moment's (`fireTriggerPasses`), shared by every event fired in it.
  for (const cand of candidates) {
    const { owner, trigger, power, key } = cand;
    if (readiedPaid.has(owner.id) && (trigger.actionCost === 'immediateInterrupt' || trigger.actionCost === 'immediateReaction')) {
      out.push({ ownerId: owner.id, trigger, result: 'skipped' });
      continue;
    }
    const decided = p.decided?.has(`${owner.id}:${key}`);
    // 0.8.311: an OFFERED no-action rider (`TriggerDef.offer`) opens a window like an immediate would, so the seat
    // can hold it for a later hit; with nothing it could answer (no adjacent enemy for a melee-1 flurry) it is
    // neither offered nor fired, and its once-per-round budget stays whole.
    if (trigger.offer && trigger.offerRequires === 'adjacentEnemy' && !decided
      && !Object.values(ctx.s.combatants).some(c => c.side !== owner.side && !c.status.dead && !c.status.removed && adjacent(c, owner))) {
      out.push({ ownerId: owner.id, trigger, result: 'skipped' });
      continue;
    }
    // Lane E1 (UtnQLLbf item 2 — Blood Moon Hunger: "you can use your second wind as a free action"): an answer
    // that is only the owner's second wind is not offered once that second wind is spent (or no surge is left) — the window
    // came up on every kill, and taking it said "already used second wind this encounter".
    if (!decided && secondWindOnly(trigger) && (owner.history.secondWindUsed || owner.surges <= 0)) {
      out.push({ ownerId: owner.id, trigger, result: 'skipped' });
      continue;
    }
    let needsDecision = !trigger.auto && isPlayerControlled(owner) && (trigger.actionCost !== 'none' || trigger.offer) && !ctx.s.options.autoPlayerReactions && !decided && !p.brainAnswers;
    // Lane E1 (9roZh1E4): an automatic response that is "a melee basic attack" (Aegis of Assault, Combat
    // Challenge) is put to a seat that holds a card standing in for one (Eldritch Strike): it picks which card swings. Left
    // unanswered, the window makes the basic attack, as the automatic response always did (`timeoutUses`).
    const askStandIn = !needsDecision && trigger.auto && trigger.actionCost !== 'none' && isPlayerControlled(owner)
      && !ctx.s.options.autoPlayerReactions && !decided && !p.brainAnswers && basicStandIns(owner, trigger).length > 0;
    if (askStandIn) needsDecision = true;
    // 0.8.330 (Sneak Attack offered, WsWmnyiuDTrt46rdx9X6): an offered extra-damage rider whose lapsed window
    // USES it, on a hit made inside another action that cannot wait for an answer, is taken as it always was — the
    // damage is being applied now, and a window answered afterwards would have nothing left to add to.
    if (needsDecision && trigger.offer && trigger.offerDefault === 'use' && p.onlyExtraDamage && !p.pausable) {
      ctx.note(`${trigger.label}: taken — this hit came inside another action, which cannot wait for ${owner.name}'s answer`, 'info');
      needsDecision = false;
    }
    // 0.8.348 (D-SIGHT): a walked step's interrupt pass cannot park the walk for a seat's answer.
    if (needsDecision && p.noSeatWindow) {
      ctx.note(`${trigger.label}: not offered — ${owner.name} would be asked mid-walk, and the walk cannot wait for the answer yet; use it by hand if it applies`, 'info');
      out.push({ ownerId: owner.id, trigger, result: 'skipped' });
      continue;
    }
    // 0.8.353 (T-LOE2, plan decision 10): a seat that let this move's interrupt window go is not asked again during the move.
    if (needsDecision && p.declinedSeats?.includes(owner.id) && !p.askAgainSeats?.includes(owner.id)) {
      out.push({ ownerId: owner.id, trigger, result: 'skipped' });
      continue;
    }
    // 0.8.314 (Disruptive Strike): an offered ATTACK that the rules would refuse the moment it is accepted is
    // not offered at all. The seat sees why in the log instead of spending an encounter power on nothing.
    if (needsDecision) {
      const refusal = offeredAttackRefusal(ctx, owner, trigger, p);
      if (refusal) {
        ctx.note(`${trigger.label}: not offered — ${refusal}`, 'info');
        out.push({ ownerId: owner.id, trigger, result: 'skipped' });
        continue;
      }
    }
    if (needsDecision) {
      // A reroll offered where the use cannot pause would resolve after the
      // roll is judged and change nothing: say so instead of opening it.
      // 0.8.330: the same for the failed-save window (`addToRollNeeds`) — a save made inside another action.
      if ((p.window?.kind === 'attackRoll' || p.addToRollNeeds != null) && !p.pausable) {
        ctx.note(`${trigger.label}: not offered — this roll was made inside another action and cannot wait`, 'info');
        out.push({ ownerId: owner.id, trigger, result: 'skipped' });
        continue;
      }
      // 0.8.330 (lane pn-damage-interrupts): an interrupt on "you take damage" answered after the damage had landed would
      // change nothing. Only an attack's hit (and a miss's half damage) can wait for a seat's answer; damage anywhere else
      // (ongoing damage, a zone, an aura, an Effect line) lands at once, so the card is not offered there.
      if (p.beforeDamage && !p.pausable) {
        ctx.note(`${trigger.label}: not offered — ${p.beforeDamage === true ? 'this attack was made inside another action and cannot wait' : 'this damage is not an attack\'s hit, and the delve cannot hold it back for an answer'}; use it by hand if it applies`, 'info');
        out.push({ ownerId: owner.id, trigger, result: 'skipped' });
        continue;
      }
      const immediate = trigger.actionCost === 'immediateInterrupt' || trigger.actionCost === 'immediateReaction';
      const windowKey = immediate ? owner.id : `${owner.id}#${key}`;
      let w = windows.get(windowKey);
      if (!w) {
        const id = ctx.nextId('dc');
        // The triggering creature rides on the decision: a seat's reaction
        // resolves later (resolveReactionDecision) with the same payload the
        // trigger was evaluated with (A4) — before 0.8.248 its `target`
        // riders aimed at nobody (Unbalancing Parry, 2026-09-02).
        // 0.8.330: an ALLY's damage (`takesDamage`, the ally the subject) names the creature that dealt it as the counterpart,
        // as `executeTrigger` reads it — the seat's answer used to lose the attacker ("the triggering enemy").
        // 0.8.331: an ALLY's drop (`creatureDrops`, the ally the subject) keeps the counterpart `allyDrops` had: the creature that dropped it.
        const allyEvent = p.when === 'allyHit' || p.when === 'allyAttacked' || p.when === 'allyMissed' || p.when === 'allyBloodiesEnemy' || p.when === 'allyDrops' || p.when === 'allyUsesPower'
          || (p.when === 'creatureDrops' && p.subjectId !== owner.id && ctx.maybe(p.subjectId)?.side === owner.side && !!p.otherId)
          || p.when === 'allyHits' || p.when === 'allyMisses'
          || (p.when === 'takesDamage' && p.subjectId !== owner.id && ctx.maybe(p.subjectId)?.side === owner.side && !!p.otherId);
        // For an ally event the counterpart is the ATTACKER (the ally is `triggeringAllyId`).
        const otherId = (p.subjectId === owner.id ? p.otherId : allyEvent ? (p.otherId ?? p.subjectId) : p.subjectId) ?? null;
        const triggeringAllyId = (allyEvent || (p.when === 'creatureDrops' && ctx.maybe(p.subjectId)?.side === owner.side)) && p.subjectId !== owner.id ? p.subjectId : null;
        const base = {
          id, forId: owner.id, trigger: p.when, options: [] as WindowOption[],
          ...(p.attackId ? { attackId: p.attackId } : {}),
          ...(otherId ? { otherId } : {}),
          subjectId: p.subjectId,
          // 0.8.349 (D-ITEMS): the power whose use opened the window ("You regain the use of the power").
          ...(p.powerId ? { triggeringPowerId: p.powerId } : {}),
          // 0.8.351 (O-SIGHT-OA): the end of a move, a teleport's arrival — the banner says which.
          ...(p.moveEnd ? { moveMoment: p.moveEnd === 'all' ? 'arrival' as const : 'end' as const } : {}),
          // 0.8.353 (T-LOE2): a move's own interrupt window offers "ask me again this move".
          ...(p.walkPass ? { walkPass: true as const, ...(p.askAgainSeats?.includes(owner.id) ? { askAgain: true as const } : {}) } : {}),
          ...(triggeringAllyId ? { triggeringAllyId } : {}),
          phase: p.phase,
          ...(p.vs ? { vs: p.vs } : {}),
          // 0.8.312 (schema 75): the attack's target list rides the window (see WindowDecisionBase.targetIds).
          ...(p.targetIds ? { targetIds: [...p.targetIds] } : {}),
          ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}),
          ...(p.saveRoll ? { saveRoll: { ...p.saveRoll } } : {}),
          // 0.8.353 (O-REROLL-D): a failed check's window shows the check (`checkWindow.ts`).
          ...(checkRollShown(p) ? { checkRoll: checkRollShown(p)! } : {}),
          // 0.8.330 (review fixes 2): the damage a "you take damage" window answers before it lands, when no hit window
          // carries it (a miss's half damage) — `resolveReactionDecision` rebuilds the event with it.
          ...(p.when === 'takesDamage' && p.beforeDamage && !(p.window && p.pausable) ? { pendingDamage: { amount: p.wouldDeal ?? p.damageDealt ?? 0, types: [...(p.damageTypes ?? [])] } } : {}),
        };
        const win = p.window && p.pausable ? p.window : null;
        const offered = trigger.offer ? { ...(trigger.offerDefault === 'use' ? { timeoutUses: power?.id ?? key } : {}), ...(trigger.offerDeclineLabel ? { declineLabel: trigger.offerDeclineLabel } : {}) }
          : askStandIn ? { timeoutUses: power?.id ?? key } : {};
        const decision: WindowDecision = !win
          ? { ...base, kind: 'reaction', defaultChoice: 'decline', ...offered }
          : win.kind === 'attackRoll'
            ? { ...base, kind: 'attackRoll', natural: win.natural, bonus: win.bonus, total: win.total, defaultChoice: 'keep' }
            // 0.8.330 (Sneak Attack): an offered hit rider rides the hit window with its own decline label, and a lapsed
            // window uses it when the rider says so (`timeoutUses`), as the reaction window has since 0.8.311.
            : { ...base, kind: 'attackHit', side: win.side, attackerId: win.attackerId, targetId: win.targetId, natural: win.natural, total: win.total, outcome: win.outcome, defense: win.defense, damage: win.damage, damageTypes: [...win.damageTypes], defaultChoice: 'decline', ...offered };
        w = { owner, decision, labels: [] };
        windows.set(windowKey, w);
      }
      const powerId = power?.id ?? key;
      if (!w.decision.options.some(o => o.powerId === powerId)) {
        // 0.8.330 (lane pn-damage-interrupts): in a roll window, what the option does to the roll (the banner's words).
        const answer = p.window?.kind === 'attackRoll' || p.addToRollNeeds != null ? rollAnswerOf(trigger, p.addToRollNeeds != null, owner)
          : p.window?.kind === 'attackHit' && damageRerollSpecOf(trigger) ? damageRerollWindowAnswer(damageRerollSpecOf(trigger)!)
          // 0.8.353 (O-REROLL-D): what a card does to a failed check ("Reroll +2: Problem Solver").
          : p.when === 'skillCheckFailed' ? checkAnswerOf(trigger) : null;
        // 0.8.351 (O-REROLL-A): the banner's "+N" on a reroll counts what the answer will add to the new roll — the card's
        // own bonus and the owner's standing riders (rider dice are rolled when it is answered, not shown here).
        if (answer?.reroll && p.window?.kind === 'attackRoll' && p.addToRollNeeds == null) {
          const add = attackRerollBonus(ctx, owner, trigger, p, false);
          if (add) answer.add = add; else delete answer.add;
        }
        // 0.8.351 (O-GRAMMAR-C item 2): a card read only in part says on the offer which part stays by hand.
        const byHand = partialTriggerNotes(power);
        const byHandOpt = byHand.length ? { byHand: [...byHand] } : {};
        // 0.8.351 (O-ITEMS — Skald's Armor): a re-aim "at a creature of your choice" is one option per creature it may pick.
        const picks = redirectPickOptions(ctx, owner, trigger, p.otherId ?? null);
        // 0.8.353 (O-REROLL-C — `damageDicePick.ts`): a damage reroll whose card leaves the pick to the player ("a single
        // damage die", "up to N dice") is one option per pick, the engine's own first.
        const dicePicks = answer?.rerollDamage && p.damageDice ? dicePickOptions(damageRerollSpecOf(trigger)!, p.damageDice) : [];
        if (picks.length > 1) for (const c of picks) w.decision.options.push({ powerId, label: `${trigger.label} — onto ${c.name}`, actionCost: trigger.actionCost, redirectTo: c.id, ...byHandOpt });
        else if (dicePicks.length) for (const dp of dicePicks) w.decision.options.push({ powerId, label: `${trigger.label} — ${dp.words}`, actionCost: trigger.actionCost, ...(answer ? { answer: { ...answer } } : {}), rerollPick: [...dp.pick], dicePick: dp.words, ...byHandOpt });
        else w.decision.options.push({ powerId, label: trigger.label, actionCost: trigger.actionCost, ...(answer ? { answer } : {}), ...byHandOpt });
        // Lane E1 (9roZh1E4 — Aegis of Assault and Eldritch Strike): a response that is "a melee basic attack"
        // (`then.usePower '$mba'`, '$rba' for a ranged one) may be made with any card whose text lets it stand in for one
        // ("This power counts as a melee basic attack") — one option per such card, as the opportunity attack's window and a
        // granted basic attack's chooser already offer. Its legality is judged when it is made (the response may move first).
        if (picks.length <= 1 && !dicePicks.length) {
          for (const card of basicStandIns(owner, trigger)) {
            w.decision.options.push({ powerId, label: `${trigger.label} — with ${card.name}`, actionCost: trigger.actionCost, basicWith: card.id, ...byHandOpt });
          }
        }
        w.labels.push(trigger.label);
        // 0.8.340 (Adept's Insight, Defensive Armor): each augment tier the owner can pay for is its own option, labelled
        // with its cost; the answer carries the tier (`React.augment`) and `resolveReactionDecision` pays and applies it.
        const pp = owner.usage.pools?.pp ?? 0;
        (trigger.then.augments ?? []).forEach((tier, i) => {
          if (tier.cost > pp) return;
          // 0.8.349 (D-ITEMS): a regained use that "cannot augment it again during this encounter".
          if (owner.history.noAugmentThisEncounter?.includes(powerId)) return;
          const tiered = withAugmentTier(trigger, tier);
          const tierAnswer = p.window?.kind === 'attackRoll' || p.addToRollNeeds != null ? rollAnswerOf(tiered, p.addToRollNeeds != null, owner) : null;
          w.decision.options.push({ powerId, label: `${trigger.label} — augment ${i + 1} (${tier.cost} pp)`, actionCost: trigger.actionCost, augment: i + 1, ...(tierAnswer ? { answer: tierAnswer } : {}), ...(byHand.length ? { byHand: [...byHand] } : {}) });
        });
      }
      out.push({ ownerId: owner.id, trigger, result: 'pending', decisionId: w.decision.id });
      continue;
    }
    // 0.8.330 (review fixes 2): the candidates were gathered before any fired; one the owner's earlier answer in this pass
    // has made unpayable (its immediate spent, its card or its twin expended, its pool dry) is not made.
    if (!stillPayable(ctx, owner, trigger, power, p)) {
      out.push({ ownerId: owner.id, trigger, result: 'skipped' });
      continue;
    }
    // 0.8.348 (D-REROLL): the brain's rule for a damage reroll that must keep the new roll — only on dice under average.
    const keep = rerollsDamage(trigger);
    const dspec = keep ? damageRerollSpecOf(trigger)! : null;
    // 0.8.351 (O-REROLL-B): a partial reroll (one die, the low dice, the dice showing 1 or 2) or a crit's extra dice — the
    // dice-level rule (`brainTakesDiceReroll`); the whole non-crit roll keeps the 0.8.348 rule.
    const partial = !!dspec && ((dspec.dice ?? 'all') !== 'all' || !p.damageRoll || p.damageDice?.[0]?.part === 'crit');
    if (keep && partial && p.damageDice && !brainTakesDiceReroll(dspec!, p.damageDice)) {
      out.push({ ownerId: owner.id, trigger, result: 'skipped' });
      continue;
    }
    if (keep && !partial && p.damageRoll && !brainTakesDamageReroll(keep, p.damageRoll.rolled, p.damageRoll.average)) {
      out.push({ ownerId: owner.id, trigger, result: 'skipped' });
      continue;
    }
    // 0.8.351 (O-LEADERS, the startOfEncounter audit): a costly start-of-encounter card that is only partly automated is
    // not taken by itself (Krylanthi Cloak).
    if (skipCostlyPartialStart(ctx, owner, trigger, power ? { def: power } : null, p.when)) {
      out.push({ ownerId: owner.id, trigger, result: 'skipped' });
      continue;
    }
    // 0.8.348 (D-RUNS): a standsAlone trigger (an action point's own feature) opens the seat's window instead of acting.
    out.push(executeTrigger(ctx, owner, trigger, power, p, key, !!p.standsAlone && !ctx.s.suspended));
  }
}

/**
 * A monster's own death response — "Trigger: The zombie drops to 0 hit points" — paid at its printed cost while its
 * death is booked, queued, and made once the damage that dropped it has finished (attack.ts `drainDeathResponses`).
 *
 * 0.8.330 (Clamping Bite Death Chomp, Dying Shriek, Savage Demise — the most-hit monster lines in real-play telemetry
 * since 0.8.321, 13 hits in 28 runs): the lane used to take only an automatic immediate-REACTION close burst that dealt
 * damage and nothing else, and only when no other creature on the board had a trigger outside a short list, a readied
 * action or a condition. A human's Heroic Effort, a fighter's Combat Challenge or a mark on the monster refused it, so
 * at a real table the monster simply died and nobody faced its response. Now:
 *  - the printed cost is the gate, as for any trigger (`canPay`): an immediate interrupt or reaction — not on the
 *    monster's own turn, not with its immediate spent, not dazed or stunned; a free action — while it could act and is
 *    not dominated; no action — always. A response the cost forbids is simply not taken, as at the table;
 *  - the response may be an attack of any shape (a melee bite with a rider, a burst, a blast), an effect-only response
 *    made through its own card (a burst of damage, a penalty on each adjacent enemy), or "the orc takes a standard
 *    action" (the engine makes its basic attack);
 *  - the other creatures' hooks are not a reason to refuse: hero windows the response opens pause and resume it as for
 *    any monster attack (the queue and the attack frame persist), and what they cannot do to a creature that has
 *    dropped is held back where it fires (`fireTriggers`).
 * What the engine still cannot do says so, naming the reason (`deathResponsePlan`).
 */
export function fireMonsterDeathBurst(ctx: Ctx, owner: Combatant, byId: CombatantId | null): void {
  if (!isResolvingDeath(owner) || owner.kind !== 'monster' || owner.status.dead || owner.status.removed) return;
  for (const { trigger, power } of allTriggers(owner)) {
    if (trigger.when !== 'drops' || (trigger.who && trigger.who !== 'self')) continue;
    const key = trigger.feature ?? trigger.label;
    // An immediate interrupt answers the drop before it resolves; everything else follows it (RC p.268). Both are made
    // once the damage packet has finished — the monster has no later moment.
    const payload: TriggerPayload = { when: 'drops', subjectId: owner.id, otherId: byId, phase: trigger.actionCost === 'immediateInterrupt' ? 'interrupt' : 'reaction' };
    if (!matches(ctx, owner, trigger, payload) || !filterOk(ctx, owner, trigger, payload, key) || !canPay(ctx, owner, trigger, payload).ok) continue;
    // RC p.230: a dominated creature takes no action of its own accord — its free-action response is not taken.
    if (trigger.actionCost === 'free' && has(owner, 'dominated')) {
      ctx.note(`${trigger.label}: not taken — ${owner.name} is dominated`, 'info');
      continue;
    }
    const plan = deathResponsePlan(ctx, owner, trigger, power);
    if (typeof plan === 'string') {
      ctx.emit({ type: 'NotAutomated', combatantId: owner.id, ...(power ? { powerId: power.id } : {}), where: 'trigger', text: `${trigger.label}: not automated — ${plan}` });
      continue;
    }
    executeTrigger(ctx, owner, trigger, power, payload, key, false, plan);
  }
}

/** 0.8.330: effect kinds a creature that has dropped still lays on OTHER creatures as its death response. */
const TERMINAL_EFFECT_KINDS = new Set<Effect['kind']>(['damage', 'ongoing', 'condition', 'saveGroup', 'defenseBonus', 'attackPenalty',
  'knockProne', 'forcedMove', 'heal', 'modifier', 'vulnerable', 'grantCA', 'when', 'choose']);
/** …and the ones among them whose unnamed subject is the user itself (effects.ts `e.who ?? 'self'`). */
const SELF_DEFAULT_KINDS = new Set<Effect['kind']>(['defenseBonus', 'modifier']);

/** 0.8.330: why a death response's effects cannot be made by a creature that has dropped, or null when they can. What
 *  it lays on others it still lays; what it would do for ITSELF (move, heal, take a stance, use another power, build a
 *  zone it must keep up) has no creature to happen to. */
function terminalEffectsProblem(list: readonly Effect[] | undefined): string | null {
  for (const e of list ?? []) {
    if (e.kind === 'usePower') return `it uses another power (${e.power}) as it drops, which the engine does not make for a creature that has dropped yet`;
    if (!TERMINAL_EFFECT_KINDS.has(e.kind)) return `its "${e.kind}" effect is made by or for the creature that dropped, which the engine does not do yet`;
    const who = (e as { who?: string }).who;
    if (who === 'self' || (who == null && SELF_DEFAULT_KINDS.has(e.kind))) return `its "${e.kind}" effect falls on the creature that dropped itself`;
    if (e.kind === 'when') { const inner = terminalEffectsProblem(e.then) ?? terminalEffectsProblem(e.else); if (inner) return inner; }
    if (e.kind === 'choose') {
      const inner = terminalEffectsProblem(e.then) ?? (e.options ?? []).map(o => terminalEffectsProblem(o.then)).find(x => !!x) ?? null;
      if (inner) return inner;
    }
  }
  return null;
}

/**
 * 0.8.330: how a death response is made — the entries queued for it — or the reason the engine cannot make it.
 * Guards kept, each for a real hazard:
 *  - a seat's creature: its controller would choose how the response is made, and no window is opened for a creature
 *    that has dropped (`isPlayerControlled`);
 *  - the moment: the drop must happen where the response can follow at once — inside an action, a window's answer or a
 *    host command (`withDeathResponseBoundary`, commands.ts), or at the start of the monster's own turn. A drop while a
 *    turn is ENDING (a zone, a failed save) is refused: the next turn would begin before the response was made, and what
 *    lasts "until the start of your next turn" would already be gone when it landed;
 *  - the body: an attack that moves the user before or between its swings, a secondary attack, a sustained power, or
 *    effects the dropped creature would make for itself (`terminalEffectsProblem`).
 */
function deathResponsePlan(ctx: Ctx, owner: Combatant, trigger: TriggerDef, power: PowerDef | null): PendingDeathResponse[] | string {
  // 0.8.367 (lane S): a summon's "must make the following attack" as it drops asks its seat nothing (summonRules1212.ts).
  if (isPlayerControlled(owner) && !summonDropResponseNeedsNoSeat(owner, trigger)) return `${owner.name} is a seat's creature, and the engine does not yet ask a seat how a creature that has dropped makes its response`;
  const boundary = deathResponseBoundary(ctx);
  if (ctx.s.turnStage === 'end') return `${owner.name} dropped as a turn was ending, and the engine cannot yet hold the next turn back for the response`;
  if (!boundary || boundary.allowed === false) return `${owner.name} dropped during ${boundary ? `a ${boundary.command} command` : 'engine work outside any command'}, where the engine cannot yet make a response`;
  if (boundary.allowed === 'turnStart' && !(ctx.s.turnStage === 'start' && ctx.turnId() === owner.id)) {
    return `${owner.name} dropped during a turn change, and the engine cannot yet hold the next turn back for the response`;
  }
  const base = { ownerId: owner.id, triggeringId: null, label: trigger.label, ...(trigger.actionCost === 'none' ? { noAction: true as const } : {}) };
  const then = trigger.then;
  const entries: PendingDeathResponse[] = [];
  const effects = (then.effects ?? []).filter(e => e.kind !== 'afterTriggeringAttack');
  if ((then.effects ?? []).some(e => e.kind === 'afterTriggeringAttack') || trigger.interruptEffect || then.addToRoll || then.addToRollDice || then.extraDamage || then.reduceDamage || then.halveDamage || then.onMiss?.length) {
    return 'its response shapes another attack, and a creature that has dropped has none to shape';
  }
  // "Effect (Free Action): The orc takes a standard action." — and nothing else.
  if (effects.length === 1 && effects[0].kind === 'regainAction' && effects[0].action === 'standard' && !then.power && !then.usePower) {
    return [{ ...base, standardAction: true }];
  }
  if (effects.length) {
    const problem = terminalEffectsProblem(effects);
    if (problem) return problem;
    // The card's own Effect line IS this list (a monster card printed "Effect (No Action): Close burst 1 (enemies in the
    // burst). Each target takes 10 necrotic damage"): use the card, so its area picks who the effects reach. Without
    // such a card the effects fall where a trigger's do — on the creature that dropped it.
    const card = power && !then.power && !then.usePower && JSON.stringify(power.effect) === JSON.stringify(then.effects) ? power : null;
    entries.push(card ? { ...base, power: card } : { ...base, effects });
  }
  const response = then.power ?? resolveUsePower(owner, then.usePower);
  if (then.usePower && !response) return `it names a power (${then.usePower}) the creature does not have`;
  if (response) {
    if (response.before?.length || response.betweenAttacks?.length) return `${response.name} moves the creature before or between its attacks`;
    if (response.secondary) return `${response.name} has a secondary attack, which the engine does not make for a creature that has dropped yet`;
    if (response.sustain) return `${response.name} is sustained, and a creature that has dropped sustains nothing`;
    const problem = terminalEffectsProblem([...response.hit, ...response.miss, ...response.effect]);
    if (problem) return problem;
    entries.push({ ...base, power: response });
  }
  if (entries.length) return entries;
  return then.text ? `it reads "${then.text}", which the engine does not make yet` : 'it has no response the engine can read';
}

/**
 * Take a readied action (RC p.196) and move the readier in the order to just before `anchorId`. Target rule
 * (ENGINE-SEMANTICS): the triggering creature when it is a legal target, else the named targets, else whatever the
 * engine finds. 0.8.317 (round 2, review): `parent` parks the flow the action was set off in (an attack waiting at the
 * end of a swing) behind the readied use, so a window the use opens pauses both; `paused` says it did.
 */
export function takeReadiedAction(ctx: Ctx, owner: Combatant, power: PowerDef, subject: Combatant, named: CombatantId[] | undefined, anchorId: CombatantId, parent?: SuspendedCommand,
  /** 0.8.342 (round 2): the attack may park on a window with nothing behind it (a readied action set off as a move ends). */
  standalone = false): { paused: boolean } {
  let paused = false;
  if (canAct(owner) && !owner.status.dead && !owner.status.removed) {
    const subjectOk = !subject.status.dead && power.targets.count !== 'each' && checkPowerUse(ctx, owner, power, { free: true, targetIds: [subject.id], noProvoke: true }).plan.targets.length > 0;
    const targets = subjectOk ? [subject.id] : named && named.length ? named : undefined;
    // 0.8.318 (round 3): a seat places its readied blast or burst, the way it places an answered area response (the
    // engine's placement is the window's first option and its timeout). The flow it was set off in — an attack parked
    // behind it — waits for the answer; set off anywhere else, the window stands on its own.
    const anchorId = seatPlacesArea(ctx, owner) ? askResponseAnchor(ctx, owner, power, targets, null, false, `${power.name} (readied)`, { noProvoke: true, autoTarget: true }) : null;
    if (anchorId) {
      if (parent?.kind === 'attack') { ctx.s.suspended = { ...parent, decisionId: anchorId, decisionIds: [anchorId] }; paused = true; }
    } else {
      const res = usePowerNow(ctx, owner, power, { free: true, targetIds: targets, noProvoke: true, autoTarget: true, ...(parent ? { parent } : standalone ? { nested: true } : {}) });
      paused = !!res.paused;
    }
  } else {
    ctx.note(`${owner.name}'s readied ${power.name} is lost — ${owner.name} cannot act`, 'info');
  }
  if (ctx.s.order.includes(owner.id) && ctx.s.order.includes(anchorId) && owner.id !== anchorId) {
    const curId = ctx.turnId();
    ctx.s.order = ctx.s.order.filter(x => x !== owner.id);
    const at = ctx.s.order.indexOf(anchorId);
    ctx.s.order.splice(at, 0, owner.id);
    if (curId) ctx.s.turnIndex = ctx.s.order.indexOf(curId);
    ctx.emit({ type: 'OrderSet', order: [...ctx.s.order] });
  }
  return { paused };
}

/**
 * Phase 3 (PHB p.268; the rules call on the immediate budget): a readied action taken when its trigger occurs is an
 * immediate action — it needs the readier's one immediate and spends it. A readier that has already taken one since its
 * own turn began cannot answer the trigger, and the readied action is lost: no immediate comes back before the start of
 * its next turn, and the readied action ends there (turns.ts `loseUnusedReadied`). A readier that cannot take an
 * immediate action at all right now keeps it (`readiedCannotAnswer`).
 */
function payReadiedImmediate(ctx: Ctx, owner: Combatant, power: PowerDef): boolean {
  if (immediateSpent(owner)) {
    ctx.note(`${owner.name}'s readied ${power.name} is lost — ${owner.name} has already taken an immediate action since its last turn began`, 'info');
    return false;
  }
  owner.actions.immediateUsedRound = ctx.s.round;
  ctx.emit({ type: 'ActionSpent', combatantId: owner.id, action: 'immediate', powerId: power.id });
  return true;
}

/**
 * Phase 3 (PHB, Dazed, quoted from memory: "You can't take immediate actions or opportunity actions"): a readied action
 * is taken as an immediate action when its trigger occurs, so a readier that cannot take one right now — dazed or
 * dominated, stunned, unconscious, whatever `canTakeImmediate` refuses (the gate `canPay` holds every immediate trigger
 * to) — cannot answer the trigger. The trigger passes and the action stays readied: a later trigger sets it off if the
 * readier recovers first, and otherwise it is lost at the start of the readier's next turn (turns.ts
 * `loseUnusedReadied`). A dazed readier used to take it anyway; a stunned one had it thrown away, its immediate spent.
 */
function readiedCannotAnswer(ctx: Ctx, owner: Combatant, power: PowerDef): boolean {
  if (canTakeImmediate(owner)) return false;
  const why = whyCannotAct(owner)
    ?? `${owner.name} is ${has(owner, 'dominated') ? 'dominated' : has(owner, 'dazed') ? 'dazed' : 'barred from immediate actions'}`;
  ctx.note(`${owner.name}'s readied ${power.name} is not taken — ${why}; it stays readied`, 'info');
  return true;
}

/** The engine event each Ready vocabulary word listens to (a raw TriggerWhen passes through). */
export function readyTriggerSpec(trigger: ReadyTrigger | TriggerWhen | string): { when: TriggerWhen; who?: TriggerDef['who']; reach?: boolean } {
  switch (trigger) {
    case 'enemyEndsAdjacent': return { when: 'enemyEndsAdjacent' };
    case 'enemyEntersReach': return { when: 'enemyMovesAdjacent', reach: true };
    case 'attacksMe': return { when: 'afterAttack', who: 'enemy' };
    case 'enemyMoves': return { when: 'moved', who: 'enemy' };
    case 'doorOpens': return { when: 'doorOpened', who: 'any' };
    case 'creatureActs': return { when: 'startOfTurn', who: 'any' };
    default: return { when: trigger as TriggerWhen };
  }
}

/** 0.8.319: line of effect from the readier to a creature in its reach (the melee legality's own test). */
function readyReachSees(ctx: Ctx, owner: Combatant, subject: Combatant): boolean {
  const t = ctx.terrain();
  return meleeLineOfEffect(t, owner.pos, owner.sizeCells, subject.pos, subject.sizeCells);
}

/**
 * 0.8.319 (pqb5q6fXBCvLMpaQpLHJ, "Monster opening door next to me doesn't trigger my
 * readied action to attack enemies that come within range?"): a door opening puts an enemy into a readier's reach without
 * anybody moving. A readied "an enemy comes into my reach" (`enemyEntersReach`) is set off by it when the enemy stands
 * within the readier's reach with line of effect NOW and had none while the door was shut — whoever opened the door.
 * Called with the door already open; the closed door's view is read by shutting it for the comparison.
 */
export function fireReadiedReachOnDoor(ctx: Ctx, doorId: string): void {
  const door = ctx.s.battlefield.doors.find(d => d.id === doorId);
  if (!door || door.state !== 'open') return;
  const turn = ctx.turnId();
  const readiers = ctx.living().filter(o => !!o.actions.readied && readyTriggerSpec(o.actions.readied.trigger).reach
    && readyTriggerSpec(o.actions.readied.trigger).when === 'enemyMovesAdjacent' && turn !== o.id && !isResolvingDeath(o));
  if (!readiers.length) return;
  const inReach = (): Array<[Combatant, Combatant]> => {
    const out: Array<[Combatant, Combatant]> = [];
    for (const owner of readiers) for (const e of ctx.living()) {
      if (e.side === owner.side || e.kind === 'object' || !adjacent(e, owner) || distanceBetween(owner, e) > Math.max(1, owner.reach)) continue;
      if (readyReachSees(ctx, owner, e)) out.push([owner, e]);
    }
    return out;
  };
  const now = inReach();
  if (!now.length) return;
  door.state = 'closed'; ctx.invalidateTerrain();
  const before = new Set(inReach().map(([o, e]) => `${o.id}|${e.id}`));
  door.state = 'open'; ctx.invalidateTerrain();
  const passed = new Set<CombatantId>();   // one note for a readier that cannot answer, however many came into reach
  for (const [owner, subject] of now) {
    const rd = owner.actions.readied;
    if (!rd || passed.has(owner.id) || before.has(`${owner.id}|${subject.id}`) || (rd.creatureId && rd.creatureId !== subject.id)) continue;
    if (owner.status.dead || owner.status.removed || subject.status.dead) continue;
    const power = owner.powers.find(x => x.def.id === rd.powerId)?.def;
    if (power && readiedCannotAnswer(ctx, owner, power)) { passed.add(owner.id); continue; }
    owner.actions.readied = null;
    if (!power) continue;
    ctx.emit({ type: 'ReadiedTriggered', combatantId: owner.id, powerId: power.id });
    if (!payReadiedImmediate(ctx, owner, power)) continue;
    // RC p.196: before the creature whose event set it off — the one opening the door, on its own turn.
    const anchorId = turn && ctx.s.order.includes(turn) ? turn : subject.id;
    takeReadiedAction(ctx, owner, power, subject, rd.targets, anchorId);
  }
}

/** Appendix D #10: the ally adjacent to the owner an attack is redirected to
 *  (the least valuable first: minions, then the lowest hit points). */
function redirectCandidate(ctx: Ctx, owner: Combatant): Combatant | null {
  const cands = ctx.living().filter(c => c.id !== owner.id && c.side === owner.side && c.kind !== 'object' && adjacent(c, owner) && !c.status.dying);
  cands.sort((a, b) => (a.groupRole === 'minion' ? 0 : 1) - (b.groupRole === 'minion' ? 0 : 1) || a.hp - b.hp || byCodePoint(a.id, b.id));
  return cands[0] ?? null;
}

/** 0.8.318 (round 3): may this creature's seat place an area use the engine would otherwise place itself (a readied
 *  action, a granted free use)? A seat, in table mode or with player reactions not automatic — the gate of the other
 *  placement windows (`askForAreaAnchor`). */
export function seatPlacesArea(ctx: Ctx, owner: Combatant): boolean {
  const decider = owner.ownerId ? (ctx.maybe(owner.ownerId) ?? owner) : owner;
  return isPlayerControlled(decider) && (ctx.s.options.mode === 'table' || !ctx.s.options.autoPlayerReactions);
}

/** Run one trigger's response (after legality). */
/**
 * 0.8.317 (E1): open the seat's placement window for an area response it has just said yes to — a close blast's anchor
 * or an area burst's centre (`areaPlacementOptions`, whose first option is the engine's own pick). Null when the power
 * is not a blast or an area burst, when the owner is not a seat, or when there is nothing to choose between.
 */
export function askResponseAnchor(ctx: Ctx, owner: Combatant, power: PowerDef, targetIds: CombatantId[] | undefined, triggeringId: CombatantId | null, isOA: boolean, label: string,
  owed: Pick<NonNullable<Extract<Decision, { kind: 'areaAnchor' }>['pendingUse']>, 'refund' | 'stopOnHit' | 'deferred' | 'noProvoke' | 'autoTarget' | 'prepaid'> = {}): string | null {
  if (power.area.kind !== 'closeBlast' && power.area.kind !== 'areaBurst') return null;
  if (!isPlayerControlled(owner)) return null;
  // 0.8.317 (E1 fix round): a response that takes a SET NUMBER of targets is aimed at the triggering creature, so every
  // placement offered catches it — the use it names never refuses for "not in the area". An "each creature in the
  // blast" response takes whoever the placement catches.
  const named = targetIds && power.targets.count !== 'each' ? targetIds : [];
  const options = areaPlacementOptions(ctx, owner, power, targetIds?.[0] ?? null, named);
  if (options.length < 2) return null;
  const id = ctx.nextId('dc');
  const blast = power.area.kind === 'closeBlast';
  const decision: Decision = {
    id, kind: 'areaAnchor', forId: owner.id, actorId: owner.id,
    reason: `${label}: where ${blast ? `does the blast ${power.area.size} fall` : `is the burst ${power.area.size} centred`}?`,
    area: power.area, options,
    ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}),
    defaultChoice: 'engine',
    pendingUse: {
      power,
      // The creature the response was aimed at rides the use whatever the count: the engine's own placement (a
      // timeout, the host) centres an area burst on it, exactly as the response did before a seat could be asked.
      ...(targetIds?.length ? { targetIds: [...targetIds] } : {}),
      ...(triggeringId ? { triggeringId } : {}),
      ...(isOA ? { isOpportunityAttack: true } : {}),
      ...(owed.refund ? { refund: owed.refund } : {}),
      ...(owed.stopOnHit ? { stopOnHit: true } : {}),
      ...(owed.deferred?.length ? { deferred: owed.deferred } : {}),
      ...(owed.noProvoke ? { noProvoke: true } : {}),
      ...(owed.autoTarget ? { autoTarget: true } : {}),
      ...(owed.prepaid ? { prepaid: true } : {}),
    },
  };
  ctx.s.pendingDecisions.push(decision);
  ctx.emit({ type: 'DecisionOpened', decision });
  return id;
}

/**
 * 0.8.317 (E1 fix round): hand back what an ANSWERED response charged when the seat's placement turns out to be one its
 * use cannot make (the creature it was aimed at has moved out of the area since the window opened, the owner can no
 * longer act) — the same refund a refused response has had since 0.8.314: the card's use, the immediate or
 * opportunity action it paid, and this trigger's own fired-record. Only what THIS response paid comes back.
 */
export function refundAnsweredResponse(ctx: Ctx, owner: Combatant, r: NonNullable<NonNullable<Extract<Decision, { kind: 'areaAnchor' }>['pendingUse']>['refund']>): void {
  if (r.expendedPowerId) {
    const inst = owner.powers.find(x => x.def.id === r.expendedPowerId);
    // 0.8.330: exactly what the trigger spent (a pool draw, one use, the card); a decision saved before it, the card.
    if (inst && r.spentUse) { refundUseOf(owner, inst, r.spentUse); ctx.emit({ type: 'PowerRecharged', combatantId: owner.id, powerId: inst.def.id, powerName: inst.def.name, reason: 'notExpended' }); }
    else if (inst?.expended) { inst.expended = false; ctx.emit({ type: 'PowerRecharged', combatantId: owner.id, powerId: inst.def.id, powerName: inst.def.name, reason: 'notExpended' }); }
  }
  // Phase 3 (PHB p.268): spent means spent since the owner's own turn began, not this round — so only an immediate
  // this payment took (it had one before) goes back.
  if (immediateSpent(owner) && r.immediateUsedRound == null) owner.actions.immediateUsedRound = null;
  for (const k of r.oa) {
    const at = owner.actions.oaUsedThisTurnAgainst.lastIndexOf(k);
    if (at >= 0) owner.actions.oaUsedThisTurnAgainst.splice(at, 1);
  }
  for (const list of [owner.history.triggersFiredThisTurn, owner.history.triggersFiredAnyTurn ?? [], owner.history.triggersFiredThisRound, owner.history.triggersFiredThisEncounter]) {
    const at = list.lastIndexOf(r.key);
    if (at >= 0) list.splice(at, 1);
  }
  // 0.8.351 (O-REROLL-A): the grant the answer spent is restored with it.
  if (r.grant) handBackGrant(ctx, r.grant.holderId, r.grant.id);
}

export function executeTrigger(ctx: Ctx, owner: Combatant, trigger: TriggerDef, power: PowerDef | null, p: TriggerPayload, key: string, allowEffectChoices = false, terminal: readonly PendingDeathResponse[] | false = false, seatAnswered = false): TriggerOutcome {
  const subject = ctx.c(p.subjectId);
  const other = ctx.maybe(p.otherId);
  // The creature the response is aimed at.
  // 0.8.330 (lane pn-wrong-auto-3): a card whose target is the creature the attack struck ("Target: The character who was
  // hit" — `bodyTarget 'struck'`) is aimed at it: the owner's side of the event — the user on its own half, the ally on
  // the ally's. It had been aimed at the attacker (Dancing Shadows' concealment went to the enemy).
  const struck = trigger.bodyTarget === 'struck'
    ? (subject.side === owner.side ? subject : other && other.side === owner.side ? other : null) : null;
  const dropCause = struck ? null : allyDropCauseTarget(ctx, owner, trigger, p, power);
  const against = struck ? struck
    : dropCause ? dropCause
    // 0.8.353 (O-FLIGHT-C): an any-attack head is aimed at the creature hit.
    : p.when === 'hit' && trigger.filter?.anyAttack ? other
    : p.when === 'hit' || p.when === 'missed' || p.when === 'crit' || p.when === 'afterAttack'
    ? (subject.id === owner.id ? other : subject)
    : p.when === 'allyHit' || p.when === 'allyAttacked' || p.when === 'allyHits' || p.when === 'allyMisses'
      ? other
      : subject.id === owner.id ? other : subject;
  // 0.8.314: what this response is about to cost, so a refusal can hand it all back (see below).
  const spent = { immediateUsedRound: owner.actions.immediateUsedRound, oa: [...owner.actions.oaUsedThisTurnAgainst] };
  payCost(ctx, owner, trigger, p);
  owner.history.triggersFiredThisTurn.push(key);
  if (trigger.filter?.oncePerAttack && p.attackId) owner.history.triggersFiredThisTurn.push(`${key}@${p.attackId}`);
  if (trigger.filter?.oncePerAnyTurn) (owner.history.triggersFiredAnyTurn ??= []).push(key);
  owner.history.triggersFiredThisRound.push(key);
  owner.history.triggersFiredThisEncounter.push(key);
  ctx.emit({ type: 'TriggerFired', ownerId: owner.id, label: trigger.label, when: p.when, againstId: against?.id ?? null, ...(p.attackId ? { attackId: p.attackId } : {}) });
  // 0.8.351 (O-REROLL-A): the answer of a grant with a spend rule spends it (and is recorded on it).
  if (trigger.grantId) spendGrant(ctx, owner, trigger.grantId, p.attackId);
  // 0.8.353 (O-REROLL-D — Fading Sneak, Honeyed Words): the power the answer costs is expended.
  spendExpends(ctx, owner, trigger);
  // 0.8.348 (D-GRAMMAR item 3): a card whose body the engine read only in part says the rest as it fires (No Surrender's heal).
  if (power && power.trigger?.label === trigger.label && !terminal) {
    const rest = triggerBodyNotes(power);
    if (rest.length) ctx.emit({ type: 'NotAutomated', combatantId: owner.id, powerId: power.id, where: 'trigger', text: `${power.name}: by hand — ${rest.join('; ')}` });
  }
  // 0.8.330 (War Cry): the card is spent ONE use — the use its own rules count (a pool draw, one of several uses, the
  // card) — and a response that is this very card spends nothing more (`prepaid` below). It had expended the whole card
  // here and the response's use spent it again.
  let spentHere: SpentUse | null = null;
  if (power && power.usage.kind !== 'atWill' && power.usage.kind !== 'trait' && power.usage.kind !== 'aura') {
    const inst = owner.powers.find(x => x.def.id === power.id);
    if (inst && !inst.expended) spentHere = spendUseOf(ctx, owner, inst, power);
  }
  const expendedHere = !!spentHere;
  const outcome: TriggerOutcome = { ownerId: owner.id, trigger, result: 'fired' };
  // 0.8.330: a death response is paid and recorded here, and made once the damage that dropped its owner has finished
  // (`fireMonsterDeathBurst` planned it; attack.ts `drainDeathResponses` makes it). Nothing of it lands inside the
  // damage packet — its effects included.
  if (terminal) {
    const triggeringId = subject.id === owner.id ? (other?.id ?? null) : subject.id;
    ctx.s.deathResponsePending = true;
    (ctx.s.pendingDeathResponses ??= []).push(...terminal.map(t => ({ ...t, triggeringId })));
    return outcome;
  }
  // 'triggering' = the creature that caused the event: the attacker for the
  // ally* events (the hit/attacked/missed ally is 'triggeringAlly'), else the
  // counterpart of the owner.
  // SC2: an ALLY's damage event ("an ally within 5 squares of you takes damage from an enemy attack") — the creature
  // that caused it is the source of the damage, so "the enemy that damaged the target" resolves to the attacker.
  const allyEvent = p.when === 'allyHit' || p.when === 'allyAttacked' || p.when === 'allyMissed' || p.when === 'allyHits' || p.when === 'allyMisses'
    || (p.when === 'takesDamage' && subject.id !== owner.id && subject.side === owner.side && !!other && other.side !== owner.side);
  // 0.8.351 (Fearless Rescue): an ally's drop answered against its cause — "the triggering enemy" is the cause.
  // 0.8.353 (O-FLIGHT-C): an any-attack head answers about the creature HIT (the payload's other), whoever swung.
  const triggeringId = trigger.filter?.anyAttack && p.when === 'hit' ? (other?.id ?? null)
    : subject.id === owner.id ? (other?.id ?? null) : allyEvent || dropCause ? (other?.id ?? subject.id) : subject.id;
  const triggeringAllyId = subject.id !== owner.id && subject.side === owner.side ? subject.id : null;
  // 0.8.317 (E1, Compelling Blade): a granted trigger whose body names the GRANTING power's target ("… and then
  // slide the target 1 square into the space you left") runs with that creature as its target; the creature whose
  // event fired it stays `triggeringId`. A bound target that has since died or left names nobody — the body does not
  // wander onto the triggering creature instead.
  const bound = trigger.bodyTargetId ? ctx.maybe(trigger.bodyTargetId) : null;
  const bodyTarget = bound && !bound.status.dead && !bound.status.removed ? bound : null;
  const triggeringTypes = p.damageTypes ? p.damageTypes.filter(t => !trigger.filter?.damageType || trigger.filter.damageType.includes(t)) : null;
  // Update 2 (Track G, G-d): the owner's own miss is what set this off — damage its answer deals to the creature it
  // missed is the missed attack's damage (the minion rule: a missed attack never damages a minion — Hammer Rhythm,
  // Scimitar Dance against a minion deal nothing).
  const missedTargetId = (p.when === 'missed' || p.when === 'missedAll') && subject.id === owner.id && other ? other.id : null;
  const env = { actorId: owner.id, targetId: trigger.bodyTargetId ? (bodyTarget?.id ?? null) : (against?.id ?? null), triggeringId, triggeringAllyId, attackId: p.attackId, powerName: trigger.label, label: trigger.label, where: 'trigger' as const, attackKind: null, attackVs: p.vs ?? null, triggeringDamage: p.damageDealt ?? null, effectId: p.effectId ?? null, powerId: power?.id,
    // 0.8.349 (D-ITEMS): the power whose use fired this trigger ("You regain the use of the power").
    ...(p.powerId ? { triggeringPowerId: p.powerId } : {}),
    // 0.8.353 (T-ALLYSHIFT, Blurred Step): the square the triggering creature is stepping into (an event fired before it lands).
    ...(p.toPos ? { triggeringToPos: { x: p.toPos.x, y: p.toPos.y } }
      // 0.8.354 (FNoUBLfWSS3xl4K5JSCw, Blurred Step): a defender answering its MARK's finished shift follows it —
      // the square the mark shifted into is where it now stands.
      : p.when === 'moved' && p.moveMode === 'shift' && trigger.filter?.onlyIfMarkedByMe && subject.id !== owner.id ? { triggeringToPos: { x: subject.pos.x, y: subject.pos.y } } : {}),
    // Lane E1 (Slashing Wake): the square a move left — "enemies adjacent to that square".
    ...(p.when === 'moved' && p.fromPos ? { triggeringFromPos: { x: p.fromPos.x, y: p.fromPos.y } } : {}),
    // 0.8.351 (O-ITEMS — Phrenic Armor, Bolstering Weapon): "each enemy in a close burst 1 centered on you" in the body.
    ...((): { areaCells?: Cell[] } => { const cells = triggerAreaCells(ctx, owner, trigger, power); return cells ? { areaCells: cells } : {}; })(),
    // 0.8.297 (Flurry of Blows): the triggering attack's whole target list, for "wasn't targeted by the triggering attack".
    ...(p.targetIds ? { attackTargetIds: [...p.targetIds] } : {}),
    // 0.8.318 (owed round, Cosmic Vengeance): "If that hit was also a critical hit, …".
    ...(p.crit ? { triggeringCrit: true } : {}),
    // 0.8.330 (Furious Assault): "1[W] extra damage if it's a weapon attack or 1d8 extra damage if it isn't".
    ...(p.weaponAttack != null ? { triggeringWeaponAttack: p.weaponAttack } : {}),
    // 0.8.330 (lane pn-damage-interrupts): "resist 10 to the triggering damage type" — the damage's types, narrowed to
    // the ones the trigger names.
    ...(triggeringTypes ? { triggeringDamageTypes: triggeringTypes } : {}),
    ...(missedTargetId ? { missedTargetId } : {}),
    // 0.8.357 (`who: 'triggeringEnemy'`): the event's enemy — its subject when an enemy acted, else its counterpart.
    ...((): { triggeringEnemyId?: CombatantId } => {
      const foe = subject.side !== owner.side ? subject : other && other.side !== owner.side ? other : null;
      return foe ? { triggeringEnemyId: foe.id } : {};
    })(),
    // A response which also launches a power needs its own continuation; keep that path inline for now.
    pausable: allowEffectChoices && !trigger.then.power && !trigger.then.usePower && !trigger.interruptEffect
      && !trigger.then.halveDamage && !trigger.then.reduceDamage && !trigger.then.extraDamage && !trigger.then.onMiss && !trigger.then.addToRoll && !trigger.then.addToRollDice
      && !(trigger.then.effects ?? []).some(e => e.kind === 'rerollAttack' || e.kind === 'rollTwice' || e.kind === 'reduceDamage' || e.kind === 'rerollDamage') };
  // 0.8.351 (O-GRAMMAR-A item 6 — Displacer Beast's Displacement: "When a melee or a ranged attack hits the displacer beast,
  // roll a d20. On a 10 or higher, the attack misses instead."): a response that happens only on a roll — rolled and logged
  // here; under the printed number nothing of it happens.
  // 0.8.351 (O-GRAMMAR-C item 3): a trait the last failed roll took away until the owner's next turn answers nothing.
  if (trigger.chance && chanceSuspended(owner, trigger)) return outcome;
  if (trigger.chance && !chanceHolds(ctx, owner, trigger.chance, trigger.label)) { suspendChance(ctx, owner, trigger); return outcome; }
  // 0.8.353 (O-GRAMMAR-E item 1 — Dark Invocation, Fey Invocation, Words of Protective Fate): a table whose rows answer the
  // triggering attack or damage is rolled here, before the effects, and its row's answer shapes the event below.
  const answered = rollRowAnswers(ctx, owner, trigger);
  const responseEffects = answered?.effects ?? trigger.then.effects ?? [];
  if (trigger.then.addToRoll) outcome.addToRoll = trigger.then.addToRoll;
  // 0.8.330: dice added to the triggering roll, rolled as the trigger answers — a dice expression ("You add 1d6 to the
  // triggering roll": Adept's Insight augmented, Memory of a Thousand Lifetimes, Lliira's Grace) or a best-of roll
  // (Lucky Charm: "roll a d6 twice and add either result" — the highest is added; the window re-judges the same die).
  if (trigger.then.addToRollDice) {
    const add = trigger.then.addToRollDice;
    if (typeof add === 'string') {
      const r = rollDice(ctx, add, { label: trigger.label });
      ctx.emit({ type: 'RollMade', kind: 'other', combatantId: owner.id, expr: add, breakdown: r.breakdown, value: r.total, label: trigger.label, dice: r.dice });
      outcome.addToRoll = (outcome.addToRoll ?? 0) + r.total;
    } else {
      const { sides, rolls } = add;
      const dice = Array.from({ length: Math.max(1, rolls) }, () => ctx.die(sides));
      const best = Math.max(...dice);
      ctx.emit({ type: 'RollMade', kind: 'other', combatantId: owner.id, expr: rolls > 1 ? `best of ${rolls}d${sides}` : `1d${sides}`, breakdown: [{ label: trigger.label, value: best, type: 'dice' }], value: best, label: `${trigger.label}: added to the missed roll`, dice });
      outcome.addToRoll = (outcome.addToRoll ?? 0) + best;
    }
  }
  // Interrupt payloads (a reroll, a damage reduction) are read off the effect
  // list here and shape the triggering event; they apply nothing themselves.
  // 0.8.315 (Guardian's Counter): "After the attack is resolved, …" — the clause the compiler wrapped is parked
  // on the triggering attack instead of running inside this window. Only an INTERRUPT defers (a reaction already
  // waits for its trigger to finish, RC p.195) and only with a triggering attack to wait for; anything else runs
  // where it stands, so a card printed outside that shape is never quietly dropped.
  const deferrable = trigger.actionCost === 'immediateInterrupt' && !!p.attackId;
  // 0.8.317 (E1 fix round): the entries are built apart from the queue, so a use the seat is still placing can carry
  // them and owe them only once it is made.
  const afterAttackEntries = (list: Effect[]): NonNullable<typeof ctx.s.pendingAfterAttack> => {
    const out: NonNullable<typeof ctx.s.pendingAfterAttack> = [];
    for (const e of list) {
      if (e.kind !== 'afterTriggeringAttack') continue;
      out.push({
        attackId: p.attackId!, ownerId: owner.id,
        targetId: against?.id ?? null, triggeringId: triggeringId ?? null,
        label: e.label ?? trigger.label, effects: e.then,
        ...(e.text ? { text: e.text } : {}),
        ...(e.optional ? { optional: true } : {}),
      });
    }
    return out;
  };
  const queueAfterAttack = (list: Effect[]): void => {
    const entries = afterAttackEntries(list);
    if (entries.length) (ctx.s.pendingAfterAttack ??= []).push(...entries);
  };
  // 0.8.349 (D-ITEMS — Variable Resistance: "until the end of the encounter or until it uses variable resistance again"):
  // a card answering its trigger IS a use of it, so the earlier use's "until … uses this power again" effects end before
  // this answer's own land (as `usePowerNow` does for a use from the bar).
  if (power && (trigger.then.effects ?? []).length > 0) fireDurationEvent(ctx, { event: 'usesPowerAgain', id: owner.id, powerName: power.name });
  const effects = responseEffects.filter(e => e.kind !== 'rerollAttack' && e.kind !== 'rollTwice' && e.kind !== 'reduceDamage' && e.kind !== 'becomeTarget' && e.kind !== 'redirectAttack'
    && e.kind !== 'rerollSave' && e.kind !== 'autoSave' && e.kind !== 'rerollDamage' && e.kind !== 'rerollCheck' && e.kind !== 'keepRerollUse'
    && !(deferrable && e.kind === 'afterTriggeringAttack'));
  // 0.8.330 (lane pn-damage-interrupts): the saving-throw answers are read off the list by the failed-save window, as a
  // reroll of an attack is by the roll's stage one; they apply nothing themselves.
  for (const e of trigger.then.effects ?? []) {
    if (e.kind === 'rerollSave' && !outcome.rerollSave) outcome.rerollSave = { bonus: e.bonus ?? 0 };
    if (e.kind === 'autoSave') outcome.autoSave = { ...(outcome.autoSave ?? {}), ...(e.as20 ? { as20: true } : {}) };
  }
  if (deferrable) queueAfterAttack(trigger.then.effects ?? []);
  // 0.8.314: whether this response has already CHANGED the table before its attack is attempted. A refund
  // below must not hand back a power whose effects have landed — tokens moved, conditions applied, windows
  // opened — because the refunded card could fire again and apply them a second time. A compiled PC card
  // never reaches here with both (`then` is replaced wholesale by `{ power }` when a card answers with
  // itself); the pair only occurs on a feature's `then.effects` beside a `then.usePower`.
  const appliedEffects = effects.length > 0;
  if (appliedEffects) {
    // 0.8.351 (T-WARLORD-A, Battlefront Shift): a card whose target is a pick of the user's side the event did not name
    // ("You or one ally in burst" on "You roll initiative") is aimed through that pick, not at nobody.
    const pause = applyEffects(ctx, triggerTargetPick(owner, power, against, effects) ?? effects, env);
    if (pause && ctx.s.suspended?.kind === 'attack') ctx.s.suspended.decisionIds.push(pause.decisionId);
  }
  if (trigger.interruptEffect === 'rerollAttack' || (trigger.then.effects ?? []).some(e => e.kind === 'rerollAttack')) outcome.rerollAttack = true;
  if ((trigger.then.effects ?? []).some(e => e.kind === 'rollTwice')) outcome.rollTwice = true;
  // 0.8.348 (D-REROLL): the reroll's own bonus, and a reroll of the hit's damage — read by the roll's settlement.
  if (outcome.rerollAttack) {
    const bonus = attackRerollBonus(ctx, owner, trigger, p, true);
    if (bonus) outcome.rerollBonus = bonus;
    // 0.8.351 (O-REROLL-A): a FORCED reroll's penalty ("with a -5 penalty", "a penalty equal to your Constitution
    // modifier") and a reroll that only confirms a critical hit (Serpent's Resilience) — read by the hit stage.
    for (const e of trigger.then.effects ?? []) {
      if (e.kind !== 'rerollAttack') continue;
      const penalty = (e.penalty ?? 0) + (e.penaltyAbility ? Math.max(0, abilityMod(owner.abilities[e.penaltyAbility])) : 0);
      if (penalty) outcome.rerollPenalty = Math.max(outcome.rerollPenalty ?? 0, penalty);
      if (e.confirmCrit) outcome.confirmCrit = true;
      if (e.surgeIfUnconfirmed) outcome.confirmSurge = true;
      // 0.8.351 (O-REROLL-B — Unintended Feint): combat advantage for the reroll — its +2 when the roll had none (RC p.279).
      if (e.combatAdvantage) {
        outcome.rerollCA = true;
        if (!p.ca) outcome.rerollBonus = (outcome.rerollBonus ?? 0) + 2;
      }
    }
  }
  // 0.8.353 (O-REROLL-C — Nimble Dodge: "When you make an enemy reroll an attack roll using your second chance racial power,
  // the enemy takes a -5 penalty to the second attack roll and can't score a critical hit on that roll").
  if (outcome.rerollAttack && owner.passives.features?.includes('nimbleDodge') && /^second chance\b/i.test(trigger.label)) {
    outcome.rerollPenalty = (outcome.rerollPenalty ?? 0) + 5;
    outcome.rerollNoCrit = true;
  }
  // 0.8.353 (O-REROLL-D — Imminent Luck): the reroll card's use is handed back by the roll's settlement (`rerollRidersD.ts`).
  if (p.when === 'rerollLower' && (trigger.then.effects ?? []).some(e => e.kind === 'keepRerollUse')) outcome.keepRerollUse = true;
  // 0.8.351 (O-REROLL-B): a failed skill check's reroll — read by `checkReroll.answerFailedCheck`.
  for (const e of trigger.then.effects ?? []) {
    if (p.when !== 'skillCheckFailed' || outcome.rerollCheck) continue;
    // 0.8.353 (O-REROLL-D): the bonus counted as the answer is made (Silent Shadows' allies), the dice it rolls.
    if (e.kind === 'rerollCheck') outcome.rerollCheck = checkRerollOutcome(ctx, owner, e);
    else if (e.kind === 'rollTwice') outcome.rerollCheck = { keep: 'higher' };
  }
  const damageKeep = rerollsDamage(trigger);
  if (damageKeep) { outcome.rerollDamage = damageKeep; outcome.rerollDamageSpec = damageRerollSpecOf(trigger)!; }
  const foldReductions = (list: readonly Effect[]): void => {
    for (const e of list) {
      if (e.kind !== 'reduceDamage') continue;
      if (e.half) outcome.halveDamage = true;
      if (e.toZero) outcome.reduceDamage = (outcome.reduceDamage ?? 0) + 10_000;
      const flat = (e.amount ?? 0) + (e.ability ? Math.max(0, abilityMod(owner.abilities[e.ability])) : 0);
      if (flat > 0) outcome.reduceDamage = (outcome.reduceDamage ?? 0) + flat;
    }
  };
  foldReductions(trigger.then.effects ?? []);
  if (trigger.then.halveDamage) outcome.halveDamage = true;
  foldRowAnswer(ctx, owner, answered?.answer ?? null, triggeringId, p.attackId, trigger.label, outcome);
  if (trigger.then.onMiss?.length) outcome.onMiss = trigger.then.onMiss;
  if (trigger.interruptEffect === 'redirect') {
    // 0.8.331: a printed pick (Skald's Armor's "a creature of your choice adjacent to you") re-aims at an enemy of the owner.
    // 0.8.351 (O-ITEMS): the seat's own pick from the window (`WindowOption.redirectTo`), when it named one.
    const chosen = trigger.redirectPick === 'creature' ? chosenRedirect(ctx, owner.id) : null;
    const to = chosen ?? (trigger.redirectPick ? redirectPickCandidate(ctx, owner, trigger.redirectPick, env.triggeringId ?? null) : redirectCandidate(ctx, owner));
    if (to) {
      outcome.redirectTo = to.id;
      if (trigger.redirectPick === 'creature') ctx.note(`${trigger.label}: the attack is re-aimed at ${to.name}${chosen ? '' : ` (the engine's pick: an enemy beside ${owner.name})`}`, 'info');
    } else ctx.note(`${trigger.label}: no adjacent ${trigger.redirectPick === 'ally' || !trigger.redirectPick ? 'ally' : 'enemy'} to redirect the attack to`, 'info');
  }
  // 0.8.314 (Guardian's Counter): the owner takes the swing itself.
  if (trigger.interruptEffect === 'redirectToMe') outcome.redirectTo = owner.id;
  if (trigger.then.reduceDamage) outcome.reduceDamage = (outcome.reduceDamage ?? 0) + trigger.then.reduceDamage;
  if (trigger.then.extraDamage) outcome.extraDamage = trigger.then.extraDamage;
  // 0.8.351 (O-CONJ-C): a response that is an attack stops the movement only on a hit (below, `res.hitAny`).
  if (trigger.interruptEffect === 'stopMovement' && !trigger.then.power?.attack) outcome.stopMovement = true;
  if (trigger.interruptEffect === 'cancelAttack') outcome.cancelAttack = true;
  if (trigger.interruptEffect === 'turnHitToMiss') outcome.turnHitToMiss = true;
  const namedResponse = weaponBoundResponse(owner, trigger.then.power) ?? triggerResponse(ctx, owner, trigger);
  // 0.8.315: a card that answers WITH ITSELF carries the deferred clause on its own Effect line (Guardian's
  // Counter's `then.power` is the card). The wrapper is lifted off a copy of the card before it is used, so the
  // window applies only what belongs in the window; the copy keeps the card's id, so the use, the expenditure
  // and the refund all still find the owner's own instance.
  const deferredOnResponse = deferrable && namedResponse ? namedResponse.effect.filter(e => e.kind === 'afterTriggeringAttack') : [];
  // 0.8.330 (review fix — Savage Parry: "Hit: … and the ally takes only half damage from the triggering attack";
  // Masterful Parry): a reduction of the triggering damage on the card's own Hit line answers the window only when the
  // response hits. It is lifted off the copy the use resolves (there it reached nothing: "no damage to reduce here") and
  // folded into this outcome once the use reports its hit.
  const hitAnswers: Effect[] = trigger.then.power && namedResponse ? namedResponse.hit.filter(e => e.kind === 'reduceDamage') : [];
  const responsePower = (deferredOnResponse.length || hitAnswers.length) && namedResponse
    ? { ...namedResponse, effect: namedResponse.effect.filter(e => e.kind !== 'afterTriggeringAttack' || !deferredOnResponse.length), hit: namedResponse.hit.filter(e => !hitAnswers.includes(e)) }
    : namedResponse;
  if (responsePower) {
    // 0.8.330 (War Cry): the response IS the card this trigger just spent — its use spends nothing more.
    const prepaid = !!spentHere && !!power && responsePower.id === power.id;
    const targetIds = against && !against.status.dead ? [against.id] : undefined;
    const isOA = trigger.actionCost === 'opportunity';
    // 0.8.317 (E1 — "the blast anchor is the engine's, not the seat's"): a seat that ANSWERED this window places its
    // own area response — the close blast's anchor or the area burst's centre — the way it places a template for a
    // power it uses on its turn. The use waits on that answer (and the flow that fired it waits too — see
    // `resolveReactionDecision`); the engine's own placement is the window's first option and its default.
    // E1 fix round: the use the seat places carries what this window already charged (so a placement the use cannot
    // make hands it all back, as the refusal below does), the movement verdict its hit would return, and the "after
    // the attack" clauses it owes only once it is made.
    const anchorId = seatAnswered ? askResponseAnchor(ctx, owner, responsePower, targetIds, env.triggeringId ?? null, isOA, trigger.label, {
      ...(!appliedEffects ? { refund: {
        key, label: trigger.label,
        ...(spentHere && power ? { expendedPowerId: power.id, spentUse: spentHere } : {}),
        immediateUsedRound: spent.immediateUsedRound, oa: owner.actions.oaUsedThisTurnAgainst.slice(spent.oa.length),
      } } : {}),
      ...(prepaid ? { prepaid: true } : {}),
      ...((isOA && owner.passives.features.includes('combatSuperiority')) || trigger.interruptEffect === 'stopMovement' ? { stopOnHit: true } : {}),
      ...(deferredOnResponse.length ? { deferred: afterAttackEntries(deferredOnResponse) } : {}),
    }) : null;
    if (anchorId) {
      outcome.anchorDecisionId = anchorId;
      // 0.8.330 (review fix): the placed use resolves after this window has closed, so a reduction it owes on a hit
      // cannot reach the triggering damage — said, not dropped.
      if (hitAnswers.length) ctx.emit({ type: 'NotAutomated', combatantId: owner.id, text: `${trigger.label}: the damage reduction on a hit is not applied to the triggering attack when the area is placed — adjust it by hand`, where: 'trigger' });
    } else {
    // 0.8.342 (round 2 — attacks made by triggered responses): the attack a seat ANSWERED a window with may wait for a
    // window of its own (the rogue's Sneak Attack on her riposte, the target's Shield), the attack it answered waiting
    // behind it (`nestedUseMode`: only where nothing is running and that attack waits on nothing else). NOT for a response
    // whose answer depends on its own hit — a reduction of the triggering damage on a hit (Savage Parry), a hit that stops
    // the triggering movement (Combat Superiority, an interrupt that stops movement): the window it answers is settled
    // the moment this returns, so those still resolve here, in one breath, as before. Nor for a response the engine made
    // on its own (an automatic trigger, a lapsed window): nobody asked it, nothing waits on it.
    const parkable = seatAnswered && allowEffectChoices && !terminal && !hitAnswers.length
      && !((isOA && owner.passives.features.includes('combatSuperiority')) || trigger.interruptEffect === 'stopMovement');
    // 0.8.358 (Track G, G-j): an attack a FEATURE's trigger answers with is made because of that feature
    // (`viaFeature`) — "a melee basic attack granted by Combat Challenge", "an attack because of Combat Challenge".
    const res = usePowerNow(ctx, owner, responsePower, { free: true, targetIds, triggeringId: env.triggeringId, ...(env.triggeringAllyId ? { triggeringAllyId: env.triggeringAllyId } : {}), isOpportunityAttack: isOA, ...(trigger.feature ? { viaFeature: trigger.feature } : {}), ...(triggeringTypes ? { triggeringDamageTypes: triggeringTypes } : {}), ...(prepaid ? { prepaid: true } : {}), ...nestedUseMode(ctx, parkable, true) });
    // 0.8.314 (HkEq9PjBKMfzjxDPZz3p): a window that opened and then refused costs nothing. The
    // use of the card, the immediate (or opportunity) action and this trigger's own fired-record all go back,
    // and the seat is told why the swing did not happen instead of watching the power disappear.
    if (!res.ok) {
      // Nothing else happened, so nothing was spent: the card's use, the action paid and this trigger's own
      // fired-record all go back. A response whose OTHER effects already landed keeps its cost — handing that
      // card back would let it fire again and apply them twice — but the seat is still told why the swing
      // did not happen.
      if (!appliedEffects) {
        if (spentHere) {
          refundUseOf(owner, owner.powers.find(x => x.def.id === power!.id), spentHere);
          ctx.emit({ type: 'PowerRecharged', combatantId: owner.id, powerId: power!.id, powerName: power!.name, reason: 'notExpended' });
        }
        owner.actions.immediateUsedRound = spent.immediateUsedRound;
        owner.actions.oaUsedThisTurnAgainst = spent.oa;
        for (const list of [owner.history.triggersFiredThisTurn, owner.history.triggersFiredAnyTurn ?? [], owner.history.triggersFiredThisRound, owner.history.triggersFiredThisEncounter]) {
          const at = list.lastIndexOf(key);
          if (at >= 0) list.splice(at, 1);
        }
      }
      ctx.note(`${trigger.label}: not used — ${res.reason ?? 'the attack could not be made'}${appliedEffects ? ' (the rest of the power had already resolved, so it stays spent)' : ''}`, 'warn');
    }
    // The card resolved, so what it deferred is now owed. A refused response defers nothing.
    if (res.ok && deferredOnResponse.length) queueAfterAttack(deferredOnResponse);
    if (res.ok && res.hitAny && hitAnswers.length) foldReductions(hitAnswers);
    else if (res.ok && res.paused && hitAnswers.length) ctx.emit({ type: 'NotAutomated', combatantId: owner.id, text: `${trigger.label}: the damage reduction on a hit is not applied to the triggering attack while the response waits on a choice — adjust it by hand`, where: 'trigger' });
    if (isOA && owner.passives.features.includes('combatSuperiority') && res.hitAny) outcome.stopMovement = true;
    if (trigger.interruptEffect === 'stopMovement' && res.hitAny) outcome.stopMovement = true;
    }
  } else if (trigger.then.usePower) {
    ctx.emit({ type: 'NotAutomated', combatantId: owner.id, text: `${trigger.label}: no power named ${trigger.then.usePower}`, where: 'trigger' });
  }
  if (trigger.then.text && !trigger.then.effects?.length && !responsePower && !trigger.then.extraDamage && !trigger.then.reduceDamage) {
    ctx.emit({ type: 'NotAutomated', combatantId: owner.id, text: `${trigger.label}: ${trigger.then.text}`, where: 'trigger' });
  }
  // 0.8.330 (review fixes 2): an answer to a roll that did nothing else carries what it cost, for the roll's settlement to
  // hand back if it turns out to change nothing (a reroll the bonus beside it made needless, a second reroll).
  if (!appliedEffects && !responsePower && (outcome.addToRoll || outcome.rerollSave || outcome.autoSave || outcome.rerollAttack || outcome.rollTwice || outcome.rerollDamage)) {
    outcome.refund = {
      key, label: trigger.label, immediateUsedRound: spent.immediateUsedRound, oa: owner.actions.oaUsedThisTurnAgainst.slice(spent.oa.length),
      ...(spentHere && power ? { expendedPowerId: power.id, spentUse: spentHere } : {}),
      ...(trigger.grantId ? { grant: { holderId: owner.id, id: trigger.grantId } } : {}),
    };
  }
  return outcome;
}

export function resolveUsePower(owner: Combatant, ref: string | undefined): PowerDef | null {
  if (!ref) return null;
  // 0.8.331 (tkcI0L0puFQabJEx7g7t #3/#4 — "direct the strike to the vampire is letting me choose taste of
  // life, it shouldn't, only vampire slam is a basic"; "same with charge"): a HERO's basic attack is the card named so
  // (PHB p.287) or a card whose own text lets it stand in for one on any occasion ("You can use this power as a melee
  // basic attack" — Vampire Slam, `basicSubstitute.when 'any'`). Any other at-will is not a basic attack: the
  // first-at-will fallback below is a MONSTER's (and a companion's) reading of its stat block, and a seat with no
  // basic card swung its first melee at-will (Taste of Life) for a granted basic attack, a charge and an opportunity.
  if ((ref === '$mba' || ref === '$rba') && owner.kind === 'pc') {
    const kind = ref === '$mba' ? 'melee' : 'ranged';
    const printed = kind === 'ranged'
      ? owner.powers.find(p => p.def.basic === 'ranged' && !rangedBasicRefusal(owner, p.def))?.def ?? owner.powers.find(p => p.def.basic === 'ranged')?.def
      : owner.powers.find(p => p.def.basic === 'melee')?.def;
    return printed ?? owner.powers.find(p => p.def.basicSubstitute?.kind === kind && p.def.basicSubstitute.when === 'any'
      && p.def.kind === 'attack' && p.def.area.kind === kind && !p.expended && !(p.usesLeft != null && p.usesLeft <= 0))?.def ?? null;
  }
  if (ref === '$mba') return owner.powers.find(p => p.def.basic === 'melee')?.def ?? owner.powers.find(p => p.def.kind === 'attack' && p.def.area.kind === 'melee' && p.def.usage.kind === 'atWill')?.def ?? null;
  // 0.8.319: a ranged basic attack the hands can make first (a bound card with no ranged weapon held is refused).
  if (ref === '$rba') return owner.powers.find(p => p.def.basic === 'ranged' && !rangedBasicRefusal(owner, p.def))?.def ?? owner.powers.find(p => p.def.basic === 'ranged')?.def ?? owner.powers.find(p => p.def.kind === 'attack' && p.def.area.kind === 'ranged' && p.def.usage.kind === 'atWill')?.def ?? null;
  return owner.powers.find(p => p.def.id === ref || p.def.name.toLowerCase() === ref.toLowerCase())?.def
    // 0.8.318 (Specter of Doubt): a card's own stage by its id — the secondary a failed save offers.
    ?? owner.powers.find(p => p.def.secondary?.id === ref)?.def.secondary
    ?? null;
}

/**
 * Lane E1 (9roZh1E4): the cards a hero may make a trigger's "melee basic attack" (`then.usePower '$mba'`; '$rba'
 * for a ranged one) WITH, beside the card `resolveUsePower` takes — every at-hand card whose text lets it stand in for one on
 * any occasion (`basicSubstitute.when 'any'`: Eldritch Strike's "This power counts as a melee basic attack", Vampire Slam).
 * Not judged against the target here: the response may move first (Aegis of Assault teleports beside the attacker).
 */
export function basicStandIns(owner: Combatant, trigger: TriggerDef): PowerDef[] {
  const ref = trigger.then.usePower;
  if (owner.kind !== 'pc' || trigger.then.power || (ref !== '$mba' && ref !== '$rba')) return [];
  const kind = ref === '$mba' ? 'melee' : 'ranged';
  const taken = resolveUsePower(owner, ref);
  return owner.powers.filter(p => p.def.id !== taken?.id && !p.def.basic && p.def.basicSubstitute?.kind === kind && p.def.basicSubstitute.when === 'any'
    && p.def.kind === 'attack' && !!p.def.attack && p.def.area.kind === kind && !p.expended && !(p.usesLeft != null && p.usesLeft <= 0)).map(p => p.def);
}

/** Lane E1 (Blood Moon Hunger): a response that is nothing but the owner's own second wind ("you can use your second wind
 *  as a free action") — no card, no other effect. */
function secondWindOnly(trigger: TriggerDef): boolean {
  const fx = trigger.then.effects ?? [];
  return !trigger.then.power && !trigger.then.usePower && fx.length > 0
    && fx.every(e => e.kind === 'secondWind' && e.mode !== 'regain' && (e.who ?? 'self') === 'self');
}

/** Lane E1: the stand-in a seat picked for the trigger response it is answering (`WindowOption.basicWith`), per owner. */
const basicPicks = new WeakMap<Ctx, Map<string, string>>();
function chooseBasicWith(ctx: Ctx, ownerId: string, powerId: string | null): void {
  let m = basicPicks.get(ctx);
  if (!m) { m = new Map(); basicPicks.set(ctx, m); }
  if (powerId) m.set(ownerId, powerId); else m.delete(ownerId);
}
/** The trigger's named response: the seat's picked stand-in for a basic attack when it named one, else `resolveUsePower`. */
function triggerResponse(ctx: Ctx, owner: Combatant, trigger: TriggerDef): PowerDef | null {
  const picked = basicPicks.get(ctx)?.get(owner.id);
  if (picked) {
    const card = basicStandIns(owner, trigger).find(p => p.id === picked);
    if (card) return card;
  }
  return resolveUsePower(owner, trigger.then.usePower);
}

/** Player answered a pending window (a reaction, or a stage of the roll
 *  reveal) with a power: fire it with the payload the window was opened
 *  with, and hand the outcome to the paused attack when there is one. */
/** 0.8.340: the trigger with one augment tier's fields in place of its own (`then.augments`). */
export function withAugmentTier(trigger: TriggerDef, tier: NonNullable<TriggerDef['then']['augments']>[number]): TriggerDef {
  return { ...trigger, then: { ...trigger.then,
    ...(tier.addToRoll != null ? { addToRoll: tier.addToRoll } : {}),
    ...(tier.addToRollDice ? { addToRollDice: tier.addToRollDice, addToRoll: undefined } : {}),
    ...(tier.effects ? { effects: tier.effects } : {}),
    ...(tier.area ? { area: tier.area } : {}) } };
}

export function resolveReactionDecision(ctx: Ctx, decision: WindowDecision, powerId: string | null, byTimeout = false, augment = 0,
  /** 0.8.351 (O-ITEMS — Skald's Armor): the creature the seat re-aims the attack at (one of the window's `redirectTo`). */
  redirectTo: CombatantId | null = null,
  /** 0.8.353 (O-REROLL-C): the damage dice the seat picked (one of the window's `rerollPick`). */
  dicePick: number[] | null = null,
  /** Lane E1 (Aegis of Assault): the card the seat makes the response's basic attack with (one of the window's `basicWith`). */
  basicWith: string | null = null): TriggerOutcome | null {
  ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(d => d.id !== decision.id);
  const owner = ctx.c(decision.forId);
  const declined = decision.kind === 'attackRoll' ? 'keep' : 'decline';
  // A choice must be one of the window's own options (a merged window lists
  // several; anything else — or nothing — declines them all).
  if (!powerId || !decision.options.some(o => o.powerId === powerId)) {
    ctx.emit({ type: 'DecisionResolved', decisionId: decision.id, kind: decision.kind, choice: declined });
    return null;
  }
  const found = allTriggers(owner).find(t => (t.power?.id ?? (t.trigger.feature ?? t.trigger.label)) === powerId);
  if (!found) {
    ctx.emit({ type: 'DecisionResolved', decisionId: decision.id, kind: decision.kind, choice: declined });
    return null;
  }
  // 0.8.342 (Pitted Flowstone: "Once per turn, you can deal 5 acid damage to an enemy when you enter its space by
  // shifting"): a once-limited answer is judged again when it is taken — a shift through two enemies offers each (the
  // seat lets the first pass and takes the second), and the second answer after a first one taken is refused. The
  // owner-turn once (`oncePerTurn`) is left to the offer: a card may lift it for one use (`onceRelief` — One-Two Punch
  // takes Sneak Attack on both targets), which the window does not carry.
  {
    const f = found.trigger.filter;
    const k = found.trigger.feature ?? found.trigger.label;
    const h = owner.history;
    const spent = (f?.oncePerAnyTurn && (h.triggersFiredAnyTurn ?? []).includes(k))
      || (f?.oncePerRound && h.triggersFiredThisRound.includes(k)) || (f?.oncePerEncounter && h.triggersFiredThisEncounter.includes(k));
    if (spent) {
      ctx.emit({ type: 'DecisionResolved', decisionId: decision.id, kind: decision.kind, choice: declined });
      ctx.note(`${found.trigger.label}: already used — it answers once ${f?.oncePerEncounter ? 'an encounter' : f?.oncePerRound ? 'a round' : 'a turn'}`, 'info');
      return null;
    }
  }
  ctx.emit({ type: 'DecisionResolved', decisionId: decision.id, kind: decision.kind, choice: powerId, ...(byTimeout ? { byTimeout: true } : {}) });
  const key = found.trigger.feature ?? found.trigger.label;
  // 0.8.340: the tier the seat chose — paid now, from the power-point pool, and the trigger answers with its fields.
  const tier = augment > 0 ? found.trigger.then.augments?.[augment - 1] ?? null : null;
  // 0.8.353 (O-REROLL-C): a card whose heads answer differently (`also[].then`) answers the window's event with that head.
  const head = found.trigger.also?.some(h => h.then) ? triggerHeads(found.trigger).find(h => h.when === decision.trigger || h.alsoWhen === decision.trigger) ?? found.trigger : found.trigger;
  const answering: TriggerDef = tier ? withAugmentTier(head, tier) : head;
  if (tier) {
    const pools = owner.usage.pools ?? (owner.usage.pools = {});
    pools.pp = Math.max(0, (pools.pp ?? 0) - tier.cost);
    ctx.note(`${owner.name} augments ${found.trigger.label} for ${tier.cost} pp (${pools.pp} left)`, 'info');
  }
  // 0.8.330 (lane pn-damage-interrupts): a "you take damage" interrupt rides the defender's hit window, which another
  // event of the same hit may have opened (`fireTriggerPasses`) — it is answered with its own event: the creature the
  // hit is about to damage, the attacker, the damage the window shows.
  const ownDamageEvent = decision.kind === 'attackHit' && found.trigger.when === 'takesDamage';
  // 0.8.330 (review fixes 2): the miss's half damage opens a plain reaction window (no hit window holds it); the damage
  // it is about to deal rides that window (`pendingDamage`) and the answer is made with it — "resist 5 to the triggering
  // damage type" had found no type, and the half landed unresisted with the card spent.
  const missDamage = decision.kind !== 'attackHit' && decision.trigger === 'takesDamage' && decision.pendingDamage ? decision.pendingDamage : null;
  const payload: TriggerPayload = ownDamageEvent && decision.kind === 'attackHit' ? {
    when: 'takesDamage', subjectId: decision.targetId, otherId: decision.attackerId,
    ...(decision.attackId ? { attackId: decision.attackId } : {}),
    ...(decision.targetIds ? { targetIds: [...decision.targetIds] } : {}),
    vs: decision.vs ?? null, phase: 'interrupt', beforeDamage: true,
    damageDealt: decision.damage, wouldDeal: decision.damage, damageTypes: [...decision.damageTypes],
  } : missDamage ? {
    when: 'takesDamage', subjectId: decision.subjectId ?? owner.id, otherId: decision.otherId ?? null,
    ...(decision.attackId ? { attackId: decision.attackId } : {}),
    ...(decision.targetIds ? { targetIds: [...decision.targetIds] } : {}),
    vs: decision.vs ?? null, phase: decision.phase ?? 'interrupt', beforeDamage: true,
    damageDealt: missDamage.amount, wouldDeal: missDamage.amount, damageTypes: [...missDamage.types],
  } : {
    when: decision.trigger, subjectId: decision.subjectId ?? owner.id, otherId: decision.otherId ?? null,
    ...(decision.attackId ? { attackId: decision.attackId } : {}),
    ...(decision.triggeringPowerId ? { powerId: decision.triggeringPowerId } : {}),
    ...(decision.targetIds ? { targetIds: [...decision.targetIds] } : {}),
    vs: decision.vs ?? null,
    phase: decision.phase ?? 'reaction',
    ...(decision.kind === 'attackHit' ? { damageDealt: decision.damage } : {}),
    // 0.8.330: the triggering damage's types, for "resist 10 to the triggering damage type".
    ...(decision.kind === 'attackHit' ? { damageTypes: [...decision.damageTypes] } : {}),
  };
  const sus = ctx.s.suspended;
  // 0.8.308 (Whirling Lunge, tracker mcFNrMDpYmPutJedpDJd): a response answered with NOTHING
  // suspended can pause too. The flag used to require the reaction window to be registered on a live attack
  // frame, so every trigger whose attack had already finished — the whole `selfKills` family, "your attack
  // reduces an enemy to 0 hit points" — ran its effects with `pausable: false`, and a printed "you shift 2
  // squares" was taken by the engine's away-from-enemies heuristic instead of being aimed by the seat. The
  // reporter read that as the power moving them at random and wasting the free action. With nothing suspended a
  // window the response opens stands on its own: `applyMoveDecision` rebuilds the environment from the parked
  // move and there is no frame for the answer to resume over.
  const allowEffectChoices = sus?.kind === 'attack' ? sus.decisionIds.includes(decision.id) : !sus;
  // 0.8.317 (E1 fix round): only a seat that ANSWERED places its own area response. A window that lapsed (an offered
  // rider used by default when nobody answered — the monk's flurry) takes the engine's placement, as a timeout always
  // has, instead of opening a second window the absent seat would also have to answer.
  if (redirectTo && decision.options.some(o => o.powerId === powerId && o.redirectTo === redirectTo)) chooseRedirect(ctx, owner.id, redirectTo);
  // 0.8.353 (O-LEADERS2): a seat's answer to the initiative roll made after the first turn began still moves the order.
  const lateInit = lateInitiativeBefore(ctx, answering);
  // Lane E1: the seat's stand-in for the response's basic attack (only one the window offered).
  if (basicWith && decision.options.some(o => o.powerId === powerId && o.basicWith === basicWith)) chooseBasicWith(ctx, owner.id, basicWith);
  let outcome: TriggerOutcome;
  try { outcome = executeTrigger(ctx, owner, answering, found.power, payload, key, allowEffectChoices, false, !byTimeout); }
  finally { chooseBasicWith(ctx, owner.id, null); }
  if (lateInit) landLateInitiative(ctx, lateInit, ids => sortOrder(ctx, ids));
  chooseRedirect(ctx, owner.id, null);
  // 0.8.353 (O-REROLL-C): the seat's pick of the dice rides the answer to the hit's settlement.
  if (dicePick?.length && outcome.rerollDamage && decision.options.some(o => o.powerId === powerId && o.rerollPick?.join(',') === dicePick.join(','))) outcome.rerollDamagePick = [...dicePick];
  // 0.8.317 (E1): the seat is placing its area response — whatever this window held up waits for that answer too.
  if (outcome.anchorDecisionId && sus?.kind === 'attack' && sus.decisionIds.includes(decision.id)) sus.decisionIds.push(outcome.anchorDecisionId);
  recordFrameOutcome(ctx, decision.id, outcome);
  // 0.8.353 (O-REROLL-D): the seat's answer to a failed-check window rides the parked check (`checkWindow.ts`).
  noteCheckAnswer(ctx, decision, outcome, owner, found.trigger.label);
  // 0.8.330 (Heroic Effort): the seat's answer to a failed-save window adds to the parked save (`resumeSave`).
  if (sus?.kind === 'save' && sus.decisionIds.includes(decision.id) && outcome.addToRoll) {
    sus.added = (sus.added ?? 0) + outcome.addToRoll;
    sus.addedBy = [sus.addedBy, found.trigger.label].filter(Boolean).join(', ');
  }
  // 0.8.330 (lane pn-damage-interrupts): …or rerolls it (the first reroll answered stands — one reroll per roll), or makes
  // it succeed.
  if (sus?.kind === 'save' && sus.decisionIds.includes(decision.id) && outcome.rerollSave && !sus.reroll) {
    sus.reroll = { bonus: outcome.rerollSave.bonus, by: found.trigger.label };
  }
  if (sus?.kind === 'save' && sus.decisionIds.includes(decision.id) && outcome.autoSave && !sus.succeed) {
    sus.succeed = { by: found.trigger.label, ...(outcome.autoSave.as20 ? { as20: true } : {}) };
  }
  // 0.8.330 (review fixes 2): every answer is kept with what it cost, so the save settles in one order (turns.ts
  // `settleSave`) and an answer that changed nothing — a reroll beside a bonus that already makes the save, a second
  // reroll — is handed back instead of spent.
  const part = sus?.kind === 'save' && sus.decisionIds.includes(decision.id) ? savePartOf(outcome) : null;
  if (sus?.kind === 'save' && part) {
    const taken = (sus.spends ?? []).some(s => s.part === part);
    (sus.spends ??= []).push({ part: part !== 'add' && taken ? 'extra' : part, ownerId: owner.id, ...(outcome.refund ? { refund: outcome.refund } : {}) });
  }
  return outcome;
}

export function hasCondition(c: Combatant, kind: Parameters<typeof has>[1]): boolean { return has(c, kind); }

/** 0.8.331: does a trigger on `tWhen` answer an event `pWhen` of the drop family? Every drop fires `creatureDrops`; the
 *  side-named heads (`allyDrops`, `enemyDrops`) answer it by the subject's side relative to their owner (`matches`). */
export function dropEventAnswers(tWhen: TriggerWhen, pWhen: TriggerWhen): boolean {
  return pWhen === 'creatureDrops' && (tWhen === 'allyDrops' || tWhen === 'enemyDrops' || tWhen === 'creatureDrops' || tWhen === 'drops');
}

/** 0.8.331 (Inspiring Presence: "If the ally can see multiple warlord allies who have this class feature, the ally
 *  regains hit points from only one of them (the ally's choice)"): of several owners' copies of one feature answering
 *  ONE event (`filter.oneAmongOwners`), only one answers — the one that heals most (the ally's evident choice; ties go to
 *  the first owner in the deterministic owner order). The others are dropped before they are paid, offered or fired. */
function keepOneAmongOwners(ctx: Ctx, candidates: Candidate[], p?: TriggerPayload): void {
  const healOf = (t: TriggerDef): number => (t.then.effects ?? []).reduce((s, e) => s + (e.kind === 'heal' && typeof e.amount === 'number' ? e.amount : 0), 0);
  const best = new Map<string, Candidate>();
  for (const c of candidates) {
    if (!c.trigger.filter?.oneAmongOwners) continue;
    const held = best.get(c.key);
    if (!held || healOf(c.trigger) > healOf(held.trigger)) best.set(c.key, c);
  }
  if (!best.size) return;
  // 0.8.351 (O-ITEMS — Inspiring Presence: "the ally regains hit points from only one of them (the ally's choice)"): a seat
  // that can be asked chooses (engine/itemRules1105 `askOneAmongOwners`); every automatic path keeps the largest heal.
  if (p && askOneAmongOwners(ctx, candidates, best, healOf, p)) return;
  for (let i = candidates.length - 1; i >= 0; i--) {
    const c = candidates[i];
    if (!c.trigger.filter?.oneAmongOwners || best.get(c.key) === c) continue;
    candidates.splice(i, 1);
    ctx.note(`${c.trigger.label} (${c.owner.name}): not applied — only one of them answers (${best.get(c.key)!.owner.name}'s)`, 'info');
  }
}

/** 0.8.331 (Skald's Armor, Torture Reality): the creature a printed re-aim picks — adjacent to the owner, never the owner
 *  or the attacker, standing and not an object: an enemy of the owner for `enemy` and `creature` (fewest hit points first,
 *  the pick a player makes; re-aiming a `creature` pick at an ally is by hand), an ally for `ally` (as Lead from the Rear). */
/** 0.8.351 (O-ITEMS — Skald's Armor): the creatures a "creature of your choice adjacent to you" re-aim may pick, the engine's
 *  own pick first, then every other creature beside the owner (an ally too), never the owner or the attacker. Empty for any
 *  other trigger. */
function redirectPickOptions(ctx: Ctx, owner: Combatant, trigger: TriggerDef, attackerId: CombatantId | null): Combatant[] {
  if (trigger.interruptEffect !== 'redirect' || trigger.redirectPick !== 'creature') return [];
  const first = redirectPickCandidate(ctx, owner, 'creature', attackerId);
  const rest = ctx.living().filter(c => c.id !== owner.id && c.id !== attackerId && c.id !== first?.id && c.kind !== 'object'
    && !c.status.dying && !c.status.removed && adjacent(c, owner)).sort((a, b) => byCodePoint(a.id, b.id));
  return [...(first ? [first] : []), ...rest];
}

function redirectPickCandidate(ctx: Ctx, owner: Combatant, pick: 'creature' | 'enemy' | 'ally', attackerId: CombatantId | null): Combatant | null {
  if (pick === 'ally') return redirectCandidate(ctx, owner);
  const cands = ctx.living().filter(c => c.id !== owner.id && c.id !== attackerId && c.side !== owner.side && c.kind !== 'object'
    && !c.status.dying && !c.status.removed && adjacent(c, owner));
  cands.sort((a, b) => a.hp - b.hp || byCodePoint(a.id, b.id));
  return cands[0] ?? null;
}

/** 0.8.331 (fix-engine-1003, review #3): one creature's drop is ONE moment fired as two events — the killer's
 *  `selfKills` and everyone's `creatureDrops` (`killed` in effects.ts). A card answering both ("Whenever you reduce an
 *  enemy to 0 hit points, or an enemy adjacent to you drops to 0 hit points, you regain 5 hit points": a `selfKills`
 *  head with an `enemyDrops` head in `also`) answers that moment once — the receipt is the card, its owner and the
 *  creature that dropped, for the command being run. Any other event: always true. */
const dropReceipts = new WeakMap<Ctx, WeakMap<TriggerDef, Set<string>>>();
function firstAnswerToDrop(ctx: Ctx, owner: Combatant, card: TriggerDef, p: TriggerPayload): boolean {
  const droppedId = p.when === 'selfKills' ? p.otherId : p.when === 'creatureDrops' || p.when === 'drops' ? p.subjectId : null;
  if (!droppedId) return true;
  let byCard = dropReceipts.get(ctx);
  if (!byCard) { byCard = new WeakMap(); dropReceipts.set(ctx, byCard); }
  let seen = byCard.get(card);
  if (!seen) { seen = new Set(); byCard.set(card, seen); }
  const k = `${owner.id}|${droppedId}`;
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
}
