/**
 * 0.8.358 (Update 2, Track G, G-j — "granted and feature attacks"): two families of head the census held as
 * `grantedAttack`, read where an event and a fact can hold them. Called first by `parseTriggerText`;
 * undefined = not one of these, null = one of these and not readable.
 *
 * 1. WHAT OCCASIONED THE OWNER'S OWN ATTACK. "…because of the Combat Challenge class feature [or an opportunity
 *    attack]", "…granted by Combat Challenge", "…as a result of your Combat Challenge feature" qualify an attack the
 *    owner makes; the rest of the head is an ordinary own-attack head. The qualifier is taken out, the rest is read
 *    by the grammar as it stands, and the occasion is folded in as `filter.attackVia` — judged against the fact the
 *    attack carries (`FrameOpts.viaFeature`: the attack a feature's own trigger answers with; `opportunity`).
 *      Burning Opportunism   "Whenever you make an attack because of the Combat Challenge class feature or an
 *                             opportunity attack, you deal fire damage … if you hit"
 *      Move the Battle       "Whenever you make an attack because of the Combat Challenge class feature and hit, …"
 *      Allied Opportunity    "Whenever you attack a creature because of Combat Challenge, …"
 *      Staggering Challenge  "When you hit an enemy with a melee basic attack granted by Combat Challenge while you
 *                             are using a shield, …"   (the head; its "instead of dealing damage" body stays by hand)
 *    NOT read — a choice of what to do with the occasion, made BEFORE any attack: "when you CAN make a melee basic
 *    attack … because of Combat Challenge, you can instead …" (Combat Opening, Opportunistic Archer, Knight's Focus),
 *    "whenever you WOULD make an attack as the result of …" (Mark of the Evil Eye).
 *
 * 2. THE OWNER GRANTS AN ALLY AN ATTACK. "Whenever you grant an ally a basic attack [against an enemy that is
 *    adjacent to you]", "…a ranged basic attack", "…the ability to make a melee or ranged basic attack", "…an attack by
 *    using a warlord power" — the event `grantsAttack`, fired to the granter just before the ally swings, so what
 *    the body gives the ally rides that swing (Lend Strength, Guide the Shot, the Chieftain's Weapon, Call to Glory).
 */
import type { ParsedTrigger } from '../triggerText.js';
import type { Predicate, TriggerWhen } from '../types.js';

const LEAD = '(?:(?:when(?:ever)?|each time|if|after)\\s+)?';
const VIA = /\s*,?\s*\b(?:because of|granted by|as (?:a|the) result of) (?:the |your )?combat challenge(?: class)?(?: feature)?(\s+or an opportunity attack)?/i;
/** The owner's own attack, as an event: the use, the swing, its roll, its outcome. */
const OWN_ATTACK: ReadonlySet<TriggerWhen> = new Set<TriggerWhen>(['hit', 'missed', 'crit', 'afterAttack', 'attackMade', 'usedPower', 'madeAttackRoll']);

/**
 * The same occasion as a STANDING scope: "When you make a melee basic attack granted by Combat Challenge, you gain a
 * bonus to the attack and damage rolls equal to your Wisdom modifier" (Devoted Challenge) is a bonus on those
 * attacks, not an event. Null = not such a head.
 */
export function attackOccasionScope(head: string): Predicate | null {
  const t = head.trim().replace(/[.\s]+$/, '');
  const m = new RegExp(`^${LEAD}you make an? (melee |ranged )?(basic )?attack (?:granted by|because of|as (?:a|the) result of) (?:the |your )?combat challenge(?: class)?(?: feature)?(\\s+or an opportunity attack)?$`, 'i').exec(t);
  if (!m) return null;
  const via: Predicate = { kind: 'attackVia', any: ['combatChallenge', ...(m[3] ? ['opportunity'] : [])] };
  const kind = m[1] ? (m[1].trim().toLowerCase() as 'melee' | 'ranged') : null;
  // "a melee attack" that is not a basic attack: the kind alone.
  const what: Predicate | null = m[2] ? { kind: 'basic', ...(kind ? { which: kind } : {}) } : kind ? { kind: 'attackType', any: [kind] } : null;
  return what ? { kind: 'and', all: [what, via] } : via;
}

export function attackOccasionHead(head: string, parse: (t: string) => ParsedTrigger | null): ParsedTrigger | null | undefined {
  const t = head.trim().replace(/[.\s]+$/, '');
  const m = VIA.exec(t);
  if (m) {
    // A head about what the owner MAY do with the occasion is a substitution, not the attack made.
    if (/\byou (?:can|could|would|may)\b/i.test(t)) return null;
    const rest = (t.slice(0, m.index) + t.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim()
      // "you make an attack … and hit" is the hit.
      .replace(/\byou make an attack and hit\b/i, 'you hit with an attack');
    const p = parse(rest);
    if (!p || p.notAutomated || p.unreadPart || !OWN_ATTACK.has(p.when) || (p.who && p.who !== 'self')) return null;
    if (p.also?.some(a => !OWN_ATTACK.has(a.when) || (a.who && a.who !== 'self'))) return null;
    const attackVia = ['combatChallenge', ...(m[1] ? ['opportunity'] : [])];
    return {
      ...p, filter: { ...(p.filter ?? {}), attackVia },
      ...(p.also ? { also: p.also.map(a => ({ ...a, filter: { ...(a.filter ?? {}), attackVia } })) } : {}),
    };
  }
  const g = new RegExp(`^${LEAD}you grant an ally (?:the ability to make )?(an?|a melee|a ranged|a melee or ranged) (basic )?attack`
    + '(?: against an enemy(?: that is)? adjacent to you)?(?: by using an? ([a-z]+) power)?$', 'i').exec(t);
  if (g) {
    const adj = /against an enemy(?: that is)? adjacent to you/i.test(t);
    const kind = /^a melee$/i.test(g[1]) ? 'melee' : /^a ranged$/i.test(g[1]) ? 'ranged' : null;
    // "a melee attack" that is not a basic attack has no fact to be judged by (the granted card's kind is the swinger's).
    if (kind && !g[2]) return null;
    return {
      when: 'grantsAttack', who: 'self',
      filter: {
        ...(g[2] ? { basic: kind ?? 'any' } : {}),
        ...(adj ? { grantTargetAdjacent: true } : {}),
        ...(g[3] ? { powerClass: [g[3].toLowerCase()] } : {}),
      },
    };
  }
  return undefined;
}
