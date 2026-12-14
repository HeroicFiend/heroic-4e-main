/**
 * 0.8.353 (O-FLIGHT-C) — the Acrobatics variants of a fall O-FLIGHT left noted (called from flightText.ts; read from prod
 * Nov 6):
 *
 *  - Mighty Leap (Fighter Utility 2, c1a75e42): "Until the end of your turn, you gain a +5 power bonus to Athletics checks
 *    to jump. In addition, any jump you make is considered to have a running start, and you can make an Athletics check
 *    instead of an Acrobatics check to reduce falling damage." → `fallCheck: 'Athletics'` for this turn (engine/falling.ts:
 *    the reduce-falling-damage check is made with Athletics when that is the better one, trained or not). The clause had
 *    been read as a bare Athletics check (rolled for nothing); the running start stays noted (jumps are not modelled).
 *  - Tree Runner (Ranger Utility 16, 3eaff526): "Until the end of your next turn, … and you can jump down a number of squares
 *    equal to your speed without having to make an Acrobatics check to reduce falling damage." → `jumpDown: 'speed'` until
 *    the end of your next turn: a drop the creature makes on its own move (into a pit, off a ledge) of no more than its
 *    speed in squares deals no falling damage and it lands standing. The clause had been read as a bare Acrobatics check.
 */
import type { Effect } from './types.js';

/** Said again in this module's own words before the sentences are split. */
export function flightCRewrite(text: string): string {
  return text
    .replace(/,\s*and you can make an Athletics check instead of an Acrobatics check to reduce falling damage\./gi,
      '. You reduce falling damage with an Athletics check instead of an Acrobatics check until the end of your turn.')
    .replace(/,\s*and you can jump down a number of squares equal to your speed without having to make an Acrobatics check to reduce falling damage\./gi,
      '. Until the end of your next turn, you can jump down a number of squares equal to your speed without taking falling damage.');
}

/** One sentence (trimmed of its end mark by the caller), or null. */
export function flightCSentence(sentence: string): { effects: Effect[]; notes: string[] } | null {
  const s = sentence.trim().replace(/[.;]+$/, '');
  if (/^you reduce falling damage with an athletics check instead of an acrobatics check until the end of your turn$/i.test(s)) {
    return { effects: [{ kind: 'condition', condition: 'custom', duration: 'thisTurn', who: 'self',
      data: { fallCheck: 'Athletics', label: 'Athletics against falls', text: 'Athletics instead of Acrobatics to reduce falling damage' } } as Effect], notes: [] };
  }
  if (/^until the end of your next turn, you can jump down a number of squares equal to your speed without taking falling damage$/i.test(s)) {
    return { effects: [{ kind: 'condition', condition: 'custom', duration: 'eont', who: 'self',
      data: { jumpDown: 'speed', label: 'Jump down', text: 'jump down up to your speed without falling damage' } } as Effect], notes: [] };
  }
  return null;
}
