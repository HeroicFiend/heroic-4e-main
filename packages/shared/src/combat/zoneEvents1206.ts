/**
 * 0.8.365 (lane Z3 — "an event the table does not see"): a zone sentence that names an EVENT the engine already raises,
 * read by kind into `ZoneEffects.onEvent` (types.ts `ZoneEvent1206`), for the delve's engine (engine/zoneEngine1206.ts
 * `zoneEventsAnswer1206`, called from every pass of `fireTriggers`) and the by-hand table (it reads the same field):
 *
 *   - a creature hits ("When any ally within the zone hits an enemy, that ally regains 10 hit points"; "whenever an ally hits
 *     with a fire power or a radiant power while within the zone, he or she gains 3 temporary hit points"; "When any enemy
 *     hits an ally who is within the zone, that enemy takes 3 damage");
 *   - misses every target ("whenever one of your allies within the zone misses every target with a melee or a ranged
 *     attack, he or she gains vulnerable 5 to all damage …");
 *   - makes an attack ("When any enemy in the zone makes an attack, that enemy takes 5 radiant damage");
 *   - takes damage, from an attack or of a type ("When any ally takes damage from an attack while within the zone, each enemy
 *     within the zone takes 5 psychic damage"; "Whenever you take damage from an attack, …"), deals damage with an attack
 *     ("Whenever an enemy within the zone deals damage with an attack, that enemy is immobilized (save ends)");
 *   - drops to 0 hit points ("Whenever an enemy drops to 0 hit points in the zone, you and each ally in the zone regain 5
 *     hit points");
 *   - spends a healing surge ("When you or any ally spends a healing surge while within the zone, he or she regains 8 hit
 *     points");
 *   - is pushed, pulled or slid ("When any enemy that starts in the zone is pushed or pulled or slid, that enemy falls prone");
 *   - is bloodied by an attack, falls prone ("Whenever a creature falls prone within the zone, it takes 5 extra acid damage");
 *   - the zone ends ("When the zone ends, each creature within the zone takes 15 damage");
 *   - the owner leaves the zone ("When you leave the zone, you become invisible until the end of your turn" — the zone's own
 *     `onLeave`, for its owner).
 *
 * What happens is said in the clause reader's words (`tail`) and read by it (`applyZoneGaps1206` asks `parseZoneText`); a
 * tail it cannot read leaves the sentence by hand as before. A choice ("can", "may", "of your choice") stays by hand: the
 * event fires, but someone must decide. No power names; lookbehind-free (Safari 16.0–16.3).
 */
import type { AttackKind, ZoneEvent1206, ZoneFilter } from './types.js';

export type ZoneEventRead1206 = Omit<ZoneEvent1206, 'effects'> & { tail: string };

const strip = (s: string): string => s.replace(/[.\s]+$/, '');

/** The subject of an event, relative to the zone's owner. */
function sideOf(w: string): ZoneFilter | null {
  const s = w.toLowerCase().trim();
  if (/^you (?:or|and) (?:an|any|each|your) all(?:y|ies)$/.test(s)) return 'allyOrSelf';
  if (/^(?:an?|any|each|one of your|any of your) all(?:y|ies)$/.test(s)) return 'ally';
  if (/^(?:an?|any|each) enem(?:y|ies)$/.test(s)) return 'enemy';
  if (/^(?:an?|any|each) creatures?$/.test(s)) return 'creature';
  if (s === 'you') return 'self';
  return null;
}

const SUBJ = String.raw`(you (?:or|and) (?:an|any|each|your) all(?:y|ies)|one of your allies|any of your allies|an? ally|any ally|an? enemy|any enemy|an? creature|any creature|you)`;
const IN = String.raw`(?:(?:that|who) (?:is|are) )?(?:with)?in(?:side)? the zone`;
const WHILE_IN = new RegExp(String.raw`,?\s*while (?:you are |he or she is |it is |they are )?(?:with)?in(?:side)? the zone\b`, 'i');

/** The creatures the tail names first: the event's own creature, its counterpart, or every creature of a side in the zone. */
function readTarget(tail: string): { to: ZoneEvent1206['to']; toWho?: ZoneFilter; exceptSubject?: true; rest: string; noun?: string } | null {
  let m = /^(he or she|it|that (?:ally|enemy|creature|character|target)|the (?:ally|enemy|creature))\s+(.+)$/i.exec(tail);
  if (m) return { to: 'subject', rest: m[2], noun: /(ally|enemy|creature)$/i.exec(m[1])?.[1].toLowerCase() };
  m = new RegExp(String.raw`^(you and each ally|each (?:ally|enemy|creature)|all other allies|all other creatures)\s+(?:with)?in(?:side)? the zone\s+(.+)$`, 'i').exec(tail);
  if (m) {
    const w = m[1].toLowerCase();
    const toWho: ZoneFilter = /^you and/.test(w) ? 'allyOrSelf' : /all(?:y|ies)/.test(w) ? 'ally' : /enem/.test(w) ? 'enemy' : 'creature';
    return { to: 'inZone', toWho, ...(/^all other/.test(w) ? { exceptSubject: true as const } : {}), rest: m[2] };
  }
  return null;
}

/** The tail in the clause reader's words: "regain" → "regains", "becomes dazed" → "is dazed", "his or her" → "its",
 *  "20 additional hit points" → "20 hit points", "5 extra acid damage" → "5 acid damage", "at the end of the forced
 *  movement" (the moment the event already is) dropped. */
function tailWords(rest: string): string {
  return strip(rest)
    .replace(/^have\b/i, 'has').replace(/^regain\b/i, 'regains').replace(/^gain\b/i, 'gains').replace(/^take\b/i, 'takes').replace(/^become\b/i, 'becomes').replace(/^fall\b/i, 'falls')
    .replace(/^becomes? (dazed|stunned|slowed|immobilized|weakened|blinded|deafened|dominated|restrained|invisible)\b/i, 'is $1')
    .replace(/\bhis or her\b|\btheir\b/gi, 'its')
    .replace(/\bthe ally's next turn\b/gi, 'its next turn')
    .replace(/\b(\d+) additional hit points\b/gi, '$1 hit points')
    .replace(/\b(\d+(?:d\d+)?) extra ([a-z]+ )?damage\b/gi, '$1 $2damage')
    .replace(/\s+at the end of the forced movement$/i, '');
}

/** One event sentence, or null. */
export function readZoneEvent1206(sentence: string): ZoneEventRead1206 | null {
  const s = strip(sentence.replace(/^(?:in addition|also|further|additionally),?\s+/i, ''));
  // "Any creature knocked prone in the zone takes 10 extra cold damage" — the prone event, said without a "when".
  const kp = /^(any|each) (creature|enemy|ally) (?:that is |who is )?knocked prone (?:with)?in the zone (.+)$/i.exec(s);
  if (kp && !/\b(?:can|may|of your choice|choose)\b/i.test(kp[3])) {
    return { when: 'prone', who: sideOf(`any ${kp[2]}`)!, whoIn: true, to: 'subject', tail: tailWords(kp[3]), text: s };
  }
  // A choice is a person's at the moment ("you can teleport", "that character can shift", "may spend", "of your choice").
  const head = /^(when|whenever|if)\s+(.+?),\s+(.+)$/i.exec(s);
  if (!head) return null;
  let ev = head[2];
  const tail0 = head[3];
  if (/\b(?:can|may|of your choice|choose)\b/i.test(tail0)) return null;
  // The zone's own end.
  if (/^the zone ends$/i.test(ev)) {
    const t = readTarget(tail0);
    if (!t || t.to !== 'inZone') return null;
    return { when: 'zoneEnds', who: 'creature', to: 'inZone', toWho: t.toWho, ...(t.exceptSubject ? { exceptSubject: true } : {}), tail: tailWords(t.rest), text: s };
  }
  let whoIn = false;
  if (WHILE_IN.test(ev)) { whoIn = true; ev = ev.replace(WHILE_IN, '').trim(); }
  const sm = new RegExp(String.raw`^${SUBJ}(?:\s+${IN})?\s+(.+)$`, 'i').exec(ev);
  if (!sm) return null;
  const who = sideOf(sm[1]);
  if (!who) return null;
  if (new RegExp(String.raw`^${SUBJ}\s+${IN}\b`, 'i').test(ev)) whoIn = true;
  const verb = sm[2].trim();
  const out: Partial<ZoneEventRead1206> = { who, ...(whoIn ? { whoIn: true as const } : {}) };
  let m: RegExpExecArray | null;
  if ((m = /^hits? with an? ([a-z]+) power(?: or an? ([a-z]+) power)?$/i.exec(verb))) {
    Object.assign(out, { when: 'hit', keywords: [m[1], m[2]].filter(Boolean).map(x => x!.toLowerCase()) });
  } else if ((m = new RegExp(String.raw`^hits? (an?|any) (enemy|ally|creature)(?:\s+(${IN}))?$`, 'i').exec(verb))) {
    Object.assign(out, { when: 'hit', other: sideOf(`any ${m[2]}`)!, ...(m[3] ? { otherIn: true } : {}) });
  } else if ((m = /^misses every target with an? (melee|ranged|close|area)(?: or an? (melee|ranged|close|area))? attack$/i.exec(verb))) {
    Object.assign(out, { when: 'missedAll', attackKinds: [m[1], m[2]].filter(Boolean).map(x => x!.toLowerCase() as AttackKind) });
  } else if (/^makes an attack$/i.test(verb)) {
    Object.assign(out, { when: 'attackMade' });
  } else if ((m = /^takes? (?:([a-z]+(?: or [a-z]+)?) )?damage( from an attack)?$/i.exec(verb))) {
    Object.assign(out, { when: 'takesDamage', ...(m[2] ? { fromAttack: true } : {}), ...(m[1] ? { damageTypes: m[1].toLowerCase().split(/\s+or\s+/) } : {}) });
  } else if (/^deals damage with an attack$/i.test(verb)) {
    // The attacker is the sentence's creature: the event is its target's damage, with the attacker as counterpart.
    Object.assign(out, { when: 'takesDamage', who: 'creature', other: who, ...(whoIn ? { otherIn: true } : {}), whoIn: undefined, fromAttack: true, byOther: true });
  } else if (/^(?:drops to 0 hit points(?: or fewer)?|is reduced to 0 hit points(?: or fewer)?)(?: in the zone)?$/i.test(verb)) {
    if (/ in the zone$/i.test(verb)) out.whoIn = true;
    Object.assign(out, { when: 'creatureDrops' });
  } else if (/^spends? a healing surge(?: to regain hit points)?$/i.test(verb)) {
    Object.assign(out, { when: 'spentHealingSurge' });
  } else if ((m = /^that starts in the zone is (?:pushed|pulled|slid)(?:(?:,| or)+ (?:pushed|pulled|slid))*$/i.exec(verb))) {
    Object.assign(out, { when: 'forcedMoved', whoIn: true, fromIn: true });
  } else if (/^is bloodied by an attack$/i.test(verb)) {
    Object.assign(out, { when: 'bloodied', fromAttack: true });
  } else if ((m = /^falls prone(?: (?:with)?in the zone)?$/i.exec(verb))) {
    Object.assign(out, { when: 'prone', whoIn: true });
  } else return null;
  const byOther = (out as { byOther?: boolean }).byOther;
  delete (out as { byOther?: boolean }).byOther;
  const t = readTarget(tail0);
  if (!t) return null;
  // "that enemy" in "an enemy … deals damage with an attack, that enemy …" is the attacker — the event's counterpart; so is
  // the creature a hit names when the tail names its noun and not the hitter's ("hits an enemy …, that enemy takes …").
  const subjNoun = /(ally|allies|enemy|creature)$/i.exec(sm[1])?.[1].toLowerCase().replace('allies', 'ally');
  const otherNoun = out.when === 'hit' && out.other ? (out.other === 'enemy' ? 'enemy' : out.other === 'ally' ? 'ally' : 'creature') : null;
  const to = t.to === 'subject' && (byOther || (otherNoun && t.noun === otherNoun && t.noun !== subjNoun)) ? 'other' : t.to;
  return { ...(out as ZoneEventRead1206), to, ...(t.toWho ? { toWho: t.toWho } : {}), ...(t.exceptSubject ? { exceptSubject: true } : {}), tail: tailWords(t.rest), text: s };
}

/** "When you leave the zone, you become invisible until the end of your turn" — the zone's own `onLeave` for its owner, in
 *  the clause reader's words ("becomes invisible until the end of its turn"), or null. */
export function readOwnerLeave1206(sentence: string): string | null {
  const m = /^when you leave the zone, you (.+)$/i.exec(strip(sentence));
  if (!m || /\b(?:can|may)\b/i.test(m[1])) return null;
  return tailWords(m[1]).replace(/\byour turn\b/gi, 'its turn').replace(/\byour next turn\b/gi, 'its next turn');
}
