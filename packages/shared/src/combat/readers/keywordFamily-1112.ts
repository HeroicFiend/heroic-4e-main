/**
 * 0.8.359 — heads beside the rattling keyword (keywordRules.ts), read once the keyword itself had a rule to ride.
 * Called first by `parseTriggerText`; undefined = not one of these, null = one of these and not readable.
 *
 * 1. THE HIT'S OWN COMBAT ADVANTAGE, said after the hit: "…and have combat advantage against the target". The rest is
 *    an ordinary own-hit head; the tail is `filter.requiresCA`, judged against the combat advantage the hit was made
 *    with (the fact Sneak Attack reads).
 *      Vicious Courage   "When you hit with a rattling attack and have combat advantage against the target, you gain
 *                         temporary hit points equal to your Charisma modifier."
 *      Strong-Arm Mark   "When you hit with a rattling attack and have combat advantage against the target, you can
 *                         choose to mark the target until the end of your next turn."
 *    NOT read: Flaying Gloves ("…when you hit with a light blade melee attack and have combat advantage against the
 *    target") — its own-hit head is not one the grammar reads yet, so the tail has nothing to ride.
 *
 * 2. A POWER NAMED BY ITS KEYWORD, said the long way: "a power that has the Rattling keyword".
 *      Fearmonger        "Whenever you make an attack with a power that has the Rattling keyword, the target still
 *                         suffers the Rattling effect even if your attack misses."
 *      Thrive on Fear    "When you use a power that has the Rattling keyword and reduce the target to 0 hit points,
 *                         you can immediately spend a healing surge as a free action."
 */
import type { ParsedTrigger } from '../triggerText.js';

const LEAD = '(?:(?:when(?:ever)?|each time|if|after)\\s+)?';
const CA_TAIL = /,?\s+and (?:you )?have combat advantage against (?:the target|it|that enemy|that creature|the enemy)$/i;
const KW_POWER = new RegExp(`^${LEAD}you (make an attack with|use) a power that has the ([a-z]+) keyword(?:,? and (.+))?$`, 'i');

export function keywordFamilyHead(head: string, parse: (t: string) => ParsedTrigger | null): ParsedTrigger | null | undefined {
  const t = head.trim().replace(/[.\s]+$/, '');

  const ca = CA_TAIL.exec(t);
  if (ca) {
    const p = parse(t.slice(0, ca.index));
    if (!p || p.notAutomated || p.unreadPart || (p.who && p.who !== 'self') || (p.when !== 'hit' && p.when !== 'crit')) return null;
    return { ...p, filter: { ...p.filter, requiresCA: true } };
  }

  const kw = KW_POWER.exec(t);
  if (!kw) return undefined;
  const word = kw[2].toLowerCase();
  if (!kw[3]) {
    // "…you USE a power that has the X keyword" is the plain use of it — the grammar's own (usedPower) business.
    if (!/^make/i.test(kw[1])) return undefined;
    return { when: 'attackMade', who: 'self', filter: { keyword: [word] } };
  }
  if (/^reduce (?:the target|an enemy|a creature|it) to 0 hit points(?: or fewer)?$/i.test(kw[3].trim())) {
    const p = parse(`when you reduce an enemy to 0 hit points with a ${word} attack`);
    return p && p.when === 'selfKills' && !p.notAutomated && !p.unreadPart ? p : null;
  }
  return undefined;
}

/** Fearmonger's body: "the target still suffers the Rattling effect even if your attack misses". */
export function isRattlingOnMissBody(body: string): boolean {
  return /^(?:then\s+)?the target still (?:suffers|takes) the rattling (?:effect|penalty) even if (?:your|the) attack misses\s*\.?$/i.test(body.replace(/\s+/g, ' ').trim());
}
