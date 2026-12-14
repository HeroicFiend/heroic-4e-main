/**
 * Proving Grounds — the brain on the engine (§3.14).
 *
 * `nextCommand(state, actorId, rng, { playbook })` reads the engine state
 * and returns the NEXT command the actor wants to issue, or null when the
 * turn is done (the caller sends EndTurn). Every command is checked with
 * `propose` before it is returned, so the brain is legal by construction:
 * an engine rejection is a bug in the brain, never a rules exception.
 *
 * Why step-wise instead of a whole-turn plan: the engine resolves
 * opportunity attacks, interrupts, marks and forced movement DURING a
 * command. Re-planning from the real state after each command means the
 * brain never acts on a stale picture (a monster dropped by an OA mid-move
 * never "finishes" its attack; a flank that closed is not assumed).
 *
 * Knowledge model: the brain runs on the host, which holds the full
 * state, but it targets only what the engine lets it target (seen or in
 * line of sight — the same rule `planTargets` applies), so a monster never
 * shoots at a hero it has not seen.
 *
 * Scoring is delegated to a `Playbook`: `monsterPlaybook(role)` here (the
 * MM3 role doctrine, ported from playbooks.ts) and `heroPlaybook` in
 * heroBot.ts (party archetypes). Determinism: same state + same rng stream
 * → same command. Ties within EPSILON resolve through the seeded rng;
 * every enumeration below runs in a fixed order.
 *
 * Fairness doctrine (published in the run help): against a party of one
 * or two, monsters never stack a second stun/dominate on a hero who is
 * already locked down, and ease off dazing a lone dazed hero.
 */

import type {
  Cell, Combatant, CombatantId, Command, Decision, DefenseKey, Effect, EncounterState, MoveMode, PowerDef,
} from '../combat/types.js';
import { doorInReach, execute, propose } from '../combat/engine.js';
import {
  areaBurstCells, buildTerrain, checkStep, closeBlastCells, closeBurstCells, combatantsInCells, coverBetween,
  footprintCells, footprintDistance, hasLineOfEffect, keyOf, flanks, canOccupy, combatantsSee, doorEdges, type Terrain,
  heightOf, topOf, inVerticalBand, sightToSquare,
} from '../combat/geometry.js';
import { meleeLineOfEffect } from '../combat/meleeLine.js';
import { flySpeedOf } from '../combat/engine/altitude.js';
import { diveIntoReach, riseOutOfReach, type AltitudeBrainDeps } from './brainAltitude.js';
import { flybyStep, flyIntoReach, riseFromMelee } from './brainFlight.js';
import { flybyAnyPoint } from './brainFlightB1105.js';
import { descendToBreathe, holdForBreath, pickFlyby } from './brainFlightC1106.js';
import { patrolChaseStep, wayChaseStep } from './brainPatrol.js';
import { spiritOf, ownedCreatures, actsOnOwnersTurn, companionCommandState, actsDuringTurn } from '../combat/companions.js';
import { Ctx } from '../combat/engine/ctx.js';
import { rangerProtectiveMove, oaReach, chargeRouteTo } from '../combat/engine/movement.js';
import { byDominator } from '../combat/engine/dominated.js';
import { canAct, canSee, canTakeOpportunityAction, grantsCombatAdvantage, has, hasAgainst, hiddenFrom, immediateSpent, isDazed, isHelpless, movementState, targetDefenseConditionTerms, whyCannotAct } from '../combat/conditions.js';
import { defenseWithTerms, seesCreature } from '../combat/modifiers.js';
import { averageOfExpression } from './dice.js';
import type { Rng } from './rng.js';
import { byCodePoint } from '../combat/compare.js';
import { conjurationFlankers } from '../combat/conjurationFlank.js';
import { footprintInto, proneOnEntryCells } from './brainProneZones.js';
import { endPenalty, footprintDanger, noPassCells, stepPenaltySquares, zoneDangerCells, type ZoneDanger } from './brainZoneDangers1106.js';
import { conjurationAttackCandidates } from './brainConjurations.js';
import { wallCandidates } from './brainWalls-1106.js';
import { shiftProvokes1106 } from './brainShiftProvokes1106.js';
import { followUpAt, followUpHolders } from './brainFollowUps.js';
import { mutualPickAllows } from '../combat/readers/targetCount-1106.js';
import { itemDailyAllowance } from '../rules/itemDailyBudget.js';
import { canEndSqueeze } from '../combat/squeezeEnd1106.js';
import { fullSizeCells, movingBody, narrowBody } from '../combat/squeezeSpace1110.js';

export const EPSILON = 0.25;
/** Squares beyond which an unhurt monster with no attack options holds its
 *  post instead of marching the map (room-guard doctrine). */
export const GUARD_RANGE = 12;
const MAX_CANDIDATE_CELLS = 400;

// ── Public shapes ─────────────────────────────────────────────────────────

export interface PowerValue {
  /** Expected damage of the hit line against one target (before hit odds). */
  avgDamage: number;
  /** Damage on a miss (half-damage lines, miss effects). */
  missDamage: number;
  /** Control value of the riders (conditions, forced movement, ongoing). */
  control: number;
  hardCC: boolean;
  daze: boolean;
  forcedMove: boolean;
  /** Ally healing carried by the power (amount, 0 when none). */
  heal: number;
  healsAllies: boolean;
  usage: PowerDef['usage']['kind'];
}

export interface ScoredTarget {
  c: Combatant;
  hitChance: number;
  defense: number;
  ca: boolean;
}

export interface ScoreCtx {
  state: EncounterState;
  actor: Combatant;
  power: PowerDef;
  targets: ScoredTarget[];
  value: PowerValue;
  /** Where the actor stands when it attacks. */
  cell: Cell;
  moveCost: number;
  nearestEnemyDistance: number;
  provokesOnMove: boolean;
  provokesOnAttack: boolean;
  gainsFlank: boolean;
  /** Targets standing within shove range of hazardous terrain when the
   *  power pushes or slides. */
  hazardShoveTargets: number;
  /** Allies caught in the area (friendly fire). */
  allyHits: number;
  charge: boolean;
  /** Enemies of the actor visible right now. */
  enemies: Combatant[];
}

export interface ExtraCandidate {
  command: Command;
  score: number;
  rationale: string;
  /** 0.8.318 (review of 0.8.317 round 2): the command would be paid out of the STANDARD action (a belt potion's draw
   *  and drink after the move is gone). Not taken before the attack; taken after it when it can still be paid (the
   *  standard had nothing to hit). */
  spendsStandard?: boolean;
}

export interface BrainHelpers {
  terrain: Terrain;
  enemies: Combatant[];
  allies: Combatant[];
  distance: (a: Combatant, b: Combatant) => number;
  adjacentEnemies: (c: Combatant) => Combatant[];
  powerValue: (power: PowerDef) => PowerValue;
  hitChance: (power: PowerDef, target: Combatant, fromCell: Cell, ca: boolean) => { hitChance: number; defense: number };
  usable: (power: PowerDef) => boolean;
  /** Cells reachable with one move action (cost ≤ speed), keyed "x,y". */
  reach: Map<string, ReachEntry>;
  pathTo: (cell: Cell) => Cell[];
}

export interface Playbook {
  scoreAttack(ctx: ScoreCtx): number;
  /** Extra standard-action candidates (Second Wind, Total Defense, …). */
  standardExtras?(state: EncounterState, actor: Combatant, h: BrainHelpers): ExtraCandidate[];
  /** Minor-action candidates (healing word, quarry, potion, a minor bite). */
  minorActions?(state: EncounterState, actor: Combatant, h: BrainHelpers): ExtraCandidate[];
  /** With the standard spent and a move left: reposition (kite, disengage). */
  reposition?(state: EncounterState, actor: Combatant, h: BrainHelpers, rng: Rng): { path: Cell[]; mode: MoveMode; rationale: string } | null;
  wantsActionPoint?(state: EncounterState, actor: Combatant, h: BrainHelpers): boolean;
  /** Hold post beyond this many squares when unhurt and nothing is in range. */
  guardRange?: number;
  /** Fairness throttle against tiny parties (monsters only). */
  throttle?: boolean;
  /** Prefer to charge/close even when a ranged option exists (brutes). */
  label: string;
}

export interface BrainStep {
  command: Command;
  rationale: string;
}

export interface NextCommandOptions {
  playbook?: Playbook;
  /** Command signatures the engine rejected this turn (never re-issued). */
  avoid?: Set<string>;
}

// ── Reachability (the engine's own step rules) ────────────────────────────

export interface ReachEntry { cell: Cell; cost: number; prev: string | null; endOk: boolean;
  /** 0.8.353 (T-RULES2): the route's danger price in squares (zones that hurt on entry) — absent = none. */
  danger?: number;
  /** 0.8.353 (T-RULES2): the expected damage the route's zone entries deal — absent = none. */
  routeDamage?: number }

const DIRS: Cell[] = [
  { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 },
  { x: 1, y: 1 }, { x: -1, y: 1 }, { x: 1, y: -1 }, { x: -1, y: -1 },
];

/** Dijkstra over engine-legal steps from the mover's square, up to `budget`
 *  squares. Hazard cells are never entered (doctrine). The start cell is
 *  included at cost 0. Deterministic: fixed neighbour order, stable costs. */
/** Armed pressure plates the mover must not step on: the dungeon's own
 *  creatures know their traps (§3.15: monsters never spring the party's
 *  traps); the party's side gets no such map. */
export function armedPlates(state: EncounterState, mover: Combatant): Set<string> {
  const out = new Set<string>();
  if (mover.side !== 'enemy') return out;
  for (const o of Object.values(state.objects)) {
    if (o.kind !== 'trap' || !o.trap?.armed || o.trap.trigger !== 'plate' || o.destroyed) continue;
    for (const c of o.cells) out.add(keyOf(c));
  }
  return out;
}

export function reachableSquares(state: EncounterState, t: Terrain, mover: Combatant, budget: number, opts: { flying?: boolean; allowHazard?: boolean } = {}): Map<string, ReachEntry> {
  const out = new Map<string, ReachEntry>();
  const plates = armedPlates(state, mover);
  // 0.8.351 (T-RULES): a square whose zone knocks this mover prone ends the walk there (`moveMustEnd`) — it may
  // be the walk's last square, never one it passes through.
  const prone = proneOnEntryCells(state, mover);
  // 0.8.353 (T-RULES2): …and so may a square whose zone immobilizes (any entry that ends the move) or slides the mover
  // away; a square whose zone deals damage on entry is passed through at a price (`stepPenaltySquares`), so the search
  // walks around it when a detour is about as cheap. With no such zone on the map the search is the old one exactly.
  const dangers = zoneDangerCells(state, mover);
  const noPass = dangers.size ? noPassCells(dangers) : prone;
  for (const k of prone) noPass.add(k);
  const startKey = keyOf(mover.pos);
  out.set(startKey, { cell: { x: mover.pos.x, y: mover.pos.y }, cost: 0, prev: null, endOk: true });
  if (budget <= 0) return out;
  // Bucketed queue on the route WEIGHT (squares + the danger price): small integers. The budget caps the squares.
  const buckets: string[][] = [[startKey]];
  const weightOf = (e: ReachEntry): number => e.cost + (e.danger ?? 0);
  const flying = opts.flying ?? (mover.moveMode === 'fly' || has(mover, 'flying'));
  for (let w = 0; w < buckets.length; w++) {
    const bucket = buckets[w];
    if (!bucket) continue;
    for (let i = 0; i < bucket.length; i++) {
      const k = bucket[i];
      const e = out.get(k)!;
      if (weightOf(e) !== w) continue; // stale entry
      const cost = e.cost;
      if (out.size > MAX_CANDIDATE_CELLS) break;
      if (e.prev !== null && footprintInto(noPass, mover, e.cell)) continue;
      const hereDanger = dangers.size ? footprintDanger(dangers, mover, e.cell) : null;
      for (const d of DIRS) {
        const to = { x: e.cell.x + d.x, y: e.cell.y + d.y };
        const tk = keyOf(to);
        // pass69 (movement GAP-2): this search is keyed by cell and cannot carry the 1-2-1 diagonal parity, so
        // under the house rule every diagonal is costed at 2. Costing high can only make the brain's reach
        // shorter than it needed to be; it can never produce a path `planMove` then prices higher and refuses.
        const pass = checkStep(state, t, mover, e.cell, to, flying, false, false, 'pessimistic');
        if (!pass.ok) continue;
        if (pass.hazard && !opts.allowHazard) continue;
        if (plates.has(tk)) continue;
        const nc = cost + pass.cost;
        if (nc > budget) continue;
        // 0.8.353 (T-RULES2): a step INTO a zone that hurts on entry (from a square that hurt less) costs its price once.
        let nd = e.danger ?? 0;
        let nDmg = e.routeDamage ?? 0;
        if (dangers.size) {
          const there = footprintDanger(dangers, mover, to);
          if (there && there.damage > (hereDanger?.damage ?? 0)) { nd += stepPenaltySquares(there); nDmg += there.damage; }
        }
        const nw = nc + nd;
        const prev = out.get(tk);
        if (prev && weightOf(prev) <= nw) continue;
        const endOk = checkStep(state, t, mover, e.cell, to, flying, true, false, 'pessimistic').ok;
        out.set(tk, { cell: to, cost: nc, prev: k, endOk, ...(nd ? { danger: nd } : {}), ...(nDmg ? { routeDamage: nDmg } : {}) });
        (buckets[nw] ??= []).push(tk);
      }
    }
  }
  return out;
}

/** 0.8.353 (T-RULES2): the squares a charge leg never steps into — T-RULES' knockdown squares plus every zone entry that
 *  stops the charger or moves it (brainZoneDangers1106.ts). */
function chargeNoPass(state: EncounterState, mover: Combatant): Set<string> {
  const out = proneOnEntryCells(state, mover);
  for (const k of noPassCells(zoneDangerCells(state, mover))) out.add(k);
  return out;
}

/** Path (exclusive of the start) to a reachable cell. */
export function pathFromReach(reach: Map<string, ReachEntry>, cell: Cell): Cell[] {
  const out: Cell[] = [];
  let k: string | null = keyOf(cell);
  let guard = 0;
  while (k && guard++ < 500) {
    const e: ReachEntry | undefined = reach.get(k);
    if (!e) return [];
    if (e.prev === null) break;
    out.push({ x: e.cell.x, y: e.cell.y });
    k = e.prev;
  }
  return out.reverse();
}

// ── Power analysis ────────────────────────────────────────────────────────

function abilityMod(score: number): number { return Math.floor((score - 10) / 2); }

function weaponAverage(actor: Combatant, power: PowerDef): number {
  const w = power.keywords.includes('implement') && !power.keywords.includes('weapon') ? actor.implement ?? actor.weapon : actor.weapon;
  if (!w) return 4.5;
  return averageOfExpression(w.dieExpr) + (w.enhancement ?? 0);
}

function damageOfEffects(actor: Combatant, power: PowerDef, effects: Effect[] | undefined, who: 'target' | 'any' = 'target'): number {
  let total = 0;
  for (const e of effects ?? []) {
    if (e.kind !== 'damage') continue;
    if (who === 'target' && e.who && e.who !== 'target') continue;
    const d = e.damage;
    let amt = 0;
    if (d.dice) amt += averageOfExpression(d.dice);
    if (d.weaponDice) amt += d.weaponDice * weaponAverage(actor, power);
    if (d.ability) amt += abilityMod(actor.abilities[d.ability] ?? 10);
    if (d.flat) amt += d.flat;
    total += amt;
  }
  return total;
}

const CONTROL_WEIGHT: Partial<Record<string, number>> = {
  stunned: 6, dominated: 6, dazed: 3, blinded: 3, immobilized: 2.5, restrained: 3, slowed: 1.5, weakened: 2.5,
  prone: 2, marked: 1, grabbed: 1.5, deafened: 0.3, helpless: 6, unconscious: 6, petrified: 6, removedFromPlay: 4,
  attackPenalty: 1.5, defenseBonus: 0, grantingAdvantage: 1.5, ongoing: 2,
};

function controlOfEffects(effects: Effect[] | undefined): { control: number; hardCC: boolean; daze: boolean; forcedMove: boolean } {
  let control = 0; let hardCC = false; let daze = false; let forcedMove = false;
  for (const e of effects ?? []) {
    if (e.kind === 'condition' && (!e.who || e.who === 'target' || e.who.startsWith('each'))) {
      control += CONTROL_WEIGHT[e.condition] ?? 1;
      if (e.condition === 'stunned' || e.condition === 'dominated') hardCC = true;
      if (e.condition === 'dazed') daze = true;
      if (e.duration === 'saveEnds' || (typeof e.duration === 'object' && e.duration.kind === 'saveEnds')) control += 1;
    } else if (e.kind === 'ongoing') { control += Math.min(6, e.amount * 0.4) + 1; }
    else if (e.kind === 'forcedMove') { control += 0.5 + (typeof e.squares === 'number' ? e.squares : 3) * 0.25; forcedMove = e.move !== 'pull'; }
    else if (e.kind === 'knockProne') control += CONTROL_WEIGHT.prone ?? 2;
    else if (e.kind === 'grab') control += 1.5;
    else if (e.kind === 'grantCA') control += 1.5;
    else if (e.kind === 'mark') control += 1;
    else if (e.kind === 'attackPenalty') control += 1.5;
    else if (e.kind === 'zone') control += 2;
    else if (e.kind === 'summon') control += 3;
  }
  return { control, hardCC, daze, forcedMove };
}

function healOfEffects(actor: Combatant, effects: Effect[] | undefined): { heal: number; allies: boolean } {
  let heal = 0; let allies = false;
  for (const e of effects ?? []) {
    if (e.kind !== 'heal') continue;
    if (e.who === 'self') continue;
    allies = true;
    if (e.surge) heal += Math.max(1, Math.floor(actor.maxHp / 4));
    if (e.amount) heal += e.amount;
    if (e.dice) heal += averageOfExpression(e.dice);
    if (e.tempHp) heal += e.tempHp * 0.5;
  }
  return { heal, allies };
}

/** What a power is worth, independent of targets. Memoised per actor call. */
export function powerValue(actor: Combatant, power: PowerDef): PowerValue {
  const hitDmg = damageOfEffects(actor, power, power.hit);
  const effDmg = damageOfEffects(actor, power, power.effect);
  let missDamage = damageOfEffects(actor, power, power.miss) + effDmg;
  if (power.hit.some(e => e.kind === 'damage' && e.damage.halfOnMiss)) missDamage += hitDmg / 2;
  const control = controlOfEffects([...power.hit, ...power.effect]);
  const heal = healOfEffects(actor, [...power.hit, ...power.effect]);
  const secondary = power.secondary ? damageOfEffects(actor, power.secondary, power.secondary.hit) * 0.5 : 0;
  const perTarget = power.targets.attacksPerTarget ?? 1;
  const healsAllies = heal.allies && (power.targets.filter === 'ally' || power.targets.filter === 'allyOrSelf' || heal.allies);
  return {
    avgDamage: (hitDmg + effDmg + secondary) * perTarget,
    missDamage,
    control: control.control,
    hardCC: control.hardCC,
    daze: control.daze,
    forcedMove: control.forcedMove,
    heal: heal.heal,
    healsAllies: healsAllies && !power.attack,
    usage: power.usage.kind,
  };
}

/** Spend the good stuff first (encounter/recharge/daily outrank at-wills
 *  when they connect), like a real table plays a monster. */
export function usageValue(usage: PowerDef['usage']['kind']): number {
  switch (usage) {
    case 'daily': return 9;
    case 'encounter': return 8;
    case 'recharge': case 'rechargeWhenBloodied': return 6;
    case 'itemDaily': case 'consumable': return 5;
    default: return 0;
  }
}

/** Estimated chance the attack hits (bounded 5%–95%). */
export function hitChanceOf(attackBonus: number, defenseValue: number): number {
  return Math.min(0.95, Math.max(0.05, (21 + attackBonus - defenseValue) / 20));
}

function attackKindOf(power: PowerDef): 'melee' | 'ranged' | 'close' | 'area' {
  if (power.attack?.kind) return power.attack.kind;
  switch (power.area.kind) {
    case 'melee': case 'personal': return 'melee';
    case 'ranged': return 'ranged';
    case 'closeBurst': case 'closeBlast': return 'close';
    default: return 'area';
  }
}

// ── Usability ─────────────────────────────────────────────────────────────

function powerUsable(state: EncounterState, actor: Combatant, power: PowerDef, need: 'standard' | 'minor' | 'move' | 'free'): boolean {
  const inst = actor.powers.find(p => p.def.id === power.id);
  if (!inst || inst.expended) return false;
  if (inst.usesLeft != null && inst.usesLeft <= 0) return false;
  // 0.8.331 (Feral Assault): a use that loses a healing surge is the seat's choice, never the brain's.
  if (power.surgeCost) return false;
  if (power.oncePerRound && actor.history.powersUsedThisRound.includes(power.id)) return false;
  if (power.usage.kind === 'itemDaily' && actor.usage.itemDailiesUsed >= itemDailyAllowance(actor.level, actor.usage.milestones)) return false;
  const a = power.action;
  if (need === 'standard') return a === 'standard';
  if (need === 'minor') return a === 'minor';
  if (need === 'move') return a === 'move';
  return a === 'free';
}

/** `keepStandard`: the standard is spoken for (the attack is still to come), so it may not be downgraded. */
function canPay(actor: Combatant, need: 'standard' | 'minor' | 'move', keepStandard = false): boolean {
  const a = actor.actions;
  if (a.charged) return false;
  if (need === 'standard') return a.standard > 0;
  if (need === 'move') return a.move > 0 || (!keepStandard && a.standard > 0);
  return a.minor > 0 || a.move > 0 || (!keepStandard && a.standard > 0);
}

// ── Target legality mirror (what planTargets would accept) ────────────────

function visibleTo(t: Terrain, actor: Combatant, e: Combatant, fromCell: Cell): boolean {
  // 0.8.331 (fix-engine-1003, review #1): hidden per observer — hidden from another creature is not hidden from this one.
  if (hiddenFrom(e, actor)) return false;
  if (e.status.seenBy.includes(actor.side)) return true;
  // 0.8.348 (D-SIGHT; "the monster AI's sight planning is still flat", 0.8.318): at the heights both stand at.
  return combatantsSee(t, ghostAt(actor, fromCell), e);
}

function targetable(c: Combatant): boolean {
  return !c.status.dead && !c.status.removed && !has(c, 'removedFromPlay');
}

function sideOk(actor: Combatant, tgt: Combatant, filter: PowerDef['targets']['filter'], inArea: boolean): boolean {
  switch (filter) {
    case 'enemy': return tgt.side !== actor.side;
    case 'ally': return tgt.side === actor.side && tgt.id !== actor.id;
    case 'allyOrSelf': return tgt.side === actor.side;
    case 'self': return tgt.id === actor.id;
    case 'creature': return tgt.id !== actor.id || inArea;
    case 'object': return false;
  }
}

function meleeReachOf(actor: Combatant, power: PowerDef): number {
  const base = power.area.kind === 'melee' ? power.area.reach : 1;
  const weaponReach = power.area.kind === 'melee' && power.area.weapon ? (actor.weapon?.reach ?? 1) : 1;
  return Math.max(1, base, weaponReach, power.area.kind === 'melee' && power.area.weapon ? actor.reach : 1);
}

function rangedRangeOf(actor: Combatant, power: PowerDef): { normal: number; long: number } {
  if (power.area.kind !== 'ranged') return { normal: 10, long: 20 };
  if (power.area.weapon && actor.weapon?.ranged) return { normal: actor.weapon.ranged.normal, long: actor.weapon.ranged.long };
  return { normal: power.area.range, long: power.area.long ?? power.area.range };
}

function countOf(power: PowerDef): number {
  const c = power.targets.count;
  if (typeof c === 'number') return c;
  return c === 'one' ? 1 : c === 'two' ? 2 : c === 'three' ? 3 : Infinity;
}

// ── Candidate generation ──────────────────────────────────────────────────

export interface AttackCandidate {
  kind: 'attack' | 'charge';
  power: PowerDef;
  cell: Cell;
  moveCost: number;
  path: Cell[];
  /** Charge: the charge leg from `cell` to the square adjacent to the target. */
  chargePath?: Cell[];
  targets: Combatant[];
  origin?: Cell;
  score: number;
  note: string;
  /** S7: the creature that makes this attack when it is not the actor — an owned creature (a summon, the beast)
   *  acting on the actor's turn from the actor's budget. */
  actor?: Combatant;
}

interface Situation {
  state: EncounterState;
  t: Terrain;
  actor: Combatant;
  enemies: Combatant[];
  allies: Combatant[];
  hazardCells: Cell[];
  reach: Map<string, ReachEntry>;
  playbook: Playbook;
  tinyParty: boolean;
  hardCCActive: boolean;
  loneDazed: boolean;
  values: Map<string, PowerValue>;
  /** 0.8.348 (D-SIGHT): the enemies threatening each square the actor might leave (`threatsAt`), filled on demand. */
  threat: Map<string, Combatant[]>;
  /** 0.8.353 (T-RULES2): what each zone square costs the actor to step into or stand in (brainZoneDangers1106.ts). */
  dangers: Map<string, ZoneDanger>;
}

/** 0.8.353 (T-RULES2): the actor walked to `cell` this turn and a zone there knocked it down (the square's entry). */
function endsProneAt(s: Situation, cell: Cell): boolean {
  if (cell.x === s.actor.pos.x && cell.y === s.actor.pos.y) return false;
  return !!footprintDanger(s.dangers, s.actor, cell)?.prone;
}

/** 0.8.353 (T-RULES2 item 1): what the walk to `entry` and standing there costs, in the score's units (expected damage):
 *  the route's zone entries, and the end square's own price — lying prone beside the enemies that can swing at it, being
 *  moved somewhere it cannot plan for, or the next turn's tick (`endPenalty`). 0 on a map with no such zone. */
function zoneCostAt(s: Situation, entry: { cell: Cell; cost: number; routeDamage?: number }): number {
  if (s.dangers.size === 0) return 0;
  const here = entry.cell.x === s.actor.pos.x && entry.cell.y === s.actor.pos.y;
  const d = footprintDanger(s.dangers, s.actor, entry.cell);
  const end = d ? (here ? { ...d, prone: false, stops: false, forced: false } : d) : null;
  const beside = end?.prone ? s.enemies.filter(e => canAct(e) && footprintDistance(entry.cell, s.actor.sizeCells, e.pos, e.sizeCells) <= 1).length : 0;
  return (entry.routeDamage ?? 0) * 0.75 + endPenalty(end, beside);
}

function ghostAt(actor: Combatant, cell: Cell): Combatant {
  return { ...actor, pos: { x: cell.x, y: cell.y, elev: actor.pos.elev } };
}

/** Does the walk from the current square to `cell` provoke? pass69 GAP-1 (PHB
 *  p.290): the trigger is leaving a square an enemy threatens — where the step
 *  LANDS does not matter, so circling a foe provokes just as leaving it does.
 *  Shifts never provoke an opportunity attack, and `firstCommandOf` turns a
 *  legal one-square step into a shift — but a shift away from an enemy that
 *  marked the actor and punishes a marked creature's shift (Combat Challenge,
 *  `markedEnemyShifts` / `enemyShiftsFrom`) is no free step either.
 *
 *  0.8.348 (D-SIGHT; owed since 0.8.331): the threat is the engine's own (`threatensFrom`): `oaReach` (adjacent unless
 *  Threatening Reach — RC p.246; the old `max(1, e.reach)` feared a reach-2 cyclops two squares off), sight through the
 *  one predicate the engine reads (`seesCreature`, judged with the actor standing on the square it leaves — the drow in
 *  her own cloud provokes nothing), an enemy that has already spent its opportunity attack against this turn
 *  (`oaUsedThisTurnAgainst`) or cannot take one, and every square of the walk the reach map would take, not the first. */
function moveProvokes(s: Situation, cell: Cell): boolean {
  const a = s.actor;
  if (cell.x === a.pos.x && cell.y === a.pos.y) return false;
  const oneStep = Math.max(Math.abs(cell.x - a.pos.x), Math.abs(cell.y - a.pos.y)) <= 1;
  const start: Cell = { x: a.pos.x, y: a.pos.y };
  // 0.8.353 (O-MOVE-HEADS): …nor a shift a card makes provoke (brainShiftProvokes1106.ts).
  if (oneStep && movementState(a).canShift) return shiftPunished(s, start) || shiftProvokes1106(s.state, a, cell, threatsAt(s, start));
  if (a.conditions.some(x => x.kind === 'noProvokeMove' && x.data?.vsId == null)) return false;
  // The squares the walk leaves: the start, then every square of the reach map's path but the last.
  const path = s.reach.has(keyOf(cell)) ? pathFromReach(s.reach, cell) : [cell];
  const leaves = [start, ...path.slice(0, -1)];
  // 0.8.351 (O-CONJ-C): a square whose leaving sets off a follow-up a hero holds against the actor (Fire Hawk) counts too.
  const holders = followUpHolders(s.state, a);
  return leaves.some(sq => threatsAt(s, sq).length > 0 || (holders.length > 0 && followUpAt(s.state, s.t, a, sq, 'move', holders)));
}

/** 0.8.348 (D-SIGHT): the enemies that would take an opportunity attack as the actor LEAVES `sq` (cached per square on
 *  the situation) — the brain's mirror of the engine's `opportunityAttackReason` for a planned walk. */
function threatsAt(s: Situation, sq: Cell): Combatant[] {
  const k = keyOf(sq);
  const hit = s.threat.get(k);
  if (hit) return hit;
  const a = s.actor;
  const out = s.enemies.filter(e => threatensFrom(s, e, sq, 'move')
    && !a.conditions.some(x => x.kind === 'noProvokeMove' && x.data?.vsId === e.id));
  s.threat.set(k, out);
  return out;
}

/**
 * 0.8.348 (D-SIGHT): would `e` take an opportunity attack against the actor standing on `sq` — leaving it (`move`), or
 * making a ranged or area attack from it (`ranged`)? The engine's gates the brain can read cheaply: it can act and is not
 * dazed (RC p.230), it is alerted, it may take an opportunity action against the actor and has not spent the one this
 * turn allows (`oaUsedThisTurnAgainst`), the square is within its opportunity reach (`oaReach`: adjacent unless
 * Threatening Reach, RC p.246) across and up, and it SEES the actor there (`seesCreature`). The stat-block check of its
 * melee basic attack is left to the engine.
 */
function threatensFrom(s: Situation, e: Combatant, sq: Cell, why: 'move' | 'ranged'): boolean {
  const a = s.actor;
  if (!canAct(e) || isDazed(e) || !e.status.alerted || e.stationary || e.kind === 'object') return false;
  if (!canTakeOpportunityAction(e, a.id, true)) return false;
  const turnId = s.state.turnIndex >= 0 ? s.state.order[s.state.turnIndex] ?? a.id : a.id;
  if (e.actions.oaUsedThisTurnAgainst.includes(turnId)) return false;
  const reach = oaReach(e);
  if (footprintDistance(sq, a.sizeCells, e.pos, e.sizeCells) > reach || vGapFrom(s, sq, e) > reach) return false;
  void why;
  // 0.8.353 (T-LOE2): and it can SWING at that square — the engine's one melee line-of-effect judgement (meleeLine.ts), as
  // `threatReasonFrom` asks it.
  return canSee(e) && seesCreature(s.t, e, ghostAt(a, sq)) && meleeLineOfEffect(s.t, e.pos, e.sizeCells, sq, a.sizeCells);
}

/** 0.8.348 (D-SIGHT, "marks"): a one-square shift from `start` that an enemy beside it punishes — the actor is marked by
 *  it and it carries a trigger on a marked creature's shift (Combat Challenge's `markedEnemyShifts`; an
 *  `enemyShiftsFrom` head that asks for its own mark), or a head on any enemy's shift from beside it (`enemyShiftsFrom`
 *  without the mark: Polearm Gamble-like sentinels). */
function shiftPunished(s: Situation, start: Cell): boolean {
  const a = s.actor;
  return s.enemies.some(e => {
    if (!canAct(e) || isDazed(e)) return false;
    if (footprintDistance(start, a.sizeCells, e.pos, e.sizeCells) > 1) return false;
    return e.passives.triggers.some(t => t.when === 'markedEnemyShifts' ? a.marks.markedBy === e.id
      : t.when === 'enemyShiftsFrom' ? (!t.filter?.onlyIfMarkedByMe || a.marks.markedBy === e.id) : false);
  });
}

/** Line of effect from a footprint standing at `cell` to the target — the
 *  engine's own melee/charge gate (attack.ts "a wall is between you and X",
 *  movement.ts "a wall is between the end of the charge and the target").
 *  Without this mirror the brain picks a square across a door leaf, has the
 *  attack refused, and re-picks it every round (a stalemate). */
function lineOfEffectFrom(t: Terrain, cell: Cell, size: number, target: Combatant): boolean {
  return meleeLineOfEffect(t, cell, size, target.pos, target.sizeCells);
}

/** 0.8.317 (round 2, review): the levels the actor's body fills standing on `cell` — the ground there (a painted
 *  ledge) plus its altitude, as tall as it is wide. The engine measures reach, range and areas between these columns
 *  (geometry.ts `verticalGap`), so the planner does too: a hero hovering 2 squares up is not a reach-1 target. */
function columnAt(s: Situation, cell: Cell): { low: number; high: number } {
  const a = s.actor;
  const ground = cell.x === a.pos.x && cell.y === a.pos.y ? (a.pos.elev ?? 0) : (s.state.battlefield.elevation?.[keyOf(cell)] ?? 0);
  const low = ground + Math.max(0, a.altitude ?? 0);
  return { low, high: low + Math.max(1, a.sizeCells) - 1 };
}

/** Squares between the actor's column on `cell` and a creature's (0 when some level of each is level). */
function vGapFrom(s: Situation, cell: Cell, e: Combatant): number {
  const col = columnAt(s, cell);
  return Math.max(0, heightOf(e) - col.high, col.low - topOf(e));
}

/** Would a ranged or area attack made from `cell` provoke? 0.8.317 (round 2, review): up or down counts too (a hero
 *  hovering 2 up is not beside the archer); RC p.246: an enemy that cannot see the shooter does not punish it.
 *  0.8.348 (D-SIGHT): the engine's own threat (`threatensFrom`: `oaReach`, `seesCreature`, an opportunity attack still
 *  to take) — it feared a reach-2 monster two squares away and a blinded or already-spent one beside it. */
function adjacentEnemyAt(s: Situation, cell: Cell): boolean {
  return s.enemies.some(e => threatensFrom(s, e, cell, 'ranged'));
}

function nearestEnemyDistance(s: Situation, cell: Cell): number {
  let best = Infinity;
  for (const e of s.enemies) best = Math.min(best, footprintDistance(cell, s.actor.sizeCells, e.pos, e.sizeCells));
  return best === Infinity ? 99 : best;
}

function nearHazard(s: Situation, c: Combatant): boolean {
  return s.hazardCells.some(h => footprintDistance(c.pos, c.sizeCells, h, 1) <= 2);
}

function targetScore(s: Situation, power: PowerDef, target: Combatant, fromCell: Cell, flanking: boolean): ScoredTarget {
  const kind = attackKindOf(power);
  const adj = footprintDistance(fromCell, s.actor.sizeCells, target.pos, target.sizeCells) <= 1;
  const caReasons = grantsCombatAdvantage(target, kind, adj);
  const ca = caReasons.length > 0 || flanking || hiddenFrom(s.actor, target) || hasAgainst(s.actor, 'invisible', target.id);
  const vs: DefenseKey = power.attack?.vs ?? 'ac';
  const defense = defenseWithTerms(target, vs, targetDefenseConditionTerms(target, kind, adj)).value;
  let bonus = power.attack?.bonus ?? 0;
  if (ca) bonus += 2;
  if (!adj && (kind === 'melee' || kind === 'ranged')) {
    const cover = coverBetween(s.t, fromCell, target.pos);
    if (cover === 'cover') bonus -= 2; else if (cover === 'superior') bonus -= 5;
  }
  if (s.actor.marks.markedBy && s.actor.marks.markedBy !== target.id) bonus -= 2;
  if (has(s.actor, 'prone')) bonus -= 2;
  // 0.8.353 (T-RULES2): …and so is one that a zone will have knocked down on the square it attacks from.
  else if (endsProneAt(s, fromCell)) bonus -= 2;
  return { c: target, hitChance: hitChanceOf(bonus, defense), defense, ca };
}

function makeCtx(s: Situation, power: PowerDef, cell: Cell, targets: ScoredTarget[], moveCost: number, charge: boolean, allyHits: number, gainsFlank: boolean, provokesOnAttack: boolean): ScoreCtx {
  const value = s.values.get(power.id) ?? powerValue(s.actor, power);
  s.values.set(power.id, value);
  return {
    state: s.state, actor: s.actor, power, targets, value, cell, moveCost,
    nearestEnemyDistance: nearestEnemyDistance(s, cell),
    provokesOnMove: moveProvokes(s, cell),
    provokesOnAttack,
    gainsFlank,
    hazardShoveTargets: value.forcedMove ? targets.filter(tg => nearHazard(s, tg.c)).length : 0,
    allyHits, charge, enemies: s.enemies,
  };
}

function throttled(s: Situation, value: PowerValue): boolean {
  return !!s.playbook.throttle && s.tinyParty && s.hardCCActive && value.hardCC;
}

function throttlePenalty(s: Situation, value: PowerValue): number {
  return s.playbook.throttle && s.loneDazed && value.daze ? 4 : 0;
}

function bestSubset(targets: ScoredTarget[], max: number): ScoredTarget[] {
  if (targets.length <= max) return targets;
  return [...targets].sort((a, b) => b.hitChance - a.hitChance || a.c.hp - b.c.hp || byCodePoint(a.c.id, b.c.id)).slice(0, max);
}

/** Every attack candidate for the standard action, from every cell the
 *  actor could stand in with the movement it has left. */
export function attackCandidates(s: Situation, allowMove: boolean): AttackCandidate[] {
  const { actor, t } = s;
  const out: AttackCandidate[] = [];
  const cells: ReachEntry[] = allowMove
    ? [...s.reach.values()].filter(e => e.endOk).sort((a, b) => a.cost - b.cost || a.cell.y - b.cell.y || a.cell.x - b.cell.x)
    : [{ cell: { x: actor.pos.x, y: actor.pos.y }, cost: 0, prev: null, endOk: true }];
  const powers = actor.powers.map(p => p.def)
    .filter(p => p.kind === 'attack' && !!p.attack && powerUsable(s.state, actor, p, 'standard'))
    // 0.8.317 (Rhino Strike): a charge-only card is swung only as a charge's attack (`chargeCandidates`).
    .filter(p => !p.chargeOnly || p.charge === 'required')
    // 0.8.353 (T-TARGET): a card whose target line could not be read is refused by the engine — never planned.
    .filter(p => !p.targets.unread)
    .sort((a, b) => byCodePoint(a.id, b.id));
  const tgtFilter = (p: PowerDef): PowerDef['targets']['filter'] => p.targets.filter;

  for (const power of powers) {
    const value = s.values.get(power.id) ?? powerValue(actor, power);
    s.values.set(power.id, value);
    if (throttled(s, value)) continue;
    const kind = attackKindOf(power);
    const max = countOf(power);
    const enemyTargets = s.enemies.filter(e => sideOk(actor, e, tgtFilter(power), false));

    if (power.area.kind === 'melee' || power.area.kind === 'ranged') {
      const reach = power.area.kind === 'melee' ? meleeReachOf(actor, power) : rangedRangeOf(actor, power).normal;
      // Per target: the best cell to attack it from.
      for (const enemy of enemyTargets) {
        let best: { entry: ReachEntry; local: number; flank: boolean } | null = null;
        for (const entry of cells) {
          const d = footprintDistance(entry.cell, actor.sizeCells, enemy.pos, enemy.sizeCells);
          if (d > reach || d < 1) continue;
          // 0.8.317 (round 2, review): the height counts — a flyer or a ledge out of a swing's reach (or a shot's range)
          // is no candidate, so the planner picks another target or another power instead of a refused attack.
          if (vGapFrom(s, entry.cell, enemy) > reach) continue;
          if (!visibleTo(t, actor, enemy, entry.cell)) continue;
          if (kind === 'ranged' && !combatantsSee(t, ghostAt(actor, entry.cell), enemy)) continue;
          if (!lineOfEffectFrom(t, entry.cell, actor.sizeCells, enemy)) continue;
          const ghost = ghostAt(actor, entry.cell);
          // 0.8.353 (O-CONJ-D): a dream form of the actor's side flanks too ("Your dream form can flank with your allies").
          const flank = kind === 'melee' && (s.allies.some(al => al.id !== actor.id && canAct(al) && !isDazed(al) && flanks(ghost, al, enemy)) || flanksWithConjuration(s.state, ghost, enemy));
          const adjHere = adjacentEnemyAt(s, entry.cell);
          const role = actor.role ?? '';
          const kites = kind === 'ranged' && (role === 'artillery' || role === 'controller' || actor.side === 'party');
          let local = -entry.cost * 0.3 + (flank ? 4 : 0) - (moveProvokes(s, entry.cell) ? 2 : 0) - zoneCostAt(s, entry) - (endsProneAt(s, entry.cell) ? 2 : 0);
          if (kind === 'ranged') local -= adjHere ? 6 : 0;
          if (kites) local += Math.min(nearestEnemyDistance(s, entry.cell), 10) * 0.5;
          if (!best || local > best.local + 1e-9) best = { entry, local, flank };
        }
        if (!best) continue;
        const cell = best.entry.cell;
        const scored = [targetScore(s, power, enemy, cell, best.flank)];
        // Multi-target melee/ranged powers add the next best targets in range.
        if (max > 1) {
          for (const other of enemyTargets) {
            if (other.id === enemy.id || scored.length >= max) continue;
            // 0.8.353 (T-TARGET): "two creatures within 3 squares of each other" — only a partner the card allows.
            if (power.targets.mutual && !mutualPickAllows(scored.map(x => x.c), other, power.targets.mutual)) continue;
            const d = footprintDistance(cell, actor.sizeCells, other.pos, other.sizeCells);
            if (d > reach || d < 1 || vGapFrom(s, cell, other) > reach || !visibleTo(t, actor, other, cell)) continue;
            if (kind === 'ranged' && !combatantsSee(t, ghostAt(actor, cell), other)) continue;
            if (!lineOfEffectFrom(t, cell, actor.sizeCells, other)) continue;
            scored.push(targetScore(s, power, other, cell, false));
          }
        }
        const provokesAttack = kind === 'ranged' && (adjacentEnemyAt(s, cell) || followUpAt(s.state, s.t, actor, cell, 'ranged'));
        const ctx = makeCtx(s, power, cell, scored, best.entry.cost, false, 0, best.flank, provokesAttack);
        out.push({
          kind: 'attack', power, cell, moveCost: best.entry.cost, path: pathFromReach(s.reach, cell),
          targets: scored.map(x => x.c), score: s.playbook.scoreAttack(ctx) - throttlePenalty(s, value) - zoneCostAt(s, best.entry),
          note: best.flank ? ' (flanking)' : '',
        });
      }
    } else if (power.area.kind === 'closeBurst') {
      const size = power.area.size;
      for (const entry of cells) {
        const area = closeBurstCells(t, entry.cell, actor.sizeCells, size);
        // Review: the burst reaches as far up as across (the engine's band) — a flyer above it is not in it.
        const col = columnAt(s, entry.cell);
        const inside = combatantsInCells(s.state, area).filter(targetable).filter(c => inVerticalBand(c, col.low - size, col.high + size));
        const hit = inside.filter(c => c.side !== actor.side && sideOk(actor, c, tgtFilter(power), false) && visibleTo(t, actor, c, entry.cell));
        if (hit.length === 0) continue;
        const allyHits = tgtFilter(power) === 'creature' ? inside.filter(c => c.side === actor.side && c.id !== actor.id).length : 0;
        const scored = bestSubset(hit.map(e => targetScore(s, power, e, entry.cell, false)), max);
        const ctx = makeCtx(s, power, entry.cell, scored, entry.cost, false, allyHits, false, false);
        out.push({
          kind: 'attack', power, cell: entry.cell, moveCost: entry.cost, path: pathFromReach(s.reach, entry.cell),
          targets: max === Infinity ? [] : scored.map(x => x.c),
          score: s.playbook.scoreAttack(ctx) - throttlePenalty(s, value) - zoneCostAt(s, entry),
          note: hit.length > 1 ? ` (${hit.length} in the burst)` : '',
        });
      }
    } else if (power.area.kind === 'closeBlast') {
      const n = power.area.size;
      for (const entry of cells) {
        let best: { anchor: Cell; scored: ScoredTarget[]; allyHits: number; count: number } | null = null;
        for (let y = entry.cell.y - n; y <= entry.cell.y + actor.sizeCells; y++) {
          for (let x = entry.cell.x - n; x <= entry.cell.x + actor.sizeCells; x++) {
            const blast = closeBlastCells(t, entry.cell, actor.sizeCells, { x, y }, n);
            if (!blast.legal) continue;
            const col = columnAt(s, entry.cell);
            const inside = combatantsInCells(s.state, blast.cells).filter(targetable).filter(c => inVerticalBand(c, col.low - (n - 1), col.high + (n - 1)));
            const hit = inside.filter(c => c.side !== actor.side && sideOk(actor, c, tgtFilter(power), false));
            if (hit.length === 0) continue;
            const allyHits = tgtFilter(power) === 'creature' ? inside.filter(c => c.side === actor.side && c.id !== actor.id).length : 0;
            const count = hit.length * 10 - allyHits * 4;
            if (!best || count > best.count) best = { anchor: { x, y }, scored: hit.map(e => targetScore(s, power, e, entry.cell, false)), allyHits, count };
          }
        }
        if (!best) continue;
        const scored = bestSubset(best.scored, max);
        const ctx = makeCtx(s, power, entry.cell, scored, entry.cost, false, best.allyHits, false, false);
        out.push({
          kind: 'attack', power, cell: entry.cell, moveCost: entry.cost, path: pathFromReach(s.reach, entry.cell),
          targets: max === Infinity ? [] : scored.map(x => x.c), origin: best.anchor,
          score: s.playbook.scoreAttack(ctx) - throttlePenalty(s, value) - zoneCostAt(s, entry),
          note: best.scored.length > 1 ? ` (${best.scored.length} in the blast)` : '',
        });
      }
    } else if (power.area.kind === 'areaBurst') {
      const n = power.area.size;
      const within = power.area.within;
      for (const entry of cells) {
        let best: { origin: Cell; scored: ScoredTarget[]; allyHits: number; count: number } | null = null;
        for (const o of enemyTargets) {
          const origin = { x: o.pos.x, y: o.pos.y };
          const dist = footprintCells(entry.cell, actor.sizeCells).reduce((m, f) => Math.min(m, Math.max(Math.abs(f.x - origin.x), Math.abs(f.y - origin.y))), Infinity);
          if (dist > within) continue;
          // Review: centred on a creature, the burst is centred at its level (the engine's rule); the range counts it.
          const level = heightOf(o);
          const col = columnAt(s, entry.cell);
          if (Math.max(0, level - col.high, col.low - level) > within) continue;
          // 0.8.348 (D-SIGHT): the origin square at the height the burst is centred at, as the engine judges it.
          if (!sightToSquare(t, ghostAt(actor, entry.cell), origin, level)) continue;
          const area = areaBurstCells(t, origin, n);
          const inside = combatantsInCells(s.state, area).filter(targetable).filter(c => inVerticalBand(c, level - n, level + n));
          const hit = inside.filter(c => c.side !== actor.side && sideOk(actor, c, tgtFilter(power), true));
          if (hit.length === 0) continue;
          const allyHits = tgtFilter(power) === 'creature' ? inside.filter(c => c.side === actor.side).length : 0;
          const count = hit.length * 10 - allyHits * 6;
          if (!best || count > best.count) best = { origin, scored: hit.map(e => targetScore(s, power, e, entry.cell, false)), allyHits, count };
        }
        if (!best) continue;
        const scored = bestSubset(best.scored, max);
        const provokesAttack = adjacentEnemyAt(s, entry.cell) || followUpAt(s.state, s.t, actor, entry.cell, 'ranged');
        const ctx = makeCtx(s, power, entry.cell, scored, entry.cost, false, best.allyHits, false, provokesAttack);
        out.push({
          kind: 'attack', power, cell: entry.cell, moveCost: entry.cost, path: pathFromReach(s.reach, entry.cell),
          targets: max === Infinity ? [] : scored.map(x => x.c), origin: best.origin,
          score: s.playbook.scoreAttack(ctx) - throttlePenalty(s, value) - zoneCostAt(s, entry),
          note: best.scored.length > 1 ? ` (${best.scored.length} in the burst)` : '',
        });
      }
    }
  }
  return out;
}

/** Straight-ish charge leg from `from` to a square adjacent to `target`:
 *  greedy diagonal steps, each strictly closer, every step legal, cost
 *  within the walking speed and at least 2 squares. */
function chargeLeg(s: Situation, from: Cell, target: Combatant, speed: number): { path: Cell[]; cost: number } | null {
  const a = s.actor;
  const flying = a.moveMode === 'fly' || has(a, 'flying');
  const plates = armedPlates(s.state, a);
  // 0.8.351 (T-RULES): a charger knocked prone on the way makes no charge attack (`finishCharge`) — the leg
  // never steps into a square whose zone would knock it down (Phantom Chasm).
  // 0.8.353 (T-RULES2): …nor one whose zone stops it (immobilized: the charge ends short, no attack) or moves it away.
  const prone = chargeNoPass(s.state, a);
  const path: Cell[] = [];
  let cur = { x: from.x, y: from.y };
  let cost = 0;
  // pass69 (movement GAP-2): the leg is one path, so it carries the 1-2-1 diagonal count exactly, the way
  // planMove will price it.
  let diagonals = 0;
  let prevD = footprintDistance(cur, a.sizeCells, target.pos, target.sizeCells);
  let guard = 0;
  while (guard++ < 20) {
    if (prevD <= Math.max(1, a.reach) && path.length >= 2) {
      return lineOfEffectFrom(s.t, cur, a.sizeCells, target) ? { path, cost } : null;
    }
    if (prevD <= 1) return null; // adjacent already (or too close to charge)
    // Try the 8 steps; keep legal ones that strictly reduce distance; prefer the diagonal-toward step.
    const options: Array<{ cell: Cell; d: number; cost: number }> = [];
    for (const dir of DIRS) {
      const to = { x: cur.x + dir.x, y: cur.y + dir.y };
      const d = footprintDistance(to, a.sizeCells, target.pos, target.sizeCells);
      if (d >= prevD) continue;
      const last = d <= Math.max(1, a.reach);
      // A landing square with a wall (or a closed door leaf) between it and
      // the target is not a charge square: the engine refuses the attack.
      if (last && path.length + 1 >= 2 && !lineOfEffectFrom(s.t, to, a.sizeCells, target)) continue;
      const chk = checkStep(s.state, s.t, a, cur, to, flying, last, false, diagonals);
      if (!chk.ok || chk.hazard || plates.has(keyOf(to)) || footprintInto(prone, a, to)) continue;
      if (!last && !checkStep(s.state, s.t, a, cur, to, flying, false, false, diagonals).ok) continue;
      options.push({ cell: to, d, cost: chk.cost });
    }
    if (options.length === 0) return null;
    options.sort((p, q) => p.d - q.d || p.cost - q.cost || p.cell.y - q.cell.y || p.cell.x - q.cell.x);
    const step = options[0];
    if (step.cell.x !== cur.x && step.cell.y !== cur.y) diagonals += 1;
    cost += step.cost;
    if (cost > speed) return null;
    path.push(step.cell);
    cur = step.cell;
    prevD = step.d;
  }
  return null;
}

/** 0.8.353 (T-RULES2): the expected damage of the zone entries along a charge leg (each zone's price once, as the route
 *  search counts it). */
function chargeLegDamage(s: Situation, from: Cell, leg: Cell[]): number {
  if (s.dangers.size === 0) return 0;
  let prev = footprintDanger(s.dangers, s.actor, from)?.damage ?? 0;
  let total = 0;
  for (const c of leg) {
    const d = footprintDanger(s.dangers, s.actor, c)?.damage ?? 0;
    if (d > prev) total += d;
    prev = d;
  }
  return total;
}

export function chargeCandidates(s: Situation, allowMove: boolean): AttackCandidate[] {
  const { actor } = s;
  if (has(actor, 'prone') || !movementState(actor).canMove) return [];
  const out: AttackCandidate[] = [];
  const speed = movementState(actor).speedCap != null ? Math.min(actor.speed, movementState(actor).speedCap!) : actor.speed;
  if (speed < 2) return out;
  const basics = actor.powers.map(p => p.def).filter(p => p.kind === 'attack' && !!p.attack && (p.basic === 'melee' || p.chargeable) && p.area.kind === 'melee' && powerUsable(s.state, actor, p, 'standard'));
  if (basics.length === 0) return out;
  const starts: ReachEntry[] = [{ cell: { x: actor.pos.x, y: actor.pos.y }, cost: 0, prev: null, endOk: true }];
  if (allowMove) {
    const extra = [...s.reach.values()].filter(e => e.endOk && e.cost > 0).sort((a, b) => a.cost - b.cost || a.cell.y - b.cell.y || a.cell.x - b.cell.x).slice(0, 24);
    starts.push(...extra);
  }
  for (const power of basics) {
    const value = s.values.get(power.id) ?? powerValue(actor, power);
    s.values.set(power.id, value);
    if (throttled(s, value)) continue;
    for (const enemy of s.enemies) {
      if (!sideOk(actor, enemy, power.targets.filter, false)) continue;
      // Nobody charges a body on the floor: walking up and finishing it (a
      // declared coup de grace, which a Charge cannot carry) is the play.
      if (isHelpless(enemy)) continue;
      if (!enemy.status.seenBy.includes(actor.side) && !visibleTo(s.t, actor, enemy, actor.pos)) continue;
      let best: { start: ReachEntry; leg: { path: Cell[]; cost: number } } | null = null;
      for (const start of starts) {
        const leg = chargeLeg(s, start.cell, enemy, speed);
        if (!leg) continue;
        if (!best || start.cost + leg.cost < best.start.cost + best.leg.cost) best = { start, leg };
      }
      if (!best) continue;
      const end = best.leg.path[best.leg.path.length - 1];
      // 0.8.317 (round 2, review): a charge ends in a square it can attack FROM — a flyer above its reach is not one.
      if (vGapFrom(s, end, enemy) > Math.max(1, meleeReachOf(actor, power))) continue;
      const ghost = ghostAt(actor, end);
      const flank = s.allies.some(al => al.id !== actor.id && canAct(al) && !isDazed(al) && flanks(ghost, al, enemy)) || flanksWithConjuration(s.state, ghost, enemy);
      const scored = targetScore(s, power, enemy, end, flank);
      scored.hitChance = Math.min(0.95, scored.hitChance + 0.05); // +1 charge
      const ctx = makeCtx(s, power, end, [scored], best.start.cost + best.leg.cost, true, 0, flank, false);
      ctx.provokesOnMove = moveProvokes(s, best.start.cell) || moveProvokes(s, best.leg.path[0]);
      out.push({
        kind: 'charge', power, cell: best.start.cell, moveCost: best.start.cost, path: pathFromReach(s.reach, best.start.cell),
        chargePath: best.leg.path, targets: [enemy], score: s.playbook.scoreAttack(ctx) - throttlePenalty(s, value) - zoneCostAt(s, best.start) - chargeLegDamage(s, best.start.cell, best.leg.path) * 0.75,
        note: ' (charging)',
      });
    }
  }
  return out;
}

/** Support candidates: powers that heal allies (standard or minor). */
export function supportCandidates(s: Situation, need: 'standard' | 'minor'): ExtraCandidate[] {
  const { actor, t } = s;
  const out: ExtraCandidate[] = [];
  const powers = actor.powers.map(p => p.def).filter(p => powerUsable(s.state, actor, p, need)).sort((a, b) => byCodePoint(a.id, b.id));
  for (const power of powers) {
    const value = s.values.get(power.id) ?? powerValue(actor, power);
    s.values.set(power.id, value);
    if (!value.healsAllies || value.heal <= 0) continue;
    const range = power.area.kind === 'closeBurst' ? power.area.size : power.area.kind === 'ranged' ? power.area.range : power.area.kind === 'melee' ? 1 : 5;
    const allowUnconscious = [...power.hit, ...power.effect].some(e => e.kind === 'heal' && e.allowUnconscious);
    for (const ally of s.allies) {
      if (ally.id === actor.id && power.targets.filter === 'ally') continue;
      if (ally.status.dead) continue;
      const dying = ally.status.dying;
      if (dying && !allowUnconscious) continue;
      if (!dying && ally.hp > ally.bloodiedValue) continue;
      const d = footprintDistance(actor.pos, actor.sizeCells, ally.pos, ally.sizeCells);
      if (d > range) continue;
      if (power.area.kind === 'ranged' && !combatantsSee(t, actor, ally)) continue;
      const surgeHeal = [...power.hit, ...power.effect].some(e => e.kind === 'heal' && e.surge);
      if (surgeHeal && ally.surges <= 0) continue;
      const amount = surgeHeal ? ally.surgeValue + Math.max(0, value.heal - Math.floor(actor.maxHp / 4)) : value.heal;
      const frac = Math.max(0, ally.hp) / ally.maxHp;
      const score = usageValue(value.usage) + amount * 0.9 + (dying ? 12 : frac <= 0.25 ? 4 : 0) + (ally.kind !== 'monster' && ally.role === 'leader' ? 1 : 0);
      out.push({
        command: { type: 'UsePower', actorId: actor.id, powerId: power.id, targetIds: [ally.id] },
        score,
        rationale: `${power.name} on ${ally.name}`,
      });
    }
  }
  return out;
}

/** Minor-action attacks (dragon bites, tail jabs) from the current cell. */
export function minorAttackCandidates(s: Situation): ExtraCandidate[] {
  const { actor, t } = s;
  const out: ExtraCandidate[] = [];
  const powers = actor.powers.map(p => p.def).filter(p => p.kind === 'attack' && !!p.attack && powerUsable(s.state, actor, p, 'minor')).sort((a, b) => byCodePoint(a.id, b.id));
  for (const power of powers) {
    const value = s.values.get(power.id) ?? powerValue(actor, power);
    s.values.set(power.id, value);
    if (throttled(s, value)) continue;
    if (power.area.kind !== 'melee' && power.area.kind !== 'ranged') continue;
    const reach = power.area.kind === 'melee' ? meleeReachOf(actor, power) : rangedRangeOf(actor, power).normal;
    for (const enemy of s.enemies) {
      if (!sideOk(actor, enemy, power.targets.filter, false)) continue;
      const d = footprintDistance(actor.pos, actor.sizeCells, enemy.pos, enemy.sizeCells);
      if (d > reach || d < 1) continue;
      if (!visibleTo(t, actor, enemy, actor.pos)) continue;
      if (power.area.kind === 'ranged' && !combatantsSee(t, actor, enemy)) continue;
      const st = targetScore(s, power, enemy, actor.pos, false);
      const score = usageValue(value.usage) + (value.avgDamage + value.control) * st.hitChance - throttlePenalty(s, value);
      out.push({ command: { type: 'Attack', actorId: actor.id, powerId: power.id, targetIds: [enemy.id] }, score, rationale: `${power.name} at ${enemy.name}` });
    }
  }
  return out;
}

// ── S7 (Phase 7): companions and summons ─────────────────────────────────

/** A minor-action card that conjures the actor's companion (Call Spirit Companion) while none is up: the spirit
 *  powers need it present. It is placed beside the nearest enemy the card's range reaches, else beside the actor. */
export function companionCallCandidates(s: Situation): ExtraCandidate[] {
  const { actor, t } = s;
  const out: ExtraCandidate[] = [];
  if (spiritOf(s.state, actor.id)) return out;
  const powers = actor.powers.map(p => p.def).filter(p => p.effect.some(e => e.kind === 'conjure' && !!e.companion) && powerUsable(s.state, actor, p, 'minor')).sort((a, b) => byCodePoint(a.id, b.id));
  const ghost = { ...actor, id: '__call__', sizeCells: 1 } as Combatant;
  const free = (c: Cell): boolean => canOccupy(s.state, t, ghost, c).ok && !s.state.conjurations.some(x => x.cells.includes(keyOf(c)));
  for (const power of powers) {
    const label = (power.effect.find(e => e.kind === 'conjure') as Extract<Effect, { kind: 'conjure' }>).label;
    const range = power.area.kind === 'closeBurst' ? power.area.size : power.area.kind === 'ranged' ? power.area.range : power.area.kind === 'areaBurst' ? power.area.within : 1;
    let origin: Cell | null = null;
    const nearest = [...s.enemies].sort((a, b) => footprintDistance(actor.pos, actor.sizeCells, a.pos, a.sizeCells) - footprintDistance(actor.pos, actor.sizeCells, b.pos, b.sizeCells) || byCodePoint(a.id, b.id))[0];
    if (nearest) {
      let best: { c: Cell; d: number } | null = null;
      for (const f of footprintCells(nearest.pos, nearest.sizeCells)) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const c = { x: f.x + dx, y: f.y + dy };
        if ((dx === 0 && dy === 0) || !free(c)) continue;
        const d = footprintDistance(actor.pos, actor.sizeCells, c, 1);
        if (d > range || !sightToSquare(t, actor, c, s.state.battlefield.elevation?.[keyOf(c)] ?? 0)) continue;
        if (!best || d < best.d) best = { c, d };
      }
      origin = best?.c ?? null;
    }
    if (!origin) {
      for (let dx = -1; dx <= 1 && !origin; dx++) for (let dy = -1; dy <= 1 && !origin; dy++) {
        const c = { x: actor.pos.x + dx, y: actor.pos.y + dy };
        if (!(dx === 0 && dy === 0) && free(c)) origin = c;
      }
    }
    out.push({ command: { type: 'UsePower', actorId: actor.id, powerId: power.id, ...(origin ? { origin } : {}) }, score: 6, rationale: `calls ${label}` });
  }
  return out;
}

/** The attacks of the creatures the actor owns that act on its turn (a summon's command, the beast's bite), from
 *  where they stand — candidates beside the actor's own for the standard action, paid from the actor's budget. */
export function ownedAttackCandidates(s: Situation, playbook: Playbook): AttackCandidate[] {
  const out: AttackCandidate[] = [];
  for (const pet of ownedCreatures(s.state, s.actor.id).filter(actsOnOwnersTurn)) {
    if (whyCannotAct(pet) || (pet.companion?.sharedMovement && companionCommandState(s.state, pet)?.mode !== 'commanded')) continue;
    const s2 = buildSituation(s.state, pet, playbook, false);
    for (const c of attackCandidates(s2, false)) out.push({ ...c, actor: pet, note: `${c.note} (${pet.name})` });
  }
  return out;
}

// ── The monster playbook (MM3 roles) ──────────────────────────────────────

const ROLE_VERBS: Record<string, string> = {
  brute: 'wades in', soldier: 'holds the line', skirmisher: 'darts through the fray',
  artillery: 'keeps its distance', lurker: 'strikes from the shadows', controller: 'shapes the battlefield',
};
const CHARGE_ROLE_BONUS: Record<string, number> = { brute: 2, skirmisher: 1, soldier: 0.5, artillery: 0, lurker: 0.5, controller: 0 };
const OA_MOVE_PENALTY: Record<string, number> = { brute: 1.5, skirmisher: 3, soldier: 5, artillery: 5, lurker: 3.5, controller: 5 };
const OA_ATTACK_PENALTY: Record<string, number> = { brute: 4, skirmisher: 4, soldier: 4, artillery: 8, lurker: 4, controller: 6 };

function defendersAdjacentTo(state: EncounterState, target: Combatant, attackerSide: string): number {
  return Object.values(state.combatants).filter(c => !c.status.dead && !c.status.removed && c.kind !== 'object' && c.side !== attackerSide && c.id !== target.id
    && footprintDistance(c.pos, c.sizeCells, target.pos, target.sizeCells) <= 1).length;
}

function alliesAdjacentTo(state: EncounterState, target: Combatant, side: string): number {
  return Object.values(state.combatants).filter(c => !c.status.dead && !c.status.removed && c.kind !== 'object' && c.side === side
    && footprintDistance(c.pos, c.sizeCells, target.pos, target.sizeCells) <= 1).length;
}

/** The shared spine every role uses: expected damage × hit odds, summed
 *  over targets, plus the usage bump, minus opportunity-attack risk. */
export function baseAttackScore(ctx: ScoreCtx): number {
  let score = usageValue(ctx.value.usage);
  for (const tg of ctx.targets) {
    score += ctx.value.avgDamage * tg.hitChance + ctx.value.missDamage * (1 - tg.hitChance);
    if (ctx.value.control > 0) score += Math.min(6, ctx.value.control) * (0.4 + tg.hitChance);
  }
  if (ctx.targets.length === 0) score += ctx.value.avgDamage * 0.5; // "each" area with no listed targets
  score += ctx.hazardShoveTargets * 2.5;
  score -= ctx.allyHits * 4;
  if (ctx.charge) score += 0.5;
  return score;
}

export function monsterPlaybook(roleIn: string | null | undefined): Playbook {
  const role = roleIn && ROLE_VERBS[roleIn] ? roleIn : 'brute';
  return {
    label: role,
    throttle: true,
    guardRange: GUARD_RANGE,
    scoreAttack(ctx) {
      let s = baseAttackScore(ctx);
      const a = ctx.actor;
      if (ctx.provokesOnMove) s -= OA_MOVE_PENALTY[role] ?? 3;
      if (ctx.provokesOnAttack) s -= OA_ATTACK_PENALTY[role] ?? 4;
      if (a.groupRole === 'minion' && (ctx.provokesOnMove || ctx.provokesOnAttack)) s -= 8;
      switch (role) {
        case 'brute':
          for (const tg of ctx.targets) if (tg.c.hp <= tg.c.bloodiedValue) s += 2;
          s -= ctx.moveCost * 0.3;
          break;
        case 'soldier':
          for (const tg of ctx.targets) {
            if (tg.c.marks.markedBy === a.id) s += 6;
            if (footprintDistance(a.pos, a.sizeCells, tg.c.pos, tg.c.sizeCells) <= 1) s += 1;
          }
          break;
        case 'skirmisher':
          if (ctx.gainsFlank) s += 4;
          s += Math.min(ctx.moveCost, 4) * 0.6;
          for (const tg of ctx.targets) if (defendersAdjacentTo(ctx.state, tg.c, a.side) <= 1) s += 2;
          break;
        case 'artillery':
          s += Math.min(ctx.nearestEnemyDistance, 10) * 0.5;
          s -= Math.max(0, ctx.moveCost - 1) * 0.7;
          for (const tg of ctx.targets) s += (20 - tg.defense) * 0.15;
          break;
        case 'lurker':
          if (a.status.hidden) s += 5;
          for (const tg of ctx.targets) if (alliesAdjacentTo(ctx.state, tg.c, tg.c.side) === 0) s += 3;
          break;
        case 'controller':
          s += ctx.targets.length * ctx.targets.length * 1.5;
          if (ctx.value.control > 0) s += 2;
          break;
      }
      if (a.groupRole === 'minion') for (const tg of ctx.targets) s += Math.min(2, alliesAdjacentTo(ctx.state, tg.c, a.side)) * 1.2;
      if (ctx.charge) s += CHARGE_ROLE_BONUS[role] ?? 0;
      return s;
    },
    standardExtras(state, actor, h) {
      // Brutes read the room: a shove that ends in the fire or over a ledge
      // beats another swing (RC p.240 bull rush; the engine's forced move
      // already prefers a hazard square when a monster chooses).
      if (role !== 'brute') return [];
      const hazard = new Set(state.battlefield.hazard);
      const pits = state.battlefield.fallDepth ?? {};
      const usablePowers = actor.powers.map(p => p.def).filter(p => p.kind === 'attack' && !!p.attack && h.usable(p));
      // A monster that carries its own shove uses the power, not the verb.
      if (usablePowers.some(p => h.powerValue(p).forcedMove)) return [];
      const basic = usablePowers.find(p => p.basic === 'melee') ?? usablePowers[0];
      const out: ExtraCandidate[] = [];
      for (const e of h.adjacentEnemies(actor)) {
        const behind = { x: e.pos.x + Math.sign(e.pos.x - actor.pos.x), y: e.pos.y + Math.sign(e.pos.y - actor.pos.y) };
        const k = keyOf(behind);
        const intoFire = hazard.has(k);
        const intoPit = (pits[k] ?? 0) > 0;
        if (!intoFire && !intoPit) continue;
        const value = basic ? h.powerValue(basic) : null;
        const hit = basic ? h.hitChance(basic, e, actor.pos, false).hitChance : 0.5;
        const swing = value ? usageValue(value.usage) + value.avgDamage * hit : 4;
        out.push({
          command: { type: 'BullRush', actorId: actor.id, targetId: e.id },
          score: swing + 6,
          rationale: `${actor.name} shoves ${e.name} into the ${intoFire ? 'fire' : 'pit'}`,
        });
      }
      return out;
    },
    minorActions(state, actor, h) {
      void state; void h;
      void actor;
      return []; // support + minor attacks are gathered by the core
    },
    reposition(state, actor, h, rng) {
      void rng;
      // Artillery and controllers step out of melee after shooting; lurkers
      // melt away on even rounds (strike-then-slip keeps kiting honest).
      const adjacent = h.adjacentEnemies(actor);
      if (adjacent.length === 0) return null;
      const ms = movementState(actor);
      if (!ms.canMove) return null;
      if (role === 'artillery' || role === 'controller') {
        if (!ms.canShift) return null;
        let best: { cell: Cell; d: number } | null = null;
        for (const e of h.reach.values()) {
          if (e.cost !== 1 || !e.endOk) continue;
          if (Math.max(Math.abs(e.cell.x - actor.pos.x), Math.abs(e.cell.y - actor.pos.y)) !== 1) continue;
          const d = h.enemies.reduce((m, en) => Math.min(m, footprintDistance(e.cell, actor.sizeCells, en.pos, en.sizeCells)), 99);
          if (d <= 1) continue;
          if (!best || d > best.d) best = { cell: e.cell, d };
        }
        if (best) return { path: [best.cell], mode: 'shift', rationale: `${actor.name} steps back` };
        // No single step reaches clear air: walk out of melee instead (the
        // opportunity attack is the price of not being pinned all fight).
        let walk: { cell: Cell; d: number; cost: number } | null = null;
        for (const e of h.reach.values()) {
          if (!e.endOk || e.cost === 0) continue;
          const d = h.enemies.reduce((m, en) => Math.min(m, footprintDistance(e.cell, actor.sizeCells, en.pos, en.sizeCells)), 99);
          if (d <= 1) continue;
          if (!walk || d > walk.d || (d === walk.d && e.cost < walk.cost)) walk = { cell: e.cell, d, cost: e.cost };
        }
        return walk ? { path: h.pathTo(walk.cell), mode: 'walk', rationale: `${actor.name} backs out of melee` } : null;
      }
      if (role === 'lurker' && state.round % 2 === 0) {
        let best: { cell: Cell; d: number } | null = null;
        for (const e of h.reach.values()) {
          if (!e.endOk) continue;
          const d = h.enemies.reduce((m, en) => Math.min(m, footprintDistance(e.cell, actor.sizeCells, en.pos, en.sizeCells)), 99);
          if (!best || d > best.d) best = { cell: e.cell, d };
        }
        return best && best.d > 1 ? { path: h.pathTo(best.cell), mode: 'walk', rationale: `${actor.name} melts away` } : null;
      }
      return null;
    },
    wantsActionPoint(state, actor) {
      void state;
      return (actor.groupRole === 'elite' || actor.groupRole === 'solo') && actor.hp <= actor.bloodiedValue;
    },
  };
}

// ── Decisions ─────────────────────────────────────────────────────────────

/** Answer a pending decision for a brain-controlled combatant. */
export function answerDecision(state: EncounterState, d: Decision, rng: Rng): Command {
  void rng;
  const actor = state.combatants[d.forId];
  switch (d.kind) {
    case 'reaction': case 'attackRoll': case 'attackHit': {
      // A stage-one window opens only when the roll would miss, so a bot
      // always takes its reroll; a stage-two window is answered like any
      // reaction (the first legal option, else decline).
      const opt = d.options[0];
      if (!opt || !actor || immediateSpent(actor) && opt.actionCost !== 'free' && opt.actionCost !== 'none') {
        return { type: 'DeclineReaction', actorId: d.forId, decisionId: d.id };
      }
      return opt.actionCost === 'immediateInterrupt' || d.kind === 'attackRoll' || (d.kind === 'attackHit' && d.side === 'defender')
        ? { type: 'Interrupt', actorId: d.forId, decisionId: d.id, powerId: opt.powerId }
        : { type: 'React', actorId: d.forId, decisionId: d.id, powerId: opt.powerId };
    }
    case 'opportunityAttack':
      return { type: 'TakeOA', actorId: d.forId, decisionId: d.id };
    case 'forcedMoveDestination': {
      const hazard = new Set(state.battlefield.hazard);
      const source = actor?.pos ?? { x: 0, y: 0 };
      const mover = state.combatants[d.moverId];
      const allies = Object.values(state.combatants).filter(c => mover && c.side === mover.side && c.id !== mover.id && !c.status.dead);
      let best: { cell: Cell; score: number } | null = null;
      for (const c of d.candidates) {
        let score = hazard.has(keyOf(c)) ? 100 : 0;
        score += Math.max(Math.abs(c.x - source.x), Math.abs(c.y - source.y)); // away from me
        score += allies.reduce((m, al) => Math.min(m, Math.max(Math.abs(c.x - al.pos.x), Math.abs(c.y - al.pos.y))), 9) * 0.5; // isolate
        if (!best || score > best.score) best = { cell: c, score };
      }
      return best
        ? { type: 'ChooseForcedMoveDestination', actorId: d.forId, decisionId: d.id, cell: best.cell }
        : { type: 'ResolveDecision', actorId: d.forId, decisionId: d.id, choice: 'default' };
    }
    case 'knockOut':
      return { type: 'KnockOut', actorId: d.forId, decisionId: d.id, choice: 'kill' };
    case 'savePrompt':
      return { type: 'RollSave', actorId: d.forId, effectId: d.effectId, decisionId: d.id };
    // pass69 (GAP-7): a brain-run creature takes the FIRST printed branch of an "either x or y" — the engine's
    // own default, and the behaviour every simulated run had before a seat could be asked.
    case 'chooseEffect':
      return d.options[0]
        ? { type: 'ChooseEffect', actorId: d.forId, decisionId: d.id, option: d.options[0].key }
        : { type: 'ResolveDecision', actorId: d.forId, decisionId: d.id, choice: 'default' };
    case 'chooseTarget': {
      const cands = d.candidates.map(id => state.combatants[id]).filter((c): c is Combatant => !!c);
      cands.sort((a, b) => a.hp - b.hp || byCodePoint(a.id, b.id));
      return cands[0]
        ? { type: 'ChooseTarget', actorId: d.forId, decisionId: d.id, targetId: cands[0].id }
        : { type: 'ResolveDecision', actorId: d.forId, decisionId: d.id, choice: 'default' };
    }
    // S5: a move's destination window — the brain keeps its heuristic (the engine's default pick).
    case 'moveDestination':
    // 0.8.309: a mid-line blast's anchor — the brain keeps the engine's best placement, which is the one it
    // took before any seat could be asked, so a simulated run is unchanged.
    case 'areaAnchor':
    // pass69 (the party's short rest): a brain-run hero is never OFFERED a rest window (the engine spends the
    // standing policy for it), but if one ever reached a bot it takes that same policy.
    case 'restSurges':
    case 'hazardEntry': case 'dominatedAction': case 'doubleMove':
      return { type: 'ResolveDecision', actorId: d.forId, decisionId: d.id, choice: 'default' };
  }
}

// ── Situation and helpers ─────────────────────────────────────────────────

function buildSituation(state: EncounterState, rawActor: Combatant, playbook: Playbook, allowMove: boolean): Situation {
  // S12 measured a SQUEEZING creature from a space one size smaller, because a squeeze could end with the whole space on
  // the enemy in front of it ("inside my space", and it never swung). 0.8.353 (T-ENGINE-MISC): a squeeze never ends with
  // the whole space on a creature (squeezeEnd1106.ts), and the engine measures reach, adjacency and every other creature's
  // moves from the whole space — so the planner does too (the narrowed body read an enemy beside the whole space as two
  // squares away, and the squeezer stood in the corridor).
  // 0.8.354 (squeezeSpace1110.ts): the engine now gives a squeezing creature its SQUEEZED space (`sizeCells`, with the full
  // size in `squeezedFrom`), so the raw combatant is still exactly what the engine measures from; its walks are planned with
  // the full body by the placement tests themselves (`movingBody`), its squeezes with the narrowed one.
  const actor: Combatant = rawActor;
  const t = buildTerrain(state.battlefield, state.zones);
  const living = Object.values(state.combatants).filter(c => !c.status.dead && !c.status.removed && c.kind !== 'object');
  // Session E doctrine: monsters leave a downed hero to their death saves
  // and turn to standing targets unless the tier allows a coup de grace
  // (options.monstersCoupDeGrace, Legend only).
  const leaveHelpless = actor.side === 'enemy' && !state.options.monstersCoupDeGrace;
  const enemies = living.filter(c => c.side !== actor.side && targetable(c) && (c.status.seenBy.includes(actor.side) || combatantsSee(t, actor, c)) && !hiddenFrom(c, actor) && !(leaveHelpless && isHelpless(c)))
    .sort((a, b) => byCodePoint(a.id, b.id));
  const allies = living.filter(c => c.side === actor.side).sort((a, b) => byCodePoint(a.id, b.id));
  const hazardCells = state.battlefield.hazard.map(k => { const [x, y] = k.split(',').map(Number); return { x, y }; }).sort((a, b) => a.x - b.x || a.y - b.y);
  const ms = movementState(actor);
  const speed = ms.canMove && !ms.mustCrawl ? (ms.speedCap != null ? Math.min(actor.speed, ms.speedCap) : actor.speed) : 0;
  const reach = allowMove && speed > 0 ? reachableSquares(state, t, actor, speed) : reachableSquares(state, t, actor, 0);
  const heroes = enemies.filter(c => c.side === 'party');
  const tinyParty = actor.side === 'enemy' && heroes.length <= 2 && heroes.length > 0;
  const hardCCActive = heroes.some(e => has(e, 'stunned') || has(e, 'dominated'));
  const loneDazed = heroes.length === 1 && has(heroes[0], 'dazed');
  return { state, t, actor, enemies, allies, hazardCells, reach, playbook, tinyParty, hardCCActive, loneDazed, values: new Map(), threat: new Map(), dangers: zoneDangerCells(state, actor) };
}

function helpersOf(s: Situation): BrainHelpers {
  return {
    terrain: s.t,
    enemies: s.enemies,
    allies: s.allies,
    distance: (a, b) => footprintDistance(a.pos, a.sizeCells, b.pos, b.sizeCells),
    adjacentEnemies: (c) => s.enemies.filter(e => footprintDistance(c.pos, c.sizeCells, e.pos, e.sizeCells) <= 1),
    powerValue: (p) => { const v = s.values.get(p.id) ?? powerValue(s.actor, p); s.values.set(p.id, v); return v; },
    hitChance: (p, target, fromCell, ca) => { const st = targetScore(s, p, target, fromCell, ca); return { hitChance: st.hitChance, defense: st.defense }; },
    usable: (p) => powerUsable(s.state, s.actor, p, p.action === 'minor' ? 'minor' : p.action === 'move' ? 'move' : p.action === 'free' ? 'free' : 'standard'),
    reach: s.reach,
    pathTo: (cell) => pathFromReach(s.reach, cell),
  };
}

/** Stable signature for a command (the driver's rejection memory). */
export function commandSignature(cmd: Command): string {
  switch (cmd.type) {
    case 'Move': return `Move:${cmd.mode}:${cmd.path.map(keyOf).join('>')}`;
    case 'Charge': return `Charge:${cmd.targetId}:${cmd.path.map(keyOf).join('>')}`;
    case 'Attack': case 'UsePower': return `${cmd.type}:${cmd.powerId}:${(cmd.targetIds ?? []).join(',')}:${cmd.origin ? keyOf(cmd.origin) : ''}`;
    case 'Sustain': return `Sustain:${cmd.effectId}`;
    default: return `${cmd.type}:${JSON.stringify(cmd)}`;
  }
}

function legal(state: EncounterState, cmd: Command, avoid?: Set<string>): boolean {
  if (avoid?.has(commandSignature(cmd))) return false;
  return propose(state, cmd).legal;
}

function pickBest<T extends { score: number }>(cands: T[], rng: Rng, key: (c: T) => string): T | null {
  if (cands.length === 0) return null;
  const sorted = [...cands].sort((a, b) => b.score - a.score || byCodePoint(key(a), key(b)));
  const top = sorted.filter(c => c.score >= sorted[0].score - EPSILON);
  return top[Math.floor(rng() * top.length)] ?? sorted[0];
}

function candidateSignature(c: AttackCandidate): string {
  return `${c.actor ? `${c.actor.id}:` : ''}${c.kind}:${c.power.id}:${keyOf(c.cell)}:${c.targets.map(t => t.id).join(',')}:${c.origin ? keyOf(c.origin) : ''}`;
}

function firstCommandOf(actor: Combatant, c: AttackCandidate): Command {
  if (c.moveCost > 0 && c.path.length > 0) {
    // A one-square step is a shift when the creature can shift: it never
    // provokes, the way a real table plays a step out of reach.
    const shift = c.path.length === 1 && c.moveCost === 1 && movementState(actor).canShift;
    return { type: 'Move', actorId: actor.id, path: c.path, mode: shift ? 'shift' : 'walk' };
  }
  if (c.kind === 'charge') return { type: 'Charge', actorId: actor.id, targetId: c.targets[0].id, path: c.chargePath ?? [], powerId: c.power.id };
  // A helpless target only reaches a monster's candidate list when the tier
  // allows a coup de grace (buildSituation), so declare it.
  const coup = actor.side === 'enemy' && c.targets.length === 1 && c.power.area.kind === 'melee' && isHelpless(c.targets[0]);
  return {
    type: 'Attack', actorId: actor.id, powerId: c.power.id,
    ...(c.targets.length ? { targetIds: c.targets.map(t => t.id) } : {}),
    ...(c.origin ? { origin: c.origin } : {}),
    ...(coup ? { options: { coupDeGrace: true } } : {}),
  };
}

/**
 * 0.8.348 (D-SIGHT; owed since 0.8.331): a charge the brain chose walks the LEAST PROVOKING legal lane to the same end
 * square — the engine's own lane search (`chargeRouteTo`: every square one closer, fewest hazards, then the fewest
 * creatures whose opportunity attacks it provokes, judged with the charger planned onto each square it leaves, then the
 * cheapest). The brain's own leg is a greedy diagonal that knows nothing of who threatens what. A lane over an armed
 * pressure plate (which the brain's leg already avoids) or one the engine refuses keeps the brain's leg.
 */
function quietChargeLane(state: EncounterState, cmd: Command, avoid?: Set<string>): Command {
  if (cmd.type !== 'Charge' || cmd.path.length < 2) return cmd;
  const actor = state.combatants[cmd.actorId];
  const target = state.combatants[cmd.targetId];
  if (!actor || !target) return cmd;
  const ctx = new Ctx(state, { die: () => 1 }, state.lastCmd + 1);
  const end = cmd.path[cmd.path.length - 1];
  const lane = chargeRouteTo(ctx, actor, target, end, false);
  if (!lane || (lane.length === cmd.path.length && lane.every((p, i) => p.x === cmd.path[i].x && p.y === cmd.path[i].y))) return cmd;
  const plates = armedPlates(state, actor);
  if (lane.some(p => plates.has(keyOf(p)))) return cmd;
  // 0.8.351 (T-RULES): nor one through a zone that would knock the charger prone (no charge attack then).
  // 0.8.353 (T-RULES2): …or stop it, or move it away.
  const prone = chargeNoPass(state, actor);
  if (lane.some(p => footprintInto(prone, actor, p))) return cmd;
  const quiet: Command = { ...cmd, path: lane };
  const was = propose(state, cmd);
  const now = propose(state, quiet);
  if (!now.legal || (avoid && avoid.has(commandSignature(quiet)))) return cmd;
  return now.provokes.length < was.provokes.length ? quiet : cmd;
}

/**
 * 0.8.317 (round 2, review): a creature that can FLY, beside an enemy that is up in the air (or below it) out of its
 * reach, climbs or dives into reach — a move action, or the rest of a flight already under way — and swings on the
 * next command. Asked only when no attack is on offer without it (the planner prefers another target or a ranged or
 * area power it can use now). Hovering above a reach-1 monster that cannot fly is out of its reach, and stays so.
 */
function climbIntoReach(s: Situation, avoid?: Set<string>): BrainStep | null {
  const a = s.actor;
  if (flySpeedOf(a) <= 0) return null;
  const mip = a.actions.moveInProgress;
  if (a.actions.move <= 0 && !(mip?.mode === 'fly' && mip.remaining > 0)) return null;
  const melee = a.powers.map(p => p.def).filter(p => p.kind === 'attack' && !!p.attack && p.area.kind === 'melee' && powerUsable(s.state, a, p, 'standard'));
  if (!melee.length) return null;
  const here = { x: a.pos.x, y: a.pos.y };
  const now = Math.max(0, a.altitude ?? 0);
  const col = columnAt(s, here);
  let best: { alt: number; enemy: Combatant } | null = null;
  for (const e of s.enemies) {
    for (const p of melee) {
      const reach = meleeReachOf(a, p);
      const d = footprintDistance(here, a.sizeCells, e.pos, e.sizeCells);
      if (d > reach || d < 1) continue;
      if (vGapFrom(s, here, e) <= reach) continue;
      const alt = heightOf(e) > col.high ? now + (heightOf(e) - col.high - reach) : Math.max(0, now - (col.low - topOf(e) - reach));
      if (!best || Math.abs(alt - now) < Math.abs(best.alt - now) || (Math.abs(alt - now) === Math.abs(best.alt - now) && e.id < best.enemy.id)) best = { alt, enemy: e };
    }
  }
  if (!best) return null;
  const cmd: Command = { type: 'ChangeAltitude', actorId: a.id, altitude: best.alt };
  return legal(s.state, cmd, avoid) ? { command: cmd, rationale: `${a.name} flies ${best.alt > now ? 'up' : 'down'} to reach ${best.enemy.name}` } : null;
}

/** 0.8.348 (F-ALT): what the altitude habits (brainAltitude.ts) read from the planner. */
function altitudeDeps(s: Situation, avoid?: Set<string>): AltitudeBrainDeps {
  return {
    t: s.t,
    legal: cmd => legal(s.state, cmd, avoid),
    meleeReach: p => meleeReachOf(s.actor, p),
    usable: p => powerUsable(s.state, s.actor, p, 'standard'),
  };
}

/** 0.8.317 (round 2, review): can the actor do anything about this enemy at all — reach it where it is (up in the air
 *  or on a ledge), fly to it, or shoot or blast it? A hovering hero above a reach-1 monster with no ranged power is
 *  not worth closing on: the monster goes after somebody it can hit. */
function canEngage(s: Situation, e: Combatant): boolean {
  const a = s.actor;
  if (flySpeedOf(a) > 0) return true;
  if (vGapFrom(s, { x: a.pos.x, y: a.pos.y }, e) <= Math.max(1, a.reach)) return true;
  return a.powers.some(p => p.def.kind === 'attack' && !!p.def.attack && p.def.area.kind !== 'melee' && p.def.area.kind !== 'personal'
    && powerUsable(s.state, a, p.def, 'standard'));
}

// ── Dominated turns (Appendix D #28) ──────────────────────────────────────

/**
 * A TURRET's turn (Session F): stationary artillery. It never moves,
 * never charges, never hides and never opens a door — it fires its one
 * power at the nearest legal enemy it can see and otherwise ends its
 * turn. Legality (range, line of sight, targetability, the action) is
 * the engine's word, not ours: every candidate goes through `propose`.
 */
function turretStep(state: EncounterState, actor: Combatant, avoid?: Set<string>): BrainStep | null {
  const powers = actor.powers.filter(p => !p.expended && p.def.attack).map(p => p.def);
  if (powers.length === 0 || actor.actions.standard <= 0) return null;
  const targets = Object.values(state.combatants)
    .filter(c => c.side !== actor.side && c.kind !== 'object' && !c.status.dead && !c.status.removed)
    .sort((a, b) =>
      footprintDistance(actor.pos, actor.sizeCells, a.pos, a.sizeCells)
      - footprintDistance(actor.pos, actor.sizeCells, b.pos, b.sizeCells)
      || byCodePoint(a.id, b.id));
  for (const power of powers) {
    for (const tg of targets) {
      const cmd: Command = { type: 'Attack', actorId: actor.id, powerId: power.id, targetIds: [tg.id] };
      if (legal(state, cmd, avoid)) return { command: cmd, rationale: `${actor.name} fires: ${power.name} at ${tg.name}` };
    }
  }
  return null;
}

/** A dominated creature's one action: the dominator's pick — the strongest
 *  at-will attack against the nearest of the creature's own allies.
 *
 *  RC p.230, Dominated: "the dominator chooses a single action for the creature to take on the creature's
 *  turn: a standard, a move, a minor, or a free action. The only powers and other game features that the
 *  dominator can make the creature use are ones that can be used at will". 0.8.307
 *  ("eventually would be nice to have it MBA itself or otherwise use its basics"):
 *  the walk the fallback chose was legal, but it was chosen whenever no ally stood in reach, and it walked
 *  the creature TOWARD its friends through a threatened square. A basic attack is an at-will game feature,
 *  and so is a charge, so both are now the dominator's to pick before the stagger. */
function dominatedStep(state: EncounterState, actor: Combatant, avoid?: Set<string>): BrainStep | null {
  const t = buildTerrain(state.battlefield, state.zones);
  const allies = Object.values(state.combatants).filter(c => c.side === actor.side && c.id !== actor.id && !c.status.dead && !c.status.removed && c.kind !== 'object')
    .sort((a, b) => footprintDistance(actor.pos, actor.sizeCells, a.pos, a.sizeCells) - footprintDistance(actor.pos, actor.sizeCells, b.pos, b.sizeCells) || byCodePoint(a.id, b.id));
  // The creature's own at-will attack cards, PLUS the basic attacks (`$mba`/`$rba`): a dominated hero's
  // melee basic attack is synthesized and carries no "at-will attack power" shape of its own, so the old
  // filter left a dominated character with nothing to swing.
  const atWills = actor.powers.map(p => p.def).filter(p => p.kind === 'attack' && !!p.attack && p.usage.kind === 'atWill' && p.targets.filter === 'creature' && !p.chargeOnly);
  const basics = [actor.powers.find(p => p.def.basic === 'melee')?.def, actor.powers.find(p => p.def.basic === 'ranged')?.def];
  const powers = [...atWills, ...basics.filter((p): p is PowerDef => !!p && !!p.attack && !atWills.includes(p))]
    .filter(p => powerUsable(state, actor, p, 'standard'));
  let best: { cmd: Command; score: number; why: string } | null = null;
  for (const power of powers) {
    const v = powerValue(actor, power);
    for (const ally of allies) {
      const d = footprintDistance(actor.pos, actor.sizeCells, ally.pos, ally.sizeCells);
      const reach = power.area.kind === 'melee' ? meleeReachOf(actor, power) : power.area.kind === 'ranged' ? rangedRangeOf(actor, power).normal : 1;
      if (d > reach || d < 1) continue;
      if (power.area.kind === 'ranged' && !combatantsSee(t, actor, ally)) continue;
      // 0.8.317 (round 2, review): the dominator's pick, taken in the creature's name (`byDominator`).
      const cmd: Command = byDominator({ type: 'Attack', actorId: actor.id, powerId: power.id, targetIds: [ally.id] });
      const score = v.avgDamage - d * 0.1;
      if ((!best || score > best.score) && legal(state, cmd, avoid)) best = { cmd, score, why: `dominated: ${power.name} at ${ally.name}` };
    }
  }
  if (best) return { command: best.cmd, rationale: best.why };
  // Nothing in reach: a CHARGE is an at-will action too (RC p.240), so the dominator sends the creature at the
  // nearest of its own allies and it swings when it arrives, instead of spending the turn on a walk.
  if (allies[0] && actor.actions.standard > 0 && !has(actor, 'prone') && movementState(actor).canMove) {
    const melee = actor.powers.find(p => p.def.basic === 'melee')?.def
      ?? powers.find(p => p.area.kind === 'melee') ?? null;
    if (melee) {
      const reach = reachableSquares(state, t, actor, actor.speed);
      const want = Math.max(1, meleeReachOf(actor, melee));
      for (const ally of allies) {
        let landing: { cell: Cell; cost: number } | null = null;
        for (const e of reach.values()) {
          if (!e.endOk || e.cost < 2) continue;
          if (footprintDistance(e.cell, actor.sizeCells, ally.pos, ally.sizeCells) > want) continue;
          if (!landing || e.cost < landing.cost) landing = { cell: e.cell, cost: e.cost };
        }
        if (!landing) continue;
        const cmd: Command = byDominator({ type: 'Charge', actorId: actor.id, targetId: ally.id, path: pathFromReach(reach, landing.cell), powerId: melee.id });
        if (legal(state, cmd, avoid)) return { command: cmd, rationale: `dominated: charges ${ally.name}` };
      }
    }
  }
  // Nothing in reach and no charge: stagger toward the nearest ally with the one action.
  if (allies[0] && actor.actions.standard > 0) {
    const reach = reachableSquares(state, t, actor, actor.speed);
    let bestCell: { cell: Cell; d: number } | null = null;
    for (const e of reach.values()) {
      if (!e.endOk || e.cost === 0) continue;
      const d = footprintDistance(e.cell, actor.sizeCells, allies[0].pos, allies[0].sizeCells);
      if (!bestCell || d < bestCell.d) bestCell = { cell: e.cell, d };
    }
    if (bestCell) {
      const cmd: Command = byDominator({ type: 'Move', actorId: actor.id, path: pathFromReach(reach, bestCell.cell), mode: 'walk' });
      if (legal(state, cmd, avoid)) return { command: cmd, rationale: `dominated: staggers toward ${allies[0].name}` };
    }
  }
  return null;
}

// ── The planner ───────────────────────────────────────────────────────────

/**
 * The next command for `actorId`, or null when the turn should end. Pure:
 * reads state, never executes. `opts.avoid` lists command signatures the
 * engine already rejected this turn.
 */
export function nextCommand(state: EncounterState, actorId: CombatantId, rng: Rng, opts: NextCommandOptions = {}): BrainStep | null {
  const actor = state.combatants[actorId];
  if (!actor || actor.status.dead || actor.status.removed) return null;
  const avoid = opts.avoid;

  // Decisions first (a suspended command must resolve before anything else).
  const pending = state.pendingDecisions.find(d => d.forId === actorId);
  if (pending) return { command: answerDecision(state, pending, rng), rationale: `answers ${pending.kind}` };
  if (state.suspended) return null;
  if (state.phase !== 'combat' && state.phase !== 'surprise') return null;
  const turnId = state.turnIndex >= 0 ? state.order[state.turnIndex] : null;
  if (!actsDuringTurn(state, actor, turnId ?? null)) return null;
  // Independent participants have their own bounded actions even when their owner cannot act.
  if (turnId === actorId) {
    for (const pet of ownedCreatures(state, actorId).filter(actsOnOwnersTurn)) {
      if (companionCommandState(state, pet)?.mode !== 'independent') continue;
      const step = nextCommand(state, pet.id, rng, { ...opts, playbook: monsterPlaybook(pet.role) });
      if (step) return step;
    }
  }
  if (whyCannotAct(actor)) return null;
  const protection = rangerProtectiveMove(new Ctx(state, { die: () => 1 }, state.lastCmd + 1), actor);
  if (protection.required) {
    const command: Command = { type: 'Move', actorId, mode: protection.mode, path: protection.path };
    if (legal(state, command, avoid)) return { command, rationale: 'moves by a known-safe protective route toward its owner' };
  }

  // Turret traps take turns but are not creatures: no movement, no
  // playbook, no situation — one shot from where they stand.
  if (actor.kind === 'object') return turretStep(state, actor, avoid);

  const playbook = opts.playbook ?? monsterPlaybook(actor.role);

  // Sustain what we own (usually a minor).
  for (const z of state.zones) {
    if (z.ownerId !== actorId || z.duration.kind !== 'sustain' || z.duration.lastSustainedRound >= state.round) continue;
    const cmd: Command = { type: 'Sustain', actorId, effectId: z.id };
    if (legal(state, cmd, avoid)) return { command: cmd, rationale: `sustains ${z.label}` };
  }
  for (const cj of state.conjurations) {
    if (cj.ownerId !== actorId || cj.duration.kind !== 'sustain' || cj.duration.lastSustainedRound >= state.round) continue;
    const cmd: Command = { type: 'Sustain', actorId, effectId: cj.id };
    if (legal(state, cmd, avoid)) return { command: cmd, rationale: `sustains ${cj.label}` };
  }
  // A grab is sustained like anything else (RC p.243): the minor action buys
  // another round of holding on, and letting it lapse wastes the standard
  // that landed it.
  for (const id of actor.status.grabbing) {
    const held = state.combatants[id];
    if (!held || held.status.dead || held.status.removed) continue;
    for (const inst of held.conditions) {
      if (inst.kind !== 'grabbed' || inst.duration.kind !== 'sustain') continue;
      if (inst.duration.ownerId !== actorId || inst.duration.lastSustainedRound >= state.round) continue;
      const cmd: Command = { type: 'Sustain', actorId, effectId: inst.id };
      if (legal(state, cmd, avoid)) return { command: cmd, rationale: `keeps its grip on ${held.name}` };
    }
  }

  if (has(actor, 'dominated')) return dominatedStep(state, actor, avoid);

  // 0.8.348 (D-SIGHT; owed since 0.8.331): a creature that has LOST an enemy it knows of — one hidden from it nearby —
  // spends a minor action on an active Perception check before it plans its attack (RC Stealth, "until … it succeeds at
  // noticing you"), so a found hero is a target this very turn. Only with a minor of its own to spare (the standard is
  // kept for the attack), and only for an enemy within its speed plus 10 squares.
  {
    const step = searchStep(state, actor, avoid);
    if (step) return step;
  }

  // A move BEFORE an attack needs a real move action: downgrading the
  // standard into a move would leave nothing to attack with.
  const hasStandard = actor.actions.standard > 0 && !actor.actions.charged;
  const hasMoveAction = actor.actions.move > 0 && !actor.actions.charged;
  const allowMove = hasMoveAction && hasStandard;
  const s = buildSituation(state, actor, playbook, allowMove);
  const h = helpersOf(s);

  // Stand up before anything else (a prone attacker fights at −2 and grants CA).
  // 0.8.351 (T-RULES): with a MOVE action to stand with. A creature whose own move ended prone (a zone that
  // knocks it down where it steps in) keeps its standard for the attack it came for — prone, at −2 — and stands with the
  // standard only when there is nothing to attack (the end of this function).
  if (has(actor, 'prone') && canPay(actor, 'move') && (actor.actions.move > 0 || !hasStandard)) {
    const cmd: Command = { type: 'StandUp', actorId };
    if (legal(state, cmd, avoid)) return { command: cmd, rationale: `${actor.name} stands up` };
  }

  // ── Minor actions that belong BEFORE the standard: heals (a leader
  // steadies an ally, then advances), designations (quarry dice ride the
  // hit), potions. Minor attacks wait until the standard is spent.
  // S7 (summon.spiritCompanion): a card that conjures the actor's companion (Call Spirit Companion) while none is
  // up — the spirit powers need it present; it is placed beside the nearest enemy in range, else beside the actor.
  // 0.8.314 (report #4): `keepStandard` — the same guard the move above already has. A minor with the
  // minor and the move gone is paid for out of the STANDARD (RC p.236), so a second pre-attack minor was
  // spending the very action the attack below needs. Vultryx opened a Cloud of Darkness and dropped beast
  // form in one turn and then had nothing to attack with, with no line in the log to say why.
  if (canPay(actor, 'minor', hasStandard)) {
    const early: ExtraCandidate[] = [...supportCandidates(s, 'minor'), ...companionCallCandidates(s), ...(playbook.minorActions?.(state, actor, h) ?? []), ...monsterWalls(s, 'minor')]
      .filter(x => x.score > 0 && !(hasStandard && x.spendsStandard) && legal(state, x.command, avoid));
    const best = pickBest(early, rng, x => x.rationale);
    if (best) return { command: best.command, rationale: best.rationale };
  }

  // 0.8.353 (O-FLIGHT-C): a breather whose breath came back while it waited out of reach comes down to breathe first.
  if (hasStandard && hasMoveAction) {
    const down = descendToBreathe(state, actor, s.enemies, altitudeDeps(s, avoid));
    if (down) return down;
  }

  // ── Standard action ─────────────────────────────────────────────────
  if (hasStandard) {
    // S7 (summon.summon): the creatures the actor owns act on this turn from its budget — their attacks from where
    // they stand compete with the actor's own for the standard action.
    const cands: AttackCandidate[] = [...attackCandidates(s, allowMove), ...chargeCandidates(s, allowMove), ...ownedAttackCandidates(s, playbook)]
      .filter(c => !avoid?.has(candidateSignature(c)) && !avoid?.has(commandSignature(firstCommandOf(c.actor ?? actor, c))));
    // 0.8.351 (O-CONJ-A): an enemy's conjuration that threatens or shields is a target too (`brainConjurations.ts`).
    // 0.8.353 (T-WALLS2): a monster's wall and zone cards (brainWalls-1106.ts).
    const extras: ExtraCandidate[] = [...supportCandidates(s, 'standard'), ...conjurationAttackCandidates(state, s.t, actor), ...(playbook.standardExtras?.(state, actor, h) ?? []), ...monsterWalls(s, 'standard')]
      .filter(x => legal(state, x.command, avoid));
    const bestAttack = pickBest(cands, rng, candidateSignature);
    const bestExtra = pickBest(extras, rng, x => x.rationale);
    // 0.8.351 (O-FLIGHT, decision 9): a flier whose best swing is a melee attack (or a charge) uses its flyby card instead
    // when an enemy is in reach of the card's attack from where it is — a swing, then up and away (brainFlight.ts).
    if (bestAttack && !bestAttack.actor && bestAttack.power.area.kind === 'melee'
      && (!bestExtra || bestAttack.score >= bestExtra.score - EPSILON)) {
      const fbDeps = { ...altitudeDeps(s, avoid), usableAny: (p: PowerDef) => powerUsable(state, actor, p, 'standard') };
      // 0.8.351 (O-FLIGHT-B): with nobody in reach from here, the flyby's attack at any point of its flight (brainFlightB1105.ts).
      // 0.8.353 (O-FLIGHT-C): with someone in reach too, the mid-flight attack when it reaches a weaker enemy (brainFlightC1106.ts).
      const fb = pickFlyby(state, flybyStep(state, actor, s.enemies, fbDeps), flybyAnyPoint(state, actor, s.enemies, fbDeps));
      if (fb) return fb;
    }
    if (bestAttack && (!bestExtra || bestAttack.score >= bestExtra.score - EPSILON)) {
      const cmd = quietChargeLane(state, firstCommandOf(bestAttack.actor ?? actor, bestAttack), avoid);
      if (legal(state, cmd, avoid)) {
        const names = bestAttack.targets.map(t => t.name).join(', ') || 'the area';
        const verb = bestAttack.actor ? `commands ${bestAttack.actor.name}` : bestAttack.kind === 'charge' ? 'charges' : ROLE_VERBS[actor.role ?? ''] ?? 'attacks';
        const moving = cmd.type === 'Move' ? ` (moves ${bestAttack.moveCost})` : '';
        return { command: cmd, rationale: `${verb}: ${bestAttack.power.name} at ${names}${bestAttack.note}${moving}` };
      }
      // The engine disagrees with our geometry: forget this candidate and re-plan.
      avoid?.add(candidateSignature(bestAttack));
      const rest = cands.filter(c => c !== bestAttack);
      if (rest.length) {
        const next = pickBest(rest, rng, candidateSignature);
        if (next) { const c2 = firstCommandOf(next.actor ?? actor, next); if (legal(state, c2, avoid)) return { command: c2, rationale: `${next.power.name} at ${next.targets.map(t => t.name).join(', ')}${next.note}` }; }
      }
    }
    if (bestExtra) return { command: bestExtra.command, rationale: bestExtra.rationale };

    // 0.8.317 (round 2, review): nothing to attack from the ground — a flyer beside an enemy up in the air climbs into
    // reach (and swings on the next command).
    if (!bestAttack) {
      // 0.8.353 (O-FLIGHT-C): a breather out of reach with its breath spent waits up there for the recharge (brainFlightC1106.ts).
      const waiting = holdForBreath(actor, s.enemies);
      const climb = waiting ? null : climbIntoReach(s, avoid);
      if (climb) return climb;
      // 0.8.348 (F-ALT): a flier up in the air flies at an enemy and comes down into reach on the way (brainAltitude.ts).
      const dive = waiting ? null : diveIntoReach(state, actor, s.enemies, altitudeDeps(s, avoid));
      if (dive) return dive;
      // 0.8.351 (O-FLIGHT, decision 9): any flier climbs (or dives) on its way to an enemy it can then reach (brainFlight.ts).
      const into = waiting ? null : flyIntoReach(state, actor, s.enemies, altitudeDeps(s, avoid));
      if (into) return into;
    }

    // Nothing to attack and a closed door at hand: an alerted creature
    // opens the door in its way (doctrine: a wary or alerted room may open
    // its own door; a held room never gets a turn to).
    if (canPay(actor, 'minor')) {
      for (const door of state.battlefield.doors) {
        if (door.state === 'open') continue;
        const cmd: Command = { type: 'OpenDoor', actorId, doorId: door.id };
        if (door.state === 'locked') continue;
        if (legal(state, cmd, avoid)) return { command: cmd, rationale: `${actor.name} opens the door` };
      }
    }

    // 0.8.351 (lane O-GEN): a PATROL hunts by the way, not as the crow flies — the hero it sees, else the square it last
    // saw one on, through the doors it can open (brainPatrol.ts). Anything else falls through to the rules below.
    if (actor.patrol) {
      const hunt = patrolChaseStep(state, actor, s.enemies, { t: s.t, legal: (cmd) => legal(state, cmd, avoid) });
      if (hunt) return hunt;
    }

    // Nothing to attack: close on the nearest enemy (double move when both
    // actions are free), or hold post beyond guard range when unhurt.
    const ms = movementState(actor);
    if (s.enemies.length > 0 && canPay(actor, 'move') && ms.canMove && !ms.mustCrawl) {
      // 0.8.317 (round 2, review): close on the nearest enemy it can do something about (`canEngage`) — a hero hovering
      // out of a reach-1 monster's reach is left for one it can hit — and only when there is none, the nearest at all.
      const engageable = s.enemies.filter(e => canEngage(s, e));
      const nearest = [...(engageable.length ? engageable : s.enemies)].sort((a, b) => h.distance(actor, a) - h.distance(actor, b) || byCodePoint(a.id, b.id))[0];
      const dist = h.distance(actor, nearest);
      const guard = playbook.guardRange ?? Infinity;
      const provoked = actor.hp < actor.maxHp || actor.side === 'party';
      if (dist > guard && !provoked) return null;
      const canDouble = hasStandard && hasMoveAction && !isDazed(actor);
      const walkSpeed = ms.speedCap != null ? Math.min(actor.speed, ms.speedCap) : actor.speed;
      // 0.8.317 (round 2, review): a flyer closing on an enemy up in the air FLIES the approach and keeps enough of the
      // flight to climb into reach afterwards (`climbIntoReach` takes the rest of a flight under way for nothing), so
      // it can still swing this turn.
      const flyApproach = flySpeedOf(actor) > 0 && vGapFrom(s, { x: actor.pos.x, y: actor.pos.y }, nearest) > Math.max(1, actor.reach);
      const climbNeed = flyApproach ? Math.max(0, heightOf(nearest) - columnAt(s, actor.pos).high - Math.max(1, actor.reach)) : 0;
      const speed = flyApproach ? Math.max(0, Math.min(walkSpeed, flySpeedOf(actor)) - climbNeed) : walkSpeed;
      const closing = reachableSquares(state, s.t, actor, canDouble && !flyApproach ? speed * 2 : speed, flyApproach ? { flying: true } : {});
      // A square with no line of sight to the nearest enemy is worth less than
      // a square with one, however close it is: standing behind a door leaf
      // with nothing to shoot at is how a bot idles a fight away.
      const seesFrom = (c: Cell): boolean => combatantsSee(s.t, ghostAt(actor, c), nearest);
      const hereSees = seesFrom(actor.pos);
      let bestCell: { entry: ReachEntry; d: number; sees: boolean; dz: number } | null = null;
      // 0.8.354: a walk is made with the FULL body, and where it ends the creature fills its full space; standing still it
      // keeps the space it is in (squeezeSpace1110.ts).
      const fullSize = fullSizeCells(actor);
      for (const e of closing.values()) {
        if (!e.endOk) continue;
        const d = footprintDistance(e.cell, e.cost === 0 ? actor.sizeCells : fullSize, nearest.pos, nearest.sizeCells);
        if (d < 1) continue;
        const sees = seesFrom(e.cell);
        // 0.8.353 (T-RULES2): a square a zone makes costly (prone, immobilized, slid, hurt on the way) counts as about one
        // square farther per 3 points of its price — 0 on a map with no such zone, so the old pick stands there.
        const dz = d + zoneCostAt(s, e) / 3;
        const better = !bestCell
          || (sees && !bestCell.sees)
          || (sees === bestCell.sees && (dz < bestCell.dz - 1e-9 || (Math.abs(dz - bestCell.dz) <= 1e-9 && e.cost < bestCell.entry.cost)));
        if (better) bestCell = { entry: e, d, sees, dz };
      }
      if (bestCell && (bestCell.d < dist || (bestCell.sees && !hereSees && bestCell.entry.cost > 0))) {
        const path = pathFromReach(closing, bestCell.entry.cell);
        const double = bestCell.entry.cost > speed;
        const shift = path.length === 1 && bestCell.entry.cost === 1 && ms.canShift;
        const cmd: Command = { type: 'Move', actorId, path, mode: flyApproach ? 'fly' : shift ? 'shift' : 'walk', ...(double ? { allowDoubleMove: true } : {}) };
        if (legal(state, cmd, avoid)) return { command: cmd, rationale: `${flyApproach ? 'flies at' : 'closes in on'} ${nearest.name}${double ? ' at a run' : ''}` };
      }
      // S12: a Large or bigger creature whose footprint fits through no exit SQUEEZES (RC: a space one size
      // smaller, at half speed — the engine's 'squeeze' mode, which the planner never proposed). The epic
      // finale's Large solo stood in its room for seventeen rounds while a wizard plinked it from a one-wide
      // corridor; a real table's boss squeezes into the corridor after the archer.
      if (fullSize > 1 && (!bestCell || bestCell.d >= dist)) {
        const narrow = narrowBody(actor);
        const half = Math.floor(speed / 2);
        const squeezing = reachableSquares(state, s.t, narrow, canDouble ? half * 2 : half);
        let bestSq: { entry: ReachEntry; d: number } | null = null;
        for (const e of squeezing.values()) {
          if (e.cost === 0) continue;
          // 0.8.353 (T-ENGINE-MISC, a user's camel): only a square the squeeze may END on — the narrowed body fits it and
          // no creature but a swarm stands under any square of the whole space (squeezeEnd1106.ts). It took any square
          // the narrowed body could reach, and the camel ended on Anaxana and the Bloodmonger Wolf.
          // The distance is the whole space's, as `dist` is and as the engine measures reach (it counts a squeezer's whole space).
          if (!canEndSqueeze(state, s.t, actor, e.cell).ok) continue;
          // 0.8.354: where the squeeze ends it fills its full space if that fits there (the squeeze is over), else the
          // narrowed one it stands in — the space the engine measures reach from (squeezeSpace1110.ts).
          const endSize = canOccupy(state, s.t, movingBody(actor), e.cell).ok ? fullSize : narrow.sizeCells;
          const d = footprintDistance(e.cell, endSize, nearest.pos, nearest.sizeCells);
          if (d < 1) continue;
          if (!bestSq || d < bestSq.d || (d === bestSq.d && e.cost < bestSq.entry.cost)) bestSq = { entry: e, d };
        }
        if (bestSq && bestSq.d < dist) {
          const path = pathFromReach(squeezing, bestSq.entry.cell);
          const double = bestSq.entry.cost > half;
          const cmd: Command = { type: 'Move', actorId, path, mode: 'squeeze', ...(double ? { allowDoubleMove: true } : {}) };
          if (legal(state, cmd, avoid)) return { command: cmd, rationale: `squeezes after ${nearest.name}` };
        }
      }
      // SB2: a closed door between the bot and its nearest enemy. The corridor runs along the room's wall, the
      // two stand a square apart with the wall between them — "adjacent" by distance, nothing to attack, no
      // square in reach that sees the enemy — and neither the hero bot nor the brain moved for sixty rounds
      // (the ardent and the Legion Devil at (9,8)/(9,7) in the S13b matrix at 25; the monk's and the
      // swordmage's stalls at 15). Now the bot walks to the nearest closed, unlocked, unwarded door and the
      // door-at-hand rule above opens it on its next command.
      if (!hereSees && (!bestCell || bestCell.d >= dist)) {
        let bestDoor: { entry: ReachEntry; score: number } | null = null;
        for (const door of state.battlefield.doors) {
          if (door.state !== 'closed' || door.warded) continue;
          const anchor = doorEdges(door)[0]?.a ?? door.cells[0];
          if (!anchor) continue;
          for (const e of closing.values()) {
            if (!e.endOk || e.cost === 0) continue;
            if (!doorInReach(door, { pos: e.cell, sizeCells: actor.sizeCells })) continue;
            const score = e.cost + 2 * footprintDistance(anchor, 1, nearest.pos, nearest.sizeCells);
            if (!bestDoor || score < bestDoor.score) bestDoor = { entry: e, score };
          }
        }
        if (bestDoor) {
          const path = pathFromReach(closing, bestDoor.entry.cell);
          const double = bestDoor.entry.cost > speed;
          const cmd: Command = { type: 'Move', actorId, path, mode: 'walk', ...(double ? { allowDoubleMove: true } : {}) };
          if (legal(state, cmd, avoid)) return { command: cmd, rationale: `${actor.name} makes for the door toward ${nearest.name}` };
        }
      }
      // 0.8.351 (lane O-GEN): nothing above got it any closer as the crow flies — the enemy is round a corner or down a
      // passage (a patrol woke its room from the hall, and the fight is in two places). Make its way there by the
      // passages its body fits, the walk a patrol takes (brainPatrol.ts `wayChaseStep`). Only in that stuck case, so
      // every fight the old rules already moved plans exactly as before.
      if (!bestCell || bestCell.d >= dist) {
        const way = wayChaseStep(state, actor, nearest, { t: s.t, legal: (cmd) => legal(state, cmd, avoid) });
        if (way) return way;
      }
    }
  }

  // ── Minor action after the standard: minor attacks, and anything the
  // early pass could not use yet (an ally bloodied since).
  // 0.8.314: `companionCallCandidates` joins this pass too. The early pass above is the only place it used
  // to appear, and `keepStandard` now bars that pass while the attack is still to come — so a shaman whose
  // minor and move were gone could never put its spirit up at all. Here the standard is either spent or
  // has nothing to hit, so paying for the call with it is the right trade rather than the wrong one.
  if (canPay(actor, 'minor')) {
    const minors: ExtraCandidate[] = [...supportCandidates(s, 'minor'), ...minorAttackCandidates(s), ...companionCallCandidates(s), ...(playbook.minorActions?.(state, actor, h) ?? [])]
      .filter(x => x.score > 0 && legal(state, x.command, avoid));
    const best = pickBest(minors, rng, x => x.rationale);
    if (best) return { command: best.command, rationale: best.rationale };
  }

  // ── Action point: a second standard when the playbook wants it AND
  // there is something worth hitting from where the actor stands.
  if (actor.actions.standard === 0 && actor.actions.actionPoints > 0 && !actor.actions.apUsedThisEncounter && state.phase !== 'surprise' && !actor.actions.charged) {
    if (playbook.wantsActionPoint?.(state, actor, h)) {
      const here = [...attackCandidates(s, false), ...chargeCandidates(s, false)].filter(c => c.targets.some(t => t.groupRole !== 'minion') || c.targets.length >= 2);
      if (here.length > 0) {
        const cmd: Command = { type: 'SpendActionPoint', actorId };
        if (legal(state, cmd, avoid)) return { command: cmd, rationale: `${actor.name} spends an action point` };
      }
    }
  }

  // ── Reposition with a spare move ────────────────────────────────────
  // 0.8.348 (F-ALT): a flier that fights from range climbs out of the walkers' reach first (brainAltitude.ts).
  if (hasMoveAction && actor.actions.standard === 0) {
    const rise = riseOutOfReach(state, actor, s.enemies, altitudeDeps(s, avoid));
    if (rise) return rise;
    // 0.8.351 (O-FLIGHT, decision 9): a bloodied flier escapes the walkers' reach; a breather hovers over the fight.
    const away = riseFromMelee(state, actor, s.enemies, altitudeDeps(s, avoid));
    if (away) return away;
  }
  if (hasMoveAction && actor.actions.standard === 0) {
    const r = playbook.reposition?.(state, actor, h, rng);
    if (r && r.path.length) {
      const cmd: Command = { type: 'Move', actorId, path: r.path, mode: r.mode };
      if (legal(state, cmd, avoid)) return { command: cmd, rationale: r.rationale };
    }
  }

  // 0.8.351 (T-RULES): prone with only the standard left and nothing worth it — stand up with it rather than lie there.
  if (has(actor, 'prone') && canPay(actor, 'move')) {
    const cmd: Command = { type: 'StandUp', actorId };
    if (legal(state, cmd, avoid)) return { command: cmd, rationale: `${actor.name} stands up` };
  }

  // ── Back into the shadows ───────────────────────────────────────────
  // A lurker (or anything with the stealthy trait) that has moved and stands
  // in cover or concealment spends its free action on a Stealth check: the
  // engine refuses the Hide when an enemy has a clear view, so `propose` is
  // the whole rule (RC p.152). One check per turn, so this cannot loop.
  if (wantsToHide(state, actor)) {
    const cmd: Command = { type: 'Hide', actorId };
    if (legal(state, cmd, avoid)) return { command: cmd, rationale: `${actor.name} slips out of sight` };
  }
  return null;
}

/** 0.8.348 (D-SIGHT): the brain's search (see `nextCommand`). Null when there is nobody near hidden from the actor, no
 *  minor action of its own, or the engine refuses it. */
function searchStep(state: EncounterState, actor: Combatant, avoid?: Set<string>): BrainStep | null {
  if (actor.actions.minor <= 0 || actor.actions.charged || actor.kind === 'object') return null;
  const lost = Object.values(state.combatants).filter(x => x.side !== actor.side && x.kind !== 'object' && !x.status.dead && !x.status.removed
    && x.status.hidden && hiddenFrom(x, actor) && footprintDistance(actor.pos, actor.sizeCells, x.pos, x.sizeCells) <= actor.speed + 10);
  if (!lost.length) return null;
  const cmd: Command = { type: 'Search', actorId: actor.id };
  return legal(state, cmd, avoid) ? { command: cmd, rationale: `${actor.name} searches for ${lost.map(x => x.name).join(', ')}` } : null;
}

/** Lurker doctrine: strike, then melt away. Roles that hunt from hiding take
 *  the free Stealth check whenever the terrain allows it. */
function wantsToHide(state: EncounterState, actor: Combatant): boolean {
  if (!(actor.role === 'lurker' || actor.passives.traits.includes('stealthy'))) return false;
  // 0.8.348 (D-SIGHT; hidden per enemy since 0.8.331): `status.hidden` means hidden from at least ONE enemy — a lurker
  // hidden from the fighter but seen by the cleric still wants to slip out of the cleric's sight. Only one hidden from
  // every living enemy is done (the engine's own "already hidden").
  const foes = Object.values(state.combatants).filter(e => e.side !== actor.side && e.kind !== 'object' && !e.status.dead && !e.status.removed);
  return !actor.status.hidden || foes.some(e => !hiddenFrom(actor, e));
}

// ── Driver ────────────────────────────────────────────────────────────────

export interface TurnRunResult {
  state: EncounterState;
  events: import('../combat/types.js').EncounterEvent[];
  commands: Array<{ command: Command; rationale: string; legal: boolean; reasons: string[] }>;
  rejected: number;
}

/** Playbook lookup for a combatant (monsters → role playbook by default). */
export type PlaybookFor = (c: Combatant, state: EncounterState) => Playbook;

export const defaultPlaybookFor: PlaybookFor = (c) => monsterPlaybook(c.role);

const MAX_COMMANDS_PER_TURN = 16;

/**
 * Run one combatant's whole turn: nextCommand → execute → repeat, answering
 * any decision opened for a brain-controlled combatant along the way, then
 * EndTurn. A rejected command is remembered and never re-issued; the
 * brain re-plans from the real state after every command.
 */
export function runBrainTurn(
  state0: EncounterState, actorId: CombatantId,
  engineRng: import('../combat/types.js').EngineRng, brainRng: Rng,
  playbookFor: PlaybookFor = defaultPlaybookFor,
): TurnRunResult {
  let state = state0;
  const events: TurnRunResult['events'] = [];
  const commands: TurnRunResult['commands'] = [];
  const avoid = new Set<string>();
  let rejected = 0;
  const run = (cmd: Command, rationale: string): boolean => {
    const res = execute(state, cmd, engineRng);
    state = res.state;
    events.push(...res.events);
    commands.push({ command: cmd, rationale, legal: res.legality.legal, reasons: res.legality.reasons });
    if (!res.legality.legal) { rejected += 1; avoid.add(commandSignature(cmd)); }
    return res.legality.legal;
  };
  const settleDecisions = (): void => {
    let guard = 0;
    while (state.pendingDecisions.length && guard++ < 20) {
      const d = state.pendingDecisions.find(x => state.combatants[x.forId]?.controller === 'brain') ?? state.pendingDecisions[0];
      const cmd = answerDecision(state, d, brainRng);
      if (!run(cmd, `answers ${d.kind}`)) { run({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' }, `defaults ${d.kind}`); }
    }
  };
  settleDecisions();
  for (let i = 0; i < MAX_COMMANDS_PER_TURN; i++) {
    if (state.phase === 'ended') break;
    const actor = state.combatants[actorId];
    if (!actor) break;
    const step = nextCommand(state, actorId, brainRng, { playbook: playbookFor(actor, state), avoid });
    if (!step) break;
    run(step.command, step.rationale);
    settleDecisions();
    const turnId = state.turnIndex >= 0 ? state.order[state.turnIndex] : null;
    if (turnId !== actorId || state.phase !== 'combat' && state.phase !== 'surprise') break;
  }
  const turnId = state.turnIndex >= 0 ? state.order[state.turnIndex] : null;
  if (turnId === actorId && (state.phase === 'combat' || state.phase === 'surprise') && !state.suspended) {
    run({ type: 'EndTurn', actorId }, 'ends its turn');
    settleDecisions();
  }
  return { state, events, commands, rejected };
}

/** 0.8.348 (D-SIGHT): the planner's internals the lane's tests read directly (`d-sight-1103-brain.test.ts`). Not API. */
export const _brainInternal = { buildSituation, moveProvokes, adjacentEnemyAt, wantsToHide, quietChargeLane };

/** 0.8.353 (O-CONJ-D — owed from O-CONJ-B: "monsters' flanking positioning ignores dream forms"): standing at `ghost`'s square,
 *  does the actor flank `enemy` with a flanking conjuration of its side (Manifest Dream Form — "can flank with your allies")? */
/** 0.8.353 (T-WALLS2): the wall and zone cards an engine-played MONSTER lays (brainWalls-1106.ts) — a hero bot keeps its
 *  own planner (a party's autopilot replays are unchanged). */
function monsterWalls(s: Situation, need: 'standard' | 'minor'): ExtraCandidate[] {
  if (s.actor.kind !== 'monster') return [];
  return wallCandidates(s.state, s.t, s.actor, {
    usable: p => powerUsable(s.state, s.actor, p, need),
    usageValue,
    avgHit: p => (s.values.get(p.id) ?? powerValue(s.actor, p)).avgDamage,
  });
}

function flanksWithConjuration(state: EncounterState, ghost: Combatant, enemy: Combatant): boolean {
  // The side's flankers as the engine's `combatAdvantage` counts them (conjurationFlank.ts), so the plan predicts the roll.
  return conjurationFlankers(state, ghost.side).some(g => flanks(ghost, g, enemy));
}
