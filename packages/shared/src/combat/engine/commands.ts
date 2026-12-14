/**
 * Command dispatch: `proposeCommand` (legality, never mutates) and
 * `executeCommand` (mutates the working state through the modules).
 * Every command type in the contract is handled here.
 */

import { assassinPoisonApplyRefusal, assassinPoisonDrinkRefusal } from './assassinPoisons1106.js';
import { sustainBefore, sustainPowerOf, sustainRefusals, sustainRepeat } from './oGrammarDEngine.js';
import { defaultBeastFormEnd } from '../oGrammarD.js';
import { recordProvokePick } from './provokingActs1106.js';
import { proposeSetMiscDefense, executeSetMiscDefense } from './miscDefense.js';
import { gripAfterHands, mainHeldInBothHands } from '../weaponGrip.js';
import type { Cell, Combatant, Command, ConditionInstance, Conjuration, Decision, DefenseKey, Effect, Legality, PowerDef, PowerId, SuspendedCommand, WeaponInfo, Zone, DoorDef, EncounterState } from '../types.js';
import { Ctx, abilityMod } from './ctx.js';
import { ownedCreatures, actsOnOwnersTurn, normalActionPayer, actsDuringTurn, companionNormalReason, followOwnerSpots, recallSpot, whyCannotRecall } from '../companions.js';
import { canAct, has, hasAgainst, isHelpless, whyCannotAct, movementState, forbids, RESTRICTION_LABELS, targetDefenseConditionTerms } from '../conditions.js';
import { hiddenFrom, dyingOut } from '../conditions.js';
import { ownerMayEnd, clockOwnerId } from '../durations.js';
import { adjacent, canOccupy, checkStep, chebyshev, coverFor, distanceBetween, hasLineOfSight, keyOf, withinReach, combatantsSee, footprintCells, inBounds, isSolid, occupiedBy, doorEdges, doorStraddledBy } from '../geometry.js';
import {
  withDeathResponseBoundary, withSavingThrowBatch, addCondition, applyEffect, applyEffects, endCondition, forcedMove, heal, killCombatant, releaseGrab, teleportTo, wakeUp, endZone, zoneCellsFor, startDying, checkGrabs,
  applySaveDecision, applyPendingEffect, applyAreaAnchorDecision, afterPositionChange, fall, useSecondWind, skillRoll, skillBonus, applyForcedMoveDecision, applyMoveDecision, resolveMoveByEngine, endConjuration, relocateConjuration, checkContingentDurations,
  syncObjectRecord, destroyObject, companionDropMode, fireMoved, resumeEffectWalk,
} from './effects.js';
import { forcedPathRefusal, movePathRefusal, resumeParkedTeleport, resumeParkedDeparture } from './effects.js';
import { byHandMoveAims } from './byHandMoves1110.js';
// 0.8.353 (T-LOE2): a seat's "no" on a move's interrupt window holds for the move.
import { recordWalkDecline } from './walkSeatAsks.js';
import { isActMoment, resumeActMoment } from './actMomentWindows.js';
import { defenseWithTerms, freeHandsForGrab, hasFreeHand } from '../modifiers.js';
import { augmentedPower, withGrantedAugment, thrownHalf, throwingView, attackModeRefusal, canPayAction, CHARGED_NO_ACTIONS, checkPowerUse, spendAction, usePowerNow, resumeAttack, drainDeathResponses, attackChoiceReason, attackChoiceStateReason, resolveAttackChoice, recordFrameVacated, windowsOpenedSince } from './attack.js';
import { chargeOnlyReason, spendUseOf } from './attack.js';
import { provokeResponses, quietWalkRoute, canBecomeHiddenFrom, makeHideCheck, searchForHidden, searchRefusal } from './movement.js';
import {
  chargeLegality, dragLegality, executeCharge, executeDrag, executeMove, executeStandUp, moveLegality, planMove,
  resumeMove, standUpLegality, takeOpportunityAttack, opportunityAttackReason, opportunitySubstitutes, speedFor, clearViewOf, provokeOpportunityAttacks, chargePathTo, rangerProtectiveMove,
  moveMustEnd,
} from './movement.js';
import { resolveUsePower, fireTriggers } from './triggers.js';
import { conditionModifiers } from '../modifiers.js';
import {
  advanceTurn, alertCombatants, alertRoomOf, beginCombat, checkEncounterEnd, doorOpened, endEncounter, endTurn,
  extendedRest, milestone, rollInitiative, insertIntoOrder, rollSave, springTrap, startEncounter, setPhase, startTurn, removeExpiredSentinels,
  beginShortRest, finishShortRest, recordRestAnswer, creditClearedRoomsOutOfCombat, endDelay, expireBeneficialOnDelay,
  withholdImmediate, resumeSave, settleDelayedInitiative,
} from './turns.js';
import { resolveReactionDecision } from './triggers.js';
import { answerDominated, dominatedChoiceReason, isByDominator } from './dominated.js';
import { altitudeOf, canStayAloft, flySpeedOf, hoverLimitOf, maxAltitude, setAltitude } from './altitude.js';
import { finishAltitudeChange, parkAltitudeClimb } from './altitudeClimb1106.js';
import { haltHighFall } from './falling.js';
import { bindRangedBasic, buildCombatant, dualWeaponArea, isRangedWeapon, offHandAttackRefusal } from '../setup.js';
import { toggleFormPower, printedStanceEnd } from '../dGrammar.js';
import { zoneEndTurnReason } from './dGrammarEngine.js';
import { zoneSustainEffects } from './oGrammarAEngine.js';
import { conjurationAttackRefusal } from './conjurations.js';
import { STABILIZE_DC, stabilizeDying, stabilizeFailed, whyCannotStabilize } from './dyingStable.js';
import { conjurationAttackReasons } from './conjurationAttack.js';
import { afterConjurationMoved, conjurationAttackTerms, conjurationDamageAfterResist, conjurationDefenseBonus, conjurationDestroyed, conjurationMoveCost, conjurationMovePaid, benefitsLeft, expendConjuration, expendReasons, sustainConjurationGroup } from './conjurationBehaviours.js';
import { conjurationAttackPreview, resolveConjurationAttack } from './conjurationAttackRoll-1106.js';
import { wallSquareFor, wallSquareRefusal } from './wallSquares1106.js';
import { perceptionOf } from './conjurationSenses-1106.js';
import { provokeFollowUps } from './provokeFollowUps.js';
import { executeSetController, proposeSetController } from './controller.js';
import { afterHandsChange } from './handsChange.js';
import { restampWeaponGrants } from './weaponGrants.js';
import { useObject, useObjectRefusals } from './objectives.js';
import { executeLoot, proposeLoot } from './loot.js';
import { afterHealStabilize, stabilizeAction } from './oGrammarBEngine.js';
import { fireGrantedSave } from './oGrammarEEngine.js';
import { executeSetAway, executeSwitchFloor, proposeSetAway, proposeSwitchFloor } from './floors.js';
import { executePlace, proposePlace } from './handPlace.js';
import { executeTableCarry, proposeTableCarry } from './tableCarry.js';
import { flybySplit, withFlybyPosition } from './flightB1105.js';
import { pickOffered } from './damageDicePick.js';
import { resumeCheck } from './checkWindow.js';

/** S3 (heal.secondWind): what second wind costs this creature — the standard action the rules print unless a
 *  feature lowered it (`Passives.secondWindAction`).
 *
 *  Exported because `view.ts` publishes this same cost to the seat: a player's client has no engine and
 *  cannot read `Passives`, so without it the action bar has to GUESS what Second Wind costs and guesses
 *  wrong for either the ordinary hero or the dwarf. One definition, so the two can never drift. */
export function secondWindCost(c: Combatant): 'standard' | 'minor' | 'free' {
  return c.passives.secondWindAction ?? 'standard';
}

const ok = (cost: Legality['cost'] = { action: 'none' }, provokes: Legality['provokes'] = [], preview?: Legality['preview']): Legality => ({ legal: true, reasons: [], cost, provokes, ...(preview ? { preview } : {}) });
const no = (...reasons: string[]): Legality => ({ legal: false, reasons, cost: { action: 'none' }, provokes: [] });

/** S10 (D1): the reason a warded door stays shut, or null when its ward has lifted (or it never had one). A ward
 *  waits on rooms — the delve's finale door waits on every main room — and the engine lifts it at the clear. */
export function wardHolds(state: EncounterState, door: DoorDef): string | null {
  if (!door.warded) return null;
  const cleared = new Set(state.history.thisEncounter.roomsCleared);
  const left = door.warded.untilCleared.filter(r => !cleared.has(r));
  if (!left.length) return null;
  return `a ward holds this door until the rest of the delve is cleared (${left.length} room${left.length === 1 ? '' : 's'} still stand${left.length === 1 ? 's' : ''})`;
}

function actor(ctx: Ctx, id: string): Combatant | null {
  return id === 'host' ? null : ctx.maybe(id);
}

function inCombat(ctx: Ctx): boolean {
  return ctx.s.phase === 'combat' || ctx.s.phase === 'surprise';
}

/** Turn-taking checks shared by every action-costing command. */
/** DeNxP0iGUaXhYs3ohZnr: a delaying creature is waiting, not acting — RC p.241 gives it back its turn, and
 *  nothing before that. The refusal names the way out so the seat is not simply told "no". */
export const DELAYING_REASON = (c: Combatant): string => `${c.name} is delaying — press Act now to take its turn first`;

/** 0.8.340 / 0.8.344: the Hide judgement lives with the other sight rules (movement.ts); re-exported for its readers. */
export { canBecomeHiddenFrom };

/** 0.8.353 (O-ITEMS2 — Nightmare's Keen Senses): a free search left this turn (`freeSearchOncePerTurn`, the owner's own turn). */
function freeSearchAvailable(ctx: Ctx, c: Combatant): boolean {
  if (!(c.passives.features ?? []).includes('freeSearchOncePerTurn') || c.actions.freeUsedThisTurn.includes('search')) return false;
  return ctx.s.phase === 'combat' && ctx.s.turnIndex >= 0 && ctx.s.order[ctx.s.turnIndex] === c.id;
}

function actorTurnCheck(ctx: Ctx, c: Combatant, need: 'standard' | 'move' | 'minor' | 'free', attack = false): string[] {
  const reasons: string[] = [];
  const cannot = whyCannotAct(c);
  if (cannot) reasons.push(cannot);
  if (ctx.s.phase === 'exploration') return reasons;
  if (!inCombat(ctx)) { reasons.push(`no combat is running (phase ${ctx.s.phase})`); return reasons; }
  // A delay is not a turn: the potion, the second wind and the rest of the heal paths waited behind
  // "it is not X's turn" for everyone else and were open to the delayer, who has no turn to be on.
  if (c.actions.delaying) { reasons.push(DELAYING_REASON(c)); return reasons; }
  // S7: an owned creature that acts on its owner's turn (a summon, the beast) acts then, from the owner's budget.
  const commandReason = companionNormalReason(ctx.s, c);
  if (commandReason) reasons.push(commandReason);
  if (!actsDuringTurn(ctx.s, c, ctx.turnId())) reasons.push(`it is not ${c.name}'s turn`);
  if (need !== 'free') {
    // 0.8.330: an ATTACK may not be paid with a standard action granted not to make one (Timeless Locket).
    const pay = canPayAction(normalActionPayer(ctx.s, c), need, attack);
    if (!pay.ok) reasons.push(pay.why ?? 'no action available');
  }
  return reasons;
}

/**
 * 0.8.317 (round 2) — RC p.244, Manipulating Objects: "Drink a Potion … Requires Potion in Hand: The creature must
 * have the potion in hand before drinking it", and the same line for "Administer a Potion". A potion on the belt
 * comes out with "Retrieve or Stow an Item" (a minor action). The engine priced a drink as one minor straight off the
 * belt; now the potion must be in hand, or the command must say `draw` and pay the extra minor before the drink's own
 * action (RC p.236: a minor can be paid with the move, the move with the standard). Free when the draw costs nothing:
 * out of combat, or with Quick Draw ("You can draw … an object, such as a potion, stored in a belt pouch … as part of
 * the same action used to … use the object"). Hands are not checked — the RC's Retrieve line names none.
 */
export function potionNeedsDraw(ctx: Ctx, c: Combatant, item: { inHand?: boolean }): boolean {
  return !item.inHand && ctx.s.phase !== 'exploration' && inCombat(ctx) && !c.passives.features.includes('quickDraw');
}

/** The belt entry a consumable CARD is drunk from — a potion or an elixir the sheet carries on the belt as well as on
 *  the bar (they share an id). An oil or a poison is applied, not drunk, and is not gated. */
function drunkFromBelt(c: Combatant, power: PowerDef): NonNullable<Combatant['consumables']>[number] | null {
  if (power.usage.kind !== 'consumable') return null;
  const belt = c.consumables?.find(x => x.id === power.id && x.uses > 0);
  if (!belt) return null;
  const drunk = belt.kind === 'potionHealing' || belt.kind === 'potionTempHp'
    || [...power.effect, ...power.hit].some(e => e.kind === 'consume' && (e.what === 'potion' || e.what === 'elixir'));
  return drunk ? belt : null;
}

/** Why a drink (or an administration) of a belt potion is refused for the draw, or null. */
function potionDrawReason(ctx: Ctx, c: Combatant, item: { name: string; inHand?: boolean }, cost: 'minor' | 'move' | 'standard' | 'free', draw: boolean, verb: 'drink' | 'administer'): string | null {
  if (!potionNeedsDraw(ctx, c, item)) return null;
  if (!draw) return `${c.name} must have the ${item.name} in hand to ${verb} it — take it out first (a minor action)`;
  const payer = normalActionPayer(ctx.s, c);
  const first = canPayAction(payer, 'minor');
  if (!first.ok) return first.why ?? 'no action left to take the potion out';
  const probe = { ...payer, actions: { ...payer.actions }, history: { ...payer.history } } as Combatant;
  if (first.pays === 'standard' || first.pays === 'move' || first.pays === 'minor') {
    probe.actions[first.pays] -= 1;
    probe.history.actionsTakenThisTurn = (probe.history.actionsTakenThisTurn ?? 0) + 1;
  }
  const second = canPayAction(probe, cost);
  return second.ok ? null
    : `taking the ${item.name} out is a minor action and ${verb === 'drink' ? 'drinking it another' : 'administering it a standard action'} — ${c.name} has not got both left (${second.why ?? 'no action left'})`;
}

/**
 * 0.8.318 (round 3): a hand to take the potion out with (RC p.244: it must be in hand to be drunk or administered).
 * The main hand when it is empty; a two-handed weapon gives one hand up while it is not swung (PHB p.215: both hands to
 * attack with it); a light shield's hand can hold an item (PHB p.213); a second weapon or a heavy shield leaves no hand
 * (a spiked gauntlet — the Unarmed group — does not fill it, as for the `handFree` reading). With no hand free the draw
 * is ALLOWED and said (`noteNoFreeHand`), never refused: the delve has no stow or drop command yet, and a refusal would
 * lock a sword-and-board or two-weapon hero out of potions altogether. Kept for that command when it comes.
 */
function potionHandFree(c: Combatant): boolean {
  const w = c.weapon;
  if (!w || w.twoHanded || w.double) return true;
  const off = c.offHand;
  const secondWeapon = !!off && !off.shield && !(off.groups ?? []).some(g => /unarmed/i.test(g));
  const heavyShield = c.shield === 'heavy' || (!!off?.shield && c.shield !== 'light');
  return !secondWeapon && !heavyShield;
}

/** Pay the draw of a belt potion (when it needs one) and put the potion in hand. */
function drawPotion(ctx: Ctx, c: Combatant, item: { name: string; inHand?: boolean }): void {
  if (potionNeedsDraw(ctx, c, item)) {
    spendAction(ctx, c, canPayAction(normalActionPayer(ctx.s, c), 'minor').pays, undefined, 'minor');
    ctx.note(`${c.name} takes the ${item.name} out`, 'info');
    noteNoFreeHand(ctx, c, item);
  }
  item.inHand = true;
}

/** 0.8.318 (round 3): the potion came out with no hand free — allowed, and said (see `potionHandFree`). */
function noteNoFreeHand(ctx: Ctx, c: Combatant, item: { name: string }): void {
  if (!inCombat(ctx) || potionHandFree(c)) return;
  ctx.note(`${c.name} draws the ${item.name} with no hand free — something is set down or stowed as part of it, which the delve does not track yet`, 'warn');
}

/**
 * 0.8.317 (round 2, review) — RC p.230: a dominated creature "can't take actions voluntarily"; its dominator chooses
 * its one action (engine/dominated.ts). In a delve fight a command in the dominated creature's OWN name is refused —
 * the host's own seat dispatches locally, so the guest-seat refusal (useEncounterHost `seatMayIssue`) never reached it
 * and a seat could command its dominated hero while the brain played it. What the dominator makes it take (its seat's
 * pick, the brain playing a monster dominator's part) carries `byDominator`. The creature still answers its own
 * windows (a saving throw, a decision it is asked), and its turn can be ended once its dominator has chosen.
 * The table (`mode: 'table'`) keeps the DM's hand free: there the DM plays the creature as the dominator says.
 */
function dominatedSelfReason(ctx: Ctx, cmd: Command): string | null {
  if (ctx.s.options.mode !== 'delve' || !inCombat(ctx) || cmd.actorId === 'host') return null;
  const c = ctx.maybe(cmd.actorId);
  if (!c || !has(c, 'dominated') || isByDominator(cmd)) return null;
  if ('decisionId' in cmd && cmd.decisionId) return null;
  if (cmd.type === 'RollSave') return null;
  if (cmd.type === 'EndTurn') {
    return ctx.s.pendingDecisions.some(d => d.kind === 'dominatedAction' && d.dominatedId === c.id)
      ? `${c.name} is dominated — its dominator has not chosen its action yet` : null;
  }
  return `${c.name} is dominated — its dominator chooses its action`;
}

function findDecision(ctx: Ctx, id: string): Decision | null {
  return ctx.s.pendingDecisions.find(d => d.id === id) ?? null;
}

/** S6: something of the actor's the `EndEffect` command may end — its own stance (free), a zone it owns whose
 *  text says it can be dismissed, or a condition (on anyone) whose clock says the owner may end it. */
function endableEffect(ctx: Ctx, c: Combatant, effectId: string): { cost: 'free' | 'minor' | 'standard'; zone?: Zone; on?: Combatant; inst?: ConditionInstance; conjuration?: Conjuration; summon?: Combatant; grab?: boolean } | null {
  const zone = ctx.s.zones.find(z => z.id === effectId && z.ownerId === c.id);
  if (zone) {
    const cost = zone.endAs ?? ownerMayEnd(zone.duration);
    return cost ? { cost, zone } : null;
  }
  // S7: a conjuration of the actor's ("or until you dismiss it as a minor action" — the spirit companion; a
  // sustained one may always be dropped for free), and a summon of the actor's (the summoning rules: a minor action).
  const cj = ctx.s.conjurations.find(x => x.id === effectId && x.ownerId === c.id);
  if (cj) {
    const cost = cj.endAs ?? (clockOwnerId(cj.duration) === c.id ? ownerMayEnd(cj.duration) : null) ?? (cj.duration.kind === 'sustain' ? 'free' : null);
    return cost ? { cost, conjuration: cj } : null;
  }
  const summon = ownedCreatures(ctx.s, c.id, 'summon').find(x => x.id === effectId);
  if (summon) return { cost: 'minor', summon };
  for (const other of ctx.living()) {
    const inst = other.conditions.find(x => x.id === effectId);
    if (!inst) continue;
    // 0.8.351 (O-GRAMMAR-A item 1): a stance whose own clock prints the owner's price ends at it (Nightmare Form: a minor action).
    // 0.8.353 (O-GRAMMAR-D item 3): a beast form no toggle card enters and no clock prices — Wild Shape's minor action.
    if (inst.kind === 'stance' && other.id === c.id) return { cost: printedStanceEnd(inst) ?? defaultBeastFormEnd(inst) ?? 'free', on: other, inst };
    // 0.8.325 (the Phase 3 grab pass's open case): the GRABBER lets go of its own grab as a free action (PHB p.290,
    // Grab: the enemy is immobilized "until it escapes or you end the grab"). A grab's sustain / while-grabbed clock
    // carries no "ends" link, so `EndEffect` refused it and nothing else could let go.
    if (inst.kind === 'grabbed' && inst.sourceId === c.id && c.status.grabbing.includes(other.id)) return { cost: 'free', on: other, inst, grab: true };
    // 0.8.353 (O-GEAR2): an item's switched-on retype whose card prints its own end (Hellfire Staff: a free action).
    if (other.id === c.id && inst.sourceId === c.id && inst.data?.retype?.endAs) return { cost: inst.data.retype.endAs, on: other, inst };
    const cost = ownerMayEnd(inst.duration);
    if (cost && clockOwnerId(inst.duration) === c.id) return { cost, on: other, inst };
    return null;
  }
  return null;
}

/** The squares a creature works this door from — the ONE geometry the command is ruled on, so the table's
 *  badges, the Actor panel and the squares the map lights cannot drift from the legality.
 *
 *  - An EDGE door (the delve's doors: `cells: []`, `edge` = the two floor cells it sits between) is worked
 *    from either of those two squares. You stand in the doorway; a square that only touches it at a corner,
 *    or one beyond a flank square, is not beside the door.
 *  - A door that occupies squares of its own is worked from those squares and every square adjacent to them,
 *    diagonals included (RC adjacency: a door you can touch).
 *
 *  0.8.306 ("the door is out of reach" was the single commonest engine refusal — 31 of 65 in 48 hours):
 *  the rule is unchanged, but it now says where to stand, and the seat lights these squares. */
export function doorReachSquares(door: { cells: Cell[]; edge?: { a: Cell; b: Cell }; edges?: Array<{ a: Cell; b: Cell }> }): Cell[] {
  const out = new Map<string, Cell>();
  const add = (x: number, y: number): void => { out.set(`${x},${y}`, { x, y }); };
  // 0.8.317 (generator v11): a double door is worked from any of the four squares its two leaves join.
  for (const e of doorEdges(door)) { add(e.a.x, e.a.y); add(e.b.x, e.b.y); }
  for (const cell of door.cells) {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) add(cell.x + dx, cell.y + dy);
  }
  return [...out.values()];
}

/** The refusal a player can act on: "out of reach" told them nothing about how close to stand, and it was
 *  the commonest refusal in the game. It names the squares now — the two an edge door joins, or the ones
 *  around a door that occupies its own. */
export function outOfReachReason(door: { cells: Cell[]; edge?: { a: Cell; b: Cell }; edges?: Array<{ a: Cell; b: Cell }> }): string {
  const leaves = doorEdges(door).length;
  const where = leaves > 1 && !door.cells.length
    ? 'stand in one of the four squares the double doorway joins'
    : door.edge && !door.cells.length
      ? 'stand in one of the two squares the doorway joins'
      : 'stand in a square beside the door';
  return `the door is out of reach — ${where}`;
}

/** A door is in reach when ANY of the creature's footprint cells stands in one of its reach squares — a
 *  Large creature reaches a door its off-corner is beside. Exported (Session F) so the table's door badges
 *  and the Actor panel use the ONE geometry the command is ruled on. */
export function doorInReach(door: { cells: Cell[]; edge?: { a: Cell; b: Cell }; edges?: Array<{ a: Cell; b: Cell }> }, c: { pos: { x: number; y: number }; sizeCells: number }): boolean {
  const squares = new Set(doorReachSquares(door).map(s => `${s.x},${s.y}`));
  if (!squares.size) return false;
  for (let dy = 0; dy < c.sizeCells; dy++) for (let dx = 0; dx < c.sizeCells; dx++) {
    if (squares.has(`${c.pos.x + dx},${c.pos.y + dy}`)) return true;
  }
  return false;
}

function powerOf(c: Combatant, id: string, ctx?: Ctx): PowerDef | null {
  const own = c.powers.find(p => p.def.id === id || p.def.name.toLowerCase() === id.toLowerCase())?.def ?? null;
  if (own || !ctx) return own;
  // A conjuration's own attack (Flaming Sphere) is used through its owner.
  return ctx.s.conjurations.find(cj => cj.ownerId === c.id && cj.attack && (cj.attack.id === id || cj.attack.name.toLowerCase() === id.toLowerCase()))?.attack ?? null;
}

/** A power whose unconditional Effect line tells its user to use second wind
 * shares the user's one encounter use with the public SecondWind command.
 * Keep this structural: Dwarven Resilience is source-compiled to this effect,
 * while race and power names are presentation only. */
function ownSecondWindUseReason(c: Combatant, power: PowerDef): string | null {
  const usesOwnSecondWind = power.effect.some(e => e.kind === 'secondWind' && e.mode === 'use' && (e.who == null || e.who === 'self'));
  if (!usesOwnSecondWind) return null;
  if (c.history.secondWindUsed) return 'Second Wind already used this encounter';
  if (c.surges <= 0) return 'no healing surges left';
  if (dyingOut(c)) return `${c.name} is dying`;
  if (c.kind === 'monster') return 'monsters have no Second Wind';
  return null;
}

/** "Make a Strength attack vs. X" (bull rush, grab, moving a grabbed target):
 *  a synthetic melee power — half level + Str modifier against the defense. */
function strengthAttack(actor: Combatant, id: string, name: string, vs: DefenseKey, hit: Effect[]): PowerDef {
  return {
    id, name, action: 'standard', usage: { kind: 'atWill' }, keywords: [], kind: 'attack',
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs, bonus: actor.halfLevel + abilityMod(actor.abilities.str), kind: 'melee' },
    hit, miss: [], effect: [],
  };
}

const SIZE_RANK: Record<string, number> = { tiny: 0, small: 1, medium: 2, large: 3, huge: 4, gargantuan: 5 };

/** A straight path (all steps share one direction), inclusive of the end. */
function straightPath(from: Cell, path: Cell[]): boolean {
  if (!path.length) return false;
  const dx = Math.sign(path[0].x - from.x), dy = Math.sign(path[0].y - from.y);
  let prev = from;
  for (const c of path) {
    if (Math.sign(c.x - prev.x) !== dx || Math.sign(c.y - prev.y) !== dy || chebyshev(prev, c) !== 1) return false;
    prev = c;
  }
  return true;
}

/** RC p.182 long jump: Athletics ÷ 10 squares, doubled with a running start (2+ squares moved first). */
export function jumpDistance(total: number, runningStart: boolean): number {
  return Math.max(0, Math.floor(total / (runningStart ? 5 : 10)));
}

// ── propose ───────────────────────────────────────────────────────────────

export function proposeCommand(ctx: Ctx, cmd: Command): Legality {
  if (ctx.s.phase === 'ended' && !['EndEncounter', 'ShortRest', 'ExtendedRest', 'ApplyEffect', 'SetHp', 'RemoveCondition', 'RemoveCombatant', 'AddCombatant', 'Milestone', 'GrantItem', 'SetMiscDefense', 'AddLoot', 'KeepLoot'].includes(cmd.type)) {
    return no('the encounter has ended');
  }
  { const why = dominatedSelfReason(ctx, cmd); if (why) return no(why); }
  switch (cmd.type) {
    case 'StartEncounter': return ctx.s.phase === 'setup' ? ok() : no(`the encounter already started (phase ${ctx.s.phase})`);
    case 'EndEncounter': return ok();
    case 'ShortRest': case 'ExtendedRest': return inCombat(ctx) ? no('cannot rest during combat') : ok();
    case 'Milestone': return ok();
    case 'ApplyEffect': {
      if (!ctx.maybe(cmd.targetId)) return no('no such target');
      // 0.8.330 (rVbW4vGDYo5ojsYDCW32 — Mark of the Vigilante): a mark applied by hand to the very creature
      // that marks ("Merry Sara 1 is marked by Merry Sara 1", twice, from the playable-notes floor) — a creature cannot
      // mark itself (RC: the marking creature marks another).
      const marker = cmd.sourceId ?? (cmd.actorId !== 'host' ? cmd.actorId : null);
      const marks = cmd.effect.kind === 'mark' || (cmd.effect.kind === 'condition' && cmd.effect.condition === 'marked');
      const markWho = (cmd.effect as { who?: string }).who ?? 'target';
      const onMarker = markWho === 'self' || (markWho === 'target' && marker === cmd.targetId);
      if (marks && marker && onMarker) return no('a creature cannot mark itself — choose the enemy to mark');
      return ok();
    }
    case 'SetHp': {
      const t = ctx.maybe(cmd.targetId);
      if (!t) return no('no such target');
      // pass69 (object targets): an object with no book of hit points has none to set — a
      // pressure plate's attacker carries a nominal 1 that is not the plate's. Left legal,
      // the host's edit fell through the creature path and `killCombatant` took the
      // attacker (bloodiedValue 0, so 0 <= -0), which silently disarms an armed trap.
      // Refuse it out loud instead. A turret and a Ward-stone keep real hit points and are
      // unaffected.
      if (t.kind === 'object' && ctx.s.objects[t.id]?.hp == null) return no(`${t.name} has no hit points to set`);
      return ok();
    }
    case 'SetController': return proposeSetController(ctx, cmd);
    // 0.8.351 (V-TABLE-B, plan decision 26): a campaign table's floors.
    case 'SetAway': return proposeSetAway(ctx, cmd);
    // 0.8.366 (lane A): the DM's hand on the board (engine/handPlace.ts).
    case 'Place': return proposePlace(ctx, cmd);
    case 'SwitchFloor': return proposeSwitchFloor(ctx, cmd);
    // 0.8.353 (V-CTABLE2): a table grab / hidden carried in as the engine's own rule.
    case 'TableCarry': return proposeTableCarry(ctx, cmd);
    case 'GrantItem': return ctx.maybe(cmd.targetId) ? ok() : no('no such target');
    // 0.8.353 (T-LOOT): the run's loot list (engine/loot.ts).
    case 'AddLoot': case 'GiveLoot': case 'EquipLoot': case 'KeepLoot': return proposeLoot(ctx, cmd);
    case 'SetMiscDefense': return proposeSetMiscDefense(ctx, cmd);
    case 'RemoveCondition': { const t = ctx.maybe(cmd.targetId); if (!t) return no('no such target'); return t.conditions.some(x => x.id === cmd.effectId) ? ok() : no('no such effect'); }
    case 'AddCombatant': return ctx.s.combatants[cmd.setup.id] ? no('duplicate combatant id') : ok();
    case 'RemoveCombatant': return ctx.maybe(cmd.combatantId) ? ok() : no('no such combatant');
    case 'RollInitiative': return ok();
    case 'Alert': return ok();
    case 'SpringTrap': return ctx.s.objects[cmd.objectId]?.trap ? ok() : no('no such trap');
    case 'Retreat': return ctx.s.phase === 'setup' ? no('nothing to retreat from') : ok();
    case 'ResolveDecision': {
      const d = findDecision(ctx, cmd.decisionId);
      if (!d) return no('no such decision');
      // The host defaults anything; a combatant resolves only its own.
      if (cmd.actorId !== 'host' && d.forId !== cmd.actorId) return no('that decision is not yours');
      if (d.kind === 'chooseTarget' && d.pendingAttackUse) {
        const reason = attackChoiceStateReason(ctx, d);
        if (reason) return no(reason);
      }
      return ok();
    }
    case 'Explore': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      if (ctx.s.phase !== 'exploration') return no(`exploring is only legal while exploring (phase ${ctx.s.phase})`);
      return moveLegality(ctx, c, cmd);
    }
    case 'Move': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      if (ctx.s.phase === 'exploration') return moveLegality(ctx, c, { type: 'Explore', actorId: c.id, path: cmd.path });
      const reasons = actorTurnCheck(ctx, c, 'free');
      // S6 (condition.custom): "cannot fly", "cannot run", "cannot take move actions", "cannot use move actions to walk or run".
      if (cmd.mode === 'fly' && forbids(c, 'fly')) reasons.push(`${c.name} ${RESTRICTION_LABELS.fly}`);
      if (cmd.mode === 'run' && (forbids(c, 'run') || forbids(c, 'walkOrRun'))) reasons.push(`${c.name} ${RESTRICTION_LABELS.run}`);
      if (cmd.mode === 'walk' && forbids(c, 'walkOrRun')) reasons.push(`${c.name} ${RESTRICTION_LABELS.walkOrRun}`);
      if (cmd.mode !== 'shift' && cmd.mode !== 'crawl' && (forbids(c, 'moveActions') || forbids(c, 'actions'))) reasons.push(`${c.name} ${RESTRICTION_LABELS.moveActions}`);
      if (reasons.length) return no(...reasons);
      // 0.8.331: a drag's measured route may be walked another way to the same square (`quietWalkRoute`).
      return moveLegality(ctx, c, cmd.autoRoute ? { ...cmd, path: quietWalkRoute(ctx, c, cmd) } : cmd);
    }
    case 'StandUp': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      if (forbids(c, 'standUp')) return no(`${c.name} ${RESTRICTION_LABELS.standUp}`);
      if (forbids(c, 'moveActions') || forbids(c, 'actions')) return no(`${c.name} ${RESTRICTION_LABELS.moveActions}`);
      return standUpLegality(ctx, c);
    }
    case 'Charge': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      if (forbids(c, 'charge')) return no(`${c.name} ${RESTRICTION_LABELS.charge}`);
      if (forbids(c, 'attacks') || forbids(c, 'standardActions') || forbids(c, 'actions')) return no(`${c.name} ${RESTRICTION_LABELS.attacks}`);
      const leg = chargeLegality(ctx, c, cmd);
      return { legal: leg.legal, reasons: leg.reasons, cost: leg.cost, provokes: leg.provokes, ...(leg.preview ? { preview: leg.preview } : {}) };
    }
    case 'Attack': case 'UsePower': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const base = powerOf(c, cmd.powerId, ctx); if (!base) return no(`${c.name} has no power ${cmd.powerId}`);
      // S4 (resource.powerPoints): the augment the seat picked IS the card for this use — its lines replace
      // the base card's. Augment 0 (or none) is the base card.
      // 0.8.330 (Battlemind aspects): an augmentation a stance grants (`augmentFrom`) is added to the card as printed.
      const power = cmd.options?.augmentFrom ? withGrantedAugment(c, base, cmd.options.augment, cmd.options.augmentFrom) : augmentedPower(base, cmd.options?.augment);
      if (!power && cmd.options?.augmentFrom) return no(`${base.name} cannot take ${cmd.options.augmentFrom}'s augmentation at ${cmd.options.augment ?? 0} power point${cmd.options.augment === 1 ? '' : 's'} now`);
      if (!power) return no(`${base.name} has no augment at ${cmd.options!.augment} power point${cmd.options!.augment === 1 ? '' : 's'}`);
      if (cmd.type === 'Attack' && !power.attack && power.kind === 'attack') return no(`${power.name} has no attack line`);
      // S6 (condition.custom): "cannot attack", "cannot use daily powers", "cannot take standard actions".
      if (power.attack && forbids(c, 'attacks')) return no(`${c.name} ${RESTRICTION_LABELS.attacks}`);
      if (power.usage.kind === 'daily' && forbids(c, 'dailyPowers')) return no(`${c.name} ${RESTRICTION_LABELS.dailyPowers}`);
      if (power.usage.kind === 'encounter' && forbids(c, 'encounterPowers')) return no(`${c.name} ${RESTRICTION_LABELS.encounterPowers}`);
      if (forbids(c, 'actions')) return no(`${c.name} ${RESTRICTION_LABELS.actions}`);
      // 0.8.342 (RC p.230, Dominated): "The only powers and other game features that the dominator can make the creature
      // use are ones that can be used at will, such as at-will powers." The dominator's window and the brain only ever
      // offered at-will and basic attacks; the command itself now refuses anything else.
      if (isByDominator(cmd) && has(c, 'dominated') && power.usage.kind !== 'atWill' && !power.basic) return no(`${c.name} is dominated — its dominator can make it use only an at-will power, and ${power.name} is not one`);
      if (power.action === 'standard' && forbids(c, 'standardActions')) return no(`${c.name} ${RESTRICTION_LABELS.standardActions}`);
      if (power.action === 'minor' && forbids(c, 'minorActions')) return no(`${c.name} ${RESTRICTION_LABELS.minorActions}`);
      if (power.action === 'move' && forbids(c, 'moveActions')) return no(`${c.name} ${RESTRICTION_LABELS.moveActions}`);
      // 0.8.342 (round 2): the half of a "Melee or Ranged weapon" card the seat named must be one it can make now.
      { const why = attackModeRefusal(c, power, cmd.options); if (why) return no(why); }
      // 0.8.317: a "Melee or Ranged weapon" card held with a thrown weapon is thrown at targets beyond its reach.
      // 0.8.351 (O-FLIGHT-B): a flyby aimed to attack mid-flight is judged from the square (and height) it attacks from.
      const leg = withFlybyPosition(c, power, cmd.options, () => checkPowerUse(ctx, c, throwingView(ctx, c, power, cmd.targetIds, cmd.options), { targetIds: cmd.targetIds, origin: cmd.origin, cells: cmd.cells, options: cmd.options }));
      // The target list the seat is offered before it picks is both halves' (the thrown half adds the far ones).
      // 0.8.342 (round 2): a half the seat named is the only one asked about.
      const half = !cmd.targetIds?.length && !cmd.options?.mode ? thrownHalf(c, power, cmd.options) : null;
      if (half && leg.preview) {
        const farLeg = checkPowerUse(ctx, c, half, { targetIds: [], options: cmd.options });
        const far = farLeg.preview?.legalTargets ?? [];
        const near = new Set(leg.preview.legalTargets ?? []);
        leg.preview.legalTargets = [...new Set([...(leg.preview.legalTargets ?? []), ...far])];
        // 0.8.317 (round 2): the no-target preview's `provokes` is the MELEE half's (none). A target only the throw
        // reaches is a ranged attack, which provokes from every enemy adjacent to the thrower — said per target, so
        // the seat reads it before it picks rather than after the swing.
        if (farLeg.provokes.length) {
          const byTarget: NonNullable<NonNullable<Legality['preview']>['provokesByTarget']> = {};
          for (const id of far) if (!near.has(id)) byTarget[id] = farLeg.provokes.map(p => ({ ...p }));
          if (Object.keys(byTarget).length) leg.preview.provokesByTarget = byTarget;
        }
      }
      const secondWindReason = ownSecondWindUseReason(c, power) ?? assassinPoisonApplyRefusal(c, power);
      const reasons = secondWindReason ? [...leg.reasons, secondWindReason] : leg.reasons;
      return { legal: leg.legal && !secondWindReason, reasons, cost: leg.cost, provokes: leg.provokes, preview: leg.preview };
    }
    case 'UseItemPower': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const power = powerOf(c, cmd.powerId); if (!power) return no(`${c.name} has no item power ${cmd.powerId}`);
      const leg = checkPowerUse(ctx, c, power, { targetIds: cmd.targetIds });
      // 0.8.353 (B-HYB3): one assassin poison per item at a time (engine/assassinPoisons1106.ts).
      const secondWindReason = ownSecondWindUseReason(c, power) ?? assassinPoisonApplyRefusal(c, power);
      const reasons = secondWindReason ? [...leg.reasons, secondWindReason] : leg.reasons;
      // 0.8.317 (round 2): a potion card the belt also carries is drunk from the hand like the belt's own button.
      // Review: the refusal is part of `legal` — it was only a reason beside `legal: true`, so the command went
      // through, the draw was paid out of whatever was left, and nothing was drunk.
      const belt = drunkFromBelt(c, power);
      let drawWhy: string | null = null;
      if (belt && !reasons.length) {
        drawWhy = potionDrawReason(ctx, c, belt, power.action === 'standard' ? 'standard' : power.action === 'move' ? 'move' : power.action === 'free' ? 'free' : 'minor', !!cmd.draw, 'drink');
        if (drawWhy) reasons.push(drawWhy);
      }
      return { legal: leg.legal && !secondWindReason && !drawWhy, reasons, cost: leg.cost, provokes: leg.provokes, preview: leg.preview };
    }
    case 'Sustain': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const zone = ctx.s.zones.find(z => z.id === cmd.effectId && z.ownerId === c.id);
      const cond = !zone ? ctx.living().flatMap(x => x.conditions).find(x => x.id === cmd.effectId && x.duration.kind === 'sustain' && x.duration.ownerId === c.id) : null;
      const cj = !zone && !cond ? ctx.s.conjurations.find(x => x.id === cmd.effectId && x.ownerId === c.id) : null;
      const dur = zone?.duration ?? cond?.duration ?? cj?.duration;
      if (!dur) return no('nothing of yours to sustain by that id');
      if (dur.kind !== 'sustain') return no('that effect does not need sustaining');
      // 0.8.351 (O-GRAMMAR-C item 5): another of the card's Sustain lines (Feylights' Sustain Standard) at its own action.
      const alt = cmd.as && cmd.as !== dur.action ? zone?.sustainAlt?.find(a => a.action === cmd.as) ?? null : null;
      if (cmd.as && cmd.as !== dur.action && !alt) return no(`${zone?.label ?? 'that effect'} has no Sustain ${cmd.as[0].toUpperCase()}${cmd.as.slice(1)} line`);
      const reasons = actorTurnCheck(ctx, c, alt?.action ?? dur.action);
      if (dur.lastSustainedRound === ctx.s.round) reasons.push('already sustained this round');
      // 0.8.317 (round 2, review): a levitation's sustain moves it up or down (Levitate: "up to 3 squares up or down"),
      // never past its limit or the ceiling.
      if (cmd.altitude != null) {
        const rise = cond?.kind === 'hover' ? cond.data?.sustainRise ?? 0 : 0;
        const holder = cond ? ctx.living().find(x => x.conditions.some(y => y.id === cond.id)) : null;
        if (!rise || !holder) reasons.push('this sustain moves nothing up or down');
        else {
          const now = altitudeOf(holder);
          const want = Math.floor(cmd.altitude);
          const cap = Math.min(maxAltitude(ctx, holder), hoverLimitOf(holder));
          if (!Number.isFinite(want) || want < 0) reasons.push('name a height of 0 squares or more');
          else if (Math.abs(want - now) > rise) reasons.push(`the sustain moves ${holder.name} ${rise} square${rise === 1 ? '' : 's'} up or down at most`);
          else if (want > now && want > cap) reasons.push(`${holder.name} can rise ${cap} square${cap === 1 ? '' : 's'} here at most`);
        }
      }
      // 0.8.353 (O-GRAMMAR-D): the Sustain line's own requirements ("You must be in the zone to sustain it", "only if the target
      // is bloodied", "If the target is within 5 squares of you") and a square it may move the zone or conjuration to.
      reasons.push(...sustainRefusals(ctx, c, cmd.effectId, cmd.moveTo));
      return reasons.length ? no(...reasons) : ok({ action: alt?.action ?? dur.action });
    }
    case 'EndEffect': {
      // S6: the actor ends its own stance (a free action, any time it could act), or a zone / a condition
      // whose clock says the owner may end it, at the printed cost on its own turn.
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const found = endableEffect(ctx, c, cmd.effectId);
      if (!found) return no('nothing of yours to end by that id');
      // 0.8.348 (D-GRAMMAR item 1, PHB2 p.83): leaving a toggle form IS a use of the card that enters it — Wild Shape's
      // minor action, its once per round, its exit shift — judged and made as that use.
      const viaPower = found.inst && found.on?.id === c.id ? toggleFormPower(c, found.inst) : null;
      if (viaPower) return proposeCommand(ctx, { type: 'UsePower', actorId: c.id, powerId: viaPower.def.id });
      const cannot = whyCannotAct(c);
      if (cannot) return no(cannot);
      // 0.8.348 (D-GRAMMAR item 2, Mind's Bitter Betrayal): "… as a free action during your turn".
      const ownTurn = found.zone ? zoneEndTurnReason(ctx, found.zone, c) : null;
      if (ownTurn) return no(ownTurn);
      if (found.cost === 'free') return ok({ action: 'free' });
      const reasons = actorTurnCheck(ctx, c, found.cost);
      return reasons.length ? no(...reasons) : ok({ action: found.cost });
    }
    case 'SwapWeapon': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      if (c.side !== 'party') return no('only a party member changes hands');
      const cost = inCombat(ctx) ? swapWeaponCost(c, cmd) : 'free';
      const reasons = inCombat(ctx) ? actorTurnCheck(ctx, c, cost) : (whyCannotAct(c) ? [whyCannotAct(c)!] : []);
      // 0.8.314 (review round): the ACTION-BUDGET refusal names the change it turned down and what stays in the
      // hands. The seat saved the new gear to the sheet before it asked, so a bare "no minor action left" is
      // the one refusal a player cannot act on — the drawer and the table are now holding different things.
      const payWhy = cost === 'minor' ? canPayAction(normalActionPayer(ctx.s, c), 'minor').why ?? null : null;
      if (reasons.length) return no(...reasons.map(x => payWhy && x === payWhy ? `${x} ${swapWeaponDetail(c, cmd)}` : x));
      return ok({ action: cost === 'minor' ? canPayAction(c, 'minor').pays : 'free' });
    }
    case 'SecondWind': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      // S3 (heal.secondWind): a feature can lower what second wind costs ("as a minor action instead of a
      // standard action", "as a free action") — `Passives.secondWindAction`.
      const swAction = secondWindCost(c);
      const cannot = whyCannotAct(c);
      const reasons = swAction === 'free' ? (cannot ? [cannot] : []) : actorTurnCheck(ctx, c, swAction);
      // The free-action path skips `actorTurnCheck` entirely, so the delay gate has to be repeated here.
      if (swAction === 'free' && inCombat(ctx) && c.actions.delaying) reasons.push(DELAYING_REASON(c));
      if (c.history.secondWindUsed) reasons.push('Second Wind already used this encounter');
      if (c.surges <= 0) reasons.push('no healing surges left');
      // 0.8.330 (Unfettered Hunger): second wind spends a surge, which the creature cannot do.
      else if (forbids(c, 'spendSurges')) reasons.push(`${c.name} ${RESTRICTION_LABELS.spendSurges}`);
      if (dyingOut(c)) reasons.push(`${c.name} is dying`);
      if (c.kind === 'monster') reasons.push('monsters have no Second Wind');
      return reasons.length ? no(...reasons) : ok({ action: swAction });
    }
    case 'TotalDefense': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = actorTurnCheck(ctx, c, 'standard');
      return reasons.length ? no(...reasons) : ok({ action: 'standard' });
    }
    case 'AidAnother': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = actorTurnCheck(ctx, c, 'standard');
      const ally = ctx.maybe(cmd.allyId);
      if (!ally || ally.side !== c.side || ally.id === c.id) reasons.push('aid an ally');
      if (cmd.targetId) {
        const tg = ctx.maybe(cmd.targetId);
        if (!tg || tg.side === c.side) reasons.push('aid another works against an enemy');
        else if (!adjacent(c, tg)) reasons.push(`${tg.name} is not adjacent to you`);
      }
      return reasons.length ? no(...reasons) : ok({ action: 'standard' });
    }
    case 'BullRush': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = actorTurnCheck(ctx, c, 'standard', true);
      const tg = ctx.maybe(cmd.targetId);
      if (!tg || tg.side === c.side || tg.kind === 'object') reasons.push('bull rush an enemy');
      else {
        if (!adjacent(c, tg)) reasons.push(`${tg.name} is not adjacent`);
        if ((SIZE_RANK[tg.size] ?? 2) > (SIZE_RANK[c.size] ?? 2) + 1) reasons.push(`${tg.name} is too big to bull rush`);
      }
      return reasons.length ? no(...reasons) : ok({ action: 'standard' });
    }
    case 'Grab': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = actorTurnCheck(ctx, c, 'standard', true);
      // pass69 GAP-5 (RC p.243 / PHB p.290, Grab): "Requirement: You must have a hand free." Asked of the hand
      // model the `self.wielding handFree` predicate already owns, so a two-handed weapon, a shield or a second
      // weapon refuses the grab and a spiked gauntlet (Unarmed group, schema 15) does not.
      // 0.8.325 (the Phase 3 grab pass's open case): a hand that already holds a creature is not free — the count of
      // free hands less the creatures held (`freeHandsForGrab`), so a longsword and one empty hand hold one creature.
      if (!hasFreeHand(c)) reasons.push('a grab needs a hand free');
      else if (freeHandsForGrab(c) <= 0) reasons.push(`a grab needs a hand free — ${c.status.grabbing.length === 1 ? 'the free hand is holding a creature' : 'both free hands are holding creatures'}`);
      const tg = ctx.maybe(cmd.targetId);
      if (!tg || tg.side === c.side || tg.kind === 'object') reasons.push('grab an enemy');
      else {
        if (!adjacent(c, tg)) reasons.push(`${tg.name} is not adjacent`);
        if ((SIZE_RANK[tg.size] ?? 2) > (SIZE_RANK[c.size] ?? 2) + 1) reasons.push(`${tg.name} is more than one size larger than you`);
        if (has(tg, 'grabbed') && tg.conditions.some(x => x.kind === 'grabbed' && x.sourceId === c.id)) reasons.push(`you are already grabbing ${tg.name}`);
      }
      return reasons.length ? no(...reasons) : ok({ action: 'standard' });
    }
    case 'MoveGrabbed': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = actorTurnCheck(ctx, c, 'standard');
      const tg = ctx.maybe(cmd.targetId);
      if (!tg || !c.status.grabbing.includes(tg.id)) reasons.push('you are not grabbing that creature');
      const plan = planMove(ctx, c, { type: 'Move', actorId: c.id, path: cmd.path, mode: 'walk' });
      reasons.push(...plan.reasons.filter(r => !/no move action|double move/.test(r)));
      if (plan.cost > Math.floor(speedFor(c, 'walk') / 2)) reasons.push(`moving a grabbed creature is half speed (${Math.floor(speedFor(c, 'walk') / 2)}); the path costs ${plan.cost}`);
      return reasons.length ? no(...reasons) : ok({ action: 'standard', squares: plan.cost });
    }
    case 'Hide': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = ctx.s.phase === 'exploration' ? [] : actorTurnCheck(ctx, c, 'free');
      // 0.8.331: hidden is per enemy (`hiddenFrom`) — a creature still seen by some enemy may try again.
      const foes = ctx.living().filter(e => e.side !== c.side && e.kind !== 'object');
      if (c.status.hidden && foes.every(e => hiddenFrom(c, e))) reasons.push(`${c.name} is already hidden`);
      if (ctx.s.phase !== 'exploration') {
        if (!c.history.movedThisTurn) reasons.push('hide at the end of a move');
        if (c.actions.freeUsedThisTurn.includes('hide')) reasons.push('one Stealth check per turn');
      }
      const watchers = ctx.living().filter(e => e.side !== c.side && e.kind !== 'object' && (ctx.s.phase !== 'exploration' || e.status.alerted || combatantsSee(ctx.terrain(), e, c)));
      // 0.8.331 (RC Stealth, per creature): refused only when every watcher it is not already hidden from sees it
      // plainly — cover or concealment from ONE of them is enough to hide from that one.
      const open = watchers.filter(e => !hiddenFrom(c, e));
      // 0.8.340: superior cover or total concealment against at least one of them (`canBecomeHiddenFrom`).
      const exposed = open.length > 0 && open.every(e => !canBecomeHiddenFrom(ctx, e, c)) ? open[0] : null;
      if (exposed) reasons.push(`${exposed.name} sees you plainly: you need superior cover or total concealment to hide`);
      // The DC the roll will face (RC p.152): the highest passive Perception
      // among enemies that see you — the panel shows it beside the button.
      const seeing = watchers.filter(e => combatantsSee(ctx.terrain(), e, c));
      const stealthDc = seeing.reduce((m, e) => Math.max(m, 10 + perceptionOf(ctx.s, e)), 10);
      return reasons.length ? no(...reasons) : ok({ action: 'free' }, [], { stealthDc });
    }
    case 'Search': {
      // 0.8.348 (D-SIGHT): an active Perception check against the creatures hidden from the searcher — a minor action.
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      // 0.8.353 (O-ITEMS2 — Nightmare's Keen Senses: "You can make a Perception check to locate a hidden enemy as a free action
      // once on your turn"): the search is free once on the owner's turn.
      const free = freeSearchAvailable(ctx, c);
      const reasons = actorTurnCheck(ctx, c, free ? 'free' : 'minor');
      const why = searchRefusal(ctx, c);
      if (why) reasons.push(why);
      return reasons.length ? no(...reasons) : ok({ action: free ? 'free' : 'minor' });
    }
    case 'Bluff': {
      // 0.8.340 (YPUWSQkeKrPS5fcJ505H — RC p.137 "Gain Combat Advantage"): a standard action, a minor with a
      // feature that says so (Deadly Bluff, Accomplished Liar, Blade Feint, the Beguiler Bloodline — `bluffCaMinor`);
      // Bluff vs the target's passive Insight; once per encounter against each enemy.
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const minor = (c.passives.features ?? []).includes('bluffCaMinor');
      const reasons = actorTurnCheck(ctx, c, minor ? 'minor' : 'standard');
      const t = ctx.maybe(cmd.targetId);
      if (!t || t.status.dead || t.side === c.side || t.kind === 'object') reasons.push('choose an enemy to feint');
      else {
        if (!combatantsSee(ctx.terrain(), t, c)) reasons.push(`${t.name} cannot see you`);
        if ((c.history.bluffedIds ?? []).includes(t.id)) reasons.push(`${c.name} has already tried to feint ${t.name} this encounter`);
      }
      return reasons.length ? no(...reasons) : ok({ action: minor ? 'minor' : 'standard' });
    }
    case 'Jump': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = ctx.s.phase === 'exploration' ? [] : actorTurnCheck(ctx, c, 'move');
      const ms = movementState(c);
      if (!ms.canMove || ms.mustCrawl) reasons.push(ms.reason ?? `${c.name} cannot jump while prone`);
      if (!straightPath(c.pos, cmd.path)) reasons.push('a jump is a straight line');
      else {
        const t = ctx.terrain();
        for (const cell of cmd.path) for (const f of footprintCells(cell, c.sizeCells)) if (!inBounds(t, f)) reasons.push('the jump leaves the map');
        const end = cmd.path[cmd.path.length - 1];
        const occ = canOccupy(ctx.s, t, c, end);
        if (!occ.ok) reasons.push(`cannot land there: ${occ.reason}`);
        for (const cell of cmd.path.slice(0, -1)) for (const f of footprintCells(cell, c.sizeCells)) if (isSolid(t, f)) reasons.push('cannot jump through a wall');
      }
      return reasons.length ? no(...reasons) : ok({ action: ctx.s.phase === 'exploration' ? 'free' : 'move', squares: cmd.path.length });
    }
    case 'FallProne': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = ctx.s.phase === 'exploration' ? [] : actorTurnCheck(ctx, c, 'free');
      if (has(c, 'prone')) reasons.push(`${c.name} is already prone`);
      return reasons.length ? no(...reasons) : ok({ action: 'free' });
    }
    case 'AttackConjuration': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const cj = ctx.s.conjurations.find(x => x.id === cmd.conjurationId);
      if (!cj) return no('no such conjuration');
      if (!cj.attackable) return no(`${cj.label} cannot be attacked`);
      // 0.8.348 (F-CONJ): "It is immune to your attacks" (Shaped Consciousness).
      { const immune = conjurationAttackRefusal(cj, c.id); if (immune) return no(immune); }
      const power = powerOf(c, cmd.powerId); if (!power?.attack) return no('no such attack power');
      const reasons = actorTurnCheck(ctx, c, 'standard', true);
      const reach = power.area.kind === 'melee' ? Math.max(1, c.reach) : power.area.kind === 'ranged' ? power.area.range : 1;
      // 0.8.353 (T-WALLS2): a per-square wall is attacked at one square (the named one, else the nearest).
      { const bad = wallSquareRefusal(cj, cmd.cell); if (bad) return no(bad); }
      const aimed = wallSquareFor(cj, c, cmd.cell);
      const near = (aimed ? [aimed] : cj.cells).some(k => { const [x, y] = k.split(',').map(Number); return Math.max(Math.abs(x - c.pos.x), Math.abs(y - c.pos.y)) <= reach; });
      if (!near) reasons.push(`${cj.label} is out of range`);
      // 0.8.351 (O-CONJ-A): melee or ranged only, seen, line of effect, not a spent card.
      reasons.push(...conjurationAttackReasons(ctx, c, cj, power));
      if (reasons.length) return no(...reasons);
      // 0.8.353 (O-CONJ-D): the roll's preview as a creature target's (attacker bonuses, CA, cover, concealment, damage).
      return ok({ action: 'standard' }, [], { perTarget: [conjurationAttackPreview(ctx, c, cj, power, cmd.cell)] });
    }
    case 'ExpendConjuration': {
      // 0.8.351 (O-CONJ-B — Call Forth the Seven Keys): "You can expend a keybearer as a free action during your turn".
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const cj = ctx.s.conjurations.find(x => x.id === cmd.conjurationId);
      const reasons = expendReasons(c, cj);
      // 0.8.353 (O-CONJ-D): a named benefit must be one not yet taken.
      if (!reasons.length && cmd.benefit != null && !benefitsLeft(cj!).includes(cmd.benefit)) reasons.push(`that benefit of ${cj!.label.replace(/\s+\d+$/, '')} is taken or does not exist`);
      if (reasons.length) return no(...reasons);
      const turn = actorTurnCheck(ctx, c, 'free');
      if (ctx.turnId() !== c.id) turn.push(`${cj!.label} is expended during your turn`);
      return turn.length ? no(...turn) : ok({ action: 'free' });
    }
    case 'MoveConjuration': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const cj = ctx.s.conjurations.find(x => x.id === cmd.conjurationId && x.ownerId === c.id);
      if (!cj) return no('no such conjuration of yours');
      if (!cj.move) return no(`${cj.label} cannot be moved`);
      // 0.8.351 (O-CONJ-B): a group's one move action moves each of its conjurations ("You move each guardian").
      const cost = conjurationMoveCost(ctx, c, cj);
      const reasons = actorTurnCheck(ctx, c, cost);
      if (cost !== 'free' && (forbids(c, 'moveActions') || forbids(c, 'actions'))) reasons.push(`${c.name} ${RESTRICTION_LABELS.moveActions}`);
      const squares = cj.move.squares === 'speed' ? speedFor(c, 'walk') : cj.move.squares;
      const [fx, fy] = cj.cells[0].split(',').map(Number);
      if (Math.max(Math.abs(cmd.to.x - fx), Math.abs(cmd.to.y - fy)) > squares) reasons.push(`${cj.label} moves at most ${squares} squares`);
      const t = ctx.terrain();
      if (!inBounds(t, cmd.to) || isSolid(t, cmd.to)) reasons.push('that square is blocked');
      else if (ctx.living().some(x => x.kind !== 'object' && footprintCells(x.pos, x.sizeCells).some(f => f.x === cmd.to.x && f.y === cmd.to.y))) reasons.push('that square is occupied');
      else if (ctx.s.conjurations.some(x => x.id !== cj.id && x.cells.includes(keyOf(cmd.to)))) reasons.push('that square holds another conjuration');
      return reasons.length ? no(...reasons) : ok({ action: cost === 'free' ? 'free' : cost });
    }
    case 'SpendActionPoint': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = actorTurnCheck(ctx, c, 'free');
      // pass69 GAP-3: spending the point IS a free action (RC p.106), and free actions survive a charge — but the
      // whole point buys an extra STANDARD action, and RC p.240's No Further Actions leaves no action to take.
      // The engine accepted the spend, burned the once-per-encounter point, granted the standard action, and then
      // refused every use of it through `canPayAction`'s `charged` gate: the one outcome neither reading of the
      // rule supports. The engine's rule choice (RC p.240 over the errata'd PHB p.287, recorded as an
      // ADJUDICATION in ENGINE-SEMANTICS.md) is unchanged; the spend is now refused up front, in `canPayAction`'s
      // own words, so the point is still there afterwards.
      if (c.actions.charged) reasons.push(CHARGED_NO_ACTIONS);
      if (forbids(c, 'actionPoints')) reasons.push(`${c.name} ${RESTRICTION_LABELS.actionPoints}`);
      if (c.actions.actionPoints <= 0) reasons.push('no action points');
      if (c.actions.apUsedThisEncounter) reasons.push('an action point was already spent this encounter');
      if (ctx.s.phase === 'surprise') reasons.push('action points cannot be spent during a surprise round');
      return reasons.length ? no(...reasons) : ok({ action: 'actionPoint' });
    }
    case 'Delay': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = actorTurnCheck(ctx, c, 'free');
      // pass69 (conditions GAP-2), RC p.240, Delay: "You must delay before taking any actions on your turn."
      // A full standard+move+minor budget used to stand in for "has taken no actions", so a creature whose turn
      // STARTS short — dazed, dominated, under a "cannot take move actions" restriction, a sentinel-animal
      // companion — could never delay however little it had done. Ask the per-turn count instead.
      const acted = (c.history.actionsTakenThisTurn ?? 0) > 0 || c.history.attacksThisTurn > 0 || c.history.movedThisTurn;
      if (acted) reasons.push('delay before taking any action');
      // 0.8.342: the initiative position chosen — a creature that takes its own turn in this order, not the delayer.
      if (cmd.afterId != null) {
        const after = ctx.maybe(cmd.afterId);
        if (!after || after.id === c.id) reasons.push('choose another creature to come back after');
        else if (!ctx.s.order.includes(after.id) || after.status.dead || after.status.removed) reasons.push(`${after.name} has no turn in this order`);
        else if (after.ownerId != null && actsOnOwnersTurn(after)) reasons.push(`${after.name} acts on its owner's turn — choose its owner`);
      }
      return reasons.length ? no(...reasons) : ok();
    }
    case 'ResumeDelayed': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      if (!c.actions.delaying) return no(`${c.name} is not delaying`);
      if (ctx.turnId() === c.id) return no('already acting');
      return ok();
    }
    case 'Ready': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = actorTurnCheck(ctx, c, 'standard');
      if (!powerOf(c, cmd.powerId)) reasons.push('no such power to ready');
      // 0.8.317 (Rhino Strike): a readied card fires on its own, and a charge-only card is only ever a charge's attack.
      else { const readied = powerOf(c, cmd.powerId)!; if (readied.chargeOnly && readied.charge !== 'required') reasons.push(chargeOnlyReason(readied)); }
      if (cmd.trigger === 'creatureActs' && (!cmd.creatureId || !ctx.maybe(cmd.creatureId))) reasons.push('name the creature whose turn triggers the action');
      return reasons.length ? no(...reasons) : ok({ action: 'standard' });
    }
    case 'EndTurn': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      if (!inCombat(ctx)) return no(`no turn to end (phase ${ctx.s.phase})`);
      if (ctx.turnId() !== c.id) return no(`it is not ${c.name}'s turn`);
      if (ctx.s.suspended) return no('a decision is pending');
      const participants = [c, ...ownedCreatures(ctx.s, c.id).filter(actsOnOwnersTurn)];
      if (participants.some(beast => rangerProtectiveMove(ctx, beast).required)) return no('a Ranger companion still owes protective movement toward its owner');
      return ok();
    }
    case 'OpenDoor': case 'CloseDoor': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const door = ctx.s.battlefield.doors.find(d => d.id === cmd.doorId);
      if (!door) return no('no such door');
      const reasons = ctx.s.phase === 'exploration' ? [] : actorTurnCheck(ctx, c, 'minor');
      if (!doorInReach(door, c)) reasons.push(outOfReachReason(door));
      if (cmd.type === 'OpenDoor') { const ward = wardHolds(ctx.s, door); if (ward) reasons.push(ward); }
      if (cmd.type === 'OpenDoor' && door.state === 'locked') reasons.push('the door is locked');
      if (cmd.type === 'OpenDoor' && door.state === 'open') reasons.push('the door is already open');
      if (cmd.type === 'CloseDoor' && door.state !== 'open') reasons.push('the door is not open');
      // 0.8.317: a door does not close through a creature — a Large one standing in an open double doorway has
      // both leaves' squares under it, and a closed door there would be a wall through its space.
      if (cmd.type === 'CloseDoor' && door.state === 'open') { const inWay = doorStraddledBy(ctx.s, door); if (inWay) reasons.push(`the door cannot close: ${inWay.name} is standing in the doorway`); }
      return reasons.length ? no(...reasons) : ok({ action: ctx.s.phase === 'exploration' ? 'free' : 'minor' });
    }
    case 'PickLock': case 'ForceDoor': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const door = ctx.s.battlefield.doors.find(d => d.id === cmd.doorId);
      if (!door) return no('no such door');
      const reasons = ctx.s.phase === 'exploration' ? [] : actorTurnCheck(ctx, c, 'standard');
      if (door.state !== 'locked') reasons.push('the door is not locked');
      if (!doorInReach(door, c)) reasons.push(outOfReachReason(door));
      { const ward = wardHolds(ctx.s, door); if (ward) reasons.push(ward); }
      return reasons.length ? no(...reasons) : ok({ action: ctx.s.phase === 'exploration' ? 'free' : 'standard' });
    }
    case 'DrinkPotion': {
      // RC "Manipulating Objects": DRINK A POTION is a minor action; ADMINISTER A POTION is a "Standard action.
      // The creature must be adjacent to whoever is administering the potion and must be either helpless or
      // willing." 0.8.307 ("is there a way to give my ally a potion?"): the command had carried an
      // optional `targetId` since Session A, but it cost a minor either way, nothing checked whose side the
      // target was on, and no client ever sent one. The potion still comes off the GIVER's belt and the surge
      // and the hit points are the DRINKER's, which is what the card says ("Drink this potion and spend a
      // healing surge … you regain 10 hit points"). 0.8.317 (round 2): "Requires Potion in Hand" is modelled — see
      // `potionDrawReason`.
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const target = cmd.targetId ? ctx.maybe(cmd.targetId) : c;
      const administering = !!target && target.id !== c.id;
      const cost = administering ? 'standard' as const : 'minor' as const;
      const reasons = ctx.s.phase === 'exploration' ? [] : actorTurnCheck(ctx, c, cost);
      const item = c.consumables?.find(x => x.id === cmd.consumableId);
      if (!item || item.uses <= 0) reasons.push('no such potion');
      // 0.8.353 (B-HYB3): "Only you can use your assassin poisons" — a vial is applied with its card, never drunk or given.
      else if (assassinPoisonDrinkRefusal(c, item, target ?? null)) reasons.push(assassinPoisonDrinkRefusal(c, item, target ?? null)!);
      else if (!reasons.length) { const why = potionDrawReason(ctx, c, item, cost, !!cmd.draw, administering ? 'administer' : 'drink'); if (why) reasons.push(why); }
      if (!target) reasons.push('no such target');
      else if (target.surges <= 0 && item?.kind === 'potionHealing') reasons.push(`${target.name} has no healing surge to spend`);
      if (target && administering) {
        if (target.kind === 'object') reasons.push(`${target.name} cannot drink`);
        else if (!adjacent(c, target)) reasons.push(`${target.name} is not adjacent`);
        // "either helpless or willing": an ally is willing; anything else has to be helpless before it swallows.
        if (target.side !== c.side && !isHelpless(target)) reasons.push(`${target.name} is not an ally`);
      }
      return reasons.length ? no(...reasons) : ok({ action: ctx.s.phase === 'exploration' ? 'free' : cost });
    }
    case 'ChangeAltitude': {
      // 0.8.317 (round 2): straight up or down (engine/altitude.ts). A flyer pays it out of its fly speed; a hovering
      // (levitating) creature may only come down.
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = ctx.s.phase === 'exploration' ? [] : actorTurnCheck(ctx, c, 'free');
      const now = altitudeOf(c);
      const want = Math.floor(cmd.altitude);
      const fly = flySpeedOf(c);
      if (!Number.isFinite(want) || want < 0) return no('name a height of 0 squares or more');
      if (want === now) reasons.push(now ? `${c.name} is already ${now} square${now === 1 ? '' : 's'} up` : `${c.name} is already on the ground`);
      if (fly <= 0 && !(want < now && canStayAloft(c))) reasons.push(now > 0 ? `${c.name} cannot fly — it can only come down while something holds it up` : `${c.name} has no fly speed`);
      const ms = movementState(c);
      if (fly > 0 && !ms.canMove) reasons.push(ms.reason ?? `${c.name} cannot move`);
      const cap = Math.min(maxAltitude(ctx, c), hoverLimitOf(c));
      if (want > now && want > cap) reasons.push(`${c.name} can rise ${cap} square${cap === 1 ? '' : 's'} here at most (the ceiling)`);
      let action: 'move' | 'none' | 'free' = 'free';
      if (ctx.s.phase !== 'exploration' && inCombat(ctx) && !reasons.length) {
        const squares = Math.abs(want - now);
        const mip = c.actions.moveInProgress;
        if (mip?.mode === 'fly' && mip.remaining >= squares) action = 'none';
        else {
          const pay = canPayAction(normalActionPayer(ctx.s, c), 'move');
          if (!pay.ok) reasons.push(pay.why ?? 'no move action left');
          else if (fly > 0 && squares > fly) reasons.push(`${squares} squares is more than ${c.name}'s fly speed (${fly})`);
          action = 'move';
        }
      }
      return reasons.length ? no(...reasons) : ok({ action });
    }
    case 'RetrieveItem': {
      // 0.8.317 (round 2): RC p.244, "Retrieve or Stow an Item: Minor action" — the potion comes off the belt into a hand.
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = ctx.s.phase === 'exploration' ? [] : actorTurnCheck(ctx, c, 'minor');
      const item = c.consumables?.find(x => x.id === cmd.consumableId);
      if (!item || item.uses <= 0) reasons.push('no such item on the belt');
      else if (item.inHand) reasons.push(`${c.name} already has the ${item.name} in hand`);
      return reasons.length ? no(...reasons) : ok({ action: ctx.s.phase === 'exploration' ? 'free' : 'minor' });
    }
    case 'RecallCompanion': {
      // HotFK, Animal Companion: "Minor Action: You take a minor action and lose
      // a healing surge. Doing so causes your animal companion to appear in the
      // nearest unoccupied space, with hit points equal to your healing surge
      // value." Only a companion whose printed rule DISMISSES it at 0 hit
      // points can be called back this way; a beast that fell unconscious is
      // healed, not re-summoned.
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = ctx.s.phase === 'exploration' ? [] : actorTurnCheck(ctx, c, 'minor');
      const why = whyCannotRecall(ctx.s, c, ctx.s.combatants[cmd.companionId]);
      if (why) reasons.push(why);
      return reasons.length ? no(...reasons) : ok({ action: ctx.s.phase === 'exploration' ? 'free' : 'minor' });
    }
    case 'Stabilize': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      // 0.8.351 (O-GRAMMAR-B item 6): Combat Medic's first aid at a minor action (`stabilizeAction`).
      const reasons = ctx.s.phase === 'exploration' ? [] : actorTurnCheck(ctx, c, stabilizeAction(c));
      const t = ctx.maybe(cmd.targetId);
      if (!t) reasons.push('no such target');
      else {
        // 0.8.351 (T-RULES): the First Aid verb's refusals (`whyCannotStabilize`) — a stable ally is not rolled for again.
        const why = whyCannotStabilize(t);
        if (why) reasons.push(why);
        if (!adjacent(c, t)) reasons.push('the target must be adjacent');
      }
      return reasons.length ? no(...reasons) : ok({ action: stabilizeAction(c) });
    }
    case 'FirstAid': {
      // pass69 (rules fidelity) — RC p.145, Heal / First Aid. One standard action, one Heal check, an adjacent
      // ally. An unconscious or dying ally is a legal target: it is still on the board, so `adjacent` finds it.
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = ctx.s.phase === 'exploration' ? [] : actorTurnCheck(ctx, c, cmd.mode === 'stabilize' ? stabilizeAction(c) : 'standard');
      const t = ctx.maybe(cmd.targetId);
      if (!t) return no(...reasons, 'no such target');
      if (t.id === c.id) reasons.push('first aid is administered to an ally, not to yourself');
      if (t.side !== c.side) reasons.push(`${t.name} is not an ally`);
      if (!adjacent(c, t)) reasons.push('the target must be adjacent');
      if (t.status.dead || t.status.removed) reasons.push(`${t.name} is beyond first aid`);
      if (cmd.mode === 'stabilize' && !t.status.dying) reasons.push(`${t.name} is not dying`);
      if (cmd.mode === 'stabilize' && t.status.stable) reasons.push(`${t.name} is already stable`);
      if (cmd.mode === 'secondWind') {
        // The ALLY's second wind is what is spent, so the ally's own limits are the ones that refuse it — and
        // they are the ONLY ones (pass69 S5). RC p.145: first aid lets the ally "spend a healing surge as if he
        // or she had used second wind", and the ally spends no action of its own, so a DYING ally is a legal
        // target: it cannot act, but it is not being asked to. The surge heals it from 0, which stops the dying
        // (`heal` calls `wakeUp`) — the point of the use. The self-`SecondWind` command still refuses a dying
        // creature, because that one is an action the dying creature would have to take itself.
        if (t.history.secondWindUsed) reasons.push(`${t.name} has already used Second Wind this encounter`);
        if (t.surges <= 0) reasons.push(`${t.name} has no healing surges left`);
        if (t.kind === 'monster') reasons.push('monsters have no Second Wind');
      }
      if (cmd.mode === 'grantSave') {
        const saves = t.conditions.filter(x => x.duration.kind === 'saveEnds');
        if (!saves.length) reasons.push(`${t.name} has nothing to save against`);
        else if (cmd.effectId && !saves.some(x => x.id === cmd.effectId)) reasons.push('no such save-ends effect on the target');
      }
      return reasons.length ? no(...reasons) : ok({ action: cmd.mode === 'stabilize' ? stabilizeAction(c) : 'standard' });
    }
    case 'EscapeGrab': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const reasons = actorTurnCheck(ctx, c, 'move');
      if (!has(c, 'grabbed')) reasons.push(`${c.name} is not grabbed`);
      return reasons.length ? no(...reasons) : ok({ action: 'move' });
    }
    case 'DragAlly': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const leg = dragLegality(ctx, c, cmd);
      return { legal: leg.legal, reasons: leg.reasons, cost: leg.cost, provokes: leg.provokes };
    }
    case 'SkillCheck': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      if (typeof cmd.skill !== 'string' || !cmd.skill.trim()) return no('no such skill');
      return ok();
    }
    case 'Interrupt': case 'React': case 'DeclineReaction': {
      const d = findDecision(ctx, cmd.decisionId);
      if (!d || (d.kind !== 'reaction' && d.kind !== 'attackRoll' && d.kind !== 'attackHit')) return no('no such reaction decision');
      if (d.forId !== cmd.actorId) return no('that decision is not yours');
      // 0.8.340: an augment tier must be one the window listed (the owner could pay for it when it opened).
      if (cmd.type !== 'DeclineReaction' && !d.options.some(o => o.powerId === cmd.powerId && (o.augment ?? 0) === (cmd.augment ?? 0))) return no('that power is not offered');
      // 0.8.353 (O-REROLL-C): a pick of the damage dice must be one the window listed.
      if (cmd.type !== 'DeclineReaction' && cmd.dice?.length && !pickOffered(d.options, cmd.powerId, cmd.dice)) return no('those dice are not offered');
      const cost = cmd.type === 'DeclineReaction' ? 'none' : d.options.find(o => o.powerId === cmd.powerId)?.actionCost;
      return ok({ action: cost === 'none' ? 'none' : cost === 'free' ? 'free' : cost === 'opportunity' ? 'opportunity' : 'immediate' });
    }
    case 'TakeOA': case 'DeclineOA': {
      const d = findDecision(ctx, cmd.decisionId);
      if (!d || d.kind !== 'opportunityAttack') return no('no such opportunity-attack decision');
      if (d.forId !== cmd.actorId) return no('that decision is not yours');
      if (cmd.type === 'TakeOA') {
        const taker = ctx.maybe(d.forId), mover = ctx.maybe(d.againstId);
        if (!taker || !mover) return no('the attacker or target is no longer present');
        const reason = opportunityAttackReason(ctx, taker, mover, d.provokedBy);
        // 0.8.351 (O-CONJ-A — Fire Hawk): a follow-up-only window is answered with its card (named, or the first).
        const follow = reason ? provokeFollowUps(ctx, taker, mover) : [];
        if (reason && !(cmd.powerId != null ? follow.some(o => o.powerId === cmd.powerId) : follow.length > 0)) return no(reason);
        if (reason) return ok({ action: 'opportunity' });
        // Schema 64: a card in place of the basic attack must be one the window offered, and still standing.
        if (cmd.powerId != null && !opportunitySubstitutes(ctx, taker, mover).some(o => o.powerId === cmd.powerId && (o.augment ?? 0) === (cmd.augment ?? 0))
          // 0.8.318 (Combat Agility): or answer the provocation itself, in the same window.
          && !provokeResponses(ctx, taker, mover).some(o => o.powerId === cmd.powerId)) return no('that power cannot stand in for the opportunity attack now');
      }
      return ok({ action: cmd.type === 'TakeOA' ? 'opportunity' : 'none' });
    }
    case 'ChooseForcedMoveDestination': {
      const d = findDecision(ctx, cmd.decisionId);
      if (!d || d.kind !== 'forcedMoveDestination') return no('no such decision');
      if (d.forId !== cmd.actorId) return no('that decision is not yours');
      // 0.8.314: "leave it where it is" — forced movement is up to the printed distance (RC p.211), so the
      // seat that owns the effect may take none of it. Only when the window said so.
      if (cmd.decline) { if (!d.canDecline) return no('this forced movement is not yours to decline'); return ok(); }
      // 0.8.341: a route, square by square — judged step by step; a named cell must be where it ends.
      if (cmd.path?.length) {
        const why = forcedPathRefusal(ctx, d, cmd.path);
        if (why) return no(why);
        const end = cmd.path[cmd.path.length - 1];
        if (cmd.cell && (cmd.cell.x !== end.x || cmd.cell.y !== end.y)) return no('the route does not end on the square named');
        return ok();
      }
      if (!cmd.cell) return no('name a square');
      if (!d.candidates.some(c => c.x === cmd.cell!.x && c.y === cmd.cell!.y)) return no('that square is not a legal destination');
      return ok();
    }
    case 'ChooseMoveDestination': {
      // S5 (move.destinationChoice): a candidate square, or "after the attack" when the window offered it.
      const d = findDecision(ctx, cmd.decisionId);
      if (!d || d.kind !== 'moveDestination') return no('no such decision');
      if (d.forId !== cmd.actorId) return no('that decision is not yours');
      if (cmd.defer) { if (!d.canDefer) return no('this move cannot wait until after the attack'); return ok(); }
      // 0.8.341: a route, square by square — judged step by step; a named cell must be where it ends.
      if (cmd.path?.length) {
        const why = movePathRefusal(ctx, d, cmd.path);
        if (why) return no(why);
        const end = cmd.path[cmd.path.length - 1];
        if (cmd.cell && (cmd.cell.x !== end.x || cmd.cell.y !== end.y)) return no('the route does not end on the square named');
        return ok();
      }
      if (!cmd.cell) return no('name a square, or defer');
      if (!d.candidates.some(c => c.x === cmd.cell!.x && c.y === cmd.cell!.y)) return no('that square is not a legal destination');
      return ok();
    }
    case 'ChooseAreaAnchor': {
      // 0.8.309: where a mid-line blast falls — one of the window's own legal anchors, and only the seat it was
      // offered to may name it.
      const d = findDecision(ctx, cmd.decisionId);
      if (!d || d.kind !== 'areaAnchor') return no('no such decision');
      if (d.forId !== cmd.actorId) return no('that decision is not yours');
      if (!d.options.some(o => o.cell.x === cmd.cell.x && o.cell.y === cmd.cell.y)) return no(d.area.kind === 'areaBurst' ? 'the burst cannot be centred there' : 'the blast cannot fall there');
      return ok();
    }
    case 'KnockOut': {
      const d = findDecision(ctx, cmd.decisionId);
      if (!d || d.kind !== 'knockOut') return no('no such decision');
      if (d.forId !== cmd.actorId) return no('that decision is not yours');
      return ok();
    }
    case 'ChooseTarget': {
      const d = findDecision(ctx, cmd.decisionId);
      if (!d || d.kind !== 'chooseTarget') return no('no such decision');
      if (d.forId !== cmd.actorId) return no('that decision is not yours');
      // 0.8.318 (Specter of Doubt): "you CAN make the following attack" — none of them, when the window says so.
      if (cmd.decline) return d.canDecline ? ok() : no('this choice cannot be declined');
      if (!cmd.targetId || !d.candidates.includes(cmd.targetId)) return no('not a candidate');
      if (d.pendingAttackUse) {
        const reason = attackChoiceReason(ctx, d, cmd.targetId);
        if (reason) return no(reason);
      }
      return ok();
    }
    case 'ChooseEffect': {
      // pass69 (GAP-7): only the seat the window was offered to may answer it, and only with a printed branch.
      const d = findDecision(ctx, cmd.decisionId);
      if (!d || d.kind !== 'chooseEffect') return no('no such decision');
      if (d.forId !== cmd.actorId) return no('that decision is not yours');
      if (!d.options.some(o => o.key === cmd.option)) return no('not one of the printed choices');
      return ok();
    }
    case 'ChooseDominatedAction': {
      // 0.8.317 (round 2): only the dominator's seat answers, with one of the window's own choices.
      const d = findDecision(ctx, cmd.decisionId);
      if (!d || d.kind !== 'dominatedAction') return no('no such decision');
      if (cmd.actorId !== 'host' && d.forId !== cmd.actorId) return no('that decision is not yours');
      // Review: the pick is the creature's ACTION, and nothing may act while another flow is parked on a window (the
      // answer still gets past the suspension gate — engine.ts `answersDecision` — so "nothing" can always be said).
      if (ctx.s.suspended && cmd.option !== 'none') return no('another window is still open — it is answered first');
      // Review: the pick is checked as the creature's own command NOW (`dominatedChoiceReason`), so one the rules
      // refuse is refused here, before anything is spent, and the window stays open for another pick.
      const why = dominatedChoiceReason(ctx, d, cmd.option, cmd.cell ?? null, cmd.route, cmd.run === true);
      return why ? no(why) : ok();
    }
    case 'ChooseRestSurges': {
      // pass69 (the party's short rest): only the seat the rest window belongs to may answer it, only with a
      // whole number of surges it actually holds, and never with more than would restore anything.
      const d = findDecision(ctx, cmd.decisionId);
      if (!d || d.kind !== 'restSurges') return no('no such decision');
      if (d.forId !== cmd.actorId) return no('that decision is not yours');
      if (!Number.isInteger(cmd.surges) || cmd.surges < 0) return no('say how many healing surges to spend');
      if (cmd.surges > d.maxUseful) {
        return no(d.maxUseful === 0 ? 'no healing surge would restore anything' : `at most ${d.maxUseful} healing surge${d.maxUseful === 1 ? '' : 's'} would restore anything`);
      }
      if (cmd.recall && !d.recall) return no('no animal companion is waiting to be called back');
      if (cmd.surges + (cmd.recall ? 1 : 0) > d.surges) return no(`only ${d.surges} healing surge${d.surges === 1 ? '' : 's'} left`);
      return ok();
    }
    case 'RollSave': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      if(!cmd.decisionId&&ctx.s.pendingDecisions.some(d=>d.kind==='savePrompt'&&d.forId===c.id&&d.candidates))return no('answer the pending saving throw choice');
      if(cmd.decisionId){
        const d=findDecision(ctx,cmd.decisionId);
        if(!d||d.kind!=='savePrompt'||d.forId!==c.id)return no('no such saving throw decision');
        if(d.candidates&&!d.candidates.some(x=>x.effectId===(cmd.effectId??d.effectId)))return no('choose one of the offered effects');
      }
      if (cmd.effectId && !c.conditions.some(x => x.id === cmd.effectId && x.duration.kind === 'saveEnds')) return no('no such save-ends effect');
      return ok();
    }
    case 'UseObject': {
      // 0.8.351 (lane O-GEN): a delve objective, used while exploring (engine/objectives.ts).
      const reasons = useObjectRefusals(ctx, cmd.actorId, cmd.objectId);
      return reasons.length ? no(...reasons) : ok({ action: 'free' });
    }
    case 'DisarmTrap': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const o = ctx.s.objects[cmd.objectId];
      if (!o?.trap) return no('no such trap');
      if (o.hidden) return no('the trap has not been found');
      const reasons = ctx.s.phase === 'exploration' ? [] : actorTurnCheck(ctx, c, 'standard');
      if (!o.cells.some(cell => Math.max(Math.abs(cell.x - c.pos.x), Math.abs(cell.y - c.pos.y)) <= 1)) reasons.push('the trap is out of reach');
      return reasons.length ? no(...reasons) : ok({ action: 'standard' });
    }
    case 'AttackObject': {
      const c = actor(ctx, cmd.actorId); if (!c) return no('no such combatant');
      const o = ctx.s.objects[cmd.objectId];
      if (!o || o.destroyed) return no('no such object');
      const power = powerOf(c, cmd.powerId); if (!power?.attack) return no('no such attack power');
      const reasons = actorTurnCheck(ctx, c, 'standard', true);
      const near = o.cells.some(cell => Math.max(Math.abs(cell.x - c.pos.x), Math.abs(cell.y - c.pos.y)) <= (power.area.kind === 'melee' ? Math.max(1, c.reach) : power.area.kind === 'ranged' ? power.area.range : 1));
      if (!near) reasons.push('the object is out of range');
      return reasons.length ? no(...reasons) : ok({ action: 'standard' });
    }
  }
}

// ── execute ───────────────────────────────────────────────────────────────

/** Execute a command whose legality was already confirmed. */
/**
 * pass69 (companions): out of combat a companion walks with its owner. The
 * delve's `Explore` moved the owner alone, so a Sentinel's animal and a
 * Ranger's beast were left standing at the entrance while the party crossed the
 * dungeon, and the encounter opened with them twenty squares from the fight the
 * sheet is written around. Nothing is spent: exploration has no action economy
 * and the creature is only keeping up. Its POSITION changes, so this rides the
 * schema-60 replay clause.
 */
/** The square the owner LEFT on its last step — its wake, where the party falls in.
 *  `path` is the commanded route; a move can stop short of its end, so the wake is
 *  read from where the owner actually stands. */
/**
 * 0.8.295 (Quick Draw + Hunter Fighting Style): what a change of hands costs in combat. Stowing what is
 * held is a minor action — free with `freeSheathe` ("you can sheathe a weapon as a free action"); drawing what is not
 * yet held is a minor action — free with `quickDraw` ("as part of the same action used to attack with the weapon").
 * A stow and a draw together are paid as ONE minor (the lenience the command has had since schema 62; RC p.222
 * prices them separately). A swap that neither stows nor draws (the same hands) is free.
 */
/**
 * 0.8.314 (ugzhPd2EA9UordDzSrB6): a two-handed weapon fills both hands (RC p.270), so nothing but
 * a shield strapped to the arm stays in the off hand beside one. The seat's gear drawer sends one hand at a
 * time, and the engine used to take "Shortbow (two-handed) AND Longsword" at its word for an event — the log
 * read "now wields Shortbow and Longsword" and then "now wields Shortbow" a moment later, and anything that
 * looked at the hands in between saw a grip that cannot exist. The off hand is emptied in the SAME event now.
 *
 * A DOUBLE weapon is exempt (`WeaponInfo.double` — the Adventurer's Vault double axe, double sword, double
 * flail, double scimitar and urgrosh): it is wielded in two hands and its SECOND END counts as an off-hand
 * weapon, which the seat synthesizes as an actual off-hand entry, and emptying it would cost a Two-Blade
 * ranger the half of the weapon Twin Strike swings. The compendium's own double weapons are not flagged
 * two-handed, but a homebrew one printing "Two-Handed" would be, so the exemption is checked here rather than
 * assumed. (A quarterstaff is two-handed and NOT double: it has one end and loses its off hand like anything
 * else.)
 *
 * The implement follows the hands: an implement nobody is holding any more is no implement (the seat echoes
 * the sheet's implement back with every swap, so a wand cleared out of the off hand would otherwise stay on
 * the combatant and keep paying for implement powers).
 */
export function handsAfterSwap(
  weapon: WeaponInfo | null | undefined,
  offHand: WeaponInfo | null | undefined,
  implement?: WeaponInfo | null,
  /** 0.8.351 (O-WEAPONS): what the off hand held before this swap (SwapWeapon passes it; absent = the 0.8.314 rule). */
  prevOff?: WeaponInfo | null,
): { weapon: WeaponInfo | null; offHand: WeaponInfo | null; implement: WeaponInfo | null } {
  const main = weapon ?? null;
  const off = offHand ?? null;
  // 0.8.351 (O-WEAPONS — the 0.8.348 "a two-handed bow + an off-hand sword only at Start"): a two-handed RANGED weapon (a
  // longbow, a superior crossbow) is held in one hand between shots, as the seat has always seated it at Start (the
  // 0.8.338 bow-and-short-sword ranger), so a swap that DRAWS an off-hand melee weapon beside it (one it can attack with
  // beside the main hand — the Off-Hand property, `offHandAttackRefusal`) keeps it. An off hand the swap did not touch is
  // still put away (a user's 0.8.314 case: the drawer moved the bow into the main hand and had not touched the off
  // hand yet — the player meant to put the sword away), and a two-handed MELEE weapon still empties the off hand.
  const drawnNow = prevOff !== undefined && !!off && (prevOff?.name ?? null) !== off.name;
  const bowAndBlade = drawnNow && !!main && isRangedWeapon(main) && !!off && !off.shield && !isRangedWeapon(off) && (off.groups?.length ?? 0) > 0 && !offHandAttackRefusal(main, off);
  const keptOff = main?.twoHanded && !main.double && off && !off.shield && !bowAndBlade ? null : off;
  const imp = implement ?? null;
  // An implement that IS one of the hands is held; one the hands no longer name is not (an orb or a holy
  // symbol worn rather than wielded has no hand to lose, and is only dropped when it was the cleared hand).
  const wasInHand = !!imp && (imp.name === main?.name || imp.name === off?.name);
  const stillInHand = !!imp && (imp.name === main?.name || imp.name === keptOff?.name);
  return { weapon: main, offHand: keptOff, implement: wasInHand && !stillInHand ? null : imp };
}

/**
 * 0.8.314 (review round): what a refused swap was actually trying to do, and what stays in the
 * hands because it was refused. The sheet has already saved the new gear by the time the table says no, so
 * "no minor action left" on its own leaves a player looking at a drawer the table does not agree with.
 */
export function swapWeaponDetail(c: Combatant, cmd: Extract<Command, { type: 'SwapWeapon' }>): string {
  const held = bagOfHands(c.weapon, c.offHand);
  const next = bagOfHands(cmd.weapon ?? null, cmd.offHand ?? null);
  const draws: string[] = [], stows: string[] = [];
  for (const [name, n] of next) for (let i = (held.get(name) ?? 0); i < n; i++) draws.push(name);
  for (const [name, n] of held) for (let i = (next.get(name) ?? 0); i < n; i++) stows.push(name);
  const what = [
    draws.length ? `draw ${draws.join(' and ')}` : null,
    stows.length ? `put away ${stows.join(' and ')}` : null,
  ].filter(Boolean).join(' and ');
  const inHand = [c.weapon?.name, c.offHand?.name].filter(Boolean).join(' and ');
  return `${what ? `to ${what}; ` : ''}in hand: ${inHand || 'nothing'}`;
}

/** The hands as a COUNTED bag of names — two longswords are two longswords, not one entry. */
function bagOfHands(weapon: WeaponInfo | null | undefined, offHand: WeaponInfo | null | undefined): Map<string, number> {
  const hands = handsAfterSwap(weapon, offHand);
  const out = new Map<string, number>();
  for (const n of [hands.weapon?.name, hands.offHand?.name]) {
    if (!n) continue;
    out.set(n, (out.get(n) ?? 0) + 1);
  }
  return out;
}

export function swapWeaponCost(c: Combatant, cmd: Extract<Command, { type: 'SwapWeapon' }>): 'minor' | 'free' {
  // 0.8.314 (ElK9g447jmD7iOh3wRTp): the two hands were compared as a SET of names, so a ranger
  // already holding one longsword who drew a second paid nothing — "Longsword" was in the list already. A turn
  // spent going bow → sword → sword+sword therefore cost one minor instead of one per draw. Counted now.
  const held = bagOfHands(c.weapon, c.offHand);
  const next = bagOfHands(cmd.weapon ?? null, cmd.offHand ?? null);
  let stows = false, draws = false;
  for (const [name, n] of held) if ((next.get(name) ?? 0) < n) stows = true;
  for (const [name, n] of next) if ((held.get(name) ?? 0) < n) draws = true;
  const f = c.passives.features;
  const stowCost = stows && !f.includes('freeSheathe') ? 'minor' : 'free';
  const drawCost = draws && !f.includes('quickDraw') ? 'minor' : 'free';
  return stowCost === 'minor' || drawCost === 'minor' ? 'minor' : 'free';
}

/** ENGINE_SCHEMA 62: a "Melee or Ranged weapon" card takes the half the weapon in hand delivers — a bow makes it a
 *  ranged attack at the bow's distances, anything else a melee attack at the weapon's reach. Schema 64: "anything
 *  else" includes a thrown weapon — a dagger or a javelin is a melee weapon with a throw, not a ranged weapon
 *  (`isRangedWeapon`); before, its printed range made the card ranged and it provoked point-blank. */
function rebindDualWeaponCards(c: Combatant): void {
  for (const inst of c.powers) {
    const p = inst.def;
    // 0.8.319: a hero's ranged basic attack follows the hands too (`bindRangedBasic`).
    if (p.weaponBound) { bindRangedBasic(p, c.weapon, c.offHand, c.abilities, { features: c.passives.features }); continue; }
    if (!p.dualWeapon) continue;
    // 0.8.309: one definition of the bound area, shared with heroSetup's Start-time compile (`dualWeaponArea`).
    p.area = dualWeaponArea(c.weapon);
    if (p.attack) p.attack.kind = p.area.kind === 'ranged' ? 'ranged' : 'melee';
  }
}

function wakeOf(path: Cell[], owner: Combatant, before: Cell): Cell {
  const i = path.findIndex(p => p.x === owner.pos.x && p.y === owner.pos.y);
  return i > 0 ? { x: path[i - 1].x, y: path[i - 1].y } : before;
}

function bringCompanionsAlong(ctx: Ctx, owner: Combatant, from: Cell | null): void {
  for (const { pet, to } of followOwnerSpots(ctx.s, owner, { from })) {
    const from = { ...pet.pos };
    pet.pos = { x: to.x, y: to.y, elev: owner.pos.elev ?? 0 };
    ctx.invalidateTerrain();
    ctx.emit({ type: 'Moved', combatantId: pet.id, from, to: { ...pet.pos }, path: [{ x: to.x, y: to.y }], mode: 'walk', provoked: [], squares: 0 });
    afterPositionChange(ctx, pet, { forced: false });
  }
}

/** 0.8.330: the commands a monster's death response may be queued inside (see `executeCommand`). Before this release
 *  the list was Attack, UsePower, ApplyEffect, SetHp, TakeOA, Interrupt and DeclineReaction, so a monster felled by a
 *  charge, by an automatic opportunity attack during its own move, by a Flaming Sphere or after a window timed out made
 *  no response at all. */
const DEATH_RESPONSE_COMMANDS: ReadonlySet<Command['type']> = new Set<Command['type']>([
  'Attack', 'UsePower', 'UseItemPower', 'Charge', 'Move', 'StandUp', 'Jump', 'ChangeAltitude', 'BullRush', 'Grab', 'MoveGrabbed',
  'AttackConjuration', 'MoveConjuration', 'ExpendConjuration', 'Sustain', 'SpendActionPoint',
  'TakeOA', 'DeclineOA', 'Interrupt', 'React', 'DeclineReaction', 'ResolveDecision',
  'ChooseTarget', 'ChooseAreaAnchor', 'ChooseEffect', 'ChooseForcedMoveDestination', 'ChooseMoveDestination', 'KnockOut',
  'ApplyEffect', 'SetHp',
]);

export function executeCommand(ctx: Ctx, cmd: Command, leg: Legality): void {
  // 0.8.330 (Death Chomp, Dying Shriek, Savage Demise): a death response is queued inside every command that is an
  // action, a window's answer or a host command — the charge, the move an opportunity attack interrupts, the conjuration
  // a wizard swings, the window that timed out, any target choice (the attack-continuation-only rule is gone) — and made once the command's damage has finished (the drain below, or
  // the attack frame's own swing boundary). A turn change only for a monster dropping at the start of its own turn
  // (ongoing damage, a zone): nothing else runs in that command after the drop. Rests, initiative and the encounter's
  // own start and end are not places a creature drops.
  const terminalBoundary: 'action' | 'turnStart' | false = DEATH_RESPONSE_COMMANDS.has(cmd.type) ? 'action'
    : cmd.type === 'EndTurn' ? 'turnStart' : false;
  withDeathResponseBoundary(ctx, { allowed: terminalBoundary, command: cmd.type }, () => {
    executeCommandBody(ctx, cmd, leg);
    drainDeathResponses(ctx);
    removeExpiredSentinels(ctx);
    // pass69 review (hardening): a garrison can die with nobody fighting — a host `SetHp`, a hazard tick, an
    // attack on an object, a developer kill — and `checkEncounterEnd` only credits rooms from inside combat.
    // One sweep after every command catches all of those and the exploration tick in the same place; it is a
    // no-op outside `exploration` and a no-op when no uncredited room is down.
    creditClearedRoomsOutOfCombat(ctx);
  });
  if (ctx.s.deathResponsePending && !ctx.s.suspended && !ctx.s.pendingDeathResponses?.length) {
    delete ctx.s.deathResponsePending;
    checkEncounterEnd(ctx);
  }
}
function executeCommandBody(ctx: Ctx, cmd: Command, leg: Legality): void {
  switch (cmd.type) {
    case 'StartEncounter': startEncounter(ctx); return;
    case 'EndEncounter': endEncounter(ctx, cmd.outcome); return;
    case 'ShortRest': beginShortRest(ctx); return;
    case 'ExtendedRest': extendedRest(ctx); return;
    case 'Milestone': milestone(ctx); return;
    case 'ApplyEffect': {
      const source = cmd.sourceId ? ctx.maybe(cmd.sourceId) : cmd.actorId !== 'host' ? ctx.maybe(cmd.actorId) : null;
      // Playable notes (PLAYABLE-NOTES-PLAN step 3): a line the delve did not automate, applied from its offer. The
      // log names it as the player's (or the DM's) hand, not the engine's reading of the card.
      if (cmd.label?.startsWith('by hand')) {
        const what = cmd.label.replace(/^by hand:?\s*/, '');
        ctx.note(`By hand${what ? ` — ${what}` : ''}: ${source?.name ?? 'the DM'} → ${ctx.c(cmd.targetId).name}`, 'info');
      }
      // 0.8.354 (GQ5gH05CsIbjCGvW7Mcg): a creature's own move applied by hand is aimed by its seat — the command's
      // one effect may pause on the square pick (it could not, so the engine took its own away-from-enemies square).
      applyEffect(ctx, cmd.effect, { actorId: source?.id ?? cmd.targetId, targetId: cmd.targetId, label: cmd.label ?? 'applied', where: 'command', attackKind: null, ...(byHandMoveAims(cmd.effect) ? { pausable: true } : {}) });
      checkGrabs(ctx);
      checkEncounterEnd(ctx);
      return;
    }
    case 'SetHp': {
      const t = ctx.c(cmd.targetId);
      const before = t.hp;
      t.hp = Math.min(t.maxHp, cmd.hp);
      if (cmd.tempHp != null) t.tempHp = Math.max(0, cmd.tempHp);
      // pass69 (object targets, ay6jCbEucil62Z7dQ8tH): an OBJECT THAT KEEPS A BOOK OF HIT
      // POINTS has exactly one. The host's manual edit landed on the combatant, the board
      // drew from `state.objects`, and the next mirror pass painted the edit away. Write
      // through, and break the thing at 0 rather than starting death saves on a machine.
      //
      // The gate is `objects[id].hp != null`, NOT `objectTarget`: the report is about an
      // arrow TURRET, which is a trap's attacker and carries no `objectTarget`, and
      // scoping this to destructible objects would leave the reported bug in place. It is
      // not `kind === 'object'` either: a pressure PLATE's attacker carries a nominal 1 hp
      // that is not the plate's, and its object record keeps none. Setting that to 0 must
      // not remove the attacker or fire a destroyed event — that would silently disarm an
      // armed trap. A plate falls through to the path it has always taken.
      if (t.kind === 'object' && ctx.s.objects[t.id]?.hp != null) {
        syncObjectRecord(ctx, t);
        if (t.hp <= 0 && before > 0) destroyObject(ctx, t, before - t.hp);
        ctx.note(`${t.name}: HP set to ${t.hp}`, 'info');
        checkEncounterEnd(ctx);
        return;
      }
      if (t.hp > 0 && t.status.dying) wakeUp(ctx, t, 'healed');
      // pass69: a companion with its own printed 0-hit-point rule leaves play
      // the way that rule says — dismissed, or dying — not as a monster corpse.
      const drop = companionDropMode(t);
      // A companion whose printed rule DISMISSES it at 0 is neither killed nor
      // dying: `removeExpiredSentinels` takes it off the board below.
      if (t.hp <= 0 && before > 0 && drop === 'dismissed') { /* removed by checkEncounterEnd */ }
      else if (t.hp <= 0 && before > 0 && t.kind === 'monster' && !drop) killCombatant(ctx, t, 'damage', null);
      else if (t.hp <= 0 && !t.status.dying && (t.kind !== 'monster' || drop === 'dying')) {
        if (t.hp <= -t.bloodiedValue) killCombatant(ctx, t, 'negativeBloodied', null);
        else startDying(ctx, t);
      }
      ctx.note(`${t.name}: HP set to ${t.hp}`, 'info');
      checkEncounterEnd(ctx);
      return;
    }
    case 'RemoveCondition': { endCondition(ctx, ctx.c(cmd.targetId), cmd.effectId, 'removed'); return; }
    case 'SetController': executeSetController(ctx, cmd); return;
    case 'SetAway': executeSetAway(ctx, cmd); checkEncounterEnd(ctx); return;
    case 'Place': executePlace(ctx, cmd); return;
    case 'SwitchFloor': executeSwitchFloor(ctx, cmd); checkEncounterEnd(ctx); return;
    case 'TableCarry': executeTableCarry(ctx, cmd); checkGrabs(ctx); return;
    case 'SetMiscDefense': executeSetMiscDefense(ctx, cmd); return;
    case 'AddLoot': case 'GiveLoot': case 'EquipLoot': case 'KeepLoot': executeLoot(ctx, cmd); return;
    case 'GrantItem': {
      const t = ctx.c(cmd.targetId);
      const list = t.consumables ?? (t.consumables = []);
      const existing = list.find(x => x.id === cmd.consumable.id);
      if (existing) existing.uses += cmd.consumable.uses;
      else list.push({ ...cmd.consumable });
      ctx.note(`${t.name} receives ${cmd.consumable.name}`, 'good');
      return;
    }
    case 'AddCombatant': {
      const c = buildCombatant(cmd.setup, ctx.s.battlefield);
      ctx.s.combatants[c.id] = c;
      if (c.roomId) { const room = ctx.s.battlefield.rooms.find(r => r.id === c.roomId); if (room && !room.members.includes(c.id)) room.members.push(c.id); }
      ctx.emit({ type: 'CombatantAdded', combatantId: c.id, name: c.name, side: c.side });
      if (inCombat(ctx) && c.status.alerted && !c.stationary) { rollInitiative(ctx, [c.id]); insertIntoOrder(ctx, [c.id]); }
      return;
    }
    case 'RemoveCombatant': {
      const c = ctx.c(cmd.combatantId);
      c.status.removed = true;
      ctx.emit({ type: 'CombatantRemoved', combatantId: c.id, reason: cmd.reason ?? 'removed' });
      checkContingentDurations(ctx);
      checkEncounterEnd(ctx);
      return;
    }
    case 'RollInitiative': {
      const ids = cmd.combatantIds ?? ctx.living().filter(c => c.status.alerted && !c.stationary).map(c => c.id);
      if (!inCombat(ctx)) beginCombat(ctx, ids, null, false);
      else { rollInitiative(ctx, ids); insertIntoOrder(ctx, ids); }
      return;
    }
    case 'Alert': {
      if (cmd.roomId) {
        const room = ctx.s.battlefield.rooms.find(r => r.id === cmd.roomId);
        alertCombatants(ctx, room?.members ?? [], cmd.by ?? null, cmd.reason, cmd.roomId);
      } else if (cmd.combatantIds?.length) {
        const first = ctx.maybe(cmd.combatantIds[0]);
        if (first?.roomId) alertRoomOf(ctx, first, cmd.by ?? null, cmd.reason);
        else alertCombatants(ctx, cmd.combatantIds, cmd.by ?? null, cmd.reason, null);
      }
      return;
    }
    case 'SpringTrap': springTrap(ctx, cmd.objectId, cmd.targetIds); checkEncounterEnd(ctx); return;
    case 'Retreat': {
      ctx.emit({ type: 'Retreated', byId: cmd.actorId === 'host' ? null : cmd.actorId });
      endEncounter(ctx, 'retreat');
      return;
    }
    case 'ResolveDecision': {
      const d = findDecision(ctx, cmd.decisionId)!;
      resolveByDefault(ctx, d);
      return;
    }
    case 'Explore': {
      const c = ctx.c(cmd.actorId);
      const plan = planMove(ctx, c, cmd);
      const before: Cell = { x: c.pos.x, y: c.pos.y };
      executeMove(ctx, c, cmd, plan, 0, 0, undefined, { pausable: true });
      bringCompanionsAlong(ctx, c, wakeOf(cmd.path, c, before));
      return;
    }
    case 'Move': {
      const c = ctx.c(cmd.actorId);
      const exploring = ctx.s.phase === 'exploration';
      // 0.8.331 (5q7iSrscb83CUyYVhOXR #3): the route the legality above judged (`quietWalkRoute`).
      const walk = cmd.autoRoute && !exploring ? { ...cmd, path: quietWalkRoute(ctx, c, cmd) } : cmd;
      const plan = planMove(ctx, c, exploring ? { type: 'Explore', actorId: c.id, path: cmd.path } : walk);
      const before: Cell = { x: c.pos.x, y: c.pos.y };
      executeMove(ctx, c, walk, plan, 0, 0, undefined, { pausable: true });
      if (exploring) bringCompanionsAlong(ctx, c, wakeOf(cmd.path, c, before));
      return;
    }
    case 'StandUp': executeStandUp(ctx, ctx.c(cmd.actorId)); return;
    case 'Charge': { const c = ctx.c(cmd.actorId); executeCharge(ctx, c, cmd, chargeLegality(ctx, c, cmd)); return; }
    case 'Attack': case 'UsePower': case 'UseItemPower': {
      const c = ctx.c(cmd.actorId);
      const augmented = cmd.type !== 'UseItemPower' && cmd.options?.augmentFrom
        ? withGrantedAugment(c, powerOf(c, cmd.powerId, ctx)!, cmd.options.augment, cmd.options.augmentFrom)!
        : augmentedPower(powerOf(c, cmd.powerId, ctx)!, cmd.type === 'UseItemPower' ? undefined : cmd.options?.augment)!;
      // 0.8.317: the same half propose judged (a thrown weapon's throw at targets beyond the melee reach).
      const power = cmd.type === 'UseItemPower' ? augmented : throwingView(ctx, c, augmented, cmd.targetIds, cmd.options);
      const targetIds = cmd.targetIds;
      const origin = cmd.type === 'UseItemPower' ? undefined : cmd.origin;
      const cells = cmd.type === 'UseItemPower' ? undefined : cmd.cells;
      const options = cmd.type === 'UseItemPower' ? undefined : cmd.options;
      // S5 (attack.basicAttackWrap): "You charge and make the following attack in place of a melee basic
      // attack" — the Attack IS a charge: the engine's own path, the standard action a charge costs, this card
      // as the charge attack.
      if (power.charge === 'required' && cmd.type === 'Attack') {
        const target = targetIds?.[0] ? ctx.maybe(targetIds[0]) : null;
        const path = target ? chargePathTo(ctx, c, target) : null;
        if (!target || !path) { ctx.note(`${power.name}: no legal charge`, 'warn'); return; }
        const chargeCmd: Extract<Command, { type: 'Charge' }> = { type: 'Charge', actorId: c.id, targetId: target.id, path, powerId: power.id };
        const leg = chargeLegality(ctx, c, chargeCmd);
        if (!leg.legal) { ctx.note(`${power.name}: ${leg.reasons.join('; ')}`, 'warn'); return; }
        executeCharge(ctx, c, chargeCmd, leg);
        return;
      }
      // 0.8.317 (round 2): a potion card the belt carries comes out of the belt first (propose checked the draw).
      if (cmd.type === 'UseItemPower') { const belt = drunkFromBelt(c, power); if (belt) drawPotion(ctx, c, belt); }
      // Immediate powers used outside a decision pay the immediate action.
      if (power.action === 'immediateInterrupt' || power.action === 'immediateReaction') {
        c.actions.immediateUsedRound = ctx.s.round;
        ctx.emit({ type: 'ActionSpent', combatantId: c.id, action: 'immediate', powerId: power.id });
        usePowerNow(ctx, c, power, { free: true, targetIds, origin, cells, options, command: cmd });
      } else {
        // 0.8.351 (O-FLIGHT): a Flyby Attack's flight, aimed by its user (flightEffects.ts `takePresetFlight`).
        ctx.presetFlight = options?.flight ? { actorId: c.id, ...options.flight } : null;
        // 0.8.351 (O-FLIGHT-B): "makes a bite attack at any point during the move" — the flight split where it attacks.
        const split = options?.flight?.attackAt ? flybySplit(power, c, options.flight) : null;
        if (split) ctx.presetFlight = split.preset;
        usePowerNow(ctx, c, split?.def ?? power, { targetIds, origin, cells, options, command: cmd });
        ctx.presetFlight = null;
      }
      return;
    }
    case 'Sustain': {
      const c = ctx.c(cmd.actorId);
      const zone = ctx.s.zones.find(z => z.id === cmd.effectId && z.ownerId === c.id);
      if (zone && zone.duration.kind === 'sustain') {
        // 0.8.351 (O-GRAMMAR-C item 5): the Sustain line named (`as`) — its action, and its own effects below.
        const alt = cmd.as && cmd.as !== zone.duration.action ? zone.sustainAlt?.find(a => a.action === cmd.as) ?? null : null;
        const paid = alt?.action ?? zone.duration.action;
        spendAction(ctx, c, canPayAction(normalActionPayer(ctx.s, c), paid).pays, undefined, paid);
        zone.duration.lastSustainedRound = ctx.s.round;
        zone.sustainedThisRound = true;
        // 0.8.353 (O-GRAMMAR-D): a card whose Sustain line moves the zone moves it below (the seat's pick, bounded).
        const zoneHost = { kind: 'zone' as const, zone };
        const specMove = !!sustainPowerOf(c, zoneHost)?.spec.move;
        if (cmd.moveTo && !specMove) {
          const shape = c.powers.find(p => p.def.id === zone.sourcePowerId)?.def.effect.find((e): e is Extract<typeof e, { kind: 'zone' }> => e.kind === 'zone')?.shape;
          if (shape) { zone.cells = zoneCellsFor(ctx, c, shape, cmd.moveTo).map(keyOf); ctx.invalidateTerrain(); ctx.emit({ type: 'ZoneMoved', zoneId: zone.id, cells: zone.cells }); }
        }
        ctx.emit({ type: 'Sustained', combatantId: c.id, effectId: zone.id, label: zone.label });
        // 0.8.353 (O-GRAMMAR-D): the line's cost and move; a seat's square pick holds the rest of the sustain until answered.
        if (!alt && sustainBefore(ctx, c, zoneHost, specMove ? cmd.moveTo : undefined)) return;
        // 0.8.351 (O-GRAMMAR-A item 4): the Sustain line's own effects (the zone's size changes).
        zoneSustainEffects(ctx, c, zone, (list, env) => applyEffects(ctx, list, env), alt ? alt.onSustain ?? [] : undefined);
        // 0.8.353 (O-GRAMMAR-D): the attack the line repeats.
        if (!alt) sustainRepeat(ctx, c, zoneHost);
        return;
      }
      const cj = ctx.s.conjurations.find(x => x.id === cmd.effectId && x.ownerId === c.id);
      if (cj && cj.duration.kind === 'sustain') {
        spendAction(ctx, c, canPayAction(normalActionPayer(ctx.s, c), cj.duration.action).pays, undefined, cj.duration.action);
        cj.duration.lastSustainedRound = ctx.s.round;
        ctx.emit({ type: 'Sustained', combatantId: c.id, effectId: cj.id, label: cj.label });
        // 0.8.351 (O-CONJ-B): the rest of the use's conjurations with it, then the card's sustain roll.
        sustainConjurationGroup(ctx, c, cj);
        // 0.8.353 (O-GRAMMAR-D): the line's cost, its move (the seat's pick) and the attack it repeats.
        if (!sustainBefore(ctx, c, { kind: 'conjuration', cj }, cmd.moveTo)) sustainRepeat(ctx, c, { kind: 'conjuration', cj });
        return;
      }
      for (const other of ctx.living()) {
        const inst = other.conditions.find(x => x.id === cmd.effectId);
        if (inst && inst.duration.kind === 'sustain' && inst.duration.ownerId === c.id) {
          spendAction(ctx, c, canPayAction(normalActionPayer(ctx.s, c), inst.duration.action).pays, undefined, inst.duration.action);
          inst.duration.lastSustainedRound = ctx.s.round;
          ctx.emit({ type: 'Sustained', combatantId: c.id, effectId: inst.id, label: inst.sourceLabel ?? inst.kind });
          // 0.8.317 (round 2, review): the levitation's own move with the sustain (propose checked the bounds).
          if (cmd.altitude != null && inst.kind === 'hover') setAltitude(ctx, other, cmd.altitude, `${inst.sourceLabel ?? 'levitation'} sustained`);
          // 0.8.353 (O-GRAMMAR-D): the use's other effects with it, the line's cost and the attack it repeats.
          if (!sustainBefore(ctx, c, { kind: 'use', inst, holder: other })) sustainRepeat(ctx, c, { kind: 'use', inst, holder: other });
          return;
        }
      }
      return;
    }
    case 'EndEffect': {
      const c = ctx.c(cmd.actorId);
      const found = endableEffect(ctx, c, cmd.effectId);
      if (!found) return;
      // 0.8.348 (D-GRAMMAR item 1): a toggle form is left by using its card (propose judged that use).
      const viaPower = found.inst && found.on?.id === c.id ? toggleFormPower(c, found.inst) : null;
      if (viaPower) { executeCommandBody(ctx, { type: 'UsePower', actorId: c.id, powerId: viaPower.def.id }, leg); return; }
      if (found.cost !== 'free') spendAction(ctx, c, canPayAction(normalActionPayer(ctx.s, c), found.cost).pays, undefined, found.cost);
      if (found.zone) endZone(ctx, found.zone, 'ended');
      else if (found.conjuration) endConjuration(ctx, found.conjuration, 'dismissed');
      else if (found.summon) { found.summon.status.removed = true; ctx.emit({ type: 'CombatantRemoved', combatantId: found.summon.id, reason: 'dismissed' }); }
      // 0.8.325: through `releaseGrab`, so `GrabReleased` and the "until the grab ends" clocks follow.
      else if (found.grab && found.on) releaseGrab(ctx, c, found.on, 'released');
      else if (found.on && found.inst) {
        const inst = found.inst;
        // 0.8.353 (O-GRAMMAR-D item 3): say where the price came from when the card printed none.
        if (inst.kind === 'stance' && printedStanceEnd(inst) == null && defaultBeastFormEnd(inst)) ctx.note(`${c.name} leaves beast form (${inst.sourceLabel ?? 'beast'}) as a minor action — its card prints no end of its own, so Wild Shape's rule applies`, 'info');
        endCondition(ctx, found.on, inst.id, 'ended');
        // 0.8.351 (O-GRAMMAR-A item 1 — Bear Shape: "Alternatively, you can end the form as a minor action and shift 1
        // square"): a form left by its own end carries the exit its card printed, as a toggle form's leaving does.
        const exit = inst.kind === 'stance' ? (inst.data as { exitEffects?: Effect[] } | undefined)?.exitEffects : undefined;
        if (exit?.length) applyEffects(ctx, exit, { actorId: c.id, targetId: c.id, label: `${inst.sourceLabel ?? 'form'}: exit`, where: 'effect', pausable: true, canDefer: true });
        // Coverage batch 2: "until you end it" ends the whole effect the power made — its other parts too (Brazen
        // Assault's resist AND its combat advantage), on whichever creature they sit, for the one action paid.
        if (inst.kind !== 'stance' && ownerMayEnd(inst.duration)) {
          for (const o of ctx.living()) for (const x of [...o.conditions]) {
            if (x.id !== inst.id && x.sourceId === inst.sourceId && x.sourceLabel === inst.sourceLabel && x.kind !== 'stance'
              && ownerMayEnd(x.duration) && clockOwnerId(x.duration) === c.id) endCondition(ctx, o, x.id, 'ended');
          }
        }
      }
      checkEncounterEnd(ctx);
      return;
    }
    case 'MoveConjuration': {
      // S7 (summon.conjuration): the owner moves its conjuration — a move action, or free beside its own move action
      // this turn (`withMove`: "When you take a move action, you can also move the spirit…").
      const c = ctx.c(cmd.actorId);
      const cj = ctx.s.conjurations.find(x => x.id === cmd.conjurationId && x.ownerId === c.id)!;
      const mv = cj.move!;
      // 0.8.351 (O-CONJ-B): the cost now (its own rule, or free when the group's move action already paid this turn).
      const cost = conjurationMoveCost(ctx, c, cj);
      if (cost !== 'free') spendAction(ctx, c, canPayAction(normalActionPayer(ctx.s, c), cost).pays, undefined, cost);
      conjurationMovePaid(ctx, cj, cost);
      const squares = mv.squares === 'speed' ? speedFor(c, 'walk') : mv.squares;
      relocateConjuration(ctx, cj, cmd.to, { squares, cost, byId: c.id });
      afterConjurationMoved(ctx, cj);
      return;
    }
    case 'ExpendConjuration': {
      const c = ctx.c(cmd.actorId);
      const cj = ctx.s.conjurations.find(x => x.id === cmd.conjurationId)!;
      ctx.emit({ type: 'ActionSpent', combatantId: c.id, action: 'free' });
      expendConjuration(ctx, c, cj, cmd.benefit);
      return;
    }
    case 'SwapWeapon': {
      const c = ctx.c(cmd.actorId);
      // 0.8.295: the swap SPENT a minor action whether or not one was left (the budget went negative
      // and the swap was free); it now pays what the legality check said — the minor, else the move or the standard
      // that stands in for it (RC p.267) — and nothing at all when Quick Draw / a free sheathe make it free.
      if (inCombat(ctx) && swapWeaponCost(c, cmd) === 'minor') spendAction(ctx, c, canPayAction(c, 'minor').pays, undefined, 'minor');
      // 0.8.314: a two-handed main hand empties the off hand HERE, in the one event, so no reader and no log
      // line ever sees the grip the drawer passes through on its way to the one the player meant.
      const hands = handsAfterSwap(cmd.weapon, cmd.offHand, cmd.implement !== undefined ? cmd.implement : c.implement, c.offHand ?? null);
      const dropped = (cmd.offHand ?? null) && !hands.offHand ? (cmd.offHand as WeaponInfo).name : null;
      // 0.8.348 (D-WEAPONS): a versatile weapon's two-hand grip drops when the other hand is filled (weaponGrip.ts).
      c.weapon = gripAfterHands(hands.weapon, hands.offHand, c.shield);
      c.offHand = hands.offHand;
      // The implement rides the hands: one the swap just emptied out of a hand is not held any more, however
      // the command spelled it (the seat echoes the sheet's implement back with every swap).
      if (cmd.implement !== undefined || hands.implement !== c.implement) c.implement = hands.implement;
      // 0.8.353 (O-GEAR2): the weapon grants first, so the cards bound to the hands read the weapons as granted.
      restampWeaponGrants(ctx, c);
      rebindDualWeaponCards(c);
      // 0.8.351 (O-WEAPONS): what the hands hold now — Master's Blade's second stance, the held-implement ranges.
      afterHandsChange(ctx, c);
      const held = [c.weapon?.name, c.offHand?.name].filter(Boolean).join(' and ');
      ctx.note(`${c.name} now wields ${held || 'nothing'}${mainHeldInBothHands(c) && !c.weapon?.twoHanded ? ' in both hands' : ''}${dropped ? ` (${c.weapon?.name} takes both hands; ${dropped} is put away)` : ''}`, 'info');
      return;
    }
    case 'SecondWind': {
      const c = ctx.c(cmd.actorId);
      const swAction = secondWindCost(c);
      // pass69 fix lane (a pre-existing defect the party fuzz walked into at seed 6910, `fighter minor -1`):
      // `canPayAction` lets a bigger action pay for a smaller one (RC p.267 — a standard may be used as a move
      // or a minor), and the legality check above accepts SecondWind on that basis. Spending the NEED instead of
      // what `canPayAction` said would PAY drove the minor budget negative on a dwarf whose Dwarven Resilience
      // makes second wind a minor action and who had already spent it. Minimal edit in this lane's one
      // out-of-region line: spend what the payer resolved.
      if (swAction !== 'free') spendAction(ctx, c, canPayAction(c, swAction).pays, undefined, swAction);
      useSecondWind(ctx, c);
      return;
    }
    case 'TotalDefense': {
      const c = ctx.c(cmd.actorId);
      spendAction(ctx, c, 'standard');
      addCondition(ctx, c, 'totalDefense', 'sont', { sourceId: c.id, sourceLabel: 'Total Defense' });
      ctx.emit({ type: 'TotalDefense', combatantId: c.id });
      return;
    }
    case 'AidAnother': {
      // RC p.238: a melee basic attack against an adjacent enemy vs DC 10 +
      // half level; on a hit the ally gets +2 to its next attack roll against
      // that enemy, or +2 to all defenses against that enemy's next attack,
      // until the end of the aider's next turn (Session E: scoped, one use).
      const c = ctx.c(cmd.actorId);
      spendAction(ctx, c, 'standard');
      const natural = ctx.die(20);
      const mba = resolveUsePower(c, '$mba');
      const bonus = mba?.attack?.bonus ?? c.halfLevel + Math.max(abilityMod(c.abilities.str), abilityMod(c.abilities.dex));
      const total = natural + bonus;
      const dc = 10 + c.halfLevel;
      const success = natural !== 1 && (natural === 20 || total >= dc);
      ctx.emit({ type: 'RollMade', kind: 'd20', combatantId: c.id, expr: `1d20${bonus >= 0 ? '+' : ''}${bonus}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }, { label: 'aid another', value: bonus, type: 'base' }], natural, value: total, label: `aid another (DC ${dc})`, dice: [natural] });
      if (success) {
        const ally = ctx.c(cmd.allyId);
        const scope = cmd.targetId ? { vsId: cmd.targetId } : {};
        if (cmd.mode === 'attack') addCondition(ctx, ally, 'attackBonus', 'eont', { sourceId: c.id, sourceLabel: `aided by ${c.name}`, data: { value: 2, bonusType: 'untyped', oneUse: true, ...scope } });
        else addCondition(ctx, ally, 'defenseBonus', 'eont', { sourceId: c.id, sourceLabel: `aided by ${c.name}`, data: { value: 2, which: 'all', bonusType: 'untyped', oneUse: true, ...scope } });
      }
      ctx.emit({ type: 'AidedAnother', combatantId: c.id, allyId: cmd.allyId, mode: cmd.mode, success, natural });
      return;
    }
    case 'BullRush': {
      // RC p.240: Str vs Fortitude; hit → push 1 and you may shift into the vacated square.
      const c = ctx.c(cmd.actorId);
      const tg = ctx.c(cmd.targetId);
      const before = { x: tg.pos.x, y: tg.pos.y };
      const power = strengthAttack(c, '$bullRush', 'Bull Rush', 'fort', [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }]);
      const res = usePowerNow(ctx, c, power, { targetIds: [tg.id], noProvoke: true });
      const moved = tg.pos.x !== before.x || tg.pos.y !== before.y;
      if (res.hitAny && moved && cmd.follow !== false && movementState(c).canShift && canOccupy(ctx.s, ctx.terrain(), c, before).ok) {
        const from = { ...c.pos };
        c.pos = { x: before.x, y: before.y, elev: c.pos.elev };
        c.history.shiftedThisTurn = true;
        ctx.emit({ type: 'Shifted', combatantId: c.id, from, to: { ...c.pos }, squares: 1 });
        afterPositionChange(ctx, c, { forced: false });
        // 0.8.317 (round 2): the follow is a shift like any other.
        fireMoved(ctx, c, from, { mode: 'shift' });
      }
      checkEncounterEnd(ctx);
      return;
    }
    case 'Grab': {
      // RC p.243: Str vs Reflex; hit → grabbed; the grab is sustained as a minor action.
      const c = ctx.c(cmd.actorId);
      const tg = ctx.c(cmd.targetId);
      const power = strengthAttack(c, '$grab', 'Grab', 'ref', [{ kind: 'grab', who: 'target' }]);
      const res = usePowerNow(ctx, c, power, { targetIds: [tg.id], noProvoke: true });
      if (res.hitAny) {
        const inst = tg.conditions.find(x => x.kind === 'grabbed' && x.sourceId === c.id);
        if (inst) inst.duration = { kind: 'sustain', action: 'minor', ownerId: c.id, lastSustainedRound: ctx.s.round };
      }
      checkEncounterEnd(ctx);
      return;
    }
    case 'MoveGrabbed': {
      // RC p.243: standard action, Str vs Fortitude; hit → move up to half speed pulling the grabbed creature along.
      const c = ctx.c(cmd.actorId);
      const tg = ctx.c(cmd.targetId);
      spendAction(ctx, c, 'standard');
      const power = strengthAttack(c, '$moveGrabbed', 'Move grabbed creature', 'fort', []);
      const res = usePowerNow(ctx, c, power, { free: true, targetIds: [tg.id], noProvoke: true });
      if (!res.hitAny) { ctx.note(`${c.name} cannot drag ${tg.name} along`, 'info'); return; }
      // The grabbed creature moves WITH the grabber, square by square (it
      // steps into the square the grabber just left), so it never stops
      // being adjacent and never gets an opportunity attack of its own.
      const plan = planMove(ctx, c, { type: 'Move', actorId: c.id, path: cmd.path, mode: 'walk' });
      const from = { ...c.pos };
      const tfrom = { ...tg.pos };
      const tpath: Cell[] = [];
      let spent = 0;
      let interrupted = false;
      for (let i = 0; i < plan.steps.length; i++) {
        const step = plan.steps[i];
        const before = { x: c.pos.x, y: c.pos.y, elev: c.pos.elev };
        // Phase 3 (grab pass): the enemies beside the square the grabber LEAVES swing while it still stands in it, as a
        // walk's do. Asked after the step, their reach-1 attack no longer reached it, and the drag provoked from nobody.
        const oa = provokeOpportunityAttacks(ctx, c, 'move', before, undefined, [tg.id]);
        if (oa.stopped || c.status.dead || dyingOut(c) || !canAct(c) || moveMustEnd(ctx, c, 'walk') || !c.status.grabbing.includes(tg.id) || c.pos.x !== before.x || c.pos.y !== before.y) { interrupted = true; break; }
        // Phase 3 (grab pass): with a Large grabber or a Large creature in hand, the creature is carried by the grabber's
        // own step (the same offset: beside it, never inside it — the vacated top-left square overlapped the two spaces)
        // and the drag stops where its space cannot follow. A 1×1 pair keeps the step into the square the grabber left.
        const big = c.sizeCells > 1 || tg.sizeCells > 1;
        const tNext = big ? { x: tg.pos.x + step.cell.x - before.x, y: tg.pos.y + step.cell.y - before.y } : before;
        c.pos = { x: step.cell.x, y: step.cell.y, elev: ctx.s.battlefield.elevation?.[keyOf(step.cell)] ?? c.pos.elev ?? 0 };
        if (big && !checkStep(ctx.s, ctx.terrain(), tg, tg.pos, tNext, false, true).ok) {
          c.pos = before; ctx.note(`${tg.name} cannot be dragged that way`, 'info'); interrupted = true; break;
        }
        spent += step.cost;
        c.history.squaresMovedThisTurn += 1;
        ctx.emit({ type: 'MoveStep', combatantId: c.id, from: { x: before.x, y: before.y }, to: step.cell, step: i });
        tg.pos = { x: tNext.x, y: tNext.y, elev: c.pos.elev };
        tpath.push({ x: tNext.x, y: tNext.y });
        afterPositionChange(ctx, c, { forced: false });
        afterPositionChange(ctx, tg, { forced: true });
        if (c.status.dead || dyingOut(c) || !canAct(c) || moveMustEnd(ctx, c, 'walk')) { interrupted = true; break; }
      }
      c.history.movedThisTurn = true;
      ctx.emit({ type: 'Moved', combatantId: c.id, from, to: { ...c.pos }, path: cmd.path.slice(0, tpath.length), mode: 'walk', provoked: [], squares: spent, ...(interrupted ? { interrupted: true } : {}) });
      if (tpath.length) ctx.emit({ type: 'ForcedMoved', targetId: tg.id, sourceId: c.id, move: 'pull', from: tfrom, to: { ...tg.pos }, squares: tpath.length, path: tpath, label: 'dragged along' });
      // 0.8.317 (round 2): the grabber walked and the grabbed creature was moved with it — both are movement.
      if (tpath.length) { fireMoved(ctx, c, from, { mode: 'walk', moveAction: true }); fireMoved(ctx, tg, tfrom, { mode: null, movedBy: c.id, forced: true }); }
      if (!c.status.grabbing.includes(tg.id) && !c.status.dead && tg.conditions.some(x => x.kind === 'grabbed' && x.sourceId === c.id)) c.status.grabbing.push(tg.id);
      checkGrabs(ctx);
      checkEncounterEnd(ctx);
      return;
    }
    case 'Hide': {
      // RC p.152: Stealth vs the highest passive Perception among enemies that
      // could see you; −5 for moving more than 2 squares this turn, −10 for running.
      // 0.8.331 (the 0.8.330 owed item; RC Stealth): one check, judged against each enemy — hidden from those whose
      // passive Perception it beats and against which the hider has cover or concealment (or is out of sight), one
      // `hidden` condition per such enemy (`data.vsId`, read by `hiddenFrom`). `status.hidden` = hidden from at least
      // one. With no enemy on the field at all, the old unscoped hiding (DC 10).
      // 0.8.340: superior cover or total concealment against that enemy, or out of its sight (`canBecomeHiddenFrom`).
      // 0.8.344: the judgement is shared with a card's own "make a Stealth check to become hidden" (`makeHideCheck`).
      const c = ctx.c(cmd.actorId);
      if (ctx.s.phase !== 'exploration') c.actions.freeUsedThisTurn.push('hide');
      makeHideCheck(ctx, c, { purpose: 'hide', resume: cmd });
      return;
    }
    case 'Search': {
      // 0.8.348 (D-SIGHT): the search (`searchForHidden`) — the minor action is spent whatever the roll.
      const c = ctx.c(cmd.actorId);
      // 0.8.353 (O-ITEMS2): Nightmare's Keen Senses' free search, once on the owner's turn.
      if (freeSearchAvailable(ctx, c)) c.actions.freeUsedThisTurn.push('search');
      else spendAction(ctx, c, 'minor');
      searchForHidden(ctx, c);
      return;
    }
    case 'Bluff': {
      // 0.8.340: the feint. The attempt is spent whatever the roll (RC: once per encounter per target).
      const c = ctx.c(cmd.actorId); const t = ctx.c(cmd.targetId);
      const minor = (c.passives.features ?? []).includes('bluffCaMinor');
      spendAction(ctx, c, minor ? 'minor' : 'standard');
      (c.history.bluffedIds ??= []).push(t.id);
      const dc = 10 + skillBonus(t, 'Insight');
      // 0.8.353 (O-REROLL-D): a failed check a seat could reroll parks here (`checkWindow.ts`); the rest runs on resume.
      const r = skillRoll(ctx, c, 'Bluff', 'feint', 0, dc, cmd);
      if (r.paused) return;
      settleCheckCommand(ctx, cmd, r.natural, r.total, dc);
      return;
    }
    case 'Jump': {
      const c = ctx.c(cmd.actorId);
      const exploring = ctx.s.phase === 'exploration';
      if (!exploring) { const pay = canPayAction(normalActionPayer(ctx.s, c), 'move'); spendAction(ctx, c, pay.pays, undefined, 'move'); }
      const runningStart = c.history.squaresMovedThisTurn >= 2;
      const { natural, total } = skillRoll(ctx, c, 'Athletics', 'jump');
      const distance = jumpDistance(total, runningStart);
      const cleared = distance >= cmd.path.length;
      const t = ctx.terrain();
      let landing: Cell | null = null;
      if (cleared) landing = cmd.path[cmd.path.length - 1];
      else {
        // Short: the creature comes down in the last square it reached (a pit
        // there means a fall; a solid wall stops it at the square before).
        for (let i = Math.min(distance, cmd.path.length) - 1; i >= 0; i--) { if (!footprintCells(cmd.path[i], c.sizeCells).some(f => isSolid(t, f))) { landing = cmd.path[i]; break; } }
      }
      ctx.emit({ type: 'Jumped', combatantId: c.id, squares: cmd.path.length, distance, natural, total, cleared, runningStart });
      if (landing) {
        const from = { ...c.pos };
        c.pos = { x: landing.x, y: landing.y, elev: c.pos.elev };
        c.history.movedThisTurn = true;
        c.history.squaresMovedThisTurn += cmd.path.length;
        if (!exploring && c.actions.moveInProgress) c.actions.moveInProgress.remaining = Math.max(0, c.actions.moveInProgress.remaining - cmd.path.length);
        ctx.emit({ type: 'Moved', combatantId: c.id, from, to: { ...c.pos }, path: cmd.path.slice(0, cmd.path.indexOf(landing) + 1), mode: 'walk', provoked: [], squares: cmd.path.length });
        afterPositionChange(ctx, c, { forced: false });
        // 0.8.317 (round 2): a jump is the jumper's own movement.
        if (!exploring) fireMoved(ctx, c, from, { mode: 'walk', moveAction: true });
        if (!cleared && !has(c, 'prone') && !ctx.s.battlefield.fallDepth?.[keyOf(landing)] && !ctx.s.battlefield.hazard.includes(keyOf(landing))) ctx.note(`${c.name} lands short`, 'warn');
      } else {
        ctx.note(`${c.name} cannot even leave the ground`, 'warn');
      }
      void fall;
      checkEncounterEnd(ctx);
      return;
    }
    case 'FallProne': {
      const c = ctx.c(cmd.actorId);
      addCondition(ctx, c, 'prone', 'permanent', { sourceId: c.id, sourceLabel: 'dropped prone' });
      return;
    }
    case 'AttackConjuration': {
      const c = ctx.c(cmd.actorId);
      const cj = ctx.s.conjurations.find(x => x.id === cmd.conjurationId)!;
      const power = powerOf(c, cmd.powerId)!;
      spendAction(ctx, c, 'standard', undefined, undefined, true);
      // 0.8.351 (O-CONJ-A): an encounter or daily card is spent by the use (the S7 command never spent it).
      { const inst = c.powers.find(p => p.def.id === power.id); if (inst) spendUseOf(ctx, c, inst, power); }
      // 0.8.353 (O-CONJ-D): rolled as an attack on a creature is (engine/conjurationAttackRoll-1106.ts).
      resolveConjurationAttack(ctx, c, cj, power, cmd.cell);
      return;
    }
    case 'SpendActionPoint': {
      const c = ctx.c(cmd.actorId);
      c.actions.actionPoints -= 1;
      c.actions.apUsedThisEncounter = true;
      c.actions.standard += 1;
      // pass69 (conditions GAP-1): RC p.235's "extra action" raises a dazed creature's one-action allowance by
      // one, which is the engine's recorded ADJUDICATION on dazed + action point.
      c.history.extraActionsThisTurn = (c.history.extraActionsThisTurn ?? 0) + 1;
      c.history.actionPointSpentRound = ctx.s.round;
      // 0.8.331 (owed): the standard action the point bought is still to be used (`filter.apSpentOn`, attack.ts).
      c.history.apActionPending = true;
      ctx.emit({ type: 'ActionPointSpent', combatantId: c.id, remaining: c.actions.actionPoints });
      // S2b: the paragon-path Action feature family ("when you spend an action point to take an extra action, …")
      // and its ally-side kin ("when an ally who can see you spends an action point") fire once the point is
      // spent and the extra action is in hand.
      fireTriggers(ctx, { when: 'spendActionPoint', subjectId: c.id, otherId: null, phase: 'reaction', standsAlone: true });
      return;
    }
    case 'Delay': {
      const c = ctx.c(cmd.actorId);
      c.actions.delaying = true;
      // 0.8.331 (7IwHNUuRnRgiDftoLr7e — First Strike): RC p.291, "You must delay before taking any actions on
      // your turn" — a creature that delays its first turn of the fight has not yet acted in it, so the rogue's combat
      // advantage against it stands until its delayed turn starts.
      if (c.history.firstTurnOfEncounter) c.history.actedThisEncounter = false;
      // Phase 3 (PHB p.268): the delayed turn is not taken yet, so the immediate action its start gave back waits for
      // it — an immediate spent since the last turn stays spent until the resume (or the lapse) starts the turn. The
      // same for the creatures that act on its turn (its beast, its summons).
      withholdImmediate(ctx, c);
      if (!ctx.s.delayed.includes(c.id)) ctx.s.delayed.push(c.id);
      // 0.8.342: the position chosen to come back at — `advanceTurn` resumes the turn once that creature's turn ends.
      if (cmd.afterId) c.actions.delayAfterId = cmd.afterId; else delete c.actions.delayAfterId;
      ctx.emit({ type: 'Delayed', combatantId: c.id, ...(cmd.afterId ? { afterId: cmd.afterId } : {}) });
      endTurnQuiet(ctx, c);
      return;
    }
    case 'ResumeDelayed': {
      const c = ctx.c(cmd.actorId);
      endDelay(ctx, c, 'resumed');
      // Re-insert before the next combatant: move c to just after the
      // current index, then start its turn.
      // Step in before the creature whose turn is up (it has not acted yet);
      // it resumes after the delayer's turn.
      const curId = ctx.turnId();
      // Phase 3 (PHB p.268): that creature's turn is put off behind this one, as a delay is — its immediate action
      // stands as it did before its turn started, and comes back when the turn is re-entered (`startTurn`).
      const displaced = curId ? ctx.maybe(curId) : null;
      if (displaced) withholdImmediate(ctx, displaced);
      ctx.s.order = ctx.s.order.filter(x => x !== c.id);
      const at = curId ? Math.max(0, ctx.s.order.indexOf(curId)) : ctx.s.order.length;
      ctx.s.order.splice(at, 0, c.id);
      // 0.8.342 (round 2): RC p.241 — "its initiative changes to the new position".
      settleDelayedInitiative(ctx, c);
      ctx.emit({ type: 'OrderSet', order: [...ctx.s.order] });
      ctx.s.turnIndex = at;
      startTurn(ctx, c);
      return;
    }
    case 'Ready': {
      const c = ctx.c(cmd.actorId);
      spendAction(ctx, c, 'standard');
      c.actions.readied = { trigger: cmd.trigger, powerId: cmd.powerId, ...(cmd.targetIds ? { targets: cmd.targetIds } : {}), ...(cmd.creatureId ? { creatureId: cmd.creatureId } : {}) };
      ctx.emit({ type: 'Readied', combatantId: c.id, trigger: cmd.trigger, powerId: cmd.powerId });
      return;
    }
    case 'EndTurn': {
      const c = ctx.c(cmd.actorId);
      for (const beast of [c, ...ownedCreatures(ctx.s, c.id).filter(actsOnOwnersTurn)]) {
        const protection = rangerProtectiveMove(ctx, beast);
        if (protection.unresolved) ctx.emit({ type: 'NotAutomated', combatantId: beast.id, text: protection.unresolved, where: 'command' });
      }
      endTurn(ctx, c); return;
    }
    case 'OpenDoor': case 'CloseDoor': {
      const c = ctx.c(cmd.actorId);
      const door = ctx.s.battlefield.doors.find(d => d.id === cmd.doorId)!;
      if (ctx.s.phase !== 'exploration') spendAction(ctx, c, canPayAction(normalActionPayer(ctx.s, c), 'minor').pays, undefined, 'minor');
      door.state = cmd.type === 'OpenDoor' ? 'open' : 'closed';
      ctx.invalidateTerrain();
      ctx.emit(cmd.type === 'OpenDoor' ? { type: 'DoorOpened', doorId: door.id, byId: c.id } : { type: 'DoorClosed', doorId: door.id, byId: c.id });
      // 0.8.322 (VFChkoeTRetX3GQsfxLJ): a grab held across the doorway ends when the leaf closes between the
      // two (`checkGrabs` reads line of effect now); opening a door breaks no hold.
      if (cmd.type === 'CloseDoor') checkGrabs(ctx);
      if (cmd.type === 'OpenDoor') { doorOpened(ctx, door.id, c.id); if (ctx.s.options.exploration) alertOnMovementAfterDoor(ctx, c); }
      return;
    }
    case 'PickLock': case 'ForceDoor': {
      const c = ctx.c(cmd.actorId);
      const door = ctx.s.battlefield.doors.find(d => d.id === cmd.doorId)!;
      if (ctx.s.phase !== 'exploration') spendAction(ctx, c, 'standard');
      const skill = cmd.type === 'PickLock' ? 'Thievery' : 'Athletics';
      const dc = cmd.type === 'PickLock' ? door.lockDc ?? 20 : door.forceDc ?? 20;
      const r = skillRoll(ctx, c, skill, undefined, 0, dc, cmd);
      if (r.paused) return;
      settleCheckCommand(ctx, cmd, r.natural, r.total, dc);
      return;
    }
    case 'DrinkPotion': {
      const c = ctx.c(cmd.actorId);
      const target = cmd.targetId ? ctx.c(cmd.targetId) : c;
      // 0.8.307: administering to somebody else is the standard action of RC's Manipulating Objects table;
      // drinking it yourself stays the minor it always was.
      const potionCost = target.id === c.id ? 'minor' as const : 'standard' as const;
      const item = c.consumables!.find(x => x.id === cmd.consumableId)!;
      // 0.8.317 (round 2): the potion comes off the belt first when it is not in hand (propose has made sure the
      // command asked for that and can pay for both).
      drawPotion(ctx, c, item);
      if (ctx.s.phase !== 'exploration') spendAction(ctx, c, canPayAction(normalActionPayer(ctx.s, c), potionCost).pays, undefined, potionCost);
      // pass69 GAP-2 (epic delve): a potion the SHEET carries is ONE object with
      // two controls — the belt entry the potion button reads and the
      // consumable card on the power bar, which share an id. Whichever is used,
      // both count down; nobody drinks the same potion twice. WHEN it is spent
      // is the healing lane's call below: only when the drink does something.
      const spendPotion = (): void => {
        item.uses -= 1;
        // 0.8.317 (round 2): the one in hand is gone; the rest of the stack is still on the belt.
        delete item.inHand;
        const card = c.powers.find(p => p.def.id === item.id && p.def.usage.kind === 'consumable');
        if (!card) return;
        if (card.usesLeft != null && card.usesLeft > 1) card.usesLeft -= 1;
        else { card.expended = true; if (card.usesLeft != null) card.usesLeft = 0; }
      };
      if (item.kind === 'potionHealing') {
        // pass69 (healing GAP-2 and GAP-3). This branch used to do its own bookkeeping — decrement `surges`,
        // set `hp`, emit `Healed` — which meant the surge it spent was invisible to everything that hangs off a
        // surge spend: `fireTriggers('spentHealingSurge')` (the feature vocabulary), `fireDurationEvent
        // ('spendsSurge')` (Battle Fury Stance's printed clock) and `onSurgeSpent` (zone/aura `onSurge` riders),
        // all of which the identical surge spent by Second Wind does fire. It also never consulted `noHealing`
        // ("the target cannot regain hit points"), so a hero under that condition drank and healed the full 10.
        // Routed through the shared `heal()` now, with the card's printed flat amount replacing the surge's
        // value; `heal()` refuses a dead, petrified or surgeless target, and the potion is only spent when it
        // does not. Under `noHealing` `heal()` spends the surge and restores nothing — the same thing it does
        // for Second Wind, which is not refused either — so the potion is drunk and wasted, as the fiction says.
        const res = heal(ctx, target, { amount: item.amount, surge: true, replacesSurgeValue: true, sourceId: c.id, label: item.name });
        if (!res.ok) { ctx.note(`${item.name}: ${res.reason ?? 'nothing to heal'}`, 'warn'); return; }
        spendPotion();
      } else if (item.kind === 'potionTempHp') {
        spendPotion();
        if (item.amount > target.tempHp) { target.tempHp = item.amount; ctx.emit({ type: 'TempHpGranted', targetId: target.id, amount: item.amount, tempAfter: target.tempHp, label: item.name }); }
      } else {
        // Anything the grammar could not express (a sheet potion whose printed
        // effect is not compiled) is still DRUNK: the item leaves the belt even
        // though nothing happens, which is what the pre-pass69 code did and
        // what the fiction says.
        spendPotion();
      }
      ctx.emit({ type: 'PotionUsed', combatantId: c.id, targetId: target.id, name: item.name, hpAfter: target.hp });
      return;
    }
    case 'ChangeAltitude': {
      // 0.8.317 (round 2): the climb or the dive is flying movement — out of a flight already under way, or a move
      // action of its own (the rest of the fly speed stays under way). Leaving a threatened spot provokes like a step.
      const c = ctx.c(cmd.actorId);
      const now = altitudeOf(c);
      const want = Math.floor(cmd.altitude);
      const squares = Math.abs(want - now);
      const fighting = ctx.s.phase !== 'exploration' && inCombat(ctx);
      if (fighting) {
        const mip = c.actions.moveInProgress;
        if (mip?.mode === 'fly' && mip.remaining >= squares) mip.remaining -= squares;
        else {
          spendAction(ctx, c, canPayAction(normalActionPayer(ctx.s, c), 'move').pays, undefined, 'move');
          const budget = flySpeedOf(c) || squares;
          c.actions.moveInProgress = { remaining: Math.max(0, budget - squares), mode: 'fly' };
        }
        c.history.movedThisTurn = true;
        // 0.8.318 (round 3): the climb or the dive is squares flown this turn (a flier that cannot hover must keep moving).
        c.history.squaresMovedThisTurn += squares;
        const oa = provokeOpportunityAttacks(ctx, c, 'move', null);
        if (oa.stopped || c.status.dead || dyingOut(c) || !canAct(c)) { checkEncounterEnd(ctx); return; }
        // 0.8.353 (O-FLIGHT-C — bmXShsZXljjaa9rPTTeO): a seat's window — the climb waits for the answer, so the
        // opportunity attack is made where the creature still is (engine/altitudeClimb1106.ts). It had climbed at once and
        // the window's attack was refused as out of reach.
        if (oa.pending) { parkAltitudeClimb(ctx, c.id, want, oa.pending, oa.asked); return; }
      }
      finishAltitudeChange(ctx, c.id, want);
      return;
    }
    case 'RetrieveItem': {
      // 0.8.317 (round 2): RC p.244 — a minor action in a fight (paid down from the move or the standard as RC p.236
      // allows), free while exploring.
      const c = ctx.c(cmd.actorId);
      const item = c.consumables!.find(x => x.id === cmd.consumableId)!;
      if (ctx.s.phase !== 'exploration' && inCombat(ctx)) spendAction(ctx, c, canPayAction(normalActionPayer(ctx.s, c), 'minor').pays, undefined, 'minor');
      item.inHand = true;
      ctx.note(`${c.name} takes the ${item.name} out`, 'info');
      noteNoFreeHand(ctx, c, item);
      return;
    }
    case 'RecallCompanion': {
      const c = ctx.c(cmd.actorId);
      if (ctx.s.phase !== 'exploration') spendAction(ctx, c, 'minor');
      const pet = ctx.c(cmd.companionId);
      const spot = recallSpot(ctx.s, c, pet)!;
      c.surges -= 1;
      ctx.s.history.thisEncounter.surgesSpent += 1;
      pet.status.removed = false;
      pet.status.dying = false;
      pet.pos = { x: spot.x, y: spot.y, elev: c.pos.elev ?? 0 };
      pet.hp = Math.min(pet.maxHp, Math.max(1, c.surgeValue));
      ctx.emit({ type: 'CompanionRecalled', combatantId: pet.id, ownerId: c.id,
        label: pet.companion?.label ?? pet.name, hpAfter: pet.hp, surgeLost: true, via: 'minor' });
      ctx.invalidateTerrain();
      // pass69 (companions): a creature that ARRIVES on the board is standing
      // somewhere — in the hazards and auras of that square, and projecting its
      // own. The live delve caught it: a recalled Bear stood adjacent to its
      // owner with its Guardian Companion aura intact and the owner's defenses
      // stayed 2 lower, because nothing had re-read who stands inside what
      // since the creature left.
      afterPositionChange(ctx, pet, { forced: false });
      return;
    }
    case 'Stabilize': {
      const c = ctx.c(cmd.actorId);
      if (ctx.s.phase !== 'exploration') spendAction(ctx, c, stabilizeAction(c));
      const r = skillRoll(ctx, c, 'Heal', 'stabilize', 0, STABILIZE_DC, cmd);
      if (r.paused) return;
      settleCheckCommand(ctx, cmd, r.natural, r.total, STABILIZE_DC);
      return;
    }
    case 'FirstAid': {
      // pass69 (rules fidelity) — RC p.145. The healer's standard action buys ONE Heal check; what the check
      // buys is the printed use. A failed check spends the action and does nothing else, which is the printed
      // outcome and the honest one to log.
      const c = ctx.c(cmd.actorId);
      if (ctx.s.phase !== 'exploration') spendAction(ctx, c, cmd.mode === 'stabilize' ? stabilizeAction(c) : 'standard');
      const dc = cmd.mode === 'secondWind' ? 10 : 15;
      const purpose = cmd.mode === 'secondWind' ? 'first aid: use second wind' : cmd.mode === 'grantSave' ? 'first aid: grant a saving throw' : 'first aid: stabilize';
      const r = skillRoll(ctx, c, 'Heal', purpose, 0, dc, cmd);
      if (r.paused) return;
      settleCheckCommand(ctx, cmd, r.natural, r.total, dc);
      return;
    }
    case 'EscapeGrab': {
      const c = ctx.c(cmd.actorId);
      spendAction(ctx, c, canPayAction(normalActionPayer(ctx.s, c), 'move').pays, undefined, 'move');
      const esc = escapeOf(ctx, c, cmd);
      const r = skillRoll(ctx, c, esc.skill, 'escape', 0, esc.dc, cmd);
      if (r.paused) return;
      settleCheckCommand(ctx, cmd, r.natural, r.total, esc.dc);
      return;
    }
    case 'DragAlly': { const c = ctx.c(cmd.actorId); executeDrag(ctx, c, cmd, dragLegality(ctx, c, cmd)); return; }
    case 'SkillCheck': {
      const c = ctx.c(cmd.actorId);
      const r = skillRoll(ctx, c, cmd.skill, cmd.purpose, 0, cmd.dc ?? undefined, cmd);
      if (r.paused) return;
      settleCheckCommand(ctx, cmd, r.natural, r.total, cmd.dc ?? 0);
      return;
    }
    case 'Interrupt': case 'React': {
      const d = findDecision(ctx, cmd.decisionId) as Extract<Decision, { kind: 'reaction' | 'attackRoll' | 'attackHit' }>;
      const outcome = resolveReactionDecision(ctx, d, cmd.powerId, false, cmd.augment ?? 0, cmd.targetIds?.[0] ?? null, cmd.dice ?? null, cmd.basicWith ?? null);
      if (!resumeParkedWalk(ctx, d, !!outcome?.stopMovement)) resumeIfSuspended(ctx, d.id, !!outcome?.stopMovement);
      return;
    }
    case 'DeclineReaction': {
      const d = findDecision(ctx, cmd.decisionId) as Extract<Decision, { kind: 'reaction' | 'attackRoll' | 'attackHit' }>;
      // 0.8.353 (T-LOE2, plan decision 10): "no" on a move's interrupt window holds for the rest of that move (walkSeatAsks.ts).
      recordWalkDecline(ctx, d, cmd.askAgain === true);
      resolveReactionDecision(ctx, d, null);
      if (!resumeParkedWalk(ctx, d)) resumeIfSuspended(ctx, d.id);
      return;
    }
    case 'TakeOA': case 'DeclineOA': {
      const d = findDecision(ctx, cmd.decisionId) as Extract<Decision, { kind: 'opportunityAttack' }>;
      resolveOpportunityDecision(ctx, d, cmd.type === 'TakeOA', false, cmd.type === 'TakeOA' ? cmd.powerId : undefined, cmd.type === 'TakeOA' ? cmd.augment : undefined);
      return;
    }
    case 'ChooseForcedMoveDestination': {
      const d = findDecision(ctx, cmd.decisionId) as Extract<Decision, { kind: 'forcedMoveDestination' }>;
      ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== d.id);
      // 0.8.341: a route's end is its destination.
      const fmCell = cmd.cell ?? (cmd.path?.length ? cmd.path[cmd.path.length - 1] : undefined);
      ctx.emit({ type: 'DecisionResolved', decisionId: d.id, kind: 'forcedMoveDestination', choice: cmd.decline || !fmCell ? 'decline' : `${fmCell.x},${fmCell.y}${cmd.path?.length ? ` via ${cmd.path.map(c => `${c.x},${c.y}`).join(' ')}` : ''}` });
      const openBefore = new Set(ctx.s.pendingDecisions.map(x => x.id));
      const vacated = applyForcedMoveDecision(ctx, d, cmd.decline ? null : fmCell, cmd.decline === true, cmd.decline ? null : cmd.path);
      recordFrameVacated(ctx, d.id, vacated);
      checkGrabs(ctx); checkEncounterEnd(ctx);
      parkRaisedWindows(ctx, d.id, openBefore);
      resumeIfSuspended(ctx, d.id);
      return;
    }
    case 'ChooseMoveDestination': {
      // S5 (move.destinationChoice): the seat's square lands the parked move (and whatever was queued after it);
      // "after the attack" leaves it for the effect stage, where the engine's pick or a second window applies.
      const d = findDecision(ctx, cmd.decisionId) as Extract<Decision, { kind: 'moveDestination' }>;
      ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== d.id);
      // 0.8.341: a route's end is its destination.
      const mdCell = cmd.cell ?? (cmd.path?.length ? cmd.path[cmd.path.length - 1] : undefined);
      ctx.emit({ type: 'DecisionResolved', decisionId: d.id, kind: 'moveDestination', choice: cmd.defer ? 'defer' : `${mdCell!.x},${mdCell!.y}${cmd.path?.length ? ` via ${cmd.path.map(c => `${c.x},${c.y}`).join(' ')}` : ''}` });
      const openBefore = new Set(ctx.s.pendingDecisions.map(x => x.id));
      if (cmd.defer) deferParkedMove(ctx, d.id);
      else applyMoveDecision(ctx, d, mdCell!, cmd.path);
      checkGrabs(ctx); checkEncounterEnd(ctx);
      parkRaisedWindows(ctx, d.id, openBefore);
      resumeIfSuspended(ctx, d.id);
      return;
    }
    case 'ChooseAreaAnchor': {
      // 0.8.309: the blast falls on the seat's square; the area's own body, and whatever the card printed after
      // it, run from there.
      const d = findDecision(ctx, cmd.decisionId) as Extract<Decision, { kind: 'areaAnchor' }>;
      ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== d.id);
      ctx.emit({ type: 'DecisionResolved', decisionId: d.id, kind: 'areaAnchor', choice: `${cmd.cell.x},${cmd.cell.y}` });
      applyAreaAnchorDecision(ctx, d, cmd.cell);
      checkGrabs(ctx); checkEncounterEnd(ctx);
      resumeIfSuspended(ctx, d.id);
      return;
    }
    case 'KnockOut': {
      const d = findDecision(ctx, cmd.decisionId) as Extract<Decision, { kind: 'knockOut' }>;
      ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== d.id);
      ctx.emit({ type: 'DecisionResolved', decisionId: d.id, kind: 'knockOut', choice: cmd.choice });
      const t = ctx.c(d.targetId);
      if (cmd.choice === 'unconscious') { t.status.stable = true; ctx.emit({ type: 'KnockedOut', combatantId: t.id, byId: d.forId }); }
      else killCombatant(ctx, t, 'killedInstead', d.forId);
      checkEncounterEnd(ctx);
      return;
    }
    case 'ChooseTarget': {
      const d = findDecision(ctx, cmd.decisionId) as Extract<Decision, { kind: 'chooseTarget' }>;
      ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== d.id);
      // 0.8.318 (Specter of Doubt): a declined pick applies nothing that hangs on it (a creature pick parks no remainder).
      if (cmd.decline || !cmd.targetId) {
        ctx.emit({ type: 'DecisionResolved', decisionId: d.id, kind: 'chooseTarget', choice: 'decline' });
        ctx.note(`${d.reason.replace(/:.*$/, '')}: ${ctx.maybe(d.forId)?.name ?? d.forId} ${d.declineLabel === 'Make no attack' ? 'makes no attack' : 'chooses none'}`, 'info');
        resumeIfSuspended(ctx, d.id);
        return;
      }
      ctx.emit({ type: 'DecisionResolved', decisionId: d.id, kind: 'chooseTarget', choice: cmd.targetId });
      // 0.8.353 (O-MOVE-HEADS — Viper's Strike): the ally a seat picked for "from an ally of your choice"; the shift parked on
      // the pick goes on.
      if (d.provokePick) { recordProvokePick(ctx, d, cmd.targetId); resumeIfSuspended(ctx, d.id); return; }
      if (d.pendingAttackUse) { resolveAttackChoice(ctx, d, cmd.targetId); checkGrabs(ctx); checkEncounterEnd(ctx); }
      else if (d.pending) {
        applyPendingEffect(ctx, d.pending, cmd.targetId, undefined, d.id); checkGrabs(ctx); checkEncounterEnd(ctx);
        // 0.8.351 (T-WARLORD-A): a pick an attack waits on (a before-the-attack pick) resumes it once it — and any window
        // the answer opened — is settled.
        resumeIfSuspended(ctx, d.id);
      }
      return;
    }
    case 'ChooseEffect': {
      // pass69 (GAP-7): the answer is in the log as an ordinary DecisionResolved, so a replay of the same
      // command list reproduces the branch the seat picked without the engine guessing again.
      const d = findDecision(ctx, cmd.decisionId) as Extract<Decision, { kind: 'chooseEffect' }>;
      ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== d.id);
      ctx.emit({ type: 'DecisionResolved', decisionId: d.id, kind: 'chooseEffect', choice: cmd.option });
      if (d.pending) { applyPendingEffect(ctx, d.pending, null, Number(cmd.option), d.id); checkGrabs(ctx); checkEncounterEnd(ctx); }
      // pass69 residual 4: the either/or window suspends the rider list; answering it resumes the attack, which
      // then runs whatever the card printed after the choice — once.
      resumeIfSuspended(ctx, d.id);
      return;
    }
    case 'ChooseDominatedAction': {
      // 0.8.317 (round 2): the creature takes the one action its dominator named (dominated.ts).
      const d = findDecision(ctx, cmd.decisionId) as Extract<Decision, { kind: 'dominatedAction' }>;
      answerDominated(ctx, d, cmd.option, cmd.cell ?? null, cmd.route, cmd.run === true);
      checkGrabs(ctx); checkEncounterEnd(ctx);
      return;
    }
    case 'ChooseRestSurges': {
      // pass69 (the party's short rest): the seat's own number, in the log as an ordinary DecisionResolved, so
      // a replay of the same command list spends the same surges without the engine guessing again. The rest
      // itself waits until every seat has answered (`resumeIfSuspended`).
      const d = findDecision(ctx, cmd.decisionId) as Extract<Decision, { kind: 'restSurges' }>;
      ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== d.id);
      const recall = !!cmd.recall && !!d.recall;
      ctx.emit({ type: 'DecisionResolved', decisionId: d.id, kind: 'restSurges', choice: recall ? `${cmd.surges}+recall` : String(cmd.surges) });
      recordRestAnswer(ctx, d.forId, cmd.surges, recall);
      resumeIfSuspended(ctx, d.id);
      return;
    }
    case 'RollSave': {
      const c = ctx.c(cmd.actorId);
      if(cmd.decisionId){
        const d=findDecision(ctx,cmd.decisionId) as Extract<Decision,{kind:'savePrompt'}>;
        ctx.s.pendingDecisions=ctx.s.pendingDecisions.filter(x=>x.id!==d.id);
        ctx.emit({type:'DecisionResolved',decisionId:d.id,kind:'savePrompt',choice:cmd.effectId??d.effectId});
        applySaveDecision(ctx,d,cmd.effectId??d.effectId);checkGrabs(ctx);checkEncounterEnd(ctx);resumeIfSuspended(ctx,d.id);return;
      }
      const ids = cmd.effectId ? [cmd.effectId] : c.conditions.filter(x => x.duration.kind === 'saveEnds').map(x => x.id);
      withSavingThrowBatch(ctx,c.id,()=>{
      const savedGroups=new Set<string>();
      for (const id of ids) {
        const inst=c.conditions.find(x=>x.id===id);
        const group=inst?.duration.kind==='saveEnds'?inst.duration.saveGroupId:undefined;
        if(group && savedGroups.has(group)) continue;
        if(group) savedGroups.add(group);
        rollSave(ctx,c,id);
      }
      });
      if (cmd.decisionId) { ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== cmd.decisionId); ctx.emit({ type: 'DecisionResolved', decisionId: cmd.decisionId, kind: 'savePrompt', choice: 'roll' }); }
      return;
    }
    case 'UseObject': {
      useObject(ctx, cmd.actorId, cmd.objectId);
      return;
    }
    case 'DisarmTrap': {
      const c = ctx.c(cmd.actorId);
      if (ctx.s.phase !== 'exploration') spendAction(ctx, c, 'standard');
      const o = ctx.s.objects[cmd.objectId];
      const dc = o.trap!.disarmDc ?? 15;
      const r = skillRoll(ctx, c, o.trap!.disarmSkill ?? 'Thievery', 'disarm', 0, dc, cmd);
      if (r.paused) return;
      settleCheckCommand(ctx, cmd, r.natural, r.total, dc);
      return;
    }
    case 'AttackObject': {
      const c = ctx.c(cmd.actorId);
      const o = ctx.s.objects[cmd.objectId];
      const power = powerOf(c, cmd.powerId)!;
      spendAction(ctx, c, 'standard', undefined, undefined, true);
      const natural = ctx.die(20);
      const total = natural + (power.attack?.bonus ?? 0);
      const def = o.defenses?.[power.attack?.vs ?? 'ac'] ?? 10;
      const attackId = ctx.nextId('atk');
      ctx.emit({ type: 'RollMade', kind: 'd20', combatantId: c.id, expr: `1d20+${power.attack?.bonus ?? 0}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }], natural, value: total, attackId, label: `${power.name} vs ${o.label}`, dice: [natural] });
      const hit = natural !== 1 && (natural === 20 || total >= def);
      if (hit && o.hp != null) {
        const dmg = power.hit.find((e): e is Extract<typeof e, { kind: 'damage' }> => e.kind === 'damage');
        let amount = 0;
        if (dmg) {
          const expr = dmg.damage.dice ?? '0';
          for (const part of expr.split('+')) { const m = part.trim().match(/^(\d*)d(\d+)$/i); if (m) { for (let i = 0; i < parseInt(m[1] || '1', 10); i++) amount += natural === 20 ? parseInt(m[2], 10) : ctx.die(parseInt(m[2], 10)); } else amount += parseInt(part, 10) || 0; }
          if (dmg.damage.weaponDice) { const die = c.weapon?.dieExpr ?? c.unarmedDie ?? '1d8'; const m = die.match(/^(\d*)d(\d+)$/i); if (m) for (let i = 0; i < parseInt(m[1] || '1', 10) * dmg.damage.weaponDice; i++) amount += natural === 20 ? parseInt(m[2], 10) : ctx.die(parseInt(m[2], 10)); }
          if (dmg.damage.ability) amount += abilityMod(c.abilities[dmg.damage.ability]);
          amount += dmg.damage.flat ?? 0;
        }
        o.hp = Math.max(0, o.hp - amount);
        const destroyed = o.hp <= 0;
        if (destroyed) o.destroyed = true;
        // pass69: the Targets panel's dedicated object route is still here, and must not
        // re-open the two-books split it used to cause — an object with a combatant row
        // has its row moved with it.
        const row = ctx.s.combatants[o.id];
        if (row?.kind === 'object') {
          row.hp = Math.max(0, Math.min(row.maxHp, o.hp));
          if (destroyed && row.objectTarget) row.status.removed = true;
        }
        ctx.emit({ type: 'ObjectDamaged', objectId: o.id, amount, hpAfter: o.hp, destroyed });
      } else {
        ctx.note(`${c.name} misses ${o.label}`, 'info');
      }
      return;
    }
  }
}

function alertOnMovementAfterDoor(ctx: Ctx, c: Combatant): void {
  // Opening a door may reveal a room: re-run contact.
  void c;
  // handled by checkContact on the next Explore; also run it now.
  const { checkContact } = require_turns();
  checkContact(ctx, c);
}

// Lazy import to avoid a static cycle at module init.
function require_turns(): { checkContact: (ctx: Ctx, mover: Combatant | null) => void } {
  return { checkContact: turnsCheckContact };
}
import { checkContact as turnsCheckContact } from './turns.js';

function endTurnQuiet(ctx: Ctx, c: Combatant): void {
  // A delaying creature's turn ends without the end-of-turn pipeline — no saves, no ongoing damage, no
  // end-of-turn triggers: those wait for the delayed turn.
  // 0.8.315 (RC p.241): except for the printed split. What would have ended at the end of this turn and is
  // BENEFICIAL to the delayer ends now; what is harmful to it waits for the delayed turn.
  expireBeneficialOnDelay(ctx, c);
  ctx.emit({ type: 'TurnEnded', combatantId: c.id, round: ctx.s.round });
  advanceTurn(ctx);
}

/** Resolve an OA answer through one path so explicit and timeout/default handling preserve the same parent. */
function resolveOpportunityDecision(ctx: Ctx, d: Extract<Decision, { kind: 'opportunityAttack' }>, wantsTake: boolean, byTimeout = false, powerId?: PowerId, augment?: number): void {
  const taker = ctx.maybe(d.forId);
  const mover = ctx.maybe(d.againstId);
  // 0.8.353 (T-LOE2): or a stand-up parked on this seat's window (actMomentWindows.ts) — the attack is made while the creature
  // is still prone, then the stand-up goes on.
  const pending = ctx.s.suspended && (ctx.s.suspended.kind === 'move' || ctx.s.suspended.kind === 'attack' || isActMoment(ctx.s.suspended))
    && ctx.s.suspended.decisionId === d.id ? ctx.s.suspended : null;
  // 0.8.351 (O-CONJ-A — Fire Hawk): a follow-up the creature still holds against the mover keeps the take alive.
  const reason = wantsTake && taker && mover && provokeFollowUps(ctx, taker, mover).length === 0 ? opportunityAttackReason(ctx, taker, mover, d.provokedBy) : null;
  const take = wantsTake && !!taker && !!mover && !reason;
  ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== d.id);
  ctx.emit({ type: 'DecisionResolved', decisionId: d.id, kind: 'opportunityAttack', choice: take ? 'take' : 'decline', ...(byTimeout ? { byTimeout: true } : {}) });
  // Phase 3 (movement pass): the window interrupted a power's own walk (effects.ts `walkEffectMove`), which has no Move
  // command to resume. It is parked as a move suspension of its own while the attack runs — an attack that pauses on
  // a window of its own comes back to it through `resumeMove`, Combat Superiority's verdict riding it as for any move —
  // and goes on, with whatever waited on this window, once the attack is over (`resumeEffectWalk`).
  if (d.pending?.walk) {
    const walk = d.pending.walk;
    const outer = ctx.s.suspended;
    const walkSus: Extract<SuspendedCommand, { kind: 'move' }> = {
      kind: 'move', command: { type: 'Move', actorId: d.againstId, path: walk.route.slice(walk.next), mode: walk.mode === 'fly' ? 'fly' : 'walk' },
      stepIndex: 0, spent: walk.spent, decisionId: d.id, data: { effectWalk: d.pending, takerId: d.forId, ...(outer ? { outer } : {}) },
    };
    ctx.s.suspended = walkSus;
    if (take) {
      const res = takeOpportunityAttack(ctx, taker, mover, () => walkSus, d.provokedBy, mover.pos, powerId, augment);
      if (res.paused) return;
      if (res.stopped) ctx.note(`${taker.name}'s attack stops ${mover.name} in its tracks`, 'warn');
    } else ctx.emit({ type: 'OADeclined', attackerId: d.forId, targetId: d.againstId });
    resumeEffectWalk(ctx, walkSus);
    return;
  }
  if (take) {
    const res = takeOpportunityAttack(ctx, taker, mover, pending ? () => pending : undefined, d.provokedBy, mover.pos, powerId, augment);
    if (res.paused) return;
    // 0.8.314 (report #6): an OA taken through a seat's WINDOW stops the move too. `takeOpportunityAttack`
    // has always reported Combat Superiority's hit here, and this path threw the answer away — so a fighter's
    // opportunity attack stopped nothing at any table where the players answer their own windows.
    //
    // Only a MOVE can be stopped: Combat Superiority reads "the target's movement stops", and an opportunity
    // attack provoked by a ranged or area attack interrupts no movement at all. The window for one of those
    // would otherwise have announced a creature stopped in its tracks while it stood exactly where it was.
    // `takeOpportunityAttack` stamps the verdict on the suspended move; `resumeMove` reads it. Only a MOVE can
    // be stopped — an OA provoked by a ranged or area attack interrupts no movement, and the window for one of
    // those used to announce a creature stopped in its tracks while it stood exactly where it was.
    if (res.stopped && d.provokedBy === 'move' && pending?.kind === 'move' && taker && mover) {
      ctx.note(`${taker.name}'s attack stops ${mover.name} in its tracks`, 'warn');
    }
  } else ctx.emit({ type: 'OADeclined', attackerId: d.forId, targetId: d.againstId });
  // An OA can kill the acting creature and clear the live suspension. The captured parent still finishes once.
  if (pending?.kind === 'attack') resumeAttack(ctx, pending);
  else if (pending?.kind === 'move' && ctx.s.suspended?.kind === 'move' && ctx.s.suspended.decisionId === d.id) resumeMove(ctx, d.forId);
  else if (isActMoment(pending) && ctx.s.suspended === pending) resumeActMoment(ctx, pending);
}

/** Default resolution for a pending decision (timeout / host). */
export function resolveByDefault(ctx: Ctx, d: Decision): void {
  if (d.kind === 'opportunityAttack') {
    resolveOpportunityDecision(ctx, d, d.defaultChoice === 'take', true);
    return;
  }
  // 0.8.311: an OFFERED no-action rider (the monk's flurry) is used when its window lapses — holding it is a
  // deliberate answer, never the default of a seat that stepped away. 0.8.330: Sneak Attack's, on the hit window.
  if ((d.kind === 'reaction' || d.kind === 'attackHit') && d.timeoutUses) {
    const outcome = resolveReactionDecision(ctx, d, d.timeoutUses, true);
    if (!resumeParkedWalk(ctx, d, !!outcome?.stopMovement)) resumeIfSuspended(ctx, d.id, !!outcome?.stopMovement);
    return;
  }
  ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== d.id);
  ctx.emit({ type: 'DecisionResolved', decisionId: d.id, kind: d.kind, choice: (d as { defaultChoice?: string }).defaultChoice ?? 'default', byTimeout: true });
  switch (d.kind) {
    case 'reaction': case 'attackRoll': case 'attackHit': recordWalkDecline(ctx, d, false); if (!resumeParkedWalk(ctx, d)) resumeIfSuspended(ctx, d.id); return;
    case 'forcedMoveDestination': {
      const openBefore = new Set(ctx.s.pendingDecisions.map(x => x.id));
      const vacated = applyForcedMoveDecision(ctx, d);
      recordFrameVacated(ctx, d.id, vacated);
      checkGrabs(ctx); checkEncounterEnd(ctx);
      parkRaisedWindows(ctx, d.id, openBefore);
      resumeIfSuspended(ctx, d.id);
      return;
    }
    case 'moveDestination': {
      // S5: the engine's heuristic picks among the same legal squares (a "before or after" move waits for the
      // effect stage, as the brain would have it).
      const openBefore = new Set(ctx.s.pendingDecisions.map(x => x.id));
      if (d.canDefer) deferParkedMove(ctx, d.id);
      else resolveMoveByEngine(ctx, d);
      checkGrabs(ctx); checkEncounterEnd(ctx);
      parkRaisedWindows(ctx, d.id, openBefore);
      resumeIfSuspended(ctx, d.id);
      return;
    }
    case 'areaAnchor': {
      // 0.8.309: the engine's own best placement — the one it took before a seat could be asked.
      applyAreaAnchorDecision(ctx, d, '__engine__');
      checkGrabs(ctx); checkEncounterEnd(ctx);
      resumeIfSuspended(ctx, d.id);
      return;
    }
    case 'knockOut': {
      const t = ctx.c(d.targetId);
      killCombatant(ctx, t, 'killedInstead', d.forId);
      checkEncounterEnd(ctx);
      return;
    }
    case 'savePrompt': { applySaveDecision(ctx,d);checkGrabs(ctx);checkEncounterEnd(ctx);resumeIfSuspended(ctx,d.id);return; }
    case 'chooseTarget': {
      // The engine's pick is the first candidate (they are pre-sorted by preference).
      if (d.pendingAttackUse) { resolveAttackChoice(ctx, d, null); checkGrabs(ctx); checkEncounterEnd(ctx); }
      else if (d.pending) { applyPendingEffect(ctx, d.pending, d.candidates[0] ?? null, undefined, d.id); checkGrabs(ctx); checkEncounterEnd(ctx); resumeIfSuspended(ctx, d.id); }
      // 0.8.353 (O-MOVE-HEADS — Viper's Strike): the engine's ally (the nearest), and the shift parked on the pick goes on.
      else if (d.provokePick) { recordProvokePick(ctx, d, d.candidates[0] ?? null); resumeIfSuspended(ctx, d.id); }
      return;
    }
    case 'chooseEffect': {
      // pass69 (GAP-7): the engine's own answer is the FIRST printed branch — the branch it took before a seat
      // could be asked at all, so a timeout, a host default and a simulated run all CHOOSE as they used to.
      // pass69 review P0: what does NOT behave as it used to is the suspension. Since residual 4 the window
      // pauses the card, and this default path — the one `armDeadline` dispatches as `ResolveDecision` when a
      // seat does not answer inside the reaction window, and the one the host's self-heal loop uses — left
      // `ctx.s.suspended` set forever, so every later command including EndTurn was refused with "a decision is
      // pending; answer it first" and nothing could clear it. It resumes like its siblings above.
      if (d.pending) { applyPendingEffect(ctx, d.pending, null, 0, d.id); checkGrabs(ctx); checkEncounterEnd(ctx); }
      resumeIfSuspended(ctx, d.id);
      return;
    }
    case 'restSurges': {
      // pass69 (the party's short rest): a seat that says nothing - a timeout, a host default, an automated
      // seat - takes the delve's standing policy, which is exactly what the host used to do for everyone:
      // surges one value at a time while below 80% of maximum, and yes to a dismissed animal's recall. Like
      // every sibling above it MUST resume, or the parked rest would refuse every later command.
      recordRestAnswer(ctx, d.forId, d.defaultSurges, d.defaultRecall);
      resumeIfSuspended(ctx, d.id);
      return;
    }
    case 'hazardEntry': return;
    case 'dominatedAction': return;
    case 'doubleMove': return;
  }
}

/**
 * 0.8.317 (E1 fix round): the seat's answer placed a move (its own shift between swings, a push it aimed) and that
 * move set off windows of its own — a reaction to the mover. When a suspended attack was waiting on the answer, those
 * windows join what it waits on, so the swing does not run past them: the attack resumes after the last of them.
 * (With every finished move firing `moved`, this is the path that keeps the answers in order.)
 */
function parkRaisedWindows(ctx: Ctx, decisionId: string, before: ReadonlySet<string>): void {
  const sus = ctx.s.suspended;
  if (!sus || sus.kind !== 'attack' || !sus.decisionIds.includes(decisionId)) return;
  for (const id of windowsOpenedSince(ctx, before)) if (!sus.decisionIds.includes(id)) sus.decisionIds.push(id);
}

/** S5: a "before or after" move the seat chose to take after the attack — the parked frame simply forgets it
 *  was made at the before stage, so the effect stage applies it in its printed place. */
function deferParkedMove(ctx: Ctx, decisionId: string): void {
  const sus = ctx.s.suspended;
  if (!sus || sus.kind !== 'attack' || !sus.decisionIds.includes(decisionId)) return;
  const frame = sus.data?.frame as { eitherDone?: number[]; power?: { effect?: unknown[] }; beforeIndex?: number } | undefined;
  if (!frame?.eitherDone || frame.beforeIndex == null) return;
  const before = (frame as { power?: { before?: unknown[] } }).power?.before?.length ?? 0;
  const i = frame.beforeIndex - before - 1;
  frame.eitherDone = frame.eitherDone.filter(x => x !== i);
}

/**
 * 0.8.342 (round 2, Pitted Flowstone: "Once per turn, you can deal 5 acid damage to an enemy when you enter its space by
 * shifting"): a power's walk parked on the offer a crossing opened (`walkSteps` — the shift stands on the enemy's square)
 * goes on once the window is answered, taken or declined, with whatever waited on it — as `resolveOpportunityDecision`
 * takes on a walk parked on a seat's opportunity attack. False when the window held no walk.
 */
function resumeParkedWalk(ctx: Ctx, d: Decision, stopped = false): boolean {
  // 0.8.353 (T-LOE2): an Effect line's teleport parked at its departure.
  if (resumeParkedDeparture(ctx, d, stopped)) return true;
  // 0.8.351 (O-CONJ-C): an Effect line's teleport parked at its arrival.
  if (resumeParkedTeleport(ctx, d)) return true;
  if (d.kind !== 'reaction' || !d.pending?.walk) return false;
  const walk = d.pending.walk;
  const outer = ctx.s.suspended;
  // 0.8.351 (O-SIGHT-OA): a seat's interrupt answered on the walk's own pass may stop it ("the movement stops").
  const walkSus: Extract<SuspendedCommand, { kind: 'move' }> = {
    kind: 'move', command: { type: 'Move', actorId: d.pending.moverId, path: walk.route.slice(walk.next), mode: walk.mode === 'fly' ? 'fly' : walk.mode === 'shift' ? 'shift' : 'walk' },
    stepIndex: 0, spent: walk.spent, decisionId: d.id, data: { effectWalk: d.pending, ...(outer ? { outer } : {}), ...(stopped ? { stoppedMovement: true } : {}) },
  };
  ctx.s.suspended = walkSus;
  resumeEffectWalk(ctx, walkSus);
  return true;
}

/** 0.8.353 (O-REROLL-D): the grabs an escape works against — the hardest grabber's DC, +2 per other grabber (max +8). */
function escapeOf(ctx: Ctx, c: Combatant, cmd: Extract<Command, { type: 'EscapeGrab' }>): { grabs: ConditionInstance[]; bySource: Map<string, { inst: ConditionInstance; dc: number }>; grabber: Combatant | null; dc: number; skill: 'Acrobatics' | 'Athletics' } {
  const grabs = c.conditions.filter(x => x.kind === 'grabbed');
  const bySource = new Map<string, { inst: ConditionInstance; dc: number }>();
  for (const inst of grabs) {
    const grabber = inst.sourceId ? ctx.maybe(inst.sourceId) : null;
    const dc = cmd.skill === 'acrobatics' ? (inst.data?.escapeVs?.acrobatics ?? grabber?.defenses.ref ?? 10) : (inst.data?.escapeVs?.athletics ?? grabber?.defenses.fort ?? 10);
    const key = inst.sourceId ?? inst.id;
    if (!bySource.has(key) || bySource.get(key)!.dc < dc) bySource.set(key, { inst, dc });
  }
  const hardest = [...bySource.values()].sort((a, b) => b.dc - a.dc)[0];
  const dc = hardest.dc + Math.min(8, 2 * (bySource.size - 1));
  const grabber = hardest.inst.sourceId ? ctx.maybe(hardest.inst.sourceId) ?? null : null;
  return { grabs, bySource, grabber, dc, skill: cmd.skill === 'acrobatics' ? 'Acrobatics' : 'Athletics' };
}

/**
 * 0.8.353 (O-REROLL-D): what a check command does with its check once it stands — at once, or after a seat's failed-check
 * window (`checkWindow.ts resumeCheck`). Each arm is the command's own tail as it was before the window existed.
 */
function settleCheckCommand(ctx: Ctx, cmd: Command, natural: number, total: number, dc: number): void {
  const c = ctx.maybe('actorId' in cmd ? cmd.actorId : '');
  if (!c) return;
  switch (cmd.type) {
    case 'Bluff': {
      const t = ctx.c(cmd.targetId);
      const success = total >= dc;
      ctx.emit({ type: 'SkillChecked', combatantId: c.id, skill: 'Bluff', natural, total, dc, success, purpose: 'feint' });
      if (success) {
        addCondition(ctx, t, 'grantingAdvantage', 'eont', { sourceId: c.id, sourceLabel: 'feint (Bluff)', data: { toId: c.id } });
        ctx.note(`${c.name} feints ${t.name} (Bluff ${total} vs passive Insight ${dc}): it grants ${c.name} combat advantage until the end of ${c.name}'s next turn`, 'good');
      } else ctx.note(`${c.name} fails to feint ${t.name} (Bluff ${total} vs passive Insight ${dc})`, 'info');
      return;
    }
    case 'PickLock': case 'ForceDoor': {
      const door = ctx.s.battlefield.doors.find(d => d.id === cmd.doorId)!;
      const success = total >= dc;
      if (success) { door.state = 'open'; ctx.invalidateTerrain(); }
      ctx.emit(cmd.type === 'PickLock' ? { type: 'LockPicked', doorId: door.id, byId: c.id, success, natural, total, dc } : { type: 'DoorForced', doorId: door.id, byId: c.id, success, natural, total, dc });
      if (success) { ctx.emit({ type: 'DoorOpened', doorId: door.id, byId: c.id }); doorOpened(ctx, door.id, c.id); if (ctx.s.options.exploration) alertOnMovementAfterDoor(ctx, c); }
      return;
    }
    case 'Stabilize': {
      const t = ctx.c(cmd.targetId);
      // 0.8.351 (T-RULES): the same path as First Aid's stabilize — a success says what it means, a failure
      // says it failed (it used to spend the standard action in silence).
      // 0.8.351 (O-GRAMMAR-B item 6): a check that stabilized sets off "you succeed on a Heal check to stabilize" (River of Life Gloves).
      if (total >= STABILIZE_DC) { if (stabilizeDying(ctx, t, c.id)) afterHealStabilize(ctx, c, t); } else stabilizeFailed(ctx, c, t, total);
      return;
    }
    case 'FirstAid': {
      const t = ctx.c(cmd.targetId);
      if (total < dc) { ctx.note(`${c.name}'s first aid fails (Heal ${total} vs DC ${dc})`, 'warn'); return; }
      if (cmd.mode === 'stabilize') {
        // RC p.145: the dying ally stops making death saving throws. It is still unconscious at 0 hit points
        // until something heals it; stabilizing is not healing. 0.8.351 (T-RULES): `stabilizeDying` says so.
        if (stabilizeDying(ctx, t, c.id)) afterHealStabilize(ctx, c, t);
        return;
      }
      if (cmd.mode === 'secondWind') {
        // RC p.145: "the ally can spend a healing surge as if he or she had used second wind": the ally's
        // once-per-encounter use and its surge pay for it, and the ally spends no action of its own.
        useSecondWind(ctx, t, 'first aid');
        return;
      }
      // grantSave: the ally makes one saving throw now, through the ordinary save path.
      const saves = t.conditions.filter(x => x.duration.kind === 'saveEnds');
      const chosen = cmd.effectId ? saves.find(x => x.id === cmd.effectId) : saves[0];
      if (!chosen) { ctx.note(`${t.name} has nothing to save against`, 'info'); return; }
      rollSave(ctx, t, chosen.id);
      // 0.8.353 (O-GRAMMAR-E item 8 — Sanctified Touch: "any creature you grant a saving throw … with a successful Heal check").
      // (Merged into O-REROLL-D's settle path: First Aid's check can park on a seat's reroll window first.)
      if (t.id !== c!.id) fireGrantedSave(ctx, t, c!, 'First Aid');
      checkEncounterEnd(ctx);
      return;
    }
    case 'EscapeGrab': {
      const { grabs, bySource, grabber, skill } = escapeOf(ctx, c, cmd);
      const success = total >= dc;
      ctx.emit({ type: 'GrabEscaped', combatantId: c.id, fromId: grabber?.id ?? '', skill, natural, total, dc, success });
      if (success) {
        for (const { inst } of bySource.values()) {
          const source = inst.sourceId ? ctx.maybe(inst.sourceId) : null;
          if (source) releaseGrab(ctx, source, c, 'escaped');
          else for (const orphan of grabs.filter(x => x.sourceId === inst.sourceId)) endCondition(ctx, c, orphan.id, 'escaped');
        }
        // RC243: after a successful escape the creature can shift 1 square.
        applyEffects(ctx, [{ kind: 'shift', squares: 1, who: 'self' }], {
          actorId: c.id, targetId: c.id, label: 'Escape', where: 'effect', pausable: true, canDefer: true,
        });
      }
      return;
    }
    case 'SkillCheck': {
      ctx.emit({ type: 'SkillChecked', combatantId: c.id, skill: cmd.skill, natural, total, dc: cmd.dc ?? null, success: cmd.dc != null ? total >= cmd.dc : null, ...(cmd.purpose ? { purpose: cmd.purpose } : {}) });
      return;
    }
    case 'DisarmTrap': {
      const o = ctx.s.objects[cmd.objectId];
      const success = total >= dc;
      ctx.emit({ type: 'TrapDisarmed', objectId: o.id, byId: c.id, natural, total, dc, success });
      if (success) o.trap!.armed = false;
      else if (total <= dc - 5) springTrap(ctx, o.id, [c.id]);
      return;
    }
    case 'Hide': {
      makeHideCheck(ctx, c, { purpose: 'hide', rolled: { natural, total } });
      return;
    }
    default: return;
  }
}

function resumeIfSuspended(ctx: Ctx, decisionId: string, stopped = false): void {
  const sus = ctx.s.suspended;
  if (!sus) return;
  // 0.8.353 (T-LOE2): a stand-up parked on a seat's interrupt window goes on once it is answered.
  if (isActMoment(sus) && sus.decisionId === decisionId) { resumeActMoment(ctx, sus); return; }
  // 0.8.353 (O-REROLL-D): a failed check a command rolled waits for every window it opened, then the command goes on.
  if (sus.kind === 'check') {
    if (!sus.decisionIds.includes(decisionId)) return;
    if (sus.decisionIds.some(id => ctx.s.pendingDecisions.some(d => d.id === id))) return;
    resumeCheck(ctx, sus, settleCheckCommand);
    return;
  }
  // 0.8.351 (O-SIGHT-OA): a Move parked on a seat's interrupt window its own walk opened (a step, the move's end, a
  // teleport's arrival) goes on once the window is answered — taken or declined, by the seat or by its lapse.
  if (sus.kind === 'move' && sus.decisionId === decisionId && sus.data?.walkWindow) {
    if (stopped) sus.data = { ...sus.data, stoppedMovement: true };
    resumeMove(ctx, '');
    return;
  }
  // pass69 (the party's short rest): the rest waits for EVERY seat's window; the last answer - given or
  // defaulted - is what runs the rest, once, for the whole party.
  if (sus.kind === 'rest') {
    if (!sus.decisionIds.includes(decisionId)) return;
    if (sus.decisionIds.some(id => ctx.s.pendingDecisions.some(d => d.id === id))) return;
    finishShortRest(ctx, sus.answers);
    return;
  }
  if (sus.kind === 'attack') {
    // A paused attack waits for EVERY window its stage opened (the defender's
    // and a protecting ally's, say); the last answer resumes it.
    if (!sus.decisionIds.includes(decisionId)) return;
    if (sus.decisionIds.some(id => ctx.s.pendingDecisions.some(d => d.id === id))) return;
    resumeAttack(ctx, sus);
    return;
  }
  // 0.8.330 (Heroic Effort): a failed end-of-turn save waits for every window it opened, then settles.
  if (sus.kind === 'save') {
    if (!sus.decisionIds.includes(decisionId)) return;
    if (sus.decisionIds.some(id => ctx.s.pendingDecisions.some(d => d.id === id))) return;
    resumeSave(ctx, sus);
    return;
  }
  if (sus.decisionId !== decisionId) return;
  ctx.s.suspended = null;
}

export { setPhase, speedFor, isHelpless, movementState, canAct, chebyshev, distanceBetween, hasLineOfSight, canOccupy, withinReach, teleportTo, applyEffects, endZone };
export type { Cell };
