/**
 * 0.8.365 (lane Z3 — the zone's actions do what they print): what an action a zone gives (zoneKinds1206 `ZoneAction1206`)
 * DOES, read by kind into `ZoneAct1206.do` — for the delve's engine (engine/zoneActs1206Engine.ts lays each on the bar as a
 * power while the zone stands) and the by-hand table (its "Zone: <power> — <action>" entry resolves through it):
 *
 *   - "As a move action, you can move the zone 3 squares", "Move Action: You move the zone up to 5 squares", "You can take a
 *     move action to push the zone … up to 3 squares", "1 square as part of a move action, or 3 squares as a move action" —
 *     the zone moves that far (`move`);
 *   - "As a minor action, you can slide one creature within the zone 2 squares", "teleport a creature within the zone 5
 *     squares" — one creature in the zone (`oneInZone`); "slide each creature within the zone 1 square", "cause each creature
 *     in the zone to take 5 damage and fall prone" — each one (`eachInZone`);
 *   - "While within the zone, you and any ally can teleport 2 squares as a move action", "any ally can use a move action to
 *     shift 4 squares", "teleport to any space within 10 squares of you" — the user itself (`self`);
 *   - "You can use the Grease Attack power, using a square within the zone as the origin square" — that card of the owner's
 *     (`power`).
 * What it does is said in the effect reader's words and read by it (the caller passes `parseEffectText`). An action whose
 * doing needs a person — a square picked inside the zone, two allies swapped, a list of actions printed after it, the
 * zone reshaped — keeps its reason (`why`). No power names; lookbehind-free (Safari 16.0–16.3).
 */
import type { Effect, ZoneAct1206, ZoneFilter } from './types.js';

type ParseEffect = (text: string) => { effects: Effect[]; notAutomated: string[] };

const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10 };
const n = (w: string): number => NUM[w.toLowerCase()] ?? parseInt(w, 10);

/** What one action does, or why it is said only. */
export function zoneActDo1206(a: { who: ZoneAct1206['who']; action: ZoneAct1206['action']; text: string }, parse: ParseEffect): Pick<ZoneAct1206, 'do' | 'why'> {
  const t = a.text.replace(/\s+/g, ' ').trim();
  const once = /\bonce per round\b/i.test(t) ? { once: 'round' as const } : {};
  const read = (sentence: string): Effect[] | null => {
    const r = parse(sentence);
    return r.effects.length && !r.notAutomated.length ? r.effects : null;
  };
  // Moving the zone ("move the zone", "push the zone", "move one zone").
  if (a.who === 'owner') {
    const both = /\bor (\d+|[a-z]+) squares? as an? (?:move|minor) action\b/i.exec(t);
    const mv = /\b(?:move|push) (?:the|one) zone(?: and each creature in it)?(?: up to)? (\d+|one|two|three|four|five|six|seven|eight|ten) squares?\b/i.exec(t);
    if (mv) {
      const squares = both ? n(both[1]) : n(mv[1]);
      // The creatures a printed rider carries with it are not moved by the zone ("and each creature in it", "any immobilized
      // or prone creature in it slides with it").
      const carries = /\beach creature in it\b|\bslides? with it\b|\bslide up to \d+ squares, staying inside\b/i.test(t);
      return { do: { move: squares, ...once }, ...(carries ? { why: 'the creatures the zone carries with it are moved by hand' } : {}) };
    }
    if (/\bexpand or contract the zone\b/i.test(t)) return { why: 'the zone is reshaped by hand (the table and the engine move a zone, they do not resize it on demand)' };
    if (/\b(?:take|perform) the following actions\b/i.test(t)) return { why: 'the actions are the ones printed after it — each is used from the card' };
    const pw = /\buse the (?:power )?([A-Z][A-Za-z' -]+?)(?: power\b|$|,| using| at will| once| with)/.exec(t);
    if (pw && !/^secondary$/i.test(pw[1].trim())) return { do: { power: pw[1].trim() } };
    if (/\bsecondary (?:power|attack)\b|\brepeat the attack\b/i.test(t)) return { why: "the card's own secondary attack — used from the card" };
    // One creature in the zone, or each.
    const one = /\b(slide|teleport|push|pull) (?:one|a|any) creature (?:with)?in the zone (?:up to )?(\d+) squares?\b/i.exec(t);
    if (one) {
      const fx = read(`You ${one[1].toLowerCase()} the target ${one[2]} squares.`);
      if (fx) return { do: { effects: fx, on: 'oneInZone', filter: 'creature', ...once } };
    }
    const each = /\b(slide|push|pull) each creature (?:with)?in the zone (?:up to )?(\d+) squares?\b/i.exec(t);
    if (each) {
      const fx = read(`You ${each[1].toLowerCase()} the target ${each[2]} squares.`);
      if (fx) return { do: { effects: fx, on: 'eachInZone', filter: 'creature', ...once } };
    }
    const cause = /\bcause each (creature|enemy) in the zone to (.+?)(?: if the creature| if it\b|$)/i.exec(t);
    if (cause) {
      const words = cause[2].replace(/^take\b/i, 'takes').replace(/\band fall prone\b/i, 'and falls prone').replace(/[.\s]+$/, '');
      const fx = /\byour [a-z]+ or [a-z]+ modifier\b/i.test(words) ? null : read(`The target ${words}.`);
      if (fx) return { do: { effects: fx, on: 'eachInZone', filter: cause[1].toLowerCase() === 'enemy' ? 'enemy' : 'creature', ...once } };
      return { why: 'the damage names a choice of two abilities — rolled by hand' };
    }
    if (/\bteleport to (?:a|any) square (?:with)?in the zone\b/i.test(t)) return { why: 'the square in the zone is picked on the map — teleport there by hand' };
    if (/\bfly your speed\b/i.test(t)) return { why: 'flying inside the zone is moved by hand' };
    if (/\bslide that enemy\b/i.test(t)) return { why: 'the enemy it names is the one the sentence before names — slid by hand' };
    return { why: 'what the action does is not read' };
  }
  // A creature in the zone (or the owner's side near it): its own move.
  if (/\bswapping positions\b/i.test(t)) return { why: 'two allies swap squares — moved by hand' };
  if (/\badjacent to an enemy\b|\bunoccupied space within the zone\b|\bto any square within the zone\b|\bfrom one square in the zone to another\b|\bto another square within the zone\b/i.test(t)
    && !/\b(?:shift|teleport) (\d+) squares to another square within the zone\b/i.test(t)) return { why: 'the square it moves to is picked inside the zone on the map — moved by hand' };
  const self = /\b(teleport|shift) (?:up to )?(\d+) squares?\b/i.exec(t) ?? /\b(teleport) to any space within (\d+) squares of you\b/i.exec(t);
  if (self) {
    const fx = read(`You ${self[1].toLowerCase()} ${self[2]} squares.`);
    if (fx) return { do: { effects: fx, on: 'self', ...once } };
  }
  return { why: 'what the action does is not read' };
}
