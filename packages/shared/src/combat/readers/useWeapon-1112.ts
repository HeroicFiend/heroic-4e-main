/**
 * 0.8.359 (tracker L5OJ49qVyExG7gEQensG): heads that name the INSTRUMENT of the owner's attack up front —
 * "whenever you use a hammer to …". The grammar reads the same instrument when it trails ("…with a melee basic attack
 * using a hammer"); said first, the head was "trigger not understood" and the feat did nothing:
 *
 *   Hammer Shock         "Whenever you use a hammer to make a melee basic attack, the attack gains the rattling keyword."
 *   Overwhelming Impact  "Whenever you use a hammer to hit an enemy with a melee attack, and that attack would slow the
 *                         enemy, you can instead daze the enemy for the same duration."
 *
 * Called first by `parseTriggerText`; undefined = not one of these (the grammar reads the head as it always did),
 * null = one of these and not readable.
 *
 * The instrument is read by the grammar's own weapon words (a group, or a named weapon). It is NOT held to weapon
 * powers (`weaponOnly` is left off): "use a hammer" is the thing the attack is made with, and an implement attack
 * made through a hammer that is the character's implement is made with it — the attack's facts carry the groups of
 * the weapon or implement it went through.
 */
import type { ParsedTrigger } from '../triggerText.js';

const LEAD = '(?:(?:when(?:ever)?|each time|if|after)\\s+)?';
const USE = new RegExp(`^${LEAD}you use (an?|the|your) (.+?) to (make an?|hit) (.+)$`, 'i');

export function useWeaponHead(head: string, parse: (t: string) => ParsedTrigger | null): ParsedTrigger | null | undefined {
  const t = head.trim().replace(/[.\s]+$/, '');
  const m = USE.exec(t);
  if (!m) return undefined;
  // The instrument, by the grammar's own reading of "hit with <it>". Anything that is not a weapon ("use a knowledge
  // skill to make a check", "use an encounter or daily power to hit") is not this family.
  const w = parse(`whenever you hit with ${m[1]} ${m[2]}`);
  const groups = w?.filter?.weaponGroups;
  const names = w?.filter?.weaponName;
  if (!w || w.when !== 'hit' || w.notAutomated || w.unreadPart || (!groups?.length && !names?.length)) return undefined;
  const wield = { ...(groups?.length ? { weaponGroups: [...groups] } : {}), ...(names?.length ? { weaponName: [...names] } : {}) };

  if (/^make/i.test(m[3])) {
    // "…to make a melee basic attack": the basic attack being made with it. A longer tail ("…against AC", "…and you
    // score a critical hit") is another sentence's business.
    const b = /^(melee |ranged )?basic attack$/i.exec(m[4].trim());
    if (!b) return undefined;
    return { when: 'attackMade', who: 'self', filter: { basic: b[1] ? (b[1].trim().toLowerCase() as 'melee' | 'ranged') : 'any', ...wield } };
  }

  // "…to hit an enemy with a melee attack, and that attack would slow the enemy": what the hit would LAY.
  const would = /^(.+?),? and that attack would (\w+) the (?:enemy|target|creature)$/i.exec(m[4].trim());
  if (would) {
    const p = parse(`when you ${would[2]} ${would[1]}`);
    if (!p || p.when !== 'conditionApplied' || !p.filter?.causedByMe || p.notAutomated || p.unreadPart) return null;
    const { weaponOnly: _held, ...rest } = p.filter;
    return { ...p, filter: { ...rest, ...wield } };
  }

  const p = parse(`whenever you hit ${m[4].trim()}`);
  if (!p || p.when !== 'hit' || (p.who && p.who !== 'self') || p.notAutomated || p.unreadPart) return undefined;
  const { weaponOnly: _held, ...rest } = p.filter ?? {};
  return { ...p, filter: { ...rest, ...wield } };
}

const INSTEAD: Record<string, 'dazed' | 'slowed' | 'immobilized' | 'stunned' | 'blinded' | 'weakened' | 'restrained' | 'deafened'> = {
  daze: 'dazed', slow: 'slowed', immobilize: 'immobilized', stun: 'stunned', blind: 'blinded', weaken: 'weakened', restrain: 'restrained', deafen: 'deafened',
};

/** "you can instead daze the enemy for the same duration" → the condition laid in its place; null = not that body. */
export function insteadCondition(body: string): (typeof INSTEAD)[string] | null {
  const m = /^(?:then\s+)?you (?:can|may) instead (\w+) (?:the|that) (?:enemy|target|creature)(?: for the same duration)?\s*\.?$/i.exec(body.replace(/\s+/g, ' ').trim());
  return m ? INSTEAD[m[1].toLowerCase()] ?? null : null;
}
