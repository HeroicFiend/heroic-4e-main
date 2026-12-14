/**
 * 0.8.351 (lane O-CONJ-A — owed from 0.8.348 F-CONJ "Honest gaps": monsters never attack conjurations): the rules of
 * `AttackConjuration` beyond the S7 reach test, shared by the command's legality and the brain that now issues it.
 *
 *  - only a melee or a ranged attack is made against a conjuration (the spirit companion: "can be targeted by melee or
 *    ranged attacks"; the engine's close and area attacks never catch one);
 *  - the attacker sees the square and has line of effect to it (RC: a target needs both) — the S7 check measured the
 *    distance only, through walls;
 *  - an encounter or daily card that is spent cannot be used, and using one spends it (the S7 command never did).
 *
 * The roll itself stays the S7 resolution in commands.ts (the conjuration's own defenses, or its owner's when it "uses
 * your defenses"; a threshold — "if it takes any damage, it disappears" — ends it there).
 */
import type { Combatant, Conjuration, DefenseKey, PowerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import { footprintCells, hasLineOfEffect, parseKey, sightToSquare } from '../geometry.js';

/** Why `c` cannot attack `cj` with `power` (beyond the S7 reach and turn tests). Empty = it can. */
export function conjurationAttackReasons(ctx: Ctx, c: Combatant, cj: Conjuration, power: PowerDef): string[] {
  const reasons: string[] = [];
  if (power.area.kind !== 'melee' && power.area.kind !== 'ranged') reasons.push(`only a melee or ranged attack can target ${cj.label}`);
  const inst = c.powers.find(p => p.def.id === power.id);
  if (inst && (inst.expended || (inst.usesLeft != null && inst.usesLeft <= 0))) reasons.push(`${power.name} is expended`);
  const t = ctx.terrain();
  const cells = cj.cells.map(parseKey);
  const elev = (k: { x: number; y: number }): number => ctx.s.battlefield.elevation?.[`${k.x},${k.y}`] ?? 0;
  if (cells.length && !cells.some(k => sightToSquare(t, c, k, elev(k)))) reasons.push(`${c.name} cannot see ${cj.label}`);
  if (cells.length && !cells.some(k => footprintCells(c.pos, c.sizeCells).some(f => hasLineOfEffect(t, f, k, 1)))) reasons.push(`no line of effect to ${cj.label}`);
  return reasons;
}

/** The defense an attack on `cj` is judged against, as the S7 resolution reads it (no conditions on the owner). */
export function conjurationDefenseValue(state: { combatants: Record<string, Combatant> }, cj: Conjuration, vs: DefenseKey): number {
  const at = cj.attackable;
  if (!at) return 10;
  // 0.8.351 (O-CONJ-B — Intellect Prism): its own printed bonus to all defenses.
  if (at.defenses === 'owner') return (state.combatants[cj.ownerId]?.defenses[vs] ?? 10) + (at.defenseBonus ?? 0);
  return (at.defenses[vs] ?? 10) + (at.defenseBonus ?? 0);
}
