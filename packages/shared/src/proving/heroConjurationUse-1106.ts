/**
 * 0.8.353 (lane O-CONJ-D — owed from O-CONJ-B: "the brain and the hero bot never use the secondary power (they don't pick a
 * tentacle) or expend keybearers"): the hero bot's use of what its conjurations offer.
 *
 *  - THROUGH A CONJURATION: a card the engine makes only through one of the hero's conjurations ("While a tentacle
 *    persists, you can use the secondary power through it" — `originFor.required`) is offered as an `Attack` with
 *    `options.fromConjurationId`, against the best enemy in the card's reach from that conjuration's square. Scored as a
 *    plain attack is (hit chance × average damage) plus a little for its riders, so a better swing of the hero's own wins.
 *  - EXPEND (Call Forth the Seven Keys, `expend`): a free action, offered with the benefit NAMED (`ExpendConjuration.benefit`)
 *    when it answers a need now — a bloodied hero or ally near a keybearer (the surge), a dazed/dominated/stunned one (the
 *    seventh), the hero bloodied in melee (resist), surrounded (defenses), about to attack (+2 attack / +5 damage). The
 *    teleport is never taken by the bot. One benefit per candidate; each is once per use (the engine's rule).
 *
 * Monsters own none of these cards (no statblock conjures tentacles or keybearers), so only the party's bot reads them.
 */
import type { Combatant, Conjuration, EncounterState, PowerDef } from '../combat/types.js';
import { footprintDistance, parseKey, type Terrain } from '../combat/geometry.js';
import { benefitsLeft } from '../combat/engine/conjurationBehaviours.js';
import { hitChanceOf, powerValue, type ExtraCandidate } from './brain.js';
import { byCodePoint } from '../combat/compare.js';

const lc = (s: string | null | undefined): string => (s ?? '').trim().toLowerCase();

function reachOf(power: PowerDef): number {
  return power.area.kind === 'melee' ? Math.max(1, power.area.reach) : power.area.kind === 'ranged' ? power.area.range : 0;
}

/** The hero's attacks made through one of its conjurations, the best enemy each can reach from there. */
export function throughConjurationCandidates(state: EncounterState, t: Terrain, actor: Combatant, enemies: Combatant[], usable: (p: PowerDef) => boolean): ExtraCandidate[] {
  void t;
  const out: ExtraCandidate[] = [];
  const mine = state.conjurations.filter(cj => cj.ownerId === actor.id && cj.originFor?.required && cj.originFor.powerName && cj.cells.length);
  if (!mine.length) return out;
  for (const inst of actor.powers) {
    const power = inst.def;
    if (!power.attack || !usable(power)) continue;
    const through = mine.filter(cj => lc(cj.originFor!.powerName) === lc(power.name));
    if (!through.length) continue;
    const reach = reachOf(power);
    const avg = powerValue(actor, power).avgDamage;
    let best: { cj: Conjuration; e: Combatant; score: number } | null = null;
    for (const cj of [...through].sort((a, b) => byCodePoint(a.id, b.id))) {
      const cell = parseKey(cj.cells[0]);
      for (const e of enemies) {
        if (footprintDistance(cell, 1, e.pos, e.sizeCells) > reach) continue;
        const p = hitChanceOf(power.attack.bonus, e.defenses[power.attack.vs] ?? 10);
        // Its riders (a pull, a grab) are worth a little; a creature it would finish more.
        const riders = power.hit.some(h => h.kind === 'grab' || h.kind === 'forcedMove' || h.kind === 'condition') ? 1.5 : 0;
        const score = p * avg + riders + (e.hp <= avg ? 3 * p : 0);
        if (!best || score > best.score) best = { cj, e, score };
      }
    }
    if (best) {
      out.push({
        command: { type: 'Attack', actorId: actor.id, powerId: power.id, targetIds: [best.e.id], options: { fromConjurationId: best.cj.id } },
        score: best.score, rationale: `${actor.name} attacks ${best.e.name} through ${best.cj.label}: ${power.name}`,
      });
    }
  }
  return out;
}

const DISABLING = new Set(['dazed', 'dominated', 'stunned']);

/** The keybearer benefits worth taking now, each as an expend of the keybearer that serves it best. */
export function expendCandidates(state: EncounterState, actor: Combatant, enemies: Combatant[]): ExtraCandidate[] {
  const out: ExtraCandidate[] = [];
  if (state.order[state.turnIndex] !== actor.id) return out;
  const keys = state.conjurations.filter(cj => cj.ownerId === actor.id && cj.expend && cj.cells.length);
  if (!keys.length) return out;
  const allies = Object.values(state.combatants).filter(c => c.side === actor.side && c.kind !== 'object' && !c.status.dead && !c.status.removed);
  const left = new Set(benefitsLeft(keys[0]));
  const benefits = keys[0].expend!.benefits;
  const adjacentFoes = enemies.filter(e => footprintDistance(actor.pos, actor.sizeCells, e.pos, e.sizeCells) <= 1).length;
  const near = (cj: Conjuration, c: Combatant, n: number): boolean => footprintDistance(parseKey(cj.cells[0]), 1, c.pos, c.sizeCells) <= n;
  const has = (c: Combatant, kind: string): boolean => c.conditions.some(x => x.kind === kind);
  const fromKeys = (kind: string): boolean => actor.conditions.some(x => x.kind === kind && /keys|keybearer/i.test(x.sourceLabel ?? ''));
  const push = (i: number, cj: Conjuration, score: number, why: string): void => {
    out.push({ command: { type: 'ExpendConjuration', actorId: actor.id, conjurationId: cj.id, benefit: i }, score, rationale: `${actor.name} expends ${cj.label}: ${why}` });
  };
  benefits.forEach((b, i) => {
    if (!left.has(i)) return;
    const label = b.label.toLowerCase();
    if (/healing surge/.test(label)) {
      // The keybearer with the most bloodied allies (the hero included) within 3 squares who still have surges.
      let best: { cj: Conjuration; n: number } | null = null;
      for (const cj of keys) {
        const n = allies.filter(a => (a.id === actor.id || near(cj, a, 3)) && a.hp <= a.bloodiedValue && a.surges > 0).length;
        if (n && (!best || n > best.n)) best = { cj, n };
      }
      if (best) push(i, best.cj, 4 + 2 * best.n, `${best.n} bloodied spend a healing surge`);
    } else if (/no longer dazed/.test(label)) {
      const n = allies.filter(a => [...DISABLING].some(k => has(a, k))).length;
      if (n) push(i, keys[0], 5 + 2 * n, `${n} shake off dazed, dominated or stunned`);
    } else if (/resist 15/.test(label)) {
      if (actor.hp <= actor.bloodiedValue && adjacentFoes > 0 && !fromKeys('resist')) push(i, keys[0], 4, 'resist 15 while bloodied in melee');
    } else if (/to all defenses/.test(label)) {
      if (adjacentFoes >= 2 && !fromKeys('defenseBonus')) push(i, keys[0], 3.5, '+5 to all defenses, surrounded');
    } else if (/to attack rolls/.test(label)) {
      if (actor.actions.standard > 0 && enemies.length && !fromKeys('attackBonus')) {
        const cj = [...keys].sort((a, c) => allies.filter(x => near(c, x, 3)).length - allies.filter(x => near(a, x, 3)).length)[0];
        push(i, cj, 3, '+2 to attack rolls before the attack');
      }
    } else if (/to damage rolls/.test(label)) {
      if (actor.actions.standard > 0 && enemies.length && !fromKeys('damageBonus')) {
        const cj = [...keys].sort((a, c) => allies.filter(x => near(c, x, 5)).length - allies.filter(x => near(a, x, 5)).length)[0];
        push(i, cj, 3, '+5 to damage rolls before the attack');
      }
    }
    // The teleport benefit is never the bot's (where to would be a guess).
  });
  return out;
}
