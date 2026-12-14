/**
 * 0.8.353 (lane O-MOVE-HEADS — the movement and reaction heads O-CONJ-C and O-SIGHT-OA left by hand): read where an
 * event and a filter can hold them (prod statblocks of 2026-11-05/06; cards re-read from the live site's /api/entries).
 * Called FIRST by `parseTriggerText` (before readers/moveHeads-1105.ts), so the halves `splitTriggerText` makes come through
 * here too; undefined = not one of these. Filters are judged in engine/moveHeadFilters1106.ts.
 *
 *  Flank heads (21 statblocks) — "An enemy moves to a square where it flanks the kirre", "when an enemy moves to a space where
 *    it flanks the adult copper dragon", "a creature moves into a space where it flanks the centaur …", "An enemy enters a
 *    square where it flanks the ettin", "An enemy moves into position to flank Mindressa", "moves into a position that flanks
 *    the fettered dracolich", "moves to flank xirakis" → `enemyMovesAdjacent` + `flanksOwner` (the square it landed on).
 *  Within-N heads — "An enemy leaves a square within 3 squares of the dragon" (`enemyLeavesAdjacent` + `leaveWithin`),
 *    "An enemy willingly leaves …" (+ willing), "An enemy willingly moves while within 2 squares of the hook horror" (the step
 *    out of a square within 2, willing), "when an enemy within 2 squares of the flamespiker shifts" (`enemyShiftsFrom` +
 *    `leaveWithin`), "An enemy shifts to a square within 2 squares of the dragon" (the finished shift, `moved` shift +
 *    `endWithin`), "when an enemy moves within 2 squares of …" / "a creature moves or shifts within 2 squares of …"
 *    (`enemyMovesAdjacent` + `enterWithin`), "An enemy enters a square within the spawn's reach" (`enterWithinReach`),
 *    "An enemy willingly enters or leaves a square within 2 squares to Ezevon", "when an enemy enters or leaves an adjacent
 *    square" (both events: `also`).
 *  Away heads — "when an enemy adjacent to the duergar blackguard moves or shifts away from it" (the step farther; the shift
 *    rides the shift-is-a-move rule), "An enemy adjacent to and marked by the lightdrinker moves to a square that is not
 *    adjacent to the lightdrinker", "An enemy adjacent to the scarab moves more than 2 squares away from the scarab" (the
 *    finished move, `endBeyond`), "An enemy marked by the fist leaves the rotting earth aura" (`leavesAura`, the radius the
 *    statblock's aura prints — `resolveAuraRadius1106`).
 *  Marked + within N, shift or attack — "An enemy marked by and within 2 squares of the pit fiend shifts or makes an attack
 *    that doesn't include it as a target" (Pit Fiend, Rakshasa Warrior; split into halves by the monster compiler), "when an
 *    adjacent marked target leaves a square or makes an attack that does not include kathrik mel", "An adjacent enemy the
 *    blademaster has marked would move or shift".
 *  The O-CONJ-C partials — Pennel's Telicanthus half (`also`: `enemyMovesAdjacent` + `nearNamedAlly`), Mahin'drazal Guard's
 *    "a Mahin'drazal guard" as ANY guard (`notIncludingNamed`), Grayspawn Fleshtearer's "an adjacent marked enemy shifts"
 *    (an enemy that is marked, by anyone — `subjectMarked`), Turaglas / Grigori's "leaves (a square in) X's space"
 *    (`leaveWithin: 0`).
 *  Others — "when orc ally within 5 squares is forcibly moved" (`forcedMoved`, `subjectNamed`), "when an adjacent enemy does
 *    not move on its turn" (`endOfTurn` + `noMoveThisTurn`), and the hero head "You hit (and deal damage) with an opportunity
 *    attack" (Fell the Foe; it had read as an ENEMY's hit).
 *  Left unread (state the engine does not keep): the aleax's focus, the Elturgard paladin's "active defender aura", the
 *    githyanki's silver bastard sword, mounts and riders (Bone Crown Behemoth, Dire Boar, Hu-Jat, War Crodlu), "moves 3 or
 *    more squares by any means" (Shadovar Shadow Captain — the squares a move took are not on the event), Spirit Steed's
 *    Worthy Foe.
 */
import type { ParsedTrigger } from '../triggerText.js';

/** Does the phrase name the owner ("the kirre" for Kirre, "Lolth" for Lolth, "it", "him")? */
function names(phrase: string, ownerName: string | undefined): boolean {
  const p = phrase.trim().toLowerCase().replace(/^(?:the|a|an)\s+/, '').replace(/'s?$/, '');
  if (/^(?:it|him|her|them|itself)$/.test(p)) return true;
  if (!ownerName || !p) return false;
  const own = ownerName.toLowerCase().replace(/[,]/g, ' ').split(/\s+/).filter(Boolean);
  return p.split(/\s+/).every(w => own.includes(w));
}

const X = String.raw`((?:the |a )?[a-z'-]+(?: [a-z'-]+){0,4}?)`;

export function moveHeads1106(raw: string, ownerName: string | undefined, reparse?: (text: string) => ParsedTrigger | null): ParsedTrigger | null | undefined {
  const t = raw.trim().replace(/\s+/g, ' ').replace(/[.]+$/, '').replace(/^(?:when|whenever|if)\s+/i, '').toLowerCase();
  let m: RegExpExecArray | null;

  // Fell the Foe: "You hit and deal damage with an opportunity attack." — the owner's own hit (it had read as an enemy's).
  if ((m = /^you hit(?: a target)?( and deal damage)? with an opportunity attack$/.exec(t))) {
    return { when: 'hit', who: 'self', filter: { opportunity: true, ...(m[1] ? { dealtDamage: true } : {}) } };
  }
  // Flank heads.
  if ((m = new RegExp(String.raw`^(?:an enemy|a creature) (?:moves (?:to|into) (?:a |the )?(?:space|square|position) (?:where|in which) it flanks|enters a (?:space|square) where it flanks|moves into (?:a )?position (?:to flank|that flanks)|moves to flank) ${X}$`).exec(t)) && names(m[1], ownerName)) {
    return { when: 'enemyMovesAdjacent', who: 'enemy', filter: { flanksOwner: true } };
  }
  // "An enemy (willingly) leaves a square within N squares of X."
  if ((m = new RegExp(String.raw`^an enemy (willingly )?leaves a square within (\d+) squares? (?:of|to) ${X}$`).exec(t)) && names(m[3], ownerName)) {
    return { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { leaveWithin: parseInt(m[2], 10), ...(m[1] ? { willingOnly: true } : {}) } };
  }
  // "An enemy (willingly) enters or leaves a square within N squares to X" / "an enemy enters or leaves an adjacent square".
  if ((m = new RegExp(String.raw`^an enemy (willingly )?enters or leaves (?:a square within (\d+) squares? (?:of|to) ${X}|an adjacent square)$`).exec(t)) && (!m[3] || names(m[3], ownerName))) {
    const willing = m[1] ? { willingOnly: true } : {};
    const n = m[2] ? parseInt(m[2], 10) : null;
    return { when: 'enemyMovesAdjacent', who: 'enemy', filter: { ...(n != null ? { enterWithin: n } : {}), ...willing },
      also: [{ when: 'enemyLeavesAdjacent', who: 'enemy', filter: { ...(n != null ? { leaveWithin: n } : {}), ...willing } }] };
  }
  // "An enemy willingly moves while within 2 squares of the hook horror." — a step out of a square within 2.
  if ((m = new RegExp(String.raw`^an enemy (willingly )?moves while within (\d+) squares? of ${X}$`).exec(t)) && names(m[3], ownerName)) {
    return { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { leaveWithin: parseInt(m[2], 10), ...(m[1] ? { willingOnly: true } : {}) } };
  }
  // "when an enemy within 2 squares of the flamespiker shifts", "An enemy within 5 squares of the blessed shifts."
  if ((m = new RegExp(String.raw`^an enemy within (\d+) squares? of ${X} shifts$`).exec(t)) && names(m[2], ownerName)) {
    return { when: 'enemyShiftsFrom', who: 'enemy', filter: { leaveWithin: parseInt(m[1], 10) } };
  }
  // "An enemy shifts to a square within 2 squares of the dragon." — the finished shift, where it ended.
  if ((m = new RegExp(String.raw`^an enemy shifts (?:to|into) a square within (\d+) squares? of ${X}$`).exec(t)) && names(m[2], ownerName)) {
    return { when: 'moved', who: 'enemy', filter: { moveMode: ['shift'], endWithin: parseInt(m[1], 10) } };
  }
  // "when an enemy moves within 2 squares of X", "when a creature moves or shifts within 2 squares of X".
  if ((m = new RegExp(String.raw`^(?:an enemy|a creature) moves(?: or shifts)? (?:to a square )?within (\d+) squares? of ${X}$`).exec(t)) && names(m[2], ownerName)) {
    return { when: 'enemyMovesAdjacent', who: 'enemy', filter: { enterWithin: parseInt(m[1], 10) } };
  }
  // "An enemy enters a square within the spawn's reach."
  if ((m = new RegExp(String.raw`^an enemy enters a square within ${X}'s? reach$`).exec(t)) && names(m[1], ownerName)) {
    return { when: 'enemyMovesAdjacent', who: 'enemy', filter: { enterWithinReach: true } };
  }
  // "when an enemy adjacent to the duergar blackguard moves or shifts away from it"
  if ((m = new RegExp(String.raw`^an enemy adjacent to ${X} (?:moves|shifts|moves or shifts) away from ${X}$`).exec(t)) && names(m[1], ownerName) && names(m[2], ownerName)) {
    return { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { stepAway: 'farther' } };
  }
  // "An enemy adjacent to and marked by the lightdrinker moves to a square that is not adjacent to the lightdrinker."
  if ((m = new RegExp(String.raw`^an enemy adjacent to and marked by ${X} moves to a square that is not adjacent to ${X}$`).exec(t)) && names(m[1], ownerName) && names(m[2], ownerName)) {
    return { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { onlyIfMarkedByMe: true, stepAway: 'notAdjacent' } };
  }
  // "An enemy adjacent to the scarab moves more than 2 squares away from the scarab." — judged as the move ends.
  if ((m = new RegExp(String.raw`^an enemy adjacent to ${X} moves more than (\d+) squares? away from ${X}$`).exec(t)) && names(m[1], ownerName) && names(m[3], ownerName)) {
    return { when: 'moved', who: 'enemy', filter: { adjacent: true, endBeyond: parseInt(m[2], 10) } };
  }
  // "An enemy marked by the fist leaves the rotting earth aura." — the radius is the statblock's (`resolveAuraRadius1106`).
  if ((m = new RegExp(String.raw`^an enemy marked by ${X} leaves (?:the|its) ([a-z' -]+?) aura$`).exec(t)) && names(m[1], ownerName)) {
    return { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { onlyIfMarkedByMe: true, leavesAura: -1 }, unreadPart: `aura:${m[2].trim()}` };
  }
  // "An enemy marked by and within N squares of X shifts" / "… makes an attack that doesn't include it as a target" (the
  // halves the monster compiler splits Pit Fiend's and Rakshasa Warrior's line into).
  if ((m = new RegExp(String.raw`^an enemy marked by and within (\d+) squares? of ${X} (shifts|makes an attack that (?:does not|doesn't) include (?:it|${X}) as a target)$`).exec(t)) && names(m[2], ownerName) && (!m[4] || names(m[4], ownerName))) {
    const n = parseInt(m[1], 10);
    return m[3] === 'shifts'
      ? { when: 'enemyShiftsFrom', who: 'enemy', filter: { onlyIfMarkedByMe: true, leaveWithin: n } }
      : { when: 'enemyAttacksOther', who: 'enemy', filter: { onlyIfMarkedByMe: true, range: n } };
  }
  // Kathrik Mel: "when an adjacent marked target leaves a square or makes an attack that does not include kathrik mel"
  if ((m = new RegExp(String.raw`^an adjacent marked (?:target|enemy) leaves a square or makes an attack that (?:does not|doesn't) include ${X}(?: as a target)?$`).exec(t)) && names(m[1], ownerName)) {
    return { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { onlyIfMarkedByMe: true },
      also: [{ when: 'enemyAttacksOther', who: 'enemy', filter: { onlyIfMarkedByMe: true, adjacent: true } }] };
  }
  // Spiked Blademaster: "An adjacent enemy the blademaster has marked would move or shift." — the step of a marked enemy
  // beside it; the shift rides the shift-is-a-move rule (one head, so it is answered once).
  if ((m = new RegExp(String.raw`^an adjacent enemy ${X} has marked would move(?: or shift)?$`).exec(t)) && names(m[1], ownerName)) {
    return { when: 'markedEnemyMoves', who: 'enemy', filter: { adjacent: true } };
  }
  // Pennel: "when a target pennel has marked leaves a square adjacent to pennel or enters a square adjacent to telicanthus"
  if ((m = new RegExp(String.raw`^a target ${X} has marked leaves a square adjacent to ${X} or enters a square adjacent to ${X}$`).exec(t)) && names(m[1], ownerName) && names(m[2], ownerName) && !names(m[3], ownerName)) {
    const ally = m[3].replace(/^(?:the|a)\s+/, '').trim();
    return { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { onlyIfMarkedByMe: true },
      also: [{ when: 'enemyMovesAdjacent', who: 'enemy', filter: { onlyIfMarkedByMe: true, nearNamedAlly: ally } }] };
  }
  // Mahin'drazal Guard: "An enemy adjacent to the guard shifts or uses an attack power that does not include a Mahin'drazal
  // guard as a target." — any guard of that name, not this one only.
  if ((m = new RegExp(String.raw`^an enemy adjacent to ${X} shifts or uses an attack power that (?:does not|doesn't) include an? ([a-z' -]+?) as a target$`).exec(t)) && names(m[1], ownerName)) {
    return { when: 'enemyShiftsFrom', who: 'enemy',
      also: [{ when: 'enemyAttacksOther', who: 'enemy', filter: { adjacent: true, notIncludingNamed: m[2].trim() } }] };
  }
  // …and the half the monster compiler splits it into: "An enemy adjacent to the guard uses an attack power that does not include
  // a Mahin'drazal guard as a target" — read as about the guard, then widened to any creature of that name.
  if (reparse && (m = /^(.+ (?:does not|doesn't) include )an? ([a-z' -]+?)( as a target)$/.exec(t)) && names(m[2], ownerName) && m[2].trim().split(/\s+/).length > 1) {
    const last = (ownerName ?? '').trim().split(/\s+/).pop()?.toLowerCase() ?? 'it';
    const read = reparse(`${m[1]}the ${last}${m[3]}`);
    return read ? { ...read, filter: { ...read.filter, notIncludingNamed: m[2].trim() } } : read;
  }
  // Grayspawn Fleshtearer: "when an adjacent marked enemy shifts" — the statblock marks nobody, so "marked" is an enemy that
  // is marked (by any creature), the plain reading of the word.
  if (/^an adjacent marked enemy shifts$/.test(t)) return { when: 'enemyShiftsFrom', who: 'enemy', filter: { subjectMarked: true } };
  // Turaglas: "when an enemy leaves turaglas' space"; Grigori: "An enemy leaves a square in Grigori's space while Grigori is in
  // his swarm of rats form." — a step out of a square of the owner's own space (only a swarm's space can hold another).
  if ((m = new RegExp(String.raw`^an enemy leaves (?:a square in )?${X}'s? space(?: while (.+))?$`).exec(t)) && names(m[1], ownerName)) {
    return { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { leaveWithin: 0 },
      unreadPart: `a creature inside the ${m[1].replace(/^the /, '')}'s space (the engine lets a creature share a space only with a swarm${m[2] ? `; "while ${m[2]}" is not judged` : ''})` };
  }
  // Orc Sergeant: "when orc ally within 5 squares is forcibly moved"
  if ((m = /^(?:an? )?([a-z]+) ally within (\d+) squares?(?: of [a-z' -]+)? is (?:forcibly moved|pushed, pulled, or slid)$/.exec(t))) {
    return { when: 'forcedMoved', who: 'ally', filter: { range: parseInt(m[2], 10), subjectNamed: m[1] } };
  }
  // Cyan Bloodbane: "when an adjacent enemy does not move on its turn" — the end of that enemy's turn.
  if (/^an adjacent enemy (?:does not|doesn't) move (?:on|during) its turn$/.test(t)) {
    return { when: 'endOfTurn', who: 'enemy', filter: { adjacent: true, noMoveThisTurn: true } };
  }
  return undefined;
}

/** "leaves the rotting earth aura": the radius of the statblock's aura of that name (a trait "Rotting Earth ✦ Aura 1"). The
 *  placeholder (`leavesAura: -1`, `unreadPart: 'aura:<name>'`) is resolved here; no such aura = the head stays unread. */
export function resolveAuraRadius1106(parsed: ParsedTrigger | null, traits: Array<{ name: string; description?: string | null; range?: number | null }>): ParsedTrigger | null {
  if (!parsed || parsed.filter?.leavesAura !== -1) return parsed;
  const name = (parsed.unreadPart ?? '').replace(/^aura:/, '');
  const trait = traits.find(t => t.name.toLowerCase().includes(name) || name.includes(t.name.toLowerCase()));
  const radius = trait ? (trait.range ?? Number(/\baura (\d+)\b/i.exec(`${trait.name} ${trait.description ?? ''}`)?.[1] ?? NaN)) : NaN;
  if (!Number.isFinite(radius) || radius < 1) return null;
  const { unreadPart: _u, ...rest } = parsed;
  void _u;
  return { ...rest, filter: { ...rest.filter, leavesAura: radius } };
}
