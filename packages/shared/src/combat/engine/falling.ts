/**
 * 0.8.351 (O-FLIGHT) — the landing of a fall, by the Rules Compendium (glossary text read from prod, Nov 5).
 *
 * RC p.209, Falling:
 *  - "A creature takes 1d10 damage for each 10 feet it falls, to a maximum of 50d10. The creature falls prone when it
 *    lands, unless it somehow takes no damage from the fall." (1 square = 5 feet: 1d10 per 2 squares, rounded down.)
 *  - "Reducing Falling Damage: If a creature has training in Acrobatics, it can make a check to reduce the damage of a
 *    fall." Acrobatics (RC, Reduce Falling Damage, Trained only): "Action: Free action. The check is a response to
 *    falling. Result: The amount of falling damage that the creature takes is reduced by one-half the check result
 *    (rounded down). If the falling damage is reduced to 0, the creature lands standing."
 *  - "High-Altitude Falls: … such a creature falls 500 feet during its first turn of falling. If it is still falling at
 *    the start of its turn, it can take actions on that turn as normal. If none of those actions expressly halts the
 *    fall, the creature falls 500 feet at the end of the turn. This sequence continues until the creature lands."
 *  - "If a creature is flying when it starts a high-altitude fall, it has one chance to halt the fall by making a DC 30
 *    Athletics check as an immediate reaction, with a bonus to the check equal to the creature's fly speed. On a
 *    success, the creature falls 100 feet and then stops falling. On a failure, the creature falls as normal."
 *
 * Every fall the engine makes lands here — off a ledge or into a pit (`effects.fall`) and out of the air
 * (`altitude.fallFromAltitude`). The Acrobatics check is free and only ever helps, so the engine makes it for any
 * creature trained in the skill (a hero's sheet training, a monster's Skills line) whenever the fall deals damage.
 * Two standing traits read by the grammar soften it further: Slow Fall (the whole check comes off) and Catstep Boots
 * (half the damage, and it always lands on its feet).
 */
import type { Combatant, HeldLanding } from '../types.js';
import { Ctx, rollDice } from './ctx.js';
import { canAct, has, traitActive } from '../conditions.js';
import { addCondition, applyDamage, endCondition, skillBonus, skillRoll } from './effects.js';
import { fallGuardOnLanding, fallGuardReady, fallShorterOf } from './flightB1105.js';
import { openFallWindow } from './fallWindow1106.js';

/** RC p.209: at most 50d10 — 100 squares. */
export const MAX_FALL_DICE = 50;
/** RC p.209: a high-altitude fall drops 500 feet (100 squares) a turn. */
export const HIGH_FALL_SQUARES = 100;
/** RC p.209: a flier's DC 30 Athletics check halts a high-altitude fall after 100 feet (20 squares). */
export const HALT_FALL_SQUARES = 20;
export const HALT_FALL_DC = 30;

/** 1d10 per 10 feet (2 squares), at most 50d10. */
export function fallDiceFor(squares: number): number {
  return Math.min(MAX_FALL_DICE, Math.max(0, Math.floor(squares / 2)));
}

/** Is it TRAINED in the skill? A hero's sheet says (`trainedSkills`); a monster's Skills line lists only trained skills. */
export function trainedIn(c: Combatant, skill: string): boolean {
  const k = skill.toLowerCase();
  if (c.trainedSkills) return c.trainedSkills.some(s => s.toLowerCase() === k || s.toLowerCase().startsWith(`${k} `));
  if (c.kind === 'monster') return Object.keys(c.skills ?? {}).some(s => s.toLowerCase() === k);
  return false;
}

export interface LandingOpts {
  /** The squares it actually fell (the `Fell` event's distance). */
  squares: number;
  /** The squares that count for damage (a flier's fly speed taken off, RC "Flying Creatures"). */
  counted: number;
  why: string;
  /** Text added to the log line ("its fly speed of 6 taking 6 off the fall"). */
  slowed?: string;
  /** The fall is a "knocked prone" in the air (RC: not prone until it lands and takes falling damage). */
  knockedProne?: boolean;
  /** 0.8.353 (O-FLIGHT-C): a drop the creature makes on its own move (into a pit) — Hop Down and Tree Runner apply. */
  voluntary?: boolean;
}

/** RC (Acrobatics, Hop Down): "The creature can make this Acrobatics check only if the drop is no more than 10 feet." */
export const HOP_DOWN_SQUARES = 2;
export const HOP_DOWN_DC = 15;

/**
 * 0.8.353 (O-FLIGHT-C): the skill its reduce-falling-damage check is made with, or null — Acrobatics when trained (RC:
 * "Trained only"); Mighty Leap's Athletics (`fallCheck`) when that is the better one, trained or not. Nothing for a creature
 * that cannot act (a free action is an action).
 */
export function fallCheckSkill(c: Combatant): string | null {
  if (c.status.dead || has(c, 'unconscious') || has(c, 'stunned') || has(c, 'petrified')) return null;
  const alt = c.conditions.map(x => x.data?.fallCheck).find((v): v is string => typeof v === 'string') ?? null;
  const acro = trainedIn(c, 'Acrobatics') ? 'Acrobatics' : null;
  if (alt && (!acro || skillBonus(c, alt) > skillBonus(c, acro))) return alt;
  return acro;
}

/** Tree Runner: a drop of its own of no more than its speed. */
function jumpsDownFree(c: Combatant, squares: number): boolean {
  return c.conditions.some(x => x.data?.jumpDown === 'speed') && squares <= Math.max(0, c.speed);
}

/**
 * The creature lands: roll the damage on the counted squares, take the Acrobatics check off it when trained, apply it,
 * and lay prone unless the fall dealt nothing (or Catstep Boots). Returns the damage taken.
 *
 * 0.8.353 (O-FLIGHT-C): a drop on its own move (`voluntary`) may be a Hop Down (10 feet or less, DC 15 Acrobatics: lands
 * standing, unhurt) or, under Tree Runner, no fall at all (its speed or less); and where the flow can wait for the seat
 * (engine/fallWindow1106.ts) the landing is held on the seat's window — the damage rolled and shown, the rest made on the
 * answer (`settleLanding`). Returns 0 while it is held.
 */
export function landFall(ctx: Ctx, c: Combatant, o: LandingOpts): number {
  delete c.falling;
  if (o.voluntary && jumpsDownFree(c, o.squares)) {
    ctx.emit({ type: 'Fell', combatantId: c.id, squares: o.squares, damage: 0 });
    ctx.note(`${c.name} jumps down ${o.squares} square${o.squares === 1 ? '' : 's'} and lands standing (Tree Runner — no falling damage)`, 'good');
    if (o.knockedProne) for (const inst of c.conditions.filter(x => x.kind === 'prone')) endCondition(ctx, c, inst.id, 'removed');
    return 0;
  }
  // 0.8.351 (O-FLIGHT-B — Treetop Lurker): "treat the distance you fall as being 20 feet shorter" (flightB1105.ts).
  const shorter = fallShorterOf(c);
  if (shorter > 0 && o.counted > 0) ctx.note(`${c.name}'s fall counts ${Math.min(shorter, o.counted)} square${Math.min(shorter, o.counted) === 1 ? '' : 's'} shorter`, 'info');
  const dice = fallDiceFor(Math.max(0, o.counted - shorter));
  let damage = 0;
  if (dice > 0) {
    const r = rollDice(ctx, `${dice}d10`, { label: 'fall' });
    damage = r.total;
    ctx.emit({ type: 'RollMade', kind: 'damage', combatantId: null, expr: `${dice}d10`, breakdown: r.breakdown, value: r.total, label: 'falling damage', dice: r.dice });
  }
  const half = traitActive(c, 'halfFallDamage');
  if (damage > 0 && half) {
    const was = damage;
    damage = Math.floor(damage / 2);
    ctx.note(`${c.name} takes half the falling damage (${was} → ${damage})`, 'info');
  }
  const held: HeldLanding = { combatantId: c.id, squares: o.squares, damage, why: o.why, ...(o.slowed ? { slowed: o.slowed } : {}), ...(o.knockedProne ? { knockedProne: true } : {}), ...(half ? { half: true } : {}) };
  // RC Hop Down: any creature (not "trained only"), a drop of its own of 10 feet or less.
  const hop = !!o.voluntary && damage > 0 && o.squares <= HOP_DOWN_SQUARES && canAct(c);
  if (damage > 0) {
    const skill = fallCheckSkill(c);
    const guard = fallGuardReady(ctx, c);
    if (openFallWindow(ctx, c, held, { hop, acrobatics: skill, guard: guard?.name ?? null, guardReduce: guard?.reduce ?? 0 })) return 0;
  }
  return settleLanding(ctx, c, held, { hop, acrobatics: 'auto', guard: 'auto' });
}

/**
 * 0.8.353 (O-FLIGHT-C): the rest of a landing once the damage is rolled — a Hop Down's check, the reduce-falling-damage
 * check, the fall guard, the damage and the prone. `'auto'` = what the engine does unasked (the check for a trained
 * creature; the guard for a creature nobody is asked about — a seat that would be asked is told "by hand"); true / false =
 * the seat's answer in its window.
 */
export function settleLanding(ctx: Ctx, c: Combatant, held: HeldLanding, choice: { hop?: boolean; acrobatics: boolean | 'auto'; guard: boolean | 'auto' }): number {
  let damage = held.damage;
  const sq = `${held.squares} square${held.squares === 1 ? '' : 's'}`;
  const unprone = (): void => { if (held.knockedProne) for (const inst of c.conditions.filter(x => x.kind === 'prone')) endCondition(ctx, c, inst.id, 'removed'); };
  if (choice.hop && damage > 0 && canAct(c)) {
    const check = skillRoll(ctx, c, 'Acrobatics', 'hop down', 0, HOP_DOWN_DC);
    if (check.total >= HOP_DOWN_DC) {
      ctx.emit({ type: 'Fell', combatantId: c.id, squares: held.squares, damage: 0 });
      ctx.note(`${c.name} hops down ${sq} and lands standing (Acrobatics ${check.total} vs DC ${HOP_DOWN_DC} — no falling damage)`, 'good');
      unprone();
      return 0;
    }
    ctx.note(`${c.name} tries to hop down and falls (Acrobatics ${check.total} vs DC ${HOP_DOWN_DC})`, 'warn');
  }
  let acrobatics = '';
  const skill = damage > 0 && choice.acrobatics !== false ? fallCheckSkill(c) : null;
  if (skill) {
    const check = skillRoll(ctx, c, skill, 'reduce falling damage');
    const off = traitActive(c, 'slowFall') ? check.total : Math.floor(check.total / 2);
    const was = damage;
    damage = Math.max(0, damage - off);
    acrobatics = `, ${skill} ${check.total} taking ${Math.min(off, was)} off`;
  }
  // 0.8.351 (O-FLIGHT-B — Buoyancy of Thought): the fall guard's points off, and it lands on its feet (flightB1105.ts).
  const guard = choice.guard === false ? { damage, standing: false } : fallGuardOnLanding(ctx, c, damage, choice.guard === true);
  damage = guard.damage;
  ctx.emit({ type: 'Fell', combatantId: c.id, squares: held.squares, damage });
  if (damage <= 0) {
    // RC: no damage, so not prone ("If the falling damage is reduced to 0, the creature lands standing"). A "knocked
    // prone" in the air is undone by the safe landing.
    ctx.note(`${c.name} drops ${sq} and lands ${acrobatics ? 'standing' : 'unhurt'} (${held.why}${held.slowed ?? ''}${acrobatics})`, 'info');
    unprone();
    return 0;
  }
  ctx.note(`${c.name} falls ${sq} (${held.why}${held.slowed ?? ''}${acrobatics})`, 'warn');
  applyDamage(ctx, c, { amount: damage, types: [], sourceId: null, label: 'falling', auto: true, skipWeakened: true });
  if (held.half || guard.standing) {
    // Catstep Boots: "always land on your feet" — a knock-down in the air that landed is undone too.
    unprone();
  } else if (!c.status.dead && !has(c, 'prone')) addCondition(ctx, c, 'prone', 'permanent', { sourceId: null, sourceLabel: 'fell' });
  return damage;
}

/** The turn marker a high-altitude fall started on (its first turn of falling is the turn it began in). */
function turnMark(ctx: Ctx): string {
  return `${ctx.s.round}:${ctx.s.turnIndex}`;
}

/**
 * A fall of more than 100 squares (RC "High-Altitude Falls"). A flier gets its one DC 30 Athletics check (+ its fly
 * speed) first: on a success it drops 20 squares and stops. Otherwise it drops 100 squares now and keeps falling
 * (`Combatant.falling`) — another 100 at the end of each of its turns, landing when it reaches the ground.
 * Returns true when it handled the fall (the caller lands nothing).
 */
export function startHighFall(ctx: Ctx, c: Combatant, squares: number, o: { why: string; wings: number; knockedProne: boolean }): boolean {
  if (squares <= HIGH_FALL_SQUARES) return false;
  // RC p.210: knocked prone in the air, it "isn't actually prone until it lands and takes falling damage" — and this
  // landing is turns away (`landFall` lays the prone when it lands hurt).
  if (o.knockedProne) for (const inst of c.conditions.filter(x => x.kind === 'prone')) endCondition(ctx, c, inst.id, 'removed');
  if (o.wings > 0) {
    const check = skillRoll(ctx, c, 'Athletics', 'halt the fall', o.wings);
    if (check.total >= HALT_FALL_DC) {
      c.altitude = squares - HALT_FALL_SQUARES;
      ctx.emit({ type: 'Fell', combatantId: c.id, squares: HALT_FALL_SQUARES, damage: 0 });
      ctx.note(`${c.name} drops ${HALT_FALL_SQUARES} squares and catches itself in the air (${o.why}; Athletics ${check.total} vs DC ${HALT_FALL_DC})`, 'good');
      return true;
    }
  }
  c.altitude = squares - HIGH_FALL_SQUARES;
  c.falling = { squares: HIGH_FALL_SQUARES, wings: o.wings > 0, knockedProne: o.knockedProne, started: turnMark(ctx) };
  ctx.note(`${c.name} falls ${HIGH_FALL_SQUARES} squares (500 feet) and is still falling, ${c.altitude} squares up (${o.why})`, 'warn');
  return true;
}

/** The fall goes on at the end of its turn — 100 squares more, or the rest of the way down (then it lands). */
export function continueHighFall(ctx: Ctx, c: Combatant, wingsNow: number): void {
  const f = c.falling;
  if (!f) return;
  const up = Math.max(0, c.altitude ?? 0);
  if (up <= 0) { delete c.falling; return; }
  // Its first turn of falling is the turn the fall began in: that turn's 100 squares are already behind it.
  if (f.started === turnMark(ctx)) return;
  if (up > HIGH_FALL_SQUARES) {
    c.altitude = up - HIGH_FALL_SQUARES;
    f.squares += HIGH_FALL_SQUARES;
    delete f.started;
    ctx.note(`${c.name} falls another ${HIGH_FALL_SQUARES} squares and is still falling, ${c.altitude} squares up`, 'warn');
    return;
  }
  delete c.altitude;
  if (c.moveMode === 'fly') c.moveMode = 'ground';
  const total = f.squares + up;
  const wings = f.wings ? wingsNow : 0;
  landFall(ctx, c, {
    squares: total, counted: Math.max(0, total - wings), why: 'a long fall',
    ...(wings > 0 ? { slowed: `, its fly speed of ${wings} taking ${Math.min(wings, total)} off the fall` } : {}),
    knockedProne: f.knockedProne,
  });
}

/** It flew, or something held it up: the high-altitude fall is over (RC "expressly halts the fall"). */
export function haltHighFall(ctx: Ctx, c: Combatant, why: string): void {
  if (!c.falling) return;
  delete c.falling;
  ctx.note(`${c.name} halts its fall (${why})`, 'good');
}

/** RC p.210: a flying creature that dies does not stay up — the body drops to the ground (no one is hurt by it). */
export function bodyFalls(ctx: Ctx, c: Combatant): void {
  const up = Math.max(0, c.altitude ?? 0);
  delete c.falling;
  if (up <= 0) return;
  delete c.altitude;
  if (c.moveMode === 'fly') c.moveMode = 'ground';
  ctx.emit({ type: 'Fell', combatantId: c.id, squares: up, damage: 0 });
  ctx.note(`${c.name}'s body falls ${up} square${up === 1 ? '' : 's'} to the ground`, 'info');
}
