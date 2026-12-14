/**
 * Engine UI contract — the view models the delve surfaces render
 * (ENCOUNTER-ENGINE-PLAN §3.17).
 *
 * The composables (`useEncounterClient`, `useDelveRun`) compute these from
 * the engine's spoiler-safe `PlayerView` plus `propose()` previews; the
 * components (`EngineActorPanel`, `EngineTargetPanel`, `ProvingActionBanner`,
 * `ProvingRunHud`) render them and emit intents. Nothing in here reaches
 * into engine state directly, so a component can never leak what the
 * view withholds (enemy HP numbers, defenses, unseen rooms).
 */

import type {
  ActionBudget, AreaSpec, Decision, DefenseKey, EncounterPhase, PerTargetPreview, PlayerView, Predicate, RollTerm, ViewCombatant,
} from '@heroic4e/shared/combat/types.js';
import type { ProvingResultSummary } from '@heroic4e/shared/proving/runTypes.js';
import type { StatBreakdownData } from '@heroic4e/shared/rules/statBreakdown.js';
import type { CreatureNow } from './creatureNow.js';
import { miscDefenseLine } from '@heroic4e/shared/combat/miscModifiers.js';
import { rollPartsFor } from './flowUx1105.js';
import { conditionDisplayName } from '../../utils/conditionDisplayName.js';

// ── What the turn can still pay for ───────────────────────────────────────

/**
 * The engine's OWN refusal words for a standard action it cannot pay for, so a
 * greyed button says what a press would have said. Both are copied from
 * `canPayAction` in packages/shared/src/combat/engine/attack.ts — the engine is
 * not imported here, because nothing in this file may reach into engine state;
 * delve-action-budget.test.ts pins the two strings against the engine's own.
 */
export const NO_STANDARD_ACTION = 'no standard action left';
export const NO_MOVE_ACTION = 'no move action left';
export const NO_MINOR_ACTION = 'no minor action left';
export const CHARGED_NO_ACTIONS = 'no further actions after charging, except free actions';

/**
 * pass69 (the party's short rest): the floor on a `restSurges` window, in milliseconds.
 *
 * A rest prompt is not a reaction window. It is read between rooms with nothing in flight, it holds the whole
 * party until every seat answers, and the numbers on it (surges left, the hit points each one lands on, the
 * surge a dismissed animal's recall costs) are worth reading. The host arms the real clock with it
 * (`useEncounterHost.windowFor`) and the banner counts the same number down (`VttPage.provingDecisionBeat`),
 * so the bar a seat watches is the clock it is actually racing.
 */
export const REST_WINDOW_MS = 45_000;

const NO_ACTION_LEFT = { standard: NO_STANDARD_ACTION, move: NO_MOVE_ACTION, minor: NO_MINOR_ACTION } as const;

/** What a paid action needs from a budget, mirroring `canPayAction`'s downgrade chain: a minor may
 *  be paid with a move or a standard, a move with a standard, and a free action costs nothing. */
export function actionAffordable(
  actions: ActionBudget | null | undefined,
  need: 'standard' | 'move' | 'minor' | 'free',
): { ok: boolean; why: string | null } {
  if (need === 'free') return { ok: true, why: null };
  // No budget published (not own side, or not in combat): say nothing and let
  // whatever else the bar knows decide. Silence is not a refusal.
  if (!actions) return { ok: true, why: null };
  if (actions.charged) return { ok: false, why: CHARGED_NO_ACTIONS };
  const have = need === 'standard' ? actions.standard > 0
    : need === 'move' ? actions.move > 0 || actions.standard > 0
      : actions.minor > 0 || actions.move > 0 || actions.standard > 0;
  return have ? { ok: true, why: null } : { ok: false, why: NO_ACTION_LEFT[need] };
}

/**
 * S3 (heal.secondWind): what Second Wind costs this hero, as the view publishes it.
 *
 * `ViewCombatant.secondWindAction` is the engine's OWN `secondWindCost(c)` — the standard action the
 * rules print, unless a feature lowered it (a dwarf's Dwarven Resilience makes it a minor, some
 * features make it free) — so the bar gates the button on the cost the engine will actually charge.
 *
 * This must never be guessed. The first cut of this gate guessed, because `Passives` lives on the
 * engine state and only the tab running the engine has it; `engineHost.state` is null for the WHOLE
 * session on every non-DM seat, so the guess was what every real player got. No single guess can be
 * right for both populations — an ordinary hero pays a standard, a dwarf a minor — and guessing
 * "minor" let an ordinary hero who had attacked but not moved see Second Wind lit while the engine
 * refused it, which is the very symptom of ticket QTVL31rejeJQE7PVhzx9.
 *
 * The `?? 'standard'` is a last resort for a view row from before the field existed (a delve resumed
 * across the deploy). It is the engine's own default, so it errs the same way the engine does.
 */
export function secondWindCost(
  secondWindAction: 'standard' | 'minor' | 'free' | null | undefined,
): 'standard' | 'minor' | 'free' {
  return secondWindAction ?? 'standard';
}

/**
 * Can this seat still pay for a standard action? (ticket QTVL31rejeJQE7PVhzx9 —
 * bull rush and grab stayed lit with nothing left to spend.)
 *
 * The action bar builds its own verb buttons and asks `propose()` whether each
 * is legal — but `propose()` answers null anywhere except the host's own tab,
 * and a verb offering a CHOICE of target has no command to propose at all. Both
 * fell through as "enabled", so every standard-action verb lit on every
 * player's bar regardless of what was left of the turn.
 *
 * The budget in the view is the one the engine pays from: `view.ts` clones it
 * onto own-side combatants, and `effects.ts` rewrites it when a daze lands
 * mid-turn precisely "so the budget the client's action bar reads tells the
 * same story". A dazed creature's turn starts with move 0 / minor 0 and one
 * standard, and everything it does downgrades onto that standard, so
 * `standard > 0` is also the honest answer while dazed.
 *
 * This is deliberately NOT a general legality check — it answers only the
 * action-economy question, which is the half the bar could not see. Everything
 * else (reach, size, a free hand) stays with the engine.
 */
export function standardActionAffordable(actions: ActionBudget | null | undefined): { ok: boolean; why: string | null } {
  return actionAffordable(actions, 'standard');
}

/** The bar's verbs the engine pays for with a STANDARD action, always (commands.ts
 *  `actorTurnCheck(ctx, c, 'standard')`). Attack cards are not here: a card's
 *  `usable`/`whyNot` already comes from the engine through the view.
 *
 *  Second Wind is deliberately NOT in this set even though it is usually a standard action: the
 *  engine charges it `c.passives.secondWindAction ?? 'standard'`, so its cost is a property of the
 *  HERO, not of the verb. The bar gates it on the cost `secondWindCost` computes instead. */
export const STANDARD_ACTION_BUTTONS: ReadonlySet<ActorButtonKind> = new Set<ActorButtonKind>([
  'bullRush', 'grab', 'totalDefense', 'aidAnother', 'stabilize', 'ready', 'charge',
]);

// ── Charge (0.8.305, WllWOhELRMlguqjGtKps, nB5bLpMSgaiqnEA2u7DE) ──

/**
 * Is this charge option the printed melee basic attack? Both the compendium card and the sheet's
 * synthesized stand-in (`heroSetup`, `usePowerUsage`) carry that exact name, and the engine lists it first
 * whenever it is legal — so a differently named option is a stand-in, and worth saying out loud.
 */
export function isPrintedBasicAttack(label: string): boolean {
  return /^melee basic attack$/i.test(label.trim());
}

/**
 * Which refusal to print for a charge. "a charge ends with an attack: …" is the engine's own account of the
 * case that reads as nothing happening — a user's druid charged three times in beast form and swung
 * nothing — so it is shown whatever order the reasons arrived in; otherwise the first reason.
 */
export function chargeRefusal(reasons: readonly string[] | undefined | null): string {
  const list = reasons ?? [];
  return list.find(r => /^a charge ends with an attack/.test(r)) ?? list[0] ?? 'Cannot charge that way.';
}

/**
 * The Charge verb toggles. Pressing it arms the charge (every drag is then the charge); pressing it again, or
 * Esc, goes back to walking, and nothing has been spent. (Discord, 2026-09-23): "Is it possible to
 * cancel a charge? I clicked the button and now I can't do any other action until I charge" — the only way
 * out was the Movement-mode select on the status strip, which a phone's strip scrolls out of sight.
 */
export function chargeButton(armed: boolean, canCharge: boolean): { label: string; hint: string } | null {
  if (armed) return { label: 'Cancel charge', hint: 'Back to walking: a drag moves you again. Nothing has been spent.' };
  if (!canCharge) return null;
  return {
    label: 'Charge',
    hint: 'Standard action: drag at least 2 squares, every square closer, and stop where you can attack. The charge ends with your melee basic attack — or a power that can be used as one — at +1 to hit. Press Cancel charge (or Esc) to walk instead.',
  };
}

/** Said after every charge the table refuses while the charge is armed, so the way back is on screen. */
export const CHARGE_WAY_OUT = ' Press Cancel charge (or Esc) to walk instead.';

/**
 * The Shift verb, beside Charge and toggling the same way. (Discord, 2026-09-23): "how do you perform a
 * shift?" — the only way in was the Move select on the status strip, which a phone's strip scrolls out of sight,
 * and the table's help claimed a one-square move was a shift when a one-square walk provokes like any other.
 */
export function shiftButton(armed: boolean, canShift: boolean): { label: string; hint: string } | null {
  if (armed) return { label: 'Cancel shift', hint: 'Back to walking: a drag moves you at your speed again.' };
  if (!canShift) return null;
  return { label: 'Shift', hint: 'Move action: move 1 square without provoking opportunity attacks. Press Shift, then drag your hero one square.' };
}

/** A one-square walk that provokes an opportunity attack is nearly always meant as a shift: the drag asks. */
export function offerShiftInstead(mode: string | undefined, steps: number, provokers: number, canShift: boolean): boolean {
  return (mode ?? 'walk') === 'walk' && steps === 1 && provokers > 0 && canShift;
}

/** Can an armed charge no longer happen this turn? Its standard action went on something else, or the charge
 *  landed. Then the armed mode ends and the next drag is a walk. No action economy (out of combat): no. */
export function chargeSpent(actions: { standard?: number; charged?: boolean } | null | undefined): boolean {
  if (!actions) return false;
  return actions.charged === true || (actions.standard ?? 1) <= 0;
}

/**
 * Can this hero charge anyone from where it stands? A charge moves at least 2 squares, every square closer,
 * and ends where the attack can be made — so the nearest enemy must be at least 3 away (2 squares of move
 * and then adjacency) and no further than the charge can reach. Distances are footprint distances, which is
 * what the engine measures with; this only decides whether the button is lit, and the engine still rules.
 */
export function chargeableEnemies(
  me: { speed: number },
  foes: ReadonlyArray<{ id: string; distance: number }>,
): string[] {
  const reach = Math.max(0, me.speed) + 1;
  return foes.filter(f => f.distance >= 3 && f.distance <= reach).map(f => f.id);
}

/**
 * 0.8.314: which enemies the square a charge lands on could be attacking. The seat used to refuse
 * the charge outright unless the end square touched EXACTLY one enemy — so a foe standing shoulder to shoulder
 * with the one you meant made the charge impossible, though the engine only ever rules against the target the
 * command names. The end square nominates candidates; the seat asks when more than one survives the engine's
 * legality, and the engine still has the last word on each.
 *
 * `within` is how far the charge's attack may reach from the end square (1 for a normal weapon, 2 for a
 * longspear — the engine's `chargeAttackReach` knows the real number, so candidates are offered generously
 * and the out-of-reach ones are refused by name). Distances are footprint distances, as the engine measures.
 */
export interface ChargeCandidate { id: string; name: string; pos: { x: number; y: number }; sizeCells: number }

export function chargeTargetsBeside<T extends ChargeCandidate>(
  end: { x: number; y: number },
  foes: ReadonlyArray<T>,
  within = 2,
): T[] {
  const gap = (c: T): number => {
    const dx = Math.max(c.pos.x - end.x, end.x - (c.pos.x + c.sizeCells - 1), 0);
    const dy = Math.max(c.pos.y - end.y, end.y - (c.pos.y + c.sizeCells - 1), 0);
    return Math.max(dx, dy);
  };
  return foes.filter(c => gap(c) <= Math.max(1, within))
    // Adjacent first: with a normal weapon those are the only legal ones, and the chooser reads better.
    .sort((a, b) => gap(a) - gap(b) || a.name.localeCompare(b.name));
}

/**
 * 0.8.317 (round 2): which charge candidates the seat offers. Where an engine ruled — the host's own propose, or
 * the host's answer to a guest seat's preview intent — the ruling decides. A candidate nobody ruled on (the host
 * did not answer in time) keeps to what the seat can judge itself: an enemy the landing square is next to.
 */
export function offeredCharges<T extends { foe: { id: string }; leg: { legal: boolean } | null }>(
  tried: ReadonlyArray<T>,
  adjacentIds: ReadonlySet<string>,
): T[] {
  return tried.filter(t => t.leg ? t.leg.legal : adjacentIds.has(t.foe.id));
}

/**
 * 0.8.351 (lane O-GEN): the run card's objective line. A v12 objective is REACHED (standing in the room); a v13 one is
 * USED (the Use action beside it) — what was inside and the board's points are said when it is, and the way to do it
 * while it is not.
 */
/**
 * 0.8.353 (lane O-GEN2; WHPqRE6JY5tX1MzHbTER — "I can't tell when I'm entering the boss room"): the room card's
 * line about the boss room — which room it is before the party gets there, that it is next, and once it falls that the
 * run waits for Finish the delve. Null before the run is under way.
 */
/**
 * 0.8.353 (07AClHb0syD0X1sHfv6l — "Why is it saying I only cleared 2 rooms? There were 3 encounters."): the
 * line that explains a partial clear. The rooms count is the delve's MAIN rooms; the side chamber is a fight of its own
 * and is paid apart. The reported run's three fights were Room 2, the side chamber and the boss room — Room 1's garrison never woke,
 * and a layout whose finale cannot be warded lets a party win that way. Names the main rooms never fought (1-based,
 * in delve order) and says where the side chamber went. Null unless at least one main room stands.
 */
export function partialClearLine(unfoughtRooms: number[], sideCleared: boolean): string | null {
  if (!unfoughtRooms.length) return null;
  const list = unfoughtRooms.map(n => `Room ${n}`).join(' and ');
  const never = unfoughtRooms.length === 1 ? `${list} was never fought` : `${list} were never fought`;
  const side = sideCleared ? ' The side chamber was cleared, but it counts apart from the main rooms.' : '';
  return `A partial clear: ${never} — only the main rooms count here.${side}`;
}

/** The 1-based numbers of the main rooms (delve order) that are not credited as cleared. */
export function unfoughtMainRooms(engineRooms: readonly string[], cleared: ReadonlySet<string>): number[] {
  return engineRooms.map((id, i) => (cleared.has(id) ? 0 : i + 1)).filter(n => n > 0);
}

export function bossRoomLine(m: Pick<RunHudModel, 'state' | 'roomsCleared' | 'currentRoom' | 'roomTotal' | 'finaleWon' | 'isHost'>): string | null {
  if (m.state !== 'active') return null;
  const total = m.roomTotal || 3;
  if (m.finaleWon) return `Final room cleared — the delve is won (${m.roomsCleared} of ${total} rooms). Look round and hand out the loot; ${m.isHost ? 'press Finish the delve when you are done' : 'the host ends the run with Finish the delve'}.`;
  if (m.currentRoom >= total) return `Next: Room ${total}, the BOSS room — clearing it wins the delve. Rooms cleared ${m.roomsCleared} of ${total}.`;
  return `Rooms cleared ${m.roomsCleared} of ${total}. Room ${total} is the boss room — clearing it wins the delve.`;
}

export function objectiveHudLine(o: NonNullable<RunHudModel['objective']>, when: 'running' | 'end'): string {
  // 0.8.353 (lane O-GEN2): the objective's XP rides beside its board points.
  const pts = [o.xp ? `+${o.xp} XP` : '', o.points ? `+${o.points.toLocaleString('en-US')} board points` : ''].filter(Boolean).join(', ');
  if (o.usable) {
    if (o.used) {
      const inside = o.treasure?.length ? ` — ${o.treasure.join(', ')}` : '';
      return when === 'end'
        ? `Objective done: ${o.name}${inside}${pts ? ` (${pts})` : ''}.`
        : `Objective done — ${o.usedBy ?? 'the party'} used ${o.name}${inside}${pts ? ` (${pts})` : ''}.`;
    }
    return when === 'end'
      ? `Objective not done: ${o.name}.`
      : `Optional objective: ${o.line}${pts ? ` Worth ${pts}.` : ''}`;
  }
  if (when === 'end') return o.reached ? `Objective reached: ${o.name}.` : `Objective not reached: ${o.name}.`;
  return o.reached ? `Objective reached — ${o.reachedBy ?? 'the party'} found ${o.name}.` : `Optional objective: ${o.line}`;
}

/** 0.8.351 (lane O-GEN): the button's verb for a delve objective. */
export function objectiveUseLabel(kind: string, label: string): string {
  const verb = kind === 'altar' ? 'Cleanse' : kind === 'prisoner' ? 'Free' : kind === 'lever' ? 'Pull' : 'Open';
  return `${verb} ${label}`;
}

/** 0.8.351 (lane O-GEN): the unused delve objective on or beside this creature's space, if any. */
export function objectiveInReach<T extends { id: string; label: string; cells: Array<{ x: number; y: number }>; destroyed?: boolean; objective?: string; used?: boolean }>(
  objects: readonly T[], me: { pos: { x: number; y: number }; sizeCells?: number },
): T | null {
  const n = me.sizeCells ?? 1;
  return objects.find(o => !!o.objective && !o.used && !o.destroyed && o.cells.some(c => {
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) if (Math.max(Math.abs(c.x - (me.pos.x + dx)), Math.abs(c.y - (me.pos.y + dy))) <= 1) return true;
    return false;
  })) ?? null;
}

// ── Actor panel (top-left: the creature you control) ──────────────────────

export type ActorButtonKind =
  | 'endTurn' | 'secondWind' | 'totalDefense' | 'standUp' | 'escapeGrab'
  | 'drinkPotion' | 'stabilize' | 'spendAp' | 'delay' | 'resumeDelayed' | 'ready' | 'aidAnother'
  | 'shortRest' | 'spendSurge' | 'openDoor' | 'closeDoor' | 'pickLock' | 'forceDoor'
  | 'disarmTrap' | 'dragAlly' | 'retreat'
  /** 0.8.351 (lane O-GEN): Use the delve's objective (an altar, a captive's chains, a strongbox, a lever) while exploring. */
  | 'useObjective'
  /** Session F player verbs (RC p.240–246, p.152): the engine rules on each. */
  | 'bullRush' | 'grab' | 'bluff' | 'moveGrabbed' | 'hide' | 'fallProne'
  /** 0.8.305 (nB5bLpMSgaiqnEA2u7DE): arms the charge drag — it sends no command of its own. */
  | 'charge'
  /** 0.8.317 ("how do you perform a shift?"): arms the shift drag, the same way. */
  | 'shift'
  /** Update 1 (S4, item.consumableUsage): spend one charge of a consumable that acts on its user. */
  | 'useConsumable'
  /** 0.8.307 (1K4AM2oxMO67L0ylrLUN): hand a potion to somebody standing next to you. */
  | 'givePotion'
  /** 0.8.317 (round 2): take a potion off the belt (RC p.244, a minor action); climb, dive or land (altitude). */
  | 'retrievePotion' | 'changeAltitude'
  /** 0.8.317 (round 2, review): keep a sustained effect up (a zone, a conjuration, a grab, a levitation). */
  | 'sustain'
  /** Playable notes (step 4): open the manual floor — a condition, damage, healing or temporary hit points by hand. */
  | 'byHand'
  /** 0.8.349 (U-ROUTE): draw an ordinary move square by square (sends no command of its own); the hero's Search. */
  | 'drawRoute' | 'search';

export interface ActorButton {
  kind: ActorButtonKind;
  label: string;
  /** Tooltip: what the rule does, or why it is greyed. */
  hint?: string;
  enabled: boolean;
  /** Greyed reason (shown under the label when present). */
  why?: string | null;
  /** Command target (an ally to stabilize, a door, a trap). */
  targetId?: string;
  objectId?: string;
  /** Update 1 (S4): the engine power the button spends (a consumable's charge). */
  powerId?: string;
  /** 0.8.317 (round 2): the height a changeAltitude button flies to (review: and a levitation's sustain moves to). */
  altitude?: number;
  /** 0.8.351 (O-GRAMMAR-C item 5): a sustain button for another of the card's Sustain lines (the `Sustain` command's `as`). */
  sustainAs?: 'minor' | 'move' | 'standard';
  /** 0.8.317 (round 2, review): the effect a sustain button keeps up. */
  effectId?: string;
  primary?: boolean;
}

export interface ActorConditionChip {
  id: string;
  kind: string;
  label: string;
  durationLabel: string;
  sourceName: string | null;
  tone: 'bad' | 'good' | 'neutral';
  /** Update 1 (S6): the owner may end this effect with the `EndEffect` command at that cost — a stance
   *  ("end stance", a free action) or a clock the card lets its owner end ("or until you end it as a
   *  minor action"). Absent when nothing on the chip is the owner's to end. */
  canEnd?: 'free' | 'minor' | 'standard';
  /** Update 1 (S7): the End control's own title when 'End <label>' is not what the control does
   *  (a conjuration or a summon is DISMISSED). Absent = the stance wording. */
  endTitle?: string;
  /** 0.8.351 (O-CONJ-B): the control's own word when it is not "End" (a keybearer is "Expend"ed). */
  endLabel?: string;
}

/** Chips that read as a gain rather than a hurt (a stance is one: you chose it). */
const GOOD_CONDITIONS = new Set([
  'defenseBonus', 'attackBonus', 'resist', 'regeneration', 'totalDefense', 'secondWindDefense', 'stance',
]);
/** Chips that are neither: a designation, a labelled effect, a way of moving. */
const NEUTRAL_CONDITIONS = new Set([
  'marked', 'quarry', 'curse', 'oath', 'shroud', 'sanction', 'aegis', 'flying', 'hover', 'custom',
]);

/** The hero card's condition chips, from the view's own chips (Update 1, S6).
 *
 *  The label and the duration are the view's words — a restriction reads what it forbids, a labelled
 *  effect reads "Affected by shade venom", a stance reads "<name> stance". `canEnd` rides through
 *  untouched: the panel turns it into the inline "End" control, and only the view decides that the
 *  clock is the owner's to end. */
export function actorConditionChips(
  conditions: ViewCombatant['conditions'],
  nameOf: (id: string | null) => string | null,
): ActorConditionChip[] {
  return conditions.map(c => ({
    id: c.id,
    kind: c.kind,
    // 0.8.353 (P-PRINT3): the display name ("Mark of the Vigilante", never "Effect (Mark of the Vigilante: Mark of the
    // Vigilante)"; a stance in its card's own casing).
    label: conditionDisplayName(c),
    durationLabel: c.durationLabel,
    sourceName: nameOf(c.sourceId),
    tone: GOOD_CONDITIONS.has(c.kind) ? 'good' as const : NEUTRAL_CONDITIONS.has(c.kind) ? 'neutral' as const : 'bad' as const,
    ...(c.canEnd ? { canEnd: c.canEnd } : {}),
  }));
}

/**
 * Update 1 (S7): the seat's owned things as chips with the same inline "End" control a stance has.
 *
 * Two SHAPES of owned thing, never a card: a CONJURATION of the seat's that the view says may be
 * dismissed (`canEnd` — "or until you dismiss it as a minor action"; a sustained one is free), and a
 * SUMMON of the seat's (the summoning rules leave every summon to its summoner as a minor action, so
 * the view stamps no `canEnd` on a combatant and the chip is built from `ownerId` + `companion.kind`).
 * The words are the view's own label; the id is what `EndEffect` takes.
 */
export function companionEndChips(
  view: Pick<PlayerView, 'combatants' | 'conjurations'>,
  meId: string,
): ActorConditionChip[] {
  const chip = (id: string, kind: string, label: string, canEnd: 'free' | 'minor' | 'standard'): ActorConditionChip => ({
    id, kind, label, durationLabel: '', sourceName: null, tone: 'good',
    canEnd, endTitle: `Dismiss ${label} (${canEnd} action)`,
  });
  const out: ActorConditionChip[] = [];
  for (const cj of view.conjurations) {
    if (cj.ownerId !== meId || !cj.canEnd) continue;
    out.push(chip(cj.id, cj.companion ? 'companion' : 'conjuration', cj.label, cj.canEnd));
  }
  for (const c of view.combatants) {
    if (c.ownerId !== meId || c.companion?.kind !== 'summon' || c.wound === 'dead') continue;
    out.push(chip(c.id, 'companion', c.name || c.companion.label || 'Summoned creature', 'minor'));
  }
  return out;
}

/**
 * 0.8.325 (the Phase 3 grab pass's open case): the creatures the seat's hero is HOLDING, each as a chip with the
 * inline "End" control — a grabber lets go as a free action (PHB p.290, Grab: "until it escapes or you end the
 * grab"). The grab is a `grabbed` condition on the held creature whose source is the hero; its id is what `EndEffect`
 * takes (the engine's `endableEffect` admits it for the grabber, free).
 */
export function grabEndChips(
  view: Pick<PlayerView, 'combatants'>,
  meId: string,
): ActorConditionChip[] {
  const out: ActorConditionChip[] = [];
  for (const c of view.combatants) {
    if (c.id === meId || c.wound === 'dead') continue;
    for (const x of c.conditions) {
      if (x.kind !== 'grabbed' || x.sourceId !== meId) continue;
      out.push({
        id: x.id, kind: 'grab', label: `Holding ${c.name}`, durationLabel: x.durationLabel, sourceName: null, tone: 'neutral',
        canEnd: 'free', endTitle: `Let go of ${c.name} (free action)`,
      });
    }
  }
  return out;
}

/** A self-only conditional bonus (a user's question, §3.5): the engine decides
 *  when it can; `manual` predicates become a tri-state toggle. */
export interface ActorConditional {
  id: string;
  label: string;
  source: string;
  value: number;
  applies: boolean | 'manual';
  state: 'auto' | 'on' | 'off';
}

export interface ActorPanelModel {
  id: string;
  name: string;
  portraitUrl: string | null;
  className: string | null;
  level: number;
  hp: number;
  maxHp: number;
  tempHp: number;
  bloodied: boolean;
  dying: boolean;
  dead: boolean;
  stable: boolean;
  /** 0.8.351 (O-TRAITS): dying but conscious and dazed (Unnatural Vitality); absent = the ordinary unconscious dying. */
  consciousDying?: boolean;
  /** 0.8.363 (E, IAPhojSU): with `consciousDying`, whether a daze is on it now (Superior Will can save
   *  against Unnatural Vitality's daze; the revenant then stays conscious and dying, undazed). */
  consciousDyingDazed?: boolean;
  deathFailures: number;
  /** 0.8.359: the failed death saves that kill this hero, when not three. */
  deathSavesToDie?: number;
  surges: number;
  surgesPerDay: number;
  surgeValue: number;
  actionPoints: number;
  phase: EncounterPhase;
  round: number;
  isTurn: boolean;
  /** 0.8.317: when ANOTHER of this seat's heroes holds the turn, its name ("Round 4 · Thalstan's turn"). */
  turnHeroName?: string | null;
  /** Null outside combat (exploration has no action economy). */
  actions: {
    standard: number;
    move: number;
    minor: number;
    /** Squares left in an open move action (null = none open). */
    moveRemaining: number | null;
    charged: boolean;
    immediateUsed: boolean;
  } | null;
  speed: number;
  conditions: ActorConditionChip[];
  /** "Marked by Goblin Cutter" (null when unmarked). */
  markedBy: string | null;
  /** 0.8.366 (Enr252Ol): the mark's penalty when not the printed 2 (the marker's Mark of Warding: 3). */
  markPenalty?: number;
  /** "Quarry: Goblin Cutter", "Cursed: Orc" … */
  designations: string[];
  conditionals: ActorConditional[];
  buttons: ActorButton[];
  potions: number;
  /** JAM6xcDQc3UFK9WYWYG0: the seat's heroes when it runs more than one — the card's switcher strip.
   *  Empty (or absent) for the solo hero. */
  heroes?: Array<{ id: string; name: string; active: boolean; isTurn: boolean; portraitUrl?: string | null; initials?: string; creature?: boolean }>;
  /** Update 1 (S4, resource.powerPoints): every use pool the combatant carries, beside AP and surges —
   *  "PP 4/6". Empty when the hero has none. */
  pools: PoolChip[];
  /** Combat-only effective defenses (own side sees numbers). */
  defenses: Record<DefenseKey, number> | null;
  /** 0.8.351 (F-MISC): "AC +2, Will −1" — the standing misc numbers already inside `defenses`; null when none. */
  miscDefense?: string | null;
  /** Per-defence terms, when the caller has them. combat/view.ts computes
   *  each defence through defenseWithTerms() and keeps only `.value`, so
   *  today nothing populates this and the panel says "no breakdown
   *  available" — see rules-compiler/pass69-stat-breakdown.md for the
   *  one-line change that would fill it. */
  defenseTerms?: Partial<Record<DefenseKey, Array<{ label: string; value: number; type?: string }>>> | null;
}

/**
 * 0.8.370 (IAUOuRYM — a user's revenant holding two move actions while conscious at 0 hit points or fewer: "Shift uses up
 * all move actions instead of just one"). The hero card's move chip: the squares left in the open move AND the move
 * actions still in hand. It showed only the squares once a move was open ("Move 0 left" after a shift, "Move 4 left"
 * after a short walk), so a hero with a second move action — Ghostly Vitality (Dragon Magazine 376) at 0 hit points or
 * fewer, an action spent as a move, a card that grants one — read the whole move as spent. An open move with no squares
 * left is no open move (combat/view.ts drops it for a seat that still has a move action to take).
 */
export function moveChip(a: { move: number; moveRemaining: number | null }, speed: number): { label: string; spent: boolean; title: string } {
  const open = a.moveRemaining != null && a.moveRemaining > 0 ? a.moveRemaining : null;
  const more = Math.max(0, a.move);
  const actions = `${more} move action${more === 1 ? '' : 's'}`;
  if (open != null) {
    return {
      label: more > 0 ? `Move ${open} left · +${more}` : `Move ${open} left`,
      spent: false,
      title: `${open} square${open === 1 ? '' : 's'} left in this move (speed ${speed})${more > 0 ? `; ${actions} still to take this turn` : ''}`,
    };
  }
  return { label: more > 1 ? `Move ×${more}` : 'Move', spent: more <= 0, title: `Move actions remaining: ${more} (speed ${speed})` };
}

/** A use pool on the hero card: the pool's key, its printed name and where it stands. */
export interface PoolChip {
  key: string;
  label: string;
  value: number;
  max: number;
  title: string;
}

/** The pools' printed names (the compendium's own words); an unknown key prints uppercased. */
const POOL_NAMES: Record<string, string> = { pp: 'PP' };

/** Bookkeeping pools the engine carries for its own cards, never a resource the player reads: the shared
 *  use of an encounter card's two sizes (`optional-area:<powerId>`, heroSetup) shows as the card's own
 *  spent/ready state on the bar. krC9wzQEffqNwd0XZbds: the hero card printed
 *  "OPTIONAL-AREA:ID_FMP_POWER_1448 1/1" beside a Dragonborn's surges. */
// 0.8.330 (client review): the runepriest's rune-alternative cards share a use pool named `option:<id>` (heroSetup) —
// an internal key like the optional-area pools, never a chip ("OPTION:6BE1E81A-…" overflowed the hero card; the bar
// already says "1 left" / "Used"). The same bug class as krC9wzQEffqNwd0XZbds.
export const INTERNAL_POOL_KEY = /^(?:optional-area|option):/;

export function poolChips(
  pools: Record<string, number> | undefined,
  poolMax: Record<string, number> | undefined,
): PoolChip[] {
  const keys = [...new Set([...Object.keys(pools ?? {}), ...Object.keys(poolMax ?? {})])]
    .filter(key => !INTERNAL_POOL_KEY.test(key)).sort();
  return keys.map((key) => {
    const value = pools?.[key] ?? 0;
    const max = poolMax?.[key] ?? value;
    const label = POOL_NAMES[key] ?? key.toUpperCase();
    return { key, label, value, max, title: `${label} — ${value} of ${max} left` };
  });
}

// ── Target panel (right: what you have marked) ────────────────────────────

export interface TargetPreviewModel {
  attackBonus: number;
  terms: RollTerm[];
  vs: DefenseKey;
  cover: 'none' | 'cover' | 'superior';
  concealment: 'none' | 'partial' | 'total';
  ca: boolean;
  caReasons: string[];
  conditionals: PerTargetPreview['conditionals'];
  /** Own-side targets only (players know their own AC). */
  defenseValue?: number;
  hitOn?: number;
}

export interface TargetCard {
  id: string;
  name: string;
  side: 'party' | 'enemy' | 'neutral';
  wound: 'healthy' | 'bloodied' | 'down' | 'dead';
  /** Own side only. */
  hp?: number;
  maxHp?: number;
  markedBy: string | null;
  designations: string[];
  conditions: string[];
  preview: TargetPreviewModel | null;
  legal: boolean;
  whyNot: string | null;
  /** 0.8.317 (round 2): who gets an opportunity attack if this target is attacked (a throw, a ranged shot next to an enemy). */
  provokes?: string | null;
  /** 0.8.348 (F-ALT): how high it is (`targetAltitudeLine`), null on the ground. */
  altitude?: string | null;
  /** U-FLOW (NrlHWRwA): what is on the creature now — the one target surface's first block (CreatureNowCard). */
  now?: CreatureNow;
  /** 0.8.349 (U-ROUTE): "Hidden from you" (or from others of the party) — `heroSearch.ts` `hiddenFromLine`. */
  hiddenLine?: string | null;
  /** 0.8.351 (F-MISC): this seat (or the table's DM) may set the creature's standing misc defense — "Misc defense…". */
  canEditMisc?: boolean;
  /** 0.8.353 (T-STACK): the other creatures on this one's square (a swarm over a dying hero), each with whether it is
   *  marked already — the panel offers to mark the one you meant (utils/stackedTokens `sameSquareOthers`). */
  sameSquare?: Array<{ id: string; name: string; wound: string | null; marked: boolean }>;
  /** 0.8.353 (O-CONJ-D): a conjuration target — what a blow does to it and about how much this hit deals. */
  conjurationNote?: string | null;
}

/**
 * U-FLOW (a user's target pane, NrlHWRwA): the view's creature as the plain model the one target surface renders —
 * the conditions with their clocks and sources, the mark, designations, temporary hit points (when the view carries
 * them: own side). The view has already withheld what this side may not see.
 */
export function creatureNowFromView(c: ViewCombatant, nameOf: (id: string | null) => string | null): CreatureNow {
  return {
    id: c.id, name: c.name,
    side: c.side === 'party' ? 'party' : c.side === 'enemy' ? 'enemy' : 'neutral',
    wound: c.wound,
    ...(c.side === 'party' && c.hp != null && c.maxHp != null ? { hp: c.hp, maxHp: c.maxHp } : {}),
    ...((c.tempHp ?? 0) > 0 ? { tempHp: c.tempHp } : {}),
    // 0.8.351 (F-MISC): the standing misc numbers the table set (own side in the view; the DM passes its own read).
    ...(miscDefenseLine(c.miscDefense) ? { miscDefense: miscDefenseLine(c.miscDefense) } : {}),
    // 0.8.367 (lane C fix round): the marker and the feature's printed name ("Tor (Combat Challenge)") from the mark's own
    // chip when it says so; its chip is then not listed twice under "On it now".
    markedBy: markedByWords(c, nameOf),
    // The view's markPenalty (0.8.366) read loosely: the client may build against a shared dist from before it.
    ...((c as unknown as { markPenalty?: number }).markPenalty ? { markPenalty: (c as unknown as { markPenalty: number }).markPenalty } : {}),
    designations: [
      ...(c.designations?.quarryOf ? [`Quarry of ${nameOf(c.designations.quarryOf) ?? 'someone'}`] : []),
      ...(c.designations?.cursedBy ?? []).map(x => `Cursed by ${nameOf(x) ?? 'someone'}`),
    ],
    effects: (c.conditions ?? []).filter(x => !(x.kind === 'marked' && c.marks?.markedBy)).map(x => ({
      label: x.label,
      clock: x.durationLabel || null,
      source: x.sourceId && x.sourceId !== c.id ? nameOf(x.sourceId) : null,
    })),
  };
}

/** "Tor (Combat Challenge)" — who marked this creature, with the feature when its mark chip names one (the engine's
 *  `Marked by <marker> (<feature>)`), else the marker's name. Null when it is not marked. */
export function markedByWords(c: Pick<ViewCombatant, 'marks' | 'conditions'>, nameOf: (id: string | null) => string | null): string | null {
  const marker = nameOf(c.marks?.markedBy ?? null);
  if (!marker) return null;
  const chip = (c.conditions ?? []).find(x => x.kind === 'marked')?.label ?? '';
  const m = /^Marked by (.+)$/.exec(chip);
  return m && m[1].startsWith(marker) ? m[1] : marker;
}

/** One term of the sheet's attack workup, as the builder computed it (usePowerUsage `attackTerms`). */
export interface SheetAttackTerm {
  label: string;
  value: number;
  /** A stamped rider the seat restores as a runtime modifier: the engine's base does NOT carry it. */
  runtime?: boolean;
}

/**
 * U-FLOW (Session G owed item, HOTFIX-WATCH-DEFERRED E): the Target panel's breakdown listed the sheet's bonus as
 * ONE term named after the power ("Cleave +8"). The engine's base term IS the builder's total, so when the sheet's
 * own workup adds up to the same number it replaces the base term with its parts — ability, half level,
 * enhancement, proficiency, feats. The runtime riders (restored by the seat as modifiers, so not in the engine's
 * base) are left out of the match. When the parts do not add up to the base the base stays one term (never a
 * breakdown that disagrees with the roll), labelled without its number repeated.
 */
export function itemiseAttackTerms(terms: RollTerm[], sheet: SheetAttackTerm[] | null | undefined): RollTerm[] {
  const at = terms.findIndex(t => t.type === 'base');
  if (at < 0) return terms;
  const base = terms[at];
  const plainBase: RollTerm = { ...base, label: base.label.replace(/\s*[+−-]\s*\d+\s*$/, '') + ' (sheet bonus)' };
  const parts = (sheet ?? []).filter(t => !t.runtime && t.value !== 0);
  const sum = parts.reduce((s, t) => s + t.value, 0);
  if (!parts.length || sum !== base.value) return [...terms.slice(0, at), plainBase, ...terms.slice(at + 1)];
  return [...terms.slice(0, at), ...parts.map(t => ({ label: t.label, value: t.value, type: 'base' as RollTerm['type'] })), ...terms.slice(at + 1)];
}

/** The target card's condition strings (Update 1, S6): the view's own words, in the view's order,
 *  none dropped and none shortened — a restriction has to read what it forbids ("Ghoul's grasp:
 *  cannot stand up") and a labelled effect has to name itself ("Affected by shade venom"), or the
 *  seat cannot tell why its turn is being refused. The view has already withheld what the other
 *  side may not see. */
export function targetCardConditions(conditions: ViewCombatant['conditions']): string[] {
  return conditions.map(c => conditionDisplayName(c));
}

export interface TargetPanelModel {
  power: {
    id: string;
    name: string;
    vs: DefenseKey | null;
    /** "one creature", "up to 2 creatures", "each creature in burst 1" */
    targetText: string;
    areaText: string;
    usage: string;
    action: string;
  } | null;
  targets: TargetCard[];
  /** Count-aware cap (null = unlimited / area). */
  maxTargets: number | null;
  /** Ids the engine (or the client approximation) says are legal now. */
  legalTargetIds: string[];
  /** Area/close powers: place the template instead of picking targets. */
  needsTemplate: boolean;
  canRoll: boolean;
  whyNot: string | null;
  /** The roll button label: "Roll vs 2 targets". */
  rollLabel: string;
  /** Host previews are exact; partners see an approximation. */
  approximate: boolean;
  /** Update 1 (S4, resource.powerPoints): the augment tier is picked before targeting; null when the
   *  card prints no tiers. */
  augment: AugmentPickerModel | null;
  /** 0.8.331 (5q7iSrscb83CUyYVhOXR #15): the weapon a basic attack is made with — named always, and a choice
   *  when both hands can make it. Optional so older callers build the model unchanged. */
  weapon?: WeaponPickerModel | null;
  /** 0.8.317 (round 2): before a target is picked, which targets a throw would provoke against (`thrownProvokeHint`). */
  provokeHint?: string | null;
  /** 0.8.351 (F-MISC): the table's misc numbers for the NEXT roll of an attack card (reset after it);
   *  null for a card with no attack roll. */
  misc?: { attack: number; damage: number } | null;
}

// -- The bar the engine owns (Update 1, S4) -------------------------------

/** One power as the spoiler-safe view lists it. */
export type ViewPower = NonNullable<ViewCombatant['powers']>[number];

/** The party's item-daily budget: one use, plus one for every milestone reached. */
export interface ItemDailyBudget { used: number; allowed: number }

/**
 * A card the ENGINE has and the character sheet's own list does not: an item power with its usage
 * word and, where the item counts them, its charges; a consumable the host handed out; the temporary
 * card a `grantedAction` put on the bar with the clock that keeps it there.
 */
export interface EngineBarPower {
  id: string;
  name: string;
  /** "Alchemist's Fire - 1 charge" - the name and what the card costs, in one line. */
  label: string;
  /** Just the cost half of the label ("1 charge", "item daily 1/1 before a milestone"). */
  usageWord: string;
  /** Which group of the bar the card joins. */
  group: 'at-will' | 'encounter' | 'daily' | 'utility';
  action: string;
  kind: 'attack' | 'utility' | 'trait' | 'feature';
  keywords: string[];
  /** Uses (or charges) left, and the verb a consumable prints; null when the card does not count them. */
  usesLeft: number | null;
  consumeVerb: string | null;
  /** A temporary card, and the clock that ends it. */
  granted: boolean;
  clockLabel: string | null;
  usable: boolean;
  whyNot: string | null;
  /**
   * 0.8.308 (m7DIroNMb1ex0zydnwWd): the card's own printed Target line and the filter the
   * ENGINE compiled from it. A bar card built from the engine used to carry neither, and every reader
   * downstream re-parses the printed line to decide who a template preselects and whether the caster may
   * pick itself (`parseTargetLine` → `selfEligible`). With no line to read, that fall-back is "enemies,
   * never yourself" — so a close-burst "You or one ally in the burst" card that reached the bar this way
   * offered no chip for its own caster at all. The engine already knows the answer; carry it.
   */
  targetText: string | null;
  targetFilter: string | null;
}

/** The verb a consumable's own usage prints - the word the control says. */
const CONSUME_VERB: Record<string, string> = { drink: 'Drink', apply: 'Apply', throw: 'Throw', use: 'Use' };

function plural(n: number, one: string): string {
  return `${n} ${one}${n === 1 ? '' : 's'}`;
}

/**
 * What the bar says a card costs. One rule per USAGE family, never per card: the consumable counts
 * charges, the item daily counts against the party's milestone budget, a granted card prints its clock,
 * and a counted encounter/daily card prints what is left.
 */
export function powerUsageWord(p: ViewPower, itemDailies?: ItemDailyBudget | null): string {
  const u = p.usage;
  switch (u.kind) {
    case 'consumable': return plural(p.usesLeft ?? u.charges ?? 1, 'charge');
    case 'itemDaily': {
      const allowed = itemDailies?.allowed ?? 1;
      const left = Math.max(0, allowed - (itemDailies?.used ?? 0));
      return `item daily ${left}/${allowed} before a milestone`;
    }
    case 'atWill': return u.pool ? `at-will, ${u.pool}` : 'at-will';
    case 'encounter': return u.pool
      ? `encounter, ${u.pool}`
      : p.usesLeft != null ? `encounter, ${plural(p.usesLeft, 'use')} left` : 'encounter';
    case 'daily': return p.usesLeft != null ? `daily, ${plural(p.usesLeft, 'use')} left` : 'daily';
    case 'recharge': return `recharge ${u.value}+`;
    case 'rechargeWhenBloodied': return 'recharges when bloodied';
    default: return u.kind;
  }
}

/**
 * 0.8.314 — arBv94a3JRySAwmpfwt6: "Lay on Hands shows as used in the details panel but is not
 * crossed out in the bottom bar." The two surfaces had two sources. The bar's `isUsed` asked a local Set of
 * ids the player had toggled by hand; the details panel asked the same Set through a different prop, and
 * NEITHER asked the engine — so a power the engine had spent (a counted-uses feature like Lay on Hands, "a
 * number of times per day equal to your Wisdom modifier (minimum 1), but only once per round") looked ready
 * on both until somebody toggled it, and then looked spent on both whether or not it was.
 *
 * ONE derivation, read by every surface. The manual toggle survives for a session with no engine behind it
 * (the sheet at a physical table): `manualUsed` only decides a card the engine does not track.
 */
export interface PowerUseMark {
  /** Crossed out: nothing left to spend. */
  used: boolean;
  /** What the bar prints beside the name — "3 left", "used this round" — or nothing to say. */
  note: string | null;
  /** The ENGINE owns this card's state; a hand toggle must not argue with it. */
  engineTracked: boolean;
}

/**
 * One card's use state, from the engine's own view row.
 *
 * A note on "used this round": the view's `whyNot` reports ONE reason and reports "not your turn" first
 * (`view.ts` checks the turn before the once-per-round receipt), so this note only appears on the seat's
 * own turn. That is where it is wanted — it answers "why is Lay on Hands greyed out when I still have
 * uses left?" — and off-turn the card is simply not usable for the ordinary reason.
 */
/**
 * 0.8.353 (T-ATWILL): the pool that COUNTS a card's uses, or null. The engine draws a use from `usage.pool` only on an
 * encounter card (view.ts `usableNow`, attack.ts — Healing Infusion's shared count, an optional-area pair's one use);
 * an at-will's or a daily's `pool` names what its augments spend (types.ts `PowerUsage`: "The power itself never
 * expends"). An empty PP pool leaves a psionic at-will usable as printed (augment 0); only its tiers grey out.
 */
export function poolCountsUses(usage: ViewPower['usage']): string | null {
  return usage.kind === 'encounter' && usage.pool ? usage.pool : null;
}

export function powerUseMark(
  vp: ViewPower | null | undefined,
  opts: { pools?: Record<string, number> | null; manualUsed?: boolean } = {},
): PowerUseMark {
  if (!vp) return { used: !!opts.manualUsed, note: null, engineTracked: false };
  // 0.8.353 (T-ATWILL): only an encounter card's pool is its use budget; an at-will's or a daily's pool is what its
  // AUGMENTS spend (see `poolCountsUses`).
  const poolKey = poolCountsUses(vp.usage);
  const poolLeft = poolKey != null && opts.pools ? opts.pools[poolKey] ?? 0 : null;
  const atWill = vp.usage.kind === 'atWill';
  const spent = vp.expended || (poolLeft != null && poolLeft <= 0) || (vp.usesLeft != null && vp.usesLeft <= 0 && !atWill);
  // "only once per round" is not spent — it is unavailable until the round turns, and the bar should say
  // which of the two it is looking at rather than crossing the card out for the rest of the day.
  const oncePerRound = !spent && vp.usable === false && vp.whyNot === 'once per round';
  const left = vp.usesLeft ?? poolLeft;
  const note = oncePerRound ? 'used this round'
    : spent ? null
      : left != null && !atWill ? `${left} left` : null;
  return { used: spent, note, engineTracked: true };
}

/** Every card's use state, keyed by power id — what a bar or a card panel reads instead of a local Set. */
export function powerUseMarks(
  powers: readonly ViewPower[] | null | undefined,
  opts: { pools?: Record<string, number> | null } = {},
): Record<string, PowerUseMark> {
  const out: Record<string, PowerUseMark> = {};
  for (const p of powers ?? []) out[p.id] = powerUseMark(p, opts);
  return out;
}

/**
 * The cards the delve's bar must add to the sheet's own list: every power the ENGINE carries that the
 * sheet does not (item powers, consumables, the cards a granted action puts up). A consumable with no
 * charge left is off the belt and off the bar.
 */
export function engineBarPowers(
  powers: ViewPower[],
  opts: { sheetIds?: Iterable<string>; sheetNames?: Iterable<string>; itemDailies?: ItemDailyBudget | null } = {},
): EngineBarPower[] {
  const ids = new Set(opts.sheetIds ?? []);
  const names = new Set([...(opts.sheetNames ?? [])].map(n => n.toLowerCase()));
  const out: EngineBarPower[] = [];
  for (const p of powers) {
    if (ids.has(p.id) || names.has(p.name.toLowerCase())) continue;
    if (p.usage.kind === 'consumable' && (p.usesLeft ?? 1) <= 0) continue;
    const usageWord = powerUsageWord(p, opts.itemDailies);
    const clockLabel = p.granted ? p.grantedLabel ?? null : null;
    const tail = clockLabel ?? usageWord;
    out.push({
      id: p.id,
      name: p.name,
      label: `${p.name} · ${tail}`,
      usageWord,
      group: p.usage.kind === 'atWill' ? 'at-will'
        : p.usage.kind === 'encounter' ? 'encounter'
          : p.usage.kind === 'daily' || p.usage.kind === 'itemDaily' ? 'daily' : 'utility',
      action: p.action,
      kind: p.kind,
      keywords: [...(p.keywords ?? [])],
      usesLeft: p.usesLeft ?? null,
      consumeVerb: p.usage.kind === 'consumable' ? CONSUME_VERB[p.usage.consume ?? 'use'] ?? 'Use' : null,
      granted: p.granted === true,
      clockLabel,
      usable: p.usable,
      whyNot: p.whyNot ?? null,
      targetText: p.targets?.text ?? null,
      targetFilter: p.targets?.filter ?? null,
    });
  }
  return out;
}

/**
 * The consumable control: a consumable whose card acts on its user is a button on the hero card
 * ("Drink Potion of Healing (2 charges)"), and using it spends one charge through the ordinary power
 * path. A consumable that ATTACKS (an alchemical fire) needs a target, so it stays a card on the bar.
 */
export function consumableControls(powers: ViewPower[]): Array<{ id: string; label: string; hint: string }> {
  return engineBarPowers(powers)
    .filter(b => b.consumeVerb !== null && b.kind !== 'attack')
    .map(b => ({
      id: b.id,
      label: `${b.consumeVerb} ${b.name} (${b.usageWord})`,
      hint: `${b.action === 'none' ? 'No action' : `${b.action} action`} - spends one charge; ${b.usageWord} left.`,
    }));
}

// ── Administering a potion (0.8.307, 1K4AM2oxMO67L0ylrLUN) ──────

/** One creature the hero could tip a potion into, as the seat's view describes it. */
export interface PotionCandidate {
  id: string;
  name: string;
  side: string;
  kind?: string;
  wound?: string;
  /** Footprint distance in squares — 1 is adjacent, 0 is overlapping. */
  distance: number;
  /** The view's surge count, when it publishes one: a creature with none cannot drink a healing potion. */
  surges?: number | null;
  dying?: boolean;
}

/**
 * Who a hero can hand a potion to. RC's Manipulating Objects: ADMINISTER A POTION is a standard action and
 * "the creature must be adjacent to whoever is administering the potion and must be either helpless or
 * willing" — so an ally standing beside you, whether it is on its feet or bleeding out on the floor.
 *
 * (1K4AM2oxMO67L0ylrLUN): "is there a way to give my ally a potion?" There was not: the engine's
 * `DrinkPotion` has carried an optional `targetId` since Session A and no client had ever sent one.
 *
 * The ENGINE still rules on each one — a target with no surge left is refused by name — this only decides
 * whom the seat is offered.
 */
export function potionRecipients(me: { id: string; side: string }, rows: PotionCandidate[]): PotionCandidate[] {
  return rows.filter(r => r.id !== me.id
    && r.side === me.side
    && r.kind !== 'object'
    && r.wound !== 'dead'
    && r.distance <= 1);
}

/** The verb on the button, and the tooltip under it — the cost comes from the engine's own preview. */
export function givePotionButton(
  targets: PotionCandidate[],
  cost: 'standard' | 'move' | 'minor' | 'free',
  amount: number,
): { label: string; hint: string } {
  const one = targets.length === 1 ? targets[0] : null;
  const costWord = cost === 'free' ? 'No action while exploring' : `${cost[0].toUpperCase()}${cost.slice(1)} action`;
  const who = one ? one.name : 'someone next to you';
  const noSurge = one && one.surges === 0 ? ` ${one.name} has no healing surge left to spend.` : '';
  return {
    label: one ? `Give a potion to ${one.name}` : 'Give a potion…',
    hint: `${costWord}: ${who} drinks it — they spend a healing surge and regain ${amount} hp, and the potion comes off your belt.${noSurge}`,
  };
}

// ── Doors within reach ─────────────────────────────────────────────────────

/** The fields of the engine's `DoorDef` the actor panel reads. */
export interface DoorControlInput {
  id: string;
  state: 'open' | 'closed' | 'locked' | string;
  cells: Array<{ x: number; y: number }>;
  edge?: { a: { x: number; y: number }; b: { x: number; y: number } };
  /** 0.8.317 (generator v11): both leaves of a double door. */
  edges?: Array<{ a: { x: number; y: number }; b: { x: number; y: number } }>;
  lockDc?: number;
  forceDc?: number;
}

export interface DoorControl {
  kind: 'pickLock' | 'forceDoor' | 'openDoor' | 'closeDoor';
  label: string;
  doorId: string;
  command: 'PickLock' | 'ForceDoor' | 'OpenDoor' | 'CloseDoor';
  hint?: string;
}

/**
 * 0.8.317 (ZnnnCBkFOOjJwfbNAOUf / quf5LHPZo9uttOvfWkoI): the actor panel took the FIRST door in
 * reach and offered only its verbs. A generator-v10 delve can lay a one-square corridor between two doors —
 * standing in it, the open door the hero came through won and the locked one ahead had no Pick / Force button.
 * Every door in reach gets its own verbs now; with more than one, each label names which way the door lies.
 *
 * `inReach` is the engine's `doorInReach` (the caller passes it — nothing here reaches into the engine).
 */
export function doorControls(
  doors: ReadonlyArray<DoorControlInput>,
  me: { pos: { x: number; y: number }; sizeCells: number },
  inReach: (door: DoorControlInput) => boolean,
): DoorControl[] {
  const near = doors.filter(d => inReach(d));
  const many = near.length > 1;
  // Two doors on the same side of a Large hero read the same rough bearing ("north" twice): those take the
  // two-axis bearing, and any still alike are numbered, so no two labels ever read the same.
  const rough = near.map(d => doorBearing(d, me));
  const words = near.map((d, i) => rough.filter(w => w === rough[i]).length > 1 ? doorBearing(d, me, true) : rough[i]);
  const seen = new Map<string, number>();
  const where = (i: number): string => {
    if (!many) return '';
    const w = words[i];
    if (words.filter(x => x === w).length < 2) return ` (${w})`;
    const n = (seen.get(w) ?? 0) + 1;
    seen.set(w, n);
    return ` (${w} ${n})`;
  };
  const out: DoorControl[] = [];
  for (const [i, d] of near.entries()) {
    const at = where(i);
    // 0.8.317: a double door is ONE door — one set of buttons, named once as the pair it is.
    const what = (d.edges?.length ?? 0) > 1 ? 'double doors' : 'door';
    if (d.state === 'locked') {
      out.push({ kind: 'pickLock', label: `Pick the lock${at}`, doorId: d.id, command: 'PickLock', hint: `Thievery vs DC ${d.lockDc ?? 20}.` });
      out.push({ kind: 'forceDoor', label: `Force the ${what}${at}`, doorId: d.id, command: 'ForceDoor', hint: `Athletics vs DC ${d.forceDc ?? 20}.` });
    } else if (d.state === 'closed') {
      out.push({ kind: 'openDoor', label: `Open the ${what}${at}`, doorId: d.id, command: 'OpenDoor' });
    } else {
      out.push({ kind: 'closeDoor', label: `Close the ${what}${at}`, doorId: d.id, command: 'CloseDoor' });
    }
  }
  return out;
}

/** Which way a door lies from the hero, as a compass word (north = up the map). */
export function doorBearing(
  d: DoorControlInput,
  me: { pos: { x: number; y: number }; sizeCells: number },
  /** Both axes whenever both are off-centre ("north-west"), for telling apart two doors on one side. */
  precise = false,
): string {
  const leaves = d.edges?.length ? d.edges : d.edge ? [d.edge] : [];
  const pts = leaves.length ? leaves.flatMap(e => [e.a, e.b]) : d.cells;
  if (!pts.length) return 'the door';
  const cx = pts.reduce((s, p) => s + p.x + 0.5, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y + 0.5, 0) / pts.length;
  const mx = me.pos.x + me.sizeCells / 2;
  const my = me.pos.y + me.sizeCells / 2;
  const dx = cx - mx, dy = cy - my;
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return 'here';
  const ns = dy < -1e-9 ? 'north' : dy > 1e-9 ? 'south' : '';
  const ew = dx < -1e-9 ? 'west' : dx > 1e-9 ? 'east' : '';
  if (precise && ns && ew) return `${ns}-${ew}`;
  if (Math.abs(dy) >= 2 * Math.abs(dx)) return ns;
  if (Math.abs(dx) >= 2 * Math.abs(dy)) return ew;
  return `${ns}-${ew}`;
}

// -- The augment picker (Update 1, S4) ------------------------------------

/** Update 1 (S7): one owned creature's cards on the bar, headed by its name. */
export interface CompanionBarGroup {
  combatantId: string;
  name: string;
  /** How the view names this creature's ownership ('summon', 'beast', 'animal', 'familiar'). */
  kind: string;
  powers: EngineBarPower[];
}

/**
 * The groups the bar adds below the hero's own cards: every creature the seat OWNS that acts on the
 * seat's turn with the seat's actions (a summon, the ranger's beast, the sentinel's animal). A
 * summon's standard-action special command IS the "summon command" button — nothing here knows a
 * card, only that the view gave an own-side creature its powers with `usable` / `whyNot`. A creature
 * with no card of its own (a familiar) heads no group.
 */
export function companionBarGroups(
  view: Pick<PlayerView, 'combatants'>,
  meId: string,
): CompanionBarGroup[] {
  const out: CompanionBarGroup[] = [];
  for (const c of view.combatants) {
    if (c.ownerId !== meId || c.companion?.acts !== 'ownersTurn' || c.wound === 'dead') continue;
    const powers = engineBarPowers(c.powers ?? []);
    if (powers.length === 0) continue;
    out.push({ combatantId: c.id, name: c.name, kind: c.companion.kind, powers });
  }
  return out;
}

/** One tier the seat may pick: the base card is tier 0. */
export interface AugmentTierOption {
  cost: number;
  label: string;
  enabled: boolean;
  /** Why the tier is greyed (the pool cannot pay for it). */
  why: string | null;
  chosen: boolean;
  /** 0.8.330 (Battlemind aspects): the card whose stance grants this augmentation (`AttackOptions.augmentFrom`);
   *  absent on the card's own tiers. */
  from?: string;
}

export interface AugmentPickerModel {
  powerId: string;
  powerName: string;
  /** The pool the tiers spend from ('pp'). */
  pool: string;
  poolLabel: string;
  have: number;
  chosen: number;
  tiers: AugmentTierOption[];
}

/**
 * The tiers as the sheet lists them: 0 (the card as printed) and every printed cost, cheapest first.
 * A tier the pool cannot pay for is offered greyed with the reason, never hidden - a player who cannot
 * afford the 6-point tier still needs to see it is there.
 */
export function augmentPickerModel(
  power: ViewPower,
  pools: Record<string, number> | undefined,
  chosen = 0,
  /** 0.8.330: the granting card of the picked augmentation, when the pick is a stance's grant. */
  chosenFrom: string | null = null,
): AugmentPickerModel | null {
  if (!power.augments?.length) return null;
  const pool = ('pool' in power.usage ? power.usage.pool : undefined) ?? 'pp';
  const poolLabel = POOL_NAMES[pool] ?? pool.toUpperCase();
  const have = pools?.[pool] ?? 0;
  const costs = [...new Set([0, ...power.augments.filter(a => !a.from).map(a => a.cost)])].sort((a, b) => a - b);
  const tier = (cost: number, label: string, from?: string): AugmentTierOption => ({
    cost,
    label,
    enabled: cost <= have,
    why: cost <= have ? null : `costs ${cost} ${poolLabel}; you have ${have}`,
    chosen: cost === chosen && (from ?? null) === (cost === 0 ? null : chosenFrom),
    ...(from ? { from } : {}),
  });
  return {
    powerId: power.id,
    powerName: power.name,
    pool,
    poolLabel,
    have,
    chosen,
    // 0.8.330 (Battlemind aspects): a stance's grant is its own choice after the printed tiers, named by its card —
    // "Augment 1 (Aspect of Living Stone)" is the card as printed plus the aspect, never the card's own Augment 1.
    tiers: [
      ...costs.map(cost => tier(cost, cost === 0 ? 'As printed' : `Augment ${cost}`)),
      ...power.augments.filter(a => a.from).map(a => tier(a.cost, `Augment ${a.cost} (${a.from})`, a.from)),
    ],
  };
}

/** 0.8.331: the basic attack's weapon row in the Targets panel. */
export interface WeaponPickerModel {
  /** The weapon the attack will use, as the panel names it ("with Dagger"). */
  label: string;
  /** Both hands, when each can make it; empty = nothing to pick. */
  choices: Array<{ hand: 'main' | 'offHand'; name: string; chosen: boolean }>;
}

/** 0.8.331 (5q7iSrscb83CUyYVhOXR #15 — "not sure how to designate which weapon i'm using (crossbow/dagger setup
 *  for RBAs)"): the engine names the weapon a hero's basic attack is made with (`weapon`) and both hands when each can
 *  make it (`weaponChoices`); the seat's pick (`chosenHand`) goes out as `AttackOptions.weapon`. Null for any other card. */
export function weaponPickerModel(power: ViewPower, chosenHand: 'main' | 'offHand' | null): WeaponPickerModel | null {
  if (!power.weapon) return null;
  // The hand decides, never the name: two daggers (or two short swords) share one, and both buttons read as pressed.
  const listed = power.weaponChoices ?? [];
  const bound = chosenHand ?? power.weaponHand ?? listed.find(c => c.name === power.weapon)?.hand ?? null;
  const choices = listed.map(c => ({ ...c, chosen: c.hand === bound }));
  const picked = choices.find(c => c.chosen)?.name ?? power.weapon;
  return { label: `with ${picked}`, choices };
}

// ── Action banner (declare beats, decisions, result flashes) ──────────────

export interface BannerOption {
  key: string;
  label: string;
  primary?: boolean;
  hint?: string;
  /** The label is a sentence the CARD prints, not a word the UI chose (GAP-7's
   *  either/or branches: "you can either slide the target …"). It wraps onto as
   *  many lines as it needs; it is never shortened, because a branch the player
   *  cannot read whole is a branch they cannot choose. */
  wrap?: boolean;
}

/**
 * U-FLOW (the 0.8.309 residual — "two swings split by a reroll window show as two flashes"): one attack, one flash.
 * A result flash is keyed by its attack (`res-<attackId>`); the feed holds an attack open across a window since
 * 0.8.317, but when a second result for the same attack still reaches the queue (a lease hand-over flushing what
 * was held, the reroll window D-REROLL reworks) it joins the flash already waiting or showing instead of flashing
 * again. Returns the merged beat, or null when the two are not the same attack's results.
 */
export function mergeResultBeats(a: BannerBeat, b: BannerBeat): BannerBeat | null {
  if (a.kind !== 'result' || b.kind !== 'result' || a.id !== b.id) return null;
  const rank = (t: string): number => (t === 'crit' ? 3 : t === 'good' || t === 'bad' || t === 'hit' ? 2 : t === 'neutral' ? 1 : 0);
  const rolls = [...(a.rolls ?? []), ...(b.rolls ?? [])];
  return {
    ...a,
    sub: b.sub ?? a.sub,
    tone: rank(b.tone) > rank(a.tone) ? b.tone : a.tone,
    holdMs: Math.max(a.holdMs, b.holdMs),
    ...(rolls.length ? { rolls } : {}),
  };
}

/** U-FLOW (iVg9UzWNZlzKN0uEwGWS #4 — "Shadow Step creates a pop up that blocks the map … a tight time limit"): the
 *  windows answered by a TAP on the map. Their banner must leave the board free. */
export const MAP_PICK_DECISIONS: ReadonlySet<Decision['kind']> = new Set<Decision['kind']>(['moveDestination', 'forcedMoveDestination', 'areaAnchor', 'chooseTarget']);
/** D-RUNS's `mapPickBanner` (the squares) plus a creature pick — the same rule, one list. */
function answeredOnMap(kind: Decision['kind']): boolean {
  return mapPickBanner(kind) || MAP_PICK_DECISIONS.has(kind);
}

/**
 * U-FLOW: the general rule for a pick or choice on the banner — a window answered on the map, or a long option list
 * (the banner stacks it: six squares and Engine picks, "Charge which enemy?", Ready's triggers), docks beside the map
 * on a desktop (the CSS puts it in the map's top-right corner) instead of sitting over the middle of the board under
 * the decision clock. A phone already keeps the banner in a bounded bottom band (ProvingActionBanner's phone CSS).
 * A plain two-button confirm and the result flashes stay where they were.
 */
export function bannerDocks(beat: BannerBeat | null | undefined, stacked: boolean): boolean {
  if (!beat) return false;
  if (beat.kind === 'decision') return stacked || answeredOnMap(beat.decision.kind);
  if (beat.kind === 'confirm') return stacked;
  return false;
}

export type BannerBeat =
  | {
    kind: 'declare';
    id: string;
    title: string;
    sub: string | null;
    /** The playbook's rationale line (hand-authored, never generated). */
    intent: string | null;
    holdMs: number;
  }
  | {
    kind: 'decision';
    id: string;
    decision: Decision;
    title: string;
    sub: string | null;
    options: BannerOption[];
    /** The two-stage roll reveal (Update 1, Phase 1): the die the banner shows — natural, bonus, total, the
     *  defense it is against, and what it means so far ("misses as it stands", "hit for 14"). */
    roll?: { natural: number; bonus: number; total: number; vs: string; verdict: string } | null;
    /** Wall-clock deadline (ms epoch) or null while held / no deadline. */
    deadlineAt: number | null;
    deadlineMs: number | null;
    held: boolean;
    canHold: boolean;
  }
  | {
    kind: 'result';
    id: string;
    title: string;
    sub: string | null;
    tone: 'hit' | 'miss' | 'crit' | 'good' | 'bad' | 'neutral';
    /** The swing was the PARTY's. Green reads as good news and red as bad only if the
     *  banner knows whose attack it was (cJ1ROyht1CSkeFJl4pOY). */
    byParty?: boolean;
    holdMs: number;
    /** The attack rolls behind this result, one per target, each with the
     *  named terms the engine used. The flash shows the totals; the reader
     *  opens one to see what the number was made of. Absent when the event
     *  carried no terms (an automatic hit, an effect with no roll). */
    rolls?: Array<{
      target: string;
      targetId: string;
      natural: number;
      total: number;
      vs: string;
      defenceValue: number | null;
      /** This SWING's verdict. One row per resolution, so a two-attack card says
       *  hit or miss per roll instead of one summary over both
       *  (cJ1ROyht1CSkeFJl4pOY / 8G95fyWI83Fpfxx2OvNQ). */
      outcome: 'hit' | 'crit' | 'miss';
      /** Damage this swing landed, once every rider on it has been paid; null until
       *  something is. The type is the type of ALL of it, or nothing. */
      damage: number | null;
      /** The payments that made up `damage`, so the row can read "7 + 9 = 16". */
      damageParts: number[];
      /** 0.8.323: what each payment after the swing's own was (a rider's name), or null — see `damagePartsText`. */
      damageLabels?: Array<string | null>;
      damageType: string | null;
      /** ' ✝' when the swing dropped the target, ' (bloodied)' when it crossed. */
      fate: string;
      data: StatBreakdownData;
    }>;
  }
  | {
    kind: 'confirm';
    id: string;
    title: string;
    sub: string | null;
    options: BannerOption[];
  };

// ── The inline feed's attack results ──────────────────────────────────────

/** One SWING of an attack, as the result flash shows it. */
export interface FeedRoll {
  target: string;
  targetId: string;
  natural: number;
  total: number;
  vs: string;
  defenceValue: number | null;
  outcome: 'hit' | 'crit' | 'miss';
  /** Damage this swing landed once every rider on it is paid; null until one is. */
  damage: number | null;
  /** Each payment that made up `damage`, in the order the engine applied them, so the
   *  banner can show "7 + 9 = 16" instead of a bare total (8G95fyWI83Fpfxx2OvNQ). */
  damageParts: number[];
  /** 0.8.323 (kwyWAabTjX4exMs1g7E9): the engine's label on each payment, parallel to `damageParts` —
   *  a rider paid on its own (Hunter's Quarry, a feature's extra damage) names itself in the line, so
   *  "7 + 3 + 3 = 13" reads "7 + 3 Hunter's Quarry + 3 Hunter's Quarry = 13" and says what the arithmetic is. */
  damageLabels: Array<string | null>;
  /** The type of ALL of this row's damage, or null when it is mixed or untyped. */
  damageType: string | null;
  /** ' ✝' when the swing dropped the target, ' (bloodied)' when it crossed. */
  fate: string;
  data: StatBreakdownData;
}

/** One attack (or one non-attack cause) gathered from a batch of engine events. */
export interface FeedResult {
  title: string;
  lines: string[];
  hit: boolean;
  crit: boolean;
  /** The attacker is on the party's side — the flash tones green rather than red. */
  byParty: boolean;
  rolls: FeedRoll[];
  /** Damage that arrived before a swing existed to carry it. A rider, a lifesteal tick
   *  and a self-damage drawback all land BEFORE the `AttackResolved` that would carry
   *  them, and the feed used to drop every one of them (f50b6FAzLoPcBgOxRjCN). */
  pending: Array<{ targetId: string; amount: number; type: string | null; fate: string; label?: string | null }>;
}

export function newFeedResult(title: string): FeedResult {
  return { title, lines: [], hit: false, crit: false, byParty: false, rolls: [], pending: [] };
}

/**
 * Add one payment to a roll row. The row's damage TYPE is the type of ALL of it or
 * nothing: a 3-point necrotic rider must not put its name on the 24 points it rode
 * along with (f50b6FAzLoPcBgOxRjCN).
 */
export function payRow(
  row: FeedRoll, amount: number, type: string | null, fate: string, label: string | null = null, rolls?: DamageRollPart[] | null,
): void {
  if (row.damage == null) { row.damage = amount; row.damageType = type; }
  else { row.damage += amount; if (row.damageType !== type) row.damageType = null; }
  // 0.8.348: a payment that is exactly the attack's announced rolls since the last payment (the card's damage and the
  // riders folded into it) is shown as those rolls, in the order they were rolled — so a swing's folded total and its
  // rider lines are one account. Anything else (resistance, halving, one roll for an area) keeps the payment whole:
  // never a part that did not land. The rolls are spent either way.
  // 0.8.351 (O-FLOW-UX, the P-PRINT item 9 gap): an AREA attack rolls its damage once for every target, and the first
  // target paid spent the rolls — every other row kept a bare total. The spent rolls are kept for the attack's other
  // targets (`AREA_ROLLS`): the engine announces the area's roll once, before the first target's payment, and a rider a
  // later target earns (Hunter's Quarry) right before ITS payment. So a target not yet paid reads the area's roll plus
  // whatever was announced since; a target already paid (a second swing at it) reads only its own new rolls.
  const fresh = rolls ? rolls.splice(0, rolls.length) : [];
  let used: DamageRollPart[] | null = null;
  if (fresh.length > 1 && fresh.every(p => p.amount >= 0) && fresh.reduce((t, p) => t + p.amount, 0) === amount) used = fresh;
  if (!used && rolls) {
    const shared = AREA_ROLLS.get(rolls);
    if (shared && !shared.payees.has(row.targetId)) used = rollPartsFor([...shared.parts, ...fresh], amount);
  }
  if (!used && fresh.length > 1) used = rollPartsFor(fresh, amount);
  if (rolls) {
    const shared = AREA_ROLLS.get(rolls);
    if (!shared) AREA_ROLLS.set(rolls, { parts: [...fresh], payees: new Set([row.targetId]) });
    else shared.payees.add(row.targetId);
  }
  if (used && used.length > 1) {
    for (const p of used) { row.damageParts.push(p.amount); (row.damageLabels ??= []).push(p.label ?? label); }
  } else {
    row.damageParts.push(amount);
    (row.damageLabels ??= []).push(label);
  }
  if (fate) row.fate = fate;
}

/**
 * 0.8.348 (the second half of kwyWAabTjX4exMs1g7E9 — "rider lines vs folded totals differ between swings"):
 * the engine pays a swing's riders INSIDE its one `DamageApplied` (Two-Fanged Strike + Hunter's Quarry: one 9), announcing
 * each roll first (`RollMade` kind 'damage': the card's 5, then "Hunter's Quarry damage" 4). The swing that earned the
 * quarry read a bare "9" beside the other's "5", and the session log's rider line was the only place the 4 was named.
 * Each announced roll waits on the attack (`provingSeenAttacks`) until the payment it is part of (`payRow`).
 */
export interface DamageRollPart { amount: number; label: string | null }
export function noteDamageRoll(attack: { rolls?: DamageRollPart[] } | null | undefined, amount: number, label: string | null): void {
  if (!attack || !Number.isFinite(amount)) return;
  (attack.rolls ??= []).push({ amount, label });
}
/** 0.8.351 (O-FLOW-UX): the rolls a payment already spent, kept for the same attack's other targets (an area attack). */
const AREA_ROLLS = new WeakMap<DamageRollPart[], { parts: DamageRollPart[]; payees: Set<string> }>();

/**
 * 0.8.323 (kwyWAabTjX4exMs1g7E9): the arithmetic of a swing paid in several parts, each part named when the
 * engine named it — "7 + 3 Hunter's Quarry = 10". One payment prints nothing here (the total stands alone), and a part
 * whose label repeats the swing's own power name prints bare. The reporter read "18" beside "7 + 3 + 3 = 13" and could
 * not tell what the threes were; the names are the answer, not a different shape of line.
 */
export function damagePartsText(parts: number[], labels?: Array<string | null>, powerName?: string | null): string {
  if (parts.length < 2) return '';
  const own = (powerName ?? '').trim().toLowerCase();
  return parts.map((n, i) => {
    // 0.8.348: a roll's label carries the word "damage" ("Hunter's Quarry damage", "Two-Fanged Strike damage") — the
    // line says "dmg" once at its end, and the card's own roll stays bare like the card's own payment.
    const l = (labels?.[i] ?? '').trim().replace(/\s+damage$/i, '');
    const named = l && l.toLowerCase() !== own;
    return named ? `${n} ${l}` : String(n);
  }).join(' + ');
}

/**
 * The row a payment belongs to: the first swing at this creature that has not been paid
 * yet, else the last one. Twin Strike's two hits on one target both matched the old
 * `lines.findIndex(startsWith(name))`, so the second swing's damage was written over the
 * first and the hit that finished the room showed nothing of its own
 * (OqyqL5Df6erPDxmD7xON). A miss is never a payee.
 */
export function rowForDamage(r: FeedResult, targetId: string): FeedRoll | null {
  const rows = r.rolls.filter(x => x.targetId === targetId && x.outcome !== 'miss');
  return rows.find(x => x.damage == null) ?? rows[rows.length - 1] ?? null;
}

/** Rewrite one swing's summary line from the row it belongs to. */
export function relineRoll(r: FeedResult, row: FeedRoll): void {
  const i = r.rolls.indexOf(row);
  if (i < 0 || i >= r.lines.length) return;
  const verdict = row.outcome === 'crit' ? 'CRIT' : row.outcome === 'hit' ? 'HIT' : 'MISS';
  // 0.8.323: each part named where the engine named it (the power's own name stays implicit).
  const text = damagePartsText(row.damageParts, row.damageLabels, r.title.split(' — ').slice(1).join(' — '));
  const parts = text ? `${text} = ` : '';
  const dmg = row.damage != null ? ` — ${parts}${row.damage}${row.damageType ? ` ${row.damageType}` : ''} dmg${row.fate}` : '';
  r.lines[i] = `${row.target}: ${verdict}${dmg}`;
}

/**
 * The result flash's sub-line (0.8.317, seen in a browser for the first time): a result that carries its roll
 * rows printed every row's verdict and damage TWICE — once in the sub-line ("Goblin Cutter: HIT — 7 + 9 = 16 dmg
 * · Goblin Cutter: MISS") and again in the rows under it — and on a phone the repeat took two of the band's
 * lines. `lines[i]` is `rolls[i]`'s summary (the AttackResolved arm pushes both together), so the sub keeps only
 * what no row shows: a loose damage line with no swing to ride. A result with no rows keeps every line.
 */
export function resultSubLine(r: Pick<FeedResult, 'lines' | 'rolls'>): string | null {
  const extra = r.rolls.length ? r.lines.slice(r.rolls.length) : r.lines;
  return extra.length ? extra.join('  ·  ') : null;
}

// ── Attacks that span batches (0.8.317, the 0.8.309 residual) ─────────────────

/**
 * Follow the engine's pause markers: an attack that stops on a window (a reroll, an interrupt, a flurry offer)
 * emits `AttackPaused`, and `AttackResumed` when it goes on. A turn starting or the encounter ending closes
 * everything — no attack stays paused across a turn — so a seat that missed a batch cannot hold a result forever.
 */
export function noteAttackPause(open: Set<string>, b: { type: string; attackId?: string }): void {
  if (b.type === 'AttackPaused' && b.attackId) open.add(b.attackId);
  else if (b.type === 'AttackResumed' && b.attackId) open.delete(b.attackId);
  else if (b.type === 'TurnStarted' || b.type === 'EncounterEnded') open.clear();
}

/**
 * Where each result stands in the feed's order (engine `seq`s): an attack at its first RESOLVED swing, anything
 * else where it first appeared — the same place the log gives it (logEntries.ts `attackAnchors`). Kept across
 * batches while a result is held.
 */
export interface FeedOrder {
  anchors: Map<string, number>;
  /** Attacks whose anchor is a resolved swing (an open one of these holds back what came after it). */
  resolved: Set<string>;
}

export function newFeedOrder(): FeedOrder {
  return { anchors: new Map(), resolved: new Set() };
}

/**
 * After one event has been gathered: stamp its `seq` on any result it created (the keys past `sizeBefore`, a
 * Map keeping insertion order), and move an attack's anchor to its first resolved swing.
 */
export function noteFeedOrder(
  order: FeedOrder, results: Map<string, FeedResult>, sizeBefore: number, b: { type: string; attackId?: string }, seq: number,
): void {
  if (results.size > sizeBefore) {
    let i = 0;
    for (const k of results.keys()) { if (i++ >= sizeBefore && !order.anchors.has(k)) order.anchors.set(k, seq); }
  }
  if (b.type === 'AttackResolved' && b.attackId && !order.resolved.has(b.attackId)) {
    order.anchors.set(b.attackId, seq);
    order.resolved.add(b.attackId);
  }
}

/** A result that has flashed no longer needs its place. */
export function forgetFeedOrder(order: FeedOrder, key: string): void {
  order.anchors.delete(key);
  order.resolved.delete(key);
}

/** A beat that ANSWERS the fight (a room falling, a hero dropping) and the `seq` of the event it answers. */
export interface AfterBeat { beat: BannerBeat; seq: number }

/**
 * The end of a batch, in the order things happened: which results and answering beats flash now, which wait.
 *
 * An attack still paused on a window that has already RESOLVED a swing holds back everything after that swing:
 * its one flash will stand there, so "You are dying!" from the swing that dropped the hero, or another attack's
 * result, must not flash ahead of it (0.8.317 review). An open attack that has resolved nothing yet holds back
 * nothing — the interrupt that answers it resolves first, and flashes first. Everything else flashes in `seq`
 * order: results and answering beats interleave, so a room's fall still follows the swing that felled it.
 */
export function planFeedFlashes(
  settled: { flash: Array<[string, FeedResult]>; hold: Map<string, FeedResult> },
  after: AfterBeat[],
  order: FeedOrder,
): { now: Array<{ key: string; result?: FeedResult; beat?: BannerBeat }>; waitResults: Map<string, FeedResult>; waitAfter: AfterBeat[] } {
  let cut = Infinity;
  for (const key of settled.hold.keys()) {
    if (!order.resolved.has(key)) continue;
    const at = order.anchors.get(key);
    if (at != null && at < cut) cut = at;
  }
  const items = [
    ...settled.flash.map(([key, result], i) => ({ key, result, seq: order.anchors.get(key) ?? Infinity, i })),
    ...after.map((a, i) => ({ key: a.beat.id, beat: a.beat, seq: a.seq, i: settled.flash.length + i })),
  ];
  const waits = (seq: number): boolean => Number.isFinite(cut) && seq >= cut;
  const now = items.filter(x => !waits(x.seq)).sort((a, b) => (a.seq - b.seq) || (a.i - b.i))
    .map(x => ('result' in x ? { key: x.key, result: x.result } : { key: x.key, beat: x.beat }));
  const waitResults = new Map<string, FeedResult>();
  const waitAfter: AfterBeat[] = [];
  for (const x of items) {
    if (!waits(x.seq)) continue;
    if ('result' in x) waitResults.set(x.key, x.result);
    else waitAfter.push({ beat: x.beat, seq: x.seq });
  }
  return { now, waitResults, waitAfter };
}

/**
 * The end of a batch: which results flash now and which wait for their attack to finish.
 *
 * The flash was built once per applied batch, so a two-swing card split by a reroll window flashed twice, one
 * swing each, and a flurry's damage (offered in a window after the hit) came as a flash of its own with no roll
 * to pay. An attack still paused is HELD — its pending damage too, since the swing that pays it may be in the
 * next batch — and the caller seeds the next batch's gathering with it, so it flashes once, whole.
 *
 * A finished attack's damage that no swing ever paid (the attacker's own rider drawback, splash on a creature it
 * never resolved against) gets a line of its own rather than being dropped (f50b6FAzLoPcBgOxRjCN).
 */
export function settleFeedResults(
  results: Map<string, FeedResult>, open: Set<string>, nameOf: (id: string) => string,
): { flash: Array<[string, FeedResult]>; hold: Map<string, FeedResult> } {
  const flash: Array<[string, FeedResult]> = [];
  const hold = new Map<string, FeedResult>();
  for (const [id, r] of results) {
    if (open.has(id)) { hold.set(id, r); continue; }
    for (const p of r.pending) {
      r.lines.push(`${p.amount}${p.type ? ` ${p.type}` : ''} damage to ${nameOf(p.targetId)}${p.fate}`);
    }
    r.pending = [];
    flash.push([id, r]);
  }
  return { flash, hold };
}

/**
 * 0.8.371: the word a damage line ends on. A hero or an ally falling to 0 hit points or fewer is dying, not
 * "bloodied": the engine's `bloodied` flag is true for any total at or under half, so a drop to below 0 (and a
 * further hit on a hero already dying) read "(bloodied)". `onPartySide` is whether the target is on this seat's
 * side: only then is `hpAfter` the real total (another side's is withheld, and -1 is the withheld marker).
 */
export function damageFate(
  b: { killed?: boolean; dropped?: boolean; bloodied?: boolean; hpAfter?: number },
  onPartySide: boolean,
): string {
  if (b.killed) return ' ✝';
  if (b.dropped || (onPartySide && typeof b.hpAfter === 'number' && b.hpAfter <= 0)) return ' (dying)';
  return b.bloodied ? ' (bloodied)' : '';
}

/** A box on the screen, in page pixels. */
export interface ScreenBox { left: number; top: number; right: number; bottom: number }

/**
 * 0.8.371: where the action banner goes so that it covers none of the panels on the map. Its stylesheet centres it
 * near the map's foot; on a map narrower than about 950 px (1440x900 with the Powers and Initiative panels open, and
 * any 1280 wide screen) that put it over the Your hero card's action row, and the Minor chip of a hero acting at 0
 * hit points or fewer could not be seen.
 *
 * `panels` are the boxes to keep clear of (the hero card, the room card, the Targets panel); only those that reach
 * the banner's height count. When one of them is under the banner, the banner moves into the free stretch of the
 * map's width beside them, as near the map's middle as that stretch allows, narrowed to fit (its text wraps). Returns
 * its left edge (from the map's left) and width, or null to leave it where the stylesheet puts it: nothing is under
 * it, or no stretch is `minWidth` wide.
 */
export function bannerClearOfPanels(
  banner: ScreenBox, panels: Array<ScreenBox | null>, map: ScreenBox, opts: { gap?: number; minWidth?: number } = {},
): { left: number; width: number } | null {
  const gap = opts.gap ?? 12;
  const minWidth = opts.minWidth ?? 240;
  const inBand = panels.filter((p): p is ScreenBox => !!p && p.right > p.left && p.bottom > p.top && p.top < banner.bottom && p.bottom > banner.top);
  if (!inBand.some(p => p.left < banner.right && p.right > banner.left)) return null;
  let spans: Array<[number, number]> = [[map.left + gap, map.right - gap]];
  for (const p of inBand) {
    const cutFrom = p.left - gap, cutTo = p.right + gap;
    spans = spans.flatMap(([a, z]): Array<[number, number]> => {
      if (cutTo <= a || cutFrom >= z) return [[a, z]];
      return [[a, Math.min(z, cutFrom)], [Math.max(a, cutTo), z]].filter(([x, y]) => y - x > 0) as Array<[number, number]>;
    });
  }
  const want = banner.right - banner.left;
  const middle = (map.left + map.right) / 2;
  const fits = spans.filter(([a, z]) => z - a >= want);
  // A stretch the banner fits whole, nearest the middle; else the widest one, if it is wide enough to read.
  const near = ([a, z]: [number, number]) => Math.abs(Math.min(Math.max(middle, a + want / 2), z - want / 2) - middle);
  const span = fits.length ? fits.sort((x, y) => near(x) - near(y))[0]
    : spans.sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0];
  if (!span || span[1] - span[0] < minWidth) return null;
  const width = Math.min(want, span[1] - span[0]);
  const left = Math.min(Math.max(middle - width / 2, span[0]), span[1] - width);
  return { left: Math.round(left - map.left), width: Math.round(width) };
}

// ── Run HUD (phase, room progress, rests, result) ─────────────────────────

/**
 * Owner's call (the maintainer, 2026-09-12, hotfix/hide-coverage-20260912): players found both the HUD's
 * "Sheet: N automated · N controls · N no play effect · N noted · see the Log" line and the public
 * /proving-grounds/coverage page confusing, so both are hidden for now. Nothing behind them moved — the
 * `sheetParts`/`sheetLine` computeds in ProvingRunHud.vue, the Log entries, the published residual data
 * and the audit scripts are all untouched — this is the one flag that turns the line and the route (see
 * router/index.ts, which imports this same flag) back on.
 */
export const SHOW_SHEET_COVERAGE_LINE = false;

export interface RunHudChallenge {
  name: string;
  flavor: string;
  skills: string[];
  dc: number;
  xp: number;
  successes: number;
  failures: number;
  /** skill → my modifier. */
  mods: Record<string, number>;
  done: 'success' | 'failed' | null;
}

export interface RunHudModel {
  state: 'lobby' | 'active' | 'complete' | 'wiped';
  phase: EncounterPhase | null;
  round: number;
  tierLabel: string;
  level: number;
  mode: 'practice' | 'gauntlet';
  weekId: string | null;
  isHost: boolean;
  inviteCode: string | null;
  memberCount: number;
  seatedCount: number;
  startReady: boolean;
  starting: boolean;
  /** Combat rooms cleared so far (0–3). */
  roomsCleared: number;
  /** 1-based number of the room the party is on (cleared + 1, capped at 3). */
  currentRoom: number;
  /** 0.8.353 (lane O-GEN2): the delve's main rooms (3); the last is the boss room — clearing it wins the delve. */
  roomTotal?: number;
  /** 0.8.353: the boss room has fallen — the run explores on until the host presses Finish the delve. */
  finaleWon?: boolean;
  /** 0.8.353 (07AClHb0syD0X1sHfv6l): the done card's partial-clear note — the main rooms never fought, the side chamber
   *  counted apart. Null on a full clear, a fall, or before the run ends. */
  partialLine?: string | null;
  /** 0.8.353 (lane O-GEN3; GoPke1AXj3i6Sx4in7qG): a room joined the fight on now (a patrol that saw the party, or was seen,
   *  brings its whole room) — who came and what the fight is worth against what was planned. Null otherwise. */
  joinedLine?: string | null;
  /** 0.8.353 (lane O-GEN3): the run summary's difficulty lines — per room fought, the XP planned against the XP that
   *  fought ("Room 1: 450 XP planned, 875 XP fought (a patrol from the hall joined …)"). */
  difficulty?: string[];
  restsRemaining: number;
  /** Of those, how many can still actually be TAKEN: a rest happens in a break
   *  between rooms, and the delve ends when the last room is credited, so a rest
   *  carried into the final room is a number with nowhere to spend it
   *  (aghgnNITqPLIfxtZXDOt — "I didn't see an opportunity to rest after the 3rd
   *  fight (it said I had 1 rest left)"). */
  restsUsable: number;
  /** A short rest is legal now (out of combat, rests left, not used this break). */
  canRest: boolean;
  /** Foes still standing in the room the party is fighting / heading for. */
  foesLeft: number;
  foesUnseen: number;
  /** Who is acting (a monster or companion) — null on a player's turn. */
  actingName: string | null;
  myTurn: boolean;
  /** 0.8.317 (round 2): another of this seat's heroes holds the turn (the picked one waits) — its name. */
  turnHeroName?: string | null;
  challenge: RunHudChallenge | null;
  wardAlive: boolean;
  /** 0.8.348 (G-GEN): the run's optional objective room (v12+), and whether a party member has reached it. */
  objective?: {
    line: string; name: string; reached: boolean; reachedBy: string | null;
    /** 0.8.351 (v13, lane O-GEN): an objective the party uses — whether it has been, by whom, what was inside, its points. */
    usable?: boolean; used?: boolean; usedBy?: string | null; treasure?: string[]; points?: number;
    /** 0.8.353 (lane O-GEN2): the minor-quest XP it pays when used. */
    xp?: number;
  } | null;
  loot: string[];
  result: ProvingResultSummary | null;
  submitting: boolean;
  submitState: 'idle' | 'accepted' | 'failed';
  /** One-line coaching hint for the moment (first room, cleared, etc.). */
  hint: string | null;
  /** S10 (D6): the table's connection as this client sees it — 'live', 'reconnecting' (a listener died and is
   *  being re-created), 'offline' (the view is served from cache: what is shown may be stale), or, on the host,
   *  'publishFailing' (its writes are not landing; the party sees an old table). The HUD banners anything but live. */
  connection: 'live' | 'reconnecting' | 'offline' | 'publishFailing';
  /** Companions and their state, for the party line. */
  companions: Array<{ name: string; wound: 'healthy' | 'bloodied' | 'down' | 'dead' }>;
  /** 0.8.354 (riuKjlpJ #2): how many squares back the companions follow while exploring — present only for the
   *  host with a companion along (the card then offers the control). */
  followGap?: number;
  /** What the delve does with the seated sheets, by verdict (Update 1, the
   *  verdict surface): the Log carries the list, this is the headline. */
  sheet: { automated: number; manual: number; noPlayEffect: number; noted: number } | null;
  /** S12: which leaderboard a GAUNTLET run will land on, read off the seated clones before Start the same way
   *  the server reads it at submit — 'official' when every sheet is official and no pack is stamped, else
   *  'homebrew' with one reason per seat. Null for a practice run (nothing lands anywhere). */
  board: { legality: 'official' | 'homebrew'; reasons: string[] } | null;
}

/**
 * Breaks left in which a short rest could still be taken (aghgnNITqPLIfxtZXDOt).
 *
 * A short rest is a between-rooms thing: any room clear opens a break, and the break
 * stays open until the next fight starts. The delve ENDS the moment the last room is
 * credited (`delveComplete` → EndEncounter in useDelveRun, and `shouldRest` in
 * hostLoop.ts refuses for the same reason with `roomsLeft <= 0`), so no break follows
 * the final room — which is what the reporter went looking for.
 */
export function restBreaksLeft(
  roomsCleared: number, roomTotal: number,
  /** The delve's side chamber, when it has one. Clearing it opens a break of its own —
   *  which is the third break an Adventurer delve needs for its third rest to be
   *  spendable, and the reason this count is not `roomTotal - 1`. */
  side: { exists: boolean; cleared: boolean } | null = null,
): number {
  if (roomTotal <= 0 || roomsCleared >= roomTotal) return 0;
  const standingInOne = roomsCleared >= 1 || !!side?.cleared ? 1 : 0;
  const sideStillToFall = side?.exists && !side.cleared ? 1 : 0;
  return Math.max(0, (roomTotal - 1) - roomsCleared) + standingInOne + sideStillToFall;
}

/** Of the rests still on the sheet, how many have a break left to be spent in. */
export function restsUsableFor(
  roomsCleared: number, roomTotal: number, restsRemaining: number,
  side: { exists: boolean; cleared: boolean } | null = null,
): number {
  return Math.max(0, Math.min(restsRemaining, restBreaksLeft(roomsCleared, roomTotal, side)));
}

/** One sentence for where a short rest happens, said the same way everywhere it is said.
 *  A side chamber is a fight like any other and its clear opens a break too — which is
 *  what makes three breaks (and so all three Adventurer rests) reachable in a delve that
 *  has one. */
export const BREAK_RULE = 'a rest is taken in the break after a room falls — a side chamber counts';

export interface RestChip {
  text: string;
  /** Nothing spendable left — the chip reads as dim. */
  spent: boolean;
  title: string;
}

/**
 * The HUD's rest chip. It counts what the party can still SPEND, not what its sheet
 * still carries: "1 rest left" was shown all the way through the final room, where no
 * break follows, and the reporter hunted for an offer that never existed.
 */
export function restChipFor(m: { restsRemaining: number; restsUsable: number }): RestChip {
  const held = Math.max(0, m.restsRemaining);
  const usable = Math.max(0, Math.min(m.restsUsable, held));
  const plural = (n: number): string => `${n} rest${n === 1 ? '' : 's'}`;
  if (usable <= 0) {
    return {
      text: held > 0 ? 'no rest left to take' : 'no rests left',
      spent: true,
      title: held > 0
        ? `${plural(held)} unspent, and no break left to spend ${held === 1 ? 'it' : 'them'} in: ${BREAK_RULE}, and the delve ends when the last room falls.`
        : 'Every short rest this delve allows has been spent.',
    };
  }
  return {
    text: `${plural(usable)} left`,
    spent: false,
    title: usable < held
      ? `${plural(held)} unspent, but only ${usable} break${usable === 1 ? '' : 's'} left to spend ${usable === 1 ? 'one' : 'them'} in — ${BREAK_RULE}, and the delve ends when the last room falls.`
      : `${BREAK_RULE[0].toUpperCase()}${BREAK_RULE.slice(1)}: encounter powers return and you may spend healing surges.`,
  };
}

// ── The attack flow (Update 1, S9 / Phase 9: C1, C3) ──────────────────────

/** An area that is PLACED on the map rather than picked target by target: a blast, an area burst, a wall,
 *  a close burst wider than 1 (a burst 1 is "everyone next to me" — the engine gathers them). */
export function needsTemplate(area: AreaSpec | undefined | null): boolean {
  return !!area && (area.kind === 'closeBlast' || area.kind === 'areaBurst' || area.kind === 'wall' || (area.kind === 'closeBurst' && area.size > 1));
}

export interface PowerButton {
  /** The verb on the card: what pressing it does NEXT. */
  label: 'Choose targets' | 'Use' | 'Place template' | 'Place' | 'Used' | 'On the banner' | 'Not on the sheet' | 'Charge';
  enabled: boolean;
  hint: string;
  /** 0.8.353 (T-ATWILL): a disabled card's reason, said on the card itself (a phone has no hover title) and naming the
   *  gate — no action left, a condition, spent, not your turn. Null while the card is usable, and on a banner card
   *  (it is not refused, it waits for its trigger). */
  refusal?: string | null;
  /** 0.8.353 (T-ATWILL): a usable augmentable card whose pool is empty — "0 PP: as printed (augment 0) only". */
  poolNote?: string | null;
}

/** 0.8.317 (Rhino Strike — tracker ei1pepxu7RotLWCHK53X): what a card printed as the attack of a charge
 *  (`ViewPower.chargeOnly`) says it does when pressed — it arms the charge with itself. */
export function chargeCardHint(name: string): string {
  return `${name} is the attack of a charge: press it, then drag at least 2 squares, every square closer, to a square next to an enemy. The charge swings ${name} at +1. Press it again (or Esc) to walk instead.`;
}

/**
 * 0.8.317: pressing a charge-only card. It arms the charge with the card (the next drag is the charge, and it
 * swings that card); pressed again while the charge it armed is still waiting, it disarms — the Charge verb's own
 * toggle (a user's "Is it possible to cancel a charge?"). Armed from the plain Charge verb or from another card,
 * a press re-arms with this card.
 */
export function chargeCardPress(armed: boolean, armedCardId: string | null, cardId: string): 'arm' | 'disarm' {
  return armed && armedCardId === cardId ? 'disarm' : 'arm';
}

/**
 * The one flow's verbs (Phase 9, C1 — nxVdq4LT, zgAdnloJ, ibHSVUm4): "Roll" primed a power and rolled nothing,
 * so three testers pressed it, then hunted for the roll. The button now says the next step: a power with
 * targets asks you to CHOOSE them (the Targets panel opens, the map takes the taps, the panel fires); a
 * self-only or target-less card is simply USED (it fires at once); a blast, burst or wall PLACES its template.
 * An immediate card lives on the reaction banner, a spent card reads Used, and a card the engine could not
 * compile says so. One rule per SHAPE of card, never per card.
 */
export function powerButtonLabel(vp: ViewPower | null | undefined, pools?: Record<string, number> | null): PowerButton {
  const b = powerButtonVerb(vp, pools);
  const refusal = b.enabled || b.label === 'On the banner' ? null : cardRefusalText(b.label === 'Not on the sheet' ? null : vp?.whyNot ?? null, b);
  const poolNote = b.enabled && vp ? augmentPoolNote(vp, pools) : null;
  return { ...b, refusal, poolNote };
}

/**
 * 0.8.353 (T-ATWILL): the engine's `whyNot` as a sentence that names the gate. The engine's words stay in `hint` (the
 * hover title) unchanged; this is the line printed under a greyed button. An unknown reason is passed through,
 * capitalised, rather than guessed at.
 */
export function cardRefusalText(whyNot: string | null, b: Pick<PowerButton, 'label' | 'hint'>): string {
  const why = (whyNot ?? '').trim();
  if (!why) return b.label === 'Used' ? 'Spent: a rest brings it back.' : b.hint;
  if (why === 'expended') return 'Spent: a rest brings it back.';
  const action = /^no (standard|move|minor|free) action left$/.exec(why);
  if (action) return `No ${action[1]} action left this turn.`;
  if (why === 'once per round') return 'Used this round: it comes back next round.';
  if (why === 'charged this turn') return 'You charged this turn: a charge ends your actions.';
  if (why === 'no combat') return 'Attacks wait for combat.';
  if (why === 'not on your own turn') return 'An immediate power: not on your own turn.';
  const sentence = why.charAt(0).toUpperCase() + why.slice(1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

/** 0.8.353 (T-ATWILL): a usable card with augment tiers and an empty pool is offered as printed; say so on the card,
 *  so "0 PP" never reads as "cannot use". Null when the card has no tiers or the pool can pay for one. */
export function augmentPoolNote(vp: ViewPower, pools: Record<string, number> | null | undefined): string | null {
  if (!vp.augments?.length || pools == null) return null;
  if (poolCountsUses(vp.usage)) return null;
  const pool = ('pool' in vp.usage ? vp.usage.pool : undefined) ?? 'pp';
  const have = pools[pool] ?? 0;
  const cheapest = Math.min(...vp.augments.map(a => a.cost));
  if (have >= cheapest) return null;
  const label = POOL_NAMES[pool] ?? pool.toUpperCase();
  return `${have} ${label}: as printed (augment 0) only.`;
}

function powerButtonVerb(vp: ViewPower | null | undefined, pools?: Record<string, number> | null): PowerButton {
  if (!vp) return { label: 'Not on the sheet', enabled: false, hint: 'The rules engine could not compile this card — report it with ⚑.' };
  if (vp.action === 'immediateInterrupt' || vp.action === 'immediateReaction' || vp.action === 'opportunity') {
    // 0.8.318 (Combat Agility): an opportunity card is offered in the opportunity-attack window, beside the attack.
    return { label: 'On the banner', enabled: false, hint: vp.action === 'opportunity'
      ? 'An opportunity action: when an enemy provokes an opportunity attack from you, the window offers it beside the attack.'
      : 'An immediate power: the reaction banner offers it when its trigger happens.' };
  }
  // A card backed by a shared POOL never sets its own `expended` flag — the
  // pool is what empties, and both of Enlarged Dragon Breath's size cards read
  // `expended:false, usesLeft:null` after one of them is used. Reading only the
  // card's own flags left the bar printing "Place template" (disabled) on a
  // card that is spent, with the reason hidden in a hint. The pool's own count
  // is the answer, and it is on the seat beside the cards.
  //
  // 0.8.353 (T-ATWILL — 7g67idJ3hrjcLGoX5LpY, "it won't let me use my at-wills even though I have a standard
  // action left; I can still do basic melee attack"): an at-will psionic card carries `usage.pool: 'pp'`, but that pool
  // is what its AUGMENTS spend, never its use. Ardentia at 0 PP read "Used" on Ire Strike, Focusing Strike and Psionic
  // Shield while the engine (view.ts usableNow, attack.ts) allowed each at augment 0; the Melee Basic Attack has no
  // pool and stayed open. Only an encounter card's pool is a use budget — the engine's own rule.
  const poolKey = poolCountsUses(vp.usage);
  const poolEmpty = poolKey != null && pools != null && (pools[poolKey] ?? 0) <= 0;
  const spent = vp.expended || poolEmpty || (vp.usesLeft != null && vp.usesLeft <= 0 && vp.usage.kind !== 'atWill');
  if (spent) return { label: 'Used', enabled: false, hint: vp.whyNot ?? 'Spent — a rest brings it back.' };
  // 0.8.317 (Rhino Strike): the attack of a charge is pressed by charging with it.
  if (vp.chargeOnly) return { label: 'Charge', enabled: vp.usable, hint: vp.usable ? chargeCardHint(vp.name) : (vp.whyNot ?? 'Not usable now.') };
  // 0.8.348 (F-CONJ): a conjuration placed in a square the seat picks (Static Mote, Shaped Consciousness).
  if (vp.place) return { label: 'Place', enabled: vp.usable, hint: vp.usable ? `Tap a lit square within ${vp.place.range} to put it there.` : (vp.whyNot ?? 'Not usable now.') };
  if (needsTemplate(vp.area)) return { label: 'Place template', enabled: vp.usable, hint: vp.usable ? 'Drop the burst, blast or wall on the map — the engine gathers everyone inside it.' : (vp.whyNot ?? 'Not usable now.') };
  const selfOnly = vp.area?.kind === 'personal' || vp.targets?.filter === 'self';
  if (selfOnly || (vp.kind !== 'attack' && !vp.targets)) {
    // 0.8.348 (Mark of the Vigilante): a stance's card targets YOU — what it does to others (a mark on the
    // enemy you hit) is asked when it happens, so the hint says so instead of leaving "its target is you" to puzzle over.
    const stance = selfOnly && (vp.keywords ?? []).some(k => /^stance$/i.test(k));
    const hint = stance
      ? 'Targets you: you take the stance now. What it does to others — marking the enemy you hit, say — is asked when it happens.'
      : 'No targets to pick — this fires at once.';
    return { label: 'Use', enabled: vp.usable, hint: vp.usable ? hint : (vp.whyNot ?? 'Not usable now.') };
  }
  return { label: 'Choose targets', enabled: vp.usable, hint: vp.usable ? 'Opens the Targets panel: tap targets on the map, then roll from the panel.' : (vp.whyNot ?? 'Not usable now.') };
}

/** What pressing a power's button actually DOES next — the verb's other half. */
export interface PowerUseIntent {
  /** 'use' sends the UsePower now with `targetIds`; 'placeTemplate' opens the placement; 'chooseTargets' opens the Targets panel;
   *  'charge' (0.8.317) arms the charge with the card — the next drag is the charge and the card is its attack. */
  action: 'use' | 'placeTemplate' | 'chooseTargets' | 'charge' | 'placeSquare';
  /** The targets the press sends. Empty for a card that targets nobody. */
  targetIds: string[];
}

/**
 * The press, from the ENGINE's view of the card — the same shapes `powerButtonLabel` prints, so the verb and
 * what the verb does cannot disagree.
 *
 * vjjYna1iRzTFUdAGm0Y4 (drow druid): "cloud of darkness is still asking for targets and complaining
 * that my PC isn't an enemy". 0.8.305 compiles Cloud of Darkness and 215 other place-only cards with
 * `targets.count: 0`, and the view then omits `targets` entirely — so the bar's verb was already "Use". The
 * press, though, sent the CASTER as the target (`targetIds: [me.id]`, the self-only path), and the engine
 * measures every id it is handed against the card's own target line: the run has five
 * `UsePower … targetIds:[Vultryx]` rejected with "Vultryx is not a legal target (enemy)". A card that targets
 * nobody is used with NOBODY — `targetIds: []` — and a card that PLACES its shape (a wall, an area burst, a
 * blast) still has its shape placed first, because the engine needs the origin square even when no creature
 * is picked.
 *
 * A card whose target line IS the user (a personal effect, "Target: you") keeps sending the user, and every
 * card with a real target line is unchanged.
 */
export function powerUseIntent(vp: ViewPower, actorId: string): PowerUseIntent {
  // 0.8.317 (Rhino Strike): a card printed as the attack of a charge is never used on its own — the engine refuses it.
  if (vp.chargeOnly) return { action: 'charge', targetIds: [] };
  const noTargets = !vp.targets;
  // 0.8.348 (F-CONJ, "static mote never seems to react when you click where you want it to go"): a card
  // whose conjuration is placed in a square the seat picks lights the legal squares; a tap there is the use.
  if (vp.place) return { action: 'placeSquare', targetIds: [] };
  const selfOnly = vp.area?.kind === 'personal' || vp.targets?.filter === 'self';
  if (selfOnly) return { action: 'use', targetIds: [actorId] };
  if (noTargets && needsTemplate(vp.area)) return { action: 'placeTemplate', targetIds: [] };
  if (noTargets && vp.kind !== 'attack') return { action: 'use', targetIds: [] };
  if (needsTemplate(vp.area)) return { action: 'placeTemplate', targetIds: [] };
  return { action: 'chooseTargets', targetIds: [] };
}

export interface PrimedTapInput {
  /** The card the seat has PRIMED and is choosing targets for; null when none is. */
  power: { kind: ViewPower['kind']; targets?: { filter: string } | null } | null;
  /** The creature acting — a seat's hero, or a companion it is playing. */
  actorId: string;
  token: { id: string; isPlayerControlled?: boolean; currentHp?: number | null };
}

/**
 * Does a plain tap on this token MARK it as a target of the primed card?
 *
 * 0.8.308 (m7DIroNMb1ex0zydnwWd — "Could not target myself with either Majestic Word or Moment
 * of Escape during the fights"): in a delve a plain tap only ever marked an ENEMY, so a card whose target
 * line is an ally or the user could not be pointed at anybody, and the panel's own instruction ("tap your
 * target on the map, then roll") could not be followed. Ctrl/shift-click still worked — on a desktop, by
 * somebody who knew — and a phone has no modifier key at all. 0.8.285's changelog said "tap your own token
 * and it joins the target list"; that commit changed the two FILTERS and never the tap.
 *
 * The rule is the card's own Target line, and only while a card is primed: with nothing primed a tap on
 * your own hero still switches the active hero, and nothing else moves.
 */
export function primedTapMarks(i: PrimedTapInput): boolean {
  const filter = i.power?.targets?.filter;
  if (!filter) return false;
  if (i.token.id === i.actorId) return filter === 'allyOrSelf' || filter === 'self' || filter === 'creature';
  if (filter === 'creature') return true;
  return !!i.token.isPlayerControlled
    ? (filter === 'ally' || filter === 'allyOrSelf')
    : filter === 'enemy';
}

/**
 * A creature already at 0 hit points is no target for an ATTACK — but picking it up is exactly what a
 * leader's heal is for (Majestic Word and its kin compile `allowUnconscious`), so a non-attack card may
 * still mark it. The delve refused every tap on a downed creature with "X is already down."
 */
export function primedTapRefusesDowned(power: { kind: ViewPower['kind'] } | null, currentHp: number | null | undefined): boolean {
  return (currentHp ?? 1) <= 0 && (!power || power.kind === 'attack');
}

/**
 * "Tap a target on the map." said nothing about WHO, and for a leader's card the answer
 * is not the enemy a player assumes. `fireGate` only knew whether the card targets the
 * user alone (`selfTargets`), so "You or one ally" demanded a tap and then named no one
 * it would accept — with the tap on an ally or on your own token newly legal (0.8.308),
 * that sentence was the last thing still pointing the wrong way.
 */
export function tapHintFor(filter: string | null | undefined): string {
  switch (filter) {
    case 'allyOrSelf': return 'Tap an ally or yourself on the map.';
    case 'ally': return 'Tap an ally on the map.';
    case 'creature': return 'Tap any creature on the map.';
    default: return 'Tap a target on the map.';
  }
}

/**
 * Why a primed card has no ENGINE card behind it — the sentence the Targets panel used
 * to leave blank.
 *
 * `provingViewPower` looks the primed card up on the ACTING creature, and the panel
 * printed its refusal as `vp ? gate.whyNot : null`: with no `vp` the footer said nothing,
 * the header had no name to show, and the button sat disabled reading a bare "Roll".
 * Seen with a companion in the party — the companion's turn makes IT the acting creature,
 * so every card on the hero's bar answers a tap with a dead button and no explanation.
 *
 * Returns null when a card IS primed and compiled (the gate speaks for itself) or when
 * nothing is primed at all (the panel shows its own empty line).
 */
export function primedCardRefusal(
  card: { name: string } | null | undefined,
  acting: { id: string; name: string } | null | undefined,
  /** The creature whose engine list DOES carry this card, when one does. */
  owner: { id: string; name: string } | null | undefined,
): string | null {
  if (!card || !acting) return null;
  if (owner && owner.id !== acting.id) {
    return `${card.name} is ${owner.name}'s card, and ${acting.name} is the one acting. Tap ${owner.name}'s token first.`;
  }
  return `${card.name} is not on ${acting.name}'s engine sheet — the rules engine could not compile it. Report it with ⚑.`;
}

export interface FireGateInput {
  power: {
    kind: ViewPower['kind']; usable: boolean; whyNot?: string | null; selfTargets?: boolean;
    /** The compiled Target line's side ('enemy' | 'ally' | 'allyOrSelf' | 'creature' | 'self' …),
     *  so the tap hint can name who the card would take. */
    targetFilter?: string | null;
  } | null;
  inCombat: boolean;
  isTurn: boolean;
  targetCount: number;
  maxTargets: number | null;
  needsTemplate: boolean;
  /** The first marked target's refusal, when one is not legal. */
  illegalWhy: string | null;
  /** 0.8.366 (lane U): a practice delve (rooms to find), not a fight a campaign table runs. Default true. */
  inDelve?: boolean;
}

/**
 * The only firing point (C3): the panel's button is on when the set is legal and off with the REASON when it
 * is not — the telemetry had rolls refused with nothing marked. The label says what the press does.
 */
export function fireGate(i: FireGateInput): { canRoll: boolean; whyNot: string | null; rollLabel: string } {
  const p = i.power;
  const n = i.targetCount;
  const rollLabel = !p ? 'Roll'
    : p.kind === 'attack' ? `Roll vs ${n} target${n === 1 ? '' : 's'}`
      : n > 0 ? `Use on ${n} target${n === 1 ? '' : 's'}` : 'Use';
  let whyNot: string | null = null;
  if (!p) whyNot = 'Choose a power first.';
  else if (i.inCombat && !i.isTurn) whyNot = "It isn't your turn.";
  else if (!i.inCombat && p.kind === 'attack') whyNot = i.inDelve === false ? 'Nothing to fight — no fight is running.' : 'Nothing to fight — find the next room.';
  else if (!p.usable) whyNot = p.whyNot ?? 'Not usable now';
  // 0.8.285: a template power whose target line COUNTS creatures (Oath of Enmity, "Close
  // burst 10; one enemy you can see in the burst") still needs its tap — only an "each creature in the
  // area" line (maxTargets null) is the template alone. The oath had fired at nobody.
  // 0.8.348 D-RUNS (iVg9UzWNZlzKN0uEwGWS — Word of Vigor, "You and each ally in burst", close burst 1): an EACH line
  // names nobody — the area takes everyone it covers — so it never waits on a tap, template or not. A close burst 1 is no
  // template, and the card sat on "Tap an ally or yourself" (the user's own tap is the hardest one to land on a phone).
  else if (n === 0 && !p.selfTargets && i.maxTargets != null) whyNot = tapHintFor(p.targetFilter);
  else if (i.maxTargets != null && n > i.maxTargets) whyNot = `This power takes ${i.maxTargets} target${i.maxTargets === 1 ? '' : 's'}.`;
  else if (i.illegalWhy) whyNot = i.illegalWhy;
  // U-FLOW (1103; nxVdq4LT, zgAdnloJ, ibHSVUm4): with nothing marked yet the button names the step still owed —
  // "Choose targets" (off, the reason under it) — instead of "Roll vs 0 targets"; it turns into the roll once a
  // target is marked. A card that needs no tap keeps its own verb.
  const label = p && n === 0 && whyNot && whyNot === tapHintFor(p.targetFilter) ? 'Choose targets' : rollLabel;
  return { canRoll: !!p && !whyNot, whyNot, rollLabel: label };
}

/** The panel's primary button as a state machine (U-FLOW): what it reads and whether it fires. `busy` (a command
 *  in flight) wins over everything; a template card with no tapped target places instead. */
export type PrimaryButtonState =
  | { state: 'noPower'; label: 'Roll'; enabled: false; why: string }
  | { state: 'chooseTargets'; label: 'Choose targets'; enabled: false; why: string }
  | { state: 'blocked'; label: string; enabled: false; why: string }
  | { state: 'ready'; label: string; enabled: true; why: null }
  | { state: 'busy'; label: 'Rolling…'; enabled: false; why: string };

export function primaryButtonState(gate: { canRoll: boolean; whyNot: string | null; rollLabel: string }, hasPower: boolean, busy: boolean): PrimaryButtonState {
  if (busy) return { state: 'busy', label: 'Rolling…', enabled: false, why: 'Working…' };
  if (!hasPower) return { state: 'noPower', label: 'Roll', enabled: false, why: gate.whyNot ?? 'Choose a power first.' };
  if (gate.canRoll) return { state: 'ready', label: gate.rollLabel, enabled: true, why: null };
  if (gate.rollLabel === 'Choose targets') return { state: 'chooseTargets', label: 'Choose targets', enabled: false, why: gate.whyNot ?? 'Tap a target on the map.' };
  return { state: 'blocked', label: gate.rollLabel, enabled: false, why: gate.whyNot ?? 'Not a legal attack yet' };
}

/** U-FLOW: the seat's own last word before a Roll leaves for the engine — a press the gate has closed never sends
 *  (the telemetry had "choose a target" refusals: six in one run for one user). Null = send it. */
export function rollRefusal(model: { canRoll: boolean; whyNot: string | null } | null | undefined): string | null {
  if (!model) return 'Choose a power first.';
  return model.canRoll ? null : (model.whyNot ?? 'Not a legal attack yet');
}

/** The room card's End my turn (C4, hEXjvjr6): once per layout. On a desktop the Actor panel carries it; on a
 *  phone the Actor panel is a collapsed strip, so the room card keeps it. */
export function hudShowsEndTurn(opts: { phone: boolean; myTurn: boolean; inCombat: boolean }): boolean {
  return opts.phone && opts.myTurn && opts.inCombat;
}

/**
 * 0.8.317 (one player, three heroes): does the hero the card speaks
 * for hold the turn? The seat's `isMyTurn` is true whenever ANY of its combatants is up, so with Travnek picked
 * during Thalstan's turn the card read "Round 4 · your turn", offered End my turn, and the drag was refused with
 * "it is not Travnek's turn". Another of the seat's HEROES holding the turn means this one waits; a companion or
 * a summon of the seat still reads as the owner's turn, as it did.
 */
export function heroHoldsTurn(opts: { seatTurn: boolean; turnId: string | null; heroId: string; seatHeroIds: readonly string[] }): boolean {
  if (!opts.seatTurn || !opts.turnId) return false;
  return opts.turnId === opts.heroId || !opts.seatHeroIds.includes(opts.turnId);
}

/**
 * 0.8.317 (round 2): the phone HUD's "Your turn." line and its End my turn button went by the SEAT's turn
 * (`isMyTurn`), so with two heroes on one seat the room card said "Your turn." and offered End my turn while the
 * picked hero was waiting on the other — the desktop hero card had followed the picked hero since round 1
 * (`heroHoldsTurn`). The HUD takes the same answer now, and names the hero that is up when it is not this one.
 */
export function hudForPickedHero<T extends { myTurn: boolean; turnHeroName?: string | null }>(hud: T, heroTurn: boolean, turnHeroName: string | null): T {
  return { ...hud, myTurn: heroTurn, turnHeroName: heroTurn ? null : turnHeroName };
}

/**
 * 0.8.317 (round 2): an attack that provokes, said on the target card before the roll — above all a "Melee or
 * Ranged weapon" card THROWN at a target beyond its reach, which is a ranged attack and draws an opportunity attack
 * from every enemy beside the thrower (the preview used to carry the melee half's answer: nothing).
 */
export function provokeLine(names: readonly string[], opts: { thrown?: boolean } = {}): string | null {
  const list = [...new Set(names)];
  if (!list.length) return null;
  const who = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  return opts.thrown
    ? `Throwing it is a ranged attack: ${who} ${list.length === 1 ? 'gets' : 'get'} an opportunity attack.`
    : `Provokes an opportunity attack from ${who}.`;
}

/** The Targets panel's line before a target is picked: which targets a throw would provoke against. */
export function thrownProvokeHint(byTarget: Record<string, Array<{ by: string }>> | undefined, nameOf: (id: string) => string): string | null {
  const entries = Object.entries(byTarget ?? {});
  if (!entries.length) return null;
  const targets = entries.map(([id]) => nameOf(id));
  const by = [...new Set(entries.flatMap(([, ps]) => ps.map(p => nameOf(p.by))))];
  const whom = targets.length === 1 ? targets[0] : `${targets.slice(0, -1).join(', ')} or ${targets[targets.length - 1]}`;
  return `A throw at ${whom} is a ranged attack — it provokes from ${by.join(', ')}.`;
}

/**
 * 0.8.317 (round 2): the dominator's window (engine/dominated.ts) — the creature it dominates takes the single
 * action the seat names. The choices are the engine's own, each already checked as the creature's command; the lit
 * squares are where a walk can end (a tap on one answers). "Let the engine choose" is the brain's pick.
 */
export function dominatedBanner(
  d: Extract<Decision, { kind: 'dominatedAction' }>,
  nameOf: (id: string) => string,
): { title: string; sub: string; options: BannerOption[] } {
  const who = nameOf(d.dominatedId);
  const options: BannerOption[] = d.options.slice(0, 10).map(o => ({ key: o.key, label: o.label, wrap: true }));
  options.push({ key: 'engine', label: 'Let the engine choose', primary: true });
  return {
    title: `${who} is dominated — choose its action`,
    // 0.8.335: a run's squares are lit too (`runCells`); the tap asks walk or run when both reach the square.
    sub: `One action this turn, at-will powers only${d.moveCells.length || d.runCells?.length ? `. Tap a lit square to ${d.runCells?.length ? 'walk or run' : 'walk'} it there, or pick one here` : ''}.`,
    options,
  };
}

/**
 * 0.8.317 (round 2): RC p.244 — a potion is drunk from the HAND. The belt button says what a drink straight off the
 * belt costs (the draw is a minor action; the drink another, which the move action can pay) or that it is in hand.
 */
export function potionDrinkHint(inHand: boolean, quickDraw = false): string {
  if (inHand || quickDraw) return 'Minor action: spend a surge to regain 10 hp.';
  return 'Takes it out (a minor action) and drinks it (a minor action — your move pays if the minor is gone): spend a surge to regain 10 hp.';
}

/**
 * 0.8.317 (round 2, review): a consumable CARD the belt also carries (a potion, an elixir — the card and the belt entry
 * share an id) is drunk from the hand too (RC p.244). Pressed while it is still on the belt in a fight, the button takes
 * it out as part of the press: the command says `draw`, and the engine takes the draw (a minor action) and the drink
 * together or refuses both, naming why — it never spends one without the other. Out of combat, or with the potion
 * already in hand, nothing is added.
 */
export function beltDraw(
  consumables: ReadonlyArray<{ id: string; uses: number; inHand?: boolean }> | null | undefined,
  id: string,
  inCombat: boolean,
): { draw?: true } {
  const belt = (consumables ?? []).find(c => c.id === id && c.uses > 0);
  return belt && !belt.inHand && inCombat ? { draw: true } : {};
}

/**
 * 0.8.317 (round 2, review): the Sustain controls on the hero card, one per effect the view says it keeps up and has
 * not yet sustained this round — the delve had none, so a seat's sustained zone, grab or levitation lapsed after one
 * turn. A levitation that moves with its sustain (Levitate: "up to 3 squares up or down") also offers the move: up as
 * far as the sustain and its limit allow, and down as far as the sustain allows (the ground at the lowest).
 */
export function sustainControls(
  items: ReadonlyArray<{ effectId: string; label: string; action: 'minor' | 'move' | 'standard'; sustained: boolean; rise?: number; altitude?: number; limit?: number; alts?: Array<'minor' | 'move' | 'standard'> }> | null | undefined,
): Array<{ label: string; effectId: string; action: 'minor' | 'move' | 'standard'; altitude?: number; as?: 'minor' | 'move' | 'standard'; hint: string }> {
  const out: Array<{ label: string; effectId: string; action: 'minor' | 'move' | 'standard'; altitude?: number; as?: 'minor' | 'move' | 'standard'; hint: string }> = [];
  for (const s of items ?? []) {
    if (s.sustained) continue;
    const word = `${s.action.charAt(0).toUpperCase()}${s.action.slice(1)} action`;
    out.push({ label: `Sustain ${s.label}`, effectId: s.effectId, action: s.action, hint: `${word}: keeps ${s.label} up until the end of your next turn.` });
    // 0.8.351 (O-GRAMMAR-C item 5): the card's other Sustain lines (Feylights' Sustain Standard), each its own button.
    for (const a of s.alts ?? []) {
      const w = `${a.charAt(0).toUpperCase()}${a.slice(1)}`;
      out.push({ label: `Sustain ${s.label} (${w.toLowerCase()})`, effectId: s.effectId, action: a, as: a, hint: `${w} action: the card's Sustain ${w} line — keeps ${s.label} up and does what that line says.` });
    }
    if (s.rise && s.rise > 0) {
      const now = Math.max(0, s.altitude ?? 0);
      const up = Math.min(now + s.rise, s.limit ?? Infinity);
      const down = Math.max(0, now - s.rise);
      if (up > now) out.push({ label: `Sustain ${s.label}, rise to ↑${up}`, effectId: s.effectId, action: s.action, altitude: up, hint: `${word}: keeps it up and rises ${up - now} square${up - now === 1 ? '' : 's'}.` });
      if (down < now) out.push({ label: `Sustain ${s.label}, drop to ${down ? `↑${down}` : 'the ground'}`, effectId: s.effectId, action: s.action, altitude: down, hint: `${word}: keeps it up and comes down ${now - down} square${now - down === 1 ? '' : 's'}.` });
    }
  }
  return out;
}

/** 0.8.317 (round 2): the fly controls on the hero card — climb, dive, land — from the view's altitude and speeds. */
export function flyControls(me: { altitude?: number; conditions: Array<{ kind: string }> }, canFly: boolean): Array<{ label: string; altitude: number; hint: string }> {
  const up = Math.max(0, me.altitude ?? 0);
  const hovering = me.conditions.some(c => c.kind === 'hover');
  const out: Array<{ label: string; altitude: number; hint: string }> = [];
  if (canFly) out.push({ label: `Fly up (↑${up + 1})`, altitude: up + 1, hint: 'Move action (or the rest of a flight under way): one square straight up. Leaving an enemy\'s reach provokes.' });
  if (up > 0 && (canFly || hovering)) {
    out.push({ label: `Fly down (↑${up - 1})`, altitude: up - 1, hint: 'One square straight down.' });
    if (up > 1) out.push({ label: 'Land', altitude: 0, hint: 'Straight down to the ground.' });
  }
  return out;
}

/**
 * 0.8.348 (F-ALT): the move banner's altitude chip — the height the hero's NEXT drag ends at. A flier picks it with
 * +1 / −1 / Land and the drag flies there, climbing or diving on the way (RC p.210: the vertical rides the path's
 * squares for nothing; only the climb beyond the path is paid). Shown only to a seat with a fly speed, on its own turn;
 * a drag with the chip on its current height is the ordinary move. `target` null = keep the height it has.
 */
export interface AltitudeChipModel {
  show: boolean;
  /** "Height ↑2" — where the next drag ends (the current height when nothing is picked). */
  label: string;
  /** The height the next drag ends at. */
  target: number;
  /** A drag will fly to a new height (the chip is "armed"). */
  armed: boolean;
  canUp: boolean;
  canDown: boolean;
  canLand: boolean;
  hint: string;
}

export function altitudeChipModel(me: { altitude?: number; flySpeed?: number } | null | undefined, target: number | null, isTurn: boolean): AltitudeChipModel {
  const now = Math.max(0, me?.altitude ?? 0);
  const fly = me?.flySpeed ?? 0;
  const want = target == null ? now : Math.max(0, Math.floor(target));
  const word = (n: number): string => (n > 0 ? `↑${n}` : 'ground');
  const armed = want !== now;
  return {
    show: isTurn && fly > 0,
    label: armed ? `Height ${word(now)} → ${word(want)}` : `Height ${word(now)}`,
    target: want,
    armed,
    canUp: fly > 0 && want - now < fly,
    canDown: want > 0,
    canLand: want > 0,
    hint: armed
      ? `Your next drag flies and ends ${want > 0 ? `${want} square${want === 1 ? '' : 's'} up` : 'on the ground'} — climbing or diving costs nothing while the path is at least as long as the change (RC p.210).`
      : 'Pick a height, then drag: the move flies there. Melee reach counts the height, so 2 up is out of a reach-1 swing.',
  };
}

/** 0.8.348 (F-ALT): the drag's Move with the chip's height on it — a flight to `target` when that is a new height. */
export function withFlightAltitude<T extends { mode: string; altitude?: number }>(cmd: T, chip: AltitudeChipModel): T {
  if (!chip.show || !chip.armed) return cmd;
  return { ...cmd, mode: cmd.mode === 'shift' ? 'shift' : 'fly', altitude: chip.target };
}

/** 0.8.348 (F-ALT): the target card's height line — "↑2 — flying 2 squares up (reach and range count it)". */
export function targetAltitudeLine(altitude: number | null | undefined): string | null {
  const n = Math.max(0, Math.floor(altitude ?? 0));
  return n > 0 ? `↑${n} — ${n} square${n === 1 ? '' : 's'} up (reach and range count the height)` : null;
}

/** 0.8.317 (same run): the hero card follows the turn, so a second tap on End my turn landing just after the
 *  first ended the NEXT hero's turn too (Travnek's round-4 turn lasted one second, untouched). An End my turn
 *  within this many milliseconds of the turn reaching the hero is taken as that double tap and ignored. */
export const END_TURN_SETTLE_MS = 800;
export function endTurnTooSoon(turnReachedAt: number | null, now: number): boolean {
  return turnReachedAt != null && now - turnReachedAt >= 0 && now - turnReachedAt < END_TURN_SETTLE_MS;
}

/** 0.8.363 (lane V1; found by lane V2's End my turn probe): the turn START the double-tap guard re-arms on. Keyed on the
 *  creature alone, a hero whose turn came straight back (one monster that acts at once, or a lone hero) kept the same
 *  key from its round-2 turn to its round-3 turn: the guard never re-armed and a press 150 ms into the new turn ended
 *  it unasked. The round is part of the key. */
export function turnStartKey(v: { turnId?: string | null; round?: number | null } | null | undefined): string | null {
  return v?.turnId ? `${v.round ?? 0}:${v.turnId}` : null;
}

/**
 * 0.8.363 (E, SVo3WfPA "can't end turn"): the user's End my turn never reached the engine (no EndTurn, no
 * refusal, no telemetry in one run), and the page's send path had three ways to say nothing: a send that
 * THREW (an intent write refused or failed) escaped the click handler as an unhandled rejection; a send that never
 * settled (an intent write held offline) left the press waiting with no word; a press while the last command was out, or
 * with no hero of the seat's, returned silently. Every press now settles to an answer: accepted, or the reason.
 */
export const SEND_ANSWER_MS = 15_000;
export async function settledSend(
  send: () => Promise<{ accepted: boolean; reasons: string[] }>,
  ms = SEND_ANSWER_MS,
): Promise<{ accepted: boolean; reasons: string[] }> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<{ accepted: boolean; reasons: string[] }>(resolve => {
    timer = setTimeout(() => resolve({ accepted: false, reasons: [`no answer from the engine after ${Math.round(ms / 1000)} s — check the connection line, then press again`] }), ms);
  });
  try {
    return await Promise.race([
      send().catch((e: unknown) => ({ accepted: false, reasons: [`the command could not be sent (${String(e instanceof Error ? e.message : e).slice(0, 120)})`] })),
      late,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 0.8.363 (E, SVo3WfPA): the delve report's seat line — whose turn the engine says it is, whether this seat holds it,
 *  whether this tab runs the engine, a command still out, and the last End my turn press with its answer — so the next
 *  "can't end turn" report says where the press stopped. */
export interface SeatReportInput {
  turnName: string | null;
  myTurn: boolean;
  /** This tab runs the engine (the host's lease), or sends intents to the host. */
  local: boolean;
  inFlight: boolean;
  pendingDecisions: number;
  lastEndTurn: { at: number; outcome: string } | null;
  now: number;
}
export function seatReportLine(i: SeatReportInput): string {
  const end = i.lastEndTurn ? `${i.lastEndTurn.outcome} ${Math.max(0, Math.round((i.now - i.lastEndTurn.at) / 1000))}s ago` : 'not pressed';
  return `Seat: turn ${i.turnName ?? '?'}${i.myTurn ? ' (mine)' : ''} · ${i.local ? 'engine here' : 'via host'}`
    + `${i.inFlight ? ' · a command is out' : ''}${i.pendingDecisions ? ` · ${i.pendingDecisions} window${i.pendingDecisions === 1 ? '' : 's'} open` : ''}`
    + ` · End my turn: ${end}`;
}

/** The delve's map legend (C9, NYbTJDuf): what each marking on the map means, in the engine's own colours
 *  (MapEditorEngine.TERRAIN_COLORS) — the hover title says it on a desktop, a phone has no hover. */
export const MAP_LEGEND: ReadonlyArray<{ swatch: string; label: string; meaning: string }> = [
  { swatch: '#e67e22', label: 'Difficult', meaning: 'Rubble, undergrowth: every square costs 2.' },
  { swatch: '#e74c3c', label: 'Blocking', meaning: 'A pillar, a boulder: no one moves through it.' },
  { swatch: '#2ecc71', label: 'Hindering', meaning: 'A pit or hazard: a creature avoids it unless pushed in.' },
  { swatch: '#3498db', label: 'Challenging', meaning: 'Ice, a narrow ledge: a check to cross without falling.' },
  { swatch: '#8e6f3e', label: 'Cover', meaning: 'A creature in it has cover (−2 to hit it).' },
  { swatch: '#9b8ec4', label: 'Concealment', meaning: 'Fog, dim light: −2 to hit a creature in it.' },
  { swatch: '#d8b866', label: 'Squeeze', meaning: 'A crack only Small or Tiny creatures can pass, slowly.' },
  { swatch: '#ffd257', label: 'Door tag / OPEN pill', meaning: 'A door you can see; the pill means it is in reach.' },
  { swatch: '#e0b566', label: 'Ring on a token', meaning: 'A legal target for the power you have chosen.' },
  // 0.8.351 (O-FLOW-UX, NYbTJDuf's leftover): traps and hazards are map markings too (MapEditorEngine.rebuildTraps).
  { swatch: '#d93a2b', label: 'Trap', meaning: 'A trap you spotted or set off (⚠): walking in springs it; a hero beside it can try to disarm it.' },
  { swatch: '#e67e22', label: 'Hazard', meaning: 'A hazard drawn on the map: entering it is dangerous.' },
  // 0.8.351 (lane O-GEN): the v13 objective's gold map label (listed when the run has one — `legendInPlay`'s 'objective').
  { swatch: '#f0c060', label: 'Objective', meaning: 'The gold label: stand beside it and Use it while exploring — a treasure, and points on the board.' },
];

/**
 * U-FLOW (NYbTJDuf): the legend leads with what is ON this map. The markings the map carries (its terrain markers'
 * types) come first; the door tag and the target ring are always in play; the rest fold under "Not on this map".
 */
export function legendInPlay(markerTypes: Iterable<string>, trapKinds: Iterable<'trap' | 'hazard'> = []): { inPlay: typeof MAP_LEGEND[number][]; elsewhere: typeof MAP_LEGEND[number][] } {
  // 0.8.351 (O-FLOW-UX): the kinds of the traps the party knows of (`legendTrapRows`) count as markings on this map.
  const present = new Set([...markerTypes, ...trapKinds].map(t => t.toLowerCase()));
  const always = (l: typeof MAP_LEGEND[number]): boolean => /^(Door tag|Ring on)/.test(l.label);
  const inPlay = MAP_LEGEND.filter(l => always(l) || present.has(l.label.toLowerCase()));
  return { inPlay, elsewhere: MAP_LEGEND.filter(l => !inPlay.includes(l)) };
}

// ── The move-destination window (Update 1, S5) ────────────────────────────

/** Compass bearing of `to` from `from` ("north-east"), in map terms (y grows downward). */
export function cellBearing(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const dx = Math.sign(to.x - from.x), dy = Math.sign(to.y - from.y);
  if (!dx && !dy) return 'here';
  const ns = dy < 0 ? 'north' : dy > 0 ? 'south' : '';
  const ew = dx < 0 ? 'west' : dx > 0 ? 'east' : '';
  return ns && ew ? `${ns}-${ew}` : ns || ew;
}

/**
 * pass69 (the party's short rest): the banner for a `restSurges` window — the surge spend at a short rest,
 * which is the SEAT's call and used to be the host's (RC p.263 / PHB p.263, "a character can spend as many
 * healing surges as he or she likes").
 *
 * Every count that would restore anything is a chip labelled with the hit points it lands on, so the
 * arithmetic is never guesswork; a surge value is a quarter of maximum hit points, so that list is four chips
 * at most. A DISMISSED animal companion adds the same counts again, each carrying the one extra surge its
 * recall costs (HotFK, "Animal Companion") — and stops where the surges do, because hit points and a recall
 * cannot be bought with the same surge. An animal still on the board regains all its hit points free and
 * never appears here. "Let the delve decide" is the standing 80% policy, which is also what the clock takes.
 */
export function restSurgesBanner(
  d: Extract<Decision, { kind: 'restSurges' }>,
  heroName?: string | null,
): { title: string; sub: string; options: BannerOption[] } {
  const landsOn = (n: number): number => Math.min(d.maxHp, Math.max(0, d.hp) + n * d.surgeValue);
  const surgeWord = (n: number): string => `${n} surge${n === 1 ? '' : 's'}`;
  const spendLabel = (n: number): string => `${surgeWord(n)} → ${landsOn(n)}/${d.maxHp} hp`;
  const options: BannerOption[] = [];
  for (let n = 0; n <= d.maxUseful; n += 1) {
    options.push({
      key: String(n),
      label: n === 0 ? `Spend nothing (${Math.max(0, d.hp)}/${d.maxHp} hp)` : spendLabel(n),
      ...(n === d.defaultSurges && !d.recall ? { primary: true } : {}),
    });
  }
  if (d.recall) {
    for (let n = 0; n <= d.maxUseful && n + 1 <= d.surges; n += 1) {
      options.push({
        key: `${n}+r`,
        label: `${n === 0 ? 'No hit points' : spendLabel(n)}, +1 surge to call ${d.recall.label} back`,
        wrap: true,
        ...(n === d.defaultSurges ? { primary: true } : {}),
      });
    }
  }
  options.push({ key: 'host', label: 'Let the delve decide' });
  return {
    title: `Short rest — ${heroName ?? 'your hero'}`,
    sub: `${Math.max(0, d.hp)}/${d.maxHp} hp, ${surgeWord(d.surges)} left at ${d.surgeValue} hp each.`
      + `${d.recall ? ` ${d.recall.label} is dismissed.` : ''} Encounter powers return either way.`,
    options,
  };
}

/** 0.8.309 (the 0.8.308 residual, Howl of Fury): the banner for an `areaAnchor` window — WHERE A MID-LINE BLAST
 *  FALLS. "You then howl in a blast 3 that includes the target" opens a second area in the middle of a line, and
 *  the engine used to place it on the anchor catching the most enemies without asking anybody. The window's
 *  anchors are lit on the map and a tap on one answers it; these buttons are the fallback, each named by its
 *  bearing from the howler and by how many enemies that placement would catch. "Let the engine pick" takes the
 *  best of them, which is what a timeout and every automatic seat take.
 *
 *  The options arrive best-first, so the first few buttons are the ones worth reading; the rest stay on the map.
 */
export function areaAnchorBanner(
  d: Extract<Decision, { kind: 'areaAnchor' }>,
  actorPos?: { x: number; y: number } | null,
): { title: string; sub: string; options: BannerOption[] } {
  // 0.8.353 (O-GRAMMAR-D — "Sustain Minor: The zone persists, and you can move it 1 square"): the sustain's move of a zone or a
  // conjuration. The seat's own square pick; "keep it where it is" is the window's own answer (the engine never moves it for a
  // seat), so it leads.
  if (d.relocate) return relocateBanner(d, actorPos);
  const shape = d.area.kind === 'closeBlast' ? `blast ${d.area.size}`
    : d.area.kind === 'closeBurst' || d.area.kind === 'areaBurst' ? `burst ${d.area.size}` : 'area';
  const options: BannerOption[] = d.options.slice(0, 6).map(o => ({
    key: `${o.cell.x},${o.cell.y}`,
    label: `square ${o.cell.x},${o.cell.y}${actorPos ? ` (${cellBearing(actorPos, o.cell)})` : ''}`,
    hint: o.enemies === 1 ? '1 enemy' : `${o.enemies} enemies`,
  }));
  options.push({ key: 'engine', label: 'Let the engine pick', primary: true });
  // 0.8.317 (E1): an AREA burst is centred on the square the seat picks (a triggered response's burst, since a
  // seat's area response is now placed by the seat); the engine's own pick for one is the triggering creature's.
  const areaBurst = d.area.kind === 'areaBurst';
  return {
    title: `${d.reason} — tap a square`,
    sub: areaBurst
      ? `Tap a highlighted square on the map to centre the ${shape} there, pick one here, or let the engine centre it on the creature it was aimed at.`
      : `Tap a highlighted square on the map to anchor the ${shape}, pick one here, or let the engine choose the placement that catches the most enemies.`,
    options,
  };
}

/** 0.8.353 (O-GRAMMAR-D): the banner for a sustain's `relocate` window — where the zone or conjuration moves with the sustain. */
export function relocateBanner(
  d: Extract<Decision, { kind: 'areaAnchor' }>,
  actorPos?: { x: number; y: number } | null,
): { title: string; sub: string; options: BannerOption[] } {
  const label = d.relocate?.label ?? 'it';
  const zone = d.relocate?.what === 'zone';
  const options: BannerOption[] = [{ key: 'engine', label: `Keep ${label} where it is`, primary: true }];
  for (const o of d.options.slice(1, 7)) {
    options.push({
      key: `${o.cell.x},${o.cell.y}`,
      label: `square ${o.cell.x},${o.cell.y}${actorPos ? ` (${cellBearing(actorPos, o.cell)})` : ''}`,
      ...(zone ? { hint: o.enemies === 1 ? '1 enemy inside' : `${o.enemies} enemies inside` } : {}),
    });
  }
  return {
    title: `${d.reason} — tap a square`,
    sub: `Tap a highlighted square on the map to move ${label} there${zone ? ' (its centre)' : ''}, pick one here, or keep it where it is.`,
    options,
  };
}

/** Update 1 (S5, move.destinationChoice): the banner for a `moveDestination` window — a seat's own shift,
 *  teleport or walk from a power ("Fey Step: teleport up to 5 squares — tap a square"). The window's candidates
 *  are lit on the map, and a tap or a drop of the hero's token on one answers it; these buttons are the fallback,
 *  each square named by its bearing from the mover. "After the attack" appears ONLY when the window says the move
 *  may wait (`canDefer`); "Engine picks" hands it to the engine's heuristic. */
/** 0.8.348 D-RUNS (Shadow Step's window over the map): the windows a tap on the MAP answers; their banner docks
 *  at the top edge (ProvingActionBanner `pab--mappick`). */
export function mapPickBanner(kind: Decision['kind']): boolean {
  return kind === 'moveDestination' || kind === 'forcedMoveDestination' || kind === 'areaAnchor';
}

export function moveDestinationBanner(
  d: Extract<Decision, { kind: 'moveDestination' }>,
  moverPos?: { x: number; y: number } | null,
  /** 0.8.323: the creature being moved when it is not the seat's own (a teleported ally) — named in the title. */
  moverName?: string | null,
): { title: string; sub: string; options: BannerOption[] } {
  const verb = d.mode === 'teleport' ? 'teleport' : d.mode === 'shift' ? 'shift' : d.mode === 'fly' ? 'fly' : 'move';
  const other = d.forId !== d.moverId && moverName ? `${moverName} ` : '';
  const reach = `${verb} ${other}up to ${d.squares} square${d.squares === 1 ? '' : 's'}`;
  // `reason` is the power's name when it has one, else the engine's word for the move.
  const named = d.reason && d.reason !== 'move';
  // 0.8.314 (GApIPzRcZfoYiKwtETve): the mover's OWN square is in the candidate list — "up to N
  // squares" includes none — and it read as "square 12,7 (here)", one row among the rest. It is the one answer
  // that does nothing, so it says so; the map tap no longer answers with it at all (a press on your own token
  // is the start of a drag), which is why it needs a button of its own.
  const here = (c: { x: number; y: number }): boolean => !!moverPos && c.x === moverPos.x && c.y === moverPos.y;
  // 0.8.348 D-RUNS (Shadow Step): a teleport's squares are many and scattered — six coordinate buttons made the
  // banner a wall over the board while the clock ran. A teleport is answered on the map; its banner keeps Stay put and
  // Engine picks. A short move keeps its square buttons (the fallback a phone tap needs).
  // 0.8.354 (fOfPtIzfh1Vo3LxXHxUz — "Deft Strike doesn't have an option for the rogue to not move"): Stay put was a
  // button only when the mover's own square happened to be among the FIRST SIX candidates, which are listed row by row
  // from the top-left — for Deft Strike's 20 squares it was the thirteenth, so the banner had six coordinates and
  // "Engine picks" (which walked him a square toward his target and turned his attack into a thrown one). The mover's own
  // square, when it is a legal answer, is always the first button; the other squares fill what is left of the six.
  const own = d.candidates.find(here) ?? null;
  const rest = d.candidates.filter(c => !here(c));
  const listed = d.mode === 'teleport' ? (own ? [own] : []) : [...(own ? [own] : []), ...rest.slice(0, own ? 5 : 6)];
  const options: BannerOption[] = listed.map(c => ({
    key: `${c.x},${c.y}`,
    label: here(c) ? 'Stay put' : `square ${c.x},${c.y}${moverPos ? ` (${cellBearing(moverPos, c)})` : ''}`,
  }));
  if (d.canDefer) options.push({ key: 'defer', label: 'After the attack' });
  options.push({ key: 'engine', label: 'Engine picks', primary: true });
  return {
    title: `${named ? `${d.reason}: ${reach}` : reach.charAt(0).toUpperCase() + reach.slice(1)} — tap a square`,
    sub: `Tap a highlighted square on the map, ${other ? '' : 'drag your token onto one, '}pick one here${own ? ', stay put' : ''}${d.canDefer ? ', wait until after the attack' : ''}, or let the engine choose.`,
    options,
  };
}

/** 0.8.317 (E1, Shocking Flame): the toggle a modifier offers the seat — the label of its MANUAL part: the whole
 *  predicate when it is manual (as it always was), or, inside a scope ("Manifesting stormsoul" AND a melee attack), a
 *  manual part the grammar UNDERSTOOD (`toggle: true` — a state the seat switches in play). The seat switches that part
 *  and the engine still checks the rest. E1 fix round: a nested manual part WITHOUT the flag is a scope the grammar
 *  could not read ("while you are within your ally's aura"); it offers no toggle, as before 0.8.317 — the bonus stays
 *  off rather than become a switch nobody can judge. A negated manual part is not offered (switching it on would
 *  switch the bonus off). */
export function manualPredicateLabel(p: Predicate | null | undefined): string | null {
  if (!p) return null;
  if (p.kind === 'manual') return p.label;
  const nested = (q: Predicate): string | null => {
    if (q.kind === 'manual') return q.toggle ? q.label : null;
    const parts = q.kind === 'and' ? q.all : q.kind === 'or' ? q.any : [];
    for (const r of parts) {
      const label = nested(r);
      if (label) return label;
    }
    return null;
  };
  return nested(p);
}

/**
 * 0.8.342 (a player: "not sure how the 'delay' option works. is there a way to indicate an initiative value you want to
 * delay to?"): where a delayer can come back — after each creature still to act before its own initiative comes round,
 * in the order they will act, with the initiative count each holds (RC p.241: the delayer acts after any other
 * creature's turn ends and takes that place in the order). A creature that acts on its owner's turn (a beast, a summon)
 * has no turn of its own to come back after; the fallen keep no turn either. `nextRound` marks the ones that act after
 * the round turns over. The engine judges the choice again (`Delay.afterId`).
 */
export function delayReturnChoices(
  meId: string,
  order: readonly string[],
  combatants: ReadonlyArray<Pick<ViewCombatant, 'id' | 'name' | 'wound' | 'initiative' | 'companion'>>,
): Array<{ id: string; label: string; nextRound: boolean }> {
  const at = order.indexOf(meId);
  if (at < 0) return [];
  const byId = new Map(combatants.map(c => [c.id, c]));
  const out: Array<{ id: string; label: string; nextRound: boolean }> = [];
  [...order.slice(at + 1), ...order.slice(0, at)].forEach((id, i) => {
    const c = byId.get(id);
    if (!c || c.id === meId || c.wound === 'dead' || c.companion?.acts === 'ownersTurn') return;
    const nextRound = i >= order.length - 1 - at;
    out.push({ id: c.id, nextRound, label: `After ${c.name}${c.initiative != null ? ` (initiative ${c.initiative})` : ''}${nextRound ? ' — next round' : ''}` });
  });
  return out;
}

/**
 * 0.8.348 (F-CONJ, 9nSCH171vRGEqjICQaGR, yYCOtDZeteC35VOEXp2l): the seat's square pick for a placed
 * conjuration. Static Mote went out with no square at all (the engine refused it: "needs a conjuration origin square"),
 * and Shaped Consciousness laid its whole close burst 10 on the map and landed beside its caster wherever the seat
 * aimed. The pick lights the squares `placementCells` (the engine's own placement tests) allows; a tap on one is the
 * use. `squares` are the lit ones; the banner names the card and its range.
 */
export interface PlacePick { powerId: string; actorId: string; name: string; range: number; squares: Array<{ x: number; y: number }>;
  /** 0.8.351 (O-CONJ-A): a several-conjuration card — the squares to pick, and those picked so far (in order). */
  count?: number; picked?: Array<{ x: number; y: number }> }

export function placePickBanner(pick: PlacePick): { title: string; sub: string } {
  // 0.8.351 (O-CONJ-A): a card that conjures several asks for each square in turn ("square 2 of 3").
  const count = pick.count ?? 1;
  const done = pick.picked?.length ?? 0;
  const which = count > 1 ? ` ${Math.min(done + 1, count)} of ${count}` : '';
  return {
    title: count > 1 ? `${pick.name}: pick square${which}` : `${pick.name}: pick its square`,
    sub: pick.squares.length
      ? `Tap a lit square within ${pick.range} (${pick.squares.length} open). Esc cancels.`
      : `No open square within ${pick.range} that you can see — move first, or Esc to cancel.`,
  };
}

/** Is this tap one of the pick's lit squares? */
export function placePickHit(pick: PlacePick | null, cell: { x: number; y: number }): boolean {
  return !!pick && pick.squares.some(c => c.x === cell.x && c.y === cell.y);
}

/** The cell keys a creature or a conjuration that blocks stands in — what a placement may not land on. */
export function placementOccupied(view: { combatants: Array<{ pos: { x: number; y: number }; sizeCells: number; wound?: string }>; conjurations: Array<{ cells: string[] }> }): Set<string> {
  const out = new Set<string>();
  for (const c of view.combatants) {
    if (c.wound === 'dead') continue;
    for (let dx = 0; dx < c.sizeCells; dx++) for (let dy = 0; dy < c.sizeCells; dy++) out.add(`${c.pos.x + dx},${c.pos.y + dy}`);
  }
  for (const cj of view.conjurations) for (const k of cj.cells) out.add(k);
  return out;
}

/**
 * 0.8.351 (O-CONJ-A — 9nSCH171vRGEqjICQaGR: Fire Hawk Attack): the opportunity-attack window of a creature that
 * has NO opportunity attack there — only a follow-up card the provocation unlocks ("The target takes any action that can
 * provoke opportunity attacks"). The title names the card and the creature, the line says what provoked, and the buttons
 * are the cards and Let it go — never the basic attack the window otherwise offers.
 */
export function followUpWindowBanner(
  d: { forId: string; againstId: string; provokedBy: 'move' | 'ranged' | 'area' | 'act'; provokedAct?: string; options?: Array<{ powerId: string; label: string }> },
  nameOf: (id: string) => string,
): { title: string; sub: string; options: Array<{ key: string; label: string; primary?: boolean }> } {
  const cards = (d.options ?? []).map(o => o.label);
  // 0.8.351 (O-CONJ-C): an act a card makes provoke (standing up under Conquering Blow, a shift under Warning Strike).
  const what = d.provokedBy === 'move' ? 'left a threatened square'
    : d.provokedBy === 'act' ? (d.provokedAct === 'standUp' ? 'stood up' : d.provokedAct === 'shift' ? 'shifted' : 'attacked')
    : `made a${d.provokedBy === 'area' ? 'n area' : ' ranged'} attack`;
  return {
    title: `${nameOf(d.forId)}: ${cards.join(' or ') || 'a follow-up'} against ${nameOf(d.againstId)}?`,
    sub: `${nameOf(d.againstId)} ${what} — an action that provokes. Using it spends your opportunity action this turn.`,
    options: [...(d.options ?? []).map((o, i) => ({ key: `power:${o.powerId}`, label: `Use ${o.label}`, ...(i === 0 ? { primary: true } : {}) })), { key: 'decline', label: 'Let it go' }],
  };
}
