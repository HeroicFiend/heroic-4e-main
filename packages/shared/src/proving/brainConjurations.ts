/**
 * 0.8.351 (lane O-CONJ-A — owed from 0.8.348 F-CONJ: "monsters never attack the fragment"): the brain's candidates for
 * attacking an enemy's CONJURATION (`AttackConjuration`) — one that can be attacked (`attackable`: a pool of hit points,
 * or a threshold such as Shaped Consciousness's "If it takes any damage, it disappears" and the spirit companion's
 * "10 + one-half your level"), not immune to this attacker, in reach of one of its at-will melee or ranged attacks from
 * where it stands.
 *
 * A conjuration is weighed as a target only when it matters:
 *  - it THREATENS — it attacks, fires a follow-up, is a square its owner's powers are made from (the psion's fragment),
 *    or carries an aura (Static Mote's slow, the spirit's boon);
 *  - it SHIELDS — it blocks this creature and stands beside it or beside one of its enemies (a wall of guardians, the
 *    fragment in the doorway).
 * The score is what destroying it is worth times the chance of doing it with this swing (hit chance against the
 * conjuration's defenses × the chance the average damage clears its threshold or pool; under `MIN_CHANCE` it is not a
 * candidate at all — a weak blow at the spirit's 10 + one-half level threshold). It rides the standard action's
 * extras, so an attack on a creature that scores higher still wins; a creature with nothing else to hit takes the
 * conjuration instead of idling. Every candidate is checked with `propose` before it is issued (`nextCommand`).
 */
import type { Combatant, Conjuration, EncounterState, PowerDef } from '../combat/types.js';
import { footprintDistance, hasLineOfEffect, parseKey, type Terrain } from '../combat/geometry.js';
import { movementState } from '../combat/conditions.js';
import { conjurationAttackRefusal } from '../combat/engine/conjurations.js';
import { conjurationDefenseValue } from '../combat/engine/conjurationAttack.js';
import { hitChanceOf, pathFromReach, powerValue, reachableSquares, type ExtraCandidate, type ReachEntry } from './brain.js';
import { byCodePoint } from '../combat/compare.js';

/** What standing this conjuration is worth to its owner's side, from the attacker's point of view (0 = ignore it). */
export function conjurationWorth(state: EncounterState, actor: Combatant, cj: Conjuration): { worth: number; why: string } {
  let worth = 0;
  const why: string[] = [];
  if (cj.attack || cj.thenUse) { worth += 6; why.push('it attacks'); }
  if (cj.originFor) { worth += 6; why.push(`its owner attacks through it`); }
  if (cj.aura || cj.companion === 'spirit') { worth += 4; why.push('its aura'); }
  if (cj.blocks === 'enemies' || cj.blocks === 'all') {
    const cells = cj.cells.map(parseKey);
    const besideMe = cells.some(c => footprintDistance(actor.pos, actor.sizeCells, c, 1) <= 1);
    const besideFoe = cells.some(c => Object.values(state.combatants).some(e => e.side !== actor.side && !e.status.dead && !e.status.removed
      && footprintDistance(e.pos, e.sizeCells, c, 1) <= 1));
    if (besideMe || besideFoe) { worth += 3; why.push('it blocks the way'); }
  }
  return { worth, why: why.join(', ') };
}

/** The least chance (hit × destroy) of ending the conjuration with one swing that makes it a candidate at all. */
export const MIN_CHANCE = 0.3;

function reachTo(actor: Combatant, power: PowerDef): number {
  return power.area.kind === 'melee' ? Math.max(1, actor.reach) : power.area.kind === 'ranged' ? power.area.range : 0;
}

/** The chance one swing with `avg` average damage destroys it. */
function destroyChance(cj: Conjuration, avg: number): number {
  const at = cj.attackable!;
  if (at.threshold != null && at.hp == null) return avg >= at.threshold ? 1 : 0.25;
  const hp = at.hp ?? 1;
  return Math.min(1, avg / Math.max(1, hp));
}

/** 0.8.351 (O-CONJ-C): a swing with an encounter or recharge card is worth this much of the at-will's score (the card is
 *  spent), and a move to a square to swing from this much (the move action is spent). */
const SPEND_FACTOR = 0.8;
const MOVE_FACTOR = 0.85;

function usableOn(p: { expended?: boolean; usesLeft?: number | null; def: PowerDef }, usages: ReadonlyArray<PowerDef['usage']['kind']>): boolean {
  return !p.expended && (p.usesLeft == null || p.usesLeft > 0) && !!p.def.attack && p.def.action === 'standard' && usages.includes(p.def.usage.kind)
    && (p.def.area.kind === 'melee' || p.def.area.kind === 'ranged') && !p.def.surgeCost;
}

/** The best swing at `cj` from `from` among `powers` (null when none reaches it or none is worth the action). */
function bestSwing(state: EncounterState, t: Terrain, actor: Combatant, cj: Conjuration, powers: PowerDef[], from: { x: number; y: number }, worth: number):
  { power: PowerDef; chance: number; score: number } | null {
  const cells = cj.cells.map(parseKey);
  let best: { power: PowerDef; chance: number; score: number } | null = null;
  for (const power of powers) {
    const reach = reachTo(actor, power);
    const inReach = cells.filter(c => Math.max(Math.abs(c.x - from.x), Math.abs(c.y - from.y)) <= reach);
    if (!inReach.length) continue;
    // The engine's gate (conjurationAttack.ts): line of effect from the attacker's square to one of the conjuration's.
    if (!inReach.some(c => hasLineOfEffect(t, from, c, 1))) continue;
    const def = conjurationDefenseValue(state, cj, power.attack!.vs);
    const p = hitChanceOf(power.attack!.bonus, def);
    const avg = powerValue(actor, power).avgDamage;
    // A swing with little real chance of ending it (a weak blow at the spirit's 10 + half level) is not worth the
    // standard action — the creature closes on a hero instead.
    const chance = p * destroyChance(cj, avg);
    if (chance < MIN_CHANCE) continue;
    const score = worth * chance;
    if (!best || score > best.score) best = { power, chance, score };
  }
  return best;
}

/**
 * The brain's candidates for attacking an enemy's conjuration this standard action.
 * 0.8.351 (O-CONJ-C — owed from O-CONJ-A): with no at-will that would end it, an encounter or recharge card may (its
 * score taken down for the spend — `SPEND_FACTOR`; a daily never); and with nothing that reaches it from here, a creature
 * that still has its move walks to the nearest square it can swing from (one that does not provoke, where there is one)
 * and swings on its next command — the move is the candidate (`MOVE_FACTOR`), the attack is re-judged once it stands
 * there.
 */
export function conjurationAttackCandidates(state: EncounterState, t: Terrain, actor: Combatant): ExtraCandidate[] {
  const out: ExtraCandidate[] = [];
  if (actor.actions.standard <= 0 || actor.actions.charged) return out;
  const sorted = (usages: ReadonlyArray<PowerDef['usage']['kind']>): PowerDef[] => actor.powers.filter(p => usableOn(p, usages)).map(p => p.def).sort((a, b) => byCodePoint(a.id, b.id));
  const atWills = sorted(['atWill']);
  const spendable = sorted(['encounter', 'recharge']);
  if (!atWills.length && !spendable.length) return out;
  const ms = movementState(actor);
  const canWalk = actor.actions.move > 0 && ms.canMove && !ms.mustCrawl;
  let reach: Map<string, ReachEntry> | null = null;
  for (const cj of state.conjurations) {
    if (!cj.attackable || !cj.cells.length || conjurationAttackRefusal(cj, actor.id)) continue;
    const owner = state.combatants[cj.ownerId];
    if (!owner || owner.side === actor.side) continue;
    const { worth, why } = conjurationWorth(state, actor, cj);
    if (worth <= 0) continue;
    const here = { x: actor.pos.x, y: actor.pos.y };
    const swing = (from: { x: number; y: number }): { power: PowerDef; score: number } | null => {
      const a = bestSwing(state, t, actor, cj, atWills, from, worth);
      if (a) return a;
      const e = bestSwing(state, t, actor, cj, spendable, from, worth);
      return e ? { power: e.power, score: e.score * SPEND_FACTOR } : null;
    };
    const now = swing(here);
    if (now) {
      out.push({ command: { type: 'AttackConjuration', actorId: actor.id, powerId: now.power.id, conjurationId: cj.id }, score: now.score, rationale: `attacks ${cj.label} (${why}): ${now.power.name}` });
      continue;
    }
    if (!canWalk) continue;
    // Move, then attack: the nearest square it can swing from (the best swing among equals).
    reach ??= reachableSquares(state, t, actor, actor.speed);
    let pick: { cell: { x: number; y: number }; cost: number; power: PowerDef; score: number } | null = null;
    for (const entry of reach.values()) {
      if (!entry.endOk || entry.cost <= 0) continue;
      const sw = swing(entry.cell);
      if (!sw) continue;
      if (!pick || entry.cost < pick.cost || (entry.cost === pick.cost && sw.score > pick.score)) pick = { cell: entry.cell, cost: entry.cost, power: sw.power, score: sw.score };
    }
    if (!pick) continue;
    const path = pathFromReach(reach, pick.cell);
    // Leaving a square beside an alerted enemy provokes: taken down the way the brain's own walks are.
    const loud = provokesLeaving(state, actor);
    out.push({
      command: { type: 'Move', actorId: actor.id, path, mode: 'walk' },
      score: pick.score * MOVE_FACTOR - (loud ? 2 : 0),
      rationale: `moves ${pick.cost} to attack ${cj.label} (${why}) with ${pick.power.name}`,
    });
  }
  return out;
}

/** Does leaving the actor's own square provoke (an enemy that could take its opportunity attack beside it)? The walk's
 *  later squares are the engine's to judge; the brain's quiet-lane rule (`quietChargeLane`) is for charges. */
function provokesLeaving(state: EncounterState, actor: Combatant): boolean {
  return Object.values(state.combatants).some(e => e.side !== actor.side && !e.status.dead && !e.status.removed && e.status.alerted && !e.stationary
    && footprintDistance(actor.pos, actor.sizeCells, e.pos, e.sizeCells) <= 1);
}
