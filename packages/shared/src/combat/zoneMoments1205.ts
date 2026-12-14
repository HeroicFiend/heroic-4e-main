/**
 * 0.8.363 (lane T2, item 5 — "zones still read wrong"): the moments a zone sentence names, read by CLASS of wording for
 * `parseZoneText` (effectText.ts) and so for both tables (the delve's engine and the by-hand table's utils/zoneTiming).
 *
 * The reader knew "enters", "starts its turn", "ends its turn" and "leaves the zone". The compendium also prints:
 *   - the gerunds — "when ENTERING the zone or ENDING ITS TURN there" (Temple of Resolution), "a creature passing through
 *     the zone or STARTING ITS TURN in the zone" (Binding Arrows), "BEGINS its turn" (Herald the Storm Unleashed);
 *   - entry by movement — "each creature that MOVES INTO the zone or within it" (Stonewrack), "PASSING THROUGH the zone";
 *   - the OWNER's turn — "AT THE START OF YOUR TURN, each creature within the zone takes 3d10 + your Wisdom modifier fire
 *     damage" (Rain of Colorless Fire, Rain of Fire Needles, God Hammer), "any creature within the zone AT THE END OF YOUR
 *     NEXT TURN takes …" (Living Caltrop Swarm) — which had ticked at the start of EACH creature's turn;
 *   - leaving said with a pronoun — "when any enemy within the zone LEAVES IT …" (Pillar of Guardian Flame), "… that
 *     leaves it or attacks a creature outside it" (Vine Serpents), "EXITS the zone" (Radiant Cordon);
 *   - an EVENT that is not a moment of the zone — "Whenever you take damage from an attack, each enemy within the zone
 *     takes 5 psychic damage" (Agony Field) — which had defaulted to the start of each creature's turn;
 *   - "once per turn" printed in brackets INSIDE the damage sentence, and "once per round".
 * Amounts with an ability ("3d10 + your Wisdom modifier fire damage", "damage equal to your Constitution modifier") are
 * the clause grammar's (parseEffectText), as every other damage sentence's.
 * Lookbehind-free (rules/lookbehindFree.ts).
 */
export const ZONE_ENTERS_RE = /\b(?:enters?|entering|moves? into|moving into|pass(?:es)? through|passing through)\b/i;
export const ZONE_STARTS_RE = /\b(?:starts?|starting|begins?|beginning) (?:its|their|his or her) turns?\b/i;
export const ZONE_ENDS_RE = /\b(?:ends?|ending) (?:its|their|his or her) turns?\b/i;
/** "At the start of your (next) turn, …" — the zone's OWNER's turn. */
export const ZONE_OWNER_START_RE = /\bat the start of (?:each of )?your (?:next )?turns?\b/i;
/** "… at the end of your (next) turn …" — the owner's turn's end ("Any creature within the zone at the end of your next turn"). */
export const ZONE_OWNER_END_RE = /\bat the end of (?:each of )?your (?:next )?turns?\b/i;
/** "A creature can take this damage only once per turn", printed alone or in brackets inside the damage sentence; "can only
 *  take this damage once per round" (Hunger of Hadar). */
export const ZONE_ONCE_PER_RE = /\b(?:(?:can|may)\s+(?:only\s+)?(?:take|suffer)|takes|suffers)\s+(?:this|the|that)\s+damage\s+(?:only\s+)?once per (turn|round)\b/i;

/** A creature's own step out of the zone, "leaves the zone" / "leaves it" / "exits the zone" — never the zone's clock
 *  ("until you leave it") or the owner's own leaving. */
export function zoneLeaveWords(clause: string): boolean {
  if (!/\b(?:leaves?|leaving|exits?|exiting)\s+(?:the zone|the area|it)\b/i.test(clause)) return false;
  if (/\buntil (?:you|it|they|he or she)\s+(?:leaves?|exits?)\b/i.test(clause)) return false;
  return !/\byou\s+(?:leave|exit)\b/i.test(clause);
}

/** The zone's moment words in one clause. */
export function zoneMomentsOf(clause: string): { enters: boolean; starts: boolean; endsTurn: boolean; ownerStart: boolean; ownerEnd: boolean } {
  const ownerStart = ZONE_OWNER_START_RE.test(clause);
  const ownerEnd = ZONE_OWNER_END_RE.test(clause);
  return {
    enters: ZONE_ENTERS_RE.test(clause), starts: ZONE_STARTS_RE.test(clause), endsTurn: ZONE_ENDS_RE.test(clause),
    ownerStart, ownerEnd,
  };
}

/** "Whenever you take damage from an attack, …", "When an ally hits …": an event that is none of the zone's moments.
 *  Returns the event's words, or null. */
export function zoneEventLed(clause: string): string | null {
  const m = /^\s*(?:whenever|when|each time|if)\s+([^,]+),/i.exec(clause);
  if (!m) return null;
  const ev = m[1];
  const mo = zoneMomentsOf(ev);
  if (mo.enters || mo.starts || mo.endsTurn || mo.ownerStart || mo.ownerEnd || zoneLeaveWords(ev)) return null;
  // "When you move, the zone moves with you" is the zone's structure, read elsewhere.
  if (/^you move$/i.test(ev.trim())) return null;
  return ev.trim();
}
