/**
 * Proving Grounds — the hero bot (§3.14, party side of the brain).
 *
 * The same planner as the monster brain (`nextCommand` in brain.ts) with
 * party-archetype playbooks: striker (finish the wounded, seek combat
 * advantage, keep the quarry), defender (engage, spread marks, stand
 * between the enemy and the soft targets), leader (heal the bloodied
 * before swinging, fight from range 5), controller (clumps, control
 * riders, distance). Plus the things every player does without thinking:
 * Second Wind when bloodied with nobody to heal them, a potion when
 * bloodied, stand up, spend the action point in the finale.
 *
 * Used by the sim battery (whole delves, offline balance) and by the
 * delve host for companions. Deterministic like the brain.
 */

import type { Cell, Combatant, Command, EncounterState, PowerDef } from '../combat/types.js';
import { footprintDistance, hasLineOfSight } from '../combat/geometry.js';
import { has, movementState } from '../combat/conditions.js';
import { baseAttackScore, usageValue, type BrainHelpers, type ExtraCandidate, type Playbook, type ScoreCtx } from './brain.js';

import type { HeroArchetype } from './heroFixtures.js';
import { byCodePoint } from '../combat/compare.js';
import { heroPlacementCandidates } from './heroPlacement.js';
import { expendCandidates, throughConjurationCandidates } from './heroConjurationUse-1106.js';
export type { HeroArchetype };

const HERO_OA_MOVE_PENALTY: Record<HeroArchetype, number> = { striker: 3, defender: 2, leader: 4, controller: 5 };
const HERO_OA_ATTACK_PENALTY: Record<HeroArchetype, number> = { striker: 4, defender: 4, leader: 5, controller: 6 };

/** Party role of a combatant (PcSetup.role, else by class). */
export function archetypeOf(c: Combatant): HeroArchetype {
  const r = (c.role ?? '').toLowerCase();
  if (r === 'striker' || r === 'defender' || r === 'leader' || r === 'controller') return r;
  return 'striker';
}

function inFinale(state: EncounterState): boolean {
  return state.history.thisEncounter.roomsCleared.length >= 2 || state.battlefield.rooms.length === 0;
}

function enemiesAlive(state: EncounterState, side: string): Combatant[] {
  return Object.values(state.combatants).filter(c => c.side !== side && !c.status.dead && !c.status.removed && c.kind !== 'object' && c.status.alerted);
}

function alliesOf(state: EncounterState, actor: Combatant): Combatant[] {
  return Object.values(state.combatants).filter(c => c.side === actor.side && c.id !== actor.id && !c.status.dead && !c.status.removed && c.kind !== 'object');
}

/** Is there a leader on the party with a usable heal that could reach me? */
function healerNearby(state: EncounterState, actor: Combatant): boolean {
  for (const al of alliesOf(state, actor)) {
    if (al.status.dying) continue;
    const d = footprintDistance(al.pos, al.sizeCells, actor.pos, actor.sizeCells);
    for (const p of al.powers) {
      if (p.expended || (p.usesLeft != null && p.usesLeft <= 0)) continue;
      const heals = [...p.def.hit, ...p.def.effect].some(e => e.kind === 'heal' && e.who !== 'self');
      if (!heals) continue;
      const range = p.def.area.kind === 'closeBurst' ? p.def.area.size : p.def.area.kind === 'ranged' ? p.def.area.range : 1;
      if (d <= range) return true;
    }
  }
  return false;
}

/** Limited powers are spent where they matter: dailies are held for the
 *  finale, a bloodied hero, a bloodied target, or a clump; neither dailies
 *  nor encounter powers are blown on minions (any hit kills one). */
function dailyGate(ctx: ScoreCtx): number {
  const minionsOnly = ctx.targets.length > 0 && ctx.targets.every(t => t.c.groupRole === 'minion');
  const desperate = ctx.actor.hp <= ctx.actor.bloodiedValue;
  if (ctx.value.usage === 'encounter') return minionsOnly && ctx.targets.length < 3 ? -usageValue('encounter') - 2 : 0;
  if (ctx.value.usage !== 'daily') return 0;
  const bigTarget = ctx.targets.some(t => t.c.groupRole === 'elite' || t.c.groupRole === 'solo' || (t.c.hp <= t.c.bloodiedValue && t.c.groupRole !== 'minion'));
  const clump = ctx.targets.length >= 2;
  const finale = inFinale(ctx.state);
  if (minionsOnly && !desperate) return -30;
  return bigTarget || clump || desperate || finale ? 0 : -20;
}

export function heroPlaybook(archetype: HeroArchetype): Playbook {
  return {
    label: archetype,
    throttle: false,
    guardRange: Infinity,
    scoreAttack(ctx) {
      let s = baseAttackScore(ctx) + dailyGate(ctx);
      const a = ctx.actor;
      if (ctx.provokesOnMove) s -= HERO_OA_MOVE_PENALTY[archetype];
      if (ctx.provokesOnAttack) s -= HERO_OA_ATTACK_PENALTY[archetype];
      // Everyone: finish what is nearly dead; minions die to any hit.
      for (const tg of ctx.targets) {
        if (tg.c.groupRole === 'minion') s += 1.5 * tg.hitChance; // a hit is a kill
        else if (tg.c.hp <= ctx.value.avgDamage) s += 3 * tg.hitChance;
        else if (tg.c.hp <= tg.c.bloodiedValue) s += 1.5;
      }
      switch (archetype) {
        case 'striker':
          for (const tg of ctx.targets) {
            if (tg.ca) s += 2;
            if (tg.c.designations.quarryOf === a.id || tg.c.designations.cursedBy.includes(a.id) || tg.c.designations.oathOf === a.id) s += 2.5;
            const elite = tg.c.groupRole === 'elite' || tg.c.groupRole === 'solo';
            if (elite) s += 1;
          }
          if (ctx.gainsFlank) s += 2;
          s -= ctx.moveCost * 0.15;
          if (ctx.charge) s += 1;
          break;
        case 'defender':
          for (const tg of ctx.targets) {
            if (tg.c.marks.markedBy !== a.id) s += 1.5;             // spread the marks
            if (tg.c.groupRole === 'elite' || tg.c.groupRole === 'solo') s += 2; // hold the big one
            // Protect: an enemy adjacent to a soft ally is the fighter's business.
            for (const al of alliesOf(ctx.state, a)) {
              const soft = al.role === 'controller' || al.role === 'leader' || al.hp <= al.bloodiedValue;
              if (soft && footprintDistance(al.pos, al.sizeCells, tg.c.pos, tg.c.sizeCells) <= 1) s += 2;
            }
          }
          if (ctx.nearestEnemyDistance <= 1) s += 1;
          s -= ctx.moveCost * 0.1;
          break;
        case 'leader':
          for (const tg of ctx.targets) {
            // Attacks that help allies land better on the ally's target.
            for (const al of alliesOf(ctx.state, a)) if (footprintDistance(al.pos, al.sizeCells, tg.c.pos, tg.c.sizeCells) <= 1) { s += 1; break; }
          }
          s += Math.min(ctx.nearestEnemyDistance, 5) * 0.3;
          s -= ctx.moveCost * 0.2;
          break;
        case 'controller':
          s += ctx.targets.length * ctx.targets.length * 1.2;
          s += Math.min(6, ctx.value.control) * 0.5;
          s += Math.min(ctx.nearestEnemyDistance, 8) * 0.4;
          s -= Math.max(0, ctx.moveCost - 1) * 0.4;
          break;
      }
      return s;
    },
    standardExtras(state, actor, h) {
      const out: ExtraCandidate[] = [];
      const bloodied = actor.hp <= actor.bloodiedValue;
      // Second Wind: bloodied, a surge left, and nobody about to heal me (or dire).
      if (bloodied && actor.surges > 0 && !actor.history.secondWindUsed && actor.kind !== 'monster') {
        const dire = actor.hp <= Math.floor(actor.maxHp * 0.25);
        if (dire || !healerNearby(state, actor)) {
          const score = actor.surgeValue * 0.9 + 4 + (dire ? 8 : 0) + (h.enemies.length >= 2 ? 1 : 0);
          out.push({ command: { type: 'SecondWind', actorId: actor.id }, score, rationale: `${actor.name} takes a second wind` });
        }
      }
      // Stabilize a dying ally when adjacent and nobody can heal them.
      for (const al of alliesOf(state, actor)) {
        if (!al.status.dying || al.status.stable) continue;
        if (footprintDistance(actor.pos, actor.sizeCells, al.pos, al.sizeCells) > 1) continue;
        if (healerNearby(state, al)) continue;
        out.push({ command: { type: 'Stabilize', actorId: actor.id, targetId: al.id }, score: 6 + (al.status.deathFailures >= 2 ? 6 : 0), rationale: `${actor.name} stabilizes ${al.name}` });
      }
      // pass69 (rules fidelity) — RC p.145 First Aid: a standard action that lets a bloodied adjacent ally take
      // its OWN second wind without spending an action of its own (Heal DC 10). Offered only when the ally is
      // hurt enough for the surge to be worth the healer's standard, and when the ally is not going to take it
      // itself on its own turn (a dying ally is stabilized above instead).
      for (const al of alliesOf(state, actor)) {
        if (al.id === actor.id || al.status.dying || al.status.dead) continue;
        if (al.history.secondWindUsed || al.surges <= 0 || al.kind === 'monster') continue;
        if (al.hp > Math.floor(al.maxHp * 0.25)) continue;
        if (footprintDistance(actor.pos, actor.sizeCells, al.pos, al.sizeCells) > 1) continue;
        out.push({ command: { type: 'FirstAid', actorId: actor.id, targetId: al.id, mode: 'secondWind' }, score: al.surgeValue * 0.7 + 3, rationale: `${actor.name} gives ${al.name} first aid` });
      }
      // 0.8.351 (O-CONJ-C): a card that conjures into picked squares, aimed at the nearest useful squares (heroPlacement.ts).
      out.push(...heroPlacementCandidates(state, h.terrain, actor, h.enemies, h.usable, 'standard'));
      // 0.8.353 (O-CONJ-D): a card made only through one of the hero's conjurations (the Tentacles' secondary power).
      out.push(...throughConjurationCandidates(state, h.terrain, actor, h.enemies, h.usable));
      return out;
    },
    minorActions(state, actor, h) {
      const out: ExtraCandidate[] = [];
      const bloodied = actor.hp <= actor.bloodiedValue;
      // Potion when bloodied (a surge left).
      if (bloodied && actor.surges > 0) {
        for (const item of actor.consumables ?? []) {
          if (item.kind !== 'potionHealing' || item.uses <= 0) continue;
          const dire = actor.hp <= Math.floor(actor.maxHp * 0.25);
          // 0.8.318 (review of 0.8.317 round 2): taking it out and drinking it are two minor actions; with the move already
          // spent the second is paid out of the standard, which costs the attack. Only a dire hero pays that before
          // swinging; otherwise the drink waits for a turn it fits, or for a standard that had nothing to hit.
          const needsDraw = !item.inHand && (state.phase === 'combat' || state.phase === 'surprise') && !actor.passives.features.includes('quickDraw');
          const spendsStandard = needsDraw && !dire && actor.actions.minor + actor.actions.move < 2;
          // 0.8.317 (round 2): a potion on the belt comes out first (RC p.244) — the command says so and pays for it.
          out.push({ command: { type: 'DrinkPotion', actorId: actor.id, consumableId: item.id, ...(item.inHand ? {} : { draw: true }) }, score: item.amount * 0.8 + (dire ? 6 : 2), rationale: `${actor.name} drinks a ${item.name}`, ...(spendsStandard ? { spendsStandard: true } : {}) });
          break;
        }
      }
      // Designations (quarry/curse/oath): a minor power with a designate effect.
      const designators = actor.powers.map(p => p.def).filter(p => p.action === 'minor' && p.effect.some(e => e.kind === 'designate') && h.usable(p));
      for (const power of designators) {
        const which = (power.effect.find(e => e.kind === 'designate') as Extract<PowerDef['effect'][number], { kind: 'designate' }>).which;
        const already = h.enemies.some(e => (which === 'quarry' && e.designations.quarryOf === actor.id) || (which === 'curse' && e.designations.cursedBy.includes(actor.id)) || (which === 'oath' && e.designations.oathOf === actor.id));
        if (already) continue;
        const range = power.area.kind === 'ranged' ? power.area.range : power.area.kind === 'closeBurst' ? power.area.size : 20;
        // The nearest visible enemy (quarry's RAW rule), ties by lowest hp.
        const cands = h.enemies
          .filter(e => footprintDistance(actor.pos, actor.sizeCells, e.pos, e.sizeCells) <= range && hasLineOfSight(h.terrain, actor.pos, actor.sizeCells, e.pos, e.sizeCells, actor.id))
          .sort((p, q) => h.distance(actor, p) - h.distance(actor, q) || (q.groupRole === 'minion' ? -1 : 0) - (p.groupRole === 'minion' ? -1 : 0) || byCodePoint(p.id, q.id));
        const target = which === 'quarry' ? cands[0] : cands.sort((p, q) => q.maxHp - p.maxHp)[0];
        if (!target) continue;
        out.push({ command: { type: 'UsePower', actorId: actor.id, powerId: power.id, targetIds: [target.id] }, score: 3.5, rationale: `${actor.name} marks ${target.name} as ${which}` });
      }
      // 0.8.351 (O-CONJ-C): a minor-action card that conjures into picked squares (Shaped Consciousness, Static Mote).
      out.push(...heroPlacementCandidates(state, h.terrain, actor, h.enemies, h.usable, 'minor'));
      // 0.8.353 (O-CONJ-D): a keybearer expended (a free action) for the benefit that answers a need now.
      out.push(...expendCandidates(state, actor, h.enemies));
      return out;
    },
    reposition(state, actor, h) {
      void state;
      if (archetype !== 'controller' && archetype !== 'leader') return null;
      const adjacent = h.adjacentEnemies(actor);
      if (adjacent.length === 0) return null;
      const ms = movementState(actor);
      if (!ms.canMove || !ms.canShift || has(actor, 'prone')) return null;
      // Ranged classes step out of melee with a shift (never provokes).
      let best: { cell: Cell; d: number } | null = null;
      for (const e of h.reach.values()) {
        if (e.cost !== 1 || !e.endOk) continue;
        if (Math.max(Math.abs(e.cell.x - actor.pos.x), Math.abs(e.cell.y - actor.pos.y)) !== 1) continue;
        const d = h.enemies.reduce((m, en) => Math.min(m, footprintDistance(e.cell, actor.sizeCells, en.pos, en.sizeCells)), 99);
        if (d <= 1) continue;
        if (!best || d > best.d) best = { cell: e.cell, d };
      }
      return best ? { path: [best.cell], mode: 'shift', rationale: `${actor.name} steps back` } : null;
    },
    wantsActionPoint(state, actor) {
      const foes = enemiesAlive(state, actor.side);
      if (foes.length === 0) return false;
      const big = foes.some(f => f.groupRole === 'elite' || f.groupRole === 'solo');
      const realFoes = foes.filter(f => f.groupRole !== 'minion').length;
      return inFinale(state) || big || actor.hp <= actor.bloodiedValue || realFoes >= 3;
    },
  };
}

/** Playbook lookup for a whole encounter: monsters by role, party by archetype. */
export function heroPlaybookFor(c: Combatant): Playbook {
  return heroPlaybook(archetypeOf(c));
}

export type { Command };
