/**
 * 0.8.351 (lane O-REROLL-B) — rerolls of a hit's damage DICE: the partial rerolls, the critical hit and the area attack.
 *
 * 0.8.348 (D-REROLL) made "reroll the damage (roll)" in the attacker's own hit window: the base expression rolled again,
 * not on a critical hit nor on a close/area attack's shared roll. This module adds what that shape lacked, in the same
 * window and the same settlement (`attack.ts settleDamageReroll`):
 *
 *   which dice    `Effect rerollDamage.dice` — 'all' (the whole roll, as before), 'one' (one die: Luckbender Gloves, the
 *                 Raven Queen's Shroud, Axe Expertise), 'each' (any of the dice: Sure Shot, Soul Cutter, Unleash
 *                 Devastation), 'atMost' N (every die showing N or lower: Silver Exorcism, Brutal Arrows, Pelor's Scepter;
 *                 `until` — "you keep rerolling a die until you get a number other than 1 or 2");
 *   critical hit  decision 24: a crit's maximized dice are not rerolled (they have nothing to gain); the EXTRA critical
 *                 dice (a high-crit weapon's, the enchantment's) can be. A crit with no extra dice has nothing to reroll
 *                 and is not offered;
 *   area attack   decision 24: an area or close attack's one shared damage roll is rerolled once for all targets — in the
 *                 window of the target whose hit rolled it (the first one hit); every later target takes the new number.
 *                 A later target's window has no roll of its own and offers none;
 *   the price     Damage Gambit's ability modifier more on a higher reroll and taken on a lower one (`gambit`).
 *
 * Which die "one" rerolls, and which "each" rerolls, is the engine's choice, the same for a seat and the brain (the seat's
 * button names the card, not the die): "one" takes the die that gains most on average ((sides + 1) / 2 − shown), "each"
 * the dice under their average. A "must use the second result" partial reroll is offered (and the brain takes it) only
 * when a die is under its average — otherwise it can only cost. Dice come from the one rng stream, die by die, in the
 * order the expression lists them — a replay draws the same.
 */
import type { AbilityKey, Effect, TriggerDef, WindowRollAnswer } from '../types.js';
import type { Ctx } from './ctx.js';

export type DamageRerollSpec = Extract<Effect, { kind: 'rerollDamage' }>;

/** One die of a damage roll, as it lies now. `part` 'base' — the power's damage expression; 'crit' — the extra dice a
 *  critical hit added (high crit, the enchantment's critical dice). */
export interface DamageDie { v: number; sides: number; part: 'base' | 'crit';
  /** 0.8.353 (O-REROLL-C — "reroll any WEAPON damage die"): the die is one of the expression's [W] dice. */
  weapon?: boolean }

/** The dice of the `RollMade` bodies a roll emitted (sides read off the expression, group by group, in order).
 *  `weaponDice` (0.8.353): how many of each roll's first dice are the [W] dice (the weapon terms roll first). */
export function diceOfRolls(rolls: ReadonlyArray<{ expr: string; dice?: number[] }>, part: DamageDie['part'], weaponDice = 0): DamageDie[] {
  const out: DamageDie[] = [];
  for (const r of rolls) {
    const sides: number[] = [];
    for (const m of r.expr.matchAll(/(\d*)d(\d+)/gi)) for (let i = 0; i < parseInt(m[1] || '1', 10); i++) sides.push(parseInt(m[2], 10));
    (r.dice ?? []).forEach((v, i) => { if (sides[i]) out.push({ v, sides: sides[i], part, ...(i < weaponDice ? { weapon: true } : {}) }); });
  }
  return out;
}

/** The rerollDamage effect a trigger carries (the first one). */
export function damageRerollSpecOf(t: TriggerDef): DamageRerollSpec | null {
  for (const e of t.then.effects ?? []) if (e.kind === 'rerollDamage') return e;
  return null;
}

const avg = (d: DamageDie): number => (d.sides + 1) / 2;

/** 0.8.353 (O-REROLL-C): the indices ordered by what a reroll gains on average (most first; the first on a tie). */
export function byGain(dice: readonly DamageDie[], idx: readonly number[]): number[] {
  return [...idx].sort((a, b) => (avg(dice[b]) - dice[b].v) - (avg(dice[a]) - dice[a].v) || a - b);
}

/** The dice this answer may touch at all (0.8.353: `weaponDiceOnly` — the [W] dice). */
export function eligibleDice(spec: DamageRerollSpec, dice: readonly DamageDie[]): number[] {
  return dice.map((_, i) => i).filter(i => !spec.weaponDiceOnly || dice[i].weapon);
}

/** The dice this answer would roll again (indices into `dice`): see the module note for the engine's choice. 0.8.353
 *  (O-REROLL-C): `pick` — the seat's own pick (`React.dice`), kept when every index is one the answer may touch. */
export function diceToReroll(spec: DamageRerollSpec, dice: readonly DamageDie[], pick?: readonly number[]): number[] {
  const idx = eligibleDice(spec, dice);
  if (pick?.length && pick.every(i => idx.includes(i)) && new Set(pick).size === pick.length
    && (spec.dice !== 'upTo' || pick.length <= (spec.count ?? 1)) && (spec.dice !== 'one' || pick.length === 1)) return [...pick];
  switch (spec.dice ?? 'all') {
    case 'all': return idx;
    case 'atMost': return idx.filter(i => dice[i].v <= (spec.atMost ?? 1));
    case 'each': return idx.filter(i => dice[i].v < avg(dice[i]));
    // 0.8.353 (O-REROLL-C — Vorpal Weapon, Leave It Dead): every die showing its maximum.
    case 'max': return idx.filter(i => dice[i].v >= dice[i].sides);
    // 0.8.353 (Staff of Fiery Might): at most `count` dice — the ones under their average that gain most.
    case 'upTo': return byGain(dice, idx).filter(i => dice[i].v < avg(dice[i])).slice(0, spec.count ?? 1);
    case 'one': {
      // "one damage die that results in a 1" (Axe Expertise): one of the dice showing that low.
      let best = -1, gain = -Infinity;
      for (const i of idx) {
        if (spec.atMost != null && dice[i].v > spec.atMost) continue; const g = avg(dice[i]) - dice[i].v; if (g > gain) { gain = g; best = i; } }
      return best < 0 ? [] : [best];
    }
  }
}

/** Is there anything for this answer to reroll? A partial reroll that must keep the new roll is worth offering only when a
 *  die it would roll is under its average; 'atMost' only when a die shows that low; anything else when there are dice. */
export function damageRerollAnswers(spec: DamageRerollSpec, dice: readonly DamageDie[]): boolean {
  if (!dice.length) return false;
  // 0.8.353 (O-REROLL-C): an exploding die adds, so any die at its maximum answers; "up to N" any die under its average.
  if (spec.dice === 'max' || spec.dice === 'upTo') return diceToReroll(spec, dice).length > 0;
  const picked = diceToReroll(spec, dice);
  if (!picked.length) return false;
  if ((spec.dice ?? 'all') === 'one' && spec.keep === 'second') return picked.some(i => dice[i].v < avg(dice[i]));
  return true;
}

/** The brain's rule for a partial reroll (the whole-roll rule stays `rerollWindow.brainTakesDamageReroll`). */
export function brainTakesDiceReroll(spec: DamageRerollSpec, dice: readonly DamageDie[]): boolean {
  if (!damageRerollAnswers(spec, dice)) return false;
  if (spec.keep === 'higher' || (spec.dice ?? 'all') === 'atMost' || spec.dice === 'each' || spec.dice === 'max' || spec.dice === 'upTo') return true;
  const picked = diceToReroll(spec, dice);
  return picked.reduce((n, i) => n + dice[i].v, 0) < picked.reduce((n, i) => n + avg(dice[i]), 0);
}

/**
 * Roll the chosen dice again, in place: 'second' keeps each new die, 'higher' the better of each pair ('all' with
 * 'higher' keeps the better TOTAL, as the whole-roll reroll does). `until`: a die is rolled again while it still shows
 * `atMost` or lower (at most 20 times). Returns the sums before and after and the new dice drawn (for the log).
 */
export function rerollDice(ctx: Ctx, spec: DamageRerollSpec, dice: DamageDie[], pick?: readonly number[]): { before: number; after: number; drawn: number[]; drawnSides: number[]; picked: number[] } {
  const picked = diceToReroll(spec, dice, pick);
  const drawn: number[] = [];
  const drawnSides: number[] = [];
  const draw = (sides: number): number => { const v = ctx.die(sides); drawn.push(v); drawnSides.push(sides); return v; };
  // 0.8.353 (O-REROLL-C — Vorpal Weapon, Leave It Dead): the exploding die. Each die at its maximum is rolled again and the
  // new die ADDED (the die itself stands); `until` — a new die at its maximum is rolled again and added too (at most 20).
  if (spec.dice === 'max') {
    let added = 0;
    for (const i of picked) {
      let v = draw(dice[i].sides); added += v;
      let guard = 0;
      while (spec.until && v >= dice[i].sides && guard++ < 20) { v = draw(dice[i].sides); added += v; }
    }
    return { before: 0, after: added, drawn, drawnSides, picked };
  }
  const before = picked.reduce((n, i) => n + dice[i].v, 0);
  const fresh = picked.map(i => {
    let v = draw(dice[i].sides);
    if (spec.until && spec.atMost) { let guard = 0; while (v <= spec.atMost && guard++ < 20) v = draw(dice[i].sides); }
    return v;
  });
  const freshSum = fresh.reduce((a, b) => a + b, 0);
  const wholeHigher = spec.keep === 'higher' && (spec.dice ?? 'all') === 'all';
  picked.forEach((i, k) => {
    if (wholeHigher) { if (freshSum > before) dice[i].v = fresh[k]; return; }
    dice[i].v = spec.keep === 'higher' ? Math.max(dice[i].v, fresh[k]) : fresh[k];
  });
  const after = picked.reduce((n, i) => n + dice[i].v, 0);
  return { before, after, drawn, drawnSides, picked };
}

/** The window option's words for a damage reroll ("Reroll damage: …", "Reroll one damage die: …"). */
export function damageRerollWindowAnswer(spec: DamageRerollSpec): WindowRollAnswer {
  const out: WindowRollAnswer = { rerollDamage: spec.keep };
  if (spec.dice && spec.dice !== 'all') {
    out.rerollDice = spec.dice;
    if (spec.dice === 'atMost' && spec.atMost) out.rerollAtMost = spec.atMost;
    if (spec.dice === 'upTo' && spec.count) out.rerollCount = spec.count;
  }
  return out;
}

/** Damage Gambit's ability modifier, as the owner has it (0 or more). */
export function gambitAmount(abilities: Record<AbilityKey, number>, g: NonNullable<DamageRerollSpec['gambit']>): number {
  return Math.max(0, Math.floor(((abilities[g.ability] ?? 10) - 10) / 2));
}
