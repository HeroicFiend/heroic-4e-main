/**
 * 0.8.351 (lane O-CONJ-C — O-SIGHT-OA's count: "14 interrupt move heads unread"): the monster heads about a creature's
 * movement that the grammar left unread, read where an event and a filter can hold them (prod statblocks, read
 * 2026-11-05). Called first by `parseTriggerText` (the halves `splitTriggerText` makes come through here too); undefined =
 * not one of these, so the rest of the grammar reads it as before.
 *
 *   Aspect of Moradin     "when an adjacent enemy uses the stand up action"        → enemyStandsAdjacent (the stand-up's
 *                                                                                     interrupt pass, engine/actMoments.ts)
 *   Grayspawn Fleshtearer "when an adjacent marked enemy shifts"                   → markedEnemyShifts, adjacent
 *   Ulruun                "An enemy marked by Ulruun shifts away from a square that is adjacent to Ulruun."
 *                                                                                  → markedEnemyShifts, adjacent
 *   Sahuagin Raider       "An enemy flanked by the sahuagin shifts." (and "when a flanked enemy shifts")
 *                                                                                  → enemyShiftsFrom, flankedByOwner
 *   Id Fiend              "An enemy moves without teleporting to a square within 2 squares of the id fiend."
 *                                                                                  → enemyMovesAdjacent, enterWithin 2, notTeleport
 *   Lolth                 "An enemy enters a square within 3 squares of Lolth."    → enemyMovesAdjacent, enterWithin 3
 *   Hippogriff Dreadmount "While the hippogriff is not flying, an adjacent enemy willingly moves without teleporting to a
 *                          square that is not adjacent to the dreadmount."         → enemyLeavesAdjacent, willing, the step
 *                                                                                     to a square not adjacent, owner not flying
 *   Braxat Juvenile       "An enemy marked by the juvenile and within 3 squares of it moves away from it."
 *   Hound of Ill Omen     "An enemy within 3 squares of the hound and marked by it willingly moves away from it."
 *   Hejkin Sparker        "An enemy marked by the hejkin moves away from it or …"  → markedEnemyMoves, the step farther
 *   Mahin'drazal Guard    "… uses an attack power that does not include a Mahin'drazal guard as a target"
 *                                                                                  → read as "the guard" (this guard only)
 *   Rust Monster Nightmare "when an enemy teleports into or out of a square adjacent to the rust monster nightmare"
 *                                                                                  → moved/teleport at its DEPARTURE
 *   Pennel                "when a target pennel has marked leaves a square adjacent to pennel or enters a square adjacent
 *                          to telicanthus"                                         → the first half (`unreadPart` says the second)
 * Left unread: Turaglas ("an enemy leaves turaglas' space" — a creature inside the monster's own space).
 */
import type { ParsedTrigger } from '../triggerText.js';

/** Does the phrase name the owner ("the hejkin" for Hejkin Sparker, "Lolth" for Lolth the Spider Queen, "it")? */
function names(phrase: string, ownerName: string | undefined): boolean {
  const p = phrase.trim().toLowerCase().replace(/^(?:the|a|an)\s+/, '').replace(/'s?$/, '');
  if (/^(?:it|him|her|them|itself)$/.test(p)) return true;
  if (!ownerName || !p) return false;
  const own = ownerName.toLowerCase().replace(/[,]/g, ' ').split(/\s+/).filter(Boolean);
  return p.split(/\s+/).every(w => own.includes(w));
}

const X = String.raw`((?:the |a )?[a-z'-]+(?: [a-z'-]+){0,3}?)`;

export function moveHeads1105(raw: string, ownerName: string | undefined, reparse: (text: string) => ParsedTrigger | null): ParsedTrigger | null | undefined {
  const t = raw.trim().replace(/\s+/g, ' ').replace(/[.]+$/, '').replace(/^(?:when|whenever|if)\s+/i, '').toLowerCase();
  let m: RegExpExecArray | null;
  if (/^an adjacent enemy uses the stand[- ]up action$/.test(t)) return { when: 'enemyStandsAdjacent', who: 'enemy' };
  if (/^an adjacent marked enemy shifts$/.test(t)) return { when: 'markedEnemyShifts', who: 'enemy', filter: { adjacent: true }, ownMark: true };
  if ((m = new RegExp(String.raw`^an enemy marked by ${X} shifts away from a square (?:that is )?adjacent to ${X}$`).exec(t)) && names(m[1], ownerName) && names(m[2], ownerName)) {
    return { when: 'markedEnemyShifts', who: 'enemy', filter: { adjacent: true } };
  }
  if (/^a flanked enemy shifts$/.test(t) || ((m = new RegExp(String.raw`^an enemy flanked by ${X} shifts$`).exec(t)) && names(m[1], ownerName))) {
    return { when: 'enemyShiftsFrom', who: 'enemy', filter: { flankedByOwner: true } };
  }
  if ((m = new RegExp(String.raw`^an enemy (moves without teleporting to|enters) a square within (\d+) squares? of ${X}$`).exec(t)) && names(m[3], ownerName)) {
    const n = parseInt(m[2], 10);
    return { when: 'enemyMovesAdjacent', who: 'enemy', filter: { enterWithin: n, ...(m[1] === 'enters' ? {} : { notTeleport: true }) } };
  }
  if ((m = new RegExp(String.raw`^while ${X} is not flying, an adjacent enemy willingly moves without teleporting to a square that is not adjacent to ${X}$`).exec(t)) && names(m[1], ownerName) && names(m[2], ownerName)) {
    return { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { willingOnly: true, stepAway: 'notAdjacent', ownerIs: { kind: 'not', p: { kind: 'self.has', condition: 'flying' } } } };
  }
  // "moves away from it": a marked enemy's step that takes it farther from the owner.
  {
    const a = new RegExp(String.raw`^an enemy marked by ${X}(?: and within (\d+) squares? of (?:it|${X}))? (willingly )?moves away from ${X}$`).exec(t);
    const b = a ? null : new RegExp(String.raw`^an enemy within (\d+) squares? of ${X} and marked by (?:it|${X}) (willingly )?moves away from ${X}$`).exec(t);
    if (a && names(a[1], ownerName) && (!a[3] || names(a[3], ownerName)) && names(a[5], ownerName)) {
      return { when: 'markedEnemyMoves', who: 'enemy', filter: { stepAway: 'farther', ...(a[2] ? { range: parseInt(a[2], 10) } : {}), ...(a[4] ? { willingOnly: true } : {}) } };
    }
    if (b && names(b[2], ownerName) && (!b[3] || names(b[3], ownerName)) && names(b[5], ownerName)) {
      return { when: 'markedEnemyMoves', who: 'enemy', filter: { stepAway: 'farther', range: parseInt(b[1], 10), ...(b[4] ? { willingOnly: true } : {}) } };
    }
  }
  // Hero heads (O-SIGHT-OA's 3): Engaging Pursuit, Warden's Refusal. (Spirit Steed's "the enemy designated by your Worthy
  // Foe feature" names a designation the engine keeps no state for — left unread.)
  if (/^an enemy that started its turn adjacent to your spirit companion ends its movement no longer adjacent to your spirit companion$/.test(t)) {
    return { when: 'moved', who: 'enemy', filter: { companionLeft: true } };
  }
  if ((m = /^an enemy marked by you ends its (?:movement|move) within (\d+) squares? of you and is flanking (?:one of )?your all(?:y|ies)$/.exec(t))) {
    return { when: 'moved', who: 'enemy', filter: { onlyIfMarkedByMe: true, endWithin: parseInt(m[1], 10), flankingOwnersAlly: true } };
  }
  if ((m = new RegExp(String.raw`^an enemy teleports into or out of a square adjacent to ${X}$`).exec(t)) && names(m[1], ownerName)) {
    return { when: 'moved', who: 'enemy', filter: { moveMode: ['teleport'], teleportDeparture: 'adjacentFromOrTo' } };
  }
  if ((m = new RegExp(String.raw`^a target ${X} has marked leaves a square adjacent to ${X} or (enters a square adjacent to .+)$`).exec(t)) && names(m[1], ownerName) && names(m[2], ownerName)) {
    return { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { onlyIfMarkedByMe: true }, unreadPart: m[3] };
  }
  // "… does not include a Mahin'drazal guard as a target" — any guard of the name; read as this one (the owner).
  if ((m = /^(.+ does not include )a ([a-z' -]+?)( as a target)$/.exec(t)) && names(m[2], ownerName)) {
    const last = (ownerName ?? '').trim().split(/\s+/).pop()?.toLowerCase() ?? 'it';
    const read = reparse(`${m[1]}the ${last}${m[3]}`);
    return read ? { ...read, unreadPart: `"a ${m[2]}" read as this ${last} only, not every one of them` } : read;
  }
  return undefined;
}

/** "the teleport fails" / "the target's movement ends" — the response stops the triggering movement. */
export function stopsTriggeringMove(text: string): boolean {
  return /\bthe teleport fails\b|\b(?:the )?(?:target|triggering (?:enemy|creature))'s movement (?:ends|stops)\b/i.test(text);
}

/** Drop the notes those sentences left (the trigger's `interruptEffect` does the work now). */
export function dropStopMoveNotes(notes: string[], misses: Array<{ power?: string; text: string }>, powerName: string): void {
  for (let i = notes.length - 1; i >= 0; i--) {
    if (!stopsTriggeringMove(notes[i])) continue;
    const reduced = notes[i].replace(/(?:,\s*)?(?:and\s+)?the teleport fails(?:\s+and)?|(?:,\s*)?(?:and\s+)?(?:if the attack hits,\s*)?(?:the )?(?:target|triggering (?:enemy|creature))'s movement (?:ends|stops)/gi, '').replace(/^[\s,.;]+|[\s,.;]+$/g, '');
    const gone = notes[i];
    if (reduced && reduced.length > 3) notes[i] = reduced; else notes.splice(i, 1);
    const at = misses.findIndex(mm => mm.power === powerName && mm.text === gone);
    if (at >= 0) { if (reduced && reduced.length > 3) misses[at] = { ...misses[at], text: reduced }; else misses.splice(at, 1); }
  }
}
