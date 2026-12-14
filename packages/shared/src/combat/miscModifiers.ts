/**
 * 0.8.351 (F-MISC, Discord #feature-ideas Nov 4): the DM's-fiat number.
 *
 * "a misc. roll modifier value for attacks and damage and sometimes defenses that can be changed based on DM fiat for
 * each roll as an additional field during sessions" — the combat-advantage box is a yes/no +2; this is any number.
 *
 *  - Per roll: `AttackOptions.miscAttack` / `miscDamage` ride the use's command. Every attack roll the use makes gets
 *    the attack number as a "by hand" term, and every damage roll of a hit gets the damage number. A replay re-reads
 *    the command, so it rolls the same totals.
 *  - Standing: `Combatant.miscDefense` (set by the `SetMiscDefense` command, cleared by setting 0) is one more term in
 *    each defence it names — "AC 19 = … + misc +2" — read wherever the engine builds a defence (`defenseWithTerms`).
 *
 * No engine imports: the client reads `MISC_LIMIT`, `clampMisc` and `miscDefenseLine` too.
 */
import type { Combatant, DefenseKey, RollTerm } from './types.js';

/** The label every per-roll misc term carries — the log prints "by hand +2". */
export const MISC_ROLL_LABEL = 'by hand';
/** The label the standing defence term carries — "misc +2". */
export const MISC_DEFENSE_LABEL = 'misc';
/** A number typed at the table, kept in reach of anything the rules print (±20). */
export const MISC_LIMIT = 20;

export const DEFENSE_KEYS: readonly DefenseKey[] = ['ac', 'fort', 'ref', 'will'];
const DEFENSE_WORD: Record<DefenseKey, string> = { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' };

/** A whole number within ±MISC_LIMIT; anything else (NaN, a string, undefined) is 0. */
export function clampMisc(n: unknown): number {
  const v = typeof n === 'number' ? n : typeof n === 'string' ? Number(n) : NaN;
  if (!Number.isFinite(v)) return 0;
  return Math.max(-MISC_LIMIT, Math.min(MISC_LIMIT, Math.trunc(v)));
}

export function signedMisc(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

/** The per-roll term, or null at 0 — an attack roll's `miscAttack`, a damage roll's `miscDamage`. */
export function miscRollTerm(value: number | undefined): RollTerm | null {
  const v = clampMisc(value);
  return v ? { label: MISC_ROLL_LABEL, value: v, type: 'untyped' } : null;
}

/** The standing term in one defence, or null when the creature carries none for it. */
export function miscDefenseTerm(c: Pick<Combatant, 'miscDefense'>, key: DefenseKey): RollTerm | null {
  const v = clampMisc(c.miscDefense?.[key]);
  return v ? { label: MISC_DEFENSE_LABEL, value: v, type: 'untyped' } : null;
}

/** The creature's standing misc numbers with the zeros left out — `{}` when it carries none. */
export function normalizeMiscDefense(m: Partial<Record<DefenseKey, unknown>> | null | undefined): Partial<Record<DefenseKey, number>> {
  const out: Partial<Record<DefenseKey, number>> = {};
  for (const k of DEFENSE_KEYS) { const v = clampMisc(m?.[k]); if (v) out[k] = v; }
  return out;
}

/** "AC +2, Will −1" — the card's line; '' when nothing is set. */
export function miscDefenseLine(m: Partial<Record<DefenseKey, number>> | null | undefined): string {
  const n = normalizeMiscDefense(m);
  return DEFENSE_KEYS.filter(k => n[k]).map(k => `${DEFENSE_WORD[k]} ${signedMisc(n[k]!).replace('-', '−')}`).join(', ');
}
