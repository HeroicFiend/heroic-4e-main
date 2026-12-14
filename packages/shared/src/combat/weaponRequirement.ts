import type { Predicate } from './types.js';

const WEAPONS: Record<string, Extract<Predicate, {kind: 'self.wielding'}>['what']> = {
  'light blade': 'lightBlade', 'heavy blade': 'heavyBlade', bow: 'bow', crossbow: 'crossbow', sling: 'sling', shuriken: 'shuriken',
};

/** Closed alternative-list grammar shared by compilation and legacy power use.
 * An unrecognized alternative/qualifier stays manual as a WHOLE requirement;
 * never salvage recognized words into a weaker requirement. Other requirements
 * retain their existing parser, including conjunctive/two-weapon requirements. */
export function weaponAlternativeRequirement(text: string | null | undefined): Predicate | null {
  const source = (text ?? '').replace(/^\s*requirements?:\s*/i, '').trim();
  const match = /^you must be wielding\s+(.+)$/i.exec(source);
  if (!match || !/\bor\b/i.test(match[1])) return null;
  // Only named weapon-category lists belong to this parser. Count/hand/mode
  // requirements (e.g. two melee weapons OR ranged) stay with existing logic.
  if (!/^(?:(?:a|an)\s+)?(?:light blade|heavy blade|bow|crossbow|sling|shuriken)(?=\s*(?:,|or\b))/i.test(match[1])) return null;
  const body = match[1].replace(/\.$/, '').trim().toLowerCase();
  // Commas enumerate alternatives; a final OR is required. No AND or sentence suffix.
  const list = /^(.+?)(?:,?\s+or\s+)([^,]+)$/.exec(body);
  if (!list) return { kind: 'manual', label: source };
  const terms = [...list[1].split(','), list[2]];
  const any: Predicate[] = [];
  for (const term of terms) {
    const word = term.trim().replace(/^(?:a|an)\s+/, '');
    const what = Object.prototype.hasOwnProperty.call(WEAPONS, word) ? WEAPONS[word] : undefined;
    if (!what) return { kind: 'manual', label: source };
    any.push({ kind: 'self.wielding', what });
  }
  return { kind: 'or', any };
}