/**
 * 0.8.353 (lane O-REROLL-C) — the SEAT picks which damage dice a partial reroll rolls again, where the card gives it the
 * choice.
 *
 * 0.8.351 (O-REROLL-B) let the engine choose the die for everyone ("the die that gains most on average"); the seat's button
 * named the card, not the die. A card that says "you can reroll a single damage die" (Raptor's Eye Rage, Luckbender Gloves,
 * the Raven Queen's Shroud, Poetic Flourish's "one damage die, using either result", Speaker's Action's "one die") or "a
 * number of damage dice equal to or less than the staff's enhancement bonus" (Staff of Fiery Might) leaves the pick to the
 * player, so the hit window now offers ONE OPTION PER PICK (`WindowOption.rerollPick`, words in `dicePick`):
 *
 *   one die    one option per distinct die as it lies (same sides, same face = one option), the engine's own pick first
 *              ("the 1 on a d10", "the 4 on a d10", …);
 *   up to N    one option per count k = 1 … N: the k dice that gain most ("the 1 and the 2"); for a "must keep the new
 *              result" reroll, any other k-set does worse on average, so the sets are the honest choice;
 *   any dice   ("you can reroll any of the damage dice", "each damage die once") the same prefixes, up to every die under
 *              its average — at most six options.
 *
 * The answer names the pick (`React.dice` / `Interrupt.dice`); the settlement rolls exactly those (`damageReroll.ts
 * diceToReroll` keeps a valid pick). A seat that answers without a pick, the brain and a lapsed window take the engine's
 * pick, as before. The dice-showing-1-or-2 rules ('atMost'), the whole roll ('all') and the exploding die ('max') leave no
 * choice and keep one option.
 */
import type { DamageDie, DamageRerollSpec } from './damageReroll.js';
import { byGain, diceToReroll, eligibleDice } from './damageReroll.js';

export interface DicePick { pick: number[]; words: string }

const face = (d: DamageDie): string => `the ${d.v} on a d${d.sides}`;
const avg = (d: DamageDie): number => (d.sides + 1) / 2;

/** The options a seat is offered for this answer on these dice; [] when the card leaves no choice (one option, as before). */
export function dicePickOptions(spec: DamageRerollSpec, dice: readonly DamageDie[]): DicePick[] {
  const mode = spec.dice ?? 'all';
  const idx = eligibleDice(spec, dice);
  if (!idx.length) return [];
  const out: DicePick[] = [];
  if (mode === 'one') {
    // atMost on a one-die card ("one damage die that results in a 1"): only the dice showing that low.
    const pool = idx.filter(i => spec.atMost == null || dice[i].v <= spec.atMost);
    const first = diceToReroll(spec, dice)[0];
    const seen = new Set<string>();
    for (const i of [...(first != null ? [first] : []), ...byGain(dice, pool)]) {
      const k = `${dice[i].sides}:${dice[i].v}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ pick: [i], words: face(dice[i]) });
    }
  } else if (mode === 'upTo' || mode === 'each') {
    const ranked = byGain(dice, idx);
    const max = mode === 'upTo' ? Math.min(spec.count ?? 1, ranked.length) : Math.min(6, ranked.length);
    // A "keep the new result" set past the dice under their average can only cost: offered up to there (at least one).
    const useful = spec.keep === 'second' ? Math.max(1, ranked.filter(i => dice[i].v < avg(dice[i])).length) : ranked.length;
    for (let k = 1; k <= Math.min(max, useful); k++) {
      const pick = ranked.slice(0, k);
      out.push({ pick, words: pick.map(i => face(dice[i])).join(', ') });
    }
    // The engine's own pick first (the dice under their average for "any dice"; the best N for "up to N").
    const own = diceToReroll(spec, dice).join(',');
    const at = out.findIndex(o => o.pick.join(',') === own);
    if (at > 0) out.unshift(...out.splice(at, 1));
  }
  return out.length > 1 ? out : [];
}

/** Is `pick` one of the options this answer offered (a seat's `React.dice`)? */
export function pickOffered(options: ReadonlyArray<{ powerId: string; rerollPick?: number[] }>, powerId: string, pick: readonly number[] | undefined): boolean {
  if (!pick?.length) return true;
  return options.some(o => o.powerId === powerId && !!o.rerollPick && o.rerollPick.length === pick.length && o.rerollPick.every((v, i) => v === pick[i]));
}
