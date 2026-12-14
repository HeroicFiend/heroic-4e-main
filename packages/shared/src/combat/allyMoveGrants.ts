/**
 * 0.8.351 — lane T-WARLORD-A (Nov 4; plan decision 1): the compile half of the moves a warlord's card GRANTS an
 * ally. The runtime half is engine/grantedMoves.ts. Each reader is called from one place with a minimal edit.
 */

/**
 * Wolf Pack Tactics' Special line: "Before the attack, an ally adjacent to you or to the target can shift 1 square as a
 * free action." The Special-line move reader skipped every sentence naming an action ("a sentence that names an action
 * cost is a usage rule, not a move"), so the card's whole point was dropped with no note. A move PERMITTED to another
 * creature "as a free action" is a rider — the free action is the ally's, spent on the move itself. Only that shape: a
 * subject that is an ally or the target, "can shift / move / teleport", "as a free action", and no other action named.
 */
const GRANTED_FREE_MOVE = /^(?:(?:before|after)(?:\s+or\s+after)?\s+the\s+attack,\s*)?(?:an?|one|each|the|that)\s+(?:ally|allies|target)\b[^.;]*?\bcan\s+(?:shift|move|teleport)\b[^.;]*?\bas\s+a\s+free\s+action\s*\.?\s*$/i;
export function grantedFreeMove(sentence: string): boolean {
  const s = sentence.trim();
  return GRANTED_FREE_MOVE.test(s) && !/\b(?:move|minor|standard)\s+action\b/i.test(s);
}

/**
 * Opening Shove's Hit line: "Then choose one ally you can see. That ally either shifts a number of squares equal to your
 * Intelligence modifier or makes a melee basic attack against the target." The printed EITHER without "can" — "<subject>
 * either <verb>s … or <verb>s …" — is one branch, never both (pass69's GAP-7 rule; the "can either" and "can A or B"
 * spellings were read, this one was not, so the ally both shifted and swung). Returns the two halves with the subject
 * in front of each, for the caller's clause grammar to read whole; null when the clause is not this shape. Only the verbs
 * of a move or an attack open a half, so a value phrase's "or" ("takes ongoing 5 damage or is dazed") is not cut.
 */
const INDICATIVE_EITHER = /^(?:then,?\s+)?(that ally|the ally|the triggering ally|the target)\s+either\s+(.+?)\s*\.?\s*$/i;
const HALF_VERB = String.raw`(?:shifts|moves|teleports|makes|charges|uses|stands)\b`;
export function indicativeEitherHalves(clause: string): { subject: string; halves: Array<[string, string]> } | null {
  const m = INDICATIVE_EITHER.exec(clause.trim());
  if (!m) return null;
  const [, subject, body] = m;
  if (!new RegExp(`^${HALF_VERB}`, 'i').test(body)) return null;
  const halves: Array<[string, string]> = [];
  const orAt = new RegExp(String.raw`\s+or\s+(?=${HALF_VERB})`, 'gi');
  for (let o = orAt.exec(body); o; o = orAt.exec(body)) {
    const left = body.slice(0, o.index).trim();
    const right = body.slice(o.index + o[0].length).trim();
    if (left && right) halves.push([left, right]);
  }
  return halves.length ? { subject, halves } : null;
}
