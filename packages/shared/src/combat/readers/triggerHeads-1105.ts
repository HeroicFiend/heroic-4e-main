/**
 * 0.8.351 (lane O-ITEMS) — trigger heads the item cards print that the trigger grammar read wrong or not at all. Each is
 * either RESPELLED into a head the grammar already reads (returned as a string), READ here (a ParsedTrigger-shaped
 * object), or REFUSED (null: the card stays noted rather than answering the wrong event). Undefined = not a head of
 * these shapes. `s` is the grammar's own normalised, lower-cased head.
 *
 *   "An enemy attack hits your Will."                    (Phrenic Armor) — read as ANY enemy hit; respelled "an enemy hits
 *                                                         you with an attack against your will" (`filter.vs`).
 *   "An enemy attack targets your Will."                 (Diadem of Exquisite Communication) — the same, `attacked`.
 *   "An attack knocks you prone."                        (Nimble Shoes) — read as any enemy ATTACK on the owner; the event
 *                                                         is prone landing on the owner (`conditionApplied` prone).
 *   "A creature teleports to a square adjacent to you."  (Anchoring Armor) — unread; another creature's teleport ending
 *                                                         beside the owner (`moved`, teleport, `endAdjacent`).
 *   "You take damage from a melee attack by an enemy marked by you."   (Ghost Dance Weapon) — unread; `takesDamage` from a
 *                                                         melee attack whose attacker the owner marks.
 *   "You move more than 3 squares."                      (Shadowdance Armor) — "4 or more squares".
 *   "You hit or miss with an arcane at-will attack power, or you hit no targets with a melee or ranged arcane encounter
 *        attack power."                                  (Twinned Spell) — two heads (`also`); "hit no targets" = `missedAll`.
 *   "You miss every target with an arcane encounter attack spell."   (Defiling Recovery) — a spell is an arcane power.
 *   "You would make a melee attack against a target with partial concealment or superior concealment."   (Nightmare's
 *                                                         Keen Senses) — the OWNER's own attack about to be made; it had
 *                                                         read as an enemy attacking the owner. Refused here (the card is
 *                                                         a no-action use before the owner's attack, readers/items-1105).
 */

import type { TriggerDef, TriggerWhen } from '../types.js';

type Head = { when: TriggerWhen; who?: TriggerDef['who']; filter?: TriggerDef['filter'] };
/** Two heads of the owner's own, one card: "<head>, or you <head>" — each is read alone and the second rides `also`. */
export type SplitHeads = { split: [string, string] };

export function respellTriggerHead1105(s: string): string | Head | SplitHeads | null | undefined {
  const t = s.replace(/[.\s]+$/, '').trim();
  let m: RegExpExecArray | null;
  // "You hit or miss with an arcane at-will attack power, or you hit no targets with a melee or ranged arcane encounter
  // attack power." (Twinned Spell) — two of the owner's own events.
  if ((m = /^(you (?:hit|miss|hit or miss|use|attack) [^,]+?),? or (you (?:hit|miss|hit no targets|miss every target|use) .+)$/.exec(t)) && !/\bor you\b/.test(m[1])) {
    return { split: [m[1], m[2]] };
  }
  // "you hit no targets with …" is the miss of every target (`missedAll`); "… attack spell" is an arcane attack power
  // (Defiling Recovery: "You miss every target with an arcane encounter attack spell" — spells are arcane powers).
  if (/^you hit no targets with\b/.test(t)) return t.replace(/^you hit no targets with\b/, 'you miss every target with').replace(/\battack spell$/, 'attack power');
  if (/^you miss (?:every|all|each) targets? with .*\battack spell$/.test(t)) return t.replace(/\battack spell$/, 'attack power');
  if ((m = /^an enemy(?:'s)? attack (hits|targets|misses) your (ac|armor class|fortitude|reflex|will)(?: defense)?$/.exec(t))) {
    return `an enemy ${m[1]} you with an attack against your ${m[2]}`;
  }
  if (/^(?:an attack|an enemy|an enemy's attack|an enemy attack) knocks you prone$/.test(t)) {
    return { when: 'conditionApplied', who: 'self', filter: { condition: ['prone'] } };
  }
  if ((m = /^(a creature|an enemy|an ally) teleports to a (?:square|space) adjacent to you$/.exec(t))) {
    return { when: 'moved', who: m[1] === 'an enemy' ? 'enemy' : m[1] === 'an ally' ? 'ally' : 'any', filter: { moveMode: ['teleport'], endAdjacent: true } };
  }
  if ((m = /^you take damage from an? (?:(melee|ranged|close|area) )?attack by an enemy( marked by you)?$/.exec(t))) {
    return { when: 'takesDamage', who: 'self', filter: { fromAttack: true, byEnemy: true, ...(m[1] ? { attackKind: [m[1] as 'melee'] } : {}), ...(m[2] ? { onlyIfMarkedByMe: true } : {}) } };
  }
  if ((m = /^you move more than (\d+) squares?$/.exec(t))) return `you move ${Number(m[1]) + 1} or more squares`;
  if (/^you would make an? (?:(?:melee|ranged|close|area) )?attack against a target with\b/.test(t)) return null;
  return undefined;
}
